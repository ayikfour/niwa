import { recKey, type EditLog, type Entry, type LogRec } from './editLog';
import { ITEMS } from '../objects/catalog';
import type { Fx } from './fx';
import { Objects, type Rec } from './objects';
import { HALF, HN, K, N, type Snap, type World } from './world';

/**
 * A lapse (Then & now): the island shown as it was at an earlier point of its edit log, and grown back into what it is.
 *
 * While "then" shows, the real island is held aside (its land and its very records, ids and all) and put back
 * exactly when it's done, so the undo history and the edit log never notice; saving waits meanwhile (`holding`).
 * Going from one island to another changes only what differs between them (the same local refresh an edit gets, with
 * the edit effects off), so stepping through the past is quick; growing it into now plays the game's own edit
 * effects, rippling out from the middle of the shot: land rises and settles, new things settle in, and what has
 * gone since dissolves away.
 */

/** A point that can be shown: after the first `k` entries, at time `t` (ms since 1970). */
export interface ThenPoint { k: number; t: number }

const FIELDS = ['h', 'land', 'surf', 'hint', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal', 'ground', 'plant'] as const;
/** Ids for the objects of an island shown from the past (well clear of the real ones). */
const THEN_IDS = 1_000_000;
/** The replay keeps a copy of itself every so many entries (stepping back starts from one, not from the beginning). */
const KEEP_EVERY = 128;
/** Growing: the hold on "then" it opens with and on the finished island it closes with (frames, 60 a second)… */
const HOLD_THEN = 18, HOLD_NOW = 48;
/** …and how often, in frames, the next part of the ring lands (each time refreshes the land it touched). */
const GROW_EVERY = 3;

export interface ThenNowDeps {
  world: World;
  objects: Objects;
  fx: Fx;
  log: EditLog;
  /** The land or the objects changed: refresh all they reach, at once. */
  refresh(): void;
  /** End the edit effects still playing. */
  still(): void;
}

/** A replay of the log so far: the land (hills in the log's steps) and the objects by key. */
interface Replay { k: number; land: Record<typeof FIELDS[number] | 'hill', Int8Array | Uint8Array | Int16Array>; objs: Map<string, LogRec[]> }
const copyOf = (r: Replay): Replay => ({
  k: r.k,
  land: Object.fromEntries(Object.entries(r.land).map(([f, a]) => [f, a.slice()])) as Replay['land'],
  objs: new Map([...r.objs].map(([k, v]) => [k, v.slice()])),
});

export class ThenNow {
  private entries: Entry[] = [];
  private read: { version: number; points: ThenPoint[] | null } | null = null;
  private kept: Replay[] = [];
  private at: Replay | null = null;
  /** The real island, held while another shows. */
  private real: { land: Snap; recs: Rec[]; ids: number } | null = null;
  /** The objects of the island from the past that shows. */
  private shown: Rec[] | null = null;
  private nextId = THEN_IDS;

  constructor(private d: ThenNowDeps) {}

  /** An island from the past is showing (the real one is held aside: don't save). */
  get holding() { return this.real !== null; }

  /** The points that can be shown, oldest first (null: the log has nothing to compare with yet). */
  async points(): Promise<ThenPoint[] | null> {
    const version = this.d.log.version;
    if (this.read?.version === version) return this.read.points;
    const got = await this.d.log.read();
    if (!got || !got.entries.length) { this.read = null; return null; }
    this.entries = got.entries;
    const base = got.segment.base.land;
    for (const f of FIELDS) base[f] ??= new Uint8Array(N * N); // (a log begun before the field was)
    this.kept = [{ k: 0, land: base, objs: new Map() }];
    for (const r of got.segment.base.objects) this.put(this.kept[0], r);
    this.at = null;
    // a point is wherever an edit ended: before the first, and after each entry that isn't followed by more of the
    // same stroke (mid-stroke samples come close together)
    const out: ThenPoint[] = [{ k: 0, t: got.segment.started }];
    for (let k = 1; k <= this.entries.length; k++) {
      const e = this.entries[k - 1], next = this.entries[k];
      if (next && e.mid && next.t - e.t < 700) continue;
      out.push({ k, t: e.t });
    }
    out.pop(); // the last point is the island as it is now
    const points = out.length ? out : null;
    this.read = { version, points };
    return points;
  }

  private put(r: Replay, o: LogRec) { const key = recKey(o), had = r.objs.get(key); if (had) had.push(o); else r.objs.set(key, [o]); }

  /** The island after the first `k` entries (the replay moves on from where it is, or from the copy before `k`). */
  private replayTo(k: number): Replay {
    let r = this.at;
    const near = this.kept[Math.min(this.kept.length - 1, Math.floor(k / KEEP_EVERY))];
    if (!r || r.k > k || r.k < near.k) r = copyOf(near);
    for (; r.k < k; r.k++) {
      if (r.k === this.kept.length * KEEP_EVERY) this.kept.push(copyOf(r));
      const e = this.entries[r.k];
      for (const d of e.land ?? []) { const a = r.land[d.f]; d.i.forEach((c, j) => { a[c] = d.v[j]; }); }
      for (const key of e.remove ?? []) { const had = r.objs.get(key); had?.pop(); if (had && !had.length) r.objs.delete(key); }
      for (const o of e.add ?? []) this.put(r, o);
    }
    return this.at = r;
  }

  /** Put an island on show: what differs from the one showing changes, at once and with no edit effects. */
  private stage(land: Pick<Snap, typeof FIELDS[number]> & { hill: Float32Array }, recs: Rec[]) {
    const { world, objects, fx } = this.d, was = fx.enabled;
    this.d.still();
    fx.enabled = false;
    try {
      for (const f of FIELDS) world[f].set(land[f]!);
      world.hill.set(land.hill);
      const want = new Set(recs.map((r) => r.id));
      for (const r of objects.records) if (!want.has(r.id)) objects.remove(r.id, true);
      for (const r of recs) objects.add(r); // (what's there already stays as it is)
      objects.easy = true; // (what suits its place looks again over the next frames)
      this.d.refresh();
    } finally { fx.enabled = was; }
  }

  /** Show the island as it was at point `k` (the real one is held aside the first time). */
  show(k: number) {
    const { world, objects } = this.d;
    this.real ??= { land: world.snapshot(), recs: objects.records, ids: objects.idCursor };
    const then = this.replayTo(k);
    // what stands then and now (or in the past showing already) keeps its record, so it isn't rebuilt
    const pool = new Map<string, Rec[]>();
    for (const r of [...(this.shown ?? []).filter((r) => r.id >= THEN_IDS), ...this.real.recs]) { const key = recKey(r); (pool.get(key) ?? pool.set(key, []).get(key)!).push(r); }
    const recs: Rec[] = [];
    for (const [key, list] of then.objs) for (const o of list) recs.push(pool.get(key)?.pop() ?? { ...o, id: this.nextId++ } as Rec);
    this.stage({ ...then.land, hill: Float32Array.from(then.land.hill, (q) => q / 1024) } as never, recs);
    this.shown = recs;
  }

  /** Put the real island back exactly (ids and all), and stop holding it. */
  restore() {
    if (!this.real) return;
    const { land, recs, ids } = this.real;
    this.stage(land as never, recs);
    this.d.world.flow.set(land.flow);
    this.d.objects.arrange(recs.map((r) => r.id), ids);
    this.d.objects.clearShelf();
    this.real = null; this.shown = null; this.nextId = THEN_IDS;
  }

  /**
   * A script that grows the shown island into the real one over `frames` frames, from `center` (world x, z): call it
   * with each frame's number before the frame renders. It opens on "then" for a moment, builds at an even pace (each
   * thing in the order the ring spreading from the center reaches it) until just before the end, and closes on "now"
   * as the last of it settles. The pace is what the shot shows (`seen`, whether a spot is in it, give or take `pad`
   * world units): what lies outside it changes along the way but takes none of the time.
   */
  grow(frames: number, center: { x: number; z: number }, seen: (x: number, z: number, pad: number) => boolean) {
    if (!this.real || !this.shown) return () => {};
    const { world, objects } = this.d, real = this.real;
    // what differs, a tile's land as one step and each object as another, by when the ring reaches it
    const steps: { d: number; w: number; run: () => void }[] = [], tiles = new Map<number, (() => void)[]>();
    const dist = (x: number, z: number) => Math.hypot(x - center.x, z - center.z);
    const on = (t: number, run: () => void) => { const had = tiles.get(t); if (had) had.push(run); else tiles.set(t, [run]); };
    for (const f of FIELDS) {
      const now = real.land[f]!, live = world[f];
      for (let i = 0; i < now.length; i++) if (live[i] !== now[i]) { const v = now[i]; on(i, () => { live[i] = v; }); }
    }
    for (let i = 0; i < real.land.hill.length; i++) if (world.hill[i] !== real.land.hill[i]) {
      const v = real.land.hill[i], tx = Math.min(N - 1, Math.floor((i % HN) / K)), tz = Math.min(N - 1, Math.floor(Math.floor(i / HN) / K));
      on(tz * N + tx, () => { world.hill[i] = v; });
    }
    for (const [t, runs] of tiles) {
      const x = (t % N) + 0.5 - HALF, z = Math.floor(t / N) + 0.5 - HALF;
      steps.push({ d: dist(x, z), w: seen(x, z, 0.2) ? 1 : 0, run: () => runs.forEach((r) => r()) });
    }
    // objects: what was then and isn't now leaves before its land changes; what's new arrives once its land has
    const reach = (r: Rec) => (ITEMS[r.item].grid ? Math.max(...Objects.dims(r.item, r.rot, r)) / 2 : 0) + 0.6;
    // (a thing is worth a moment of its own, a building or a tree a longer one)
    const worth = (r: Rec) => (!seen(r.x, r.z, reach(r)) ? 0 : ITEMS[r.item].grid || ITEMS[r.item].canopy ? 5 : 2);
    const then = new Set(this.shown.map((r) => r.id)), now = new Set(real.recs.map((r) => r.id));
    for (const r of real.recs) if (!then.has(r.id)) steps.push({ d: dist(r.x, r.z) + reach(r), w: worth(r), run: () => objects.add(r) });
    for (const r of this.shown) if (!now.has(r.id)) steps.push({ d: dist(r.x, r.z) - reach(r), w: worth(r), run: () => objects.remove(r.id) });
    steps.sort((a, b) => a.d - b.d);

    const total = steps.reduce((n, s) => n + s.w, 0), all = total || steps.length;
    const span = Math.max(1, frames - HOLD_THEN - HOLD_NOW);
    let next = 0, done = 0;
    return (frame: number) => {
      if (frame < HOLD_THEN || next >= steps.length || (frame - HOLD_THEN) % GROW_EVERY) return;
      const u = Math.min(1, (frame - HOLD_THEN + GROW_EVERY) / span), due = u * all, from = next;
      while (next < steps.length && (u >= 1 || done < due)) { const s = steps[next++]; done += total ? s.w : 1; s.run(); }
      if (next > from) this.d.refresh();
    };
  }
}

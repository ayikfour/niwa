import { recKey, type EditLog, type Entry, type LogRec, type Segment } from './editLog';
import type { Fx } from './fx';
import type { Objects, Rec } from './objects';
import { HALF, HN, K, N, type Snap, type World } from './world';

/**
 * Then & now: the island shown as it was at an earlier point of its edit log, and grown back into what it is now.
 *
 * While "then" shows, the real island is held aside (its land and its very records, ids and all) and put back
 * exactly when it's done, so the undo history and the edit log never notice; saving waits meanwhile (`holding`).
 * Showing an island is instant (a full rebuild with the edit effects off); growing it into now plays the game's own
 * edit effects, rippling out from the middle of the shot: land rises and settles, new things settle in, and what has
 * gone since dissolves away.
 */

/** A point that can be shown: after the first `k` entries, at time `t` (ms since 1970). */
export interface ThenPoint { k: number; t: number }

const FIELDS = ['h', 'land', 'surf', 'hint', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal'] as const;
/** Ids for the objects of an island shown from the past (well clear of the real ones). */
const THEN_IDS = 1_000_000;

export interface ThenNowDeps {
  world: World;
  objects: Objects;
  fx: Fx;
  log: EditLog;
  /** Rebuild everything drawn from the land at once. */
  rebuild(): void;
  /** The land changed: refresh what it changed (with its settling effects) on the next frame. */
  landChanged(): void;
}

export class ThenNow {
  private segment: Segment | null = null;
  private entries: Entry[] = [];
  /** The real island, held while another shows. */
  private real: { land: Snap; recs: Rec[]; ids: number } | null = null;
  /** The island showing now (from the past), and its objects by key. */
  private shown: { k: number; recs: Rec[] } | null = null;

  constructor(private d: ThenNowDeps) {}

  /** An island from the past is showing (the real one is held aside: don't save). */
  get holding() { return this.real !== null; }

  /** The points that can be shown, oldest first (null: the log has nothing to compare with yet). */
  async points(): Promise<ThenPoint[] | null> {
    const got = await this.d.log.read();
    if (!got || !got.entries.length) return null;
    this.segment = got.segment; this.entries = got.entries;
    // a point is wherever an edit ended: before the first, and after each entry that isn't followed by more of the
    // same stroke (mid-stroke samples come close together)
    const out: ThenPoint[] = [{ k: 0, t: got.segment.started }];
    for (let k = 1; k <= this.entries.length; k++) {
      const e = this.entries[k - 1], next = this.entries[k];
      if (next && e.mid && next.t - e.t < 700) continue;
      out.push({ k, t: e.t });
    }
    out.pop(); // the last point is the island as it is now
    return out.length ? out : null;
  }

  /** The island after the first `k` entries: its land (as a whole snapshot) and its objects. */
  private stateAt(k: number, like: Snap): { land: Snap; objects: LogRec[] } {
    const base = this.segment!.base, land: Snap = { ...like };
    for (const f of FIELDS) land[f] = (base.land[f] as Int8Array | Uint8Array).slice() as never;
    const hillQ = (base.land.hill as Int16Array).slice();
    const objs = new Map<string, LogRec[]>();
    const put = (r: LogRec) => { const key = recKey(r); (objs.get(key) ?? objs.set(key, []).get(key)!).push(r); };
    base.objects.forEach(put);
    for (const e of this.entries.slice(0, k)) {
      for (const d of e.land ?? []) {
        const a = (d.f === 'hill' ? hillQ : land[d.f as typeof FIELDS[number]])!;
        d.i.forEach((c, j) => { a[c] = d.v[j]; });
      }
      for (const key of e.remove ?? []) objs.get(key)?.pop();
      (e.add ?? []).forEach(put);
    }
    land.hill = Float32Array.from(hillQ, (q) => q / 1024);
    land.flow = like.flow.slice();
    return { land, objects: [...objs.values()].flat() };
  }

  /** Put an island on show at once: its land rebuilt whole, its objects in place, no edit effects. */
  private stage(land: Snap, recs: Rec[]) {
    const { world, objects, fx } = this.d, was = fx.enabled;
    fx.enabled = false;
    try {
      objects.clear();
      world.restore(land); world.solveWater(); world.updatePlateau();
      for (const r of recs) objects.add(r);
      this.d.rebuild();
    } finally { fx.enabled = was; }
  }

  /** Show the island as it was at point `k` (the real one is held aside the first time). */
  show(k: number) {
    const { world, objects } = this.d;
    this.real ??= { land: world.snapshot(), recs: objects.records, ids: objects.idCursor };
    const then = this.stateAt(k, this.real.land);
    const recs = then.objects.map((r, i) => ({ ...r, id: THEN_IDS + i }) as Rec);
    this.stage(then.land, recs);
    this.shown = { k, recs };
  }

  /** Put the real island back exactly (ids and all), and stop holding it. */
  restore() {
    if (!this.real) return;
    const { land, recs, ids } = this.real;
    this.stage(land, recs);
    this.d.objects.idCursor = ids;
    this.real = null; this.shown = null;
  }

  /**
   * A script that grows the shown island into the real one over `frames` frames, from `center` (world x, z): call it
   * with each frame's number before the frame renders. It holds on "then" for the first quarter, grows over the next
   * 40% (an eased ring spreading out), and holds on "now" for the rest while the effects settle.
   */
  grow(frames: number, center: { x: number; z: number }) {
    if (!this.real || !this.shown) return () => {};
    const { world, objects } = this.d, real = this.real, shown = this.shown;
    // what differs, each with its distance from the middle of the shot
    type Step = { d: number; run: () => void };
    const steps: Step[] = [];
    const dist = (x: number, z: number) => Math.hypot(x - center.x, z - center.z);
    for (const f of FIELDS) {
      const now = real.land[f]!, live = world[f];
      for (let i = 0; i < now.length; i++) if (live[i] !== now[i]) {
        const v = now[i];
        steps.push({ d: dist((i % N) + 0.5 - HALF, Math.floor(i / N) + 0.5 - HALF), run: () => { live[i] = v; } });
      }
    }
    for (let i = 0; i < real.land.hill.length; i++) if (world.hill[i] !== real.land.hill[i]) {
      const v = real.land.hill[i];
      steps.push({ d: dist((i % HN) / K - HALF, Math.floor(i / HN) / K - HALF), run: () => { world.hill[i] = v; } });
    }
    // objects: what's here now and wasn't then arrives; what was then and isn't now leaves; the rest stays
    const then = new Map<string, Rec[]>();
    for (const r of shown.recs) { const k = recKey(r); (then.get(k) ?? then.set(k, []).get(k)!).push(r); }
    for (const r of real.recs) {
      const same = then.get(recKey(r));
      if (same?.length) { same.pop(); continue; }
      steps.push({ d: dist(r.x, r.z), run: () => objects.add(r) });
    }
    for (const rs of then.values()) for (const r of rs) steps.push({ d: dist(r.x, r.z), run: () => objects.remove(r.id) });
    steps.sort((a, b) => a.d - b.d);

    const reach = steps.length ? steps[steps.length - 1].d + 0.01 : 0;
    const start = Math.round(frames * 0.25), span = Math.max(1, Math.round(frames * 0.4));
    let next = 0;
    return (frame: number) => {
      if (frame < start || next >= steps.length) return;
      const u = Math.min(1, (frame - start + 1) / span), e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
      const r = e * reach;
      const from = next;
      while (next < steps.length && (steps[next].d <= r || u >= 1)) steps[next++].run();
      if (next > from) this.d.landChanged(); // (the land refresh diffs what changed; objects did their own)
    };
  }
}

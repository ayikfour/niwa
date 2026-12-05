import type { Objects, Rec } from './objects';
import type { World } from './world';

/**
 * The edit log: an always-on, invisible record of how the island was built, kept so it can be played back later
 * (a build story, a before and after). It watches the island's state rather than the edit commands: right after
 * each change (an edit, undo or redo), and a few times a second while a stroke is being dragged, it notes what
 * differs from what it saw last: the land cells that changed and the objects that came or went, with the time and
 * where the camera was. Mid-stroke samples are what let a sculpting stroke play back as it was drawn.
 *
 * The log is a list of segments, each starting from a whole copy of the island (its keyframe). On loading, the log
 * carries on its last segment if the island is still the one it ended on (a fingerprint of the land and objects);
 * otherwise, and when the island is reset, it starts a new one. It lives in IndexedDB, written in small batches.
 */

/** The land the log keeps: the save's own fields (everything else is worked out from them). */
const FIELDS = ['h', 'land', 'surf', 'hint', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal', 'ground', 'plant'] as const;
type Field = typeof FIELDS[number] | 'hill';
type Cells = Int8Array | Uint8Array | Int16Array;
/** Hill heights are kept as the save keeps them (1/1024-unit steps), so a reloaded island matches exactly. */
const HILL_Q = 1024;

/** What changed in one field: the cells (indices) and their new values. */
export interface FieldDiff { f: Field; i: Uint16Array; v: Cells }
/** An object as the log knows it: what it is and where, without its id (ids change from one load to the next). */
export type LogRec = Omit<Rec, 'id'>;
export interface Entry {
  seg: number;
  /** Milliseconds since 1970. */
  t: number;
  land?: FieldDiff[];
  add?: LogRec[];
  /** The objects that went, by their key (see `recKey`). */
  remove?: string[];
  /** Where the camera looked: its target and which of the four quarter-turns. */
  cam: [number, number, number];
  /** Sampled mid-stroke (more of the same stroke follows). */
  mid?: true;
}
export interface Segment {
  id?: number;
  started: number;
  /** The island when the segment began. */
  base: { land: Record<Field, Cells>; objects: LogRec[] };
}

/** An object's key: what it is, where, how it's turned and sized, at the precision the save keeps. */
const r3 = (v: number) => Math.round(v * 1000) / 1000;
export function recKey(r: LogRec) {
  return `${r.item}|${r3(r.x)}|${r3(r.z)}|${r.rot & 3}|${r.seed}|${r.h && r.h > 0 ? r3(r.h) : ''}|${r.s && r.s > 0 ? r3(r.s) : ''}|${r.b?.join(',') ?? ''}`;
}
const strip = ({ id: _id, ...r }: Rec): LogRec => r;

/** Mid-stroke, the land is sampled this often (ms). */
const STROKE_MS = 150;
/** Buffered entries are written this long after the last one (ms). */
const FLUSH_MS = 1200;
const DB = 'niwa-log';

function openDb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => {
      const db = q.result;
      db.createObjectStore('segments', { keyPath: 'id', autoIncrement: true });
      db.createObjectStore('entries', { autoIncrement: true }).createIndex('seg', 'seg');
      db.createObjectStore('state');
    };
    q.onsuccess = () => res(q.result);
    q.onerror = () => rej(q.error);
  });
}
const done = (tx: IDBTransaction) => new Promise<void>((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(tx.error); });
const req = <T>(r: IDBRequest<T>) => new Promise<T>((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export class EditLog {
  /** The land as last logged (hills quantized), and the objects by key (a key can stand more than once). */
  private last = {} as Record<Field, Cells>;
  private seen = new Map<string, number>();
  private db: IDBDatabase | null = null;
  private seg = 0;
  private buffer: Entry[] = [];
  private dirty = false;
  private lastSample = 0;
  private flushTimer = 0;
  private fresh = true;
  /** Set when the island was replaced wholesale (a reset): the next sample starts a new segment. */
  private restart = false;
  /** A segment is being begun (batches wait for it). */
  private opening = false;
  /** Goes up with each thing logged (what reads the log knows when to read it again). */
  version = 0;
  /** The island as it loaded: a new segment from `start` begins here, even if edits came while the log opened. */
  private initial: { base: Segment['base']; print: string };

  constructor(private world: World, private objects: Objects, private camera: () => [number, number, number]) {
    this.copyLand(this.last);
    for (const r of objects.records) this.count(recKey(r), 1);
    this.initial = { base: this.baseNow(), print: this.print(this.last, this.seen) };
  }

  /** Open the log and pick up where it left off (or begin a segment). Fails quietly: then nothing is logged. */
  async start() {
    try {
      this.db = await openDb();
      const tail = await req(this.db.transaction('state').objectStore('state').get('tail')) as { seg: number; print: string } | undefined;
      if (tail && tail.print === this.initial.print) { this.seg = tail.seg; this.fresh = false; for (const e of this.buffer) e.seg = tail.seg; }
      else await this.newSegment(this.initial.base, this.initial.print);
      if (this.buffer.length) this.later();
    } catch { this.db = null; }
    addEventListener('pagehide', () => void this.flush());
    document.addEventListener('visibilitychange', () => { if (document.hidden) void this.flush(); });
  }

  /** The island changed (an edit, undo or redo): note it on the next tick. */
  changed() { this.dirty = true; }
  /** The island was cleared back to meadow: what follows is a new story. */
  reset() { this.dirty = true; this.restart = true; }

  /** Every frame. `stroking`: a stroke is being dragged (the land is sampled as it goes). */
  tick(now: number, stroking: boolean) {
    if (!this.dirty && !(stroking && now - this.lastSample >= STROKE_MS)) return;
    const mid = stroking && !this.dirty;
    this.dirty = false; this.lastSample = now;
    if (this.restart) {
      this.restart = false; this.copyLand(this.last); this.seen.clear();
      for (const r of this.objects.records) this.count(recKey(r), 1);
      void this.newSegment(this.baseNow(), this.print(this.last, this.seen));
      return;
    }
    const e = this.diff(mid);
    if (e) { this.buffer.push(e); this.version++; this.later(); }
  }

  /** How much is logged (for the debug handle). */
  async stats() {
    if (!this.db) return { on: false };
    const tx = this.db.transaction(['segments', 'entries']);
    const [segments, entries] = await Promise.all([req(tx.objectStore('segments').count()), req(tx.objectStore('entries').count())]);
    return { on: true, segment: this.seg, segments, entries: entries + this.buffer.length, unwritten: this.buffer.length };
  }
  /** Is there anything in this segment yet (without reading it)? */
  async any() {
    if (this.buffer.some((e) => e.seg === this.seg)) return true;
    return !!this.db && await req(this.db.transaction('entries').objectStore('entries').index('seg').count(this.seg)) > 0;
  }
  /** A segment and its entries, in order (what a replay reads). */
  async read(seg = this.seg): Promise<{ segment: Segment; entries: Entry[] } | null> {
    await this.flush();
    if (!this.db) return null;
    const tx = this.db.transaction(['segments', 'entries']);
    const segment = await req(tx.objectStore('segments').get(seg)) as Segment | undefined;
    if (!segment) return null;
    const entries = await req(tx.objectStore('entries').index('seg').getAll(seg)) as Entry[];
    return { segment, entries };
  }

  // ---------- inside ----------
  private copyLand(out: Record<Field, Cells>) {
    for (const f of FIELDS) out[f] = this.world[f].slice();
    out.hill = Int16Array.from(this.world.hill, (v) => Math.round(v * HILL_Q));
  }
  private count(k: string, d: number) {
    const n = (this.seen.get(k) ?? 0) + d;
    if (n > 0) this.seen.set(k, n); else this.seen.delete(k);
  }

  private diff(mid: boolean): Entry | null {
    const land: FieldDiff[] = [];
    for (const f of [...FIELDS, 'hill'] as Field[]) {
      const was = this.last[f], idx: number[] = [];
      if (f === 'hill') {
        const hill = this.world.hill;
        for (let i = 0; i < hill.length; i++) { const q = Math.round(hill[i] * HILL_Q); if (q !== was[i]) { idx.push(i); was[i] = q; } }
      } else {
        const now = this.world[f];
        for (let i = 0; i < now.length; i++) if (now[i] !== was[i]) { idx.push(i); was[i] = now[i]; }
      }
      if (!idx.length) continue;
      const i = Uint16Array.from(idx), v = new (was.constructor as new (n: number) => Cells)(idx.length);
      idx.forEach((c, j) => { v[j] = was[c]; });
      land.push({ f, i, v });
    }
    // objects: what's here now against what was, by key
    const now = new Map<string, { n: number; rec: Rec }>();
    for (const r of this.objects.records) { const k = recKey(r), o = now.get(k); if (o) o.n++; else now.set(k, { n: 1, rec: r }); }
    const add: LogRec[] = [], remove: string[] = [];
    for (const [k, n] of this.seen) for (let j = (now.get(k)?.n ?? 0); j < n; j++) remove.push(k);
    for (const [k, { n, rec }] of now) for (let j = this.seen.get(k) ?? 0; j < n; j++) add.push(strip(rec));
    if (!land.length && !add.length && !remove.length) return null;
    for (const k of remove) this.count(k, -1);
    for (const r of add) this.count(recKey(r), 1);
    const e: Entry = { seg: this.seg, t: Date.now(), cam: this.camera() };
    if (land.length) e.land = land;
    if (add.length) e.add = add;
    if (remove.length) e.remove = remove;
    if (mid) e.mid = true;
    return e;
  }

  /** The island as last seen, as a segment's starting copy. */
  private baseNow(): Segment['base'] {
    const land = {} as Record<Field, Cells>;
    for (const f of [...FIELDS, 'hill'] as Field[]) land[f] = this.last[f].slice();
    return { land, objects: this.objects.records.map(strip) };
  }

  /** Begin a segment from `base` (whose fingerprint is `print`); what's noted after it belongs to it. */
  private async newSegment(base: Segment['base'], print: string) {
    this.fresh = true; this.version++;
    if (!this.db) return;
    await this.flush(); // what came before belongs to the old segment
    const pending = this.buffer.length; // (none, unless noted while that wrote)
    this.opening = true;
    try {
      const tx = this.db.transaction(['segments', 'state'], 'readwrite');
      const id = await req(tx.objectStore('segments').add({ started: Date.now(), base } as Segment)) as number;
      tx.objectStore('state').put({ seg: id, print }, 'tail');
      await done(tx);
      this.seg = id; this.version++;
      this.buffer.forEach((e, i) => { if (i >= pending || e.seg === 0) e.seg = id; });
    } finally { this.opening = false; }
    if (this.buffer.length) this.later();
  }

  private later() { clearTimeout(this.flushTimer); this.flushTimer = window.setTimeout(() => void this.flush(), FLUSH_MS); }

  /** Write what's buffered, with the fingerprint of the island it leaves off at. */
  async flush() {
    clearTimeout(this.flushTimer);
    if (!this.db || !this.buffer.length || this.opening) return;
    const batch = this.buffer; this.buffer = [];
    try {
      const tx = this.db.transaction(['entries', 'state'], 'readwrite'), store = tx.objectStore('entries');
      for (const e of batch) store.add(e);
      tx.objectStore('state').put({ seg: this.seg, print: this.print(this.last, this.seen) }, 'tail');
      await done(tx);
    } catch { this.buffer.unshift(...batch); }
  }

  /** A fingerprint of an island (FNV-1a over its land and its objects' keys). */
  private print(land: Record<Field, Cells>, seen: Map<string, number>) {
    let h = 0x811c9dc5;
    const mixByte = (b: number) => { h ^= b; h = Math.imul(h, 0x01000193); };
    for (const f of [...FIELDS, 'hill'] as Field[]) {
      const a = land[f], u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
      if ((f === 'ground' || f === 'plant') && u.every((b) => b === 0)) continue; // (added later: while it's empty, an island logged before it carries on)
      for (let i = 0; i < u.length; i++) mixByte(u[i]);
    }
    for (const k of [...seen.keys()].sort()) { const n = seen.get(k)!; for (let i = 0; i < k.length; i++) mixByte(k.charCodeAt(i) & 255); mixByte(n & 255); }
    return (h >>> 0).toString(16);
  }

  /** True when this load began a new segment (rather than carrying on the last one). */
  get began() { return this.fresh; }
}

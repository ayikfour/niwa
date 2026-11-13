import { hash3 } from '../render/shared';

/** Island size in tiles. Tile (x, z) covers world [x - HALF, x - HALF + 1] × [z - HALF, z - HALF + 1]. */
export const N = 32;
export const HALF = N / 2;
/** Height of one terrain step, in world units (= 12 art pixels). */
export const LH = 0.75;
export const MAX_LEVEL = 4;
/** Lowest level the ground can be dug to (still above the island's underside). */
export const MIN_LEVEL = -2;
/** How far the island's earth reaches below level 0. */
export const DEPTH = 3;
/** Water surface and river bed, below the tile's ground level. */
export const WATER_DROP = 0.12, BED_DROP = 0.42;
/**
 * Hills: a smooth height offset sampled K times per tile edge on a (HN × HN) grid of tile corners and
 * sub-corners, added to each tile's plateau level. Plateau levels make cliffs; hills make slopes.
 */
export const K = 4, HN = N * K + 1;
/** How far hills may rise above / sink below a tile's plateau level (world units). */
export const HILL_MAX = 3, HILL_MIN = -1.5;

export enum Surface { Grass = 0, Dirt = 1, Stone = 2, Water = 3 }
/** Neighbour directions; a tile's `flow` is an index into this list (-1 = still water / none). */
export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
export const dirIndex = (dx: number, dz: number) => DIRS.findIndex(([x, z]) => x === dx && z === dz);

/** Everything about the land itself (not the placed objects): what undo snapshots. */
export interface Snap { h: Int8Array; surf: Uint8Array; flow: Int8Array; spring: Uint8Array; bridge: Uint8Array; fence: Uint8Array; hint: Int8Array; hill: Float32Array }

export class World {
  readonly h = new Int8Array(N * N);
  readonly surf = new Uint8Array(N * N);
  /** Water flow direction per tile (index into DIRS), -1 for still water. Derived: see solveWater(). */
  readonly flow = new Int8Array(N * N).fill(-1);
  /** 1 where a stream rises (derived). */
  readonly spring = new Uint8Array(N * N);
  /** The drag direction water was painted in (index into DIRS, -1 none): breaks ties on flat ground. */
  readonly hint = new Int8Array(N * N).fill(-1);
  /** Bridge over a water tile: 0 none, 1 runs along x, 2 runs along z. */
  readonly bridge = new Uint8Array(N * N);
  /** 1 where a fence post stands; rails join posts on neighbouring tiles at the same level. */
  readonly fence = new Uint8Array(N * N);
  /** Hill height offsets on the HN × HN sample grid (see K). */
  readonly hill = new Float32Array(HN * HN);

  inBounds(x: number, z: number) { return x >= 0 && z >= 0 && x < N && z < N; }
  idx(x: number, z: number) { return z * N + x; }
  level(x: number, z: number) { return this.inBounds(x, z) ? this.h[this.idx(x, z)] : -99; }
  surface(x: number, z: number) { return this.surf[this.idx(x, z)] as Surface; }
  isWater(x: number, z: number) { return this.inBounds(x, z) && this.surf[this.idx(x, z)] === Surface.Water; }
  isPath(x: number, z: number) { if (!this.inBounds(x, z)) return false; const s = this.surf[this.idx(x, z)]; return s === Surface.Dirt || s === Surface.Stone; }
  flowOf(x: number, z: number) { return this.flow[this.idx(x, z)]; }
  /** Water on (x, z) pours over its side `d`: off the island, or down onto lower ground or water. */
  spills(x: number, z: number, d: number) {
    if (!this.isWater(x, z)) return false;
    const nx = x + DIRS[d][0], nz = z + DIRS[d][1];
    return !this.inBounds(nx, nz) || this.h[this.idx(nx, nz)] < this.h[this.idx(x, z)];
  }
  hasFence(x: number, z: number) { return this.inBounds(x, z) && this.fence[this.idx(x, z)] === 1; }
  /** Plateau height of the tile (its level, without hills; the bank height for water tiles). */
  topY(x: number, z: number) { return this.level(x, z) * LH; }
  /** Hill offset at a world position (bilinear between samples). */
  hillAt(wx: number, wz: number) {
    const gx = Math.max(0, Math.min(HN - 1.0001, (wx + HALF) * K)), gz = Math.max(0, Math.min(HN - 1.0001, (wz + HALF) * K));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, H = this.hill, i = iz * HN + ix;
    return (H[i] * (1 - fx) + H[i + 1] * fx) * (1 - fz) + (H[i + HN] * (1 - fx) + H[i + HN + 1] * fx) * fz;
  }
  waterY(x: number, z: number) { return this.topY(x, z) - WATER_DROP; }
  /** Height of the visible ground surface: the river bed for water tiles. */
  groundY(x: number, z: number) { return this.isWater(x, z) ? this.topY(x, z) - BED_DROP : this.topY(x, z); }

  /** World position → tile coordinates. */
  tileAt(wx: number, wz: number) { return [Math.floor(wx + HALF), Math.floor(wz + HALF)] as const; }
  /** Ground height under a world position: the tile's plateau level plus the hills there. */
  heightAt(wx: number, wz: number) { const [x, z] = this.tileAt(wx, wz); return this.inBounds(x, z) ? this.topY(x, z) + this.hillAt(wx, wz) : 0; }
  /** The visible ground surface at a world position (river beds on water tiles); -Infinity off the island. */
  surfaceY(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.inBounds(x, z) ? this.groundY(x, z) + this.hillAt(wx, wz) : -Infinity;
  }
  /**
   * Where a ray first meets the ground: march along it through the band the land can occupy, then bisect
   * the step where it dipped below the surface (cliff faces included). Far cheaper than intersecting the
   * terrain mesh's triangles. Returns null if it misses the island.
   */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
    if (dy >= -1e-4) return null;
    const top = MAX_LEVEL * LH + HILL_MAX + 0.01, bottom = MIN_LEVEL * LH - BED_DROP + HILL_MIN - 0.01;
    const t0 = (top - oy) / dy, t1 = (bottom - oy) / dy, step = 0.04;
    const below = (t: number) => oy + dy * t <= this.surfaceY(ox + dx * t, oz + dz * t);
    let prev = t0;
    for (let t = t0; t <= t1; t += step) {
      if (below(t)) {
        let a = prev, b = t;
        for (let i = 0; i < 10; i++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
        return [ox + dx * b, oy + dy * b, oz + dz * b] as const;
      }
      prev = t;
    }
    return null;
  }
  /** True where a tile has hills on it (any corner or sub-corner off its plateau). */
  hilly(x: number, z: number) { const [lo, hi] = this.hillRange(x, z, x, z); return Math.max(-lo, hi) > 0.04; }
  /** Highest and lowest hill offset over a rectangle of tiles (inclusive tile corners). */
  hillRange(x0: number, z0: number, x1: number, z1: number) {
    let lo = Infinity, hi = -Infinity;
    for (let gz = Math.max(0, z0 * K); gz <= Math.min(HN - 1, (z1 + 1) * K); gz++)
      for (let gx = Math.max(0, x0 * K); gx <= Math.min(HN - 1, (x1 + 1) * K); gx++) { const v = this.hill[gz * HN + gx]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [lo, hi] as const;
  }

  snapshot(): Snap {
    return { h: this.h.slice(), surf: this.surf.slice(), flow: this.flow.slice(), spring: this.spring.slice(), bridge: this.bridge.slice(), fence: this.fence.slice(), hint: this.hint.slice(), hill: this.hill.slice() };
  }
  restore(s: Snap) {
    this.h.set(s.h); this.surf.set(s.surf); this.flow.set(s.flow); this.spring.set(s.spring);
    this.bridge.set(s.bridge); this.fence.set(s.fence); this.hint.set(s.hint);
    if (s.hill) this.hill.set(s.hill); else this.hill.fill(0);
  }

  /**
   * Work out how all water moves, from the land alone. Water at one level forms a body; a body
   * with somewhere to pour (a lower neighbour, or the island edge) runs toward its nearest spill,
   * one without stays still. Ties go to the direction the water was painted in. A stream rises
   * (spring) at the upper end of a line of flowing water that nothing feeds.
   */
  solveWater() {
    const dist = new Int16Array(N * N).fill(-1), queue: number[] = [];
    this.flow.fill(-1); this.spring.fill(0);
    const pick = (i: number, ok: (d: number) => boolean) => {
      const h = this.hint[i];
      if (h >= 0 && ok(h)) return h;
      for (let d = 0; d < 4; d++) if (ok(d)) return d;
      return -1;
    };
    for (let i = 0; i < N * N; i++) {
      if (this.surf[i] !== Surface.Water) continue;
      const x = i % N, z = (i / N) | 0, d = pick(i, (d) => this.spills(x, z, d));
      if (d >= 0) { this.flow[i] = d; dist[i] = 0; queue.push(i); }
    }
    const body = (i: number, d: number) => {
      const x = i % N + DIRS[d][0], z = ((i / N) | 0) + DIRS[d][1];
      if (!this.isWater(x, z)) return -1;
      const j = this.idx(x, z);
      return this.h[j] === this.h[i] ? j : -1;
    };
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      for (let d = 0; d < 4; d++) { const j = body(i, d); if (j >= 0 && dist[j] < 0) { dist[j] = dist[i] + 1; queue.push(j); } }
    }
    for (let i = 0; i < N * N; i++) {
      if (dist[i] <= 0) continue;
      this.flow[i] = pick(i, (d) => { const j = body(i, d); return j >= 0 && dist[j] === dist[i] - 1; });
    }
    for (let i = 0; i < N * N; i++) {
      if (this.flow[i] < 0) continue;
      const x = i % N, z = (i / N) | 0;
      let mates = 0, fed = false;
      for (let d = 0; d < 4; d++) {
        const nx = x + DIRS[d][0], nz = z + DIRS[d][1];
        if (!this.isWater(nx, nz)) continue;
        const j = this.idx(nx, nz);
        if (this.h[j] > this.h[i]) fed = true; // water pours in from above
        else if (this.h[j] === this.h[i]) { mates++; if (this.flow[j] === dirIndex(-DIRS[d][0], -DIRS[d][1])) fed = true; }
      }
      if (!fed && mates <= 1) this.spring[i] = 1;
    }
  }
  static same(a: Snap, b: Snap) {
    return (Object.keys(a) as (keyof Snap)[]).every((k) => a[k].every((v, i) => v === b[k][i]));
  }

  /** The starter landscape: a two-step hill at the back left and a low plateau at the back right. */
  static starter() {
    const w = new World();
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const wobble = (hash3(x, z, 0, 11) - 0.5) * 1.4;
      const dHill = Math.hypot(x - 6, z - 6) + wobble;
      const dPlat = Math.hypot((x - 25) * 0.8, z - 5) + wobble;
      let lv = 0;
      if (dHill < 4.2) lv = 2; else if (dHill < 7.6) lv = 1;
      if (dPlat < 4.6) lv = Math.max(lv, 1);
      w.h[w.idx(x, z)] = lv;
    }
    return w;
  }
}

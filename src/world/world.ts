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
/**
 * Plateaus: tile levels turned into a soft, organic height field on a finer grid (K2 samples per tile edge).
 * Levels are looked up through a gentle noise warp (edges wander, corners round off), averaged over a small
 * disc and pushed through a steep S-curve: a steep face with a rounded grassy lip and a soft foot.
 * Next to water the steps stay exact (vertical banks), until water learns to follow the land.
 */
export const K2 = 8, GN = N * K2 + 1;
/** Warp amplitude (tiles) and frequency (per tile) of plateau outlines; softening radius (tiles). */
const WARP = 0.42, WARP_F = 0.75, SOFT_R = 0.36;
/** Bumps on cliff faces (world units) and how far from water steps stay exact (tiles). */
const ROUGH = 0.08, EXACT_NEAR_WATER = 0.45;

/** Smooth value noise in [0, 1) from integer hashes (deterministic: the land must rebuild identically). */
function vnoise(x: number, y: number, salt: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(xi, yi, 0, salt), b = hash3(xi + 1, yi, 0, salt), c = hash3(xi, yi + 1, 0, salt), d = hash3(xi + 1, yi + 1, 0, salt);
  const u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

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
  /** 1 under buildings (kept by Objects): the plateau stays an exact, flat pad there. Not part of the land's undo. */
  readonly pinned = new Uint8Array(N * N);
  /** Hill height offsets on the HN × HN sample grid (see K). */
  readonly hill = new Float32Array(HN * HN);
  // Plateau field (derived from levels and water by updatePlateau, never saved), GN × GN samples:
  /** Soft plateau height (world units, no hills). */
  readonly plat = new Float32Array(GN * GN);
  /** Top of the nearest cliff face above a sample (world units): where the rock texture starts. */
  readonly lip = new Float32Array(GN * GN);
  /** 1 = soft plateau, 0 = exact tile step (next to water); blended in between. */
  readonly soft = new Float32Array(GN * GN);
  /** The ground surface at each sample (the tile the sample opens: its lower-right tile), for normals and shading. */
  readonly G = new Float32Array(GN * GN);
  private wdist = new Float32Array(GN * GN);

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
  /** Ground height under a world position: plateau plus hills (the bank height on water tiles). */
  heightAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    if (!this.inBounds(x, z)) return 0;
    return this.isWater(x, z) ? this.topY(x, z) + this.hillAt(wx, wz) : this.landY(x, z, wx, wz) + this.hillAt(wx, wz);
  }
  /** Steepness of the ground at a point: rise per unit (0 = flat; ~1.2 and up reads as a cliff face). */
  slopeAt(wx: number, wz: number) {
    const e = 0.12;
    return Math.hypot(this.heightAt(wx + e, wz) - this.heightAt(wx - e, wz), this.heightAt(wx, wz + e) - this.heightAt(wx, wz - e)) / (2 * e);
  }
  /** Distance (in samples) from every sample to the nearest water tile: a two-pass chamfer transform. */
  private waterDistance() {
    const D = this.wdist, R2 = Math.SQRT2;
    for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
      // a sample is "in" water if any tile it touches is water
      let w = false;
      for (let tz = Math.ceil(gz / K2) - 1; tz <= Math.floor(gz / K2) && !w; tz++) for (let tx = Math.ceil(gx / K2) - 1; tx <= Math.floor(gx / K2); tx++) if (this.isWater(tx, tz)) { w = true; break; }
      D[gz * GN + gx] = w ? 0 : 1e9;
    }
    for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
      const i = gz * GN + gx; let d = D[i];
      if (gx > 0) d = Math.min(d, D[i - 1] + 1);
      if (gz > 0) { d = Math.min(d, D[i - GN] + 1); if (gx > 0) d = Math.min(d, D[i - GN - 1] + R2); if (gx < GN - 1) d = Math.min(d, D[i - GN + 1] + R2); }
      D[i] = d;
    }
    for (let gz = GN - 1; gz >= 0; gz--) for (let gx = GN - 1; gx >= 0; gx--) {
      const i = gz * GN + gx; let d = D[i];
      if (gx < GN - 1) d = Math.min(d, D[i + 1] + 1);
      if (gz < GN - 1) { d = Math.min(d, D[i + GN] + 1); if (gx < GN - 1) d = Math.min(d, D[i + GN + 1] + R2); if (gx > 0) d = Math.min(d, D[i + GN - 1] + R2); }
      D[i] = d;
    }
  }

  /** Recompute the plateau field and ground samples over a block of tiles (default: the whole island). */
  updatePlateau(tx0 = 0, tz0 = 0, tx1 = N - 1, tz1 = N - 1) {
    this.waterDistance();
    const lv = (px: number, pz: number) => this.h[Math.max(0, Math.min(N - 1, Math.floor(pz + HALF))) * N + Math.max(0, Math.min(N - 1, Math.floor(px + HALF)))];
    const ring = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4) * SOFT_R, Math.sin(k * Math.PI / 4) * SOFT_R]);
    const gx0 = Math.max(0, (tx0 - 1) * K2), gx1 = Math.min(GN - 1, (tx1 + 2) * K2), gz0 = Math.max(0, (tz0 - 1) * K2), gz1 = Math.min(GN - 1, (tz1 + 2) * K2);
    for (let gz = gz0; gz <= gz1; gz++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
        // steps stay exact right next to water
        const dw = this.wdist[i] / K2;
        const sw = Math.min(1, Math.max(0, (dw - EXACT_NEAR_WATER * 0.5) / (EXACT_NEAR_WATER * 0.5)));
        this.soft[i] = this.touchesPinned(gx, gz) ? 0 : sw * sw * (3 - 2 * sw);
        // warped, softened level
        // two octaves: broad bays and headlands, plus a finer wobble so long edges never read as straight
        const wx = x + WARP * ((vnoise(x * WARP_F, z * WARP_F, 71) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 74) * 2 - 1) * 0.35);
        const wz = z + WARP * ((vnoise(x * WARP_F, z * WARP_F, 72) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 75) * 2 - 1) * 0.35);
        let sum = lv(wx, wz), lo = sum, hi = sum;
        for (const [ox, oz] of ring) { const l = lv(wx + ox, wz + oz); sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l); }
        if (hi === lo) { this.plat[i] = lo * LH; this.lip[i] = lo * LH; continue; }
        const t = (sum / 9 - lo) / (hi - lo), u = Math.min(1, Math.max(0, (t - 0.25) / 0.5)), c = u * u * (3 - 2 * u);
        const bump = ROUGH * (vnoise(x * 5, z * 5, 73) * 2 - 1) * 4 * c * (1 - c) * (hi - lo);
        this.plat[i] = (lo + (hi - lo) * c) * LH + bump;
        this.lip[i] = hi * LH;
      }
    this.applyRamps(gx0, gz0, gx1, gz1);
    this.updateGround(gx0, gz0, gx1, gz1);
  }
  private touchesPinned(gx: number, gz: number) {
    for (let tz = Math.ceil(gz / K2) - 1; tz <= Math.floor(gz / K2); tz++) for (let tx = Math.ceil(gx / K2) - 1; tx <= Math.floor(gx / K2); tx++)
      if (this.inBounds(tx, tz) && this.pinned[this.idx(tx, tz)]) return true;
    return false;
  }
  /**
   * Where a path steps between neighbouring tiles one level apart, the two tiles become a ramp: the ground
   * eases from the upper tile's centre down to the lower one's (rock faces stay at the ramp's sides).
   */
  private applyRamps(gx0: number, gz0: number, gx1: number, gz1: number) {
    // a tile can top several ramps (a ridge with paths down both sides): each point takes the lowest candidate
    const ramp = new Map<number, number>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!this.rampTile(tx, tz)) continue;
      for (const [dx, dz] of DIRS) {
        const ux = tx + dx, uz = tz + dz;
        if (!this.isPath(ux, uz) || this.level(ux, uz) !== this.level(tx, tz) - 1) continue;
        const hi = this.level(tx, tz), cx = tx + 0.5 - HALF, cz = tz + 0.5 - HALF;
        const ax = Math.min(tx, ux) * K2, bx = (Math.max(tx, ux) + 1) * K2, az = Math.min(tz, uz) * K2, bz = (Math.max(tz, uz) + 1) * K2;
        for (let gz = Math.max(az, gz0); gz <= Math.min(bz, gz1); gz++) for (let gx = Math.max(ax, gx0); gx <= Math.min(bx, gx1); gx++) {
          const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
          const t = Math.min(1, Math.max(0, (x - cx) * dx + (z - cz) * dz)), e = t * t * (3 - 2 * t);
          const y = (hi - e) * LH, was = ramp.get(i);
          if (was === undefined || y < was) ramp.set(i, y);
          this.lip[i] = Math.max(this.lip[i], hi * LH);
        }
      }
    }
    for (const [i, y] of ramp) { this.plat[i] = y; this.soft[i] = 1; }
  }
  /** A path tile with a path on a neighbouring tile one level down (the top of a ramp), away from water. */
  private rampTile(tx: number, tz: number) {
    if (!this.isPath(tx, tz)) return false;
    return DIRS.some(([dx, dz]) => this.isPath(tx + dx, tz + dz) && this.level(tx + dx, tz + dz) === this.level(tx, tz) - 1);
  }
  /** Do two neighbouring tiles join by a ramp (both path, one level apart)? */
  ramp(ax: number, az: number, bx: number, bz: number) {
    return this.isPath(ax, az) && this.isPath(bx, bz) && Math.abs(this.level(ax, az) - this.level(bx, bz)) === 1;
  }
  /** Refresh the ground samples G over a block of samples (after hills or plateaus changed). */
  updateGround(gx0 = 0, gz0 = 0, gx1 = GN - 1, gz1 = GN - 1) {
    for (let gz = Math.max(0, gz0); gz <= Math.min(GN - 1, gz1); gz++) for (let gx = Math.max(0, gx0); gx <= Math.min(GN - 1, gx1); gx++) {
      const x = gx / K2 - HALF, z = gz / K2 - HALF;
      this.G[gz * GN + gx] = this.tileSurface(Math.min(N - 1, Math.floor(gx / K2)), Math.min(N - 1, Math.floor(gz / K2)), x, z);
    }
  }
  /** Bilinear lookup in a GN × GN field. */
  private field(f: Float32Array, wx: number, wz: number) {
    const gx = Math.max(0, Math.min(GN - 1.0001, (wx + HALF) * K2)), gz = Math.max(0, Math.min(GN - 1.0001, (wz + HALF) * K2));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, i = iz * GN + ix;
    return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fz) + (f[i + GN] * (1 - fx) + f[i + GN + 1] * fx) * fz;
  }
  /** Plateau height of land tile (tx, tz) at a point: the soft field, or the exact step next to water. */
  landY(tx: number, tz: number, wx: number, wz: number) {
    const s = this.field(this.soft, wx, wz), exact = this.topY(tx, tz);
    return s <= 0 ? exact : exact + (this.field(this.plat, wx, wz) - exact) * s;
  }
  /** Top of the cliff face above a point (for the rock texture). */
  lipAt(wx: number, wz: number) { return this.field(this.lip, wx, wz); }
  /** Surface of tile (tx, tz) at a point: its river bed if water, else plateau plus hills. */
  tileSurface(tx: number, tz: number, wx: number, wz: number) {
    return this.isWater(tx, tz) ? this.groundY(tx, tz) : this.landY(tx, tz, wx, wz) + this.hillAt(wx, wz);
  }
  /** The visible ground surface at a world position (river beds on water tiles); -Infinity off the island. */
  surfaceY(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.inBounds(x, z) ? this.tileSurface(x, z, wx, wz) : -Infinity;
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

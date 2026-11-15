import { TUNE } from '../tune';
import { hash3 } from '../render/shared';
import { CARVE, settle } from './hydro';

/** Island size in tiles. Tile (x, z) covers world [x - HALF, x - HALF + 1] × [z - HALF, z - HALF + 1]. */
export const N = 48;
export const HALF = N / 2;
/** The starter scene was laid out on a 32-tile island; it sits centred, this many tiles in from the edge. */
export const STARTER_AT = (N - 32) / 2;
/** Height of one terrain step, in world units (= 12 art pixels). */
export const LH = 0.75;
export const MAX_LEVEL = 4;
/** Lowest level the ground can be dug to (still above the island's underside). */
export const MIN_LEVEL = -2;
/** How far the island's earth reaches below level 0. */
export const DEPTH = 3;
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
 * Under buildings the ground stays an exact, flat pad; under painted water the curve is near-sheer (waterfalls).
 */
export const K2 = 8, GN = N * K2 + 1;
/** Warp frequency (per tile) of plateau outlines; the amplitude, softening, face slope and roughness are in TUNE.terrain. */
const WARP_F = 0.75;

/** Smooth value noise in [0, 1) from integer hashes (deterministic: the land must rebuild identically). */
export function vnoise(x: number, y: number, salt: number) {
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
  /** Water flow direction per tile (index into DIRS), -1 for still water. Derived: see hydro.settle(). */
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
  /** 1 = soft plateau, 0 = exact tile step (under buildings). */
  readonly soft = new Float32Array(GN * GN);
  /** The land surface at each sample, before any river bed is carved (plateau plus hills). */
  readonly G0 = new Float32Array(GN * GN);
  /** The ground surface at each sample (G0 minus the carved bed), for the ground mesh, normals and shading. */
  readonly G = new Float32Array(GN * GN);
  // Water (derived by hydro.settle from the land and the painted water, never saved):
  /** Per tile: 0 dry, 1 painted water, 2 a stream running on downhill from painted water. */
  readonly wet = new Uint8Array(N * N);
  /** Soft wet mask per sample (0..1; the shore lies around 0.4). */
  readonly wmask = new Float32Array(GN * GN);
  /** Water surface height per sample (NaN where there's no water). */
  readonly ws = new Float32Array(GN * GN).fill(NaN);
  /** Which way the water drains at each sample (strength = speed). */
  readonly wfx = new Float32Array(GN * GN);
  readonly wfz = new Float32Array(GN * GN);
  /** How deep the bed is carved at each sample. */
  readonly carve = new Float32Array(GN * GN);
  /** Sample block [x0, z0, x1, z1] (inclusive) the last settle wrote water into (everything outside is dry); null before the first. */
  waterBox: [number, number, number, number] | null = null;

  inBounds(x: number, z: number) { return x >= 0 && z >= 0 && x < N && z < N; }
  idx(x: number, z: number) { return z * N + x; }
  level(x: number, z: number) { return this.inBounds(x, z) ? this.h[this.idx(x, z)] : -99; }
  surface(x: number, z: number) { return this.surf[this.idx(x, z)] as Surface; }
  /** Water on the tile: painted, or a stream running on from it. */
  isWater(x: number, z: number) { return this.inBounds(x, z) && this.wet[this.idx(x, z)] > 0; }
  /** Water the player painted on the tile (what erase and the water brush work on). */
  isPainted(x: number, z: number) { return this.inBounds(x, z) && this.surf[this.idx(x, z)] === Surface.Water; }
  isPath(x: number, z: number) { if (!this.inBounds(x, z)) return false; const s = this.surf[this.idx(x, z)]; return s === Surface.Dirt || s === Surface.Stone; }
  flowOf(x: number, z: number) { return this.flow[this.idx(x, z)]; }
  /** Water on (x, z) pours off the island over its side `d` (falls inside the island are part of the surface). */
  spills(x: number, z: number, d: number) {
    return this.isWater(x, z) && !this.inBounds(x + DIRS[d][0], z + DIRS[d][1]);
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

  /** World position → tile coordinates. */
  tileAt(wx: number, wz: number) { return [Math.floor(wx + HALF), Math.floor(wz + HALF)] as const; }
  /** Ground height under a world position: plateau plus hills, less any carved river bed (from the ground samples). */
  heightAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.inBounds(x, z) ? this.field(this.G, wx, wz) : 0;
  }
  /** The land at a point before any bed is carved (bridge decks rest on it). */
  landAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.inBounds(x, z) ? this.landY(x, z, wx, wz) + this.hillAt(wx, wz) : 0;
  }
  /** Water surface at a point, or NaN where there's none (bilinear; any dry corner makes it dry). */
  waterAt(wx: number, wz: number) { return this.field(this.ws, wx, wz); }
  /** The soft wet mask at a point (0 dry … 1 open water; the shore is around 0.4). */
  wetAt(wx: number, wz: number) { return this.field(this.wmask, wx, wz); }
  /** Steepness of the ground at a point: rise per unit (0 = flat; ~1.2 and up reads as a cliff face). */
  slopeAt(wx: number, wz: number) {
    const G = this.G, gx = Math.max(1, Math.min(GN - 2, Math.round((wx + HALF) * K2))), gz = Math.max(1, Math.min(GN - 2, Math.round((wz + HALF) * K2))), i = gz * GN + gx;
    return Math.hypot(G[i + 1] - G[i - 1], G[i + GN] - G[i - GN]) * K2 / 2;
  }
  /** Plateau outline warp per sample (fixed: it depends only on position), filled on first use. */
  private static warpX: Float32Array | null = null;
  private static warpZ: Float32Array | null = null;
  private static warpAmp = NaN;
  private static warps() {
    const WARP = TUNE.terrain.edgeWander;
    if (!World.warpX || World.warpAmp !== WARP) {
      World.warpAmp = WARP;
      const X = new Float32Array(GN * GN), Z = new Float32Array(GN * GN);
      for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
        const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
        // two octaves: broad bays and headlands, plus a finer wobble so long edges never read as straight
        X[i] = x + WARP * ((vnoise(x * WARP_F, z * WARP_F, 71) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 74) * 2 - 1) * 0.35);
        Z[i] = z + WARP * ((vnoise(x * WARP_F, z * WARP_F, 72) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 75) * 2 - 1) * 0.35);
      }
      World.warpX = X; World.warpZ = Z;
    }
    return [World.warpX, World.warpZ!] as const;
  }
  /** Recompute the plateau field and ground samples over a block of tiles (default: the whole island). */
  updatePlateau(tx0 = 0, tz0 = 0, tx1 = N - 1, tz1 = N - 1) {
    const h = this.h, lv = (px: number, pz: number) => h[Math.max(0, Math.min(N - 1, Math.floor(pz + HALF))) * N + Math.max(0, Math.min(N - 1, Math.floor(px + HALF)))];
    const [WX, WZ] = World.warps(), T = TUNE.terrain, R = T.edgeSoftness;
    const RING = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4) * R, Math.sin(k * Math.PI / 4) * R]);
    const gx0 = Math.max(0, (tx0 - 1) * K2), gx1 = Math.min(GN - 1, (tx1 + 2) * K2), gz0 = Math.max(0, (tz0 - 1) * K2), gz1 = Math.min(GN - 1, (tz1 + 2) * K2);
    for (let gz = gz0; gz <= gz1; gz++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx, wx = WX[i], wz = WZ[i];
        this.soft[i] = this.touchesPinned(gx, gz) ? 0 : 1;
        // warped level, averaged over a small disc
        let sum = lv(wx, wz), lo = sum, hi = sum;
        for (const [ox, oz] of RING) { const l = lv(wx + ox, wz + oz); sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l); }
        if (hi === lo) { this.plat[i] = lo * LH; this.lip[i] = lo * LH; continue; }
        // a steep S-curve: rounded lip and soft foot on land; under painted water nearly a sheer drop, so a
        // river holds its level to the brink and falls (the brink still follows the same wandering outline)
        const t = (sum / 9 - lo) / (hi - lo), half = this.underWater(gx, gz) ? Math.min(0.07, T.faceSlope) : T.faceSlope;
        const u = Math.min(1, Math.max(0, (t - 0.5 + half) / (2 * half))), c = u * u * (3 - 2 * u);
        const bump = T.faceRoughness * (vnoise(x * 5, z * 5, 73) * 2 - 1) * 4 * c * (1 - c) * (hi - lo);
        this.plat[i] = (lo + (hi - lo) * c) * LH + bump;
        this.lip[i] = hi * LH;
      }
    this.applyRamps(gx0, gz0, gx1, gz1);
    this.updateGround(gx0, gz0, gx1, gz1);
  }
  /**
   * A sample inside painted water (every tile it touches is painted): the plateau step there is near-sheer, so
   * a river crossing a level change drops as a waterfall. Samples on a bank also touch dry land, so banks stay soft.
   */
  private underWater(gx: number, gz: number) {
    for (let tz = Math.ceil(gz / K2) - 1; tz <= Math.floor(gz / K2); tz++) for (let tx = Math.ceil(gx / K2) - 1; tx <= Math.floor(gx / K2); tx++)
      if (this.inBounds(tx, tz) && !this.isPainted(tx, tz)) return false;
    return true;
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
  /** Refresh the ground samples G0 and G over a block of samples (after hills, plateaus or water changed). */
  updateGround(gx0 = 0, gz0 = 0, gx1 = GN - 1, gz1 = GN - 1) {
    for (let gz = Math.max(0, gz0); gz <= Math.min(GN - 1, gz1); gz++) for (let gx = Math.max(0, gx0); gx <= Math.min(GN - 1, gx1); gx++) {
      const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
      // a sample on a tile edge takes the higher of the tiles it touches: at an exact step (a waterfall, a
      // building's pad) the brink belongs to the upper side, so water holds its level right to the edge
      let top = -Infinity;
      for (let tz = Math.max(0, Math.ceil(gz / K2) - 1); tz <= Math.min(N - 1, Math.floor(gz / K2)); tz++)
        for (let tx = Math.max(0, Math.ceil(gx / K2) - 1); tx <= Math.min(N - 1, Math.floor(gx / K2)); tx++) top = Math.max(top, this.landY(tx, tz, x, z));
      this.G0[i] = top + this.hillAt(x, z);
      this.G[i] = this.G0[i] - this.carve[i];
    }
  }
  /** Bilinear lookup in a GN × GN field. */
  field(f: Float32Array, wx: number, wz: number) {
    const gx = Math.max(0, Math.min(GN - 1.0001, (wx + HALF) * K2)), gz = Math.max(0, Math.min(GN - 1.0001, (wz + HALF) * K2));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, i = iz * GN + ix;
    return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fz) + (f[i + GN] * (1 - fx) + f[i + GN + 1] * fx) * fz;
  }
  /** Plateau height of tile (tx, tz) at a point: the soft field, or its exact level under a building. */
  landY(tx: number, tz: number, wx: number, wz: number) {
    const s = this.field(this.soft, wx, wz), exact = this.topY(tx, tz);
    return s <= 0 ? exact : exact + (this.field(this.plat, wx, wz) - exact) * s;
  }
  /** Top of the cliff face above a point (for the rock texture). */
  lipAt(wx: number, wz: number) { return this.field(this.lip, wx, wz); }
  /** Ground surface of tile (tx, tz) at a point: plateau plus hills, less the carved bed. */
  tileSurface(tx: number, tz: number, wx: number, wz: number) {
    return this.landY(tx, tz, wx, wz) + this.hillAt(wx, wz) - this.field(this.carve, wx, wz);
  }
  /** The visible ground surface at a world position; -Infinity off the island. */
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
    const top = MAX_LEVEL * LH + HILL_MAX + 0.01, bottom = MIN_LEVEL * LH - CARVE + HILL_MIN - 0.01;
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
   * Settle the land after any change to levels, paths, buildings or painted water: rebuild the plateau field,
   * then work out the water from it (see hydro.settle) and carve its bed into the ground.
   * A bounded region is for scratch worlds whose entire visible terrain and water lie within that region.
   */
  solveWater(region?: readonly [number, number, number, number]) {
    this.carve.fill(0);
    if (region) this.updatePlateau(...region);
    else this.updatePlateau();
    settle(this);
    if (region) this.updateGround((region[0] - 1) * K2, (region[1] - 1) * K2, (region[2] + 2) * K2, (region[3] + 2) * K2);
    else this.updateGround();
  }
  /**
   * Re-settle the water after a local land change (the plateau field is already up to date): the ground is
   * refreshed only where the carved bed moved. Returns the block of tiles whose ground or water changed, or
   * null if the water came out the same.
   */
  private static prev = { carve: new Float32Array(GN * GN), wmask: new Float32Array(GN * GN), ws: new Float32Array(GN * GN), wet: new Uint8Array(N * N) };
  resettle(): [number, number, number, number] | null {
    const P = World.prev, oc = P.carve, om = P.wmask, os = P.ws, ow = P.wet;
    oc.set(this.carve); om.set(this.wmask); os.set(this.ws); ow.set(this.wet);
    const sb = settle(this); // only samples in this block can have changed
    let x0 = GN, z0 = GN, x1 = -1, z1 = -1;
    if (sb) for (let gz = sb[1]; gz <= sb[3]; gz++) for (let gx = sb[0]; gx <= sb[2]; gx++) {
      const i = gz * GN + gx, a = os[i], b = this.ws[i];
      if (oc[i] === this.carve[i] && om[i] === this.wmask[i] && (a === b || (a !== a && b !== b))) continue;
      x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); z0 = Math.min(z0, gz); z1 = Math.max(z1, gz);
    }
    for (let t = 0; t < N * N; t++) {
      if (ow[t] === this.wet[t]) continue;
      const tx = t % N, tz = (t / N) | 0;
      x0 = Math.min(x0, tx * K2); x1 = Math.max(x1, (tx + 1) * K2); z0 = Math.min(z0, tz * K2); z1 = Math.max(z1, (tz + 1) * K2);
    }
    if (x1 < 0) return null;
    this.updateGround(x0, z0, x1, z1);
    return [Math.max(0, Math.floor(x0 / K2) - 1), Math.max(0, Math.floor(z0 / K2) - 1), Math.min(N - 1, Math.ceil(x1 / K2)), Math.min(N - 1, Math.ceil(z1 / K2))];
  }
  static same(a: Snap, b: Snap) {
    return (Object.keys(a) as (keyof Snap)[]).every((k) => a[k].every((v, i) => v === b[k][i]));
  }

  /** The starter landscape: a two-step hill at the back left and a low plateau at the back right. */
  static starter() {
    const w = new World();
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const wobble = (hash3(x, z, 0, 11) - 0.5) * 1.4, o = STARTER_AT;
      const dHill = Math.hypot(x - 6 - o, z - 6 - o) + wobble;
      const dPlat = Math.hypot((x - 25 - o) * 0.8, z - 5 - o) + wobble;
      let lv = 0;
      if (dHill < 4.2) lv = 2; else if (dHill < 7.6) lv = 1;
      if (dPlat < 4.6) lv = Math.max(lv, 1);
      w.h[w.idx(x, z)] = lv;
    }
    w.solveWater();
    return w;
  }
}

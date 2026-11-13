import { ITEMS, type ItemId } from '../objects/catalog';
import type { Objects, Rec } from './objects';
import { HALF, HILL_MAX, HILL_MIN, HN, K, LH, MAX_LEVEL, MIN_LEVEL, N, Surface, World } from './world';

/** Plants that may share a tile with a fence (small enough to grow between the rails). */
export const UNDER_FENCE: ItemId[] = ['flowers', 'tallGrass'];
/** Water brush radii (tiles from the centre tile) per width step: 1 tile, 3×3, rounded 5×5, rounded 7×7. */
export const WATER_R = [0, 1.5, 2.3, 3.2];
/** Tiles over which hill brushes fade out around a building. */
const BUILDING_MARGIN = 1.5;

/**
 * Editing the land: paths, water, fences, terrain height. Each op returns the placed objects it had
 * to sweep away (plants on a new path or water), so the caller can put them in the undo step.
 * Buildings are never disturbed: their tiles are skipped.
 */
export class Editor {
  constructor(readonly world: World, readonly objects: Objects) {}

  private building(x: number, z: number) { return this.objects.occupied(x, z); }

  /** Remove scatter objects standing on a tile (optionally keeping some kinds). */
  sweep(x: number, z: number, keep: ItemId[] = []): Rec[] {
    const out: Rec[] = [];
    for (const r of this.objects.records) {
      if (ITEMS[r.item].grid || keep.includes(r.item)) continue;
      const [tx, tz] = this.world.tileAt(r.x, r.z);
      if (tx === x && tz === z) { this.objects.remove(r.id); out.push(r); }
    }
    return out;
  }

  // ---------- paths & bridges ----------
  /** Lay path on a tile; over water it becomes a bridge running along `axis` (1 = x, 2 = z). */
  path(x: number, z: number, stone: boolean, axis: 1 | 2): Rec[] | null {
    const W = this.world;
    if (!W.inBounds(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z);
    if (W.isWater(x, z)) { if (W.bridge[i]) return null; W.bridge[i] = axis; return []; }
    const s = stone ? Surface.Stone : Surface.Dirt;
    if (W.surf[i] === s) return null;
    W.surf[i] = s;
    return this.sweep(x, z, W.fence[i] ? UNDER_FENCE : []);
  }

  // ---------- water ----------
  /** Turn a tile into water; `hint` is the direction it was painted in (flow is solved from the land). */
  water(x: number, z: number, hint = -1): Rec[] | null {
    const W = this.world;
    if (!W.inBounds(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z);
    if (W.isWater(x, z)) { if (hint >= 0) W.hint[i] = hint; return null; }
    if (W.hilly(x, z)) return null; // for now water only lies on flat plateaus (slopes come with the water rework)
    W.surf[i] = Surface.Water; W.hint[i] = hint; W.bridge[i] = 0; W.fence[i] = 0;
    return this.sweep(x, z);
  }

  /**
   * Tiles a water brush of width index `size` centred on tile (cx, cz) covers: one tile at size 0,
   * otherwise a rounded square. Wider brushes never climb above the centre tile's level.
   */
  brushTiles(cx: number, cz: number, size: number) {
    const W = this.world, r = WATER_R[size] ?? 0, out: [number, number][] = [], lv = W.level(cx, cz), k = Math.ceil(r);
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const x = cx + dx, z = cz + dz;
      if (Math.hypot(dx, dz) > r || !W.inBounds(x, z) || W.level(x, z) > lv) continue;
      out.push([x, z]);
    }
    return out;
  }
  /** Paint water with the brush; returns swept plants, or null if nothing changed. */
  paint(cx: number, cz: number, size: number, hint = -1): Rec[] | null {
    let changed = false;
    const out: Rec[] = [];
    for (const [x, z] of this.brushTiles(cx, cz, size)) { const r = this.water(x, z, hint); if (r) { changed = true; out.push(...r); } }
    return changed ? out : null;
  }

  // ---------- fences ----------
  /** Put a fence post on a tile (rails to neighbouring posts are drawn automatically). */
  fence(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.inBounds(x, z) || this.building(x, z) || W.isWater(x, z) || W.hasFence(x, z)) return null;
    W.fence[W.idx(x, z)] = 1;
    return this.sweep(x, z, UNDER_FENCE);
  }

  // ---------- terrain ----------
  /** Set a tile's ground level (water on it moves with the land). Buildings' tiles are left alone. */
  setLevel(x: number, z: number, lv: number) {
    const W = this.world;
    lv = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, lv));
    if (!W.inBounds(x, z) || this.building(x, z) || W.level(x, z) === lv) return false;
    W.h[W.idx(x, z)] = lv;
    return true;
  }

  // ---------- hills ----------
  /**
   * Hill samples the brushes must leave alone: under buildings (they need flat ground) and, until water
   * learns to sit on slopes, anywhere touching water.
   */
  private hillLocked(gx: number, gz: number) {
    const W = this.world;
    for (let tz = Math.ceil(gz / K) - 1; tz <= Math.floor(gz / K); tz++) for (let tx = Math.ceil(gx / K) - 1; tx <= Math.floor(gx / K); tx++) {
      if (!W.inBounds(tx, tz)) continue;
      if (W.isWater(tx, tz) || this.building(tx, tz)) return true;
    }
    return false;
  }
  /**
   * 0 at a building, rising to 1 by BUILDING_MARGIN tiles away: brushes fade out around buildings, so hills
   * slope down to meet them instead of swallowing them in a pit.
   */
  private nearBuilding(gx: number, gz: number) {
    const W = this.world, px = gx / K, pz = gz / K, m = Math.ceil(BUILDING_MARGIN);
    let d = Infinity;
    for (let tz = Math.floor(pz) - m - 1; tz <= Math.floor(pz) + m; tz++) for (let tx = Math.floor(px) - m - 1; tx <= Math.floor(px) + m; tx++) {
      if (!W.inBounds(tx, tz) || !this.building(tx, tz)) continue;
      const dx = Math.max(tx - px, 0, px - (tx + 1)), dz = Math.max(tz - pz, 0, pz - (tz + 1));
      d = Math.min(d, Math.hypot(dx, dz));
    }
    const t = Math.min(1, d / BUILDING_MARGIN);
    return t * t * (3 - 2 * t);
  }
  /** World-space box [x0, z0, x1, z1] the last brush call covered (for local, cheap updates). */
  readonly dirty: [number, number, number, number] = [0, 0, 0, 0];
  /** Run `fn(i, weight, gx, gz)` over the hill samples inside a soft round brush at (wx, wz). */
  private brushSamples(wx: number, wz: number, radius: number, fn: (i: number, w: number, gx: number, gz: number) => void) {
    this.dirty[0] = wx - radius; this.dirty[1] = wz - radius; this.dirty[2] = wx + radius; this.dirty[3] = wz + radius;
    const cx = (wx + HALF) * K, cz = (wz + HALF) * K, r = radius * K;
    for (let gz = Math.max(0, Math.floor(cz - r)); gz <= Math.min(HN - 1, Math.ceil(cz + r)); gz++)
      for (let gx = Math.max(0, Math.floor(cx - r)); gx <= Math.min(HN - 1, Math.ceil(cx + r)); gx++) {
        const d = Math.hypot(gx - cx, gz - cz) / r;
        if (d >= 1 || this.hillLocked(gx, gz)) continue;
        const w = (1 - d * d) ** 2 * this.nearBuilding(gx, gz); // soft falloff: full in the middle, nothing at the rim
        if (w > 0) fn(gz * HN + gx, w, gx, gz);
      }
  }
  /** Raise (amount > 0) or lower the hills under a soft round brush. Returns true if anything moved. */
  sculpt(wx: number, wz: number, radius: number, amount: number) {
    const H = this.world.hill;
    let changed = false;
    this.brushSamples(wx, wz, radius, (i, w) => {
      const v = Math.max(HILL_MIN, Math.min(HILL_MAX, H[i] + amount * w));
      if (v !== H[i]) { H[i] = v; changed = true; }
    });
    return changed;
  }
  /** Ease the ground under the brush toward height `y` (world units) by `rate` (0..1) at the centre. */
  flatten(wx: number, wz: number, radius: number, y: number, rate: number) {
    const W = this.world, H = W.hill;
    let changed = false;
    this.brushSamples(wx, wz, radius, (i, w, gx, gz) => {
      // the sample's own plateau: the tile it opens (its lower-right tile), clamped to the island
      const tx = Math.min(N - 1, Math.floor(gx / K)), tz = Math.min(N - 1, Math.floor(gz / K));
      const target = Math.max(HILL_MIN, Math.min(HILL_MAX, y - W.level(tx, tz) * LH));
      const v = H[i] + (target - H[i]) * Math.min(1, rate * w);
      if (Math.abs(v - H[i]) > 1e-5) { H[i] = v; changed = true; }
    });
    return changed;
  }

  // ---------- erase ----------
  /** Remove the land feature on a tile: fence, else bridge, path, then water. */
  erase(wx: number, wz: number, onlyPeek = false): string | null {
    const W = this.world, [x, z] = W.tileAt(wx, wz);
    if (!W.inBounds(x, z)) return null;
    const i = W.idx(x, z);
    if (W.fence[i]) { if (!onlyPeek) W.fence[i] = 0; return 'fence'; }
    if (W.bridge[i]) { if (!onlyPeek) W.bridge[i] = 0; return 'bridge'; }
    if (W.isPath(x, z)) { if (!onlyPeek) W.surf[i] = Surface.Grass; return 'path'; }
    if (W.isWater(x, z)) {
      if (!onlyPeek) { W.surf[i] = Surface.Grass; W.flow[i] = -1; W.spring[i] = 0; W.hint[i] = -1; }
      return 'water';
    }
    return null;
  }
}


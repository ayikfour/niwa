import { ITEMS, type ItemId } from '../objects/catalog';
import type { Objects, Rec } from './objects';
import { HN, K, MAX_LEVEL, MIN_LEVEL, Surface, World } from './world';

/** Plants that may share a tile with a fence (small enough to grow between the rails). */
export const UNDER_FENCE: ItemId[] = ['flowers', 'tallGrass'];
/** Water brush radii (tiles from the centre tile) per width step: 1 tile, 3×3, rounded 5×5, rounded 7×7. */
export const WATER_R = [0, 1.5, 2.3, 3.2];

/**
 * Editing the land: paths, water, fences, terrain height. Each op returns the placed objects it had
 * to sweep away (plants on a new path or water), so the caller can put them in the undo step.
 * Buildings are never disturbed: their tiles are skipped.
 */
export class Editor {
  constructor(readonly world: World, readonly objects: Objects) {}

  private building(x: number, z: number) { return this.objects.blocksLand(x, z); }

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
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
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
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z);
    if (W.isPainted(x, z)) { if (hint >= 0) W.hint[i] = hint; return null; }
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
      if (Math.hypot(dx, dz) > r || !W.hasLand(x, z) || W.level(x, z) > lv) continue;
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
    if (!W.hasLand(x, z) || this.building(x, z) || W.isWater(x, z) || W.hasFence(x, z)) return null;
    W.fence[W.idx(x, z)] = 1;
    return this.sweep(x, z, UNDER_FENCE);
  }

  // ---------- terrain ----------
  /** Set a tile's ground level (water on it moves with the land). Buildings' tiles are left alone. */
  setLevel(x: number, z: number, lv: number) {
    const W = this.world;
    lv = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, lv));
    if (!W.hasLand(x, z) || this.building(x, z) || W.level(x, z) === lv) return false;
    W.h[W.idx(x, z)] = lv;
    return true;
  }

  /** Round brush footprint for level, flatten and remove-land tools. */
  landTiles(cx: number, cz: number, size: number) {
    const r = WATER_R[size] ?? 0, out: [number, number][] = [];
    for (let dz = -Math.ceil(r); dz <= Math.ceil(r); dz++) for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
      const x = cx + dx, z = cz + dz;
      if (Math.hypot(dx, dz) <= r && this.world.hasLand(x, z)) out.push([x, z]);
    }
    return out;
  }

  /** Remove a tile and everything placed on it except buildings, which block terrain edits. */
  removeLand(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
    const removed = this.sweep(x, z), i = W.idx(x, z);
    W.land[i] = 0; W.surf[i] = Surface.Grass; W.fence[i] = 0; W.bridge[i] = 0; W.hint[i] = -1;
    return removed;
  }

  /** Return a tile to the default level and clear old smooth-height samples there. */
  flattenLevel(x: number, z: number) {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return false;
    let changed = this.setLevel(x, z, 0);
    for (let gz = z * K; gz <= (z + 1) * K; gz++) for (let gx = x * K; gx <= (x + 1) * K; gx++) {
      const i = gz * HN + gx;
      if (W.hill[i] !== 0) { W.hill[i] = 0; changed = true; }
    }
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
    if (W.isPainted(x, z)) {
      if (!onlyPeek) { W.surf[i] = Surface.Grass; W.hint[i] = -1; }
      return 'water';
    }
    return null;
  }
}


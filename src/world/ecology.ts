import { TUNE } from '../tune';
import { HALF, LH, N, type World } from './world';

/**
 * Growing conditions, read from the land itself, that decide what covers the ground and how it is tinted:
 *
 * - moisture: in or beside water (falling off over about two tiles) and in hollows
 * - shade: under tree crowns, and at the foot of a rise
 * - exposure: on ridges, near the island rim and up high; damp ground is never exposed
 * - wear: on and beside paths, and around buildings' pads
 *
 * Each is 0..1. Evaluating one costs about eighty reads of the world's fields, so they are cached on a
 * half-tile grid (refresh) and read back with bilinear interpolation (sample): the ground's vertices and
 * every grass tuft share the same few thousand evaluations. An edit refreshes the grid around it.
 */
export interface Conditions { moisture: number; shade: number; exposure: number; wear: number }
export interface Canopy { x: number; z: number; r: number }

const RING = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
/** Water is felt this far from its edge (tiles). */
const WET_REACH = 1.9;
const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
/** Grid samples per tile edge, and samples per side of the island. */
const RES = 2, EN = N * RES + 1;

export class Ecology {
  /** Tree crowns, bucketed by the tiles they cover. */
  private crowns: Canopy[][] = Array.from({ length: N * N }, () => []);

  /** Cached conditions on the grid: moisture, shade, exposure, wear per sample. */
  private grid = new Float32Array(EN * EN * 4);

  constructor(private world: World) {}

  /** Recompute the cached grid over these tiles (all of the island when omitted). */
  refresh(areas: readonly (readonly [number, number, number, number])[] = [[0, 0, N - 1, N - 1]]) {
    const c: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
    for (const [tx0, tz0, tx1, tz1] of areas) {
      for (let gz = Math.max(0, tz0 * RES); gz <= Math.min(EN - 1, (tz1 + 1) * RES); gz++)
        for (let gx = Math.max(0, tx0 * RES); gx <= Math.min(EN - 1, (tx1 + 1) * RES); gx++) {
          // Samples sit at tile corners and centres; nudge corners inward so they read their own tile's ground.
          const x = Math.min(N - 0.02, Math.max(0.02, gx / RES)) - HALF, z = Math.min(N - 0.02, Math.max(0.02, gz / RES)) - HALF;
          this.at(x, z, c);
          const i = (gz * EN + gx) * 4;
          this.grid[i] = c.moisture; this.grid[i + 1] = c.shade; this.grid[i + 2] = c.exposure; this.grid[i + 3] = c.wear;
        }
    }
  }

  /** Conditions at a world point, interpolated from the cached grid. */
  sample(x: number, z: number, out: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 }): Conditions {
    const gx = Math.max(0, Math.min(EN - 1.0001, (x + HALF) * RES)), gz = Math.max(0, Math.min(EN - 1.0001, (z + HALF) * RES));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, G = this.grid;
    const a = (iz * EN + ix) * 4, b = a + 4, c = a + EN * 4, d = c + 4;
    const lerp = (k: number) => (G[a + k] * (1 - fx) + G[b + k] * fx) * (1 - fz) + (G[c + k] * (1 - fx) + G[d + k] * fx) * fz;
    out.moisture = lerp(0); out.shade = lerp(1); out.exposure = lerp(2); out.wear = lerp(3);
    return out;
  }

  /** Replace the tree crowns (after trees are placed, moved or removed). */
  setCanopies(canopies: readonly Canopy[]) {
    for (const bucket of this.crowns) bucket.length = 0;
    for (const c of canopies) {
      const reach = c.r * 1.15;
      for (let tz = Math.floor(c.z - reach + HALF); tz <= Math.floor(c.z + reach + HALF); tz++)
        for (let tx = Math.floor(c.x - reach + HALF); tx <= Math.floor(c.x + reach + HALF); tx++) {
          if (tx >= 0 && tz >= 0 && tx < N && tz < N) this.crowns[tz * N + tx].push(c);
        }
    }
  }

  /** Conditions at a world point on land. */
  at(x: number, z: number, out: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 }): Conditions {
    const W = this.world, [tx, tz] = W.tileAt(x, z);
    const h = W.heightAt(x, z);
    const ringHeight = (r: number) => {
      let sum = 0;
      for (const [dx, dz] of RING) sum += W.heightAt(x + dx * r, z + dz * r);
      return sum / RING.length;
    };

    // Moisture: standing in water, or within reach of it; hollows hold a little damp too.
    let moisture = W.wetAt(x, z) > 0.3 ? 1 : 0;
    if (!moisture) for (const r of [0.35, 0.7, 1.1, 1.5, WET_REACH]) {
      if (RING.some(([dx, dz]) => W.wetAt(x + dx * r, z + dz * r) > 0.3)) { moisture = 1 - smooth(r / (WET_REACH + 0.2)); break; }
    }
    const around = ringHeight(1);
    moisture = Math.max(moisture, 0.6 * smooth((around - h) / (LH * 0.6)));

    // Shade: tree crowns overhead, and the foot of higher ground.
    let shade = 0;
    if (W.inBounds(tx, tz)) for (const c of this.crowns[tz * N + tx]) {
      shade = Math.max(shade, 1 - smooth((Math.hypot(x - c.x, z - c.z) - c.r * 0.55) / (c.r * 0.6)));
    }
    let rise = 0;
    for (const [dx, dz] of RING) rise = Math.max(rise, W.heightAt(x + dx * 0.6, z + dz * 0.6) - h);
    shade = Math.max(shade, 0.6 * smooth((rise - 0.2) / LH));

    // Exposure: ridges, the rim, and height; wet ground stays sheltered.
    const ridge = smooth((h - ringHeight(1.2)) / (LH * 0.6));
    const rimDistance = W.hasLand(tx, tz) ? W.rimDistance(tx, tz, x, z) : 0;
    const rim = 1 - smooth(rimDistance / 1.2);
    const high = smooth(W.level(tx, tz) / 4) * 0.35;
    const exposure = Math.max(ridge, rim * 0.8, high) * (1 - moisture * 0.7) * (1 - shade * 0.5);

    // Wear: paths and building pads nearby.
    let wear = 0;
    for (let nz = tz - 1; nz <= tz + 1; nz++) for (let nx = tx - 1; nx <= tx + 1; nx++) {
      const path = W.isPath(nx, nz), pad = W.inBounds(nx, nz) && W.pinned[W.idx(nx, nz)] === 1;
      if (!path && !pad) continue;
      const x0 = nx - HALF, z0 = nz - HALF;
      const d = Math.hypot(Math.max(x0 - x, 0, x - x0 - 1), Math.max(z0 - z, 0, z - z0 - 1));
      wear = Math.max(wear, (path ? 1 : 0.6) * (1 - smooth(d / 0.6)));
    }

    out.moisture = moisture; out.shade = shade; out.exposure = exposure; out.wear = wear;
    return out;
  }
}

/** Tree crowns from placed objects, for Ecology.setCanopies. */
export function canopiesOf(records: readonly { item: string; x: number; z: number }[], sizeOf: (item: string) => number | undefined) {
  const out: Canopy[] = [];
  for (const rec of records) {
    const size = sizeOf(rec.item);
    if (size) out.push({ x: rec.x, z: rec.z, r: size * 0.85 });
  }
  return out;
}

/** How strongly the conditions tint the ground and steer what grows (World › Ecology). */
export const ecologyTint = () => Math.max(0, TUNE.ecology.tint);
export const ecologyVariety = () => Math.max(0, TUNE.ecology.variety);

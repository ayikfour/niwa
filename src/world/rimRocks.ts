import { hash3 } from '../render/shared';
import { TUNE } from '../tune';
import { DIRS, HALF, type World } from './world';

/**
 * Rock along the island's dry rims, after a floating-plateau concept: the cliff face itself breaks into big
 * blocks of the same grey rock as the shell, told apart by their lit and shaded planes. Along each rim line
 * the blocks lie on a fixed world lattice of half-tile cells, merged at random into blocks from half a tile to
 * two and a half tiles wide, so their joints never follow the tile grid; each convex corner gets a block of
 * its own. Their tops are the island's edge (at the turf or just under it), they reach well down the face, and
 * most have a smaller block stepped back below them, sometimes a third. Flat slabs show through the turf
 * just inside the edge.
 *
 * Placement is a pure function of the land and world-position hashes, so the rock meshes (terrain) and the
 * plants on the rock tops (grass) always agree, and an edit only changes the blocks near it: a block is found
 * by looking at most a few cells along its line.
 */
export interface RimBlock {
  /** Footprint centre, the unit direction along its face and the unit direction out of the island. */
  x: number; z: number; ax: number; az: number; ox: number; oz: number;
  /** Half extents along the face and across it; top and bottom heights; the turf lip above; a per-block hash. */
  along: number; across: number; top: number; bottom: number; lip: number; seed: number;
  /** 0 for a block whose top is the island's edge, 1 or 2 for the smaller ones stepped back below it, 3 for one hanging below. */
  tier: number;
  /** How wet it is from a waterfall pouring off nearby (0..1). */
  wet: number;
  /** Width of its foot relative to its top: a hanging block tapers almost to a point (default 0.62). */
  taper?: number;
  /** Part of a rock plateau's face (0..1): the plateau's grey stone rather than the shell's, and only a film of moss where it's wet. */
  bare?: number;
}
export interface RimSlab { x: number; z: number; y: number; r: number; angle: number; seed: number }

/**
 * How wet the rim is at a point along a rim line (the line through tile (tx, tz)'s edge facing (dx, dz); `along`
 * is the world coordinate along it) from water pouring off the island: 1 beside a fall, fading over about two tiles.
 */
export function fallWetness(W: World, tx: number, tz: number, dx: number, dz: number, along: number) {
  const alongX = dz !== 0, k0 = Math.floor(along + HALF);
  let wet = 0;
  for (let k = k0 - 3; k <= k0 + 3; k++) {
    const x = alongX ? k : tx, z = alongX ? tz : k;
    if (!W.isWater(x, z) || W.hasLand(x + dx, z + dz)) continue;
    const t = Math.max(0, Math.min(1, (Math.abs(along + HALF - (k + 0.5)) - 0.5) / 1.8));
    wet = Math.max(wet, 1 - t * t * (3 - 2 * t));
  }
  return wet;
}

/**
 * A dry rim tile: land, not water. Its rim edges face empty tiles. Under a building too: the blocks' tops stay
 * below the pad's edge (the shell behind them is calmed for them, see Terrain.buildWalls), only the slabs that
 * show through the turf keep off it.
 */
function dryRim(W: World, tx: number, tz: number) {
  return W.hasLand(tx, tz) && !W.isWater(tx, tz) && !W.isPainted(tx, tz);
}
/** Lattice cells per tile along a rim line, and the most cells one block may span. */
const CELLS = 2, MAX_CELLS = 5;

/** Smaller blocks stepped back below a top block, sometimes two. */
function tiers(first: RimBlock, key: number, out: RimBlock[]) {
  let above = first;
  for (let tier = 1; tier <= 2; tier++) {
    const r = (salt: number) => hash3(key, tier, 0, salt);
    if (r(431) > (tier === 1 ? 0.62 : 0.3)) break;
    const along = above.along * (0.45 + 0.35 * r(432)), shift = (r(433) - 0.5) * 2 * (above.along - along);
    const back = 0.1 + 0.1 * r(434), height = 0.6 + 0.9 * r(435);
    const top = above.bottom + 0.06;
    const block: RimBlock = { ...above, along, across: above.across * 0.85, top, bottom: top - height, tier, seed: r(436),
      x: above.x + above.ax * shift - above.ox * back, z: above.z + above.az * shift - above.oz * back };
    out.push(block);
    above = block;
  }
  // Now and then a long block hangs below the rest, tapering to a point, like rock dripping off the shell.
  const r = (salt: number) => hash3(key, 3, 0, salt);
  if (r(437) > 0.28) return;
  const along = above.along * (0.5 + 0.3 * r(438)), back = 0.06 + 0.08 * r(439), top = above.bottom + 0.08;
  out.push({ ...above, along, across: above.across * 0.8, top, bottom: top - (1.2 + 1.6 * r(440)), tier: 3, taper: 0.14, seed: r(441),
    x: above.x + above.ax * (r(442) - 0.5) * (above.along - along) - above.ox * back, z: above.z + above.az * (r(442) - 0.5) * (above.along - along) - above.oz * back });
}

/** The blocks this tile owns along its rim edges (and at its convex corners). */
export function rimBlocks(W: World, tx: number, tz: number): RimBlock[] {
  const out: RimBlock[] = [], density = Math.max(0, TUNE.islandEdge.rocks);
  if (!density || !dryRim(W, tx, tz)) return out;
  const level = W.level(tx, tz);
  const make = (key: number, sx: number, sz: number, ax: number, az: number, ox: number, oz: number, along: number, wet: number) => {
    const r = (salt: number) => hash3(key, 0, 0, salt);
    if (r(420) > 0.35 + 0.65 * Math.min(1, density)) return;
    const [ex, ez] = W.edgePoint(sx, sz);
    const lip = W.tileSurface(tx, tz, sx, sz) - W.rimDrop(tx, tz, sx, sz);
    const across = 0.32 + 0.25 * r(421), reach = 0.18 * r(422);
    const top = lip - 0.02 - 0.12 * r(423), height = 1.2 + 1.8 * r(424) ** 1.3;
    const block: RimBlock = { x: ex + ox * (reach - across), z: ez + oz * (reach - across), ax, az, ox, oz,
      along, across, top, bottom: top - height, lip, seed: r(425), tier: 0, wet };
    out.push(block);
    tiers(block, key, out);
  };

  DIRS.forEach(([dx, dz], d) => {
    if (W.hasLand(tx + dx, tz + dz)) return;
    // The rim line this edge lies on: its fixed coordinate, and positions along it in tile units.
    const alongX = dz !== 0, line = alongX ? tz + (dz > 0 ? 1 : 0) : tx + (dx > 0 ? 1 : 0), k0 = alongX ? tx : tz;
    const key = (d + 1) * 10007 + line * 131;
    const rimAt = (k: number) => {
      const x = alongX ? k : tx, z = alongX ? tz : k;
      return dryRim(W, x, z) && !W.hasLand(x + dx, z + dz) && W.level(x, z) === level;
    };
    const isStart = (i: number) => i % MAX_CELLS === 0 || hash3(key, i, 0, 501) < 0.4;
    const seen = new Set<number>();
    for (let i = k0 * CELLS; i < (k0 + 1) * CELLS; i++) {
      let s = i, e = i + 1;
      while (!isStart(s)) s--;
      while (!isStart(e)) e++;
      if (seen.has(s)) continue;
      seen.add(s);
      // Clip the block to the run of rim tiles around this one.
      let lo = k0, hi = k0;
      while (lo - 1 >= Math.floor(s / CELLS) && rimAt(lo - 1)) lo--;
      while (hi + 1 <= Math.floor((e - 1) / CELLS) && rimAt(hi + 1)) hi++;
      const a = Math.max(s / CELLS, lo), b = Math.min(e / CELLS, hi + 1), mid = (a + b) / 2;
      if (b - a < 0.3 || Math.floor(mid) !== k0) continue;
      const gap = 0.015 + 0.03 * hash3(key, s, 0, 502);
      const sx = alongX ? mid - HALF : line - HALF, sz = alongX ? line - HALF : mid - HALF;
      make(key + s * 7, sx, sz, alongX ? 1 : 0, alongX ? 0 : 1, dx, dz, (b - a) / 2 - gap, fallWetness(W, tx, tz, dx, dz, alongX ? sx : sz));
    }
  });

  // A convex corner gets a block of its own, wrapping it.
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
    if (W.hasLand(tx + dx, tz) || W.hasLand(tx, tz + dz)) continue;
    const cx = tx - HALF + (dx > 0 ? 1 : 0), cz = tz - HALF + (dz > 0 ? 1 : 0);
    const key = 90001 + (tz * 97 + tx) * 4 + (dx > 0 ? 1 : 0) + (dz > 0 ? 2 : 0);
    const size = 0.36 + 0.16 * hash3(key, 0, 0, 503);
    make(key, cx - dx * 0.05, cz - dz * 0.05, 1, 0, 0, dz, size,
      Math.max(fallWetness(W, tx, tz, dx, 0, cz), fallWetness(W, tx, tz, 0, dz, cx)));
  }
  return out;
}

/** Flat slabs showing through the turf just inside this tile's rim. */
export function rimSlabs(W: World, tx: number, tz: number): RimSlab[] {
  const out: RimSlab[] = [], density = Math.max(0, TUNE.islandEdge.rocks);
  if (!density || !dryRim(W, tx, tz) || W.pinned[W.idx(tx, tz)]) return out;
  DIRS.forEach(([dx, dz], d) => {
    if (W.hasLand(tx + dx, tz + dz)) return;
    const count = Math.floor(hash3(tx, tz, d, 411) * 2.6 * Math.min(1.5, density));
    for (let k = 0; k < count; k++) {
      const r = (salt: number) => hash3(tx, tz, d * 8 + k, salt);
      const t = 0.15 + 0.7 * r(412) - 0.5, inward = 0.14 + 0.38 * r(413);
      const x = tx - HALF + 0.5 + dx * (0.5 - inward) + Math.abs(dz) * t, z = tz - HALF + 0.5 + dz * (0.5 - inward) + Math.abs(dx) * t;
      if (!W.onDrawnLand(x, z) || W.isPath(...W.tileAt(x, z))) continue;
      out.push({ x, z, y: W.groundAt(x, z), r: 0.1 + 0.12 * r(414), angle: r(415) * Math.PI, seed: r(416) });
    }
  });
  return out;
}

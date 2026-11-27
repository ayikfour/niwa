import { hash3 } from '../render/shared';
import { BridgeKind, DECK_HALF, LANDING, bridgeKind, bridgeLanding, deckCode, deckTop, joinedDeck, linkBit, offsetTile, straightDeck, type BridgeTile, type DeckProfile } from './bridges';
import type { StoneSlab } from './stoneBridge';
import { DIRS, HALF, type World } from './world';

export type StoneBlockRole = 'wall' | 'coping';
/** A box in along/height/across coordinates. The same sheared box is drawn and picked. */
export interface StoneBlock {
  x: number; y: number; z: number; direction: number; length: number; width: number; height: number; grade: number;
  role: StoneBlockRole; seed: number; tiles: BridgeTile[]; rounded?: boolean; normal?: number;
}
export interface StoneDetails { blocks: StoneBlock[]; paving: StoneSlab[] }
interface Edge {
  axis: number; line: number; normal: number; a: number; b: number; ya: number; yb: number;
  entranceA: boolean; entranceB: boolean; tiles: BridgeTile[];
}
const INSET = 0.025, EPS = 1e-5;
const WALL_HEIGHT = 0.26, COPING_HEIGHT = 0.08, COPING_BASE = WALL_HEIGHT - 0.005;
const PAVER_LENGTH = 0.48, PAVER_COURSE = 0.42, PAVER_JOINT = 0.012;
const key = (x: number, z: number) => `${Math.round(x * 1024)},${Math.round(z * 1024)}`;
const uniqueTiles = (tiles: BridgeTile[]) => [...new Map(tiles.map(t => [key(...t), t])).values()];

/** Exposed edges own the solid parapet. Complete joined lanes share one outer boundary. */
export function stoneBridgeDetails(W: World, profiles: ReadonlyMap<number, DeckProfile>, slabs: StoneSlab[]): StoneDetails {
  const edges: Edge[] = [], blocks: StoneBlock[] = [], paving: StoneSlab[] = [];
  const groups = new Map<number, string>();
  for (const slab of slabs) if (slab.width > 1) {
    const group = key(...slab.tiles[0]);
    for (const tile of slab.tiles) groups.set(W.idx(...tile), group);
  }
  const internal = (deck: DeckProfile, d: number) => {
    const group = groups.get(W.idx(...deck.tile));
    return group !== undefined && group === groups.get(W.idx(...offsetTile(deck.tile, d))) && joinedDeck(W, profiles, deck, d);
  };
  const edge = (x: number, z: number, axis: number, a: number, b: number, normal: number, ya: number, yb: number, tile: BridgeTile, ea = false, eb = false) => {
    edges.push({ axis, line: axis === 0 ? z : x, normal, a: (axis === 0 ? x : z) + a, b: (axis === 0 ? x : z) + b,
      ya: deckTop(ya), yb: deckTop(yb), entranceA: ea, entranceB: eb, tiles: [tile] });
  };
  for (const deck of profiles.values()) {
    const [tx, tz] = deck.tile;
    if (bridgeKind(W, tx, tz) !== BridgeKind.Stone) continue;
    const code = deckCode(W, tx, tz), x = tx - HALF + 0.5, z = tz - HALF + 0.5;
    if (straightDeck(code)) {
      const axis = code & 3 ? 0 : 2, across = axis === 0 ? 2 : 0;
      const bankA = bridgeLanding(W, tx, tz, axis ^ 1), bankB = bridgeLanding(W, tx, tz, axis);
      for (const sign of [-1, 1]) {
        if (internal(deck, across + (sign < 0 ? 1 : 0))) continue;
        const px = x + (axis === 2 ? sign * DECK_HALF : 0), pz = z + (axis === 0 ? sign * DECK_HALF : 0);
        edge(px, pz, axis, -0.5, 0.5, sign, deck.faces[axis ^ 1], deck.faces[axis], deck.tile);
        if (bankA) edge(px, pz, axis, -0.5 - LANDING, -0.5, sign, deck.faces[axis ^ 1], deck.faces[axis ^ 1], deck.tile, true);
        if (bankB) edge(px, pz, axis, 0.5, 0.5 + LANDING, sign, deck.faces[axis], deck.faces[axis], deck.tile, false, true);
      }
    } else {
      DIRS.forEach(([dx, dz], d) => {
        if (!(code & linkBit(d))) {
          const axis = d < 2 ? 2 : 0;
          edge(x + dx * DECK_HALF, z + dz * DECK_HALF, axis, -DECK_HALF, DECK_HALF, dx + dz, deck.center, deck.center, deck.tile);
          return;
        }
        const axis = d & ~1, sign = dx + dz, bank = bridgeLanding(W, tx, tz, d);
        for (const side of [-1, 1]) {
          const px = x + (axis === 2 ? side * DECK_HALF : 0), pz = z + (axis === 0 ? side * DECK_HALF : 0);
          const a = sign > 0 ? DECK_HALF : -0.5, b = sign > 0 ? 0.5 : -DECK_HALF;
          edge(px, pz, axis, a, b, side, sign > 0 ? deck.center : deck.faces[d], sign > 0 ? deck.faces[d] : deck.center, deck.tile);
          if (bank) edge(px, pz, axis, sign > 0 ? 0.5 : -0.5 - LANDING, sign > 0 ? 0.5 + LANDING : -0.5, side, deck.faces[d], deck.faces[d], deck.tile, sign < 0, sign > 0);
        }
      });
    }
  }

  // Coalesce collinear tile edges, but retain a joint where the deck changes grade at a bank.
  edges.sort((a, b) => a.axis - b.axis || a.line - b.line || a.normal - b.normal || a.a - b.a);
  const runs: Edge[] = [];
  for (const e of edges) {
    const last = runs.at(-1), grade = (e.yb - e.ya) / (e.b - e.a);
    if (last && last.axis === e.axis && Math.abs(last.line - e.line) < EPS && last.normal === e.normal && Math.abs(last.b - e.a) < EPS &&
        Math.abs(last.yb - e.ya) < EPS && Math.abs((last.yb - last.ya) / (last.b - last.a) - grade) < EPS) {
      last.b = e.b; last.yb = e.yb; last.entranceB = e.entranceB; last.tiles = uniqueTiles([...last.tiles, ...e.tiles]);
    } else runs.push({ ...e, tiles: e.tiles.slice() });
  }
  // Adjacent faces share a corner cap; bodies overlap underneath it without a gap at the turn.
  const ends = new Map<string, { x: number; z: number; top: number; normals: Set<string>; tiles: BridgeTile[] }>();
  for (const e of runs) for (const end of [0, 1]) {
    const u = end ? e.b : e.a, x = e.axis === 0 ? u : e.line, z = e.axis === 0 ? e.line : u;
    const k = key(x, z), c = ends.get(k) ?? { x, z, top: end ? e.yb : e.ya, normals: new Set<string>(), tiles: [] };
    c.normals.add(`${e.axis}:${e.normal}`); c.tiles = uniqueTiles([...c.tiles, ...e.tiles]); ends.set(k, c);
  }
  const corner = (e: Edge, end: number) => {
    const u = end ? e.b : e.a, c = ends.get(key(e.axis === 0 ? u : e.line, e.axis === 0 ? e.line : u))!;
    return c.normals.size > 1;
  };
  for (const e of runs) {
    const line = e.line - e.normal * INSET, length = e.b - e.a, grade = (e.yb - e.ya) / length;
    const ca = corner(e, 0), cb = corner(e, 1), a = e.a - (ca ? 0.055 : 0), b = e.b + (cb ? 0.055 : 0);
    const seed = hash3(Math.round(e.a * 32), Math.round(e.line * 32), e.axis, 1720);
    const x = e.axis === 0 ? (a + b) / 2 : line, z = e.axis === 0 ? line : (a + b) / 2;
    blocks.push({ x, y: e.ya + grade * ((a + b) / 2 - e.a) + WALL_HEIGHT / 2, z, direction: e.axis, length: b - a,
      width: 0.16, height: WALL_HEIGHT, grade, role: 'wall', seed, tiles: e.tiles, normal: e.normal });
    const from = e.a + (ca ? 0.125 : 0), to = e.b - (cb ? 0.125 : 0);
    const count = Math.max(1, Math.ceil((to - from) / 0.4));
    for (let i = 0; i < count && to - from > 0.008; i++) {
      const left = from + (to - from) * i / count, right = from + (to - from) * (i + 1) / count, u = (left + right) / 2;
      const tone = hash3(Math.round(e.line * 32), Math.round(u * 32), e.axis, 1721), height = COPING_HEIGHT + tone * 0.008;
      blocks.push({ x: e.axis === 0 ? u : line, y: e.ya + grade * (u - e.a) + COPING_BASE + height / 2, z: e.axis === 0 ? line : u,
        direction: e.axis, length: right - left - Math.min(0.009, (right - left) / 8), width: 0.20, height, grade,
        role: 'coping', seed: tone, tiles: e.tiles, rounded: true });
    }
  }
  for (const c of ends.values()) if (c.normals.size > 1) {
    let x = c.x, z = c.z;
    for (const n of c.normals) { const [axis, sign] = n.split(':').map(Number); if (axis === 0) z -= sign * INSET; else x -= sign * INSET; }
    blocks.push({ x, y: c.top + COPING_BASE + COPING_HEIGHT / 2, z, direction: 0, length: 0.20, width: 0.20, height: COPING_HEIGHT, grade: 0,
      role: 'coping', seed: hash3(Math.round(x * 32), Math.round(z * 32), 0, 1724), tiles: c.tiles });
  }

  // Small cut stones cover the dark structural bed. Courses share a world-space lattice,
  // with a half-course stagger; border coping frames the exposed sides.
  for (const slab of slabs) {
    if (slab.length < 0.2) continue;
    const [dx, dz] = DIRS[slab.direction], along = dx ? slab.x : slab.z;
    const usable = slab.width - 0.28, courses = Math.max(1, Math.ceil(usable / PAVER_COURSE)), courseWidth = usable / courses;
    if (usable < 0.15) continue;
    const min = along - slab.length / 2 + 0.015, max = along + slab.length / 2 - 0.015;
    for (let lane = 0; lane < courses; lane++) {
      const shift = lane % 2 * PAVER_LENGTH / 2;
      const boundary = (i: number) => i * PAVER_LENGTH + shift + (hash3(i, lane, slab.direction, 1722) - 0.5) * 0.07;
      for (let i = Math.floor((min - shift) / PAVER_LENGTH) - 1; i <= Math.ceil((max - shift) / PAVER_LENGTH); i++) {
        const a = Math.max(min, boundary(i)) + PAVER_JOINT, b = Math.min(max, boundary(i + 1)) - PAVER_JOINT;
        if (b - a < 0.09) continue;
        const u = (a + b) / 2 - along, v = -usable / 2 + courseWidth * (lane + 0.5);
        paving.push({ x: slab.x + dx * u + dz * v, z: slab.z + dz * u + dx * v, direction: slab.direction,
          length: b - a, width: courseWidth - PAVER_JOINT * 2, top: slab.top + slab.rise * u / slab.length + 0.004,
          rise: slab.rise * (b - a) / slab.length, seed: hash3(i, lane, slab.tiles[0][0] + slab.tiles[0][1], 1723), tiles: slab.tiles, landing: false });
      }
    }
  }
  return { blocks, paving };
}

/** Pick the graded wall and coping blocks using the same dimensions as the renderer. */
export function pickStoneBlock(block: StoneBlock, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
  const [ax, az] = DIRS[block.direction], u = (ox - block.x) * ax + (oz - block.z) * az, v = (ox - block.x) * az + (oz - block.z) * ax;
  const du = dx * ax + dz * az, dv = dx * az + dz * ax;
  let near = 0, far = Infinity;
  for (const [p, d, half] of [[u, du, block.length / 2], [oy - block.y - block.grade * u, dy - block.grade * du, block.height / 2], [v, dv, block.width / 2]]) {
    if (Math.abs(d) < 1e-8) { if (Math.abs(p) > half) return null; continue; }
    const a = (-half - p) / d, b = (half - p) / d;
    near = Math.max(near, Math.min(a, b)); far = Math.min(far, Math.max(a, b));
    if (near > far) return null;
  }
  return far >= 0 ? near : null;
}

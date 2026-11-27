import { hash3 } from '../render/shared';
import { BridgeKind, DECK_HALF, LANDING, bridgeKind, bridgeLanding, deckCode, deckTop, joinedDeck, linkBit, offsetTile, straightDeck, type BridgeTile, type DeckProfile } from './bridges';
import type { StonePier, StoneSlab } from './stoneBridge';
import { DIRS, HALF, type World } from './world';

export type StoneBlockRole = 'rail' | 'coping' | 'post' | 'base' | 'cap';
/** A box in along/height/across coordinates. The same sheared box is drawn and picked. */
export interface StoneBlock {
  x: number; y: number; z: number; direction: number; length: number; width: number; height: number; grade: number;
  role: StoneBlockRole; seed: number; tiles: BridgeTile[];
}
export interface StonePost { x: number; z: number; top: number; entrance: boolean; tiles: BridgeTile[] }
export interface StoneDetails { blocks: StoneBlock[]; posts: StonePost[]; paving: StoneSlab[] }
interface Edge {
  axis: number; line: number; normal: number; a: number; b: number; ya: number; yb: number;
  entranceA: boolean; entranceB: boolean; tiles: BridgeTile[];
}
const INSET = 0.025, EPS = 1e-5;
const key = (x: number, z: number) => `${Math.round(x * 1024)},${Math.round(z * 1024)}`;
const uniqueTiles = (tiles: BridgeTile[]) => [...new Map(tiles.map(t => [key(...t), t])).values()];

/** Exposed edges own the balustrade. Complete joined lanes share one outer boundary. */
export function stoneBridgeDetails(W: World, profiles: ReadonlyMap<number, DeckProfile>, slabs: StoneSlab[], piers: StonePier[]): StoneDetails {
  const edges: Edge[] = [], blocks: StoneBlock[] = [], posts: StonePost[] = [], paving: StoneSlab[] = [];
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
  // Corners share one pillar. Collect normals before insetting it so both adjoining rails meet it.
  const corners = new Map<string, { x: number; z: number; top: number; normals: Set<string>; entrance: boolean; tiles: BridgeTile[] }>();
  for (const e of runs) for (const end of [0, 1]) {
    const u = end ? e.b : e.a, x = e.axis === 0 ? u : e.line, z = e.axis === 0 ? e.line : u;
    const k = key(x, z), c = corners.get(k) ?? { x, z, top: end ? e.yb : e.ya, normals: new Set<string>(), entrance: false, tiles: [] };
    c.normals.add(`${e.axis}:${e.normal}`); c.entrance ||= end ? e.entranceB : e.entranceA;
    c.tiles = uniqueTiles([...c.tiles, ...e.tiles]); corners.set(k, c);
  }
  const postMap = new Map<string, StonePost>();
  const addPost = (x: number, z: number, top: number, entrance: boolean, tiles: BridgeTile[]) => {
    const k = key(x, z), previous = postMap.get(k);
    if (previous) { previous.entrance ||= entrance; previous.tiles = uniqueTiles([...previous.tiles, ...tiles]); }
    else postMap.set(k, { x, z, top, entrance, tiles });
  };
  for (const c of corners.values()) {
    let x = c.x, z = c.z;
    for (const n of c.normals) { const [axis, sign] = n.split(':').map(Number); if (axis === 0) z -= sign * INSET; else x -= sign * INSET; }
    addPost(x, z, c.top, c.entrance, c.tiles);
  }
  for (const e of runs) {
    const line = e.line - e.normal * INSET, length = e.b - e.a, grade = (e.yb - e.ya) / length;
    const seed = hash3(Math.round(e.a * 32), Math.round(e.line * 32), e.axis, 1720);
    const x = e.axis === 0 ? (e.a + e.b) / 2 : line, z = e.axis === 0 ? line : (e.a + e.b) / 2;
    blocks.push({ x, y: (e.ya + e.yb) / 2 + 0.32, z, direction: e.axis, length, width: 0.10, height: 0.10, grade, role: 'rail', seed, tiles: e.tiles });
    blocks.push({ x, y: (e.ya + e.yb) / 2 + 0.03, z, direction: e.axis, length, width: 0.14, height: 0.06, grade, role: 'coping', seed, tiles: e.tiles });
    // Intermediate posts sit over the structural piers, on both outer edges of a wide crossing.
    for (const p of piers) {
      const u = e.axis === 0 ? p.x : p.z, cross = e.axis === 0 ? p.z : p.x;
      const half = (e.axis === p.direction ? p.width : p.length) / 2;
      if (u <= e.a + 0.12 || u >= e.b - 0.12 || Math.abs(e.line - cross) > half + 0.04) continue;
      addPost(e.axis === 0 ? u : line, e.axis === 0 ? line : u, e.ya + grade * (u - e.a), false, e.tiles);
    }
  }
  for (const post of postMap.values()) {
    posts.push(post);
    const seed = hash3(Math.round(post.x * 32), Math.round(post.z * 32), 0, 1721), stem = post.entrance ? 0.44 : 0.32, width = post.entrance ? 0.17 : 0.115;
    const block = (role: StoneBlockRole, size: number, height: number, y: number) => blocks.push({ x: post.x, y: post.top + y, z: post.z,
      direction: 0, length: size, width: size, height, grade: 0, role, seed, tiles: post.tiles });
    block('base', post.entrance ? 0.21 : 0.17, 0.10, 0.06);
    block('post', width, stem, 0.11 + stem / 2);
    block('cap', post.entrance ? 0.22 : 0.18, 0.065, 0.11 + stem + 0.0325);
  }

  // Large cut stones cover the dark structural bed. Courses share a world-space lattice,
  // with a half-course stagger; border coping frames the exposed sides.
  for (const slab of slabs) {
    if (slab.length < 0.2) continue;
    const [dx, dz] = DIRS[slab.direction], along = dx ? slab.x : slab.z;
    const usable = slab.width - 0.24, courses = Math.max(1, Math.ceil(usable / 0.9)), courseWidth = usable / courses;
    if (usable < 0.15) continue;
    const min = along - slab.length / 2 + 0.015, max = along + slab.length / 2 - 0.015;
    for (let lane = 0; lane < courses; lane++) {
      const shift = lane % 2 * 0.34;
      const boundary = (i: number) => i * 0.68 + shift + (hash3(i, lane, slab.direction, 1722) - 0.5) * 0.10;
      for (let i = Math.floor((min - shift) / 0.68) - 1; i <= Math.ceil((max - shift) / 0.68); i++) {
        const a = Math.max(min, boundary(i)) + 0.018, b = Math.min(max, boundary(i + 1)) - 0.018;
        if (b - a < 0.09) continue;
        const u = (a + b) / 2 - along, v = -usable / 2 + courseWidth * (lane + 0.5);
        paving.push({ x: slab.x + dx * u + dz * v, z: slab.z + dz * u + dx * v, direction: slab.direction,
          length: b - a, width: courseWidth - 0.035, top: slab.top + slab.rise * u / slab.length + 0.004,
          rise: slab.rise * (b - a) / slab.length, seed: hash3(i, lane, slab.tiles[0][0] + slab.tiles[0][1], 1723), tiles: slab.tiles, landing: false });
      }
    }
  }
  return { blocks, posts, paving };
}

/** Pick each graded trim block individually so the open rail gaps stay open. */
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

import { hash3, PPU } from '../render/shared';
import { bridgeLanding, directionTo } from './bridges';
import { DIRS, N, Surface, type World } from './world';

/**
 * The path network as smooth centrelines (in island pixels), for painting.
 *
 * Path tiles and their links form a graph (orthogonal links on one level or across a ramp, a diagonal step with
 * nothing beside it, and short stubs out to a bridge's landing or a building's door). It's split into chains
 * between ends and junctions, and each chain's tile centres are smoothed into a curve (corner cutting), so turns
 * bend, staircases run as diagonals and junctions meet at the centre (their inner corners are rounded when
 * painted). Every point carries what the paint needs, all of it decided by the tiles within a step or two
 * (so repainting a few tiles around an edit never leaves a seam with the paint beyond):
 * - `q`: where it lies between the chain's tile centres (a stretch between two centres is laid as one course of
 *   stones, seeded by those two tiles);
 * - `stone`: dirt (0) or stone (1), blending where the two meet;
 * - `traffic`: how trodden (busy at junctions, doors and bridges, quiet toward a dead end);
 * - `tip`: how near a dead end (the path thins and frays into the grass there);
 * - `level`: the land level it's on (a path only paints on its own level, or across its ramp).
 * A chain that runs only between path tiles on both sides (the rungs of a 2-wide path, the middle of a plaza) is
 * marked `inner`: it still fills the band, but nobody walks along it, so it wears no track of its own.
 */

const P = PPU;
/** A path tile with a building's front just past its edge `d` (DIRS index toward the building). */
export interface Threshold { tx: number; tz: number; d: number }

/**
 * Floats per segment: ax, az, bx, bz, then each end's q, stone, traffic, tip, the lower and higher level, the
 * stretch's seed, the chain and whether it's inner (1: path on both sides, no track of its own).
 */
export const SEG = 17;
export interface PathNet {
  seg: Float32Array;
  count: number;
  /** Segments near each tile (indices). */
  bins: number[][];
  /** Solid fills where four path tiles meet (a plaza), per tile: x0, z0, x1, z1, stone. */
  boxes: number[][];
  /** Door thresholds per tile: the edge midpoint (px), its direction into the building, and the path's stone share. */
  doors: { x: number; z: number; dx: number; dz: number; stone: number }[][];
}

interface Node { x: number; z: number; stone: number; level: number; tile: number; stub: boolean; links: number[] }

/**
 * Corner cutting: each pass replaces every leg by points a quarter and three quarters along it (ends kept on an
 * open chain). On a loop, q (index 2) runs on past the last node rather than jumping back to 0 (`period`: the
 * loop's node count).
 */
export function chaikin(pts: number[][], closed: boolean, passes: number, period: number) {
  for (let k = 0; k < passes; k++) {
    const out: number[][] = [];
    const n = pts.length, legs = closed ? n : n - 1;
    if (!closed) out.push(pts[0]);
    for (let i = 0; i < legs; i++) {
      const a = pts[i], b = pts[(i + 1) % n].slice();
      if (closed) while (b[2] < a[2] - period / 2) b[2] += period;
      out.push(a.map((v, j) => v * 0.75 + b[j] * 0.25), a.map((v, j) => v * 0.25 + b[j] * 0.75));
    }
    if (!closed) out.push(pts[n - 1]);
    pts = out;
  }
  return pts;
}

/**
 * Drop the points that change nothing: where the line runs straight on and everything it carries changes evenly
 * (a straight run cut into many short pieces is painted as one, which is most of the painting's cost).
 */
function simplify(pts: number[][], closed: boolean) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length - (closed ? 0 : 1); i++) {
    const a = out[out.length - 1], p = pts[i], b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez);
    if (l < 1e-6) { out.push(p); continue; }
    const t = ((p[0] - a[0]) * ex + (p[1] - a[1]) * ez) / (l * l);
    const off = Math.abs((p[0] - a[0]) * ez - (p[1] - a[1]) * ex) / l;
    const even = off < 0.15 && t > 0 && t < 1 && [2, 3, 4, 5, 6].every((k) => Math.abs(p[k] - (a[k] + (b[k] - a[k]) * t)) < 0.01);
    if (!even) out.push(p);
  }
  if (!closed) out.push(pts[pts.length - 1]);
  return out;
}

export function buildPathNet(W: World, thresholds: readonly Threshold[] = []): PathNet {
  const joinsFrom = (fx: number, fz: number, x: number, z: number) =>
    W.inBounds(x, z) && W.isPath(x, z) && (W.level(x, z) === W.level(fx, fz) || (directionTo([x, z], [fx, fz]) >= 0 && W.ramp(fx, fz, x, z)));
  const nodes: Node[] = [], id = new Int32Array(N * N).fill(-1);
  const add = (n: Omit<Node, 'links'>) => { nodes.push({ ...n, links: [] }); return nodes.length - 1; };
  const link = (a: number, b: number) => { if (!nodes[a].links.includes(b)) { nodes[a].links.push(b); nodes[b].links.push(a); } };
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (!W.isPath(tx, tz)) continue;
    id[tz * N + tx] = add({ x: (tx + 0.5) * P, z: (tz + 0.5) * P, stone: W.surface(tx, tz) === Surface.Stone ? 1 : 0, level: W.level(tx, tz), tile: tz * N + tx, stub: false });
  }
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    const a = id[tz * N + tx];
    if (a < 0) continue;
    const me = nodes[a];
    DIRS.forEach(([dx, dz]) => {
      const x = tx + dx, z = tz + dz;
      if (joinsFrom(tx, tz, x, z)) link(a, id[z * N + x]);
      // out onto a bridge's landing: a stub to the edge (the landing paints its own apron)
      else if (W.inBounds(x, z) && bridgeLanding(W, x, z, directionTo([x, z], [tx, tz])))
        link(a, add({ x: me.x + dx * P / 2, z: me.z + dz * P / 2, stone: me.stone, level: me.level, tile: me.tile, stub: true }));
    });
    // a diagonal step with nothing beside it
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (joinsFrom(tx, tz, tx + dx, tz + dz) && !joinsFrom(tx, tz, tx + dx, tz) && !joinsFrom(tx, tz, tx, tz + dz)) link(a, id[(tz + dz) * N + tx + dx]);
    }
  }
  const doors: PathNet['doors'] = Array.from({ length: N * N }, () => []);
  for (const t of thresholds) {
    const a = id[t.tz * N + t.tx];
    if (a < 0) continue;
    const me = nodes[a], [dx, dz] = DIRS[t.d];
    link(a, add({ x: me.x + dx * P / 2, z: me.z + dz * P / 2, stone: me.stone, level: me.level, tile: me.tile, stub: true }));
    doors[me.tile].push({ x: me.x + dx * P / 2, z: me.z + dz * P / 2, dx, dz, stone: me.stone });
  }
  const deg = (n: number) => nodes[n].links.length;
  // how trodden each node is: junctions, doors and bridges are busy; a dead end is quiet
  const traffic = nodes.map((n, i) => n.stub ? 1 : deg(i) >= 3 ? 0.8 : deg(i) <= 1 ? 0.15 : n.links.some(l => nodes[l].stub) ? 0.85 : 0.5);

  // ---------- chains ----------
  const seen = new Set<number>(), key = (a: number, b: number) => Math.min(a, b) * 65536 + Math.max(a, b);
  const chains: { nodes: number[]; closed: boolean }[] = [];
  const walk = (u: number, v: number) => {
    const list = [u, v]; seen.add(key(u, v));
    let prev = u, cur = v;
    while (deg(cur) === 2) {
      const next = nodes[cur].links[0] === prev ? nodes[cur].links[1] : nodes[cur].links[0];
      if (seen.has(key(cur, next))) break;
      seen.add(key(cur, next)); list.push(next); prev = cur; cur = next;
    }
    return list;
  };
  for (let u = 0; u < nodes.length; u++) {
    if (deg(u) === 0) chains.push({ nodes: [u], closed: false });
    else if (deg(u) !== 2) for (const v of nodes[u].links) if (!seen.has(key(u, v))) chains.push({ nodes: walk(u, v), closed: false });
  }
  for (let u = 0; u < nodes.length; u++) {
    if (deg(u) !== 2 || seen.has(key(u, nodes[u].links[0]))) continue;
    const list = walk(u, nodes[u].links[0]);
    if (list[list.length - 1] === u) list.pop();
    chains.push({ nodes: list, closed: true });
  }

  // ---------- smoothed points and segments ----------
  const seg: number[] = [], bins: number[][] = Array.from({ length: N * N }, () => []);
  const REACH = 0.62 * P;
  let chain = 0;
  const push = (a: number[], b: number[], seed: number, inner: boolean) => {
    const i = seg.length / SEG;
    seg.push(a[0], a[1], b[0], b[1], a[2], b[2], a[3], b[3], a[4], b[4], a[5], b[5],
      Math.floor(Math.min(a[6], b[6]) + 1e-4), Math.ceil(Math.max(a[6], b[6]) - 1e-4), seed, chain, inner ? 1 : 0);
    const x0 = Math.floor((Math.min(a[0], b[0]) - REACH) / P), x1 = Math.floor((Math.max(a[0], b[0]) + REACH) / P);
    const z0 = Math.floor((Math.min(a[1], b[1]) - REACH) / P), z1 = Math.floor((Math.max(a[1], b[1]) + REACH) / P);
    for (let z = Math.max(0, z0); z <= Math.min(N - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(N - 1, x1); x++) bins[z * N + x].push(i);
  };
  // a link with a whole square of path on both its sides (the square at a tile toward dx, dz: all four joined)
  const square = (tx: number, tz: number, dx: number, dz: number) => joinsFrom(tx, tz, tx + dx, tz) && joinsFrom(tx, tz, tx, tz + dz) && joinsFrom(tx, tz, tx + dx, tz + dz);
  const innerLink = (a: number, b: number) => {
    const A = nodes[a], B = nodes[b];
    if (A.stub || B.stub) return false;
    const ax = A.tile % N, az = (A.tile / N) | 0, dx = B.tile % N - ax, dz = ((B.tile / N) | 0) - az;
    if (Math.abs(dx) + Math.abs(dz) !== 1) return false;
    return dx ? square(ax, az, dx, 1) && square(ax, az, dx, -1) : square(ax, az, 1, dz) && square(ax, az, -1, dz);
  };
  for (const c of chains) {
    chain++;
    const m = c.nodes.length, inner = m > 1 && c.nodes.every((n, k) => k === m - 1 && !c.closed ? true : innerLink(n, c.nodes[(k + 1) % m]));
    // per point: x, z, q, stone, traffic, tip, level
    const pts = c.nodes.map((n, k) => [nodes[n].x, nodes[n].z, k, nodes[n].stone, traffic[n], 0, nodes[n].level]);
    const ends = !c.closed && c.nodes.length > 1;
    // a dead end runs on a little past its tile's centre and frays out into the grass
    if (ends) for (const [e, f, q] of [[0, 1, -0.26], [c.nodes.length - 1, c.nodes.length - 2, c.nodes.length - 1 + 0.26]] as const) {
      const n = c.nodes[e];
      if (nodes[n].stub || deg(n) !== 1) continue;
      const p = pts[e], o = pts[f], l = Math.hypot(p[0] - o[0], p[1] - o[1]) || 1;
      p[5] = 0.5;
      const tip = [p[0] + (p[0] - o[0]) / l * 0.26 * P, p[1] + (p[1] - o[1]) / l * 0.26 * P, q, p[3], 0.05, 1, p[6]];
      if (e === 0) pts.unshift(tip); else pts.push(tip);
    }
    if (c.nodes.length === 1) { const p = pts[0]; p[5] = 0.3; push(p, p, Math.floor(hash3(c.nodes[0], 0, 0, 501) * 1e6), false); continue; }
    // first relax each centre toward its neighbours' (a staircase straightens into a diagonal, a turn widens), then
    // cut the corners into a curve
    for (let pass = 0; pass < 2; pass++) {
      const was = pts.map((p) => p.slice()), m = pts.length;
      for (let i = c.closed ? 0 : 1; i < (c.closed ? m : m - 1); i++) {
        const a = was[(i - 1 + m) % m], b = was[(i + 1) % m];
        pts[i][0] = (a[0] + 2 * was[i][0] + b[0]) / 4; pts[i][1] = (a[1] + 2 * was[i][1] + b[1]) / 4;
      }
    }
    const smooth = simplify(chaikin(pts, c.closed, 3, c.nodes.length), c.closed), n = smooth.length, legs = c.closed ? n : n - 1;
    const tileOf = (q: number) => { const k = ((Math.floor(q) % c.nodes.length) + c.nodes.length) % c.nodes.length; return nodes[c.nodes[k]].tile; };
    for (let i = 0; i < legs; i++) {
      const a = smooth[i], b = smooth[(i + 1) % n].slice();
      if (c.closed) while (b[2] < a[2] - c.nodes.length / 2) b[2] += c.nodes.length;
      // the stretch between two tile centres is one course of stones, seeded by its two tiles
      const k0 = Math.floor((a[2] + b[2]) / 2);
      push(a, b, Math.floor(hash3(tileOf(k0), tileOf(k0 + 1), 0, 502) * 1e6), inner);
    }
  }

  // ---------- plazas: where four path tiles meet, the quarter between their centres is solid ----------
  const boxes: number[][] = Array.from({ length: N * N }, () => []);
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (id[tz * N + tx] < 0) continue;
    const cx = (tx + 0.5) * P, cz = (tz + 0.5) * P, h = P / 2, stone = nodes[id[tz * N + tx]].stone;
    for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      if (!(joinsFrom(tx, tz, tx + dx, tz) && joinsFrom(tx, tz, tx, tz + dz) && joinsFrom(tx, tz, tx + dx, tz + dz))) continue;
      boxes[tz * N + tx].push(Math.min(cx, cx + dx * h), Math.min(cz, cz + dz * h), Math.max(cx, cx + dx * h), Math.max(cz, cz + dz * h), stone);
    }
  }
  return { seg: Float32Array.from(seg), count: seg.length / SEG, bins, boxes, doors };
}

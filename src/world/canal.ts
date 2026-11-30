import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, PPU } from '../render/shared';
import { colMat } from '../render/textures';
import { PADDY_COLORS, PATH_WATER, type PaddyPhase, type PaddyPlan } from './paddy';
import { trickleMesh, type Pour } from './paddySpill';
import { chaikin } from './pathNet';
import { CANAL_STONE, DIRS, HALF, N, vnoise, type World } from './world';

/**
 * Irrigation canals (yōsui): narrow channels the player draws like paths, earth-banked or stone-lined, that carry
 * water from a river or pond to the rice fields. They're scenery: the fields are flooded either way.
 *
 * A canal runs through the tiles it was drawn through (World.canal), as a smooth line like a path's. Where one ends
 * beside a river or pond it takes its water in there; where it ends at a field, the field has a gate (see
 * paddyPlan's intakes) and the canal runs up to it; where it steps down a level it pours over a weir; where a path
 * crosses it, plank bridges carry the path over. The water runs from its source toward its ends, and the path
 * material shows it flowing.
 */

const P = PPU, S = P / 16;

/** Canal water in the path image: PATH_WATER, plus this, plus the way it flows (0–7: eighths of a turn from +x toward +z). */
export const PATH_FLOW = 32;

/** Half widths across a canal (16-px units, times S for art pixels): its water, the wet lip, then an earth bank or stone coping. */
export const CANAL_W = { water: 2.7, lip: 0.8, bank: 2.4, coping: 2.1 };

/** Floats per segment: ax, az, bx, bz, flow distance at each end, stone at each end, level, wet (paints at any height), s at a. */
const CSEG = 11;

export interface CanalNet {
  seg: Float32Array;
  count: number;
  /** Segments near each tile (indices). */
  bins: number[][];
  /** Where a canal pours over a step: onto the canal a level below, or into water below it. */
  pours: (Pour & { stone: boolean })[];
  /** Plank bridges, where a path crosses a canal: the tile, and whether the bridge spans along x. */
  crossings: { t: number; alongX: boolean }[];
}

interface Node { x: number; z: number; stone: number; level: number; flow: number; wet: number; tile: number; links: number[] }

/** A waterwheel's trough pouring out over tile `t`'s side `d` (DIRS, toward the wheel): a canal starting there takes its water from it. */
export interface CanalFeed { t: number; d: number }

/** Lay out every canal on the island, given the fields' plan (for the gates they run up to) and the waterwheels' troughs. */
export function buildCanalNet(W: World, plan: PaddyPlan, feeds: readonly CanalFeed[] = []): CanalNet {
  const nodes: Node[] = [], id = new Int32Array(N * N).fill(-1);
  const add = (n: Omit<Node, 'links'>) => { nodes.push({ ...n, links: [] }); return nodes.length - 1; };
  const link = (a: number, b: number) => { nodes[a].links.push(b); nodes[b].links.push(a); };
  const joins = (x: number, z: number) => DIRS.map(([dx, dz], d) => W.canalJoined(x, z, x + dx, z + dz) ? d : -1).filter((d) => d >= 0);
  for (let t = 0; t < N * N; t++) {
    const x = t % N, z = (t / N) | 0;
    if (!W.isCanal(x, z)) continue;
    id[t] = add({ x: (x + 0.5) * P, z: (z + 0.5) * P, stone: W.canal[t] & CANAL_STONE ? 1 : 0, level: W.level(x, z), flow: 0, wet: 0, tile: t });
  }

  // each canal's end may take water in from a river or pond beside it (or, the water lower, pour out into it): the
  // side it runs straight on into if it can
  const intake = new Int8Array(N * N).fill(-1);
  for (let t = 0; t < N * N; t++) {
    if (id[t] < 0) continue;
    const x = t % N, z = (t / N) | 0, js = joins(x, z);
    if (js.length > 1) continue;
    let best = -1, bh = Infinity;
    DIRS.forEach(([dx, dz], d) => {
      if (!W.isWater(x + dx, z + dz) || W.isCanal(x + dx, z + dz)) return;
      const h = hash3(x, z, d, 601) + (js.length && d !== (js[0] ^ 1) ? 1 : 0);
      if (h < bh) { bh = h; best = d; }
    });
    intake[t] = best;
  }
  // (or from a waterwheel's trough, pouring out at its end)
  const fed = new Int8Array(N * N).fill(-1);
  for (const { t, d } of feeds) if (id[t] >= 0 && joins(t % N, (t / N) | 0).length <= 1) fed[t] = d;
  const source = (t: number) => fed[t] >= 0 || (intake[t] >= 0 && W.level(t % N + DIRS[intake[t]][0], ((t / N) | 0) + DIRS[intake[t]][1]) >= nodes[id[t]].level);

  // how far along each canal from where its water comes in (its source; a canal with none runs from its highest end)
  const dist = new Float32Array(N * N).fill(Infinity);
  const spread = (q: number[]) => {
    for (let i = 0; i < q.length; i++) {
      const t = q[i], x = t % N, z = (t / N) | 0;
      for (const d of joins(x, z)) {
        const u = (z + DIRS[d][1]) * N + x + DIRS[d][0];
        if (dist[u] > dist[t] + 1) { dist[u] = dist[t] + 1; q.push(u); }
      }
    }
  };
  const roots: number[] = [];
  for (let t = 0; t < N * N; t++) if (id[t] >= 0 && source(t)) { dist[t] = 0; roots.push(t); }
  spread(roots);
  for (;;) {
    let root = -1, key = -Infinity;
    for (let t = 0; t < N * N; t++) {
      if (id[t] < 0 || dist[t] < Infinity) continue;
      const k = nodes[id[t]].level * 10 - joins(t % N, (t / N) | 0).length;
      if (k > key) { key = k; root = t; }
    }
    if (root < 0) break;
    // (all of this canal: from its root out)
    dist[root] = 0; spread([root]);
  }
  for (let t = 0; t < N * N; t++) if (id[t] >= 0) nodes[id[t]].flow = dist[t];

  // the links: on to the next tile on one level; to the edge of a step (the upper side pours over a weir); out into
  // the river or pond at an end; up to a field's gate
  const pours: CanalNet['pours'] = [];
  const stub = (a: number, d: number, reach: number, flow: number, wet = 0) => {
    const me = nodes[a], [dx, dz] = DIRS[d];
    link(a, add({ x: me.x + dx * P * reach, z: me.z + dz * P * reach, stone: me.stone, level: me.level, flow, wet, tile: me.tile }));
  };
  const POUR = 2 * (CANAL_W.water + CANAL_W.lip) * S / P;
  for (let t = 0; t < N * N; t++) {
    const a = id[t];
    if (a < 0) continue;
    const x = t % N, z = (t / N) | 0, me = nodes[a];
    for (const d of joins(x, z)) {
      const u = (z + DIRS[d][1]) * N + x + DIRS[d][0], b = id[u];
      if (nodes[b].level === me.level) { if (u > t) link(a, b); continue; }
      stub(a, d, 0.5, (dist[t] + dist[u]) / 2);
      if (me.level > nodes[b].level) pours.push({ t, d, at: 0.5, width: POUR, stone: me.stone > 0 });
    }
    if (fed[t] >= 0) stub(a, fed[t], 0.5, dist[t] - 0.5); // (up under the trough's end)
    const d = intake[t];
    if (d >= 0) {
      if (source(t)) stub(a, d, 0.85, dist[t] - 0.5, 1); // (on under the water's edge)
      else { stub(a, d, 0.5, dist[t] + 0.5); pours.push({ t, d, at: 0.5, width: POUR, stone: me.stone > 0 }); }
    }
  }
  for (const key of plan.intake.keys()) {
    const pt = key >> 2, d = key & 3, cx = pt % N + DIRS[d][0], cz = ((pt / N) | 0) + DIRS[d][1];
    if (!W.inBounds(cx, cz) || id[cz * N + cx] < 0) continue;
    const c = cz * N + cx;
    stub(id[c], d ^ 1, 0.5, dist[c] + 0.5);
  }

  // plank bridges: where a path runs across a canal that runs straight through its tile
  const crossings: CanalNet['crossings'] = [];
  for (let t = 0; t < N * N; t++) {
    const a = id[t], x = t % N, z = (t / N) | 0;
    if (a < 0 || !W.isPath(x, z)) continue;
    const me = nodes[a], alongCanal = (ax: boolean) => me.links.some((l) => (Math.abs(nodes[l].x - me.x) > Math.abs(nodes[l].z - me.z)) === ax);
    const pathOn = (dx: number, dz: number) => W.isPath(x + dx, z + dz) && W.level(x + dx, z + dz) === me.level;
    const cx = alongCanal(true), cz = alongCanal(false), px = pathOn(1, 0) || pathOn(-1, 0), pz = pathOn(0, 1) || pathOn(0, -1);
    if (cx && !cz && pz) crossings.push({ t, alongX: false });
    else if (cz && !cx && px) crossings.push({ t, alongX: true });
  }

  // ---------- chains, smoothed like the paths ----------
  const deg = (n: number) => nodes[n].links.length;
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
  const seg: number[] = [], bins: number[][] = Array.from({ length: N * N }, () => []), REACH = (CANAL_W.water + CANAL_W.lip + CANAL_W.bank + 2) * S;
  const push = (a: number[], b: number[], s: number) => {
    const i = seg.length / CSEG;
    seg.push(a[0], a[1], b[0], b[1], a[3], b[3], a[4], b[4], a[5], Math.max(a[6], b[6]), s);
    const x0 = Math.floor((Math.min(a[0], b[0]) - REACH) / P), x1 = Math.floor((Math.max(a[0], b[0]) + REACH) / P);
    const z0 = Math.floor((Math.min(a[1], b[1]) - REACH) / P), z1 = Math.floor((Math.max(a[1], b[1]) + REACH) / P);
    for (let z = Math.max(0, z0); z <= Math.min(N - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(N - 1, x1); x++) bins[z * N + x].push(i);
  };
  for (const c of chains) {
    // per point: x, z, q, flow, stone, level, wet
    const pts = c.nodes.map((n, k) => { const o = nodes[n]; return [o.x, o.z, k, o.flow, o.stone, o.level, o.wet]; });
    if (pts.length === 1) { push(pts[0], pts[0], 0); continue; }
    // relax the centres toward their neighbours' (a staircase straightens into a diagonal, a turn widens), then
    // cut the corners into a curve
    for (let pass = 0; pass < 2; pass++) {
      const was = pts.map((p) => p.slice()), m = pts.length;
      for (let i = c.closed ? 0 : 1; i < (c.closed ? m : m - 1); i++) {
        const a = was[(i - 1 + m) % m], b = was[(i + 1) % m];
        pts[i][0] = (a[0] + 2 * was[i][0] + b[0]) / 4; pts[i][1] = (a[1] + 2 * was[i][1] + b[1]) / 4;
      }
    }
    const smooth = chaikin(pts, c.closed, 3, c.nodes.length), n = smooth.length, legs = c.closed ? n : n - 1;
    let s = 0;
    for (let i = 0; i < legs; i++) {
      const a = smooth[i], b = smooth[(i + 1) % n];
      push(a, b, s);
      s += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  return { seg: Float32Array.from(seg), count: seg.length / CSEG, bins, pours, crossings };
}

// ---------- paint ----------
const WATER = [76, 136, 142], WATER_EDGE = [54, 102, 110], GLINT = [126, 180, 178];
const MUD = [74, 66, 50], FACE = [124, 104, 74], FACE_LIT = [146, 124, 88];
const STONE = [138, 136, 126], STONE_DARK = [110, 108, 100], JOINT = [92, 96, 88], STONE_EARTH = [98, 88, 66];

/**
 * Paint the canals over a block of tiles (after the paths: a canal crossing a path cuts through it). Each pixel near
 * a canal's line is its water (marked as flowing, its way), the wet lip, then an earth bank with a grassy crown, or
 * stone coping laid in courses along it. A canal paints only on its own level, where the ground lies at its height
 * (it never climbs the face of a step: a weir pours down there), but runs on down to the water it takes in.
 */
export function paintCanals(W: World, net: CanalNet, r: readonly [number, number, number, number], only: ReadonlySet<number> | undefined,
  put: (px: number, pz: number, c: number[], code?: number) => void, phase: PaddyPhase) {
  if (!net.count) return;
  const G = net.seg, crown = PADDY_COLORS[phase].bund;
  const HW = CANAL_W.water * S, LIP = HW + CANAL_W.lip * S;
  for (let tz = r[1]; tz <= r[3]; tz++) for (let tx = r[0]; tx <= r[2]; tx++) {
    const t = tz * N + tx;
    if ((only && !only.has(t)) || !W.hasLand(tx, tz) || W.isWater(tx, tz) || W.isPaddy(tx, tz) || W.isGravel(tx, tz) || W.pinned[t]) continue;
    const lv = W.level(tx, tz), top = W.topY(tx, tz), segs = net.bins[t].filter((i) => G[i * CSEG + 8] === lv);
    if (!segs.length) continue;
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
      const px = tx * P + i, pz = tz * P + j, x = px + 0.5, z = pz + 0.5;
      let best = Infinity, bi = -1, bt = 0;
      for (const k of segs) {
        const o = k * CSEG, ax = G[o], az = G[o + 1], ex = G[o + 2] - ax, ez = G[o + 3] - az, l = ex * ex + ez * ez;
        const u = l ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l)) : 0, qx = x - ax - ex * u, qz = z - az - ez * u, d2 = qx * qx + qz * qz;
        if (d2 < best) { best = d2; bi = k; bt = u; }
      }
      const o = bi * CSEG, stone = G[o + 6] + (G[o + 7] - G[o + 6]) * bt > 0.5;
      const d = Math.sqrt(best), h = hash3(px, pz, 0, 602);
      // a bank's edge wanders a pixel or so (dug by hand); coping is laid true
      const outer = LIP + (stone ? CANAL_W.coping * S : CANAL_W.bank * S + (vnoise(px / (4 * S), pz / (4 * S), 603) - 0.5) * 1.4 * S);
      if (d >= outer) continue;
      // (only where the ground lies at the canal's own height, but for the run down into the water it takes in)
      const wx = x / P - HALF, wz = z / P - HALF;
      if (!G[o + 9] && Math.abs(W.groundAt(wx, wz) - top - W.hillAt(wx, wz)) > 0.12) continue;
      const ex = G[o + 2] - G[o], ez = G[o + 3] - G[o + 1], len = Math.hypot(ex, ez);
      if (d < HW) {
        // the water: darker under the banks, a glint here and there; marked flowing (and which way) for the material
        const fa = G[o + 4], fb = G[o + 5];
        let code = PATH_WATER;
        if (len > 1e-3 && Math.abs(fb - fa) > 1e-4) {
          const sg = fb > fa ? 1 : -1, an = Math.atan2(ez * sg, ex * sg);
          code |= PATH_FLOW | (((Math.round(an / (Math.PI / 4)) % 8) + 8) % 8);
        }
        const gl = vnoise(px / (6 * S), pz / (6 * S), 604) + (h - 0.5) * 0.2;
        put(px, pz, d > HW - 1.1 * S ? WATER_EDGE : gl > 0.72 ? GLINT : WATER, code);
        continue;
      }
      if (d < LIP) { put(px, pz, stone ? STONE_DARK : MUD); continue; }
      if (stone) {
        // coping stones in a course along the canal, each its own length and tone, a joint between; the outer
        // pixel or so earth
        const out = d - LIP, cw = CANAL_W.coping * S;
        if (out > cw - 0.8 * S) { put(px, pz, STONE_EARTH); continue; }
        const along = G[o + 10] + bt * len, side = (x - G[o]) * ez - (z - G[o + 1]) * ex > 0 ? 1 : 0;
        const course = Math.floor((along + side * 2.3 * S) / (4.6 * S)), rel = (along + side * 2.3 * S) - course * 4.6 * S;
        if (rel < 1) { put(px, pz, JOINT); continue; }
        const tone = (hash3(course, side, Math.floor(G[o + 10]), 605) - 0.5) * 18;
        let c = STONE.map((v) => v + tone);
        if (out < 0.8 * S) c = c.map((v) => v - 16); // the edge over the water, in shadow
        else if (out > cw - 1.7 * S) c = c.map((v) => v + 10); // the lit outer arris
        if (h > 0.97) c = [98, 116, 80]; // moss in a crack
        put(px, pz, c);
        continue;
      }
      // an earth bank: its inner face down to the water, a grassy crown, its outer foot giving way to the meadow
      // (grass may grow there)
      const out = d - LIP, bw = outer - LIP;
      if (out < 1.3 * S) { put(px, pz, out > 0.7 * S && h > 0.4 ? FACE_LIT : FACE); continue; }
      if (out > bw - 0.8 * S) { put(px, pz, crown.map((v) => v * 0.86), 8); continue; }
      let c = crown.map((v) => v * 1.1 + 6);
      if (h > 0.9) c = c.map((v) => v + 12);
      else if (h < 0.1) c = FACE_LIT;
      put(px, pz, c);
    }
  }
}

// ---------- weirs and plank bridges ----------
/**
 * The canals' woodwork and stone: a weir board (or a cut stone sill, on a stone canal) across each lip where a canal
 * pours down a step, with the water slipping down the face below; and plank bridges where paths cross: two
 * stringers resting on the banks, planks laid across them.
 */
export function canalGroup(W: World, net: CanalNet) {
  const group = new THREE.Group(), wood: THREE.BufferGeometry[] = [], planks: THREE.BufferGeometry[] = [], stone: THREE.BufferGeometry[] = [];
  const trickles = trickleMesh(W, net.pours);
  if (trickles) group.add(trickles);
  const box = (list: THREE.BufferGeometry[], sx: number, sy: number, sz: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(sx, sy, sz); g.translate(x, y, z); list.push(g);
  };
  const span = 2 * (CANAL_W.water + CANAL_W.lip) * S / P;
  for (const { t, d, stone: stony } of net.pours) {
    const tx = t % N, tz = (t / N) | 0, [dx, dz] = DIRS[d], ax = Math.abs(dz), az = Math.abs(dx);
    // the lip: in from the tile's edge to where the ground still lies at the canal's height
    const top = W.topY(tx, tz);
    let k = 0;
    const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5;
    while (k < 0.4 && W.groundAt(ex - dx * k, ez - dz * k) - W.hillAt(ex - dx * k, ez - dz * k) < top - 0.05) k += 1 / 32;
    const x = ex - dx * (k + 0.03), z = ez - dz * (k + 0.03), y = W.groundAt(x, z);
    const w = span + 0.08;
    if (stony) box(stone, ax ? w : 0.1, 0.07, ax ? 0.1 : w, x, y + 0.01, z);
    else {
      box(wood, ax ? w : 0.05, 0.06, ax ? 0.05 : w, x, y + 0.015, z);
      for (const side of [-1, 1]) box(wood, 0.035, 0.12, 0.035, x + ax * side * w / 2, y + 0.03, z + az * side * w / 2);
    }
  }
  const L = 2 * (CANAL_W.water + CANAL_W.lip + CANAL_W.bank * 0.6) * S / P, WIDE = 0.32, NP = 6;
  for (const { t, alongX } of net.crossings) {
    const x = t % N - HALF + 0.5, z = ((t / N) | 0) - HALF + 0.5, y = W.groundAt(x, z);
    // stringers along the span, either side, resting on the banks
    for (const side of [-1, 1]) {
      const sx = alongX ? 0 : side * (WIDE / 2 - 0.035), sz = alongX ? side * (WIDE / 2 - 0.035) : 0;
      box(wood, alongX ? L : 0.04, 0.045, alongX ? 0.04 : L, x + sx, y + 0.035, z + sz);
    }
    // the planks across them, a little apart (the water shows between), each set a touch unevenly
    for (let i = 0; i < NP; i++) {
      const f = -L / 2 + (L * (i + 0.5)) / NP, tilt = (hash3(t, i, 0, 606) - 0.5) * 0.012, along = (hash3(t, i, 1, 606) - 0.5) * 0.03;
      box(planks, alongX ? L / NP - 0.02 : WIDE + along, 0.026, alongX ? WIDE + along : L / NP - 0.02, x + (alongX ? f : 0), y + 0.07 + tilt, z + (alongX ? 0 : f));
    }
  }
  for (const [list, color] of [[wood, '#5e4a33'], [planks, '#a88b62'], [stone, '#8e8c84']] as const) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list), colMat(color));
    list.forEach((g) => g.dispose());
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

import type { TileRect } from './regions';
import { TUNE } from '../tune';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, toonMat } from '../render/shared';
import { CARVE } from './hydro';
import { brinkOffset, steppedRows } from './water';
import { ecologyTint, type Conditions, type Ecology } from './ecology';
import { fallWetness, rimBlocks, rimSlabs, type RimBlock, type RimSlab } from './rimRocks';
import { settle } from './settle';
import { angularStone, ROCK_TONES } from './stones';
import { DEPTH, DIRS, GN, HALF, HILL_MAX, HILL_MIN, K2, LH, MAX_LEVEL, MIN_LEVEL, N, Surface, vnoise, World } from './world';

/** Ground vertices per tile edge: one per plateau-field sample, so cliff faces have shape. */
const SUB = K2;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;
/** Directions sampled for the shade at the foot of a rise. */
const FOOT_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
/** River bed (where the carve is deep) and the sandy band along the shore. */
const BED = new THREE.Color(), SAND = new THREE.Color(); // set from TUNE.water on each recolour
/** Steep, rocky banks and calm, muddy ones (the sandy ones take TUNE.water.sand). */
const ROCKY = new THREE.Color('#77746b'), MUD = new THREE.Color('#4e4434'), shore = new THREE.Color();
const SOIL = new THREE.Color('#84725b');
/** Bare rock (the rock study): weathered grey stone, a warmer and a cooler cast in broad patches, darker where damp. */
const STONE_WARM = new THREE.Color('#a29d8f'), STONE_COOL = new THREE.Color('#8f918b'), STONE_DAMP = new THREE.Color('#6d706a'), stone = new THREE.Color();
/** Exposed ground leans toward this golden multiple of its green. */
const DRY_TINT = new THREE.Color(1.2, 1.07, 0.74);
const ROCK_TOP = new THREE.Color('#b5b4a4'), ROCK_MID = new THREE.Color('#787a72');
const ROCK_BOTTOM = new THREE.Color('#2b3549'), ROCK_PAD = new THREE.Color('#826e58');
/** Rock darkened by spray where a waterfall pours off the rim, and the moss that grows on it near the top. */
const WET_ROCK = new THREE.Color('#3f4f47'), WET_MOSS = new THREE.Color('#4f6e3c');
/** Earth faces beside falling or running water: dark, with moss. */
const WET_EARTH = new THREE.Color('#3b5733');
// (the island's walls and the rocks along its rims ride settling land with the ground they edge)
const cliffMat = toonMat({ vertexColors: true, side: THREE.DoubleSide, settle: true });
const screeMat = toonMat({ vertexColors: true, flat: true, settle: true, facets: 1.5 });
/** Cliffs at least this many levels high shed a few loose rocks at their foot. */
const SCREE_MIN = 2;
/** Edge walls and scree are built in square chunks of this many tiles. */
const CHUNK = 8, CHUNKS = Math.ceil(N / CHUNK);
/** One chunk's wall and scree meshes, with the walls' untinted rock colour and grass share per vertex. */
interface Chunk { walls: THREE.Mesh | null; scree: THREE.Mesh | null; rock: Float32Array; grass: Float32Array }

/**
 * A tile easing from what it showed to its new shape: its vertex patch's heights and normals, from and to (the
 * normals come from the heightfield, so they're carried too, or the cliff shading would jump ahead of the land).
 */
interface Settle {
  t: number; dur: number; from: Float32Array; to: Float32Array;
  nFrom: Float32Array | null; nTo: Float32Array | null;
  /** Colours too: the ground's shading comes from its shape (cliff earth, foot shadow), so it would show early. */
  cFrom: Float32Array | null; cTo: Float32Array | null;
}

/** Index entries per tile: two triangles per cell of its (SUB+1)² vertex patch. */
const TILE_INDICES = SUB * SUB * 6;
/** Fill one tile's slice of the ground index: its triangles where there is land, else all collapsed onto one vertex. */
function writeTileIndex(index: Uint32Array, slot: number, land: boolean) {
  const base = slot * (SUB + 1) * (SUB + 1);
  let k = slot * TILE_INDICES;
  if (!land) { index.fill(base, k, k + TILE_INDICES); return; }
  for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
    const a = base + j * (SUB + 1) + i, b = a + 1, c = a + SUB + 1, d = c + 1;
    index[k++] = a; index[k++] = c; index[k++] = b; index[k++] = b; index[k++] = c; index[k++] = d;
  }
}

/**
 * The island shell's rock colour a fraction `t` of the way down its face, as the walls use it. Rim blocks share
 * it, so they read as the same rock as the cliff, told apart only by their lit and shaded planes.
 */
function shellRock(t: number, out: THREE.Color) {
  out.copy(ROCK_TOP).lerp(ROCK_MID, Math.min(1, t * 1.7));
  if (t > 0.45) out.lerp(ROCK_BOTTOM, Math.min(1, (t - 0.45) / 0.55));
  return out;
}

/**
 * A faceted solid from stacked rings of points (same count each, bottom to top), closed with a cap on the top
 * ring. Flat normals and a colour per face, chosen by `colour(normal, centroid)`; triangles are turned to face
 * away from the solid's axis (sides) or upward (cap). Non-indexed, with uvs, like the other scree pieces.
 */
function faceted(rings: THREE.Vector3[][], colour: (n: THREE.Vector3, c: THREE.Vector3) => THREE.Color) {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const axis = rings.flat().reduce((sum, p) => sum.add(p), new THREE.Vector3()).divideScalar(rings.flat().length);
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), n = new THREE.Vector3(), c = new THREE.Vector3();
  const tri = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, cap: boolean) => {
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a));
    if (n.lengthSq() < 1e-12) return;
    n.normalize();
    c.copy(a).add(b).add(d).divideScalar(3);
    const out = cap ? n.y < 0 : n.x * (c.x - axis.x) + n.z * (c.z - axis.z) < 0;
    if (out) { [b, d] = [d, b]; n.negate(); }
    const k = colour(n, c);
    for (const p of [a, b, d]) { pos.push(p.x, p.y, p.z); nor.push(n.x, n.y, n.z); col.push(k.r, k.g, k.b); }
  };
  for (let r = 0; r + 1 < rings.length; r++) {
    const lo = rings[r], hi = rings[r + 1];
    for (let k = 0; k < lo.length; k++) {
      const j = (k + 1) % lo.length;
      tri(lo[k], lo[j], hi[j], false); tri(lo[k], hi[j], hi[k], false);
    }
  }
  const top = rings[rings.length - 1];
  for (let k = 1; k + 1 < top.length; k++) tri(top[0], top[k], top[k + 1], true);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** A rock's stone (out): darker to paler by `k` (0..1), in the rock top's own greys. */
function bareStone(out: THREE.Color, k: number) {
  // (the rock top's own greys, as painted (features), so the stones and the slab they stand in are one stone)
  const t = Math.min(2.999, k * 3), i = Math.floor(t), a = ROCK_TONES[ROCK_ORDER[i]], b = ROCK_TONES[ROCK_ORDER[i + 1]], f = t - i;
  return out.setRGB((a[0] + (b[0] - a[0]) * f) / 255, (a[1] + (b[1] - a[1]) * f) / 255, (a[2] + (b[2] - a[2]) * f) / 255, THREE.SRGBColorSpace);
}
/** The rock top's tones from darkest to palest. */
const ROCK_ORDER = [3, 1, 0, 2];
/** A rim block: an irregular six-sided column, narrower at its foot, with a bevelled top that slopes outward. */
function blockGeometry(b: RimBlock) {
  const h = b.top - b.bottom, bevel = Math.min(0.07, h * 0.1), tint = new THREE.Color(), q = (k: number, salt: number) => hash3(k, salt, 0, b.seed * 997);
  // A roughly rectangular footprint (flat front, like split stone), its corners jittered, one sometimes chamfered,
  // and turned a little off the edge.
  const corners: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const shape: [number, number][] = [];
  corners.forEach(([cu, cv], k) => {
    const u = cu * b.along * (0.85 + 0.2 * q(k, 0)), v = cv * b.across * (0.8 + 0.3 * q(k, 1));
    if (q(k, 2) < 0.3) { shape.push([u * 0.7, v], [u, v * 0.6]); return; }
    shape.push([u, v]);
  });
  // Keep the footprint convex and in order around its centre for the faceted solid.
  shape.sort((p1, p2) => Math.atan2(p1[1], p1[0]) - Math.atan2(p2[1], p2[0]));
  const turn = (q(9, 3) - 0.5) * 0.3, cos = Math.cos(turn), sin = Math.sin(turn);
  for (const p of shape) { const [u, v] = p; p[0] = u * cos - v * sin; p[1] = u * sin + v * cos; }
  const ring = (y: number, scale: number, slope = 0) => shape.map(([u, v]) => new THREE.Vector3(
    b.x + (b.ax * u + b.ox * v) * scale, y - slope * (v / b.across), b.z + (b.az * u + b.oz * v) * scale));
  const shade = 0.9 + 0.18 * b.seed;
  // A hanging block narrows in two steps to its point; the others stand on a narrower foot.
  const sides = b.taper !== undefined ? [ring(b.bottom, b.taper), ring(b.bottom + h * 0.45, 0.62), ring(b.top - bevel, 1)] : [ring(b.bottom, 0.62), ring(b.top - bevel, 1)];
  return faceted([...sides, ring(b.top, 0.8, 0.06)], (n, c) => {
    // Same ramp as the shell behind, by depth below the lip; tops catch a slightly paler bevel.
    const t = Math.max(0, b.lip - c.y) / (b.lip + DEPTH), bare = b.bare ?? 0;
    shellRock(t, tint);
    // (a rock plateau's own grey stone, greyed and cooled as its faces are: see the strata cliff)
    if (bare > 0) tint.lerp(bareStone(tint.clone(), b.seed).multiplyScalar(1 - 0.3 * t), bare);
    tint.multiplyScalar(shade * (n.y > 0.5 ? 1.08 : 1));
    // Beside a waterfall the block is wet and dark, its top and upper faces mossy (on bare rock, dark wet stone with
    // only a film of moss on its tops)
    if (b.wet > 0) tint.lerp(WET_ROCK, b.wet * (0.8 - 0.25 * bare)).lerp(WET_MOSS, b.wet * (n.y > 0.5 ? 0.85 - 0.55 * bare : (0.3 + 0.4 * Math.max(0, 1 - t * 2)) * (1 - 0.85 * bare)));
    return tint;
  });
}

/**
 * Stones along a rock's edge with the meadow on its level, in tile (tx, tz): big ones half sunk in the turf at
 * the edge, smaller ones and then pebbles spilling out from it and thinning over about a tile, as rock breaks up
 * and its rubble lies in the grass (how near the rock is: World.rockNearS).
 */
function edgeStones(W: World, tx: number, tz: number, parts: THREE.BufferGeometry[]) {
  const x0 = tx - HALF, z0 = tz - HALF;
  let lo = 1, hi = 0;
  for (const [u, v] of [[0.5, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]]) { const n = W.rockNearAt(x0 + u, z0 + v); lo = Math.min(lo, n); hi = Math.max(hi, n); }
  if (hi < 0.04 || lo > 0.9) return;
  const tone = new THREE.Color();
  for (let k = 0; k < 26; k++) {
    const r = (salt: number) => hash3(tx, tz, k, salt);
    const x = x0 + 0.04 + 0.92 * r(601), z = z0 + 0.04 + 0.92 * r(602), near = W.rockNearAt(x, z);
    if (near < 0.03 || near > 0.85) continue;
    // most along the edge itself, thinning out into the meadow and in onto the rock
    const p = near < 0.42 ? Math.pow(near / 0.42, 0.6) : (0.85 - near) / 0.43;
    if (r(603) > p * 0.85) continue;
    const [fx, fz] = W.tileAt(x, z);
    if (!W.hasLand(fx, fz) || W.isWater(fx, fz) || W.isPath(fx, fz) || W.isPaddy(fx, fz) || W.isGravel(fx, fz) || W.pinned[W.idx(fx, fz)] ||
        !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.2 || W.slopeAt(x, z) > 0.6 || W.onStairs(x, z)) continue;
    // big ones only near the edge; further out, smaller, and pebbles at the far end
    const kind = r(604), big = near > 0.25 && kind < 0.3, mid = !big && kind < 0.55 + 0.3 * near;
    const size = big ? 0.16 + 0.16 * r(605) ** 1.5 : mid ? 0.06 + 0.06 * r(605) : 0.025 + 0.025 * r(605);
    bareStone(tone, r(606)).multiplyScalar(0.92 + 0.18 * r(607));
    const turn = r(611) * Math.PI * 2;
    parts.push(angularStone({
      x, y: W.groundAt(x, z), z, w: size * (0.85 + 0.45 * r(608)), d: size * (0.7 + 0.4 * r(609)), h: size * (big ? 0.8 + 0.5 * r(610) : 0.6 + 0.5 * r(610)),
      turn, lean: (r(612) - 0.5) * 0.35, seed: r(613), tone, bury: big ? 0.25 + 0.2 * r(614) : 0.2 + 0.2 * r(614),
      cut: 0.35 + 0.4 * r(615), taper: 0.65 + 0.3 * r(616), moss: big && r(617) < 0.5 ? 0.25 + 0.3 * r(618) : 0,
    }));
    // a big one has broken bits lying around its foot
    if (big) for (let j = 0, n = 1 + Math.floor(r(619) * 3.5); j < n; j++) {
      const a = turn + j * 2.1 + r(620 + j), dist = size * (1.05 + 0.4 * r(625 + j)), cs = size * (0.18 + 0.22 * r(630 + j));
      const cx = x + Math.cos(a) * dist, cz = z + Math.sin(a) * dist;
      if (!W.onDrawnLand(cx, cz) || W.wetAt(cx, cz) > 0.2) continue;
      parts.push(angularStone({ x: cx, y: W.groundAt(cx, cz), z: cz, w: cs, d: cs * (0.7 + 0.4 * r(635 + j)), h: cs * (0.6 + 0.5 * r(640 + j)),
        turn: r(645 + j) * 6.3, lean: (r(650 + j) - 0.5) * 0.5, seed: r(655 + j), tone, bury: 0.2, cut: 0.5, taper: 0.7 }));
    }
  }
}

/** Lattice cells per tile along a rock face, and the most one block spans. */
const FACE_CELLS = 3, FACE_MAX = 5;
/**
 * A rock plateau's face, above tile (tx, tz) on its edge toward d (`drop` levels up), broken into blocks of its
 * stone: along a fixed world lattice (a third of a tile) merged at random into blocks from a third of a tile to
 * over a tile and a half, so the joints never follow the tile grid. Each stands a little out of the face; most reach
 * from the foot to just under the lip, some stop short of it (a step in the face), and some lean out further, so
 * the face is a row of jointed columns with lit and shaded planes rather than one smooth wall.
 */
function faceBlocks(W: World, tx: number, tz: number, d: number, drop: number, parts: THREE.BufferGeometry[]) {
  const [dx, dz] = DIRS[d], alongX = dz !== 0, line = alongX ? tz + (dz > 0 ? 1 : 0) : tx + (dx > 0 ? 1 : 0), k0 = alongX ? tx : tz;
  const key = (d + 1) * 7919 + line * 211, base = W.topY(tx, tz), lip = base + drop * LH;
  const faceAt = (k: number) => {
    const x = alongX ? k : tx, z = alongX ? tz : k;
    return W.hasLand(x, z) && W.isRock(x + dx, z + dz) && W.level(x + dx, z + dz) - W.level(x, z) >= 1;
  };
  // where the face turns a corner (its run ends here), a big stone wraps the corner, standing to the lip
  for (const end of [-1, 1]) {
    if (faceAt(k0 + end) || hash3(key, k0 * 2 + end, 0, 551) > 0.75) continue;
    const r = (salt: number) => hash3(key, k0 * 2 + end, 1, salt);
    const t = end * 0.5 - end * (0.08 + 0.06 * r(552));
    const cx = tx - HALF + 0.5 + dx * 0.5 + Math.abs(dz) * t, cz = tz - HALF + 0.5 + dz * 0.5 + Math.abs(dx) * t, size = 0.24 + 0.1 * r(553);
    const tone = bareStone(new THREE.Color(), r(554)).multiplyScalar(0.9 + 0.2 * r(555));
    // (a chunk of the corner, sunk into it: its top just under the lip, a lower one under it on a tall face)
    const h = Math.min(lip - base + 0.08, 0.85) * (0.75 + 0.2 * r(557));
    // set against the face where it really stands at the stone's middle height (a narrow column's face leans in
    // from the tile's edge: a stone at the edge would stick out round its top like a cap)
    let fx = cx, fz = cz;
    for (let step = -0.45; step <= 0.6; step += 1 / 32) {
      fx = cx - dx * step; fz = cz - dz * step;
      if (W.groundAt(fx, fz) < lip - 0.03 - h / 2) break;
    }
    parts.push(angularStone({ x: fx + dx * size * 0.6, y: lip - 0.03 - h, z: fz + dz * size * 0.6, w: size, d: size * (0.9 + 0.2 * r(556)), h,
      turn: Math.atan2(-dx, -dz) + (r(558) - 0.5) * 0.8, lean: (r(559) - 0.3) * 0.12, seed: r(560), tone, cut: 0.75, taper: 0.8 + 0.15 * r(561), brow: 0.25, moss: r(562) < 0.4 ? 0.4 : 0 }));
  }
  const isStart = (i: number) => ((i % FACE_MAX) + FACE_MAX) % FACE_MAX === 0 || hash3(key, i, 0, 521) < 0.32;
  const seen = new Set<number>();
  for (let i = k0 * FACE_CELLS; i < (k0 + 1) * FACE_CELLS; i++) {
    let s = i, e = i + 1;
    while (!isStart(s)) s--;
    while (!isStart(e)) e++;
    if (seen.has(s)) continue;
    seen.add(s);
    let lo = k0, hi = k0;
    while (lo - 1 >= Math.floor(s / FACE_CELLS) && faceAt(lo - 1)) lo--;
    while (hi + 1 <= Math.floor((e - 1) / FACE_CELLS) && faceAt(hi + 1)) hi++;
    const a = Math.max(s / FACE_CELLS, lo), b = Math.min(e / FACE_CELLS, hi + 1), mid = (a + b) / 2;
    if (b - a < 0.25 || Math.floor(mid) !== k0) continue;
    const r = (salt: number) => hash3(key, s, 0, salt);
    if (r(522) < 0.12) continue; // a stretch of plain face between
    const gap = 0.02 + 0.03 * r(523), along = (b - a) / 2 - gap;
    // most reach to just under the lip; some stop short, a step down in the face
    const top = r(524) < 0.3 ? base + (lip - base) * (0.45 + 0.3 * r(525)) : lip - 0.015 - 0.1 * r(526);
    const bottom = base - 0.08, y = (top + bottom) / 2, reach = 0.025 + 0.09 * r(527) ** 1.5, across = 0.14 + 0.08 * r(528);
    // the face at this block's middle height: walk out from inside the rock until the ground drops below it
    const t = mid - k0 - 0.5;
    const ex = tx - HALF + 0.5 + dx * 0.5 + Math.abs(dz) * t, ez = tz - HALF + 0.5 + dz * 0.5 + Math.abs(dx) * t;
    let fx = ex, fz = ez, found = false;
    for (let step = -0.45; step <= 0.6 && !found; step += 1 / 32) {
      fx = ex - dx * step; fz = ez - dz * step;
      found = W.groundAt(fx, fz) < y;
    }
    if (!found) continue;
    // each an angular stone (see stones): turned and leaning a little its own way, often with a sloped brow, so
    // its planes and its neighbours' catch the light differently; moss on some tops
    const tone = new THREE.Color(), face = Math.atan2(-dx, -dz);
    const block = (bottom: number, top: number, reach: number, along: number, shift: number, seed: number) => {
      const q = (salt: number) => hash3(seed * 1000, salt, 0, 541);
      bareStone(tone, q(1)).multiplyScalar(0.84 + 0.28 * q(2));
      parts.push(angularStone({
        x: fx - dx * (reach - across) + Math.abs(dz) * shift, y: bottom, z: fz - dz * (reach - across) + Math.abs(dx) * shift,
        w: along, h: top - bottom, d: across, turn: face + (q(3) - 0.5) * 0.45, lean: (q(4) - 0.4) * 0.12, seed,
        tone, cut: 0.35 + 0.35 * q(5), taper: 0.8 + 0.15 * q(6), brow: q(7) < 0.55 ? 0.15 + 0.3 * q(8) : 0,
        moss: q(9) < 0.35 ? 0.25 + 0.4 * q(10) : 0,
      }));
    };
    // mostly in beds, one over another (two, or three on a tall face), each standing out by its own amount and a
    // little shorter or shifted along (bedding joints across the face), so the face reads as stacked blocks
    const beds = top - bottom > 1.05 && r(536) < 0.6 ? 3 : top - bottom > 0.45 && r(530) < 0.8 ? 2 : 1;
    let from = bottom, out = reach, len = along, at = 0;
    for (let b = 0; b < beds; b++) {
      const to = b === beds - 1 ? top : from + (top - from) * (1 / (beds - b)) * (0.75 + 0.5 * hash3(key, s, b, 531));
      block(from, to, out, len, at, hash3(key, s, b, 529));
      from = to + 0.01;
      const shorter = len * (0.72 + 0.28 * hash3(key, s, b, 532));
      at += (hash3(key, s, b, 534) - 0.5) * (len - shorter) * 2; len = shorter;
      out = Math.max(0.01, out + (hash3(key, s, b, 533) - 0.55) * 0.12);
    }
  }
}

/** Does water on this tile stand above a stone wall on its edge toward d (a tall drop, or one beside built ground)? */
function riverWall(W: World, tx: number, tz: number, d: number) {
  const nx = tx + DIRS[d][0], nz = tz + DIRS[d][1];
  if (!W.isWater(tx, tz) || !W.hasLand(nx, nz) || W.isWater(nx, nz)) return false;
  const drop = W.level(tx, tz) - W.level(nx, nz);
  if (drop < 1) return false;
  return drop >= 2 || W.isPath(nx, nz) || W.isPaddy(nx, nz) || W.isGravel(nx, nz) || W.pinned[W.idx(nx, nz)] > 0;
}

/**
 * Ishigaki: a dry-stone wall down the face of a tile's edge toward d, from its top to the ground below: courses
 * of stones a little under a fifth of a level high, laid in an irregular bond, each course set back a touch (the
 * wall leans into the slope). `capped` lays a row of flat coping stones along the top, set into the bank.
 */
function stoneWall(W: World, parts: THREE.BufferGeometry[], tx: number, tz: number, d: number, capped: boolean) {
  const [dx, dz] = DIRS[d], nx = tx + dx, nz = tz + dz;
  const ax = Math.abs(dz), az = Math.abs(dx), top = W.topY(tx, tz), bottom = W.topY(nx, nz), H = top - bottom;
  const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5, rows = Math.max(3, Math.round(H / 0.17)), rh = H / rows;
  // the face at height y, a distance `mid` along the edge: walk in from the low side until the ground rises to it
  // (from outside in, so water carved into the high side beyond the face doesn't count)
  const face = (mid: number, y: number): [number, number] | null => {
    let px = NaN, pz = NaN;
    for (let step = 0.6; step >= -0.45; step -= 1 / 32) {
      const fx = ex + ax * mid + dx * step, fz = ez + az * mid + dz * step;
      if (W.groundAt(fx, fz) >= y) return Number.isNaN(px) ? null : [px, pz];
      px = fx; pz = fz;
    }
    return null;
  };
  // the courses, then (when capped) one more row for the coping
  for (let row = 0; row < rows + (capped ? 1 : 0); row++) {
    const cap = row === rows;
    const y0 = bottom + row * rh, y1 = cap ? top + 0.035 : y0 + rh, ym = cap ? top - 0.03 : (y0 + y1) / 2, back = 0.05 * (row + 0.5) / rows;
    let u = -0.5 - hash3(tx, tz, d * 16 + row, 391) * 0.15;
    for (let k = 0; u < 0.5 && k < 9; k++) {
      const r = (salt: number) => hash3(tx * 64 + k, tz * 64 + row, d, salt);
      const w = (cap ? 0.22 : 0.17) + 0.14 * r(392), mid = Math.max(-0.5, Math.min(0.5, u + w / 2)), a0 = Math.max(-0.5, u), a1 = Math.min(0.5, u + w);
      u += w;
      if (a1 - a0 < 0.04) continue;
      const at = face(mid, ym);
      if (!at) continue;
      // a coping stone reaches back over the bank; a wall stone sits in the face
      const deep = cap ? 0.1 : 0.09, px = at[0] - dx * (cap ? deep - 0.02 : back), pz = at[1] - dz * (cap ? deep - 0.02 : back);
      parts.push(blockGeometry({
        x: px + ax * ((a0 + a1) / 2 - mid), z: pz + az * ((a0 + a1) / 2 - mid), ax, az, ox: dx, oz: dz,
        along: (a1 - a0) / 2 - 0.008, across: deep, top: y1 - 0.008, bottom: cap ? top - rh * 0.7 : y0 + 0.004, lip: top,
        seed: r(393), tier: 1, wet: cap ? 0.15 : 0.25 * r(394),
      }));
    }
  }
}

/** A flat slab showing through the turf. */
function slabGeometry(s: RimSlab) {
  const sides = 6, tint = new THREE.Color();
  const shape = Array.from({ length: sides }, (_, k) => {
    const a = s.angle + (k / sides) * Math.PI * 2 + (hash3(k, 2, 0, s.seed * 997) - 0.5) * 0.6;
    const r = s.r * (0.75 + 0.35 * hash3(k, 3, 0, s.seed * 997));
    return [Math.cos(a) * r, Math.sin(a) * r * 0.75] as const;
  });
  const ring = (y: number, scale: number) => shape.map(([u, v]) => new THREE.Vector3(s.x + u * scale, y, s.z + v * scale));
  const shade = 0.92 + 0.14 * s.seed;
  return faceted([ring(s.y - 0.05, 1), ring(s.y + 0.035, 0.8)], (n) =>
    shellRock(0, tint).multiplyScalar(shade * (n.y > 0.5 ? 1.06 : 0.86)));
}

/** Ground-colour variation, banded so the toon shading turns it into soft patches (from the lab). */
const groundFactor = (x: number, z: number) => {
  const n = 0.5 + 0.25 * (Math.sin(x * 0.7 + z * 0.4) + Math.sin(z * 0.9 - x * 0.5));
  return n < 0.35 ? 0.9 : n > 0.68 ? 1.07 : 1.0;
};
/** Continuous underside variation across tile boundaries. */
const jag = (x: number, z: number) => {
  return 0.28 * (vnoise(x * 0.55, z * 0.55, 5) * 2 - 1) +
    0.12 * (vnoise(x * 1.4, z * 1.4, 6) * 2 - 1);
};
/** Large, irregular colour planes on a rock face, independent of tile edges. */
const rockShade = (along: number, y: number) => {
  const sx = 1.8, sy = 1.45, gx = Math.floor(along / sx), gy = Math.floor(y / sy);
  let best = Infinity, second = Infinity, shade = 1;
  for (let z = gy - 1; z <= gy + 1; z++) for (let x = gx - 1; x <= gx + 1; x++) {
    const px = (x + 0.2 + hash3(x, z, 0, 201) * 0.6) * sx;
    const py = (z + 0.2 + hash3(x, z, 0, 202) * 0.6) * sy;
    const d = (along - px) ** 2 + (y - py) ** 2;
    if (d < best) { second = best; best = d; shade = 0.82 + hash3(x, z, 0, 203) * 0.38; }
    else if (d < second) second = d;
  }
  return shade * (Math.sqrt(second) - Math.sqrt(best) < 0.08 ? 0.72 : 1);
};

/**
 * The ground: one (SUB+1)² vertex patch per tile, each vertex on its own tile's surface (soft plateaus plus
 * hills, or the river bed), so tiles can part at exact steps while soft plateau edges stay seamless. Steep
 * ground shows the soil-and-rock texture (see the ground shader); walls fill the gaps where neighbouring
 * tiles' surfaces part: river banks, exact steps beside water, and the island rim.
 */
export class Terrain {
  readonly group = new THREE.Group();
  /** Counts the ground's reshapings (a whole build or an edit's heights), for what reads its shape (render/see.ts). */
  version = 0;
  private top!: THREE.Mesh;
  /** Edge walls and scree, in square chunks of tiles so an edit rebuilds only the chunks it touches. */
  private chunks = new Map<number, Chunk>();
  private factor: number[] = [];
  private edgeRock: number[] = [];
  private tileOf: number[] = [];
  /** Per vertex: its ground sample (index into World.G). */
  private sampleOf: number[] = [];
  /** Slope and curvature shade is shared by vertices that use the same ground sample. */
  private shade = new Float32Array(0);
  private soil = new Float32Array(0);
  private ground = '#7aa648';
  /** Growing conditions that tint the ground; set by main once the island's trees are known. */
  ecology?: Ecology;
  /** Per vertex: moisture, shade, exposure and wear, sampled from the ecology. */
  private eco = new Float32Array(0);
  private conditions: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };

  // ---------- land settling (edit effects) ----------
  /** Seconds a land edit takes to settle (0: edits snap, as while the island loads). Set by main from TUNE.fx. */
  settleTime = 0;
  /** How far below its place restored land rises from (world units). */
  riseFrom = 1.2;
  /** Tiles easing from the heights they showed to their new ones (per tile: its vertex patch's y values). */
  private morph = new Map<number, Settle>();
  /** Per tile: how far its ground shows above (or below) where it now is, for what stands on it (grass, objects). */
  readonly offset = new Float32Array(N * N);
  readonly offsetMap = new THREE.DataTexture(this.offset, N, N, THREE.RedFormat, THREE.FloatType);
  /** A tile's ground starts to settle (dy: how far it moves; appeared: restored land rising into place). */
  onSettle?: (tx: number, tz: number, dy: number, appeared: boolean) => void;
  /** A tile's land was removed: its patch of ground as it stood, to break off and fall. */
  onDrop?: (tx: number, tz: number, patch: THREE.BufferGeometry, material: THREE.Material) => void;

  constructor(private world: World, ground: string, private region?: readonly [number, number, number, number],
    private showGrid = false) { this.build(ground); }

  build(ground: string) {
    this.version++;
    if (this.region) this.world.updatePlateau(...this.region);
    else this.world.updatePlateau();
    this.top?.geometry.dispose();
    this.morph.clear(); this.spread.clear(); this.offset.fill(0); this.offsetMap.needsUpdate = true;
    for (const chunk of this.chunks.values()) this.disposeChunk(chunk);
    this.chunks.clear();
    this.group.clear();
    this.ground = ground;
    this.top = this.buildTop();
    this.group.add(this.top);
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let cz = Math.floor(tz0 / CHUNK); cz <= Math.floor(tz1 / CHUNK); cz++)
      for (let cx = Math.floor(tx0 / CHUNK); cx <= Math.floor(tx1 / CHUNK); cx++) this.rebuildChunk(cz * CHUNKS + cx, true);
    this.recolor(ground);
  }

  /** Repaint the ground (season change), or just vertices [from, to). */
  recolor(ground: string, from = 0, to = -1) {
    this.ground = ground;
    const W = this.world, col = this.top.geometry.attributes.color as THREE.BufferAttribute;
    const g = new THREE.Color(ground), c = new THREE.Color(), dry = new THREE.Color(), earth = new THREE.Color();
    SAND.set(TUNE.water.sand); BED.set(TUNE.water.bed);
    for (let i = from; i < (to < 0 ? col.count : to); i++) {
      const si = this.sampleOf[i], m = W.wmask[si];
      c.copy(g).multiplyScalar(this.factor[i] * this.shade[si]);
      // Higher ground a little lighter and warmer, sunken ground darker and cooler, by the smooth height so slopes blend.
      const lift = TUNE.terrain.heightTint * Math.max(-3, Math.min(5, W.G[si] / LH));
      c.setRGB(c.r * (1 + lift * 1.15), c.g * (1 + lift), c.b * (1 + lift * 0.5));
      if (this.eco.length) {
        // Damp ground deepens to a cooler green, exposed ground dries toward gold, shade darkens, wear browns.
        const k = i * 4, t = ecologyTint();
        const wet = this.eco[k] * t, shaded = this.eco[k + 1] * t, exposed = this.eco[k + 2] * t, worn = this.eco[k + 3] * t;
        c.setRGB(c.r * (1 - 0.16 * wet), c.g * (1 - 0.03 * wet), c.b * (1 - 0.07 * wet));
        c.lerp(dry.copy(c).multiply(DRY_TINT), Math.min(1, exposed * 0.5));
        c.setRGB(c.r * (1 - 0.1 * shaded), c.g * (1 - 0.05 * shaded), c.b * (1 - 0.03 * shaded));
        c.lerp(SOIL, Math.min(1, worn * 0.2));
      }
      // Interior level changes expose earth, dark and mossy where water falls or runs beside it. The rocky
      // island shell uses its own wall texture.
      const soil = this.soil[si] * (1 - W.rockS[si]), rk = W.rockS[si];
      // Beside rock the soil is thin: the turf dries toward gold in patches. Flat rock is painted (features), its
      // edge breaking up into the turf, so the ground itself only turns to stone well inside that edge and turf
      // shows in the gaps (its own stone stays for the faces, which aren't painted).
      const near = W.rockNearS[si];
      if (near > 0 && rk < 1) {
        const x = (si % GN) / K2, z = ((si / GN) | 0) / K2, patchy = 0.55 + 0.9 * vnoise(x * 1.3, z * 1.3, 233);
        const thin = Math.min(1, near * 2) * (1 - rk) * Math.min(1, patchy) * 0.8;
        c.lerp(dry.copy(c).multiply(DRY_TINT).multiplyScalar(1.04), thin);
      }
      // (on flat rock the paint's edge follows how near the rock is: the ground's stone keeps inside it)
      const sm = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
      const rkC = rk <= 0.68 ? 0 : Math.min(sm(0.68, 0.95, rk), near >= 0.95 || W.slopeAt((si % GN) / K2 - HALF, ((si / GN) | 0) / K2 - HALF) > 0.85 ? 1 : sm(0.72, 0.95, near));
      if (rkC > 0) {
        // bare rock: grey stone in broad warm and cool patches, a little lighter up high, darker where damp
        const x = (si % GN) / K2, z = ((si / GN) | 0) / K2, patch = vnoise(x * 0.45, z * 0.45, 231), fleck = vnoise(x * 1.7, z * 1.7, 232);
        stone.copy(STONE_COOL).lerp(STONE_WARM, patch).multiplyScalar(0.92 + 0.14 * fleck);
        stone.multiplyScalar(1 + TUNE.terrain.heightTint * 0.6 * Math.max(-3, Math.min(5, W.G[si] / LH)));
        if (this.eco.length) stone.lerp(STONE_DAMP, Math.min(1, Math.max(0, (this.eco[i * 4] - 0.3) / 0.5)) * 0.6);
        c.lerp(stone, Math.min(1, rkC));
      }
      if (soil > 0) {
        const damp = this.eco.length ? Math.max(0, Math.min(1, (this.eco[i * 4] - 0.25) / 0.4)) : 0;
        c.lerp(earth.copy(SOIL).lerp(WET_EARTH, damp), Math.min(1, soil * (1 + 0.5 * damp)));
      }
      const edge = this.edgeRock[i];
      if (edge > 0) {
        const tile = this.tileOf[i];
        if (!W.isWater(tile % N, Math.floor(tile / N))) c.lerp(ROCK_TOP, edge * TUNE.islandEdge.exposedAmount * 0.7);
      }
      if (m > 0.12) {
        // The shore rises out of the water, rocky where the bank is steep, muddy along some calm stretches, sandy
        // elsewhere (see World.bankKind), darker where the water wets it; under the water the bed goes dark and muddy.
        const sand = Math.min(1, (m - 0.12) / 0.16), bed = Math.min(1, Math.max(0, (m - 0.5) / 0.25));
        const k = W.bankKind((si % GN) / K2 - HALF, ((si / GN) | 0) / K2 - HALF);
        shore.setRGB(SAND.r * k.sand + MUD.r * k.mud + ROCKY.r * k.rock, SAND.g * k.sand + MUD.g * k.mud + ROCKY.g * k.rock, SAND.b * k.sand + MUD.b * k.mud + ROCKY.b * k.rock);
        shore.multiplyScalar(1 - 0.24 * Math.min(1, Math.max(0, (m - 0.3) / 0.18))); // the wet line
        c.lerp(shore, sand * (1 - bed)).lerp(BED, bed);
      }
      col.setXYZ(i, c.r, c.g, c.b);
    }
    // settling tiles repainted here (a retint, a season): what they ease toward is these new colours
    if (this.morph.size) this.recapture(from, to < 0 ? col.count : to);
    if (from === 0 && to < 0) col.clearUpdateRanges(); // all of it goes up, whatever ranges an edit queued
    col.needsUpdate = true;
    if (from === 0 && to < 0) for (const chunk of this.chunks.values()) this.recolorWalls(g, chunk);
  }

  /** Read the growing conditions at vertices [from, to) into the per-vertex cache. */
  private sampleEco(g: THREE.BufferGeometry, from: number, to: number) {
    if (!this.ecology || !this.eco.length) return;
    const P = g.attributes.position.array as Float32Array, c = this.conditions;
    for (let v = from; v < to; v++) {
      this.ecology.sample(P[v * 3], P[v * 3 + 2], c);
      this.eco[v * 4] = c.moisture; this.eco[v * 4 + 1] = c.shade; this.eco[v * 4 + 2] = c.exposure; this.eco[v * 4 + 3] = c.wear;
    }
  }

  /** The growing conditions changed over these tiles (all of the island when omitted): retint the ground there. */
  retint(areas?: readonly TileRect[]) {
    const g = this.top.geometry, col = g.attributes.color as THREE.BufferAttribute, per = (SUB + 1) * (SUB + 1);
    if (!this.ecology) return;
    if (this.eco.length !== g.attributes.position.count * 4) this.eco = new Float32Array(g.attributes.position.count * 4);
    if (!areas || this.region) { this.sampleEco(g, 0, g.attributes.position.count); this.recolor(this.ground); return; }
    for (const [tx0, tz0, tx1, tz1] of areas) for (let tz = tz0; tz <= tz1; tz++) {
      const first = (tz * N + tx0) * per, end = (tz * N + tx1 + 1) * per;
      this.sampleEco(g, first, end);
      this.recolor(this.ground, first, end);
      col.addUpdateRange(first * 3, (end - first) * 3);
    }
    col.needsUpdate = true;
  }

  private recolorWalls(grass: THREE.Color, chunk: Pick<Chunk, 'walls' | 'rock' | 'grass'>) {
    if (!chunk.walls) return;
    const c = chunk.walls.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < c.count; i++) {
      const j = i * 3, w = chunk.grass[i];
      c.setXYZ(i, chunk.rock[j] + grass.r * w, chunk.rock[j + 1] + grass.g * w, chunk.rock[j + 2] + grass.b * w);
    }
    c.needsUpdate = true;
  }

  private disposeChunk(chunk: Chunk) {
    for (const mesh of [chunk.walls, chunk.scree]) if (mesh) { this.group.remove(mesh); mesh.geometry.dispose(); }
  }

  /** Rebuild one chunk's scree, and its walls when `walls` is set (or it has none yet). */
  private rebuildChunk(id: number, walls: boolean) {
    const cx = id % CHUNKS, cz = Math.floor(id / CHUNKS), [rx0, rz0, rx1, rz1] = this.region ?? [0, 0, N - 1, N - 1];
    const rect: TileRect = [Math.max(rx0, cx * CHUNK), Math.max(rz0, cz * CHUNK), Math.min(rx1, cx * CHUNK + CHUNK - 1), Math.min(rz1, cz * CHUNK + CHUNK - 1)];
    const old = this.chunks.get(id);
    const chunk: Chunk = old ?? { walls: null, scree: null, rock: new Float32Array(0), grass: new Float32Array(0) };
    if (walls || !old) {
      if (chunk.walls) { this.group.remove(chunk.walls); chunk.walls.geometry.dispose(); }
      Object.assign(chunk, this.buildWalls(rect));
      if (chunk.walls) this.group.add(chunk.walls);
    }
    if (chunk.scree) { this.group.remove(chunk.scree); chunk.scree.geometry.dispose(); }
    chunk.scree = this.buildScree(rect);
    if (chunk.scree) this.group.add(chunk.scree);
    this.chunks.set(id, chunk);
  }

  /**
   * How the land's shape tints the ground, independent of the sun: crests and lips a little lighter, hollows
   * and the feet of cliffs darker (like ambient occlusion), steep slopes a touch darker. Flat ground: 1.
   */
  private shape(si: number) {
    const G = this.world.G, gx = si % GN, gz = (si / GN) | 0;
    const h = (dx: number, dz: number) => G[Math.max(0, Math.min(GN - 1, gz + dz)) * GN + Math.max(0, Math.min(GN - 1, gx + dx))];
    const e = 2 / K2; // curvature over a quarter tile, so single samples don't speckle
    const c = h(0, 0), lap = (h(-2, 0) + h(2, 0) + h(0, -2) + h(0, 2) - 4 * c) / (e * e);
    const slope = Math.hypot(h(1, 0) - h(-1, 0), h(0, 1) - h(0, -1)) / e;
    this.soil[si] = Math.min(1, Math.max(0, (slope - 0.65) / 1.0));
    const t = Math.min(1, Math.max(0, (slope - 0.25) / 0.75));
    // The foot of a rise sits in its shade: compare against the highest ground within about three quarters of a tile.
    let rise = 0;
    for (const r of [2, 4, 6]) {
      const falloff = 1 - r / 8;
      for (const [dx, dz] of FOOT_DIRS) rise = Math.max(rise, (h(Math.round(dx * r), Math.round(dz * r)) - c) * falloff);
    }
    const foot = TUNE.terrain.footShadow * Math.min(1, Math.max(0, (rise - 0.15) / LH));
    return (1 - CURVE * Math.max(-1, Math.min(1, lap / 1.5)) - STEEP * t * t * (3 - 2 * t)) * (1 - foot);
  }

  private updateShade(gx0: number, gz0: number, gx1: number, gz1: number) {
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const si = gz * GN + gx;
      this.shade[si] = this.shape(si);
    }
  }

  /** Refresh the edited parts of the top mesh and upload only their vertex ranges. */
  updateHeights(areas: readonly TileRect[], outlines: Uint8Array, walls = false) {
    if (this.region) { this.build(this.ground); return; }
    this.version++;
    const W = this.world, g = this.top.geometry;
    const p = g.attributes.position as THREE.BufferAttribute, lip = g.attributes.aLip as THREE.BufferAttribute, rock = g.attributes.aRock as THREE.BufferAttribute;
    const per = (SUB + 1) * (SUB + 1), P = p.array as Float32Array, L = lip.array as Float32Array, R = rock.array as Float32Array;
    const index = g.index!, I = index.array as Uint32Array;
    const settling = this.settleTime > 0;
    for (const [tx0, tz0, tx1, tz1] of areas) {
      this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
      for (let tz = tz0; tz <= tz1; tz++) {
        const first = (tz * N + tx0) * per, end = (tz * N + tx1 + 1) * per;
        /** Tiles of this row that settle: written back to the heights they show once the normals are done. */
        const shown: number[] = [];
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = W.idx(tx, tz), v0 = tile * per;
          // what this tile shows now (drawn, maybe mid-settle), before its new heights are written
          const wasLand = I[tile * TILE_INDICES] !== I[tile * TILE_INDICES + 1], hasLand = W.hasLand(tx, tz);
          let before: Float32Array | null = null, beforeN: Float32Array | null = null, beforeC: Float32Array | null = null;
          if (settling && wasLand) {
            before = new Float32Array(per);
            for (let k = 0; k < per; k++) before[k] = P[(v0 + k) * 3 + 1];
            beforeN = (g.attributes.normal.array as Float32Array).slice(v0 * 3, (v0 + per) * 3);
            beforeC = (g.attributes.color.array as Float32Array).slice(v0 * 3, (v0 + per) * 3);
          }
          // land removed here: its patch as it stood goes to the edit effects (even when nothing settles, as with
          // reduced motion, where it dithers away; while loading the effects let it go)
          if (wasLand && !hasLand) { this.morph.delete(tile); if (this.onDrop) this.onDrop(tx, tz, this.patchOf(tile), this.top.material as THREE.Material); }
          for (let v = v0; v < v0 + per; v++) {
            const local = v - v0, i = local % (SUB + 1), j = Math.floor(local / (SUB + 1));
            let x = P[v * 3], z = P[v * 3 + 2];
            if (outlines[tile]) {
              const sx = tx - HALF + i / SUB, sz = tz - HALF + j / SUB;
              [x, z] = W.edgePoint(sx, sz);
              P[v * 3] = x; P[v * 3 + 2] = z;
              this.factor[v] = groundFactor(x, z);
              this.edgeRock[v] = this.edgeRockAt(tx, tz, sx, sz);
            }
            P[v * 3 + 1] = W.groundVertexY(tx, tz, i, j, x, z);
            L[v] = W.lip[this.sampleOf[v]] + W.hillAt(x, z);
            R[v] = W.rockS[this.sampleOf[v]];
          }
          if (!walls) walls = this.hasWall(tx, tz);
          // Land may have come or gone here.
          writeTileIndex(I, tile, hasLand);
          if (settling && hasLand && this.settleFrom(tile, v0, before, beforeN, beforeC, P)) shown.push(tile);
        }
        index.addUpdateRange((tz * N + tx0) * TILE_INDICES, (tx1 - tx0 + 1) * TILE_INDICES);
        index.needsUpdate = true;
        this.writeNormals(g, first, end);
        this.sampleEco(g, first, end);
        this.recolor(this.ground, first, end);
        const NA = g.attributes.normal.array as Float32Array, CA = g.attributes.color.array as Float32Array;
        for (const tile of shown) {
          const m = this.morph.get(tile);
          // the new shape's normals and colours, just written
          if (m && !m.nTo) { m.nTo = NA.slice(tile * per * 3, (tile + 1) * per * 3); m.cTo = CA.slice(tile * per * 3, (tile + 1) * per * 3); }
          this.showMorph(tile, P, NA, CA);
        }
        for (const [att, size] of [[p, 3], [lip, 1], [rock, 1], [g.attributes.normal, 3], [g.attributes.color, 3]] as const) {
          (att as THREE.BufferAttribute).addUpdateRange(first * size, (end - first) * size);
          att.needsUpdate = true;
        }
      }
    }
    // Only the chunks the edit reached: their scree always, their walls when the edit reached a wall.
    const dirty = new Set<number>();
    for (const [tx0, tz0, tx1, tz1] of areas) {
      for (let cz = Math.floor(tz0 / CHUNK); cz <= Math.floor(tz1 / CHUNK); cz++)
        for (let cx = Math.floor(tx0 / CHUNK); cx <= Math.floor(tx1 / CHUNK); cx++) dirty.add(cz * CHUNKS + cx);
    }
    // A chunk that has walls is rebuilt too: restoring the land around a hole leaves no wall to flag it.
    for (const id of dirty) this.rebuildChunk(id, walls || !!this.chunks.get(id)?.walls);
  }


  /**
   * After a tile's new heights are written (P holds them): start it settling from what it showed (`before`;
   * null: land restored, which rises from below). Returns true when it settles (its shown heights differ).
   */
  private settleFrom(tile: number, v0: number, before: Float32Array | null, beforeN: Float32Array | null, beforeC: Float32Array | null, P: Float32Array) {
    const per = (SUB + 1) * (SUB + 1), to = new Float32Array(per);
    for (let k = 0; k < per; k++) to[k] = P[(v0 + k) * 3 + 1];
    const was = this.morph.get(tile);
    // already settling toward these same heights (a stroke refreshing as it goes): carry on as it was
    if (was && was.to.every((y, k) => Math.abs(y - to[k]) < 1e-3)) return true;
    const from = before ?? to.map((y) => y - this.riseFrom);
    let dy = 0;
    for (let k = 0; k < per; k++) if (Math.abs(to[k] - from[k]) > Math.abs(dy)) dy = to[k] - from[k];
    if (Math.abs(dy) < 1e-3) { this.morph.delete(tile); return false; }
    this.morph.set(tile, { t: 0, dur: this.settleTime, from, to, nFrom: beforeN, nTo: null, cFrom: beforeC, cTo: null });
    this.onSettle?.(tile % N, Math.floor(tile / N), dy, !before);
    return true;
  }

  /** Write a settling tile's shown heights, normals and colours into the vertex arrays (P, NA, CA), and note its offset. */
  private showMorph(tile: number, P: Float32Array, NA: Float32Array, CA: Float32Array) {
    const m = this.morph.get(tile);
    if (!m) return;
    const per = (SUB + 1) * (SUB + 1), v0 = tile * per, s = settle(Math.min(1, m.t / m.dur));
    for (let k = 0; k < per; k++) P[(v0 + k) * 3 + 1] = m.from[k] + (m.to[k] - m.from[k]) * s;
    if (m.nFrom && m.nTo) for (let k = 0; k < per; k++) {
      const i = k * 3, x = m.nFrom[i] + (m.nTo[i] - m.nFrom[i]) * s, y = m.nFrom[i + 1] + (m.nTo[i + 1] - m.nFrom[i + 1]) * s;
      const z = m.nFrom[i + 2] + (m.nTo[i + 2] - m.nFrom[i + 2]) * s, l = Math.hypot(x, y, z) || 1, o = (v0 + k) * 3;
      NA[o] = x / l; NA[o + 1] = y / l; NA[o + 2] = z / l;
    }
    if (m.cFrom && m.cTo) {
      const c = Math.min(1, s); // (no overshoot in colour)
      for (let i = 0; i < per * 3; i++) CA[v0 * 3 + i] = m.cFrom[i] + (m.cTo[i] - m.cFrom[i]) * c;
    }
    const mid = (SUB / 2) * (SUB + 1) + SUB / 2;
    this.offset[tile] = (m.from[mid] - m.to[mid]) * (1 - s);
  }

  /** Settling tiles with vertices in [from, to) were just recoloured: take those colours as their target. */
  private recapture(from: number, to: number) {
    const g = this.top.geometry, per = (SUB + 1) * (SUB + 1);
    const P = g.attributes.position.array as Float32Array, NA = g.attributes.normal.array as Float32Array, CA = g.attributes.color.array as Float32Array;
    for (const [tile, m] of this.morph) {
      const v0 = tile * per;
      if (!m.cTo || v0 >= to || v0 + per <= from) continue;
      m.cTo = CA.slice(v0 * 3, (v0 + per) * 3);
      this.showMorph(tile, P, NA, CA);
    }
  }

  /** Empty tiles beside settling land that took its offset last time (so the walls over the edge ride along). */
  private spread = new Set<number>();
  /**
   * The island's walls and rim rocks stand over the edge, on tiles with no land: give each empty tile beside
   * settling land that land's offset (the largest, where several meet), so they move with the ground they edge.
   */
  private spreadOffsets() {
    for (const t of this.spread) this.offset[t] = 0;
    this.spread.clear();
    const W = this.world;
    for (const tile of this.morph.keys()) {
      const o = this.offset[tile], tx = tile % N, tz = Math.floor(tile / N);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const x = tx + dx, z = tz + dz;
        if (!W.inBounds(x, z) || W.hasLand(x, z)) continue;
        const n = W.idx(x, z);
        if (!this.spread.has(n) || Math.abs(o) > Math.abs(this.offset[n])) this.offset[n] = o;
        this.spread.add(n);
      }
    }
  }

  /** Is any land still settling? */
  get settling() { return this.morph.size > 0; }

  /** Ease settling land toward its new heights (dt: seconds). Returns true while any is still moving. */
  updateSettle(dt: number) {
    if (!this.morph.size) return false;
    const g = this.top.geometry, p = g.attributes.position as THREE.BufferAttribute, P = p.array as Float32Array;
    const n = g.attributes.normal as THREE.BufferAttribute, NA = n.array as Float32Array;
    const c = g.attributes.color as THREE.BufferAttribute, CA = c.array as Float32Array;
    const per = (SUB + 1) * (SUB + 1);
    for (const [tile, m] of this.morph) {
      m.t += dt;
      this.showMorph(tile, P, NA, CA);
      p.addUpdateRange(tile * per * 3, per * 3);
      n.addUpdateRange(tile * per * 3, per * 3);
      c.addUpdateRange(tile * per * 3, per * 3);
      if (m.t >= m.dur) { this.morph.delete(tile); this.offset[tile] = 0; }
    }
    this.spreadOffsets();
    p.needsUpdate = true; n.needsUpdate = true; c.needsUpdate = true;
    this.offsetMap.needsUpdate = true;
    return this.morph.size > 0;
  }

  /** A copy of one tile's patch of ground as it is drawn now (for land that breaks off). */
  private patchOf(tile: number) {
    const g = this.top.geometry, per = (SUB + 1) * (SUB + 1), v0 = tile * per, out = new THREE.BufferGeometry();
    for (const [name, att] of Object.entries(g.attributes)) {
      const a = att as THREE.BufferAttribute, n = a.itemSize;
      out.setAttribute(name, new THREE.BufferAttribute((a.array as Float32Array).slice(v0 * n, (v0 + per) * n), n));
    }
    const index = new Uint32Array(TILE_INDICES);
    writeTileIndex(index, 0, true);
    out.setIndex(new THREE.BufferAttribute(index, 1));
    out.computeBoundingBox(); out.computeBoundingSphere();
    return out;
  }

  /** Loose rocks at the foot of tall interior cliffs, for the tiles of one chunk. */
  private buildScree([tx0, tz0, tx1, tz1]: TileRect) {
    const W = this.world, parts: THREE.BufferGeometry[] = [], tint = new THREE.Color();
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      // Sandstone blocks along a dry rim, and slabs through the turf beside it.
      for (const block of rimBlocks(W, tx, tz)) parts.push(blockGeometry(block));
      for (const slab of rimSlabs(W, tx, tz)) parts.push(slabGeometry(slab));
      // Ishigaki: under each rice terrace, its step down is a dry-stone wall (down to water as well: a field above a
      // river or pond stands on a stone-faced bank)
      if (W.isPaddy(tx, tz)) DIRS.forEach(([dx, dz], d) => {
        const nx = tx + dx, nz = tz + dz;
        if (!W.hasLand(nx, nz) || W.level(tx, tz) - W.level(nx, nz) < 1) return;
        stoneWall(W, parts, tx, tz, d, false);
      });
      // Gogan: where water stands high above dry land (two levels or more, or one beside a path, a terrace, gravel
      // or a building), its bank is a fitted stone wall like a canal's, capped with flat stones along the levee.
      if (W.isWater(tx, tz)) DIRS.forEach((_, d) => { if (riverWall(W, tx, tz, d)) stoneWall(W, parts, tx, tz, d, true); });
      // Stones set around a fall within the island, as in a garden waterfall: one framing each end of the lip
      // (where the bank beside is dry), and a receiving stone in the pool below that the water breaks on.
      for (let d = 0; d < 4; d++) {
        if (!W.dropsInto(tx, tz, d)) continue;
        const [dx, dz] = DIRS[d], r = (salt: number) => hash3(tx, tz, d, salt);
        const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5, ax = Math.abs(dz), az = Math.abs(dx);
        const stone = (x: number, z: number, y: number, size: number, tall: number, seed: number) => {
          const g = new THREE.IcosahedronGeometry(1, 0);
          g.scale(size, size * tall, size * (0.8 + 0.3 * hash3(seed, 1, 0, 311)));
          g.rotateY(hash3(seed, 2, 0, 311) * Math.PI * 2);
          g.translate(x, y, z);
          tint.copy(ROCK_MID).lerp(ROCK_TOP, 0.3 * hash3(seed, 3, 0, 311)).lerp(WET_ROCK, 0.55).multiplyScalar(0.9 + 0.2 * hash3(seed, 4, 0, 311));
          const colors = new Float32Array(g.attributes.position.count * 3);
          for (let i = 0; i < colors.length; i += 3) { colors[i] = tint.r; colors[i + 1] = tint.g; colors[i + 2] = tint.b; }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          parts.push(g);
        };
        for (const side of [-1, 1]) {
          const sx = tx + ax * side, sz = tz + az * side;
          if (W.dropsInto(sx, sz, d) || !W.hasLand(sx, sz) || W.isWater(sx, sz) || W.isPath(sx, sz) || W.pinned[W.idx(sx, sz)]) continue;
          const size = 0.15 + 0.08 * r(320 + side), x = ex + ax * side * (0.5 + size * 0.6) - dx * 0.1, z = ez + az * side * (0.5 + size * 0.6) - dz * 0.1;
          stone(x, z, W.groundAt(x, z) + size * 0.25, size, 0.85 + 0.3 * r(322 + side), tx * 7 + tz * 131 + d * 3 + side);
        }
        // Tsutai-ochi: a stair of wet rock blocks under a stepped fall, each ledge just under the water sliding
        // across it, the lower ones standing further out (the same lips the water sheet is built on)
        const steps = W.fallSteps(tx, tz, d), ob = brinkOffset(W, ex, ez, dx, dz);
        if (steps > 1) {
          const bx = ex + dx * ob, bz = ez + dz * ob;
          const wy = W.waterAt(bx - dx * 0.1, bz - dz * 0.1), below = W.waterAt(bx + dx * 0.2, bz + dz * 0.2);
          const top = (Number.isNaN(wy) ? W.heightAt(bx - dx * 0.05, bz - dz * 0.05) : wy) + 0.025;
          const foot = Number.isNaN(below) ? W.heightAt(bx + dx * 0.2, bz + dz * 0.2) : below;
          const rows = steppedRows(top, foot, steps);
          for (let k = 1; k < steps; k++) {
            const [y, o] = rows[k * 3];
            for (const side of [-1, 1]) {
              const t = side * (0.24 + 0.05 * (r(340 + k * 2 + side) - 0.5)), half = 0.25 + 0.04 * r(350 + k * 2 + side);
              // under the sheet, at the brink where it actually is along this stretch of the edge
              const at = brinkOffset(W, ex + ax * t, ez + az * t, dx, dz);
              const [px, pz] = W.edgePoint(ex + ax * t + dx * at, ez + az * t + dz * at), back = 0.14;
              parts.push(blockGeometry({
                x: px + dx * (o - back) / 2, z: pz + dz * (o - back) / 2, ax, az, ox: dx, oz: dz,
                along: half, across: (o + back) / 2 + 0.02, top: y - 0.015, bottom: foot - 0.25, lip: top,
                seed: r(360 + k * 2 + side), tier: 1, wet: 1, bare: W.isRock(tx, tz) ? 1 : 0,
              }));
            }
          }
        }
        if (r(324) < 0.75) {
          const size = 0.1 + 0.07 * r(325), along = (r(326) - 0.5) * 0.5, out = 0.3 + 0.15 * r(327);
          const x = ex + dx * (ob + out + Math.max(0, steps - 1) * 0.2) + ax * along, z = ez + dz * (ob + out + Math.max(0, steps - 1) * 0.2) + az * along, wy = W.waterAt(x, z);
          if (!Number.isNaN(wy)) stone(x, z, wy - size * 0.15, size, 0.6, tx * 11 + tz * 173 + d * 5);
        }
      }
      if (W.hasLand(tx, tz)) edgeStones(W, tx, tz, parts);
      if (!W.hasLand(tx, tz) || W.isWater(tx, tz) || W.isPainted(tx, tz) || W.isPath(tx, tz) || W.isPaddy(tx, tz) ||
          W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz)) continue;
      DIRS.forEach(([dx, dz], d) => {
        const drop = W.hasLand(tx + dx, tz + dz) ? W.level(tx + dx, tz + dz) - W.level(tx, tz) : 0;
        // a rock face sheds stones at any height (it has no turf to hold them)
        const rockFace = W.isRock(tx + dx, tz + dz);
        // a terrace step or a walled bank is built stone: no scree or ledges
        if (drop < (rockFace ? 1 : SCREE_MIN) || W.isPaddy(tx + dx, tz + dz) || riverWall(W, tx + dx, tz + dz, d ^ 1)) return;
        // A rock plateau's face breaks into blocks of its stone standing a little out of it (see faceBlocks).
        if (rockFace) faceBlocks(W, tx, tz, d, drop, parts);
        // Rock ledges standing out of a tall face, part way up: real relief (and a little overhang) on the cliff,
        // their tops mossy. From inside the higher tile, walk out until the ground drops below the ledge's height.
        const ledges = rockFace ? 0 : hash3(tx, tz, d, 380) < 0.18 ? 2 : hash3(tx, tz, d, 381) < 0.55 ? 1 : 0;
        for (let k = 0; k < ledges; k++) {
          const r = (salt: number) => hash3(tx, tz, d * 8 + k, salt);
          const t = 0.2 + 0.6 * r(382) - 0.5, base = W.topY(tx, tz), y = base + drop * LH * (0.35 + 0.35 * r(383));
          const ex = tx - HALF + 0.5 + dx * 0.5 + Math.abs(dz) * t, ez = tz - HALF + 0.5 + dz * 0.5 + Math.abs(dx) * t;
          let fx = ex, fz = ez, found = false;
          for (let step = -0.45; step <= 0.6 && !found; step += 1 / 32) {
            fx = ex - dx * step; fz = ez - dz * step;
            found = W.groundAt(fx, fz) < y;
          }
          if (!found) continue;
          const across = 0.11 + 0.08 * r(384), along = 0.16 + 0.14 * r(385), height = 0.16 + 0.14 * r(386);
          parts.push(blockGeometry({
            x: fx - dx * across * 0.35, z: fz - dz * across * 0.35, ax: Math.abs(dz), az: Math.abs(dx), ox: -dx, oz: -dz,
            along, across, top: y + height * 0.35, bottom: y - height * 0.65, lip: base + drop * LH, seed: r(387), tier: 1,
            wet: rockFace ? 0.2 : 0.55, bare: rockFace ? 1 : 0,
          }));
        }
        // (a rock face sheds more, and now and then a boulder)
        const count = rockFace ? 3 + Math.min(4, drop) + Math.floor(hash3(tx, tz, d, 301) * 3) : Math.min(4, drop - 1 + Math.floor(hash3(tx, tz, d, 301) * 2));
        for (let k = 0; k < count; k++) {
          const r = (salt: number) => hash3(tx, tz, d * 8 + k, salt);
          // From a point on the shared edge, walk away from the cliff to where its face meets this tile's ground.
          const t = 0.12 + 0.76 * r(302) - 0.5;
          const ex = tx - HALF + 0.5 + dx * 0.5 + Math.abs(dz) * t, ez = tz - HALF + 0.5 + dz * 0.5 + Math.abs(dx) * t;
          let x = ex, z = ez, found = false;
          for (let step = 0; step <= 0.75 && !found; step += 1 / 16) {
            x = ex - dx * step; z = ez - dz * step;
            found = W.groundAt(x, z) < W.topY(tx, tz) + W.hillAt(x, z) + 0.06;
          }
          if (!found) continue;
          const out = 0.03 + 0.12 * r(303);
          x -= dx * out; z -= dz * out;
          const [fx, fz] = W.tileAt(x, z);
          if (!W.hasLand(fx, fz) || W.isPath(fx, fz) || W.wetAt(x, z) > 0.2) continue;
          const size = (0.055 + 0.075 * r(304)) * (drop >= 3 ? 1.25 : 1) * (rockFace && r(310) > 0.82 ? 1.9 : 1);
          const g = new THREE.IcosahedronGeometry(1, 0);
          g.scale(size, size * (0.55 + 0.25 * r(305)), size * (0.8 + 0.3 * r(306)));
          g.rotateY(r(307) * Math.PI * 2);
          g.translate(x, W.groundAt(x, z) + size * 0.2, z);
          if (rockFace) bareStone(tint, r(308)).multiplyScalar(0.85 + 0.25 * r(309));
          else tint.copy(ROCK_MID).lerp(ROCK_TOP, r(308) * 0.6).multiplyScalar(0.9 + 0.2 * r(309));
          const colors = new Float32Array(g.attributes.position.count * 3);
          for (let i = 0; i < colors.length; i += 3) { colors[i] = tint.r; colors[i + 1] = tint.g; colors[i + 2] = tint.b; }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          parts.push(g);
        }
      });
    }
    if (!parts.length) return null;
    const scree = new THREE.Mesh(mergeGeometries(parts), screeMat);
    parts.forEach(g => g.dispose());
    scree.castShadow = scree.receiveShadow = true;
    return scree;
  }

  /** Could a wall stand on one of this tile's edges? Only at the island rim and around a building's exact pad. */
  private hasWall(tx: number, tz: number) {
    const W = this.world;
    if (!W.hasLand(tx, tz)) return false;
    if (W.pinned[W.idx(tx, tz)]) return true;
    for (const [dx, dz] of DIRS) {
      const nx = tx + dx, nz = tz + dz;
      if (!W.hasLand(nx, nz) || W.pinned[W.idx(nx, nz)]) return true;
    }
    return false;
  }

  /** How much exposed rock shows through the grass near an island edge, at a ground sample. */
  private edgeRockAt(tx: number, tz: number, sx: number, sz: number) {
    const E = TUNE.islandEdge, d = this.rimDistance(tx, tz, sx, sz);
    const patch = 0.65 * vnoise(sx * 0.95, sz * 0.95, 221) + 0.35 * vnoise(sx * 2.7, sz * 2.7, 222);
    const patchStrength = Math.min(1, Math.max(0, (patch - E.patchThreshold + 0.1) / 0.28));
    const patchSoft = patchStrength * patchStrength * (3 - 2 * patchStrength);
    const edge = E.exposedWidth > 0 ? Math.max(0, 1 - d / E.exposedWidth) : 0;
    return edge * edge * (3 - 2 * edge) * patchSoft;
  }

  private rimDistance(tx: number, tz: number, x: number, z: number) {
    return this.world.rimDistance(tx, tz, x, z);
  }

  private rimDrop(tx: number, tz: number, x: number, z: number) {
    return this.world.rimDrop(tx, tz, x, z);
  }

  /** Ground normals include the island shoulder, so its rounded height profile also shades as a slope. */
  private writeNormals(g: THREE.BufferGeometry, from = 0, to = -1) {
    const G = this.world.G, n = g.attributes.normal as THREE.BufferAttribute;
    const v3 = new THREE.Vector3();
    for (let v = from; v < (to < 0 ? n.count : to); v++) {
      const s = this.sampleOf[v], gx = s % GN, gz = (s / GN) | 0;
      const xa = Math.max(0, gx - 1), xb = Math.min(GN - 1, gx + 1), za = Math.max(0, gz - 1), zb = Math.min(GN - 1, gz + 1);
      let dx = (G[gz * GN + xb] - G[gz * GN + xa]) * K2 / (xb - xa), dz = (G[zb * GN + gx] - G[za * GN + gx]) * K2 / (zb - za);
      const tile = this.tileOf[v], tx = tile % N, tz = Math.floor(tile / N);
      if (this.world.hasLand(tx, tz) && !this.world.isWater(tx, tz) && !this.world.pinned[tile]) {
        const sx = gx / K2 - HALF, sz = gz / K2 - HALF;
        const x0 = tx - HALF, z0 = tz - HALF;
        const ax = Math.max(x0, sx - 1 / K2), bx = Math.min(x0 + 1, sx + 1 / K2);
        const az = Math.max(z0, sz - 1 / K2), bz = Math.min(z0 + 1, sz + 1 / K2);
        dx -= (this.rimDrop(tx, tz, bx, sz) - this.rimDrop(tx, tz, ax, sz)) / (bx - ax);
        dz -= (this.rimDrop(tx, tz, sx, bz) - this.rimDrop(tx, tz, sx, az)) / (bz - az);
      }
      v3.set(-dx, 1, -dz).normalize();
      n.setXYZ(v, v3.x, v3.y, v3.z);
    }
    n.needsUpdate = true;
  }

  private buildTop() {
    const W = this.world, pos: number[] = [], lip: number[] = [], uv: number[] = [], rock: number[] = [];
    this.factor = []; this.edgeRock = []; this.tileOf = []; this.sampleOf = [];
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    // Every tile keeps its slice of the index, so adding or removing land only rewrites that slice
    // (see writeTileIndex) instead of rebuilding the mesh.
    const index = new Uint32Array((tx1 - tx0 + 1) * (tz1 - tz0 + 1) * TILE_INDICES);
    let slot = 0;
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const sx = x0 + i / SUB, sz = z0 + j / SUB, [x, z] = W.edgePoint(sx, sz), si = (tz * K2 + j) * GN + tx * K2 + i;
        this.sampleOf.push(si);
        this.tileOf.push(W.idx(tx, tz));
        pos.push(x, W.groundVertexY(tx, tz, i, j, x, z), z); this.factor.push(groundFactor(x, z));
        if (this.showGrid) uv.push((tx + i / SUB) / N, 1 - (tz + j / SUB) / N);
        this.edgeRock.push(this.edgeRockAt(tx, tz, sx, sz));
        lip.push(W.lipAt(x, z) + W.hillAt(x, z));
        rock.push(W.rockS[si]);
      }
      writeTileIndex(index, slot++, W.hasLand(tx, tz));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setAttribute('aLip', new THREE.Float32BufferAttribute(lip, 1));
    g.setAttribute('aRock', new THREE.Float32BufferAttribute(rock, 1));
    if (this.showGrid) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(new THREE.BufferAttribute(index, 1));
    this.eco = new Float32Array(this.ecology ? pos.length / 3 * 4 : 0);
    this.sampleEco(g, 0, pos.length / 3);
    this.writeNormals(g);
    this.shade = new Float32Array(W.G.length);
    this.soil = new Float32Array(W.G.length);
    this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    // bounds fixed to everything the land can reach, so edits never have to recompute them over every vertex
    g.boundingBox = new THREE.Box3(
      new THREE.Vector3(tx0 - HALF - 0.6, MIN_LEVEL * LH - CARVE + HILL_MIN, tz0 - HALF - 0.6),
      new THREE.Vector3(tx1 + 1 - HALF + 0.6, MAX_LEVEL * LH + HILL_MAX, tz1 + 1 - HALF + 0.6));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM, gridTiles: this.showGrid ? N : 0, strata: LH }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever two neighbouring tiles' surfaces part along their shared edge: the island rim down
   * to its ragged underside, and exact steps at a building's pad. Soft plateau edges, banks and river beds are
   * one continuous surface, so they need none.
   */
  private buildWalls([tx0, tz0, tx1, tz1]: TileRect): Pick<Chunk, 'walls' | 'rock' | 'grass'> {
    const W = this.world, pos: number[] = [], normal: number[] = [], color: number[] = [], grassShare: number[] = [], idx: number[] = [];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!this.hasWall(tx, tz)) continue;
      DIRS.forEach(([dx, dz]) => {
        const nx = tx + dx, nz = tz + dz, rim = !W.hasLand(nx, nz);
        if (!rim && W.isWater(tx, tz) && W.isWater(nx, nz)) return; // a waterfall's own sheet is the face there
        const x0 = tx - HALF, z0 = tz - HALF;
        let ax: number, az: number, bx: number, bz: number;
        if (dx === 1) { ax = bx = x0 + 1; az = z0; bz = z0 + 1; }
        else if (dx === -1) { ax = bx = x0; az = z0; bz = z0 + 1; }
        else if (dz === 1) { az = bz = z0 + 1; ax = x0; bx = x0 + 1; }
        else { az = bz = z0; ax = x0; bx = x0 + 1; }
        const tops: number[] = [], bots: number[] = [], xs: number[] = [], zs: number[] = [];
        let any = false;
        for (let s = 0; s <= SUB; s++) {
          const t = s / SUB, sx = ax + (bx - ax) * t, sz = az + (bz - az) * t;
          const [x, z] = W.edgePoint(sx, sz);
          const top = W.tileSurface(tx, tz, sx, sz) - (rim ? this.rimDrop(tx, tz, sx, sz) : 0);
          const bottom = rim ? -DEPTH - jag(x, z) : W.tileSurface(nx, nz, sx, sz);
          tops.push(top); bots.push(Math.min(top, bottom)); xs.push(x); zs.push(z);
          if (top - bottom > 1e-3) any = true;
        }
        if (!any) return;
        const base = pos.length / 3, bands = rim ? 6 : 1, rock = new THREE.Color();
        for (let s = 0; s <= SUB; s++) {
          const along = dx !== 0 ? az + (bz - az) * s / SUB : ax + (bx - ax) * s / SUB;
          let inwardX = -dx, inwardZ = -dz;
          if (rim && (s === 0 || s === SUB)) {
            // Every wall meeting this corner uses the same inward direction, so the tapered faces stay closed.
            const ix = Math.round(xs[s] + HALF), iz = Math.round(zs[s] + HALF);
            const nw = Number(W.hasLand(ix - 1, iz - 1)), ne = Number(W.hasLand(ix, iz - 1));
            const sw = Number(W.hasLand(ix - 1, iz)), se = Number(W.hasLand(ix, iz));
            const vx = ne + se - nw - sw, vz = sw + se - nw - ne, l = Math.hypot(vx, vz);
            if (l > 0) { inwardX = vx / l; inwardZ = vz / l; }
          }
          for (let band = 0; band <= bands; band++) {
            const t = band / bands, middle = Math.sin(Math.PI * t);
            // Both walls of a corner sample the same world position, so their inset and vertical relief
            // agree at every band. Sampling only distance along each wall left a slit between them.
            const broad = vnoise(xs[s] * 0.48 + t * 0.4, zs[s] * 0.48 + t * 1.8, 61) * 2 - 1;
            const detail = vnoise(xs[s] * 1.2 + t * 0.8, zs[s] * 1.2 + t * 2.4, 62) * 2 - 1;
            const roll = Math.sin(Math.PI * Math.min(1, t * 2));
            const dryRim = rim && !W.isWater(tx, tz);
            // Where rim rocks stand, the shell behind them is calmer, so the blocks form the face.
            const calm = dryRim ? 1 - 0.65 * Math.min(1, Math.max(0, TUNE.islandEdge.rocks)) : 1;
            const inset = rim ? TUNE.islandEdge.faceInset * t ** 1.45 +
              (dryRim ? -0.24 : 0.22) * roll * calm + middle * (0.38 * broad + 0.1 * detail) * calm : 0;
            const y = tops[s] + (bots[s] - tops[s]) * t + (rim ? 0.14 * broad * middle : 0);
            pos.push(xs[s] + inwardX * inset, y, zs[s] + inwardZ * inset);
            normal.push(dx, rim ? (dryRim && band <= 1 ? 0.4 : 0.13) : 0, dz);
            rock.copy(rim ? ROCK_TOP : ROCK_PAD);
            if (rim) {
              rock.lerp(ROCK_MID, Math.min(1, t * 1.7));
              if (t > 0.45) rock.lerp(ROCK_BOTTOM, (t - 0.45) / 0.55);
            }
            const facet = 0.89 + 0.19 * vnoise(along * 0.46 + t * 0.2, t * 1.8 + along * 0.08, 64);
            rock.multiplyScalar(facet + (rim ? detail * 0.035 : 0));
            if (rim) {
              // Spray from a fall darkens the rock beside it, with moss on the upper face.
              const wet = fallWetness(W, tx, tz, dx, dz, along);
              if (wet > 0) rock.lerp(WET_ROCK, wet * 0.8).lerp(WET_MOSS, wet * (0.3 + 0.4 * Math.max(0, 1 - t * 2)));
            }
            const blend = rim && W.surface(tx, tz) === Surface.Grass && !W.isWater(tx, tz)
              ? Math.max(0, 1 - (tops[s] - y) / 0.55) * 0.75 : 0;
            grassShare.push(blend);
            color.push(rock.r, rock.g, rock.b);
          }
        }
        for (let s = 0; s < SUB; s++) {
          if (tops[s] - bots[s] < 1e-3 && tops[s + 1] - bots[s + 1] < 1e-3) continue;
          for (let band = 0; band < bands; band++) {
            const a = base + s * (bands + 1) + band, b = a + 1, c = a + bands + 1, d2 = c + 1;
            idx.push(a, b, c, c, b, d2);
          }
        }
      });
    }
    if (!idx.length) return { walls: null, rock: new Float32Array(0), grass: new Float32Array(0) };
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    g.setAttribute('grassShare', new THREE.Float32BufferAttribute(grassShare, 1));
    g.setIndex(idx);
    const faceted = g.toNonIndexed();
    g.dispose();
    const p = faceted.attributes.position as THREE.BufferAttribute;
    const n = faceted.attributes.normal as THREE.BufferAttribute;
    const c = faceted.attributes.color as THREE.BufferAttribute;
    const shares = faceted.attributes.grassShare as THREE.BufferAttribute;
    const wallRock = new Float32Array(c.count * 3), wallGrass = new Float32Array(c.count);
    for (let i = 0; i < p.count; i += 3) {
      const along = Math.abs(n.getX(i)) > Math.abs(n.getZ(i))
        ? (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3
        : (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const shade = rockShade(along, y);
      for (let j = i; j < i + 3; j++) {
        const share = shares.getX(j), k = j * 3;
        wallRock[k] = c.getX(j) * shade * (1 - share);
        wallRock[k + 1] = c.getY(j) * shade * (1 - share);
        wallRock[k + 2] = c.getZ(j) * shade * (1 - share);
        wallGrass[j] = shade * share;
      }
    }
    faceted.deleteAttribute('grassShare');
    const m = new THREE.Mesh(faceted, cliffMat);
    m.receiveShadow = true; m.castShadow = true;
    const built = { walls: m, rock: wallRock, grass: wallGrass };
    this.recolorWalls(new THREE.Color(this.ground), built);
    return built;
  }
}

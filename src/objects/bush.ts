import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, makeRng, toonMat } from '../render/shared';
import type { Season } from '../world/seasons';
import type { Model, Rng } from './build';
import { SHAPE_RANGE, type Shape } from './grown';

/**
 * A garden bush, built as the trees' crowns are (and as chosen in the plants study): one or two lobes, low domes
 * run together, each covered in small leafy sprays (lumpy balls) with a few tufts breaking its outline.
 *
 * Bushes planted close grow into one another: each knows its neighbours (a BushSite), grows half of a low leafy
 * bridge toward each one it meets (the neighbour grows the other half), leaves out the sprays buried in a
 * neighbour, and lights every spray by the shape of the whole mass (a smooth field over all their lobes and
 * bridges), so a drift reads as one hedge-like mound rather than a row of domes.
 *
 * Its colours come from where each spray sits on that mass: a deep base, mid green, a lighter sunlit top. It's green
 * from spring to winter (fresher in spring, dull under the snow) and dries in autumn, patchy tan and rust. A vertex
 * keeps only which of those colours it takes (a slot) and its own shade, and all bushes share one palette that the
 * season sets, so a season's crossfade costs a dozen colours a frame however many bushes there are.
 */

const lin = (h: string) => new THREE.Color(h);
const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

/** A season's leaves (dark, light); `dry`: dried out (autumn). */
interface Look { leaf: [string, string]; dry?: boolean }
const LOOKS: Look[] = [
  /* spring */ { leaf: ['#123512', '#3f7a1e'] },
  /* summer */ { leaf: ['#0e2c10', '#33661a'] },
  /* autumn */ { leaf: ['#382a0e', '#8c6e22'], dry: true },
  /* winter */ { leaf: ['#0f2012', '#26421f'] },
];

// ---------- the palette: band (deep, dark, light, sunlit) × turning (none, still green, rust) ----------
const BANDS = 4, TURNS = 3, SLOTS = BANDS * TURNS;
const slot = (band: number, turn: number) => band * TURNS + turn;
/** Slots ride in the colour's red channel as (slot + 0.5) / SLOT_SCALE. */
const SLOT_SCALE = 16;

function paletteOf(L: Look): THREE.Color[] {
  const dark = lin(L.leaf[0]), light = lin(L.leaf[1]);
  // (a soft range: the underside a little under the dark leaves, the top only a little sunnier than the light)
  const deep = dark.clone().multiplyScalar(0.9).lerp(light, 0.04);
  const sun = light.clone().lerp(L.dry ? C(0.62, 0.42, 0.14) : C(0.5, 0.62, 0.16), 0.14);
  const bands = [deep, dark.clone().lerp(light, 0.12), light.clone().lerp(dark, 0.28), sun];
  const out: THREE.Color[] = [];
  for (let b = 0; b < BANDS; b++) for (let t = 0; t < TURNS; t++) {
    const c = bands[b].clone();
    // drying: some sprays still olive green, some rusty, so the bush is patchy as it dries
    if (L.dry && t === 1) c.lerp(C(0.16, 0.18, 0.05).multiplyScalar(b / 3 + 0.6), 0.5);
    if (L.dry && t === 2) c.lerp(C(0.3, 0.1, 0.03).multiplyScalar(b / 3 + 0.6), 0.35);
    out.push(c);
  }
  return out;
}
const PALETTES = LOOKS.map(paletteOf);
/** The palette every bush draws from (set by the season, a blend while one season fades into the next). */
const PAL = { value: Array.from({ length: SLOTS }, () => new THREE.Color()) };
let painted: Season | null = null;
function paint(s: Season) {
  if (s === painted) return;
  painted = s;
  const spring = s.petals, autumn = s.momiji, winter = s.snow, summer = Math.max(0, 1 - spring - autumn - winter);
  const w = [spring, summer, autumn, winter], sum = w.reduce((a, b) => a + b, 0) || 1;
  PAL.value.forEach((c, i) => {
    c.setRGB(0, 0, 0);
    for (let k = 0; k < 4; k++) if (w[k]) { c.r += PALETTES[k][i].r * w[k] / sum; c.g += PALETTES[k][i].g * w[k] / sum; c.b += PALETTES[k][i].b * w[k] / sum; }
  });
}

/** Leaf clumps that sway a little in the wind; colour from the palette (slot in red, shade in green). */
const MAT = (() => {
  const m = toonMat({ vertexColors: true, clumps: true, shadowHue: 0.3, sway: { bend: 0.25, from: 0.1, curve: 0, flutter: 0.5 } });
  const compile = m.onBeforeCompile, key = m.customProgramCacheKey;
  m.onBeforeCompile = (s, r) => {
    compile.call(m, s, r);
    s.uniforms.uBushPal = PAL;
    s.vertexShader = `uniform vec3 uBushPal[${SLOTS}];\n` + s.vertexShader.replace('#include <color_vertex>',
      `#include <color_vertex>\n  vColor = uBushPal[int(color.r * ${SLOT_SCALE.toFixed(1)})] * color.g;`);
  };
  m.customProgramCacheKey = () => key.call(m) + '-bushpal';
  return m;
})();

/** Unit balls for the sprays (shared corners, so a lump moves its faces together): rounder for the big ones. */
const ball = (detail: number) => { const g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); return mergeVertices(g); };
const FINE = ball(1), COARSE = ball(0);

/** What a bush is, apart from its size: its lobes (as shares of the size) and its own random stream. */
interface Gene { seed: number; r: number; h: number; lobes: { a: number; d: number; s: number; hh: number }[] }

function geneOf(rng: Rng): Gene {
  const seed = Math.floor(rng() * 1e9), r = 0.34 + 0.13 * rng(), h = 0.42 * (0.84 + 0.3 * rng()), n = rng() < 0.55 ? 1 : 2;
  const lobes = Array.from({ length: n }, (_, i) => ({ a: rng() * Math.PI * 2, d: i ? 0.45 + 0.3 * rng() : 0, s: i ? 0.6 + 0.25 * rng() : 1, hh: 0.85 + 0.3 * rng() }));
  return { seed, r, h, lobes };
}

// ---------- neighbours ----------
/** A neighbour's own stream seed (its gene's), from its record's seed. */
const seedOf = (recSeed: number) => geneOf(makeRng(recSeed)).seed;
/** A bush close by (offset from this one, world units), as its record has it. */
export interface BushNear { x: number; z: number; seed: number; s: number; h: number }
/** What a bush knows of its place: the bushes close enough to grow into. */
export interface BushSite { bush: true; near: BushNear[] }
export const isBushSite = (s: unknown): s is BushSite => !!s && !Array.isArray(s) && (s as BushSite).bush === true;
export const bushKey = (s: BushSite) => 'B' + s.near.map((n) => `${n.x.toFixed(2)},${n.z.toFixed(2)},${n.seed},${n.s},${n.h}`).join(';');
/** Bushes whose leaves come within this of each other (world units) grow together. */
const JOIN = 0.3;
/** The furthest apart (centre to centre) two bushes can be and still grow together, at their biggest. */
export const BUSH_REACH = 2 * 0.47 * SHAPE_RANGE.s[1] + JOIN;
/** At most this many neighbours are grown toward (the nearest). */
export const MAX_NEAR = 6;

/** A dome (or a bridge between two): centred on the ground at (x, z), `a` along (ux, uz), `b` across, `h` high. */
interface Ell { x: number; z: number; ux: number; uz: number; a: number; b: number; h: number }
const dome = (x: number, z: number, r: number, h: number): Ell => ({ x, z, ux: 1, uz: 0, a: r, b: r, h });
/** How far inside an ellipsoid a point is (1 on its surface). */
function qOf(e: Ell, x: number, y: number, z: number) {
  const dx = x - e.x, dz = z - e.z, al = dx * e.ux + dz * e.uz, ac = -dx * e.uz + dz * e.ux;
  return (al / e.a) ** 2 + (ac / e.b) ** 2 + (y / e.h) ** 2;
}

/** A bush's lobes as domes, at a height and spread (multiples of its own), offset by (ox, oz). */
function domesOf(G: Gene, hk: number, sk: number, ox = 0, oz = 0): Ell[] {
  const r = G.r * sk, h = G.h * hk;
  return G.lobes.map((l) => dome(ox + Math.cos(l.a) * l.d * r, oz + Math.sin(l.a) * l.d * r, r * l.s, h * l.s * l.hh));
}
/**
 * The low leafy bridge two bushes' main lobes grow between them (the same, seen from either one): a saddle, so a
 * row dips between its bushes, each one its own height and width and a little off the line (so a row isn't a tube).
 */
function bridge(A: Ell, sa: number, B: Ell, sb: number): Ell | null {
  const dx = B.x - A.x, dz = B.z - A.z, d = Math.hypot(dx, dz);
  if (d < 1e-3 || d > A.a + B.a + JOIN) return null;
  // (its chances are the pair's, and it leans the same way whichever end looks)
  const lo = Math.min(sa, sb) % 9973, hi = Math.max(sa, sb) % 9973, flip = sa < sb ? 1 : -1;
  const hh = hash3(lo, hi, 5, 41), hb = hash3(lo, hi, 6, 43), ho = hash3(lo, hi, 7, 47) - 0.5;
  const t = A.a / (A.a + B.a), ux = dx / d, uz = dz / d, b = (0.5 + 0.32 * hb) * Math.min(A.a, B.a), off = ho * 0.5 * b * flip;
  return { x: A.x + dx * t - uz * off, z: A.z + dz * t + ux * off, ux, uz, a: Math.max(d * 0.5, 0.2), b, h: (0.6 + 0.3 * hh) * Math.min(A.h, B.h) };
}

/** How loose the outline is (tufts thrown past it). */
const LOOSE = 0.18;

/** The bush's leaves at a height and spread (multiples of its own), grown into its neighbours, and its extent. */
function leaves(G: Gene, hk: number, sk: number, site?: BushSite) {
  const q = makeRng(G.seed), seed = G.seed % 9973;
  const own = domesOf(G, hk, sk);
  // its neighbours' lobes, the bridges it grows toward each (its half), and those between its neighbours
  const near = (site?.near ?? []).map((n) => ({ n, d: domesOf(geneOf(makeRng(n.seed)), n.h, n.s, n.x, n.z) }));
  const me = G.seed;
  const theirs = near.flatMap((o) => o.d);
  const mine: Ell[] = [];
  for (const o of near) { const b = bridge(own[0], me, o.d[0], seedOf(o.n.seed)); if (b) mine.push(b); }
  const between: Ell[] = [];
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) { const b = bridge(near[i].d[0], seedOf(near[i].n.seed), near[j].d[0], seedOf(near[j].n.seed)); if (b) between.push(b); }
  const mass = [...own, ...mine, ...theirs, ...between];
  let ex = 0; for (const l of own) ex = Math.max(ex, Math.hypot(l.x, l.z) + l.a);
  const top = Math.max(...own.map((l) => l.h));
  const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
  /** Buried in another part of the mass (`me`: the part it grows on). */
  const buried = (px: number, py: number, pz: number, me: Ell) => mass.some((l) => l !== me && qOf(l, px, py, pz) < 0.7);
  /** The mass's outward normal at a point: a smooth field over all its parts (so where two meet, it rounds over). */
  const field = (x: number, y: number, z: number, out: THREE.Vector3) => {
    out.set(0, 0, 0);
    let qmin = Infinity;
    for (const e of mass) {
      const dx = x - e.x, dz = z - e.z, al = dx * e.ux + dz * e.uz, ac = -dx * e.uz + dz * e.ux;
      const qq = (al / e.a) ** 2 + (ac / e.b) ** 2 + (y / e.h) ** 2, f = Math.exp(-3 * qq);
      qmin = Math.min(qmin, qq);
      const ga = al / (e.a * e.a), gc = ac / (e.b * e.b);
      out.x += f * (ga * e.ux - gc * e.uz); out.z += f * (ga * e.uz + gc * e.ux); out.y += f * (y / (e.h * e.h));
    }
    if (out.lengthSq() < 1e-12) out.set(0, 1, 0);
    out.normalize();
    return qmin;
  };
  const w = new THREE.Vector3(), nn = new THREE.Vector3(), fn = new THREE.Vector3();
  const spray = (cx: number, cy: number, cz: number, sr: number, k: number) => {
    // which colour: the sun on the mass's top and its south-west side, the deep green low and inside; a share turning
    field(cx, cy, cz, fn);
    const hs = hash3(k, seed, 3, 29), side = (fn.z - fn.x) * 0.12;
    const t = Math.min(1, cy / top) * 0.5 + Math.max(0, fn.y) * 0.6 + side + (hs - 0.5) * 0.3;
    const band = t > 0.74 ? 3 : t > 0.44 ? 2 : t > 0.2 ? 1 : 0, turn = hs < 0.28 ? 1 : hs > 0.8 ? 2 : 0;
    const s = (slot(band, turn) + 0.5) / SLOT_SCALE;
    const unit = sr > 0.07 ? FINE : COARSE, p = unit.attributes.position, base = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      w.fromBufferAttribute(p, i);
      const lump = 1 + (hash3(Math.round(w.x * 9), Math.round(w.y * 9), Math.round(w.z * 9), seed + k) - 0.5) * 0.5;
      const vx = cx + w.x * sr * lump, vy = Math.max(0, cy + w.y * sr * 0.8 * lump), vz = cz + w.z * sr * lump;
      // its own and the whole mass's (so the drift shades as one mound)
      const depth = Math.min(1, Math.sqrt(field(vx, vy, vz, fn)));
      nn.copy(w).normalize().multiplyScalar(0.35).addScaledVector(fn, 0.65);
      // (leaned up a little, so the underside sits in the meadow's own shade rather than going black)
      nn.y += 0.75; nn.normalize();
      const ao = (0.94 + 0.06 * Math.max(0, nn.y)) * (0.92 + 0.08 * depth);
      pos.push(vx, vy, vz); nor.push(nn.x, nn.y, nn.z); col.push(s, ao, 0);
    }
    const ix = unit.index!;
    for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i));
  };
  /** A point on a part's surface (`rr` of the way out), by angle round it and elevation. */
  const at = (l: Ell, a: number, e: number, rr: number): [number, number, number] => {
    const al = Math.cos(a) * Math.cos(e) * l.a * rr, ac = Math.sin(a) * Math.cos(e) * l.b * rr;
    return [l.x + al * l.ux - ac * l.uz, Math.sin(e) * l.h * rr, l.z + al * l.uz + ac * l.ux];
  };
  let k = 0;
  const grow = (l: Ell, half?: { x: number; z: number }) => {
    // (a bridge: only its half on this bush's side; the neighbour grows the rest)
    const mineSide = (px: number, pz: number) => !half || (px - l.x) * half.x + (pz - l.z) * half.z < 0;
    const size = Math.sqrt(l.a * l.b), sm = Math.min(l.a, l.b);
    // sprays over the dome, a little inside its surface, thicker toward the top (what the camera sees)
    const n = Math.round(34 * (size / 0.3) ** 1.6);
    for (let i = 0; i < n; i++) {
      const a = q() * Math.PI * 2, e = Math.asin(-0.15 + 1.15 * Math.sqrt(q())), sr = sm * (0.24 + 0.14 * q());
      const [px, py0, pz] = at(l, a, e, 0.82 + 0.12 * q()), py = Math.max(0.15 * l.h, py0);
      if (!mineSide(px, pz) || buried(px, py, pz, l)) continue;
      spray(px, py, pz, sr, k++);
    }
    // leafy tufts breaking out of the outline
    const m = Math.round((5 + 14 * LOOSE) * size / 0.3);
    for (let i = 0; i < m; i++) {
      const a = q() * Math.PI * 2, e = (0.1 + 0.9 * q()) * Math.PI / 2;
      const [px, py, pz] = at(l, a, e, 1.02 + (0.08 + 0.12 * LOOSE) * q());
      if (!mineSide(px, pz) || buried(px, py, pz, l)) continue;
      spray(px, py, pz, sm * (0.1 + 0.08 * q()), k++);
    }
  };
  own.forEach((l) => grow(l));
  // (the bridges after its own lobes, so its lobes grow the same with or without neighbours)
  mine.forEach((l) => grow(l, { x: l.ux, z: l.uz }));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeBoundingBox();
  return { g, ex, top };
}

/** A bush: the player's height and spread (`shape`, multiples of its own) stretch it, and it regrows to them. */
export function bush(rng: Rng, site?: BushSite, shape?: Shape): Model {
  const G = geneOf(rng), root = new THREE.Group(), mesh = new THREE.Mesh(undefined, MAT);
  mesh.name = 'crown';
  // (casts its shade, but doesn't take its own: the sprays would fleck each other grey, as on the trees)
  mesh.castShadow = true;
  root.add(mesh);
  const model: Model = {
    root, lights: [],
    recolor: paint,
    reshape: (to: Shape) => {
      const { g, ex, top } = leaves(G, to.h ?? 1, to.s ?? 1, site);
      mesh.geometry.dispose();
      mesh.geometry = g;
      model.box = g.boundingBox!.clone();
      model.crown = { x: 0, z: 0, r: ex, top };
    },
  };
  model.reshape!({ h: shape?.h, s: shape?.s });
  return model;
}

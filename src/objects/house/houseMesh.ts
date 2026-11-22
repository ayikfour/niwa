import * as THREE from 'three';
import { boxGeo, colMat, texMat } from '../../render/textures';
import type { Model, Rng } from '../build';
import { mergeStatic } from '../mergeStatic';
import { isDoor, type Bay, type Hole } from './openings';
import { planHouse, type Dir, type HousePlan, type Kind, type Side } from './plan';
import { mainRoof, roofMats, shade, skirtRoof, type RoofMats } from './roof';

/**
 * Builds a house from its plan: stone and under-floor, the walled body bay by bay, verandas and their pent roofs,
 * the main roof, and the small things that make it lived in (stepping stones, a doorway curtain, firewood).
 */

/** Shoji paper: unlit, so main.ts can turn it from paper by day to lamplight at night. */
export const shojiPaper = new THREE.MeshBasicMaterial({ color: '#ddd6c2' });

export const box = (g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m;
};
export const DARK = colMat('#2a231e'), UNDER = colMat('#3a322b'), TATAMI = colMat('#b7ae7c'), STONE = colMat('#a5a397'), STONE_D = colMat('#8d8b80');
const LOG = colMat('#b08a5e'), BARK = colMat('#5a4632'), JAR = colMat('#4f3e33');

export interface Mats {
  timber: THREE.Material; plaster: THREE.Material; board: THREE.Material; lower: THREE.Material; amado: THREE.Material;
  deck: THREE.Material; lattice: THREE.Material; noren: THREE.Material | null; roof: RoofMats; skirt: RoofMats;
}
function mats(p: HousePlan): Mats {
  const board = texMat('planks', p.kind === 'sukiya' ? '#a3825f' : '#8a6c4f');
  const lower = p.lower === 'yakisugi' ? texMat('planks', '#4a4038') : p.lower === 'board' ? board : texMat('plaster', p.plaster);
  const gable = p.roof.mat === 'thatch' && p.roof.form === 'irimoya' ? '#2e2620' : p.upper === 'board' ? '#7a5f45' : p.plaster;
  const skirtMat = p.sides.find((s) => s.skirt)?.skirt?.mat ?? p.roof.mat;
  const skirtTone = skirtMat === p.roof.mat ? p.roofTone : skirtMat === 'kawara' ? '#87918f' : '#836450';
  return {
    timber: colMat(p.timber), plaster: p.upper === 'board' ? board : texMat('plaster', p.plaster), board, lower,
    amado: texMat('planks', '#6a5442'), deck: texMat('planks', '#a88661'), lattice: colMat(p.lattice),
    noren: p.noren ? colMat(p.noren) : null,
    roof: roofMats(p.roof.mat, p.roofTone, p.timber, gable),
    skirt: roofMats(skirtMat, skirtTone, p.timber, gable),
  };
}

/** A side's frame: origin at the middle of its wall line, x along it (left to right from outside), z outward. */
function frame(p: HousePlan, d: Dir) {
  const g = new THREE.Group();
  const [x, z, len] = d === 0 ? [p.cx, p.cz + p.hd, 2 * p.hw] : d === 1 ? [p.cx + p.hw, p.cz, 2 * p.hd]
    : d === 2 ? [p.cx, p.cz - p.hd, 2 * p.hw] : [p.cx - p.hw, p.cz, 2 * p.hd];
  g.position.set(x, 0, z); g.rotation.y = d * Math.PI / 2;
  return { g, len };
}
const leftOf = (d: Dir) => ((d + 3) % 4) as Dir, rightOf = (d: Dir) => ((d + 1) % 4) as Dir;

// ---------- bays ----------
/** Two paper panels with their bars (kumiko), optionally over a board kick panel (koshi). */
/** What drawing a wall's bays needs to know: its heights and palette (a farmhouse plan, or one storey of a townhouse). */
export interface WallCtx { floor: number; head: number; plate: number; kind: Kind; lower: HousePlan['lower']; plaster: string; koshi?: boolean }

export function shoji(g: THREE.Object3D, x: number, w: number, y0: number, y1: number, m: Mats, koshi: boolean, z = 0.025) {
  const pw = w / 2;
  for (const s of [-1, 1]) {
    const cx = x + s * pw / 2, bottom = koshi ? y0 + 0.14 : y0;
    box(g, pw - 0.03, y1 - bottom, 0.02, cx, (bottom + y1) / 2, z, shojiPaper);
    if (koshi) box(g, pw - 0.03, 0.14, 0.03, cx, y0 + 0.07, z, m.timber);
    for (let k = 1; k <= 3; k++) box(g, pw - 0.03, 0.018, 0.03, cx, bottom + (y1 - bottom) * k / 4, z + 0.005, m.timber);
    box(g, 0.018, y1 - bottom, 0.03, cx, (bottom + y1) / 2, z + 0.005, m.timber);
  }
  box(g, 0.035, y1 - y0, 0.04, x, (y0 + y1) / 2, z + 0.008, m.timber);
}
/** A timber frame round an opening. */
export function frameAround(g: THREE.Object3D, x: number, y0: number, y1: number, w: number, z: number, t: number, mat: THREE.Material, depth = 0.04) {
  for (const s of [-1, 1]) box(g, t, y1 - y0 + t, depth, x + s * (w / 2 + t / 2), (y0 + y1) / 2, z, mat);
  box(g, w + 2 * t, t, depth, x, y1 + t / 2, z, mat);
  box(g, w + 2 * t, t, depth, x, y0 - t / 2, z, mat);
}
/** Vertical bars evenly across an opening. */
function bars(g: THREE.Object3D, x: number, y0: number, y1: number, w: number, z: number, n: number, t: number, mat: THREE.Material) {
  for (let k = 1; k < n; k++) box(g, t, y1 - y0, t, x - w / 2 + w * k / n, (y0 + y1) / 2, z, mat);
}
function curtain(g: THREE.Object3D, x: number, w: number, top: number, m: Mats) {
  if (!m.noren) return;
  const n = 3, nw = (w - 0.06) / n;
  for (let k = 0; k < n; k++) box(g, nw - 0.02, 0.34, 0.012, x - (w - 0.06) / 2 + nw * (k + 0.5), top - 0.19, 0.11, m.noren);
  box(g, w - 0.02, 0.02, 0.02, x, top - 0.015, 0.11, m.timber);
}
const REED = colMat('#b39a6c'), BAMBOO = colMat('#b9a27a');

/** One opening: its dark (or paper) backing, then the shape that makes it read as what it is. */
export function hole(g: THREE.Object3D, h: Hole, x: number, p: WallCtx, m: Mats, rng: Rng, main: boolean) {
  const cx = x + h.dx, w = h.w, y0 = h.y0, y1 = h.y1, hh = y1 - y0, cy = (y0 + y1) / 2, Z = 0.032;
  switch (h.type) {
    case 'renji': {
      // barred window: plain frame, square bars, a sill board
      box(g, w, hh, 0.02, cx, cy, Z, DARK);
      bars(g, cx, y0, y1, w, Z + 0.012, Math.max(4, Math.round(w / 0.085)), 0.028, BAMBOO);
      frameAround(g, cx, y0, y1, w, Z + 0.01, 0.04, m.timber);
      box(g, w + 0.12, 0.035, 0.07, cx, y0 - 0.055, Z + 0.02, m.timber);
      break;
    }
    case 'koshi': {
      // lattice window standing proud of the wall on its own sill, the bars close together
      box(g, w, hh, 0.02, cx, cy, Z, DARK);
      frameAround(g, cx, y0, y1, w, Z + 0.035, 0.045, m.timber, 0.08);
      bars(g, cx, y0, y1, w, Z + 0.06, Math.max(6, Math.round(w / 0.048)), 0.024, BAMBOO);
      box(g, w, 0.025, 0.03, cx, y0 + hh * 0.72, Z + 0.065, BAMBOO);
      box(g, w + 0.16, 0.04, 0.13, cx, y0 - 0.06, Z + 0.05, m.timber);
      break;
    }
    case 'paper': {
      // a paper window (shoji-mado): glows at night
      box(g, w, hh, 0.02, cx, cy, Z, shojiPaper);
      for (const k of [1, 2]) box(g, w, 0.018, 0.025, cx, y0 + hh * k / 3, Z + 0.012, m.timber);
      for (const k of [-1, 1]) box(g, 0.018, hh, 0.025, cx + k * w / 6, cy, Z + 0.012, m.timber);
      frameAround(g, cx, y0, y1, w, Z + 0.012, 0.035, m.timber);
      break;
    }
    case 'round': {
      // a round window (maru-mado): paper in a ring, a few bars across it
      const r = w / 2;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.02, 20), shojiPaper);
      disc.rotation.x = Math.PI / 2; disc.position.set(cx, cy, Z); g.add(disc);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.015, 0.03, 4, 20), m.timber);
      ring.position.set(cx, cy, Z + 0.015); g.add(ring);
      for (const k of [-1, 0, 1]) {
        const bx = k * r * 0.45, half = Math.sqrt(r * r - bx * bx);
        box(g, 0.018, 2 * half, 0.025, cx + bx, cy, Z + 0.014, m.timber);
      }
      box(g, 2 * r, 0.018, 0.025, cx, cy + r * 0.25, Z + 0.014, m.timber);
      break;
    }
    case 'shitaji': {
      // a tea hut's window: plaster left off, the reed lattice showing, paper behind; no timber frame
      box(g, w, hh, 0.02, cx, cy, Z, shojiPaper);
      const nv = 2 + Math.floor(rng() * 2), nh = 2 + Math.floor(rng() * 2);
      for (let k = 1; k <= nv; k++) box(g, 0.016, hh, 0.02, cx - w / 2 + w * (k + (rng() - 0.5) * 0.4) / (nv + 1), cy, Z + 0.012, REED);
      for (let k = 1; k <= nh; k++) box(g, w, 0.016, 0.02, cx, y0 + hh * (k + (rng() - 0.5) * 0.4) / (nh + 1), Z + 0.016, REED);
      frameAround(g, cx, y0, y1, w, Z + 0.004, 0.02, colMat(shade(p.plaster, 0.78)), 0.03);
      break;
    }
    case 'taka': {
      // a small high window under the eaves
      box(g, w, hh, 0.02, cx, cy, Z, DARK);
      bars(g, cx, y0, y1, w, Z + 0.012, 4, 0.026, BAMBOO);
      frameAround(g, cx, y0, y1, w, Z + 0.01, 0.035, m.timber);
      break;
    }
    case 'odo': {
      // a farmhouse's big plank door with a little wicket in it (kuguri-do), half slid open onto the earth floor
      box(g, w, hh, 0.02, cx, cy, Z, DARK);
      const s = rng() < 0.5 ? -1 : 1, dw = w * 0.56, dx = cx + s * (w - dw) / 2;
      box(g, dw, hh - 0.02, 0.035, dx, cy, Z + 0.02, m.amado);
      for (const k of [0.3, 0.75]) box(g, dw, 0.04, 0.05, dx, y0 + hh * k, Z + 0.035, m.timber);
      const kw = 0.2, kh = 0.4, kx = dx - s * dw * 0.12;
      box(g, kw, kh, 0.04, kx, y0 + 0.04 + kh / 2, Z + 0.03, colMat('#4a3b30'));
      frameAround(g, kx, y0 + 0.04, y0 + 0.04 + kh, kw, Z + 0.04, 0.025, m.timber);
      frameAround(g, cx, y0, y1, w, Z + 0.015, 0.06, m.timber, 0.07);
      box(g, w + 0.3, 0.08, 0.1, cx, y1 + 0.07, Z + 0.03, m.timber); // the heavy lintel
      if (main) curtain(g, cx - s * dw / 2, w - dw, y1, m);
      break;
    }
    case 'koshido': {
      // lattice sliding doors (kōshi-do), one drawn a little open
      box(g, w, hh, 0.02, cx, cy, Z, DARK);
      const pw = w / 2, gap = Math.min(0.14, pw * 0.3), s = rng() < 0.5 ? -1 : 1;
      for (const k of [-1, 1]) {
        const px = cx + k * pw / 2 + (k === s ? 0 : s * gap), z = Z + (k === s ? 0.02 : 0.045);
        frameAround(g, px, y0 + 0.15, y1 - 0.03, pw - 0.07, z, 0.035, m.lattice, 0.03);
        box(g, pw - 0.04, 0.15, 0.03, px, y0 + 0.075, z, m.lattice); // the kick board
        bars(g, px, y0 + 0.15, y1 - 0.03, pw - 0.07, z, Math.max(5, Math.round(pw / 0.045)), 0.02, m.lattice);
        box(g, pw - 0.06, 0.02, 0.025, px, y0 + hh * 0.62, z + 0.005, m.lattice);
      }
      frameAround(g, cx, y0, y1, w, Z + 0.015, 0.05, m.timber, 0.06);
      if (main) curtain(g, cx, w, y1, m);
      break;
    }
    case 'shojido': {
      // paper doors from the floor, a board kick panel at the foot
      shoji(g, cx, w, y0 + 0.02, y1, m, true, Z);
      frameAround(g, cx, y0, y1, w, Z + 0.015, 0.045, m.timber, 0.06);
      if (main) curtain(g, cx, w, y1, m);
      break;
    }
    case 'plankdoor': {
      // a plain board door (the kitchen or back door), battens across, a small hood over it
      box(g, w, hh, 0.03, cx, cy, Z + 0.005, m.amado);
      for (const k of [0.2, 0.8]) box(g, w - 0.04, 0.035, 0.04, cx, y0 + hh * k, Z + 0.025, m.timber);
      box(g, 0.025, 0.025, 0.04, cx + w * 0.32, cy, Z + 0.03, DARK);
      frameAround(g, cx, y0, y1, w, Z + 0.012, 0.04, m.timber, 0.05);
      const hood = box(g, w + 0.24, 0.035, 0.26, cx, y1 + 0.1, Z + 0.11, m.roof.ridge);
      hood.rotation.x = 0.32;
      for (const k of [-1, 1]) box(g, 0.03, 0.03, 0.2, cx + k * (w / 2 + 0.06), y1 + 0.06, Z + 0.08, m.timber);
      break;
    }
    case 'nijiri': {
      // the tea hut's low crawl-in door
      box(g, w, hh, 0.03, cx, cy, Z + 0.005, m.amado);
      box(g, w - 0.04, 0.02, 0.035, cx, y0 + hh * 0.5, Z + 0.02, m.timber);
      frameAround(g, cx, y0, y1, w, Z + 0.012, 0.03, m.timber);
      box(g, w + 0.14, 0.035, 0.05, cx, y1 + 0.05, Z + 0.015, m.timber);
      break;
    }
  }
}

export function fill(g: THREE.Object3D, b: Bay, x: number, w: number, p: WallCtx, m: Mats, rng: Rng) {
  const f = p.floor, head = p.head, koshi = p.koshi ?? (p.kind === 'minka' || p.kind === 'koya');
  switch (b.fill) {
    case 'shoji': shoji(g, x, w, f + 0.03, head, m, koshi); break;
    case 'open': {
      // slid open: the dark room and its tatami edge, one panel pushed to the side
      box(g, w - 0.04, head - f - 0.03, 0.02, x, (head + f) / 2, 0.012, DARK);
      box(g, w - 0.04, 0.035, 0.03, x, f + 0.03, 0.02, TATAMI);
      const s = rng() < 0.5 ? -1 : 1;
      box(g, w / 2 - 0.03, head - f - 0.06, 0.02, x + s * w / 4, (head + f + 0.03) / 2, 0.035, shojiPaper);
      box(g, 0.03, head - f - 0.06, 0.03, x, (head + f + 0.03) / 2, 0.04, m.timber);
      break;
    }
    case 'amado':
      // storm shutters drawn: boards, their joints, the rail they run in
      box(g, w - 0.03, head - f - 0.02, 0.03, x, (head + f) / 2, 0.02, m.amado);
      for (const k of [-1, 0, 1]) box(g, 0.02, head - f - 0.02, 0.035, x + k * w / 3 * 0.75, (head + f) / 2, 0.025, DARK);
      break;
    case 'board': box(g, w - 0.03, p.plate - f - 0.1, 0.03, x, (p.plate + f - 0.1) / 2, 0.015, m.board); break;
    case 'plaster': if (p.lower !== 'plaster') box(g, w - 0.04, 0.42, 0.03, x, f + 0.21, 0.015, m.lower); break;
    case 'lattice': {
      // a shop front's fine vertical lattice (senbon-goshi) from the ground to the head
      if (b.hole) break; // a door bay in the shop front: the door is the whole bay
      // paper behind the bars (light stripes by day, lamplight at night), on a board kick panel
      const kick = 0.22;
      box(g, w - 0.03, head - kick - 0.03, 0.02, x, (head + kick) / 2, 0.012, shojiPaper);
      box(g, w - 0.03, kick, 0.03, x, kick / 2, 0.015, m.amado);
      // (open enough that the paper reads between the bars at the game's pixel scale)
      const n = Math.max(3, Math.floor(w / 0.13));
      for (let k = 0; k <= n; k++) box(g, 0.03, head - kick - 0.02, 0.03, x - w / 2 + 0.03 + (w - 0.06) * k / n, (head + kick) / 2, 0.035, m.lattice);
      for (const y of [kick, kick + (head - kick) * 0.6]) box(g, w - 0.04, 0.035, 0.04, x, y, 0.04, m.lattice);
      break;
    }
  }
}

function side(root: THREE.Object3D, p: HousePlan, d: Dir, m: Mats, rng: Rng) {
  const s: Side = p.sides[d], { g, len } = frame(p, d), n = s.bays.length, bw = len / n;
  root.add(g);
  const head = p.head;
  const bx = (i: number) => -len / 2 + (i + 0.5) * bw;
  const mainDoor = d === 0 ? s.bays.findIndex((b) => isDoor(b.hole)) : -1;
  s.bays.forEach((b, i) => {
    fill(g, b, bx(i), bw, p, m, rng);
    if (b.hole) hole(g, b.hole, bx(i), p, m, rng, i === mainDoor);
    if (b.above) hole(g, b.above, bx(i), p, m, rng, false);
  });
  // posts down to the ground, the head rail (kamoi) and the wall plate
  for (let i = 0; i <= n; i++) box(g, 0.075, p.plate, 0.075, -len / 2 + i * bw, p.plate / 2, 0.03, m.timber);
  box(g, len, 0.05, 0.06, 0, head + 0.025, 0.035, m.timber);
  box(g, len + 0.12, 0.09, 0.1, 0, p.plate - 0.045, 0.04, m.timber);
  // the sill at floor height, broken where a door opens down to the ground
  s.bays.forEach((b, i) => {
    const a = bx(i) - bw / 2, z = bx(i) + bw / 2;
    const cut = b.hole && isDoor(b.hole) && b.hole.y0 < p.floor - 0.05 ? [bx(i) + b.hole.dx - b.hole.w / 2 - 0.03, bx(i) + b.hole.dx + b.hole.w / 2 + 0.03] : null;
    for (const [u, v] of cut ? [[a, cut[0]], [cut[1], z]] : [[a, z]]) if (v - u > 0.02) box(g, v - u, 0.06, 0.07, (u + v) / 2, p.floor, 0.03, m.timber);
  });
  if (p.mushiko && d === 0 && s.skirt) {
    // the low upper storey of a townhouse: slit windows in the plaster
    const y0 = s.skirt.y + 0.12, y1 = p.plate - 0.14, k = Math.max(1, Math.round(len / 1.4));
    if (y1 - y0 > 0.12) for (let j = 0; j < k; j++) {
      const x = -len / 2 + (j + 0.5) * len / k, ww = Math.min(0.7, len / k - 0.3);
      box(g, ww, y1 - y0, 0.02, x, (y0 + y1) / 2, 0.012, DARK);
      for (let q = 0; q <= 6; q++) box(g, 0.035, y1 - y0, 0.04, x - ww / 2 + ww * q / 6, (y0 + y1) / 2, 0.03, texMat('plaster', p.plaster));
    }
  }

  // ---------- veranda ----------
  if (s.engawa > 0) {
    const L = leftOf(d), R = rightOf(d);
    let x0 = -len / 2 + s.from * bw, x1 = -len / 2 + (s.to + 1) * bw;
    // the front and back decks turn the corner to meet a side deck
    if (d % 2 === 0) {
      if (s.from === 0 && p.sides[L].engawa) x0 -= p.sides[L].engawa;
      if (s.to === n - 1 && p.sides[R].engawa) x1 += p.sides[R].engawa;
    }
    const D = s.engawa, y = p.floor - 0.03;
    box(g, x1 - x0, 0.05, D, (x0 + x1) / 2, y, D / 2, m.deck);
    box(g, x1 - x0, 0.07, 0.06, (x0 + x1) / 2, y - 0.03, D - 0.03, m.timber);
    const posts = Math.max(1, Math.round((x1 - x0) / bw));
    for (let i = 0; i <= posts; i++) {
      const x = x0 + 0.05 + (x1 - x0 - 0.1) * i / posts;
      box(g, 0.055, y - 0.03, 0.055, x, (y - 0.03) / 2, D - 0.08, m.timber);
      box(g, 0.12, 0.04, 0.12, x, 0.02, D - 0.08, STONE_D);
      // the pent roof's posts at the deck's edge
      if (s.skirt && (i === 0 || i === posts || (posts > 3 && i % 2 === 0))) {
        const top = s.skirt.y - s.skirt.slope * (D - 0.06) - 0.06;
        box(g, 0.07, top - y, 0.07, x, (top + y) / 2, D - 0.06, m.timber);
      }
    }
    if (s.skirt) box(g, x1 - x0, 0.07, 0.08, (x0 + x1) / 2, s.skirt.y - s.skirt.slope * (D - 0.06) - 0.08, D - 0.06, m.timber);
    // the shoe stone (kutsunugi-ishi) at the veranda's middle, a step below it
    const mid = (x0 + x1) / 2 + (rng() - 0.5) * 0.4, top = Math.max(0.08, p.floor - 0.18);
    box(g, 0.52, top, 0.34, mid, top / 2, D + 0.2, STONE);
    if (top > 0.2) box(g, 0.4, top - 0.12, 0.26, mid + 0.06, (top - 0.12) / 2, D + 0.48, STONE_D);
  }
  // ---------- pent roof ----------
  if (s.skirt) {
    // over a veranda it covers the veranda's bays only, leaving the entrance under the higher main eave where it shows
    const ext = (o: Dir) => p.sides[o].skirt ? p.sides[o].skirt!.out : 0.14;
    const a = s.engawa ? s.from : 0, b = s.engawa ? s.to : n - 1;
    const x0 = -len / 2 + a * bw - (a === 0 ? ext(leftOf(d)) : 0.06), x1 = -len / 2 + (b + 1) * bw + (b === n - 1 ? ext(rightOf(d)) : 0.06);
    skirtRoof(g, x0, x1, s.skirt.out, s.skirt.y, s.skirt.slope, s.skirt.mat === 'thatch' ? 0.16 : 0.07, m.skirt);
  }
  // ---------- in front of the doors: stepping stones out from the ground-level ones, a step up to the raised ones ----------
  const reach = d % 2 === 0 ? p.fd / 2 - Math.abs(p.cz) - p.hd : p.fw / 2 - Math.abs(p.cx) - p.hw;
  s.bays.forEach((b, i) => {
    if (!b.hole || !isDoor(b.hole)) return;
    const x = bx(i) + b.hole.dx;
    if (b.hole.y0 > 0.1 && !(s.engawa && i >= s.from && i <= s.to)) {
      const top = Math.max(0.08, b.hole.y0 - 0.16);
      box(g, Math.min(0.5, b.hole.w * 0.9 + 0.1), top, 0.3, x, top / 2, 0.24, STONE);
    }
    const many = i === mainDoor ? 3 : 1;
    let z = b.hole.y0 > 0.1 ? 0.62 : 0.3;
    for (let k = 0; z < reach + 0.2 && k < many; k++, z += 0.36 + rng() * 0.08) {
      const st = new THREE.Mesh(new THREE.CylinderGeometry(0.17 + rng() * 0.04, 0.2, 0.06, 7), k ? STONE_D : STONE);
      st.position.set(x + (rng() - 0.5) * 0.18, 0.03, z); st.rotation.y = rng() * 3; g.add(st);
    }
    if (i === mainDoor && (p.kind === 'minka' || p.kind === 'machiya')) {
      const jar = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.08, 0.22, 8), JAR);
      const sx = i === 0 ? 1 : -1;
      jar.position.set(bx(i) + sx * (bw / 2 + 0.16), 0.11, 0.2); g.add(jar);
    }
  });
  // ---------- firewood under the eave ----------
  if (p.firewood?.d === d) {
    const w = Math.min(1.1, bw - 0.1), x = bx(p.firewood.bay), rows = 4, cols = Math.round(w / 0.1);
    box(g, w, rows * 0.09, 0.26, x, rows * 0.045 + 0.04, 0.18, BARK);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.02, 6), LOG);
      log.rotation.x = Math.PI / 2;
      log.position.set(x - w / 2 + (c + 0.5 + (r % 2) * 0.3) * w / (cols + 0.3), 0.085 + r * 0.09, 0.315);
      g.add(log);
    }
    box(g, w + 0.06, 0.04, 0.06, x, 0.02, 0.18, STONE_D);
  }
}

/** Night lamps: in front of a lit bay, in the house's local space. */
function lamps(p: HousePlan) {
  const out: THREE.Vector3[] = [];
  ([0, 1, 2, 3] as Dir[]).forEach((d) => {
    const s = p.sides[d], len = d % 2 === 0 ? 2 * p.hw : 2 * p.hd, bw = len / s.bays.length;
    for (const i of s.lit) {
      const v = new THREE.Vector3(-len / 2 + (i + 0.5) * bw, p.floor + 0.55, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 2);
      const [ox, oz] = d === 0 ? [p.cx, p.cz + p.hd] : d === 1 ? [p.cx + p.hw, p.cz] : d === 2 ? [p.cx, p.cz - p.hd] : [p.cx - p.hw, p.cz];
      out.push(v.add(new THREE.Vector3(ox, 0, oz)));
    }
  });
  return out;
}

export function buildFromPlan(p: HousePlan, rng: Rng): Model {
  // built in ken (the plan's units), then shrunk to the tiles by the plan's scale
  const root = new THREE.Group(), k = new THREE.Group(), m = mats(p);
  k.scale.setScalar(p.scale); root.add(k);
  // ---------- base ----------
  if (p.kind === 'machiya' || p.kind === 'sukiya') box(k, 2 * p.hw + 0.12, Math.min(0.16, p.floor), 2 * p.hd + 0.12, p.cx, Math.min(0.08, p.floor / 2), p.cz, texMat('stone', '#a29f94'));
  // a tea hut or cottage sits on an earthen plinth; the others show the dark space under a raised floor
  const plinth = p.kind === 'chashitsu' || p.kind === 'koya';
  box(k, 2 * p.hw + (plinth ? 0.06 : -0.06), p.floor, 2 * p.hd + (plinth ? 0.06 : -0.06), p.cx, p.floor / 2, p.cz, plinth ? texMat('plaster', shade(p.plaster, 0.72)) : UNDER);
  // the body: upper wall all round (the bays dress each side)
  box(k, 2 * p.hw, p.plate - p.floor, 2 * p.hd, p.cx, (p.plate + p.floor) / 2, p.cz, m.plaster);
  for (const d of [0, 1, 2, 3] as Dir[]) side(k, p, d, m, rng);
  // ---------- main roof ----------
  const rg = new THREE.Group();
  rg.position.set(p.cx, 0, p.cz);
  if (!p.roof.ridgeX) rg.rotation.y = Math.PI / 2;
  k.add(rg);
  const [bx, bz] = p.roof.ridgeX ? [p.hw, p.hd] : [p.hd, p.hw];
  const out = mainRoof(rg, p.roof, bx, bz, p.plate, m.roof);
  mergeStatic(root);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  const smoke = out.smoke.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rg.rotation.y).add(rg.position).multiplyScalar(p.scale);
  return { root, recolor: () => {}, lights: lamps(p).map((v) => v.multiplyScalar(p.scale)), chimney: p.smoke ? smoke : undefined };
}

/** A procedural house filling a footprint of fw × fd tiles. */
export function buildHouse(fw: number, fd: number, rng: Rng): Model {
  const plan = planHouse(fw, fd, rng);
  return buildFromPlan(plan, rng);
}

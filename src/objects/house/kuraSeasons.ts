import * as THREE from 'three';
import { colMat } from '../../render/textures';
import { U } from '../../render/shared';
import { mergeStatic } from '../mergeStatic';
import { box } from './houseMesh';
import type { Dir } from './plan';
import { BALE_LEN, BALE_R, DOOR_SURROUND, wallLen, type Apron, type KuraPlan } from './kura';

/**
 * A kura's year, set out where it can be seen: on its aprons (free ground past the eaves, see KuraPlan.aprons) and
 * either side of its door, half as big again as life and in numbers, as masses (a single small thing doesn't read
 * at the island's scale).
 *
 * - spring: carp streamers (koinobori) flying from a tall pole by the door, turning with the wind; by a farm kura a
 *   vat of seed rice soaking and the seed bags lined up on a mat;
 * - summer: airing day (doyō-boshi): straw mats spread with round baskets of red pickled plums drying, and futon and
 *   kimono thrown over a bamboo rack (taken in at night and in the rain; the mats stay out);
 * - autumn: the harvest: ricks of bales (as many as the fields round it yield), straw stacks (niō) and a loaded cart
 *   beside fields being reaped, the doorway stacked to the lintel; a straw mat thrown over the bales in the rain;
 * - winter: straw snow screens (yukigakoi) round the walls, kadomatsu either side of the door, firewood stacked in
 *   the yard, and a thick shimenawa over the door.
 */

export type SeasonKey = 'spring' | 'summer' | 'autumn' | 'winter';
export interface KuraSeasons {
  groups: Record<SeasonKey, THREE.Group>;
  /** Each frame: is it a fine day (things set out), and the kura's turn (the streamers fly downwind). */
  update(t: number, fine: boolean, yaw: number): void;
}

const STRAW = colMat('#d6b764'), STRAW_D = colMat('#b0914f'), ROPE = colMat('#9c8350'), MAT = colMat('#b9a27a'), COVER = colMat('#7d6a48');
const WOOD = colMat('#8a6a48'), WOOD_D = colMat('#4a3b30'), WATER = colMat('#5f8c8c'), BAMBOO = colMat('#a49a62'), PAPER = colMat('#f3efe6');
const PLUM = colMat('#b5413a'), BASKET = colMat('#c4aa78'), PINE = colMat('#3f5e3a'), CUT = colMat('#7f9a55'), LOGS = colMat('#7b5a40'), LOG_END = colMat('#c09a72');
const FUTON = ['#7a3a3a', '#2e3d5c', '#d8cfb8', '#3f5e4a', '#b07a3a'].map((c) => colMat(c));
const KOI = { black: colMat('#2a2a2e'), red: colMat('#c0453a'), blue: colMat('#3b5d9a'), eye: colMat('#f3efe6') };
const STREAMER = ['#2e5aa0', '#d9d2c0', '#c0453a', '#e0b13c', '#3f7a4a'].map((c) => colMat(c));

export const cyl = (g: THREE.Object3D, r0: number, r1: number, len: number, x: number, y: number, z: number, mat: THREE.Material, axis: 'x' | 'y' | 'z' = 'y') => {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, len, 10), mat);
  if (axis === 'x') m.rotation.z = -Math.PI / 2; else if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z); g.add(m); return m;
};

/** Things set along an apron one after another from its door end, each `w` wide (along the wall), while there's room. */
export function layout(a: Apron) {
  let at = a.toward > 0 ? a.x1 : a.x0;
  return (w: number) => {
    const room = a.toward > 0 ? at - a.x0 : a.x1 - at;
    if (w > room) return null;
    const x = at - a.toward * w / 2;
    at -= a.toward * (w + 0.25);
    return x;
  };
}

/** How deep (out from the wall) an apron is. */
export const depth = (a: Apron) => a.z1 - a.z0;
/** A rick's depth: two bales side by side under one, or (`thin`) one deep, two courses high. */
export const rickDeep = (thin: boolean) => (thin ? 2 : 4) * BALE_R + 0.14;

/**
 * A rick of bales lying along the wall, `c` long: two side by side under one in the groove between them (three to
 * each bale's length), or on ground shared with a neighbour (`thin`) one deep, two courses high (two). Its size.
 */
export function rick(g: THREE.Object3D, x: number, z: number, y0: number, c: number, thin: boolean) {
  const pitch = BALE_LEN * 1.04, r = BALE_R;
  box(g, c * pitch + 0.12, 0.02, rickDeep(thin) - 0.02, x, y0 + 0.01, z, MAT);
  const bale = (bx: number, by: number, bz: number) => {
    cyl(g, r, r, BALE_LEN, bx, by, bz, STRAW, 'x');
    for (const e of [-1, 1]) cyl(g, r * 0.92, r * 0.92, 0.04, bx + e * (BALE_LEN / 2 + 0.01), by, bz, STRAW_D, 'x');
    for (const e of [-1, 1]) cyl(g, r * 1.04, r * 1.04, 0.035, bx + e * BALE_LEN * 0.24, by, bz, ROPE, 'x');
  };
  for (let i = 0; i < c; i++) {
    const bx = x + (i - (c - 1) / 2) * pitch;
    if (thin) { bale(bx, y0 + 0.02 + r, z); bale(bx + (i % 2 ? 0.08 : -0.08), y0 + 0.02 + r * 2.95, z); continue; }
    for (const e of [-1, 1]) bale(bx, y0 + 0.02 + r, z + e * r);
    bale(bx, y0 + 0.02 + r + r * 1.73, z);
  }
  return { w: c * pitch, d: rickDeep(thin) - 0.14, h: 0.02 + r * (thin ? 3.95 : 2 + 1.73), per: thin ? 2 : 3 };
}

/** A straw stack (niō): a fat drum of straw under a conical cap, a topknot. */
export function nio(g: THREE.Object3D, x: number, z: number, y0: number) {
  cyl(g, 0.42, 0.44, 0.95, x, y0 + 0.475, z, STRAW);
  cyl(g, 0.45, 0.45, 0.06, x, y0 + 0.2, z, STRAW_D);
  cyl(g, 0.5, 0.05, 0.75, x, y0 + 0.95 + 0.37, z, STRAW_D);
  cyl(g, 0.06, 0.06, 0.18, x, y0 + 1.78, z, ROPE);
}

/** A two-wheeled cart (daihachi) loaded with bales, its shafts toward the wall. */
export function cart(g: THREE.Object3D, x: number, z: number, y0: number) {
  box(g, 1.4, 0.06, 0.8, x, y0 + 0.48, z, WOOD);
  for (const e of [-1, 1]) {
    cyl(g, 0.42, 0.42, 0.06, x, y0 + 0.42, z + e * 0.45, WOOD_D, 'z');
    box(g, 2.1, 0.06, 0.06, x - 0.3, y0 + 0.5, z + e * 0.34, WOOD);
  }
  for (let i = 0; i < 3; i++) for (const e of [-1, 1]) {
    cyl(g, BALE_R * 0.9, BALE_R * 0.9, BALE_LEN, x + (i - 1) * 0.42, y0 + 0.51 + BALE_R * 0.9, z + e * BALE_R * 0.9, STRAW, 'z');
  }
}

/** Room left over the bales stacked in the doorway, where the lamplight inside shows at dusk. */
const DOOR_HEAD = 0.28;
/** The open doorway stacked nearly to the lintel with bales, their ends out (behind the lattice inner door). */
function fullDoor(g: THREE.Object3D, p: KuraPlan) {
  const { x, w, h } = p.door, r = 0.12, cols = Math.floor(w / (2 * r + 0.02)), rows = Math.floor((h - DOOR_HEAD) / (2 * r + 0.01));
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    cyl(g, r, r, 0.02, x - w / 2 + (i + 0.5) * w / cols + (j % 2 ? 0.04 : -0.04), p.base + r + 0.01 + j * (2 * r + 0.01), 0.117, j % 3 === 1 ? STRAW_D : STRAW, 'z');
  }
}

/** A straw mat with round baskets of red plums drying on it (`baskets` false: the mat alone). */
function plumMat(g: THREE.Object3D, x: number, z: number, y0: number, baskets: boolean) {
  box(g, 1.15, 0.03, 0.85, x, y0 + 0.015, z, MAT);
  if (!baskets) return;
  for (const [bx, bz] of [[-0.3, -0.18], [0.3, -0.18], [0, 0.2]]) {
    cyl(g, 0.23, 0.2, 0.06, x + bx, y0 + 0.06, z + bz, BASKET);
    cyl(g, 0.19, 0.19, 0.03, x + bx, y0 + 0.095, z + bz, PLUM);
  }
}

/** A bamboo rack with futon and kimono thrown over it (`cloth` false: the rack alone). */
function futonRack(g: THREE.Object3D, x: number, z: number, y0: number, w: number, cloth: boolean, pick: () => number) {
  const top = y0 + 1.3;
  if (!cloth) {
    for (const e of [-1, 1]) box(g, 0.06, 1.3, 0.06, x + e * w / 2, y0 + 0.65, z, BAMBOO);
    cyl(g, 0.035, 0.035, w + 0.15, x, top, z, BAMBOO, 'x');
    return;
  }
  const n = Math.max(2, Math.floor(w / 0.72));
  for (let i = 0; i < n; i++) {
    const fx = x - w / 2 + (i + 0.5) * w / n, drop = 0.75 + pick() * 0.3, mat = FUTON[Math.floor(pick() * FUTON.length)];
    for (const e of [-1, 1]) box(g, w / n - 0.06, drop, 0.04, fx, top - drop / 2, z + e * 0.05, mat);
  }
}

/** A vat of seed rice soaking, and the straw seed bags lined up on a mat beside it. */
export function seedVat(g: THREE.Object3D, x: number, z: number, y0: number) {
  cyl(g, 0.42, 0.46, 0.55, x - 0.55, y0 + 0.275, z, WOOD);
  for (const y of [0.15, 0.42]) cyl(g, 0.47, 0.47, 0.04, x - 0.55, y0 + y, z, WOOD_D);
  cyl(g, 0.38, 0.38, 0.02, x - 0.55, y0 + 0.53, z, WATER);
  for (const [bx, bz] of [[-0.12, -0.1], [0.14, 0.08], [-0.05, 0.16]]) box(g, 0.2, 0.16, 0.2, x - 0.55 + bx, y0 + 0.58, z + bz, STRAW);
  box(g, 1.0, 0.03, 0.75, x + 0.4, y0 + 0.015, z, MAT);
  for (let i = 0; i < 6; i++) box(g, 0.24, 0.28, 0.24, x + 0.4 + ((i % 3) - 1) * 0.3, y0 + 0.17, z + (i < 3 ? -0.17 : 0.17), STRAW);
}

/** Kadomatsu: three bamboo stems cut on the slant in a straw-bound base, sprigs of pine round them. */
export function kadomatsu(g: THREE.Object3D, x: number, z: number, y0: number) {
  cyl(g, 0.26, 0.3, 0.42, x, y0 + 0.21, z, STRAW);
  for (const y of [0.1, 0.32]) cyl(g, 0.31, 0.31, 0.04, x, y0 + y, z, ROPE);
  for (const [bx, bz, h] of [[0, -0.07, 1.15], [-0.09, 0.07, 0.95], [0.09, 0.07, 0.8]]) {
    cyl(g, 0.07, 0.07, h, x + bx, y0 + 0.42 + h / 2 - 0.2, z + bz, BAMBOO);
    cyl(g, 0.072, 0.072, 0.02, x + bx, y0 + 0.42 + h - 0.21, z + bz, CUT);
  }
  for (const [px, pz] of [[-0.2, -0.1], [0.2, -0.05], [0, 0.2], [-0.12, 0.18], [0.16, 0.16]]) box(g, 0.2, 0.18, 0.2, x + px, y0 + 0.5, z + pz, PINE);
}

/** Firewood stacked in the yard, the log ends out, a board laid over it. */
export function woodpile(g: THREE.Object3D, x: number, z: number, y0: number, w: number) {
  box(g, w, 0.95, 0.55, x, y0 + 0.475, z, LOGS);
  const cols = Math.floor(w / 0.17);
  for (let j = 0; j < 5; j++) for (let i = 0; i < cols; i++) cyl(g, 0.07, 0.07, 0.03, x - w / 2 + (i + 0.5) * w / cols, y0 + 0.1 + j * 0.18, z + 0.28, LOG_END, 'z');
  box(g, w + 0.15, 0.05, 0.7, x, y0 + 0.98, z, WOOD_D);
}

/**
 * Yukigakoi: straw screens round the foot of a wall against the snow, bamboo battens over them and two ropes along,
 * between x0 and x1 (a side's frame), up to `top`, clear of the door and the water steps.
 */
export function snowScreen(g: THREE.Object3D, x0: number, x1: number, y0: number, top: number) {
  if (x1 - x0 < 0.3) return;
  box(g, x1 - x0, top - y0, 0.05, (x0 + x1) / 2, (top + y0) / 2, 0.24, STRAW);
  const n = Math.max(2, Math.round((x1 - x0) / 0.45));
  for (let i = 0; i <= n; i++) box(g, 0.04, top - y0 + 0.06, 0.03, x0 + (x1 - x0) * i / n, (top + y0) / 2, 0.28, BAMBOO);
  for (const y of [0.3, 0.75]) box(g, x1 - x0, 0.035, 0.03, (x0 + x1) / 2, y0 + (top - y0) * y, 0.28, ROPE);
}

/** A thick shimenawa over the door, its straw tassels and paper streamers (shide) hanging. */
function shimenawa(g: THREE.Object3D, p: KuraPlan) {
  const { x, w, h } = p.door, y = p.base + h + 0.08, z = 0.3;
  cyl(g, 0.085, 0.085, w + 0.45, x, y, z, STRAW, 'x');
  for (const e of [-0.5, 0, 0.5]) cyl(g, 0.05, 0.03, 0.26, x + e * w * 0.75, y - 0.2, z, STRAW_D);
  for (const e of [-0.27, 0.27]) for (let k = 0; k < 4; k++) box(g, 0.08, 0.07, 0.01, x + e * w + (k % 2 ? 0.04 : -0.04), y - 0.12 - k * 0.075, z + 0.03, PAPER);
}

/** Koinobori: a tall pole, its wheel and ball at the top; the streamers on a group of their own (they turn with the wind). */
function koinobori(g: THREE.Object3D, x: number, z: number, y0: number) {
  const top = y0 + 4.6;
  cyl(g, 0.06, 0.045, 4.6, x, y0 + 2.3, z, BAMBOO);
  for (const r of [0, Math.PI / 2]) { const b = box(g, 0.36, 0.04, 0.04, x, top + 0.05, z, WOOD_D); b.rotation.y = r; }
  cyl(g, 0.07, 0.07, 0.1, x, top + 0.14, z, STRAW);
  // the streamers: the five-coloured fukinagashi, then the black carp (father), the red (mother), the blue (the son)
  const fly = new THREE.Group(); fly.position.set(x, top - 0.05, z);
  const carps: THREE.Group[] = [];
  const hang = (y: number) => { const c = new THREE.Group(); c.position.y = y; fly.add(c); carps.push(c); return c; };
  const f = hang(0);
  STREAMER.forEach((m, i) => box(f, 1.2, 0.06, 0.02, 0.65, -i * 0.06, 0, m));
  for (const [y, len, r, mat] of [[-0.55, 1.35, 0.22, KOI.black], [-1.05, 1.1, 0.18, KOI.red], [-1.5, 0.85, 0.14, KOI.blue]] as const) {
    const c = hang(y);
    // (a body tapering from the open mouth at the pole to the tail, the tail fin, an eye)
    cyl(c, r, r * 0.3, len, 0.05 + len / 2, 0, 0, mat, 'x');
    box(c, 0.2, r * 1.6, 0.03, 0.05 + len + 0.08, 0, 0, mat);
    for (const e of [-1, 1]) box(c, 0.08, 0.08, 0.02, 0.18, r * 0.35, e * (r * 0.85), KOI.eye);
  }
  g.add(fly);
  return { fly, carps };
}

export function buildSeasons(p: KuraPlan, side: (grp: THREE.Group, d: Dir) => THREE.Group, pick: () => number): KuraSeasons {
  const groups: Record<SeasonKey, THREE.Group> = { spring: new THREE.Group(), summer: new THREE.Group(), autumn: new THREE.Group(), winter: new THREE.Group() };
  // the things that come and go with the weather, merged on their own
  const cover = new THREE.Group(), aired = new THREE.Group(), koiAt = new THREE.Group();
  const [a0, a1] = p.aprons, door = !p.party[p.door.d];

  // ---------- autumn: the harvest ----------
  {
    const pitch = BALE_LEN * 1.04;
    let left = p.bales;
    for (const a of p.aprons) {
      const put = layout(a), g = side(groups.autumn, a.d), gc = side(cover, a.d);
      // ricks, as many bales as are left (three to each bale's length), as long as there's room
      const thin = depth(a) < rickDeep(false), per = thin ? 2 : 3;
      if (depth(a) < rickDeep(true)) continue;
      while (left > 0) {
        const most = Math.max(1, Math.floor(Math.min(a.x1 - a.x0, 4.2) / pitch));
        const c = Math.min(most, Math.ceil(left / per)), x = put(c * pitch + 0.12);
        if (x === null) break;
        const z = a.z0 + rickDeep(thin) / 2, r = rick(g, x, z, a.ground, c, thin);
        // (and the mat thrown over it in the rain)
        box(gc, r.w + 0.12, r.h + 0.05, r.d + 0.12, x, a.ground + (r.h + 0.05) / 2, z, COVER);
        left -= r.per * c;
      }
      if (depth(a) >= 1.0) for (let k = 0; k < p.nio; k++) { const x = put(1.0); if (x !== null) nio(g, x, a.z0 + 0.5, a.ground); }
      if (p.cart && depth(a) >= 1.0 && a === (a1 ?? a0)) { const x = put(2.2); if (x !== null) cart(g, x - 0.3, a.z0 + 0.5, a.ground); }
    }
    if (door) fullDoor(side(groups.autumn, p.door.d), p);
  }

  // ---------- summer: airing day ----------
  if (a0) {
    const put = layout(a0), g = side(groups.summer, a0.d), ga = side(aired, a0.d);
    for (let k = 0; k < 3 && depth(a0) >= 0.9; k++) { const x = put(1.15); if (x === null) break; plumMat(g, x, a0.z0 + 0.45, a0.ground, false); plumMat(ga, x, a0.z0 + 0.45, a0.ground, true); }
    const b = a1 ?? a0, putB = b === a0 ? put : layout(b), w = Math.min(2.2, (b.x1 - b.x0) - 0.3), x = w > 1 ? putB(w) : null;
    if (x !== null) { const z = b.z0 + Math.min(0.5, depth(b) / 2); futonRack(side(groups.summer, b.d), x, z, b.ground, w, false, pick); futonRack(side(aired, b.d), x, z, b.ground, w, true, pick); }
  }

  // ---------- spring: the carp streamers, the seed rice ----------
  let koi: ReturnType<typeof koinobori> | null = null;
  if (p.koi && p.flank.length) { const f = p.flank[p.flank.length - 1]; koi = koinobori(side(koiAt, p.door.d), f.x, f.z, f.ground); groups.spring.add(koiAt); }
  if (p.rice && a0 && depth(a0) >= 1.0) { const x = layout(a0)(1.9); if (x !== null) seedVat(side(groups.spring, a0.d), x, a0.z0 + 0.5, a0.ground); }

  // ---------- winter: snow screens, kadomatsu, firewood, the rope ----------
  {
    for (const d of [0, 1, 2, 3] as Dir[]) {
      if (p.party[d]) continue;
      const L = wallLen(p, d), cuts: [number, number][] = [];
      if (d === p.door.d) cuts.push([p.door.x - p.door.w / 2 - DOOR_SURROUND - 0.12, p.door.x + p.door.w / 2 + DOOR_SURROUND + 0.12]);
      if (p.landing?.d === d) cuts.push([p.landing.x - p.landing.w / 2 - 0.1, p.landing.x + p.landing.w / 2 + 0.1]);
      const g = side(groups.winter, d), top = Math.min(p.skirt + 0.5, p.base + 1.4);
      let from = -L / 2 - 0.06;
      for (const [x0, x1] of [...cuts.sort((q, r) => q[0] - r[0]), [L / 2 + 0.06, L / 2 + 0.06]]) { snowScreen(g, from, Math.min(x0, L / 2 + 0.06), 0.02, top); from = Math.max(from, x1); }
    }
    if (door) {
      const g = side(groups.winter, p.door.d);
      for (const f of p.flank) kadomatsu(g, f.x, f.z, f.ground);
      shimenawa(g, p);
    }
    for (const a of p.aprons) { const put = layout(a), w = Math.min(1.9, a.x1 - a.x0 - 0.2), x = w > 0.8 && depth(a) >= 0.65 ? put(w) : null; if (x !== null) woodpile(side(groups.winter, a.d), x, a.z0 + 0.3, a.ground, w); }
  }

  // merge each season's still things; the moving ones on their own
  groups.spring.remove(koiAt);
  for (const g of Object.values(groups)) mergeStatic(g);
  mergeStatic(cover); mergeStatic(aired);
  groups.autumn.add(cover); groups.summer.add(aired);
  if (koi) groups.spring.add(koiAt);
  cover.visible = false;

  const phase = pick() * 6;
  return {
    groups,
    update(t, fine, yaw) {
      cover.visible = groups.autumn.visible && U.uRain.value > 0.15;
      aired.visible = fine;
      if (!koi || !groups.spring.visible) return;
      // the streamers fly by day in fair weather, downwind, filling and sagging with the gusts; taken in otherwise
      koiAt.visible = U.uNight.value < 0.5 && U.uRain.value < 0.15;
      if (!koiAt.visible) return;
      const wind = U.uWindDir.value, side = koi.fly.parent!, turn = side.parent ? side.rotation.y : 0;
      const blow = 0.55 + 0.45 * Math.min(1, U.uGale.value + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.9 + phase)));
      koi.fly.rotation.y = Math.atan2(-wind.y, wind.x) - yaw - turn + 0.25 * Math.sin(t * 0.7 + phase);
      koi.carps.forEach((c, i) => {
        c.rotation.z = -(1 - blow) * 1.1 + 0.08 * Math.sin(t * 3.1 + i + phase);
        c.rotation.x = 0.25 * Math.sin(t * 2.3 + i * 1.7 + phase);
      });
    },
  };
}

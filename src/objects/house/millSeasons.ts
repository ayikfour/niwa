import * as THREE from 'three';
import { colMat } from '../../render/textures';
import { U } from '../../render/shared';
import { mergeStatic } from '../mergeStatic';
import { box } from './houseMesh';
import type { Dir } from './plan';
import { wallLen, type Apron } from './kura';
import { cart, cyl, depth, kadomatsu, layout, nio, rick, rickDeep, seedVat, snowScreen, woodpile, type SeasonKey } from './kuraSeasons';
import type { MillPlan } from './mill';

/**
 * A mill's year, set out on its aprons (free ground past the eaves, as a kura's), as masses:
 *
 * - spring: the wheel mended (new boards stacked in the yard), and by rice fields a vat of seed rice soaking;
 * - summer: barley: sheaves hung on a drying rack, mats spread with golden grain (taken in at night and in the rain);
 * - autumn: the rice: ricks of bales and straw stacks as the fields round it yield, a heap of husks, a loaded cart;
 * - winter: strings of persimmons and daikon drying on a rack, firewood, straw screens round the walls, kadomatsu.
 */

const STRAW = colMat('#d6b764'), ROPE = colMat('#9c8350'), MAT = colMat('#b9a27a'), PLANK = colMat('#d0ad7a'), PLANK_D = colMat('#b8925f');
const BAMBOO = colMat('#a49a62'), WOOD = colMat('#8a6a48'), GRAIN = colMat('#dcae4e'), HUSK = colMat('#c99a4a'), COVER = colMat('#7d6a48');
const PERSIMMON = colMat('#d9702c'), DAIKON = colMat('#efe9da'), LEAF = colMat('#6b8546');

export interface MillSeasons { groups: Record<SeasonKey, THREE.Group>; update(fine: boolean): void }

/** Mending the wheel: new boards stacked on bearers, and a rim's worth of cut segments leaning together. */
function planks(g: THREE.Object3D, x: number, z: number, y0: number, w: number) {
  for (const e of [-0.35, 0.35]) box(g, 0.1, 0.1, 0.8, x + e * w, y0 + 0.05, z, WOOD);
  for (let j = 0; j < 5; j++) for (let i = 0; i < 3; i++) box(g, w - (j % 2) * 0.12, 0.08, 0.2, x, y0 + 0.14 + j * 0.11, z + (i - 1) * 0.25, (i + j) % 2 ? PLANK : PLANK_D);
  for (const e of [-1, 1]) { const b = box(g, 0.2, 1.0, 0.07, x + w / 2 + 0.16 + e * 0.09, y0 + 0.48, z, PLANK); b.rotation.z = e * 0.2; }
}
/** A rack of poles with sheaves hung over it in two rows, heads down. */
function sheafRack(g: THREE.Object3D, x: number, z: number, y0: number, w: number) {
  for (const e of [-1, 0, 1]) box(g, 0.07, 1.5, 0.07, x + e * w / 2, y0 + 0.75, z, WOOD);
  const n = Math.max(3, Math.round(w / 0.3));
  for (const y of [0.78, 1.42]) {
    cyl(g, 0.035, 0.035, w + 0.2, x, y0 + y, z, BAMBOO, 'x');
    for (let i = 0; i < n; i++) for (const e of [-1, 1]) {
      const s = box(g, w / n - 0.05, 0.56, 0.1, x - w / 2 + (i + 0.5) * w / n, y0 + y - 0.24, z + e * 0.12, (i + (y > 1 ? 1 : 0)) % 2 ? GRAIN : STRAW);
      s.rotation.x = e * -0.22;
    }
  }
}
/** Straw mats, spread with grain (`grain` false: the mat alone). */
function grainMat(g: THREE.Object3D, x: number, z: number, y0: number, grain: boolean) {
  box(g, 1.15, 0.03, 0.85, x, y0 + 0.015, z, MAT);
  if (!grain) return;
  box(g, 0.95, 0.05, 0.65, x, y0 + 0.05, z, GRAIN);
  for (const e of [-1, 0, 1]) box(g, 0.9, 0.03, 0.08, x, y0 + 0.085, z + e * 0.2, HUSK);
}
/** A heap of rice husks (momigara) beside a straw basket. */
function husks(g: THREE.Object3D, x: number, z: number, y0: number) {
  cyl(g, 0.62, 0.42, 0.22, x, y0 + 0.11, z, HUSK); cyl(g, 0.42, 0.06, 0.4, x, y0 + 0.42, z, GRAIN);
}
/** Persimmons on strings and daikon hung in a row, over a frame of poles. */
function dryRack(g: THREE.Object3D, x: number, z: number, y0: number, w: number, pick: () => number) {
  for (const e of [-1, 1]) for (const k of [-1, 1]) { const b = box(g, 0.06, 1.6, 0.06, x + e * w / 2, y0 + 0.77, z + k * 0.16, WOOD); b.rotation.x = -k * 0.2; }
  cyl(g, 0.04, 0.04, w + 0.25, x, y0 + 1.52, z, BAMBOO, 'x'); cyl(g, 0.035, 0.035, w + 0.2, x, y0 + 0.82, z + 0.12, BAMBOO, 'x');
  const n = Math.max(3, Math.floor(w / 0.22));
  for (let i = 0; i < n; i++) {
    const px = x - w / 2 + (i + 0.5) * w / n;
    if (i % 2) { box(g, 0.02, 1.0, 0.02, px, y0 + 1.0, z + 0.06, ROPE); for (let k = 0; k < 5; k++) box(g, 0.13, 0.12, 0.13, px, y0 + 1.36 - k * 0.2, z + 0.06, PERSIMMON); }
    else { const h = 0.42 + pick() * 0.12; box(g, 0.1, h, 0.1, px, y0 + 1.42 - h / 2, z + 0.06, DAIKON); box(g, 0.14, 0.1, 0.12, px, y0 + 1.46, z + 0.06, LEAF); }
  }
}

export function buildMillSeasons(p: MillPlan, side: (grp: THREE.Group, d: Dir) => THREE.Group, pick: () => number): MillSeasons {
  const groups: Record<SeasonKey, THREE.Group> = { spring: new THREE.Group(), summer: new THREE.Group(), autumn: new THREE.Group(), winter: new THREE.Group() };
  const cover = new THREE.Group(), aired = new THREE.Group(), [a0, a1] = p.aprons;

  // ---------- spring: the wheel mended, the seed rice soaking ----------
  if (a0) {
    const put = layout(a0), g = side(groups.spring, a0.d), deep = depth(a0), x = put(2);
    if (x !== null) planks(g, x - 0.15, a0.z0 + Math.min(0.5, deep / 2), a0.ground, 1.4);
    const b = a1 ?? a0, putB = b === a0 ? put : layout(b), xs = p.rice && depth(b) >= 1 ? putB(1.9) : null;
    if (xs !== null) seedVat(side(groups.spring, b.d), xs, b.z0 + 0.5, b.ground);
  }

  // ---------- summer: barley ----------
  if (a0) {
    const b = a1 ?? a0, put = layout(a0), w = Math.min(2.4, a0.x1 - a0.x0 - 0.3), x = w > 1 ? put(w + 0.2) : null;
    if (x !== null) sheafRack(side(groups.summer, a0.d), x, a0.z0 + Math.min(0.4, depth(a0) / 2), a0.ground, w);
    const putB = b === a0 ? put : layout(b), g = side(groups.summer, b.d), ga = side(aired, b.d);
    for (let k = 0; k < 3 && depth(b) >= 0.9; k++) { const mx = putB(1.15); if (mx === null) break; grainMat(g, mx, b.z0 + 0.5, b.ground, false); grainMat(ga, mx, b.z0 + 0.5, b.ground, true); }
  }

  // ---------- autumn: the rice ----------
  {
    let left = p.bales;
    for (const a of p.aprons as Apron[]) {
      const put = layout(a), g = side(groups.autumn, a.d), gc = side(cover, a.d), thin = depth(a) < rickDeep(false);
      if (depth(a) < rickDeep(true)) continue;
      const pitch = 0.75 * 1.04, per = thin ? 2 : 3;
      if (a === a0 && depth(a) >= 1) { const x = put(1.3); if (x !== null) husks(g, x, a.z0 + 0.62, a.ground); }
      while (left > 0) {
        const most = Math.max(1, Math.floor(Math.min(a.x1 - a.x0, 3.2) / pitch)), c = Math.min(most, Math.ceil(left / per)), x = put(c * pitch + 0.12);
        if (x === null) break;
        const z = a.z0 + rickDeep(thin) / 2, rk = rick(g, x, z, a.ground, c, thin);
        box(gc, rk.w + 0.12, rk.h + 0.05, rk.d + 0.12, x, a.ground + (rk.h + 0.05) / 2, z, COVER);
        left -= rk.per * c;
      }
      if (depth(a) >= 1) for (let k = 0; k < p.nio; k++) { const x = put(1.0); if (x !== null) nio(g, x, a.z0 + 0.5, a.ground); }
      if (p.cart && depth(a) >= 1 && a === (a1 ?? a0)) { const x = put(2.2); if (x !== null) cart(g, x - 0.3, a.z0 + 0.5, a.ground); }
    }
  }

  // ---------- winter ----------
  {
    for (const d of [0, 1, 2, 3] as Dir[]) {
      if (d === p.wheelSide) continue;
      const L = wallLen(p, d), g = side(groups.winter, d), cut = d === p.door.d ? [p.door.x - p.door.w / 2 - 0.2, p.door.x + p.door.w / 2 + 0.2] : null;
      if (cut) { snowScreen(g, -L / 2 - 0.06, cut[0], 0.02, p.base + 0.45); snowScreen(g, cut[1], L / 2 + 0.06, 0.02, p.base + 0.45); }
      else snowScreen(g, -L / 2 - 0.06, L / 2 + 0.06, 0.02, p.base + 0.45);
    }
    const g = side(groups.winter, p.door.d);
    for (const f of p.flank) kadomatsu(g, f.x, f.z, f.ground);
    for (const a of p.aprons) {
      const put = layout(a), gw = side(groups.winter, a.d);
      if (a === a0) { const w = Math.min(2.2, a.x1 - a.x0 - 0.3), x = w > 0.9 ? put(w + 0.2) : null; if (x !== null) dryRack(gw, x, a.z0 + Math.min(0.45, depth(a) / 2), a.ground, w, pick); }
      const w = Math.min(1.7, a.x1 - a.x0 - 0.2), x = w > 0.8 && depth(a) >= 0.65 ? put(w) : null;
      if (x !== null) woodpile(gw, x, a.z0 + 0.3, a.ground, w);
    }
  }
  for (const g of [...Object.values(groups), cover, aired]) if (g.children.length) mergeStatic(g);
  groups.autumn.add(cover); groups.summer.add(aired);
  cover.visible = false;
  return { groups, update(fine) { cover.visible = groups.autumn.visible && U.uRain.value > 0.15; aired.visible = fine; } };
}

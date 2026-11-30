import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, PPU } from '../render/shared';
import { colMat } from '../render/textures';
import { hillStands, type PaddyPlan } from './paddy';
import { HALF, World } from './world';

/**
 * The fields' seasonal things, beside the autumn racks (paddyRacks): nursery beds in spring (nawashiro: a plot sown
 * thick with seedlings in long beds, bamboo hoops over them), bird clappers in summer and autumn (naruko: wooden
 * clappers hung along a rope strung down the field on two poles, rattling in the wind), and straw stacks on the
 * fields in winter (warazuka). Which plots get which follows each plot's tone, as the harvest does.
 */

const P = PPU, S = P / 16;

/** Is this plot a nursery bed in spring? About a quarter of the plots are. */
export function nursery(plan: PaddyPlan, plot: number) { return plot >= 0 && plan.tone[plot] > 0.5; }
/** Does this plot have a line of clappers over it (summer and autumn)? Never a plot harvested early. */
function clappers(plan: PaddyPlan, plot: number) { const t = plan.tone[plot]; return t > -0.2 && t < 0.3; }

/** Nursery beds across a plot (art pixels): a bed this wide, then a walkway of water; where the first one starts. */
export const BED = { bed: 7, walk: 2 };
export function bedOrigin(plan: PaddyPlan, plot: number, alongX: boolean, ppu: number) {
  const s = ppu / 16, pitch = (BED.bed + BED.walk) * s, b = plan.box, o = plot * 4;
  const [a0, a1] = alongX ? [b[o + 2], b[o + 3]] : [b[o], b[o + 1]];
  return a0 * ppu + (((a1 - a0 + 1) * ppu) % pitch) / 2;
}

/** A point inside a plot's field (art pixels), clear of its bunds and the open water inside them. */
const inside = (W: World, plan: PaddyPlan, plot: number, px: number, pz: number) => hillStands(W, plan, plot, px, pz, P);
const ground = (W: World, px: number, pz: number): [number, number, number] => {
  const x = px / P - HALF, z = pz / P - HALF;
  return [x, W.heightAt(x, z), z];
};

function merged(group: THREE.Group, parts: [THREE.BufferGeometry[], string][]) {
  for (const [list, color] of parts) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list), colMat(color));
    list.forEach((g) => g.dispose());
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

/**
 * Winter: straw stacked on the fields in warazuka, a drum of bundled straw round a pole with a conical cap of straw
 * over it, tied with bands; one to four to a plot, as its size allows, standing apart.
 */
export function strawGroup(W: World, plan: PaddyPlan) {
  const straw: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [], cap: THREE.BufferGeometry[] = [];
  for (let p = 0; p < plan.tone.length; p++) {
    if (plan.tone[p] < -0.7) continue; // (a few plots are bare)
    const b = plan.box, x0 = b[p * 4], x1 = b[p * 4 + 1], z0 = b[p * 4 + 2], z1 = b[p * 4 + 3];
    const area = (x1 - x0 + 1) * (z1 - z0 + 1), want = Math.max(1, Math.min(4, Math.round(area / 5)));
    const placed: [number, number][] = [];
    for (let k = 0; k < 24 && placed.length < want; k++) {
      const px = (x0 + 0.2 + hash3(p, k, 1, 701) * (x1 - x0 + 0.6)) * P, pz = (z0 + 0.2 + hash3(p, k, 2, 701) * (z1 - z0 + 0.6)) * P;
      if (!inside(W, plan, p, px, pz) || placed.some(([qx, qz]) => Math.hypot(qx - px, qz - pz) < 0.9 * P)) continue;
      placed.push([px, pz]);
      const [x, y, z] = ground(W, px, pz), r = 0.16 + 0.05 * hash3(p, k, 3, 701), h = 0.33 + 0.12 * hash3(p, k, 4, 701), turn = hash3(p, k, 5, 701) * 6;
      const add = (list: THREE.BufferGeometry[], g: THREE.BufferGeometry, gy: number) => { g.rotateY(turn); g.translate(x, y + gy, z); list.push(g); };
      add(straw, new THREE.CylinderGeometry(r * 0.92, r, h, 9), h / 2);
      for (const f of [0.3, 0.7]) add(dark, new THREE.CylinderGeometry(r * 0.95, r * 0.95, 0.025, 9), h * f);
      add(cap, new THREE.ConeGeometry(r * 1.25, r * 1.5, 9), h + r * 0.75 - 0.02);
      add(dark, new THREE.CylinderGeometry(0.012, 0.012, 0.08, 4), h + r * 1.5 + 0.02); // the pole's top
    }
  }
  return merged(new THREE.Group(), [[straw, '#c9ac68'], [cap, '#b39552'], [dark, '#8c7445']]);
}

/**
 * Summer and autumn: on some plots, a rope strung down the field on a bamboo pole at either end, sagging a little,
 * hung with naruko: small boards with bamboo tubes that swing and clack in the wind (`animate`).
 */
export function narukoGroup(W: World, plan: PaddyPlan) {
  const group = new THREE.Group();
  const swings: { pos: THREE.Vector3; yaw: number; phase: number }[] = [];
  const poles: THREE.BufferGeometry[] = [], ropes: THREE.BufferGeometry[] = [];
  for (let p = 0; p < plan.tone.length; p++) {
    if (!clappers(plan, p)) continue;
    const b = plan.box, x0 = b[p * 4], x1 = b[p * 4 + 1], z0 = b[p * 4 + 2], z1 = b[p * 4 + 3];
    const alongX = x1 - x0 >= z1 - z0, long = alongX ? x1 - x0 + 1 : z1 - z0 + 1;
    if (long < 3) continue;
    // down the middle of the plot, from just inside one end to the other (the ends where the field begins)
    const mid = alongX ? (z0 + z1 + 1) / 2 : (x0 + x1 + 1) / 2, start = alongX ? x0 : z0;
    const at = (u: number): [number, number] => alongX ? [(start + u) * P, mid * P] : [mid * P, (start + u) * P];
    let u0 = 0.2, u1 = long - 0.2;
    while (u0 < long / 2 && !inside(W, plan, p, ...at(u0))) u0 += 0.05;
    while (u1 > long / 2 && !inside(W, plan, p, ...at(u1))) u1 -= 0.05;
    if (u1 - u0 < 1.5) continue;
    const [ax, ay, az] = ground(W, ...at(u0)), [bx, by, bz] = ground(W, ...at(u1)), H = 0.62, sag = 0.08;
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz]]) { const g = new THREE.CylinderGeometry(0.014, 0.018, H + 0.12, 5); g.translate(x, y + (H + 0.12) / 2, z); poles.push(g); }
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(3, Math.floor(len / 0.24)), dir = new THREE.Vector3(bx - ax, 0, bz - az).normalize();
    const ropeAt = (f: number) => new THREE.Vector3(ax + (bx - ax) * f, ay + (by - ay) * f + H - sag * (1 - (2 * f - 1) ** 2), az + (bz - az) * f);
    const SEG = 10;
    for (let i = 0; i < SEG; i++) {
      const a = ropeAt(i / SEG), c = ropeAt((i + 1) / SEG), v = c.clone().sub(a), g = new THREE.CylinderGeometry(0.005, 0.005, v.length(), 3);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.normalize()));
      g.translate((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2); ropes.push(g);
    }
    // the clappers: each on a short cord from the rope, a board with three tubes hanging under it
    for (let k = 1; k < n; k++) {
      // (turned so its x runs along the rope, then swung about it)
      swings.push({ pos: ropeAt(k / n), yaw: Math.atan2(-dir.z, dir.x), phase: k * 0.55 + p * 1.7 });
    }
  }
  merged(group, [[poles, '#c2a868'], [ropes, '#b8a47c']]);
  // every clapper is one shape (a cord, a board, three tubes under it), drawn as instances in one go
  const parts: THREE.BufferGeometry[] = [];
  const part = (g: THREE.BufferGeometry, x: number, y: number, z: number) => { g.translate(x, y, z); parts.push(g); };
  part(new THREE.BoxGeometry(0.008, 0.07, 0.008), 0, -0.035, 0);
  part(new THREE.BoxGeometry(0.11, 0.055, 0.014), 0, -0.095, 0);
  for (const tx of [-0.032, 0, 0.032]) part(new THREE.CylinderGeometry(0.011, 0.011, 0.075, 5), tx, -0.155, 0.014);
  const shape = mergeGeometries(parts); parts.forEach((g) => g.dispose());
  const inst = new THREE.InstancedMesh(shape, colMat('#d0b47c'), Math.max(1, swings.length));
  inst.count = swings.length; inst.castShadow = inst.receiveShadow = true; inst.frustumCulled = false;
  if (swings.length) group.add(inst); else shape.dispose();
  const e = new THREE.Euler(0, 0, 0, 'YXZ'), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), m = new THREE.Matrix4();
  /** Swing them: gusts run down the rope, and each clapper rattles as they pass. */
  const animate = (t: number) => {
    const gust = 0.35 + 0.65 * Math.max(0, Math.sin(t * 0.45)) ** 2;
    swings.forEach(({ pos, yaw, phase }, i) => {
      const wave = Math.sin(t * 1.3 - phase * 0.6);
      e.set(gust * (0.35 * wave + 0.12 * Math.sin(t * 9 + phase * 3) * Math.max(0, wave)), yaw, 0);
      inst.setMatrixAt(i, m.compose(pos, q.setFromEuler(e), one));
    });
    inst.instanceMatrix.needsUpdate = true;
  };
  animate(0);
  return { group, animate };
}

/** Hoops stand over the nursery beds this far apart (tiles), from the plot's start along them. */
export const HOOP = 0.3;
/** Is this bed (counted from bedOrigin) of a nursery plot covered (a sheet over its hoops, painted, see paintPaddy)? */
export function covered(plan: PaddyPlan, plot: number, bed: number) { return plan.tone[plot] > 0.62 && hash3(plot, bed, 0, 702) < 0.5; }
/** Where the hoops along a nursery plot's beds are counted from (art pixels along them). */
export function hoopStart(plan: PaddyPlan, plot: number, alongX: boolean, ppu: number) { return plan.box[plot * 4 + (alongX ? 0 : 2)] * ppu; }

/**
 * Spring: over the nursery plots' beds (on most of those plots), low bamboo hoops at an even spacing. On some beds
 * a sheet is drawn over them: it's painted with the field (the seedlings pale through it, the hoops' lines across it),
 * so it never stands up as a solid block.
 */
export function nurseryGroup(W: World, plan: PaddyPlan) {
  const hoops: THREE.BufferGeometry[] = [], pitch = (BED.bed + BED.walk) * S, half = BED.bed * S / 2 / P;
  for (let p = 0; p < plan.tone.length; p++) {
    if (!nursery(plan, p) || plan.tone[p] < 0.62) continue;
    const b = plan.box, x0 = b[p * 4], x1 = b[p * 4 + 1], z0 = b[p * 4 + 2], z1 = b[p * 4 + 3];
    const alongX = x1 - x0 >= z1 - z0, origin = bedOrigin(plan, p, alongX, P), start = hoopStart(plan, p, alongX, P);
    const [a1, l1] = alongX ? [(z1 + 1) * P, (x1 + 1) * P] : [(x1 + 1) * P, (z1 + 1) * P];
    for (let r = 0; origin + r * pitch < a1; r++) {
      const ca = origin + r * pitch + BED.walk * S + BED.bed * S / 2;
      for (let k = 0; start + (k + 0.5) * HOOP * P < l1; k++) {
        const cl = start + (k + 0.5) * HOOP * P, [px, pz] = alongX ? [cl, ca] : [ca, cl];
        if (!inside(W, plan, p, px, pz)) continue;
        const [x, y, z] = ground(W, px, pz), g = new THREE.TorusGeometry(half, 0.022, 3, 10, Math.PI);
        g.scale(1, 0.7, 1); // (low, as a nursery tunnel is)
        if (alongX) g.rotateY(Math.PI / 2); // (spanning across the bed)
        g.translate(x, y, z); hoops.push(g);
      }
    }
  }
  return merged(new THREE.Group(), [[hoops, '#d3c189']]);
}

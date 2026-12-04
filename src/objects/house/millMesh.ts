import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import { makeRng, U } from '../../render/shared';
import type { Season } from '../../world/seasons';
import { lanternPaper, type Model, type Rng, type ThingVoice } from '../build';
import { mergeStatic } from '../mergeStatic';
import { box, frameAround } from './houseMesh';
import type { Dir } from './plan';
import { beam, mainRoof, roofMats, shade, skirtRoof } from './roof';
import { BASE_OUT, STEP_DEEP, wallLen, wallMid } from './kura';
import { frame, hangLantern } from './kuraMesh';
import { MILL, millBays, millRuns, MILL_SIDE, planMill, WHEEL, axleOver, type MillPlan } from './mill';
import { buildMillSeasons } from './millSeasons';
import { buildWheel, type WheelRig } from './millWheel';
import type { Block } from './blocks';
import type { HouseSite } from './site';

/**
 * Builds a mill plan (mill.ts): the stone base, the bank walled and bouldered along the wheels' side, lapped boards and
 * white plaster between dark posts (the townhouse's materials), the gabled roof with its bargeboards and purlin ends,
 * lattice doors and windows, the wheels and their flume.
 *
 * It lives by its wheel: while the wheel turns it is at work on a fair day, its doors slid apart; with no water to turn
 * it (a still pond, ice, dry ground) it stays shut. Shut at night, in rain or snow or a gale, and all winter. In autumn,
 * with rice to mill, it works on into the dusk: a red lantern out, lamplight in the doorway and behind the lattices,
 * until it shuts for the night.
 */

const GAP_TONE = new THREE.Color('#241f1b'), GAP = colMat('#241f1b'), STONE_D = colMat('#8d8b80');
// (their own colours: the boulders' meshes have no index, and can't merge with the rest)
const BOULDERS = ['#a3a195', '#918f85', '#b1aca0', '#85867c'].map((c) => colMat(c)), MOSSY = ['#7d8560', '#6f7a50'].map((c) => colMat(c));
const OPEN_RATE = 0.5;
/** The night (U.uNight) it works on to in autumn (plus up to `spread`), when its lantern is hung out, and when its lamplight comes up. */
const LATE = { until: 0.62, spread: 0.12, lamp: 0.14, glow: [0.2, 0.75] as const };
/** How briskly its wheel must turn for the mill to be at work. */
const WORKING = 0.14;

export function buildMillFromPlan(p: MillPlan): Model {
  const root = new THREE.Group(), k = new THREE.Group();
  k.scale.setScalar(p.scale); root.add(k);
  const { hw, hd, cx, cz, base, plate, head, scale } = p, mossy = p.damp > 0.55;
  const STONE = texMat('stone', mossy ? '#959c84' : '#a29f94'), timber = colMat(p.timber), plaster = colMat(p.plaster);
  const board = texMat('boards', p.boards), lapped = [board, texMat('boards', shade(p.boards, 0.9))], seam = colMat(shade(p.boards, 0.55)), batten = colMat(shade(p.boards, 0.72));
  const roofM = roofMats(p.roof.mat, p.roofTone, p.timber, p.plaster);
  const latticeMat = colMat(p.lattice), rnd = makeRng(Math.round(p.lag * 1e6) + 11);

  // ---------- the base, and the bank along the wheels' side: a stone wall, boulders along its edge ----------
  const low = -p.under - 0.05;
  box(k, 2 * hw + 2 * BASE_OUT, base - low, 2 * hd + 2 * BASE_OUT, cx, (base + low) / 2, cz, STONE);
  if (p.wheelSide !== null && !p.dry && p.wheels.length) {
    const g = frame(k, p, p.wheelSide), L = (p.wheelSide % 2 ? p.td : p.tw) / scale, mid = -wallMid(p, p.wheelSide), dy = Math.min(...p.wheels.map((w) => w.dy)) / scale, foot = dy - 0.8;
    box(g, L - 0.04, 0.03 - foot, 0.2, mid, (foot + 0.03) / 2, MILL_SIDE - 0.03, STONE);
    const stone = (x: number, y: number, z: number, r: number) => {
      const o = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 0), (mossy || rnd() < 0.2 ? rnd() < 0.5 : false) ? MOSSY[Math.floor(rnd() * MOSSY.length)] : BOULDERS[Math.floor(rnd() * BOULDERS.length)]);
      o.position.set(x, y, z); o.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3); o.scale.set(1 + rnd() * 0.5, 0.75 + rnd() * 0.25, 1); g.add(o);
    };
    const n = Math.round(L / 0.34);
    for (let i = 0; i < n; i++) {
      const x = mid - L / 2 + L * (i + 0.5) / n + (rnd() - 0.5) * 0.12;
      stone(x, 0.0, MILL_SIDE - 0.02, 0.15 + rnd() * 0.08);
      // (in the water at the wall's foot too, but under the wheels)
      if (p.wheels.every((w) => Math.abs(x - w.x / scale + wallMid(p, p.wheelSide!)) > WHEEL.tip / scale + 0.12)) stone(x, dy + 0.02, MILL_SIDE + 0.24, 0.17 + rnd() * 0.12);
    }
  }

  // ---------- the walls ----------
  box(k, 2 * hw, plate - base - 0.02, 2 * hd, cx, (plate + base) / 2 - 0.01, cz, board);
  for (const d of [0, 1, 2, 3] as Dir[]) {
    const g = frame(k, p, d), L = wallLen(p, d), n = millBays(L), bw = L / n, atDoor = d === p.door.d;
    const gap = atDoor ? [p.door.x - p.door.w / 2 - 0.05, p.door.x + p.door.w / 2 + 0.05] : null;
    /** A run along the wall between x0 and x1, broken at the door. */
    const run = (x0: number, x1: number, y: number, h: number, t: number, mat: THREE.Material, z = t / 2) => {
      const parts = gap ? [[x0, Math.min(x1, gap[0])], [Math.max(x0, gap[1]), x1]] : [[x0, x1]];
      for (const [a, b] of parts) if (b - a > 0.03) box(g, b - a, h, t, (a + b) / 2, y, z, mat);
    };
    // lapped boards (shitami-ita) up to the head, or a wainscot under white panels; thin battens hold them
    const full = p.character === 'boards' || d === p.wheelSide, top = full ? head : p.skirt, rows = Math.max(2, Math.round((top - base) / 0.21)), rh = (top - base) / rows;
    for (let i = 0; i < rows; i++) {
      run(-L / 2, L / 2, base + rh * (i + 0.5), rh, 0.032, lapped[i % 2]);
      run(-L / 2, L / 2, base + rh * i + 0.018, 0.036, 0.05, seam);
    }
    if (full) for (let j = 0; j < n; j++) { const x = -L / 2 + (j + 0.5) * bw; run(x - 0.022, x + 0.022, (base + top) / 2, top - base, 0.058, batten); }
    if (!full) { run(-L / 2, L / 2, (top + head) / 2, head - top, 0.03, plaster); run(-L / 2, L / 2, top + 0.02, 0.06, 0.07, timber, 0.035); }
    // lattice windows, each in its bay
    for (const w of p.windows) if (w.d === d) {
      box(g, w.w, w.h, 0.02, w.x, w.y + w.h / 2, 0.035, GAP);
      for (let q = 1; q < 6; q++) box(g, 0.042, w.h, 0.04, w.x - w.w / 2 + w.w * q / 6, w.y + w.h / 2, 0.075, latticeMat);
      box(g, w.w, 0.035, 0.03, w.x, w.y + w.h * 0.62, 0.08, latticeMat);
      frameAround(g, w.x, w.y, w.y + w.h, w.w, 0.06, 0.06, timber, 0.08);
      box(g, w.w + 0.26, 0.05, 0.14, w.x, w.y - 0.08, 0.07, timber);
    }
    // the white band under the eaves, between the posts; the posts, head rail, sill and wall beam (as a townhouse's)
    for (let j = 0; j < n; j++) box(g, bw - 0.07, plate - head - 0.1, 0.03, -L / 2 + (j + 0.5) * bw, (head + plate) / 2 - 0.02, 0.024, plaster);
    for (let j = 0; j <= n; j++) {
      const x = -L / 2 + j * bw;
      if (gap && x > gap[0] && x < gap[1]) box(g, 0.075, plate - head, 0.075, x, (plate + head) / 2, 0.035, timber);
      else box(g, 0.075, plate - base, 0.075, x, (plate + base) / 2, 0.035, timber);
    }
    box(g, L, 0.06, 0.07, 0, head + 0.025, 0.04, timber);
    run(-L / 2, L / 2, base + 0.03, 0.07, 0.075, timber);
    box(g, L + 0.08, 0.09, 0.09, 0, plate - 0.11, 0.045, timber);
    // the gable's studs, either side of the king post the roof draws
    if ((d % 2 === 1) === p.ridgeX) for (const e of [-1, 1]) { const x = e * L * 0.25, y1 = plate + p.roof.slope * (L / 2 - Math.abs(x)) - 0.08; box(g, 0.065, y1 - plate, 0.06, x, (y1 + plate) / 2, 0.03, timber); }
    // the axles' way in: a dark slot in a heavy frame
    if (d === p.wheelSide) for (const w of p.wheels) {
      const y = (w.dy + axleOver) / scale, x = w.x / scale - wallMid(p, d);
      box(g, 0.4, 0.4, 0.04, x, y, BASE_OUT + 0.02, GAP);
      for (const e of [-1, 1]) { box(g, 0.09, 0.56, 0.12, x + e * 0.24, y, 0.07, timber); box(g, 0.57, 0.09, 0.12, x, y + e * 0.24, 0.07, timber); }
    }
    if (atDoor) {
      const { x, w, h } = p.door;
      box(g, w + 0.02, h, 0.02, x, base + h / 2, 0.05, GAP);
      for (const e of [-1, 1]) box(g, 0.07, h, 0.1, x + e * (w / 2 + 0.035), base + h / 2, 0.05, timber);
      // the rail its leaves hang from; white plaster from there to the head
      box(g, Math.min(L, 2 * w + 0.2), 0.07, 0.15, x, base + h + 0.04, 0.085, timber);
      if (head - base - h > 0.16) box(g, w, head - base - h - 0.08, 0.04, x, (head + base + h + 0.08) / 2, 0.03, plaster);
      box(g, w + 0.2, 0.05, 0.2, x, base + 0.01, 0.1, STONE_D);
      if (p.hood) {
        skirtRoof(g, x - w / 2 - 0.3, x + w / 2 + 0.3, 0.44, p.hood, 0.38, 0.07, roofM);
        for (const e of [-1, 1]) box(g, 0.06, 0.06, 0.4, x + e * (w / 2 + 0.18), p.hood - 0.19, 0.2, timber);
      }
      const N = p.door.steps, g0 = p.door.ground;
      for (let i = 1; i <= N; i++) {
        const y1 = g0 + (base - g0) * (N + 1 - i) / (N + 1), z0 = BASE_OUT + (i - 1) * STEP_DEEP, foot = g0 - 0.12;
        box(g, w + 0.2 + 0.08 * Math.min(i, 3), y1 - foot, STEP_DEEP, x, (y1 + foot) / 2, z0 + STEP_DEEP / 2, STONE);
      }
    }
  }

  // ---------- the roof: its bargeboards, and the purlins' ends showing under the verges ----------
  const rg = new THREE.Group(), bl = p.ridgeX ? hw : hd, bs = p.ridgeX ? hd : hw, { slope, eave, thick } = p.roof, verge = MILL.verge;
  rg.position.set(cx, 0, cz); if (!p.ridgeX) rg.rotation.y = Math.PI / 2; k.add(rg);
  mainRoof(rg, p.roof, bl, bs, plate, roofM);
  const under = (z: number) => plate + slope * (bs - Math.abs(z)) - thick;
  for (const e of [-1, 1]) {
    for (const s of [-1, 1]) beam(rg, new THREE.Vector3(e * (bl + verge - 0.03), under(bs + eave) - 0.02, s * (bs + eave - 0.02)), new THREE.Vector3(e * (bl + verge - 0.03), under(0) - 0.02, 0), 0.06, 0.17, timber);
    for (const z of [0, -bs * 0.52, bs * 0.52, -bs, bs]) box(rg, verge, 0.11, 0.1, e * (bl + verge / 2 - 0.02), under(z) - 0.07, z, timber);
  }
  mergeStatic(root);

  // ---------- the moving parts ----------
  const live = new THREE.Group(); live.scale.setScalar(scale); root.add(live);
  const doorSide = frame(live, p, p.door.d), leaves: THREE.Group[] = [];
  for (let side = 0; side < 2; side++) {
    // lattice doors (kōshi-do): a kick board, close bars over it
    const leaf = new THREE.Group(), w = p.door.w / 2, h = p.door.h, kick = 0.26, mat = latticeMat;
    for (const s of [-1, 1]) box(leaf, 0.05, h, 0.05, s * (w / 2 - 0.025), base + h / 2, 0.1, mat);
    for (const y of [0.025, kick, h * 0.66, h - 0.025]) box(leaf, w, 0.05, 0.05, 0, base + y, 0.1, mat);
    box(leaf, w - 0.06, kick, 0.03, 0, base + kick / 2, 0.095, board);
    for (let q = 1; q < 5; q++) box(leaf, 0.028, h - kick, 0.03, -w / 2 + w * q / 5, base + (h + kick) / 2, 0.1, mat);
    mergeStatic(leaf); doorSide.add(leaf); leaves.push(leaf);
  }
  const pose = (v: number) => leaves.forEach((l, i) => { const e = v * v * (3 - 2 * v); l.position.x = p.door.x + (i ? 1 : -1) * p.door.w / 2 * (0.5 + e); });
  // the lamplight inside, showing at the windows and the door; the lantern out on its arm
  const inner = new THREE.MeshBasicMaterial({ color: GAP_TONE.clone() }), glow = new THREE.Group(), lamp = new THREE.Group();
  live.add(glow);
  for (const w of p.windows) box(frame(glow, p, w.d), w.w - 0.02, w.h - 0.02, 0.004, w.x, w.y + w.h / 2, 0.048, inner);
  box(frame(glow, p, p.door.d), p.door.w - 0.02, p.door.h - 0.02, 0.004, p.door.x, base + p.door.h / 2, 0.063, inner);
  mergeStatic(glow); glow.visible = lamp.visible = false;
  doorSide.add(lamp);
  const L = p.lantern, hang = L.y + L.h / 2 + L.cap + L.cord;
  box(lamp, 0.05, 0.05, L.z, L.x, hang + 0.02, L.z / 2, timber);
  const swing = hangLantern(lamp, L);
  // the wheels (world units, in their side's frame from the lot's edge)
  const rigs: WheelRig[] = [], lotHalf = p.wheelSide === null ? 0 : (p.wheelSide % 2 ? p.tw : p.td) / 2;
  if (p.wheelSide !== null) {
    const a = p.wheelSide * Math.PI / 2, side = new THREE.Group();
    side.position.set(Math.sin(a) * lotHalf, 0, Math.cos(a) * lotHalf); side.rotation.y = a; root.add(side);
    p.wheels.forEach((w, i) => {
      const r = buildWheel({ x: w.x, dy: w.dy, wall: -MILL_SIDE * scale, feed: p.flume?.wheel === i ? p.flume : null, dry: p.dry, damp: p.damp, seed: i * 7 + Math.round(p.lag * 100) });
      r.flow = w.flow; rigs.push(r); side.add(r.group);
    });
  }
  // the season's things
  const sideOf = (grp: THREE.Group, d: Dir) => { const kk = new THREE.Group(); kk.scale.setScalar(scale); grp.add(kk); return frame(kk, p, d); };
  const year = buildMillSeasons(p, sideOf, makeRng(Math.round(p.lag * 1e6)));
  for (const g of Object.values(year.groups)) { g.visible = false; root.add(g); }
  const flat = new Set<THREE.Object3D>(); glow.traverse((o) => flat.add(o));
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { const plain = flat.has(o) || m.raycast !== THREE.Mesh.prototype.raycast; m.castShadow = m.receiveShadow = !plain; } });

  let winter = false, frozen = false, harvest = false, v = 0, last = NaN;
  pose(0);
  const model: Model = { root, lights: [], box: new THREE.Box3().setFromObject(root), recolor: () => {} };
  const lit = p.windows.map((w) => { const g = frame(new THREE.Group(), p, w.d); return new THREE.Vector3(w.x, w.y + w.h / 2, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), g.rotation.y).add(g.position).multiplyScalar(scale); });
  model.animate = (t) => {
    const dt = Number.isFinite(last) ? Math.min(0.1, Math.max(0, t - last)) : 0; last = t;
    for (const r of rigs) r.update(t, dt, frozen);
    const working = millRuns(p) && rigs.some((r) => r.brisk > WORKING) && !winter;
    const night = U.uNight.value, fair = U.uRain.value < 0.15 && U.uSnow.value < 0.2 && U.uGale.value < 0.5;
    const late = harvest && night < LATE.until + LATE.spread * (1 - p.lag), want = working && fair && (night < 0.12 + 0.2 * (1 - p.lag) || late) ? 1 : 0;
    year.update(fair && !winter && night < 0.4);
    if (v !== want) { v = want > v ? Math.min(want, v + OPEN_RATE * dt) : Math.max(want, v - OPEN_RATE * dt); pose(v); }
    lamp.visible = harvest && v > 0.05 && night > LATE.lamp;
    const warm = lamp.visible ? v * THREE.MathUtils.smoothstep(night, LATE.glow[0], LATE.glow[1]) : 0;
    glow.visible = warm > 0.01;
    if (lamp.visible) {
      inner.color.copy(GAP_TONE).lerp(lanternPaper.color, warm);
      const sway = 0.4 + Math.min(U.uSway.value, 1.4);
      swing.rotation.x = Math.sin(t * 1.4 + p.lag * 9) * 0.06 * sway; swing.rotation.z = Math.sin(t * 1.05 + p.lag * 17) * 0.04 * sway;
    }
    model.lights = warm > 0.4 ? lit : NONE;
    model.doors![0].spill = warm;
  };
  const dg = frame(new THREE.Group(), p, p.door.d), foot = new THREE.Vector3(p.door.x, p.door.ground, BASE_OUT + p.door.steps * STEP_DEEP);
  foot.applyAxisAngle(new THREE.Vector3(0, 1, 0), dg.rotation.y).add(dg.position);
  model.doors = [{ at: foot.multiplyScalar(scale), d: p.door.d, spill: 0 }];
  model.recolor = (s: Season) => {
    winter = s.snow > 0.5; frozen = s.ice > 0.5;
    const name = s.label.toLowerCase();
    harvest = name === 'autumn';
    for (const [key, grp] of Object.entries(year.groups)) grp.visible = key === name;
  };
  root.userData.voice = { brisk: () => Math.min(1, Math.max(0, ...rigs.map((r) => r.brisk))) } satisfies ThingVoice;
  // where the wheels stand (in the model's own frame), and the way along their bank: the world tells them how their water runs
  root.userData.millWheels = p.wheelSide === null ? [] : rigs.map((r, i) => {
    const a = p.wheelSide! * Math.PI / 2, w = p.wheels[i], o = lotHalf + WHEEL.out, at = { x: Math.sin(a) * o + Math.cos(a) * w.x, z: Math.cos(a) * o - Math.sin(a) * w.x };
    return { ...at, ax: Math.cos(a), az: -Math.sin(a), dy: w.dy, dry: p.dry, set: (flow: number) => { r.flow = flow; } };
  });
  return model;
}
const NONE: THREE.Vector3[] = [];
export interface MillWheelSpot { x: number; z: number; ax: number; az: number; dy: number; dry: boolean; set(flow: number): void }

/** A mill of `block`'s size, suited to `site` (where it stands; absent: alone, its wheel on its right). */
export function buildMill(rng: Rng, block?: Block, site?: HouseSite): Model {
  return buildMillFromPlan(planMill(rng, block, site));
}

import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import { U } from '../../render/shared';
import type { Season } from '../../world/seasons';
import { lanternPaper, type Model, type Rng, type ThingVoice } from '../build';
import { mergeInPlace, mergeStatic } from '../mergeStatic';
import { box } from './houseMesh';
import type { Dir } from './plan';
import { beam, fascia, gableWall, karahafuRoof, mainRoof, patch, roofMats, shade, skirtRoof, type RoofMats } from './roof';
import { wallLen } from './kura';
import { chochinRed } from './propsMesh';
import { buildShrineSeasons } from './shrineSeasons';
import { buildCourt, buildFlight, buildLanding } from './shrineCourt';
import { frame } from './kuraMesh';
import { CANOPY_THICK, fall, FRONT_EAVE, HALL, KARA_THICK, LANDING, MINI, ON, planShrine, SWELL, VERMILION, type ShrinePlan } from './shrine';
import type { Block } from './blocks';
import type { HouseSite } from './site';

/**
 * Builds a shrine plan (shrine.ts): the stone base, a white plastered mound under the raised floor, the veranda on its
 * posts with its rail, the bays between the posts (doors, lattices, white panels over boards), the roof brought out
 * over the steps on two posts, and under it the straw rope with its paper streamers, the bell and its cord, the
 * offering box; a hanging lamp at each side. The doors open by day and shut for the night, in rain, snow and gales;
 * streamers, cord and lamps move with the wind; the year is shrineSeasons'.
 */

/** How far a door leaf swings open, and how fast the doors move (share of the way a second). */
const DOOR_OPEN = 1.75, OPEN_RATE = 0.5;
const GAP_TONE = new THREE.Color('#241f1b'), GAP = colMat('#241f1b'), BRASS = colMat('#c09a4a'), STRAW = colMat('#cdb377'), STRAW_D = colMat('#a98d55'), PAPER = colMat('#f4f0e6'), MOUND = colMat('#e6e0d2'), CORD_R = colMat('#b8432f'), CAP = colMat('#2c2624');
// (paler, unshaded a little: they hang in a crown's shade)
const ROPE = colMat('#efdca4'), SHIDE = colMat('#ffffff');
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

function cyl(g: THREE.Object3D, r: number, len: number, x: number, y: number, z: number, mat: THREE.Material, axis: 'x' | 'y' | 'z' = 'y', seg = 8) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2; else if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z); g.add(m); return m;
}

/**
 * The swept gable roof (ridge along X, at z = 0 of its frame): steep at the ridge, easing toward a long front and a
 * short back; the middle of the front carries on down the same curve over the steps.
 */
function sweptRoof(g: THREE.Object3D, p: ShrinePlan, m: RoofMats, timber: THREE.Material) {
  const R = p.roof, hx = p.hw + R.verge, runP = p.hd + p.porch.edge, runF = p.mini ? runP : p.hd + FRONT_EAVE, runB = p.hd + (p.mini ? MINI : HALL).back, wP = p.porch.half + 0.34;
  // (the short back falls straight, so it doesn't stick out behind the gable)
  const base = (z: number) => R.ridge - (z > 0 ? fall(R, z) : -R.a * z);
  const H = (x: number, z: number) => base(z) + R.lift * Math.pow(Math.abs(x) / hx, 6) * Math.pow(Math.min(1, Math.abs(z) / (z > 0 ? runF : runB)), 2);
  const nu = Math.max(8, Math.round(hx * 5)), dy = R.thick + 0.05;
  for (const [sz, run] of [[1, runF], [-1, runB]] as const) {
    patch(g, [[-hx, sz * run], [hx, sz * run], [hx, 0], [-hx, 0]], H, nu, 10, m.top);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= nu; i++) { const x = -hx + 2 * hx * i / nu; pts.push(v3(x, H(x, sz * run), sz * run)); }
    fascia(g, pts, R.thick, m.edge, v3(0, 0, sz));
  }
  for (const sx of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) { const z = -runB + (runB + runF) * i / 24; pts.push(v3(sx * hx, H(hx, z), z)); }
    fascia(g, pts, R.thick, R.mat === 'kawara' ? m.ridge : m.edge, v3(sx, 0, 0));
    // the bargeboards follow the sweep just under the verge
    const n = 6, x = sx * (hx - 0.04);
    for (const [sz, run] of [[1, runF], [-1, runB]] as const) for (let i = 0; i < n; i++) {
      const z0 = sz * run * i / n, z1 = sz * run * (i + 1) / n;
      beam(g, v3(x, H(x, z0) - dy, z0), v3(x, H(x, z1) - dy, z1), 0.06, p.mini ? 0.1 : 0.14, timber);
    }
    gableWall(g, sx * p.hw, p.hd, () => p.plate - 0.02, (z) => base(-Math.abs(z)) - R.thick * 0.6, m.gable, sx);
    box(g, 0.06, 0.08, 2 * p.hd, sx * (p.hw + 0.02), p.plate + 0.02, 0, m.slat);
    box(g, 0.06, R.ridge - p.plate - 0.1, 0.09, sx * (p.hw + 0.02), (p.plate + R.ridge) / 2 - 0.05, 0, m.slat);
    // the pendant (gegyo) under the peak, and the ridge purlin's end
    box(g, 0.04, p.mini ? 0.16 : 0.24, p.mini ? 0.12 : 0.18, sx * (hx - 0.01), R.ridge - R.thick - 0.2, 0, colMat(shade(p.plaster, 0.95)));
    box(g, R.verge, 0.1, 0.1, sx * (p.hw + R.verge / 2), R.ridge - R.thick - 0.07, 0, timber);
    // the canopy's side
    if (runP > runF) {
      const q: THREE.Vector3[] = [];
      for (let i = 0; i <= 6; i++) { const z = runF - 0.1 + (runP - runF + 0.1) * i / 6; q.push(v3(sx * wP, base(z) + 0.015, z)); }
      fascia(g, q, R.thick, m.edge, v3(sx, 0, 0));
      beam(g, v3(sx * (wP - 0.04), base(runF - 0.1) - dy, runF - 0.1), v3(sx * (wP - 0.04), base(runP) - dy, runP - 0.02), 0.06, 0.12, timber);
    }
  }
  if (runP > runF) {
    patch(g, [[-wP, runP], [wP, runP], [wP, runF - 0.25], [-wP, runF - 0.25]], (_x, z) => base(z) + 0.02, 6, 5, m.top);
    fascia(g, [v3(-wP, base(runP) + 0.02, runP), v3(wP, base(runP) + 0.02, runP)], R.thick, m.edge, v3(0, 0, 1));
  }
  ridgeCap(g, p, m, hx);
  return (z: number) => base(z);
}

/** The ridge along X (half length `hx`): a tall tile ridge with end tiles, or a boxed timber one. */
function ridgeCap(g: THREE.Object3D, p: ShrinePlan, m: RoofMats, hx: number) {
  const y = p.roof.ridge, tile = p.roof.mat === 'kawara', h = p.mini ? 0.12 : tile ? 0.24 : 0.18, w = p.mini ? 0.16 : 0.24;
  box(g, 2 * hx + 0.04, h, w, 0, y + h / 2 - 0.05, 0, m.ridge);
  if (tile) {
    box(g, 2 * hx + 0.04, 0.035, w + 0.05, 0, y - 0.035, 0, colMat('#d8d3c6'));
    box(g, 2 * hx + 0.04, 0.03, w + 0.03, 0, y + h * 0.55, 0, colMat('#8e9291'));
    if (!p.chigi) for (const e of [-1, 1]) box(g, 0.14, h + 0.16, w + 0.1, e * hx, y + h / 2 + 0.03, 0, m.ridge);
  } else box(g, 2 * hx + 0.1, 0.05, w + 0.1, 0, y + h - 0.05, 0, colMat(shade(p.timber, p.dedication === 'inari' ? 0.8 : 1.15)));
}

/** Crossed finials at the ridge's ends and logs across it (ridge along X in this frame, from −hx to hx). */
function finials(g: THREE.Object3D, p: ShrinePlan, hx: number, y: number) {
  if (!p.chigi) return;
  const k = p.mini ? 0.6 : 1, wood = colMat(p.dedication === 'inari' ? VERMILION : '#8a7158'), x = hx - 0.16 * k;
  for (const e of [-1, 1]) for (const s of [-1, 1]) {
    const a = v3(e * x, y - 0.1 * k, -s * 0.17 * k), b = v3(e * x, y + 0.74 * k, s * 0.36 * k);
    beam(g, a, b, 0.12 * k, 0.14 * k, wood);
    beam(g, b.clone().lerp(a, 0.16), b, 0.13 * k, 0.15 * k, BRASS);
  }
  const n = p.logs, r = 0.085 * k, span = 2 * x - 0.5 * k;
  for (let i = 0; i < n; i++) {
    const lx = n > 1 ? -span / 2 + span * i / (n - 1) * 1 : 0, yy = y + (p.mini ? 0.12 : 0.2) + r * 0.6;
    cyl(g, r, 0.56 * k, lx * 0.86, yy, 0, wood, 'z');
    for (const e of [-1, 1]) cyl(g, r * 1.05, 0.06 * k, lx * 0.86, yy, e * 0.28 * k, BRASS, 'z');
  }
}

/** Where the paving at the steps' foot ends (z). */
const paveEnd = (p: ShrinePlan) => p.cz + p.hd + Math.max(p.porch.edge, p.steps.foot) + (p.court ? 0.2 : 0.35);
/** The hall's moving parts (ken, its own frame): the doors on their hinges, the light inside, the rope's streamers, the bell's cord, the hanging lamps, winter's thick rope. */
interface Live { root: THREE.Group; doors: THREE.Group[]; glow: THREE.Mesh | null; shide: THREE.Group; cord: THREE.Group; lamps: THREE.Group[]; newRope: THREE.Group }
/** The hall itself, in ken; returns where its hanging lamps burn (ken). What moves goes in `live` (absent: it's all still). */
function buildHall(k: THREE.Object3D, p: ShrinePlan, live?: Live): THREE.Vector3[] {
  const { hw, hd, cx, cz, base, floor, head, plate, veranda: V, porch, steps, mini } = p, mossy = p.damp > 0.55 || p.dedication === 'forest', M = mini ? MINI : HALL;
  const STONE = texMat('stone', mossy ? '#939b80' : '#a7a498'), PAVE = colMat(mossy ? '#8f9580' : '#b3afa2');
  const timber = colMat(p.timber), rail = colMat(p.rail), plaster = colMat(p.plaster), deck = texMat('boards', p.dedication === 'forest' ? '#8d7d69' : '#a98a68'), deckEdge = colMat(p.dedication === 'forest' ? '#6d6050' : '#7c624a');
  // (paler than the deck, to show in the canopy's shade)
  const tread = colMat(p.dedication === 'forest' ? '#b3a48c' : '#cfae84');
  const board = texMat('boards', p.boards), seam = colMat(shade(p.boards, 0.6)), lattice = colMat(p.lattice);
  const roofM = roofMats(p.roof.mat, p.roofTone, p.timber, p.dedication === 'forest' ? p.boards : p.plaster);
  // (a shingle roof's edge: the thick layers of bark under it)
  if (p.roof.mat === 'shingle') roofM.edge = colMat('#6a5140');
  const T = M.post, zFront = cz + hd;

  // ---------- the stone base, down to the lowest ground; the white mound under the floor ----------
  const low = -p.under - 0.05, ax = hw + V + p.apron, back = cz - hd - 0.14, front = zFront + V + p.apron;
  box(k, 2 * ax, base - low, front - back, cx, (base + low) / 2, (front + back) / 2, STONE);
  box(k, 2 * ax + 0.04, 0.05, front - back + 0.04, cx, base - 0.02, (front + back) / 2, PAVE);
  if (!mini) {
    box(k, 2 * hw + 0.16, 0.12, 2 * hd + 0.16, cx, base + 0.06, cz, MOUND);
    box(k, 2 * hw + 0.04, 0.07, 2 * hd + 0.04, cx, base + 0.15, cz, MOUND);
  }
  box(k, 2 * hw - 0.12, floor - base, 2 * hd - 0.12, cx, (floor + base) / 2, cz, GAP);

  // ---------- the veranda: the deck round the front and sides, its posts, its rail ----------
  const vx = hw + V, vz = zFront + V, zb = cz - hd;
  box(k, 2 * vx, 0.07, vz - zb, cx, floor - 0.035, (vz + zb) / 2, deck);
  for (const e of [-1, 1]) box(k, 0.04, 0.09, vz - zb, cx + e * vx, floor - 0.045, (vz + zb) / 2, deckEdge);
  box(k, 2 * vx, 0.09, 0.04, cx, floor - 0.045, vz, deckEdge);
  const under = (x: number, z: number) => box(k, T * 0.75, floor - base, T * 0.75, x, (floor + base) / 2, z, timber);
  const nx = Math.max(2, Math.round(2 * vx / 1.05)), nz = Math.max(1, Math.round((vz - zb) / 1.05));
  for (let i = 0; i <= nx; i++) under(-vx + 0.06 + (2 * vx - 0.12) * i / nx, vz - 0.07);
  for (const e of [-1, 1]) for (let i = 0; i < nz; i++) under(e * (vx - 0.06), zb + 0.06 + (vz - zb - 0.12) * i / nz);
  // the rail: along the sides and the front, open at the steps
  const rh = mini ? 0.2 : 0.36, open = steps.half + 0.08;
  const railRun = (x0: number, z0: number, x1: number, z1: number) => {
    const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 0.62));
    for (const y of [0.1, rh * 0.62, rh]) beam(k, v3(x0, floor + y, z0), v3(x1, floor + y, z1), y === rh ? 0.07 : 0.045, y === rh ? 0.06 : 0.04, rail);
    for (let i = 0; i <= n; i++) box(k, 0.055, rh, 0.055, x0 + (x1 - x0) * i / n, floor + rh / 2, z0 + (z1 - z0) * i / n, rail);
  };
  /** A newel post at the head of the steps, its brass cap. */
  const newel = (x: number, z: number, y0: number, h: number) => { box(k, 0.1, h, 0.1, x, y0 + h / 2, z, rail); if (!mini) box(k, 0.12, 0.1, 0.12, x, y0 + h + 0.04, z, BRASS); };
  for (const e of [-1, 1]) {
    railRun(e * (vx - 0.05), zb + 0.05, e * (vx - 0.05), vz - 0.05);
    railRun(e * (vx - 0.05), vz - 0.05, e * open, vz - 0.05);
    newel(e * open, vz - 0.05, floor, rh + 0.05);
  }

  // ---------- the steps down, between their strings; a landing stone at the foot ----------
  const rise = floor / (steps.n + 1);
  for (let i = 0; i < steps.n; i++) {
    const y = floor - rise * (i + 1), z = vz + steps.deep * (i + 0.5);
    if (mini) box(k, 2 * steps.half + 0.1, y - low, steps.deep + 0.02, cx, (y + low) / 2, z, STONE);
    else { box(k, 2 * steps.half, 0.06, steps.deep + 0.05, cx, y - 0.03, z, tread); box(k, 2 * steps.half, rise, 0.02, cx, y - rise / 2, z - steps.deep / 2 + 0.02, GAP); }
  }
  if (!mini) for (const e of [-1, 1]) {
    const z1 = vz + steps.n * steps.deep, x = e * (steps.half + 0.05);
    beam(k, v3(x, floor - 0.1, vz - 0.02), v3(x, rise * 0.45, z1), 0.08, 0.17, rail);
    beam(k, v3(e * open, floor + rh, vz), v3(e * open, rise + rh * 0.95, z1 - 0.02), 0.06, 0.06, rail);
    newel(e * open, z1 - 0.02, 0, rise + rh);
  }
  const footZ = zFront + steps.foot, paveTo = p.out && !p.court ? p.out.z0 : Math.min(p.fd / 2, paveEnd(p));
  box(k, 2 * porch.half + 0.5, 0.07 - low, paveTo - footZ + 0.1, cx, (0.07 + low) / 2, (paveTo + footZ) / 2 - 0.05, PAVE);

  // ---------- the hall's walls, bay by bay ----------
  box(k, 2 * hw, plate - floor - 0.02, 2 * hd, cx, (plate + floor) / 2, cz, plaster);
  for (const d of [0, 1, 2, 3] as Dir[]) {
    const g = frame(k, p, d), L = wallLen(p, d), n = d % 2 ? p.sideBays : p.bays, bw = L / n, mid = (n - 1) / 2, h = head - floor;
    for (let j = 0; j < n; j++) {
      const x = -L / 2 + (j + 0.5) * bw, w = bw - T;
      if (d === 0 && j === mid) {
        // the doors: two lattice-topped leaves, brass at their meeting, hinged at the bay's posts
        box(g, w, h, 0.02, x, floor + h / 2, 0.012, GAP);
        if (live) {
          live.glow = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.02, h - 0.04), new THREE.MeshBasicMaterial({ color: GAP_TONE.clone() }));
          live.glow.position.set(cx + x, floor + h / 2, zFront + 0.026); live.root.add(live.glow);
        }
        for (const e of [-1, 1]) {
          const lw = w / 2 - 0.02, leaf = new THREE.Group(), lx = -e * w / 4;
          leaf.position.set(cx + x + e * w / 2, 0, zFront); (live ? live.root : k).add(leaf); live?.doors.push(leaf);
          box(leaf, lw, h * 0.42, 0.04, lx, floor + h * 0.21, 0.045, lattice);
          for (const q of [-1, 1]) box(leaf, 0.05, h, 0.06, lx + q * (lw / 2 - 0.025), floor + h / 2, 0.05, lattice);
          for (const y of [0.025, h * 0.42, h - 0.03]) box(leaf, lw, 0.05, 0.06, lx, floor + y, 0.05, lattice);
          const bars = mini ? 2 : 3;
          for (let q = 1; q <= bars; q++) box(leaf, 0.035, h * 0.56, 0.04, lx - lw / 2 + lw * q / (bars + 1), floor + h * 0.71, 0.045, lattice);
          box(leaf, 0.07, 0.07, 0.03, -e * (w / 2 - 0.08), floor + h * 0.45, 0.09, BRASS);
        }
      } else if (d === 0 || (d % 2 === 1 && j === (d === 1 ? 0 : n - 1) && !mini)) {
        // a lattice shutter (shitomi): a close grid on dark, over a board panel
        const y0 = floor + h * 0.3;
        box(g, w, h * 0.3, 0.03, x, floor + h * 0.15, 0.015, board);
        box(g, w, head - y0, 0.02, x, (head + y0) / 2, 0.014, GAP);
        const a = Math.max(3, Math.round(w / 0.17)), b = Math.max(2, Math.round((head - y0) / 0.2));
        for (let q = 1; q < a; q++) box(g, 0.035, head - y0, 0.04, x - w / 2 + w * q / a, (head + y0) / 2, 0.03, lattice);
        for (let q = 1; q < b; q++) box(g, w, 0.035, 0.045, x, y0 + (head - y0) * q / b, 0.03, lattice);
        box(g, w, 0.06, 0.06, x, y0, 0.035, timber);
      } else {
        // white plaster over a low wainscot (all boards, in the forest)
        const y1 = p.dedication === 'forest' ? head : floor + h * 0.34;
        box(g, w, y1 - floor, 0.03, x, (y1 + floor) / 2, 0.015, board);
        for (let y = floor + 0.2; y < y1 - 0.05; y += 0.2) box(g, w, 0.03, 0.045, x, y, 0.018, seam);
        if (y1 < head) box(g, w, 0.05, 0.06, x, y1, 0.03, timber);
      }
      // over the head rail, the white frieze, a strut in its middle
      if (p.dedication === 'forest') box(g, w, plate - head, 0.03, x, (plate + head) / 2, 0.012, plaster);
      box(g, mini ? 0.1 : 0.16, plate - head - 0.1, 0.06, x, (plate + head) / 2, 0.03, timber);
    }
    for (let j = 0; j <= n; j++) box(g, T, plate - base, T, -L / 2 + j * bw, (plate + base) / 2, 0.02, timber);
    box(g, L + 0.1, 0.09, 0.1, 0, floor + 0.04, 0.04, timber);
    box(g, L + 0.1, 0.09, 0.11, 0, head + 0.03, 0.045, timber);
    box(g, L + 0.2, 0.11, 0.12, 0, plate - 0.05, 0.05, timber);
    // brass nail covers where the head rail crosses the front's posts
    if (d === 0 && !mini) for (let j = 0; j <= n; j++) box(g, 0.08, 0.08, 0.03, -L / 2 + j * bw, head + 0.03, 0.11, BRASS);
  }

  // ---------- the roof ----------
  const rg = new THREE.Group(); rg.position.set(cx, 0, cz); k.add(rg);
  /** The canopy's underside over the steps, at z from the front wall (the middle of it). */
  let canopyAt: (z: number) => number;
  if (p.form === 'nagare') {
    const H = sweptRoof(rg, p, roofM, timber);
    finials(rg, p, hw + p.roof.verge, p.roof.ridge);
    canopyAt = (z) => H(hd + z) - p.roof.thick;
  } else if (p.form === 'irimoya') {
    mainRoof(rg, { form: 'irimoya', mat: p.roof.mat, slope: p.roof.slope, eave: p.roof.eave, sori: p.roof.sori, lift: p.roof.lift, thick: p.roof.thick, hip: 0.56, ridgeX: true, slats: true }, hw, hd, plate + ON, roofM);
    const yE = porch.canopy, w = 2 * porch.half + 0.66, g = new THREE.Group(); g.position.set(cx, 0, zFront); k.add(g);
    const kH = karahafuRoof(g, w, porch.edge, yE, SWELL, KARA_THICK, roofM, rail);
    // the white tympanum under the curve, its pendant
    box(g, 0.2, 0.2, 0.05, 0, kH(0) - 0.24, porch.edge + 0.01, colMat(shade(p.plaster, 0.95)));
    box(g, w - 0.9, 0.2, 0.04, 0, yE + 0.12, porch.post, plaster);
    canopyAt = () => yE - 0.04;
  } else {
    const r2 = new THREE.Group(); r2.rotation.y = Math.PI / 2; rg.add(r2);
    const R = p.roof, e = R.eave;
    mainRoof(r2, { form: 'kirizuma', mat: R.mat, slope: R.slope, eave: e, verges: [p.roof.verge, (mini ? MINI : HALL).back], sori: R.sori, lift: 0, thick: R.thick, hip: 0, ridgeX: true, slats: false }, hd, hw, plate + ON, roofM);
    // (turned: the frame's −X end faces the front)
    const peak = (z: number) => plate + ON + R.slope * (hw - Math.abs(z)) - R.thick, x = -(hd + R.verge - 0.03);
    for (const s of [-1, 1]) beam(r2, v3(x, peak(hw + e) - 0.02, s * (hw + e - 0.02)), v3(x, peak(0) - 0.02, 0), 0.07, mini ? 0.1 : 0.16, timber);
    box(r2, 0.05, mini ? 0.18 : 0.28, mini ? 0.14 : 0.2, x - 0.03, peak(0) - 0.2, 0, colMat(shade(p.plaster, 0.95)));
    for (const z of [-hw * 0.5, hw * 0.5]) box(r2, 0.06, R.slope * hw * 0.5 - 0.1, 0.08, -(hd + 0.02), plate + R.slope * hw * 0.25 - 0.05, z, timber);
    finials(r2, p, hd + Math.min(R.verge, (mini ? MINI : HALL).back) - 0.02, R.ridge + ON);
    // the canopy over the steps, across the whole front
    const g = new THREE.Group(); g.position.set(cx, 0, zFront); k.add(g);
    const y0 = plate - 0.02, s = (y0 - porch.canopy) / porch.edge, w = mini ? hw + 0.16 : porch.half + 0.36;
    skirtRoof(g, -w, w, porch.edge, y0, s, CANOPY_THICK, roofM);
    for (const q of [-1, 1]) beam(g, v3(q * (w - 0.03), y0 - CANOPY_THICK, 0), v3(q * (w - 0.03), y0 - s * porch.edge - CANOPY_THICK, porch.edge - 0.02), 0.06, 0.1, timber);
    canopyAt = (z) => y0 - s * z - CANOPY_THICK;
  }

  // ---------- the porch: two posts on stones, the beam between them, struts back to the hall ----------
  const pg = new THREE.Group(); pg.position.set(cx, 0, zFront); k.add(pg);
  const yB = canopyAt(porch.post) - (mini ? 0.12 : 0.1), bh = mini ? 0.08 : 0.13;
  for (const e of [-1, 1]) {
    const x = e * porch.half;
    box(pg, T * 2, 0.16 - low, T * 2, x, (0.16 + low) / 2, porch.post, STONE);
    box(pg, T * 1.15, yB - 0.1, T * 1.15, x, (yB + 0.1) / 2, porch.post, rail);
    beam(pg, v3(x, yB - 0.1, porch.post), v3(x, Math.min(head + 0.1, yB + 0.1), 0), T * 0.7, 0.1, timber);
    box(pg, T * 1.8, 0.07, T * 1.8, x, yB + 0.05, porch.post, timber);
  }
  box(pg, 2 * porch.half + (mini ? 0.3 : 0.5), bh, T * 0.95, 0, yB - bh / 2, porch.post, rail);
  for (const e of [-1, 1]) box(pg, 0.05, bh * 0.8, T, e * (porch.half + (mini ? 0.15 : 0.25)), yB - bh / 2, porch.post, plaster);
  box(pg, mini ? 0.16 : 0.34, 0.1, T, 0, yB + 0.05, porch.post, timber);

  // ---------- the rope, its streamers and tassels; the bell and its cord; the offering box ----------
  const ropeY = yB - bh - 0.03, ropeZ = porch.post + T * 0.7, RH = porch.half - T * 0.4, sag = mini ? 0.06 : 0.12, kk = mini ? 0.7 : 1;
  const at = (u: number) => v3(RH * u, ropeY - sag * (1 - u * u), ropeZ);
  for (let i = 0; i < 10; i++) {
    const a = -1 + i * 0.2, t = (0.1 + 0.12 * (1 - Math.pow(Math.abs(a + 0.1), 1.5))) * kk;
    beam(pg, at(a), at(a + 0.2), t, t, i % 2 ? STRAW : STRAW_D);
  }
  // (the streamers hang from the rope, and swing from it)
  const shide = live?.shide ?? new THREE.Group(); shide.position.set(cx, ropeY - sag, zFront + ropeZ); if (!live) k.add(shide);
  for (const u of mini ? [-0.5, 0.5] : [-0.6, 0, 0.6]) {
    const q = at(u);
    for (let i = 0; i < 3; i++) box(shide, 0.12 * kk, 0.1 * kk, 0.015, q.x + (i % 2 ? 0.05 : -0.05) * kk, q.y - ropeY + sag - 0.14 * kk - i * 0.1 * kk, 0.06, PAPER);
  }
  for (const u of mini ? [] : [-0.3, 0.3]) { const q = at(u); box(shide, 0.07, 0.24, 0.07, q.x, q.y - ropeY + sag - 0.18, 0, STRAW); }
  if (live) {
    // the new year's rope: twice as thick, fresh straw
    live.newRope.position.set(cx, 0, zFront);
    for (let i = 0; i < 10; i++) { const a = -1 + i * 0.2, t = (0.2 + 0.24 * (1 - Math.pow(Math.abs(a + 0.1), 1.5))) * kk; beam(live.newRope, at(a), at(a + 0.2), t, t, i % 2 ? ROPE : STRAW); }
    for (const u of mini ? [0] : [-0.45, 0, 0.45]) { const q = at(u); box(live.newRope, 0.14 * kk, 0.3 * kk, 0.14 * kk, q.x, q.y - 0.24 * kk, q.z, ROPE); }
  }
  if (!mini) {
    // (before the doors, under the canopy)
    const bz = V * 0.55, by = canopyAt(bz) - 0.26;
    cyl(pg, 0.11, 0.18, 0, by, bz, BRASS);
    const cord = live?.cord ?? new THREE.Group(); cord.position.set(cx, by - 0.08, zFront + bz); if (!live) k.add(cord);
    const end = floor + 0.34 - by + 0.08;
    box(cord, 0.06, -end, 0.06, 0, end / 2, 0, PAPER);
    for (let y = floor + 0.4; y < by - 0.14; y += 0.2) box(cord, 0.075, 0.09, 0.075, 0, y - by + 0.08, 0, CORD_R);
    box(pg, 0.6, 0.26, 0.24, 0, floor + 0.13, V - 0.16, colMat(shade(p.boards, 0.92)));
    box(pg, 0.64, 0.04, 0.28, 0, floor + 0.27, V - 0.16, colMat(shade(p.boards, 0.6)));
    for (let q = -2; q <= 2; q++) box(pg, 0.05, 0.03, 0.26, q * 0.12, floor + 0.3, V - 0.16, colMat(p.boards));
  } else box(pg, 0.26, 0.12, 0.12, 0, floor + 0.06, V - 0.07, colMat(shade(p.boards, 0.8)));
  // the hanging lamps, just inside the posts' ends of the beam
  const lamps: THREE.Vector3[] = [];
  if (!mini) for (const e of [-1, 1]) {
    const x = e * (porch.half + 0.21), y = yB - bh - 0.24, l = new THREE.Group();
    l.position.set(cx + x, y + 0.27, zFront + porch.post); (live ? live.root : k).add(l); live?.lamps.push(l);
    box(l, 0.025, 0.14, 0.025, 0, -0.07, 0, CAP);
    box(l, 0.26, 0.05, 0.26, 0, -0.14, 0, CAP);
    box(l, 0.17, 0.2, 0.17, 0, -0.27, 0, lanternPaper);
    box(l, 0.21, 0.04, 0.21, 0, -0.39, 0, CAP);
    for (const a of [-1, 1]) for (const b of [-1, 1]) box(l, 0.03, 0.22, 0.03, a * 0.085, -0.27, b * 0.085, CAP);
    lamps.push(v3(cx + x, y, zFront + porch.post));
  }
  return lamps;
}

/** The sacred tree's rope round its trunk, its streamers and tassels (world units). */
function treeRope(g: THREE.Object3D, t: NonNullable<ShrinePlan['tree']>) {
  const N = 12, r = t.r + 0.05, y = (a: number) => t.y + Math.sin(a * 2) * 0.012, at = (i: number) => { const a = i / N * Math.PI * 2; return v3(t.x + Math.cos(a) * r, y(a), t.z + Math.sin(a) * r); };
  for (let i = 0; i < N; i++) beam(g, at(i), at(i + 1), 0.12, 0.13, i % 2 ? ROPE : STRAW);
  for (let i = 0; i < 6; i++) {
    const a = (i + 0.5) / 6 * Math.PI * 2, x = t.x + Math.cos(a) * (r + 0.05), z = t.z + Math.sin(a) * (r + 0.05), s = new THREE.Group();
    s.position.set(x, t.y - 0.05, z); s.rotation.y = Math.PI / 2 - a; g.add(s);
    if (i % 2) box(s, 0.06, 0.17, 0.06, 0, -0.11, 0.02, ROPE);
    else for (let j = 0; j < 3; j++) box(s, 0.105, 0.085, 0.015, (j % 2 ? 1 : -1) * 0.035, -0.08 - j * 0.08, 0.05, SHIDE);
  }
}

export function buildShrineFromPlan(p: ShrinePlan): Model {
  const root = new THREE.Group(), turn = new THREE.Group(), k = new THREE.Group();
  turn.rotation.y = p.face * Math.PI / 2; root.add(turn);
  k.scale.setScalar(p.scale); turn.add(k);
  const live: Live = { root: new THREE.Group(), doors: [], glow: null, shide: new THREE.Group(), cord: new THREE.Group(), lamps: [], newRope: new THREE.Group() };
  const lamps = buildHall(k, p, live);
  if (p.inner) {
    // (the small shrine stands in the middle of its own lot: moved and grown about its middle)
    const g = new THREE.Group(); g.position.z = p.inner.z; g.scale.setScalar(p.inner.scale); k.add(g);
    buildHall(g, { ...p.inner.plan, under: p.under / p.inner.scale });
  }
  if (p.court) lamps.push(...buildCourt(k, p, p.court));
  if (p.out) {
    const mossy = p.damp > 0.55 || p.dedication === 'forest', way = p.court ? p.court.way + 0.04 : p.steps.half + 0.1;
    const x = p.court?.x ?? 0, low = Math.min(p.out.y1, -p.under), stone = texMat('stone', mossy ? '#939b80' : '#a7a498'), smooth = colMat(mossy ? '#8d957b' : '#a9a69a');
    if (p.out.water) buildLanding(k, p.out, x, way + LANDING.wide, low - 0.7, stone, (mossy ? ['#b3b8a0', '#a6ab92', '#c0c4ae'] : ['#d6d1c2', '#c8c3b4', '#e2ddcf']).map((t) => colMat(t)), smooth, colMat(p.rail), BRASS);
    else buildFlight(k, p.out, x, way, low - 0.1, stone, colMat(mossy ? '#9ca08c' : '#b9b5a8'), smooth);
  }
  if (p.tree) treeRope(turn, p.tree);
  mergeStatic(root);

  // ---------- what moves, and the year ----------
  const moving = new THREE.Group(); moving.rotation.y = p.face * Math.PI / 2; moving.scale.setScalar(p.scale); root.add(moving);
  moving.add(live.root); live.root.add(live.shide, live.cord, live.newRope);
  for (const g of [...live.doors, live.shide, live.cord, ...live.lamps, live.newRope]) mergeInPlace(g);
  live.newRope.visible = false;
  const year = buildShrineSeasons(p);
  for (const g of Object.values(year.groups)) { g.visible = false; moving.add(g); }
  root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = m.receiveShadow = m.material !== lanternPaper && m.material !== chochinRed && m !== live.glow && !m.userData.flame && !(m.material as THREE.MeshBasicMaterial).isMeshBasicMaterial; });
  const flip = p.face ? -1 : 1, out = (v: THREE.Vector3) => v.clone().multiplyScalar(p.scale).multiply(v3(flip, 1, flip));
  const lit = lamps.map(out), festive = [...lit, ...year.festival.map(out)], fired = year.fire ? [...lit, out(year.fire)] : lit, cool = year.summer ? [...lit, out(year.summer)] : lit;
  const model: Model = { root, lights: lit, box: new THREE.Box3().setFromObject(root), recolor: () => {} };
  let name = '', v = 0, last = NaN;
  const pose = (q: number) => live.doors.forEach((d, i) => { const e = q * q * (3 - 2 * q); d.rotation.y = (i ? 1 : -1) * e * DOOR_OPEN; });
  model.recolor = (s: Season) => {
    name = s.label.toLowerCase();
    for (const [key, g] of Object.entries(year.groups)) g.visible = key === name;
    live.newRope.visible = name === 'winter';
    model.lights = name === 'autumn' ? festive : name === 'summer' ? cool : lit;
  };
  root.userData.voice = {
    open: () => v > 0.5, chimes: year.chimes, feast: p.feast.tier,
    // (as the winter fire itself: from dusk, not in the rain)
    fire: year.fire ? { at: out(year.fire), burn: () => (name === 'winter' ? THREE.MathUtils.smoothstep(U.uNight.value, 0.2, 0.75) * (1 - Math.min(1, U.uRain.value * 2)) : 0) } : undefined,
  } satisfies ThingVoice;
  model.animate = (t) => {
    const dt = Number.isFinite(last) ? Math.min(0.1, Math.max(0, t - last)) : 0; last = t;
    const night = U.uNight.value, gale = U.uGale.value, wind = Math.min(U.uSway.value, 1.6);
    // open from morning, shut for the night (at its own hour; late, in festival time), in rain, snowfall and gales
    const fair = U.uRain.value < 0.2 && U.uSnow.value < 0.3 && gale < 0.6, until = (name === 'autumn' ? 0.8 : 0.42) + 0.14 * p.lag, want = fair && night < until ? 1 : 0;
    if (v !== want) { v = want > v ? Math.min(want, v + OPEN_RATE * dt) : Math.max(want, v - OPEN_RATE * dt); pose(v); }
    const warm = v * THREE.MathUtils.smoothstep(night, 0.08, 0.4);
    if (live.glow) { live.glow.visible = v > 0.02; (live.glow.material as THREE.MeshBasicMaterial).color.copy(GAP_TONE).lerp(lanternPaper.color, warm * 0.9); }
    const sway = (k: number, at: number) => (Math.sin(t * 1.5 + at) * 0.6 + Math.sin(t * 3.1 + at * 1.7) * 0.4) * k * (0.25 + 0.75 * wind);
    live.shide.rotation.x = sway(0.14, p.lag * 9) - gale * 0.35;
    live.cord.rotation.z = sway(0.05, p.lag * 5); live.cord.rotation.x = sway(0.04, p.lag * 3);
    live.lamps.forEach((l, i) => { l.rotation.z = sway(0.1, i * 2 + p.lag * 7); l.rotation.x = sway(0.08, i + 1); });
    year.update(t);
    // (the winter fire burns from dusk)
    if (name === 'winter') model.lights = night > 0.35 && U.uRain.value < 0.3 ? fired : lit;
  };
  model.doors = [{ at: out(v3(p.court?.x ?? 0, p.out?.y1 ?? p.court?.level ?? 0, p.court ? p.fd / 2 : Math.min(p.fd / 2, paveEnd(p)))), d: p.face, spill: 0 }];
  return model;
}

/** A shrine of `block`'s size, suited to `site` (where it stands; absent: alone). */
export function buildShrine(rng: Rng, block?: Block, site?: HouseSite): Model {
  return buildShrineFromPlan(planShrine(rng, block, site));
}

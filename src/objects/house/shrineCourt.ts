import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import { makeRng } from '../../render/shared';
import { lanternPaper } from '../build';
import { toriiInto, toriiMats } from '../torii';
import { box } from './houseMesh';
import { beam, mainRoof, roofMats, shade } from './roof';
import { LANDING, VERMILION, type Court, type Flight, type ShrinePlan } from './shrine';

/**
 * Builds a shrine's court (shrine.ts Court), in ken: swept gravel in a stone kerb, the paved way, the gates, stone
 * lanterns, the guardians (lion-dogs, or an Inari shrine's foxes in red bibs), a low stone (or vermilion) fence, the
 * basin and the votive rack. Returns where its lanterns burn (ken).
 */
const PAPER = colMat('#f4f0e6'), BIB = colMat('#b8432f'), FOX = colMat('#e6e1d6'), WATER = colMat('#86b3b4'), BAMBOO = colMat('#a9a05e'), PLAQUE = ['#d9b98a', '#c9a672', '#e2c79c'].map((c) => colMat(c));
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** The court's ground over the shrine's floor base. */
const GROUND = 0.06;

export function buildCourt(k: THREE.Object3D, p: ShrinePlan, c: Court): THREE.Vector3[] {
  const rnd = makeRng(Math.round(p.lag * 1e6) + 5), mossy = p.damp > 0.55 || p.dedication === 'forest', lamps: THREE.Vector3[] = [];
  const STONE = texMat('stone', mossy ? '#939b80' : '#a7a498'), kerb = colMat(mossy ? '#8f9580' : '#a5a195'), gravel = texMat('slab', p.dedication === 'forest' ? '#a39a80' : '#c3b99f');
  const slabs = (mossy ? ['#9ca08c', '#8f957e', '#a8aa97'] : ['#b9b5a8', '#aba79a', '#c4c0b2']).map((t) => colMat(t)), smooth = colMat(mossy ? '#8d957b' : '#a9a69a'), smoothD = colMat(mossy ? '#7b846a' : '#918e83');
  const low = -p.under - 0.05, out = p.out, red = p.dedication === 'inari';
  // the hall's terrace, and the court below it (one ground, where there's no step)
  const up = new THREE.Group(), down = new THREE.Group(); down.position.y = c.level; k.add(up, down);

  // ---------- the ground: gravel in a kerb, the paved ways ----------
  /** Gravel from z0 to z1 (x0..x1) on a level, its stone sides down to the lowest ground. */
  const ground = (g: THREE.Object3D, level: number, z0: number, z1: number, x0 = -c.half, x1 = c.half) => {
    if (z1 - z0 < 0.02) return;
    const foot = low - level, w = x1 - x0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    box(g, w - 0.04, GROUND - foot - 0.01, z1 - z0, cx, (GROUND + foot) / 2 - 0.005, cz, STONE);
    box(g, w - 0.1, 0.02, z1 - z0 - 0.02, cx, GROUND, cz, gravel);
  };
  const kerbZ = (g: THREE.Object3D, x: number, z0: number, z1: number) => { if (z1 - z0 > 0.02) box(g, 0.11, 0.12, z1 - z0, x, GROUND - 0.02, (z0 + z1) / 2, kerb); };
  const kerbX = (g: THREE.Object3D, z: number, x0: number, x1: number) => { if (x1 - x0 > 0.02) box(g, x1 - x0, 0.12, 0.11, (x0 + x1) / 2, GROUND - 0.02, z, kerb); };
  const cut = out && out.z0 < c.z1 ? out.z0 : c.z1, gapX = (out?.water ? c.way + LANDING.wide : c.way) + 0.1;
  if (c.stairs) {
    ground(up, 0, c.z0, c.terrace); kerbZ(up, c.half - 0.055, c.z0, c.terrace); kerbZ(up, -c.half + 0.055, c.z0, c.terrace);
    kerbX(up, c.terrace - 0.055, -c.half, -c.way - 0.1); kerbX(up, c.terrace - 0.055, c.way + 0.1, c.half);
  }
  const dz0 = c.stairs ? c.terrace : c.z0;
  ground(down, c.level, dz0, cut);
  if (cut < c.z1) { ground(down, c.level, cut, c.z1, -c.half, c.x - gapX); ground(down, c.level, cut, c.z1, c.x + gapX, c.half); }
  for (const e of [-1, 1]) kerbZ(down, e * (c.half - 0.055), dz0, c.z1);
  kerbX(down, c.z1 - 0.055, -c.half, c.x - gapX + 0.1); kerbX(down, c.z1 - 0.055, c.x + gapX - 0.1, c.half);
  /** Slabs across the way, two or three to a course, their joints shifting from course to course. */
  const paving = (g: THREE.Object3D, x: number, z0: number, z1: number, half = c.way) => {
    const n = Math.max(1, Math.round((z1 - z0) / 0.46)), dz = (z1 - z0) / n;
    if (z1 - z0 < 0.12) return;
    for (let i = 0; i < n; i++) {
      const z = z0 + dz * (i + 0.5), cuts = p.mini ? [-1, (rnd() - 0.5) * 0.6, 1] : i % 2 ? [-1, -0.3 + (rnd() - 0.5) * 0.2, 0.4, 1] : [-1, -0.05 + (rnd() - 0.5) * 0.3, 1];
      for (let j = 0; j + 1 < cuts.length; j++) box(g, (cuts[j + 1] - cuts[j]) * half - 0.035, 0.05, dz - 0.035, x + (cuts[j] + cuts[j + 1]) / 2 * half, GROUND + 0.02, z, slabs[Math.floor(rnd() * slabs.length)]);
    }
  };
  const foot = p.cz + p.hd + p.steps.foot, way0 = c.stairs ? c.stairs.z1 - 0.06 : foot - 0.2;
  if (c.stairs) paving(up, 0, foot - 0.2, c.stairs.z0);
  if (!c.x) paving(down, 0, way0, cut);
  else {
    paving(down, 0, way0, c.bend - c.way * 0.62);
    paving(down, c.x / 2, c.bend - c.way * 0.62, c.bend + c.way * 0.62, Math.abs(c.x) / 2 + c.way);
    paving(down, c.x, c.bend + c.way * 0.62, cut);
  }
  if (c.stairs) buildFlight(k, c.stairs, 0, c.way + 0.04, low, STONE, slabs[0], smooth);

  // ---------- the gates ----------
  const tm = toriiMats(c.style, mossy), gates = new THREE.Group(); gates.position.x = c.x; down.add(gates);
  c.gates.forEach((g, i) => toriiInto(gates, tm, { half: g.half, h: g.h, r: g.r, z: g.z, foot: low - c.level, plaque: i === 0, rope: i === 0 && c.style !== 'vermilion' }));

  // ---------- the stone lanterns ----------
  for (const L of c.lanterns) {
    const g = new THREE.Group(); g.position.set(L.x, GROUND, L.z); g.scale.setScalar(L.scale); down.add(g);
    box(g, 0.46, 0.12, 0.46, 0, 0.06, 0, smoothD);
    cyl(g, 0.1, 0.13, 0.62, 0, 0.43, 0, smooth);
    box(g, 0.4, 0.1, 0.4, 0, 0.79, 0, smoothD);
    box(g, 0.24, 0.24, 0.24, 0, 0.96, 0, lanternPaper);
    for (const a of [-1, 1]) for (const b of [-1, 1]) box(g, 0.08, 0.26, 0.08, a * 0.11, 0.96, b * 0.11, smooth);
    cyl(g, 0.06, 0.42, 0.22, 0, 1.2, 0, smoothD, 4, Math.PI / 4);
    box(g, 0.1, 0.12, 0.1, 0, 1.36, 0, smooth);
    lamps.push(v3(L.x, c.level + GROUND + 0.96 * L.scale, L.z));
  }

  // ---------- the guardians, each on its pedestal, facing the way in and turned a little to it ----------
  if (c.guardians) for (const e of [-1, 1]) {
    const G = c.guardians, g = new THREE.Group(); g.position.set(e * G.x, G.y + GROUND, G.z); g.scale.setScalar(G.scale); g.rotation.y = -e * 0.45; k.add(g);
    box(g, 0.56, 0.14, 0.64, 0, 0.07, 0, smoothD);
    box(g, 0.46, 0.4, 0.54, 0, 0.32, 0, STONE);
    box(g, 0.54, 0.08, 0.62, 0, 0.55, 0, smoothD);
    const body = new THREE.Group(); body.position.y = 0.59; g.add(body);
    if (red) fox(body); else if (p.dedication === 'benten') snake(body, e); else lionDog(body, smooth, smoothD);
  }

  // ---------- the fence: along the sides and the front, open at the way; along the terrace's edge, open at the stairs ----------
  if (c.fence) {
    const post = red ? colMat(VERMILION) : smooth, rail = red ? colMat(shade(VERMILION, 0.85)) : smoothD, h = c.fence;
    const run = (g: THREE.Object3D, x0: number, z0: number, x1: number, z1: number) => {
      const L = Math.hypot(x1 - x0, z1 - z0), m = Math.max(1, Math.round(L / 0.34));
      if (L < 0.25) return;
      for (let i = 0; i <= m; i++) { const end = i === 0 || i === m; box(g, end ? 0.15 : 0.1, end ? h + 0.1 : h, end ? 0.15 : 0.1, x0 + (x1 - x0) * i / m, GROUND + h / 2, z0 + (z1 - z0) * i / m, post); }
      for (const y of [h * 0.42, h * 0.78]) beam(g, v3(x0, GROUND + y, z0), v3(x1, GROUND + y, z1), 0.06, 0.07, rail);
      beam(g, v3(x0, GROUND + 0.04, z0), v3(x1, GROUND + 0.04, z1), 0.17, 0.1, smoothD);
    };
    const X = c.half - 0.1, gap = Math.max(Math.max(...c.gates.map((g) => g.half)) + 0.3, out?.water ? c.way + LANDING.wide + 0.3 : 0);
    for (const e of [-1, 1]) {
      if (c.stairs) { run(up, e * X, c.z0 + 0.1, e * X, c.terrace - 0.1); run(up, e * X, c.terrace - 0.1, e * (c.way + 0.24), c.terrace - 0.1); run(down, e * X, c.terrace + 0.1, e * X, c.z1 - 0.1); }
      else run(down, e * X, c.z0 + 0.1, e * X, c.z1 - 0.1);
      if (X - e * c.x - gap > 0.25) run(down, e * X, c.z1 - 0.1, c.x + e * gap, c.z1 - 0.1);
    }
  }

  // ---------- the basin: a stone trough, its ladles; a roof on four posts over it on a wide lot ----------
  const wood = colMat(p.timber);
  if (c.basin) {
    const g = new THREE.Group(); g.position.set(c.basin.x, GROUND, c.basin.z); down.add(g);
    const w = c.basin.roofed ? 0.86 : 0.66, d = c.basin.roofed ? 0.46 : 0.42;
    if (c.basin.roofed) {
      box(g, 1.62, 0.07, 1.34, 0, 0.02, 0, kerb);
      for (const a of [-1, 1]) for (const b of [-1, 1]) { box(g, 0.1, 1.62, 0.1, a * 0.6, 0.81, b * 0.46, wood); box(g, 0.19, 0.12, 0.19, a * 0.6, 0.06, b * 0.46, smoothD); }
      for (const b of [-1, 1]) box(g, 1.4, 0.1, 0.08, 0, 1.5, b * 0.46, wood);
      for (const a of [-1, 1]) box(g, 0.08, 0.1, 1.05, a * 0.6, 1.58, 0, wood);
      const rm = roofMats(p.roof.mat, p.roofTone, p.timber, p.plaster);
      if (p.roof.mat === 'shingle') rm.edge = colMat('#6a5140');
      mainRoof(g, { form: 'kirizuma', mat: p.roof.mat, slope: 0.56, eave: 0.22, sori: 0.1, lift: 0.04, thick: 0.08, hip: 0, ridgeX: true, slats: false }, 0.62, 0.5, 1.64, rm);
    }
    box(g, w, 0.46, d, 0, 0.25, 0, STONE);
    box(g, w - 0.14, 0.02, d - 0.14, 0, 0.485, 0, WATER);
    for (const e of [-1, 1]) box(g, 0.07, 0.04, d, e * (w / 2 - 0.035), 0.49, 0, smooth);
    // the ladles laid across it on a bamboo rest
    box(g, w, 0.035, 0.035, 0, 0.53, d * 0.22, BAMBOO);
    for (const x of [-0.2, 0.02, 0.22]) { box(g, 0.025, 0.025, d * 0.9, x, 0.555, 0.04, BAMBOO); box(g, 0.085, 0.08, 0.085, x, 0.54, -d * 0.34, BAMBOO); }
  }

  // ---------- the votive rack, its plaques in rows under a little roof ----------
  if (c.rack) {
    const g = new THREE.Group(); g.position.set(c.rack.x, GROUND, c.rack.z); down.add(g);
    const W = 1.36, d = 0.12;
    for (const e of [-1, 1]) { box(g, 0.1, 1.2, 0.1, e * W / 2, 0.6, 0, wood); box(g, 0.14, 0.1, 0.5, e * W / 2, 0.05, 0, wood); }
    for (const y of [0.42, 0.78, 1.12]) box(g, W, 0.06, 0.06, 0, y, 0, wood);
    for (const y of [0.4, 0.76]) for (let i = 0; i < 6; i++) if (rnd() < 0.88) for (const s of [-1, 1]) {
      const b = box(g, 0.16, 0.19, 0.03, -W / 2 + 0.17 + i * 0.205 + (rnd() - 0.5) * 0.03, y - 0.05, s * d * 0.6, PLAQUE[Math.floor(rnd() * 3)]);
      b.rotation.z = (rnd() - 0.5) * 0.16;
    }
    for (const s of [-1, 1]) { const r = box(g, W + 0.36, 0.06, 0.36, 0, 1.28, s * 0.15, texMat('boards', p.boards)); r.rotation.x = s * 0.5; }
    box(g, W + 0.4, 0.07, 0.1, 0, 1.37, 0, wood);
  }
  return lamps;
}

/** A landing on water: broad pale treads, a dark line under each edge, cheek stones and a pair of posts at its corners. */
export function buildLanding(k: THREE.Object3D, f: Flight, x: number, half: number, low: number, stone: THREE.Material, treads: THREE.Material[], cheek: THREE.Material, post: THREE.Material, cap: THREE.Material) {
  const last = 0.16, d = (f.z1 - f.z0 - last) / f.n, rise = (f.y0 - f.y1) / Math.max(1, f.n - 1);
  for (let i = 0; i < f.n; i++) {
    const y = f.y0 + 0.05 - rise * i, w = half + 0.1 * i, dz = d + (i === f.n - 1 ? last : 0), z = f.z0 + d * i + dz / 2;
    box(k, 2 * w, y - low - 0.05, dz, x, (y + low - 0.05) / 2, z, stone);
    // (slabs across it, each course its own tone, the riser under its edge in shadow)
    const n = 4 + i % 2;
    for (let j = 0; j < n; j++) box(k, 2 * w / n - 0.04, 0.07, dz - 0.07, x - w + 2 * w * (j + 0.5) / n, y - 0.015, z - 0.015, treads[(i + j) % treads.length]);
    box(k, 2 * w, 0.06, 0.04, x, y - 0.03, z + dz / 2 - 0.01, LINE);
  }
  for (const e of [-1, 1]) {
    for (const [z, y, h] of [[f.z0 + 0.1, f.y0, 0.42], [f.z1 - 0.12, f.y1, 0.6]] as const) {
      const X = x + e * (half + (z > f.z0 + 0.5 ? 0.1 * f.n : 0.14));
      box(k, 0.26, 0.2, 0.26, X, y + 0.05, z, cheek); box(k, 0.15, h + 0.4, 0.15, X, y + h / 2 - 0.1, z, post); box(k, 0.2, 0.09, 0.2, X, y + h + 0.1, z, cap);
    }
  }
}
const LINE = colMat('#4d4f4c');
/** Stone stairs `half` wide either side of x, each tread down to `low`, a sloping string at each side. */
export function buildFlight(k: THREE.Object3D, f: Flight, x: number, half: number, low: number, stone: THREE.Material, tread: THREE.Material, string: THREE.Material) {
  const d = (f.z1 - f.z0) / f.n, rise = (f.y0 - f.y1) / f.n;
  for (let i = 0; i < f.n; i++) {
    // (the first tread a step below the top: the ground there is the top)
    const y = f.y0 - rise * (i + 1) + 0.06, z = f.z0 + d * (i + 0.5);
    box(k, 2 * half, y - low, d, x, (y + low) / 2, z, stone);
    box(k, 2 * half, 0.05, d + 0.03, x, y, z + 0.015, tread);
  }
  for (const e of [-1, 1]) {
    const X = x + e * (half + 0.08);
    beam(k, v3(X, f.y0 + 0.04, f.z0 - 0.05), v3(X, f.y1 + 0.08, f.z1), 0.16, 0.2, string);
    const n = Math.max(2, Math.round((f.z1 - f.z0) / 0.2));
    for (let i = 0; i < n; i++) { const t = (i + 0.5) / n, y = f.y0 + (f.y1 - f.y0) * t; box(k, 0.15, y - low, (f.z1 - f.z0) / n, X, (y + low) / 2, f.z0 + (f.z1 - f.z0) * t, stone); }
  }
}
function cyl(g: THREE.Object3D, r0: number, r1: number, len: number, x: number, y: number, z: number, mat: THREE.Material, seg = 8, rot = 0) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, len, seg), mat); m.position.set(x, y, z); m.rotation.y = rot; g.add(m); return m;
}
/** A seated lion-dog (komainu), facing +z. */
function lionDog(g: THREE.Object3D, a: THREE.Material, b: THREE.Material) {
  const tilt = (m: THREE.Mesh, x: number) => { m.rotation.x = x; return m; };
  tilt(box(g, 0.26, 0.42, 0.24, 0, 0.23, 0.02, a), -0.3);
  box(g, 0.34, 0.22, 0.28, 0, 0.11, -0.12, a);
  for (const e of [-1, 1]) { box(g, 0.1, 0.32, 0.1, e * 0.09, 0.16, 0.17, a); box(g, 0.1, 0.08, 0.16, e * 0.1, 0.04, 0.2, b); }
  // the head in its mane, the muzzle, the ears; the tail up behind
  box(g, 0.36, 0.3, 0.26, 0, 0.5, 0.06, b);
  box(g, 0.26, 0.24, 0.2, 0, 0.52, 0.16, a);
  box(g, 0.18, 0.12, 0.1, 0, 0.46, 0.28, a);
  for (const e of [-1, 1]) box(g, 0.08, 0.1, 0.06, e * 0.14, 0.67, 0.08, a);
  tilt(box(g, 0.2, 0.36, 0.1, 0, 0.34, -0.26, b), 0.2);
}
/** A seated fox, its tail up behind it and a red bib. */
function fox(g: THREE.Object3D) {
  const t = box(g, 0.18, 0.4, 0.18, 0, 0.24, 0.03, FOX); t.rotation.x = -0.25;
  box(g, 0.24, 0.18, 0.26, 0, 0.09, -0.08, FOX);
  for (const e of [-1, 1]) box(g, 0.07, 0.3, 0.07, e * 0.06, 0.15, 0.15, FOX);
  box(g, 0.2, 0.17, 0.18, 0, 0.53, 0.1, FOX);
  box(g, 0.1, 0.09, 0.14, 0, 0.49, 0.23, FOX);
  for (const e of [-1, 1]) box(g, 0.06, 0.16, 0.04, e * 0.075, 0.67, 0.08, FOX);
  box(g, 0.24, 0.13, 0.12, 0, 0.39, 0.12, BIB);
  const tail = box(g, 0.12, 0.5, 0.12, 0, 0.36, -0.24, FOX); tail.rotation.x = -0.15;
  box(g, 0.09, 0.14, 0.09, 0, 0.64, -0.27, PAPER);
}
/** A white snake (Benten's), coiled, its head raised. */
function snake(g: THREE.Object3D, e: number) {
  for (const [r, y] of [[0.24, 0.07], [0.19, 0.18], [0.13, 0.28]]) cyl(g, r, r * 1.06, 0.12, 0, y, 0, FOX, 9);
  const neck = box(g, 0.11, 0.4, 0.11, e * -0.03, 0.46, 0.04, FOX); neck.rotation.x = 0.25;
  box(g, 0.15, 0.12, 0.24, e * -0.03, 0.66, 0.16, FOX);
  box(g, 0.05, 0.03, 0.12, e * -0.03, 0.64, 0.32, BIB);
}

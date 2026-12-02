import * as THREE from 'three';
import { boxGeo, colMat, texMat } from '../../render/textures';
import { makeRng, U } from '../../render/shared';
import type { Season } from '../../world/seasons';
import { lanternPaper, type Model, type Rng } from '../build';
import { mergeStatic } from '../mergeStatic';
import { box } from './houseMesh';
import { chochinRed } from './propsMesh';
import type { Dir } from './plan';
import { mainRoof, roofMats, shade, skirtRoof, type RoofMats } from './roof';
import { buildSeasons } from './kuraSeasons';
import { BASE_OUT, DOOR_OPEN, DOOR_SURROUND, GANGI_DEEP, GANGI_DOWN, GANGI_RISE, HOOD_SLOPE, HOOD_THICK, LEAF_T, LEAF_Z, planKura, STEP_DEEP, wallLen, WIN_FRAME, winReach, type KuraPlan, type KuraWindow } from './kura';
import type { Block } from './blocks';
import type { HouseSite } from './site';

/**
 * Builds a kura plan (kura.ts): the stone base, the plastered body and its skirt, the band under the eaves, the dark
 * gap and the floating tile roof over it, the door in its stepped surround under a hood, the windows, the crest in
 * each gable. Built in ken, shrunk to its tiles.
 *
 * Its door leaves and window shutters are hinged and move: open on a fine day, the dark doorway and its lattice
 * inner door (amido) showing behind the leaves swung back against the surround; shut at night, in rain, snow or a
 * gale, and all winter. Each kura opens at its own hour of the morning; now and then one stays shut all day.
 *
 * At harvest a kura in use works on into the dusk: a paper lantern hangs lit under its hood, the doorway glows warm
 * behind the lattice and the bales, and its light falls on the steps; it shuts, and the lantern comes in, as night
 * comes on.
 */

const AMIDO = colMat('#6b5437');
/** How fast the kura opens or shuts (share of the way a second). */
const OPEN_RATE = 0.45;
/**
 * The night (U.uNight) a harvest kura works on to (plus up to `spread`, by its own hour), and from which its lantern
 * is hung out; the doorway warms over `glow` (as the paper lamps light, main.ts).
 */
const LATE = { until: 0.62, spread: 0.1, lamp: 0.14, glow: [0.2, 0.75] as const };
const LACQUER = colMat('#2c2624');
/** A hinged leaf, in a side's frame: its hinge at (x, z), from y0 up h, reaching `w` along the wall (+x or −x by `sx`), `t` thick. */
interface Leaf { d: Dir; x: number; z: number; y0: number; h: number; w: number; t: number; sx: 1 | -1; open: number; kind: 'door' | 'shutter' }
const GAP_TONE = new THREE.Color('#2a2622'), GAP = colMat('#2a2622'), BAR = colMat('#2b2725'), TIMBER = colMat('#3a2c24'), IRON = colMat('#3a3634'), MUD = colMat('#a68d6a');
const STONE = texMat('stone', '#a29f94'), STONE_D = colMat('#8d8b80');

interface KMats { plaster: THREE.Material; leaf: THREE.Material; edge: THREE.Material; skirt: THREE.Material; joint: THREE.Material; ink: THREE.Material; roof: RoofMats }
function mats(p: KuraPlan): KMats {
  const plaster = colMat(p.plaster);
  return {
    plaster, leaf: colMat(p.leaf), edge: colMat(shade(p.leaf, 0.82)), skirt: p.character === 'farm' ? texMat('boards', p.skirtTone) : colMat(p.skirtTone),
    joint: colMat(p.joint), ink: colMat(p.ink),
    // (the gable's tie beams in the plaster's colour: on a kura they are plaster mouldings, not timber)
    roof: roofMats('kawara', p.roofTone, shade(p.plaster, p.character === 'black' ? 1.15 : 0.9), p.plaster),
  };
}

/** A side's frame: origin at the middle of its wall line on the ground, x along it (left to right from outside), z outward. */
export function frame(k: THREE.Object3D, p: Pick<KuraPlan, 'cx' | 'cz' | 'hw' | 'hd'>, d: Dir) {
  const g = new THREE.Group();
  const [x, z] = d === 0 ? [p.cx, p.cz + p.hd] : d === 1 ? [p.cx + p.hw, p.cz] : d === 2 ? [p.cx, p.cz - p.hd] : [p.cx - p.hw, p.cz];
  g.position.set(x, 0, z); g.rotation.y = d * Math.PI / 2; k.add(g);
  return g;
}

/** A thin strip from (x0, y0) to (x1, y1) on a wall, `w` wide, standing `t` proud at z. */
function strip(g: THREE.Object3D, x0: number, y0: number, x1: number, y1: number, w: number, t: number, z: number, mat: THREE.Material) {
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 0.02) return;
  const m = new THREE.Mesh(boxGeo(len + w * 0.7, w, t), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, z); m.rotation.z = Math.atan2(y1 - y0, x1 - x0); g.add(m);
}

/**
 * Namako: square grey tiles set diagonally, the raised white joints between them a diamond lattice, across
 * x0..x1 and y0..y1 (the tiled ledge over it is drawn with the wall).
 */
function namako(g: THREE.Object3D, x0: number, x1: number, y0: number, y1: number, m: KMats) {
  box(g, x1 - x0, y1 - y0, 0.04, (x0 + x1) / 2, (y0 + y1) / 2, 0.02, m.skirt);
  const a = 0.3, z = 0.045;
  // joints along x = y + c (rising) and x = −y + c (falling), clipped to the panel
  for (let c = x0 - (y1 - y0); c <= x1 + (y1 - y0); c += a) {
    const r0 = Math.max(y0, x0 - c), r1 = Math.min(y1, x1 - c);
    if (r1 - r0 > 0.03) strip(g, r0 + c, r0, r1 + c, r1, 0.045, 0.02, z, m.joint);
    const f0 = Math.max(y0, c - x1), f1 = Math.min(y1, c - x0);
    if (f1 - f0 > 0.03) strip(g, c - f0, f0, c - f1, f1, 0.045, 0.02, z, m.joint);
  }
  // a joint along the foot
  box(g, x1 - x0, 0.04, 0.05, (x0 + x1) / 2, y0 + 0.02, 0.03, m.joint);
}

/** Weathered cedar boards hung over the plaster (saya-ita): battens holding them, a rail across the middle and the foot. */
function boards(g: THREE.Object3D, x0: number, x1: number, y0: number, y1: number, m: KMats) {
  box(g, x1 - x0, y1 - y0, 0.04, (x0 + x1) / 2, (y0 + y1) / 2, 0.02, m.skirt);
  const n = Math.max(2, Math.round((x1 - x0) / 0.42));
  for (let i = 1; i < n; i++) box(g, 0.045, y1 - y0, 0.03, x0 + (x1 - x0) * i / n, (y0 + y1) / 2, 0.05, TIMBER);
  for (const y of [y0 + 0.05, (y0 + y1) / 2]) box(g, x1 - x0 + 0.02, 0.05, 0.05, (x0 + x1) / 2, y, 0.05, TIMBER);
}

/**
 * The tiled ledge (mizukiri) that throws the rain off the wall over the skirt, along x0..x1 at y, a small run of
 * tile standing out from the wall.
 */
function ledge(g: THREE.Object3D, x0: number, x1: number, y: number, m: KMats) {
  skirtRoof(g, x0, x1, 0.13, y, 0.45, 0.045, m.roof);
}

/** A row of iron hooks along a wall at y (for the boards and ladders hung on a kura), clear of the windows on it. */
function hooks(g: THREE.Object3D, L: number, y: number, windows: KuraWindow[]) {
  const n = Math.max(2, Math.round(L / 0.5));
  for (let i = 0; i <= n; i++) {
    const x = -L / 2 + 0.15 + (L - 0.3) * i / n;
    if (windows.some((w) => Math.abs(x - w.x) < winReach(w.w) + 0.06)) continue;
    box(g, 0.035, 0.035, 0.09, x, y, 0.045, IRON);
    box(g, 0.035, 0.06, 0.03, x, y + 0.03, 0.08, IRON);
  }
}

/**
 * The door (at its place along its side, in a group set there): a stepped surround standing out from the wall, the
 * two thick leaves shut in it, the hood over it, stone steps down to the ground.
 */
function door(side: THREE.Object3D, p: KuraPlan, m: KMats, leaves: Leaf[]) {
  const g = new THREE.Group(); g.position.x = p.door.x; side.add(g);
  const { w, h, hood } = p.door, y0 = p.base, s = DOOR_SURROUND;
  box(g, w + 2 * s, h + s, 0.06, 0, y0 + (h + s) / 2, 0.03, m.plaster);
  box(g, w + s, h + s / 2, 0.11, 0, y0 + (h + s / 2) / 2, 0.055, m.plaster);
  // behind the leaves: the dark doorway, and the lattice inner door (amido) across it
  box(g, w, h, 0.02, 0, y0 + h / 2, 0.112, GAP);
  for (let i = 1; i <= 4; i++) box(g, 0.035, h, 0.02, -w / 2 + w * i / 5, y0 + h / 2, 0.122, AMIDO);
  for (const y of [0.3, 0.7]) box(g, w, 0.035, 0.02, 0, y0 + h * y, 0.122, AMIDO);
  box(g, w, 0.05, 0.03, 0, y0 + h - 0.025, 0.12, AMIDO);
  // the two thick leaves, hinged at the opening's sides (built with the moving parts)
  for (const sx of [-1, 1] as const) leaves.push({ d: p.door.d, x: p.door.x + sx * w / 2, z: LEAF_Z, y0, h, w: w / 2 - 0.005, t: LEAF_T, sx: (-sx) as 1 | -1, open: DOOR_OPEN, kind: 'door' });
  // a sill of stone under it
  box(g, w + 2 * s, 0.05, 0.16, 0, y0 + 0.025, 0.08, STONE_D);
  // the hood, on two plaster brackets
  skirtRoof(g, -hood.w / 2, hood.w / 2, hood.out, hood.y, HOOD_SLOPE, HOOD_THICK, m.roof);
  for (const sx of [-1, 1]) box(g, 0.08, 0.16, hood.out * 0.55, sx * (hood.w / 2 - 0.12), hood.y - 0.1, hood.out * 0.27, m.plaster);
  // stone steps up from the ground, the lowest farthest out, each down into the ground under it
  const n = p.door.steps, g0 = p.door.ground;
  for (let i = 1; i <= n; i++) {
    const top = g0 + (p.base - g0) * (n + 1 - i) / (n + 1), z0 = BASE_OUT + (i - 1) * STEP_DEEP, foot = g0 - 0.12;
    box(g, w + 0.3 + 0.08 * Math.min(i, 3), top - foot, STEP_DEEP, 0, (top + foot) / 2, z0 + STEP_DEEP / 2, STONE);
  }
}

/** The harvest lantern (a red chōchin, lit at night as the paper lamps are: main.ts), hung by its cord at its place in a door side's frame; returns what swings. */
export function hangLantern(g: THREE.Object3D, L: NonNullable<KuraPlan['lantern']>) {
  const swing = new THREE.Group(), { r, h, cap } = L;
  swing.position.set(L.x, L.y + h / 2 + cap + L.cord, L.z); g.add(swing);
  box(swing, 0.025, L.cord, 0.025, 0, -L.cord / 2, 0, LACQUER);
  const top = -L.cord - cap / 2, mid = top - cap / 2 - h / 2;
  for (const y of [top, mid - h / 2 - cap / 2]) {
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.56, r * 0.56, cap, 8), LACQUER); c.position.y = y; swing.add(c);
  }
  const belly = [[0.5, -0.5], [0.85, -0.38], [1, -0.16], [1, 0.16], [0.85, 0.38], [0.5, 0.5]];
  const body = new THREE.Mesh(new THREE.LatheGeometry(belly.map(([a, b]) => new THREE.Vector2(a * r, b * h)), 10), chochinRed);
  body.position.y = mid; swing.add(body);
  // the family's mark in ink, on the face toward the street
  box(swing, r * 0.32, h * 0.42, 0.02, 0, mid, r * 0.97, LACQUER);
  return swing;
}

/**
 * Gangi: a stone landing from the wall out to the bank's edge, a step down from the sill, then stone steps down the
 * bank into the water a side stands on (the last under it).
 */
function landing(side: THREE.Object3D, p: KuraPlan) {
  const l = p.landing!, foot = -GANGI_DOWN - 0.12;
  box(side, l.w + 0.1, 0.1, l.from - BASE_OUT, l.x, 0.03, (BASE_OUT + l.from) / 2, STONE_D);
  for (let i = 1; i <= l.steps; i++) {
    const top = -(i - 1) * GANGI_RISE - 0.02, z0 = l.from + (i - 1) * GANGI_DEEP;
    box(side, l.w, top - foot, GANGI_DEEP, l.x, (top + foot) / 2, z0 + GANGI_DEEP / 2, i % 2 ? STONE : STONE_D);
  }
}

/** A window: its frame, the dark opening and the bars in it, the two thick shutters swung open flat, a small hood over it. */
function windowAt(g: THREE.Object3D, wi: KuraWindow, m: KMats, leaves: Leaf[]) {
  const { x, y, w, h } = wi, f = WIN_FRAME;
  box(g, w + 2 * f, h + 2 * f, 0.06, x, y + h / 2, 0.03, m.plaster);
  box(g, w, h, 0.02, x, y + h / 2, 0.062, GAP);
  for (let i = 1; i <= 3; i++) box(g, 0.025, h, 0.03, x - w / 2 + w * i / 4, y + h / 2, 0.07, BAR);
  // the two thick shutters, hinged at the frame's sides: shut, they meet over the opening; open, they lie flat beside it
  for (const sx of [-1, 1] as const) leaves.push({ d: wi.d, x: x + sx * (w / 2 + f), z: 0.1, y0: y - 0.02, h: h + 0.04, w: w / 2 + f, t: 0.07, sx: (-sx) as 1 | -1, open: Math.PI, kind: 'shutter' });
  skirtRoof(g, x - w / 2 - f - 0.1, x + w / 2 + f + 0.1, 0.17, y + h + f + 0.1, 0.5, 0.05, m.roof);
}

/** The crest in a gable, at (0, y) in its side's frame: a family's mon, or a merchant's mark. */
function crest(g: THREE.Object3D, p: KuraPlan, m: KMats) {
  const { kind, y, r } = p.crest, z = 0.05, t = r * 0.16;
  const ring = (rr: number) => { const o = new THREE.Mesh(new THREE.TorusGeometry(rr, t / 2, 4, 24), m.ink); o.position.set(0, y, z); g.add(o); };
  const disc = (rr: number, mat: THREE.Material, dz = 0) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, 0.02, 20), mat); o.rotation.x = Math.PI / 2; o.position.set(0, y, z + dz); g.add(o); };
  if (kind === 'maru') { ring(r); disc(r * 0.42, m.ink); }
  if (kind === 'nibiki') { ring(r); for (const dy of [-0.3, 0.3]) box(g, r * 1.5, t * 1.4, 0.03, 0, y + dy * r, z, m.ink); }
  if (kind === 'hishi') {
    // a lozenge: a dark diamond with the plaster showing through a smaller one inside it
    const a = new THREE.Mesh(boxGeo(r * 1.35, r * 1.35, 0.02), m.ink); a.rotation.z = Math.PI / 4; a.position.set(0, y, z); g.add(a);
    const b = new THREE.Mesh(boxGeo(r * 0.85, r * 0.85, 0.02), m.plaster); b.rotation.z = Math.PI / 4; b.position.set(0, y, z + 0.015); g.add(b);
    const c = new THREE.Mesh(boxGeo(r * 0.38, r * 0.38, 0.02), m.ink); c.rotation.z = Math.PI / 4; c.position.set(0, y, z + 0.025); g.add(c);
  }
  if (kind === 'yama') {
    // a merchant's mark: a peak (yama) over a bar
    for (const sx of [-1, 1]) strip(g, 0, y + r * 0.55, sx * r, y - r * 0.05, t * 1.5, 0.03, z, m.ink);
    box(g, r * 1.4, t * 1.5, 0.03, 0, y - r * 0.5, z, m.ink);
  }
}

export function buildKuraFromPlan(p: KuraPlan): Model {
  const root = new THREE.Group(), k = new THREE.Group(), m = mats(p);
  k.scale.setScalar(p.scale); root.add(k);
  const { cx, hw, hd, cz, base, band } = p, leaves: Leaf[] = [];
  // the stone base (down to the lowest ground under it: built up on a slope; no step out at a party wall), then the
  // body up to the top of the band
  const out = p.party.map((v) => (v ? 0 : BASE_OUT)), low = -p.under - 0.05;
  box(k, 2 * hw + out[1] + out[3], base - low, 2 * hd + out[0] + out[2], cx + (out[1] - out[3]) / 2, (base + low) / 2, cz + (out[0] - out[2]) / 2, STONE);
  box(k, 2 * hw, band.y1 - base, 2 * hd, cx, (band.y1 + base) / 2, cz, m.plaster);
  // the band under the eaves, stepped (a black kura's heavier, three steps)
  box(k, 2 * (hw + band.out), band.y1 - band.y0, 2 * (hd + band.out), cx, (band.y0 + band.y1) / 2, cz, m.plaster);
  if (band.step) box(k, 2 * (hw + band.out * 0.5), 0.1, 2 * (hd + band.out * 0.5), cx, band.y0 - 0.05, cz, m.plaster);
  if (band.step && p.character === 'black') box(k, 2 * (hw + band.out * 0.25), 0.08, 2 * (hd + band.out * 0.25), cx, band.y0 - 0.14, cz, m.plaster);
  // the dark gap the floating roof rests over along the eaves, with the stubs it sits on; at the gable ends the
  // plastered gable is the body's own, so the wall runs on up into it
  box(k, 2 * hw - 0.08, p.plate - band.y1 + 0.02, 2 * hd - 0.08, cx, (band.y1 + p.plate) / 2, cz, GAP);
  for (const d of [0, 1, 2, 3] as Dir[]) {
    const g = frame(k, p, d), L = wallLen(p, d), n = Math.max(2, Math.round(L / 0.75));
    if (d % 2 === 0) box(g, L, p.plate - band.y1 + 0.02, 0.08, 0, (band.y1 + p.plate) / 2, -0.04, m.plaster);
    else for (let i = 0; i <= n; i++) box(g, 0.1, p.plate - band.y1, 0.12, -L / 2 + 0.06 + (L - 0.12) * i / n, (band.y1 + p.plate) / 2, -0.06, m.plaster);
    if (d % 2 === 0 && !p.party[d]) crest(g, p, m);
    // a party wall: plain plaster in the gap between two kura
    if (p.party[d]) continue;
    // the skirt, round the corners (each side's runs past its ends to meet the next, but not into a party wall's gap)
    const x0 = -L / 2 - (p.party[(d + 3) % 4] ? 0 : 0.04), x1 = L / 2 + (p.party[(d + 1) % 4] ? 0 : 0.04);
    if (p.character === 'namako') namako(g, x0, x1, base, p.skirt, m);
    else if (p.character === 'farm') boards(g, x0, x1, base, p.skirt, m);
    else box(g, x1 - x0, p.skirt - base, 0.05, (x0 + x1) / 2, (base + p.skirt) / 2, 0.025, m.plaster);
    // the tiled ledge over the skirt (broken by the door's surround), the hooks under the band (clear of the door's hood)
    const ly = p.skirt + 0.04, atDoor = d === p.door.d;
    if (atDoor) {
      const e = p.door.w / 2 + DOOR_SURROUND + 0.03;
      if (p.door.x - e > x0 + 0.1) ledge(g, x0, p.door.x - e, ly, m);
      if (p.door.x + e < x1 - 0.1) ledge(g, p.door.x + e, x1, ly, m);
    } else ledge(g, x0, x1, ly, m);
    if (!atDoor || band.y0 - 0.16 > p.door.hood.y + 0.18) hooks(g, L, band.y0 - 0.16, p.windows.filter((w) => w.d === d));
    if (atDoor) door(g, p, m, leaves);
    if (p.landing?.d === d) landing(g, p);
    for (const w of p.windows) if (w.d === d) windowAt(g, w, m, leaves);
    for (const q of p.patches) if (q.d === d) box(g, q.w, q.h, 0.02, q.x, q.y, 0.008, MUD);
  }
  // the floating roof, its ridge front to back (the roof's frame turned a quarter, its −x end at the front)
  const rg = new THREE.Group();
  rg.position.set(cx, 0, cz); rg.rotation.y = Math.PI / 2; k.add(rg);
  const { ridgeY } = mainRoof(rg, p.roof, hd, hw, p.plate, m.roof);
  // heavy ridge-end tiles standing up at each gable, and a black kura's box ridge
  // (none at an end joined to the next kura: the ridge runs on)
  const [vF, vB] = p.roof.verges ?? [p.roof.eave, p.roof.eave], r0 = -(hd + vF), r1 = hd + vB, heavy = p.character === 'black';
  // (a black kura's box ridge only standing on its own: in a block its ridge runs level with the rest)
  if (heavy && !p.party[0] && !p.party[2]) box(rg, r1 - r0, 0.16, 0.26, (r0 + r1) / 2, ridgeY + 0.16, 0, m.roof.ridge);
  for (const [x, d] of [[r0 - 0.02, 0], [r1 + 0.02, 2]] as const) if (!p.party[d]) box(rg, 0.16, heavy ? 0.52 : 0.38, heavy ? 0.36 : 0.3, x, ridgeY + (heavy ? 0.22 : 0.15), 0, m.roof.ridge);

  mergeStatic(root);
  // the moving parts, after the rest is merged: each leaf on its hinge
  const live = new THREE.Group(); live.scale.setScalar(p.scale); root.add(live);
  const hinges = leaves.map((l) => {
    const side = frame(live, p, l.d), pivot = new THREE.Group();
    pivot.position.set(l.x, 0, l.z); side.add(pivot);
    // (the leaf reaches from its hinge toward the opening's middle, its face at the hinge's plane)
    const mid = l.sx * l.w / 2;
    box(pivot, l.w, l.h, l.t, mid, l.y0 + l.h / 2, l.t / 2, m.leaf);
    if (l.kind === 'door') {
      // the stepped meeting edge, an iron ring
      box(pivot, 0.05, l.h, 0.03, l.sx * (l.w - 0.03), l.y0 + l.h / 2, l.t + 0.015, m.edge);
      box(pivot, 0.05, 0.05, 0.04, l.sx * (l.w - 0.12), l.y0 + l.h * 0.48, l.t + 0.02, IRON);
    } else box(pivot, 0.03, l.h, 0.02, l.sx * (l.w - 0.015), l.y0 + l.h / 2, l.t + 0.01, m.edge);
    return { pivot, l };
  });
  // the harvest lamplight: the lantern under the hood and the warm doorway, out only while it works on into the dusk
  const lamp = new THREE.Group(), inner = new THREE.MeshBasicMaterial({ color: GAP_TONE.clone() });
  let swing: THREE.Group | null = null;
  lamp.visible = false;
  if (p.lantern) {
    frame(live, p, p.door.d).add(lamp);
    // (just in front of the dark doorway: behind the lattice, and the bales stacked in it at harvest)
    box(lamp, p.door.w - 0.02, p.door.h - 0.02, 0.004, p.door.x, p.base + p.door.h / 2, 0.123, inner);
    swing = hangLantern(lamp, p.lantern);
  }
  // the season's things (kuraSeasons.ts), each season its own group, shown in its season
  const sideOf = (grp: THREE.Group, d: Dir) => { const kk = new THREE.Group(); kk.scale.setScalar(p.scale); grp.add(kk); return frame(kk, p, d); };
  const year = buildSeasons(p, sideOf, makeRng(p.bales * 131 + p.door.d * 7 + Math.round(p.hd * 100)));
  for (const g of Object.values(year.groups)) { g.visible = false; root.add(g); }
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = (o as THREE.Mesh).material !== inner; });
  // open (1) or shut (0), easing toward what the day calls for; shutters a little ahead of the doors
  let winter = false, harvest = false, v = 0, last = -1;
  const pose = () => {
    for (const { pivot, l } of hinges) {
      const k = l.kind === 'shutter' ? Math.min(1, v * 1.25) : Math.max(0, v * 1.25 - 0.25), e = k * k * (3 - 2 * k);
      // (a leaf reaching +x swings out by turning −y about its hinge; one reaching −x the other way)
      pivot.rotation.y = -l.sx * l.open * e;
    }
  };
  pose();
  const animate = (t: number) => {
    const dt = last < 0 ? 0 : Math.min(0.25, Math.max(0, t - last)); last = t;
    // fair weather by day: open from its own hour of the morning; shut at night, in rain, snow or a gale, all winter.
    // At harvest one in use works on into the dusk, shutting at its own hour as night comes on.
    const night = U.uNight.value, fair = U.uRain.value < 0.15 && U.uSnow.value < 0.2 && U.uGale.value < 0.5;
    const late = harvest && !p.idle && !!p.lantern && night < LATE.until + LATE.spread * (1 - p.lag);
    const fine = fair && (night < 0.12 + 0.2 * (1 - p.lag) || late);
    const want = fine && !winter && !p.idle ? 1 : 0;
    // the season's things: set out on a fine day; the streamers turn with the wind
    year.update(t, fine && !winter, root.rotation.y);
    if (v !== want) {
      v = want > v ? Math.min(want, v + OPEN_RATE * dt) : Math.max(want, v - OPEN_RATE * dt);
      pose();
    }
    // the lamplight: the lantern hung out once the light fails, while the doors stand open; the doorway warming as
    // the paper lamps light, and its light falling out through the doors as far as they're open
    lamp.visible = harvest && v > 0.05 && night > LATE.lamp;
    const warm = lamp.visible ? v * THREE.MathUtils.smoothstep(night, LATE.glow[0], LATE.glow[1]) : 0;
    if (lamp.visible) {
      inner.color.copy(GAP_TONE).lerp(lanternPaper.color, warm);
      const sway = 0.4 + Math.min(U.uSway.value, 1.4);
      if (swing) { swing.rotation.x = Math.sin(t * 1.4 + p.lag * 9) * 0.06 * sway; swing.rotation.z = Math.sin(t * 1.05 + p.lag * 17) * 0.04 * sway; }
    }
    if (doors[0]) doors[0].spill = warm;
  };
  // where the path meets it: the foot of the door's steps
  const dg = frame(new THREE.Group(), p, p.door.d), foot = new THREE.Vector3(p.door.x, p.door.ground, BASE_OUT + p.door.steps * STEP_DEEP);
  foot.applyAxisAngle(new THREE.Vector3(0, 1, 0), dg.rotation.y).add(dg.position);
  // (a kura walled in by others on every side has no door of its own)
  const doors: NonNullable<Model['doors']> = p.party[p.door.d] ? [] : [{ at: foot.multiplyScalar(p.scale), d: p.door.d, spill: 0 }];
  return {
    root, recolor: (s: Season) => {
      winter = s.snow > 0.5;
      const name = s.label.toLowerCase();
      harvest = name === 'autumn';
      for (const [k, grp] of Object.entries(year.groups)) grp.visible = k === name;
    }, lights: [], box: new THREE.Box3().setFromObject(root), animate, doors,
  };
}

/** A kura of `block`'s size (frontage, length, storeys), suited to `site` (where it stands; absent: alone). */
export function buildKura(rng: Rng, block?: Block, site?: HouseSite): Model {
  return buildKuraFromPlan(planKura(rng, block, site));
}

import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import type { Model, Rng } from '../build';
import { mergeStatic } from '../mergeStatic';
import { box, fill, hole, shojiPaper, STONE, type Mats, type WallCtx } from './houseMesh';
import { isDoor, isPaper, windowHole } from './openings';
import type { Dir } from './plan';
import { courtRoof, karahafuRoof, mainRoof, roofMats, skirtRoof } from './roof';
import { planTown, type Level, type TownPlan } from './town';
import type { HouseSite } from './site';
import { bounds, grid, normalize, partition, sideCells, type Block, type Part } from './blocks';
import { makeRng } from '../../render/shared';
import { drawProp } from './propsMesh';

/**
 * Builds a townhouse plan: plinth, storeys (bays, posts, rails, the white band under each head), the pent roofs
 * between storeys, a balcony, a side pent roof, and the main roof. Built in ken, shrunk to its tiles.
 */

const BALUSTER = colMat('#d8d0bd');

function mats(p: TownPlan): Mats {
  // white plaster flat (the plaster texture greys and greens it): the bands and gables are the house's light
  // the light neutral boards take the brown tint (the planks texture is already dark brown)
  const board = texMat('boards', p.board), roof = roofMats('kawara', p.roofTone, p.timber, p.plaster);
  return {
    timber: colMat(p.timber), plaster: colMat(p.plaster), board, lower: board,
    amado: texMat('planks', '#5a4636'), deck: texMat('planks', '#8a6c52'), lattice: colMat(p.lattice),
    noren: p.noren ? colMat(p.noren) : null, roof, skirt: roof,
  };
}

/** A side's frame: origin at the middle of its wall line, x along it (left to right from outside), z outward. */
function frame(p: TownPlan, d: Dir) {
  const g = new THREE.Group();
  const [x, z, len] = d === 0 ? [p.cx, p.cz + p.hd, 2 * p.hw] : d === 1 ? [p.cx + p.hw, p.cz, 2 * p.hd]
    : d === 2 ? [p.cx, p.cz - p.hd, 2 * p.hw] : [p.cx - p.hw, p.cz, 2 * p.hd];
  g.position.set(x, 0, z); g.rotation.y = d * Math.PI / 2;
  return { g, len };
}
const leftOf = (d: Dir) => ((d + 3) % 4) as Dir, rightOf = (d: Dir) => ((d + 1) % 4) as Dir;

function storeySide(k: THREE.Object3D, p: TownPlan, L: Level, i: number, d: Dir, m: Mats, rng: Rng) {
  const { g, len } = frame(p, d), bays = L.sides[d], n = bays.length, bw = len / n;
  k.add(g);
  const wall: WallCtx = { floor: L.floor, head: L.head, plate: L.plate, kind: 'machiya', lower: 'board', plaster: p.plaster, koshi: true };
  const bx = (j: number) => -len / 2 + (j + 0.5) * bw;
  const main = i === 0 && p.entry && d === p.entry.d ? p.entry.bay : -1;
  bays.forEach((b, j) => {
    fill(g, b, bx(j), bw, wall, m, rng);
    if (b.hole) hole(g, b.hole, bx(j), wall, m, rng, j === main);
  });
  // the white band under the head of the wall, between the posts
  for (let j = 0; j < n; j++) box(g, bw - 0.07, L.plate - L.head - 0.1, 0.03, bx(j), (L.head + L.plate) / 2 - 0.02, 0.024, m.plaster);
  // posts, the head rail, the sill (broken by a ground-level door) and the beam at the wall top
  for (let j = 0; j <= n; j++) box(g, 0.075, L.plate - L.floor, 0.075, -len / 2 + j * bw, (L.plate + L.floor) / 2, 0.035, m.timber);
  box(g, len, 0.05, 0.06, 0, L.head + 0.025, 0.04, m.timber);
  bays.forEach((b, j) => {
    const a = bx(j) - bw / 2, z = bx(j) + bw / 2;
    const cut = b.hole && isDoor(b.hole) && b.hole.y0 < L.floor - 0.05 ? [bx(j) + b.hole.dx - b.hole.w / 2 - 0.03, bx(j) + b.hole.dx + b.hole.w / 2 + 0.03] : null;
    for (const [u, v] of cut ? [[a, cut[0]], [cut[1], z]] : [[a, z]]) if (v - u > 0.02) box(g, v - u, 0.06, 0.07, (u + v) / 2, L.floor + 0.03, 0.035, m.timber);
  });
  box(g, len + 0.1, 0.09, 0.1, 0, L.plate - 0.045, 0.045, m.timber);

  // the pent roof at the top of this storey; it turns the corner where the next side has one too
  if (L.tier?.sides.includes(d)) {
    // (up to the line between two houses at a party wall, where the neighbour's runs on)
    const t = L.tier, ext = (o: Dir) => (t.sides.includes(o) ? t.out : p.party[o] ? p.inset[o] - 0.005 : p.joined[o] ? 0 : 0.1);
    skirtRoof(g, -len / 2 - ext(leftOf(d)), len / 2 + ext(rightOf(d)), t.out, t.y, t.slope, 0.08, m.skirt);
  }
  // a balcony on this storey's front: rails on brackets over the pent roof below, light balusters
  if (p.balcony && p.balcony.level === i && d === 0) {
    const x0 = -len / 2 + p.balcony.from * bw + 0.04, x1 = -len / 2 + (p.balcony.to + 1) * bw - 0.04, z = 0.24;
    const y0 = L.floor + 0.1, y1 = L.floor + 0.44, cx = (x0 + x1) / 2, w = x1 - x0;
    box(g, w, 0.04, 0.06, cx, y1, z, m.timber);
    box(g, w, 0.035, 0.05, cx, y0, z, m.timber);
    const nb = Math.round(w / 0.075);
    for (let q = 1; q < nb; q++) box(g, 0.022, y1 - y0, 0.022, x0 + w * q / nb, (y0 + y1) / 2, z, BALUSTER);
    const posts = Math.max(1, Math.round(w / bw));
    for (let q = 0; q <= posts; q++) {
      const x = x0 + w * q / posts;
      box(g, 0.05, y1 - y0 + 0.08, 0.05, x, (y0 + y1) / 2 + 0.02, z, m.timber);
      box(g, 0.045, 0.045, z + 0.04, x, y0 - 0.04, z / 2, m.timber); // the bracket out from the wall
    }
  }
  // the small pent roof low on a side
  if (i === 0 && p.sidePent && p.sidePent.d === d) {
    const s = p.sidePent;
    skirtRoof(g, -len / 2 + s.from * bw - 0.12, -len / 2 + (s.to + 1) * bw + 0.12, s.out, s.y, s.slope, 0.07, m.skirt);
  }
  // a veranda on the ground floor: a low deck on posts and stone pads, its pent roof on posts at the deck's edge,
  // and the shoe stone below it
  const v = p.veranda;
  if (i === 0 && v && v.d === d) {
    const x0 = -len / 2 + v.from * bw, x1 = -len / 2 + (v.to + 1) * bw, D = v.deep, y = L.floor - 0.03, w = x1 - x0, cx = (x0 + x1) / 2;
    box(g, w, 0.05, D, cx, y, D / 2, m.deck);
    box(g, w, 0.06, 0.05, cx, y - 0.03, D - 0.025, m.timber);
    const posts = Math.max(1, Math.round(w / bw));
    for (let q = 0; q <= posts; q++) {
      const x = x0 + 0.04 + (w - 0.08) * q / posts;
      box(g, 0.05, y, 0.05, x, y / 2, D - 0.06, m.timber);
      if (v.skirt) {
        const top = v.skirt.y - v.skirt.slope * (D - 0.05) - 0.05;
        box(g, 0.06, top - y, 0.06, x, (top + y) / 2, D - 0.05, m.timber);
      }
    }
    if (v.skirt) {
      box(g, w, 0.06, 0.07, cx, v.skirt.y - v.skirt.slope * (D - 0.05) - 0.07, D - 0.05, m.timber);
      skirtRoof(g, x0 - 0.06, x1 + 0.06, v.skirt.out, v.skirt.y, v.skirt.slope, 0.07, m.skirt);
    }
    box(g, 0.4, Math.max(0.06, y - 0.05), 0.2, cx + (rng() - 0.5) * Math.max(0, w - 0.5), Math.max(0.06, y - 0.05) / 2, D + 0.09, STONE);
  }
  // a step up to a door on the ground floor
  if (i === 0) bays.forEach((b, j) => {
    if (!b.hole || !isDoor(b.hole)) return;
    const w = Math.min(bw, b.hole.w + 0.16), x = bx(j) + b.hole.dx;
    box(g, w, p.plinth * 0.9, 0.24, x, p.plinth * 0.45, 0.2, STONE);
  });
}

/**
 * A wall round a courtyard house's court, facing into it (`d`: the way it faces, 0 toward the front): shoji all
 * along the ground floor behind a veranda, paper windows above; posts, the head rail, the white band.
 */
function courtSide(k: THREE.Object3D, p: TownPlan, L: Level, i: number, d: Dir, m: Mats, rng: Rng, lights: THREE.Vector3[]) {
  const c = p.court!, len = d % 2 === 0 ? 2 * c.hw : 2 * c.hd, n = Math.max(2, Math.round(len / 0.92)), bw = len / n;
  const g = new THREE.Group();
  // (the wall on the court's far edge from the way it faces)
  const [x, z] = d === 0 ? [p.cx, p.cz - c.hd] : d === 1 ? [p.cx - c.hw, p.cz] : d === 2 ? [p.cx, p.cz + c.hd] : [p.cx + c.hw, p.cz];
  g.position.set(x, 0, z); g.rotation.y = d * Math.PI / 2; k.add(g);
  const wall: WallCtx = { floor: L.floor, head: L.head, plate: L.plate, kind: 'machiya', lower: 'board', plaster: p.plaster, koshi: true };
  const ctx = { kind: 'machiya' as const, floor: L.floor, head: L.head, plate: L.plate, doorEnd: 'left' as const, solid: 'board' as const, walls: [] as never };
  for (let j = 0; j < n; j++) {
    const bx = -len / 2 + (j + 0.5) * bw;
    if (i === 0) fill(g, { fill: 'shoji' }, bx, bw, wall, m, rng);
    else if (j % 2 === (n > 2 ? 1 : 0)) { const h = windowHole('paper', bw, ctx, rng); fill(g, { fill: 'board', hole: h }, bx, bw, wall, m, rng); hole(g, h, bx, wall, m, rng, false); }
    else fill(g, { fill: 'board' }, bx, bw, wall, m, rng);
    box(g, bw - 0.07, L.plate - L.head - 0.1, 0.03, bx, (L.head + L.plate) / 2 - 0.02, 0.024, m.plaster);
  }
  for (let j = 0; j <= n; j++) box(g, 0.075, L.plate - L.floor, 0.075, -len / 2 + j * bw, (L.plate + L.floor) / 2, 0.035, m.timber);
  box(g, len, 0.05, 0.06, 0, L.head + 0.025, 0.04, m.timber);
  box(g, len + 0.1, 0.09, 0.1, 0, L.plate - 0.045, 0.045, m.timber);
  if (i === 0) {
    // the veranda round the court, and its lamp (behind the shoji) at night
    const D = 0.34;
    box(g, len, 0.05, D, 0, L.floor + 0.03, D / 2, m.deck);
    box(g, len, 0.06, 0.05, 0, L.floor, D - 0.025, m.timber);
    lights.push(new THREE.Vector3(0, L.floor + 0.55, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 2).add(g.position));
  }
}

/** The court's garden (on the house's stone base): moss, raked gravel, stepping stones, a stone lantern, a small pine. */
function courtGarden(k0: THREE.Object3D, p: TownPlan, m: Mats, rng: Rng, lights: THREE.Vector3[]) {
  const k = new THREE.Group(); k.position.y = p.plinth; k0.add(k);
  const c = p.court!, w = 2 * c.hw - 0.7, d = 2 * c.hd - 0.7, x = p.cx, z = p.cz;
  box(k, w, 0.05, d, x, 0.025, z, MOSS);
  box(k, w * 0.55, 0.055, d * 0.45, x + w * 0.18, 0.03, z - d * 0.2, GRAVEL);
  for (let q = 0; q < 4; q++) box(k, 0.2, 0.06, 0.16, x - w * 0.35 + q * w * 0.2, 0.04, z + d * 0.3 - q * d * 0.12, STONE);
  // the lantern by the gravel, the pine in the far corner
  const lx = x - w * 0.28, lz = z - d * 0.25;
  box(k, 0.2, 0.06, 0.2, lx, 0.03, lz, STONE);
  box(k, 0.08, 0.32, 0.08, lx, 0.22, lz, STONE);
  box(k, 0.13, 0.12, 0.13, lx, 0.44, lz, shojiPaper);
  box(k, 0.26, 0.06, 0.26, lx, 0.53, lz, STONE);
  lights.push(new THREE.Vector3(lx, p.plinth + 0.44, lz));
  const px = x + w * 0.3, pz = z + d * 0.28, trunk = 0.5 + rng() * 0.25;
  box(k, 0.07, trunk, 0.07, px, trunk / 2, pz, m.timber);
  for (const [dy, s] of [[0, 0.55], [0.22, 0.4], [0.4, 0.26]]) box(k, s, 0.14, s * 0.8, px + (rng() - 0.5) * 0.1, trunk + dy, pz, PINE);
}
const MOSS = colMat('#5d7a3e'), GRAVEL = colMat('#d9d4c6'), PINE = colMat('#3f5a35');

/** Night lamps in front of lit paper, in the house's local space (ken). */
function lamps(p: TownPlan) {
  const out: THREE.Vector3[] = [];
  p.levels.forEach((L) => ([0, 1, 2, 3] as Dir[]).forEach((d) => {
    const bays = L.sides[d], len = d % 2 === 0 ? 2 * p.hw : 2 * p.hd, bw = len / bays.length;
    const lit = bays.map((b, j) => (isPaper(b) ? j : -1)).filter((j) => j >= 0).slice(0, d === 0 ? 2 : 1);
    for (const j of lit) {
      const v = new THREE.Vector3(-len / 2 + (j + 0.5) * bw, L.floor + 0.55, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 2);
      const [ox, oz] = d === 0 ? [p.cx, p.cz + p.hd] : d === 1 ? [p.cx + p.hw, p.cz] : d === 2 ? [p.cx, p.cz - p.hd] : [p.cx - p.hw, p.cz];
      out.push(v.add(new THREE.Vector3(ox, 0, oz)));
    }
  }));
  return out;
}

export function buildTownFromPlan(p: TownPlan, rng: Rng): Model {
  const root = new THREE.Group(), k = new THREE.Group(), m = mats(p);
  k.scale.setScalar(p.scale); root.add(k);
  // stone plinth (flush with a party wall)
  const lip = (d: Dir) => (p.party[d] || p.joined[d] ? 0 : 0.07), x0 = p.cx - p.hw - lip(3), x1 = p.cx + p.hw + lip(1);
  const z0 = p.cz - p.hd - lip(2), z1 = p.cz + p.hd + lip(0);
  box(k, x1 - x0, p.plinth, z1 - z0, (x0 + x1) / 2, p.plinth / 2, (z0 + z1) / 2, texMat('stone', '#a29f94'));
  const c = p.court, courtLights: THREE.Vector3[] = [];
  p.levels.forEach((L, i) => {
    const h = L.plate - L.floor, y = (L.plate + L.floor) / 2;
    if (!c) box(k, 2 * p.hw, h, 2 * p.hd, p.cx, y, p.cz, m.board);
    else {
      // the rooms round the court: four bands of body, the court open in the middle
      const rz = p.hd - c.hd, rx = p.hw - c.hw;
      for (const s of [-1, 1]) {
        box(k, 2 * p.hw, h, rz, p.cx, y, p.cz + s * (c.hd + rz / 2), m.board);
        box(k, rx, h, 2 * c.hd, p.cx + s * (c.hw + rx / 2), y, p.cz, m.board);
      }
      for (const d of [0, 1, 2, 3] as Dir[]) courtSide(k, p, L, i, d, m, rng, courtLights);
    }
    for (const d of [0, 1, 2, 3] as Dir[]) storeySide(k, p, L, i, d, m, rng);
  });
  if (c) courtGarden(k, p, m, rng, courtLights);
  // the things about the house, and the lanterns among them that light up
  const propLights: THREE.Vector3[] = [];
  for (const pr of p.props) {
    const { g } = frame(p, pr.d), L = p.levels[pr.level], t = p.levels[0].tier;
    k.add(g);
    const roofY = t ? t.y - t.slope * 0.18 : L.plate;
    for (const v of drawProp(g, pr, L, m, rng, roofY)) propLights.push(v.applyAxisAngle(new THREE.Vector3(0, 1, 0), pr.d * Math.PI / 2).add(g.position));
  }
  // main roof over the top storey, its ridge along the street
  const top = p.levels[p.levels.length - 1], rg = new THREE.Group();
  rg.position.set(p.cx, 0, p.cz); k.add(rg);
  if (c) courtRoof(rg, p.roof, p.hw, p.hd, c.hw, c.hd, top.plate, m.roof);
  else mainRoof(rg, p.roof, p.hw, p.hd, top.plate, m.roof);
  mergeStatic(root);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  // (measured before it is placed: the box is in the house's own frame, for the size handles)
  return { root, recolor: () => {}, lights: [...lamps(p), ...propLights, ...courtLights].map((v) => v.multiplyScalar(p.scale)), box: new THREE.Box3().setFromObject(root), doors: doors(p) };
}

/** The ground floor's doors, in the house's local space (world units): where a path coming up to it should lead. */
function doors(p: TownPlan) {
  const out: { at: THREE.Vector3; d: Dir }[] = [];
  ([0, 1, 2, 3] as Dir[]).forEach((d) => {
    const bays = p.levels[0].sides[d], len = d % 2 === 0 ? 2 * p.hw : 2 * p.hd, bw = len / bays.length;
    const [ox, oz] = d === 0 ? [p.cx, p.cz + p.hd] : d === 1 ? [p.cx + p.hw, p.cz] : d === 2 ? [p.cx, p.cz - p.hd] : [p.cx - p.hw, p.cz];
    bays.forEach((b, j) => {
      if (!b.hole || !isDoor(b.hole)) return;
      const v = new THREE.Vector3(-len / 2 + (j + 0.5) * bw + b.hole.dx, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 2);
      out.push({ at: v.add(new THREE.Vector3(ox, 0, oz)).multiplyScalar(p.scale), d });
    });
  });
  return out;
}

/**
 * A house of blocks (house/blocks.ts), one site per part: one part is a townhouse as it stands; a merged house is
 * its parts, each planned from the same seed (so all of it is the same house: its colours, roof, look), the main
 * one with the entrance and the shop or home front, the others its wings, built in under its eaves. Its shape
 * shows in it:
 * - the spaces it wraps (an L's inner corner, between a T's arms): a garden its walls open onto, with verandas;
 * - a small part standing out from the middle of the main house's front: its entrance porch, under a cusped
 *   karahafu gable, the door at the back of it.
 */
export function buildTownHouse(seed: number | undefined, rng: Rng, blocks: Block[], sites?: HouseSite[]): Model {
  const parts = partition(blocks);
  if (parts.length === 1) { const p = parts[0]; return buildTownFromPlan(planTown(rng, p.h, p.w, p.d, undefined, sites?.[0]), rng); }
  const nb = normalize(blocks), g = grid(nb), { W, D } = bounds(nb), main = parts[0];
  const own = (k: number): HouseSite => structuredClone(sites?.[k] ?? plainSite(parts, k, g));
  const at = sites ? sites.map((_, k) => own(k)) : parts.map((_, k) => own(k));
  // the porch: no wider than three tiles, two deep, out from the main house's front between its ends, touching nothing else
  const porch = parts.find((p) => p.rank > 0 && p.j === main.j + main.d && p.i >= main.i + 1 && p.i + p.w <= main.i + main.w - 1 && p.d <= 2 && p.w <= 3
    && [0, 1, 3].every((d) => sideCells(p, d).every(([i, j]) => !g.at(i, j))));
  // the spaces the house wraps, inside its bounds: a garden
  parts.forEach((p, k) => {
    if (p === porch) return;
    at[k].sides.forEach((side, d) => sideCells(p, d).forEach(([i, j], t) => {
      if (side.tiles[t] === 'open' && i >= 0 && j >= 0 && i < W && j < D && !g.at(i, j)) side.tiles[t] = 'garden';
    }));
  });
  if (porch) {
    // the main house's door at the back of the porch: the tiles it stands on read as the way in
    const front = at[0].sides[0];
    sideCells(main, 0).forEach(([i], t) => {
      if (i >= porch.i && i < porch.i + porch.w) { front.tiles[t] = 'path'; if (front.wing) front.wing[t] = 0; }
    });
    if (front.wing?.every((v) => !v)) delete front.wing;
  }
  const root = new THREE.Group(), box = new THREE.Box3(), lights: THREE.Vector3[] = [], doors: NonNullable<Model['doors']> = [];
  const off = (p: Block) => new THREE.Vector3(p.i + p.w / 2 - W / 2, 0, p.j + p.d / 2 - D / 2);
  const plans = parts.map((p, k) => (p === porch ? null : planTown(seed !== undefined ? makeRng(seed) : rng, p.h, p.w, p.d, undefined, at[k], p.rank === 0 ? 'main' : 'wing')));
  parts.forEach((p, k) => {
    const plan = plans[k], o = off(p);
    const m = plan ? buildTownFromPlan(plan, seed !== undefined ? makeRng(seed) : rng) : buildPorch(p, plans[0]!);
    m.root.position.copy(o); root.add(m.root);
    lights.push(...m.lights.map((v) => v.clone().add(o)));
    doors.push(...(m.doors ?? []).map((q) => ({ at: q.at.clone().add(o), d: q.d })));
    box.union(m.box!.clone().translate(o));
  });
  mergeStatic(root);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  return { root, recolor: () => {}, lights, box, doors };
}

/** A part's site with nothing about it but the rest of its house (built with no world to read: the menu, a test). */
function plainSite(parts: Part[], k: number, g: ReturnType<typeof grid>): HouseSite {
  const p = parts[k], partOf = (i: number, j: number) => parts.findIndex((q) => i >= q.i && i < q.i + q.w && j >= q.j && j < q.j + q.d);
  return {
    sides: ([0, 1, 2, 3] as Dir[]).map((d) => {
      const inner = sideCells(p, d).map(([i, j]) => (g.at(i, j) ? partOf(i, j) : -1));
      const side: HouseSite['sides'][0] = { tiles: inner.map((q) => (q >= 0 ? 'house' : 'open')), party: false };
      if (inner.some((q) => q >= 0 && parts[q].rank < p.rank)) side.join = 'wing';
      else if (inner.some((q) => q >= 0)) side.wing = inner.map((q) => (q >= 0 ? parts[q].h : 0));
      return side;
    }) as HouseSite['sides'],
  };
}

/**
 * An entrance porch out from the main house's front: a raised floor on a stone base, posts at its corners, low
 * lattice either side, a curtain under the front beam, and the cusped karahafu gable over it, running back to
 * the main house's wall. In the porch part's lot (tiles), built in ken like the house.
 */
function buildPorch(part: Block, mainPlan: TownPlan): Model {
  const root = new THREE.Group(), k = new THREE.Group(), p = mainPlan, m = mats(p), s = p.scale;
  k.scale.setScalar(s); root.add(k);
  const lw = part.w / s, ld = part.d / s, back = -ld / 2 - p.inset[0] + 0.02, front = ld / 2 - 0.14, w = Math.min(lw - 0.5, 2.2);
  const L = p.levels[0], floor = L.floor, head = L.head + 0.04, len = front - back;
  // the base and floor, the step up at the front
  box(k, w + 0.1, floor, len, 0, floor / 2, (back + front) / 2, texMat('stone', '#a29f94'));
  box(k, w, 0.04, len, 0, floor + 0.02, (back + front) / 2, m.deck);
  box(k, w * 0.6, floor * 0.6, 0.3, 0, floor * 0.3, front + 0.16, STONE);
  // posts, the front beam, low lattice along the sides
  for (const sx of [-1, 1]) for (const z of [back + 0.06, front - 0.05]) box(k, 0.09, head - floor, 0.09, sx * (w / 2 - 0.05), (head + floor) / 2, z, m.timber);
  box(k, w + 0.1, 0.12, 0.1, 0, head + 0.02, front - 0.05, m.timber);
  for (const sx of [-1, 1]) {
    box(k, 0.04, 0.5, len - 0.1, sx * (w / 2 - 0.05), floor + 0.3, (back + front) / 2, m.lattice);
    box(k, 0.05, 0.05, len - 0.1, sx * (w / 2 - 0.05), floor + 0.56, (back + front) / 2, m.timber);
  }
  if (m.noren) for (const sx of [-1, 1]) box(k, w / 2 - 0.12, 0.36, 0.02, sx * w / 4, head - 0.22, front - 0.12, m.noren);
  // the karahafu gable, from the main house's wall out over the step, its front a white infill under the curve
  const rg = new THREE.Group(); rg.position.set(0, 0, back); k.add(rg);
  const eaveY = head + 0.12, rise = Math.min(0.55, w * 0.28);
  const H = karahafuRoof(rg, w + 0.36, len + 0.2, eaveY, rise, 0.07, m.roof, m.timber);
  for (let i = 0; i < 10; i++) {
    const x = -w / 2 + (i + 0.5) * w / 10, top = H(x) - 0.1, y0 = head + 0.08;
    if (top > y0 + 0.02) box(rg, w / 10 + 0.002, top - y0, 0.02, x, (top + y0) / 2, len + 0.1, m.plaster);
  }
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [new THREE.Vector3(0, head - 0.2, (back + front) / 2).multiplyScalar(s)], box: new THREE.Box3().setFromObject(root), doors: [] };
}

/** A townhouse of `storeys` floors on a lot `tw` tiles wide and `td` deep. */
export function buildTown(rng: Rng, storeys?: number, tw?: number, td?: number, site?: HouseSite): Model {
  return buildTownFromPlan(planTown(rng, storeys, tw, td, undefined, site), rng);
}

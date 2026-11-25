import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import type { Model, Rng } from '../build';
import { mergeStatic } from '../mergeStatic';
import { box, fill, hole, shojiPaper, STONE, type Mats, type WallCtx } from './houseMesh';
import { isDoor, isPaper } from './openings';
import type { Dir } from './plan';
import { collarRoof, karahafuRoof, mainRoof, roofMats, skirtRoof } from './roof';
import { planTown, type Level, type TownPlan } from './town';
import type { HouseSite } from './site';
import { bounds, grid, normalize, sideCells, type Block, type Part } from './blocks';
import { houseMassing, upperPoint } from './massing';
import { makeRng } from '../../render/shared';
import { drawProp } from './propsMesh';
import { buildHouseGround, buildVeranda } from './terrainMesh';
import { sidePoint } from './terrain';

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
  if (!(p.upper && i === 0) && L.tier?.sides.includes(d)) {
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
  if (i === 0 && p.veranda?.d === d) buildVeranda(g, p, m);
}

const MOSS = colMat('#5d7a3e'), GRAVEL = colMat('#d9d4c6');

/** Night lamps in front of lit paper, in the house's local space (ken). */
function lamps(p: TownPlan) {
  const out: THREE.Vector3[] = [];
  p.levels.forEach((L, i) => ([0, 1, 2, 3] as Dir[]).forEach((d) => {
    const bays = L.sides[d], len = d % 2 === 0 ? 2 * p.hw : 2 * p.hd, bw = len / bays.length;
    const lit = bays.map((b, j) => (isPaper(b) ? j : -1)).filter((j) => j >= 0).slice(0, d === 0 ? 2 : 1);
    for (const j of lit) {
      const v = new THREE.Vector3(-len / 2 + (j + 0.5) * bw, L.floor + 0.55, 0.15).applyAxisAngle(new THREE.Vector3(0, 1, 0), d * Math.PI / 2);
      const [ox, oz] = d === 0 ? [p.cx, p.cz + p.hd] : d === 1 ? [p.cx + p.hw, p.cz] : d === 2 ? [p.cx, p.cz - p.hd] : [p.cx - p.hw, p.cz];
      v.add(new THREE.Vector3(ox, 0, oz));
      if (i > 0) { const [x, z] = upperPoint(p, v.x, v.z); v.set(x, v.y, z); }
      out.push(v);
    }
  }));
  return out;
}

export function buildTownFromPlan(p: TownPlan, rng: Rng): Model {
  const root = new THREE.Group(), k = new THREE.Group(), m = mats(p);
  k.scale.setScalar(p.scale); root.add(k);
  buildHouseGround(k, p, m);
  const upper = new THREE.Group(); k.add(upper);
  if (p.upper) {
    const u = p.upper;
    upper.scale.set(u.hw / p.hw, 1, u.hd / p.hd);
    upper.position.set(u.cx - p.cx * upper.scale.x, 0, u.cz - p.cz * upper.scale.z);
    const reach = p.inset.map((v, d) => p.party[d] || p.joined[d] ? Math.max(0.01, v - 0.01) : Math.min(u.out, v + 0.1));
    collarRoof(k, [p.cx - p.hw - reach[3], p.cz - p.hd - reach[2], p.cx + p.hw + reach[1], p.cz + p.hd + reach[0]],
      [u.cx - u.hw, u.cz - u.hd, u.cx + u.hw, u.cz + u.hd], p.levels[0].plate + 0.12 - 0.32 * u.out, u.collarY, m.roof);
  }
  p.levels.forEach((L, i) => {
    const body = i > 0 ? upper : k;
    box(body, 2 * p.hw, L.plate - L.floor, 2 * p.hd, p.cx, (L.plate + L.floor) / 2, p.cz, m.board);
    for (const d of [0, 1, 2, 3] as Dir[]) storeySide(body, p, L, i, d, m, rng);
  });
  // the things about the house, and the lanterns among them that light up
  const propLights: THREE.Vector3[] = [];
  for (const pr of p.props) {
    const { g } = frame(p, pr.d), L = p.levels[pr.level], t = p.levels[0].tier;
    (pr.level > 0 ? upper : k).add(g);
    const roofY = t ? t.y - t.slope * 0.4 : L.plate;
    for (const v of drawProp(g, pr, L, m, roofY)) {
      v.applyAxisAngle(new THREE.Vector3(0, 1, 0), pr.d * Math.PI / 2).add(g.position);
      if (pr.level > 0) { const [x, z] = upperPoint(p, v.x, v.z); v.set(x, v.y, z); }
      propLights.push(v);
    }
  }
  // main roof over the top storey, its ridge along the street
  const top = p.levels[p.levels.length - 1], rg = new THREE.Group();
  const roofBody = p.upper ?? p;
  rg.position.set(roofBody.cx, 0, roofBody.cz); k.add(rg);
  if (p.roof.ridgeX) mainRoof(rg, p.roof, roofBody.hw, roofBody.hd, top.plate, m.roof);
  // (a ridge front to back: the roof's frame turned a quarter, its −x end at the front)
  else { rg.rotation.y = Math.PI / 2; mainRoof(rg, p.roof, roofBody.hd, roofBody.hw, top.plate, m.roof); }
  mergeStatic(root);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  // (measured before it is placed: the box is in the house's own frame, for the size handles)
  return { root, recolor: () => {}, lights: [...lamps(p), ...propLights].map((v) => v.multiplyScalar(p.scale)), box: new THREE.Box3().setFromObject(root), doors: doors(p) };
}

/** The foot of each entrance approach, where the outside path should meet the house. */
function doors(p: TownPlan) {
  return p.accesses.map((a) => {
    const [x, z] = sidePoint(p, a.d, a.x, a.end);
    return { at: new THREE.Vector3(x, a.ground, z).multiplyScalar(p.scale), d: a.d };
  });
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
  const shape = houseMassing(blocks, seed), { parts } = shape;
  if (parts.length === 1) {
    const p = parts[0], site = sites?.[0];
    return buildTownFromPlan(planTown(rng, p.h + (site?.extra ?? 0), p.w, p.d, undefined, site, 'main', shape.kind !== 'legacy' ? shape.hand : undefined), rng);
  }
  const nb = normalize(blocks), g = grid(parts.filter((p) => !p.court)), { W, D } = bounds(nb), main = parts[0];
  const own = (k: number): HouseSite => structuredClone(sites?.[k] ?? plainSite(parts, k));
  const at = sites ? sites.map((_, k) => own(k)) : parts.map((_, k) => own(k));
  if (shape.kind === 'notched') at.forEach((s) => { s.fitted = true; });
  // the porch: no wider than three tiles, two deep, out from the main house's front between its ends, touching nothing else
  const porch = parts.find((p) => p.rank > 0 && !p.court && p.j === main.j + main.d && p.i >= main.i + 1 && p.i + p.w <= main.i + main.w - 1 && p.d <= 2 && p.w <= 3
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
      if (i >= porch.i && i < porch.i + porch.w) {
        front.tiles[t] = 'path'; if (front.wing) front.wing[t] = 0;
        if (front.terrain) front.terrain[t] = { height: 0, clear: true };
      }
    });
    if (front.wing?.every((v) => !v)) delete front.wing;
  }
  const root = new THREE.Group(), box = new THREE.Box3(), lights: THREE.Vector3[] = [], doors: NonNullable<Model['doors']> = [];
  const off = (p: Block) => new THREE.Vector3(p.i + p.w / 2 - W / 2, 0, p.j + p.d / 2 - D / 2);
  const plans = parts.map((p, k) => (p === porch || p.court ? null : planTown(seed !== undefined ? makeRng(seed) : rng, p.h + (at[k].extra ?? 0), p.w, p.d, undefined, at[k], p.rank === 0 ? 'main' : 'wing')));
  // roof order: no wing's ridge reaches the main house's (lowered by easing its pitch where it would)
  const ridgeOf = (q: TownPlan, k: number) => q.levels[q.levels.length - 1].plate + q.roof.slope * (q.roof.ridgeX ? q.hd : q.hw) + (at[k].base ?? 0) / q.scale;
  const mainRidge = plans[0] ? ridgeOf(plans[0], 0) : Infinity;
  plans.forEach((q, k) => {
    if (!q || k === 0 || ridgeOf(q, k) <= mainRidge - 0.12) return;
    const half = q.roof.ridgeX ? q.hd : q.hw, plate = q.levels[q.levels.length - 1].plate + (at[k].base ?? 0) / q.scale;
    q.roof.slope = Math.max(0.22, (mainRidge - 0.12 - plate) / half);
  });
  parts.forEach((p, k) => {
    const plan = plans[k], o = off(p);
    if (p.court) {
      const m = shape.kind === 'notched' ? buildPocketGarden(p, main, plans[0]!, at[k], seed !== undefined ? makeRng(seed) : rng) : buildCourt(p, plans[0]!, seed !== undefined ? makeRng(seed) : rng);
      o.y = shape.kind === 'notched' ? at[k].base ?? 0 : 0;
      m.root.position.copy(o); root.add(m.root); lights.push(...m.lights.map((v) => v.clone().add(o))); box.union(m.box!.clone().translate(o)); return;
    }
    const m = plan ? buildTownFromPlan(plan, seed !== undefined ? makeRng(seed) : rng) : buildPorch(p, plans[0]!, Math.max(0, (at[0].base ?? 0) - (at[k].base ?? 0) + Math.max(0, ...(at[k].under ?? [0]))));
    // (each part on its own floor: a merged house steps down a slope)
    o.y = plan ? at[k].base ?? 0 : at[0].base ?? 0;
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
function plainSite(parts: Part[], k: number): HouseSite {
  const p = parts[k], partOf = (i: number, j: number) => parts.findIndex((q) => i >= q.i && i < q.i + q.w && j >= q.j && j < q.j + q.d);
  return {
    sides: ([0, 1, 2, 3] as Dir[]).map((d) => {
      const at = sideCells(p, d).map(([i, j]) => partOf(i, j)), court = at.map((q) => q >= 0 && !!parts[q].court);
      const inner = at.map((q, t) => (court[t] ? -1 : q));
      const side: HouseSite['sides'][0] = { tiles: inner.map((q, t) => (court[t] ? 'garden' : q >= 0 ? 'house' : 'open')), party: false };
      if (inner.some((q) => q >= 0 && parts[q].rank < p.rank)) side.join = 'wing';
      else if (inner.some((q) => q >= 0)) side.wing = inner.map((q) => (q >= 0 ? parts[q].h : 0));
      return side;
    }) as HouseSite['sides'],
  };
}

/**
 * A courtyard house's court: moss, a bed of raked gravel, stepping stones across it, a stone lantern, and a tree
 * grown tall enough to show over the roofs round it (the sign, from outside, of the garden within). In the court's
 * tiles, at the house's floor; built in ken like the house.
 */
function buildCourt(part: Block, mainPlan: TownPlan, rng: Rng): Model {
  const root = new THREE.Group(), k = new THREE.Group(), s = mainPlan.scale, m = mats(mainPlan);
  k.scale.setScalar(s); root.add(k);
  const w = part.w / s, d = part.d / s, y = mainPlan.plinth;
  box(k, w, y, d, 0, y / 2, 0, texMat('stone', '#a29f94'));
  box(k, w - 0.5, 0.05, d - 0.5, 0, y + 0.025, 0, MOSS);
  box(k, (w - 0.5) * 0.5, 0.055, (d - 0.5) * 0.45, w * 0.14, y + 0.03, -d * 0.12, GRAVEL);
  for (let q = 0; q < 4; q++) box(k, 0.22, 0.06, 0.18, -w * 0.32 + q * w * 0.17, y + 0.04, d * 0.28 - q * d * 0.1, STONE);
  const lx = -w * 0.28, lz = -d * 0.24;
  box(k, 0.22, 0.07, 0.22, lx, y + 0.035, lz, STONE);
  box(k, 0.09, 0.36, 0.09, lx, y + 0.25, lz, STONE);
  box(k, 0.15, 0.14, 0.15, lx, y + 0.5, lz, shojiPaper);
  box(k, 0.3, 0.07, 0.3, lx, y + 0.6, lz, STONE);
  // the tree: a maple's trunk forking up, its crown in tiers, over the roofs of the rooms round it
  const tx = w * 0.22, tz = d * 0.18, trunk = 2.1 + rng() * 0.4;
  box(k, 0.12, trunk, 0.12, tx, y + trunk / 2, tz, m.timber);
  box(k, 0.07, 0.5, 0.07, tx + 0.15, y + trunk - 0.1, tz, m.timber);
  for (const [dy, r, dx] of [[-0.3, 1.0, 0], [0.15, 1.15, 0.12], [0.55, 0.9, -0.08], [0.9, 0.55, 0.05]]) {
    box(k, r, 0.38, r * 0.9, tx + dx, y + trunk + dy, tz + (rng() - 0.5) * 0.15, rng() < 0.5 ? LEAF_D : LEAF);
  }
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [new THREE.Vector3(lx, y + 0.5, lz).multiplyScalar(s)], box: new THREE.Box3().setFromObject(root), doors: [] };
}
const LEAF = colMat('#5f7f3c'), LEAF_D = colMat('#4a6a33');

/** An open corner garden, kept low enough that the missing building corner remains legible. */
function buildPocketGarden(part: Part, range: Part, main: TownPlan, site: HouseSite, rng: Rng): Model {
  const root = new THREE.Group(), k = new THREE.Group(), m = mats(main), s = main.scale;
  k.scale.setScalar(s); root.add(k);
  const w = part.w / s, d = part.d / s, y = 0.025;
  const entry = main.entry?.d === 0 ? main.entry : null;
  const bays = main.levels[0].sides[0], doorX = entry ? main.cx - main.hw + (entry.bay + 0.5) * 2 * main.hw / bays.length + (bays[entry.bay].hole?.dx ?? 0) : 0;
  const arrival = entry ? Math.max(-w / 2 + 0.25, Math.min(w / 2 - 0.25, doorX + (range.i + range.w / 2 - part.i - part.w / 2) / s)) : 0;
  const garden: TownPlan = { ...main, tw: part.w, td: part.d, fw: w, fd: d, cx: 0, cz: 0, hw: w / 2 - 0.06, hd: d / 2 - 0.06,
    plinth: y, site, ground: site.under ? { under: site.under } : null, accesses: [], inset: [0, 0, 0, 0], party: [false, false, false, false], joined: [false, false, false, false] };
  buildHouseGround(k, garden, m);
  box(k, w - 0.2, 0.01, d - 0.2, 0, y + 0.005, 0, MOSS);
  box(k, w * 0.36, 0.015, d - 0.3, arrival * 0.5, y + 0.008, 0, GRAVEL);
  const stones = Math.max(2, Math.ceil(d / 0.5));
  for (let q = 0; q < stones; q++) box(k, Math.min(0.34, w * 0.22), 0.035, 0.22, arrival * (1 - q / (stones - 1)) + (q % 2 - 0.5) * 0.06, y + 0.02, -d / 2 + 0.23 + (d - 0.46) * q / (stones - 1), STONE);
  // At the open outer corner, away from the central route to the recessed rooms.
  const tx = (arrival <= 0 ? 1 : -1) * w * 0.32, tz = d * 0.28;
  const crown = Math.min(0.65, w * 0.36, d * 0.36), trunk = 0.52 + rng() * 0.18;
  box(k, 0.065, trunk, 0.065, tx, y + trunk / 2, tz, m.timber);
  box(k, crown, 0.24, crown * 0.8, tx, y + trunk, tz, LEAF_D);
  box(k, crown * 0.7, 0.2, crown * 0.7, tx + 0.04, y + trunk + 0.17, tz, LEAF);
  box(k, 0.25, 0.14, 0.18, tx, y + 0.07, -d * 0.15, STONE);
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [], box: new THREE.Box3().setFromObject(root), doors: [] };
}

/**
 * An entrance porch out from the main house's front: a raised floor on a stone base, posts at its corners, low
 * lattice either side, a curtain under the front beam, and the cusped karahafu gable over it, running back to
 * the main house's wall. In the porch part's lot (tiles), built in ken like the house.
 */
function buildPorch(part: Block, mainPlan: TownPlan, drop: number): Model {
  const root = new THREE.Group(), k = new THREE.Group(), p = mainPlan, m = mats(p), s = p.scale;
  k.scale.setScalar(s); root.add(k);
  const lw = part.w / s, ld = part.d / s, back = -ld / 2 - p.inset[0] + 0.02, front = ld / 2 - 0.14, w = Math.min(lw - 0.5, 2.2);
  const L = p.levels[0], floor = L.floor, head = L.head + 0.04, len = front - back;
  // the base and floor, the step up at the front
  const down = drop / s;
  box(k, w + 0.1, floor + down, len, 0, (floor - down) / 2, (back + front) / 2, texMat('stone', '#a29f94'));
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

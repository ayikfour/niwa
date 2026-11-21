import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TUNE } from '../tune';
import { hash3, sstep, toonMat } from '../render/shared';
import type { Season } from '../world/seasons';
import type { Model, Rng } from './build';

/**
 * Sakura, grown rather than assembled. A skeleton grows step by step inside a crown envelope: a short trunk that
 * splits low into a few scaffold limbs reaching up and out, each putting out side branches around itself
 * (alternately, as real shoots do), down to twigs. Every step bends a little (a slow wander plus small kinks in
 * the young wood), the old wood rises while the young wood droops, and growth stops where it meets the envelope,
 * so the twigs gather at the crown's outside. Limbs thicken by how much they carry (the pipe model), so the
 * trunk, the forks and the taper all follow from the branching itself. The blossom (or leaves) is hung where
 * the twigs actually are, in small sprays, so the crown is as open or dense as its branches, with sky through it.
 *
 * Where it stands shapes it (see Site): it leans and reaches toward open sky and over water, pulls its crown back
 * from neighbouring trees and buildings, shows its roots on a slope, and grows smaller and wind-shorn on a dry,
 * exposed rim. The same seed in the same place always grows the same tree.
 */

/** What a tree knows about where it stands (world units, compass directions as x, z). */
export interface Site {
  /** Downhill, scaled by the slope (rise per unit run). */
  downhill: [number, number];
  /** How far the crown may reach in each of ROOM_DIRS directions before it meets a neighbour (up to ROOM_MAX). */
  room: number[];
  /** Direction and distance to the nearest open water, if any is near. */
  water: [number, number, number] | null;
  /** Direction and distance to the island's rim, if near (wind comes off the open air). */
  rim: [number, number, number] | null;
  /** How many trees stand close around (each counts less the further it is): 0 alone, 2 or more in a grove or a wood. */
  stand: number;
}
export const ROOM_DIRS = 16, ROOM_MAX = 3;
/** Quantised, so a tree only regrows when its surroundings change enough to show. */
export const siteKey = (s: Site | undefined) => !s ? '' : [
  s.downhill.map(v => v.toFixed(1)).join(','), s.room.map(v => v.toFixed(1)).join(','),
  s.water ? s.water.map(v => v.toFixed(1)).join(',') : '-', s.rim ? s.rim.map(v => v.toFixed(1)).join(',') : '-', s.stand.toFixed(1),
].join('|');

const barkMat = toonMat({ vertexColors: true, sway: true, shadowHue: 0.25 });
const bloomMat = toonMat({ vertexColors: true, clumps: true, accent: true, shadowHue: 0.5 });

const BARK = new THREE.Color('#6e5a54'), BARK_LIGHT = new THREE.Color('#a3928a'), TWIG = new THREE.Color('#7d5650'), MOSS = new THREE.Color('#6f7e4c');
/** Sides of a limb's cross-section, by branch order (trunk, scaffolds, branches, twigs). */
const SIDES = [9, 7, 5, 3, 3];
/** Step length while growing, by order. */
const STEP = [0.11, 0.12, 0.1, 0.085, 0.09];
/** Spacing of side branches along a limb, where along it they start, how long they are relative to it, and how far they splay. */
const SPACING = [0, 0.2, 0.16, 0.12, 0];
const START = [0, 0.22, 0.08, 0.05, 0];
const RATIO = [0, 0.6, 0.5, 0.45, 0];
const SPLAY = [0, 0.95, 0.85, 0.75, 0];
/** The thinnest a limb of each order is drawn (it would vanish between art pixels). */
const MIN_R = [0.05, 0.03, 0.018, 0.011, 0.008];
const TIP_R = 0.009, PIPE = 2.2;
const MAX_ORDER = 4;

const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UPV = new THREE.Vector3(0, 1, 0);
/** Unit spheres for the sprays: a rounder one for the big sprays (its outline from above is what shows), a coarser one for the small. */
const BLOB_FINE = mergeVertices(new THREE.SphereGeometry(1, 8, 4).deleteAttribute('uv').deleteAttribute('normal'));
const BLOB_COARSE = mergeVertices(new THREE.IcosahedronGeometry(1, 0).deleteAttribute('uv').deleteAttribute('normal'));

/** The grown skeleton: nodes (with their parent, order and radius) and the limbs as chains of nodes. */
interface Skeleton {
  pos: THREE.Vector3[];
  parent: number[];
  order: number[];
  /** Fraction along its own limb (0 at its base). */
  along: number[];
  radius: number[];
  /** Each limb: its order and its nodes, the first being where it leaves its parent limb. */
  limbs: { order: number; nodes: number[]; root?: boolean }[];
  /** Nodes of the surface roots (they hug the ground: a taller or wider tree doesn't stretch them). */
  isRoot: boolean[];
}

/**
 * A tree's own height and spread, as the player set them (multiples of what it would grow to by itself; absent:
 * as it grows). They stretch the grown tree rather than grow another, so it keeps its character while dragged.
 */
export interface Shape { h?: number; s?: number }
export const SHAPE_RANGE = { h: [0.6, 1.8], s: [0.6, 1.6] } as const;

/** A spray of blossom as grown: where it sits (unstretched), its size, and its own lumps and flattening. */
interface Spray { c: THREE.Vector3; r: number; seed: number; sx: number; sy: number }
/** A tree as grown (its skeleton and sprays): dressed in wood and blossom at any height and spread. */
interface Grown { K: Skeleton; sprays: Spray[]; twist: number }

export function sakura(rng: Rng, site?: Site, shape?: Shape): Model {
  return dress(growSakura(rng, site), shape);
}

function growSakura(rng: Rng, site?: Site): Grown {
  const T = TUNE.trees, S = T.scale;

  // ---------- the tree's own nature ----------
  const gene = {
    height: 1.95 + rng() * 0.6,
    spread: 1.3 + rng() * 0.4,
    bole: 0.35 + rng() * 0.55,
    scaffolds: rng() < 0.2 ? 2 : rng() < 0.75 ? 3 : 4,
    splay: 0.72 + rng() * 0.3,
    wander: 0.16 + rng() * 0.2,
    droop: 0.06 + rng() * 0.22,
    twist: rng() * Math.PI * 2,
    flat: 0.8 + rng() * 0.35,
    // how old it is: a young tree is smaller all over, an old one bigger, taller and higher-forked
    age: rng(),
  };
  const age = 0.78 + 0.5 * gene.age * gene.age + 0.12 * gene.age;

  // ---------- what the place asks of it ----------
  // world → local: the model is scaled by S
  const room = (site?.room ?? new Array(ROOM_DIRS).fill(ROOM_MAX)).map(r => r / S);
  const water = site?.water && site.water[2] < 2.6 ? site.water : null;
  const rim = site?.rim && site.rim[2] < 3 ? site.rim : null;
  const exposure = rim ? 1 - rim[2] / 3 : 0;
  // a tree by water grows fuller; one on an exposed rim smaller and lower
  const vigour = (water ? 1 + 0.12 * (1 - water[2] / 2.6) : 0.95) * (1 - 0.18 * exposure);
  // In a stand, trees race each other for light: taller and narrower, the lower limbs shaded out and shed, so the
  // crown sits high on a long clear trunk (in the open the same tree stays low and spreading).
  const forest = Math.min(1, (site?.stand ?? 0) / 2.2);
  const H = gene.height * vigour * age * (1 + 0.5 * forest) * T.trunk, R0 = gene.spread * vigour * (0.85 + 0.15 * age) * (1 - 0.18 * forest) * T.crown;
  const bole = gene.bole * (0.8 + 0.3 * age) * (1 - forest) + H * (0.36 + 0.1 * gene.age) * forest;
  // a crowded tree's inner twigs are hidden in the canopy: it grows (and draws) one order of branching fewer
  const maxOrder = forest > 0.55 ? MAX_ORDER - 1 : MAX_ORDER;
  // lean: toward open sky (away from the crowding), out over water, a little downhill; away from the wind off the rim
  const lean = v3();
  for (let k = 0; k < ROOM_DIRS; k++) {
    const a = k / ROOM_DIRS * Math.PI * 2;
    lean.x += Math.cos(a) * Math.min(room[k], R0 * 1.4); lean.z += Math.sin(a) * Math.min(room[k], R0 * 1.4);
  }
  lean.multiplyScalar(0.5 / (ROOM_DIRS * R0));
  if (water) { const w = 0.22 * (1 - water[2] / 2.6); lean.x += water[0] * w; lean.z += water[1] * w; }
  if (site) { lean.x += site.downhill[0] * 0.12; lean.z += site.downhill[1] * 0.12; }
  if (rim) { lean.x -= rim[0] * 0.1 * exposure; lean.z -= rim[1] * 0.1 * exposure; }
  lean.x += (rng() - 0.5) * 0.12; lean.z += (rng() - 0.5) * 0.12;
  if (lean.length() > 0.38) lean.setLength(0.38);

  // the crown envelope: a dome, wider than tall, reaching as far in each direction as there is room (and further
  // out over water), its middle shifted the way the tree leans
  const reachTo = (k: number) => {
    const a = k / ROOM_DIRS * Math.PI * 2;
    let r = R0 * (1 + 0.1 * Math.sin(a * 2 + gene.twist) + 0.08 * Math.sin(a * 3 + gene.twist * 2));
    if (water) r *= 1 + 0.25 * Math.max(0, Math.cos(a) * water[0] + Math.sin(a) * water[1]) * (1 - water[2] / 2.6);
    if (rim) r *= 1 - 0.3 * exposure * Math.max(0, Math.cos(a) * rim[0] + Math.sin(a) * rim[1]); // shorn on the windward side
    return Math.max(R0 * 0.35, Math.min(r, room[k] + 0.15));
  };
  const reach = Array.from({ length: ROOM_DIRS }, (_, k) => reachTo(k));
  const reachAt = (a: number) => {
    const f = ((a / (Math.PI * 2)) % 1 + 1) % 1 * ROOM_DIRS, k = Math.floor(f), t = f - k;
    return reach[k % ROOM_DIRS] * (1 - t) + reach[(k + 1) % ROOM_DIRS] * t;
  };
  const cx = lean.x * H * 0.55, cz = lean.z * H * 0.55;
  const yc = Math.max(bole + 0.35, H * (0.58 + 0.08 * forest)), hyTop = (H - yc) * gene.flat, hyBot = yc - bole * 0.6;
  /** How far out a point is in the envelope (1 = on its surface). */
  const env = (p: THREE.Vector3) => {
    const dx = p.x - cx, dz = p.z - cz, v = (p.y - yc) / (p.y > yc ? hyTop : hyBot);
    return Math.hypot(Math.hypot(dx, dz) / reachAt(Math.atan2(dz, dx)), v);
  };

  // ---------- growing ----------
  const K: Skeleton = { pos: [], parent: [], order: [], along: [], radius: [], limbs: [], isRoot: [] };
  const node = (p: THREE.Vector3, parent: number, order: number, along: number) => {
    K.pos.push(p.clone()); K.parent.push(parent); K.order.push(order); K.along.push(along); K.radius.push(0); K.isRoot.push(false);
    return K.pos.length - 1;
  };
  const tmp = v3(), side = v3(), axis = v3(), q = new THREE.Quaternion();

  /** Grow one limb from node `from` along `dir` for about `len`, putting out side limbs as it goes. */
  const grow = (from: number, dir0: THREE.Vector3, len: number, order: number) => {
    const dir = dir0.clone().normalize(), p = K.pos[from].clone(), nodes = [from], step = STEP[order];
    const steps = Math.max(2, Math.round(len / step));
    const ph = [rng() * 6.3, rng() * 6.3, rng() * 6.3], freq = 0.9 + rng() * 0.8;
    let flip = rng() < 0.5 ? 1 : -1, phi = rng() * Math.PI * 2, nextSide = START[order] * len + SPACING[order] * rng();
    let prev = from;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      // a slow wander, plus small kinks in the young wood (each season's shoot sets off a little differently)
      const w = gene.wander * [0.45, 1, 0.8, 0.6, 0.5][order];
      dir.x += Math.sin(s * freq + ph[0]) * w * 0.35; dir.z += Math.sin(s * freq * 1.3 + ph[1]) * w * 0.35;
      dir.y += Math.sin(s * freq * 0.8 + ph[2]) * w * 0.15;
      if (order >= 3) { dir.x += (rng() - 0.5) * 0.28; dir.y += (rng() - 0.5) * 0.16; dir.z += (rng() - 0.5) * 0.28; }
      // old wood keeps reaching up; young wood droops toward its tip
      // the scaffolds rise, then arch outward into the umbrella
      if (order === 0) dir.y += 0.05;
      else if (order === 1) dir.y += t < 0.4 ? 0.04 : -0.07 * (t - 0.4);
      else dir.y -= gene.droop * (0.25 + t) * (order >= 3 ? 0.8 : 0.5);
      // light: toward the open side
      dir.x += lean.x * 0.05; dir.z += lean.z * 0.05;
      // near the envelope, turn back in (and over the top, down) rather than poke out
      const e = env(p);
      if (e > 0.88 && order > 0) {
        tmp.set(cx - p.x, (yc - p.y) * 0.6, cz - p.z).normalize().multiplyScalar((e - 0.88) * 1.6);
        dir.add(tmp);
      }
      dir.normalize();
      p.addScaledVector(dir, step);
      if (p.y < 0.25 && order > 0) { p.y = 0.25; dir.y = Math.abs(dir.y); } // never into the ground
      const n = node(p, prev, order, t);
      nodes.push(n); prev = n;
      if (order > 0 && e > 1.06) break; // reached the outside of the crown
      // side limbs, each turned on around the limb from the last (≈137°), splayed out and leveled toward the horizontal
      if (order === 0 || order >= maxOrder) continue;
      while (s * step >= nextSide && nextSide < len * 0.97) {
        nextSide += SPACING[order] * (0.75 + 0.5 * rng());
        phi += 2.4 + (rng() - 0.5) * 0.6;
        if (rng() > [1, 1, 0.9, 0.62][order]) continue;
        if (order === 1) {
          // scaffolds put out branches all round, each turned on from the last by about 137°
          side.set(1, 0, 0); if (Math.abs(dir.x) > 0.9) side.set(0, 0, 1);
          side.cross(dir).normalize();
          q.setFromAxisAngle(dir, phi); side.applyQuaternion(q);
          if (side.y < -0.45 && rng() < 0.8) continue; // few hang straight down
        } else {
          // branches and twigs spread flat, left and right in turn, tilted a little up: layered sprays
          flip = -flip;
          side.crossVectors(dir, UPV); if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
          side.normalize().multiplyScalar(flip);
          axis.crossVectors(side, dir).normalize(); if (axis.y < 0) axis.negate();
          const tilt = 0.3 + (rng() - 0.5) * 0.5;
          side.multiplyScalar(Math.cos(tilt)).addScaledVector(axis, Math.sin(tilt)).normalize();
        }
        const splay = SPLAY[order] * (0.8 + 0.4 * rng());
        axis.crossVectors(dir, side).normalize();
        const cd = dir.clone().applyQuaternion(q.setFromAxisAngle(axis, splay));
        // branches spread outward and level out; ones growing back into the crown mostly die off
        if (order >= 1) cd.y = cd.y * 0.55 + 0.08;
        const outward = (cd.x * (p.x - cx) + cd.z * (p.z - cz)) / (Math.hypot(p.x - cx, p.z - cz) + 1e-3);
        if (outward < -0.35 && rng() < 0.45) continue;
        const remain = 1 - Math.min(1, nextSide / len);
        const cl = len * RATIO[order] * (0.7 + 0.6 * rng()) * (0.45 + 0.75 * Math.sin(Math.PI * Math.min(1, 0.25 + remain * 0.85)));
        if (cl < 0.07) continue;
        grow(n, cd, cl, order + 1);
      }
    }
    K.limbs.push({ order, nodes });
    return prev;
  };

  // the trunk, leaning, then splitting into its scaffold limbs at the bole
  const base = node(new THREE.Vector3(0, -0.12, 0), -1, 0, 0);
  const trunkDir = new THREE.Vector3(lean.x * 0.9, 1, lean.z * 0.9).normalize();
  const top = grow(base, trunkDir, bole + 0.12, 0);
  const forkAt = K.pos[top];
  for (let k = 0; k < gene.scaffolds; k++) {
    const a = gene.twist + k / gene.scaffolds * Math.PI * 2 + (rng() - 0.5) * 0.9;
    // aim for a point in the upper crown on that side (as far out as the envelope lets it)
    const r = reachAt(a) * (0.55 + 0.25 * rng()), y = yc + hyTop * (0.05 + 0.35 * rng());
    const target = new THREE.Vector3(cx + Math.cos(a) * r, y, cz + Math.sin(a) * r);
    const d = target.clone().sub(forkAt), splay = Math.atan2(Math.hypot(d.x, d.z), d.y);
    const want = gene.splay + (rng() - 0.5) * 0.3;
    // between the straight line to it and the tree's own habit
    const ang = splay * 0.5 + want * 0.5, ha = Math.atan2(d.z, d.x);
    const dir = new THREE.Vector3(Math.cos(ha) * Math.sin(ang), Math.cos(ang), Math.sin(ha) * Math.sin(ang));
    grow(top, dir, d.length() * (1.05 + 0.15 * rng()), 1);
  }
  // inner shoots fill the crown's middle (seen from above, it would otherwise open like a vase): a leader carrying
  // on up from the fork in most trees, a shorter one in the rest
  grow(top, new THREE.Vector3(lean.x + (rng() - 0.5) * 0.3, 1, lean.z + (rng() - 0.5) * 0.3), (H - forkAt.y) * (rng() < 0.6 ? 0.8 : 0.5), 1);

  // ---------- thickness: each limb as thick as all it carries ----------
  const n = K.pos.length, acc = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    const r = acc[i] > 0 ? Math.pow(acc[i], 1 / PIPE) : TIP_R;
    K.radius[i] = r;
    if (K.parent[i] >= 0) acc[K.parent[i]] += Math.pow(r, PIPE);
  }
  // a little thicker overall (it reads at a distance), and flaring into the roots at the foot
  for (let i = 0; i < n; i++) {
    const y = K.pos[i].y;
    // (a tree grown with one order of twigs fewer carries as much wood: thicken it back to its true girth)
    const girth = (K.order[i] <= 1 ? 1.45 : 1.2) * (maxOrder < MAX_ORDER && K.order[i] <= 2 ? 1.55 : 1);
    K.radius[i] = Math.max(MIN_R[K.order[i]], K.radius[i] * girth) * (K.order[i] === 0 ? 1 + 0.75 * Math.exp(-Math.max(0, y) / 0.14) : 1);
  }

  // ---------- roots: a few showing at the foot, the longest downhill ----------
  const roots = 3 + Math.floor(rng() * 3), dh = site ? Math.hypot(...site.downhill) : 0;
  for (let k = 0; k < roots; k++) {
    const a = gene.twist * 1.7 + k / roots * Math.PI * 2 + (rng() - 0.5) * 0.8;
    const downhill = site && dh > 0.02 ? Math.max(0, (Math.cos(a) * site.downhill[0] + Math.sin(a) * site.downhill[1]) / dh) : 0;
    const len = (0.28 + 0.2 * rng()) * (1 + downhill * Math.min(1, dh * 2)), r0 = K.radius[base] * (0.38 + 0.15 * rng());
    const nodes = [base], steps = 4;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps, p = new THREE.Vector3(Math.cos(a) * len * t, 0.06 * (1 - t) - 0.05 * t * t - downhill * dh * len * t * 0.5, Math.sin(a) * len * t);
      const i = node(p, nodes[nodes.length - 1], 1, t);
      K.radius[i] = Math.max(0.012, r0 * (1 - t * 0.85)); K.isRoot[i] = true;
      nodes.push(i);
    }
    K.limbs.push({ order: 1, nodes, root: true });
  }

  return { K, sprays: grownSprays(K, rng), twist: gene.twist };
}

/**
 * Dress a grown tree in wood and blossom, stretched to its height and spread: the skeleton and sprays scale up
 * (and out) from the foot, the limbs thicken a little with the size, the roots stay as they are. `reshape` does
 * it again in place (a drag on the tree's handles).
 */
function dress(g: Grown, shape?: Shape): Model {
  const S = TUNE.trees.scale, K = g.K;
  const outer = new THREE.Group(), root = new THREE.Group();
  outer.add(root);
  root.scale.setScalar(S);
  // trunk and limbs; the twigs (a pixel thin: they cast no shadow worth its cost); and the finest twigs, which
  // are hidden inside the blossom or leaves and only drawn when the tree stands bare
  const bark = new THREE.Mesh(undefined, barkMat), twigs = new THREE.Mesh(undefined, barkMat), fine = new THREE.Mesh(undefined, barkMat);
  const crown = new THREE.Mesh(undefined, bloomMat);
  crown.name = 'crown';
  root.add(bark, twigs, fine, crown);
  bark.castShadow = bark.receiveShadow = true;
  twigs.receiveShadow = fine.receiveShadow = true;
  // the crown casts its shade but doesn't take its own: a mass of small sprays would fleck itself grey all over
  // (its shading is baked instead: darker under and inside)
  crown.castShadow = true;
  const model: Model = {
    root: outer, lights: [],
    recolor: (s: Season) => { bloomMat.color.set(s.oak); crown.visible = s.snow < 0.5; fine.visible = !crown.visible; },
    reshape: (to: Shape) => {
      const h = clampShape(to.h, 'h'), sp = clampShape(to.s, 's');
      const pos = K.pos.map((p, i) => K.isRoot[i] ? p : v3(p.x * sp, p.y * h, p.z * sp));
      const girth = Math.pow((h + sp) / 2, 0.6), rad = K.radius.map((r, i) => K.order[i] <= 2 ? r * girth : r);
      for (const [mesh, geo] of [
        [bark, tubes(K, pos, rad, g.twist, o => o <= 2)], [twigs, tubes(K, pos, rad, g.twist, o => o === 3)],
        [fine, tubes(K, pos, rad, g.twist, o => o >= 4)], [crown, sprayMesh(g.sprays, h, sp)],
      ] as const) { mesh.geometry.dispose(); mesh.geometry = geo; }
      crown.geometry.computeBoundingBox();
      const bb = crown.geometry.boundingBox!;
      model.crown = bb.isEmpty() ? undefined : {
        x: (bb.min.x + bb.max.x) / 2 * S, z: (bb.min.z + bb.max.z) / 2 * S,
        r: Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2 * S, top: bb.max.y * S,
      };
      // the whole tree's extent (for the handles' box)
      const box = new THREE.Box3();
      for (const m of [bark, crown]) { m.geometry.computeBoundingBox(); box.union(m.geometry.boundingBox!); }
      box.min.multiplyScalar(S); box.max.multiplyScalar(S);
      model.box = box;
    },
  };
  // the roots from above, carried on under the soil well past what shows (twice as far again), wandering and
  // thinning out (a path worn over one bares it)
  model.roots = K.limbs.filter((l) => l.root).map((l, n) => {
    const pts = l.nodes.map((i) => [K.pos[i].x * S, K.pos[i].z * S, K.radius[i] * S]);
    const [ax, az] = pts[pts.length - 2], [bx, bz, br] = pts[pts.length - 1], len = Math.hypot(bx - pts[0][0], bz - pts[0][1]);
    let ux = (bx - ax) / (Math.hypot(bx - ax, bz - az) || 1), uz = (bz - az) / (Math.hypot(bx - ax, bz - az) || 1), x = bx, z = bz;
    for (let k = 1; k <= 5; k++) {
      const turn = Math.sin(g.twist * 5 + n * 2.3 + k * 1.7) * 0.35, c = Math.cos(turn), sn = Math.sin(turn);
      [ux, uz] = [ux * c - uz * sn, ux * sn + uz * c];
      x += ux * len * 0.4; z += uz * len * 0.4;
      pts.push([x, z, Math.max(0.01 * S, br * (1 - 0.15 * k))]);
    }
    return pts.flat();
  });
  model.reshape!(shape ?? {});
  return model;
}
const clampShape = (v: number | undefined, k: 'h' | 's') => Math.min(SHAPE_RANGE[k][1], Math.max(SHAPE_RANGE[k][0], v ?? 1));

/** Every limb as a tube through its nodes (cross-sections carried along without twisting), bark coloured. */
function tubes(K: Skeleton, P: readonly THREE.Vector3[], Rad: readonly number[], seed: number, keep: (order: number) => boolean) {
  const pos: number[] = [], nrm: number[] = [], col: number[] = [], idx: number[] = [];
  const t = v3(), nA = v3(), b = v3(), prevT = v3(), c = new THREE.Color(), o = v3();
  for (const limb of K.limbs) {
    if (!keep(limb.order)) continue;
    const nodes = limb.nodes, sides = SIDES[Math.min(limb.order, SIDES.length - 1)], first = pos.length / 3;
    let started = false;
    for (let j = 0; j < nodes.length; j++) {
      const i = nodes[j], p = P[i];
      const a = P[nodes[Math.max(0, j - 1)]], z = P[nodes[Math.min(nodes.length - 1, j + 1)]];
      t.subVectors(z, a).normalize();
      if (!started) {
        nA.set(0, 1, 0); if (Math.abs(t.y) > 0.9) nA.set(1, 0, 0);
        nA.cross(t).normalize(); started = true;
      } else {
        // parallel transport: turn the frame by the rotation taking the last tangent to this one
        const ax = v3().crossVectors(prevT, t), s = ax.length();
        if (s > 1e-5) nA.applyAxisAngle(ax.normalize(), Math.asin(Math.min(1, s)));
        nA.sub(o.copy(t).multiplyScalar(nA.dot(t))).normalize();
      }
      prevT.copy(t);
      b.crossVectors(t, nA);
      // the first ring sits inside the parent limb, as thick as this limb's start
      const r = j === 0 && nodes.length > 1 ? Rad[nodes[1]] * 0.92 : Rad[i];
      const along = limb.root ? 0 : K.along[i];
      for (let s = 0; s < sides; s++) {
        const ang = s / sides * Math.PI * 2;
        o.copy(nA).multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang));
        // bark a little furrowed: the radius wavers around the limb
        const rr = r * (1 + (limb.order <= 1 ? 0.07 * Math.sin(ang * 3 + p.y * 9 + seed) : 0));
        pos.push(p.x + o.x * rr, p.y + o.y * rr, p.z + o.z * rr);
        nrm.push(o.x, o.y, o.z);
        barkColour(c, p, o, limb.order, along, seed);
        col.push(c.r, c.g, c.b);
      }
      if (j > 0) for (let s = 0; s < sides; s++) {
        const a0 = first + (j - 1) * sides + s, a1 = first + (j - 1) * sides + (s + 1) % sides;
        const b0 = a0 + sides, b1 = a1 + sides;
        idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/**
 * Sakura bark: dark grey-brown with pale horizontal bands of lenticels across the trunk and old limbs, redder
 * young twigs, a little moss on the shaded foot of the trunk; darker underneath.
 */
function barkColour(c: THREE.Color, p: THREE.Vector3, n: THREE.Vector3, order: number, along: number, seed: number) {
  if (order >= 3) c.copy(TWIG);
  else c.copy(BARK).lerp(TWIG, order === 2 ? 0.5 * along : 0);
  if (order <= 2) {
    const band = hash3(Math.floor(p.y * 9 + seed), Math.floor(p.x * 3), Math.floor(p.z * 3), 41);
    if (band > 0.72) c.lerp(BARK_LIGHT, 0.55);
  }
  if (order === 0 && p.y < 0.5 && n.z < 0.1 && hash3(Math.floor(p.x * 20), Math.floor(p.y * 20), Math.floor(p.z * 20), 42) < 0.6 * (1 - p.y * 2))
    c.lerp(MOSS, 0.7);
  c.multiplyScalar(0.82 + 0.25 * sstep(-0.6, 0.6, n.y));
}

/**
 * The blossom: the twigs' nodes gathered into small sprays (a spray where several twigs crowd together, nothing
 * where there are none), each a flattened, lumpy cluster sitting on its twigs. Lit as one crown with bumps:
 * normals lean toward the whole crown's, and the underside and inside are darker.
 */
function grownSprays(K: Skeleton, rng: Rng): Spray[] {
  const CELL = 0.3, bins = new Map<string, { x: number; y: number; z: number; n: number }>();
  for (let i = 0; i < K.pos.length; i++) {
    const o = K.order[i];
    if (o < 2 || (o === 2 && K.along[i] < 0.6) || (o === 3 && K.along[i] < 0.3)) continue;
    const p = K.pos[i];
    const key = `${Math.floor(p.x / CELL)},${Math.floor(p.y / (CELL * 0.8))},${Math.floor(p.z / CELL)}`;
    const b = bins.get(key);
    const w = o >= 3 ? 1 : 0.5;
    if (b) { b.x += p.x * w; b.y += p.y * w; b.z += p.z * w; b.n += w; } else bins.set(key, { x: p.x * w, y: p.y * w, z: p.z * w, n: w });
  }
  const out: Spray[] = [];
  for (const b of bins.values()) {
    if (b.n < 1.5 && rng() < 0.55) continue; // a lone twig or two: mostly bare
    const r = Math.min(0.3, 0.09 + 0.048 * Math.sqrt(b.n));
    out.push({ c: new THREE.Vector3(b.x / b.n, b.y / b.n + r * 0.3, b.z / b.n), r, seed: 0, sx: 1, sy: 1 });
  }
  // each its own lumps and flattening
  for (const b of out) { b.seed = Math.floor(rng() * 1e6); b.sx = 1.15 + 0.2 * rng(); b.sy = 0.62 + 0.15 * rng(); }
  return out;
}

/** The sprays as one mesh, stretched with the tree (they grow a little with it, but less than the gaps between them). */
function sprayMesh(sprays: readonly Spray[], h: number, sp: number) {
  const gh = Math.pow(h, 0.5), gs = Math.pow(sp, 0.75);
  const blobs = sprays.map(b => ({ c: v3(b.c.x * sp, b.c.y * h, b.c.z * sp), r: b.r, seed: b.seed, sx: b.sx * gs, sy: b.sy * gh }));
  // the crown as a whole: its middle and extent, for the lighting
  const mid = v3(), ext = v3();
  for (const b of blobs) mid.add(b.c);
  mid.divideScalar(Math.max(1, blobs.length));
  for (const b of blobs) ext.max(v3(Math.abs(b.c.x - mid.x) + b.r, Math.abs(b.c.y - mid.y) + b.r, Math.abs(b.c.z - mid.z) + b.r));
  const pos: number[] = [], nrm: number[] = [], col: number[] = [], idx: number[] = [];
  const w = v3(), qn = v3(), nn = v3();
  for (const b of blobs) {
    const first = pos.length / 3, { seed, sx, sy } = b;
    // the camera looks down on the crown: the sprays on its upper side are rounder, those underneath (in its
    // shade, seen edge-on if at all) and the smallest have fewer faces; none is left out (it looks into the middle)
    const unit = b.r >= 0.15 && b.c.y > mid.y - ext.y * 0.15 ? BLOB_FINE : BLOB_COARSE, up = unit.attributes.position, uIdx = unit.index!;
    for (let i = 0; i < up.count; i++) {
      w.fromBufferAttribute(up, i);
      const lump = 1 + (hash3(Math.round(w.x * 9), Math.round(w.y * 9), Math.round(w.z * 9), seed) - 0.5) * 0.45;
      const x = b.c.x + w.x * b.r * sx * lump, y = b.c.y + w.y * b.r * sy * lump, z = b.c.z + w.z * b.r * sx * lump;
      pos.push(x, y, z);
      // the blob's own normal, leaned toward the crown's
      qn.set((x - mid.x) / ext.x, (y - mid.y) / ext.y, (z - mid.z) / ext.z);
      const depth = qn.length();
      nn.set(w.x / sx, w.y / sy, w.z / sx).normalize().lerp(qn.normalize(), 0.55).normalize();
      nrm.push(nn.x, nn.y, nn.z);
      const ao = (0.74 + 0.26 * sstep(-0.7, 0.4, nn.y)) * (0.8 + 0.2 * sstep(0.45, 0.95, depth));
      col.push(ao, ao, ao);
    }
    for (let k = 0; k < uIdx.count; k++) idx.push(first + uIdx.getX(k));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

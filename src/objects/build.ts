import { TUNE } from '../tune';
import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, SPRITE, SPRITE_COUNT, sstep, toonMat, type Sway } from '../render/shared';
import { atlas, bakeSway, boxGeo, CELLS, colMat, swayMat, texMat, type TexName } from '../render/textures';
import type { Season } from '../world/seasons';
import type { Shape } from './grown';

/**
 * Procedural generators for every placeable object. Each takes a seeded rng, so the same
 * seed always rebuilds the same variant (undo/redo and saves depend on that).
 * Local space: object stands on y = 0, centred on x = z = 0, front faces +Z.
 */
export type Rng = () => number;
export interface Model {
  root: THREE.Group;
  recolor(s: Season): void;
  /** Local points that glow at night (windows, lamps) — used by milestone 4. */
  lights: THREE.Vector3[];
  chimney?: THREE.Vector3;
  /** A signal fire's smoke: where its column starts (local space), rising while the fire burns. */
  plume?: THREE.Vector3;
  /**
   * Moving parts (a shishi-odoshi tipping, water trickling), run each frame with the time in seconds. `burn` is how
   * well an open fire is burning (1 dry; 0 put out by rain; see Objects.update).
   */
  animate?: (t: number, burn?: number) => void;
  /** A grown tree's crown as it came out (world units, offset from where it stands): for the reflections. */
  crown?: { x: number; z: number; r: number; top: number };
  /** A grown tree's extent (world units, relative to where it stands): the box its handles are drawn on. */
  box?: THREE.Box3;
  /**
   * Path connection points at ground-floor doors or their stair feet (local space), with each door's side. `spill`:
   * how much light falls out of it at night (0..1, read each frame; absent: a lived-in house's, always).
   */
  doors?: { at: THREE.Vector3; d: 0 | 1 | 2 | 3; spill?: number }[];
  /** Stretch a grown tree to a height and spread in place (while its handles are dragged). */
  reshape?: (shape: Shape) => void;
  /**
   * A grown tree's surface roots seen from above, each a line of points (x, z, radius; from the foot outward,
   * relative to it), running on under the soil past what shows (a path worn over them bares them there).
   */
  roots?: number[][];
}

const UP = new THREE.Vector3(0, 1, 0), WHITE = new THREE.Color(1, 1, 1);
const tuftMat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });
export const glassMat = new THREE.MeshBasicMaterial({ color: '#f4d48a' });
/** Lamp paper (an andon, a chōchin, a long bridge's lanterns): cream by day, lit at night (main.ts). */
export const lanternPaper = new THREE.MeshBasicMaterial({ color: '#e6d8b8' });

const put = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D, x = 0, y = 0, z = 0) => { o.position.set(x, y, z); parent.add(o); return o; };
const tbox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D) =>
  put(new THREE.Mesh(boxGeo(w, h, d), mat), parent, x, y, z);
const noPick = <T extends THREE.Object3D>(o: T) => { o.raycast = () => {}; o.userData.bb = true; return o; };
const pick = <T>(rng: Rng, xs: readonly T[]) => xs[Math.floor(rng() * xs.length)];

function finish(root: THREE.Group, recolor: (s: Season) => void = () => {}, extra: Partial<Model> = {}): Model {
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && !o.userData.bb) o.castShadow = o.receiveShadow = true; });
  return { root, recolor, lights: [], ...extra };
}

// ---------------- foliage ----------------
// Solid, smooth-shaded volumes: canopies are clusters of lumpy spheres whose normals lean toward the whole
// canopy's normal, so a tree lights as one big form with bumps on it. Occlusion (dark underside, dark creases
// where puffs press together) is baked into vertex colours; leaf clumps and the season's accent flecks are
// painted by the canopy shader.


// one material per kind: the season sets its colour; vertex colours carry only the baked occlusion
/** How each kind gives in a windy day (toonMat's `sway`): pines stand stiff, bamboo bows low. */
const BEND = {
  oak: { bend: 1 }, maple: { bend: 1 }, pine: { bend: 0.4, flutter: 0.4 }, bush: { bend: 0.6, from: 0.1 },
  bamboo: { bend: 0.85, from: 0.1, curve: 0.15 },
} satisfies Record<string, Sway>;
const CANOPY = {
  oak: toonMat({ vertexColors: true, clumps: true, accent: true, sway: BEND.oak }),
  bush: toonMat({ vertexColors: true, clumps: true, accent: true, sway: BEND.bush }),
  pine: toonMat({ vertexColors: true, clumps: true, sway: BEND.pine }),
  maple: toonMat({ vertexColors: true, clumps: true, sway: BEND.maple }),
};

/** Per-vertex baked occlusion. */
interface Paint { ao: Float32Array }

/** Lumpy sphere: each distinct corner pushed in or out a little (consistent across the faces that share it). */
function lumpySphere(r: number, detail: number, rng: Rng, lump: number) {
  const g = mergeVertices(new THREE.IcosahedronGeometry(r, detail).deleteAttribute('uv').deleteAttribute('normal'));
  const p = g.attributes.position, seed = Math.floor(rng() * 1e6), t = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    t.fromBufferAttribute(p, i);
    const f = 1 + (hash3(Math.round(t.x * 40), Math.round(t.y * 40), Math.round(t.z * 40), seed) - 0.5) * 2 * lump;
    p.setXYZ(i, t.x * f, t.y * f, t.z * f);
  }
  g.computeVertexNormals();
  return g;
}

/**
 * A canopy of puffs around `c` filling an ellipsoid with radii `R`. Returns one merged geometry with
 * normals blended toward the canopy normal and the occlusion / accent values for recolouring.
 */
function canopy(rng: Rng, c: THREE.Vector3, R: THREE.Vector3, n: number, puffR: number, blend = 0.25) {
  const parts: THREE.BufferGeometry[] = [], centres: THREE.Vector3[] = [], radii: number[] = [], owner: number[] = [];
  for (let i = 0; i < n; i++) {
    // one big puff on top, the rest around the sides; lower puffs a little smaller
    let d: THREE.Vector3;
    if (i === 0) d = new THREE.Vector3(0, 0.35, 0);
    else { const a = (i / (n - 1)) * Math.PI * 2 + rng() * 0.7, y = -0.35 + rng() * 0.9; d = new THREE.Vector3(Math.cos(a) * 0.7, y, Math.sin(a) * 0.7); }
    const r = puffR * (i === 0 ? 1.15 : 0.85 + rng() * 0.3) * (1 - Math.max(0, -d.y) * 0.35);
    const g = lumpySphere(r, 2, rng, TUNE.trees.lumps);
    const at = new THREE.Vector3(c.x + d.x * R.x * 0.66, c.y + d.y * R.y * 0.66, c.z + d.z * R.z * 0.66);
    g.translate(at.x, at.y, at.z);
    parts.push(g); centres.push(at); radii.push(r);
    for (let k = 0; k < g.attributes.position.count; k++) owner.push(i);
  }
  const g = mergeGeometries(parts)!;
  const p = g.attributes.position, nrm = g.attributes.normal, count = p.count;
  const paint: Paint = { ao: new Float32Array(count) };
  const q = new THREE.Vector3(), nc = new THREE.Vector3(), np = new THREE.Vector3(), w = new THREE.Vector3();
  rng(); // keeps later draws (and so every tree's shape) as they were
  for (let i = 0; i < count; i++) {
    // crease: how close this point is to another puff's surface (dark where puffs press together)
    w.fromBufferAttribute(p, i);
    let near = Infinity;
    for (let j = 0; j < centres.length; j++) if (j !== owner[i]) near = Math.min(near, w.distanceTo(centres[j]) / radii[j]);
    const crease = 0.55 + 0.45 * sstep(1.0, 1.45, near);
    q.fromBufferAttribute(p, i).sub(c).divide(R);       // position in unit-canopy space
    nc.copy(q).normalize();
    np.fromBufferAttribute(nrm, i).lerp(nc, blend).normalize();
    nrm.setXYZ(i, np.x, np.y, np.z);
    // dark underneath, and dark where a point sits inside the canopy (pressed between puffs)
    const under = 0.6 + 0.4 * sstep(-0.75, 0.45, nc.y), inner = 0.68 + 0.32 * sstep(0.62, 1.0, q.length());
    paint.ao[i] = under * inner * crease;
  }
  g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
  return { geo: g, paint };
}

/** Bake the occlusion into vertex colours once; the season only recolours the kind's shared material. */
function painter(geo: THREE.BufferGeometry, paint: Paint, kind: 'oak' | 'bush' | 'pine' | 'maple') {
  const col = geo.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, paint.ao[i], paint.ao[i], paint.ao[i]);
  return (S: Season) => { CANOPY[kind].color.set(S[kind]); };
}

function trunk(root: THREE.Group, rBottom: number, rTop: number, h: number, bark: THREE.Material) {
  put(new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 8), bark), root, 0, h / 2 - 0.1, 0);
}
function branch(parts: THREE.BufferGeometry[], from: THREE.Vector3, to: THREE.Vector3, radius: number) {
  const d = to.clone().sub(from), g = new THREE.CylinderGeometry(radius * 0.55, radius, d.length(), 6);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize()));
  g.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  parts.push(g);
}

export function oak(rng: Rng): Model {
  const outer = new THREE.Group(), root = put(new THREE.Group(), outer);
  const T = TUNE.trees;
  root.scale.setScalar(T.scale);
  // Sakura: an open, spreading crown above a forked dark trunk.
  const s = 0.6 + rng() * 0.25, th = (1.1 + 0.8 * s) * T.trunk;
  const cx = (rng() - 0.5) * 0.2, cz = (rng() - 0.5) * 0.2;
  const R = new THREE.Vector3(1.65 * s * (0.9 + rng() * 0.2), 0.86 * s * (0.9 + rng() * 0.2), 1.65 * s * (0.9 + rng() * 0.2)).multiplyScalar(1.12 * T.crown);
  const c = new THREE.Vector3(cx, th + R.y * 0.75, cz);
  const bark = swayMat('#ffffff', BEND.oak, 'bark');
  trunk(root, 0.24 * s, 0.14 * s, th + 0.6 * s, bark);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.2 * s, 0.36 * s, 0.32, 8), texMat('bark')), root, 0, 0.06, 0); // root flare
  // two limbs fork from the top of the trunk into the crown
  for (const sgn of [1, -1]) {
    const limb = put(new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.1 * s, 0.9 * s, 6), bark), root, sgn * 0.2 * s, th + 0.05, 0.05 * sgn);
    limb.rotation.z = -sgn * 0.6; limb.rotation.y = rng() * Math.PI;
  }
  const branches: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 7; k++) {
    const a = k * Math.PI * 2 / 7 + rng() * 0.2, reach = (0.8 + rng() * 0.42) * s;
    const elbow = new THREE.Vector3(Math.cos(a) * reach * 0.44, th + 0.4 * s, Math.sin(a) * reach * 0.44);
    const tip = new THREE.Vector3(Math.cos(a) * reach, th + (0.65 + rng() * 0.3) * s, Math.sin(a) * reach);
    branch(branches, new THREE.Vector3(0, th - 0.12, 0), elbow, 0.09 * s);
    branch(branches, elbow, tip, 0.052 * s);
  }
  root.add(new THREE.Mesh(mergeGeometries(branches)!, bark));
  const { geo, paint } = canopy(rng, c, R, Math.max(4, Math.round(11 * T.puffs)), 0.72 * s * T.crown);
  const leaves = new THREE.Mesh(geo, CANOPY.oak);
  root.add(leaves);
  const recolor = painter(geo, paint, 'oak');
  return finish(bakeSway(outer), (season) => { recolor(season); leaves.visible = season.snow < 0.5; });
}

/** Japanese maple: a lower, wide canopy with several visible arms and warm autumn colour. */
export function maple(rng: Rng): Model {
  const outer = new THREE.Group(), root = put(new THREE.Group(), outer);
  root.scale.setScalar(TUNE.trees.scale * 0.9);
  const s = 0.86 + rng() * 0.25, h = 1.55 * s * TUNE.trees.trunk;
  const bark = swayMat('#ffffff', BEND.maple, 'bark');
  trunk(root, 0.2 * s, 0.1 * s, h, bark);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + rng() * 0.35, len = (0.75 + rng() * 0.35) * s;
    const limb = put(new THREE.Mesh(new THREE.CylinderGeometry(0.055 * s, 0.1 * s, len, 6), bark), root,
      Math.cos(a) * len * 0.35, h + len * 0.3, Math.sin(a) * len * 0.35);
    limb.rotation.z = -Math.cos(a) * 0.65; limb.rotation.x = Math.sin(a) * 0.65;
  }
  const branches: THREE.BufferGeometry[] = [];
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3 + rng() * 0.22, reach = (0.7 + rng() * 0.3) * s;
    const elbow = new THREE.Vector3(Math.cos(a) * reach * 0.5, h + 0.18 * s, Math.sin(a) * reach * 0.5);
    branch(branches, new THREE.Vector3(0, h - 0.2, 0), elbow, 0.075 * s);
    branch(branches, elbow, new THREE.Vector3(Math.cos(a) * reach, h + 0.5 * s, Math.sin(a) * reach), 0.045 * s);
  }
  root.add(new THREE.Mesh(mergeGeometries(branches)!, bark));
  const c = new THREE.Vector3(0, h + 0.5 * s, 0), R = new THREE.Vector3(1.3 * s * TUNE.trees.crown, 0.57 * s * TUNE.trees.crown, 1.25 * s * TUNE.trees.crown);
  const { geo, paint } = canopy(rng, c, R, Math.max(5, Math.round(9 * TUNE.trees.puffs)), 0.59 * s * TUNE.trees.crown, 0.3);
  const leaves = new THREE.Mesh(geo, CANOPY.maple); root.add(leaves);
  const recolor = painter(geo, paint, 'maple');
  return finish(bakeSway(outer), (season) => { recolor(season); leaves.visible = season.snow < 0.5; });
}

export function bush(rng: Rng): Model {
  const root = new THREE.Group(), s = (0.8 + rng() * 0.35) * TUNE.trees.crown;
  const c = new THREE.Vector3(0, 0.34 * s, 0), R = new THREE.Vector3(0.55 * s * (1 + rng() * 0.3), 0.4 * s, 0.55 * s * (1 + rng() * 0.3));
  const { geo, paint } = canopy(rng, c, R, Math.max(3, Math.round(5 * TUNE.trees.puffs)), 0.32 * s);
  root.add(new THREE.Mesh(geo, CANOPY.bush));
  const petals: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 18; i++) {
    const a = rng() * Math.PI * 2, r = (0.25 + rng() * 0.7) * R.x;
    petals.push(new THREE.IcosahedronGeometry(0.045 + rng() * 0.018, 0)
      .translate(Math.cos(a) * r, c.y + R.y * (0.35 + rng() * 0.65), Math.sin(a) * r));
  }
  const bloom = new THREE.Mesh(mergeGeometries(petals)!, swayMat('#d395a7', BEND.bush)); root.add(bloom);
  const recolor = painter(geo, paint, 'bush');
  return finish(root, (season) => { recolor(season); bloom.visible = season.flowers; });
}

/** Black pine: asymmetrical, cloud-like pads with open space between the branches. */
export function pine(rng: Rng): Model {
  const outer = new THREE.Group(), root = put(new THREE.Group(), outer);
  root.scale.setScalar(TUNE.trees.scale);
  const s = 0.85 + rng() * 0.25, h = 2.8 * s * TUNE.trees.trunk;
  const bark = swayMat('#ffffff', BEND.pine, 'bark');
  trunk(root, 0.22 * s, 0.1 * s, h, bark);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.18 * s, 0.3 * s, 0.28, 8), texMat('bark')), root, 0, 0.05, 0);
  const pads: THREE.BufferGeometry[] = [], paints: number[] = [];
  for (let k = 0; k < 5; k++) {
    const a = k * 2.35 + rng() * 0.55, f = k / 4, reach = (0.65 + (1 - f) * 0.55) * s * TUNE.trees.crown;
    const y = h * (0.58 + f * 0.43), cx = Math.cos(a) * reach * 0.45, cz = Math.sin(a) * reach * 0.45;
    const branch = put(new THREE.Mesh(new THREE.CylinderGeometry(0.045 * s, 0.09 * s, reach, 6), bark), root, cx * 0.55, y - 0.18, cz * 0.55);
    branch.rotation.z = -Math.cos(a) * 0.9; branch.rotation.x = Math.sin(a) * 0.9;
    const { geo, paint } = canopy(rng, new THREE.Vector3(cx, y, cz),
      new THREE.Vector3(reach * 0.76, 0.23 * s, reach * 0.64), 4, 0.28 * s * TUNE.trees.crown, 0.28);
    pads.push(geo); paints.push(...paint.ao);
  }
  const geo = mergeGeometries(pads)!;
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  root.add(new THREE.Mesh(geo, CANOPY.pine));
  return finish(bakeSway(outer), painter(geo, { ao: Float32Array.from(paints) }, 'pine'));
}

/** A few slim segmented culms and narrow leaves, merged into two meshes per cluster. */
export function bamboo(rng: Rng): Model {
  const root = new THREE.Group(), stems: THREE.BufferGeometry[] = [], leaves: THREE.BufferGeometry[] = [];
  const n = 4 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const x = (rng() - 0.5) * 0.65, z = (rng() - 0.5) * 0.65, h = (2.2 + rng() * 1.1) * TUNE.trees.scale;
    stems.push(new THREE.CylinderGeometry(0.035, 0.05, h, 6, 7).translate(x, h / 2, z)); // (in segments, so it curves in the wind)
    for (let j = 1; j < 7; j++) stems.push(new THREE.CylinderGeometry(0.057, 0.057, 0.035, 6).translate(x, h * j / 7, z));
    for (let j = 0; j < 3; j++) {
      const y = h * (0.58 + j * 0.16), a = rng() * Math.PI * 2, reach = 0.3 + rng() * 0.16;
      const g = new THREE.IcosahedronGeometry(0.32, 0);
      g.scale(1.4, 0.34, 0.75).rotateY(a).translate(x + Math.cos(a) * reach, y, z + Math.sin(a) * reach);
      leaves.push(g);
    }
  }
  root.add(new THREE.Mesh(mergeGeometries(stems)!, swayMat('#668454', BEND.bamboo)));
  root.add(new THREE.Mesh(mergeGeometries(leaves)!, swayMat('#426d4c', { ...BEND.bamboo, flutter: 1 })));
  return finish(root);
}

export function rock(rng: Rng): Model {
  const root = new THREE.Group(), n = rng() < 0.45 ? 1 : 2 + Math.floor(rng() * 2);
  const tone = ['#787f78', '#8b9086', '#727c77', '#85877e'][Math.floor(rng() * 4)];
  for (let i = 0; i < n; i++) {
    const r = i === 0 ? 0.26 + rng() * 0.12 : 0.1 + rng() * 0.08;
    const g = lumpySphere(r, 1, rng, 0.16);
    g.scale(1, 0.62, 1); g.computeVertexNormals();
    const a = rng() * Math.PI * 2, d = i === 0 ? 0 : 0.28 + rng() * 0.12;
    const m = put(new THREE.Mesh(g, colMat(tone)), root, Math.cos(a) * d, r * 0.3, Math.sin(a) * d);
    m.rotation.y = rng() * Math.PI;
    if (rng() < 0.8) {
      const moss = lumpySphere(r * 0.7, 0, rng, 0.12);
      moss.scale(1, 0.16, 0.85);
      put(new THREE.Mesh(moss, colMat('#587456')), root, m.position.x - r * 0.1, r * 0.65, m.position.z);
    }
  }
  return finish(root);
}

export function flowers(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<null>(), kind = Math.floor(rng() * CELLS.irises.length);
  const n = Math.round((5 + Math.floor(rng() * 4)) * SPRITE_COUNT);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.45;
    const c = rng() < 0.8 ? CELLS.irises[kind] : pick(rng, CELLS.irises);
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), SPRITE, SPRITE * 2, c, UP, WHITE, true, 1.0);
  }
  root.add(noPick(bb.build(tuftMat)));
  return finish(root, (S) => { root.visible = S.flowers; });
}

export function tallGrass(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<{ v: number }>();
  const n = Math.round((7 + Math.floor(rng() * 5)) * SPRITE_COUNT);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.38;
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), SPRITE, SPRITE * 2,
      rng() < 0.6 ? pick(rng, CELLS.reeds) : pick(rng, CELLS.tall), UP, WHITE, true, 1.4, { v: rng() });
  }
  const mesh = noPick(bb.build(tuftMat));
  root.add(mesh);
  return finish(root, (S) => bb.recolor(mesh, (m, c) => c.set(S.ground).multiplyScalar(0.82 + m.v * 0.16)));
}

// ---------------- buildings and landmarks ----------------
/** Deep two-sided roof with a ridge cap and exposed eaves. */
function gableRoof(g: THREE.Object3D, W: number, D: number, top: number, rise: number, overhang: number, tex: TexName, trim: string, ext = 0.5) {
  const ang = Math.atan2(rise, D / 2), slope = Math.hypot(D / 2, rise) + overhang;
  const wood = colMat(trim), roofTint = tex === 'thatch' ? '#b9ab83' : '#77818a';
  for (const side of [1, -1]) {
    const z = side * (D / 4 + overhang * 0.45), y = top + rise / 2 + 0.02;
    tbox(W + ext, 0.1, slope, texMat(tex, roofTint), 0, y, z, g).rotation.x = side * ang;
    for (const end of [1, -1]) tbox(0.07, 0.16, slope + 0.02, wood, end * (W / 2 + ext / 2 + 0.01), y - 0.01, z, g).rotation.x = side * ang;
    const lipY = y - Math.sin(ang) * slope / 2, lipZ = z + side * Math.cos(ang) * slope / 2;
    tbox(W + ext + 0.08, 0.1, 0.09, wood, 0, lipY - 0.03, lipZ, g);
  }
  tbox(W + ext + 0.12, 0.16, 0.24, texMat(tex, '#899098'), 0, top + rise + 0.08, 0, g);
}
function gable(g: THREE.Object3D, W: number, D: number, top: number, rise: number, mat: THREE.Material) {
  const shape = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, rise)]);
  g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-W / 2, top, 0), mat));
}
/** A tiled roof whose eaves lift at the corners, built as real low-poly slopes rather than flat boxes. */
function curvedRoof(g: THREE.Object3D, W: number, D: number, top: number, rise: number, overhang: number, lift: number) {
  const hx = W / 2 + overhang, hz = D / 2 + overhang;
  const tile = texMat('tile', '#adb5b4'), trim = colMat('#343b3c');
  const nx = 12, nz = 7;
  for (const side of [-1, 1]) {
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const t = j / nz, x = -hx + i * (2 * hx / nx);
      const y = top + rise * (1 - t) - 0.08 * t + lift * Math.pow(Math.abs(x) / hx, 4) * t * t;
      pos.push(x, y, side * hz * t); uv.push((x + hx) / 2, t * hz / 2);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if (side > 0) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    g.add(new THREE.Mesh(geo, tile));
    for (let i = 0; i < nx; i++) {
      const x0 = -hx + i * (2 * hx / nx), x1 = -hx + (i + 1) * (2 * hx / nx);
      const y0 = top - 0.08 + lift * Math.pow(Math.abs(x0) / hx, 4), y1 = top - 0.08 + lift * Math.pow(Math.abs(x1) / hx, 4);
      tbox(x1 - x0 + 0.01, 0.11, 0.12, trim, (x0 + x1) / 2, (y0 + y1) / 2 - 0.04, side * hz, g)
        .rotation.z = Math.atan2(y1 - y0, x1 - x0);
    }
  }
  tbox(2 * hx + 0.12, 0.16, 0.22, trim, 0, top + rise + 0.05, 0, g);
  for (const x of [-hx + 0.1, hx - 0.1]) {
    put(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.18, 8).rotateZ(Math.PI / 2), trim), g, x, top + rise + 0.06, 0);
  }
}
/** Lower lean-to roof across a house's front porch. */
function porchRoof(g: THREE.Object3D, W: number, zBack: number, zFront: number, yBack: number, yFront: number) {
  const nx = 8, nz = 4, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const t = j / nz, x = (i / nx - 0.5) * W;
    pos.push(x, yBack + (yFront - yBack) * t + 0.1 * Math.pow(Math.abs(x) / (W / 2), 4) * t * t, zBack + (zFront - zBack) * t);
    uv.push(i * W / nx / 2, j * (zFront - zBack) / nz / 2);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, texMat('tile', '#9da8a8')));
  tbox(W + 0.08, 0.11, 0.12, colMat('#3e3a34'), 0, yFront + 0.01, zFront, g);
}
/** A pale sliding panel behind a dark timber lattice. */
function shoji(g: THREE.Object3D, x: number, y: number, z: number, w: number, h: number) {
  const timber = colMat('#463a30');
  tbox(w, h, 0.045, glassMat, x, y, z, g);
  for (const sx of [-1, 0, 1]) tbox(0.045, h + 0.04, 0.06, timber, x + sx * w / 2, y, z + 0.04, g);
  for (const sy of [-1, 0, 1]) tbox(w + 0.06, 0.04, 0.06, timber, x, y + sy * h / 2, z + 0.04, g);
}

/** Two-level minka: offset upper room, layered tiled roofs and a sheltered timber porch. */
export function cottage(rng: Rng): Model {
  const root = new THREE.Group(), W = 2.8, D = 2.2, base = 0.27, lowerH = 1.26;
  const timber = colMat(pick(rng, ['#584532', '#4c3c30', '#624b36'])), wall = texMat('plaster', '#d7d1bf');
  tbox(W + 0.18, base, D + 0.22, texMat('stone', '#999b91'), 0, base / 2, 0, root);
  tbox(W, lowerH, D, wall, 0, base + lowerH / 2, 0, root);
  for (const side of [-1, 1]) {
    const x = side * (W / 2 + 0.035);
    for (const z of [-D / 2 + 0.08, -0.35, 0.35, D / 2 - 0.08])
      tbox(0.09, lowerH + 0.04, 0.1, timber, x, base + lowerH / 2, z, root);
    for (const y of [base + 0.12, base + lowerH - 0.13]) tbox(0.1, 0.08, D + 0.08, timber, x, y, 0, root);
    tbox(0.055, 0.55, 0.57, glassMat, x, base + 0.74, -0.73, root);
    tbox(0.075, 0.59, 0.045, timber, x + side * 0.025, base + 0.74, -0.73, root);
    tbox(0.075, 0.045, 0.61, timber, x + side * 0.025, base + 0.74, -0.73, root);
  }
  for (const x of [-W / 2, -0.48, 0.48, W / 2]) {
    tbox(0.11, lowerH + 0.08, 0.12, timber, x, base + lowerH / 2, D / 2 + 0.025, root);
  }
  for (const y of [base + 0.14, base + lowerH - 0.1]) tbox(W + 0.12, 0.09, 0.1, timber, 0, y, D / 2 + 0.03, root);
  const lights: THREE.Vector3[] = [];
  for (const x of [-0.93, 0, 0.93]) {
    shoji(root, x, base + 0.67, D / 2 + 0.045, 0.76, 0.95);
    lights.push(new THREE.Vector3(x, base + 0.7, D / 2 + 0.14));
  }
  // Raised engawa and posts that visibly support the lower eaves.
  tbox(W + 0.44, 0.1, 0.54, texMat('planks', '#aa8866'), 0, base + 0.06, D / 2 + 0.29, root);
  for (const x of [-1.47, 1.47]) tbox(0.09, 1.28, 0.09, timber, x, base + 0.69, D / 2 + 0.43, root);
  tbox(0.75, 0.12, 0.38, texMat('stone'), 0, 0.06, D / 2 + 0.68, root);
  porchRoof(root, W + 0.55, 0.45, D / 2 + 0.7, base + lowerH + 0.22, base + lowerH - 0.16);

  const upper = put(new THREE.Group(), root, 0, 0, -0.28), uw = 2.28, ud = 1.54, uh = 0.78, uy = base + lowerH;
  tbox(uw, uh, ud, wall, 0, uy + uh / 2, 0, upper);
  for (const x of [-uw / 2, 0, uw / 2]) tbox(0.1, uh + 0.07, 0.11, timber, x, uy + uh / 2, ud / 2 + 0.02, upper);
  tbox(uw + 0.12, 0.1, 0.1, timber, 0, uy + 0.12, ud / 2 + 0.025, upper);
  for (const x of [-0.55, 0.55]) {
    shoji(upper, x, uy + 0.46, ud / 2 + 0.035, 0.68, 0.52);
    lights.push(new THREE.Vector3(x, uy + 0.46, ud / 2 - 0.28 + 0.12));
  }
  // Timber frames and a small side shoji keep the visible gable wall from reading as plain plaster.
  for (const side of [-1, 1]) {
    const x = side * (uw / 2 + 0.035);
    for (const z of [-ud / 2 + 0.09, ud / 2 - 0.09]) tbox(0.08, uh + 0.04, 0.09, timber, x, uy + uh / 2, z, upper);
    tbox(0.09, 0.07, ud, timber, x, uy + 0.13, 0, upper);
    tbox(0.055, 0.43, 0.65, glassMat, x, uy + 0.46, 0, upper);
    for (const z of [-0.34, 0, 0.34]) tbox(0.075, 0.48, 0.045, timber, x + side * 0.025, uy + 0.46, z, upper);
    tbox(0.075, 0.045, 0.72, timber, x + side * 0.025, uy + 0.46, 0, upper);
  }
  const roofTop = uy + uh, rise = 0.64 * TUNE.buildings.roofPitch;
  gable(upper, uw, ud, roofTop, rise, wall);
  curvedRoof(upper, uw, ud, roofTop, rise, 0.36, 0.07);
  return finish(root, undefined, { lights });
}

/** Kura: pale storehouse walls, heavy tiled roof, dark double doors and iron fittings. */
export function barn(rng: Rng): Model {
  const root = new THREE.Group(), W = 2.65, D = 3.35, H = 1.7, base = 0.28;
  const wall = texMat('plaster', pick(rng, ['#d4d4ca', '#e0ded2'])), trim = colMat('#3b3d3c');
  tbox(W + 0.16, base, D + 0.16, texMat('stone', '#898d89'), 0, base / 2, 0, root);
  tbox(W, H, D, wall, 0, base + H / 2, 0, root);
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) tbox(0.12, H, 0.12, trim, x, base + H / 2, z, root);
  for (const y of [base + 0.18, base + H - 0.18]) tbox(W + 0.08, 0.08, 0.08, trim, 0, y, D / 2 + 0.02, root);
  const door = texMat('planks', '#564b40');
  for (const x of [-0.41, 0.41]) {
    tbox(0.79, 1.28, 0.07, door, x, base + 0.64, D / 2 + 0.045, root);
    for (const y of [base + 0.26, base + 0.69, base + 1.1]) tbox(0.8, 0.06, 0.075, trim, x, y, D / 2 + 0.09, root);
  }
  tbox(0.07, 1.35, 0.1, trim, 0, base + 0.68, D / 2 + 0.1, root);
  for (const x of [-0.55, 0.55]) for (const z of [-0.95, 0.2]) {
    tbox(0.44, 0.38, 0.06, trim, x, base + 1.1, z, root);
    tbox(0.3, 0.26, 0.07, glassMat, x, base + 1.1, z, root);
  }
  const top = base + H, rise = 0.88 * TUNE.buildings.roofPitch;
  gable(root, W, D, top, rise, wall);
  gableRoof(root, W, D, top, rise, 0.34, 'tile', '#3c4144', 0.72);
  return finish(root, undefined, { lights: [new THREE.Vector3(0, base + 1.1, D / 2 + 0.1)] });
}

/** A low tsukubai-style stone basin with bamboo water spout. */
export function well(_rng: Rng): Model {
  const root = new THREE.Group(), stone = texMat('stone', '#8d9489'), bambooMat = colMat('#72825b');
  const bowl = put(new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.33, 10), stone), root, 0, 0.19, 0);
  bowl.rotation.y = Math.PI / 10;
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.04, 10), colMat('#465b5d')), root, 0, 0.38, 0);
  tbox(0.06, 0.63, 0.06, bambooMat, -0.36, 0.32, -0.25, root);
  tbox(0.54, 0.06, 0.06, bambooMat, -0.12, 0.62, -0.25, root);
  for (const [x, z, r] of [[-0.38, 0.3, 0.17], [0.35, 0.22, 0.14], [0.25, -0.37, 0.13]] as const) {
    const g = lumpySphere(r, 1, () => 0.5, 0.08); g.scale(1, 0.5, 1);
    put(new THREE.Mesh(g, stone), root, x, 0.06, z);
  }
  return finish(root);
}

/** Shrine with a deep curved tile roof, dark lattice entrance and a raised worship platform. */
export function shrine(_rng: Rng): Model {
  const root = new THREE.Group(), W = 3.35, D = 2.4, base = 0.68, H = 1.42;
  const timber = colMat('#604737'), dark = colMat('#382f29'), wall = colMat('#4e3d32');
  tbox(W + 0.4, 0.24, D + 0.5, texMat('stone', '#92958e'), 0, 0.12, 0, root);
  tbox(W + 0.15, 0.35, D + 0.16, texMat('planks', '#8d6e50'), 0, base - 0.18, 0, root);
  tbox(W, H, D, wall, 0, base + H / 2, 0, root);
  for (const x of [-W / 2, -0.58, 0.58, W / 2]) {
    tbox(0.14, H + 0.13, 0.14, timber, x, base + H / 2, D / 2 + 0.03, root);
    if (Math.abs(x) > 1) tbox(0.13, H + 0.13, 0.13, timber, x, base + H / 2, -D / 2, root);
  }
  for (const side of [-1, 1]) {
    const x = side * (W / 2 + 0.035);
    for (const z of [-0.68, 0, 0.68]) tbox(0.09, H + 0.08, 0.11, timber, x, base + H / 2, z, root);
    for (const y of [base + 0.24, base + 0.84, base + H - 0.15]) tbox(0.1, 0.07, D + 0.07, dark, x, y, 0, root);
  }
  // Recessed double doors, square lattice and horizontal lintels.
  tbox(1.27, 1.18, 0.08, dark, 0, base + 0.63, D / 2 + 0.06, root);
  for (const x of [-1.15, 1.15]) tbox(0.65, 0.8, 0.08, dark, x, base + 0.84, D / 2 + 0.06, root);
  for (const x0 of [-1.15, 0, 1.15]) {
    const w = x0 === 0 ? 1.2 : 0.62;
    for (let i = 1; i <= 4; i++) tbox(0.05, x0 === 0 ? 1.12 : 0.76, 0.06, timber,
      x0 - w / 2 + i * w / 5, x0 === 0 ? base + 0.64 : base + 0.84, D / 2 + 0.11, root);
    for (let j = 1; j <= 3; j++) tbox(w, 0.05, 0.06, timber, x0,
      (x0 === 0 ? base + 0.08 : base + 0.46) + j * (x0 === 0 ? 0.28 : 0.19), D / 2 + 0.11, root);
  }
  tbox(W + 0.2, 0.16, 0.14, dark, 0, base + H - 0.12, D / 2 + 0.1, root);
  // Worship platform, side rails, front posts and stairs.
  tbox(W + 0.7, 0.13, 0.7, texMat('planks', '#9d7b56'), 0, base + 0.01, D / 2 + 0.35, root);
  for (const x of [-1.86, 1.86]) {
    tbox(0.13, 1.38, 0.13, timber, x, base + 0.69, D / 2 + 0.58, root);
    for (const y of [base + 0.22, base + 0.49]) tbox(0.08, 0.06, 0.58, timber, x, y, D / 2 + 0.3, root);
  }
  for (let i = 0; i < 3; i++) tbox(1.1 + i * 0.12, 0.13, 0.25, texMat('stone'), 0, base - 0.13 - i * 0.13, D / 2 + 0.78 + i * 0.24, root);
  tbox(0.68, 0.33, 0.4, texMat('planks', '#866446'), 0, base + 0.26, D / 2 + 0.63, root);
  for (let i = -2; i <= 2; i++) tbox(0.035, 0.03, 0.36, dark, i * 0.12, base + 0.44, D / 2 + 0.63, root);

  // Rope and white zigzag paper streamers are kept deliberately bold enough for the art resolution.
  const rope = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.22, base + H - 0.35, D / 2 + 0.25),
    new THREE.Vector3(-0.55, base + H - 0.5, D / 2 + 0.27),
    new THREE.Vector3(0, base + H - 0.44, D / 2 + 0.27),
    new THREE.Vector3(0.55, base + H - 0.5, D / 2 + 0.27),
    new THREE.Vector3(1.22, base + H - 0.35, D / 2 + 0.25),
  ]);
  root.add(new THREE.Mesh(new THREE.TubeGeometry(rope, 16, 0.043, 5, false), colMat('#c2ab76')));
  for (const x of [-0.85, -0.3, 0.3, 0.85]) {
    const paper = colMat('#e5e3d9'), y = base + H - 0.52, z = D / 2 + 0.29;
    tbox(0.075, 0.17, 0.03, paper, x, y - 0.08, z, root);
    tbox(0.14, 0.055, 0.03, paper, x + 0.03, y - 0.18, z, root);
    tbox(0.075, 0.17, 0.03, paper, x + 0.06, y - 0.27, z, root);
  }
  const top = base + H, rise = 0.86 * TUNE.buildings.roofPitch;
  gable(root, W, D, top, rise, wall);
  curvedRoof(root, W, D, top, rise, 0.78, 0.34);
  const ridge = colMat('#33393a');
  for (const x of [-2.3, 2.3]) {
    tbox(0.13, 0.42, 0.16, ridge, x, top + rise + 0.18, 0, root).rotation.z = x < 0 ? -0.34 : 0.34;
    tbox(0.24, 0.12, 0.22, ridge, x, top + rise + 0.37, 0, root);
  }
  return finish(root, undefined, { lights: [new THREE.Vector3(0, base + 0.82, D / 2 + 0.13)] });
}

/** A vermilion torii with two posts, a pair of crossbars and a dark curved cap. */
export function torii(_rng: Rng): Model {
  const root = new THREE.Group(), red = colMat('#a94731'), dark = colMat('#333a3a'), stone = texMat('stone', '#838781');
  for (const x of [-0.76, 0.76]) {
    put(new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.15, 8), red), root, x, 1.09, 0);
    put(new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 0.5, 8), stone), root, x, -0.18, 0);
  }
  tbox(1.83, 0.14, 0.15, red, 0, 1.61, 0, root);
  tbox(2.14, 0.2, 0.28, red, 0, 2.17, 0, root);
  tbox(2.32, 0.08, 0.31, dark, 0, 2.31, 0, root);
  for (const x of [-1.12, 1.12]) tbox(0.14, 0.08, 0.31, dark, x, 2.34, 0, root).rotation.z = x > 0 ? -0.16 : 0.16;
  tbox(0.13, 0.32, 0.17, colMat('#d0aa73'), 0, 1.92, 0.13, root);
  return finish(root);
}

/** Stone tōrō: broad cap, open lamp box and a warm light at night. Stands a little over a house door. */
export function lantern(_rng: Rng): Model {
  const root = new THREE.Group(), stone = texMat('stone', '#92958a'), cap = colMat('#6c726d');
  tbox(0.42, 0.12, 0.42, stone, 0, 0.06, 0, root);
  tbox(0.18, 0.75, 0.18, stone, 0, 0.48, 0, root);
  tbox(0.46, 0.1, 0.46, cap, 0, 0.88, 0, root);
  tbox(0.28, 0.27, 0.28, glassMat, 0, 1.06, 0, root);
  for (const x of [-0.17, 0.17]) for (const z of [-0.17, 0.17]) tbox(0.075, 0.3, 0.075, stone, x, 1.06, z, root);
  tbox(0.58, 0.09, 0.58, cap, 0, 1.25, 0, root);
  put(new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.25, 4).rotateY(Math.PI / 4), stone), root, 0, 1.4, 0);
  tbox(0.12, 0.07, 0.12, cap, 0, 1.55, 0, root);
  root.scale.setScalar(0.5);
  return finish(root, undefined, { lights: [new THREE.Vector3(0, 1.06, 0)] });
}

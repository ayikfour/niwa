import * as THREE from 'three';
import { TUNE } from '../tune';
import { bakeSway, colMat, swayMat } from '../render/textures';
import { toonMat, type Sway } from '../render/shared';
import type { Model, Rng } from './build';

const UP = new THREE.Vector3(0, 1, 0);

function put(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z); g.add(mesh); return mesh;
}
function ellipsoid(g: THREE.Object3D, mat: THREE.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number, detail = 1) {
  const mesh = put(g, new THREE.IcosahedronGeometry(1, detail), mat, x, y, z);
  mesh.scale.set(rx, ry, rz); return mesh;
}
function stem(g: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, r: number, mat: THREE.Material, sides = 6, segments = 1) {
  const v = to.clone().sub(from);
  const m = put(g, new THREE.CylinderGeometry(r * 0.7, r, v.length(), sides, segments), mat,
    (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  m.quaternion.setFromUnitVectors(UP, v.normalize()); return m;
}
function blossom(g: THREE.Object3D, x: number, y: number, z: number, r: number, petal: THREE.Material, middle: THREE.Material) {
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * 2 / 5;
    ellipsoid(g, petal, x + Math.cos(a) * r * 0.7, y, z + Math.sin(a) * r * 0.7, r * 0.54, r * 0.32, r * 0.54, 0);
  }
  ellipsoid(g, middle, x, y + r * 0.08, z, r * 0.27, r * 0.2, r * 0.27, 0);
}
function finish(root: THREE.Group, recolor: Model['recolor'] = () => {}): Model {
  root.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, recolor, lights: [] };
}
function seasonalMat(color: string, sway?: Sway) { return toonMat({ color, flat: true, sway: sway ? { flutter: 1, ...sway } : false }); }
/** How each kind gives in a windy day (toonMat's `sway`): the cedar stands stiff, shrubs only shiver. */
const BEND = {
  plum: { bend: 0.8 }, ginkgo: { bend: 0.75 }, cedar: { bend: 0.4, flutter: 0.4 },
  shrub: { bend: 0.5, from: 0.1 }, low: { bend: 0.6, from: 0.05 }, reed: { bend: 1.2, from: 0.05, curve: 0.6 },
} satisfies Record<string, Sway>;
function treeRoot(scale = 1) {
  const outer = new THREE.Group(), tree = new THREE.Group();
  tree.scale.setScalar(TUNE.trees.scale * scale); outer.add(tree);
  return { outer, tree };
}

/** Ume: bent dark boughs with small late-winter and spring blossoms. */
export function plum(rng: Rng): Model {
  const { outer, tree } = treeRoot(0.82), branches = new THREE.Group(), blossoms = new THREE.Group(), leaves = new THREE.Group();
  tree.add(branches, leaves, blossoms);
  const wood = swayMat('#665044', BEND.plum, 'bark'), petal = swayMat('#e6c9d1', { ...BEND.plum, flutter: 1 }), heart = swayMat('#d6b36b', BEND.plum), leaf = seasonalMat('#698c5b', BEND.plum);
  stem(tree, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0.1, 1.5 * TUNE.trees.trunk, 0.02), 0.13, wood, 8);
  for (let i = 0; i < 7; i++) {
    const a = i * Math.PI * 2 / 7 + rng() * 0.25, reach = 0.76 + rng() * 0.37;
    const start = new THREE.Vector3(0.04, 1.05 + rng() * 0.4, 0);
    const elbow = new THREE.Vector3(Math.cos(a) * reach * 0.5, 1.73 + rng() * 0.22, Math.sin(a) * reach * 0.5);
    const tip = new THREE.Vector3(Math.cos(a) * reach, 1.87 + rng() * 0.42, Math.sin(a) * reach);
    stem(branches, start, elbow, 0.065, wood); stem(branches, elbow, tip, 0.037, wood);
    for (let j = 0; j < 5; j++) {
      const t = 0.3 + j * 0.15, x = THREE.MathUtils.lerp(elbow.x, tip.x, t), y = THREE.MathUtils.lerp(elbow.y, tip.y, t), z = THREE.MathUtils.lerp(elbow.z, tip.z, t);
      blossom(blossoms, x, y, z, 0.085 + rng() * 0.025, petal, heart);
      ellipsoid(leaves, leaf, x, y + 0.06, z, 0.14, 0.055, 0.1, 0);
    }
  }
  return finish(bakeSway(outer), s => {
    blossoms.visible = s.label === 'Winter' || s.label === 'Spring';
    leaves.visible = s.label === 'Summer';
    leaf.color.set(s.bush);
  });
}

/** Ginkgo: a rising fan-like crown that changes from green to clear autumn gold. */
export function ginkgo(_rng: Rng): Model {
  const { outer, tree } = treeRoot(0.95), crown = new THREE.Group(), leaf = seasonalMat('#78965e', BEND.ginkgo);
  const bark = swayMat('#78604a', BEND.ginkgo, 'bark');
  tree.add(crown);
  stem(tree, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 2.35 * TUNE.trees.trunk, 0), 0.15, bark, 8);
  for (const [x, y, z, rx, ry] of [
    [-0.72, 2.47, 0, 0.53, 0.58], [0.72, 2.47, 0, 0.53, 0.58],
    [-0.36, 2.9, 0.22, 0.62, 0.59], [0.39, 2.94, -0.16, 0.64, 0.62], [0, 3.3, 0, 0.55, 0.48],
  ] as const) ellipsoid(crown, leaf, x, y, z, rx * TUNE.trees.crown, ry * TUNE.trees.crown, 0.55 * TUNE.trees.crown);
  for (const x of [-0.65, 0.65]) stem(tree, new THREE.Vector3(0, 1.68, 0), new THREE.Vector3(x, 2.47, 0), 0.065, bark);
  return finish(bakeSway(outer), s => {
    crown.visible = s.snow < 0.6;
    leaf.color.set(s.label === 'Autumn' ? '#d5ae46' : s.label === 'Summer' ? '#5e8e52' : '#a5b963');
  });
}

/** Sugi cedar: a tall, narrow evergreen made from staggered, angular foliage tiers. */
export function cedar(rng: Rng): Model {
  const { outer, tree } = treeRoot(1.08), needles = seasonalMat('#52785c', BEND.cedar), bark = swayMat('#78604a', BEND.cedar, 'bark');
  const h = (3.65 + rng() * 0.45) * TUNE.trees.trunk;
  stem(tree, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, h, 0), 0.12, bark, 8);
  for (let k = 0; k < 7; k++) {
    const y = 0.66 + k * (h - 0.75) / 7, width = 1.08 * (1 - k / 8) * TUNE.trees.crown;
    put(tree, new THREE.ConeGeometry(width, 1.12, 7), needles, (rng() - 0.5) * 0.08, y + 0.5, (rng() - 0.5) * 0.08);
  }
  return finish(bakeSway(outer), s => needles.color.set(s.label === 'Winter' ? '#426655' : '#50775b'));
}

/** Camellia: evergreen leaves with large white and crimson blooms in the colder seasons. */
export function camellia(rng: Rng): Model {
  const root = new THREE.Group(), flowers = new THREE.Group(), green = seasonalMat('#345f4c', BEND.shrub);
  const red = swayMat('#d25b50', BEND.shrub), white = swayMat('#f0e6d8', BEND.shrub), gold = swayMat('#e8bf6a', BEND.shrub);
  root.add(flowers);
  for (let i = 0; i < 7; i++) {
    const a = i * Math.PI * 2 / 7, r = i === 0 ? 0 : 0.31 + rng() * 0.09;
    const x = Math.cos(a) * r, z = Math.sin(a) * r, y = 0.35 + rng() * 0.25;
    ellipsoid(root, green, x, y, z, 0.38, 0.33, 0.34);
    if (i % 2 === 0) blossom(flowers, x * 1.45, y + 0.21, z * 1.45, 0.17, i === 0 ? white : red, gold);
  }
  blossom(flowers, 0.18, 0.53, 0.49, 0.2, red, gold);
  return finish(bakeSway(root), s => { green.color.set(s.label === 'Winter' ? '#335a4b' : '#42694d'); flowers.visible = s.label === 'Winter' || s.label === 'Spring'; });
}

/** Ajisai: a broad leaf mound with many clustered blue, violet and pink florets. */
export function hydrangea(rng: Rng): Model {
  const root = new THREE.Group(), flowers = new THREE.Group(), foliage = seasonalMat('#557d55', BEND.shrub); root.add(flowers);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI * 2 / 6, x = Math.cos(a) * 0.3, z = Math.sin(a) * 0.3;
    ellipsoid(root, foliage, x, 0.32, z, 0.37, 0.3, 0.35);
    const petals = swayMat(['#7698c7', '#9d8bc5', '#c89bba'][i % 3], BEND.shrub);
    for (let j = 0; j < 7; j++) {
      const p = j * Math.PI * 2 / 7;
      ellipsoid(flowers, petals, x + Math.cos(p) * 0.15, 0.59 + (j % 3) * 0.055, z + Math.sin(p) * 0.15, 0.11, 0.1, 0.11, 0);
    }
  }
  return finish(bakeSway(root), s => { foliage.color.set(s.bush); flowers.visible = s.label === 'Spring' || s.label === 'Summer'; });
}

/** Low chrysanthemum mounds with distinct late-autumn flower heads. */
export function chrysanthemum(rng: Rng): Model {
  const root = new THREE.Group(), blooms = new THREE.Group(), foliage = seasonalMat('#597a4f', BEND.low); root.add(blooms);
  for (let i = 0; i < 6; i++) {
    const a = i * Math.PI * 2 / 6, x = Math.cos(a) * 0.25, z = Math.sin(a) * 0.25;
    ellipsoid(root, foliage, x, 0.17, z, 0.23, 0.17, 0.23);
    blossom(blooms, x, 0.36 + rng() * 0.04, z, 0.14,
      swayMat(i % 3 === 0 ? '#d6a6ba' : i % 3 === 1 ? '#e4c978' : '#ebe4d0', BEND.low), swayMat('#bb9f57', BEND.low));
  }
  return finish(bakeSway(root), s => { foliage.color.set(s.bush); blooms.visible = s.label === 'Autumn'; });
}

/** Lotus pads float at the solved water surface, with upright summer flowers. */
export function lotus(rng: Rng): Model {
  const root = new THREE.Group(), blooms = new THREE.Group(), pad = seasonalMat('#588b6a'); root.add(blooms);
  for (let i = 0; i < 5; i++) {
    const a = i * Math.PI * 2 / 5 + rng() * 0.3, r = i === 0 ? 0 : 0.3 + rng() * 0.09;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    ellipsoid(root, pad, x, 0.025, z, i === 0 ? 0.27 : 0.25, 0.025, i === 0 ? 0.25 : 0.23);
  }
  for (const [x, z] of [[-0.15, 0.08], [0.27, -0.12]] as const) {
    stem(blooms, new THREE.Vector3(x, 0.02, z), new THREE.Vector3(x, 0.32, z), 0.025, colMat('#638660'));
    for (let k = 0; k < 7; k++) {
      const a = k * Math.PI * 2 / 7;
      const petal = ellipsoid(blooms, colMat(k % 2 ? '#dd9db4' : '#edbdc8'), x + Math.cos(a) * 0.085, 0.38, z + Math.sin(a) * 0.085, 0.075, 0.14, 0.055, 0);
      petal.rotation.z = Math.cos(a) * 0.45; petal.rotation.x = -Math.sin(a) * 0.45;
    }
    ellipsoid(blooms, colMat('#eac779'), x, 0.4, z, 0.055, 0.06, 0.055, 0);
  }
  return finish(root, s => { pad.color.set(s.label === 'Winter' ? '#70806d' : '#538463'); blooms.visible = s.label === 'Summer'; });
}

/** Yoshi reeds: tall bank-side stems, narrow blades and autumn seed plumes. */
export function reeds(rng: Rng): Model {
  const root = new THREE.Group(), green = seasonalMat('#6b8a5a', BEND.reed), plume = seasonalMat('#b19d6f', BEND.reed);
  for (let i = 0; i < 11; i++) {
    const x = (rng() - 0.5) * 0.68, z = (rng() - 0.5) * 0.58, h = 0.8 + rng() * 0.8;
    stem(root, new THREE.Vector3(x, 0, z), new THREE.Vector3(x + (rng() - 0.5) * 0.2, h, z), 0.018, green, 5, 4);
    const leaf = ellipsoid(root, green, x + 0.11, h * 0.5, z, 0.19, 0.035, 0.055, 0);
    leaf.rotation.z = 0.5;
    ellipsoid(root, plume, x, h + 0.06, z, 0.05, 0.18, 0.055, 0);
  }
  return finish(bakeSway(root), s => {
    green.color.set(s.label === 'Autumn' || s.label === 'Winter' ? '#9c9366' : '#64895d');
    plume.color.set(s.label === 'Autumn' ? '#d5bc83' : '#a29b74');
  });
}

/** Brushable, low moss cushions that can sit among stones and along paths. */
export function moss(rng: Rng): Model {
  const root = new THREE.Group(), green = seasonalMat('#5d8153'), light = seasonalMat('#7b9962');
  for (let i = 0; i < 8; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.42;
    ellipsoid(root, i % 3 ? green : light, Math.cos(a) * r, 0.055 + rng() * 0.025, Math.sin(a) * r,
      0.18 + rng() * 0.09, 0.07, 0.16 + rng() * 0.08, 0);
  }
  return finish(root, s => { green.color.set(s.label === 'Winter' ? '#5b7555' : '#5d8250'); light.color.set(s.label === 'Winter' ? '#74866a' : '#83a268'); });
}

/** Sasa: a low spreading understory, distinct from the tall bamboo culms. */
export function sasa(rng: Rng): Model {
  const root = new THREE.Group(), stems = swayMat('#73935d', BEND.low), leaves = seasonalMat('#4f7950', BEND.low);
  for (let i = 0; i < 10; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.46, x = Math.cos(a) * r, z = Math.sin(a) * r;
    const y = 0.24 + rng() * 0.25;
    stem(root, new THREE.Vector3(x, 0, z), new THREE.Vector3(x, y, z), 0.018, stems, 5);
    for (let j = 0; j < 3; j++) {
      const angle = a + j * Math.PI * 2 / 3;
      const leaf = ellipsoid(root, leaves, x + Math.cos(angle) * 0.16, y + 0.03, z + Math.sin(angle) * 0.16, 0.22, 0.035, 0.075, 0);
      leaf.rotation.y = -angle; leaf.rotation.z = (j - 1) * 0.1;
    }
  }
  return finish(bakeSway(root), s => leaves.color.set(s.label === 'Winter' ? '#506f50' : '#4f7950'));
}

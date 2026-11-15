import * as THREE from 'three';
import { TUNE } from '../tune';
import { boxGeo, colMat, texMat } from '../render/textures';
import type { Model, Rng } from './build';

/** Small village and garden structures. Local front is +Z, and every model rests at y = 0. */
const wood = () => texMat('planks', '#77583d');
const darkWood = () => colMat('#4c382c');
const tile = () => texMat('tile', '#778485');
const stone = () => texMat('stone', '#96958a');
const straw = () => texMat('thatch', '#af9760');

function box(g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z); g.add(m); return m;
}
function beam(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, thickness: number, mat: THREE.Material) {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const m = box(g, thickness, a.distanceTo(b), thickness, mid.x, mid.y, mid.z, mat);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}
function roof(g: THREE.Object3D, w: number, d: number, y: number, rise: number, overhang: number, mat: THREE.Material, trim: THREE.Material) {
  const hw = w / 2 + overhang, hd = d / 2 + overhang, slant = Math.hypot(hw, rise);
  for (const side of [-1, 1]) {
    box(g, slant, 0.13, hd * 2, side * hw / 2, y + rise / 2, 0, mat).rotation.z = -side * Math.atan2(rise, hw);
    box(g, 0.1, 0.13, hd * 2 + 0.08, side * hw, y - 0.025, 0, trim);
  }
  box(g, 0.18, 0.17, hd * 2 + 0.15, 0, y + rise, 0, trim);
  for (const z of [-hd, hd]) {
    for (const side of [-1, 1]) {
      const a = new THREE.Vector3(0, y + rise, z);
      const b = new THREE.Vector3(side * hw, y, z);
      beam(g, a, b, 0.09, trim);
    }
  }
}
function finish(root: THREE.Group, recolor: Model['recolor'] = () => {}, lights: THREE.Vector3[] = []): Model {
  root.traverse(o => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return { root, recolor, lights };
}

/** A tiled garden entrance with plaster wall returns, open for a path through its centre. */
export function gardenGate(_rng: Rng): Model {
  const root = new THREE.Group(), timber = darkWood(), plaster = texMat('plaster', '#d8d1be'), cap = tile(), base = stone();
  for (const side of [-1, 1]) {
    box(root, 0.64, 1.12, 0.38, side * 1.42, 0.56, 0, plaster);
    box(root, 0.74, 0.13, 0.52, side * 1.42, 1.18, 0, cap);
    box(root, 0.76, 0.16, 0.56, side * 1.42, 0.08, 0, base);
    box(root, 0.18, 1.76, 0.2, side * 0.95, 0.88, 0, timber);
    box(root, 0.13, 0.21, 0.24, side * 0.95, 1.8, 0, cap);
  }
  box(root, 2.24, 0.18, 0.24, 0, 1.62, 0, timber);
  roof(root, 2.2, 0.72, 1.83, 0.42 * TUNE.buildings.roofPitch, 0.2, cap, timber);
  box(root, 0.28, 0.25, 0.08, 0, 1.53, 0.18, wood());
  return finish(root);
}

/** Open timber pergola; the blossoms withdraw outside the flowering seasons. */
export function wisteriaArbor(rng: Rng): Model {
  const root = new THREE.Group(), timber = wood(), leafMat = colMat('#658453');
  const flowers = new THREE.Group(), leaves = new THREE.Group(); root.add(leaves, flowers);
  for (const x of [-1.25, 1.25]) for (const z of [-0.77, 0.77]) {
    box(root, 0.16, 2.22, 0.16, x, 1.11, z, timber);
    box(root, 0.29, 0.14, 0.29, x, 0.07, z, stone());
  }
  for (const x of [-1.3, -0.65, 0, 0.65, 1.3]) box(root, 0.11, 0.16, 2.05, x, 2.21, 0, timber);
  for (const z of [-0.82, 0, 0.82]) box(root, 2.83, 0.16, 0.11, 0, 2.31, z, timber);
  for (let i = 0; i < 29; i++) {
    const x = (rng() - 0.5) * 2.45, z = (rng() - 0.5) * 1.55, length = 0.25 + rng() * 0.58;
    box(leaves, 0.24 + rng() * 0.16, 0.13, 0.2, x, 2.13, z, leafMat);
    const bloom = colMat(i % 3 === 0 ? '#d3afe6' : i % 3 === 1 ? '#ac7fca' : '#c19bd8');
    for (let k = 0; k < 3; k++) box(flowers, 0.12 - k * 0.02, length / 3, 0.12 - k * 0.02,
      x, 1.96 - (k + 0.5) * length / 3, z, bloom);
  }
  for (const x of [-1.03, -0.62, -0.21, 0.21, 0.62, 1.03]) {
    const bloom = colMat('#c69cdb');
    for (let k = 0; k < 4; k++) box(flowers, 0.12 - k * 0.017, 0.16, 0.12 - k * 0.017,
      x, 1.97 - k * 0.16, 0.8, bloom);
  }
  return finish(root, s => { flowers.visible = s.flowers; leaves.visible = s.snow < 0.75; });
}

/** A roadside counter with noren, stools and a low tiled roof. */
export function teaStall(_rng: Rng): Model {
  const root = new THREE.Group(), timber = wood(), dark = darkWood(), fabric = colMat('#536d77');
  box(root, 2.5, 0.14, 1.4, 0, 0.09, -0.2, stone());
  for (const x of [-1.1, 1.1]) for (const z of [-0.8, 0.65]) box(root, 0.13, 1.92, 0.13, x, 1.01, z, dark);
  box(root, 2.18, 0.12, 0.5, 0, 0.9, 0.56, timber);
  box(root, 2.1, 0.7, 0.1, 0, 0.48, -0.75, timber);
  for (const x of [-0.73, 0, 0.73]) box(root, 0.62, 0.52, 0.055, x, 1.55, 0.77, fabric);
  for (const x of [-0.68, 0.68]) {
    box(root, 0.43, 0.1, 0.43, x, 0.46, 1.12, timber);
    box(root, 0.09, 0.41, 0.09, x, 0.22, 1.12, dark);
  }
  for (const x of [-0.42, 0.46]) {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.2, 8), colMat('#e1d6b7'));
    cup.position.set(x, 1.06, 0.56); root.add(cup);
  }
  roof(root, 2.4, 1.55, 1.98, 0.48 * TUNE.buildings.roofPitch, 0.26, tile(), dark);
  return finish(root);
}

/** A small field tool shelter, with an open front and thick thatch. */
export function fieldShelter(_rng: Rng): Model {
  const root = new THREE.Group(), timber = wood(), frame = darkWood(), earth = texMat('stone', '#8b826d');
  box(root, 2.15, 0.13, 1.8, 0, 0.065, 0, earth);
  for (const x of [-0.94, 0.94]) for (const z of [-0.68, 0.68]) box(root, 0.13, 1.42, 0.13, x, 0.77, z, frame);
  box(root, 2, 1.12, 0.12, 0, 0.66, -0.7, timber);
  for (const x of [-0.94, 0.94]) box(root, 0.12, 1.05, 1.4, x, 0.66, 0, timber);
  for (const z of [-0.4, 0.15]) box(root, 1.95, 0.07, 0.11, 0, 0.33, z, frame);
  box(root, 0.44, 0.57, 0.42, -0.53, 0.4, -0.2, texMat('planks', '#9b7953'));
  beam(root, new THREE.Vector3(0.3, 0.15, 0.5), new THREE.Vector3(0.64, 1.06, -0.55), 0.07, frame);
  roof(root, 2.1, 1.7, 1.49, 0.78 * TUNE.buildings.roofPitch, 0.43, straw(), colMat('#66533b'));
  for (const z of [-1.06, 1.06]) box(root, 2.84, 0.12, 0.1, 0, 1.39, z, colMat('#826846'));
  return finish(root);
}

/** Raised haza poles with pairs of gathered rice sheaves hanging from each crossbar. */
export function riceRack(_rng: Rng): Model {
  const root = new THREE.Group(), timber = darkWood(), grain = straw(), tie = colMat('#7d6d48');
  for (const x of [-1.32, 1.32]) {
    box(root, 0.14, 2.12, 0.14, x, 1.06, 0, timber);
    beam(root, new THREE.Vector3(x, 0.15, -0.48), new THREE.Vector3(x, 1.7, 0), 0.11, timber);
  }
  for (const y of [1.05, 1.8]) box(root, 2.93, 0.12, 0.13, 0, y, 0, timber);
  for (const y of [1.05, 1.8]) for (let i = 0; i < 8; i++) {
    const x = -1.13 + i * 0.32, h = y === 1.8 ? 0.6 : 0.52;
    for (const side of [-1, 1]) {
      const sheaf = new THREE.Mesh(new THREE.ConeGeometry(0.13, h, 6), grain);
      sheaf.rotation.z = side * 0.14;
      sheaf.position.set(x + side * 0.045, y - h / 2 - 0.06, side * 0.11);
      root.add(sheaf);
    }
    box(root, 0.15, 0.055, 0.27, x, y - 0.13, 0, tie);
  }
  return finish(root);
}

/** A compact mill with a paddle wheel over the water in front of its bank-side footprint. */
export function waterwheelShed(_rng: Rng): Model {
  const root = new THREE.Group(), timber = wood(), dark = darkWood(), wall = texMat('planks', '#987b5a');
  box(root, 2.27, 0.17, 1.38, -0.28, 0.09, -0.23, stone());
  box(root, 2.12, 1.45, 1.15, -0.35, 0.88, -0.3, wall);
  for (const x of [-1.4, 0.7]) for (const z of [-0.86, 0.26]) box(root, 0.12, 1.48, 0.12, x, 0.88, z, dark);
  box(root, 0.77, 1.09, 0.07, -0.45, 0.65, 0.31, dark);
  for (const y of [0.31, 0.75, 1.19]) box(root, 0.8, 0.06, 0.09, -0.45, y, 0.36, timber);
  roof(root, 2.2, 1.34, 1.6, 0.53 * TUNE.buildings.roofPitch, 0.31, tile(), dark);
  // The wheel faces the camera from the bank. The rim and paddles protrude into the adjacent water tile.
  const wheel = new THREE.Group(); wheel.position.set(0.82, 0.73, 1.4); root.add(wheel);
  const wheelWood = colMat('#a67e54');
  for (const z of [-0.11, 0.11]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.68, 0.1, 5, 16), wheelWood);
    rim.position.z = z; wheel.add(rim);
  }
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6;
    const spoke = box(wheel, 0.09, 0.64, 0.26, Math.sin(a) * 0.34, Math.cos(a) * 0.34, 0, wheelWood);
    spoke.rotation.z = -a;
    const paddle = box(wheel, 0.36, 0.12, 0.35, Math.sin(a) * 0.72, Math.cos(a) * 0.72, 0, wheelWood);
    paddle.rotation.z = -a;
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.38, 10), dark);
  hub.rotation.x = Math.PI / 2; wheel.add(hub);
  box(root, 0.16, 0.16, 0.95, 0.82, 0.73, 0.78, dark);
  return finish(root);
}

/** A roofed landing whose deck and outer posts reach from a dry bank over the pond. */
export function pondLanding(_rng: Rng): Model {
  const root = new THREE.Group(), timber = wood(), dark = darkWood();
  box(root, 1.88, 0.16, 2.6, 0, 0.39, 0.36, timber);
  for (const z of [-0.73, -0.2, 0.35, 0.9, 1.45]) box(root, 1.86, 0.07, 0.09, 0, 0.49, z, dark);
  for (const x of [-0.79, 0.79]) for (const z of [-0.73, 1.4]) {
    box(root, 0.15, 0.5, 0.15, x, 0.23, z, dark);
  }
  for (const x of [-0.79, 0.79]) for (const z of [-0.73, 0.68]) {
    box(root, 0.12, 1.62, 0.12, x, 1.3, z, timber);
  }
  for (const x of [-0.85, 0.85]) {
    for (const y of [0.72, 1.04]) box(root, 0.07, 0.06, 1.87, x, y, 0.34, dark);
    for (const z of [-0.72, 1.41]) box(root, 0.07, 0.48, 0.07, x, 0.8, z, dark);
  }
  const canopy = new THREE.Group(); canopy.position.z = -0.37; root.add(canopy);
  roof(canopy, 1.83, 1.42, 2.11, 0.47 * TUNE.buildings.roofPitch, 0.24, tile(), dark);
  return finish(root);
}

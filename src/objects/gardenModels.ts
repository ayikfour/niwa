import * as THREE from 'three';
import { colMat, texMat } from '../render/textures';
import { toonMat } from '../render/shared';
import type { Model, Rng, ThingVoice } from './build';

/**
 * Garden water features, after Japanese tea and stroll gardens: a tsukubai (the low stone basin you crouch at,
 * fed by a bamboo pipe), a shishi-odoshi (the bamboo "deer scarer" that fills, tips, pours and knocks back onto
 * its stone) and sawatari-ishi (stepping stones across water). The first two move: `animate` runs each frame.
 */

const UP = new THREE.Vector3(0, 1, 0);
// Stepping stones without the light-band dither: their flat tops light right on a band edge, which dithered
// into an even checker and made them look see-through.
const STEP_TOP = toonMat({ color: '#a6a296', flat: true, ditherScale: 0 }), STEP_SIDE = toonMat({ color: '#5f6460', flat: true, ditherScale: 0 });
const stone = () => texMat('stone', '#a4a69b'), darkStone = () => texMat('stone', '#8a8d84'); // close to the stone lantern's
const bamboo = () => colMat('#8a9a5e'), bambooDark = () => colMat('#5f6d40');
const water = () => colMat('#4f8288'), drop = () => colMat('#c9e6ea'), gravel = () => colMat('#b9b4a0'), moss = () => colMat('#55703f');

function put(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z); g.add(mesh); return mesh;
}
function rock(g: THREE.Object3D, mat: THREE.Material, x: number, y: number, z: number, rx: number, ry: number, rz: number, turn = 0) {
  const m = put(g, new THREE.IcosahedronGeometry(1, 0), mat, x, y, z);
  m.scale.set(rx, ry, rz); m.rotation.y = turn; return m;
}
function pipe(g: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, r: number, mat: THREE.Material) {
  const v = to.clone().sub(from);
  const m = put(g, new THREE.CylinderGeometry(r, r, v.length(), 6), mat, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  m.quaternion.setFromUnitVectors(UP, v.normalize()); return m;
}
/** A bamboo post with a node ring near the top. */
function post(g: THREE.Object3D, x: number, z: number, h: number, r = 0.022) {
  put(g, new THREE.CylinderGeometry(r, r * 1.1, h, 6), bamboo(), x, h / 2, z);
  put(g, new THREE.CylinderGeometry(r * 1.2, r * 1.2, 0.012, 6), bambooDark(), x, h * 0.72, z);
}
/** Little droplets falling from a to b, `n` of them spaced along one cycle of `period` seconds. */
function drips(g: THREE.Object3D, n: number) {
  const list: THREE.Mesh[] = [];
  // parked inside the model until the first frame moves them (they count toward its bounds, e.g. for thumbnails)
  for (let i = 0; i < n; i++) list.push(put(g, new THREE.BoxGeometry(0.014, 0.024, 0.014), drop(), 0, 0.2, 0));
  return (a: THREE.Vector3, b: THREE.Vector3, t: number, period: number, on = true) => list.forEach((d, i) => {
    const k = ((t / period + i / n) % 1);
    d.visible = on;
    d.position.set(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k * k, a.z + (b.z - a.z) * k); // falling, so it speeds up
  });
}
function finish(root: THREE.Group, animate: ((t: number) => void) | undefined, scale: number): Model {
  root.scale.setScalar(scale);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  return { root, recolor: () => {}, lights: [], animate };
}

/** Tsukubai: a round basin with a square water hollow, a bamboo kakei trickling into it, a ladle across it, its
 * front, lantern and pail stones, all set in a bed of dark gravel (the "sea"). */
export function tsukubai(rng: Rng): Model {
  const root = new THREE.Group();
  put(root, new THREE.CylinderGeometry(0.32, 0.34, 0.03, 9), gravel(), 0, 0.005, 0.02);
  // the basin about as tall as it is wide, as a chozubachi is, with its square water hollow
  const basin = put(root, new THREE.CylinderGeometry(0.14, 0.16, 0.26, 9), stone(), 0, 0.13, -0.04);
  basin.rotation.y = rng() * Math.PI;
  const pool = put(root, new THREE.BoxGeometry(0.1, 0.012, 0.1), water(), 0, 0.258, -0.04);
  pool.rotation.y = Math.PI / 4;
  // the bamboo pipe comes over from behind, from a post, and trickles into the hollow
  post(root, 0, -0.3, 0.46);
  const mouth = new THREE.Vector3(0, 0.4, -0.08);
  pipe(root, new THREE.Vector3(0, 0.43, -0.3), mouth, 0.019, bamboo());
  // the ladle rests across the basin, its cup over the water
  const ladle = new THREE.Group(); ladle.position.set(0.02, 0.272, -0.04); ladle.rotation.y = 0.5 + rng() * 0.4; root.add(ladle);
  put(ladle, new THREE.BoxGeometry(0.3, 0.01, 0.012), colMat('#b59b6a'), 0.04, 0, 0);
  put(ladle, new THREE.CylinderGeometry(0.026, 0.024, 0.03, 7), colMat('#c4a874'), -0.11, 0.015, 0);
  // front stone to crouch on, the lantern stone (left) and the pail stone (right), with moss at the foot
  rock(root, stone(), 0, 0.03, 0.25, 0.12, 0.04, 0.085, rng());
  rock(root, darkStone(), -0.23, 0.07, 0.02, 0.075, 0.09, 0.07, rng());
  rock(root, stone(), 0.23, 0.05, 0.05, 0.085, 0.06, 0.075, rng());
  for (const [x, z] of [[0.15, 0.1], [-0.14, 0.12], [0.1, -0.2]]) rock(root, moss(), x, 0.02, z, 0.05, 0.02, 0.04);
  const fall = drips(root, 3), splash = put(root, new THREE.BoxGeometry(0.03, 0.006, 0.03), drop(), 0, 0.266, -0.08);
  const ph = rng() * 10;
  return finish(root, (t) => {
    fall(mouth, new THREE.Vector3(0, 0.262, -0.08), t + ph, 0.9);
    splash.visible = ((t + ph) / 0.3) % 1 < 0.35;
  }, 1.25);
}

/** Shishi-odoshi: a bamboo tube on an axle fills from a spout, tips forward and pours into a stone basin, then
 * swings back and knocks its closed end on the striking stone. */
export function shishiOdoshi(rng: Rng): Model {
  const root = new THREE.Group();
  put(root, new THREE.CylinderGeometry(0.33, 0.35, 0.03, 9), gravel(), 0, 0.005, 0.04);
  // the frame: two posts and an axle
  for (const x of [-0.07, 0.07]) post(root, x, 0, 0.25, 0.018);
  pipe(root, new THREE.Vector3(-0.09, 0.21, 0), new THREE.Vector3(0.09, 0.21, 0), 0.008, bambooDark());
  // the tube pivots on the axle: closed end behind (heavier when empty), cut mouth in front
  const arm = new THREE.Group(); arm.position.set(0, 0.21, 0); root.add(arm);
  pipe(arm, new THREE.Vector3(0, 0, -0.22), new THREE.Vector3(0, 0, 0.27), 0.034, bamboo());
  put(arm, new THREE.CylinderGeometry(0.037, 0.037, 0.014, 6), bambooDark(), 0, 0, -0.22).rotation.x = Math.PI / 2;
  put(arm, new THREE.CylinderGeometry(0.036, 0.036, 0.012, 6), bambooDark(), 0, 0, 0.05).rotation.x = Math.PI / 2;
  // the striking stone under the back end, the catch basin in front, the spout from the side
  rock(root, darkStone(), 0, 0.03, -0.22, 0.08, 0.05, 0.07, rng());
  put(root, new THREE.CylinderGeometry(0.12, 0.14, 0.09, 8), stone(), 0, 0.045, 0.36);
  put(root, new THREE.CylinderGeometry(0.09, 0.09, 0.01, 8), water(), 0, 0.091, 0.36);
  post(root, 0.32, 0.27, 0.5);
  const spout = new THREE.Vector3(0.03, 0.44, 0.24);
  pipe(root, new THREE.Vector3(0.32, 0.46, 0.27), spout, 0.017, bamboo());
  rock(root, stone(), -0.25, 0.05, 0.22, 0.09, 0.07, 0.08, rng());
  rock(root, moss(), 0.18, 0.02, -0.12, 0.06, 0.02, 0.05);
  const fill = drips(root, 2), pour = drips(root, 3);
  const REST = 0.42, PERIOD = 7, ph = rng() * PERIOD, mouth = new THREE.Vector3();
  const ease = (k: number) => k * k * (3 - 2 * k);
  // (it's heard as it moves: how long until it tips next)
  root.userData.voice = { tips: (t) => PERIOD - (t + ph - 5.6 + PERIOD) % PERIOD } satisfies ThingVoice;
  return finish(root, (t) => {
    const p = (t + ph) % PERIOD;
    let a: number;
    if (p < 5.6) a = REST - 0.12 * (p / 5.6);                              // filling: it sags as the water weighs in
    else if (p < 5.85) a = REST - 0.12 - (REST - 0.12 + 0.55) * ease((p - 5.6) / 0.25); // tips forward
    else if (p < 6.3) a = -0.55;                                           // pours out
    else if (p < 6.5) a = -0.55 + (REST + 0.06 + 0.55) * ease((p - 6.3) / 0.2); // swings back and knocks
    else a = REST + 0.06 * Math.exp(-(p - 6.5) * 9) * Math.cos((p - 6.5) * 40); // a little bounce off the stone
    arm.rotation.x = -a;
    mouth.set(0, 0.21 + Math.sin(a) * 0.27, Math.cos(a) * 0.27);
    fill(spout, new THREE.Vector3(0, mouth.y + 0.02, mouth.z - 0.02), t + ph, 0.7, p < 5.6);
    pour(mouth, new THREE.Vector3(0, 0.1, 0.36), t, 0.35, p > 5.75 && p < 6.35);
  }, 1.35);
}

/** A stepping stone (sawatari-ishi): a flat-topped, irregular stone standing up out of the water. The model's
 * origin sits at the water surface; the stone reaches down into the bed. */
export function steppingStone(rng: Rng): Model {
  const root = new THREE.Group(), n = 8, r = 0.13 + rng() * 0.06, stretch = 0.8 + rng() * 0.35;
  const ring = Array.from({ length: n }, (_, k) => {
    const a = k / n * Math.PI * 2 + (rng() - 0.5) * 0.4, q = r * (0.82 + rng() * 0.3);
    return [Math.cos(a) * q * stretch, Math.sin(a) * q] as const;
  });
  const top: number[] = [], side: number[] = [], TOP = 0.05, EDGE = 0.025, FOOT = -0.3;
  for (let k = 0; k < n; k++) {
    const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % n];
    top.push(0, TOP, 0, bx * 0.88, TOP, bz * 0.88, ax * 0.88, TOP, az * 0.88);
    // a rounded shoulder, then the sides going down into the water
    top.push(ax * 0.88, TOP, az * 0.88, bx * 0.88, TOP, bz * 0.88, bx, EDGE, bz, ax * 0.88, TOP, az * 0.88, bx, EDGE, bz, ax, EDGE, az);
    side.push(ax, EDGE, az, bx, EDGE, bz, bx * 1.1, FOOT, bz * 1.1, ax, EDGE, az, bx * 1.1, FOOT, bz * 1.1, ax * 1.1, FOOT, az * 1.1);
  }
  const mesh = (pos: number[], mat: THREE.Material) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    root.add(new THREE.Mesh(g, mat));
  };
  mesh(top, STEP_TOP);
  mesh(side, STEP_SIDE); // dark and wet at the waterline
  root.rotation.y = rng() * Math.PI * 2;
  const outer = new THREE.Group(); outer.add(root);
  return finish(outer, undefined, 1);
}

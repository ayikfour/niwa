import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { colMat } from '../render/textures';
import { harvested, type PaddyPlan } from './paddy';
import { HALF, N, World } from './world';

/**
 * Hasa-kake: in autumn each harvested plot has a rack standing in it, along its long side: crossed poles at either
 * end and between, two rails, and the sheaves hung over each rail head down to dry, so the rack is a wall of straw.
 */
const TIMBER = '#6b5437', STRAW = '#d6b764', STRAW_DARK = '#b0914f';
const RAILS = [0.3, 0.58], SPACING = 0.06, POST_EVERY = 0.55;

function part(list: THREE.BufferGeometry[], geo: THREE.BufferGeometry, x: number, y: number, z: number, rz = 0, rx = 0) {
  geo.rotateX(rx); geo.rotateZ(rz); geo.translate(x, y, z); list.push(geo);
}

/** One rack `len` long (world units), along +x, standing on y = 0. Timber and straw, as lists of pieces. */
function rack(len: number, seed: number) {
  const wood: THREE.BufferGeometry[] = [], straw: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [];
  const top = RAILS[RAILS.length - 1];
  // crossed poles (a pair leaning together) at each end and every so often between, standing a little above the top rail
  const posts = Math.max(2, Math.round(len / POST_EVERY) + 1);
  for (let i = 0; i < posts; i++) {
    const x = -len / 2 + (len * i) / (posts - 1);
    for (const side of [-1, 1]) part(wood, new THREE.CylinderGeometry(0.013, 0.016, top + 0.16, 5), x, (top + 0.16) / 2 - 0.01, side * 0.05, 0, side * 0.16);
  }
  for (const y of RAILS) {
    part(wood, new THREE.CylinderGeometry(0.012, 0.012, len + 0.1, 5), 0, y, 0, Math.PI / 2);
    // the sheaves over this rail, heads down either side, packed close (a few a shade darker)
    for (let x = -len / 2 + SPACING / 2; x < len / 2; x += SPACING) for (const side of [-1, 1]) {
      const r = Math.abs(Math.sin(x * 91.7 + side * 3.1 + y * 17 + seed * 13.7)), h = 0.24 + 0.05 * r;
      const g = new THREE.ConeGeometry(0.055, h, 5);
      g.rotateZ(Math.PI); // head down
      part(r > 0.82 ? dark : straw, g, x, y - h / 2 + 0.03, side * 0.045, 0, side * 0.12);
    }
  }
  return { wood, straw, dark };
}

/** The racks on every harvested plot (in autumn's look), as one group (empty when there are none). */
export function rackGroup(W: World, plan: PaddyPlan) {
  const group = new THREE.Group(), all = { wood: [] as THREE.BufferGeometry[], straw: [] as THREE.BufferGeometry[], dark: [] as THREE.BufferGeometry[] };
  for (let p = 0; p < plan.tone.length; p++) {
    if (!harvested(plan, p, 2)) continue;
    const b = plan.box, x0 = b[p * 4], x1 = b[p * 4 + 1], z0 = b[p * 4 + 2], z1 = b[p * 4 + 3];
    const alongX = x1 - x0 >= z1 - z0, long = alongX ? x1 - x0 + 1 : z1 - z0 + 1, len = Math.min(2.4, long - 1.1);
    if (len < 0.7) continue;
    // in the middle of the plot (on one of its own tiles)
    let cx = (x0 + x1 + 1) / 2, cz = (z0 + z1 + 1) / 2;
    const tx = Math.floor(cx), tz = Math.floor(cz);
    if (plan.plot[Math.min(N - 1, tz) * N + Math.min(N - 1, tx)] !== p) continue;
    cx -= HALF; cz -= HALF;
    const pieces = rack(len, p);
    for (const key of ['wood', 'straw', 'dark'] as const) for (const g of pieces[key]) {
      if (!alongX) g.rotateY(Math.PI / 2);
      g.translate(cx, W.heightAt(cx, cz), cz);
      all[key].push(g);
    }
  }
  for (const [key, color] of [['wood', TIMBER], ['straw', STRAW], ['dark', STRAW_DARK]] as const) {
    if (!all[key].length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(all[key]), colMat(color));
    all[key].forEach((g) => g.dispose());
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

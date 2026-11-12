import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, sstep, toonMat } from '../render/shared';
import { colMat, texMat } from '../render/textures';
import type { Season } from '../world/seasons';
import type { Model, Rng } from './build';

/**
 * Calm-look prototype models: solid, smooth-shaded volumes instead of leaf cards.
 * Canopies are clusters of lumpy spheres whose normals lean toward the whole canopy's normal, so a tree
 * lights as one big form with bumps on it. Occlusion (dark underside, dark where puffs press together) is
 * baked into vertex colours. Same seeds as the current builders, so each calm tree replaces a specific tree.
 */

// one material per kind: the season sets its colour; vertex colours carry only the baked occlusion
const CANOPY = {
  oak: toonMat({ vertexColors: true, clumps: true, accent: true }),
  bush: toonMat({ vertexColors: true, clumps: true, accent: true }),
  pine: toonMat({ vertexColors: true, clumps: true }),
};

const put = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D, x = 0, y = 0, z = 0) => { o.position.set(x, y, z); parent.add(o); return o; };
function finish(root: THREE.Group, recolor: (s: Season) => void = () => {}): Model {
  root.traverse((o) => {
    if (!(o as THREE.Mesh).isMesh) return;
    o.castShadow = o.receiveShadow = true;
    o.raycast = () => {}; // picking goes through the current model, which stays in the scene
  });
  return { root, recolor, lights: [] };
}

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
    const g = lumpySphere(r, 2, rng, 0.09);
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
function painter(geo: THREE.BufferGeometry, paint: Paint, kind: 'oak' | 'bush' | 'pine') {
  const col = geo.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, paint.ao[i], paint.ao[i], paint.ao[i]);
  return (S: Season) => { CANOPY[kind].color.set(S[kind]); };
}

function trunk(root: THREE.Group, rBottom: number, rTop: number, h: number) {
  put(new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 8), texMat('bark')), root, 0, h / 2 - 0.1, 0);
}

export function oakCalm(rng: Rng): Model {
  // same rng draws as the current oak for size and canopy centre, so the two stay alike in size
  const root = new THREE.Group(), s = 0.6 + rng() * 0.25, th = 1.5 * s + 0.45;
  // canopy sits lower and spreads wider than the current oak: a short, sturdy trunk under a big crown
  const c = new THREE.Vector3((rng() - 0.5) * 0.2, th * 0.72 + 0.95 * s, (rng() - 0.5) * 0.2);
  const R = new THREE.Vector3(1.45 * s * (0.9 + rng() * 0.2), 1.1 * s * (0.9 + rng() * 0.2), 1.45 * s * (0.9 + rng() * 0.2)).multiplyScalar(1.15);
  trunk(root, 0.3 * s, 0.17 * s, th * 0.72 + 0.7);
  // two short limbs reaching into the canopy
  for (const sgn of [1, -1]) {
    const limb = put(new THREE.Mesh(new THREE.CylinderGeometry(0.07 * s, 0.11 * s, 0.9 * s, 6), texMat('bark')), root, sgn * 0.2 * s, th * 0.72 + 0.15, 0.05 * sgn);
    limb.rotation.z = -sgn * 0.6; limb.rotation.y = rng() * Math.PI;
  }
  const { geo, paint } = canopy(rng, c, R, 11, 0.72 * s);
  root.add(new THREE.Mesh(geo, CANOPY.oak));
  return finish(root, painter(geo, paint, 'oak'));
}

export function bushCalm(rng: Rng): Model {
  const root = new THREE.Group(), s = 0.8 + rng() * 0.35;
  const c = new THREE.Vector3(0, 0.34 * s, 0), R = new THREE.Vector3(0.55 * s * (1 + rng() * 0.3), 0.4 * s, 0.55 * s * (1 + rng() * 0.3));
  const { geo, paint } = canopy(rng, c, R, 5, 0.32 * s);
  root.add(new THREE.Mesh(geo, CANOPY.bush));
  return finish(root, painter(geo, paint, 'bush'));
}

/** Pine: stacked rounded tiers (lathe skirts), darker underneath each tier and toward the bottom. */
export function pineCalm(rng: Rng): Model {
  const root = new THREE.Group(), s = 0.7 + rng() * 0.3, h = 3.3 * s, base = 1.05 + 0.25 * s;
  trunk(root, 0.22 * s, 0.13 * s, base + 0.5);
  const T = 4, parts: THREE.BufferGeometry[] = [], aos: number[] = [];
  for (let k = 0; k < T; k++) {
    const f = k / T, r = (1.2 - f * 0.85) * s, th = (h / T) * 1.55, y0 = base - 0.1 + f * h * 0.82;
    const prof = [[0.001, th], [r * 0.32, th * 0.74], [r * 0.7, th * 0.34], [r, th * 0.07], [r * 0.88, -0.03], [r * 0.45, 0.06], [0.001, 0.14]]
      .map(([x, y]) => new THREE.Vector2(x, y));
    const g = new THREE.LatheGeometry(prof, 11, rng() * Math.PI).deleteAttribute('uv');
    // ragged rim: push the widest ring in and out
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      if (y < th * 0.2) { const w = 1 + (hash3(i % 12, k, 0, 9) - 0.5) * 0.22; p.setX(i, p.getX(i) * w); p.setZ(i, p.getZ(i) * w); }
    }
    g.computeVertexNormals();
    const n = g.attributes.normal, t = new THREE.Vector3(), o = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
      o.set(p.getX(i), 0.6, p.getZ(i)).normalize();
      t.fromBufferAttribute(n, i).lerp(o, 0.4).normalize();
      n.setXYZ(i, t.x, t.y, t.z);
      const under = p.getY(i) < th * 0.05 ? 0.58 : 1;
      aos.push(under * (0.8 + 0.2 * f));
    }
    g.translate(0, y0, 0);
    parts.push(g);
  }
  const geo = mergeGeometries(parts)!;
  geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
  const paint: Paint = { ao: Float32Array.from(aos) };
  root.add(new THREE.Mesh(geo, CANOPY.pine));
  return finish(root, painter(geo, paint, 'pine'));
}

export function rockCalm(rng: Rng): Model {
  const root = new THREE.Group(), n = rng() < 0.45 ? 1 : 2 + Math.floor(rng() * 2);
  const tone = ['#8a8a80', '#96948a', '#80807a', '#8e8a7e'][Math.floor(rng() * 4)];
  for (let i = 0; i < n; i++) {
    const r = i === 0 ? 0.26 + rng() * 0.12 : 0.1 + rng() * 0.08;
    const g = lumpySphere(r, 1, rng, 0.16);
    g.scale(1, 0.62, 1); g.computeVertexNormals();
    const a = rng() * Math.PI * 2, d = i === 0 ? 0 : 0.28 + rng() * 0.12;
    const m = put(new THREE.Mesh(g, colMat(tone)), root, Math.cos(a) * d, r * 0.3, Math.sin(a) * d);
    m.rotation.y = rng() * Math.PI;
  }
  return finish(root);
}

/** Which items have a calm model, and whether the "bigger trees" layer scales them. */
export const CALM_MODELS: Partial<Record<string, { build: (rng: Rng) => Model; tree: boolean; layer: 'trees' | 'rocks' }>> = {
  oak: { build: oakCalm, tree: true, layer: 'trees' },
  pine: { build: pineCalm, tree: true, layer: 'trees' },
  bush: { build: bushCalm, tree: false, layer: 'trees' },
  rock: { build: rockCalm, tree: false, layer: 'rocks' },
};


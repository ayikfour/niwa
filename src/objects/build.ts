import { TUNE } from '../tune';
import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, SPRITE, SPRITE_COUNT, sstep, toonMat } from '../render/shared';
import { atlas, boxGeo, CELLS, colMat, texMat, type TexName } from '../render/textures';
import type { Season } from '../world/seasons';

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
}

const UP = new THREE.Vector3(0, 1, 0), WHITE = new THREE.Color(1, 1, 1);
const tuftMat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });
export const glassMat = new THREE.MeshBasicMaterial({ color: '#f4d48a' });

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
const CANOPY = {
  oak: toonMat({ vertexColors: true, clumps: true, accent: true }),
  bush: toonMat({ vertexColors: true, clumps: true, accent: true }),
  pine: toonMat({ vertexColors: true, clumps: true }),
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
function painter(geo: THREE.BufferGeometry, paint: Paint, kind: 'oak' | 'bush' | 'pine') {
  const col = geo.attributes.color as THREE.BufferAttribute;
  for (let i = 0; i < col.count; i++) col.setXYZ(i, paint.ao[i], paint.ao[i], paint.ao[i]);
  return (S: Season) => { CANOPY[kind].color.set(S[kind]); };
}

function trunk(root: THREE.Group, rBottom: number, rTop: number, h: number) {
  put(new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBottom, h, 8), texMat('bark')), root, 0, h / 2 - 0.1, 0);
}

export function oak(rng: Rng): Model {
  const outer = new THREE.Group(), root = put(new THREE.Group(), outer);
  const T = TUNE.trees;
  root.scale.setScalar(T.scale);
  // a tall, slim trunk with a flared foot under a crown held up above the rooftops (th: ground to crown base)
  const s = 0.6 + rng() * 0.25, th = (1.1 + 0.8 * s) * T.trunk;
  const cx = (rng() - 0.5) * 0.2, cz = (rng() - 0.5) * 0.2;
  const R = new THREE.Vector3(1.42 * s * (0.9 + rng() * 0.2), 1.2 * s * (0.9 + rng() * 0.2), 1.42 * s * (0.9 + rng() * 0.2)).multiplyScalar(1.12 * T.crown);
  const c = new THREE.Vector3(cx, th + R.y * 0.75, cz);
  trunk(root, 0.24 * s, 0.14 * s, th + 0.6 * s);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.2 * s, 0.36 * s, 0.32, 8), texMat('bark')), root, 0, 0.06, 0); // root flare
  // two limbs fork from the top of the trunk into the crown
  for (const sgn of [1, -1]) {
    const limb = put(new THREE.Mesh(new THREE.CylinderGeometry(0.06 * s, 0.1 * s, 0.9 * s, 6), texMat('bark')), root, sgn * 0.2 * s, th + 0.05, 0.05 * sgn);
    limb.rotation.z = -sgn * 0.6; limb.rotation.y = rng() * Math.PI;
  }
  const { geo, paint } = canopy(rng, c, R, Math.max(4, Math.round(11 * T.puffs)), 0.72 * s * T.crown);
  root.add(new THREE.Mesh(geo, CANOPY.oak));
  return finish(outer, painter(geo, paint, 'oak'));
}

export function bush(rng: Rng): Model {
  const root = new THREE.Group(), s = (0.8 + rng() * 0.35) * TUNE.trees.crown;
  const c = new THREE.Vector3(0, 0.34 * s, 0), R = new THREE.Vector3(0.55 * s * (1 + rng() * 0.3), 0.4 * s, 0.55 * s * (1 + rng() * 0.3));
  const { geo, paint } = canopy(rng, c, R, Math.max(3, Math.round(5 * TUNE.trees.puffs)), 0.32 * s);
  root.add(new THREE.Mesh(geo, CANOPY.bush));
  return finish(root, painter(geo, paint, 'bush'));
}

/** Pine: stacked rounded tiers (lathe skirts), darker underneath each tier and toward the bottom. */
export function pine(rng: Rng): Model {
  const outer = new THREE.Group(), root = put(new THREE.Group(), outer);
  root.scale.setScalar(TUNE.trees.scale);
  const s = 0.7 + rng() * 0.3, h = 3.3 * s, base = (1.45 + 0.35 * s) * TUNE.trees.trunk, cw = TUNE.trees.crown * 0.92;
  trunk(root, 0.19 * s, 0.11 * s, base + 0.5);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.17 * s, 0.3 * s, 0.28, 8), texMat('bark')), root, 0, 0.05, 0); // root flare
  const T = 4, parts: THREE.BufferGeometry[] = [], aos: number[] = [];
  for (let k = 0; k < T; k++) {
    const f = k / T, r = (1.2 - f * 0.85) * s * cw, th = (h / T) * 1.55, y0 = base - 0.1 + f * h * 0.82;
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
  return finish(outer, painter(geo, paint, 'pine'));
}

export function rock(rng: Rng): Model {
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

export function flowers(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<null>(), kind = Math.floor(rng() * CELLS.flowers.length);
  const n = Math.round((6 + Math.floor(rng() * 5)) * SPRITE_COUNT);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.45;
    const c = rng() < 0.8 ? CELLS.flowers[kind] : pick(rng, CELLS.flowers);
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), SPRITE, SPRITE, c, UP, WHITE, true, 0.8);
  }
  for (let i = 0; i < 2 * SPRITE_COUNT; i++) bb.add(new THREE.Vector3((rng() - 0.5) * 0.7, -0.02, (rng() - 0.5) * 0.7), SPRITE, SPRITE, CELLS.sprout, UP, WHITE, true, 0.4);
  root.add(noPick(bb.build(tuftMat)));
  return finish(root, (S) => { root.visible = S.flowers; });
}

export function tallGrass(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<{ v: number }>();
  const n = Math.round((7 + Math.floor(rng() * 5)) * SPRITE_COUNT);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.38;
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), SPRITE, SPRITE * 2, pick(rng, CELLS.tall), UP, WHITE, true, 1.4, { v: rng() });
  }
  const mesh = noPick(bb.build(tuftMat));
  root.add(mesh);
  return finish(root, (S) => bb.recolor(mesh, (m, c) => c.set(S.ground).multiplyScalar(0.82 + m.v * 0.16)));
}

// ---------------- buildings ----------------
/** Gabled roof (ridge along X) with ridge cap, barge boards and eaves trim — from the lab. */
function gableRoof(g: THREE.Object3D, W: number, D: number, top: number, rise: number, overhang: number, tex: TexName, trim: string, ext = 0.5) {
  const ang = Math.atan2(rise, D / 2), slope = Math.hypot(D / 2, rise) + overhang;
  const wood = colMat(trim);
  for (const s of [1, -1]) {
    const cz = s * (D / 4 + overhang * 0.45), cy = top + rise / 2 + 0.02;
    tbox(W + ext, 0.1, slope, texMat(tex), 0, cy, cz, g).rotation.x = s * ang;
    for (const xe of [1, -1]) tbox(0.06, 0.16, slope + 0.02, wood, xe * (W / 2 + ext / 2 + 0.01), cy - 0.01, cz, g).rotation.x = s * ang;
    const ly = cy - Math.sin(ang) * slope / 2, lz = cz + s * Math.cos(ang) * slope / 2;
    tbox(W + ext + 0.06, 0.08, 0.07, wood, 0, ly - 0.02, lz, g);
  }
  tbox(W + ext + 0.05, 0.13, 0.2, texMat(tex, '#9c8a80'), 0, top + rise + 0.06, 0, g);
}
/** Triangular wall filling the gable ends of a roof (ridge along X). */
function gable(g: THREE.Object3D, W: number, D: number, top: number, rise: number, mat: THREE.Material) {
  const shape = new THREE.Shape([new THREE.Vector2(-D / 2, 0), new THREE.Vector2(D / 2, 0), new THREE.Vector2(0, rise)]);
  g.add(new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: W, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-W / 2, top, 0), mat));
}

export function cottage(rng: Rng): Model {
  const root = new THREE.Group(), W = 2.8, D = 2.2, H = 1.5, base = 0.28;
  const plaster = texMat('plaster', pick(rng, ['#ffffff', '#f6e7cf', '#e9eef0', '#f3dccb']));
  const wood = colMat(pick(rng, ['#5e3f2a', '#4e3a2c', '#6a4630']));
  tbox(W + 0.2, base, D + 0.2, texMat('stone'), 0, base / 2, 0, root);
  tbox(W, H, D, plaster, 0, base + H / 2, 0, root);
  for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) tbox(0.14, H, 0.14, wood, x, base + H / 2, z, root);
  tbox(W + 0.06, 0.13, 0.08, wood, 0, base + H - 0.06, D / 2 + 0.01, root);
  tbox(0.08, 0.13, D + 0.06, wood, W / 2 + 0.01, base + H - 0.06, 0, root);
  const flip = rng() < 0.5 ? 1 : -1, lights: THREE.Vector3[] = [];
  tbox(0.56, 0.98, 0.07, texMat('planks', '#c9a27c'), -0.3 * flip, base + 0.49, D / 2 + 0.03, root);
  tbox(0.66, 0.56, 0.06, wood, 0.75 * flip, base + 0.92, D / 2 + 0.03, root);
  tbox(0.46, 0.38, 0.07, glassMat, 0.75 * flip, base + 0.92, D / 2 + 0.035, root);
  lights.push(new THREE.Vector3(0.75 * flip, base + 0.92, D / 2 + 0.1));
  tbox(0.7, 0.16, 0.2, texMat('planks'), 0.75 * flip, base + 0.56, D / 2 + 0.12, root);
  tbox(0.06, 0.48, 0.5, wood, W / 2 + 0.03, base + 0.92, -0.2, root);
  tbox(0.07, 0.34, 0.36, glassMat, W / 2 + 0.035, base + 0.92, -0.2, root);
  lights.push(new THREE.Vector3(W / 2 + 0.1, base + 0.92, -0.2));
  const top = base + H, rise = 1.0 * TUNE.buildings.roofPitch;
  gable(root, W, D, top, rise, plaster);
  tbox(0.08, 0.6, 0.08, wood, W / 2 + 0.01, top + 0.3, 0, root);
  gableRoof(root, W, D, top, rise, 0.3, pick(rng, ['roof', 'roof', 'shingle'] as const), '#4e3424');
  const cx = 0.8 * -flip;
  tbox(0.4, 1.3, 0.4, texMat('stone'), cx, top + 0.6, -0.45, root);
  tbox(0.48, 0.1, 0.48, colMat('#6f6a64'), cx, top + 1.28, -0.45, root);
  return finish(root, undefined, { lights, chimney: new THREE.Vector3(cx, top + 1.35, -0.45) });
}

export function barn(rng: Rng): Model {
  // Built with the ridge along X and the doors on the +X gable end, then turned so the doors face +Z.
  const root = new THREE.Group(), g = new THREE.Group(), W = 3.4, D = 2.4, H = 1.6, base = 0.2, rise = 1.15 * TUNE.buildings.roofPitch;
  g.rotation.y = -Math.PI / 2; root.add(g);
  const wall = texMat('boards', pick(rng, ['#b4483a', '#a8402f', '#9e4a3a', '#b8664a'])), trim = colMat('#ece2cc');
  tbox(W + 0.16, base, D + 0.16, texMat('stone'), 0, base / 2, 0, g);
  tbox(W, H, D, wall, 0, base + H / 2, 0, g);
  for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) tbox(0.12, H, 0.12, trim, x, base + H / 2, z, g);
  const top = base + H;
  gable(g, W, D, top, rise, wall);
  gableRoof(g, W, D, top, rise, 0.25, pick(rng, ['shingle', 'roof'] as const), '#5a3b26', 0.4);
  // big double door with X braces, on the +X gable end
  const dh = 1.25, dw = 1.3, fx = W / 2 + 0.03;
  tbox(0.06, dh, dw, texMat('planks', '#9a6448'), fx, base + dh / 2, 0, g);
  for (const s of [1, -1]) tbox(0.04, Math.hypot(dh, dw / 2) - 0.08, 0.07, trim, fx + 0.04, base + dh / 2, s * dw / 4, g).rotation.x = s * Math.atan2(dw / 2, dh);
  tbox(0.05, dh, 0.06, trim, fx + 0.04, base + dh / 2, 0, g);
  tbox(0.05, 0.07, dw + 0.1, trim, fx + 0.04, base + dh, 0, g);
  // hay loft
  tbox(0.06, 0.42, 0.5, colMat('#3a2a20'), fx, top + 0.32, 0, g);
  tbox(0.05, 0.06, 0.6, trim, fx + 0.02, top + 0.55, 0, g);
  // side window
  tbox(0.5, 0.36, 0.06, trim, 0.6, base + 1.0, D / 2 + 0.02, g);
  tbox(0.38, 0.26, 0.07, glassMat, 0.6, base + 1.0, D / 2 + 0.03, g);
  return finish(root, undefined, { lights: [new THREE.Vector3(D / 2 + 0.1, base + 1.0, -0.6)] });
}

export function well(rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#5a3d28'), h = 0.42;
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, h, 10), texMat('stone')), root, 0, h / 2, 0);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.39, 0.06, 10), colMat('#aaa69c')), root, 0, h, 0);
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.02, 10), colMat('#2c3b45')), root, 0, h + 0.025, 0);
  const top = 1.15;
  for (const s of [1, -1]) tbox(0.07, top, 0.07, wood, s * 0.33, top / 2, 0, root);
  tbox(0.72, 0.05, 0.05, wood, 0, top - 0.3, 0, root);
  tbox(0.12, 0.12, 0.12, colMat(pick(rng, ['#7a5a3c', '#8a6a48'])), 0.08, top - 0.48, 0, root);
  gableRoof(root, 0.7, 0.62, top, 0.3, 0.08, pick(rng, ['roof', 'shingle'] as const), '#4e3424', 0.16);
  return finish(root);
}

export function lantern(rng: Rng): Model {
  const root = new THREE.Group(), iron = colMat('#3b2f28'), h = 1.05 + rng() * 0.15;
  tbox(0.16, 0.08, 0.16, iron, 0, 0.04, 0, root);
  tbox(0.07, h, 0.07, iron, 0, h / 2, 0, root);
  const ly = h + 0.12;
  tbox(0.17, 0.2, 0.17, glassMat, 0, ly, 0, root);
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) tbox(0.03, 0.22, 0.03, iron, x * 0.09, ly, z * 0.09, root);
  tbox(0.22, 0.03, 0.22, iron, 0, ly - 0.11, 0, root);
  put(new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.12, 4).rotateY(Math.PI / 4), iron), root, 0, ly + 0.16, 0);
  return finish(root, undefined, { lights: [new THREE.Vector3(0, ly, 0)] });
}

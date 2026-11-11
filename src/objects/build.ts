import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { bbDepthMat, toonMat } from '../render/shared';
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
const leafMat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'sphere', side: THREE.DoubleSide, ditherScale: 0.7 });
const leafDepth = bbDepthMat(atlas, 'sphere');
const tuftMat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });
// Dark inner volumes behind the leaf cards, one shared material per kind (recoloured per season).
const FILL = { oak: toonMat({ color: '#3d5f2c', flat: true }), pine: toonMat({ color: '#28463a', flat: true }), bush: toonMat({ color: '#3d5f2c', flat: true }) };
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

function randDir(rng: Rng) {
  const u = rng() * 2 - 1, a = rng() * Math.PI * 2, r = Math.sqrt(1 - u * u);
  return new THREE.Vector3(r * Math.cos(a), u, r * Math.sin(a));
}

// ---------------- foliage ----------------
type LeafKind = 'oak' | 'pine' | 'bush';
interface LeafMeta { kind: LeafKind; v: number }
const tmpC = new THREE.Color();

function leafColor(m: LeafMeta, S: Season, c: THREE.Color) {
  if (m.kind === 'pine') { c.set(S.pine).multiplyScalar(0.92 + m.v * 0.16); return; }
  c.set(m.kind === 'bush' ? S.bush : S.oak);
  if (m.v > 1 - S.accent[1]) c.set(S.accent[0]);
  c.multiplyScalar(0.94 + ((m.v * 7) % 1) * 0.12);
}
function leaves(root: THREE.Group, bb: Billboards<LeafMeta>, kind: LeafKind) {
  const mesh = noPick(bb.build(leafMat, leafDepth));
  root.add(mesh);
  return (S: Season) => {
    bb.recolor(mesh, (m, c) => leafColor(m, S, c));
    FILL[kind].color.copy(tmpC.set(S[kind])).multiplyScalar(0.55);
  };
}

export function oak(rng: Rng): Model {
  // Trunk tall enough that the lowest leaf cards (1 unit tall) still leave a clear bit of trunk.
  const root = new THREE.Group(), s = 0.6 + rng() * 0.25, th = 1.5 * s + 0.45;
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.15 * s, 0.24 * s, th + 0.6, 7), texMat('bark')), root, 0, (th + 0.6) / 2 - 0.1, 0);
  const c = new THREE.Vector3((rng() - 0.5) * 0.2, th + 0.9 * s, (rng() - 0.5) * 0.2);
  const R = new THREE.Vector3(1.45 * s * (0.9 + rng() * 0.2), 1.1 * s * (0.9 + rng() * 0.2), 1.45 * s * (0.9 + rng() * 0.2));
  const filler = put(new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), FILL.oak), root, c.x, c.y, c.z);
  filler.scale.copy(R).multiplyScalar(0.78);
  const bb = new Billboards<LeafMeta>(), t = new THREE.Vector3();
  for (let i = 0; i < Math.round(115 * s * s); i++) {
    const d = randDir(rng); if (d.y < -0.4) d.y *= 0.4; // flatter underside
    const p = c.clone().add(t.copy(d).multiply(R).multiplyScalar(0.8 + rng() * 0.25));
    bb.add(p, 1, 1, pick(rng, CELLS.oak), d.clone().addScaledVector(UP, 0.35).normalize(), WHITE, false, 0.5, { kind: 'oak', v: rng() });
  }
  return finish(root, leaves(root, bb, 'oak'));
}

export function pine(rng: Rng): Model {
  // The lowest branches start above the leaf-card half-height, so a stretch of trunk always shows.
  const root = new THREE.Group(), s = 0.7 + rng() * 0.3, h = 3.3 * s, base = 1.05 + 0.25 * s;
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.12 * s, 0.2 * s, base + 0.4, 7), texMat('bark')), root, 0, (base + 0.4) / 2 - 0.05, 0);
  put(new THREE.Mesh(new THREE.ConeGeometry(0.95 * s, h * 0.92, 8).translate(0, h * 0.46, 0), FILL.pine), root, 0, base - 0.1, 0);
  const bb = new Billboards<LeafMeta>();
  for (let i = 0; i < Math.round(90 * s * s); i++) {
    const f = Math.pow(rng(), 0.8), a = rng() * Math.PI * 2, rr = (1.15 * (1 - f) + 0.1) * s;
    bb.add(new THREE.Vector3(Math.cos(a) * rr, base + f * h, Math.sin(a) * rr), 1, 1, pick(rng, CELLS.pine),
      new THREE.Vector3(Math.cos(a), 0.7, Math.sin(a)).normalize(), WHITE, false, 0.3, { kind: 'pine', v: rng() });
  }
  return finish(root, leaves(root, bb, 'pine'));
}

export function bush(rng: Rng): Model {
  const root = new THREE.Group(), s = 0.8 + rng() * 0.35;
  const c = new THREE.Vector3(0, 0.3 * s, 0);
  const filler = put(new THREE.Mesh(new THREE.IcosahedronGeometry(0.45 * s, 1), FILL.bush), root, c.x, c.y, c.z);
  filler.scale.set(1 + rng() * 0.3, 1, 1 + rng() * 0.3);
  const bb = new Billboards<LeafMeta>();
  for (let i = 0; i < Math.round(18 * s * s); i++) {
    const d = randDir(rng); if (d.y < 0) d.y *= 0.2;
    bb.add(c.clone().addScaledVector(d, 0.5 * s), 0.75, 0.75, pick(rng, CELLS.oak), d.clone().addScaledVector(UP, 0.4).normalize(), WHITE, false, 0.3, { kind: 'bush', v: rng() });
  }
  return finish(root, leaves(root, bb, 'bush'));
}

export function flowers(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<null>(), kind = Math.floor(rng() * CELLS.flowers.length);
  const n = 6 + Math.floor(rng() * 5);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.45;
    const c = rng() < 0.8 ? CELLS.flowers[kind] : pick(rng, CELLS.flowers);
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), 0.5, 0.5, c, UP, WHITE, true, 0.8);
  }
  for (let i = 0; i < 2; i++) bb.add(new THREE.Vector3((rng() - 0.5) * 0.7, -0.02, (rng() - 0.5) * 0.7), 0.5, 0.5, CELLS.sprout, UP, WHITE, true, 0.4);
  root.add(noPick(bb.build(tuftMat)));
  return finish(root, (S) => { root.visible = S.flowers; });
}

export function tallGrass(rng: Rng): Model {
  const root = new THREE.Group(), bb = new Billboards<{ v: number }>();
  const n = 7 + Math.floor(rng() * 5);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, r = Math.sqrt(rng()) * 0.38;
    bb.add(new THREE.Vector3(Math.cos(a) * r, -0.02, Math.sin(a) * r), 0.5, 1, pick(rng, CELLS.tall), UP, WHITE, true, 1.4, { v: rng() });
  }
  const mesh = noPick(bb.build(tuftMat));
  root.add(mesh);
  return finish(root, (S) => bb.recolor(mesh, (m, c) => c.set(S.ground).multiplyScalar(0.82 + m.v * 0.16)));
}

export function rock(rng: Rng): Model {
  const root = new THREE.Group(), n = rng() < 0.45 ? 1 : 2 + Math.floor(rng() * 2);
  const tone = pick(rng, ['#8f8a80', '#9d978b', '#857f78', '#938a7c']);
  for (let i = 0; i < n; i++) {
    const r = i === 0 ? 0.26 + rng() * 0.12 : 0.1 + rng() * 0.08;
    const g = new THREE.IcosahedronGeometry(r, 0), p = g.attributes.position, bump = new Map<string, number>();
    for (let k = 0; k < p.count; k++) {
      const key = `${p.getX(k).toFixed(3)},${p.getY(k).toFixed(3)},${p.getZ(k).toFixed(3)}`;
      if (!bump.has(key)) bump.set(key, 0.75 + rng() * 0.45);
      const f = bump.get(key)!;
      p.setXYZ(k, p.getX(k) * f, p.getY(k) * f * 0.62, p.getZ(k) * f);
    }
    g.computeVertexNormals();
    const a = rng() * Math.PI * 2, d = i === 0 ? 0 : 0.28 + rng() * 0.12;
    const m = put(new THREE.Mesh(g, colMat(tone)), root, Math.cos(a) * d, r * 0.3, Math.sin(a) * d);
    m.rotation.y = rng() * Math.PI;
  }
  return finish(root);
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
  const top = base + H, rise = 1.0;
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
  const root = new THREE.Group(), g = new THREE.Group(), W = 3.4, D = 2.4, H = 1.6, base = 0.2, rise = 1.15;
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

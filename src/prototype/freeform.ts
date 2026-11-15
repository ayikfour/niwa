import * as THREE from 'three';
import './freeform.css';
import { ITEMS, type ItemId } from '../objects/catalog';
import { CameraRig } from '../render/camera';
import { applyLook, createPost, DEFAULT_LOOK } from '../render/post';
import { makeRng, U, toonMat } from '../render/shared';
import { SEASONS } from '../world/seasons';
import { FreeformLand } from './freeformLand';

const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(devicePixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setClearColor('#000000', 0);
document.getElementById('app')!.appendChild(renderer.domElement);

const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
target.depthTexture = new THREE.DepthTexture(1, 1);
const post = createPost(target);
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight('#ffffff', '#8a8f7a', 1);
const sun = new THREE.DirectionalLight('#ffffff', 1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -20, right: 20, top: 20, bottom: -20, near: 0.5, far: 100 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
scene.add(hemi, sun, sun.target);
applyLook(DEFAULT_LOOK, sun, hemi, post.mat, new THREE.Vector3());
const diorama = new THREE.Group();
scene.add(diorama);
const fitScene = () => diorama.scale.setScalar(Math.min(1, (innerWidth - 80) / 950, (innerHeight - 220) / 630));
fitScene();
addEventListener('resize', fitScene);
U.uSnow.value = 0;
U.uSnowMapOn.value = 0;
U.uSway.value = 0.55;
U.uTreeSway.value = 1;
U.uGrassSway.value = 0.5;
const accent = new THREE.Color(SEASONS.spring.accent[0]);
U.uAccent.value.set(accent.r, accent.g, accent.b);
U.uAccentShare.value = SEASONS.spring.accent[1];

const land = new FreeformLand();
diorama.add(land.group);
const rig = new CameraRig(renderer, target, post.mat, 13);
rig.setZoom(1);
rig.target.set(0, 0, 0);

type Point = { x: number; z: number };
const ORIGINAL_PATH: Point[] = [
  { x: -10.4, z: 3.5 }, { x: -7.7, z: 2.3 }, { x: -4.1, z: 0.8 },
  { x: -0.7, z: -0.4 }, { x: 2.0, z: -2.5 }, { x: 4.5, z: -3.4 },
];
let points = ORIGINAL_PATH.map(p => ({ ...p }));

/** A world-space Catmull–Rom ribbon, draped over the surface at every vertex. */
class DrawnPath {
  readonly group = new THREE.Group();
  readonly handles: THREE.Mesh[] = [];
  private main: THREE.Mesh | null = null;
  private wear: THREE.Mesh | null = null;
  private readonly earth = toonMat({ color: '#ae906b', side: THREE.DoubleSide, form: 0.25 });
  private readonly center = toonMat({ color: '#967a5e', side: THREE.DoubleSide, form: 0.25 });

  constructor() {
    const marker = new THREE.SphereGeometry(0.22, 10, 8);
    const mat = new THREE.MeshBasicMaterial({ color: '#f3d694', depthTest: false });
    for (let i = 0; i < points.length; i++) {
      const handle = new THREE.Mesh(marker, mat);
      handle.userData.index = i;
      handle.renderOrder = 10;
      this.handles.push(handle); this.group.add(handle);
    }
    this.rebuild(); this.showHandles(false);
  }

  showHandles(show: boolean) { for (const h of this.handles) h.visible = show; }

  private ribbon(curve: THREE.CatmullRomCurve3, width: number, lift: number) {
    const pos: number[] = [], indices: number[] = [];
    const steps = 220;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps, p = curve.getPoint(t), tangent = curve.getTangent(t).normalize();
      const nx = -tangent.z, nz = tangent.x;
      const wander = width === 0.74 ? 0.045 * Math.sin(i * 1.8) + 0.025 * Math.sin(i * 0.43) : 0;
      for (const side of [-1, 1]) {
        const x = p.x + nx * (width + wander) * side, z = p.z + nz * (width + wander) * side;
        pos.push(x, land.heightAt(x, z) + lift, z);
      }
      if (i < steps) { const k = i * 2; indices.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(indices); geo.computeVertexNormals();
    return geo;
  }

  rebuild() {
    if (this.main) { this.group.remove(this.main); this.main.geometry.dispose(); }
    if (this.wear) { this.group.remove(this.wear); this.wear.geometry.dispose(); }
    const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(p.x, 0, p.z)), false, 'centripetal');
    this.main = new THREE.Mesh(this.ribbon(curve, 0.74, 0.025), this.earth);
    this.wear = new THREE.Mesh(this.ribbon(curve, 0.35, 0.034), this.center);
    this.main.receiveShadow = true; this.wear.receiveShadow = true;
    this.group.add(this.main, this.wear);
    for (let i = 0; i < points.length; i++) this.handles[i].position.set(points[i].x, land.heightAt(points[i].x, points[i].z) + 0.25, points[i].z);
  }
}
const path = new DrawnPath();
diorama.add(path.group);

function model(item: ItemId, x: number, z: number, angle: number, seed: number) {
  const m = ITEMS[item].build(makeRng(seed));
  m.recolor(SEASONS.spring);
  m.root.position.set(x, land.heightAt(x, z), z);
  m.root.rotation.y = angle;
  m.root.traverse(o => { if (o instanceof THREE.Mesh && !o.userData.bb) { o.castShadow = true; o.receiveShadow = true; } });
  diorama.add(m.root);
  return m.root;
}

const house = { x: 4.2, z: -5.3, angle: THREE.MathUtils.degToRad(16) };
const houseRoot = model('house1', house.x, house.z, house.angle, 40);
const grove: { root: THREE.Group; item: ItemId; x: number; z: number }[] = [];
const planting: [ItemId, number, number, number, number][] = [
  ['oak', -9.6, -2.8, 0, 1], ['oak', -7.0, -6.4, 0, 2], ['plum', -2.1, -6.2, 0, 3],
  ['maple', -8.5, 5.7, 0, 4], ['maple', -3.8, 6.2, 0, 5], ['ginkgo', 0.1, 6.5, 0, 6],
  ['pine', 8.8, 1.6, 0, 7], ['pine', 9.1, -1.5, 0, 8], ['cedar', 6.6, 5.9, 0, 9],
  ['bamboo', 9.0, -5.7, 0, 10], ['bamboo', 8.0, -7.2, 0, 11], ['bamboo', -10.3, 0.3, 0, 12],
  ['bush', -8.0, -2.4, 0, 13], ['bush', -5.0, -6.0, 0, 14], ['camellia', 1.1, -6.2, 0, 15],
  ['hydrangea', 0.7, -5.0, 0, 16], ['sasa', -7.4, 6.1, 0, 17], ['sasa', -4.5, 5.0, 0, 18],
  ['rock', -9.5, 6.2, 0, 19], ['rock', -6.1, 3.8, 0, 20], ['rock', 7.8, 4.3, 0, 21],
  ['rock', 2.1, 3.6, 0, 22], ['flowers', -2.8, 3.4, 0, 23], ['flowers', 1.3, 1.8, 0, 24],
  ['tallGrass', -6.2, -0.3, 0, 25], ['tallGrass', 5.5, 0.4, 0, 26],
  ['torii', -5.6, -1.7, -0.45, 27], ['lantern', 1.4, -3.8, 0.2, 28],
];
for (const [item, x, z, angle, seed] of planting) if (land.inside(x, z, 0.08)) grove.push({ root: model(item, x, z, angle, seed), item, x, z });

function updateHouse() {
  land.setHouse(house.x, house.z, house.angle);
  houseRoot.position.set(house.x, land.heightAt(house.x, house.z), house.z);
  houseRoot.rotation.y = house.angle;
  for (const entry of grove) {
    entry.root.position.y = land.heightAt(entry.x, entry.z);
    // A moved house clears nearby planting, as the tile editor already does for buildings.
    const clearance = 1.65 + (ITEMS[entry.item].canopy ?? ITEMS[entry.item].radius) * 0.7;
    entry.root.visible = Math.hypot(entry.x - house.x, entry.z - house.z) > clearance;
  }
  path.rebuild();
}
updateHouse();

const angleInput = document.getElementById('angle') as HTMLInputElement;
const angleValue = document.getElementById('angle-value') as HTMLOutputElement;
angleInput.addEventListener('input', () => {
  house.angle = THREE.MathUtils.degToRad(Number(angleInput.value));
  angleValue.textContent = `${angleInput.value}°`;
  updateHouse();
});
type Mode = 'house' | 'path';
let mode: Mode = 'house';
const hint = document.getElementById('hint')!;
function setMode(next: Mode) {
  mode = next;
  path.showHandles(mode === 'path');
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) button.classList.toggle('active', button.dataset.mode === mode);
  hint.textContent = mode === 'house' ? 'Drag the house to try a new site · rotate it with the slider' : 'Drag the gold points to draw a winding path';
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode as Mode));
document.getElementById('reset')!.addEventListener('click', () => {
  house.x = 4.2; house.z = -5.3; house.angle = THREE.MathUtils.degToRad(16);
  angleInput.value = '16'; angleValue.textContent = '16°';
  points = ORIGINAL_PATH.map(p => ({ ...p }));
  updateHouse();
});

const ray = new THREE.Raycaster();
function groundAt(clientX: number, clientY: number) {
  rig.ray(clientX, clientY, ray);
  const p = ray.intersectObject(land.top, false)[0]?.point;
  return p ? p.divideScalar(diorama.scale.x) : null;
}
let drag: { kind: Mode; index: number; dx: number; dz: number } | null = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  rig.ray(e.clientX, e.clientY, ray);
  const target = mode === 'house' ? ray.intersectObject(houseRoot, true)[0] : ray.intersectObjects(path.handles, false)[0];
  if (!target) return;
  const p = groundAt(e.clientX, e.clientY);
  if (!p) return;
  const index = mode === 'house' ? -1 : Number(target.object.userData.index);
  const anchor = mode === 'house' ? house : points[index];
  drag = { kind: mode, index, dx: anchor.x - p.x, dz: anchor.z - p.z };
  canvas.classList.add('dragging'); canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = groundAt(e.clientX, e.clientY);
  if (!p) return;
  const x = p.x + drag.dx, z = p.z + drag.dz;
  if (!land.inside(x, z, drag.kind === 'house' ? 0.23 : 0.07)) return;
  if (drag.kind === 'house') { house.x = x; house.z = z; updateHouse(); }
  else { points[drag.index] = { x, z }; path.rebuild(); }
});
const release = () => { drag = null; canvas.classList.remove('dragging'); };
canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
rig.attach(canvas, () => !drag);

addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  if (key === 'q') rig.rotate(-1);
  if (key === 'e') rig.rotate(1);
  if (key === '+' || key === '=') rig.setZoom(rig.zoom + 1);
  if (key === '-') rig.setZoom(rig.zoom - 1);
});

let last = performance.now();
renderer.setAnimationLoop(now => {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  U.uTime.value = now / 1000;
  rig.update(dt);
  post.mat.uniforms.uFogInvVP.value.multiplyMatrices(rig.renderCam.matrixWorld, rig.renderCam.projectionMatrixInverse);
  renderer.setRenderTarget(target); renderer.render(scene, rig.renderCam);
  post.render(renderer);
});

Object.assign(window, { niwaFreeform: { land, path, house, rig, scene } });

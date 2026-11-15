import * as THREE from 'three';
import './stamps.css';
import { ITEMS, type ItemId } from '../objects/catalog';
import { CameraRig } from '../render/camera';
import { applyLook, createPost, DEFAULT_LOOK } from '../render/post';
import { makeRng, U } from '../render/shared';
import { SEASONS } from '../world/seasons';
import { StampLand, type Stamp, type StampKind } from './stampLand';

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
Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 0.5, far: 100 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
scene.add(hemi, sun, sun.target);
applyLook(DEFAULT_LOOK, sun, hemi, post.mat, new THREE.Vector3());
U.uSnow.value = 0; U.uSnowMapOn.value = 0; U.uSway.value = 0.55; U.uTreeSway.value = 1;
const accent = new THREE.Color(SEASONS.spring.accent[0]);
U.uAccent.value.set(accent.r, accent.g, accent.b);
U.uAccentShare.value = SEASONS.spring.accent[1];

const diorama = new THREE.Group();
scene.add(diorama);
const fitScene = () => diorama.scale.setScalar(Math.max(0.45, Math.min(1, (innerWidth - 80) / 860, (innerHeight - 270) / 610)));
fitScene(); addEventListener('resize', fitScene);

const INITIAL: Stamp[] = [
  { id: 1, kind: 'land', x: 0, z: 0, rx: 8.0, rz: 6.8, angle: 0, scale: 1, height: 0, name: 'Core land', locked: true },
  { id: 2, kind: 'land', x: -5.4, z: 0.7, rx: 5.4, rz: 4.6, angle: -0.34, scale: 1, height: 0, name: 'West bank' },
  { id: 3, kind: 'land', x: 5.0, z: -0.5, rx: 5.6, rz: 4.7, angle: 0.22, scale: 1, height: 0, name: 'East bank' },
  { id: 4, kind: 'land', x: -1.1, z: -4.1, rx: 5.4, rz: 4.3, angle: 0.18, scale: 1, height: 0, name: 'Northern rise' },
  { id: 5, kind: 'land', x: 0.4, z: 4.5, rx: 6.0, rz: 4.4, angle: -0.15, scale: 1, height: 0, name: 'Southern lip' },
  { id: 6, kind: 'mound', x: -3.9, z: -3.4, rx: 4.4, rz: 3.7, angle: 0.23, scale: 1, height: 1.28, name: 'Wooded hill' },
  { id: 7, kind: 'terrace', x: 4.1, z: -2.0, rx: 3.5, rz: 2.8, angle: 0.20, scale: 1, height: 0.55, name: 'House terrace' },
  { id: 8, kind: 'clearing', x: -0.7, z: 1.2, rx: 4.0, rz: 2.7, angle: -0.30, scale: 1, height: 0, name: 'Meadow clearing' },
  { id: 9, kind: 'pond', x: -5.0, z: 3.5, rx: 2.45, rz: 1.75, angle: 0.32, scale: 1, height: 0.52, name: 'Garden pond' },
  { id: 10, kind: 'grove', x: 4.4, z: 4.0, rx: 3.1, rz: 2.5, angle: 0, scale: 1, height: 0, name: 'Spring grove' },
];
const stamps = INITIAL.map(s => ({ ...s }));
let nextId = 11;
const land = new StampLand(stamps);
diorama.add(land.group);
const rig = new CameraRig(renderer, target, post.mat, 12);
rig.setZoom(1);
rig.target.set(0, 0, 0);

interface Placed { root: THREE.Group; item: ItemId; x: number; z: number; anchor?: number; dx?: number; dz?: number }
let placed: Placed[] = [];
function addModel(item: ItemId, x: number, z: number, angle: number, seed: number, anchor?: number, dx = 0, dz = 0) {
  const m = ITEMS[item].build(makeRng(seed));
  m.recolor(SEASONS.spring);
  m.root.position.set(x, land.heightAt(x, z), z);
  m.root.rotation.y = angle;
  m.root.traverse(o => { if (o instanceof THREE.Mesh && !o.userData.bb) { o.castShadow = true; o.receiveShadow = true; } });
  diorama.add(m.root);
  placed.push({ root: m.root, item, x, z, anchor, dx, dz });
}
addModel('house1', 4.1, -2.0, 0.24, 11, 7);
addModel('torii', -3.2, -0.8, -0.38, 12);
addModel('lantern', 1.0, -2.2, 0, 13);
addModel('oak', -7.7, -3.0, 0, 14);
addModel('plum', -3.6, -5.7, 0, 15);
addModel('maple', -8.2, 1.3, 0, 16);
addModel('pine', 7.7, -4.0, 0, 17);
addModel('bamboo', 8.3, 2.9, 0, 18);
addModel('bamboo', 7.4, 4.1, 0, 19);
addModel('bush', -1.8, -4.9, 0, 20);
addModel('camellia', 1.3, -4.7, 0, 21);
addModel('hydrangea', -7.8, 4.7, 0, 22);
addModel('rock', -5.6, 6.2, 0, 23);
addModel('rock', -0.8, 5.7, 0, 24);
addModel('rock', 0.0, -5.6, 0, 25);
addModel('flowers', -1.5, 3.2, 0, 26);
addModel('flowers', 1.6, 1.5, 0, 27);
addModel('sasa', -8.8, -0.7, 0, 28);
addModel('tallGrass', 2.4, 6.1, 0, 29);

function addGrove(s: Stamp) {
  const trees: [ItemId, number, number][] = [
    ['oak', -1.4, 0.0], ['maple', 0.7, -0.7], ['pine', 1.6, 0.8],
    ['bush', -0.7, 1.2], ['sasa', 1.3, -1.2],
  ];
  for (let i = 0; i < trees.length; i++) {
    const [item, dx, dz] = trees[i];
    addModel(item, s.x + dx, s.z + dz, 0, s.id * 97 + i, s.id, dx, dz);
  }
}
for (const s of stamps) if (s.kind === 'grove') addGrove(s);

const COLORS: Record<StampKind, string> = { land: '#c6d7af', mound: '#d4a879', terrace: '#e1bf89', clearing: '#eee0a3', pond: '#83d4d7', grove: '#a9d191' };
const LABELS: Record<StampKind, string> = { land: 'Land', mound: 'Hill', terrace: 'Terrace', clearing: 'Clearing', pond: 'Pond', grove: 'Grove' };
const DEFAULTS: Record<StampKind, Pick<Stamp, 'rx' | 'rz' | 'height'>> = {
  land: { rx: 3.5, rz: 2.8, height: 0 }, mound: { rx: 3.3, rz: 2.7, height: 0.9 },
  terrace: { rx: 3.3, rz: 2.8, height: 0.5 }, clearing: { rx: 3.6, rz: 2.6, height: 0 },
  pond: { rx: 2.3, rz: 1.7, height: 0.5 }, grove: { rx: 3.0, rz: 2.4, height: 0 },
};

const handles: THREE.Mesh[] = [];
const markerGeo = new THREE.SphereGeometry(0.19, 10, 8);
const markerGroup = new THREE.Group();
diorama.add(markerGroup);
let outline: THREE.LineLoop | null = null;
let selected = 6;
let placing: StampKind | null = null;
const hint = document.getElementById('hint')!;
const stampList = document.getElementById('stamp-list')!;
const selectedName = document.getElementById('selected-name')!;
const size = document.getElementById('size') as HTMLInputElement;
const sizeValue = document.getElementById('size-value') as HTMLOutputElement;
const height = document.getElementById('height') as HTMLInputElement;
const heightValue = document.getElementById('height-value') as HTMLOutputElement;
const heightRow = document.getElementById('height-row')!;
const remove = document.getElementById('remove') as HTMLButtonElement;
const canvas = renderer.domElement;

const current = () => stamps.find(s => s.id === selected)!;
function drawOutline() {
  if (outline) { markerGroup.remove(outline); outline.geometry.dispose(); (outline.material as THREE.Material).dispose(); outline = null; }
  const s = current(), pos: number[] = [], c = Math.cos(s.angle), sn = Math.sin(s.angle);
  for (let i = 0; i < 96; i++) {
    const a = i * Math.PI * 2 / 96, u = Math.cos(a) * s.rx * s.scale, v = Math.sin(a) * s.rz * s.scale;
    const x = s.x + c * u + sn * v, z = s.z - sn * u + c * v;
    pos.push(x, land.heightAt(x, z) + 0.075, z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  outline = new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color: '#f7e4a7', depthTest: false, transparent: true, opacity: 0.78 }));
  outline.renderOrder = 11;
  markerGroup.add(outline);
}

function refreshScene() {
  land.build();
  for (const entry of placed) {
    const anchor = entry.anchor === undefined ? undefined : stamps.find(s => s.id === entry.anchor);
    if (entry.anchor !== undefined && !anchor) { entry.root.visible = false; continue; }
    const x = anchor ? anchor.x + (entry.dx ?? 0) * anchor.scale : entry.x;
    const z = anchor ? anchor.z + (entry.dz ?? 0) * anchor.scale : entry.z;
    entry.root.position.set(x, land.heightAt(x, z), z);
    entry.root.visible = land.inside(x, z, 0.04);
  }
  if (outline) { outline.geometry.dispose(); (outline.material as THREE.Material).dispose(); outline = null; }
  for (const h of handles) (h.material as THREE.Material).dispose();
  markerGroup.clear(); handles.length = 0;
  for (const s of stamps) {
    const mat = new THREE.MeshBasicMaterial({ color: COLORS[s.kind], depthTest: false });
    const marker = new THREE.Mesh(markerGeo, mat);
    marker.position.set(s.x, land.heightAt(s.x, s.z, s.kind === 'pond') + 0.30, s.z);
    marker.userData.stampId = s.id;
    marker.renderOrder = 10;
    marker.scale.setScalar(s.id === selected ? 1.3 : 1);
    markerGroup.add(marker); handles.push(marker);
  }
  drawOutline();
}

function refreshControls() {
  stampList.replaceChildren();
  for (const s of stamps) {
    const button = document.createElement('button');
    button.type = 'button'; button.classList.toggle('active', s.id === selected);
    const swatch = document.createElement('span'); swatch.className = 'swatch'; swatch.style.setProperty('--swatch', COLORS[s.kind]);
    button.append(swatch, s.name);
    button.addEventListener('click', () => { selected = s.id; placing = null; canvas.classList.remove('placing'); refreshControls(); refreshScene(); });
    stampList.append(button);
  }
  const s = current();
  selectedName.textContent = s.name;
  size.value = String(Math.round(s.scale * 100)); sizeValue.textContent = `${Math.round(s.scale * 100)}%`;
  const hasHeight = s.kind === 'mound' || s.kind === 'terrace' || s.kind === 'pond';
  heightRow.hidden = !hasHeight;
  if (hasHeight) { height.value = String(Math.round(s.height * 100)); heightValue.textContent = s.height.toFixed(2); heightRow.firstChild!.textContent = s.kind === 'pond' ? 'Depth ' : 'Height '; }
  remove.disabled = !!s.locked;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-add]')) button.classList.toggle('placing', button.dataset.add === placing);
  hint.textContent = placing ? `Click ${placing === 'land' ? 'near the island edge' : 'on the island'} to place a ${LABELS[placing].toLowerCase()} stamp` : 'Drag a colored pin to move its stamp. Select one below to change its size.';
}
refreshScene(); refreshControls();

size.addEventListener('input', () => { current().scale = Number(size.value) / 100; sizeValue.textContent = `${size.value}%`; refreshScene(); });
height.addEventListener('input', () => { current().height = Number(height.value) / 100; heightValue.textContent = current().height.toFixed(2); refreshScene(); });
remove.addEventListener('click', () => {
  const s = current(); if (s.locked) return;
  stamps.splice(stamps.indexOf(s), 1);
  if (s.kind === 'grove') {
    for (const entry of placed.filter(p => p.anchor === s.id)) diorama.remove(entry.root);
    placed = placed.filter(p => p.anchor !== s.id);
  }
  selected = stamps[0].id;
  refreshScene(); refreshControls();
});
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-add]')) button.addEventListener('click', () => {
  const kind = button.dataset.add as StampKind;
  placing = placing === kind ? null : kind;
  canvas.classList.toggle('placing', !!placing);
  refreshControls();
});
document.getElementById('reset')!.addEventListener('click', () => {
  for (const entry of placed.filter(p => p.anchor !== undefined && p.anchor > 10)) diorama.remove(entry.root);
  placed = placed.filter(p => p.anchor === undefined || p.anchor <= 10);
  stamps.splice(0, stamps.length, ...INITIAL.map(s => ({ ...s })));
  nextId = 11; selected = 6; placing = null; canvas.classList.remove('placing');
  refreshScene(); refreshControls();
  stampList.scrollLeft = 0;
});

const ray = new THREE.Raycaster();
const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
function pointAt(clientX: number, clientY: number, usePlane = false) {
  rig.ray(clientX, clientY, ray);
  const p = usePlane ? ray.ray.intersectPlane(plane, new THREE.Vector3()) : ray.intersectObject(land.top, false)[0]?.point;
  return p ? p.divideScalar(diorama.scale.x) : null;
}
let drag: { stamp: Stamp; dx: number; dz: number } | null = null;
canvas.addEventListener('pointerdown', e => {
  if (e.button !== 0) return;
  if (placing) {
    const p = pointAt(e.clientX, e.clientY, placing === 'land');
    if (!p || (placing === 'land' ? Math.hypot(p.x, p.z) > 9.5 : !land.inside(p.x, p.z, 0.03))) return;
    const id = nextId++, kind = placing;
    const number = stamps.filter(s => s.kind === kind).length + 1;
    const s: Stamp = { id, kind, x: p.x, z: p.z, ...DEFAULTS[kind], angle: 0, scale: 1, name: `${LABELS[kind]} ${number}` };
    stamps.push(s); if (kind === 'grove') addGrove(s);
    selected = id; placing = null; canvas.classList.remove('placing');
    refreshScene(); refreshControls(); stampList.scrollLeft = stampList.scrollWidth; e.stopImmediatePropagation();
    return;
  }
  rig.ray(e.clientX, e.clientY, ray);
  const hit = ray.intersectObjects(handles, false)[0];
  if (!hit) return;
  const s = stamps.find(q => q.id === hit.object.userData.stampId)!;
  selected = s.id; refreshControls(); refreshScene();
  if (s.locked) { e.stopImmediatePropagation(); return; }
  const p = pointAt(e.clientX, e.clientY, s.kind === 'land');
  if (!p) return;
  drag = { stamp: s, dx: s.x - p.x, dz: s.z - p.z };
  canvas.classList.add('dragging'); canvas.setPointerCapture(e.pointerId);
  e.stopImmediatePropagation();
});
canvas.addEventListener('pointermove', e => {
  if (!drag) return;
  const p = pointAt(e.clientX, e.clientY, drag.stamp.kind === 'land');
  if (!p) return;
  const x = p.x + drag.dx, z = p.z + drag.dz;
  if (drag.stamp.kind === 'land' ? Math.hypot(x, z) > 8.5 : !land.inside(x, z, 0.05)) return;
  drag.stamp.x = x; drag.stamp.z = z;
  refreshScene();
});
const release = () => { drag = null; canvas.classList.remove('dragging'); };
canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
rig.attach(canvas, () => !drag && !placing);

addEventListener('keydown', e => {
  if ((e.target as HTMLElement).tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  if (key === 'q') rig.rotate(-1);
  if (key === 'e') rig.rotate(1);
  if (key === '+' || key === '=') rig.setZoom(rig.zoom + 1);
  if (key === '-') rig.setZoom(rig.zoom - 1);
  if (key === 'escape' && placing) { placing = null; canvas.classList.remove('placing'); refreshControls(); }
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

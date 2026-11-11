import * as THREE from 'three';
import './style.css';
import { CameraRig } from './render/camera';
import { applyLook, createPost } from './render/post';
import { U } from './render/shared';
import { createHud } from './ui/hud';
import { createLookPanel, type Tuning } from './ui/lookPanel';
import { createToolbar } from './ui/toolbar';
import { ITEMS } from './objects/catalog';
import { History } from './tools/history';
import { BRUSH, Tools } from './tools/tools';
import { Objects } from './world/objects';
import { loadStarter } from './world/starterScene';
import { Grass } from './world/grass';
import { SEASONS, type SeasonName } from './world/seasons';
import { Terrain } from './world/terrain';
import { HALF, World } from './world/world';

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(devicePixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.setClearColor('#000000', 0); // alpha 0 marks "sky" for the post pass
document.getElementById('app')!.appendChild(renderer.domElement);

const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
rt.depthTexture = new THREE.DepthTexture(1, 1);
const post = createPost(rt);

// ---------- scene ----------
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight('#ffffff', '#8a8f7a', 1);
const sun = new THREE.DirectionalLight('#ffffff', 1);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 0.5, far: 100 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
scene.add(hemi, sun, sun.target);

let season: SeasonName = 'spring';
const world = World.starter();
const terrain = new Terrain(world, SEASONS[season].ground);
scene.add(terrain.group);
const objects = new Objects(world, SEASONS[season]);
scene.add(objects.group);
let grassDirty = false;
objects.onGridChange = () => { grassDirty = true; };
loadStarter(objects);
const grass = new Grass(world, scene, SEASONS[season].ground);
grass.blocked = (x, z) => objects.occupied(x, z);
grass.build();
grassDirty = false;

const rig = new CameraRig(renderer, rt, post.mat, HALF);
const history = new History(objects);
const tools = new Tools(scene, world, terrain, objects, history, rig, renderer.domElement, SEASONS[season]);
rig.attach(renderer.domElement, () => tools.panning);
const hud = createHud();

// ---------- build toolbar ----------
const toolbar = createToolbar({
  select: (t) => tools.setTool(t === tools.tool ? null : t),
  undo: () => history.undo(),
  redo: () => history.redo(),
  reset: () => { tools.setTool(null); tools.selected = null; objects.clear(); loadStarter(objects); history.clear(); },
});
const syncToolbar = () => {
  toolbar.update(tools.tool, tools.rot, tools.brush, BRUSH[tools.brush], history.canUndo, history.canRedo, tools.selected ? ITEMS[tools.selected.item].label : null);
  renderer.domElement.classList.toggle('tool', tools.tool !== null);
};
tools.onChange = syncToolbar; history.onChange = syncToolbar; syncToolbar();

// ---------- tuning panel ----------
const panel = createLookPanel((t: Tuning) => {
  applyLook(t, sun, hemi, post.mat, new THREE.Vector3());
  rig.elev = THREE.MathUtils.degToRad(t.tilt);
  if (t.zoom !== rig.zoom) rig.setZoom(t.zoom);
  if (t.season !== season) {
    season = t.season;
    terrain.recolor(SEASONS[season].ground);
    grass.recolor(SEASONS[season].ground);
    objects.setSeason(SEASONS[season]);
    tools.setSeason(SEASONS[season]);
  }
  const gp = grass.params;
  if (t.perTile !== gp.perTile || t.tallShare !== gp.tallShare) { Object.assign(gp, { perTile: t.perTile, tallShare: t.tallShare, bladeTone: t.bladeTone }); grass.build(); }
  else if (t.bladeTone !== gp.bladeTone) { gp.bladeTone = t.bladeTone; grass.recolor(SEASONS[season].ground); }
  hud.setInfo({ season: SEASONS[season].label, tilt: t.tilt, zoom: rig.zoom });
});
rig.onZoom = (z) => { panel.setZoom(z); hud.setInfo({ zoom: z }); };

// ---------- keys ----------
const keys = new Set<string>();
addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
  if (tools.key(e)) return;
  if (e.metaKey || e.ctrlKey) return;
  const k = e.key.toLowerCase(); keys.add(k);
  if (k === 'q') rig.rotate(-1);
  if (k === 'e') rig.rotate(1);
  if (k === '=' || k === '+') rig.setZoom(rig.zoom + 1);
  if (k === '-') rig.setZoom(rig.zoom - 1);
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => keys.clear());

// ---------- loop ----------
let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  hud.tick(now);
  U.uTime.value = now / 1000;
  const sp = 260 * dt;
  if (keys.has('a')) rig.panBy(sp, 0);
  if (keys.has('d')) rig.panBy(-sp, 0);
  if (keys.has('w')) rig.panBy(0, sp);
  if (keys.has('s')) rig.panBy(0, -sp);
  rig.update(dt);
  tools.update();
  if (grassDirty) { grassDirty = false; grass.build(); }
  renderer.setRenderTarget(rt); renderer.render(scene, rig.renderCam);
  renderer.setRenderTarget(null); renderer.render(post.scene, post.camera);
}
renderer.setAnimationLoop(frame);

// handy for debugging in the console
Object.assign(window, { niwa: { world, rig, scene, grass, terrain, objects, tools, history, step: (ms = 1000) => { for (let t = 0; t < ms; t += 16) frame(performance.now() + t); } } });

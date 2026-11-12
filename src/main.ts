import * as THREE from 'three';
import './style.css';
import { CameraRig } from './render/camera';
import { applyLook, createPost } from './render/post';
import { U } from './render/shared';
import { createHud } from './ui/hud';
import { Stats } from './ui/stats';
import { createLookPanel, type Tuning } from './ui/lookPanel';
import { createToolbar } from './ui/toolbar';
import { ITEMS } from './objects/catalog';
import { History } from './tools/history';
import { BRUSH, Tools } from './tools/tools';
import { STROKE } from './tools/gridStroke';
import { Objects } from './world/objects';
import { loadStarter, starterLand } from './world/starterScene';
import { Editor } from './world/edit';
import { Features } from './world/features';
import { Water } from './world/water';
import { Grass } from './world/grass';
import { blendSeason, SEASON_ORDER, SEASONS, type Season, type SeasonName } from './world/seasons';
import { Clock, skyAt, type Sky } from './world/sky';
import { Ambient } from './world/ambient';
import { glassMat } from './objects/build';
import { createClockPanel } from './ui/clockPanel';
import { DEFAULT_LOOK } from './render/post';
import { Terrain } from './world/terrain';
import { CALM_GROUND, CALM_SHADOW_RADIUS, STYLE, calmBase } from './render/style';
import { createComparePanel } from './ui/comparePanel';
import { HALF, Surface, World } from './world/world';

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
// calm-look prototype: the second side of the comparison renders here
const rtB = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
rtB.depthTexture = new THREE.DepthTexture(1, 1);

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
/** The season as drawn right now (part-way between two during the ~1 s crossfade). */
let cur: Season = SEASONS[season], fadeFrom: Season = cur, fadeT = 1;
const world = World.starter();
const terrain = new Terrain(world, cur.ground);
scene.add(terrain.group);
const objects = new Objects(world, cur);
scene.add(objects.group);
let grassDirty = false, worldDirty = false, waterTiles = -1;
objects.onGridChange = () => { grassDirty = true; };
starterLand(new Editor(world, objects));
const starterSnap = world.snapshot();
loadStarter(objects);
const water = new Water(world), features = new Features(world), ambient = new Ambient(world);
scene.add(water.group, features.group, ambient.group);
const grass = new Grass(world, scene, cur.ground);
grass.blocked = (x, z) => objects.occupied(x, z);
// calm prototype: sparser tufts gathered at edges, closer to the ground colour
const grassCalm = new Grass(world, scene, cur.ground, { cluster: true });
Object.assign(grassCalm.params, { perTile: CALM_GROUND.perTile, bladeTone: CALM_GROUND.bladeTone });
grassCalm.blocked = grass.blocked;
const buildGrass = () => { grass.build(); grassCalm.build(); };
terrain.build(cur.ground);
buildGrass();
grassDirty = false;
ambient.placeFlies();

/** Rebuild everything drawn from the land after an edit, undo or reset. */
function refreshWorld() {
  worldDirty = false; grassDirty = false; waterTiles = -1;
  world.solveWater();
  terrain.build(cur.ground);
  water.build();
  features.build();
  buildGrass();
  objects.reposition();
  ambient.placeFlies();
}

const rig = new CameraRig(renderer, rt, post.mat, HALF);
const history = new History(objects, world, () => { worldDirty = true; });
const tools = new Tools(scene, world, terrain, objects, history, rig, renderer.domElement, cur);
tools.onWorld = () => { worldDirty = true; };
rig.attach(renderer.domElement, () => tools.panning);
const hud = createHud();
const stats = new Stats(renderer);

// ---------- build toolbar ----------
const toolbar = createToolbar({
  select: (t) => tools.setTool(t === tools.tool ? null : t),
  undo: () => history.undo(),
  redo: () => history.redo(),
  reset: () => {
    tools.setTool(null); tools.selected = null;
    objects.clear(); world.restore(starterSnap); loadStarter(objects);
    refreshWorld(); history.clear();
  },
});
const syncToolbar = () => {
  toolbar.update(tools.tool, tools.rot, tools.brush, BRUSH[tools.brush], history.canUndo, history.canRedo, tools.selected ? ITEMS[tools.selected.item].label : null);
  renderer.domElement.classList.toggle('tool', tools.tool !== null);
};
tools.onChange = syncToolbar; history.onChange = syncToolbar; syncToolbar();

// ---------- tuning panel ----------
let base: Tuning = { ...DEFAULT_LOOK } as Tuning;
const panel = createLookPanel((t: Tuning) => {
  base = t;
  rig.elev = THREE.MathUtils.degToRad(t.tilt);
  if (t.zoom !== rig.zoom) rig.setZoom(t.zoom);
  const gp = grass.params;
  if (t.perTile !== gp.perTile || t.tallShare !== gp.tallShare) { Object.assign(gp, { perTile: t.perTile, tallShare: t.tallShare, bladeTone: t.bladeTone }); grass.build(); }
  else if (t.bladeTone !== gp.bladeTone) { gp.bladeTone = t.bladeTone; grass.recolor(cur.ground); }
  STROKE.lockAfter = t.lockAfter; STROKE.turn = t.turnTolerance;
  rig.rotateTime = t.rotateTime; rig.smoothRotate = t.smoothRotation;
  hud.setInfo({ tilt: t.tilt, zoom: rig.zoom });
});
rig.onZoom = (z) => { panel.setZoom(z); hud.setInfo({ zoom: z }); };

// ---------- time & seasons ----------
const clock = new Clock();
let letChange = false;
/** Paint the land and everything on it in a season (or a blend of two). */
function applySeason(S: Season) {
  terrain.recolor(S.ground); grass.recolor(S.ground, S.snow); grassCalm.recolor(S.ground, S.snow); objects.setSeason(S); tools.setSeason(S);
  U.uIce.value = S.ice; U.uSnow.value = S.snow;
  const ac = new THREE.Color(S.accent[0]); U.uAccent.value.set(ac.r, ac.g, ac.b); U.uAccentShare.value = S.accent[1];
}
/** Switch season with a short crossfade. */
function setSeason(s: SeasonName) {
  if (s === season) return;
  fadeFrom = cur; season = s; fadeT = 0;
  clockPanel.setSeason(s); hud.setInfo({ season: SEASONS[s].label });
}
const clockPanel = createClockPanel(clock, { season: setSeason, letChange: (on) => { letChange = on; } });
clock.onNewDay = (d) => { if (letChange && (d - 1) % 3 === 0) setSeason(SEASON_ORDER[(SEASON_ORDER.indexOf(season) + 1) % 4]); };
clockPanel.setSeason(season); hud.setInfo({ season: SEASONS[season].label });
U.uSnow.value = cur.snow;
{ const ac = new THREE.Color(cur.accent[0]); U.uAccent.value.set(ac.r, ac.g, ac.b); U.uAccentShare.value = cur.accent[1]; }

const sky: Sky = { look: { ...DEFAULT_LOOK }, tint: new THREE.Vector3(), night: 0 };
const skyCalm: Sky = { look: { ...DEFAULT_LOOK }, tint: new THREE.Vector3(), night: 0 };
const DAY_GLASS = new THREE.Color('#9fb4ba'), NIGHT_GLASS = new THREE.Color('#ffd27a'), chimneys: THREE.Vector3[] = [], center = new THREE.Vector3();
/** Light the scene for the current time of day. */
function updateSky(dt: number) {
  skyAt(base, clock.hour, sky);
  skyAt(calmBase(base), clock.hour, skyCalm);
  const lit = THREE.MathUtils.smoothstep(sky.night, 0.2, 0.75);
  glassMat.color.copy(DAY_GLASS).lerp(NIGHT_GLASS, lit);
  U.uLampCount.value = objects.lights(U.uLamps.value);
  ambient.update(dt, objects.chimneys(chimneys), sky.night, cur.fireflies, rig.k);
}

// ---------- calm-look comparison ----------
/** Light and dress the scene as one side of the comparison (also sets that side's post uniforms). */
function useSide(calm: boolean) {
  const s = calm ? skyCalm : sky;
  applyLook(s.look, sun, hemi, post.mat, center);
  U.uTint.value.copy(s.tint); U.uNight.value = s.night;
  const quiet = calm && STYLE.layers.ground;
  if (grass.mesh) grass.mesh.visible = !quiet;
  if (grassCalm.mesh) grassCalm.mesh.visible = quiet;
  objects.setStyle(calm ? STYLE.layers : null);
  sun.shadow.radius = calm && STYLE.layers.shadows ? CALM_SHADOW_RADIUS : 1;
}
function drawScene(calm: boolean, target: THREE.WebGLRenderTarget) {
  useSide(calm);
  renderer.setRenderTarget(target); renderer.render(scene, rig.renderCam);
}
function drawPost(target: THREE.WebGLRenderTarget) {
  post.mat.uniforms.tColor.value = target.texture; post.mat.uniforms.tDepth.value = target.depthTexture;
  renderer.setRenderTarget(null); renderer.render(post.scene, post.camera);
}
/** Draw one frame: Current, Calm, or both split at STYLE.split. */
function draw(mode = STYLE.mode) {
  if (rtB.width !== rt.width || rtB.height !== rt.height) rtB.setSize(rt.width, rt.height);
  if (mode !== 'split') { drawScene(mode === 'calm', rt); drawPost(rt); return; }
  drawScene(false, rt); drawScene(true, rtB);
  const W = innerWidth, H = innerHeight, x = Math.round(W * STYLE.split);
  renderer.setScissorTest(true);
  useSide(false); renderer.setScissor(0, 0, x, H); drawPost(rt);
  useSide(true); renderer.setScissor(x, 0, W - x, H); drawPost(rtB);
  renderer.setScissorTest(false);
}

/** Jump straight to a season (no crossfade), for snapshots. */
function setSeasonNow(s: SeasonName) {
  season = s; cur = fadeFrom = SEASONS[s]; fadeT = 1; applySeason(cur);
  clockPanel.setSeason(s); hud.setInfo({ season: SEASONS[s].label });
}

const SNAP_SPOTS: [string, number, number][] = [['cottage', -1, 3], ['woods', -9, -9], ['river-edge', -9, 12]];
const SNAP_HOURS: [string, number][] = [['Day', 11], ['Dusk', 18.6], ['Night', 22]];
/** Render the A/B grid (per view: seasons × day/dusk/night, Current | Calm) and download one PNG per view. */
async function runSnapshots(download = true) {
  compare.busy(true, 'Rendering…');
  const saved = { target: rig.target.clone(), hour: clock.hour, season, playing: clock.playing };
  clock.playing = false;
  const dpr = renderer.getPixelRatio(), cw = Math.round(400 * dpr), ch = Math.round(260 * dpr), gap = Math.round(6 * dpr), head = Math.round(46 * dpr), side = Math.round(70 * dpr);
  const sx = Math.round((innerWidth * dpr - cw) / 2), sy = Math.round((innerHeight * dpr - ch) / 2);
  const gl = renderer.getContext();

  // performance of each side at the current view, full screen
  const perf: Record<string, string> = {};
  for (const m of ['current', 'calm'] as const) {
    renderer.info.reset(); draw(m);
    const calls = renderer.info.render.calls, tris = renderer.info.render.triangles;
    draw(m); gl.finish();
    const t = performance.now(); for (let i = 0; i < 20; i++) draw(m); gl.finish();
    perf[m] = `${m}: ${((performance.now() - t) / 20).toFixed(2)} ms/frame · ${calls} draws · ${(tris / 1000).toFixed(1)}k tris`;
  }

  for (const [name, x, z] of SNAP_SPOTS) {
    const out = document.createElement('canvas');
    out.width = side + SNAP_HOURS.length * (2 * cw + gap * 3); out.height = head + SEASON_ORDER.length * (ch + gap);
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#101314'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.fillStyle = '#eef1ea'; ctx.font = `${13 * dpr}px Figtree, system-ui, sans-serif`;
    ctx.fillText(`${name} · layers: ${Object.entries(STYLE.layers).filter(([, on]) => on).map(([k]) => k).join(', ')} · ${perf.current} · ${perf.calm}`, 8 * dpr, 18 * dpr);
    SNAP_HOURS.forEach(([label], i) => {
      const x0 = side + i * (2 * cw + gap * 3);
      ctx.fillText(`${label} — Current`, x0, 38 * dpr); ctx.fillText(`${label} — Calm`, x0 + cw + gap, 38 * dpr);
    });
    rig.target.set(x, 0, z);
    for (const [row, s] of SEASON_ORDER.entries()) {
      setSeasonNow(s);
      const y0 = head + row * (ch + gap);
      ctx.fillStyle = '#eef1ea'; ctx.fillText(SEASONS[s].label, 8 * dpr, y0 + 20 * dpr);
      for (const [i, [, h]] of SNAP_HOURS.entries()) {
        clock.hour = h; updateSky(0); rig.update(0);
        for (const calm of [false, true]) {
          draw(calm ? 'calm' : 'current');
          ctx.drawImage(renderer.domElement, sx, sy, cw, ch, side + i * (2 * cw + gap * 3) + (calm ? cw + gap : 0), y0, cw, ch);
        }
      }
      await new Promise((r) => setTimeout(r, 0)); // let the UI breathe between rows
    }
    const blob = await new Promise<Blob | null>((r) => out.toBlob(r, 'image/png'));
    if (blob && download) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `niwa-calm-${name}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
    lastSnapshots.push(`${out.width}×${out.height} ${perf.current} | ${perf.calm}`);
  }
  rig.target.copy(saved.target); clock.hour = saved.hour; clock.playing = saved.playing; setSeasonNow(saved.season);
  compare.busy(false);
}
const lastSnapshots: string[] = [];
const compare = createComparePanel({ snapshots: () => { lastSnapshots.length = 0; void runSnapshots(); } });

// ---------- keys ----------
const keys = new Set<string>();
addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
  if (tools.key(e)) return;
  if (e.key === '`') { hud.toggleStats(); return; }
  if (e.metaKey || e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (compare.key(k)) return;
  keys.add(k);
  if (k === 'p') clockPanel.togglePlay();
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
  const frameMs = now - last, dt = Math.min(0.05, frameMs / 1000); last = now;
  const t0 = performance.now();
  U.uTime.value = now / 1000;
  const sp = 260 * dt;
  if (keys.has('a')) rig.panBy(sp, 0);
  if (keys.has('d')) rig.panBy(-sp, 0);
  if (keys.has('w')) rig.panBy(0, sp);
  if (keys.has('s')) rig.panBy(0, -sp);
  rig.update(dt);
  clock.update(dt); clockPanel.update();
  if (fadeT < 1) {
    fadeT = Math.min(1, fadeT + dt / 1.0);
    cur = blendSeason(fadeFrom, SEASONS[season], THREE.MathUtils.smoothstep(fadeT, 0, 1));
    applySeason(cur);
  }
  updateSky(dt);
  tools.update();
  if (worldDirty) refreshWorld();
  if (grassDirty) { grassDirty = false; buildGrass(); }
  water.update(dt);
  const t1 = performance.now();
  stats.beginRender();
  draw();
  stats.endRender();
  const t2 = performance.now();
  if (waterTiles < 0) waterTiles = world.surf.reduce((n, s) => n + (s === Surface.Water ? 1 : 0), 0);
  const res = post.mat.uniforms.uRes.value;
  const sum = stats.frame(now, frameMs, t1 - t0, t2 - t1, { objects: objects.count, grass: grass.count, water: waterTiles, artW: res.x, artH: res.y });
  if (sum) hud.setStats(sum.fps, sum.lines);
}
renderer.setAnimationLoop(frame);

// handy for debugging in the console
Object.assign(window, { niwa: { STYLE, skyCalm, lastSnapshots, runSnapshots, grassCalm, world, rig, scene, grass, terrain, objects, tools, history, water, features, ambient, clock, setSeason, refreshWorld, step: (ms = 1000) => { for (let t = 0; t < ms; t += 16) frame(performance.now() + t); } } });

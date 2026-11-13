import * as THREE from 'three';
import './style.css';
import { CameraRig } from './render/camera';
import { applyLook, createPost } from './render/post';
import { U } from './render/shared';
import { createHud } from './ui/hud';
import { Stats } from './ui/stats';
import { createLookPanel, type Tuning } from './ui/lookPanel';
import { createBuildMenu } from './ui/buildMenu';
import { Thumbs } from './render/thumbs';
import { readSave, writeSave } from './world/save';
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
import { SnowMap } from './world/snowMap';
import { Weather, type WeatherKind } from './world/weather';
import { Precip } from './world/precip';
import { glassMat } from './objects/build';
import { createClockPanel } from './ui/clockPanel';
import { DEFAULT_LOOK } from './render/post';
import { Terrain } from './world/terrain';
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

// ---------- scene ----------
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight('#ffffff', '#8a8f7a', 1);
const sun = new THREE.DirectionalLight('#ffffff', 1);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -26, right: 26, top: 26, bottom: -26, near: 0.5, far: 100 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
scene.add(hemi, sun, sun.target);

/** The autosaved island, if there is one (read before anything is built, so it starts in the saved season). */
const saved = readSave();
let season: SeasonName = saved?.meta.season ?? 'spring';
/** The season as drawn right now (part-way between two during the ~1 s crossfade). */
let cur: Season = SEASONS[season], fadeFrom: Season = cur, fadeT = 1;
const world = World.starter();
const terrain = new Terrain(world, cur.ground);
scene.add(terrain.group);
const objects = new Objects(world, cur);
scene.add(objects.group);
let grassDirty = false, worldDirty = false, waterTiles = -1;
objects.onGridChange = () => { worldDirty = true; }; // buildings pin the ground under them (and push grass aside)
starterLand(new Editor(world, objects));
world.updatePlateau(); // objects are placed (and checked against slopes) on the land as it now is
loadStarter(objects);
if (saved) { objects.clear(); world.restore(saved.land); world.solveWater(); world.updatePlateau(); for (const r of saved.objects) objects.add(r); }
const water = new Water(world), features = new Features(world), ambient = new Ambient(world);
scene.add(water.group, features.group, ambient.group);
const grass = new Grass(world, scene, cur.ground);
grass.blocked = (x, z) => objects.occupied(x, z);
terrain.build(cur.ground);
objects.reposition();
grass.build();
grassDirty = false;
ambient.placeFlies();

// how deep the snow lies on the ground: rebuilt (only while there's snow) when the land or objects change
const snowMap = new SnowMap();
U.uSnowMap.value = snowMap.texture; U.uSnowMapOn.value = 1;
let snowDirty = true;

/** Rebuild everything drawn from the land after an edit, undo or reset. */
function refreshWorld() {
  worldDirty = false; grassDirty = false; waterTiles = -1;
  world.solveWater();
  terrain.build(cur.ground);
  water.build();
  features.build();
  grass.build();
  objects.reposition();
  ambient.placeFlies();
  snowDirty = true;
}

const rig = new CameraRig(renderer, rt, post.mat, HALF);
const history = new History(objects, world, () => { worldDirty = true; });
const tools = new Tools(scene, world, objects, history, rig, renderer.domElement, cur);
tools.onWorld = () => { worldDirty = true; };
// Mid-stroke with a hill brush, only what's under the brush moves: ground vertices, nearby objects and
// grass tufts are re-seated in place every frame; paths and fences are re-laid (without repainting the path
// image) a few times a second. The full rebuild runs when the stroke ends.
let heightsAt = 0;
tools.onHeights = (area) => {
  terrain.updateHeights(area);
  objects.reposition(area);
  grass.reseat(area);
  const now = performance.now();
  if (now - heightsAt > 120) { heightsAt = now; features.build(false); }
};
// and when the stroke ends: the last re-lay of paths and fences, and fireflies back over the new ground
tools.onSculptEnd = () => { features.build(false); ambient.placeFlies(); };
rig.attach(renderer.domElement, () => tools.panning);
const hud = createHud();
let thumbs: Thumbs | null = null;
const stats = new Stats(renderer);

// ---------- build menu ----------
const buildMenu = createBuildMenu({
  select: (t) => tools.setTool(t === tools.tool ? null : t),
  undo: () => history.undo(),
  redo: () => history.redo(),
  reset: () => {
    // a total reset: empty, flat meadow. One undo step brings everything back.
    tools.setTool(null); tools.selected = null;
    history.do({ add: [], remove: objects.records, world: { before: world.snapshot(), after: new World().snapshot() } });
    saveNow();
  },
  thumbs: (canvases) => (thumbs ??= new Thumbs(renderer)).render(base, SEASONS[season], rig.elev, canvases),
});
const syncToolbar = () => {
  buildMenu.update(tools.tool, tools.rot, tools.brush, BRUSH[tools.brush], history.canUndo, history.canRedo, tools.selected ? ITEMS[tools.selected.item].label : null);
  renderer.domElement.classList.toggle('tool', tools.tool !== null);
};
tools.onChange = syncToolbar; history.onChange = () => { syncToolbar(); scheduleSave(); snowDirty = true; }; syncToolbar();

// ---------- autosave ----------
let saveTimer = 0;
function saveNow() {
  clearTimeout(saveTimer);
  writeSave(world, objects.records, { hour: clock.hour, day: clock.day, speed: clock.speed, playing: clock.playing, season, letChange, weather: weather.kind, autoWeather: weather.auto });
}
/** Save shortly after a change (edits come in bursts: a stroke, then undo, …). */
function scheduleSave() { clearTimeout(saveTimer); saveTimer = window.setTimeout(saveNow, 800); }
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
setInterval(saveNow, 30000); // keeps the time of day roughly where it was

// ---------- tuning panel ----------
/** The tuned look changed: redraw thumbnails once the sliders settle. */
let thumbTimer = 0, thumbLook = '';
function invalidateThumbs() { clearTimeout(thumbTimer); thumbTimer = window.setTimeout(() => buildMenu.invalidate(), 300); }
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
  // thumbnails only depend on the light, colours and tilt (not zoom, grass or drawing settings)
  const key = JSON.stringify([t.tilt, ...Object.keys(DEFAULT_LOOK).map((k) => t[k as keyof Tuning])]);
  if (key !== thumbLook) { thumbLook = key; invalidateThumbs(); }
});
rig.onZoom = (z) => { panel.setZoom(z); };

// ---------- time & seasons ----------
// ---------- weather ----------
const weather = new Weather(), precip = new Precip();
scene.add(precip.group);
if (saved?.meta.weather) {
  weather.kind = saved.meta.weather; weather.auto = saved.meta.autoWeather;
  weather.rain = weather.kind === 'rain' ? 1 : 0; weather.snow = weather.kind === 'snow' ? 1 : 0;
}
/** How wet the ground is: soaks in while it rains, dries slowly after. */
let wet = weather.rain;
const OVERCAST_TINT = new THREE.Vector3(0.84, 0.88, 0.95), oneV = new THREE.Vector3(1, 1, 1), tmpV = new THREE.Vector3();
function setWeather(k: WeatherKind) { weather.set(k); clockPanel.setWeather(k); scheduleSave(); }

const clock = new Clock();
let letChange = saved?.meta.letChange ?? false;
if (saved) Object.assign(clock, { hour: saved.meta.hour, day: saved.meta.day, speed: saved.meta.speed, playing: saved.meta.playing });
/** Paint the land and everything on it in a season (or a blend of two). */
function applySeason(S: Season) {
  terrain.recolor(S.ground); grass.recolor(S.ground, S.snow); objects.setSeason(S); tools.setSeason(S);
  U.uIce.value = S.ice; U.uSnow.value = S.snow;
  setAccent(S);
}
/** The season's accent (blossom, autumn reds) as flecks on tree canopies. */
function setAccent(S: Season) {
  const ac = new THREE.Color(S.accent[0]); U.uAccent.value.set(ac.r, ac.g, ac.b); U.uAccentShare.value = S.accent[1];
}
/** Switch season with a short crossfade. */
function setSeason(s: SeasonName) {
  if (s === season) return;
  fadeFrom = cur; season = s; fadeT = 0;
  clockPanel.setSeason(s); hud.setInfo(SEASONS[s].label);
  scheduleSave();
}
const clockPanel = createClockPanel(clock, {
  season: setSeason, letChange: (on) => { letChange = on; }, changed: scheduleSave,
  weather: setWeather, autoWeather: (on) => { weather.auto = on; },
});
clockPanel.setWeather(weather.kind); clockPanel.setAutoWeather(weather.auto);
clock.onNewDay = (d) => { if (letChange && (d - 1) % 3 === 0) setSeason(SEASON_ORDER[(SEASON_ORDER.indexOf(season) + 1) % 4]); };
clockPanel.setSeason(season); clockPanel.setLetChange(letChange); hud.setInfo(SEASONS[season].label);
applySeason(cur); // the starting (possibly saved) season, everywhere

const sky: Sky = { look: { ...DEFAULT_LOOK }, tint: new THREE.Vector3(), night: 0 };
const DAY_GLASS = new THREE.Color('#9fb4ba'), NIGHT_GLASS = new THREE.Color('#ffd27a'), chimneys: THREE.Vector3[] = [], center = new THREE.Vector3();
/** Light the scene for the current time of day. */
function updateSky(dt: number) {
  skyAt(base, clock.hour, sky);
  // rain and snowfall: an overcast sky (dimmer, softer, cooler, no light shafts)
  const oc = weather.overcast, L = sky.look;
  if (oc > 0) {
    L.sunIntensity *= 1 - 0.55 * oc; L.ambient += 0.22 * oc; L.shafts *= 1 - oc; L.clouds *= 1 - oc;
    L.highlightBoost = 1 + (L.highlightBoost - 1) * (1 - oc); L.saturation *= 1 - 0.14 * oc;
    sky.tint.multiply(tmpV.copy(oneV).lerp(OVERCAST_TINT, oc));
  }
  applyLook(L, sun, hemi, post.mat, center);
  wet = Math.max(0, Math.min(weather.rain, wet + (weather.rain > 0.3 ? dt / 8 : 0)), wet - dt / 40);
  U.uWet.value = wet; U.uRipples.value += weather.rain * 0.22; U.uSway.value = weather.wind;
  U.uTint.value.copy(sky.tint); U.uNight.value = sky.night;
  const lit = THREE.MathUtils.smoothstep(sky.night, 0.2, 0.75);
  glassMat.color.copy(DAY_GLASS).lerp(NIGHT_GLASS, lit);
  U.uLampCount.value = objects.lights(U.uLamps.value);
  ambient.update(dt, objects.chimneys(chimneys), sky.night, cur.fireflies * (1 - oc), rig.k, weather.wind);
  precip.update(dt, rig.target, weather.rain, weather.snow, weather.wind, rig.k);
}

// ---------- keys ----------
const keys = new Set<string>();
addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    // close the controls card, then (with nothing to cancel) the build menu
    if (hud.closeHelp()) return;
    if (!tools.tool && !tools.selected && buildMenu.open) { buildMenu.setOpen(false); return; }
  }
  if (tools.key(e)) return;
  if (e.key === '`') { hud.toggleStats(); return; }
  if (e.key === '?') { hud.toggleHelp(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === 'b') { buildMenu.setOpen(!buildMenu.open); return; }
  if (k === 't') { panel.toggle(); return; }
  if (/^[1-9]$/.test(k) && buildMenu.pick(+k)) return;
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
  const h0 = clock.hour, d0 = clock.day;
  clock.update(dt); clockPanel.update();
  if (weather.update(dt, Math.max(0, (clock.day - d0) * 24 + clock.hour - h0), season)) { clockPanel.setWeather(weather.kind); scheduleSave(); }
  if (fadeT < 1) {
    fadeT = Math.min(1, fadeT + dt / 1.0);
    cur = blendSeason(fadeFrom, SEASONS[season], THREE.MathUtils.smoothstep(fadeT, 0, 1));
    applySeason(cur);
    if (fadeT === 1) buildMenu.invalidate();
  }
  thumbs?.tick();
  updateSky(dt);
  tools.update();
  if (worldDirty) refreshWorld();
  if (grassDirty) { grassDirty = false; grass.build(); }
  if (snowDirty && U.uSnow.value > 0) { snowDirty = false; snowMap.build(world, objects.records); }
  water.update(dt);
  const t1 = performance.now();
  stats.beginRender();
  renderer.setRenderTarget(rt); renderer.render(scene, rig.renderCam);
  post.render(renderer);
  stats.endRender();
  const t2 = performance.now();
  if (waterTiles < 0) waterTiles = world.surf.reduce((n, s) => n + (s === Surface.Water ? 1 : 0), 0);
  const res = post.mat.uniforms.uRes.value;
  const sum = stats.frame(now, frameMs, t1 - t0, t2 - t1, { objects: objects.count, grass: grass.count, water: waterTiles, artW: res.x, artH: res.y });
  if (sum) hud.setStats(sum.fps, sum.lines);
}
renderer.setAnimationLoop(frame);

// handy for debugging in the console
Object.assign(window, { niwa: { renderer, post, rt, world, rig, scene, grass, terrain, objects, tools, history, water, features, ambient, clock, setSeason, refreshWorld, snowMap, U, weather, setWeather, buildMenu, saveNow, step: (ms = 1000) => { for (let t = 0; t < ms; t += 16) frame(performance.now() + t); } } });

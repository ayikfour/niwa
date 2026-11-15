import { TUNE } from './tune';
import type { createWorldPanels as CreateWorldPanels } from './ui/worldPanel';
import * as THREE from 'three';
import './style.css';
import { CameraRig } from './render/camera';
import { applyLook, createPost } from './render/post';
import { U, srgb } from './render/shared';
import { createHud } from './ui/hud';
import { Stats } from './ui/stats';
import type { Tuning } from './ui/lookPanel';
import { createBuildMenu } from './ui/buildMenu';
import { ThumbClient } from './render/thumbClient';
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
import { HALF, HN, K, N, Surface, World } from './world/world';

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
post.mat.uniforms.uFogOn.value = 1;

// ---------- scene ----------
const scene = new THREE.Scene();
const hemi = new THREE.HemisphereLight('#ffffff', '#8a8f7a', 1);
const sun = new THREE.DirectionalLight('#ffffff', 1);
sun.castShadow = true;
sun.shadow.mapSize.set(3072, 3072);
// the shadow map covers the whole island (plus room for tall trees and the sun's slant)
const SH = HALF + 10;
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 0.5, far: 100 + N });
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

/** Rebuild everything drawn from the land (a reset, a loaded island, a changed look). */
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
  drawn = landState();
}

// ---------- local refresh after an edit ----------
/** The land as last drawn: each edit (or undo) is diffed against it, and only what changed is rebuilt. */
const landState = () => ({ h: world.h.slice(), surf: world.surf.slice(), fence: world.fence.slice(), spring: world.spring.slice(), bridge: world.bridge.slice(), pinned: world.pinned.slice(), hill: world.hill.slice(), occ: Uint8Array.from({ length: N * N }, (_, t) => objects.occupied(t % N, (t / N) | 0) ? 1 : 0) });
let drawn = landState(), refreshedAt = 0;
type Rect = [number, number, number, number];
const grow = (r: Rect, n: number): Rect => [Math.max(0, r[0] - n), Math.max(0, r[1] - n), Math.min(N - 1, r[2] + n), Math.min(N - 1, r[3] + n)];
const join = (a: Rect | null, b: Rect | null): Rect | null => !a ? b : !b ? a : [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
const worldBox = (r: Rect) => [r[0] - HALF, r[1] - HALF, r[2] + 1 - HALF, r[3] + 1 - HALF] as const;
/** Is there water (painted or derived) on any tile of a block? */
const waterIn = (r: Rect) => { for (let z = r[1]; z <= r[3]; z++) for (let x = r[0]; x <= r[2]; x++) if (world.isWater(x, z) || world.isPainted(x, z)) return true; return false; };

function refreshEdits() {
  worldDirty = false;
  const was = drawn, now = landState();
  let land: Rect | null = null, deco: Rect | null = null, paths: Rect | null = null, fenceChanged = false, onlyPinned = true;
  const pathy = (v: number) => v === Surface.Dirt || v === Surface.Stone;
  const mark = (r: Rect | null, x: number, z: number): Rect => r ? [Math.min(r[0], x), Math.min(r[1], z), Math.max(r[2], x), Math.max(r[3], z)] : [x, z, x, z];
  for (let t = 0; t < N * N; t++) {
    const x = t % N, z = (t / N) | 0;
    if (was.h[t] !== now.h[t] || was.surf[t] !== now.surf[t] || was.pinned[t] !== now.pinned[t] || was.bridge[t] !== now.bridge[t] || was.spring[t] !== now.spring[t]) { // a bridge or spring shapes its banks
      land = mark(land, x, z);
      if (was.h[t] !== now.h[t] || was.surf[t] !== now.surf[t] || was.bridge[t] !== now.bridge[t] || was.spring[t] !== now.spring[t]) onlyPinned = false;
      if (pathy(was.surf[t]) || pathy(now.surf[t]) || was.bridge[t] !== now.bridge[t]) paths = mark(paths, x, z); // paths join bridges
    }
    if (was.fence[t] !== now.fence[t]) fenceChanged = true;
    if (was.fence[t] !== now.fence[t] || was.occ[t] !== now.occ[t]) deco = mark(deco, x, z); // grass only grows around these
  }
  for (let i = 0; i < HN * HN; i++) if (was.hill[i] !== now.hill[i]) { // hills (an undone sculpt stroke)
    onlyPinned = false;
    const gx = i % HN, gz = (i / HN) | 0;
    land = mark(mark(land, Math.min(N - 1, Math.floor(gx / K)), Math.min(N - 1, Math.floor(gz / K))), Math.max(0, Math.ceil(gx / K) - 1), Math.max(0, Math.ceil(gz / K) - 1));
  }
  drawn = now;
  let pinned = false; // a building's pad came or went: its walls change
  for (let t = 0; t < N * N && !pinned; t++) pinned = was.pinned[t] !== now.pinned[t];
  if (!land) {
    if (deco) { if (fenceChanged) features.build(false); grass.rebuild(grow(deco, 1)); snowDirty = true; }
    return;
  }
  waterTiles = -1;
  // ramps and path edges reach one tile out; water within reach has to re-settle
  const r = grow(land, 1);
  world.updatePlateau(r[0], r[1], r[2], r[3]);
  const wet = waterIn(grow(land, onlyPinned ? 1 : 3)) ? world.resettle() : null;
  const all = join(r, wet)!;
  terrain.updateHeights(worldBox(join(land, wet)!), pinned); // Terrain adds its own one-tile normal margin.
  if (wet) water.build();
  // A building pad often changes only empty ground. Re-lay features only when one touches the edited area.
  const featureArea = grow(all, 1);
  let nearFeature = fenceChanged || !!paths;
  for (let z = featureArea[1]; z <= featureArea[3] && !nearFeature; z++) for (let x = featureArea[0]; x <= featureArea[2]; x++) {
    const t = z * N + x;
    if (world.isPath(x, z) || was.fence[t] || now.fence[t] || was.spring[t] || now.spring[t] || was.bridge[t] || now.bridge[t]) { nearFeature = true; break; }
  }
  if (nearFeature) features.build(paths ? grow(paths, 3) : false); // a ribbon bends by its neighbours' links
  grass.rebuild(grow(all, 1));
  objects.reposition(worldBox(grow(all, 1)));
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
/** Everything a sculpt stroke touched so far (world box), to tell whether water has to re-settle at the end. */
const stroked = [Infinity, Infinity, -Infinity, -Infinity];
tools.onHeights = (area) => {
  stroked[0] = Math.min(stroked[0], area[0]); stroked[1] = Math.min(stroked[1], area[1]);
  stroked[2] = Math.max(stroked[2], area[2]); stroked[3] = Math.max(stroked[3], area[3]);
  terrain.updateHeights(area);
  objects.reposition(area);
  grass.reseat(area);
  const now = performance.now();
  if (now - heightsAt > 120) { heightsAt = now; features.build(false); }
};
// and when the stroke ends: the last re-lay of paths and fences, and fireflies back over the new ground
tools.onSculptEnd = () => {
  // land moved under or beside water: it re-settles (the local refresh picks the stroke up from the hills);
  // elsewhere the ground is already in place: re-lay paths and fences, and regrow the grass on the stroke
  const [x0, z0] = world.tileAt(stroked[0], stroked[1]), [x1, z1] = world.tileAt(stroked[2], stroked[3]);
  stroked[0] = stroked[1] = Infinity; stroked[2] = stroked[3] = -Infinity;
  const r = grow([x0, z0, x1, z1], 1);
  if (waterIn(grow(r, 2))) { worldDirty = true; return; }
  drawn.hill.set(world.hill);
  features.build(false); grass.rebuild(r); ambient.placeFlies();
};
rig.attach(renderer.domElement, () => tools.panning);
const hud = createHud();
let thumbs: ThumbClient | null = null;
/** Performance stats: development builds only (production leaves the timing queries out too). */
const stats = import.meta.env.DEV ? new Stats(renderer) : null;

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
  thumbs: (canvases) => (thumbs ??= new ThumbClient(renderer)).render(base, SEASONS[season], rig.elev, canvases),
  cancelThumbs: () => thumbs?.cancel(),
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
function scheduleSave() { clearTimeout(saveTimer); saveTimer = window.setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(() => saveNow(), { timeout: 2000 }) : saveNow()), 800); } // in idle time, between frames
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
setInterval(saveNow, 30000); // keeps the time of day roughly where it was

// ---------- tuning panel ----------
/** The tuned look changed: redraw thumbnails once the sliders settle. */
let thumbTimer = 0, thumbLook = '';
function invalidateThumbs() { clearTimeout(thumbTimer); thumbTimer = window.setTimeout(() => buildMenu.invalidate(), 300); }
let base: Tuning = { ...DEFAULT_LOOK } as Tuning;
/** Applies the Look panel's values (development builds; production keeps the defaults). */
function applyTuning(t: Tuning) {
  base = t;
  rig.elev = THREE.MathUtils.degToRad(t.tilt);
  if (t.zoom !== rig.zoom) rig.setZoom(t.zoom);
  STROKE.lockAfter = t.lockAfter; STROKE.turn = t.turnTolerance;
  rig.rotateTime = t.rotateTime; rig.smoothRotate = t.smoothRotation;
  // thumbnails only depend on the light, colours and tilt (not zoom or drawing settings)
  const key = JSON.stringify([t.tilt, ...Object.keys(DEFAULT_LOOK).map((k) => t[k as keyof Tuning])]);
  if (key !== thumbLook) { thumbLook = key; invalidateThumbs(); }
}
/** The tuning panels (T) and DialKit: loaded only in development, so production builds leave them out entirely. */
let panel: { toggle(): void; setZoom(z: number): void } | null = null;
let worldPanels: ReturnType<typeof CreateWorldPanels> | null = null;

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
const DAY_GLASS = new THREE.Color('#9fb4ba'), NIGHT_GLASS = new THREE.Color(TUNE.buildings.windowGlow), chimneys: THREE.Vector3[] = [], center = new THREE.Vector3();
const FOG_DAY = srgb('#aab9c6'), FOG_NIGHT = srgb('#455269');

// ---------- nature, world & building tuning ----------
const TREES = new Set(['oak', 'pine', 'maple', 'bamboo', 'bush', 'plum', 'ginkgo', 'cedar']), BUILDINGS = new Set(['cottage', 'barn', 'well', 'shrine', 'torii', 'lantern', ...Object.keys(ITEMS).filter(id => ITEMS[id as keyof typeof ITEMS].category === 'Buildings' || id.startsWith('house'))]);
function applyWorldTuning(...[groups, gp]: Parameters<Parameters<typeof CreateWorldPanels>[0]>) {
  if (groups.has('wind')) { U.uTreeSway.value = TUNE.wind.treeSway; U.uGrassSway.value = TUNE.wind.grassSway; }
  const g = grass.params;
  if (gp.perTile !== g.perTile || gp.tallShare !== g.tallShare) { Object.assign(g, gp); grass.build(); }
  else if (gp.bladeTone !== g.bladeTone) { g.bladeTone = gp.bladeTone; grass.recolor(cur.ground); }
  if (groups.has('terrain') || groups.has('water')) refreshWorld(); // plateaus, shores, water and everything on them
  else if (groups.has('paths')) features.build(true);
  if (groups.has('trees')) { objects.rebuild((i) => TREES.has(i)); invalidateThumbs(); }
  if (groups.has('buildings')) { objects.rebuild((i) => BUILDINGS.has(i)); NIGHT_GLASS.set(TUNE.buildings.windowGlow); invalidateThumbs(); }
}
if (import.meta.env.DEV) {
  // loaded after the rest of the game is set up (everything the callbacks touch exists by then)
  Promise.all([import('./ui/lookPanel'), import('./ui/worldPanel')]).then(([{ createLookPanel }, { createWorldPanels }]) => {
    panel = createLookPanel(applyTuning, () => { for (const kit of Object.values(worldPanels ?? {})) kit.resetValues(); });
    rig.onZoom = (z) => { panel?.setZoom(z); };
    worldPanels = createWorldPanels(applyWorldTuning);
    Object.assign((window as unknown as { niwa: object }).niwa, { worldPanels });
  });
}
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
  post.mat.uniforms.uFogColor.value.copy(FOG_DAY).lerp(FOG_NIGHT, sky.night);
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
  if (e.key === '`' && import.meta.env.DEV) { hud.toggleStats(); return; }
  if (e.key === '?') { hud.toggleHelp(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === 'b') { buildMenu.setOpen(!buildMenu.open); return; }
  if (k === 't' && panel) { panel.toggle(); return; }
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
  post.mat.uniforms.uFogInvVP.value.multiplyMatrices(rig.renderCam.matrixWorld, rig.renderCam.projectionMatrixInverse);
  const h0 = clock.hour, d0 = clock.day;
  clock.update(dt); clockPanel.update();
  if (weather.update(dt, Math.max(0, (clock.day - d0) * 24 + clock.hour - h0), season)) { clockPanel.setWeather(weather.kind); scheduleSave(); }
  if (fadeT < 1) {
    fadeT = Math.min(1, fadeT + dt / 1.0);
    cur = blendSeason(fadeFrom, SEASONS[season], THREE.MathUtils.smoothstep(fadeT, 0, 1));
    applySeason(cur);
    if (fadeT === 1) buildMenu.invalidate();
  }
  const thumbStart = performance.now();
  stats?.beginRender(); // include fallback previews; worker GPU work has its own context
  thumbs?.tick();
  const thumbMs = performance.now() - thumbStart;
  updateSky(dt);
  tools.update();
  // mid-stroke the land refreshes a few times a second (the diff gathers every tile painted in between), so
  // a drag never rebuilds on every frame; it catches up the moment the stroke ends
  if (worldDirty && (!tools.stroking || now - refreshedAt > 90)) { refreshedAt = now; refreshEdits(); }
  if (grassDirty) { grassDirty = false; grass.build(); }
  if (snowDirty && U.uSnow.value > 0) { snowDirty = false; snowMap.build(world, objects.records); }
  water.update(dt);
  const t1 = performance.now();
  renderer.setRenderTarget(rt); renderer.render(scene, rig.renderCam);
  const tScene = performance.now();
  post.render(renderer);
  stats?.endRender();
  const t2 = performance.now();
  if (waterTiles < 0) waterTiles = world.surf.reduce((n, s) => n + (s === Surface.Water ? 1 : 0), 0);
  const res = post.mat.uniforms.uRes.value;
  const sum = stats?.frame(now, frameMs, t1 - t0 - thumbMs, thumbMs, tScene - t1, t2 - tScene, { objects: objects.count, grass: grass.count, water: waterTiles, artW: res.x, artH: res.y });
  if (sum) hud.setStats(sum.fps, sum.lines);
}
renderer.setAnimationLoop(frame);

// handy for debugging in the console
Object.assign(window, { niwa: { renderer, post, rt, world, rig, scene, grass, terrain, objects, tools, history, water, features, ambient, clock, setSeason, refreshWorld, refreshEdits, snowMap, U, weather, TUNE, setWeather, buildMenu, saveNow, step: (ms = 1000) => { for (let t = 0; t < ms; t += 16) frame(performance.now() + t); } } });

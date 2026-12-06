import { TUNE } from './tune';
import type { createWorldPanels as CreateWorldPanels } from './ui/worldPanel';
import * as THREE from 'three';
import './style.css';
import { CameraRig } from './render/camera';
import { applyLook, createPost } from './render/post';
import { applyLens, readLens } from './render/lens';
import { FPS } from './render/film';
import { LAMP_CELL, LampGrid, makeRng, MAX_LAMPS, PPU, U } from './render/shared';
import { createHud } from './ui/hud';
import { Stats } from './ui/stats';
import type { Tuning } from './ui/lookPanel';
import { LENS_KEYS, type Look } from './render/look';
import { ThumbClient } from './render/thumbClient';
import { readSave, writeSave } from './world/save';
import { EditLog } from './world/editLog';
import { ThenNow } from './world/thenNow';
import { ITEMS, type ItemId } from './objects/catalog';
import { WHEEL_OFF } from './objects/fieldModels';
import { History } from './tools/history';
import { Tools } from './tools/tools';
import { STROKE } from './tools/gridStroke';
import { Objects, type Rec } from './world/objects';
import type { Threshold } from './world/pathNet';
import { loadStarter, starterLand } from './world/starterScene';
import { Editor } from './world/edit';
import { bridgeStudy } from './world/bridgeStudy';
import { bankMouths, bridgeLandingState, offsetTile } from './world/bridges';
import { markTiles, tileRegions, type TileRect } from './world/regions';
import { Features } from './world/features';
import { shojiPaper } from './objects/house/houseMesh';
import { chochinRed } from './objects/house/propsMesh';
import { RAINBOW, Water } from './world/water';
import { Grass } from './world/grass';
import { Plants } from './world/plants';
import { Ecology, canopiesOf, type Canopy } from './world/ecology';
import { blendSeason, SEASON_ORDER, SEASONS, type Season, type SeasonName } from './world/seasons';
import { Clock, HOUR_SECONDS, PERIOD_HOURS, skyAt, createSky } from './world/sky';
import { Ambient } from './world/ambient';
import { Fx } from './world/fx';
import { BridgeFx } from './world/bridgeFx';
import { SnowMap } from './world/snowMap';
import { buildPlantStudy, type PlantStudy } from './world/plantStudy';
import { Weather, WIND_DIR, gustAt, type WeatherKind } from './world/weather';
import { shedders, WindLeaves, type Blocker } from './world/windLeaves';
import { Precip } from './world/precip';
import { MIRROR, ReflectMap, mirroredTrees, type MirroredSolid } from './world/reflectMap';
import { WaterLife } from './world/waterLife';
import { glassMat, lanternPaper } from './objects/build';
import { createEntrance, removeEntrance } from './ui/entrance';
import { createShell } from './ui/shell';
import { createGameSound } from './sound/game';
import { readLand, voiceOf, type Land } from './sound/land';
import type { View } from './sound/nature';
import { sizeOf } from './sound/hands';
import type { FilmEar } from './sound/score';
import { DEFAULT_LOOK } from './render/post';
import { Terrain } from './world/terrain';
import { DIRS, dirIndex, HALF, HN, K, N, Surface, World } from './world/world';
import type { PaddyPhase } from './world/paddy';
import { sideAxes } from './objects/house/site';
import { Pacer } from './render/pacer';

// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(devicePixelRatio);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
// the frame loop asks for the shadow maps when they're due (at most 30 times a second), not every frame
renderer.shadowMap.autoUpdate = false;
const pacer = new Pacer();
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
const moon = new THREE.DirectionalLight('#ffffff', 0);
sun.castShadow = true;
sun.shadow.mapSize.set(3072, 3072);
// the shadow map covers the whole island (plus room for tall trees and the sun's slant)
const SH = HALF + 10;
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 0.5, far: 100 + N });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.02;
// Moonlight is a separate source. Its softer shadow map only renders when the moon is lit.
moon.shadow.mapSize.set(1024, 1024);
Object.assign(moon.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 0.5, far: 100 + N });
moon.shadow.bias = -0.0005; moon.shadow.normalBias = 0.02;
scene.add(hemi, sun, sun.target, moon, moon.target);

/** The autosaved island, if there is one (read before anything is built, so it starts in the saved season). */
const BRIDGE_STUDY = import.meta.env.DEV && new URLSearchParams(location.search).has('bridges');
const saved = BRIDGE_STUDY ? null : readSave();
let season: SeasonName = saved?.meta.season ?? 'spring';
/** The season as drawn right now (part-way between two during the ~1 s crossfade). */
let cur: Season = SEASONS[season], fadeFrom: Season = cur, fadeT = 1;
const world = World.starter();
const terrain = new Terrain(world, cur.ground, undefined, true);
// land edits settle instead of snapping: grass and paths read the offsets in their shaders, objects ride their holders
U.uSettleMap.value = terrain.offsetMap; U.uSettleSpan.value.set(HALF, N);
scene.add(terrain.group);
const objects = new Objects(world, cur), fx = new Fx();
objects.fx = fx; // off until the island has loaded: only the player's own edits play
// `?batch=0` draws every object on its own (to compare against merging them)
objects.batch.enabled = new URLSearchParams(location.search).get('batch') !== '0';
fx.setSeason(season);
scene.add(objects.group, fx.group);
let grassDirty = false, worldDirty = false, waterTiles = -1;
objects.onGridChange = () => { worldDirty = true; }; // buildings pin the ground under them (and push grass aside)
starterLand(new Editor(world, objects));
world.updatePlateau(); // objects are placed (and checked against slopes) on the land as it now is
loadStarter(objects);
/** Development: `?houses` (or `?houses=<seed>`) lays out procedural houses by size on a flat, empty island, and never saves. */
const studyArgs = new URLSearchParams(location.search);
const HOUSE_STUDY = import.meta.env.DEV && (studyArgs.has('houses') || studyArgs.has('street') || studyArgs.has('kura') || studyArgs.has('kura-street') || studyArgs.has('mill') || studyArgs.has('shrine') || studyArgs.has('shrine-site') || studyArgs.has('rock') || studyArgs.has('plants'));
if (BRIDGE_STUDY) bridgeStudy(world, objects, ['wide', 'underpass-wide'].includes(studyArgs.get('bridges') ?? ''), studyArgs.get('bridges') === 'raised', ['underpass', 'underpass-edge', 'underpass-wide'].includes(studyArgs.get('bridges') ?? ''), studyArgs.get('bridges') === 'underpass-edge', ['junction', 'junction-wood'].includes(studyArgs.get('bridges') ?? ''), studyArgs.get('bridges') ?? '');
else if (HOUSE_STUDY && studyArgs.has('street')) streetStudy(+(studyArgs.get('street') || 1));
else if (HOUSE_STUDY && studyArgs.has('rock')) rockStudy();
else if (HOUSE_STUDY && studyArgs.has('plants')) plantsLand();
else if (HOUSE_STUDY && studyArgs.has('kura')) kuraStudy(+(studyArgs.get('kura') || 1));
else if (HOUSE_STUDY && studyArgs.has('mill')) millStudy(+(studyArgs.get('mill') || 1));
else if (HOUSE_STUDY && studyArgs.has('shrine-site')) shrineSiteStudy(+(studyArgs.get('shrine-site') || 1));
else if (HOUSE_STUDY && studyArgs.has('shrine')) shrineStudy(+(studyArgs.get('shrine') || 1));
else if (HOUSE_STUDY && studyArgs.has('kura-street')) kuraStreetStudy(+(studyArgs.get('kura-street') || 1));
else if (HOUSE_STUDY) houseStudy(+(studyArgs.get('houses') || 1));
else if (saved) { objects.clear(); world.restore(saved.land); world.solveWater(); world.updatePlateau(); for (const r of saved.objects) if (!ITEMS[r.item].canopy || objects.treeSupported(r.item, r.x, r.z)) objects.add(r); }
// (the paths' first build waits until they know the buildings' doors and the growing conditions, further down)
const water = new Water(world), features = new Features(world, true, false), ambient = new Ambient(world);
const bridgeFx = features.bridgeFx = new BridgeFx(world, fx); // (from here on, bridges that come and go play)
scene.add(bridgeFx.group);
bridgeFx.onIdle = () => { waterLifeDirty = true; }; // (done building: the water mirrors it now)
// what lives on the water, and the heights its reflections are traced over
const life = new WaterLife(world), reflectMap = new ReflectMap();
/** Leaves, petals and snow the wind takes off the trees. */
const windLeaves = new WindLeaves(world);
let waterSaw = '', waterLifeDirty = false;
// what stands in raked gravel: the rake draws rings around it
features.gravelIslands = () => objects.records.filter((r) => world.isGravel(...world.tileAt(r.x, r.z)) && (!ITEMS[r.item].grid || ITEMS[r.item].light))
  .map((r) => ({ x: r.x, z: r.z, r: ITEMS[r.item].radius * 0.6 }));
let gravelSaw = '';
const gravelKey = () => features.gravelIslands!().map((o) => `${o.x.toFixed(2)},${o.z.toFixed(2)}`).join(';');
gravelSaw = gravelKey(); features.repaintGravel(); // the first paint ran before it knew what stands in the gravel
/** The tiles just in front of each building (its +Z side as turned), with the way back to it (a DIRS index). */
function thresholds(): Threshold[] {
  const out: Threshold[] = [];
  for (const r of objects.records) {
    const def = ITEMS[r.item];
    if (!def.grid || !def.rotates || def.light || def.gate) continue; // (paths don't lead up to a lamp, and run under a gate)
    const model = objects.modelOf(r.id);
    if (model?.doors) {
      // a house that knows its doors: the tile just outside each one
      const fp = new Set(Objects.footprint(r.item, r.x, r.z, r.rot, r).map(([x, z]) => `${x},${z}`));
      model.root.updateMatrixWorld();
      for (const door of model.doors) {
        const p = model.root.localToWorld(door.at.clone()), { out: [ox, oz] } = sideAxes(r.rot, door.d);
        for (let e = 0.05; e < 3; e += 0.1) {
          const [tx, tz] = world.tileAt(p.x + ox * e, p.z + oz * e);
          if (!fp.has(`${tx},${tz}`)) { out.push({ tx, tz, d: dirIndex(-ox, -oz) }); break; }
        }
      }
      continue;
    }
    const d = [3, 1, 2, 0][r.rot % 4]; // front +z, +x, -z, -x as turned: the way back is -z, -x, +z, +x
    for (const [tx, tz] of Objects.frontWaterTiles(r.item, r.x, r.z, r.rot, r)) out.push({ tx, tz, d });
  }
  return out;
}
function doorKey() { return thresholds().map((t) => `${t.tx},${t.tz},${t.d}`).sort().join(';'); }
/** How bridges (red lacquer and dark decks), buildings (dark roofs and timber) and stonework look in the water. */
const MIRROR_BRIDGE = '#7c3a2c', MIRROR_BUILDING = '#4b4540', MIRROR_STONE = '#8e8f88';
scene.add(water.group, features.group, ambient.group, life.group, windLeaves.group);
const grass = new Grass(world, scene, cur.ground);
grass.blocked = (x, z) => objects.occupied(x, z);
grass.onPath = (x, z) => features.onPath(x, z);
grass.onBare = (x, z) => features.onBare(x, z);
grass.pending = (x, z) => features.queued(x, z);
// what the player planted on the meadow (tall grass) regrows wherever the meadow's own tufts do
const plants = new Plants(world, scene);
plants.blocked = grass.blocked; plants.onPath = grass.onPath;
// tall grass and flowers part round lanterns, bushes and trunks (regrown once a frame as they come and go)
plants.standing = () => objects.standing();
objects.onStand = (x, z, r) => plants.touch(x, z, r);
plants.season(cur);
grass.onRegrow = (areas) => plants.rebuildAreas(areas);
// once a queued repaint is done, the grass makes way where the paths' curves now reach
features.onPainted = (areas) => grass.rebuildAreas(areas);
// Growing conditions (moisture, shade, exposure, wear) tint the ground and choose what grows on it.
const ecology = new Ecology(world);
const crownsOf = () => canopiesOf(objects.records, (item) => ITEMS[item as keyof typeof ITEMS]?.canopy);
const crownKey = (list: readonly Canopy[]) => list.map((c) => `${c.x.toFixed(2)},${c.z.toFixed(2)},${c.r.toFixed(2)}`).sort().join(';');
let crowns = '';
/** Take the trees' crowns as they are now; returns the tiles whose shade changed (all of them on the first call). */
function updateCrowns() {
  const list = crownsOf(), key = crownKey(list);
  if (key === crowns) return [];
  const before = new Set(crowns ? crowns.split(';') : []), after = new Set(key ? key.split(';') : []);
  crowns = key;
  ecology.setCanopies(list);
  const mask = new Uint8Array(N * N);
  for (const k of [...before].filter((c) => !after.has(c)).concat([...after].filter((c) => !before.has(c)))) {
    const [x, z, r] = k.split(',').map(Number), reach = r * 1.2;
    markTiles(mask, [Math.floor(x - reach + HALF), Math.floor(z - reach + HALF), Math.floor(x + reach + HALF), Math.floor(z + reach + HALF)]);
  }
  return tileRegions(mask);
}
updateCrowns();
ecology.refresh();
terrain.ecology = ecology; grass.ecology = ecology;
objects.environmentAt = (x, z) => ecology.sample(x, z);
// paths lead up to the fronts of buildings, and look damp, dusty or mossy by the ground they cross
features.thresholds = thresholds; features.ecology = ecology; features.renderer = renderer;
// an irrigation waterwheel's trough pours out over the tile behind it (toward the wheel: its front's way, DIRS)
features.canalFeeds = () => objects.records.filter((r) => r.item === 'irrigationWheel').map((r) => {
  const [tx, tz] = world.tileAt(r.x, r.z), d = [2, 0, 3, 1][r.rot % 4], [dx, dz] = DIRS[d];
  return world.inBounds(tx - dx, tz - dz) ? [{ t: (tz - dz) * N + tx - dx, d }] : [];
}).flat();
features.deferPaint = true; // local repaints go over the next frames (see features.update)
// what a path steps around (how far it keeps off, in tiles: a trunk, a rock, a lantern or basin, a shrub), and
// the grown trees' roots that run across it
const SHY: Partial<Record<ItemId, number>> = { rock: 0.3, bush: 0.28, camellia: 0.28, hydrangea: 0.28, sasa: 0.28, lantern: 0.12, andon: 0.08, chochin: 0.1, tsujiAndon: 0.12, taimatsu: 0.1, takibi: 0.28, kagaribi: 0.12, tsukubai: 0.34, shishiOdoshi: 0.34, scarecrow: 0.16 };
const shyOf = (item: ItemId) => ITEMS[item].canopy ? 0.14 : SHY[item] ?? 0;
const near = (x: number, z: number, tx: number, tz: number, reach: number) => Math.abs(x + HALF - tx - 0.5) < reach && Math.abs(z + HALF - tz - 0.5) < reach;
features.around = {
  obstacles: (tx, tz) => objects.records.filter((r) => shyOf(r.item) && near(r.x, r.z, tx, tz, 2))
    .map((r) => ({ x: (r.x + HALF) * PPU, z: (r.z + HALF) * PPU, r: shyOf(r.item) * PPU })),
  roots: (tx, tz) => objects.records.flatMap((r) => {
    const roots = ITEMS[r.item].canopy && near(r.x, r.z, tx, tz, 2.5) ? objects.modelOf(r.id)?.roots : undefined;
    return roots ? roots.map((L) => L.map((v, k) => k % 3 === 0 ? (r.x + v + HALF) * PPU : k % 3 === 1 ? (r.z + v + HALF) * PPU : v * PPU)) : [];
  }),
};
/** Each thing a path steps around or a root runs from, as it stands (a regrown tree's roots change). */
const aroundKeys = () => new Map(objects.records.filter((r) => shyOf(r.item)).map((r) => {
  const roots = objects.modelOf(r.id)?.roots;
  return [`${r.id}:${r.x.toFixed(2)},${r.z.toFixed(2)},${roots ? roots.reduce((t, L) => t + L.reduce((a, v) => a + v, 0), 0).toFixed(3) : ''}`, r] as const;
}));
let aroundSaw = aroundKeys(), aroundGrown = -1;
/** Repaint the paths around whatever came, went or changed beside them. */
function refreshAround() {
  const keys = aroundKeys(), mask = new Uint8Array(N * N);
  for (const [k, r] of [...keys].filter(([k]) => !aroundSaw.has(k)).concat([...aroundSaw].filter(([k]) => !keys.has(k))))
    if (k) markTiles(mask, [Math.floor(r.x + HALF), Math.floor(r.z + HALF), Math.floor(r.x + HALF), Math.floor(r.z + HALF)], 2);
  aroundSaw = keys;
  const areas = tileRegions(mask);
  if (areas.length) features.repaintPaths(areas, true);
}
let doorsSaw = doorKey();
features.build();
terrain.build(cur.ground);
objects.reposition();
grass.build();
const plantStudy: PlantStudy | null = HOUSE_STUDY && studyArgs.has('plants') ? buildPlantStudy(world, scene) : null;
plantStudy?.season(cur);
grassDirty = false;
ambient.placeFlies();
refreshWaterLife();

// how deep the snow lies on the ground: rebuilt (only while there's snow) when the land or objects change
const snowMap = new SnowMap();
U.uSnowMap.value = snowMap.texture; U.uSnowMapOn.value = 1; U.uIsleSpan.value.set(HALF, N);
let snowDirty = true;

/** Rebuild everything drawn from the land (a reset, a loaded island, a changed look). */
function refreshWorld() {
  worldDirty = false; grassDirty = false; waterTiles = -1;
  world.solveWater();
  terrain.build(cur.ground);
  updateCrowns();
  ecology.refresh();
  terrain.retint();
  water.build();
  features.build();
  grass.build();
  objects.reposition();
  ambient.placeFlies();
  refreshWaterLife();
  snowDirty = true;
  drawn = landState();
}

/**
 * What blown leaves fetch up against: buildings (their footprints), trunks, rocks, lamps and shrubs. Low plants,
 * and what stands in the water, let them through.
 */
function leafBlockers(): Blocker[] {
  const out: Blocker[] = [], low = new Set(['flowers', 'tallGrass', 'moss', 'sasa', 'chrysanthemum']);
  for (const { rec } of objects.models()) {
    const def = ITEMS[rec.item as keyof typeof ITEMS];
    if (!def || def.habitat || low.has(rec.item)) continue;
    if (def.canopy) out.push({ x: rec.x, z: rec.z, r: 0.18 });
    else if (def.grid) { const [w, d] = rec.rot % 2 ? [def.grid[1], def.grid[0]] : def.grid; out.push({ x: rec.x, z: rec.z, w: w * 0.9, d: d * 0.9 }); }
    else out.push({ x: rec.x, z: rec.z, r: def.radius * 0.75 });
  }
  return out;
}
/** Re-read the water, banks and trees for the reflections and the life on the water. */
function refreshWaterLife() {
  const records = objects.records, trees = mirroredTrees(objects.models().map(({ rec, crown }) => ({ ...rec, crown })), (item) => ITEMS[item as keyof typeof ITEMS]?.canopy);
  // buildings, lanterns and basins, and the bridges with their supports, mirror too (trees go in as crowns); what's
  // still going away (dissolving objects, a bridge's ghost) stays mirrored until it's gone
  const solids: MirroredSolid[] = [{ root: features.bridgeGroup, kind: MIRROR.bridge }, { root: features.supportGroup, kind: MIRROR.bridge }, { root: features.stoneBridgeGroup, kind: MIRROR.stone }, { root: bridgeFx.group, kind: MIRROR.bridge }];
  const kindOf = (item: keyof typeof ITEMS) => {
    const def = ITEMS[item];
    return def.canopy || def.habitat ? null // trees are crowns; water and shore plants lie too low to matter
      : def.gate ? MIRROR.bridge : def.category === 'Decor' ? MIRROR.stone : def.category === 'Nature' ? MIRROR.plant : MIRROR.building;
  };
  for (const { rec, root } of [...objects.models(), ...fx.leavingSolids().map(({ root, item }) => ({ rec: { item }, root }))]) {
    const kind = kindOf(rec.item);
    if (kind !== null) solids.push({ root, kind });
  }
  const models = objects.models();
  // (traced with arriving objects at rest: the water shows where they'll stand, not their first frame)
  fx.atRest(() => reflectMap.build(world, trees, solids, `${features.bridgeVersion}|${bridgeFx.version}|${fx.version}|` + models.map(({ rec, root }) => `${rec.id}:${root.position.x.toFixed(3)},${root.position.y.toFixed(3)},${root.position.z.toFixed(3)},${rec.rot}`).join(';')));
  life.build(trees);
  windLeaves.setGarden(shedders(objects.models().map(({ rec, crown }) => ({ item: rec.item, x: rec.x, z: rec.z, crown })),
    (item) => ITEMS[item as keyof typeof ITEMS]?.canopy, world, TUNE.trees.scale), leafBlockers());
  // wakes form around bridge posts, stepping stones and waterwheels' feet standing in running water
  const wheels = records.filter((r) => r.item === 'irrigationWheel').flatMap((r) => {
    const a = r.rot * Math.PI / 2, x = r.x + Math.sin(a) * WHEEL_OFF, z = r.z + Math.cos(a) * WHEEL_OFF;
    return [-0.45, 0, 0.45].map((k) => ({ x: x + Math.cos(a) * k, z: z - Math.sin(a) * k }));
  });
  life.setPosts([...features.wetPosts, ...records.filter((r) => r.item === 'steppingStone'), ...wheels, ...objects.wheelFeet()]);
  waterSaw = mirrorKey(); waterLifeDirty = false;
}
/** The placed objects as the water last saw them: placing, moving or removing one refreshes its reflections. */
function mirrorKey() {
  return objects.grown + '|' + objects.records.map((r) => `${r.item}@${r.x.toFixed(2)},${r.z.toFixed(2)},${r.rot}`).sort().join(';');
}

// ---------- local refresh after an edit ----------
/** The land as last drawn: each edit (or undo) is diffed against it, and only what changed is rebuilt. */
const landState = () => ({ h: world.h.slice(), land: world.land.slice(), surf: world.surf.slice(), ground: world.ground.slice(), plant: world.plant.slice(), fence: world.fence.slice(), bund: world.bund.slice(), canal: world.canal.slice(), bridge: world.bridge.slice(), bridgeKind: world.bridgeKind.slice(), landings: bridgeLandingState(world), pinned: world.pinned.slice(), hill: world.hill.slice(), stairs: Uint8Array.from({ length: N * N }, (_, t) => world.rampTile(t % N, (t / N) | 0) ? 1 : 0), occ: Uint8Array.from({ length: N * N }, (_, t) => objects.occupied(t % N, (t / N) | 0) ? 1 : 0) });
let drawn = landState(), refreshedAt = 0;
/** The next land refresh replays an undo or redo (its settling, falling land and dust are quieter). */
let landQuiet = false;
type Rect = [number, number, number, number];
const grow = (r: TileRect, n: number): Rect => [Math.max(0, r[0] - n), Math.max(0, r[1] - n), Math.min(N - 1, r[2] + n), Math.min(N - 1, r[3] + n)];
/** Mark the tiles of `from`, and those within `n` of them. */
const spreadTiles = (out: Uint8Array, from: Uint8Array, n: number) => { for (const area of tileRegions(from)) markTiles(out, area, n); };
const worldBox = (r: TileRect) => [r[0] - HALF, r[1] - HALF, r[2] + 1 - HALF, r[3] + 1 - HALF] as const;
/** Is there water (painted or derived) on any tile of a block? */
const waterIn = (r: TileRect) => { for (let z = r[1]; z <= r[3]; z++) for (let x = r[0]; x <= r[2]; x++) if (world.isWater(x, z) || world.isPainted(x, z)) return true; return false; };

/** Refresh after an edit. Mid-stroke the reflections and life on the water wait for the stroke to end. */
/** After an edit: the land, then (a frame later, and only if the ground, water or bridges changed) the reflections and life on the water. */
function refreshEdits() { if (refreshLand()) waterLifeDirty = true; }
/** Refresh what an edit changed; true when the ground, water or bridges did (what the water mirrors and carries). */
function refreshLand(): boolean {
  // an undo or redo's land (and bridges) replay quieter: once per refresh, whether or not the ground moved
  const quiet = fx.quiet;
  fx.quiet = quiet || landQuiet; landQuiet = false;
  try { return refreshLandNow(); } finally { fx.quiet = quiet; }
}
function refreshLandNow(): boolean {
  worldDirty = false;
  const was = drawn, now = landState();
  // what changed, tile by tile (a wide edit may be a few scattered spots): the ground, what stands on it, the paths
  const land = new Uint8Array(N * N), deco = new Uint8Array(N * N), paths = new Uint8Array(N * N);
  let anyLand = false, anyDeco = false, anyPaths = false;
  let fenceChanged = false, bridgeChanged = false, pinned = false, onlyPinned = true;
  let stairsNear = false;
  // where rice fields were laid, lifted or cleared: the plots around may split or join anew (see paddyPlan)
  const paddies = new Uint8Array(N * N);
  let anyPaddies = false;
  const banks = new Uint8Array(N * N), outlines = new Uint8Array(N * N), repaint = new Uint8Array(N * N);
  const pathy = (v: number) => v === Surface.Dirt || v === Surface.Stone || v === Surface.Gravel || v === Surface.Paddy || v === Surface.Rock; // drawn in the path image
  // A tile turning between grass, dirt and stone on flat ground (no level change or bridge beside it) can't move
  // the ground or the water (only a path across a level change does, as stairs; the water only asks whether a tile
  // is water): it needs only its paint, its grass and the ground's tint (wear) around it.
  const walkable = (v: number) => v === Surface.Grass || v === Surface.Dirt || v === Surface.Stone;
  const flatAround = (x: number, z: number) => {
    if (world.bridge[world.idx(x, z)]) return false;
    const lv = world.level(x, z);
    return DIRS.every(([dx, dz]) => world.hasLand(x + dx, z + dz) && world.level(x + dx, z + dz) === lv && !world.bridge[world.idx(x + dx, z + dz)]);
  };
  // a flight of steps is laid out from the tiles around its head and foot (a turn there, a straight approach to
  // spread into): a change within two tiles of one may move its ground
  // (only when this edit moves a flight at all: most strokes beside one leave it as it was)
  const stairsMoved = World.flightKey(world.layFlights()) !== World.flightKey(world.flights);
  const nearStairs = (x: number, z: number) => {
    if (!stairsMoved) return false;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (world.rampTile(x + dx, z + dz) || (world.inBounds(x + dx, z + dz) && was.stairs[world.idx(x + dx, z + dz)])) return true;
    return false;
  };
  const surfOnly = new Uint8Array(N * N);
  let anySurfOnly = false;
  // tiles planted or cleared (a stand's soft edge reaches into the tiles beside it)
  const planted = new Uint8Array(N * N);
  let anyPlanted = false;
  for (let t = 0; t < N * N; t++) {
    const x = t % N, z = (t / N) | 0;
    // (the ground under a path or gravel changing moves the land too: a rock face at a ledge, the stone about it)
    const leveled = was.h[t] !== now.h[t], surfaced = was.surf[t] !== now.surf[t] || was.ground[t] !== now.ground[t], padChanged = was.pinned[t] !== now.pinned[t];
    // Land added or removed moves the island outline, whose displacement reaches about two tiles around it.
    const landed = was.land[t] !== now.land[t];
    if (landed) markTiles(outlines, [x, z, x, z], 3);
    if (surfaced && !leveled && !padChanged && !landed && was.ground[t] === now.ground[t] && walkable(was.surf[t]) && walkable(now.surf[t]) && flatAround(x, z) && !nearStairs(x, z)) {
      paths[t] = 1; anyPaths = true; surfOnly[t] = 1; anySurfOnly = true;
    } else if (leveled || surfaced || padChanged || landed) {
      land[t] = 1; anyLand = true;
      if (leveled || surfaced || landed) onlyPinned = false;
      if (surfaced || leveled) stairsNear ||= nearStairs(x, z);
      if (pathy(was.surf[t]) || pathy(now.surf[t]) || was.ground[t] !== now.ground[t]) { paths[t] = 1; anyPaths = true; }
      if (was.surf[t] === Surface.Paddy || now.surf[t] === Surface.Paddy) { paddies[t] = 1; anyPaddies = true; }
      pinned ||= padChanged;
    }
    if (was.bridge[t] !== now.bridge[t] || was.bridgeKind[t] !== now.bridgeKind[t]) {
      bridgeChanged = true;
      if (pathy(was.surf[t]) || pathy(now.surf[t])) markTiles(repaint, [x, z, x, z], 3);
    }
    if (was.fence[t] !== now.fence[t]) fenceChanged = true;
    if (was.bund[t] !== now.bund[t]) { paddies[t] = 1; anyPaddies = true; } // a bund raised or taken away: the field's plots change
    if (was.canal[t] !== now.canal[t]) {
      // a canal dug or filled in: its paint and grass, and the field it ends at (whose gate comes or goes)
      paths[t] = 1; paddies[t] = 1; anyPaths = anyPaddies = true;
      surfOnly[t] = 1; anySurfOnly = true;
    }
    if (was.fence[t] !== now.fence[t] || was.occ[t] !== now.occ[t]) { deco[t] = 1; anyDeco = true; } // grass only grows around these
    if (was.plant[t] !== now.plant[t]) { planted[t] = 1; anyPlanted = true; }
  }
  for (let i = 0; i < HN * HN; i++) if (was.hill[i] !== now.hill[i]) { // hills (an undone sculpt stroke)
    onlyPinned = false;
    const gx = i % HN, gz = (i / HN) | 0;
    for (const z of [Math.max(0, Math.ceil(gz / K) - 1), Math.min(N - 1, Math.floor(gz / K))]) for (const x of [Math.max(0, Math.ceil(gx / K) - 1), Math.min(N - 1, Math.floor(gx / K))]) land[z * N + x] = 1;
    anyLand = true;
  }
  // Compare the actual landings, including neighbouring lanes whose shared height
  // changed. The span itself can change without touching ground, grass or water.
  const changedLandings = (old: Map<number, number>, next: Map<number, number>, dirty = banks) => {
    for (const face of new Set([...old.keys(), ...next.keys()])) {
      if (old.get(face) === next.get(face)) continue;
      const id = Math.floor(face / 4), tile: [number, number] = [id % N, Math.floor(id / N)];
      const [x, z] = offsetTile(tile, face % 4);
      dirty[world.idx(x, z)] = 1;
      markTiles(repaint, [x, z, x, z], 3);
      if (bridgeChanged || old.has(face) !== next.has(face)) markTiles(outlines, [x, z, x, z], 2);
    }
  };
  changedLandings(was.landings, now.landings);
  drawn = now;
  spreadTiles(repaint, paths, 3);
  // the rice in every field touched, all of it (a field's rows are laid out over its whole extent, and the notches
  // to the fields above and below it hang on them too), and in the fields beside ground that moved (a field's edge
  // follows the lip of a step beside it)
  const fields = new Uint8Array(N * N);
  spreadTiles(fields, paddies, 1);
  spreadTiles(fields, land, 2);
  if (anyPaddies || anyLand) {
    const isField = (i: number) => world.surf[i] === Surface.Paddy && world.land[i] > 0;
    const q: number[] = [];
    for (let i = 0; i < fields.length; i++) { fields[i] = fields[i] && isField(i) ? 1 : 0; if (fields[i]) q.push(i); }
    while (q.length) {
      const i = q.pop()!, x = i % N, z = (i / N) | 0;
      for (const [dx, dz] of DIRS) {
        const u = (z + dz) * N + x + dx;
        if (world.inBounds(x + dx, z + dz) && !fields[u] && isField(u)) { fields[u] = 1; q.push(u); }
      }
    }
    for (let i = 0; i < fields.length; i++) repaint[i] ||= fields[i];
  }
  const pathRepaints = () => tileRegions(repaint);
  const ground = banks.slice();
  // (around a flight of steps, as far as it may reach: its ground follows the tiles about its head and foot)
  spreadTiles(ground, land, stairsNear ? 4 : 1);
  const groundAreas = tileRegions(ground);
  if (anyPlanted) { const around = new Uint8Array(N * N); spreadTiles(around, planted, 1); grass.rebuildAreas(tileRegions(around)); snowDirty = true; }
  if (!groundAreas.length) {
    const repaints = pathRepaints();
    if (fenceChanged || repaints.length) features.build(repaints, [], anyPaths ? tileRegions(paths) : []); // the ground didn't move
    else if (bridgeChanged) features.rebuildBridges();
    for (const area of repaints) objects.reconsider(worldBox(area)); // a house may turn its door to a new path
    if (anyDeco) {
      // A building pad or fence came or went: the wear around it changes too.
      const around = new Uint8Array(N * N);
      spreadTiles(around, deco, 2);
      const areas = tileRegions(around);
      ecology.refresh(areas); terrain.retint(areas);
      for (const area of areas) objects.reconsider(worldBox(area));
      grass.rebuildAreas(areas); snowDirty = true;
    }
    if (anySurfOnly) surfaceChanged(surfOnly);
    if (anyPaddies) grass.rebuildAreas(tileRegions(fields)); // (bunds alone: the rice in the fields they divide)
    return bridgeChanged || anyDeco;
  }

  waterTiles = -1;
  for (const area of groundAreas) world.updatePlateau(...area);
  const wet = groundAreas.some(area => waterIn(grow(area, onlyPinned && !bridgeChanged ? 1 : 3))) ? world.resettle() : null;
  if (wet) {
    const settledLandings = bridgeLandingState(world);
    const settledBanks = new Uint8Array(N * N);
    changedLandings(now.landings, settledLandings, settledBanks);
    for (const area of tileRegions(settledBanks)) {
      world.updatePlateau(...area);
      markTiles(banks, area);
    }
    drawn.landings = settledLandings;
  }
  const updated = new Uint8Array(N * N);
  for (const area of [...groundAreas, ...tileRegions(banks), ...(wet ? tileRegions(wet) : [])]) markTiles(updated, area, 1);
  for (let i = 0; i < updated.length; i++) updated[i] ||= outlines[i];
  const updatedAreas = tileRegions(updated);
  // Moisture is felt about two tiles from water and wear beside paths and pads: refresh the conditions that far out.
  const ecoTiles = updated.slice();
  for (const area of updatedAreas) markTiles(ecoTiles, area, 2);
  spreadTiles(ecoTiles, deco, 2);
  const ecoAreas = tileRegions(ecoTiles);
  // Mid-stroke only the ground under the brush is kept right; the growing conditions and ground tints further
  // out (and the grass, fireflies there) catch up once the stroke ends (see catchUp).
  const stroking = tools.stroking;
  if (stroking) { for (let i = 0; i < ecoTiles.length; i++) pending.eco[i] ||= ecoTiles[i]; pending.any = true; }
  else {
    ecology.refresh(ecoAreas);
    for (const area of ecoAreas) objects.reconsider(worldBox(area));
  }
  terrain.settleTime = fx.landTime; terrain.riseFrom = TUNE.fx.landRise;
  terrain.updateHeights(updatedAreas, outlines, pinned);
  if (!stroking) terrain.retint(ecoAreas);
  if (wet) {
    // the surface is redrawn where the ground or water changed, and also where only the current did
    const surface = updated.slice(), flow = world.flowDirty;
    if (flow) for (let i = 0; i < surface.length; i++) surface[i] ||= flow[i];
    water.build(tileRegions(surface));
  }
  // Only repaint the path image where links or surfaces changed. Rebuild its mesh
  // when any path, stairs or fence could have moved with the ground.
  const repaints = pathRepaints();
  const groundedFeatures = updated.some((dirty, t) => dirty && (pathy(now.surf[t]) || was.fence[t] || now.fence[t] ||
    bankMouths(world, t % N, Math.floor(t / N)).length));
  if (fenceChanged || repaints.length || groundedFeatures) features.build(repaints, updatedAreas, anyPaths ? tileRegions(paths) : []);
  else if (bridgeChanged || wet || updated.some((dirty, t) => dirty && now.bridge[t])) features.rebuildBridges();

  const grassTiles = updated.slice();
  for (const area of updatedAreas) markTiles(grassTiles, area, 1);
  for (let i = 0; i < grassTiles.length; i++) grassTiles[i] ||= ecoTiles[i] || fields[i];
  spreadTiles(grassTiles, deco, 1);
  if (anySurfOnly) surfaceChanged(surfOnly);
  if (stroking) {
    // grass on the edited tiles themselves now (so none pokes out of fresh water), the ring around them later
    grass.rebuildAreas(updatedAreas);
    for (let i = 0; i < grassTiles.length; i++) pending.grass[i] ||= grassTiles[i];
  } else grass.rebuildAreas(tileRegions(grassTiles));
  objects.reposition(updatedAreas.map(worldBox));
  if (!stroking) ambient.placeFlies();
  snowDirty = true;
  return true;
}

/**
 * Tiles that only turned between grass and path on flat ground: the grass on them goes (or comes back) now; the
 * wear they cause, its tint and the grass around them follow (after the stroke, mid-stroke).
 */
function surfaceChanged(tiles: Uint8Array) {
  const areas = tileRegions(tiles), ring = tiles.slice();
  for (const area of areas) markTiles(ring, area, 2);
  grass.rebuildAreas(areas);
  if (tools.stroking) {
    for (let i = 0; i < ring.length; i++) { pending.eco[i] ||= ring[i]; pending.grass[i] ||= ring[i]; }
    pending.any = true;
  } else {
    const around = tileRegions(ring);
    ecology.refresh(around); terrain.retint(around); grass.rebuildAreas(around);
  }
  snowDirty = true;
}

/** What a stroke left for later: the conditions, tints and grass around the edit, and the fireflies. */
const pending = { eco: new Uint8Array(N * N), grass: new Uint8Array(N * N), any: false };
/** One step of the catch-up per frame (together they'd overrun one): conditions, ground tint, grass, then fireflies. */
let catchStage = 0;
function catchUp() {
  if (catchStage === 0) {
    const eco = tileRegions(pending.eco); ecology.refresh(eco); features.repaintPaths(eco, true);
    for (const area of eco) objects.reconsider(worldBox(area));
  }
  else if (catchStage === 1) terrain.retint(tileRegions(pending.eco));
  else if (catchStage === 2) grass.rebuildAreas(tileRegions(pending.grass));
  else {
    ambient.placeFlies();
    pending.eco.fill(0); pending.grass.fill(0); pending.any = false;
    catchStage = 0;
    return;
  }
  catchStage++;
}

/** An island from the edit log shows (see ThenNow), or grew a little: refresh what its land and objects reach. */
function refreshShown() {
  refreshEdits();
  refreshShade(); refreshAround(); refreshDoors();
  if (mirrorKey() !== waterSaw) waterLifeDirty = true;
  const g = gravelKey(); if (g !== gravelSaw) { gravelSaw = g; features.repaintGravel(); }
  snowDirty = true;
}
/** The camera is being put away; when an island from the past last went on show. */
let closing = false, stagedAt = 0;
/** Put the real island back, if one from the past shows. */
function putBack() { if (thenNow?.holding) { stagedAt = performance.now(); thenNow.restore(); scheduleSave(); } }
/** Finish putting the camera away: the real island back, and edits taken again. */
function putAway() {
  if (!closing) return;
  closing = false; covering = null; rig.endMorph(); putBack(); tools.paused = false;
}
/**
 * Another island is about to be put on show, which may hold up a frame or two: what's on screen stays up as a still
 * meanwhile, and fades into it (`covering`: what to do, once this frame's picture is taken).
 */
let covering: (() => void) | null = null;
function cover(swap: () => void) { covering = swap; }
function takeCover() {
  const from = renderer.domElement, still = document.createElement('canvas');
  still.width = from.width; still.height = from.height; still.className = 'cover';
  still.getContext('2d')!.drawImage(from, 0, 0);
  from.after(still);
  const swap = covering;
  // (the still is on screen first; whatever replaced or dropped the swap meanwhile stands)
  setTimeout(() => {
    if (covering === swap) { covering = null; swap!(); }
    const fade = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 280;
    setTimeout(() => { still.style.transition = `opacity ${fade}ms ease-out`; still.style.opacity = '0'; setTimeout(() => still.remove(), fade + 40); }, 40);
  }, 34);
  coveringAt = performance.now();
}
let coveringAt = -Infinity;
/** End the edit effects still playing (land settling, things arriving and leaving). */
function stillEffects() {
  if (terrain.settling) { terrain.updateSettle(1e3); U.uSettleOn.value = 0; objects.rideLand(null); }
  fx.still(); bridgeFx.still();
}
/** Do all that's left for later at once (a film's every frame is a finished one; live play spreads it over frames). */
function finishRefresh() {
  while (pending.any) catchUp();
  features.update(Infinity);
  if (waterLifeDirty) refreshWaterLife();
}

const rig = new CameraRig(renderer, rt, post.mat, HALF);
if (BRIDGE_STUDY && ['raised', 'underpass', 'underpass-edge', 'underpass-wide', 'junction', 'junction-wood', 'staggered-raised', 'staggered-ends'].includes(studyArgs.get('bridges') ?? '')) rig.target.y = 1.5;
if (BRIDGE_STUDY && studyArgs.get('bridges') === 'staggered-ends') rig.setZoom(3);
// (land an undo or redo changed settles quieter too, when the refresh comes round)
const history = new History(objects, world, () => { worldDirty = true; landQuiet ||= fx.quiet; }, (on) => { fx.quiet = on; });
const tools = new Tools(scene, world, objects, history, rig, renderer.domElement, cur, features);
/** How the island was built, kept for playing back later (not in the studies: they aren't anyone's island). */
const editLog = HOUSE_STUDY || BRIDGE_STUDY ? null : new EditLog(world, objects, () => [rig.target.x, rig.target.z, rig.quarter]);
void editLog?.start();
/** The island as it was (Then & now moments), shown from the edit log and grown back into what it is. */
const thenNow = editLog ? new ThenNow({ world, objects, fx, log: editLog, refresh: () => refreshShown(), still: () => stillEffects() }) : null;
tools.onWorld = () => { worldDirty = true; };
rig.attach(renderer.domElement, () => tools.panning);
const hud = createHud();

// ---------- sound ----------
/** Niwa is entered through its entrance (not the studies, nor with ?enter=0). */
const ENTRANCE = !HOUSE_STUDY && !BRIDGE_STUDY && studyArgs.get('enter') !== '0';
let onSoundMade: (k: number) => void = () => {};
const voices = new Map(Object.entries(ITEMS).map(([id, spec]) => [id, voiceOf(id, spec)]));
const landHeard: Land = {
  n: N, half: HALF, isWater: (x, z) => world.isWater(x, z), isPaddy: (x, z) => world.isPaddy(x, z), isCanal: (x, z) => world.isCanal(x, z), flowOf: (x, z) => world.flowOf(x, z),
  level: (x, z) => world.level(x, z), spills: (x, z, d) => world.spills(x, z, d), dropsInto: (x, z, d) => world.dropsInto(x, z, d),
};
/** What's around the view, for the sounds of nature: the ear is where the camera looks, its right the screen's. */
const hearView = (): View => ({
  ear: { x: rig.target.x, z: rig.target.z, rightX: Math.cos(rig.az), rightZ: -Math.sin(rig.az), zoom: rig.hearZoom },
  hour: clock.hour, season, rain: weather.rain, snow: weather.snow, gale: weather.gale, gust: (x, z) => gustAt(x, z, weather.run),
  held: filming, land: () => readLand(landHeard, objects.heard(), (item) => voices.get(item) ?? null),
});
const sound = createGameSound(() => ({ hour: clock.hour, season, sky: weather.kind, pace: clock.playing ? clock.speed / HOUR_SECONDS : 0 }), { wait: ENTRANCE, progress: (k) => onSoundMade(k), view: hearView });
const heardAt = new THREE.Vector3(), heardOn = new THREE.Vector2();
/** Which side of the screen something is heard from: -1 left … 1 right (never all the way). */
const panAt = (p: THREE.Vector3) => THREE.MathUtils.clamp((rig.toScreen(p, heardOn).x / innerWidth) * 2 - 1, -1, 1) * 0.6;
/** Whether it's in the shot (a film hears only what's built there). */
const inShot = (p: THREE.Vector3) => {
  const s = rig.shot; if (!s) return true;
  rig.toScreen(p, heardOn);
  return Math.max(Math.abs(heardOn.x - rig.center.x) / (s.w * rig.show / 2), Math.abs(heardOn.y - rig.center.y) / (s.h * rig.show / 2)) <= 1.1;
};
let handX = innerWidth / 2;
for (const ev of ['pointermove', 'pointerdown'] as const) renderer.domElement.addEventListener(ev, (e) => { handX = e.clientX; }, { capture: true, passive: true });
const panHand = () => THREE.MathUtils.clamp((handX / innerWidth) * 2 - 1, -1, 1) * 0.6;
/** What's heard in the moment being filmed, as it's written down, and the frame it's at. */
let filmEar: FilmEar | null = null, filmAt = 0;
/** Only the player's own edits are heard (not the past being shown, nor what a film steps through). */
const hushed = () => filming || !!thenNow?.holding;
fx.onEdit = (how, rec, p, wait) => {
  if (filmEar) { if (how !== 'remove' && inShot(p)) filmEar.built(sizeOf(rec.item), panAt(p), wait); }
  else if (!hushed()) sound.hands.edit({ how, id: rec.id, item: rec.item, wait, pan: panAt(p) });
};
bridgeFx.onEdit = (how, x, y, z, wet, stone, wait) => {
  heardAt.set(x, y, z);
  if (filmEar) { if (how === 'bridge' && inShot(heardAt)) filmEar.built(1, panAt(heardAt), wait); }
  else if (!hushed()) sound.hands.edit({ how, id: -1, wait, pan: panAt(heardAt), wet, stone });
};
tools.onHand = (w) => {
  if (w.kind === 'land') sound.hands.land(w.tool, panHand(), w.big); else if (w.kind === 'erase') sound.hands.erase(w.of, panHand());
  else if (w.kind === 'pick') sound.hands.pick(); else sound.hands.deny();
};
objects.onDouse = (rec) => { if (filmEar) filmEar.douse(rec.x, rec.z); else if (!hushed()) sound.douse(rec.x, rec.z); };
history.onReplay = (redo) => sound.hands.undo(redo);
let thumbs: ThumbClient | null = null;
/** Performance stats: development builds only (production leaves the timing queries out too). */
const stats = import.meta.env.DEV ? new Stats(renderer) : null;

// ---------- the interface (made once the clock and the season handlers exist, further down) ----------
let shell: ReturnType<typeof createShell> | null = null;
const syncToolbar = () => {
  U.uEditorGrid.value = tools.tool || tools.selected || tools.selectedBridge ? 1 : 0;
  shell?.sync();
  renderer.domElement.classList.toggle('tool', tools.tool !== null);
};
/** Trees were placed, moved or removed: refresh the shade under their crowns, then the ground, paths and grass there. */
function refreshShade() {
  const areas = updateCrowns();
  if (!areas.length) return;
  ecology.refresh(areas); terrain.retint(areas); features.repaintPaths(areas, true); grass.rebuildAreas(areas);
}
/**
 * Build the shader programs an erase's dissolve needs, for whatever stands on the island, in idle time a moment after
 * it changes (the first erase of a kind of thing used to freeze while they were built; see Fx.warm), and bring the
 * bridge check's copy of the island up to date (see Editor.prepareChecks).
 */
let warmTimer = 0;
function warmEffects(delay = 1500) {
  clearTimeout(warmTimer);
  warmTimer = window.setTimeout(() => {
    const run = () => { fx.warm(renderer, scene, rig.renderCam, rt, objects.models().map((m) => m.root)); tools.prepare(); };
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2000 }); else run();
  }, delay);
}
warmEffects(4000);
tools.onChange = syncToolbar; history.onChange = () => {
  editLog?.changed();
  warmEffects();
  shell?.changed();
  tools.validateSelection();
  syncToolbar(); scheduleSave(); snowDirty = true; refreshShade(); refreshAround();
  if (mirrorKey() !== waterSaw) refreshWaterLife();
  const g = gravelKey(); if (g !== gravelSaw) { gravelSaw = g; features.repaintGravel(); }
  refreshDoors();
}; syncToolbar();
/** A building came, went, turned or moved its door (a house rebuilt to suit its place): the paths at its doors (old and new) lead to them. */
function refreshDoors() {
  const d = doorKey();
  if (d === doorsSaw) return;
  const mask = new Uint8Array(N * N);
  for (const k of new Set([...doorsSaw.split(';'), ...d.split(';')])) if (k && !(doorsSaw.split(';').includes(k) && d.split(';').includes(k))) {
    const [x, z] = k.split(',').map(Number);
    markTiles(mask, [x, z, x, z], 3);
  }
  doorsSaw = d;
  features.build(tileRegions(mask), []);
}

// ---------- autosave ----------
let saveTimer = 0, savePending = false;
function saveNow() {
  clearTimeout(saveTimer);
  if (HOUSE_STUDY || BRIDGE_STUDY) return;
  if (thenNow?.holding) return; // an island from the past is showing: the real one is held aside, and is what's saved
  savePending = false;
  writeSave(world, objects.records, { hour: clock.hour, day: clock.day, speed: clock.speed, playing: clock.playing, season, letChange, weather: weather.kind, autoWeather: weather.auto });
}
/** Save shortly after a change (edits come in bursts: a stroke, then undo, …). */
function scheduleSave() { savePending = true; clearTimeout(saveTimer); saveTimer = window.setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(() => saveNow(), { timeout: 2000 }) : saveNow()), 800); } // in idle time, between frames
addEventListener('pagehide', saveNow);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
setInterval(saveNow, 30000); // keeps the time of day roughly where it was

// ---------- tuning panel ----------
/** The tuned look changed: redraw thumbnails once the sliders settle. */
let thumbTimer = 0, thumbLook = '';
function invalidateThumbs() { clearTimeout(thumbTimer); thumbTimer = window.setTimeout(() => { shell?.invalidateThumbs(); warmThumbs(); }, 300); }
/** Have the Build menu's thumbnails drawn in idle time while it's closed (they're kept between visits too: see ThumbClient). */
let thumbWarmTimer = 0;
function warmThumbs(delay = 2000) {
  clearTimeout(thumbWarmTimer);
  thumbWarmTimer = window.setTimeout(() => {
    const run = () => shell?.warmThumbs();
    if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 3000 }); else run();
  }, delay);
}
warmThumbs(6000);
let base: Tuning = { ...DEFAULT_LOOK } as Tuning;
let compareLook: Look | null = null;
/** Applies the Look panel's values (development builds; production keeps the defaults). */
function applyTuning(t: Tuning) {
  base = t;
  rig.elev = THREE.MathUtils.degToRad(t.tilt);
  if (t.zoom !== rig.zoom) rig.setZoom(t.zoom);
  STROKE.lockAfter = t.lockAfter; STROKE.turn = t.turnTolerance;
  rig.rotateTime = t.rotateTime; rig.smoothRotate = t.smoothRotation;
  // thumbnails only depend on the light, colours and tilt (not zoom, drawing settings or the lens)
  const key = JSON.stringify([t.tilt, ...Object.keys(DEFAULT_LOOK).filter((k) => !LENS_KEYS.has(k)).map((k) => t[k as keyof Tuning])]);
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
  weather.rain = weather.kind === 'rain' ? 1 : 0; weather.snow = weather.kind === 'snow' ? 1 : 0; weather.gale = weather.kind === 'wind' ? 1 : 0;
}
/** How wet the ground is: soaks in while it rains, dries slowly after. */
let wet = weather.rain;
const OVERCAST_TINT = new THREE.Vector3(0.84, 0.88, 0.95), oneV = new THREE.Vector3(1, 1, 1), tmpV = new THREE.Vector3();
function setWeather(k: WeatherKind) { weatherChosen = null; weather.set(k); shell?.setWeather(k); scheduleSave(); }
/** The chosen weather while another is previewed from the weather list (null: not previewing). */
let weatherChosen: WeatherKind | null = null;
function previewWeather(k: WeatherKind | null) {
  if (k) { weatherChosen ??= weather.kind; weather.kind = k; }
  else if (weatherChosen !== null) { weather.kind = weatherChosen; weatherChosen = null; }
}

const clock = new Clock();
if (BRIDGE_STUDY || (HOUSE_STUDY && (studyArgs.has('rock') || studyArgs.has('plants')))) { clock.hour = 10; clock.playing = false; weather.auto = false; }
let letChange = saved?.meta.letChange ?? false;
if (saved) Object.assign(clock, { hour: saved.meta.hour, day: saved.meta.day, speed: saved.meta.speed, playing: saved.meta.playing });
/** Paint the land and everything on it in a season (or a blend of two). */
function applySeason(S: Season) {
  plantStudy?.season(S); plants.season(S);
  terrain.recolor(S.ground); grass.recolor(S.ground, S.snow, S.flowers); objects.setSeason(S); tools.setSeason(S);
  U.uIce.value = S.ice; U.uSnow.value = S.snow;
  life.setSeason(S); windLeaves.setSeason(S);
  const paddy = Math.max(0, ['Spring', 'Summer', 'Autumn', 'Winter'].indexOf(S.label)) as PaddyPhase; // the rice fields' look
  features.setPaddyPhase(paddy); grass.setPaddyPhase(paddy);
  // what the water mirrors: the season's grass on the banks and its tree colours, all a little darker
  const rc = (hex: string, out: THREE.Vector3, k: number) => { const c = new THREE.Color(hex); out.set(c.r * k, c.g * k, c.b * k); };
  rc(S.ground, U.uReflGround.value, 0.62);
  [S.oak, S.pine, S.maple, S.bush, MIRROR_BRIDGE, MIRROR_BUILDING, MIRROR_STONE].forEach((hex, i) => rc(hex, U.uReflKinds.value[i], 0.7));
  setAccent(S);
}
/** The season's accent (blossom, autumn reds) as flecks on tree canopies. */
function setAccent(S: Season) {
  const ac = new THREE.Color(S.accent[0]); U.uAccent.value.set(ac.r, ac.g, ac.b); U.uAccentShare.value = S.accent[1];
}
/** A season shown on the island for a moment while the season list is hovered (null: none). */
let previewS: SeasonName | null = null;
/** Switch season with a short crossfade. */
function setSeason(s: SeasonName) {
  const shown = previewS ?? season;
  previewS = null;
  if (shown !== s) { fadeFrom = cur; fadeT = 0; }
  if (s === season) return;
  season = s;
  fx.setSeason(s);
  sound.hands.season();
  shell?.setSeason(s);
  scheduleSave();
}
/** Crossfade to a season without choosing it (or back to the chosen one). */
function previewSeason(s: SeasonName | null) {
  const shown = previewS ?? season;
  previewS = s && s !== season ? s : null;
  if ((previewS ?? season) !== shown) { fadeFrom = cur; fadeT = 0; }
}
/** The postcard camera's lens (how a shot is finished). */
const lens = readLens();
shell = createShell({
  tools, history, clock,
  scene: { season: setSeason, letChange: (on) => { letChange = on; }, previewSeason, changed: scheduleSave,
    weather: setWeather, autoWeather: (on) => { weather.auto = on; }, previewWeather },
  thumbs: (canvases) => (thumbs ??= new ThumbClient(renderer)).render(base, SEASONS[season], rig.elev, canvases),
  cancelThumbs: () => thumbs?.cancel(),
  toScreen: (p) => rig.toScreen(p),
  lens, sound,
  capture: {
    open: (shot) => { putAway(); tools.paused = true; rig.setFrame(shot); },
    islandZoom: () => rig.zoom,
    set: (shot) => rig.setFrame(shot),
    // (a lapse's island goes back once the view has glided out: the glide itself starts at once)
    close: () => { rig.setFrame(null); closing = true; covering = null; if (!thenNow?.holding) putAway(); },
    settle: () => putAway(),
    rect: (rest) => rig.shotRect(rest),
    get moving() { return rig.morphing; },
    shoot: () => new Promise<Uint8Array>((res) => { shotWanted = res; }),
    room: (px) => rig.setRoom(px),
    then: {
      any: async () => !!editLog && editLog.any(),
      points: async () => (thenNow ? thenNow.points() : null),
      // (what's saved is the real island: any edit not saved yet is now, before it's held aside)
      show: (k, soft) => {
        const go = () => { if (!rig.shot) return; if (thenNow && !thenNow.holding && savePending) saveNow(); stagedAt = performance.now(); thenNow?.show(k); };
        if (soft) cover(go); else { covering = null; go(); }
      },
      restore: () => { if (thenNow?.holding) cover(putBack); else covering = null; },
      script: (frames) => {
        rig.endMorph(); rig.update(0);
        const p = new THREE.Vector3(), at = new THREE.Vector2(), s = rig.shot;
        const px = rig.show * PPU; // client pixels a world unit
        return thenNow?.grow(frames, rig.target, (x, z, pad) => {
          if (!s) return true;
          rig.toScreen(p.set(x, world.groundAt(x, z), z), at);
          return Math.abs(at.x - rig.center.x) < s.w * rig.show / 2 + pad * px && Math.abs(at.y - rig.center.y) < s.h * rig.show / 2 + pad * px;
        }) ?? (() => {});
      },
    },
    film: {
      begin: () => { rig.endMorph(); rig.update(0); renderer.setAnimationLoop(null); filmNow = last; pacer.everyShadow = true; filming = true; finishRefresh(); filmAt = 0; filmEar = sound.ear(); },
      step: () => {
        // exactly one frame later, rendered and read back at once
        filmNow += 1000 / FPS; frame(filmNow); filmEar?.frame(filmAt++ / FPS);
        const s = rig.shot!, px = new Uint8Array(s.w * s.h * 4);
        renderer.readRenderTargetPixels(lastArt!, 2, 2, s.w, s.h, px);
        return px;
      },
      end: () => {
        // carry on from the film's last moment, so time doesn't jump back (or ahead) when the live loop resumes
        clockShift = filmNow - performance.now(); last = filmNow; pacer.everyShadow = false; filming = false;
        renderer.setAnimationLoop(loop);
        const heard = filmEar?.done() ?? null; filmEar = null;
        return heard;
      },
      get ready() { return rig.k === 1 && !rig.rotating && !covering; },
    },
  },
  reset: () => {
    // a total reset: empty, flat meadow. One undo step brings everything back.
    putAway();
    sound.hands.reset();
    tools.setTool(null); tools.selected = null; tools.selectedBridge = null;
    history.do({ add: [], remove: objects.records, world: { before: world.snapshot(), after: new World().snapshot() } });
    editLog?.reset();
    saveNow();
  },
});
shell.setWeather(weather.kind); shell.setAutoWeather(weather.auto);
rig.onShotStep = (dir) => shell?.shotStep(dir);
clock.onNewDay = (d) => { if (letChange && (d - 1) % 3 === 0) setSeason(SEASON_ORDER[(SEASON_ORDER.indexOf(season) + 1) % 4]); };
shell.setSeason(season); shell.setLetChange(letChange); syncToolbar();
applySeason(cur); // the starting (possibly saved) season, everywhere

const sky = createSky();
const moonSource = { light: moon, state: sky.moon };
const DAY_CHOCHIN = new THREE.Color('#b5352b'), NIGHT_CHOCHIN = new THREE.Color('#ff8a4c');
const DAY_SHOJI = new THREE.Color('#ddd6c2'), DAY_GLASS = new THREE.Color('#9fb4ba'), DAY_PAPER = new THREE.Color('#e6d8b8'), NIGHT_GLASS = new THREE.Color(TUNE.buildings.windowGlow), chimneys: THREE.Vector3[] = [], plumes: THREE.Vector3[] = [], plumeFeed: number[] = [], steams: THREE.Vector4[] = [], center = new THREE.Vector3();
const WINDOW_GLOW = new THREE.Color(), LANTERN_GLOW = new THREE.Color(), RED_GLOW = new THREE.Color();
function warmGlow(out: THREE.Color, source: THREE.Color, warmth: number, brightness: number) {
  out.copy(source); out.r *= 1 + warmth * 0.18; out.g *= 1 - warmth * 0.08; out.b *= 1 - warmth * 0.6;
  return out.multiplyScalar(brightness);
}

// ---------- nature, world & building tuning ----------
const TREES = new Set(['oak', 'pine', 'maple', 'bamboo', 'bush', 'plum', 'ginkgo', 'cedar']), BUILDINGS = new Set(['cottage', 'barn', 'well', 'shrine', 'torii', 'toriiGate', ...Object.keys(ITEMS).filter(id => ITEMS[id as keyof typeof ITEMS].light || ITEMS[id as keyof typeof ITEMS].category === 'Buildings' || ITEMS[id as keyof typeof ITEMS].category === 'House')]);
function applyWorldTuning(...[groups, gp]: Parameters<Parameters<typeof CreateWorldPanels>[0]>) {
  U.uStrata.value = TUNE.terrain.strata;
  if (groups.has('wind')) { U.uTreeSway.value = TUNE.wind.treeSway; U.uGrassSway.value = TUNE.wind.grassSway; }
  const g = grass.params;
  if (gp.perTile !== g.perTile || gp.tallShare !== g.tallShare) { Object.assign(g, gp); grass.build(); }
  else if (gp.bladeTone !== g.bladeTone) { g.bladeTone = gp.bladeTone; grass.recolor(cur.ground); }
  if (groups.has('terrain') || groups.has('water') || groups.has('islandEdge')) refreshWorld();
  else if (groups.has('ecology')) { terrain.recolor(cur.ground); grass.build(); } // plateaus, shores, water and everything on them
  else if (groups.has('paths')) features.build(true);
  else if (groups.has('bridges')) features.rebuildBridges();
  if (groups.has('trees')) { objects.rebuild((i) => TREES.has(i)); invalidateThumbs(); }
  if (groups.has('buildings')) { objects.rebuild((i) => BUILDINGS.has(i)); NIGHT_GLASS.set(TUNE.buildings.windowGlow); invalidateThumbs(); }
}
if (import.meta.env.DEV) {
  // loaded after the rest of the game is set up (everything the callbacks touch exists by then)
  Promise.all([import('./ui/lookPanel'), import('./ui/worldPanel')]).then(([{ createLookPanel }, { createWorldPanels }]) => {
    panel = createLookPanel(applyTuning,
      () => { for (const kit of Object.values(worldPanels ?? {})) kit.resetValues(); },
      reference => { compareLook = reference; },
      period => { clock.hour = PERIOD_HOURS[period]; clock.playing = false; shell?.syncClock(); scheduleSave(); });
    rig.onZoom = (z) => { panel?.setZoom(z); };
    worldPanels = createWorldPanels(applyWorldTuning, (action) => {
      // replay on the selected object, else the one nearest the middle of the view
      const t = rig.target, pick = tools.selected ?? objects.records.reduce<Rec | null>((best, r) =>
        !best || Math.hypot(r.x - t.x, r.z - t.z) < Math.hypot(best.x - t.x, best.z - t.z) ? r : best, null);
      if (pick) objects.replayFx(pick.id, action.endsWith('remove'));
    });
    Object.assign((window as unknown as { niwa: object }).niwa, { worldPanels, lookPanel: panel });
  });
}
// Every light source on the island, then the MAX_LAMPS the shaders get: a town house alone brings a dozen
// (window bays, paper lanterns), so a first-come cut silently dropped lanterns placed after a few houses.
// Every fragment on screen loops over the lamps it's given, so a lamp whose pool can't reach the view is left out.
const allLamps = Array.from({ length: 256 }, () => new THREE.Vector4()), allKinds: number[] = [], lampOrder: number[] = [], lampScore: number[] = [];
const allHalos: number[] = [], haloShares: number[] = [], lampKinds: number[] = []; // each lamp's share of the full halo: all lamps, then those shown
const viewProj = new THREE.Matrix4(), viewFrustum = new THREE.Frustum(), lampSphere = new THREE.Sphere();
const lampGrid = new LampGrid(HALF);
U.uLampGrid.value = lampGrid.tex; U.uLampGridInfo.value.set(lampGrid.origin, lampGrid.origin, 1 / LAMP_CELL, lampGrid.size);
function gatherLamps() {
  if (sky.night <= 0.01) return 0; // daytime: the shaders skip lamp light anyway
  const n = features.lights(allLamps, objects.lights(allLamps, allKinds, allHalos), allKinds, allHalos);
  rig.renderCam.updateMatrixWorld();
  viewFrustum.setFromProjectionMatrix(viewProj.copy(rig.renderCam.matrixWorld).invert().premultiply(rig.renderCam.projectionMatrix));
  // lanterns before windows, then the nearest the middle of the view
  lampOrder.length = 0;
  for (let i = 0; i < n; i++) {
    const l = allLamps[i];
    if (!viewFrustum.intersectsSphere(lampSphere.set(lampSphere.center.set(l.x, l.y, l.z), l.w))) continue;
    lampOrder.push(i); lampScore[i] = Math.hypot(l.x - rig.target.x, l.z - rig.target.z) - (allKinds[i] === 1 ? 8 : 0);
  }
  if (lampOrder.length > MAX_LAMPS) lampOrder.sort((a, b) => lampScore[a] - lampScore[b]);
  const m = Math.min(MAX_LAMPS, lampOrder.length);
  for (let i = 0; i < m; i++) {
    const j = lampOrder[i], l = U.uLamps.value[i].copy(allLamps[j]);
    if (allKinds[j] === 1) l.w = -l.w; // a lantern: the shaders read its kind from the sign of its reach
    lampKinds[i] = allKinds[j]; haloShares[i] = allHalos[j];
  }
  lampGrid.fill(U.uLamps.value, m, U.uLampBounds.value);
  return m;
}
/** Light the scene for the current time of day. */
function updateSky(dt: number) {
  skyAt(compareLook ?? base, clock.hour, sky);
  // rain and snowfall: an overcast sky (dimmer, softer, cooler, no light shafts)
  const oc = weather.overcast, L = sky.look;
  if (oc > 0 && sky.look.lightingMode === 'followTime') {
    L.sunIntensity *= 1 - 0.55 * oc; sky.moon.intensity *= 1 - 0.75 * oc;
    L.ambient += 0.22 * oc * (1 - sky.night); L.shafts *= 1 - oc; L.clouds *= 1 - oc;
    L.highlightBoost = 1 + (L.highlightBoost - 1) * (1 - oc); L.saturation *= 1 - 0.14 * oc;
    sky.tint.multiply(tmpV.copy(oneV).lerp(OVERCAST_TINT, oc));
  }
  if (rig.shot) applyLens(L, lens); // the postcard camera finishes the shot it's framing
  applyLook(L, sun, hemi, post.mat, center, moonSource);
  // cloud shadows drift slowly downwind (about a tile a second), two and a half times as fast on a windy day
  const drift = dt * U.uCloudSpeed.value * (1 + 1.5 * weather.gale);
  U.uCloudRun.value.x -= WIND_DIR[0] * drift; U.uCloudRun.value.y -= WIND_DIR[1] * drift;
  post.mat.uniforms.uHazeCamera.value.copy(rig.renderCam.position);
  wet = Math.max(0, Math.min(weather.rain, wet + (weather.rain > 0.3 ? dt / 8 : 0)), wet - dt / 40);
  U.uWet.value = wet; U.uRipples.value += weather.rain * 0.22; U.uSway.value = weather.wind;
  U.uGale.value = weather.gale; U.uWindRun.value = weather.run;
  U.uTint.value.copy(sky.tint); U.uNight.value = sky.night;
  const lit = THREE.MathUtils.smoothstep(sky.night, 0.2, 0.75);
  warmGlow(WINDOW_GLOW, NIGHT_GLASS, L.windowWarmth, L.windowBrightness);
  warmGlow(LANTERN_GLOW, NIGHT_GLASS, L.lanternWarmth, L.lanternBrightness);
  warmGlow(RED_GLOW, NIGHT_CHOCHIN, L.lanternWarmth, L.lanternBrightness);
  glassMat.color.copy(DAY_GLASS).lerp(WINDOW_GLOW, lit);
  lanternPaper.color.copy(DAY_PAPER).lerp(LANTERN_GLOW, lit);
  shojiPaper.color.copy(DAY_SHOJI).lerp(WINDOW_GLOW, lit);
  chochinRed.color.copy(DAY_CHOCHIN).lerp(RED_GLOW, lit);
  U.uLampCount.value = gatherLamps();
  ambient.setWind(weather.gale, weather.run);
  ambient.update(dt, objects.chimneys(chimneys), sky.night, cur.fireflies * (1 - oc), rig.k, weather.wind, objects.plumes(plumes, plumeFeed), plumeFeed, objects.steams(steams));
  precip.update(dt, rig.target, weather.rain, weather.snow, weather.wind, rig.k);
  life.update(dt, weather.wind, weather.rain, rig.k);
  windLeaves.update(dt, rig.target, weather.gale, weather.wind, weather.run, rig.k, hoursPassed);
  // the sky in the water: pale by day, greyer under cloud (the time of day tints it like everything else)
  U.uSkyRefl.value.copy(SKY_CLEAR).lerp(SKY_GREY, oc);
  // a rainbow in the mist under falls off the rim: only with the sun behind the viewer and fairly low, by day,
  // out of cloud, and only now and then
  const sd = tmpV.copy(sun.position).sub(sun.target.position).normalize(), flatSun = Math.hypot(sd.x, sd.z) || 1;
  const behind = -(sd.x * U.uViewDir.value.x + sd.z * U.uViewDir.value.y) / flatSun;
  const now = 0.5 + 0.5 * Math.sin(U.uTime.value * 0.045);
  RAINBOW.value = THREE.MathUtils.smoothstep(behind, 0.25, 0.75) * THREE.MathUtils.smoothstep(0.95 - sd.y, 0, 0.4)
    * (1 - sky.night) * (1 - oc) * THREE.MathUtils.smoothstep(now, 0.35, 0.75);
  // the reflections are traced away from the camera, rising at its elevation
  rig.renderCam.getWorldDirection(tmpV);
  const flat = Math.hypot(tmpV.x, tmpV.z) || 1;
  U.uViewDir.value.set(tmpV.x / flat, tmpV.z / flat); U.uViewTan.value = -tmpV.y / flat;
}
const SKY_CLEAR = new THREE.Vector3(0.62, 0.78, 0.86), SKY_GREY = new THREE.Vector3(0.5, 0.54, 0.58);

// ---------- keys ----------
const keys = new Set<string>();
addEventListener('keydown', (e) => {
  const el = e.target as HTMLElement;
  if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable) return;
  const k = e.key.toLowerCase();
  // the interface first: the shortcuts sheet takes every key while it shows, Escape closes the menu or panel
  // first, B opens Build, ? the shortcuts, number keys pick in Build
  if (shell?.key(e)) return;
  if (!tools.paused && tools.key(e)) return;
  if (e.key === '`' && import.meta.env.DEV) { hud.toggleStats(); return; }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (k === 't' && panel) { panel.toggle(); return; }
  keys.add(k);
  if (k === 'p') shell?.togglePlay();
  if (k === 'q') rig.rotate(-1);
  if (k === 'e') rig.rotate(1);
  if (k === '=' || k === '+') rig.setZoom(rig.zoom + 1);
  if (k === '-') rig.setZoom(rig.zoom - 1);
});
addEventListener('keyup', (e) => { keys.delete(e.key.toLowerCase()); shell?.keyup(e); });
addEventListener('blur', () => keys.clear());
// A sideways two-finger swipe on a trackpad pans; at the page's edge the browser would take it as back or forward
// instead (the CSS overscroll rule stops that in Chrome; this, elsewhere). Only what scrolls sideways itself keeps it.
addEventListener('wheel', (e) => {
  if (Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
  for (let el = e.target instanceof Element ? e.target : null; el && el !== document.body; el = el.parentElement) {
    const x = getComputedStyle(el).overflowX;
    if ((x === 'auto' || x === 'scroll') && el.scrollWidth > el.clientWidth) return;
  }
  e.preventDefault();
}, { passive: false });

// ---------- loop ----------
let last = performance.now();
/** A postcard is waiting for the next frame's shot. */
let shotWanted: ((px: Uint8Array) => void) | null = null;
/** The last frame's art image, the time a moment's film has reached (ms), and how far the live loop's clock is
 * shifted to carry on from it. */
let lastArt: THREE.WebGLRenderTarget | null = null, filmNow = 0, clockShift = 0;
/** A moment is being filmed (frames are stepped, each finished before the next). */
let filming = false;
/** In-game hours that passed this frame. */
let hoursPassed = 0;
/** Which lights cast shadows last frame (bit 1 the sun, bit 2 the moon). */
let castingWas = 0;
function frame(now: number) {
  const frameMs = now - last, dt = Math.max(0, Math.min(0.05, frameMs / 1000)); last = now; // (never back: a stepped frame can run ahead of the live loop)
  const t0 = performance.now();
  U.uTime.value = now / 1000;
  const sp = 260 * dt;
  if (keys.has('a')) rig.panBy(sp, 0);
  if (keys.has('d')) rig.panBy(-sp, 0);
  if (keys.has('w')) rig.panBy(0, sp);
  if (keys.has('s')) rig.panBy(0, -sp);
  rig.lookDown(tools.lookingDown && !filming, tools.cursorGround);
  rig.update(dt);
  post.mat.uniforms.uFogInvVP.value.multiplyMatrices(rig.renderCam.matrixWorld, rig.renderCam.projectionMatrixInverse);
  // halos: this frame's view (not last render's), art pixels per world unit, and how far in front of its lamp a
  // surface must be to hide it (half a unit)
  viewProj.copy(rig.renderCam.matrixWorld).invert().premultiply(rig.renderCam.projectionMatrix);
  post.setHalos(U.uLamps.value, lampKinds, haloShares, U.uLampCount.value, viewProj, rig.ppu, 0.5 / (rig.renderCam.far - rig.renderCam.near));
  const h0 = clock.hour, d0 = clock.day;
  clock.update(dt); shell?.update();
  hoursPassed = Math.max(0, (clock.day - d0) * 24 + clock.hour - h0);
  if (weather.update(dt, hoursPassed, season)) { shell?.setWeather(weather.kind); scheduleSave(); }
  if (fadeT < 1) {
    fadeT = Math.min(1, fadeT + dt / 1.0);
    cur = blendSeason(fadeFrom, SEASONS[previewS ?? season], THREE.MathUtils.smoothstep(fadeT, 0, 1));
    applySeason(cur);
    if (fadeT === 1) { shell?.invalidateThumbs(); warmThumbs(); }
  }
  const thumbStart = performance.now();
  stats?.beginRender(); // include fallback previews; worker GPU work has its own context
  thumbs?.tick();
  const thumbMs = performance.now() - thumbStart;
  updateSky(dt);
  tools.update();
  editLog?.tick(now, tools.pressing);
  // mid-stroke the land refreshes a few times a second (the diff gathers every tile painted in between), so
  // a drag never rebuilds on every frame; it catches up the moment the stroke ends
  // mid-stroke the paths repaint over the next frames, starting under the cursor (no frame carries it all)
  features.holdSettle = tools.stroking;
  const strokeAt = tools.strokeTile;
  if (strokeAt) features.focus = strokeAt;
  let refreshed = false;
  if (worldDirty && (!tools.stroking || now - refreshedAt > 90)) { refreshedAt = now; refreshEdits(); refreshed = true; }
  // the stroke's catch-up, a step a frame once it's over (not with a refresh)
  const catching = pending.any && !worldDirty && !tools.stroking && !refreshed;
  if (catching) catchUp();
  plants.flush();
  // (not in a frame that already refreshed the land or caught up: the two together would overrun it)
  // (an island from the past has much to paint at once and nothing else to do: more of it each frame)
  // while the viewfinder glides or the past is being stepped through, what nobody could make out meanwhile waits
  const later = rig.morphing || now - clockShift - stagedAt < 300;
  if (filming) { objects.easy = false; finishRefresh(); }
  else if (!refreshed && !catching) features.update(thenNow?.holding && !rig.morphing ? 8 : 2);
  if (grassDirty) { grassDirty = false; grass.build(); }
  if (waterLifeDirty && !worldDirty && !tools.stroking && !refreshed && !catching && !later) refreshWaterLife();
  if (snowDirty && U.uSnow.value > 0) { snowDirty = false; snowMap.build(world, objects.records); }
  water.update(dt, rig.k);
  objects.update(U.uTime.value, dt, weather.rain);
  features.animate(U.uTime.value);
  // settling land carries what stands on it; once it's still, the reflections trace things where they rest
  const wasSettling = terrain.settling, settling = terrain.updateSettle(dt * TUNE.fx.slowMotion);
  U.uSettleOn.value = settling ? 1 : 0;
  if (settling || wasSettling) objects.rideLand(settling ? terrain.offset : null);
  if (wasSettling && !settling) { fx.version++; waterLifeDirty = true; }
  const fxSettled = fx.version;
  fx.update(dt, rig.k);
  bridgeFx.update(dt);
  sound.hands.frame(performance.now() / 1000);
  if (fx.version !== fxSettled) waterLifeDirty = true; // placed things came to rest: the reflections trace them where they stand
  if (objects.grown !== aroundGrown) { aroundGrown = objects.grown; refreshAround(); refreshDoors(); } // a tree or house rebuilt to suit its place
  // keep the full frame rate while anything moves on its own: held keys, a turn, a stroke, settling land,
  // a season crossfade, edits still landing
  if (keys.size || rig.rotating || rig.tilting || rig.morphing || tools.stroking || settling || fadeT < 1 || worldDirty || pending.any) pacer.busy(performance.now());
  // a light that just started casting (sun at dawn, moon at dusk) has no shadow map yet: draw it this frame
  const casting = (sun.castShadow ? 1 : 0) | (moon.castShadow ? 2 : 0);
  renderer.shadowMap.needsUpdate = pacer.shadowDue(now, casting !== castingWas);
  castingWas = casting;
  objects.syncBatch(); // (what's at rest is drawn merged: see world/batch.ts)
  const t1 = performance.now();
  renderer.setRenderTarget(rt); renderer.render(scene, rig.renderCam);
  const tScene = performance.now();
  const art = lastArt = post.render(renderer);
  // the viewfinder's shot, read straight from the art image (inside the 2-pixel margin), once it's still
  const shot = rig.shot;
  if (shotWanted && shot && rig.k === 1 && !rig.rotating && !rig.morphing && !covering) {
    const px = new Uint8Array(shot.w * shot.h * 4);
    renderer.readRenderTargetPixels(art, 2, 2, shot.w, shot.h, px);
    shotWanted(px); shotWanted = null;
  }
  if (closing && !covering && !rig.morphing) cover(putAway); // (the view has glided out)
  else if (covering && !rig.morphing && performance.now() - coveringAt > 200) takeCover(); // (read while this frame's picture is still there)
  stats?.endRender();
  const t2 = performance.now();
  if (waterTiles < 0) waterTiles = world.surf.reduce((n, s) => n + (s === Surface.Water ? 1 : 0), 0);
  const res = post.mat.uniforms.uRes.value;
  const sum = stats?.frame(now, frameMs, t1 - t0 - thumbMs, thumbMs, tScene - t1, t2 - tScene, { objects: objects.count, grass: grass.count, water: waterTiles, artW: res.x, artH: res.y }, sound.info, sound.natureInfo);
  if (sum) hud.setStats(sum.fps, sum.lines);
}
/** Every display refresh: draw a frame only when the pacer says one is due (60 fps active, 30 idle). */
/** Close in (art pixels three or four screen pixels wide), a sliding view is drawn at the display's own rate. */
const FULL_RATE_ZOOM = 3;
function loop(t: number) { pacer.fullRate = rig.zoom >= FULL_RATE_ZOOM && rig.moving; if (pacer.due(t)) { frame(t + clockShift); onDrawn(); } }
let onDrawn: () => void = () => {};
if (ENTRANCE) createEntrance({ drawn: new Promise<void>((r) => { onDrawn = r; }), ready: sound.loaded, progress: (f) => { onSoundMade = f; }, enter: () => sound.enter() }); else removeEntrance();
renderer.setAnimationLoop(loop);

// handy for debugging in the console (development only): window.niwa
if (import.meta.env.DEV) Object.assign(window, { niwa: { objects, world, rig } });
/**
 * The menu's house, many seeds of it: a row of one storey, then two, then three, repeating; along each row the
 * frontage runs 2, 3, 4, 5 tiles and round again (`?houses=<n>` starts from another batch).
 */
function houseStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater(); world.updatePlateau();
  const id = 'townhouse', d = 3, gap = 2, rows = Math.floor((N - 2) / (d + gap));
  let n = 0;
  for (let r = 0; r < rows; r++) for (let c = 0, tx = 2; ; c++) {
    const w = 2 + (c + r) % 4;
    if (tx + w > N - 2) break;
    const [x, z] = Objects.snap(id, tx + Math.floor((w - 1) / 2), 2 + r * (d + gap) + 1, 0, { s: w });
    tx += w + gap;
    if (!objects.check(id, x, z, 0, 0, { s: w }).ok) continue;
    const rec = objects.rec(id, x, z, 0, seed * 1000 + n++);
    rec.h = 1 + (r % 3); rec.s = w;
    objects.add(rec);
  }
}
/**
 * Kura storehouses, many seeds of them (`?kura[=<n>]`): each row opens with a two-storey townhouse for scale, then
 * kura two tiles apart; every other row turned to show their long sides.
 */
function kuraStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'kura' | 'townhouse', tx: number, tz: number, rot: number) => {
    // (a townhouse three tiles across, two storeys; a kura as it comes, now and then a low one)
    const size = id === 'townhouse' ? { h: 2, s: 3 } : { h: n % 4 === 3 ? 1 : 2 };
    const [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check(id, x, z, rot, 0, size).ok) return 0;
    const rec = objects.rec(id, x, z, rot, seed * 1000 + n++);
    Object.assign(rec, size);
    objects.add(rec); return dw;
  };
  for (let r = 0, tz = 3; tz + 4 <= N - 2; r++, tz += 6) {
    const rot = r % 2;
    let tx = 3 + put('townhouse', 3, tz, 0) + 2;
    while (tx + 3 <= N - 2) tx += (put('kura', tx, tz, rot) || 3) + 2;
  }
}
/**
 * Kura reading their surroundings (`?kura-street[=<n>]`): a row of kura wall to wall along a canal, their doors to
 * the street in front and stone steps down to the water behind; a kura with a path along its long side, one with a
 * path only at its back, one with water along its side, one on its own; three kura end to end in one block, a path
 * along their long sides; on a terraced slope, kura across one level step and across two; a kura beside a
 * townhouse; and the sizes, two to four tiles long, low and tall, rice fields behind them (the harvest they stack).
 */
function kuraStreetStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot());
  const ed = new Editor(world, objects), path = (x0: number, z0: number, x1: number, z1: number, stone = true) => {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.path(x, z, stone);
  };
  const water = (x0: number, z0: number, x1: number, z1: number) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.water(x, z); };
  // the canal behind a row, the street in front of it
  water(2, 3, 20, 4); path(2, 8, 20, 8);
  // a path along a long side; a path only at the back; water along a side
  path(26, 4, 26, 9, false); path(30, 5, 31, 5, false); water(43, 4, 44, 8);
  // a slope in terraces, a level step every two tiles, rising toward the back of the island; a path below it
  const lv0 = world.level(2, 16);
  for (let z = 16; z <= 27; z++) for (let x = 2; x <= 20; x++) ed.setLevel(x, z, lv0 + Math.min(3, Math.floor((z - 16) / 2)));
  path(2, 15, 20, 15, false);
  path(38, 13, 38, 23);
  // rice fields behind the sizes row, four apart (each its own plot, ripening and reaped apart): the kura by them
  // stack their harvest in autumn
  for (let z = 29; z <= 34; z++) for (let x = 22; x <= 42; x++) if (x !== 27 && x !== 32 && x !== 37) ed.paddy(x, z);
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'kura' | 'townhouse', tx: number, tz: number, b: number[], rot = 0) => {
    const size = { b }, [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check(id, x, z, rot, 0, size).ok) { console.warn('kura-street: no room for', id, tx, tz); return; }
    const rec = objects.rec(id, x, z, rot, seed * 1000 + n++);
    rec.b = b; objects.add(rec);
  };
  const kura = (tx: number, tz: number, len: number, h = 2, rot = 0) => put('kura', tx, tz, [0, 0, 2, len, h], rot);
  // the canal row: five kura wall to wall
  for (let k = 0; k < 5; k++) kura(3 + 2 * k, 5, 3, k === 2 ? 1 : 2);
  kura(24, 5, 3); kura(30, 6, 3); kura(36, 5, 4, 1); kura(41, 5, 3);
  // on the slope: across one step (its path below, behind it), across two, and a low one across one
  kura(3, 16, 3); kura(8, 16, 4); kura(13, 17, 3, 1);
  // end to end: three low kura gable to gable in one block (their eaves and ridges level), a path along their long sides
  kura(36, 13, 3, 1); kura(36, 16, 3, 1); kura(36, 19, 4, 1);
  // beside a townhouse, and the sizes
  put('townhouse', 24, 16, [0, 0, 3, 3, 2]); kura(27, 16, 3);
  objects.add(objects.rec('oak', 31.5 - HALF, 17.5 - HALF, 0, seed));
  [[2, 1], [2, 2], [3, 1], [3, 2], [4, 1], [4, 2]].forEach(([len, h], k) => kura(24 + 3 * k, 24, len, h));
}
/**
 * Watermills reading their place (`?mill[=<n>]`): along a river that comes down a fall, mills on either bank of every
 * length (one to three wheels), one beside the fall (a flume), one on a high bank (its wheel hung low), one by a still
 * pond, one with no water at all, and one with rice fields behind it; a townhouse and a kura for scale.
 */
function millStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot());
  const ed = new Editor(world, objects), lv0 = world.level(10, 10);
  const path = (x0: number, z0: number, x1: number, z1: number) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.path(x, z, false); };
  // high ground at the river's head: it comes down a fall at x = 12
  for (let z = 6; z <= 24; z++) for (let x = 0; x <= 11; x++) ed.setLevel(x, z, lv0 + 1);
  // the far bank, along its middle, a level up
  for (let z = 9; z <= 12; z++) for (let x = 26; x <= 32; x++) ed.setLevel(x, z, lv0 + 1);
  for (let z = 13; z <= 14; z++) for (let x = 2; x <= 47; x++) ed.water(x, z);
  // a still pond
  for (let z = 30; z <= 34; z++) for (let x = 6; x <= 11; x++) ed.water(x, z);
  path(2, 19, 46, 19);
  for (let z = 21; z <= 27; z++) for (let x = 22; x <= 42; x++) if (x !== 27 && x !== 32 && x !== 37) ed.paddy(x, z);
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'mill' | 'kura' | 'townhouse', tx: number, tz: number, b: number[], rot = 0, force = false) => {
    const size = { b }, [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check(id, x, z, rot, 0, size).ok && !force) { console.warn('mill study: no room for', id, tx, tz); return; }
    const rec = objects.rec(id, x, z, rot, seed * 1000 + n++);
    rec.b = b; objects.add(rec);
  };
  const mill = (tx: number, tz: number, w: number, d: number, rot = 0, force = false) => put('mill', tx, tz, [0, 0, w, d, 1], rot, force);
  // the near bank: by the fall, then one wheel, two and three
  mill(13, 15, 3, 2); mill(19, 15, 2, 2); mill(23, 15, 4, 3); mill(29, 15, 6, 3); mill(37, 15, 3, 3); mill(42, 15, 2, 3, 1);
  // the far bank: level with the water, on the high bank, and turned end on
  mill(16, 11, 3, 2); mill(21, 10, 3, 3); mill(27, 11, 3, 2); mill(35, 10, 2, 3); mill(40, 11, 4, 2);
  put('townhouse', 13, 21, [0, 0, 3, 3, 2]); put('kura', 18, 21, [0, 0, 2, 3, 2]);
  mill(12, 31, 2, 3); mill(18, 32, 3, 2, 0, true); mill(30, 30, 3, 2, 0, true);
}
/**
 * Rock ground (`?rock`): bare rock as ground, for a rock plateau that can later be
 * quarried and mined. North: a rock mesa two levels up with a stream across its top and off its edge; a meadow
 * plateau and a rock one of the same height side by side, a townhouse between for scale. Middle: a stepped rock hill
 * four tiers high, a stone path climbing it. West: a flat outcrop at ground level breaking into the meadow, a dirt
 * path across it, trees beside it. East: a quarry pit sunk two benches into rock. South: rock along the island's rim,
 * and a low rock shelf with a townhouse and a kura standing on it.
 */
/**
 * Small plants (`?plants`): tall grass, flowers and bushes, each drawn three ways in patches cut by paths, by a pond and
 * houses for scale (see world/plantStudy.ts); a village corner along the bottom.
 */
function plantsLand() {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater();
  const ed = new Editor(world, objects), box = (x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => void) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) f(x, z); };
  box(1, 7, 39, 7, (x, z) => ed.path(x, z, false)); box(1, 19, 36, 19, (x, z) => ed.path(x, z, false)); box(1, 31, 39, 31, (x, z) => ed.path(x, z, true));
  box(38, 15, 44, 23, (x, z) => ed.water(x, z)); box(13, 42, 31, 42, (x, z) => ed.path(x, z, false));
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (tx: number, tz: number, b: number[]) => {
    const size = { b }, [dw, dd] = Objects.dims('townhouse', 0, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check('townhouse', x, z, 0, 0, size).ok) { console.warn('plants study: no room for a house', tx, tz); return; }
    const rec = objects.rec('townhouse', x, z, 0, 7300 + n++); rec.b = b; objects.add(rec);
  };
  put(40, 4, [0, 0, 3, 3, 2]); put(40, 27, [0, 0, 3, 3, 1]); put(15, 38, [0, 0, 3, 3, 1]);
  const tree = (item: 'oak' | 'maple', x: number, z: number) => { const r = objects.rec(item, x - HALF, z - HALF, 0, 7400 + n++); if (objects.check(item, r.x, r.z, 0).ok) objects.add(r); };
  tree('maple', 44.5, 11.5); tree('oak', 33.5, 44.5); tree('maple', 44.5, 35.5);
}
function rockStudy() {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater();
  const ed = new Editor(world, objects), lv = world.level(24, 24);
  const box = (x0: number, z0: number, x1: number, z1: number, f: (x: number, z: number) => void) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) f(x, z); };
  const rock = (x: number, z: number) => { ed.rock(x, z); };
  const level = (d: number) => (x: number, z: number) => ed.setLevel(x, z, lv + d);
  // north-west: the mesa, a notch in its south side, a stream across the top falling off its east edge into a pond
  box(3, 3, 14, 11, (x, z) => { if (!(z >= 10 && x >= 7 && x <= 9)) { level(2)(x, z); rock(x, z); } });
  box(3, 7, 22, 7, (x, z) => ed.water(x, z, 0));
  box(18, 8, 22, 11, (x, z) => ed.water(x, z));
  // north-east: a meadow plateau and a rock plateau of one height, the same shape
  box(26, 3, 33, 10, level(2)); box(36, 3, 43, 10, (x, z) => { level(2)(x, z); rock(x, z); });
  // middle: a stepped rock hill, a stone path up its south side
  box(17, 16, 31, 30, (x, z) => { level(1)(x, z); rock(x, z); });
  box(18, 16, 29, 26, level(2)); box(19, 16, 26, 22, level(3)); box(27, 19, 28, 21, level(3)); box(20, 16, 23, 19, level(4));
  box(24, 20, 24, 33, (x, z) => ed.path(x, z, true));
  // west: a flat outcrop at ground level, ragged against the meadow, a dirt path across it
  box(3, 19, 12, 29, (x, z) => { if (Math.hypot(x - 7.5, (z - 24) * 0.85) < 4.6 + 1.4 * Math.sin(x * 1.3 + z * 0.7)) rock(x, z); });
  for (const [x, z] of [[13, 21], [14, 27], [2, 30], [11, 31]]) rock(x, z);
  box(2, 25, 15, 25, (x, z) => ed.path(x, z, false));
  // east: a quarry pit, two benches down
  box(34, 18, 45, 30, rock); box(36, 20, 43, 28, level(-1)); box(38, 22, 41, 26, level(-2));
  // south: rock along the rim, and a low rock shelf with buildings on it
  box(3, 40, 20, 47, (x, z) => { level(1)(x, z); rock(x, z); }); box(3, 44, 9, 47, level(2));
  box(26, 37, 44, 46, (x, z) => { level(1)(x, z); rock(x, z); });
  box(25, 36, 45, 36, (x, z) => ed.path(x, z, false));
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'townhouse' | 'kura', tx: number, tz: number, b: number[], rot = 0) => {
    const size = { b }, [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check(id, x, z, rot, 0, size).ok) { console.warn('rock study: no room for', id, tx, tz); return; }
    const rec = objects.rec(id, x, z, rot, 7000 + n++);
    rec.b = b; objects.add(rec);
  };
  put('townhouse', 33, 12, [0, 0, 3, 3, 2]);
  put('townhouse', 29, 38, [0, 0, 3, 3, 2]); put('kura', 35, 38, [0, 0, 2, 3, 2]);
  const tree = (item: 'oak' | 'maple' | 'pine', x: number, z: number) => { const r = objects.rec(item, x - HALF, z - HALF, 0, 7100 + n++); if (objects.check(item, r.x, r.z, 0).ok) objects.add(r); else console.warn('rock study: no room for', item, x, z); };
  tree('pine', 27.5, 4.5); tree('pine', 16.2, 13.5); tree('pine', 32.5, 31.5); // (no tree grows in rock: beside it)
  tree('maple', 14.5, 23.5); tree('oak', 3.5, 31.5); tree('maple', 40.5, 32.5);
}
/**
 * Shrines, many seeds of them (`?shrine[=<n>]`): a townhouse and a kura for scale, and halls with no court at the back;
 * then precincts of every size, a farmland (Inari) row by its fields, one in a grove, wayside shrines; and torii: alone
 * over a path, in rows along it, as wide as a wide one, off the path and in water.
 */
function shrineStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater(); // (no trace of the starter's stream)
  const ed = new Editor(world, objects);
  for (let z = 17; z <= 23; z++) for (let x = 36; x <= 45; x++) if (x !== 41) ed.paddy(x, z);
  for (let z = 40; z <= 45; z++) for (let x = 36; x <= 42; x++) ed.water(x, z);
  const path = (x0: number, z0: number, x1: number, z1: number, stone: boolean) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.path(x, z, stone); };
  path(3, 37, 33, 37, true); path(3, 41, 33, 42, true); path(3, 45, 20, 47, false); path(29, 31, 29, 37, true);
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'jinja' | 'kura' | 'townhouse', tx: number, tz: number, b: number[], rot = 0) => {
    const size = { b }, [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    const rec = objects.rec(id, x, z, rot, seed * 1000 + n++);
    if (!objects.check(id, x, z, rot, 0, size).ok) { console.warn('shrine study: no room for', id, tx, tz); return; }
    rec.b = b; objects.add(rec);
  };
  const shrine = (tx: number, tz: number, w: number, d: number, rot = 0) => put('jinja', tx, tz, [0, 0, w, d, 1], rot);
  put('townhouse', 2, 2, [0, 0, 3, 3, 1]); put('townhouse', 7, 2, [0, 0, 3, 3, 2]); put('kura', 12, 2, [0, 0, 2, 3, 2]);
  for (let k = 0; k < 5; k++) shrine(16 + k * 5, 2, 3, 3, k === 4 ? 1 : 0);
  shrine(42, 2, 4, 3);
  for (let k = 0; k < 4; k++) shrine(2 + k * 5, 7, 3, 4);
  shrine(22, 7, 3, 5); shrine(27, 7, 4, 5); shrine(33, 7, 5, 6); shrine(40, 7, 5, 7);
  shrine(2, 13, 4, 6); shrine(8, 13, 3, 7); shrine(13, 13, 4, 4); shrine(19, 14, 4, 3, 1); shrine(24, 14, 5, 4, 1);
  // by the fields
  shrine(31, 15, 4, 5); shrine(33, 22, 2, 5); shrine(36, 25, 3, 5); shrine(41, 25, 2, 3); shrine(44, 25, 2, 2);
  // wayside shrines, some turned
  shrine(2, 22, 2, 2); shrine(6, 22, 2, 3); shrine(10, 22, 2, 4); shrine(14, 22, 3, 2, 1); shrine(18, 21, 4, 2, 3); shrine(2, 27, 2, 3, 3); shrine(7, 28, 4, 3, 3);
  // in a grove
  shrine(22, 22, 3, 5);
  for (const [x, z] of [[21, 20.5], [24, 20], [26.8, 22], [27.2, 25.4], [20.2, 24.4], [26.8, 28.5]]) objects.add(objects.rec('maple', x - HALF, z - HALF, 0, seed * 77 + n++));
  const gate = (tx: number, tz: number, s = 0, rot = 0, w = 0) => {
    const at = objects.gateSpot(tx, tz, rot), rec = objects.rec('toriiGate', at.x, at.z, at.rot, seed * 31 + s);
    if (w) { rec.b = [0, 0, w, 1, 1]; [rec.x, rec.z] = Objects.snap('toriiGate', tx, tz, rot, rec); } else if (at.b) rec.b = at.b;
    if (objects.check('toriiGate', rec.x, rec.z, rec.rot, 0, rec).ok) objects.add(rec);
  };
  gate(4, 37, 1); gate(7, 37, 2); gate(10, 37, 3); for (let x = 14; x <= 22; x++) gate(x, 37, 4); gate(29, 35, 5); gate(29, 33, 5);
  gate(5, 41, 5); gate(9, 41, 9); for (let x = 14; x <= 19; x++) gate(x, 41, 14);
  gate(6, 46, 2); gate(12, 46, 3);
  gate(24, 34, 4); gate(38, 42, 4, 0, 3); gate(24, 45, 6, 0, 5); gate(26, 47, 7, 0, 2);
}
/**
 * Shrines reading their place (`?shrine-site[=<n>]`): on a slope, the step at the court's edge, across it, before the
 * lot, and two steps; a way that meets a path off the middle; shut in at the front, a path behind; on an islet and
 * before a pond; a sacred tree beside one, and in a grove.
 */
function shrineSiteStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot()); world.solveWater();
  const ed = new Editor(world, objects), lv = world.level(24, 24);
  const path = (x0: number, z0: number, x1: number, z1: number, stone = true) => { for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.path(x, z, stone); };
  for (let z = 0; z <= 9; z++) for (let x = 0; x <= 47; x++) ed.setLevel(x, z, lv + 1);
  for (let z = 0; z <= 7; z++) for (let x = 38; x <= 47; x++) ed.setLevel(x, z, lv + 2);
  path(2, 13, 45, 13); for (const [x, z] of [[4, 11], [9, 11], [15, 11], [21, 11], [26, 10], [31, 10]]) path(x, z, x, 12);
  for (let z = 34; z <= 44; z++) for (let x = 3; x <= 12; x++) if (x < 6 || x > 8 || z < 36 || z > 41) ed.water(x, z);
  for (let z = 40; z <= 45; z++) for (let x = 17; x <= 25; x++) ed.water(x, z);
  path(6, 33, 6, 33); path(15, 28, 45, 28); path(18, 25, 18, 27); path(23, 25, 23, 27); path(31, 25, 31, 27); path(38, 16, 38, 18);
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const put = (id: 'jinja' | 'townhouse', tx: number, tz: number, b: number[], rot = 0) => {
    const size = { b }, [dw, dd] = Objects.dims(id, rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2], rec = objects.rec(id, x, z, rot, seed * 1000 + n++);
    if (!objects.check(id, x, z, rot, 0, size).ok) { console.warn('shrine site study: no room for', id, tx, tz); return; }
    rec.b = b; objects.add(rec);
  };
  const shrine = (tx: number, tz: number, w: number, d: number, rot = 0) => put('jinja', tx, tz, [0, 0, w, d, 1], rot);
  // the step at the court's edge, across it, longer courts, before the lot (with a court, without), wayside, two steps
  shrine(3, 7, 3, 4); shrine(8, 6, 3, 5); shrine(14, 5, 3, 6); shrine(20, 3, 4, 7); shrine(25, 6, 3, 4); shrine(30, 7, 3, 3); shrine(34, 8, 2, 4); shrine(36, 2, 2, 2); shrine(40, 5, 3, 7); shrine(44, 8, 2, 3);
  // off the middle (4 wide, 5 wide, 3 wide); a house before it and a path behind
  shrine(17, 20, 4, 5); shrine(22, 20, 5, 5); shrine(31, 20, 3, 5); put('townhouse', 37, 24, [0, 0, 3, 2, 1]); shrine(37, 19, 3, 5);
  // the islet, and before the pond
  shrine(6, 36, 3, 6); shrine(18, 35, 4, 5);
  // a sacred tree, and a grove
  const tree = (x: number, z: number, item: 'oak' | 'maple' = 'oak', h?: number) => { const r = objects.rec(item, x - HALF, z - HALF, 0, seed * 77 + n++); if (h) { r.h = h; r.s = 1.2; } objects.add(r); };
  shrine(3, 18, 3, 4); tree(8, 21, 'oak', 1.3);
  shrine(36, 34, 4, 6); for (const [x, z] of [[34.4, 35], [34.2, 38.5], [42, 35], [42.2, 38.4], [37, 32.2], [40, 32]]) tree(x, z, 'maple');
}
/**
 * Houses reading their surroundings (`?street[=<n>]`): a street of houses wall to wall along a stone path; houses
 * that a path comes up to at the front's left end, its right end, a side, the back, or all along; and neighbours
 * that only partly meet, or meet turned the other way; a house backing onto a pond, one with a garden at its side,
 * and houses with their backs to the island's edge; shapes: an L opening onto its inner corner, a T with an
 * entrance porch, courtyard houses, a row house, and four small houses put down over each other; on a terraced
 * slope, houses across one level step and across two, and a merged house stepping down it.
 */
function streetStudy(seed: number) {
  objects.clear(); world.restore(new World().snapshot());
  const ed = new Editor(world, objects), path = (x0: number, z0: number, x1: number, z1: number, stone = true) => {
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) ed.path(x, z, stone);
  };
  const rng = makeRng(seed);
  // the street: houses wall to wall, a stone path along their fronts
  path(2, 7, 45, 7);
  // a path up to: the front's left end, its right end, the right side, the left side, the back, all along the front
  path(3, 13, 3, 15, false); path(11, 13, 11, 15, false); path(18, 11, 18, 15, false); path(22, 12, 22, 15, false);
  path(30, 8, 30, 9, false); path(34, 13, 39, 13);
  // a pond behind one house (and a strip of bank behind another, with water past it); raked gravel by a third
  for (let z = 23; z <= 25; z++) for (let x = 2; x <= 8; x++) ed.water(x, z);
  for (let x = 11; x <= 13; x++) ed.water(x, 24);
  for (let z = 27; z <= 29; z++) for (let x = 20; x <= 22; x++) ed.gravel(x, z);
  path(3, 29, 3, 31, false);
  // a slope in terraces, one level step every two tiles, rising toward the back of the island
  const lv0 = world.level(2, 34);
  for (let z = 34; z <= 45; z++) for (let x = 2; x <= 20; x++) ed.setLevel(x, z, lv0 + Math.min(3, Math.floor((z - 34) / 2)));
  // Raised verandas: a lower garden behind the first house, and a garden along the second house's slope.
  for (let x = 3; x <= 5; x++) ed.gravel(x, 34);
  for (let z = 35; z <= 38; z++) ed.gravel(7, z);
  world.solveWater(); world.updatePlateau();
  let n = 0;
  const house = (tx: number, tz: number, w: number, h: number, rot = 0) => {
    // (tx, tz: the footprint's corner tile)
    const [dw, dd] = Objects.dims('townhouse', rot, { s: w }), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check('townhouse', x, z, rot, 0, { s: w }).ok) return;
    const rec = objects.rec('townhouse', x, z, rot, seed * 1000 + n++);
    rec.h = h; rec.s = w;
    objects.add(rec);
  };
  // a merged house: its blocks (i, j, w, d, storeys) as houses put down over each other would leave them
  const merged = (tx: number, tz: number, b: number[], rot = 0) => {
    const size = { b }, [dw, dd] = Objects.dims('townhouse', rot, size), [x, z] = [tx - HALF + dw / 2, tz - HALF + dd / 2];
    if (!objects.check('townhouse', x, z, rot, 0, size).ok) return;
    const rec = objects.rec('townhouse', x, z, rot, seed * 1000 + n++);
    rec.b = b;
    objects.add(rec);
  };
  for (let tx = 3; ;) {
    const w = 2 + Math.floor(rng() * 4);
    if (tx + w > 45) break;
    house(tx, 4, w, 1 + Math.floor(rng() * 3)); tx += w;
  }
  house(3, 10, 3, 2); house(9, 10, 3, 2); house(15, 10, 3, 2); house(23, 10, 3, 2); house(29, 10, 3, 2); house(35, 10, 4, 2);
  // neighbours: offset by a tile (partly meeting), and one turned across the other
  house(3, 19, 3, 2); house(6, 20, 3, 3); house(12, 19, 3, 2); house(15, 19, 3, 2, 1);
  // water and garden: a pond behind, water past a bank, raked gravel and a pine at the side
  house(3, 26, 4, 2); house(11, 26, 3, 1); house(17, 26, 3, 2);
  objects.add(objects.rec('pine', 21.5 - HALF, 30.5 - HALF, 0, seed));
  // the island's edge behind
  house(38, 0, 3, 1); house(42, 0, 3, 2);
  // shapes (the front is +z: j counts toward it): an L, a T with its porch, a courtyard house, a row house, four
  // small houses put down over each other (one house), a one-storey courtyard house
  merged(27, 16, [0, 2, 4, 3, 2, 3, 0, 2, 4, 1]);
  merged(34, 16, [0, 0, 5, 3, 2, 1, 2, 2, 2, 1]);
  merged(40, 16, [0, 0, 5, 5, 2]);
  merged(27, 23, [0, 0, 3, 2, 1, 3, 0, 3, 2, 1]);
  merged(35, 23, [0, 0, 2, 2, 2, 1, 0, 2, 2, 1, 0, 1, 2, 2, 1, 1, 1, 2, 2, 2]);
  merged(40, 23, [0, 0, 4, 4, 1]);
  // on the slope: across one step (a stone base under its low side), across two (on stilts, facing down the
  // slope), and a merged house stepping down it (each part on its own floor)
  merged(3, 35, [0, 0, 3, 3, 2]);
  merged(8, 35, [0, 0, 3, 4, 2], 2);
  merged(13, 35, [0, 0, 4, 2, 2, 0, 2, 2, 2, 1]);
}

fx.enabled = true;
terrain.onSettle = (tx, tz, dy, appeared) => fx.land(tx - HALF + 0.5, world.topY(tx, tz), tz - HALF + 0.5, dy, appeared);
terrain.onDrop = (_tx, _tz, patch, material) => fx.drop(patch, material);

Object.assign(window, { niwa: { sound, editLog, thenNow, lens, frame, fx, bridgeFx, renderer, post, rt, world, rig, scene, grass, terrain, objects, tools, history, water, features, ambient, life, windLeaves, reflectMap, clock, setSeason, refreshWorld, refreshEdits, snowMap, U, weather, TUNE, setWeather, shell, saveNow, step: (ms = 1000) => { for (let t = 0; t < ms; t += 16) frame(performance.now() + clockShift + t); } } });

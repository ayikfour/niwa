import * as THREE from 'three';
import type { Model, ThingVoice } from '../objects/build';
import { itemBlocks, ITEMS, type ItemId } from '../objects/catalog';
import { WHEEL_OFF, WHEEL_REACH } from '../objects/fieldModels';
import { makeRng, U } from '../render/shared';
import type { Season } from './seasons';
import type { Fx } from './fx';
import { DIRS, HALF, N, Surface, World } from './world';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROOM_DIRS, ROOM_MAX, siteKey, type Site } from '../objects/grown';
import { houseSiteKey, sideAxes, STILL, type Edge, type HouseSite, type SideSite, type WheelSpot } from '../objects/house/site';
import { HEAD_FAR, HEAD_MIN, WATER_RANGE, WHEEL } from '../objects/house/mill';
import { GATE_WIDTH, gateKey, isGateSite, type GateSite } from '../objects/torii';
import { BUSH_REACH, bushKey, isBushSite, MAX_NEAR, type BushSite } from '../objects/bush';
import { TREE_REACH, VILLAGE_REACH } from '../objects/house/shrine';
import type { MillWheelSpot } from '../objects/house/millMesh';
import { bounds, grid, partition, sideCells } from '../objects/house/blocks';
import { houseMassing } from '../objects/house/massing';
import { STOREY_UP } from '../objects/house/town';
import { TUNE } from '../tune';
import { BridgeKind, bridgeKind, bridgeLanding } from './bridges';
import type { Thing } from '../sound/land';
import { harvested, paddyPlan, type PaddyPlan } from './paddy';
import type { Dir } from '../objects/house/plan';
import { Batch, MERGED_LAYER } from './batch';

/** A site's key, whichever kind it is (a tree's or a house's). */
export const keyOf = (s: Site | HouseSite[] | GateSite | BushSite | undefined) => (Array.isArray(s) ? s.map(houseSiteKey).join('/') : isGateSite(s) ? gateKey(s) : isBushSite(s) ? bushKey(s) : siteKey(s));
/** Gates let paths and water pass under them. */
const isGate = (r: Pick<Rec, 'item'> | undefined) => !!r && !!ITEMS[r.item].gate;

/** One placed object. Everything needed to rebuild it exactly (the seed picks its variant). */
/**
 * `h` and `s`: a grown tree's height and spread as the player set them (multiples of its own; absent: as it grows),
 * or a house's storeys and frontage in tiles (absent: its defaults). `b`: a house's blocks (house/blocks.ts), which
 * take the place of `h` and `s` once it has been resized or merged.
 */
export interface Rec { id: number; item: ItemId; x: number; z: number; rot: number; seed: number; h?: number; s?: number; b?: number[] }
/** What sizes a grid item whose footprint the player sets (a house: its storeys, frontage, or blocks; see house/blocks.ts). */
export type Size = Pick<Rec, 'h' | 's' | 'b'>;
export interface Check { ok: boolean; clears: Rec[] }

const tmpV = new THREE.Vector3();
/** Free-standing things tall grass and flowers grow among (themselves grass, or on the water). */
const GROWS_AMONG = new Set<ItemId>(['tallGrass', 'reeds', 'lotus', 'floatLantern']);
/** The ring a tree keeps clear round its trunk, and the least any other thing keeps (world units). */
const TRUNK_CLEAR = 0.24, MIN_CLEAR = 0.22;
/** Night pools (world units): a lit window's, a doorway's spill (a lamp's is its own: ItemDef.light); windows closer than WINDOW_MERGE share one. */
const WINDOW_R = 2.8, DOOR_R = 3, WINDOW_MERGE = 1.3;
/** How far an open flame's pool breathes in and out, as a share of its reach. */
const FLAME_FLICKER = 0.035;
/** Rain heavy enough to put open fires out, and how little must be left before they're lit again (Weather.rain). */
const DOUSE_RAIN = 0.35, DRY_RAIN = 0.1;
/** Seconds a fire takes to die; then, after the rain, its wait (each its own) and the catching again. */
const DOUSE_S = 2.5, RELIGHT_WAIT = 2, RELIGHT_SPREAD = 4, RELIGHT_S = 3;
/** Seconds the steam takes to clear off a doused fire, and a signal fire's smoke to rise away. */
const STEAM_S = 3, SMOKE_S = 8;
/** Most a building's footprint may rise and fall (world units) and still count as flat. */
const FLAT_ENOUGH = 0.12;
/** Most a house's ground may fall from its highest to its lowest (two level steps, and a little slope). */
const HOUSE_SPAN = 1.65;
/** How far round it (tiles) a kura counts the rice fields it stores the harvest of. */
const KURA_FIELDS = 6;

// ---------- soft occlusion blobs on the ground ----------
// Multiplied over whatever is already drawn; overlapping blobs compound, so woods get a darker floor.
// Each is a grid draped over the terrain, so it never hangs out past a ledge.
const BLOB_MAT = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color('#4f5d74') }, uContactShadow: U.uContactShadow },
  vertexShader: 'attribute float aStr; attribute vec2 aOff; varying vec2 vOff; varying float vS; void main(){ vOff = aOff; vS = aStr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 uColor; uniform float uContactShadow; varying vec2 vOff; varying float vS;
    void main(){ float r = length(vOff); float a = clamp(vS * uContactShadow * (1.0 - smoothstep(0.15, 1.0, r)), 0.0, 1.0);
      if (a < 0.003) discard;
      gl_FragColor = vec4(mix(vec3(1.0), uColor, a), 1.0); }`,
  transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
  userData: { batch: true }, // (world-draped where it lies: blobs merge like any mesh, see world/batch.ts)
  // a constant pull toward the camera, not one scaled by the slope: ground seen at a glancing angle has a steep
  // depth slope, and that offset drew the blob from behind a trunk over the trunk's foot
  polygonOffset: true, polygonOffsetFactor: 0, polygonOffsetUnits: -4,
});
/** Blobs per item: [radius x, radius z, strength]. A tight contact shadow plus, for trees, a wide soft canopy one. */
function blobsFor(r: Pick<Rec, 'item' | 's' | 'h' | 'b'>): [number, number, number][] {
  const item = r.item;
  if (item.startsWith('shrine')) return [[2.35, 2.15, 0.32]];
  if (item.startsWith('house')) return [[2.0, 1.8, 0.32]];
  if (item.startsWith('home') || item === 'minka' || item === 'townhouse' || item === 'kura' || item === 'mill' || item === 'jinja') { const [w, d] = Objects.dims(item, 0, r); return [[w / 2 + 0.1, d / 2 + 0.1, 0.32]]; }
  switch (item) {
    case 'oak': return [[0.75, 0.75, 0.55], [2.0, 2.0, 0.3]];
    case 'pine': return [[0.68, 0.68, 0.5], [1.55, 1.55, 0.28]];
    case 'maple': return [[0.72, 0.72, 0.5], [1.9, 1.9, 0.28]];
    case 'bamboo': return [[0.52, 0.52, 0.34]];
    case 'bush': return [[0.65, 0.65, 0.45]];
    case 'rock': return [[0.5, 0.5, 0.4]];
    case 'plum': return [[0.58, 0.58, 0.4], [1.45, 1.45, 0.24]];
    case 'ginkgo': return [[0.6, 0.6, 0.43], [1.6, 1.6, 0.26]];
    case 'cedar': return [[0.55, 0.55, 0.43], [1.1, 1.1, 0.22]];
    case 'camellia': case 'hydrangea': return [[0.62, 0.62, 0.36]];
    case 'chrysanthemum': return [[0.4, 0.4, 0.25]];
    case 'reeds': return [[0.38, 0.38, 0.18]];
    case 'sasa': return [[0.48, 0.48, 0.2]];
    case 'cottage': return [[1.9, 1.7, 0.32]];
    case 'barn': return [[1.6, 2.2, 0.32]];
    case 'well': return [[0.6, 0.6, 0.38]];
    case 'torii': return [[1.1, 0.5, 0.24]];
    case 'toriiGate': return [[Objects.dims(item, 0, r)[0] / 2 + 0.25, 0.35, 0.2]];
    case 'gardenGate': return [[1.55, 0.55, 0.23]];
    case 'wisteriaArbor': return [[1.55, 1.05, 0.24]];
    case 'teaStall': return [[1.4, 1.05, 0.28]];
    case 'fieldShelter': return [[1.35, 1.05, 0.27]];
    case 'riceRack': return [[1.5, 0.55, 0.2]];
    case 'pondLanding': return [[1.1, 1.15, 0.23]];
    case 'lantern': return [[0.16, 0.16, 0.35]];
    case 'andon': return [[0.13, 0.13, 0.28]];
    case 'kagaribi': return [[0.2, 0.2, 0.25]];
    case 'chochin': return [[0.17, 0.17, 0.28]];
    case 'taimatsu': return [[0.15, 0.15, 0.28]];
    case 'tsujiAndon': return [[0.2, 0.2, 0.28]];
    case 'takibi': return [[0.36, 0.36, 0.22]];
    case 'akiba': return [[0.57, 0.53, 0.3]];
    case 'joyato': return [[0.55, 0.55, 0.3]];
    case 'noroshi': return [[0.58, 0.58, 0.3]];
    case 'tsukubai': return [[0.45, 0.45, 0.24]];
    case 'shishiOdoshi': return [[0.5, 0.5, 0.22]];
    case 'scarecrow': return [[0.3, 0.3, 0.2]];
    case 'irrigationWheel': return [[0.3, 0.5, 0.2]];
    default: return [];
  }
}
const BLOB_STEP = 0.25; // grid spacing (world units) of the draped blob mesh
/** Widest blob (oak canopy) plus a building's half-size: how far an object's draped parts reach. */
const BLOB_REACH = 3.2;

/** Blob geometry for a record, draped over the land, in coordinates relative to the record's (x, z). */
function blobGeo(rec: Rec, world: World) {
  const list = blobsFor(rec);
  if (!list.length) return null;
  const swap = ITEMS[rec.item].rotates && rec.rot % 2 === 1;
  const parts = list.map(([rx0, rz0, str]) => {
    const [rx, rz] = swap ? [rz0, rx0] : [rx0, rz0], ex = rx, ez = rz;
    const g = new THREE.PlaneGeometry(ex * 2, ez * 2, Math.ceil(ex * 2 / BLOB_STEP), Math.ceil(ez * 2 / BLOB_STEP)).rotateX(-Math.PI / 2);
    const p = g.attributes.position, off: number[] = [], st: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const ox = p.getX(i), oz = p.getZ(i), [tx, tz] = world.tileAt(rec.x + ox, rec.z + oz), inside = world.hasLand(tx, tz);
      p.setY(i, inside ? world.groundAt(rec.x + ox, rec.z + oz) + 0.012 : 0);
      off.push(ox / rx, oz / rz); st.push(inside ? str : 0);
    }
    g.setAttribute('aOff', new THREE.Float32BufferAttribute(off, 2));
    g.setAttribute('aStr', new THREE.Float32BufferAttribute(st, 1));
    g.deleteAttribute('uv'); g.deleteAttribute('normal');
    return g;
  });
  return parts.length === 1 ? parts[0] : mergeGeometries(parts)!;
}
function makeBlobs(rec: Rec, world: World) {
  const g = blobGeo(rec, world);
  if (!g) return null;
  const m = new THREE.Mesh(g, BLOB_MAT);
  m.raycast = () => {}; m.renderOrder = 1; m.frustumCulled = false;
  return m;
}

interface Live {
  rec: Rec; model: Model; holder: THREE.Group; body: THREE.Group; blobs: THREE.Mesh | null; site?: string;
  /** An open fire's state (see Objects.tend): how well it burns, seconds yet to wait before it's lit again, the steam as it goes out, and how long its smoke still hangs. */
  burn: number; wait: number; steam: number; smoke: number;
}

export const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/** Whether a model has moving parts of its own (a fire, a wheel, a lantern afloat): it's never merged. */
const moving = new WeakMap<Model, boolean>();
function moves(m: Model) {
  let v = moving.get(m);
  if (v === undefined) { const u = m.root.userData; moving.set(m, v = !!(m.animate || u.fitFlow || u.fitWater || u.millWheels)); }
  return v;
}

/** Everything the player has placed on the island, plus the rules for where things may go. */
export class Objects {
  readonly group = new THREE.Group();
  private live = new Map<number, Live>();
  /** Trees that grow to suit their place, waiting to see whether their place changed (regrown a few per frame). */
  private regrow = new Set<number>();
  /** Objects set aside with their models (an island held aside), by id: adding one again brings it back as it was. */
  private shelf = new Map<number, Live>();
  /** Many look again at their place at once: take it a few ms a frame until they're done (not all in one). */
  easy = false;
  private hidden = new Set<number>();
  /** Tile → id of the grid object standing on it (0 = free). */
  private occ = new Int32Array(N * N);
  private nextId = 1;
  /** Called when a grid object (building) appears or disappears, so grass tufts can be rebuilt. */
  onGridChange?: () => void;
  /** Called when a free-standing object that tall grass and flowers part around appears or disappears (its foot: see footOf). */
  onStand?: (x: number, z: number, r: number) => void;
  /** Edit effects (arrivals settle, departures fold into dust); thumbnails and studies go without. */
  fx?: Fx;
  /** Shared with the island's ecology; thumbnails and standalone model studies may omit it. */
  environmentAt?: (x: number, z: number) => { moisture: number; shade: number };

  /** Objects at rest drawn merged, area by area (world/batch.ts). */
  readonly batch = new Batch();

  constructor(private world: World, private season: Season) { this.group.add(this.batch.group); }

  /** What of an object can be merged. */
  private batchable(l: Live) { return { id: l.rec.id, x: l.rec.x, z: l.rec.z, parts: [l.model.root, l.blobs] }; }
  /**
   * Whether an object is at rest, as drawn: shown, on still ground, with no edit effect playing on it and no moving
   * parts of its own (a fire, a wheel, a lantern afloat).
   */
  private atRest(l: Live) {
    const { holder: h, body: b } = l;
    return h.visible && h.position.y === 0 && b.position.x === 0 && b.position.y === 0 && b.position.z === 0 && b.scale.x === 1 && b.scale.y === 1 && b.scale.z === 1 && b.quaternion.w === 1
      && !moves(l.model) && !this.fx?.busy(l.rec.id);
  }
  /** Merge what's at rest and take apart what isn't (`now`: seconds): call just before the island is drawn. */
  syncBatch(now = performance.now() / 1000) {
    for (const l of this.live.values()) {
      if (this.atRest(l)) { if (this.batch.wants(l.rec.id)) this.batch.rest(this.batchable(l), now); }
      else this.batch.release(l.rec.id);
    }
    this.batch.flush(now);
  }

  get records() { return [...this.live.values()].map((l) => l.rec); }
  /** Each placed object's record and model (for the reflections). */
  models() { return [...this.live.values()].map((l) => ({ rec: l.rec, root: l.model.root, crown: l.model.crown })); }
  /** Counts trees regrown to suit their place (what's built from the models, like the reflections, looks again). */
  grown = 0;
  /** How hard it's raining (0..1), as last told. */
  private rain = 0;
  /** How a fire put down now would burn: out, in the rain. */
  get kindled() { return this.rain > DOUSE_RAIN ? 0 : 1; }
  /** A lit fire's put out by the rain. */
  onDouse?: (rec: Rec) => void;
  /** How far open fires have caught with the dusk (0 by day; see lampModels.ts). */
  private get lit() { return THREE.MathUtils.smoothstep(U.uNight.value, 0.2, 0.75); }
  /** An open fire goes out in heavy rain, steaming, and catches again a little after it stops. */
  private tend(l: Live, dt: number) {
    const wet = this.rain > DOUSE_RAIN;
    // (by day it isn't lit: nothing to hear go out)
    if (wet && l.burn > 0.9 && !l.wait && this.lit > 0.3 && l.holder.visible) this.onDouse?.(l.rec);
    l.steam = wet && l.burn > 0 ? 1 : Math.max(0, l.steam - dt / STEAM_S);
    if (wet) {
      l.burn = Math.max(0, l.burn - dt / DOUSE_S);
      l.wait = RELIGHT_WAIT + (l.rec.seed % 101) / 101 * RELIGHT_SPREAD;
    } else if (this.rain < DRY_RAIN) {
      if (l.wait > 0) l.wait -= dt;
      else l.burn = Math.min(1, l.burn + dt / RELIGHT_S);
    }
    l.smoke = l.burn > 0 ? SMOKE_S : Math.max(0, l.smoke - dt);
  }
  /** Tell something afloat which way the water runs where it is, in its own frame (see floatLanterns). */
  private ride(root: THREE.Object3D, rec: Pick<Rec, 'x' | 'z'>) {
    const fit = root.userData.fitFlow as ((x: number, z: number) => void) | undefined;
    if (!fit) return;
    const [vx, vz] = this.world.flowAt(rec.x, rec.z), a = root.rotation.y;
    fit(vx * Math.cos(a) - vz * Math.sin(a), vx * Math.sin(a) + vz * Math.cos(a));
  }
  /** Tell a mill's wheels how their water runs now; whether it stands where they were built for. */
  private turn(rec: Pick<Rec, 'x' | 'z'>, model: { root: THREE.Object3D }) {
    for (const p of this.millWheels(rec, model)) { const [vx, vz] = this.world.flowAt(p.x, p.z); p.spot.set(vx * p.ax + vz * p.az); }
  }
  private millLook = 0;
  /** Run the moving parts of the objects that have them (t: seconds), after `dt` seconds of this much rain. */
  update(t: number, dt = 0, rain = 0) {
    this.rain = rain;
    const look = Math.abs(t - this.millLook) > 1;
    if (look) this.millLook = t;
    for (const l of this.live.values()) {
      if (l.rec.item === 'mill') this.turn(l.rec, l.model);
      // (a mill's water may change from far upstream, a shrine's tree may grow: each looks again about once a second)
      if (look && (l.rec.item === 'mill' || l.rec.item === 'jinja')) this.regrow.add(l.rec.id);
      if (ITEMS[l.rec.item].light?.flame) this.tend(l, Math.max(0, dt)); // (never backward: burn stays within 0..1)
      // (the water's course may change anywhere upstream: asked every frame, there are few)
      this.ride(l.model.root, l.rec);
      if (l.model.animate && l.holder.visible) l.model.animate(t, l.burn);
    }
    // a few a frame after an edit (no hitch); all at once when many wait (an island loading: no visible regrowth)
    let budget = this.regrow.size > 6 ? Infinity : 3;
    const began = performance.now();
    if (!this.regrow.size) this.easy = false;
    for (const id of this.regrow) {
      this.regrow.delete(id);
      const l = this.live.get(id);
      if (!l) continue;
      const site = this.siteOf(l.rec), key = keyOf(site);
      if (key === l.site) continue;
      this.swapModel(l, this.build(l.rec, site), key);
      if (--budget <= 0 || (this.easy && performance.now() - began > 5)) break;
    }
  }
  private swapModel(l: Live, model: Model, key?: string) {
    this.batch.release(l.rec.id);
    l.body.remove(l.model.root);
    l.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    l.model = model; l.site = key;
    l.body.add(model.root);
    this.grown++;
  }
  /** Trees near (x, z) that grow to suit their place look again at it (something was put down, taken away or the land changed). */
  /** A small garden thing came or went near (x, z): only the houses look again (trees don't mind a shrub). */
  private touchHouses(x: number, z: number) {
    for (const [id, l] of this.live) if (ITEMS[l.rec.item].sized && Math.abs(l.rec.x - x) <= 6 && Math.abs(l.rec.z - z) <= 6) this.regrow.add(id);
  }
  /** A torii came or went: every gate looks again (a row keeps one style from end to end, however long). */
  private touchGates() { for (const [id, l] of this.live) if (l.rec.item === 'toriiGate') this.regrow.add(id); }
  private touch(x: number, z: number, reach: number, except = 0) {
    for (const [id, l] of this.live) {
      if (id === except || !ITEMS[l.rec.item].adapts) continue;
      // (a big house is reached across its own size too)
      const r = reach + (ITEMS[l.rec.item].sized ? Math.max(...Objects.dims(l.rec.item, 0, l.rec)) / 2 : 0);
      if (Math.abs(l.rec.x - x) <= r && Math.abs(l.rec.z - z) <= r) this.regrow.add(id);
    }
  }

  /**
   * What a tree at the record's spot knows of its place: the slope, how far its crown can reach each way before
   * it meets another crown or a building, the nearest water and the island's rim.
   */
  siteFor(rec: Pick<Rec, 'id' | 'x' | 'z'>): Site {
    const W = this.world, { x, z } = rec, e = 0.3;
    const downhill: [number, number] = [(W.groundAt(x - e, z) - W.groundAt(x + e, z)) / (2 * e), (W.groundAt(x, z - e) - W.groundAt(x, z + e)) / (2 * e)];
    const room = new Array<number>(ROOM_DIRS).fill(ROOM_MAX);
    let stand = 0;
    for (const { rec: o } of this.live.values()) {
      if (o.id === rec.id) continue;
      const def = ITEMS[o.item], dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz);
      if (d > ROOM_MAX + 2.5 || d < 1e-3) continue;
      if (def.canopy) stand += Math.max(0, 1 - Math.max(0, d - 1.5) / 3); // a tree within 1.5 counts fully, none past 4.5
      // another crown: they meet about halfway (a bigger one gets more of the gap); a building: its walls
      let gap: number, wide: number;
      // (a crown the player spread wider claims more of the gap)
      if (def.canopy) { const c = def.canopy * (o.s ?? 1); gap = d * 0.62 * (1.3 / (1.3 + (c - 1.3))); wide = c; }
      else if (def.grid && !def.light) { const [w, dd] = Objects.dims(o.item, o.rot, o); wide = Math.hypot(w, dd) / 2; gap = Math.max(0.2, d - wide * 0.85); }
      else continue;
      const half = Math.atan2(wide, d) + 0.25, a0 = Math.atan2(dz, dx);
      for (let k = 0; k < ROOM_DIRS; k++) {
        let da = Math.abs(k / ROOM_DIRS * Math.PI * 2 - a0) % (Math.PI * 2);
        if (da > Math.PI) da = Math.PI * 2 - da;
        if (da > half) continue;
        room[k] = Math.min(room[k], gap / Math.max(0.35, Math.cos(da)));
      }
    }
    // nearest water and the nearest edge of the land, looking out in rings
    let water: Site['water'] = null, rim: Site['rim'] = null;
    for (let r = 0.4; r <= 3 && (!water || !rim); r += 0.2) for (let k = 0; k < ROOM_DIRS; k++) {
      const a = k / ROOM_DIRS * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), px = x + c * r, pz = z + s * r, [tx, tz] = W.tileAt(px, pz);
      if (!water && W.wetAt(px, pz) > 0.5 && W.hasLand(tx, tz)) water = [c, s, r];
      if (!rim && !W.hasLand(tx, tz)) rim = [c, s, r];
    }
    return { downhill, room, water, rim, stand };
  }
  /** What an object that suits its place knows of it: a house its parts' sides, a tree its room and slope. */
  siteOf(rec: Pick<Rec, 'id' | 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b' | 'seed'>): Site | HouseSite[] | GateSite | BushSite {
    return rec.item === 'toriiGate' ? this.gateSiteFor(rec) : rec.item === 'bush' ? this.bushSiteFor(rec) : ITEMS[rec.item].sized ? this.houseSitesFor(rec) : this.siteFor(rec);
  }
  /** What a bush knows of its place: the nearest bushes close enough to grow into. */
  bushSiteFor(rec: Pick<Rec, 'id' | 'x' | 'z'>): BushSite {
    const near: (BushSite['near'][number] & { d: number })[] = [];
    for (const { rec: o } of this.live.values()) {
      if (o.id === rec.id || o.item !== 'bush') continue;
      const x = o.x - rec.x, z = o.z - rec.z, d = Math.hypot(x, z);
      if (d <= BUSH_REACH) near.push({ x, z, seed: o.seed, s: o.s ?? 1, h: o.h ?? 1, d });
    }
    near.sort((a, b) => a.d - b.d);
    return { bush: true, near: near.slice(0, MAX_NEAR).map(({ d: _, ...n }) => n) };
  }
  /** A bush came, went or changed near (x, z): the bushes around it grow into it again (or out of it). */
  private touchBushes(x: number, z: number, except = 0) {
    for (const [id, l] of this.live) if (id !== except && l.rec.item === 'bush' && Math.abs(l.rec.x - x) <= BUSH_REACH && Math.abs(l.rec.z - z) <= BUSH_REACH) this.regrow.add(id);
  }

  /** The gate (turned the same way) on a tile. */
  private gateAt(tx: number, tz: number, rot: number) {
    const r = this.world.inBounds(tx, tz) ? this.at(tx, tz) : undefined;
    return r?.item === 'toriiGate' && r.rot % 2 === rot % 2 ? r : undefined;
  }
  /** What a torii knows of its place: those right before and behind it make a row, all of it in its eldest's style. */
  gateSiteFor(rec: Pick<Rec, 'id' | 'item' | 'x' | 'z' | 'rot' | 'seed' | 'b'>): GateSite {
    const W = this.world, { out } = sideAxes(rec.rot, 0), tiles = (r: Pick<Rec, 'item' | 'x' | 'z' | 'rot' | 'b'>) => Objects.footprint(r.item, r.x, r.z, r.rot, r);
    const next = (r: Pick<Rec, 'item' | 'x' | 'z' | 'rot' | 'b'>, s: number) => { for (const [x, z] of tiles(r)) { const n = this.gateAt(x + out[0] * s, z + out[1] * s, rec.rot); if (n) return n; } return undefined; };
    let style = rec.seed, eldest = rec.id, row = false;
    for (const s of [-1, 1]) for (let r = next(rec, s), k = 0; r && k < 100; r = next(r, s), k++) { row = true; if (r.id < eldest) { eldest = r.id; style = r.seed; } }
    return { gate: true, row, style, water: tiles(rec).some(([x, z]) => W.inBounds(x, z) && W.isWater(x, z)) };
  }
  /** Where a torii goes with the cursor on a tile: across the path there and as wide as it is (else one tile, turned `rot`). */
  gateSpot(tx: number, tz: number, rot: number): { x: number; z: number; rot: number; b?: number[] } {
    const W = this.world, at = this.gateFacing(tx, tz), lv = W.inBounds(tx, tz) ? W.level(tx, tz) : 0, one = { x: tx - HALF + 0.5, z: tz - HALF + 0.5, rot: at ?? rot };
    if (at === null) return one;
    const { along: [ax, az] } = sideAxes(at, 0), path = (k: number) => { const x = tx + ax * k, z = tz + az * k; return W.inBounds(x, z) && W.isPath(x, z) && W.level(x, z) === lv; };
    let a = 0, b = 0;
    while (path(-a - 1)) a++;
    while (path(b + 1)) b++;
    const w = a + b + 1;
    return w === 1 || w > GATE_WIDTH[1] ? one : { x: one.x + ax * (b - a) / 2, z: one.z + az * (b - a) / 2, rot: at, b: [0, 0, w, 1, 1] };
  }
  /**
   * The turn a torii takes on a path: across the way it runs (its longer stretch); on no path, or where it can't
   * tell, null.
   */
  gateFacing(tx: number, tz: number): number | null {
    const W = this.world, path = (x: number, z: number) => W.inBounds(x, z) && W.isPath(x, z);
    if (!path(tx, tz)) return null;
    const run = (dx: number, dz: number) => { let n = 0; for (const s of [-1, 1]) for (let k = 1; k <= 8 && path(tx + dx * k * s, tz + dz * k * s); k++) n++; return n; };
    const x = run(1, 0), z = run(0, 1);
    return x === z ? null : x > z ? 1 : 0;
  }

  /**
   * What lies past each tile along each side of each part of a house (its blocks' union cut into rectangles, see
   * house/blocks.ts; in that order): the world outside, a party wall, or another part of the same house (`join`
   * where that part outranks this one, `wing` marks where this one outranks it).
   */
  houseSitesFor(rec: Pick<Rec, 'id' | 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b'> & { seed?: number }): HouseSite[] {
    // (a townhouse's lot takes a seeded shape; a kura is its one block)
    const W = this.world, bs = itemBlocks(rec.item, rec), town = rec.item === 'townhouse';
    const shape = town ? houseMassing(bs, rec.seed) : { kind: 'legacy' as const, hand: 1 as const, parts: partition(bs) }, { parts } = shape;
    const g = grid(parts.filter((p) => !p.court)), { W: w, D: d } = bounds(bs);
    const fp = Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec), houseBase = Objects.houseGround(W, fp).base;
    const { along, out: fwd } = sideAxes(rec.rot, 0);
    // the world tile of a local tile (also outside the union)
    const world = (i: number, j: number): [number, number] => {
      const lx = -w / 2 + i + 0.5, lz = -d / 2 + j + 0.5;
      return [Math.floor(rec.x + along[0] * lx + fwd[0] * lz + HALF), Math.floor(rec.z + along[1] * lx + fwd[1] * lz + HALF)];
    };
    const partAt = new Int16Array(w * d).fill(-1);
    parts.forEach((p, k) => { for (let j = p.j; j < p.j + p.d; j++) for (let i = p.i; i < p.i + p.w; i++) partAt[j * w + i] = k; });
    // garden things close by: trees (whose crowns keep them a tile or so off a building), shrubs, rocks, lanterns…
    const reach = Math.max(w, d) / 2 + 3.5, garden = this.records.filter((o) => {
      const def = ITEMS[o.item];
      return !def.grid && (def.category === 'Nature' || def.category === 'Decor') && o.item !== 'tallGrass' && o.item !== 'moss'
        && Math.abs(o.x - rec.x) < reach && Math.abs(o.z - rec.z) < reach;
    });
    const gardenAt = (px: number, pz: number) => garden.some((o) => Math.hypot(o.x - px, o.z - pz) < (ITEMS[o.item].canopy ? 2 : 1.1));
    const edgeAt = (tx: number, tz: number, out: readonly [number, number], id: number, lv: number): Edge => {
      if (!W.hasLand(tx, tz)) return 'rim';
      if (id) return this.live.get(id)!.rec.item === rec.item ? 'house' : 'building';
      if (W.isPath(tx, tz)) return 'path';
      if (W.isWater(tx, tz)) return 'water';
      if (W.isGravel(tx, tz) || gardenAt(tx - HALF + 0.5, tz - HALF + 0.5)) return 'garden';
      // a strip of bank, with water or raked gravel just past it
      const fx = tx + out[0], fz = tz + out[1];
      if (W.hasLand(fx, fz) && W.level(fx, fz) === lv && W.isWater(fx, fz)) return 'water';
      if (W.hasLand(fx, fz) && W.isGravel(fx, fz)) return 'garden';
      return 'open';
    };
    // (a side's tile is on the level of the house's tile just inside it)
    const inward = [[0, -1], [-1, 0], [0, 1], [1, 0]];
    const levelAt = (i: number, j: number) => { const [tx, tz] = world(i, j); return W.inBounds(tx, tz) ? W.level(tx, tz) : 0; };
    const sites = parts.map((p): HouseSite => {
      // the ground under the part: its floor where the house's ground puts it, each tile's drop below that floor
      const ground = Array.from({ length: p.w * p.d }, (_, k) => { const [tx, tz] = world(p.i + (k % p.w), p.j + Math.floor(k / p.w)); return W.inBounds(tx, tz) ? Objects.groundOf(W, tx, tz) : houseBase; });
      // one floor for the whole house (its roofs meet true); a part whose ground lies a full storey or more below
      // it grows a storey downward instead of standing on a tall base (its roof stays level with the rest)
      const rise = STOREY_UP * TUNE.buildings.houseScale, least = Math.min(...ground.map((g) => houseBase - g));
      const extra = town && !p.court && p.h < 3 && least >= rise - 0.05 ? 1 : 0;
      const floorBase = houseBase - extra * rise;
      return {
      fitted: shape.kind === 'notched' && parts.length > 1 || undefined,
      base: -extra * rise, extra,
      under: ground.map((g) => Math.max(0, floorBase - g)),
      environment: this.environmentAt ? ground.map((_, k) => {
        const [tx, tz] = world(p.i + k % p.w, p.j + Math.floor(k / p.w));
        const e = this.environmentAt!(tx - HALF + 0.5, tz - HALF + 0.5);
        return { moisture: Math.round(e.moisture * 10) / 10, shade: Math.round(e.shade * 10) / 10 };
      }) : undefined,
      sides: ([0, 1, 2, 3] as Dir[]).map((side): SideSite => {
        // the local tiles just past this side of the part, left to right seen from outside
        const cells = sideCells(p, side);
        const out = sideAxes(rec.rot, side).out, ids: number[] = [], inner: number[] = [];
        const tiles = cells.map(([i, j]): Edge => {
          // (the house's own court: the garden its rooms look onto)
          if (i >= 0 && j >= 0 && i < w && j < d && parts[partAt[j * w + i]]?.court) { ids.push(0); inner.push(-1); return 'garden'; }
          if (g.at(i, j)) { ids.push(0); inner.push(partAt[j * w + i]); return 'house'; }
          inner.push(-1);
          const [tx, tz] = world(i, j), lv = levelAt(i + inward[side][0], j + inward[side][1]);
          const o = W.inBounds(tx, tz) && W.hasLand(tx, tz) ? this.occ[W.idx(tx, tz)] : 0;
          const id = o && o !== rec.id && !isGate(this.live.get(o)?.rec) && !this.isLampTile(o) ? o : 0;
          ids.push(W.level(tx, tz) === lv ? id : 0);
          return edgeAt(tx, tz, out, id, lv);
        });
        const site: SideSite = { tiles, party: inner.every((k) => k < 0) && this.isParty(rec, side, ids) };
        site.terrain = cells.map(([i, j]) => {
          const [tx, tz] = world(i, j), land = W.hasLand(tx, tz);
          const id = W.inBounds(tx, tz) ? this.occ[W.idx(tx, tz)] : 0;
          return { height: land ? W.groundAt(tx - HALF + 0.5, tz - HALF + 0.5) - floorBase : 0,
            clear: land && !g.at(i, j) && !W.isWater(tx, tz) && !W.hasFence(tx, tz) && (!id || id === rec.id || isGate(this.live.get(id)?.rec)),
            stone: W.surface(tx, tz) === Surface.Stone,
            ...(rec.item === 'jinja' && land && W.isWater(tx, tz) && Number.isFinite(W.waterAt(tx - HALF + 0.5, tz - HALF + 0.5)) ? { water: W.waterAt(tx - HALF + 0.5, tz - HALF + 0.5) - floorBase } : {}) };
        });
        // (a kura: whether another building stands a tile further out, sharing the ground between them)
        if (!town) site.crowded = cells.map(([i, j]) => {
          const [tx, tz] = world(i, j), fx = tx + out[0], fz = tz + out[1];
          const id = W.inBounds(fx, fz) ? this.occ[W.idx(fx, fz)] : 0;
          return !!id && id !== rec.id && !!ITEMS[this.live.get(id)?.rec.item ?? 'oak'].grid && !this.isLampTile(id);
        });
        // against another part of this house: built in under it when it outranks this one, else marking where it stands
        if (inner.some((k) => k >= 0 && parts[k].rank < p.rank)) site.join = 'wing';
        else if (inner.some((k) => k >= 0)) site.wing = inner.map((k) => (k >= 0 ? parts[k].h : 0));
        return site;
      }) as HouseSite['sides'],
      };
    });
    // a kura knows the rice fields round it: what it stores in autumn
    // (and a mill the ones it mills, and where its wheel can stand)
    // (and a shrine, whose fields they are it looks after)
    if (rec.item === 'kura' || rec.item === 'mill' || rec.item === 'jinja') sites[0].paddy = this.paddyNear(rec.x, rec.z);
    if (rec.item === 'jinja') {
      const [dw, dd] = Objects.dims(rec.item, rec.rot, rec);
      const gap = (r: Pick<Rec, 'x' | 'z'>, o: Pick<Rec, 'x' | 'z'>, w2: number, d2: number) => Math.hypot(Math.max(0, Math.abs(o.x - r.x) - w2 / 2), Math.max(0, Math.abs(o.z - r.z) - d2 / 2));
      const near = this.records.filter((o) => ITEMS[o.item].canopy && gap(rec, o, dw, dd) <= TREE_REACH);
      sites[0].trees = near.length;
      // its village: the homes round it
      sites[0].houses = this.records.filter((o) => ITEMS[o.item].category === 'House' && Math.abs(o.x - rec.x) <= VILLAGE_REACH && Math.abs(o.z - rec.z) <= VILLAGE_REACH).length;
      // its sacred tree: the stoutest close by, unless another shrine stands closer to it
      const others = this.records.filter((o) => o.item === 'jinja' && o.id !== rec.id);
      let best: HouseSite['tree'];
      for (const o of near) {
        const t = this.live.get(o.id)?.model.trunk, g = gap(rec, o, dw, dd);
        if (!t || t.r < 0.08 || (best && t.r <= best.r) || others.some((s) => { const [w2, d2] = Objects.dims(s.item, s.rot, s), k = gap(s, o, w2, d2); return k < g || (k === g && s.id < rec.id); })) continue;
        const x = o.x + t.x - rec.x, z = o.z + t.z - rec.z;
        best = { x: x * along[0] + z * along[1], z: x * fwd[0] + z * fwd[1], y: W.groundAt(o.x, o.z) + t.y - houseBase, r: t.r };
      }
      sites[0].tree = best;
    }
    if (rec.item === 'mill') for (const d of [0, 1, 2, 3] as Dir[]) sites[0].sides[d].wheels = this.wheelSpots(rec, d, houseBase);
    return sites;
  }

  /**
   * Where a mill's wheel can stand along side `d` of its lot: a wheel's reach of open, level water just off the bank
   * (its surface within WATER_RANGE of the floor base), clear of bridges and of other wheels. With each, the higher
   * water just upstream of it, if there is any (a fall it can be fed from).
   */
  private wheelSpots(rec: Pick<Rec, 'id' | 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b'>, d: Dir, base: number): WheelSpot[] {
    const W = this.world, [w, dd] = Objects.dims(rec.item, 0, rec), n = d % 2 ? dd : w, half = (d % 2 ? w : dd) / 2;
    const { along, out } = sideAxes(rec.rot, d), others = this.wheelsNear(rec.x, rec.z, 8, rec.id), spots: WheelSpot[] = [];
    const at = (t: number): [number, number] => [rec.x + out[0] * (half + WHEEL.out) + along[0] * t, rec.z + out[1] * (half + WHEEL.out) + along[1] * t];
    const wet = (t: number) => {
      const [px, pz] = at(t), [tx, tz] = W.tileAt(px, pz);
      return W.inBounds(tx, tz) && W.isWater(tx, tz) && !W.bridge[W.idx(tx, tz)] ? W.waterAt(px, pz) : NaN;
    };
    for (let t = -n / 2 + 1; t <= n / 2 - 1 + 1e-6; t += 0.5) {
      const ys = [-WHEEL.reach, -WHEEL.reach / 2, 0, WHEEL.reach / 2, WHEEL.reach].map((k) => wet(t + k));
      if (ys.some((y) => !Number.isFinite(y)) || Math.max(...ys) - Math.min(...ys) > 0.14) continue;
      const [px, pz] = at(t), y = ys.reduce((a, b) => a + b, 0) / ys.length, dy = y - base;
      if (dy < WATER_RANGE[0] || dy > WATER_RANGE[1] || others.some((o) => Math.hypot(o.x - px, o.z - pz) < 1.5)) continue;
      const [vx, vz] = W.flowAt(px, pz), flow = vx * along[0] + vz * along[1];
      const spot: WheelSpot = { x: t, dy, flow };
      // (upstream is where the water comes from: against its run)
      const up = -Math.sign(flow);
      if (Math.abs(flow) > 0.05) for (let s = WHEEL.tip + 0.1; s <= HEAD_FAR; s += 0.1) {
        const h = wet(t + up * s);
        if (!Number.isFinite(h)) continue;
        if (h - y < HEAD_MIN) continue;
        // (over the fall's lip, to where the water lies level)
        const level = wet(t + up * (s + 0.4));
        if (Number.isFinite(level)) spot.head = { x: t + up * (s + 0.2), y: Math.max(h, level) - base };
        break;
      }
      spots.push(spot);
    }
    return spots;
  }
  /** The wheels standing in the water near (x, z), but for `except`'s own: mills' and irrigation wheels. */
  private wheelsNear(x: number, z: number, reach: number, except: number) {
    const out: { x: number; z: number }[] = [];
    for (const { rec, model } of this.live.values()) {
      if (rec.id === except || Math.abs(rec.x - x) > reach || Math.abs(rec.z - z) > reach) continue;
      if (rec.item === 'irrigationWheel') { const a = rec.rot * Math.PI / 2; out.push({ x: rec.x + Math.sin(a) * WHEEL_OFF, z: rec.z + Math.cos(a) * WHEEL_OFF }); }
      else if (rec.item === 'mill') for (const p of this.millWheels(rec, model)) out.push(p);
    }
    return out;
  }
  /** A mill's wheels in the world: where each stands, which way along its bank, and how to tell it its water. */
  private millWheels(rec: Pick<Rec, 'x' | 'z'>, model: { root: THREE.Object3D }) {
    const a = model.root.rotation.y, c = Math.cos(a), s = Math.sin(a);
    return (model.root.userData.millWheels as MillWheelSpot[] | undefined ?? []).map((p) => ({
      spot: p, x: rec.x + p.x * c + p.z * s, z: rec.z - p.x * s + p.z * c, ax: p.ax * c + p.az * s, az: -p.ax * s + p.az * c,
    }));
  }
  /** Wakes form round these: the feet of the wheels standing in running water. */
  wheelFeet() {
    return [...this.live.values()].flatMap(({ rec, model }) => rec.item !== 'mill' ? [] : this.millWheels(rec, model).filter((p) => !p.spot.dry)
      .flatMap((p) => [-0.5, 0, 0.5].map((k) => ({ x: p.x + p.ax * k, z: p.z + p.az * k }))));
  }
  /** Whether a mill at this spot has water for its wheel; `still`: only water that hardly runs; `fed`: by a flume from a fall. */
  millWater(rec: Pick<Rec, 'id' | 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b'>) {
    const base = Objects.houseGround(this.world, Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec)).base;
    const spots = ([0, 1, 2, 3] as Dir[]).flatMap((d) => this.wheelSpots(rec, d, base));
    return { any: spots.length > 0, still: spots.every((s) => Math.abs(s.flow) < STILL) };
  }

  /** The island's rice fields as last laid out (worked out again after the land or its surface changes). */
  private paddies?: PaddyPlan;
  /**
   * The paddy tiles within KURA_FIELDS tiles of (x, z), and how many of them are reaped in autumn (their plot
   * harvested: see paddy.ts `harvested`).
   */
  paddyNear(x: number, z: number) {
    const W = this.world, plan = this.paddies ??= paddyPlan(W), [cx, cz] = W.tileAt(x, z);
    let rice = 0, reaped = 0;
    for (let tz = cz - KURA_FIELDS; tz <= cz + KURA_FIELDS; tz++) for (let tx = cx - KURA_FIELDS; tx <= cx + KURA_FIELDS; tx++) {
      if (!W.inBounds(tx, tz)) continue;
      const plot = plan.plot[W.idx(tx, tz)];
      if (plot < 0) continue;
      rice++;
      if (harvested(plan, plot, 2)) reaped++;
    }
    return { rice, reaped };
  }

  /**
   * A side wholly against one building of the same kind lined up with it: the two build to the line between them.
   * Townhouses only along a left or right side (a street, their fronts the same way); kura along a long side (a row
   * of gables) or at a gable end (end to end, one long block under a running ridge), their ridges the same way.
   */
  private isParty(r: Pick<Rec, 'item' | 'rot'>, d: Dir, ids: number[]) {
    const n = ids[0] ? this.live.get(ids[0])?.rec : undefined;
    return r.item !== 'mill' && r.item !== 'jinja' && (d % 2 === 1 || r.item === 'kura') && !!n && n.item === r.item && ids.every((id) => id === n.id) && n.rot % 2 === r.rot % 2;
  }
  get count() { return this.live.size; }
  /** The model standing for a placed object. */
  modelOf(id: number) { return this.live.get(id)?.model; }
  has(id: number) { return this.live.has(id); }
  get(id: number) { return this.live.get(id)?.rec; }
  /** The grid object standing on tile (tx, tz), if any. */
  at(tx: number, tz: number) { const id = this.occ[this.world.idx(tx, tz)]; return id ? this.live.get(id)?.rec : undefined; }
  occupied(tx: number, tz: number) { return this.occ[this.world.idx(tx, tz)] !== 0; }
  /** Where the free-standing objects stand, and how wide a ring of tall grass and flowers each keeps clear (see footOf). */
  standing() {
    const out: { x: number; z: number; r: number }[] = [];
    for (const { rec } of this.live.values()) { const r = Objects.footOf(rec.item); if (r) out.push({ x: rec.x, z: rec.z, r }); }
    return out;
  }
  /**
   * How far round a free-standing object tall grass and flowers keep clear (0: they grow through it; on a building's
   * tiles they don't grow at all). A tree keeps its trunk clear, the rest about their own size, so a lantern or a
   * bush stands out of the stand rather than sunk in it.
   */
  static footOf(item: ItemId) {
    const def = ITEMS[item];
    if (def.grid || GROWS_AMONG.has(item)) return 0;
    return def.canopy ? TRUNK_CLEAR : Math.max(MIN_CLEAR, def.radius * 0.95);
  }
  /** A gate occupies its footprint but lets paths and water pass underneath. */
  blocksLand(tx: number, tz: number) {
    const id = this.occ[this.world.idx(tx, tz)];
    return id !== 0 && !isGate(this.live.get(id)?.rec);
  }
  private blockedBy(tx: number, tz: number, ignore: number) { const o = this.occ[this.world.idx(tx, tz)]; return o !== 0 && o !== ignore; }
  /** A large lamp holds its tile, but it's no building: crowns may hang over it and houses don't wall up to it. */
  private isLampTile(id: number) { const r = this.live.get(id)?.rec; return !!r && !!ITEMS[r.item].light; }

  rec(item: ItemId, x: number, z: number, rot = 0, seed = newSeed()): Rec { return { id: this.nextId++, item, x, z, rot, seed }; }

  // ---------- grid geometry ----------
  // (`size`: the record's size, for an item whose footprint the player sets: a house's blocks)
  static dims(item: ItemId, rot: number, size?: Size): [number, number] {
    const def = ITEMS[item], g: [number, number] = def.sized ? (({ W, D }) => [W, D] as [number, number])(bounds(itemBlocks(item, size ?? {}))) : def.grid ?? [1, 1];
    return rot % 2 ? [g[1], g[0]] : [g[0], g[1]];
  }
  /** Centre of a grid item whose footprint is centred on tile (tx, tz). */
  static snap(item: ItemId, tx: number, tz: number, rot: number, size?: Size): [number, number] {
    const [w, d] = Objects.dims(item, rot, size), ax = tx - Math.floor((w - 1) / 2), az = tz - Math.floor((d - 1) / 2);
    return [ax - HALF + w / 2, az - HALF + d / 2];
  }
  /** Tiles covered by a grid item centred at (x, z). */
  static footprint(item: ItemId, x: number, z: number, rot: number, size?: Size) {
    if (ITEMS[item].sized) return Objects.houseTiles(x, z, rot, size ?? {}, item).map(([tx, tz]) => [tx, tz] as [number, number]);
    const [w, d] = Objects.dims(item, rot), ax = Math.round(x + HALF - w / 2), az = Math.round(z + HALF - d / 2);
    const tiles: [number, number][] = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) tiles.push([ax + i, az + j]);
    return tiles;
  }

  /** The ground under a tile: its level's top and the lowest point of its hills. */
  static groundOf(W: World, tx: number, tz: number) { return W.topY(tx, tz) + W.hillRange(tx, tz, tx, tz)[0]; }
  /**
   * The ground under a house's tiles: the highest and lowest of it, and where its floor's base goes (on ground near
   * enough flat, its lowest point, as any building; else its highest, the lower ground built up under it).
   */
  static houseGround(W: World, tiles: [number, number][]) {
    const gs = tiles.filter(([x, z]) => W.inBounds(x, z)).map(([x, z]) => Objects.groundOf(W, x, z));
    const top = Math.max(...gs), low = Math.min(...gs);
    return { top, low, base: top - low < FLAT_ENOUGH ? low : top };
  }
  /** The lowest and highest hill points under a footprint (its bounding box: a building needs it all flat). */
  static hills(W: World, tiles: [number, number][]) {
    const xs = tiles.map(([x]) => x), zs = tiles.map(([, z]) => z);
    return W.hillRange(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
  }
  /**
   * A house's tiles in the world, each with the local tile (i along its frontage, j toward its front) of its
   * blocks' union it is: the union's middle at (x, z), turned `rot`.
   */
  static houseTiles(x: number, z: number, rot: number, size: Size, item: ItemId = 'townhouse') {
    const bs = itemBlocks(item, size), { W: w, D: d } = bounds(bs), g = grid(bs), { along, out } = sideAxes(rot, 0), tiles: [number, number, number, number][] = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      if (!g.at(i, j)) continue;
      const lx = -w / 2 + i + 0.5, lz = -d / 2 + j + 0.5;
      tiles.push([Math.floor(x + along[0] * lx + out[0] * lz + HALF), Math.floor(z + along[1] * lx + out[1] * lz + HALF), i, j]);
    }
    return tiles;
  }

  /** Snap a free centre position to the nearest valid grid-aligned centre for this item. */
  static snapCenter(item: ItemId, x: number, z: number, rot: number, size?: Size): [number, number] {
    const [w, d] = Objects.dims(item, rot, size), ax = Math.round(x + HALF - w / 2), az = Math.round(z + HALF - d / 2);
    return [ax - HALF + w / 2, az - HALF + d / 2];
  }

  /** The tile just past each cell on the model's front edge after rotation. */
  static frontWaterTiles(item: ItemId, x: number, z: number, rot: number, size?: Size): [number, number][] {
    const fp = Objects.footprint(item, x, z, rot, size);
    const fx = rot % 4 === 1 ? 1 : rot % 4 === 3 ? -1 : 0;
    const fz = rot % 4 === 0 ? 1 : rot % 4 === 2 ? -1 : 0;
    const edge = Math.max(...fp.map(([tx, tz]) => tx * fx + tz * fz));
    return fp.filter(([tx, tz]) => tx * fx + tz * fz === edge).map(([tx, tz]) => [tx + fx, tz + fz]);
  }

  // ---------- rules ----------
  /** Can `item` go at (x, z)? `ignore` is an object being moved (it doesn't block itself); `s` its size (see dims). */
  check(item: ItemId, x: number, z: number, rot: number, ignore = 0, size?: Size): Check {
    const def = ITEMS[item], W = this.world, no = { ok: false, clears: [] };
    if (def.grid) {
      const tiles = Objects.footprint(item, x, z, rot, size), [t0x, t0z] = tiles[0];
      if (!W.inBounds(t0x, t0z)) return no;
      // (a house may stand across level steps and slopes: it builds a stone base or stilts under its low side)
      const lv = W.level(t0x, t0z), spans = !!def.sized && !def.gate;
      for (const [tx, tz] of tiles) {
        if (W.bridge[W.idx(tx, tz)] && bridgeKind(W, tx, tz) === BridgeKind.Stone) return no;
        // (a stone bridge's landing and buried seat reach into the bank tile at its end: a gate may stand over it, a building can't)
        if (!def.gate && DIRS.some(([dx, dz], d) => bridgeLanding(W, tx + dx, tz + dz, d ^ 1) && bridgeKind(W, tx + dx, tz + dz) === BridgeKind.Stone)) return no;
        if (!W.inBounds(tx, tz) || !W.hasLand(tx, tz) || (!spans && W.level(tx, tz) !== lv) || (!def.gate && W.isWater(tx, tz)) || W.hasFence(tx, tz) || this.blockedBy(tx, tz, ignore)) return no;
      }
      if (def.shore) {
        const front = Objects.frontWaterTiles(item, x, z, rot, size);
        if (def.shore === 'landing' && !front.every(([tx, tz]) => W.isWater(tx, tz))) return no;
        if (def.shore === 'wheel') {
          // the wheel stands in the water just off the bank, its rim reaching along the bank either way: water under
          // all of it, its surface not far below the bank (or the wheel can't lift it up to the trough)
          const a = rot * Math.PI / 2, ox = Math.sin(a) * WHEEL_OFF, oz = Math.cos(a) * WHEEL_OFF, wy = W.waterAt(x + ox, z + oz);
          if (!Number.isFinite(wy) || Math.abs(wy - W.topY(t0x, t0z)) > 0.45) return no;
          if (this.wheelsNear(x, z, 8, ignore).some((o) => Math.hypot(o.x - x - ox, o.z - z - oz) < 1.5)) return no;
          for (const k of [-WHEEL_REACH, 0, WHEEL_REACH]) {
            const px = x + ox + Math.cos(a) * k, pz = z + oz - Math.sin(a) * k, [qx, qz] = W.tileAt(px, pz);
            if (!W.isWater(qx, qz) || !Number.isFinite(W.waterAt(px, pz))) return no;
          }
        }
      }
      // buildings need (nearly) flat ground: the Flatten brush makes room for them on a hill (a house: no more than
      // about two level steps from its highest ground to its lowest)
      if (spans) { const g = Objects.houseGround(W, tiles); if (g.top - g.low > HOUSE_SPAN) return no; }
      else { const [lo, hi] = Objects.hills(W, tiles); if (hi - lo > FLAT_ENOUGH) return no; }
      // Buildings sweep away the foliage in their way (it comes back on undo).
      // (a mill's wheel needs water along one of its sides)
      if (def.shore === 'mill' && !this.millWater({ id: ignore, item, x, z, rot, ...size }).any) return no;
      const [w, d] = Objects.dims(item, rot, size), clears: Rec[] = [];
      for (const { rec } of this.live.values()) {
        const r = ITEMS[rec.item];
        if (r.grid || rec.id === ignore) continue;
        if (Math.abs(rec.x - x) < w / 2 + r.radius * 0.3 && Math.abs(rec.z - z) < d / 2 + r.radius * 0.3) clears.push(rec);
      }
      return { ok: true, clears };
    }
    // scatter
    const [tx, tz] = W.tileAt(x, z);
    if (!W.hasLand(tx, tz)) return no;
    const surf = W.surface(tx, tz);
    const wet = W.wetAt(x, z);
    if (def.habitat === 'water') {
      if (!W.isWater(tx, tz) || wet < 0.6 || !Number.isFinite(W.waterAt(x, z))) return no;
    } else {
      if (W.isWater(tx, tz) || wet > 0.3 || (def.grass && surf !== Surface.Grass)) return no;
      if (def.habitat === 'shore' && ![[0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]].some(([dx, dz]) => W.wetAt(x + dx, z + dz) > 0.35)) return no;
    }
    if (W.hasFence(tx, tz) && item !== 'flowers' && item !== 'tallGrass') return no; // only small plants grow between rails
    // keep clear of buildings, including the canopy's reach over them
    const r = def.canopy ?? def.radius * 0.55;
    for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const [qx, qz] = W.tileAt(x + ox, z + oz);
      if (W.inBounds(qx, qz) && this.blockedBy(qx, qz, ignore) && (!(ox || oz) || !this.isLampTile(this.occ[W.idx(qx, qz)]))) return no;
    }
    // stay inside the island and off step edges for the trunk
    if (Math.abs(x) > HALF - 0.12 || Math.abs(z) > HALF - 0.12) return no;
    if (def.habitat !== 'water' && W.slopeAt(x, z) > 0.9) return no; // nothing grows out of a cliff face
    if (def.canopy && !this.treeSupported(item, x, z)) return no;
    for (const { rec } of this.live.values()) {
      const o = ITEMS[rec.item];
      if (o.grid || rec.id === ignore) continue;
      if (Math.hypot(rec.x - x, rec.z - z) < (o.radius + def.radius) * 0.6) return no;
    }
    return { ok: true, clears: [] };
  }

  /** Trees need ground beneath the trunk's spread, not just at its centre. */
  treeSupported(item: ItemId, x: number, z: number) {
    const def = ITEMS[item];
    if (!def.canopy) return true;
    const y = this.world.surfaceY(x, z), r = Math.min(0.42, def.radius * 0.6);
    if (!Number.isFinite(y)) return false;
    for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r], [r * 0.7, r * 0.7], [-r * 0.7, r * 0.7], [r * 0.7, -r * 0.7], [-r * 0.7, -r * 0.7]]) {
      if (this.world.surfaceY(x + dx, z + dz) < y - 0.18) return false;
    }
    return true;
  }

  // ---------- models ----------
  /** Build the model for a record, positioned in the world (also used for the placement ghost). */
  build(rec: Rec, site = ITEMS[rec.item].adapts ? this.siteOf(rec) : undefined): Model {
    const m = ITEMS[rec.item].build(makeRng(rec.seed), site, { h: rec.h, s: rec.s, b: rec.b, seed: rec.seed });
    this.place(m.root, rec);
    m.recolor(this.season);
    return m;
  }

  /** Put a model's root where a record says (ground height, rotation). */
  place(root: THREE.Object3D, rec: Pick<Rec, 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b'>) {
    const def = ITEMS[rec.item];
    let y: number;
    if (def.grid) {
      // on its plateau, at the lowest hill point of the footprint (so it never floats)
      const fp = Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec), [tx, tz] = fp[0];
      y = !this.world.inBounds(tx, tz) ? 0 : def.sized && !def.gate ? Objects.houseGround(this.world, fp).base : this.world.topY(tx, tz) + Objects.hills(this.world, fp)[0];
      if (def.gate && fp.some(([x, z]) => this.world.isWater(x, z))) {
        // The threshold follows the uncarved bank; the footings extend into the stream.
        y = this.world.landAt(rec.x, rec.z);
      }
    }
    else if (def.habitat === 'water') {
      const wy = this.world.waterAt(rec.x, rec.z);
      y = Number.isFinite(wy) ? wy + (rec.item === 'steppingStone' ? 0 : 0.025) : this.world.groundAt(rec.x, rec.z);
    } else y = this.world.groundAt(rec.x, rec.z);
    root.position.set(rec.x, y, rec.z);
    root.rotation.y = def.rotates ? rec.rot * Math.PI / 2 : 0;
    this.ride(root, rec);
    if (rec.item === 'mill') this.turn(rec, { root });
    // a waterwheel fits its frame to the water ahead of it, and turns the way the current runs there
    const fit = root.userData.fitWater as ((dy: number, dir: number, speed: number) => void) | undefined;
    if (fit) {
      const a = rec.rot * Math.PI / 2, px = rec.x + Math.sin(a) * WHEEL_OFF, pz = rec.z + Math.cos(a) * WHEEL_OFF;
      const wy = this.world.waterAt(px, pz), [vx, vz] = this.world.flowAt(px, pz), along = vx * Math.cos(a) - vz * Math.sin(a);
      fit(Number.isFinite(wy) ? wy - y : -0.15, along < -0.02 ? -1 : 1, Math.abs(along));
    }
  }

  add(rec: Rec) {
    if (this.live.has(rec.id)) return;
    const def = ITEMS[rec.item], kept = this.shelf.get(rec.id);
    if (kept) this.unshelve(kept); else this.make(rec);
    const live = this.live.get(rec.id)!;
    this.fx?.arrive(rec, live.body, live.blobs, live.model.root);
    this.nextId = Math.max(this.nextId, rec.id + 1);
    // (a house looks as far as its own size reaches, and more)
    const far = (r: Rec) => Math.max(ROOM_MAX + 2.5, ...Objects.dims(r.item, 0, r).map((v) => v / 2 + 3));
    if (rec.item === 'toriiGate') this.touchGates();
    if (def.canopy || def.grid) this.touch(rec.x, rec.z, far(rec), rec.id);
    else this.touchHouses(rec.x, rec.z);
    if (rec.item === 'bush') this.touchBushes(rec.x, rec.z, rec.id);
    const foot = Objects.footOf(rec.item);
    if (foot) this.onStand?.(rec.x, rec.z, foot);
    if (ITEMS[rec.item].grid) {
      for (const [tx, tz] of Objects.footprint(rec.item, rec.x, rec.z, rec.rot, rec)) {
        this.occ[this.world.idx(tx, tz)] = rec.id;
        if (!isGate(rec)) this.world.pinned[this.world.idx(tx, tz)] = 1;
      }
      this.onGridChange?.();
    }
  }
  private make(rec: Rec) {
    const site = ITEMS[rec.item].adapts ? this.siteOf(rec) : undefined;
    // the holder keeps the id and the ground blobs; the body under it is what the edit effects move
    const model = this.build(rec, site), holder = new THREE.Group(), body = new THREE.Group();
    holder.userData.id = rec.id;
    body.add(model.root);
    holder.add(body);
    const blobs = makeBlobs(rec, this.world);
    if (blobs) { blobs.position.set(rec.x, 0, rec.z); holder.add(blobs); }
    holder.visible = !this.hidden.has(rec.id);
    this.group.add(holder);
    const burn = this.kindled;
    this.live.set(rec.id, { rec, model, holder, body, blobs, site: keyOf(site), burn, wait: 0, steam: 0, smoke: burn * SMOKE_S });
  }
  /** Bring back an object set aside: seated on the ground as it now is, looking again at its place. */
  private unshelve(l: Live) {
    this.shelf.delete(l.rec.id);
    l.holder.visible = !this.hidden.has(l.rec.id);
    this.group.add(l.holder);
    this.live.set(l.rec.id, l);
    this.place(l.model.root, l.rec);
    if (l.blobs) this.placeBlobs(l.blobs, l.rec);
    if (ITEMS[l.rec.item].adapts) this.regrow.add(l.rec.id);
  }
  private dispose(l: Live) {
    l.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    l.blobs?.geometry.dispose();
  }
  /** Free whatever is still set aside. */
  clearShelf() { for (const l of this.shelf.values()) this.dispose(l); this.shelf.clear(); }

  /** Take an object away (`aside`: at once, its model kept for when it's added again). */
  remove(id: number, aside = false) {
    const l = this.live.get(id);
    if (!l) return;
    this.batch.release(id);
    this.group.remove(l.holder);
    // a departing object stays drawn (out of picking and the reflections) until its effect is over
    if (aside) this.shelf.set(id, l);
    else if (!this.fx?.retire(l.rec, l.holder, l.body, l.blobs, l.model.root, () => this.dispose(l))) this.dispose(l);
    this.live.delete(id);
    this.regrow.delete(id);
    if (l.rec.item === 'toriiGate') this.touchGates();
    if (ITEMS[l.rec.item].canopy || ITEMS[l.rec.item].grid) this.touch(l.rec.x, l.rec.z, Math.max(ROOM_MAX + 2.5, ...Objects.dims(l.rec.item, 0, l.rec).map((v) => v / 2 + 3)));
    else this.touchHouses(l.rec.x, l.rec.z);
    if (l.rec.item === 'bush') this.touchBushes(l.rec.x, l.rec.z);
    const foot = Objects.footOf(l.rec.item);
    if (foot) this.onStand?.(l.rec.x, l.rec.z, foot);
    if (ITEMS[l.rec.item].grid) {
      for (const [tx, tz] of Objects.footprint(l.rec.item, l.rec.x, l.rec.z, l.rec.rot, l.rec)) {
        this.occ[this.world.idx(tx, tz)] = 0;
        if (!isGate(l.rec)) this.world.pinned[this.world.idx(tx, tz)] = 0;
      }
      this.onGridChange?.();
    }
  }

  /** Re-seat objects on the ground after the land changed; with `areas` ([x0, z0, x1, z1] each) only those whose ground blobs reach into one. */
  reposition(areas?: readonly (readonly [number, number, number, number])[]) {
    this.paddies = undefined;
    for (const { rec, model, blobs } of this.live.values()) {
      if (areas && !areas.some((a) => rec.x >= a[0] - BLOB_REACH && rec.x <= a[2] + BLOB_REACH && rec.z >= a[1] - BLOB_REACH && rec.z <= a[3] + BLOB_REACH)) continue;
      this.batch.release(rec.id);
      this.place(model.root, rec);
      if (blobs) this.placeBlobs(blobs, rec);
      if (ITEMS[rec.item].adapts) this.regrow.add(rec.id);
    }
  }

  /** Only the surface changed in `area` ([x0, z0, x1, z1], world units: a path laid or lifted): what suits its place looks again. */
  reconsider(area: readonly [number, number, number, number]) {
    this.paddies = undefined;
    for (const { rec } of this.live.values()) {
      if (!ITEMS[rec.item].adapts || rec.x < area[0] - BLOB_REACH || rec.x > area[2] + BLOB_REACH || rec.z < area[1] - BLOB_REACH || rec.z > area[3] + BLOB_REACH) continue;
      this.regrow.add(rec.id);
    }
  }

  /** Blobs sit at the record's (x, z) with heights baked in; re-drape them when the land changes. */
  private placeBlobs(m: THREE.Mesh, rec: Rec) {
    m.position.set(rec.x, 0, rec.z);
    const g = blobGeo(rec, this.world);
    if (g && g !== m.geometry) { m.geometry.dispose(); m.geometry = g; }
  }

  /** Ride on settling land: each object shows the offset of the tile it stands on (null: all back in place). */
  rideLand(offset: Float32Array | null) {
    for (const { rec, holder } of this.live.values()) {
      const [tx, tz] = this.world.tileAt(rec.x, rec.z);
      holder.position.y = offset && this.world.inBounds(tx, tz) ? offset[this.world.idx(tx, tz)] : 0;
    }
  }

  /** Tuning: play an object's arrival (or departure) effect again without changing anything. */
  replayFx(id: number, out: boolean) {
    const l = this.live.get(id);
    if (l && this.fx) this.fx.replay(l.rec, l.body, l.blobs, l.model.root, out);
  }

  /** Temporarily hide objects (the one being moved, plants a building would sweep away). */
  setHidden(ids: Iterable<number>) {
    this.hidden = new Set(ids);
    for (const [id, l] of this.live) l.holder.visible = !this.hidden.has(id);
  }

  clear() { for (const id of [...this.live.keys()]) this.remove(id); this.nextId = 1; this.paddies = undefined; }
  /** The next id a new object gets (ids below it stay taken: the undo history may still hold them). */
  get idCursor() { return this.nextId; }
  /** Put the objects back in this order, with this id next (a held island, put back just as it was). */
  arrange(ids: readonly number[], next: number) {
    const was = this.live;
    this.live = new Map(ids.flatMap((id) => { const l = was.get(id); return l ? [[id, l] as const] : []; }));
    this.nextId = next;
  }
  /** Rebuild the models of the placed objects that match (a tuning change to their builders); records stay as they are. */
  rebuild(match: (item: Rec['item']) => boolean) {
    for (const l of this.live.values()) {
      if (!match(l.rec.item)) continue;
      const site = ITEMS[l.rec.item].adapts ? this.siteOf(l.rec) : undefined;
      this.swapModel(l, this.build(l.rec, site), keyOf(site));
    }
  }

  /** What the cursor is over: a solid mesh first, then the nearest small scatter item (flowers, grass) or building tile. */
  pick(ray: THREE.Raycaster, ground: THREE.Vector3 | null): Rec | null {
    ray.layers.enable(MERGED_LAYER); // (merged objects' own meshes are out of sight, but still picked)
    const hit = ray.intersectObject(this.group, true)[0];
    if (hit && !this.hidden.has(this.idOf(hit.object))) {
      let o: THREE.Object3D | null = hit.object;
      while (o && o.userData.id === undefined) o = o.parent;
      if (o) return this.live.get(o.userData.id)?.rec ?? null;
    }
    if (!ground) return null;
    const [tx, tz] = this.world.tileAt(ground.x, ground.z);
    if (this.world.inBounds(tx, tz) && this.occupied(tx, tz)) return this.live.get(this.occ[this.world.idx(tx, tz)])!.rec;
    let best: Rec | null = null, bd = Infinity;
    for (const { rec } of this.live.values()) {
      const d = Math.hypot(rec.x - ground.x, rec.z - ground.z);
      if (d < Math.max(0.4, ITEMS[rec.item].radius) && d < bd) { bd = d; best = rec; }
    }
    return best;
  }

  private idOf(o: THREE.Object3D | null): number {
    while (o && o.userData.id === undefined) o = o.parent;
    return o ? o.userData.id : 0;
  }

  /**
   * Night light sources in world space, written into `out` as (x, y, z, radius), with `kinds` 1 for a lamp,
   * 0 for windows and 2 for the light spilling from a doorway onto its path (window-coloured, no halo). Lamps
   * throw the widest pools (an open flame's flickering), so a row of lanterns along a path joins into one lit way. A
   * house's neighbouring windows (the bays along one wall, on one floor) share a single wider pool: as bright, and far fewer lights for the
   * shaders to loop over. `halos` gets each lamp's share of the full halo. Returns how many were written.
   */
  lights(out: THREE.Vector4[], kinds?: number[], halos?: number[]) {
    let n = 0;
    const shared = this.lightShare;
    for (const { rec, model, holder, burn: fire } of this.live.values()) {
      if (!holder.visible) continue;
      const lamp = ITEMS[rec.item].light, first = n, burn = lamp?.flame ? fire : 1;
      if (burn < 0.03) continue; // (a fire the rain has put out)
      // two uneven beats, on each fire's own phase
      const t = U.uTime.value, ph = rec.seed % 628 / 100;
      const reach = !lamp ? WINDOW_R : lamp.radius * Math.sqrt(burn) * (lamp.flame ? 1 + FLAME_FLICKER * (0.4 + U.uSway.value) * (0.6 * Math.sin(t * 9.1 + ph) + 0.4 * Math.sin(t * 15.7 + ph * 2.3)) : 1);
      for (const p of model.lights) {
        const w = model.root.localToWorld(tmpV.copy(p));
        let j = -1;
        if (!lamp) for (let k = first; k < n; k++) {
          const o = out[k];
          if (Math.hypot(o.x - w.x, o.z - w.z) < WINDOW_MERGE && Math.abs(o.y - w.y) < 0.6) { j = k; break; }
        }
        if (j >= 0) {
          const o = out[j], c = shared[j];
          o.set((o.x * c + w.x) / (c + 1), (o.y * c + w.y) / (c + 1), (o.z * c + w.z) / (c + 1), WINDOW_R * Math.min(1.4, 1 + 0.12 * c));
          shared[j] = c + 1;
          continue;
        }
        if (n >= out.length) return n;
        if (kinds) kinds[n] = lamp ? 1 : 0;
        if (halos) halos[n] = (lamp?.halo ?? 0) * burn;
        shared[n] = 1;
        out[n++].set(w.x, w.y, w.z, reach);
      }
      // light from each doorway, a little in from where its path meets the house and at the height of the lintel
      for (const d of model.doors ?? []) {
        // (a storehouse's only while its doors stand open with a lamp lit inside)
        const spill = d.spill ?? 1;
        if (spill < 0.03) continue;
        if (n >= out.length) return n;
        const a = d.d * Math.PI / 2, w = model.root.localToWorld(tmpV.set(d.at.x - Math.sin(a) * 0.3, d.at.y + 0.9, d.at.z - Math.cos(a) * 0.3));
        if (kinds) kinds[n] = 2;
        shared[n] = 1;
        out[n++].set(w.x, w.y, w.z, DOOR_R * Math.sqrt(spill));
      }
    }
    return n;
  }
  /** How many windows each light written by `lights` stands for. */
  private readonly lightShare: number[] = [];

  /** World positions of chimney tops (for smoke). */
  chimneys(out: THREE.Vector3[] = []) {
    out.length = 0;
    for (const { model, holder } of this.live.values()) if (holder.visible && model.chimney) out.push(model.root.localToWorld(model.chimney.clone()));
    return out;
  }

  /** World positions where signal fires' smoke starts; `feed` gets how well each burns (0: only its last smoke is left). */
  plumes(out: THREE.Vector3[] = [], feed: number[] = []) {
    out.length = feed.length = 0;
    for (const { model, holder, burn, smoke } of this.live.values()) {
      if (!holder.visible || !model.plume || smoke <= 0) continue;
      out.push(model.root.localToWorld(model.plume.clone())); feed.push(burn);
    }
    return out;
  }

  /** What's placed as the ear takes it: where things are, and what those that do something are doing now. */
  heard(): Thing[] {
    const out: Thing[] = [], lit = this.lit;
    for (const { rec, model, holder, burn } of this.live.values()) {
      if (!holder.visible) continue;
      const v = model.root.userData.voice as ThingVoice | undefined, t: Thing = { item: rec.item, x: rec.x, z: rec.z };
      out.push(t);
      if (ITEMS[rec.item].light?.flame) t.on = burn * lit;
      if (!v) continue;
      if (v.brisk) {
        t.on = v.brisk();
        const w = rec.item === 'mill' ? this.millWheels(rec, model)[0] : v.at && model.root.localToWorld(tmpV.copy(v.at));
        if (w) { t.x = w.x; t.z = w.z; }
      }
      if (v.tips) { const { tips } = v; t.tips = () => tips(U.uTime.value); }
      t.open = v.open?.(); t.chimes = v.chimes; t.feast = v.feast;
      const blaze = v.fire?.burn() ?? 0;
      if (blaze > 0.02) { const p = model.root.localToWorld(tmpV.copy(v.fire!.at)); out.push({ item: 'takibi', x: p.x, z: p.z, on: blaze }); }
    }
    return out;
  }

  /** Where doused fires steam: world positions, w how thickly. */
  steams(out: THREE.Vector4[] = []) {
    out.length = 0;
    for (const { model, holder, steam } of this.live.values()) {
      if (!holder.visible || steam <= 0.01 || !model.lights[0]) continue;
      const p = model.root.localToWorld(tmpV.copy(model.lights[0]));
      out.push(new THREE.Vector4(p.x, p.y - 0.15, p.z, steam));
    }
    return out;
  }

  setSeason(s: Season) {
    this.season = s;
    for (const { model } of [...this.live.values(), ...this.shelf.values()]) model.recolor(s);
    // (what a season shows or hides of a merged object: let go, merged again once it's done changing)
    this.batch.recheck();
  }
}

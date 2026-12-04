import * as THREE from 'three';
import { ITEMS, type ItemId } from '../objects/catalog';
import { NOISE, U } from '../render/shared';
import type { SeasonName } from './seasons';
import { Objects, type Rec } from './objects';
import { TUNE } from '../tune';
import { pulse, settle } from './settle';

const F = TUNE.fx;

/**
 * Edit effects: how a placed object arrives, how a removed one leaves, and the dust they kick up.
 * The tone is a gentle settle: one small overshoot (under 3%), done in about a third of a second.
 * Effects move an object's `body` (its model under the holder), never the model's root, so records,
 * picking and the reflections' keys still see the object where it stands.
 */

/** How an object comes and goes, by what kind of thing it is. */
type Kind = 'building' | 'tree' | 'decor' | 'scatter' | 'water';

const kindOf = (item: ItemId): Kind => {
  const d = ITEMS[item];
  if (d.grid) return 'building';
  if (d.canopy) return 'tree';
  if (d.habitat === 'water') return 'water';
  if (d.density >= 0.45 || item === 'bush') return 'scatter';
  return 'decor';
};

/** Seconds each kind takes to arrive and to leave (TUNE.fx, read as each effect starts). */
const arriveTime = (k: Kind) => k === 'building' ? F.buildingIn : k === 'tree' ? F.treeIn : k === 'scatter' ? F.plantIn : k === 'water' ? F.smallIn * 1.2 : F.smallIn;
const leaveTime = (k: Kind) => k === 'building' ? F.buildingOut : k === 'tree' ? F.treeOut : F.smallOut;
/** More than this many at once and the rest just appear or vanish (a whole island cleared). */
const MAX_ACTIVE = 64;
const MAX_PUFFS = 640;

const easeIn = (u: number) => u * u;

/** Reduced motion (the system setting, or TUNE.fx.reducedMotion to try it): nothing moves, things dither in and out. */
const motionQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
const reduced = () => F.reducedMotion || !!motionQuery?.matches;
/**
 * A dissolve band this wide makes the cut the same everywhere on an object: with the cut at `y + f·FADE_BAND`,
 * about a share f of it shows (give or take its ragged cells), so it dithers in or out evenly without moving.
 */
const FADE_BAND = 1000;

/** Dust: soft round puffs that dither away, tinted by the time of day like the chimney smoke. */
const dustMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute float aLife; attribute float aSize; attribute vec3 aColor; uniform float uPx;
    varying float vLife; varying vec3 vColor;
    void main(){ vLife = aLife; vColor = aColor; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * (0.55 + 0.45 * sqrt(aLife)) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying float vLife; varying vec3 vColor;
    void main(){
      if (vLife <= 0.0 || vLife >= 1.0) discard;
      vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0; if (r2 > 1.0) discard;
      // dense in the middle, dithering out toward the rim and as it ages: a soft round puff, not a speckled disc
      float a = (1.0 - vLife) * smoothstep(0.0, 0.06, vLife) * (1.05 - 0.75 * r2);
      if (bayer4(gl_FragCoord.xy) > a) discard;
      gl_FragColor = vec4(vColor * uTint, 1.0);
    }`,
  transparent: true, depthWrite: false,
});

const DUST = new THREE.Color(0.72, 0.66, 0.56), MOTE = new THREE.Color(0.9, 0.86, 0.78), FOAM = new THREE.Color(0.95, 0.97, 1), SPRAY = new THREE.Color(0.85, 0.9, 0.92);
/** What a tree drops as it goes, by season. */
const LEAF: Record<SeasonName, THREE.Color[]> = {
  spring: [new THREE.Color(0.96, 0.78, 0.82), new THREE.Color(0.98, 0.88, 0.9)],
  summer: [new THREE.Color(0.42, 0.58, 0.3), new THREE.Color(0.56, 0.68, 0.36)],
  autumn: [new THREE.Color(0.82, 0.36, 0.2), new THREE.Color(0.9, 0.6, 0.24)],
  winter: [new THREE.Color(0.95, 0.96, 0.98), new THREE.Color(0.86, 0.88, 0.92)],
};

// ---------- the dissolve ----------

/** Shared by the dissolve's colour and shadow passes: a ragged, dithered cut moving down in world space. */
const DIS_FRAG_HEAD = `varying vec3 vDisPos; uniform float uDisCut; uniform float uDisBand;
float disHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float disBayer(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i] / 16.0; }
`;
const DIS_FRAG_BODY = `
  {
    // a ragged edge: small cells of the surface go a little early or late
    vec3 c = floor(vDisPos * 7.0);
    float n = disHash(c.xz + c.y * vec2(13.1, 7.7)) - 0.5;
    float keep = clamp((uDisCut - vDisPos.y + n * uDisBand * 0.7) / uDisBand, 0.0, 1.0);
    if (disBayer(gl_FragCoord.xy) >= keep) discard;
  }`;

type Patchable = THREE.Material & { onBeforeCompile: (s: THREE.WebGLProgramParametersWithUniforms, r: THREE.WebGLRenderer) => void };

/** A copy of a material that also dissolves (its own uniforms: one object's dissolve doesn't touch another's). */
function dissolving<M extends THREE.Material>(src: M, cut: { value: number }, band: { value: number }): M {
  const c = src.clone() as M & Patchable, base = (src as unknown as Patchable).onBeforeCompile.bind(src);
  // with its top gone you look down into the object: draw the inner faces, or the walls would be a hollow shell
  c.side = THREE.DoubleSide;
  c.onBeforeCompile = (s, r) => {
    base(s, r);
    if (!s.vertexShader.includes('#include <project_vertex>')) return;
    s.uniforms.uDisCut = cut; s.uniforms.uDisBand = band;
    s.vertexShader = 'varying vec3 vDisPos;\n' + s.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\n  vDisPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = DIS_FRAG_HEAD + s.fragmentShader.replace('void main() {', 'void main() {' + DIS_FRAG_BODY);
  };
  const key = src.customProgramCacheKey.bind(src);
  c.customProgramCacheKey = () => key() + '|dissolve';
  return c;
}

const depthBase = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });

/** The renderer whose shader programs the dissolve keeps (see letGo); Fx.warm sets it. */
let gl: THREE.WebGLRenderer | null = null;
/**
 * One dissolving copy kept for each shader program, never disposed. three frees a program with the last material that
 * uses it, so every erase built its dissolve's programs anew: the frame it started froze for a third to half a second.
 */
const keptPrograms = new Map<string, THREE.Material>();
/** A dissolving copy is done with: dispose of it, unless it's the first to hold its program (then it keeps it). */
function letGo(c: THREE.Material) {
  const key = gl ? (gl.properties.get(c) as { currentProgram?: { cacheKey?: string } }).currentProgram?.cacheKey : undefined;
  if (key && !keptPrograms.has(key)) { keptPrograms.set(key, c); return; }
  c.dispose();
}

/**
 * Give a body's meshes dissolving copies of their materials (and of their shadow casters), one copy per
 * material. `restore` puts the originals back and frees the copies.
 */
function dissolve(body: THREE.Group) {
  const cut = { value: 1e9 }, band = { value: Math.max(0.05, F.dissolveBand) };
  const copies = new Map<THREE.Material, THREE.Material>();
  const swapped: { mesh: THREE.Mesh; material: THREE.Material | THREE.Material[]; depth: THREE.Material | undefined }[] = [];
  const copy = (m: THREE.Material) => {
    let c = copies.get(m);
    if (!c) { c = dissolving(m, cut, band); copies.set(m, c); }
    return c;
  };
  body.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    swapped.push({ mesh, material: mesh.material, depth: mesh.customDepthMaterial });
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(copy) : copy(mesh.material);
    if (mesh.castShadow) mesh.customDepthMaterial = copy(mesh.customDepthMaterial ?? depthBase);
  });
  return {
    cut, band,
    restore: () => {
      for (const { mesh, material, depth } of swapped) { mesh.material = material; mesh.customDepthMaterial = depth; }
      for (const c of copies.values()) letGo(c);
    },
  };
}

/** A piece of land breaking off the island: it drops away, turning a little, and dissolves as it falls. */
/**
 * A tile of removed land: its turf dithers away where it lay while soil and turf crumble off it and pour down
 * into the void (they also cover the new rock edge appearing).
 */
interface Chunk {
  mesh: THREE.Mesh; t: number; dur: number; cut: { value: number }; restore: () => void;
  box: THREE.Box3; turf: THREE.Color; owed: number;
  /** Reduced motion: it only dithers away, evenly, with no crumbs. */
  fade: boolean;
}
const SOIL = new THREE.Color(0.5, 0.42, 0.32), SOIL_DARK = new THREE.Color(0.36, 0.3, 0.23);

interface Puff { x: number; y: number; z: number; vx: number; vy: number; vz: number; drag: number; fall: number; age: number; life: number; size: number; color: THREE.Color }
interface Burst { at: number; done: boolean; fire: () => void }

/** One running effect on one object's body. */
interface Run {
  id: number;
  body: THREE.Group;
  blobs: THREE.Mesh | null;
  /** The model's base point (scaling and tilting pivot about it). */
  p: THREE.Vector3;
  t: number;
  dur: number;
  pose: (u: number, out: Pose) => void;
  bursts: Burst[];
  /** Called each frame with the progress and the frame's seconds (motes along a dissolving edge). */
  tick?: (u: number, dt: number) => void;
  /** Undo what the effect changed on the model (its dissolving materials). */
  cleanup?: () => void;
  /** A leaving object: its holder, and how to free it at the end. */
  holder?: THREE.Group;
  dispose?: () => void;
  arrival: boolean;
  /** Has run a frame (an arrival can still swallow a leave that hasn't). */
  started: boolean;
}

/** A body's offset from rest: lift, scale (height and width) and a turn and tilt about the base. */
interface Pose { lift: number; sy: number; sxz: number; yaw: number; tiltX: number; tiltZ: number; blob: number }
const REST: Pose = { lift: 0, sy: 1, sxz: 1, yaw: 0, tiltX: 0, tiltZ: 0, blob: 1 };

const tmpQ = new THREE.Quaternion(), tmpE = new THREE.Euler(), tmpS = new THREE.Vector3(), tmpP = new THREE.Vector3(), tmpM = new THREE.Matrix4();
const box = new THREE.Box3();

export class Fx {
  /** Leaving objects (out of the picking and reflections) and the dust. */
  readonly group = new THREE.Group();
  /** Off while an island loads: only the player's own edits play. */
  enabled = false;
  /** Set during undo and redo: faster, with less dust. */
  quiet = false;
  /** Bumps when arrivals have all come to rest (the reflections trace the solids again). */
  version = 0;
  private runs = new Map<number, Run>();
  private leaving: Run[] = [];
  private puffs: Puff[] = [];
  private points: THREE.Points;
  private season: SeasonName = 'spring';
  private settledArrivals = false;
  /** Told of each of the player's edits as its effect starts, to be heard (not an undo or redo's: those are quiet). `wait`: seconds until it lands. */
  onEdit?: (how: 'place' | 'move' | 'turn' | 'size' | 'remove', rec: Rec, at: THREE.Vector3, wait: number) => void;
  private chunks: Chunk[] = [];

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MAX_PUFFS * 3), 3));
    g.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(MAX_PUFFS), 1));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(new Float32Array(MAX_PUFFS), 1));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(new Float32Array(MAX_PUFFS * 3), 3));
    this.points = new THREE.Points(g, dustMat);
    this.points.frustumCulled = false;
    this.group.add(this.points);
  }

  setSeason(s: SeasonName) { this.season = s; }

  /** Materials whose dissolving programs were built ahead (see warm). */
  private warmed = new WeakSet<THREE.Material>();
  private warming = false;
  /**
   * Build the dissolve's shader programs for these objects' materials ahead of their first erase, off the frame (with
   * WebGL's parallel shader compile, where there is one). `scene` gives the lights, `target` is what the island is
   * drawn into (the programs depend on both). Programs are kept from then on (see letGo).
   */
  warm(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, target: THREE.WebGLRenderTarget, roots: Iterable<THREE.Object3D>) {
    gl = renderer;
    if (this.warming) return;
    const holder = new THREE.Scene(), copies: THREE.Material[] = [], cut = { value: 1e9 }, band = { value: 0.1 };
    const add = (geometry: THREE.BufferGeometry, m: THREE.Material) => {
      if (this.warmed.has(m)) return;
      this.warmed.add(m);
      const c = dissolving(m, cut, band);
      copies.push(c); holder.add(new THREE.Mesh(geometry, c));
    };
    for (const root of roots) root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || (mesh as THREE.InstancedMesh).isInstancedMesh) return;
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) add(mesh.geometry, m);
      if (mesh.castShadow) add(mesh.geometry, mesh.customDepthMaterial ?? depthBase);
    });
    if (!copies.length) return;
    this.warming = true;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    let ready: Promise<unknown>;
    try { ready = renderer.compileAsync(holder, camera, scene); } finally { renderer.setRenderTarget(prev); }
    ready.catch(() => {}).finally(() => { for (const c of copies) letGo(c); this.warming = false; });
  }

  /** Effects running now (arrivals and departures). */
  get active() { return this.runs.size + this.leaving.length; }
  /** Whether an effect is playing on this object (it's moving, or dissolving in). */
  busy(id: number) { return this.runs.has(id); }

  private time(s: number) { return Math.max(0.02, (this.quiet ? s * F.undoTime : s) / Math.max(0.1, F.speed)); }

  // ---------- for the reflections ----------
  /**
   * Run `fn` (tracing the reflections) with every arriving object at rest, so the water mirrors where it will stand,
   * not its first frame (a building still in the air, a tree a sliver of its height).
   */
  atRest<T>(fn: () => T): T {
    const saved = [...this.runs.values()].map((r) => ({ r, p: r.body.position.clone(), q: r.body.quaternion.clone(), s: r.body.scale.clone() }));
    for (const { r } of saved) { r.body.position.set(0, 0, 0); r.body.quaternion.identity(); r.body.scale.set(1, 1, 1); }
    try { return fn(); } finally { for (const { r, p, q, s } of saved) { r.body.position.copy(p); r.body.quaternion.copy(q); r.body.scale.copy(s); } }
  }
  /** Objects still dissolving away: the water keeps mirroring them until they're gone. */
  leavingSolids() { return this.leaving.map((r) => ({ root: r.body as THREE.Object3D, item: (r.holder!.userData.rec as Rec).item })); }

  // ---------- for the other edit effects (world/bridgeFx) ----------
  /** Are the player's edits playing effects (not while loading)? */
  get playing() { return this.enabled; }
  /** Reduced motion: nothing moves, things only dither in and out. */
  get calm() { return reduced(); }
  /** A tuned time, faster for an undo or redo. */
  seconds(s: number) { return this.time(s); }
  /**
   * Something big meeting the water over the area x0..x1, z0..z1 (at surface height y): droplets thrown up all
   * across it and white foam puffing out at the surface.
   */
  splashOver(x0: number, z0: number, x1: number, z1: number, y: number) {
    const area = Math.max(0.25, (x1 - x0) * (z1 - z0)), drops = this.dust(26 * area), foam = this.dust(10 * area);
    const at = () => [x0 + Math.random() * (x1 - x0), z0 + Math.random() * (z1 - z0)];
    for (let i = 0; i < drops; i++) {
      const [x, z] = at(), a = Math.random() * Math.PI * 2, sp = 0.3 + Math.random() * 0.5;
      this.emit(x, y + 0.03, z, Math.cos(a) * sp, 2.2 + Math.random() * 1.2, Math.sin(a) * sp, 0.6 + Math.random() * 0.25, 3 + Math.random() * 1.5, SPRAY, 1.2, 6);
    }
    for (let i = 0; i < foam; i++) {
      const [x, z] = at(), a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 0.4;
      this.emit(x, y + 0.04, z, Math.cos(a) * sp, 0.12, Math.sin(a) * sp, 0.45 + Math.random() * 0.2, 8 + Math.random() * 4, FOAM, 4);
    }
  }
  /** A little dust where something comes down on the ground. */
  puffAt(x: number, y: number, z: number, n: number) { this.crumbs(new THREE.Vector3(x, y, z), this.dust(n)); }
  /** A pale mote shed by something dissolving away (scaled by TUNE.fx.motes). */
  moteAt(x: number, y: number, z: number) { if (Math.random() < F.motes) this.mote(x, y, z); }
  /** The times things come and go by, as a building does (faster for an undo or redo). */
  get timing() { return { in: this.time(F.buildingIn), out: this.time(F.buildingOut) }; }
  private dust(n: number) { return Math.round((this.quiet ? n / 2 : n) * F.dust); }

  /**
   * A record was added. If the same object left in this same step (a move, a turn, a resize), that
   * departure is cut short and the object glides from where it was instead.
   */
  arrive(rec: Rec, body: THREE.Group, blobs: THREE.Mesh | null, root: THREE.Object3D) {
    const gone = this.leaving.find((r) => r.id === rec.id && !r.started);
    let from: { x: number; z: number; rot: number } | undefined;
    if (gone) {
      from = gone.holder!.userData.rec as Rec;
      this.leaving.splice(this.leaving.indexOf(gone), 1);
      this.free(gone);
    }
    if (!this.enabled) return;
    const p = root.position.clone(), kind = kindOf(rec.item), def = ITEMS[rec.item];
    this.tell(rec, p, kind, from);
    if (this.active >= MAX_ACTIVE) return;
    let run: Omit<Run, 'id' | 'body' | 'blobs' | 'p' | 't' | 'arrival' | 'started'> | null = null;

    // reduced motion: a new thing dithers in where it stands; a moved or turned one is simply there
    if (reduced()) { if (!from) run = this.fade(body, p, true); }
    else if (from) {
      const moved = Math.hypot(rec.x - from.x, rec.z - from.z) > 1e-3, turned = rec.rot !== from.rot;
      if (moved) run = this.lift(rec, p, kind);
      else if (turned && def.rotates) {
        // turn the short way round from where it faced, overshooting a couple of degrees
        let d = ((rec.rot - from.rot) % 4 + 4) % 4; if (d === 3) d = -1;
        const span = -d * Math.PI / 2;
        run = { dur: this.time(F.turn), bursts: [], pose: (u, o) => { o.yaw = span * (1 - settle(u)); } };
      }
      // the same thing in the same place (resized, regrown): no effect
    } else run = this.place(rec, p, kind);
    if (!run) return;
    const prev = this.runs.get(rec.id);
    if (prev) this.finish(prev);
    const next: Run = { ...run, id: rec.id, body, blobs, p, t: 0, arrival: true, started: false };
    this.runs.set(rec.id, next);
    this.apply(next, 0);
  }

  /**
   * A record was removed. Returns true when the effect takes over the holder (it frees it at the end);
   * false means the caller disposes it now.
   */
  retire(rec: Rec, holder: THREE.Group, body: THREE.Group, blobs: THREE.Mesh | null, root: THREE.Object3D, dispose: () => void) {
    const arriving = this.runs.get(rec.id);
    if (arriving) { this.runs.delete(rec.id); arriving.cleanup?.(); this.reset(arriving); }
    if (!this.enabled) return false;
    const kind = kindOf(rec.item), p = root.position.clone();
    if (!this.quiet) this.onEdit?.('remove', rec, p, 0);
    if (this.active >= MAX_ACTIVE) return false;
    holder.userData.rec = rec;
    this.group.add(holder);
    const how = reduced() ? this.fade(body, p, false) : this.leave(rec, p, kind, body);
    const run: Run = { id: rec.id, body, blobs, p, t: 0, holder, dispose, arrival: false, started: false, ...how };
    this.leaving.push(run);
    return true;
  }

  /** An arrival, to be heard when it lands: as its dust is kicked up. */
  private tell(rec: Rec, p: THREE.Vector3, kind: Kind, from?: { x: number; z: number; rot: number }) {
    if (this.quiet || !this.onEdit) return;
    const how = !from ? 'place' : Math.hypot(rec.x - from.x, rec.z - from.z) > 1e-3 ? 'move' : rec.rot !== from.rot ? 'turn' : 'size';
    const drops = kind === 'building' || kind === 'decor';
    this.onEdit(how, rec, p, reduced() ? 0 : how === 'place' ? this.time(arriveTime(kind)) * (drops ? 0.5 : kind === 'water' ? 0.35 : 0) : how === 'move' ? this.time(F.move) * 0.45 : 0);
  }

  /** Seconds a land edit settles over (0: snap, while loading or with reduced motion). */
  get landTime() { return !this.enabled || reduced() ? 0 : this.time(F.landSettle); }

  /** A tile's ground started to settle: a little soil kicked up (dy > 0, raised) or crumbling in (dug). */
  land(x: number, y: number, z: number, dy: number, appeared: boolean) {
    if (!this.enabled || reduced()) return;
    const n = Math.round(this.dust(appeared ? 3 : 2) * F.landDust);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = 0.25 + Math.random() * 0.3, sp = 0.3 + Math.random() * 0.4;
      this.emit(x + Math.cos(a) * r, y + 0.05, z + Math.sin(a) * r, Math.cos(a) * sp, dy > 0 ? 0.4 + Math.random() * 0.3 : 0.15, Math.sin(a) * sp,
        0.4 + Math.random() * 0.3, 5 + Math.random() * 3, DUST);
    }
  }

  /** A tile of land was removed: its patch of ground (as it stood) dissolves in place and crumbles into the void. */
  drop(patch: THREE.BufferGeometry, material: THREE.Material) {
    if (!this.enabled || this.chunks.length >= 64) { patch.dispose(); return; }
    const mesh = new THREE.Mesh(patch, material), box = patch.boundingBox!.clone();
    mesh.castShadow = true;
    const holder = new THREE.Group();
    holder.add(mesh);
    const d = dissolve(holder), fade = reduced();
    if (fade) d.band.value = FADE_BAND;
    this.group.add(holder);
    // the turf's own colour (as tinted on the island), for the green crumbs
    const col = patch.attributes.color as THREE.BufferAttribute, turf = new THREE.Color();
    for (let i = 0; i < col.count; i += 7) turf.r += col.getX(i), turf.g += col.getY(i), turf.b += col.getZ(i);
    turf.multiplyScalar(1 / Math.ceil(col.count / 7));
    this.chunks.push({ mesh, t: 0, dur: this.time(fade ? F.fadeTime : F.landOut), cut: d.cut, box, turf, owed: 0, fade,
      restore: () => { this.group.remove(holder); d.restore(); patch.dispose(); } });
  }

  /** Removed land dissolving, and its crumbs (dt: seconds). */
  private crumble(dt: number) {
    const band = Math.max(0.05, F.dissolveBand);
    this.chunks = this.chunks.filter((k) => {
      k.t += dt;
      const u = Math.min(1, k.t / k.dur), e = u * u * (3 - 2 * u), b = k.box, h = b.max.y - b.min.y;
      if (k.fade) { k.cut.value = b.min.y + (1.35 - 1.7 * u) * FADE_BAND; return u < 1 || (k.restore(), false); }
      k.cut.value = b.max.y + band * 1.4 - (h + 2.8 * band) * e;
      // crumbs shed while it goes, most at first; each drops from where the ground still was
      k.owed += F.landCrumble * 34 * (1.4 - u) * dt * (this.quiet ? 0.5 : 1);
      for (; k.owed >= 1; k.owed--) {
        const x = b.min.x + Math.random() * (b.max.x - b.min.x), z = b.min.z + Math.random() * (b.max.z - b.min.z);
        const turf = Math.random() < 0.35, c = turf ? k.turf : Math.random() < 0.5 ? SOIL : SOIL_DARK;
        const a = Math.random() * Math.PI * 2, sp = Math.random() * 0.25;
        this.emit(x, b.min.y + Math.random() * h - (turf ? 0 : 0.1), z, Math.cos(a) * sp, 0.15 + Math.random() * 0.3, Math.sin(a) * sp,
          0.9 + Math.random() * 0.5, 3 + Math.random() * 2.5, c, 0.6, 5 + Math.random() * 3);
      }
      if (u < 1) return true;
      k.restore();
      return false;
    });
  }

  /** Tuning: play an object's arrival or departure again where it stands (a departure springs back at the end). */
  replay(rec: Rec, body: THREE.Group, blobs: THREE.Mesh | null, root: THREE.Object3D, out: boolean) {
    const prev = this.runs.get(rec.id);
    if (prev) this.finish(prev);
    const p = root.position.clone(), kind = kindOf(rec.item);
    const run = reduced() ? this.fade(body, p, !out) : out ? this.leave(rec, p, kind, body) : this.place(rec, p, kind);
    const next: Run = { ...run, id: rec.id, body, blobs, p, t: 0, arrival: true, started: false };
    this.runs.set(rec.id, next);
    this.apply(next, 0);
  }

  // ---------- the motions ----------

  /**
   * Reduced motion: the object dithers in (or out) evenly where it stands, nothing moving; its ground blob
   * comes and goes with it.
   */
  private fade(body: THREE.Group, p: THREE.Vector3, appear: boolean) {
    const d = dissolve(body);
    d.band.value = FADE_BAND;
    const shown = (u: number) => appear ? -0.35 + 1.7 * u : 1.35 - 1.7 * u;
    d.cut.value = p.y + shown(0) * FADE_BAND;
    return { dur: this.time(F.fadeTime), bursts: [] as Burst[], cleanup: d.restore, pose: (u: number, o: Pose) => {
      d.cut.value = p.y + shown(u) * FADE_BAND;
      o.blob = Math.min(1, Math.max(0.001, shown(u)));
    } };
  }

  /** Arrivals: a building or stone drops in and settles, a tree or plant grows up, a water plant bobs up. */
  private place(rec: Rec, p: THREE.Vector3, kind: Kind) {
    const dur = this.time(arriveTime(kind));
    if (kind === 'building' || kind === 'decor') {
      const h = kind === 'building' ? F.buildingDrop : F.smallDrop, f = 0.5, squash = kind === 'building' ? F.buildingSquash : 0;
      const bursts = [{ at: f, done: false, fire: () => this.ring(rec, p, this.dust(kind === 'building' ? 10 : 3)) }];
      return { dur, bursts, pose: (u: number, o: Pose) => {
        if (u < f) { o.lift = h * (1 - easeIn(u / f)); return; }
        const s = pulse((u - f) / (1 - f)) * squash;
        o.sy = 1 - s; o.sxz = 1 + s / 2;
      } };
    }
    if (kind === 'tree') {
      const bursts = [{ at: 0, done: false, fire: () => this.crumbs(p, this.dust(4)) }];
      return { dur, bursts, pose: (u: number, o: Pose) => {
        o.sy = 0.15 + 0.85 * settle(u);
        o.sxz = 0.6 + 0.4 * settle(Math.max(0, u - 0.12) / 0.88);
        o.blob = o.sxz;
      } };
    }
    if (kind === 'water') {
      const bursts = [{ at: 0.35, done: false, fire: () => this.splash(p, this.dust(3)) }];
      return { dur, bursts, pose: (u: number, o: Pose) => { o.lift = -0.12 * (1 - settle(u)); } };
    }
    // flowers and grass spring up, each a beat apart so a brush stroke ripples
    const stagger = this.time(F.plantStagger), delay = Math.random() * stagger / (dur + stagger);
    return { dur: dur + stagger, bursts: [], pose: (u: number, o: Pose) => {
      const v = Math.max(0, u - delay) / (1 - delay);
      o.sy = Math.max(0.001, settle(v)); o.sxz = 0.7 + 0.3 * settle(v); o.blob = o.sxz;
    } };
  }

  /** A held object put down somewhere else: it lifts a little where it lands and settles. */
  private lift(rec: Rec, p: THREE.Vector3, kind: Kind) {
    const dur = this.time(F.move), f = 0.45, h = kind === 'building' ? F.moveLift : F.moveLift * 0.66;
    const bursts = kind === 'building' || kind === 'decor' ? [{ at: f, done: false, fire: () => this.ring(rec, p, this.dust(kind === 'building' ? 6 : 2)) }] : [];
    return { dur, bursts, pose: (u: number, o: Pose) => {
      if (u < f) { o.lift = h * (1 - easeIn(u / f)); return; }
      const s = pulse((u - f) / (1 - f)) * (kind === 'building' ? F.buildingSquash * 0.66 : 0);
      o.sy = 1 - s; o.sxz = 1 + s / 2;
    } };
  }

  /**
   * Departures: the object dithers away from the top down along a ragged edge, shedding pale motes as the
   * edge passes, its shadow and ground blob going with it. Trees also shed their leaves; a building ends in
   * a ring of dust where its walls met the ground.
   */
  private leave(rec: Rec, p: THREE.Vector3, kind: Kind, body: THREE.Group) {
    const dur = this.time(leaveTime(kind));
    body.updateMatrixWorld(true);
    box.setFromObject(body);
    const y0 = Math.min(box.min.y, p.y), y1 = Math.max(box.max.y, y0 + 0.1), band = Math.max(0.05, F.dissolveBand);
    const x0 = box.min.x, x1 = box.max.x, z0 = box.min.z, z1 = box.max.z;
    const d = dissolve(body);
    // (the ragged edge reaches 0.35 of a band either side: start and end that far out, so nothing goes early or stays)
    const cutAt = (u: number) => y1 + band * 1.4 - (y1 - y0 + 2.8 * band) * (u * u * (3 - 2 * u));
    // motes per second: by how much ground the object covers
    const rate = (8 + 30 * (x1 - x0) * (z1 - z0) / 4) * F.motes * (this.quiet ? 0.5 : 1);
    let owed = 0;
    const bursts: Burst[] = [];
    if (kind === 'tree') bursts.push({ at: 0, done: false, fire: () => this.leaves(p, y1 - p.y, this.dust(16)) });
    if (kind === 'building') bursts.push({ at: 0.72, done: false, fire: () => this.ring(rec, p, this.dust(8)) });
    return {
      dur, bursts, cleanup: d.restore,
      pose: (u: number, o: Pose) => { d.cut.value = cutAt(u); o.blob = 1 - u * u; },
      tick: (u: number, dt: number) => {
        if (kind === 'scatter') return;
        owed += rate * dt;
        const y = cutAt(u) - band * 0.4;
        for (; owed >= 1; owed--) this.mote(x0 + Math.random() * (x1 - x0), Math.max(y0, y), z0 + Math.random() * (z1 - z0));
      },
    };
  }

  // ---------- dust ----------

  private emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number, color: THREE.Color, drag = 4, fall = 0) {
    if (reduced()) return; // (dust and crumbs move: none with reduced motion)
    if (this.puffs.length >= MAX_PUFFS) this.puffs.shift();
    this.puffs.push({ x, y, z, vx, vy, vz, drag, fall, age: 0, life: life * F.dustLife, size: size * F.dustSize, color });
  }

  /** A ring of dust at the ground line, pushed outward from the footprint's edge. */
  private ring(rec: Rec, p: THREE.Vector3, n: number) {
    const def = ITEMS[rec.item];
    const [w, d] = def.grid ? Objects.dims(rec.item, rec.rot, rec) : [def.radius * 2, def.radius * 2];
    for (let i = 0; i < n; i++) {
      const a = (i + Math.random() * 0.6) / n * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
      // a point on the footprint's rim (a rounded box), and outward from it
      const k = Math.min(w / 2 / Math.max(1e-3, Math.abs(cx)), d / 2 / Math.max(1e-3, Math.abs(cz)));
      const sp = 0.7 + Math.random() * 0.6;
      this.emit(p.x + cx * k, p.y + 0.06, p.z + cz * k, cx * sp, 0.25 + Math.random() * 0.3, cz * sp,
        0.55 + Math.random() * 0.3, 7 + Math.random() * 4, DUST);
    }
  }

  /** A pale mote shed where a dissolving edge passes: it drifts up and away. */
  private mote(x: number, y: number, z: number) {
    const a = Math.random() * Math.PI * 2, sp = 0.1 + Math.random() * 0.25;
    this.emit(x, y, z, Math.cos(a) * sp, 0.35 + Math.random() * 0.4, Math.sin(a) * sp, 0.5 + Math.random() * 0.4, 2.5 + Math.random() * 2, MOTE, 1.5);
  }

  /** A few soil crumbs kicked up at the foot. */
  private crumbs(p: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 0.4;
      this.emit(p.x + Math.cos(a) * 0.15, p.y + 0.05, p.z + Math.sin(a) * 0.15, Math.cos(a) * sp, 0.3 + Math.random() * 0.3, Math.sin(a) * sp,
        0.4 + Math.random() * 0.2, 4.5 + Math.random() * 2, DUST);
    }
  }

  /** Leaves (or petals, or snow) shaken from a crown, drifting down. */
  private leaves(p: THREE.Vector3, height: number, n: number) {
    const colors = LEAF[this.season];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * 0.9, y = height * (0.45 + Math.random() * 0.5);
      this.emit(p.x + Math.cos(a) * r, p.y + y, p.z + Math.sin(a) * r, Math.cos(a) * 0.4, 0.1, Math.sin(a) * 0.4,
        0.8 + Math.random() * 0.4, 4 + Math.random() * 2, colors[i % colors.length], 1.2, 1.4);
    }
  }

  /** Droplets where a water plant breaks the surface. */
  private splash(p: THREE.Vector3, n: number) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, sp = 0.35 + Math.random() * 0.3;
      this.emit(p.x, p.y + 0.04, p.z, Math.cos(a) * sp, 0.6 + Math.random() * 0.3, Math.sin(a) * sp, 0.35, 3, SPRAY, 2, 3);
    }
  }

  // ---------- running ----------

  /** Set a body's transform from a pose, pivoting about its base point. */
  private apply(r: Run, u: number) {
    const o = { ...REST };
    r.pose(u, o);
    tmpE.set(o.tiltX, o.yaw, o.tiltZ, 'YXZ');
    tmpQ.setFromEuler(tmpE);
    tmpS.set(o.sxz, o.sy, o.sxz);
    // T = p + lift - R·S·p, so the base point stays put (plus the lift)
    tmpM.compose(tmpP.set(0, 0, 0), tmpQ, tmpS);
    const rp = r.p.clone().applyMatrix4(tmpM);
    r.body.position.set(r.p.x - rp.x, r.p.y - rp.y + o.lift, r.p.z - rp.z);
    r.body.quaternion.copy(tmpQ);
    r.body.scale.copy(tmpS);
    if (r.blobs) r.blobs.scale.set(Math.max(0.001, o.blob), 1, Math.max(0.001, o.blob));
  }

  private reset(r: Run) {
    r.body.position.set(0, 0, 0); r.body.quaternion.identity(); r.body.scale.set(1, 1, 1);
    r.blobs?.scale.set(1, 1, 1);
  }

  private finish(r: Run) {
    r.cleanup?.(); r.cleanup = undefined;
    if (r.arrival) { this.runs.delete(r.id); this.reset(r); this.settledArrivals = true; }
    else this.free(r);
  }

  private free(r: Run) {
    r.cleanup?.(); r.cleanup = undefined;
    if (r.holder) this.group.remove(r.holder);
    r.dispose?.();
  }

  /** End every effect at once: what's arriving is there, what's leaving is gone, and the dust with them. */
  still() {
    for (const r of [...this.runs.values()]) this.finish(r);
    for (const r of this.leaving) this.free(r);
    for (const k of this.chunks) k.restore();
    this.leaving = []; this.chunks = []; this.puffs = [];
  }

  /** `px`: render pixels per art pixel. */
  update(dt: number, px: number) {
    dt = Math.max(0, dt) * F.slowMotion;
    dustMat.uniforms.uPx.value = px;
    const step = (r: Run) => {
      r.started = true;
      r.t += dt;
      const u = Math.min(1, r.t / r.dur);
      for (const b of r.bursts) if (!b.done && u >= b.at) { b.done = true; b.fire(); }
      r.tick?.(u, dt);
      if (u >= 1) return true;
      this.apply(r, u);
      return false;
    };
    for (const r of [...this.runs.values()]) if (step(r)) this.finish(r);
    // (a departure over: what the water mirrors changes too)
    this.leaving = this.leaving.filter((r) => { if (!step(r)) return true; this.free(r); this.version++; return false; });
    if (this.chunks.length) this.crumble(dt);
    if (this.settledArrivals && !this.runs.size) { this.settledArrivals = false; this.version++; }

    // dust: drifts out, slows, rises (or falls, for leaves and droplets) and dithers away
    const g = this.points.geometry;
    const P = g.attributes.position as THREE.BufferAttribute, L = g.attributes.aLife as THREE.BufferAttribute;
    const S = g.attributes.aSize as THREE.BufferAttribute, C = g.attributes.aColor as THREE.BufferAttribute;
    this.puffs = this.puffs.filter((q) => (q.age += dt) < q.life);
    this.puffs.forEach((q, i) => {
      const k = Math.exp(-q.drag * dt);
      q.vx *= k; q.vz *= k; q.vy = q.vy * k - q.fall * dt;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
      P.setXYZ(i, q.x, q.y, q.z); L.setX(i, q.age / q.life); S.setX(i, q.size); C.setXYZ(i, q.color.r, q.color.g, q.color.b);
    });
    g.setDrawRange(0, this.puffs.length);
    this.points.visible = this.puffs.length > 0;
    P.needsUpdate = L.needsUpdate = S.needsUpdate = C.needsUpdate = true;
  }
}

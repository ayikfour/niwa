import * as THREE from 'three';
import type { Model } from '../objects/build';
import { ITEMS, type ItemId } from '../objects/catalog';
import { makeRng } from '../render/shared';
import { CALM_MODELS } from '../objects/calmBuild';
import { BIG_TREES, type CalmLayers } from '../render/style';
import type { Season } from './seasons';
import { HALF, N, Surface, World } from './world';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** One placed object. Everything needed to rebuild it exactly (the seed picks its variant). */
export interface Rec { id: number; item: ItemId; x: number; z: number; rot: number; seed: number }
export interface Check { ok: boolean; clears: Rec[] }

const tmpV = new THREE.Vector3();

// ---------- calm prototype: soft occlusion blobs on the ground ----------
// Multiplied over whatever is already drawn; overlapping blobs compound, so woods get a darker floor.
// The mesh is a grid draped over the terrain (so it never hangs out past a ledge); uK scales the falloff
// per mesh for the bigger-trees layer.
const BLOB_MAT = new THREE.ShaderMaterial({
  uniforms: { uColor: { value: new THREE.Color('#4f5d74') }, uK: { value: 1 } },
  vertexShader: 'attribute float aStr; attribute vec2 aOff; varying vec2 vOff; varying float vS; void main(){ vOff = aOff; vS = aStr; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `uniform vec3 uColor; uniform float uK; varying vec2 vOff; varying float vS;
    void main(){ float r = length(vOff) / uK; float a = vS * (1.0 - smoothstep(0.15, 1.0, r));
      if (a < 0.003) discard;
      gl_FragColor = vec4(mix(vec3(1.0), uColor, a), 1.0); }`,
  transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});
/** Blobs per item: [radius x, radius z, strength]. A tight contact shadow plus, for trees, a wide soft canopy one. */
function blobsFor(item: ItemId): [number, number, number][] {
  switch (item) {
    case 'oak': return [[0.55, 0.55, 0.55], [1.5, 1.5, 0.3]];
    case 'pine': return [[0.5, 0.5, 0.5], [1.15, 1.15, 0.28]];
    case 'bush': return [[0.65, 0.65, 0.45]];
    case 'rock': return [[0.5, 0.5, 0.4]];
    case 'cottage': return [[1.9, 1.7, 0.32]];
    case 'barn': return [[1.6, 2.2, 0.32]];
    case 'well': return [[0.6, 0.6, 0.38]];
    case 'lantern': return [[0.28, 0.28, 0.35]];
    default: return [];
  }
}
const BLOB_STEP = 0.25; // grid spacing (world units) of the draped blob mesh

/** Blob geometry for a record, draped over the land, in coordinates relative to the record's (x, z). */
function blobGeo(rec: Rec, world: World) {
  const list = blobsFor(rec.item);
  if (!list.length) return null;
  const kMax = CALM_MODELS[rec.item]?.tree ? BIG_TREES : 1, swap = ITEMS[rec.item].rotates && rec.rot % 2 === 1;
  const parts = list.map(([rx0, rz0, str]) => {
    const [rx, rz] = swap ? [rz0, rx0] : [rx0, rz0], ex = rx * kMax, ez = rz * kMax;
    const g = new THREE.PlaneGeometry(ex * 2, ez * 2, Math.ceil(ex * 2 / BLOB_STEP), Math.ceil(ez * 2 / BLOB_STEP)).rotateX(-Math.PI / 2);
    const p = g.attributes.position, off: number[] = [], st: number[] = [];
    for (let i = 0; i < p.count; i++) {
      const ox = p.getX(i), oz = p.getZ(i), [tx, tz] = world.tileAt(rec.x + ox, rec.z + oz), inside = world.inBounds(tx, tz);
      p.setY(i, inside ? world.heightAt(rec.x + ox, rec.z + oz) + 0.012 : 0);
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
  m.raycast = () => {}; m.renderOrder = 1; m.frustumCulled = false; m.userData.k = 1;
  m.onBeforeRender = () => { BLOB_MAT.uniforms.uK.value = m.userData.k; BLOB_MAT.uniformsNeedUpdate = true; };
  return m;
}

export const newSeed = () => Math.floor(Math.random() * 2 ** 31);

/** Everything the player has placed on the island, plus the rules for where things may go. */
export class Objects {
  readonly group = new THREE.Group();
  private live = new Map<number, { rec: Rec; model: Model; holder: THREE.Group; calm: Model | null; blobs: THREE.Mesh | null }>();
  private hidden = new Set<number>();
  /** Tile → id of the grid object standing on it (0 = free). */
  private occ = new Int32Array(N * N);
  private nextId = 1;
  /** Called when a grid object (building) appears or disappears, so grass tufts can be rebuilt. */
  onGridChange?: () => void;

  constructor(private world: World, private season: Season) {}

  get records() { return [...this.live.values()].map((l) => l.rec); }
  get count() { return this.live.size; }
  has(id: number) { return this.live.has(id); }
  get(id: number) { return this.live.get(id)?.rec; }
  occupied(tx: number, tz: number) { return this.occ[this.world.idx(tx, tz)] !== 0; }
  private blockedBy(tx: number, tz: number, ignore: number) { const o = this.occ[this.world.idx(tx, tz)]; return o !== 0 && o !== ignore; }

  rec(item: ItemId, x: number, z: number, rot = 0, seed = newSeed()): Rec { return { id: this.nextId++, item, x, z, rot, seed }; }

  // ---------- grid geometry ----------
  static dims(item: ItemId, rot: number): [number, number] {
    const g = ITEMS[item].grid ?? [1, 1];
    return rot % 2 ? [g[1], g[0]] : [g[0], g[1]];
  }
  /** Centre of a grid item whose footprint is centred on tile (tx, tz). */
  static snap(item: ItemId, tx: number, tz: number, rot: number): [number, number] {
    const [w, d] = Objects.dims(item, rot), ax = tx - Math.floor((w - 1) / 2), az = tz - Math.floor((d - 1) / 2);
    return [ax - HALF + w / 2, az - HALF + d / 2];
  }
  /** Tiles covered by a grid item centred at (x, z). */
  static footprint(item: ItemId, x: number, z: number, rot: number) {
    const [w, d] = Objects.dims(item, rot), ax = Math.round(x + HALF - w / 2), az = Math.round(z + HALF - d / 2);
    const tiles: [number, number][] = [];
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) tiles.push([ax + i, az + j]);
    return tiles;
  }

  /** Snap a free centre position to the nearest valid grid-aligned centre for this item. */
  static snapCenter(item: ItemId, x: number, z: number, rot: number): [number, number] {
    const [w, d] = Objects.dims(item, rot), ax = Math.round(x + HALF - w / 2), az = Math.round(z + HALF - d / 2);
    return [ax - HALF + w / 2, az - HALF + d / 2];
  }

  // ---------- rules ----------
  /** Can `item` go at (x, z)? `ignore` is an object being moved (it doesn't block itself). */
  check(item: ItemId, x: number, z: number, rot: number, ignore = 0): Check {
    const def = ITEMS[item], W = this.world, no = { ok: false, clears: [] };
    if (def.grid) {
      const tiles = Objects.footprint(item, x, z, rot), [t0x, t0z] = tiles[0];
      if (!W.inBounds(t0x, t0z)) return no;
      const lv = W.level(t0x, t0z);
      for (const [tx, tz] of tiles) {
        if (!W.inBounds(tx, tz) || W.level(tx, tz) !== lv || W.surface(tx, tz) === Surface.Water || W.hasFence(tx, tz) || this.blockedBy(tx, tz, ignore)) return no;
      }
      // Buildings sweep away the foliage in their way (it comes back on undo).
      const [w, d] = Objects.dims(item, rot), clears: Rec[] = [];
      for (const { rec } of this.live.values()) {
        const r = ITEMS[rec.item];
        if (r.grid || rec.id === ignore) continue;
        if (Math.abs(rec.x - x) < w / 2 + r.radius * 0.3 && Math.abs(rec.z - z) < d / 2 + r.radius * 0.3) clears.push(rec);
      }
      return { ok: true, clears };
    }
    // scatter
    const [tx, tz] = W.tileAt(x, z);
    if (!W.inBounds(tx, tz)) return no;
    const s = W.surface(tx, tz);
    if (s === Surface.Water || (def.grass && s !== Surface.Grass)) return no;
    if (W.hasFence(tx, tz) && item !== 'flowers' && item !== 'tallGrass') return no; // only small plants grow between rails
    // keep clear of buildings, including the canopy's lean over them
    const r = def.radius * 0.55;
    for (const [ox, oz] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
      const [qx, qz] = W.tileAt(x + ox, z + oz);
      if (W.inBounds(qx, qz) && this.blockedBy(qx, qz, ignore)) return no;
    }
    // stay inside the island and off step edges for the trunk
    if (Math.abs(x) > HALF - 0.12 || Math.abs(z) > HALF - 0.12) return no;
    for (const { rec } of this.live.values()) {
      const o = ITEMS[rec.item];
      if (o.grid || rec.id === ignore) continue;
      if (Math.hypot(rec.x - x, rec.z - z) < (o.radius + def.radius) * 0.6) return no;
    }
    return { ok: true, clears: [] };
  }

  // ---------- models ----------
  /** Build the model for a record, positioned in the world (also used for the placement ghost). */
  build(rec: Rec): Model {
    const m = ITEMS[rec.item].build(makeRng(rec.seed));
    this.place(m.root, rec);
    m.recolor(this.season);
    return m;
  }

  /** Put a model's root where a record says (ground height, rotation). */
  place(root: THREE.Object3D, rec: Pick<Rec, 'item' | 'x' | 'z' | 'rot'>) {
    const def = ITEMS[rec.item];
    let y: number;
    if (def.grid) { const [tx, tz] = Objects.footprint(rec.item, rec.x, rec.z, rec.rot)[0]; y = this.world.inBounds(tx, tz) ? this.world.topY(tx, tz) : 0; }
    else y = this.world.heightAt(rec.x, rec.z);
    root.position.set(rec.x, y, rec.z);
    root.rotation.y = def.rotates ? rec.rot * Math.PI / 2 : 0;
  }

  add(rec: Rec) {
    if (this.live.has(rec.id)) return;
    const model = this.build(rec), holder = new THREE.Group();
    holder.userData.id = rec.id;
    holder.add(model.root);
    // calm prototype: a calm twin from the same seed, plus ground blobs; shown per render pass by setStyle
    const cm = CALM_MODELS[rec.item];
    const calm = cm ? cm.build(makeRng(rec.seed)) : null;
    if (calm) { this.place(calm.root, rec); calm.recolor(this.season); calm.root.visible = false; holder.add(calm.root); }
    const blobs = makeBlobs(rec, this.world);
    if (blobs) { blobs.position.set(rec.x, 0, rec.z); blobs.visible = false; holder.add(blobs); }
    holder.visible = !this.hidden.has(rec.id);
    this.group.add(holder);
    this.live.set(rec.id, { rec, model, holder, calm, blobs });
    this.nextId = Math.max(this.nextId, rec.id + 1);
    if (ITEMS[rec.item].grid) {
      for (const [tx, tz] of Objects.footprint(rec.item, rec.x, rec.z, rec.rot)) this.occ[this.world.idx(tx, tz)] = rec.id;
      this.onGridChange?.();
    }
  }

  remove(id: number) {
    const l = this.live.get(id);
    if (!l) return;
    this.group.remove(l.holder);
    l.model.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    l.calm?.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    l.blobs?.geometry.dispose();
    this.live.delete(id);
    if (ITEMS[l.rec.item].grid) {
      for (const [tx, tz] of Objects.footprint(l.rec.item, l.rec.x, l.rec.z, l.rec.rot)) this.occ[this.world.idx(tx, tz)] = 0;
      this.onGridChange?.();
    }
  }

  /** Re-seat every object on the ground after the land changed. */
  reposition() {
    for (const { rec, model, calm, blobs } of this.live.values()) {
      this.place(model.root, rec);
      if (calm) this.place(calm.root, rec);
      if (blobs) this.placeBlobs(blobs, rec);
    }
  }

  /** Blobs sit at the record's (x, z) with heights baked in; re-drape them when the land changes. */
  private placeBlobs(m: THREE.Mesh, rec: Rec) {
    m.position.set(rec.x, 0, rec.z);
    const g = blobGeo(rec, this.world);
    if (g && g !== m.geometry) { m.geometry.dispose(); m.geometry = g; }
  }

  /** The largest scale (up to BIG_TREES) at which a tree's canopy stays clear of buildings. */
  private fitScale(rec: Rec) {
    const rc = ITEMS[rec.item].radius * 2;
    for (let k = BIG_TREES; k > 1; k -= 0.05) {
      let clear = true;
      for (let a = 0; a < 8 && clear; a++) {
        const [tx, tz] = this.world.tileAt(rec.x + Math.cos(a * Math.PI / 4) * rc * k * 0.85, rec.z + Math.sin(a * Math.PI / 4) * rc * k * 0.85);
        if (this.world.inBounds(tx, tz) && this.occupied(tx, tz)) clear = false;
      }
      if (clear) return k;
    }
    return 1;
  }

  /**
   * Calm prototype: dress every object for one render pass. `null` = the current look; otherwise the
   * calm layers decide which model shows, whether trees are scaled up, and whether ground blobs show.
   */
  setStyle(L: CalmLayers | null) {
    for (const { rec, model, calm, blobs } of this.live.values()) {
      const cm = CALM_MODELS[rec.item];
      const useCalm = !!(L && calm && cm && L[cm.layer]);
      // only items with a calm twin swap (flowers hide their own root in autumn and winter)
      if (calm) { model.root.visible = !useCalm; calm.root.visible = useCalm; }
      const k = L && L.bigTrees && cm?.tree ? this.fitScale(rec) : 1;
      model.root.scale.setScalar(k); calm?.root.scale.setScalar(k);
      if (blobs) { blobs.visible = !!(L && L.ao); blobs.userData.k = k; }
    }
  }

  /** Temporarily hide objects (the one being moved, plants a building would sweep away). */
  setHidden(ids: Iterable<number>) {
    this.hidden = new Set(ids);
    for (const [id, l] of this.live) l.holder.visible = !this.hidden.has(id);
  }

  clear() { for (const id of [...this.live.keys()]) this.remove(id); this.nextId = 1; }

  /** What the cursor is over: a solid mesh first, then the nearest small scatter item (flowers, grass) or building tile. */
  pick(ray: THREE.Raycaster, ground: THREE.Vector3 | null): Rec | null {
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
   * Night light sources in world space, written into `out` as (x, y, z, radius): lanterns throw a
   * wide pool, windows a smaller one. Returns how many were written.
   */
  lights(out: THREE.Vector4[]) {
    let n = 0;
    for (const { rec, model, holder } of this.live.values()) {
      if (!holder.visible) continue;
      for (const p of model.lights) {
        if (n >= out.length) return n;
        const w = model.root.localToWorld(tmpV.copy(p));
        out[n++].set(w.x, w.y, w.z, rec.item === 'lantern' ? 2.8 : 2.1);
      }
    }
    return n;
  }

  /** World positions of chimney tops (for smoke). */
  chimneys(out: THREE.Vector3[] = []) {
    out.length = 0;
    for (const { model, holder } of this.live.values()) if (holder.visible && model.chimney) out.push(model.root.localToWorld(model.chimney.clone()));
    return out;
  }

  setSeason(s: Season) {
    this.season = s;
    for (const { model, calm } of this.live.values()) { model.recolor(s); calm?.recolor(s); }
  }
}

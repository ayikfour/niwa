import * as THREE from 'three';
import { batchedSway } from '../render/shared';
import { HALF } from './world';

/**
 * Drawing many objects at once. Each placed object is its own handful of meshes, a draw call (and a shadow one)
 * apiece: a full island ran to thousands a frame. Objects at rest are merged, area by area, into one mesh per
 * material; their own meshes move to MERGED_LAYER, which no camera draws but picking still sees.
 *
 * The moment anything about a merged object changes (it's moved, regrown, hidden, rides settling land, an edit
 * effect plays on it, a season shows or hides a part of it) its own meshes come back and its triangles in the
 * merged mesh are folded away to nothing: a few numbers written, no merging again. An area is merged again (its
 * holes closed, what came to rest in it taken in) once it's been quiet a little while, a few milliseconds a frame
 * until it's done, the old meshes drawn meanwhile.
 */
export const MERGED_LAYER = 31;
/** Seconds an area waits after the last change in it before it's merged again. */
const QUIET = 0.5;
/** Milliseconds a frame spent merging (at least one step a frame while there's work). */
const BUDGET = 3;
/** Most vertices merged into one mesh: a bigger share of a material is split, so no one step takes long. */
const MAX_VERTS = 12000;

/** What of an object can be merged: its model and its ground blobs, where it stands. */
export interface Batchable { id: number; x: number; z: number; parts: (THREE.Object3D | null)[] }

/**
 * A merged mesh, and the stretch of its triangles (start and count in its index) each object has in it. It's kept
 * small: its vertices and index live only on the graphics card once they're sent (it's sent at once, even off
 * screen), normals and colours in 16 bits, near the mesh's own origin (its first object's place), and the meshes
 * merged into it let go of their own copies on the card while they're hidden and keep their normals and colours
 * here in 16 bits too. (A crown's base stays in full floats: in half
 * ones a tree sways a hair differently merged than on its own.)
 */
interface Merged {
  mesh: THREE.Mesh; slots: Map<number, [number, number]>; /** 32-bit index (over 65,536 vertices). */ wide: boolean;
  /** What it was merged from (its group's key and objects), while none of them has been folded out of it. */ sig?: string;
}
/**
 * What a season might change of a merged object: whether each of its parts (meshes and what holds them) showed,
 * and the version of each of its meshes' colours.
 */
interface Look { nodes: THREE.Object3D[]; shown: boolean[]; colours: THREE.BufferAttribute[]; vers: number[] }
interface Area { members: Set<number>; meshes: Merged[]; waiting: Set<number>; holes: number; quietAt: number }
interface Part { mesh: THREE.Mesh; sway: boolean; id: number }
/** Meshes merged into one, and how many vertices that makes. */
interface Group { key: string; parts: Part[]; verts: number }
/** An area being merged again: who's in it, and the meshes made so far. */
interface Job {
  key: number; ids: Set<number>; lost: Set<number>; groups: Group[]; next: number; made: Merged[];
  hid: Map<number, THREE.Mesh[]>; looks: Map<number, Look>;
}

const DEFAULT_BEFORE_RENDER = THREE.Object3D.prototype.onBeforeRender;
/** A geometry's attribute layout (what may share a buffer with it), or null when it can't be merged. */
const layouts = new WeakMap<THREE.BufferGeometry, string | null>();
const SQUEEZED = new Set(['normal', 'color']);
/**
 * A hidden mesh's own normals and colours, squeezed to 16 bits the way merging squeezes them (so merging it again
 * makes the same mesh, and drawn on its own it looks the same): about a third of what an object keeps. In place,
 * not new attributes, since the batch watches the colour attribute itself for a recolour; colours outside 0..1 are
 * left as they are.
 */
function squeeze(g: THREE.BufferGeometry) {
  const nrm = g.attributes.normal as THREE.BufferAttribute | undefined, col = g.attributes.color as THREE.BufferAttribute | undefined;
  if (nrm && !(nrm as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && nrm.itemSize === 3 && nrm.array instanceof Float32Array) {
    const a = nrm.array, q = new Int16Array(a.length);
    for (let i = 0; i < a.length; i += 3) {
      const l = Math.hypot(a[i], a[i + 1], a[i + 2]) || 1;
      q[i] = Math.round(a[i] / l * 32767); q[i + 1] = Math.round(a[i + 1] / l * 32767); q[i + 2] = Math.round(a[i + 2] / l * 32767);
    }
    nrm.array = q; nrm.normalized = true;
  }
  if (col && !(col as unknown as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute && col.itemSize === 3 && col.array instanceof Float32Array && col.array.every((v) => v >= 0 && v <= 1)) {
    const a = col.array, q = new Uint16Array(a.length);
    for (let i = 0; i < a.length; i++) q[i] = Math.round(a[i] * 65535);
    col.array = q; col.normalized = true;
  }
}

function layoutOf(g: THREE.BufferGeometry) {
  let k = layouts.get(g);
  if (k !== undefined) return k;
  k = null;
  const names = Object.keys(g.attributes).sort();
  // (face groups only matter to a mesh of many materials, which isn't merged: a box's or a cylinder's are let be)
  const ok = names.includes('position') && !names.includes('aCorner') && !Object.keys(g.morphAttributes).length
    && g.drawRange.start === 0 && g.drawRange.count === Infinity
    && names.every((n) => !(g.attributes[n] as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute);
  // (normals and colours merge from full or 16-bit alike: see squeeze)
  if (ok) k = names.map((n) => { const a = g.attributes[n] as THREE.BufferAttribute; return SQUEEZED.has(n) && a.itemSize === 3 ? `${n}:3:q` : `${n}:${a.itemSize}:${a.array.constructor.name}:${a.normalized ? 1 : 0}`; }).join(',');
  layouts.set(g, k);
  return k;
}

/** Whether a mesh can be merged, and how: null when it can't (it's drawn on its own). */
function mergeable(mesh: THREE.Mesh, id: number): Part | null {
  const mat = mesh.material;
  if (!mesh.isMesh || Array.isArray(mat) || (mesh as THREE.InstancedMesh).isInstancedMesh || (mesh as THREE.SkinnedMesh).isSkinnedMesh) return null;
  if (mesh.onBeforeRender !== DEFAULT_BEFORE_RENDER || mat.userData.batch === false) return null;
  // (a shader of the scene's own is only merged when it says it can be: it may read where the model stands)
  if ((mat as THREE.ShaderMaterial).isShaderMaterial && mat.userData.batch !== true) return null;
  if (!layoutOf(mesh.geometry)) return null;
  const sway = !!mat.userData.sway;
  if (sway) {
    // a crown bends in its tree's own frame: merged only when that frame is just moved and scaled alike
    const e = mesh.matrixWorld.elements, s = e[0], t = 1e-5 * Math.abs(s);
    if (s <= 0 || Math.abs(e[5] - s) > t || Math.abs(e[10] - s) > t || Math.abs(e[1]) > t || Math.abs(e[2]) > t || Math.abs(e[4]) > t || Math.abs(e[6]) > t || Math.abs(e[8]) > t || Math.abs(e[9]) > t) return null;
  }
  return { mesh, sway, id };
}
/** Whether a mesh shows, as far up as `top` (the part it belongs to). */
function shows(o: THREE.Object3D, top: THREE.Object3D) {
  for (let q: THREE.Object3D | null = o; q; q = q === top ? null : q.parent) if (!q.visible) return false;
  return true;
}
/** Whether an object looks other than when it was merged. */
function changed(l: Look) {
  for (let i = 0; i < l.nodes.length; i++) if (l.nodes[i].visible !== l.shown[i]) return true;
  for (let i = 0; i < l.colours.length; i++) if (l.colours[i].version !== l.vers[i]) return true;
  return false;
}

export class Batch {
  /** The merged meshes (in the scene with the objects). */
  readonly group = new THREE.Group();
  private areas = new Map<number, Area>();
  /** Merged objects: the area each is in, its meshes moved out of sight, and how it looked then. */
  private merged = new Map<number, { area: number; hid: THREE.Mesh[]; look: Look }>();
  /** Objects at rest, not yet merged: their parts, as last told. */
  private resting = new Map<number, Batchable>();
  /** Each object's parts, for merging its area again. */
  private parts = new Map<number, Batchable>();
  private job: Job | null = null;
  /** Off: every object is drawn on its own (for comparing). */
  private on = true;
  /**
   * An area's side (world units): bigger merges into fewer meshes, smaller lets the camera skip more of what's out
   * of view and is merged again sooner.
   */
  private side = 16;

  constructor() { this.group.name = 'merged objects'; }

  get enabled() { return this.on; }
  set enabled(v: boolean) {
    if (v === this.on) return;
    this.on = v;
    if (!v) this.reset();
  }
  get areaSize() { return this.side; }
  set areaSize(v: number) { if (v !== this.side) { this.reset(); this.side = v; } }
  /** Everything drawn on its own again, nothing merged. */
  private reset() {
    for (const id of [...this.merged.keys()]) this.release(id);
    this.job = null; this.resting.clear(); this.parts.clear();
    for (const a of this.areas.values()) for (const m of a.meshes) this.drop(m);
    this.areas.clear();
  }

  private areaOf(x: number, z: number) { return Math.floor((x + HALF) / this.side) + 64 * Math.floor((z + HALF) / this.side); }
  private area(key: number) {
    let a = this.areas.get(key);
    if (!a) this.areas.set(key, a = { members: new Set(), meshes: [], waiting: new Set(), holes: 0, quietAt: 0 });
    return a;
  }

  /** Whether this object, at rest, is news (not merged, nor waiting to be). */
  wants(id: number) { return this.on && !this.merged.has(id) && !this.resting.has(id) && !this.job?.ids.has(id); }
  /** This object is at rest, as `b` (`now`: seconds): it's merged in with its area's next merging. */
  rest(b: Batchable, now: number) {
    if (!this.wants(b.id)) return;
    this.resting.set(b.id, b);
    const a = this.area(this.areaOf(b.x, b.z));
    a.waiting.add(b.id); a.quietAt = now + QUIET;
  }
  /** This object isn't at rest (or is gone): drawn on its own again, at once. */
  release(id: number) {
    const was = this.resting.get(id);
    if (was) { this.resting.delete(id); this.areas.get(this.areaOf(was.x, was.z))?.waiting.delete(id); }
    if (this.job?.ids.has(id)) this.job.lost.add(id);
    const m = this.merged.get(id);
    if (!m) return;
    this.merged.delete(id);
    for (const mesh of m.hid) mesh.layers.set(0);
    const a = this.areas.get(m.area)!;
    a.members.delete(id); a.holes++; a.quietAt = performance.now() / 1000 + QUIET;
    for (const mm of a.meshes) fold(mm, id);
  }
  /** Look again at merged objects whose looks may have changed (a season): what changed is let go, merged again later. */
  recheck() {
    for (const [id, m] of this.merged) if (changed(m.look)) this.release(id);
  }

  /** Merge what's due (`now`: seconds), a few milliseconds' worth. */
  flush(now: number) {
    const began = performance.now();
    do {
      if (!this.job) {
        let due: number | null = null;
        for (const [key, a] of this.areas) if ((a.waiting.size || a.holes) && now >= a.quietAt) { due = key; break; }
        if (due === null) return;
        this.job = this.start(due);
      }
      if (this.step(this.job)) this.job = null;
      // (another step only if it looks like it fits: about 0.1 ms a thousand vertices)
    } while (performance.now() - began + 0.1 * (this.job?.groups[this.job.next]?.verts ?? 0) / 1000 < BUDGET);
  }

  /** Begin merging an area again: its members and what came to rest in it, their meshes sorted by what they can share. */
  private start(key: number): Job {
    const a = this.areas.get(key)!, ids = new Set(a.members), job: Job = { key, ids, lost: new Set(), groups: [], next: 0, made: [], hid: new Map(), looks: new Map() };
    for (const id of a.waiting) { const b = this.resting.get(id); if (b) { this.resting.delete(id); this.parts.set(id, b); ids.add(id); } }
    a.waiting.clear();
    const groups = new Map<string, Group[]>();
    for (const id of ids) {
      const b = this.parts.get(id)!, hid: THREE.Mesh[] = [], look: Look = { nodes: [], shown: [], colours: [], vers: [] };
      for (const p of b.parts) {
        if (!p) continue;
        p.updateWorldMatrix(true, true);
        p.traverse((o) => {
          look.nodes.push(o); look.shown.push(o.visible);
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const c = mesh.geometry.attributes.color as THREE.BufferAttribute | undefined;
          if (c) { look.colours.push(c); look.vers.push(c.version); }
          const part = shows(mesh, p) ? mergeable(mesh, id) : null;
          if (!part) return;
          const mat = mesh.material as THREE.Material, verts = mesh.geometry.attributes.position.count;
          const k = `${mat.uuid}|${mesh.customDepthMaterial?.uuid ?? ''}|${mesh.castShadow ? 1 : 0}${mesh.receiveShadow ? 1 : 0}|${mesh.renderOrder}|${layoutOf(mesh.geometry)}`;
          // (an object's meshes of one material keep together, so it's one stretch of one merged mesh)
          const list = groups.get(k) ?? groups.set(k, []).get(k)!;
          let g = list[list.length - 1];
          if (!g || (g.verts + verts > MAX_VERTS && g.parts[g.parts.length - 1].id !== id)) list.push(g = { key: k, parts: [], verts: 0 });
          g.parts.push(part); g.verts += verts;
          hid.push(mesh);
        });
      }
      job.hid.set(id, hid); job.looks.set(id, look);
    }
    job.groups = [...groups.values()].flat();
    return job;
  }
  /**
   * Merge the job's next group; true once it's all done and put in place of the area's old meshes. A group just as
   * it was (the same objects, none of them folded out since) keeps its mesh: an edit remakes only what it touched.
   */
  private step(job: Job) {
    if (job.next < job.groups.length) {
      const g = job.groups[job.next++], sig = `${g.key}#${[...new Set(g.parts.map((p) => p.id))].join(',')}`;
      const kept = this.area(job.key).meshes.find((m) => m.sig === sig && !job.made.includes(m));
      const m = kept ?? mergeParts(g.parts);
      m.sig = sig; job.made.push(m);
      return false;
    }
    const a = this.area(job.key);
    for (const m of a.meshes) if (!job.made.includes(m)) this.drop(m);
    a.meshes = job.made; a.members.clear(); a.holes = 0;
    for (const m of job.made) if (m.mesh.parent !== this.group) this.group.add(m.mesh);
    for (const id of job.ids) {
      // (what left while it was being merged is folded away straight off)
      if (job.lost.has(id)) { for (const m of job.made) fold(m, id); continue; }
      const old = this.merged.get(id);
      if (old) for (const mesh of old.hid) mesh.layers.set(0);
      const hid = job.hid.get(id)!;
      // (a hidden mesh's copy on the card is let go: it's sent again if it's ever drawn on its own again)
      for (const mesh of hid) { mesh.layers.set(MERGED_LAYER); mesh.geometry.dispose(); squeeze(mesh.geometry); }
      this.merged.set(id, { area: job.key, hid, look: job.looks.get(id)! });
      a.members.add(id);
    }
    for (const id of [...this.parts.keys()]) if (!this.merged.has(id)) this.parts.delete(id);
    return true;
  }
  private drop(m: Merged) { this.group.remove(m.mesh); m.mesh.geometry.dispose(); }

  /** How many meshes stand for how many objects (for the stats). */
  get counts() { let meshes = 0; for (const a of this.areas.values()) meshes += a.meshes.length; return { objects: this.merged.size, meshes }; }
}

/** Zeros, only ever zeros: what a folded stretch of an index is sent from (grown to the longest index asked for). */
let zeros = new ArrayBuffer(0);
/** An index's worth of zeros, as long as the index (three won't send from an array of another size), made of nothing new. */
function zeroIndex(wide: boolean, count: number) {
  const bytes = count * (wide ? 4 : 2);
  if (zeros.byteLength < bytes) zeros = new ArrayBuffer(bytes);
  return wide ? new Uint32Array(zeros, 0, count) : new Uint16Array(zeros, 0, count);
}
/**
 * Fold an object's triangles in a merged mesh away to nothing (they all become vertex 0). The index isn't kept here
 * once it's on the card, so the stretch goes up from the shared zeros (and the index lets go of them once it's sent).
 */
function fold(m: Merged, id: number) {
  const s = m.slots.get(id);
  if (!s) return;
  m.slots.delete(id); m.sig = undefined;
  const index = m.mesh.geometry.index!, [start, count] = s;
  // (an index still here, not sent yet, is folded as it is)
  const arr = index.array as Uint16Array | Uint32Array | null;
  if (arr) arr.fill(0, start, start + count);
  else (index as { array: unknown }).array = zeroIndex(m.wide, index.count);
  index.addUpdateRange(start, count); index.needsUpdate = true;
}

const m4 = new THREE.Matrix4(), n3 = new THREE.Matrix3();
/** Once a vertex attribute is on the card its copy here is let go (nothing reads a merged mesh's vertices again). */
function sentOnly(this: THREE.BufferAttribute) { (this as { array: unknown }).array = null; }
/** How a merged mesh keeps an attribute: normals and float colours in 16 bits (finer than a screen shows). */
function packed(name: string, src: THREE.TypedArray, n: number, k: number): THREE.TypedArray {
  if (name === 'normal') return new Int16Array(n * k);
  if (name === 'color' && src instanceof Float32Array) return new Uint16Array(n * k);
  return new (src.constructor as new (n: number) => THREE.TypedArray)(n * k);
}
/** One mesh of many, in the world's frame, and where each object's triangles are in it. */
function mergeParts(parts: Part[]): Merged {
  const first = parts[0].mesh, g0 = first.geometry, names = Object.keys(g0.attributes), sway = parts[0].sway;
  let verts = 0, idx = 0;
  for (const { mesh: { geometry: g } } of parts) { verts += g.attributes.position.count; idx += g.index ? g.index.count : g.attributes.position.count; }
  const out = new THREE.BufferGeometry(), arrays: Record<string, THREE.TypedArray> = {};
  for (const n of names) { const a = g0.attributes[n] as THREE.BufferAttribute; arrays[n] = packed(n, a.array, verts, a.itemSize); }
  const index = verts <= 65536 ? new Uint16Array(idx) : new Uint32Array(idx), origin = sway ? new Float32Array(verts * 4) : null, slots = new Map<number, [number, number]>();
  // (the mesh's own origin: its first object's place, on the ground, so what it holds is all near it)
  const f = first.matrixWorld.elements, cx = Math.round(f[12]), cz = Math.round(f[14]);
  let vo = 0, io = 0;
  for (const { mesh, id } of parts) {
    const g = mesh.geometry, n = g.attributes.position.count, e = mesh.matrixWorld.elements;
    for (const name of names) {
      const a = g.attributes[name] as THREE.BufferAttribute, dst = arrays[name], k = a.itemSize, src = a.array;
      if (name === 'position' && k === 3) {
        for (let i = 0, s = 0, d = vo * 3; i < n; i++, s += 3, d += 3) {
          const x = src[s], y = src[s + 1], z = src[s + 2];
          dst[d] = e[0] * x + e[4] * y + e[8] * z + e[12] - cx; dst[d + 1] = e[1] * x + e[5] * y + e[9] * z + e[13]; dst[d + 2] = e[2] * x + e[6] * y + e[10] * z + e[14] - cz;
        }
      } else if (name === 'normal' && k === 3) {
        // (by the inverse transpose of the turn and scale: right for any scale)
        const m = n3.getNormalMatrix(m4.copy(mesh.matrixWorld)).elements;
        for (let i = 0, s = 0, d = vo * 3; i < n; i++, s += 3, d += 3) {
          const x = src[s], y = src[s + 1], z = src[s + 2];
          const nx = m[0] * x + m[3] * y + m[6] * z, ny = m[1] * x + m[4] * y + m[7] * z, nz = m[2] * x + m[5] * y + m[8] * z, l = Math.hypot(nx, ny, nz) || 1;
          dst[d] = Math.round(nx / l * 32767); dst[d + 1] = Math.round(ny / l * 32767); dst[d + 2] = Math.round(nz / l * 32767);
        }
      } else if (dst instanceof Uint16Array && src instanceof Float32Array) {
        for (let i = 0, d = vo * k; i < n * k; i++, d++) dst[d] = Math.round(Math.min(1, Math.max(0, src[i])) * 65535);
      } else dst.set(src.subarray(0, n * k), vo * k);
    }
    if (origin) {
      const ox = e[12] - cx, oy = e[13], oz = e[14] - cz, os = e[0];
      for (let i = 0, d = vo * 4; i < n; i++, d += 4) { origin[d] = ox; origin[d + 1] = oy; origin[d + 2] = oz; origin[d + 3] = os; }
    }
    // (a mirrored model turns its triangles the other way round)
    const flip = m4.copy(mesh.matrixWorld).determinant() < 0, src = g.index?.array, count = src ? g.index!.count : n;
    for (let i = 0; i < count; i += 3) {
      const a = src ? src[i] : i, b = src ? src[i + 1] : i + 1, c = src ? src[i + 2] : i + 2;
      index[io + i] = vo + a; index[io + i + 1] = vo + (flip ? c : b); index[io + i + 2] = vo + (flip ? b : c);
    }
    const s = slots.get(id);
    if (s) s[1] += count; else slots.set(id, [io, count]);
    vo += n; io += count;
  }
  for (const n of names) {
    const a = g0.attributes[n] as THREE.BufferAttribute, squeezed = arrays[n].constructor !== a.array.constructor;
    out.setAttribute(n, new THREE.BufferAttribute(arrays[n], a.itemSize, a.normalized || squeezed));
  }
  if (origin) out.setAttribute('aSwayO', new THREE.BufferAttribute(origin, 4));
  out.setIndex(new THREE.BufferAttribute(index, 1));
  out.computeBoundingSphere();
  for (const n in out.attributes) (out.attributes[n] as THREE.BufferAttribute).onUpload(sentOnly);
  const mat = first.material as THREE.Material;
  const mesh = new THREE.Mesh(out, sway ? batchedSway(mat as THREE.MeshLambertMaterial) : mat);
  // Drawn once wherever it is, so it goes up to the card (and its copy here is let go) even off screen; culled after.
  mesh.frustumCulled = false;
  (out.attributes.position as THREE.BufferAttribute).onUpload(function (this: THREE.BufferAttribute) { sentOnly.call(this); mesh.frustumCulled = true; });
  out.index!.onUpload(sentOnly);
  mesh.castShadow = first.castShadow; mesh.receiveShadow = first.receiveShadow; mesh.renderOrder = first.renderOrder;
  mesh.customDepthMaterial = first.customDepthMaterial;
  mesh.position.set(cx, 0, cz); mesh.updateMatrix();
  mesh.matrixAutoUpdate = false; mesh.raycast = () => {};
  return { mesh, slots, wide: index instanceof Uint32Array };
}

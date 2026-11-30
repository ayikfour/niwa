import * as THREE from 'three';
import { TUNE } from '../tune';
import { U } from '../render/shared';
import { GN, HALF, K2, N, type World } from './world';

/**
 * What the water can mirror, by colour group: 0 sakura-like crowns, 1 conifers, 2 maple-like, 3 other plants,
 * 4 bridges, 5 buildings, 6 stonework (lanterns, basins). The ground itself is a group of its own.
 */
export const MIRROR = { sakura: 0, conifer: 1, maple: 2, plant: 3, bridge: 4, building: 5, stone: 6 } as const;

/** A tree as the water mirrors it: where it stands and how its crown is shaped. */
export interface Mirrored { x: number; z: number; r: number; top: number; kind: number }
/** A built thing as the water mirrors it: its meshes, traced into the map triangle by triangle. */
export interface MirroredSolid { root: THREE.Object3D; kind: number }

/** Crown tops (above the ground) and colour groups of the trees that cast reflections. */
const CROWNS: Record<string, [top: number, kind: number]> = {
  oak: [2.5, 0], plum: [2.0, 0], camellia: [1.3, 3], pine: [2.5, 1], cedar: [3.1, 1], bamboo: [3.2, 1], maple: [2.3, 2], ginkgo: [2.7, 2],
};

/** Trees from placed objects (item, position, crown radius), for the reflections. */
export function mirroredTrees(records: readonly { item: string; x: number; z: number; crown?: { x: number; z: number; r: number; top: number } }[], canopyOf: (item: string) => number | undefined) {
  const out: Mirrored[] = [];
  for (const r of records) {
    const size = canopyOf(r.item);
    if (!size) continue;
    const [top, kind] = CROWNS[r.item] ?? [1.4 + size, 3];
    // a grown tree says where its crown actually came out; the others are their kind's usual shape
    if (r.crown) out.push({ x: r.x + r.crown.x, z: r.z + r.crown.z, r: r.crown.r * 0.85, top: r.crown.top, kind });
    else out.push({ x: r.x, z: r.z, r: size * 0.8, top: top * TUNE.trees.scale, kind });
  }
  return out;
}

/** How much taller than the bare ground a dry bank reads in reflections (its grass and plants). */
const BANK_GROWTH = 0.2;
/** How far past the water the map is filled (samples): a little beyond the water shader's longest ray. */
const REACH = 3 * K2 + 4;
/** Heights are stored as (h + 2) / 10 in a byte: about 4 cm steps, from below the bed to well above any hill. */
const enc = (h: number) => Math.max(1, Math.min(255, Math.round((h + 2) * 25.5)));

/**
 * The island's heights in a small texture, for the water to trace its reflections over. R is the ground; G and
 * A are the top and bottom of whatever stands there (tree crowns, buildings, bridges; G = 0 for nothing), so a
 * ray can pass under a bridge deck; B is that thing's colour group (spread a little past tree crowns, so
 * filtering at their edge doesn't borrow another group's colour).
 */
export class ReflectMap {
  private readonly data = new Uint8Array(GN * GN * 4);
  private readonly top = new Float32Array(GN * GN);
  private readonly bot = new Float32Array(GN * GN);
  private readonly kind = new Uint8Array(GN * GN);
  /** The traced buildings and bridges, kept until they change (tracing every triangle is the slow part). */
  private readonly solid = { top: new Float32Array(GN * GN), bot: new Float32Array(GN * GN), kind: new Uint8Array(GN * GN), key: '\u0000' };
  readonly texture = new THREE.DataTexture(this.data, GN, GN, THREE.RGBAFormat);

  constructor() {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    U.uHeightMap.value = this.texture;
    // world x, z → texture coordinates: sample centres sit at (x + HALF) * K2
    U.uMapXf.value.set(K2 / GN, (HALF * K2 + 0.5) / GN);
  }

  /** Stretch a column to reach height y (it spans from its lowest to its highest point). */
  private mark(gx: number, gz: number, y: number, kind: number) {
    if (gx < 0 || gz < 0 || gx >= GN || gz >= GN) return;
    const i = gz * GN + gx;
    if (y > this.top[i]) { this.top[i] = y; this.kind[i] = kind; }
    if (y < this.bot[i]) this.bot[i] = y;
  }

  /** Trace a mesh's triangles into the columns: their edges (so thin posts and rails count) and their insides. */
  private traceMesh(mesh: THREE.Mesh, kind: number) {
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos || mesh.geometry.getAttribute('aCorner')) return; // billboard sprites are only centre points
    const idx = mesh.geometry.index, m = mesh.matrixWorld.elements, n = pos.count;
    const wx = new Float32Array(n), wy = new Float32Array(n), wz = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      wx[v] = (m[0] * x + m[4] * y + m[8] * z + m[12] + HALF) * K2;
      wy[v] = m[1] * x + m[5] * y + m[9] * z + m[13];
      wz[v] = (m[2] * x + m[6] * y + m[10] * z + m[14] + HALF) * K2;
    }
    const tris = idx ? idx.count : n;
    const edge = (a: number, b: number) => {
      const steps = Math.ceil(Math.max(Math.abs(wx[b] - wx[a]), Math.abs(wz[b] - wz[a])) * 2) || 1;
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        this.mark(Math.round(wx[a] + (wx[b] - wx[a]) * t), Math.round(wz[a] + (wz[b] - wz[a]) * t), wy[a] + (wy[b] - wy[a]) * t, kind);
      }
    };
    for (let f = 0; f + 2 < tris; f += 3) {
      const a = idx ? idx.getX(f) : f, b = idx ? idx.getX(f + 1) : f + 1, c = idx ? idx.getX(f + 2) : f + 2;
      edge(a, b); edge(b, c); edge(c, a);
      // the inside, at each sample within the triangle's footprint
      const ax = wx[a], az = wz[a], bx = wx[b] - ax, bz = wz[b] - az, cx = wx[c] - ax, cz = wz[c] - az, det = bx * cz - bz * cx;
      if (Math.abs(det) < 1) continue; // edge-on (walls, posts) or smaller than a sample: its edges covered it
      const x0 = Math.ceil(Math.min(ax, wx[b], wx[c])), x1 = Math.floor(Math.max(ax, wx[b], wx[c]));
      const z0 = Math.ceil(Math.min(az, wz[b], wz[c])), z1 = Math.floor(Math.max(az, wz[b], wz[c]));
      for (let gz = z0; gz <= z1; gz++) for (let gx = x0; gx <= x1; gx++) {
        const px = gx - ax, pz = gz - az, u = (px * cz - pz * cx) / det, v = (bx * pz - bz * px) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        this.mark(gx, gz, wy[a] + (wy[b] - wy[a]) * u + (wy[c] - wy[a]) * v, kind);
      }
    }
  }

  /**
   * `solidsKey` names the state of the solids (what stands where): they are traced again only when it changes;
   * the ground and the tree crowns are cheap and redone every time.
   */
  build(W: World, trees: readonly Mirrored[], solids: readonly MirroredSolid[] = [], solidsKey = '') {
    const d = this.data, S = this.solid;
    if (solidsKey !== S.key) {
      this.top.fill(-Infinity); this.bot.fill(Infinity); this.kind.fill(0);
      for (const s of solids) {
        s.root.updateMatrixWorld(true);
        s.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) this.traceMesh(o as THREE.Mesh, s.kind); });
      }
      S.top.set(this.top); S.bot.set(this.bot); S.kind.set(this.kind); S.key = solidsKey;
    } else { this.top.set(S.top); this.bot.set(S.bot); this.kind.set(S.kind); }
    for (const t of trees) {
      const reach = t.r * 1.35, g0x = Math.max(0, Math.floor((t.x - reach + HALF) * K2)), g1x = Math.min(GN - 1, Math.ceil((t.x + reach + HALF) * K2));
      const g0z = Math.max(0, Math.floor((t.z - reach + HALF) * K2)), g1z = Math.min(GN - 1, Math.ceil((t.z + reach + HALF) * K2));
      const base = W.heightAt(t.x, t.z);
      for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) {
        const i = gz * GN + gx, q = Math.hypot(gx / K2 - HALF - t.x, gz / K2 - HALF - t.z) / t.r;
        if (q > 1.35) continue;
        // a dome: highest over the trunk, falling away to about half height at the crown's edge
        if (q <= 1) { this.mark(gx, gz, base + t.top * (1 - 0.5 * q * q), t.kind); this.mark(gx, gz, base, t.kind); }
        else if (this.top[i] === -Infinity) this.kind[i] = t.kind;
      }
    }
    // only water looks into the map (ponds and rivers, and the water standing in rice fields), and its rays reach
    // about three tiles: fill just that much around it
    d.fill(0);
    const wb = W.waterBox, M = REACH, box = wb && wb[2] >= wb[0] ? [...wb] : [GN, GN, -1, -1];
    for (let t = 0; t < N * N; t++) if (W.isPaddy(t % N, (t / N) | 0)) {
      const x = t % N, z = (t / N) | 0;
      box[0] = Math.min(box[0], x * K2); box[1] = Math.min(box[1], z * K2); box[2] = Math.max(box[2], (x + 1) * K2); box[3] = Math.max(box[3], (z + 1) * K2);
    }
    if (box[2] < box[0]) { this.texture.needsUpdate = true; return; }
    const x0 = Math.max(0, box[0] - M), z0 = Math.max(0, box[1] - M), x1 = Math.min(GN - 1, box[2] + M), z1 = Math.min(GN - 1, box[3] + M);
    for (let gz = z0; gz <= z1; gz++) for (let gx = x0; gx <= x1; gx++) {
      const i = gz * GN + gx, tx = Math.min(Math.floor(gx / K2), N - 1), tz = Math.min(Math.floor(gz / K2), N - 1);
      // off the island the view falls into the void: nothing to mirror
      const land = W.hasLand(tx, tz) || W.wmask[i] > 0, has = this.top[i] > -Infinity;
      // dry ground stands a little taller in the mirror: the grass, reeds and shrubs along a bank reflect too (not a
      // rice field's: it is water, at its own level)
      d[i * 4] = land ? enc(W.G[i] + (W.wmask[i] < 0.5 && !W.isPaddy(tx, tz) ? BANK_GROWTH : 0)) : 0;
      d[i * 4 + 1] = has ? enc(this.top[i]) : 0;
      d[i * 4 + 2] = this.kind[i] * 36;
      d[i * 4 + 3] = has ? enc(this.bot[i]) : 0;
    }
    this.texture.needsUpdate = true;
  }
}

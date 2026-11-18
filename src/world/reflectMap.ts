import * as THREE from 'three';
import { TUNE } from '../tune';
import { U } from '../render/shared';
import { GN, HALF, K2, N, type World } from './world';

/** A tree as the water mirrors it: where it stands and what kind of crown (0 sakura-like, 1 conifer, 2 maple-like, 3 other). */
export interface Mirrored { x: number; z: number; r: number; top: number; kind: number }

/** Crown tops (above the ground) and colour groups of the trees that cast reflections. */
const CROWNS: Record<string, [top: number, kind: number]> = {
  oak: [2.5, 0], plum: [2.0, 0], camellia: [1.3, 3], pine: [2.5, 1], cedar: [3.1, 1], bamboo: [3.2, 1], maple: [2.3, 2], ginkgo: [2.7, 2],
};

/** Trees from placed objects (item, position, crown radius), for the reflections. */
export function mirroredTrees(records: readonly { item: string; x: number; z: number }[], canopyOf: (item: string) => number | undefined) {
  const out: Mirrored[] = [];
  for (const r of records) {
    const size = canopyOf(r.item);
    if (!size) continue;
    const [top, kind] = CROWNS[r.item] ?? [1.4 + size, 3];
    out.push({ x: r.x, z: r.z, r: size * 0.8, top: top * TUNE.trees.scale, kind });
  }
  return out;
}

/** Heights are stored as (h + 2) / 10 in a byte: about 4 cm steps, from below the bed to well above any hill. */
/** How much taller than the bare ground a dry bank reads in reflections (its grass and plants). */
const BANK_GROWTH = 0.2;
const enc = (h: number) => Math.max(0, Math.min(255, Math.round((h + 2) * 25.5)));

/**
 * The island's heights in a small texture, for the water to trace its reflections over: R the ground, G the top
 * of any tree crown standing there (0 for none), B the crown's colour group (spread a little past the crown,
 * so filtering at its edge doesn't borrow another group's colour).
 */
export class ReflectMap {
  private readonly data = new Uint8Array(GN * GN * 4);
  readonly texture = new THREE.DataTexture(this.data, GN, GN, THREE.RGBAFormat);

  constructor() {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
    U.uHeightMap.value = this.texture;
    // world x, z → texture coordinates: sample centres sit at (x + HALF) * K2
    U.uMapXf.value.set(K2 / GN, (HALF * K2 + 0.5) / GN);
  }

  build(W: World, trees: readonly Mirrored[]) {
    const d = this.data;
    for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
      const i = gz * GN + gx, tx = Math.min(Math.floor(gx / K2), N - 1), tz = Math.min(Math.floor(gz / K2), N - 1);
      // off the island the view falls into the void: nothing to mirror
      const land = W.hasLand(tx, tz) || W.wmask[i] > 0;
      // dry ground stands a little taller in the mirror: the grass, reeds and shrubs along a bank reflect too
      d[i * 4] = land ? enc(W.G[i] + (W.wmask[i] < 0.5 ? BANK_GROWTH : 0)) : 0; d[i * 4 + 1] = 0; d[i * 4 + 2] = 0; d[i * 4 + 3] = 255;
    }
    for (const t of trees) {
      const reach = t.r * 1.35, g0x = Math.max(0, Math.floor((t.x - reach + HALF) * K2)), g1x = Math.min(GN - 1, Math.ceil((t.x + reach + HALF) * K2));
      const g0z = Math.max(0, Math.floor((t.z - reach + HALF) * K2)), g1z = Math.min(GN - 1, Math.ceil((t.z + reach + HALF) * K2));
      const base = W.heightAt(t.x, t.z);
      for (let gz = g0z; gz <= g1z; gz++) for (let gx = g0x; gx <= g1x; gx++) {
        const i = (gz * GN + gx) * 4, q = Math.hypot(gx / K2 - HALF - t.x, gz / K2 - HALF - t.z) / t.r;
        if (q > 1.35) continue;
        if (q <= 1) {
          // a dome: highest over the trunk, falling away to about half height at the crown's edge
          const h = enc(base + t.top * (1 - 0.5 * q * q));
          if (h > d[i + 1]) { d[i + 1] = h; d[i + 2] = t.kind * 85; }
        } else if (!d[i + 1]) d[i + 2] = t.kind * 85;
      }
    }
    this.texture.needsUpdate = true;
  }
}

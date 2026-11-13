import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { hash3, makeRng, SPRITE, SPRITE_COUNT, toonMat } from '../render/shared';
import { atlas, CELLS } from '../render/textures';
import { DIRS, HALF, N, Surface, World } from './world';

export interface GrassParams { perTile: number; tallShare: number; bladeTone: number; }
export const DEFAULT_GRASS: GrassParams = { perTile: 3, tallShare: 0.35, bladeTone: 0.88 };
/** Winter reeds, dried out. */
const STRAW = new THREE.Color('#b59d68');
const MAX_PER_TILE = 40;
/** Steeper than this (rise per unit) is a cliff face: bare rock, no tufts. */
const CLIFF_SLOPE = 1.1; // rng stride per tile, so changing density keeps existing tufts in place

/** Tiny pixel grass tufts gathered at edges and in patches over the grass (never placed by the player). */
export class Grass {
  mesh: THREE.Mesh | null = null;
  private bb = new Billboards<{ v: number; reed?: boolean }>();
  private readonly mat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });

  params: GrassParams = { ...DEFAULT_GRASS };
  private snow = 0;
  /** Snow has settled: only a sparse share of tufts stays above it. */
  private get buried() { return this.snow >= 0.5; }
  get count() { return this.bb.count; }
  /** Tiles where no tufts grow (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;

  constructor(private world: World, private parent: THREE.Object3D, private ground: string) { this.build(); }

  /**
   * How many tufts a tile gets relative to perTile: they gather along edges (water, paths, steps, fences,
   * buildings) and in loose meadow patches, leaving open ground calm.
   */
  private weight(tx: number, tz: number) {
    const W = this.world, lv = W.level(tx, tz);
    for (const [dx, dz] of DIRS) {
      const x = tx + dx, z = tz + dz;
      if (!W.inBounds(x, z) || W.surface(x, z) !== Surface.Grass || W.level(x, z) !== lv || this.blocked?.(x, z)) return 1.6;
    }
    if (W.hasFence(tx, tz)) return 1.6;
    const p = Math.sin(tx * 0.55 + tz * 0.3) * Math.sin(tz * 0.47 - tx * 0.21);
    return p > 0.45 ? 0.8 : 0.1;
  }

  build() {
    if (this.mesh) { this.parent.remove(this.mesh); this.mesh.geometry.dispose(); }
    const rand = makeRng(99), up = new THREE.Vector3(0, 1, 0), white = new THREE.Color(1, 1, 1);
    this.bb = new Billboards<{ v: number; reed?: boolean }>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const grass = this.world.surface(tx, tz) === Surface.Grass;
      const n = grass ? Math.min(MAX_PER_TILE, Math.round(this.params.perTile * SPRITE_COUNT * this.weight(tx, tz) + hash3(tx, tz, 0, 7))) : this.params.perTile;
      for (let k = 0; k < MAX_PER_TILE; k++) {
        const x = tx - HALF + 0.04 + rand() * 0.92, z = tz - HALF + 0.04 + rand() * 0.92;
        const tall = rand() < this.params.tallShare && !this.world.hasFence(tx, tz), v = rand(), pick = rand(); // short grass only along fences
        rand();
        if (!grass || k >= n || this.world.slopeAt(x, z) > CLIFF_SLOPE || this.blocked?.(tx, tz) || (this.buried && (tall || hash3(tx, tz, k, 61) > 0.3))) continue;
        this.bb.add(new THREE.Vector3(x, this.world.heightAt(x, z) - 0.02, z), SPRITE, tall ? SPRITE * 2 : SPRITE,
          tall ? CELLS.tall[Math.floor(pick * CELLS.tall.length)] : CELLS.tufts[Math.floor(pick * CELLS.tufts.length)],
          up, white, true, tall ? 1.4 : 1, { v });
      }
    }
    // reeds along river banks and pond shores
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (this.world.surface(tx, tz) !== Surface.Grass || this.blocked?.(tx, tz)) continue;
      DIRS.forEach(([dx, dz], d) => {
        if (!this.world.isWater(tx + dx, tz + dz) || this.world.level(tx + dx, tz + dz) !== this.world.level(tx, tz)) return;
        for (let k = 0; k < 2 * SPRITE_COUNT; k++) {
          if (hash3(tx, tz, d * 3 + k, 41) < (this.buried ? 0.85 : 0.45)) continue; // about one reed clump per bank side (few in winter)
          const t = 0.15 + hash3(tx, tz, d * 3 + k, 42) * 0.7, inset = 0.08 + hash3(tx, tz, d * 3 + k, 43) * 0.12;
          const x = tx - HALF + (dx ? (dx > 0 ? 1 - inset : inset) : t), z = tz - HALF + (dz ? (dz > 0 ? 1 - inset : inset) : t);
          this.bb.add(new THREE.Vector3(x, this.world.heightAt(x, z) - 0.02, z), SPRITE, SPRITE * 2, CELLS.reeds[k % 2], up, white, true, 1.1, { v: 0.4 + k * 0.2, reed: true });
        }
      });
    }
    this.mesh = this.bb.build(this.mat);
    this.parent.add(this.mesh);
    this.recolor(this.ground);
  }

  /** The ground moved inside `area` ([x0, z0, x1, z1]): slide the tufts there onto it (no rebuild). */
  reseat(area: readonly [number, number, number, number]) {
    if (!this.mesh) return;
    const p = this.mesh.geometry.attributes.position as THREE.BufferAttribute, a = p.array as Float32Array;
    for (let v = 0; v < p.count; v += 4) { // four corners per tuft share its anchor point
      const x = a[v * 3], z = a[v * 3 + 2];
      if (x < area[0] || x > area[2] || z < area[1] || z > area[3]) continue;
      const y = this.world.heightAt(x, z) - 0.02;
      for (let k = 0; k < 4; k++) a[(v + k) * 3 + 1] = y;
    }
    p.needsUpdate = true;
  }

  /**
   * Tufts are a shade of the ground. Under snow most are buried (the tufts are rebuilt once the snow
   * settles); the few left keep the meadow's green. Reeds dry to straw.
   */
  recolor(ground: string, snow = this.snow) {
    const wasBuried = this.buried;
    this.ground = ground; this.snow = snow;
    if (!this.mesh) return;
    if (this.buried !== wasBuried) { this.build(); return; }
    const g = new THREE.Color(ground), reed = new THREE.Color(ground).lerp(STRAW, snow);
    this.bb.recolor(this.mesh, (m, c) => {
      const tone = this.params.bladeTone + m.v * 0.12 + (m.v > 0.85 ? 0.3 : 0);
      c.copy(m.reed ? reed : g).multiplyScalar(tone);
    });
  }
}

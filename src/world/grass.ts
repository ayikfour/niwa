import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { hash3, makeRng, toonMat } from '../render/shared';
import { atlas, CELLS } from '../render/textures';
import { DIRS, HALF, N, Surface, World } from './world';

export interface GrassParams { perTile: number; tallShare: number; bladeTone: number; }
/** Calm prototype: tufts gather along edges (water, paths, steps, fences, buildings) and in loose meadow patches. */
export interface GrassOpts { cluster?: boolean }
export const DEFAULT_GRASS: GrassParams = { perTile: 11, tallShare: 0.35, bladeTone: 0.74 };
const MAX_PER_TILE = 40; // rng stride per tile, so changing density keeps existing tufts in place

/** Thousands of tiny pixel grass tufts scattered over every grass tile (never placed by the player). */
export class Grass {
  mesh: THREE.Mesh | null = null;
  private bb = new Billboards<{ v: number }>();
  private readonly mat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });

  params: GrassParams = { ...DEFAULT_GRASS };
  private snow = 0;
  get count() { return this.bb.count; }
  /** Tiles where no tufts grow (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;

  constructor(private world: World, private parent: THREE.Object3D, private ground: string, private opts: GrassOpts = {}) { this.build(); }

  /** How many tufts a tile gets relative to perTile when clustering: few in open meadow, more near edges. */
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
    this.bb = new Billboards();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const y = this.world.topY(tx, tz) - 0.02, grass = this.world.surface(tx, tz) === Surface.Grass;
      const n = grass && this.opts.cluster ? Math.min(MAX_PER_TILE, Math.round(this.params.perTile * this.weight(tx, tz) + hash3(tx, tz, 0, 7))) : this.params.perTile;
      for (let k = 0; k < MAX_PER_TILE; k++) {
        const x = tx - HALF + 0.04 + rand() * 0.92, z = tz - HALF + 0.04 + rand() * 0.92;
        const tall = rand() < this.params.tallShare && !this.world.hasFence(tx, tz), v = rand(), pick = rand(); // short grass only along fences
        rand();
        if (!grass || k >= n || this.blocked?.(tx, tz)) continue;
        this.bb.add(new THREE.Vector3(x, y, z), 0.5, tall ? 1 : 0.5,
          tall ? CELLS.tall[Math.floor(pick * CELLS.tall.length)] : CELLS.tufts[Math.floor(pick * CELLS.tufts.length)],
          up, white, true, tall ? 1.4 : 1, { v });
      }
    }
    // reeds along river banks and pond shores
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (this.world.surface(tx, tz) !== Surface.Grass || this.blocked?.(tx, tz)) continue;
      const y = this.world.topY(tx, tz) - 0.02;
      DIRS.forEach(([dx, dz], d) => {
        if (!this.world.isWater(tx + dx, tz + dz) || this.world.level(tx + dx, tz + dz) !== this.world.level(tx, tz)) return;
        for (let k = 0; k < 2; k++) {
          if (hash3(tx, tz, d * 3 + k, 41) < 0.45) continue; // about one reed clump per bank side
          const t = 0.15 + hash3(tx, tz, d * 3 + k, 42) * 0.7, inset = 0.08 + hash3(tx, tz, d * 3 + k, 43) * 0.12;
          const x = tx - HALF + (dx ? (dx > 0 ? 1 - inset : inset) : t), z = tz - HALF + (dz ? (dz > 0 ? 1 - inset : inset) : t);
          this.bb.add(new THREE.Vector3(x, y, z), 0.5, 1, CELLS.reeds[k % 2], up, white, true, 1.1, { v: 0.4 + k * 0.2 });
        }
      });
    }
    this.mesh = this.bb.build(this.mat);
    this.parent.add(this.mesh);
    this.recolor(this.ground);
  }

  /** Tufts are a shade of the ground; under snow they sink into it (only a few tips poke out). */
  recolor(ground: string, snow = this.snow) {
    this.ground = ground; this.snow = snow;
    if (!this.mesh) return;
    const g = new THREE.Color(ground);
    this.bb.recolor(this.mesh, (m, c) => {
      const tone = this.params.bladeTone + m.v * 0.12 + (m.v > 0.85 ? 0.3 : 0);
      c.copy(g).multiplyScalar(m.v < 0.85 ? tone + (1 - tone) * snow * 0.9 : tone);
    });
  }
}

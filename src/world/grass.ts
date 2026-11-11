import * as THREE from 'three';
import { Billboards } from '../render/billboards';
import { makeRng, toonMat } from '../render/shared';
import { atlas, CELLS } from '../render/textures';
import { HALF, N, Surface, World } from './world';

export interface GrassParams { perTile: number; tallShare: number; bladeTone: number; }
export const DEFAULT_GRASS: GrassParams = { perTile: 11, tallShare: 0.35, bladeTone: 0.74 };
const MAX_PER_TILE = 40; // rng stride per tile, so changing density keeps existing tufts in place

/** Thousands of tiny pixel grass tufts scattered over every grass tile (never placed by the player). */
export class Grass {
  mesh: THREE.Mesh | null = null;
  private bb = new Billboards<{ v: number }>();
  private readonly mat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });

  params: GrassParams = { ...DEFAULT_GRASS };
  /** Tiles where no tufts grow (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;

  constructor(private world: World, private parent: THREE.Object3D, private ground: string) { this.build(); }

  build() {
    if (this.mesh) { this.parent.remove(this.mesh); this.mesh.geometry.dispose(); }
    const rand = makeRng(99), up = new THREE.Vector3(0, 1, 0), white = new THREE.Color(1, 1, 1);
    this.bb = new Billboards();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const y = this.world.topY(tx, tz) - 0.02, grass = this.world.surface(tx, tz) === Surface.Grass;
      for (let k = 0; k < MAX_PER_TILE; k++) {
        const x = tx - HALF + 0.04 + rand() * 0.92, z = tz - HALF + 0.04 + rand() * 0.92;
        const tall = rand() < this.params.tallShare, v = rand(), pick = rand();
        rand();
        if (!grass || k >= this.params.perTile || this.blocked?.(tx, tz)) continue;
        this.bb.add(new THREE.Vector3(x, y, z), 0.5, tall ? 1 : 0.5,
          tall ? CELLS.tall[Math.floor(pick * CELLS.tall.length)] : CELLS.tufts[Math.floor(pick * CELLS.tufts.length)],
          up, white, true, tall ? 1.4 : 1, { v });
      }
    }
    this.mesh = this.bb.build(this.mat);
    this.parent.add(this.mesh);
    this.recolor(this.ground);
  }

  recolor(ground: string) {
    this.ground = ground;
    if (!this.mesh) return;
    const g = new THREE.Color(ground);
    this.bb.recolor(this.mesh, (m, c) => c.copy(g).multiplyScalar(this.params.bladeTone + m.v * 0.12 + (m.v > 0.85 ? 0.3 : 0)));
  }
}

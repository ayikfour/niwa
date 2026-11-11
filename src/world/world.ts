import { hash3 } from '../render/shared';

/** Island size in tiles. Tile (x, z) covers world [x - HALF, x - HALF + 1] × [z - HALF, z - HALF + 1]. */
export const N = 32;
export const HALF = N / 2;
/** Height of one terrain step, in world units (= 12 art pixels). */
export const LH = 0.75;
export const MAX_LEVEL = 4;
/** How far the island's earth reaches below level 0. */
export const DEPTH = 3;

export enum Surface { Grass = 0, Dirt = 1, Stone = 2, Water = 3 }

export class World {
  readonly h = new Int8Array(N * N);
  readonly surf = new Uint8Array(N * N);

  inBounds(x: number, z: number) { return x >= 0 && z >= 0 && x < N && z < N; }
  idx(x: number, z: number) { return z * N + x; }
  level(x: number, z: number) { return this.inBounds(x, z) ? this.h[this.idx(x, z)] : -1; }
  surface(x: number, z: number) { return this.surf[this.idx(x, z)] as Surface; }
  topY(x: number, z: number) { return this.level(x, z) * LH; }

  /** World position → tile coordinates. */
  tileAt(wx: number, wz: number) { return [Math.floor(wx + HALF), Math.floor(wz + HALF)] as const; }
  /** Ground height under a world position (flat per tile). */
  heightAt(wx: number, wz: number) { const [x, z] = this.tileAt(wx, wz); return this.inBounds(x, z) ? this.topY(x, z) : 0; }

  /** The starter landscape: a two-step hill at the back left and a low plateau at the back right. */
  static starter() {
    const w = new World();
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const wobble = (hash3(x, z, 0, 11) - 0.5) * 1.4;
      const dHill = Math.hypot(x - 6, z - 6) + wobble;
      const dPlat = Math.hypot((x - 25) * 0.8, z - 5) + wobble;
      let lv = 0;
      if (dHill < 4.2) lv = 2; else if (dHill < 7.6) lv = 1;
      if (dPlat < 4.6) lv = Math.max(lv, 1);
      w.h[w.idx(x, z)] = lv;
    }
    return w;
  }
}

import * as THREE from 'three';
import { hash3, toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { DEPTH, DIRS, HALF, N, Surface, World } from './world';

const SUB = 4;          // top-face subdivisions per tile edge (gives the ground colour noise some resolution)
const WALL = 4;         // world units covered by one vertical repeat of the cliff texture
// Paths are drawn as overlays on top of grass, so only the river bed needs its own ground colour.
const SURFACE_COLOR: Record<number, string> = { [Surface.Water]: '#5f5340' };

/** Ground-colour variation, banded so the toon shading turns it into soft patches (from the lab). */
const groundFactor = (x: number, z: number) => {
  const n = 0.5 + 0.25 * (Math.sin(x * 0.7 + z * 0.4) + Math.sin(z * 0.9 - x * 0.5));
  return n < 0.35 ? 0.9 : n > 0.68 ? 1.07 : 1.0;
};
/** How far the island's underside hangs below a point on its rim — irregular, so the edge isn't a ruler line. */
const jag = (x: number, z: number) => {
  const q = (v: number) => Math.round(v * 4);
  return 0.35 * Math.sin(x * 0.9 + z * 0.6) + 0.25 * Math.sin(x * 2.3 - z * 1.7) + hash3(q(x), q(z), 0, 5) * 0.45;
};

export class Terrain {
  readonly group = new THREE.Group();
  private top!: THREE.Mesh;
  private factor: number[] = [];
  private tileOf: number[] = [];

  constructor(private world: World, ground: string) { this.build(ground); }

  build(ground: string) {
    this.group.clear();
    this.top = this.buildTop();
    this.group.add(this.top, this.buildWalls());
    this.recolor(ground);
  }

  /** Repaint the ground (season change). */
  recolor(ground: string) {
    const col = this.top.geometry.attributes.color as THREE.BufferAttribute;
    const g = new THREE.Color(ground), c = new THREE.Color();
    const surfCols: Record<number, THREE.Color> = {};
    for (const k in SURFACE_COLOR) surfCols[+k] = new THREE.Color(SURFACE_COLOR[+k]);
    for (let i = 0; i < col.count; i++) {
      const s = this.world.surf[this.tileOf[i]];
      c.copy(surfCols[s] ?? g).multiplyScalar(this.factor[i]);
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  private buildTop() {
    const pos: number[] = [], idx: number[] = [];
    this.factor = []; this.tileOf = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const y = this.world.groundY(tx, tz), base = pos.length / 3, x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const x = x0 + i / SUB, z = z0 + j / SUB;
        pos.push(x, y, z); this.factor.push(groundFactor(x, z)); this.tileOf.push(this.world.idx(tx, tz));
      }
      for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
        const a = base + j * (SUB + 1) + i, b = a + 1, c = a + SUB + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true }));
    m.receiveShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever the visible ground drops: terrain steps, river banks (down to the bed),
   * and the island rim down to its ragged underside. Water stays open where it flows on or pours over.
   */
  private buildWalls() {
    const W = this.world, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      DIRS.forEach(([dx, dz], d) => {
        const nx = tx + dx, nz = tz + dz, rim = !W.inBounds(nx, nz), water = W.isWater(tx, tz);
        // The wall starts at the bank top, except where the water carries on: into more water, or
        // pouring over the side (a waterfall hangs there instead of a wall of glass).
        const open = water && (W.spills(tx, tz, d) || W.isWater(nx, nz));
        const top = open ? W.groundY(tx, tz) : W.topY(tx, tz);
        if (!rim && W.groundY(nx, nz) >= top - 1e-4) return;
        const flatBottom = rim ? 0 : W.groundY(nx, nz);
        // edge endpoints in world space
        const x0 = tx - HALF, z0 = tz - HALF;
        let ax: number, az: number, bx: number, bz: number;
        if (dx === 1) { ax = bx = x0 + 1; az = z0; bz = z0 + 1; }
        else if (dx === -1) { ax = bx = x0; az = z0; bz = z0 + 1; }
        else if (dz === 1) { az = bz = z0 + 1; ax = x0; bx = x0 + 1; }
        else { az = bz = z0; ax = x0; bx = x0 + 1; }
        const segs = rim ? 4 : 1;
        const base = pos.length / 3;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const bottom = rim ? -DEPTH - jag(x, z) : flatBottom;
          const along = dx !== 0 ? z : x;
          for (const y of [top, bottom]) {
            pos.push(x, y, z); nor.push(dx, 0, dz);
            uv.push(along / 2, 1 - (top - y) / WALL);
          }
        }
        for (let s = 0; s < segs; s++) {
          const a = base + s * 2, b = a + 1, c = a + 2, d2 = a + 3;
          idx.push(a, b, c, c, b, d2);
        }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, toonMat({ map: TEX.cliff, side: THREE.DoubleSide }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }
}


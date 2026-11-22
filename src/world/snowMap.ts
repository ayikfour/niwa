import * as THREE from 'three';
import { ITEMS } from '../objects/catalog';
import { hash3 } from '../render/shared';
import type { Rec } from './objects';
import { Objects } from './objects';
import { DIRS, N, World } from './world';

/** Snow-map texels per tile. */
const RES = 4, S = N * RES;

/** Smooth value noise in [0, 1). */
function vnoise(x: number, y: number, salt: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(xi, yi, 0, salt), b = hash3(xi + 1, yi, 0, salt), c = hash3(xi, yi + 1, 0, salt), d = hash3(xi + 1, yi + 1, 0, salt);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}
const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * How deep the snow lies on the ground, island-wide (RES texels per tile; 1 = full snow, 0 = bare).
 * Worked out on the CPU from the land and what stands on it, and rebuilt only when either changes:
 * bare rings under tree crowns, a dry strip under the eaves along building walls, melted edges along
 * water and the lip of every step, and scattered bare patches across open meadow. The shader turns it
 * into full snow, thin (dithered) snow and bare ground.
 */
export class SnowMap {
  readonly data = new Uint8Array(S * S);
  readonly texture = new THREE.DataTexture(this.data, S, S, THREE.RedFormat, THREE.UnsignedByteType);
  private cov = new Float32Array(S * S);
  private tmp = new Float32Array(S * S);

  constructor() {
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapS = this.texture.wrapT = THREE.ClampToEdgeWrapping;
  }

  build(world: World, records: Rec[]) {
    const cov = this.cov;
    // open meadow: mostly covered, with organic bare patches
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = (i + 0.5) / RES, z = (j + 0.5) / RES;
      const n = vnoise(x / 3.6, z / 3.6, 71) * 0.65 + vnoise(x / 1.4, z / 1.4, 72) * 0.35;
      cov[j * S + i] = 1 - sstep(0.66, 0.78, n);
    }
    // melt along water and along the lip of every step down (sun-warmed edges)
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (world.isWater(tx, tz)) continue;
      const lv = world.level(tx, tz);
      DIRS.forEach(([dx, dz]) => {
        const nx = tx + dx, nz = tz + dz, wet = world.isWater(nx, nz), drop = world.inBounds(nx, nz) && world.level(nx, nz) < lv;
        if (!wet && !drop) return;
        const reach = wet ? 0.45 : 0.22, floor = wet ? 0.1 : 0.45;
        this.stamp(tx, tz, 1, 1, (fx, fz) => {
          const d = dx > 0 ? 1 - fx : dx < 0 ? fx : dz > 0 ? 1 - fz : fz; // distance (tiles) to that edge
          return floor + (1 - floor) * sstep(0, reach, d + (hash3(tx * 7 + Math.round(fx * 8), tz * 7 + Math.round(fz * 8), 0, 73) - 0.5) * 0.12);
        });
      });
    }
    // sheltered ground: under tree crowns (bare near the trunk) and along building walls
    for (const r of records) {
      if (r.item === 'oak' || r.item === 'maple' || r.item === 'torii') continue; // no canopy or eaves over these footprints
      const def = ITEMS[r.item];
      if (def.canopy || r.item === 'bush') {
        const reach = r.item === 'bush' ? 0.55 : def.canopy! * 0.95, x0 = r.x + N / 2, z0 = r.z + N / 2;
        this.stampRadius(x0, z0, reach, (d) => 0.05 + 0.95 * sstep(reach * 0.35, reach, d));
      } else if (def.grid && def.grid[0] > 1) {
        const [w, d] = Objects.dims(r.item, r.rot, r), x0 = r.x + N / 2 - w / 2, z0 = r.z + N / 2 - d / 2, eave = 0.5;
        this.stampRect(x0 - eave, z0 - eave, w + eave * 2, d + eave * 2, (px, pz) => {
          const out = Math.max(x0 - px, px - (x0 + w), z0 - pz, pz - (z0 + d), 0);
          return 0.15 + 0.85 * sstep(0.05, eave, out);
        });
      }
    }
    // soften the edges, then write the texture
    const t = this.tmp;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      let s = 0, n = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const x = i + a, y = j + b;
        if (x < 0 || y < 0 || x >= S || y >= S) continue;
        s += cov[y * S + x]; n++;
      }
      t[j * S + i] = s / n;
    }
    for (let k = 0; k < S * S; k++) this.data[k] = Math.round(Math.max(0, Math.min(1, t[k])) * 255);
    this.texture.needsUpdate = true;
  }

  /** Multiply coverage over a tile by f(fx, fz), fx/fz in 0..1 across the tile. */
  private stamp(tx: number, tz: number, _w: number, _d: number, f: (fx: number, fz: number) => number) {
    for (let b = 0; b < RES; b++) for (let a = 0; a < RES; a++) {
      const k = (tz * RES + b) * S + tx * RES + a;
      this.cov[k] *= f((a + 0.5) / RES, (b + 0.5) / RES);
    }
  }
  /** Multiply coverage within `r` tiles of (x, z) (island tile coordinates) by f(distance). */
  private stampRadius(x: number, z: number, r: number, f: (d: number) => number) {
    this.stampRect(x - r, z - r, r * 2, r * 2, (px, pz) => { const d = Math.hypot(px - x, pz - z); return d < r ? f(d) : 1; });
  }
  private stampRect(x: number, z: number, w: number, d: number, f: (px: number, pz: number) => number) {
    const i0 = Math.max(0, Math.floor(x * RES)), i1 = Math.min(S - 1, Math.ceil((x + w) * RES));
    const j0 = Math.max(0, Math.floor(z * RES)), j1 = Math.min(S - 1, Math.ceil((z + d) * RES));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.cov[j * S + i] *= f((i + 0.5) / RES, (j + 0.5) / RES);
  }
}

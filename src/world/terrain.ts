import * as THREE from 'three';
import { hash3, toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { DEPTH, DIRS, HALF, HN, K, N, Surface, World } from './world';

const SUB = K;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;          // top-face subdivisions per tile edge: one vertex per hill sample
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
  private walls!: THREE.Mesh;
  private factor: number[] = [];
  private tileOf: number[] = [];
  /** Per top vertex: its hill sample and its plateau height (so heights can be updated in place). */
  private sampleOf: number[] = [];
  private baseY: number[] = [];
  private ground = '#7aa648';

  constructor(private world: World, ground: string) { this.build(ground); }

  build(ground: string) {
    this.group.clear();
    this.top = this.buildTop();
    this.walls = this.buildWalls();
    this.group.add(this.top, this.walls);
    this.recolor(ground);
  }

  /** Repaint the ground (season change). */
  recolor(ground: string, from = 0, to = -1) {
    this.ground = ground;
    const col = this.top.geometry.attributes.color as THREE.BufferAttribute;
    const g = new THREE.Color(ground), c = new THREE.Color();
    const surfCols: Record<number, THREE.Color> = {};
    for (const k in SURFACE_COLOR) surfCols[+k] = new THREE.Color(SURFACE_COLOR[+k]);
    for (let i = from; i < (to < 0 ? col.count : to); i++) {
      const s = this.world.surf[this.tileOf[i]];
      c.copy(surfCols[s] ?? g).multiplyScalar(this.factor[i] * this.shape(this.sampleOf[i]));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  /**
   * How the land's shape tints the ground, independent of the sun: crests and crowns a little lighter,
   * hollows and valley floors darker (like ambient occlusion), steep slopes a touch darker. Flat ground: 1.
   */
  private shape(si: number) {
    const H = this.world.hill, gx = si % HN, gz = (si / HN) | 0;
    const at = (x: number, z: number) => H[Math.max(0, Math.min(HN - 1, z)) * HN + Math.max(0, Math.min(HN - 1, x))];
    const h = H[si], step = 2 / K; // curvature over half a tile, so single samples don't speckle
    const lap = (at(gx - 2, gz) + at(gx + 2, gz) + at(gx, gz - 2) + at(gx, gz + 2) - 4 * h) / (step * step);
    const sx = (at(gx + 1, gz) - at(gx - 1, gz)) * K / 2, sz = (at(gx, gz + 1) - at(gx, gz - 1)) * K / 2, slope = Math.hypot(sx, sz);
    const t = Math.min(1, Math.max(0, (slope - 0.25) / 0.75));
    return 1 - CURVE * Math.max(-1, Math.min(1, lap / 1.5)) - STEEP * t * t * (3 - 2 * t);
  }

  /**
   * Hills changed inside `area` ([x0, z0, x1, z1], world units; all of the island if omitted): move those
   * ground vertices in place, refresh their normals, and rebuild the cliff faces only if the area reaches one.
   */
  updateHeights(area?: readonly [number, number, number, number]) {
    const W = this.world, H = W.hill, g = this.top.geometry, p = g.attributes.position as THREE.BufferAttribute;
    // tiles touched, one tile wider so normals at the rim (which read neighbouring samples) update too
    const tx0 = area ? Math.max(0, Math.floor(area[0] + HALF) - 1) : 0, tx1 = area ? Math.min(N - 1, Math.floor(area[2] + HALF) + 1) : N - 1;
    const tz0 = area ? Math.max(0, Math.floor(area[1] + HALF) - 1) : 0, tz1 = area ? Math.min(N - 1, Math.floor(area[3] + HALF) + 1) : N - 1;
    const per = (SUB + 1) * (SUB + 1);
    let walls = !area;
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const v0 = (tz * N + tx) * per;
      for (let v = v0; v < v0 + per; v++) p.setY(v, this.baseY[v] + H[this.sampleOf[v]]);
      this.writeNormals(g, v0, v0 + per);
      this.recolor(this.ground, v0, v0 + per);
      // a cliff face, bank or the island rim along this tile follows the hills too
      if (!walls) for (const [dx, dz] of DIRS) {
        const nx = tx + dx, nz = tz + dz;
        if (!W.inBounds(nx, nz) || W.level(nx, nz) !== W.level(tx, tz) || W.isWater(nx, nz) !== W.isWater(tx, tz)) { walls = true; break; }
      }
    }
    p.needsUpdate = true;
    g.computeBoundingSphere(); g.computeBoundingBox();
    if (walls) {
      this.group.remove(this.walls); this.walls.geometry.dispose();
      this.walls = this.buildWalls();
      this.group.add(this.walls);
    }
  }

  /** Ground normals from the hill slope (central differences), so neighbouring tiles shade seamlessly. */
  private writeNormals(g: THREE.BufferGeometry, from = 0, to = -1) {
    const H = this.world.hill, n = g.attributes.normal as THREE.BufferAttribute, v3 = new THREE.Vector3();
    for (let v = from; v < (to < 0 ? n.count : to); v++) {
      const s = this.sampleOf[v], gx = s % HN, gz = (s / HN) | 0;
      const xa = Math.max(0, gx - 1), xb = Math.min(HN - 1, gx + 1), za = Math.max(0, gz - 1), zb = Math.min(HN - 1, gz + 1);
      const dx = (H[gz * HN + xb] - H[gz * HN + xa]) * K / Math.max(1, xb - xa), dz = (H[zb * HN + gx] - H[za * HN + gx]) * K / Math.max(1, zb - za);
      v3.set(-dx, 1, -dz).normalize();
      n.setXYZ(v, v3.x, v3.y, v3.z);
    }
    n.needsUpdate = true;
  }

  private buildTop() {
    const pos: number[] = [], idx: number[] = [], H = this.world.hill;
    this.factor = []; this.tileOf = []; this.sampleOf = []; this.baseY = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const y = this.world.groundY(tx, tz), base = pos.length / 3, x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const x = x0 + i / SUB, z = z0 + j / SUB, si = (tz * K + j) * HN + tx * K + i;
        pos.push(x, y + H[si], z); this.factor.push(groundFactor(x, z)); this.tileOf.push(this.world.idx(tx, tz));
        this.sampleOf.push(si); this.baseY.push(y);
      }
      for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
        const a = base + j * (SUB + 1) + i, b = a + 1, c = a + SUB + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setIndex(idx);
    this.writeNormals(g);
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM }));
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
        const segs = K;
        const base = pos.length / 3;
        for (let s = 0; s <= segs; s++) {
          const t = s / segs, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          // both sides of a step share the hill offset on their common edge, so it lifts top and bottom alike
          const hl = W.hillAt(x, z), wTop = top + hl;
          const bottom = rim ? -DEPTH - jag(x, z) : flatBottom + hl;
          const along = dx !== 0 ? z : x;
          for (const y of [wTop, bottom]) {
            pos.push(x, y, z); nor.push(dx, 0, dz);
            uv.push(along / 2, 1 - (wTop - y) / WALL);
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


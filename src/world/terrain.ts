import * as THREE from 'three';
import { hash3, toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { DEPTH, DIRS, GN, HALF, K2, N, Surface, World } from './world';

/** Ground vertices per tile edge: one per plateau-field sample, so cliff faces have shape. */
const SUB = K2;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;
/** World units covered by one vertical repeat of the cliff texture. */
const WALL = 4;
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

/**
 * The ground: one (SUB+1)² vertex patch per tile, each vertex on its own tile's surface (soft plateaus plus
 * hills, or the river bed), so tiles can part at exact steps while soft plateau edges stay seamless. Steep
 * ground shows the soil-and-rock texture (see the ground shader); walls fill the gaps where neighbouring
 * tiles' surfaces part: river banks, exact steps beside water, and the island rim.
 */
export class Terrain {
  readonly group = new THREE.Group();
  private top!: THREE.Mesh;
  private walls!: THREE.Mesh;
  private factor: number[] = [];
  /** Per vertex: its ground sample (index into World.G). */
  private sampleOf: number[] = [];
  private ground = '#7aa648';

  constructor(private world: World, ground: string) { this.build(ground); }

  build(ground: string) {
    this.world.updatePlateau();
    this.group.clear();
    this.top = this.buildTop();
    this.walls = this.buildWalls();
    this.group.add(this.top, this.walls);
    this.recolor(ground);
  }

  /** Repaint the ground (season change), or just vertices [from, to). */
  recolor(ground: string, from = 0, to = -1) {
    this.ground = ground;
    const col = this.top.geometry.attributes.color as THREE.BufferAttribute;
    const g = new THREE.Color(ground), c = new THREE.Color(), per = (SUB + 1) * (SUB + 1);
    const surfCols: Record<number, THREE.Color> = {};
    for (const k in SURFACE_COLOR) surfCols[+k] = new THREE.Color(SURFACE_COLOR[+k]);
    for (let i = from; i < (to < 0 ? col.count : to); i++) {
      const t = (i / per) | 0, s = this.world.surf[t];
      c.copy(surfCols[s] ?? g).multiplyScalar(this.factor[i] * (s === Surface.Water ? 1 : this.shape(this.sampleOf[i])));
      col.setXYZ(i, c.r, c.g, c.b);
    }
    col.needsUpdate = true;
  }

  /**
   * How the land's shape tints the ground, independent of the sun: crests and lips a little lighter, hollows
   * and the feet of cliffs darker (like ambient occlusion), steep slopes a touch darker. Flat ground: 1.
   */
  private shape(si: number) {
    const G = this.world.G, gx = si % GN, gz = (si / GN) | 0;
    const h = (dx: number, dz: number) => G[Math.max(0, Math.min(GN - 1, gz + dz)) * GN + Math.max(0, Math.min(GN - 1, gx + dx))];
    const e = 2 / K2; // curvature over a quarter tile, so single samples don't speckle
    const c = h(0, 0), lap = (h(-2, 0) + h(2, 0) + h(0, -2) + h(0, 2) - 4 * c) / (e * e);
    const slope = Math.hypot(h(1, 0) - h(-1, 0), h(0, 1) - h(0, -1)) / e;
    const t = Math.min(1, Math.max(0, (slope - 0.25) / 0.75));
    return 1 - CURVE * Math.max(-1, Math.min(1, lap / 1.5)) - STEEP * t * t * (3 - 2 * t);
  }

  /**
   * Hills changed inside `area` ([x0, z0, x1, z1], world units; all of the island if omitted): move those
   * ground vertices in place, refresh their normals and colour, and rebuild the walls only if the area reaches one.
   */
  updateHeights(area?: readonly [number, number, number, number]) {
    const W = this.world, g = this.top.geometry, p = g.attributes.position as THREE.BufferAttribute;
    // tiles touched, one tile wider so normals and shading at the rim (which read neighbours) update too
    const tx0 = area ? Math.max(0, Math.floor(area[0] + HALF) - 1) : 0, tx1 = area ? Math.min(N - 1, Math.floor(area[2] + HALF) + 1) : N - 1;
    const tz0 = area ? Math.max(0, Math.floor(area[1] + HALF) - 1) : 0, tz1 = area ? Math.min(N - 1, Math.floor(area[3] + HALF) + 1) : N - 1;
    const per = (SUB + 1) * (SUB + 1);
    W.updateGround(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    let walls = !area;
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const v0 = (tz * N + tx) * per;
      const lip = g.attributes.aLip as THREE.BufferAttribute;
      for (let v = v0; v < v0 + per; v++) {
        const x = p.getX(v), z = p.getZ(v);
        p.setY(v, this.vertexY(tx, tz, v - v0, x, z, this.sampleOf[v])); lip.setX(v, W.lipAt(x, z) + W.hillAt(x, z));
      }
      lip.needsUpdate = true;
      this.writeNormals(g, v0, v0 + per);
      this.recolor(this.ground, v0, v0 + per);
      if (!walls) walls = this.hasWall(tx, tz);
    }
    p.needsUpdate = true;
    g.computeBoundingSphere(); g.computeBoundingBox();
    if (walls) {
      this.group.remove(this.walls); this.walls.geometry.dispose();
      this.walls = this.buildWalls();
      this.group.add(this.walls);
    }
  }

  /** Could a wall stand on one of this tile's edges (rim, water, or a different level next door)? */
  private hasWall(tx: number, tz: number) {
    const W = this.world;
    for (const [dx, dz] of DIRS) {
      const nx = tx + dx, nz = tz + dz;
      if (!W.inBounds(nx, nz) || W.level(nx, nz) !== W.level(tx, tz) || W.isWater(nx, nz) !== W.isWater(tx, tz)) return true;
    }
    return false;
  }

  /** A vertex's height: the shared ground sample inside a tile; on its border, the tile's own surface (tiles may part there). */
  private vertexY(tx: number, tz: number, local: number, x: number, z: number, si: number) {
    const i = local % (SUB + 1), j = (local / (SUB + 1)) | 0;
    return i === 0 || j === 0 || i === SUB || j === SUB ? this.world.tileSurface(tx, tz, x, z) : this.world.G[si];
  }

  /** Ground normals from the ground samples (central differences), so soft edges and hills shade smoothly. */
  private writeNormals(g: THREE.BufferGeometry, from = 0, to = -1) {
    const W = this.world, G = W.G, n = g.attributes.normal as THREE.BufferAttribute;
    const v3 = new THREE.Vector3(), per = (SUB + 1) * (SUB + 1);
    for (let v = from; v < (to < 0 ? n.count : to); v++) {
      if (W.surf[(v / per) | 0] === Surface.Water) { n.setXYZ(v, 0, 1, 0); continue; }
      const s = this.sampleOf[v], gx = s % GN, gz = (s / GN) | 0;
      const xa = Math.max(0, gx - 1), xb = Math.min(GN - 1, gx + 1), za = Math.max(0, gz - 1), zb = Math.min(GN - 1, gz + 1);
      const dx = (G[gz * GN + xb] - G[gz * GN + xa]) * K2 / (xb - xa), dz = (G[zb * GN + gx] - G[za * GN + gx]) * K2 / (zb - za);
      v3.set(-dx, 1, -dz).normalize();
      n.setXYZ(v, v3.x, v3.y, v3.z);
    }
    n.needsUpdate = true;
  }

  private buildTop() {
    const W = this.world, pos: number[] = [], lip: number[] = [], idx: number[] = [];
    this.factor = []; this.sampleOf = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      const base = pos.length / 3, x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const x = x0 + i / SUB, z = z0 + j / SUB, si = (tz * K2 + j) * GN + tx * K2 + i;
        this.sampleOf.push(si);
        pos.push(x, this.vertexY(tx, tz, j * (SUB + 1) + i, x, z, si), z); this.factor.push(groundFactor(x, z));
        lip.push(W.lipAt(x, z) + W.hillAt(x, z));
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
    g.setAttribute('aLip', new THREE.Float32BufferAttribute(lip, 1));
    g.setIndex(idx);
    this.writeNormals(g);
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM, rock: TEX.cliff }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever two neighbouring tiles' surfaces part along their shared edge: river banks (down
   * to the bed), exact steps beside water, and the island rim down to its ragged underside. Soft plateau
   * edges are one continuous surface, so they need none. Water stays open where it flows on or pours over.
   */
  private buildWalls() {
    const W = this.world, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!this.hasWall(tx, tz)) continue;
      DIRS.forEach(([dx, dz], d) => {
        const nx = tx + dx, nz = tz + dz, rim = !W.inBounds(nx, nz), water = W.isWater(tx, tz);
        // A water tile's wall starts at its bank top, except where the water carries on: into more water,
        // or pouring over the side (a waterfall hangs there instead of a wall of glass).
        const open = water && (W.spills(tx, tz, d) || W.isWater(nx, nz));
        const x0 = tx - HALF, z0 = tz - HALF;
        let ax: number, az: number, bx: number, bz: number;
        if (dx === 1) { ax = bx = x0 + 1; az = z0; bz = z0 + 1; }
        else if (dx === -1) { ax = bx = x0; az = z0; bz = z0 + 1; }
        else if (dz === 1) { az = bz = z0 + 1; ax = x0; bx = x0 + 1; }
        else { az = bz = z0; ax = x0; bx = x0 + 1; }
        const tops: number[] = [], bots: number[] = [], xs: number[] = [], zs: number[] = [];
        let any = false;
        for (let s = 0; s <= SUB; s++) {
          const t = s / SUB, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
          const top = water ? (open ? W.groundY(tx, tz) : W.topY(tx, tz)) : W.tileSurface(tx, tz, x, z);
          const bottom = rim ? -DEPTH - jag(x, z) : W.isWater(nx, nz) ? W.groundY(nx, nz) : W.tileSurface(nx, nz, x, z);
          tops.push(top); bots.push(Math.min(top, bottom)); xs.push(x); zs.push(z);
          if (top - bottom > 1e-3) any = true;
        }
        if (!any) return;
        const base = pos.length / 3;
        for (let s = 0; s <= SUB; s++) {
          const along = dx !== 0 ? zs[s] : xs[s];
          for (const y of [tops[s], bots[s]]) {
            pos.push(xs[s], y, zs[s]); nor.push(dx, 0, dz);
            uv.push(along / 2, 1 - (tops[s] - y) / WALL);
          }
        }
        for (let s = 0; s < SUB; s++) {
          if (tops[s] - bots[s] < 1e-3 && tops[s + 1] - bots[s + 1] < 1e-3) continue;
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

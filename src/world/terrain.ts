import { TUNE } from '../tune';
import * as THREE from 'three';
import { hash3, toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { CARVE } from './hydro';
import { DEPTH, DIRS, GN, HALF, HILL_MAX, HILL_MIN, K2, LH, MAX_LEVEL, MIN_LEVEL, N, World } from './world';

/** Ground vertices per tile edge: one per plateau-field sample, so cliff faces have shape. */
const SUB = K2;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;
/** World units covered by one vertical repeat of the cliff texture. */
const WALL = 4;
/** River bed (where the carve is deep) and the sandy band along the shore. */
const BED = new THREE.Color(), SAND = new THREE.Color(); // set from TUNE.water on each recolour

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
  /** Slope and curvature shade is shared by vertices that use the same ground sample. */
  private shade = new Float32Array(0);
  private ground = '#7aa648';

  constructor(private world: World, ground: string, private region?: readonly [number, number, number, number]) { this.build(ground); }

  build(ground: string) {
    if (this.region) this.world.updatePlateau(...this.region);
    else this.world.updatePlateau();
    this.top?.geometry.dispose(); this.walls?.geometry.dispose();
    this.group.clear();
    this.top = this.buildTop();
    this.walls = this.buildWalls();
    this.group.add(this.top, this.walls);
    this.recolor(ground);
  }

  /** Repaint the ground (season change), or just vertices [from, to). */
  recolor(ground: string, from = 0, to = -1) {
    this.ground = ground;
    const W = this.world, col = this.top.geometry.attributes.color as THREE.BufferAttribute;
    const g = new THREE.Color(ground), c = new THREE.Color();
    SAND.set(TUNE.water.sand); BED.set(TUNE.water.bed);
    for (let i = from; i < (to < 0 ? col.count : to); i++) {
      const si = this.sampleOf[i], m = W.wmask[si];
      c.copy(g).multiplyScalar(this.factor[i] * this.shade[si]);
      if (m > 0.12) {
        // sand rises out of the water along the shore; under the water the bed goes dark and muddy
        const sand = Math.min(1, (m - 0.12) / 0.16), bed = Math.min(1, Math.max(0, (m - 0.5) / 0.25));
        c.lerp(SAND, sand * (1 - bed)).lerp(BED, bed);
      }
      col.setXYZ(i, c.r, c.g, c.b);
    }
    if (from === 0 && to < 0) col.clearUpdateRanges(); // all of it goes up, whatever ranges an edit queued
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

  private updateShade(gx0: number, gz0: number, gx1: number, gz1: number) {
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const si = gz * GN + gx;
      this.shade[si] = this.shape(si);
    }
  }

  /**
   * The land changed inside `area` ([x0, z0, x1, z1], world units; all of the island if omitted): move those
   * ground vertices in place, refresh their normals and colour, and rebuild the walls if the area reaches one
   * (or `walls` says a building's pad came or went). Only the touched vertex range is sent to the GPU.
   */
  updateHeights(area?: readonly [number, number, number, number], walls = !area) {
    if (this.region) { this.build(this.ground); return; }
    const W = this.world, g = this.top.geometry, p = g.attributes.position as THREE.BufferAttribute, lip = g.attributes.aLip as THREE.BufferAttribute;
    // tiles touched, one tile wider so normals and shading at the rim (which read neighbours) update too
    const tx0 = area ? Math.max(0, Math.floor(area[0] + HALF) - 1) : 0, tx1 = area ? Math.min(N - 1, Math.floor(area[2] + HALF) + 1) : N - 1;
    const tz0 = area ? Math.max(0, Math.floor(area[1] + HALF) - 1) : 0, tz1 = area ? Math.min(N - 1, Math.floor(area[3] + HALF) + 1) : N - 1;
    const per = (SUB + 1) * (SUB + 1), P = p.array as Float32Array, L = lip.array as Float32Array;
    W.updateGround(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const v0 = (tz * N + tx) * per;
      for (let v = v0; v < v0 + per; v++) {
        const x = P[v * 3], z = P[v * 3 + 2], si = this.sampleOf[v];
        P[v * 3 + 1] = this.vertexY(tx, tz, v - v0, x, z, si); L[v] = W.lip[si] + W.hillAt(x, z);
      }
      this.writeNormals(g, v0, v0 + per);
      this.recolor(this.ground, v0, v0 + per);
      if (!walls) walls = this.hasWall(tx, tz);
    }
    // the touched tiles' vertices: whole rows of tiles from the first to the last
    const from = (tz0 * N + tx0) * per, count = ((tz1 * N + tx1 + 1) * per) - from;
    for (const [att, size] of [[p, 3], [lip, 1], [g.attributes.normal, 3], [g.attributes.color, 3]] as const) {
      (att as THREE.BufferAttribute).addUpdateRange(from * size, count * size); att.needsUpdate = true;
    }
    if (walls) {
      this.group.remove(this.walls); this.walls.geometry.dispose();
      this.walls = this.buildWalls();
      this.group.add(this.walls);
    }
  }

  /** Could a wall stand on one of this tile's edges? Only at the island rim and around a building's exact pad. */
  private hasWall(tx: number, tz: number) {
    const W = this.world;
    if (W.pinned[W.idx(tx, tz)]) return true;
    for (const [dx, dz] of DIRS) {
      const nx = tx + dx, nz = tz + dz;
      if (!W.inBounds(nx, nz) || W.pinned[W.idx(nx, nz)]) return true;
    }
    return false;
  }

  /** A vertex's height: the shared ground sample inside a tile; on its border, the tile's own surface (tiles may part there). */
  private vertexY(tx: number, tz: number, local: number, x: number, z: number, si: number) {
    const i = local % (SUB + 1), j = (local / (SUB + 1)) | 0;
    // on a tile's border it's the tile's own surface, which only parts from the shared sample at an exact pad
    return (i === 0 || j === 0 || i === SUB || j === SUB) && this.world.soft[si] < 1 ? this.world.tileSurface(tx, tz, x, z) : this.world.G[si];
  }

  /** Ground normals from the ground samples (central differences), so soft edges and hills shade smoothly. */
  private writeNormals(g: THREE.BufferGeometry, from = 0, to = -1) {
    const G = this.world.G, n = g.attributes.normal as THREE.BufferAttribute;
    const v3 = new THREE.Vector3();
    for (let v = from; v < (to < 0 ? n.count : to); v++) {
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
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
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
    this.shade = new Float32Array(W.G.length);
    this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    // bounds fixed to everything the land can reach, so edits never have to recompute them over every vertex
    g.boundingBox = new THREE.Box3(new THREE.Vector3(tx0 - HALF, MIN_LEVEL * LH - CARVE + HILL_MIN, tz0 - HALF), new THREE.Vector3(tx1 + 1 - HALF, MAX_LEVEL * LH + HILL_MAX, tz1 + 1 - HALF));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM, rock: TEX.cliff }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever two neighbouring tiles' surfaces part along their shared edge: the island rim down
   * to its ragged underside, and exact steps at a building's pad. Soft plateau edges, banks and river beds are
   * one continuous surface, so they need none.
   */
  private buildWalls() {
    const W = this.world, pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!this.hasWall(tx, tz)) continue;
      DIRS.forEach(([dx, dz]) => {
        const nx = tx + dx, nz = tz + dz, rim = !W.inBounds(nx, nz);
        if (!rim && W.isWater(tx, tz) && W.isWater(nx, nz)) return; // a waterfall's own sheet is the face there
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
          const top = W.tileSurface(tx, tz, x, z);
          const bottom = rim ? -DEPTH - jag(x, z) : W.tileSurface(nx, nz, x, z);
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

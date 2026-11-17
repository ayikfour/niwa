import type { TileRect } from './regions';
import { TUNE } from '../tune';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, toonMat } from '../render/shared';
import { CARVE } from './hydro';
import { DEPTH, DIRS, GN, HALF, HILL_MAX, HILL_MIN, K2, LH, MAX_LEVEL, MIN_LEVEL, N, Surface, vnoise, World } from './world';

/** Ground vertices per tile edge: one per plateau-field sample, so cliff faces have shape. */
const SUB = K2;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;
/** Directions sampled for the shade at the foot of a rise. */
const FOOT_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]] as const;
/** River bed (where the carve is deep) and the sandy band along the shore. */
const BED = new THREE.Color(), SAND = new THREE.Color(); // set from TUNE.water on each recolour
const SOIL = new THREE.Color('#84725b');
const ROCK_TOP = new THREE.Color('#b5b4a4'), ROCK_MID = new THREE.Color('#787a72');
const ROCK_BOTTOM = new THREE.Color('#2b3549'), ROCK_PAD = new THREE.Color('#826e58');
const cliffMat = toonMat({ vertexColors: true, side: THREE.DoubleSide });
const screeMat = toonMat({ vertexColors: true, flat: true });
/** Cliffs at least this many levels high shed a few loose rocks at their foot. */
const SCREE_MIN = 2;

/** Ground-colour variation, banded so the toon shading turns it into soft patches (from the lab). */
const groundFactor = (x: number, z: number) => {
  const n = 0.5 + 0.25 * (Math.sin(x * 0.7 + z * 0.4) + Math.sin(z * 0.9 - x * 0.5));
  return n < 0.35 ? 0.9 : n > 0.68 ? 1.07 : 1.0;
};
/** Continuous underside variation across tile boundaries. */
const jag = (x: number, z: number) => {
  return 0.28 * (vnoise(x * 0.55, z * 0.55, 5) * 2 - 1) +
    0.12 * (vnoise(x * 1.4, z * 1.4, 6) * 2 - 1);
};
/** Large, irregular colour planes on a rock face, independent of tile edges. */
const rockShade = (along: number, y: number) => {
  const sx = 1.8, sy = 1.45, gx = Math.floor(along / sx), gy = Math.floor(y / sy);
  let best = Infinity, second = Infinity, shade = 1;
  for (let z = gy - 1; z <= gy + 1; z++) for (let x = gx - 1; x <= gx + 1; x++) {
    const px = (x + 0.2 + hash3(x, z, 0, 201) * 0.6) * sx;
    const py = (z + 0.2 + hash3(x, z, 0, 202) * 0.6) * sy;
    const d = (along - px) ** 2 + (y - py) ** 2;
    if (d < best) { second = best; best = d; shade = 0.82 + hash3(x, z, 0, 203) * 0.38; }
    else if (d < second) second = d;
  }
  return shade * (Math.sqrt(second) - Math.sqrt(best) < 0.08 ? 0.72 : 1);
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
  private scree: THREE.Mesh | null = null;
  private factor: number[] = [];
  private edgeRock: number[] = [];
  private tileOf: number[] = [];
  /** Per vertex: its ground sample (index into World.G). */
  private sampleOf: number[] = [];
  /** Slope and curvature shade is shared by vertices that use the same ground sample. */
  private shade = new Float32Array(0);
  private soil = new Float32Array(0);
  /** Untinted wall colours and the grass share at each final wall vertex. */
  private wallRock = new Float32Array(0);
  private wallGrass = new Float32Array(0);
  private ground = '#7aa648';

  constructor(private world: World, ground: string, private region?: readonly [number, number, number, number],
    private showGrid = false) { this.build(ground); }

  build(ground: string) {
    if (this.region) this.world.updatePlateau(...this.region);
    else this.world.updatePlateau();
    this.top?.geometry.dispose(); this.walls?.geometry.dispose();
    this.group.clear();
    this.ground = ground;
    this.top = this.buildTop();
    this.walls = this.buildWalls();
    this.group.add(this.top, this.walls);
    this.rebuildScree();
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
      // Higher ground a little lighter and warmer, sunken ground darker and cooler, by the smooth height so slopes blend.
      const lift = TUNE.terrain.heightTint * Math.max(-3, Math.min(5, W.G[si] / LH));
      c.setRGB(c.r * (1 + lift * 1.15), c.g * (1 + lift), c.b * (1 + lift * 0.5));
      // Interior level changes expose earth. The rocky island shell uses its own wall texture.
      c.lerp(SOIL, this.soil[si]);
      const edge = this.edgeRock[i];
      if (edge > 0) {
        const tile = this.tileOf[i];
        if (!W.isWater(tile % N, Math.floor(tile / N))) c.lerp(ROCK_TOP, edge * TUNE.islandEdge.exposedAmount * 0.7);
      }
      if (m > 0.12) {
        // sand rises out of the water along the shore; under the water the bed goes dark and muddy
        const sand = Math.min(1, (m - 0.12) / 0.16), bed = Math.min(1, Math.max(0, (m - 0.5) / 0.25));
        c.lerp(SAND, sand * (1 - bed)).lerp(BED, bed);
      }
      col.setXYZ(i, c.r, c.g, c.b);
    }
    if (from === 0 && to < 0) col.clearUpdateRanges(); // all of it goes up, whatever ranges an edit queued
    col.needsUpdate = true;
    if (from === 0 && to < 0) this.recolorWalls(g);
  }

  private recolorWalls(grass: THREE.Color, geometry = this.walls.geometry) {
    const c = geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < c.count; i++) {
      const j = i * 3, w = this.wallGrass[i];
      c.setXYZ(i, this.wallRock[j] + grass.r * w, this.wallRock[j + 1] + grass.g * w, this.wallRock[j + 2] + grass.b * w);
    }
    c.needsUpdate = true;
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
    this.soil[si] = Math.min(1, Math.max(0, (slope - 0.65) / 1.0));
    const t = Math.min(1, Math.max(0, (slope - 0.25) / 0.75));
    // The foot of a rise sits in its shade: compare against the highest ground within about three quarters of a tile.
    let rise = 0;
    for (const r of [2, 4, 6]) {
      const falloff = 1 - r / 8;
      for (const [dx, dz] of FOOT_DIRS) rise = Math.max(rise, (h(Math.round(dx * r), Math.round(dz * r)) - c) * falloff);
    }
    const foot = TUNE.terrain.footShadow * Math.min(1, Math.max(0, (rise - 0.15) / LH));
    return (1 - CURVE * Math.max(-1, Math.min(1, lap / 1.5)) - STEEP * t * t * (3 - 2 * t)) * (1 - foot);
  }

  private updateShade(gx0: number, gz0: number, gx1: number, gz1: number) {
    for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
      const si = gz * GN + gx;
      this.shade[si] = this.shape(si);
    }
  }

  /** Refresh the edited parts of the top mesh and upload only their vertex ranges. */
  updateHeights(areas: readonly TileRect[], outlines: Uint8Array, walls = false) {
    if (this.region) { this.build(this.ground); return; }
    const W = this.world, g = this.top.geometry;
    const p = g.attributes.position as THREE.BufferAttribute, lip = g.attributes.aLip as THREE.BufferAttribute;
    const per = (SUB + 1) * (SUB + 1), P = p.array as Float32Array, L = lip.array as Float32Array;
    for (const [tx0, tz0, tx1, tz1] of areas) {
      this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
      for (let tz = tz0; tz <= tz1; tz++) {
        const first = (tz * N + tx0) * per, end = (tz * N + tx1 + 1) * per;
        for (let tx = tx0; tx <= tx1; tx++) {
          const tile = W.idx(tx, tz), v0 = tile * per;
          for (let v = v0; v < v0 + per; v++) {
            const local = v - v0, i = local % (SUB + 1), j = Math.floor(local / (SUB + 1));
            let x = P[v * 3], z = P[v * 3 + 2];
            if (outlines[tile]) {
              [x, z] = W.edgePoint(tx - HALF + i / SUB, tz - HALF + j / SUB);
              P[v * 3] = x; P[v * 3 + 2] = z;
              this.factor[v] = groundFactor(x, z);
            }
            P[v * 3 + 1] = W.groundVertexY(tx, tz, i, j, x, z);
            L[v] = W.lip[this.sampleOf[v]] + W.hillAt(x, z);
          }
          if (!walls) walls = this.hasWall(tx, tz);
        }
        this.writeNormals(g, first, end);
        this.recolor(this.ground, first, end);
        for (const [att, size] of [[p, 3], [lip, 1], [g.attributes.normal, 3], [g.attributes.color, 3]] as const) {
          (att as THREE.BufferAttribute).addUpdateRange(first * size, (end - first) * size);
          att.needsUpdate = true;
        }
      }
    }
    if (walls) {
      this.group.remove(this.walls); this.walls.geometry.dispose();
      this.walls = this.buildWalls();
      this.group.add(this.walls);
    }
    this.rebuildScree();
  }

  /** Loose rocks at the foot of tall interior cliffs. Cheap enough to redo for the whole island after any edit. */
  private rebuildScree() {
    if (this.scree) { this.group.remove(this.scree); this.scree.geometry.dispose(); this.scree = null; }
    const W = this.world, parts: THREE.BufferGeometry[] = [], tint = new THREE.Color();
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!W.hasLand(tx, tz) || W.isWater(tx, tz) || W.isPainted(tx, tz) || W.isPath(tx, tz) ||
          W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz)) continue;
      DIRS.forEach(([dx, dz], d) => {
        const drop = W.hasLand(tx + dx, tz + dz) ? W.level(tx + dx, tz + dz) - W.level(tx, tz) : 0;
        if (drop < SCREE_MIN) return;
        const count = Math.min(4, drop - 1 + Math.floor(hash3(tx, tz, d, 301) * 2));
        for (let k = 0; k < count; k++) {
          const r = (salt: number) => hash3(tx, tz, d * 8 + k, salt);
          // From a point on the shared edge, walk away from the cliff to where its face meets this tile's ground.
          const t = 0.12 + 0.76 * r(302) - 0.5;
          const ex = tx - HALF + 0.5 + dx * 0.5 + Math.abs(dz) * t, ez = tz - HALF + 0.5 + dz * 0.5 + Math.abs(dx) * t;
          let x = ex, z = ez, found = false;
          for (let step = 0; step <= 0.75 && !found; step += 1 / 16) {
            x = ex - dx * step; z = ez - dz * step;
            found = W.groundAt(x, z) < W.topY(tx, tz) + W.hillAt(x, z) + 0.06;
          }
          if (!found) continue;
          const out = 0.03 + 0.12 * r(303);
          x -= dx * out; z -= dz * out;
          const [fx, fz] = W.tileAt(x, z);
          if (!W.hasLand(fx, fz) || W.isPath(fx, fz) || W.wetAt(x, z) > 0.2) continue;
          const size = (0.055 + 0.075 * r(304)) * (drop >= 3 ? 1.25 : 1);
          const g = new THREE.IcosahedronGeometry(1, 0);
          g.scale(size, size * (0.55 + 0.25 * r(305)), size * (0.8 + 0.3 * r(306)));
          g.rotateY(r(307) * Math.PI * 2);
          g.translate(x, W.groundAt(x, z) + size * 0.2, z);
          tint.copy(ROCK_MID).lerp(ROCK_TOP, r(308) * 0.6).multiplyScalar(0.9 + 0.2 * r(309));
          const colors = new Float32Array(g.attributes.position.count * 3);
          for (let i = 0; i < colors.length; i += 3) { colors[i] = tint.r; colors[i + 1] = tint.g; colors[i + 2] = tint.b; }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
          parts.push(g);
        }
      });
    }
    if (!parts.length) return;
    this.scree = new THREE.Mesh(mergeGeometries(parts), screeMat);
    parts.forEach(g => g.dispose());
    this.scree.castShadow = this.scree.receiveShadow = true;
    this.group.add(this.scree);
  }

  /** Could a wall stand on one of this tile's edges? Only at the island rim and around a building's exact pad. */
  private hasWall(tx: number, tz: number) {
    const W = this.world;
    if (!W.hasLand(tx, tz)) return false;
    if (W.pinned[W.idx(tx, tz)]) return true;
    for (const [dx, dz] of DIRS) {
      const nx = tx + dx, nz = tz + dz;
      if (!W.hasLand(nx, nz) || W.pinned[W.idx(nx, nz)]) return true;
    }
    return false;
  }

  private rimDistance(tx: number, tz: number, x: number, z: number) {
    return this.world.rimDistance(tx, tz, x, z);
  }

  private rimDrop(tx: number, tz: number, x: number, z: number) {
    return this.world.rimDrop(tx, tz, x, z);
  }

  /** Ground normals include the island shoulder, so its rounded height profile also shades as a slope. */
  private writeNormals(g: THREE.BufferGeometry, from = 0, to = -1) {
    const G = this.world.G, n = g.attributes.normal as THREE.BufferAttribute;
    const v3 = new THREE.Vector3();
    for (let v = from; v < (to < 0 ? n.count : to); v++) {
      const s = this.sampleOf[v], gx = s % GN, gz = (s / GN) | 0;
      const xa = Math.max(0, gx - 1), xb = Math.min(GN - 1, gx + 1), za = Math.max(0, gz - 1), zb = Math.min(GN - 1, gz + 1);
      let dx = (G[gz * GN + xb] - G[gz * GN + xa]) * K2 / (xb - xa), dz = (G[zb * GN + gx] - G[za * GN + gx]) * K2 / (zb - za);
      const tile = this.tileOf[v], tx = tile % N, tz = Math.floor(tile / N);
      if (this.world.hasLand(tx, tz) && !this.world.isWater(tx, tz) && !this.world.pinned[tile]) {
        const sx = gx / K2 - HALF, sz = gz / K2 - HALF;
        const x0 = tx - HALF, z0 = tz - HALF;
        const ax = Math.max(x0, sx - 1 / K2), bx = Math.min(x0 + 1, sx + 1 / K2);
        const az = Math.max(z0, sz - 1 / K2), bz = Math.min(z0 + 1, sz + 1 / K2);
        dx -= (this.rimDrop(tx, tz, bx, sz) - this.rimDrop(tx, tz, ax, sz)) / (bx - ax);
        dz -= (this.rimDrop(tx, tz, sx, bz) - this.rimDrop(tx, tz, sx, az)) / (bz - az);
      }
      v3.set(-dx, 1, -dz).normalize();
      n.setXYZ(v, v3.x, v3.y, v3.z);
    }
    n.needsUpdate = true;
  }

  private buildTop() {
    const W = this.world, pos: number[] = [], lip: number[] = [], idx: number[] = [], uv: number[] = [];
    this.factor = []; this.edgeRock = []; this.tileOf = []; this.sampleOf = [];
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const base = pos.length / 3, x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const sx = x0 + i / SUB, sz = z0 + j / SUB, [x, z] = W.edgePoint(sx, sz), si = (tz * K2 + j) * GN + tx * K2 + i;
        this.sampleOf.push(si);
        this.tileOf.push(W.idx(tx, tz));
        pos.push(x, W.groundVertexY(tx, tz, i, j, x, z), z); this.factor.push(groundFactor(x, z));
        if (this.showGrid) uv.push((tx + i / SUB) / N, 1 - (tz + j / SUB) / N);
        const d = this.rimDistance(tx, tz, sx, sz);
        const patch = 0.65 * vnoise(sx * 0.95, sz * 0.95, 221) + 0.35 * vnoise(sx * 2.7, sz * 2.7, 222);
        const E = TUNE.islandEdge;
        const patchStrength = Math.min(1, Math.max(0, (patch - E.patchThreshold + 0.1) / 0.28));
        const patchSoft = patchStrength * patchStrength * (3 - 2 * patchStrength);
        const edge = E.exposedWidth > 0 ? Math.max(0, 1 - d / E.exposedWidth) : 0;
        this.edgeRock.push(edge * edge * (3 - 2 * edge) * patchSoft);
        lip.push(W.lipAt(x, z) + W.hillAt(x, z));
      }
      if (!W.hasLand(tx, tz)) continue;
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
    if (this.showGrid) g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.writeNormals(g);
    this.shade = new Float32Array(W.G.length);
    this.soil = new Float32Array(W.G.length);
    this.updateShade(tx0 * K2, tz0 * K2, (tx1 + 1) * K2, (tz1 + 1) * K2);
    // bounds fixed to everything the land can reach, so edits never have to recompute them over every vertex
    g.boundingBox = new THREE.Box3(
      new THREE.Vector3(tx0 - HALF - 0.6, MIN_LEVEL * LH - CARVE + HILL_MIN, tz0 - HALF - 0.6),
      new THREE.Vector3(tx1 + 1 - HALF + 0.6, MAX_LEVEL * LH + HILL_MAX, tz1 + 1 - HALF + 0.6));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM, gridTiles: this.showGrid ? N : 0, strata: LH }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever two neighbouring tiles' surfaces part along their shared edge: the island rim down
   * to its ragged underside, and exact steps at a building's pad. Soft plateau edges, banks and river beds are
   * one continuous surface, so they need none.
   */
  private buildWalls() {
    const W = this.world, pos: number[] = [], normal: number[] = [], color: number[] = [], grassShare: number[] = [], idx: number[] = [];
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!this.hasWall(tx, tz)) continue;
      DIRS.forEach(([dx, dz]) => {
        const nx = tx + dx, nz = tz + dz, rim = !W.hasLand(nx, nz);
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
          const t = s / SUB, sx = ax + (bx - ax) * t, sz = az + (bz - az) * t;
          const [x, z] = W.edgePoint(sx, sz);
          const top = W.tileSurface(tx, tz, sx, sz) - (rim ? this.rimDrop(tx, tz, sx, sz) : 0);
          const bottom = rim ? -DEPTH - jag(x, z) : W.tileSurface(nx, nz, sx, sz);
          tops.push(top); bots.push(Math.min(top, bottom)); xs.push(x); zs.push(z);
          if (top - bottom > 1e-3) any = true;
        }
        if (!any) return;
        const base = pos.length / 3, bands = rim ? 6 : 1, rock = new THREE.Color();
        for (let s = 0; s <= SUB; s++) {
          const along = dx !== 0 ? az + (bz - az) * s / SUB : ax + (bx - ax) * s / SUB;
          let inwardX = -dx, inwardZ = -dz;
          if (rim && (s === 0 || s === SUB)) {
            // Every wall meeting this corner uses the same inward direction, so the tapered faces stay closed.
            const ix = Math.round(xs[s] + HALF), iz = Math.round(zs[s] + HALF);
            const nw = Number(W.hasLand(ix - 1, iz - 1)), ne = Number(W.hasLand(ix, iz - 1));
            const sw = Number(W.hasLand(ix - 1, iz)), se = Number(W.hasLand(ix, iz));
            const vx = ne + se - nw - sw, vz = sw + se - nw - ne, l = Math.hypot(vx, vz);
            if (l > 0) { inwardX = vx / l; inwardZ = vz / l; }
          }
          for (let band = 0; band <= bands; band++) {
            const t = band / bands, middle = Math.sin(Math.PI * t);
            // Both walls of a corner sample the same world position, so their inset and vertical relief
            // agree at every band. Sampling only distance along each wall left a slit between them.
            const broad = vnoise(xs[s] * 0.48 + t * 0.4, zs[s] * 0.48 + t * 1.8, 61) * 2 - 1;
            const detail = vnoise(xs[s] * 1.2 + t * 0.8, zs[s] * 1.2 + t * 2.4, 62) * 2 - 1;
            const roll = Math.sin(Math.PI * Math.min(1, t * 2));
            const dryRim = rim && !W.isWater(tx, tz);
            const inset = rim ? TUNE.islandEdge.faceInset * t ** 1.45 +
              (dryRim ? -0.24 : 0.22) * roll + middle * (0.38 * broad + 0.1 * detail) : 0;
            const y = tops[s] + (bots[s] - tops[s]) * t + (rim ? 0.14 * broad * middle : 0);
            pos.push(xs[s] + inwardX * inset, y, zs[s] + inwardZ * inset);
            normal.push(dx, rim ? (dryRim && band <= 1 ? 0.4 : 0.13) : 0, dz);
            rock.copy(rim ? ROCK_TOP : ROCK_PAD);
            if (rim) {
              rock.lerp(ROCK_MID, Math.min(1, t * 1.7));
              if (t > 0.45) rock.lerp(ROCK_BOTTOM, (t - 0.45) / 0.55);
            }
            const facet = 0.89 + 0.19 * vnoise(along * 0.46 + t * 0.2, t * 1.8 + along * 0.08, 64);
            rock.multiplyScalar(facet + (rim ? detail * 0.035 : 0));
            const blend = rim && W.surface(tx, tz) === Surface.Grass && !W.isWater(tx, tz)
              ? Math.max(0, 1 - (tops[s] - y) / 0.55) * 0.75 : 0;
            grassShare.push(blend);
            color.push(rock.r, rock.g, rock.b);
          }
        }
        for (let s = 0; s < SUB; s++) {
          if (tops[s] - bots[s] < 1e-3 && tops[s + 1] - bots[s + 1] < 1e-3) continue;
          for (let band = 0; band < bands; band++) {
            const a = base + s * (bands + 1) + band, b = a + 1, c = a + bands + 1, d2 = c + 1;
            idx.push(a, b, c, c, b, d2);
          }
        }
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    g.setAttribute('grassShare', new THREE.Float32BufferAttribute(grassShare, 1));
    g.setIndex(idx);
    const faceted = g.toNonIndexed();
    g.dispose();
    const p = faceted.attributes.position as THREE.BufferAttribute;
    const n = faceted.attributes.normal as THREE.BufferAttribute;
    const c = faceted.attributes.color as THREE.BufferAttribute;
    const shares = faceted.attributes.grassShare as THREE.BufferAttribute;
    this.wallRock = new Float32Array(c.count * 3);
    this.wallGrass = new Float32Array(c.count);
    for (let i = 0; i < p.count; i += 3) {
      const along = Math.abs(n.getX(i)) > Math.abs(n.getZ(i))
        ? (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3
        : (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const shade = rockShade(along, y);
      for (let j = i; j < i + 3; j++) {
        const share = shares.getX(j), k = j * 3;
        this.wallRock[k] = c.getX(j) * shade * (1 - share);
        this.wallRock[k + 1] = c.getY(j) * shade * (1 - share);
        this.wallRock[k + 2] = c.getZ(j) * shade * (1 - share);
        this.wallGrass[j] = shade * share;
      }
    }
    faceted.deleteAttribute('grassShare');
    this.recolorWalls(new THREE.Color(this.ground), faceted);
    const m = new THREE.Mesh(faceted, cliffMat);
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }
}

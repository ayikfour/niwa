import { TUNE } from '../tune';
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, toonMat } from '../render/shared';
import { CARVE } from './hydro';
import { DEPTH, DIRS, GN, HALF, HILL_MAX, HILL_MIN, K2, LH, MAX_LEVEL, MIN_LEVEL, N, vnoise, World } from './world';

/** Ground vertices per tile edge: one per plateau-field sample, so cliff faces have shape. */
const SUB = K2;
/** Shape shading of the ground: how much hollows darken / crests lighten, and steep slopes darken. */
const CURVE = 0.12, STEEP = 0.08;
/** Form light on the ground (see uFormDir): how much slopes facing toward / away from the sun shift. */
const FORM = 0.45;
/** River bed (where the carve is deep) and the sandy band along the shore. */
const BED = new THREE.Color(), SAND = new THREE.Color(); // set from TUNE.water on each recolour
const SOIL = new THREE.Color('#84725b');
const ROCK_TOP = new THREE.Color('#b5b4a4'), ROCK_MID = new THREE.Color('#787a72');
const ROCK_BOTTOM = new THREE.Color('#2b3549'), ROCK_PAD = new THREE.Color('#826e58');
const ROCK_MOSS = new THREE.Color('#819a58');
const cliffMat = toonMat({ vertexColors: true, side: THREE.DoubleSide });
const fragmentMat = toonMat({ vertexColors: true, flat: true });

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
  private fragments!: THREE.Mesh;
  private factor: number[] = [];
  private edgeRock: number[] = [];
  private tileOf: number[] = [];
  private fragmentGrass: number[] = [];
  /** Per vertex: its ground sample (index into World.G). */
  private sampleOf: number[] = [];
  /** Slope and curvature shade is shared by vertices that use the same ground sample. */
  private shade = new Float32Array(0);
  private soil = new Float32Array(0);
  private ground = '#7aa648';

  constructor(private world: World, ground: string, private region?: readonly [number, number, number, number]) { this.build(ground); }

  build(ground: string) {
    if (this.region) this.world.updatePlateau(...this.region);
    else this.world.updatePlateau();
    this.top?.geometry.dispose(); this.walls?.geometry.dispose(); this.fragments?.geometry.dispose();
    this.group.clear();
    this.ground = ground;
    this.top = this.buildTop();
    this.walls = this.buildWalls();
    this.fragments = this.buildFragments();
    this.group.add(this.top, this.walls, this.fragments);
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
      // Interior level changes expose earth. The rocky island shell uses its own wall texture.
      c.lerp(SOIL, this.soil[si]);
      const edge = this.edgeRock[i];
      if (edge > 0) {
        const tile = this.tileOf[i];
        if (!W.isWater(tile % N, Math.floor(tile / N))) c.lerp(ROCK_TOP, edge * TUNE.islandEdge.exposedAmount);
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
    if (from === 0 && to < 0 && this.fragments) {
      const caps = this.fragments.geometry.attributes.color as THREE.BufferAttribute;
      for (let i = 0; i < this.fragmentGrass.length; i++) {
        const f = this.fragmentGrass[i];
        if (f) caps.setXYZ(i, g.r * f, g.g * f, g.b * f);
      }
      caps.needsUpdate = true;
    }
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
      this.rebuildFragments();
    }
  }

  /** Debris tuning changes only this geometry; the ground and water can stay in place. */
  rebuildFragments() {
    this.group.remove(this.fragments); this.fragments.geometry.dispose();
    this.fragments = this.buildFragments();
    this.group.add(this.fragments);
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
    const W = this.world;
    if (!W.hasLand(tx, tz)) return Infinity;
    const x0 = tx - HALF, z0 = tz - HALF;
    return Math.min(
      W.hasLand(tx - 1, tz) ? Infinity : x - x0,
      W.hasLand(tx + 1, tz) ? Infinity : x0 + 1 - x,
      W.hasLand(tx, tz - 1) ? Infinity : z - z0,
      W.hasLand(tx, tz + 1) ? Infinity : z0 + 1 - z);
  }

  private rimDrop(tx: number, tz: number, x: number, z: number) {
    if (this.world.isWater(tx, tz) || this.world.pinned[this.world.idx(tx, tz)]) return 0;
    const E = TUNE.islandEdge;
    if (E.shoulderWidth <= 0) return 0;
    const u = Math.max(0, 1 - this.rimDistance(tx, tz, x, z) / E.shoulderWidth);
    return E.shoulderDrop * u * u * (3 - 2 * u);
  }

  /** A vertex's height: the shared ground sample inside a tile; on its border, the tile's own surface (tiles may part there). */
  private vertexY(tx: number, tz: number, local: number, x: number, z: number, si: number) {
    const i = local % (SUB + 1), j = (local / (SUB + 1)) | 0;
    // on a tile's border it's the tile's own surface, which only parts from the shared sample at an exact pad
    const moved = Math.abs(x - (tx - HALF + i / SUB)) + Math.abs(z - (tz - HALF + j / SUB)) > 1e-5;
    const sx = tx - HALF + i / SUB, sz = tz - HALF + j / SUB;
    const y = (i === 0 || j === 0 || i === SUB || j === SUB) && (this.world.soft[si] < 1 || moved)
      ? this.world.tileSurface(tx, tz, sx, sz) : this.world.G[si];
    return y - this.rimDrop(tx, tz, sx, sz);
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
    this.factor = []; this.edgeRock = []; this.tileOf = []; this.sampleOf = [];
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const base = pos.length / 3, x0 = tx - HALF, z0 = tz - HALF;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const sx = x0 + i / SUB, sz = z0 + j / SUB, [x, z] = W.edgePoint(sx, sz), si = (tz * K2 + j) * GN + tx * K2 + i;
        this.sampleOf.push(si);
        this.tileOf.push(W.idx(tx, tz));
        pos.push(x, this.vertexY(tx, tz, j * (SUB + 1) + i, x, z, si), z); this.factor.push(groundFactor(x, z));
        const d = this.rimDistance(tx, tz, sx, sz);
        const patch = 0.65 * vnoise(sx * 0.95, sz * 0.95, 221) + 0.35 * vnoise(sx * 2.7, sz * 2.7, 222);
        const E = TUNE.islandEdge;
        const patchStrength = Math.min(1, Math.max(0, (patch - E.patchThreshold) * 4.8));
        this.edgeRock.push(E.exposedWidth > 0 ? Math.max(0, 1 - d / E.exposedWidth) * patchStrength : 0);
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
    const m = new THREE.Mesh(g, toonMat({ vertexColors: true, ground: true, form: FORM }));
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /**
   * Vertical faces wherever two neighbouring tiles' surfaces part along their shared edge: the island rim down
   * to its ragged underside, and exact steps at a building's pad. Soft plateau edges, banks and river beds are
   * one continuous surface, so they need none.
   */
  private buildWalls() {
    const W = this.world, pos: number[] = [], normal: number[] = [], color: number[] = [], idx: number[] = [];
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
            const broad = vnoise(along * 0.48, t * 2.2, 61) * 2 - 1;
            const detail = vnoise(along * 1.2, t * 2.7, 62) * 2 - 1;
            const inset = rim ? TUNE.islandEdge.faceInset * t ** 1.45 + middle * (0.38 * broad + 0.1 * detail) : 0;
            const y = tops[s] + (bots[s] - tops[s]) * t + (rim ? 0.14 * broad * middle : 0);
            pos.push(xs[s] + inwardX * inset, y, zs[s] + inwardZ * inset);
            normal.push(dx, rim ? 0.13 : 0, dz);
            rock.copy(rim ? ROCK_TOP : ROCK_PAD);
            if (rim) {
              rock.lerp(ROCK_MID, Math.min(1, t * 1.7));
              if (t > 0.45) rock.lerp(ROCK_BOTTOM, (t - 0.45) / 0.55);
            }
            const facet = 0.89 + 0.19 * vnoise(along * 0.46 + t * 0.2, t * 1.8 + along * 0.08, 64);
            rock.multiplyScalar(facet + (rim ? detail * 0.035 : 0));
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
    g.setIndex(idx);
    const joined = mergeVertices(g, 1e-4);
    const faceted = joined.toNonIndexed();
    g.dispose(); joined.dispose();
    const p = faceted.attributes.position as THREE.BufferAttribute;
    const n = faceted.attributes.normal as THREE.BufferAttribute;
    const c = faceted.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i += 3) {
      const along = Math.abs(n.getX(i)) > Math.abs(n.getZ(i))
        ? (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3
        : (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3;
      const y = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      const shade = rockShade(along, y);
      for (let j = i; j < i + 3; j++) c.setXYZ(j, c.getX(j) * shade, c.getY(j) * shade, c.getZ(j) * shade);
    }
    const m = new THREE.Mesh(faceted, cliffMat);
    m.receiveShadow = true; m.castShadow = true;
    return m;
  }

  /** Sparse broken-off slabs of the island, with a broad grass surface and a deep rock face. */
  private buildFragments() {
    const W = this.world, pos: number[] = [], color: number[] = [], tint = new THREE.Color();
    const grass = new THREE.Color(this.ground), D = TUNE.debris;
    this.fragmentGrass = [];
    // A chipped, slightly concave footprint, long along the parent edge rather than radially round.
    const profile: readonly (readonly [number, number])[] = [
      [-0.50, -0.23], [-0.39, -0.45], [-0.12, -0.49], [-0.02, -0.33],
      [0.15, -0.47], [0.43, -0.39], [0.52, -0.13], [0.47, 0.18],
      [0.28, 0.43], [-0.03, 0.49], [-0.32, 0.36], [-0.49, 0.10],
    ];
    const addIsland = (tx: number, tz: number, d: number, cx: number, cz: number,
      topY: number, length: number, depth: number, height: number) => {
      const [dx, dz] = DIRS[d], ax = -dz, az = dx, seed = d * 3;
      const outline = profile.map(([u, v], i) => [
        u + (hash3(tx, tz, seed + i, 191) - 0.5) * D.irregularity,
        v + (hash3(tx, tz, seed + i, 192) - 0.5) * D.irregularity,
      ] as const);
      const ring = (scale: number, y: number, salt: number) => outline.map(([u, v], i) => {
        const rise = (hash3(tx, tz, seed + i, salt) - 0.5) * (salt === 193 ? 0.045 : height * 0.09);
        return new THREE.Vector3(cx + ax * u * length * scale + dx * v * depth * scale,
          y + rise, cz + az * u * length * scale + dz * v * depth * scale);
      });
      const top = ring(1, topY - 0.06, 193);
      // A detached slab must fit in the void. In a narrow hole, omit it rather than intersect the opposite shore.
      if (top.some(v => { const [x, z] = W.tileAt(v.x, v.z); return W.hasLand(x, z); })) return;
      const shoulder = ring(1.02, topY - 0.27, 194);
      const middle = ring(0.91, topY - height * 0.55, 195);
      const bottom = ring(D.baseTaper, topY - height, 196);
      const emit = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, faceId: number, band: number, cap = 0) => {
        const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
        const mx = (a.x + b.x + c.x) / 3 - cx, mz = (a.z + b.z + c.z) / 3 - cz;
        if ((cap === 1 && n.y < 0) || (cap === -1 && n.y > 0) || (!cap && n.x * mx + n.z * mz < 0)) {
          [b, c] = [c, b]; n.negate();
        }
        const variation = 0.88 + hash3(tx, tz, seed, faceId + 180) * 0.18;
        if (cap === 1) tint.copy(grass);
        else {
          tint.copy(band === 0 ? ROCK_TOP : band === 1 ? ROCK_MID : ROCK_BOTTOM);
          if (band === 0) tint.lerp(ROCK_MOSS, 0.12);
        }
        tint.multiplyScalar(variation);
        for (const v of [a, b, c]) {
          pos.push(v.x, v.y, v.z); color.push(tint.r, tint.g, tint.b);
          this.fragmentGrass.push(cap === 1 ? variation : 0);
        }
      };
      const topCenter = new THREE.Vector3(cx, topY, cz);
      const bottomCenter = new THREE.Vector3(cx, topY - height - 0.03, cz);
      for (let i = 0; i < profile.length; i++) {
        const j = (i + 1) % profile.length;
        emit(topCenter, top[i], top[j], i, 0, 1);
        for (const [band, upper, lower] of [[0, top, shoulder], [1, shoulder, middle], [2, middle, bottom]] as const) {
          emit(upper[i], lower[i], upper[j], 20 + band * 40 + i * 2, band);
          emit(upper[j], lower[i], lower[j], 21 + band * 40 + i * 2, band);
        }
        emit(bottomCenter, bottom[j], bottom[i], 160 + i, 2, -1);
      }
    };
    const [tx0, tz0, tx1, tz1] = this.region ?? [0, 0, N - 1, N - 1];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      if (!W.hasLand(tx, tz) || W.isWater(tx, tz)) continue;
      DIRS.forEach(([dx, dz], d) => {
        if (W.hasLand(tx + dx, tz + dz)) return;
        const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5;
        const score = hash3(tx, tz, d, 171);
        if (score > D.density) return;
        // Keep large fragments separated without making the result depend on tile traversal order.
        const spacing = Math.ceil(D.length * (1 + D.lengthVariation));
        for (let offset = -spacing; offset <= spacing; offset++) {
          if (!offset) continue;
          const ox = tx - dz * offset, oz = tz + dx * offset;
          if (W.hasLand(ox, oz) && !W.isWater(ox, oz) && !W.hasLand(ox + dx, oz + dz)
            && hash3(ox, oz, d, 171) < score) return;
        }
        const vary = (base: number, amount: number, salt: number) =>
          base * (1 + (hash3(tx, tz, d, salt) * 2 - 1) * amount);
        const length = vary(D.length, D.lengthVariation, 176);
        const depth = D.depth * (0.88 + hash3(tx, tz, d, 177) * 0.24);
        const height = D.height * (0.85 + hash3(tx, tz, d, 178) * 0.3);
        const [wx, wz] = W.edgePoint(ex, ez);
        const outward = vary(D.gap, D.gapVariation, 173) + depth * 0.5;
        const along = (hash3(tx, tz, d, 174) - 0.5) * 0.35;
        const cx = wx + dx * outward - dz * along, cz = wz + dz * outward + dx * along;
        const topY = W.tileSurface(tx, tz, ex, ez) - vary(D.drop, D.dropVariation, 175);
        addIsland(tx, tz, d, cx, cz, topY, length, depth, height);
      });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, fragmentMat);
    m.castShadow = true; m.receiveShadow = true;
    return m;
  }
}

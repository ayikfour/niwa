import * as THREE from 'three';
import { makeRng, toonMat } from '../render/shared';
import { pixelCanvas } from '../render/textures';
import type { TileRect } from './regions';
import type { Season } from './seasons';
import { HALF, N, PLANT_FLOWER, PLANT_GRASS, plantIn, Surface, vnoise, type World } from './world';

/**
 * What the player planted on the meadow (World.plant), drawn: a stand of tall grass (susuki) is big clumps of arching
 * blades with small ones among them, massed where it was painted and thinning out over a soft, wandering edge that
 * doesn't follow the tiles. Each tile's clumps come from its own random stream, so an edit regrows only the tiles it
 * touched (the game regrows them with the meadow's own tufts: see Grass.onRegrow). The season repaints the sprites:
 * fresh and short in spring, full in summer, straw-gold with white plumes in autumn, dry straw standing in the snow.
 *
 * A drift of flowers is tall flowers in clumps, sword leaves and a head on a stem (as chosen in the plants study):
 * white irises in spring, violet in summer, red spider lilies in autumn; in winter only their dry leaves stand.
 */

type RGB = readonly [number, number, number];
const hex = (h: string): RGB => { const c = new THREE.Color(h); return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)] as const; };
const mixC = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * A season's look. Tall grass: its blades (base, tip), plumes (or none), how tall it stands and how far it bends over.
 * Flowers: their stems and leaves, and the head (petals, heart; none: dry leaves).
 */
interface Look { blade: [RGB, RGB]; plume: [RGB, RGB] | null; tall: number; bend: number; stem: RGB; iris: [RGB, RGB] | null }
const LOOKS: Record<string, Look> = {
  Spring: {
    blade: [hex('#76a052'), hex('#c2dc88')], plume: null, tall: 0.62, bend: 0.2,
    stem: hex('#6e9a48'), iris: [hex('#f2efe6'), hex('#e8c84a')],
  },
  Summer: {
    blade: [hex('#6a9646'), hex('#b2d074')], plume: null, tall: 1, bend: 0.35,
    stem: hex('#5c8a40'), iris: [hex('#9a86f0'), hex('#fff2a0')],
  },
  Autumn: {
    blade: [hex('#a99258'), hex('#e0cc8c')], plume: [hex('#e2d4c8'), hex('#fff8ee')], tall: 1.1, bend: 0.5,
    stem: hex('#6f8a45'), iris: [hex('#e8343a'), hex('#ff7a62')],
  },
  Winter: {
    blade: [hex('#b09a6c'), hex('#e2d2a6')], plume: [hex('#d8d2c8'), hex('#eeeae2')], tall: 0.75, bend: 0.85,
    stem: hex('#c4b088'), iris: null,
  },
};

// ---------- the sprites: one atlas per season, an art pixel to a texel ----------
const AW = 64, AH = 48;
const cell = (x: number, y: number, w: number, h: number) => ({ uv: [x / AW, 1 - (y + h) / AH, (x + w) / AW, 1 - y / AH] as const, w, h });
/** Small clumps (8×16 px) and big ones (16×32 px). */
const SMALL = [0, 1, 2, 3].map((v) => cell(v * 8, 0, 8, 16));
const BIG = [0, 1].map((v) => cell(32 + v * 16, 0, 16, 32));
/** Tall flowers (8×16 px). */
const IRIS = [0, 1].map((v) => cell(32 + v * 8, 32, 8, 16));
type Cell = (typeof SMALL)[number];

function atlas(L: Look) {
  return pixelCanvas(AW, AH, (put) => {
    const px = (x: number, y: number, c: RGB, x0: number, x1: number) => { if (x >= x0 && x < x1) put(Math.round(x), Math.round(y), c[0], c[1], c[2]); };
    /** A fountain of blades from the foot of a cell, arching out and over; plumes on the tallest. */
    const clump = (ox: number, w: number, h: number, n: number, seed: number) => {
      const q = makeRng(seed), H = (h - 1) * L.tall * (h > 16 ? 0.72 : 0.9), foot = h - 1, cx = ox + w / 2 - 0.5;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n - 0.5, len = H * (0.6 + 0.4 * (1 - Math.abs(u) * 1.4) + 0.12 * q()), out = u * w * (1.25 + 0.4 * q()), over = (L.bend + 0.25) * (0.3 + 1.6 * Math.abs(u));
        const steps = Math.ceil(len * 1.4);
        for (let k = 0; k <= steps; k++) {
          const t = k / steps, x = cx + u * 2 + out * (0.35 * t + 0.65 * t * t) * (1 + over * 0.4), y = foot - len * t + len * over * 0.5 * Math.max(0, t - 0.6) ** 2 * 4;
          px(x, y, mixC(L.blade[0], L.blade[1], Math.min(1, t * 2) * (u < 0.15 ? 1 : 0.8)), ox, ox + w);
        }
        if (L.plume && Math.abs(u) < 0.3 && i % 2 === 0) {
          const tx = cx + u * 2 + out * (1 + over * 0.4), ty = foot - len;
          for (let k = 0; k < Math.max(3, h / 6); k++) { px(tx + (k % 2 ? 1 : 0) * Math.sign(out || 1), ty + k, L.plume[k < 2 ? 1 : 0], ox, ox + w); px(tx - (k % 2 ? 0 : 1), ty + k + 1, L.plume[0], ox, ox + w); }
        }
      }
    };
    SMALL.forEach((c, v) => clump(c.uv[0] * AW, 8, 16, 5 + (v % 2), 100 + v));
    BIG.forEach((c, v) => clump(c.uv[0] * AW, 16, 32, 11 + v * 2, 200 + v));
    const oy = 32;
    // irises: sword leaves and a head on a stem (winter: the leaves alone, bent and dry)
    IRIS.forEach((c, v) => {
      const ox = c.uv[0] * AW, sx = 3 + v, leaf = (k: number, h: number) => mixC(L.stem, L.iris ? [150, 190, 100] : [214, 196, 150], k / h * 0.5);
      for (const [b, t, h] of [[2, 1, 9], [4, 6, 8], [3, 2, 11]]) {
        const hh = L.iris ? h : Math.round(h * 0.7);
        for (let k = 0; k < hh; k++) px(ox + Math.round(b + (t - b) * k / hh) + (L.iris ? 0 : Math.round(k * k / hh / 3)), oy + 15 - k, leaf(k, hh), ox, ox + 8);
      }
      if (!L.iris) return;
      for (let y = 4; y < 15; y++) px(ox + sx, oy + y, L.stem, ox, ox + 8);
      for (const [dx, dy, k] of [[0, 0, 0], [-1, 1, 0], [1, 1, 0], [0, 1, 1], [-1, 2, 0], [1, 2, 0], [0, 2, 0], [-2, 1, 0], [2, 1, 0], [0, -1, 0]]) px(ox + sx + dx, oy + 2 + dy, L.iris[k], ox, ox + 8);
    });
  });
}

/** One sprite: where it stands, its cell, a tone and how much it sways. */
interface Sprite { x: number; z: number; c: Cell; v: number; sway: number; s: number; wave: number }
/** A free-standing object's foot: where it stands and the ring it keeps clear. */
interface Foot { x: number; z: number; r: number }
/** How far past an object's ring the stand stays short (world units). */
const FOOT_SOFT = 0.35;

/** Tiles to a mesh (as the meadow's grass: small enough that a stroke rebuilds little). */
const CHUNK = 6, CHUNKS = Math.ceil(N / CHUNK);
/** Steeper than this (rise per unit) is a cliff face: nothing grows. */
const CLIFF = 1.1;
/**
 * Sprites stand on a jittered grid (so a stand is even, with no bare holes a purely random scatter leaves): tall
 * grass on GRASS_GRID × GRASS_GRID spots a tile, BIG_SHARE of them big clumps and the rest small ones among them.
 */
const GRASS_GRID = 3, BIG_SHARE = 0.38;
/**
 * Flowers grow in clumps (as in the plants study): a clump stands on each of FLOWER_GRID × FLOWER_GRID jittered spots
 * a tile where the drift is thick (fewer toward its edge), each FLOWER_PER_CLUMP plants about FLOWER_SPREAD across,
 * so the clumps run together and a drift is full, with no bare holes.
 */
const FLOWER_GRID = 2, FLOWER_PER_CLUMP = 6, FLOWER_SPREAD = 0.62;
/** How far a spot strays from its grid point (a share of the spacing). */
const JITTER = 0.8;

export class Plants {
  private meshes: (THREE.Mesh | null)[] = Array(CHUNKS * CHUNKS).fill(null);
  private tiles: Sprite[][] = Array.from({ length: N * N }, () => []);
  private look = '';
  private readonly mat = toonMat({ map: atlas(LOOKS.Summer), alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide, settle: true, wave: true });
  /** Tiles where nothing grows (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;
  /** Is a point painted over (a path's curve cutting into a meadow tile)? */
  onPath?: (x: number, z: number) => boolean;
  /** Where free-standing objects stand, and the ring each keeps clear (Objects.standing). */
  standing?: () => readonly Foot[];
  /** While regrowing: tile → the feet whose rings (and soft edges) reach into it. */
  private feet: Map<number, Foot[]> | null = null;
  /** Areas waiting to regrow round objects that came or went (see touch). */
  private pending: TileRect[] = [];

  constructor(private world: World, private parent: THREE.Object3D) {}

  /** Repaint for a season (the sprites keep their places). */
  season(s: Season) {
    const L = LOOKS[s.label] ? s.label : 'Summer';
    if (L === this.look) return;
    this.look = L;
    const old = this.mat.map;
    this.mat.map = atlas(LOOKS[L]);
    old?.dispose();
    this.mat.needsUpdate = true;
  }

  build() { this.rebuildAreas([[0, 0, N - 1, N - 1]]); }

  /** Regrow a few blocks of tiles ([x0, z0, x1, z1], inclusive) and rebuild only their meshes. */
  rebuildAreas(areas: readonly TileRect[]) {
    this.feet = new Map();
    for (const f of this.standing?.() ?? []) {
      const p = f.r + FOOT_SOFT;
      for (let tz = Math.max(0, Math.floor(f.z - p + HALF)); tz <= Math.min(N - 1, Math.floor(f.z + p + HALF)); tz++)
        for (let tx = Math.max(0, Math.floor(f.x - p + HALF)); tx <= Math.min(N - 1, Math.floor(f.x + p + HALF)); tx++) {
          const k = tz * N + tx, list = this.feet.get(k);
          if (list) list.push(f); else this.feet.set(k, [f]);
        }
    }
    const touched = new Set<number>();
    for (const r of areas) for (let tz = Math.max(0, r[1]); tz <= Math.min(N - 1, r[3]); tz++) for (let tx = Math.max(0, r[0]); tx <= Math.min(N - 1, r[2]); tx++) {
      this.tiles[tz * N + tx] = this.grow(tx, tz);
      touched.add(Math.floor(tz / CHUNK) * CHUNKS + Math.floor(tx / CHUNK));
    }
    this.feet = null;
    for (const i of touched) this.rebuildChunk(i);
  }

  /** An object that keeps a ring clear came or went at (x, z): regrow round it at the next flush. */
  touch(x: number, z: number, r: number) {
    const p = r + FOOT_SOFT;
    this.pending.push([Math.floor(x - p + HALF), Math.floor(z - p + HALF), Math.floor(x + p + HALF), Math.floor(z + p + HALF)]);
  }
  /** Regrow what touch queued (once a frame, so a scatter brush or a loaded island regrows once). */
  flush() {
    if (!this.pending.length) return;
    const areas = this.pending.length > 64 ? [[0, 0, N - 1, N - 1] as TileRect] : this.pending;
    this.pending = [];
    this.rebuildAreas(areas);
  }

  /** How much room a point has among the objects (0: inside a ring, none; up to 1 past its soft edge). */
  private room(x: number, z: number) {
    const feet = this.feet?.get(Math.floor(z + HALF) * N + Math.floor(x + HALF));
    if (!feet) return 1;
    let k = 1;
    for (const f of feet) k = Math.min(k, (Math.hypot(x - f.x, z - f.z) - f.r) / FOOT_SOFT);
    return Math.max(0, k);
  }

  /** Can a tile grow plants (meadow, not under a building)? */
  private grows(tx: number, tz: number) {
    const W = this.world;
    return W.inBounds(tx, tz) && W.hasLand(tx, tz) && W.surface(tx, tz) === Surface.Grass && !this.blocked?.(tx, tz);
  }
  /** Is any quarter of the tile planted with this, where it can grow? */
  private planted(tx: number, tz: number, kind: number) {
    if (!this.grows(tx, tz)) return false;
    const v = this.world.plant[this.world.idx(tx, tz)];
    return v !== 0 && (plantIn(v, 0) === kind || plantIn(v, 1) === kind || plantIn(v, 2) === kind || plantIn(v, 3) === kind);
  }
  /** Is a quarter (on the half-tile grid: qx, qz from 0 to 2N) planted with this, where it can grow? */
  private quarter(qx: number, qz: number, kind: number) {
    const tx = qx >> 1, tz = qz >> 1;
    return this.grows(tx, tz) && plantIn(this.world.plant[this.world.idx(tx, tz)], (qx & 1) + 2 * (qz & 1)) === kind ? 1 : 0;
  }

  /**
   * How thick the stand is at a point (0..1): the planted quarters blended between their middles, so a quarter on
   * its own is a small round clump and a painted area's edge runs between them, then pushed about by noise, so the
   * edge wanders and frays rather than following the grid.
   */
  private density(x: number, z: number, kind: number) {
    const u = (x + HALF) * 2 - 0.5, v = (z + HALF) * 2 - 0.5, i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const a = this.quarter(i, j, kind), b = this.quarter(i + 1, j, kind), c = this.quarter(i, j + 1, kind), d = this.quarter(i + 1, j + 1, kind);
    const m = (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
    if (m === 0) return 0;
    // (the noise in tiles, as before: the edge wanders over a tile or two, frays over a half)
    const tu = x + HALF, tv = z + HALF;
    // (gentle enough that a thin stroke frays without breaking up)
    const f = m + 0.24 * (vnoise(tu * 0.45, tv * 0.45, 31) - 0.5) + 0.22 * (vnoise(tu * 1.6, tv * 1.6, 37) - 0.5);
    const t = Math.max(0, Math.min(1, (f - 0.3) / 0.24));
    return t * t * (3 - 2 * t);
  }

  /** One tile's sprites (its own random stream, so neighbours never shift when it changes). */
  private grow(tx: number, tz: number): Sprite[] {
    const W = this.world, out: Sprite[] = [];
    if (!W.hasLand(tx, tz) || W.surface(tx, tz) !== Surface.Grass || this.blocked?.(tx, tz)) return out;
    // only near a planted tile (the edge strays a little past the painted ones)
    const near = (kind: number) => {
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if (this.planted(tx + dx, tz + dz, kind)) return true;
      return false;
    };
    const grass = near(PLANT_GRASS), flower = near(PLANT_FLOWER);
    if (!grass && !flower) return out;
    const rand = makeRng(313 + (tz * N + tx) * 769);
    const fits = (x: number, z: number, wet: number) => !(W.onStairs(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > wet || W.slopeAt(x, z) > CLIFF || this.onPath?.(x, z));
    // on a jittered grid of g × g spots
    // (`cells`: which sprites a spot draws from, by a chance of its own)
    const sow = (kind: number, g: number, cells: (r: number) => readonly Cell[], sway: number, s = 1, wave = 1, where?: (x: number, z: number) => boolean) => {
      for (let j = 0; j < g; j++) for (let i = 0; i < g; i++) {
        const x = tx - HALF + (i + 0.5 + (rand() - 0.5) * JITTER) / g, z = tz - HALF + (j + 0.5 + (rand() - 0.5) * JITTER) / g;
        const keep = rand(), v = rand(), pick = rand(), cs = cells(rand());
        if (keep >= this.density(x, z, kind) || (where && !where(x, z)) || !fits(x, z, 0.3)) continue;
        const room = this.room(x, z);
        if (room <= 0) continue;
        // (shorter toward an object's ring, and the small clumps there)
        out.push({ x, z, c: room < 1 ? SMALL[Math.floor(pick * SMALL.length) % SMALL.length] : cs[Math.min(cs.length - 1, Math.floor(pick * cs.length))], v, sway, s: s * (0.6 + 0.4 * room), wave });
      }
    };
    if (grass) sow(PLANT_GRASS, GRASS_GRID, (r) => (r < BIG_SHARE ? BIG : SMALL), 1.15);
    if (flower) {
      // clumps of tall flowers, on a jittered grid so the drift is even (each plant where the drift reaches)
      for (let j = 0; j < FLOWER_GRID; j++) for (let i = 0; i < FLOWER_GRID; i++) {
        const cx = tx - HALF + (i + 0.5 + (rand() - 0.5) * JITTER) / FLOWER_GRID, cz = tz - HALF + (j + 0.5 + (rand() - 0.5) * JITTER) / FLOWER_GRID;
        if (rand() >= this.density(cx, cz, PLANT_FLOWER)) continue;
        for (let k = 0; k < FLOWER_PER_CLUMP; k++) {
          const x = cx + (rand() - 0.5) * FLOWER_SPREAD, z = cz + (rand() - 0.5) * FLOWER_SPREAD, v = rand(), pick = rand();
          if (this.density(x, z, PLANT_FLOWER) < 0.3 || !fits(x, z, 0.5) || this.blocked?.(Math.floor(x + HALF), Math.floor(z + HALF))) continue;
          const room = this.room(x, z);
          if (room <= 0) continue;
          out.push({ x, z, c: IRIS[Math.floor(pick * IRIS.length) % IRIS.length], v, sway: 1, s: 1.25 * (0.7 + 0.3 * room), wave: 0 });
        }
      }
    }
    return out;
  }

  private rebuildChunk(i: number) {
    const old = this.meshes[i];
    if (old) { this.parent.remove(old); old.geometry.dispose(); this.meshes[i] = null; }
    const cx = i % CHUNKS, cz = Math.floor(i / CHUNKS), q: Sprite[] = [];
    for (let tz = cz * CHUNK; tz < Math.min(N, (cz + 1) * CHUNK); tz++)
      for (let tx = cx * CHUNK; tx < Math.min(N, (cx + 1) * CHUNK); tx++) q.push(...this.tiles[tz * N + tx]);
    if (!q.length) return;
    // one upright quad per sprite (the billboard layout the meadow's grass uses)
    const n = q.length, pos = new Float32Array(n * 12), corner = new Float32Array(n * 8), uv = new Float32Array(n * 8), nor = new Float32Array(n * 12);
    const col = new Float32Array(n * 12), sway = new Float32Array(n * 4), wave = new Float32Array(n * 4), idx = new Uint32Array(n * 6);
    q.forEach((t, k) => {
      const w = t.c.w / 64 * t.s, h = t.c.h / 32 * t.s, [u0, v0, u1, v1] = t.c.uv, xs = [-w, w, w, -w], ys = [0, 0, h, h], us = [u0, u1, u1, u0], vs = [v0, v0, v1, v1];
      const y = this.world.groundAt(t.x, t.z) - 0.02, tone = 0.9 + t.v * 0.14;
      for (let c = 0; c < 4; c++) {
        const v = k * 4 + c;
        pos[v * 3] = t.x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = t.z; nor[v * 3 + 1] = 1;
        col[v * 3] = col[v * 3 + 1] = col[v * 3 + 2] = tone;
        corner[v * 2] = xs[c]; corner[v * 2 + 1] = ys[c]; uv[v * 2] = us[c]; uv[v * 2 + 1] = vs[c];
        sway[v] = c >= 2 ? t.sway : 0; wave[v] = t.wave;
      }
      idx.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
    g.setAttribute('aWave', new THREE.BufferAttribute(wave, 1)); g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.frustumCulled = false; mesh.receiveShadow = true;
    this.meshes[i] = mesh; this.parent.add(mesh);
  }

  /** How many sprites stand (for the stats). */
  get count() { return this.tiles.reduce((s, t) => s + t.length, 0); }
}

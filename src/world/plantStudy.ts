import * as THREE from 'three';
import { batchedSway, hash3, makeRng, toonMat } from '../render/shared';
import { pixelCanvas } from '../render/textures';
import type { Season } from './seasons';
import { HALF, Surface, vnoise, type World } from './world';

/**
 * A study of small plants (`?plants`, development only): the same three kinds of plant (tall grass, flowers, bushes)
 * each drawn three ways, side by side, so we can see which reads from the game's camera before any of it becomes a
 * brush. Each patch is a mass of one kind with a soft edge, cut by a path; every season repaints them.
 *
 * - Tall grass (susuki): A small sprites massed, B big sprite clumps with plumes, C solid blade fans.
 * - Flowers: A a carpet of small sprites, B the same thinner over a tint painted on the ground, C tall clumps by water.
 * - Bushes (azalea), built like the trees' crowns (many small leafy sprays over a few lobes, lit as one): A mid-sized,
 *   one or two lobes, B low drifts of two to four lobes, C big and loose with sprays breaking out of the outline.
 * - Along the bottom: one each of the bigger looks together round a house, as they might grow in a village.
 */
export interface PlantStudy { season(s: Season): void }

type RGB = readonly [number, number, number];
const hex = (h: string): RGB => { const c = new THREE.Color(h); return [Math.round(c.r * 255), Math.round(c.g * 255), Math.round(c.b * 255)] as const; };
const toLinear = (c: RGB) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** A season's colours for each kind: grass blades (dark, light), its plumes; flowers; bushes' leaves and bloom. */
interface Pal {
  blade: [RGB, RGB]; plume: [RGB, RGB] | null; grassH: number; bend: number;
  bloom: [RGB, RGB, RGB] | null; stem: RGB; tall: [RGB, RGB] | null;
  leaf: [RGB, RGB]; flower: [RGB, RGB] | null; share: number;
}
const PALS: Record<string, Pal> = {
  Spring: {
    blade: [hex('#76a052'), hex('#c2dc88')], plume: null, grassH: 0.62, bend: 0.2,
    bloom: [hex('#f4d54a'), hex('#e2b02a'), hex('#fff0a0')], stem: hex('#6e9a48'), tall: [hex('#f2efe6'), hex('#e8c84a')],
    leaf: [hex('#468a40'), hex('#9ccc58')], flower: [hex('#f2649e'), hex('#ffb8d2')], share: 0.55,
  },
  Summer: {
    blade: [hex('#6a9646'), hex('#b2d074')], plume: null, grassH: 1, bend: 0.35,
    bloom: [hex('#a796f6'), hex('#8270e2'), hex('#f0ecff')], stem: hex('#5c8a40'), tall: [hex('#9a86f0'), hex('#fff2a0')],
    leaf: [hex('#3c7a3a'), hex('#8fc04c')], flower: null, share: 0,
  },
  Autumn: {
    blade: [hex('#a99258'), hex('#e0cc8c')], plume: [hex('#e2d4c8'), hex('#fff8ee')], grassH: 1.1, bend: 0.5,
    bloom: [hex('#e88db0'), hex('#c4567f'), hex('#f6e8ee')], stem: hex('#6f8a45'), tall: [hex('#e8343a'), hex('#ff7a62')],
    leaf: [hex('#741c1e'), hex('#cc3a2c')], flower: null, share: 0,
  },
  Winter: {
    blade: [hex('#b09a6c'), hex('#e2d2a6')], plume: [hex('#d8d2c8'), hex('#eeeae2')], grassH: 0.75, bend: 0.85,
    bloom: null, stem: hex('#8a7a58'), tall: null,
    leaf: [hex('#3f6046'), hex('#62885a')], flower: null, share: 0,
  },
};

// ---------- sprites: drawn per season in their own colours, an art pixel to a texel ----------
const AT = 128;
const C = (x: number, y: number, w: number, h: number) => ({ uv: [x / AT, 1 - (y + h) / AT, (x + w) / AT, 1 - y / AT] as const, w, h });
const CELLS = {
  grassS: [0, 1, 2, 3].map((v) => C(v * 8, 0, 8, 16)),
  grassL: [0, 1, 2].map((v) => C(32 + v * 16, 0, 16, 32)),
  flowerS: [0, 1, 2, 3].map((v) => C(v * 8, 32, 8, 8)),
  flowerT: [0, 1].map((v) => C(32 + v * 8, 32, 8, 16)),
  bush: [0, 1, 2].map((v) => C(48 + v * 16, 32, 16, 16)),
};
type Cell = (typeof CELLS.grassS)[number];

function atlasFor(P: Pal) {
  return pixelCanvas(AT, AT, (put) => {
    const r = makeRng(41);
    const px = (x: number, y: number, c: RGB, x0 = 0, x1 = AT) => { if (x >= x0 && x < x1) put(Math.round(x), Math.round(y), c[0], c[1], c[2]); };
    const mixC = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    /** A fountain of blades from the foot of a cell, arching out and over; plumes on the tallest. */
    const clump = (ox: number, oy: number, w: number, h: number, n: number, seed: number) => {
      const q = makeRng(seed), H = (h - 1) * P.grassH * (h > 16 ? 0.72 : 0.9), foot = oy + h - 1, cx = ox + w / 2 - 0.5;
      for (let i = 0; i < n; i++) {
        const u = (i + 0.5) / n - 0.5, L = H * (0.6 + 0.4 * (1 - Math.abs(u) * 1.4) + 0.12 * q()), out = u * w * (1.25 + 0.4 * q()), over = (P.bend + 0.25) * (0.3 + 1.6 * Math.abs(u));
        const steps = Math.ceil(L * 1.4);
        for (let k = 0; k <= steps; k++) {
          const t = k / steps, x = cx + u * 2 + out * (0.35 * t + 0.65 * t * t) * (1 + over * 0.4), y = foot - L * t + L * over * 0.5 * Math.max(0, t - 0.6) ** 2 * 4;
          px(x, y, mixC(P.blade[0], P.blade[1], Math.min(1, t * 2) * (u < 0.15 ? 1 : 0.8)), ox, ox + w);
        }
        if (P.plume && Math.abs(u) < 0.3 && i % 2 === 0) {
          const tx = cx + u * 2 + out * (1 + over * 0.4), ty = foot - L;
          for (let k = 0; k < Math.max(3, h / 6); k++) { px(tx + (k % 2 ? 1 : 0) * Math.sign(out || 1), ty + k, P.plume[k < 2 ? 1 : 0], ox, ox + w); px(tx - (k % 2 ? 0 : 1), ty + k + 1, P.plume[0], ox, ox + w); }
        }
      }
    };
    CELLS.grassS.forEach((c, v) => clump(c.uv[0] * AT, 0, 8, 16, 5 + (v % 2), 100 + v));
    CELLS.grassL.forEach((c, v) => clump(c.uv[0] * AT, 0, 16, 32, 11 + v * 2, 200 + v));
    // a little cluster of blooms on short stems
    if (P.bloom) CELLS.flowerS.forEach((c, v) => {
      const ox = c.uv[0] * AT, oy = 32;
      for (let s = 0; s < 3; s++) { const x = 1 + s * 2 + (v % 2); for (let y = 4; y < 8; y++) px(ox + x, oy + y, P.stem); }
      for (let k = 0; k < 6 + v; k++) { const x = 1 + Math.floor(r() * 6), y = 1 + Math.floor(r() * 4); px(ox + x, oy + y, P.bloom![k % 3 === 2 ? 2 : k % 2]); }
    });
    // tall flowers: sword leaves and a head (iris; spider lilies in autumn)
    if (P.tall) CELLS.flowerT.forEach((c, v) => {
      const ox = c.uv[0] * AT, oy = 32, sx = 3 + v;
      for (const [b, t, h] of [[2, 1, 9], [4, 6, 8], [3, 2, 11]]) for (let k = 0; k < h; k++) px(ox + Math.round(b + (t - b) * k / h), oy + 15 - k, mixC(P.stem, [150, 190, 100], k / h * 0.5));
      for (let y = 4; y < 15; y++) px(ox + sx, oy + y, P.stem);
      for (const [dx, dy, k] of [[0, 0, 0], [-1, 1, 0], [1, 1, 0], [0, 1, 1], [-1, 2, 0], [1, 2, 0], [0, 2, 0], [-2, 1, 0], [2, 1, 0], [0, -1, 0]]) px(ox + sx + dx, oy + 2 + dy, P.tall![k]);
    });
    // a bush: a mound lit from the top left, blooms speckled over it
    CELLS.bush.forEach((c, v) => {
      const ox = c.uv[0] * AT, oy = 32, rx = 6.6 + v * 0.4, ry = 5.2 + v * 0.3, cx = 7.5, cy = 15 - ry;
      for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
        const d = ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 + 0.25 * Math.sin(x * 2.1 + y * 1.3 + v) * 0.3;
        if (d > 1) continue;
        // three tones, light from the top left, broken up in leafy lumps
        const l = ((cx - x) * 0.5 + (cy - y)) / ry + 0.5 * (hash3(x >> 1, y >> 1, v, 11) - 0.5), edge = d > 0.8 && y > cy;
        let col = edge ? P.leaf[0] : l > 0.55 ? mixC(P.leaf[1], [255, 250, 210], 0.22) : l > -0.25 ? P.leaf[1] : mixC(P.leaf[0], P.leaf[1], 0.35);
        if (P.flower && hash3(x, y, v, 7) < P.share * (y < cy + 2 ? 1 : 0.6)) col = P.flower[(x + y) % 3 === 0 ? 1 : 0];
        px(ox + x, oy + y, col);
      }
    });
  });
}

// ---------- the patches ----------
interface Patch { x0: number; z0: number; x1: number; z1: number; kind: 'grassS' | 'grassL' | 'grass3' | 'flowerS' | 'flowerTint' | 'flowerT' | 'bushA' | 'bushB' | 'bushC' }
/** Where they grow (tiles, inclusive), from the layout in main.ts's plantStudy. */
export const PATCHES: Patch[] = [
  { x0: 2, z0: 3, x1: 11, z1: 11, kind: 'grassS' }, { x0: 15, z0: 3, x1: 24, z1: 11, kind: 'grassL' }, { x0: 28, z0: 3, x1: 37, z1: 11, kind: 'grass3' },
  { x0: 2, z0: 15, x1: 11, z1: 23, kind: 'flowerS' }, { x0: 15, z0: 15, x1: 24, z1: 23, kind: 'flowerTint' }, { x0: 28, z0: 15, x1: 37, z1: 23, kind: 'flowerT' },
  { x0: 2, z0: 27, x1: 11, z1: 35, kind: 'bushA' }, { x0: 15, z0: 27, x1: 24, z1: 35, kind: 'bushB' }, { x0: 28, z0: 27, x1: 37, z1: 35, kind: 'bushC' },
  // the village corner: tall grass behind, flowers before, bushes along the path
  { x0: 3, z0: 39, x1: 12, z1: 45, kind: 'grassL' }, { x0: 22, z0: 39, x1: 30, z1: 46, kind: 'flowerTint' }, { x0: 14, z0: 43, x1: 21, z1: 46, kind: 'bushB' },
];

export function buildPlantStudy(world: World, parent: THREE.Object3D): PlantStudy {
  const group = new THREE.Group(); parent.add(group);
  /** Inside a patch's soft edge (0 outside … 1 well inside), on plain meadow. */
  const inside = (p: Patch, x: number, z: number) => {
    const tx = Math.floor(x + HALF), tz = Math.floor(z + HALF);
    if (!world.inBounds(tx, tz) || world.surface(tx, tz) !== Surface.Grass) return 0;
    const u = x + HALF, v = z + HALF, d = Math.min(u - p.x0, p.x1 + 1 - u, v - p.z0, p.z1 + 1 - v) + 3.2 * (vnoise(u * 0.35, v * 0.35, 31) - 0.5) + 1.2 * (vnoise(u * 1.1, v * 1.1, 37) - 0.5);
    // (and keep off the path's edge, as grass does: a lane through it)
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = Math.floor(u + dx * 0.18), nz = Math.floor(v + dz * 0.18); if (world.inBounds(nx, nz) && world.surface(nx, nz) !== Surface.Grass && !world.isWater(nx, nz)) return 0; }
    return Math.max(0, Math.min(1, d / 2));
  };
  const near = (p: Patch, x: number, z: number) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => [0.6, 1.4, 2.2].some((r) => world.isWater(Math.floor(x + HALF + dx * r), Math.floor(z + HALF + dz * r)))) || p.kind !== 'flowerT';

  let built: THREE.Object3D[] = [], name = '';
  const season = (s: Season) => {
    if (s.label === name) return;
    name = s.label;
    for (const o of built) { group.remove(o); o.traverse((m) => { const g = (m as THREE.Mesh).geometry; g?.dispose(); }); }
    built = [];
    const P = PALS[s.label] ?? PALS.Summer, tex = atlasFor(P);
    const sprites = new Sprites(tex), solid = new Solid();
    for (const p of PATCHES) {
      const rnd = makeRng(p.x0 * 97 + p.z0 * 13 + p.kind.length);
      const scatter = (perTile: number, f: (x: number, z: number, k: number, w: number) => void) => {
        const n = Math.round((p.x1 - p.x0 + 1) * (p.z1 - p.z0 + 1) * perTile);
        for (let k = 0; k < n; k++) { const x = p.x0 - HALF + rnd() * (p.x1 - p.x0 + 1), z = p.z0 - HALF + rnd() * (p.z1 - p.z0 + 1), w = inside(p, x, z); if (w > 0 && rnd() < w) f(x, z, k, w); }
      };
      const y = (x: number, z: number) => world.groundAt(x, z) - 0.02;
      switch (p.kind) {
        case 'grassS': scatter(16, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.grassS[k % 4], 1, 1.2, 1)); break;
        case 'grassL':
          scatter(3, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.grassL[k % 3], 1, 1.1, 1));
          scatter(5, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.grassS[k % 4], 1, 1.2, 1));
          break;
        case 'grass3': scatter(4, (x, z, k) => solid.fan(x, y(x, z) + 0.02, z, P, k)); break;
        case 'flowerS': if (P.bloom) scatter(26, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.flowerS[k % 4], 1, 0.6, 0)); else scatter(10, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.grassS[k % 4], 0.8, 1, 0)); break;
        case 'flowerTint':
          if (P.bloom) { scatter(18, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.flowerS[k % 4], 1, 0.6, 0)); built.push(tint(world, p, inside, P.bloom[0], group)); }
          else scatter(10, (x, z, k) => sprites.add(x, y(x, z), z, CELLS.grassS[k % 4], 0.8, 1, 0));
          break;
        case 'flowerT': {
          // in clumps along the water
          const n = Math.round((p.x1 - p.x0 + 1) * (p.z1 - p.z0 + 1) * 1.6);
          for (let c = 0; c < n; c++) {
            const cx = p.x0 - HALF + rnd() * (p.x1 - p.x0 + 1), cz = p.z0 - HALF + rnd() * (p.z1 - p.z0 + 1);
            if (!inside(p, cx, cz) || !near(p, cx, cz)) continue;
            for (let k = 0; k < 7; k++) { const x = cx + (rnd() - 0.5) * 0.7, z = cz + (rnd() - 0.5) * 0.7; if (inside(p, x, z)) sprites.add(x, y(x, z), z, P.tall ? CELLS.flowerT[k % 2] : CELLS.grassS[k % 4], 1.25, 1, 0); }
          }
          break;
        }
        case 'bushA': scatter(0.55, (x, z, k) => solid.bush(x, y(x, z), z, 0.38 + 0.08 * rnd(), 0.42, k % 3 ? 1 : 2, 0.1, P, k)); break;
        case 'bushB': scatter(0.3, (x, z, k) => solid.bush(x, y(x, z), z, 0.5 + 0.1 * rnd(), 0.5, 2 + (k % 3), 0.15, P, k)); break;
        case 'bushC': scatter(0.22, (x, z, k) => solid.bush(x, y(x, z), z, 0.62 + 0.12 * rnd(), 0.75, 2 + (k % 2), 0.5, P, k)); break;
      }
    }
    built.push(sprites.mesh(group), ...solid.meshes(group));
  };
  return { season };
}

/** Upright sprites, as the grass draws them (one quad each, facing the camera, swaying at the top). */
class Sprites {
  private q: { x: number; y: number; z: number; c: Cell; s: number; sway: number; wave: number; v: number }[] = [];
  constructor(private tex: THREE.Texture) {}
  add(x: number, y: number, z: number, c: Cell, s: number, sway: number, wave: number) { this.q.push({ x, y, z, c, s, sway, wave, v: hash3(Math.floor(x * 31), Math.floor(z * 31), 0, 5) }); }
  mesh(parent: THREE.Object3D) {
    const n = this.q.length, pos = new Float32Array(n * 12), corner = new Float32Array(n * 8), uv = new Float32Array(n * 8), nor = new Float32Array(n * 12), col = new Float32Array(n * 12), sway = new Float32Array(n * 4), wave = new Float32Array(n * 4), idx = new Uint32Array(n * 6);
    // (back to front, so the alpha-tested quads overlap as they should)
    this.q.sort((a, b) => (a.x + a.z) - (b.x + b.z));
    this.q.forEach((t, k) => {
      const w = t.c.w / 32 / 2 * t.s, h = t.c.h / 32 * t.s, [u0, v0, u1, v1] = t.c.uv, xs = [-w, w, w, -w], ys = [0, 0, h, h], us = [u0, u1, u1, u0], vs = [v0, v0, v1, v1], tone = 0.9 + t.v * 0.14;
      for (let c = 0; c < 4; c++) {
        const v = k * 4 + c;
        pos.set([t.x, t.y, t.z], v * 3); nor[v * 3 + 1] = 1; col.set([tone, tone, tone], v * 3);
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
    const m = new THREE.Mesh(g, toonMat({ map: this.tex, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide, wave: true }));
    m.frustumCulled = false; m.receiveShadow = true; parent.add(m);
    return m;
  }
}

/** Solid plants: blade fans and clipped mounds, each bending about its own foot (aSwayO), all in one mesh. */
class Solid {
  private grass: { p: number[]; c: number[]; o: number[] } = { p: [], c: [], o: [] };
  private leaf: { p: number[]; n: number[]; c: number[]; o: number[] } = { p: [], n: [], c: [], o: [] };
  private tri(into: { p: number[]; c: number[]; o: number[] }, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, col: THREE.Color, at: THREE.Vector3) {
    for (const v of [a, b, c]) { into.p.push(v.x, v.y, v.z); into.c.push(col.r, col.g, col.b); into.o.push(at.x, at.y, at.z, 1); }
  }
  /** A fountain of flat blades from a foot, arching out; plumes on a few in autumn. */
  fan(x: number, y: number, z: number, P: Pal, seed: number) {
    const q = makeRng(seed * 7 + 3), at = new THREE.Vector3(x, y, z), n = 16, H = 0.55 * P.grassH, dark = toLinear(P.blade[0]), light = toLinear(P.blade[1]);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + q() * 0.5, out = 0.14 + 0.2 * q() + 0.2 * P.bend, L = H * (0.6 + 0.4 * q()), w = 0.035;
      const pt = (t: number) => new THREE.Vector3(x + Math.cos(a) * out * t * t * 1.6, y + L * t - L * P.bend * 0.6 * Math.max(0, t - 0.5) ** 2, z + Math.sin(a) * out * t * t * 1.6);
      const side = new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(w);
      for (let k = 0; k < 3; k++) {
        const p0 = pt(k / 3), p1 = pt((k + 1) / 3), s0 = side.clone().multiplyScalar(1 - k / 3), s1 = side.clone().multiplyScalar(1 - (k + 1) / 3), col = dark.clone().lerp(light, (k + 0.5) / 3);
        this.tri(this.grass, p0.clone().sub(s0), p0.clone().add(s0), p1.clone().add(s1), col, at); this.tri(this.grass, p0.clone().sub(s0), p1.clone().add(s1), p1.clone().sub(s1), col, at);
      }
      if (P.plume && i % 3 === 0) {
        const tip = pt(1), pl = toLinear(P.plume[1]), d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(0.03);
        for (let k = 0; k < 2; k++) { const b = tip.clone().add(new THREE.Vector3(0, -0.12 * (k + 1), 0)).add(d.clone().multiplyScalar(k + 1)); this.tri(this.grass, tip, b.clone().add(side.clone().multiplyScalar(1.6)), b.clone().sub(side.clone().multiplyScalar(1.6)), pl, at); }
      }
    }
  }
  /**
   * A bush, built as the trees' crowns are: a few lobes (low domes run together), each covered in small leafy
   * sprays (lumpy balls), every spray lit by a normal leaned toward the whole bush's, so it shades as one mass with
   * a broken, leafy outline. Three tones by height (a deep base, mid green, a yellower sunlit top); in spring a share
   * of the outer sprays are in bloom. `loose` throws sprays out past the outline.
   */
  bush(x: number, y: number, z: number, r: number, h: number, lobes: number, loose: number, P: Pal, seed: number) {
    const q = makeRng(seed * 13 + 5), at = new THREE.Vector3(x, y, z);
    const L: { x: number; z: number; r: number; h: number }[] = [];
    for (let i = 0; i < lobes; i++) {
      const a = q() * Math.PI * 2, d = i ? r * (0.45 + 0.3 * q()) : 0, s = i ? 0.6 + 0.25 * q() : 1;
      L.push({ x: x + Math.cos(a) * d, z: z + Math.sin(a) * d, r: r * s, h: h * s * (0.85 + 0.3 * q()) });
    }
    // the whole bush, for the lighting
    let ex = 0; for (const l of L) ex = Math.max(ex, Math.hypot(l.x - x, l.z - z) + l.r);
    const top = Math.max(...L.map((l) => l.h)), mid = new THREE.Vector3(x, y + top * 0.3, z), ext = new THREE.Vector3(ex, top * 0.85, ex);
    const deep = toLinear(P.leaf[0]).multiplyScalar(0.86).lerp(new THREE.Color(0.04, 0.1, 0.07), 0.12), dark = toLinear(P.leaf[0]), light = toLinear(P.leaf[1]);
    const sun = light.clone().lerp(P.leaf[1][0] > P.leaf[1][1] ? new THREE.Color(1, 0.42, 0.12) : new THREE.Color(0.9, 0.95, 0.3), P.flower ? 0.08 : 0.3), fl = P.flower ? [toLinear(P.flower[0]), toLinear(P.flower[1])] : null;
    const inOther = (px: number, py: number, pz: number, me: number) => L.some((l, j) => j !== me && ((px - l.x) / l.r) ** 2 + ((pz - l.z) / l.r) ** 2 + ((py - y) / l.h) ** 2 < 0.7);
    const spray = (cx: number, cy: number, cz: number, sr: number, k: number, l: { x: number; z: number; r: number; h: number }) => {
      // tone: the sun on top and to the south-west, the deep green low and inside
      const u = (cy - y) / l.h * 0.6 + (cy - y) / top * 0.4, side = ((cx - x) * -0.5 + (cz - z) * 0.5) / ex, hs = hash3(k, seed, 3, 29);
      const t = u * 1.15 + side * 0.25 + (hs - 0.5) * 0.3;
      let col = t > 0.72 ? sun : t > 0.42 ? light.clone().lerp(dark, 0.25) : t > 0.18 ? dark : deep;
      // turning: some sprays still amber, some deep crimson, so the bush is patchy as it turns
      if (P.leaf[1][0] > P.leaf[1][1] && !fl) col = hs < 0.28 ? col.clone().lerp(new THREE.Color(0.85, 0.5, 0.08), 0.55) : hs > 0.8 ? col.clone().lerp(new THREE.Color(0.62, 0.06, 0.07), 0.4) : col;
      // in bloom: flowers all over but the shaded underside, lit as the leaves are (pale on top, deep low down)
      if (fl && P.share > 0 && t > 0.12 && hs < P.share + t * 0.25) col = t > 0.62 ? fl[1] : t > 0.3 ? fl[0] : fl[0].clone().multiplyScalar(0.62);
      const unit = sr > 0.07 ? SPRAY_FINE : SPRAY_COARSE, p = unit.attributes.position, w = new THREE.Vector3(), nn = new THREE.Vector3(), qn = new THREE.Vector3();
      for (let i = 0; i < p.count; i++) {
        w.fromBufferAttribute(p, i);
        const lump = 1 + (hash3(Math.round(w.x * 9), Math.round(w.y * 9), Math.round(w.z * 9), seed + k) - 0.5) * 0.5;
        const vx = cx + w.x * sr * lump, vy = Math.max(y, cy + w.y * sr * 0.8 * lump), vz = cz + w.z * sr * lump;
        qn.set((vx - mid.x) / ext.x, (vy - mid.y) / ext.y, (vz - mid.z) / ext.z);
        const depth = Math.min(1, qn.length());
        // its own, its lobe's and the whole bush's (so each lobe shades as its own dome, and the bush as one)
        const ln = new THREE.Vector3((vx - l.x) / l.r, (vy - y - l.h * 0.25) / l.h, (vz - l.z) / l.r).normalize();
        nn.copy(w).normalize().multiplyScalar(0.35).addScaledVector(ln, 0.4).addScaledVector(qn.normalize(), 0.25);
        // (leaned up a little, so the underside sits in the meadow's own shade rather than going black)
        nn.y += 0.75; nn.normalize();
        const ao = (0.9 + 0.1 * Math.max(0, nn.y)) * (0.88 + 0.12 * depth);
        this.leaf.p.push(vx, vy, vz); this.leaf.n.push(nn.x, nn.y, nn.z); this.leaf.c.push(col.r * ao, col.g * ao, col.b * ao); this.leaf.o.push(at.x, at.y, at.z, 1);
      }
    };
    let k = 0;
    L.forEach((l, li) => {
      // sprays over the lobe's dome, a little inside its surface, thicker toward the top (what the camera sees)
      const n = Math.round(34 * (l.r / 0.3) ** 1.6);
      for (let i = 0; i < n; i++) {
        const a = q() * Math.PI * 2, e = Math.asin(-0.15 + 1.15 * Math.sqrt(q())), sr = l.r * (0.24 + 0.14 * q());
        const rr = 0.82 + 0.12 * q(), px = l.x + Math.cos(a) * Math.cos(e) * l.r * rr, pz = l.z + Math.sin(a) * Math.cos(e) * l.r * rr, py = y + Math.max(0.15, Math.sin(e)) * l.h * rr;
        if (inOther(px, py, pz, li)) continue;
        spray(px, py, pz, sr, k++, l);
      }
      // leafy tufts breaking out of the outline
      const m = Math.round((5 + 14 * loose) * l.r / 0.3);
      for (let i = 0; i < m; i++) {
        const a = q() * Math.PI * 2, e = (0.1 + 0.9 * q()) * Math.PI / 2, o = 1.02 + (0.08 + 0.12 * loose) * q();
        const px = l.x + Math.cos(a) * Math.cos(e) * l.r * o, pz = l.z + Math.sin(a) * Math.cos(e) * l.r * o, py = y + Math.sin(e) * l.h * o;
        if (inOther(px, py, pz, li)) continue;
        spray(px, py, pz, l.r * (0.1 + 0.08 * q()), k++, l);
      }
    });
  }
  meshes(parent: THREE.Object3D) {
    const out: THREE.Mesh[] = [];
    for (const [d, sway] of [[this.grass, { bend: 2.2, from: 0, curve: 1.2, flutter: 0.6 }]] as const) {
      if (!d.p.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(d.p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(d.c, 3)); g.setAttribute('aSwayO', new THREE.Float32BufferAttribute(d.o, 4));
      // blades are lit like the ground they grow from (normals up), else their thin sides go black
      const blades = d === this.grass;
      if (blades) g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(d.p.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      else g.computeVertexNormals();
      const m = new THREE.Mesh(g, batchedSway(toonMat({ vertexColors: true, flat: !blades, side: THREE.DoubleSide, sway }) as THREE.MeshLambertMaterial));
      m.castShadow = m.receiveShadow = true; parent.add(m); out.push(m);
    }
    if (this.leaf.p.length) {
      const d = this.leaf, g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(d.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(d.n, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(d.c, 3)); g.setAttribute('aSwayO', new THREE.Float32BufferAttribute(d.o, 4));
      const m = new THREE.Mesh(g, batchedSway(toonMat({ vertexColors: true, clumps: true, shadowHue: 0.3, sway: { bend: 0.25, from: 0.1, curve: 0, flutter: 0.5 } }) as THREE.MeshLambertMaterial));
      // (casts its shade, but doesn't take its own: the sprays would fleck each other grey, as on the trees)
      m.castShadow = true; parent.add(m); out.push(m);
    }
    return out;
  }
}
/** Unit balls for the bushes' sprays, as triangle lists: rounder for the big ones, coarser for the small. */
const SPRAY_FINE = new THREE.IcosahedronGeometry(1, 1).deleteAttribute('uv').deleteAttribute('normal');
const SPRAY_COARSE = new THREE.IcosahedronGeometry(1, 0).deleteAttribute('uv').deleteAttribute('normal');

/** The flowers' colour laid on the ground under the drift, dithered out at its edge, so the patch reads from afar. */
function tint(world: World, p: Patch, inside: (p: Patch, x: number, z: number) => number, c: RGB, parent: THREE.Object3D) {
  const W = p.x1 - p.x0 + 1, D = p.z1 - p.z0 + 1, R = 32, tex = pixelCanvas(W * R, D * R, (put) => {
    for (let j = 0; j < D * R; j++) for (let i = 0; i < W * R; i++) {
      const x = p.x0 - HALF + (i + 0.5) / R, z = p.z0 - HALF + (j + 0.5) / R, w = inside(p, x, z), b = hash3(i, j, 0, 3);
      if (w > b * 0.9 + 0.05) { const k = 0.85 + 0.2 * hash3(i >> 1, j >> 1, 0, 9); put(i, j, c[0] * k, c[1] * k, c[2] * k); }
    }
  });
  const g = new THREE.PlaneGeometry(W, D, W * 2, D * 2).rotateX(-Math.PI / 2), pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) { const x = pos.getX(i) + p.x0 - HALF + W / 2, z = pos.getZ(i) + p.z0 - HALF + D / 2; pos.setXYZ(i, x, world.groundAt(x, z) + 0.008, z); }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, toonMat({ map: tex, alphaTest: 0.5 })); m.receiveShadow = true; parent.add(m);
  return m;
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, PPU, toonMat } from '../render/shared';
import { boxGeo, colMat, texMat } from '../render/textures';
import { DIRS, HALF, K, N, Surface, World } from './world';

// ---------- path painting ----------
// One texel per art pixel; noise scales and edge widths are in 16-px units times S, so paths keep the same
// shape at any density and the extra pixels go into finer edges and cobbles.
const P = PPU, S = PPU / 16, PX = N * P;
/**
 * One island's path image and material. Each Features owns its own: the build menu's scratch island
 * must never paint over the real island's paths.
 */
function makePathLayer() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(PX, PX);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const mat = toonMat({ map: tex, alphaTest: 0.5, snowMix: 0.5, ground: true, form: 0.45 }); // trodden snow: the path still shows
  mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
  return { ctx, img, tex, mat };
}
type PathLayer = ReturnType<typeof makePathLayer>;

/** Smooth value noise in [0, 1). */
function vnoise(x: number, y: number, salt: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(xi, yi, 0, salt), b = hash3(xi + 1, yi, 0, salt), c = hash3(xi, yi + 1, 0, salt), d = hash3(xi + 1, yi + 1, 0, salt);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}

/** Tiles a repaint covers: [x0, z0, x1, z1] inclusive. */
export type TileRect = readonly [number, number, number, number];

/** Repaint the path image over a block of tiles (default: all of it). */
function paintPaths(W: World, layer: PathLayer, r: TileRect = [0, 0, N - 1, N - 1]) {
  const tx0 = Math.max(0, r[0]), tz0 = Math.max(0, r[1]), tx1 = Math.min(N - 1, r[2]), tz1 = Math.min(N - 1, r[3]);
  if (tx0 > tx1 || tz0 > tz1) return;
  const img = layer.img, data = img.data;
  for (let pz = tz0 * P; pz < (tz1 + 1) * P; pz++) data.fill(0, (pz * PX + tx0 * P) * 4, (pz * PX + (tx1 + 1) * P) * 4);
  // a neighbour counts as path if it's path (or a bridge) on the same level
  // (or straight across a one-level step: the two tiles form a ramp)
  const joins = (tx: number, tz: number, x: number, z: number) =>
    W.inBounds(x, z) && (W.isPath(x, z) || W.bridge[W.idx(x, z)] > 0) &&
    (W.level(x, z) === W.level(tx, tz) || (Math.abs(x - tx) + Math.abs(z - tz) === 1 && W.ramp(tx, tz, x, z)));
  const put = (px: number, pz: number, c: number[]) => { const i = (pz * PX + px) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; };
  for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
    if (!W.isPath(tx, tz)) continue;
    const stone = W.surface(tx, tz) === Surface.Stone;
    const open: [number, number][] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) if ((dx || dz) && !joins(tx, tz, tx + dx, tz + dz)) open.push([dx, dz]);
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
      const px = tx * P + i, pz = tz * P + j, cx = i + 0.5, cz = j + 0.5;
      // distance (px) to the nearest neighbouring tile that isn't path
      let d = 99;
      for (const [dx, dz] of open) {
        const ex = dx > 0 ? P - cx : dx < 0 ? cx : 0, ez = dz > 0 ? P - cz : dz < 0 ? cz : 0;
        d = Math.min(d, dx && dz ? Math.hypot(ex, ez) : dx ? ex : ez);
      }
      const edge = (1.6 + vnoise(px / (5 * S), pz / (5 * S), 31) * 2.6) * S + vnoise(px / 2, pz / 2, 38) * (S - 1);
      if (d < edge) continue;
      const rim = d < edge + 1;
      if (!stone) {
        // occasional grass clumps, scattered by noise rather than on a grid
        if (!rim && vnoise(px / (2.2 * S), pz / (2.2 * S), 32) > 0.83 && hash3(px, pz, 0, 33) > 0.3) continue;
        const n = vnoise(px / (4 * S), pz / (4 * S), 34), r = hash3(px, pz, 0, 35);
        let c = n < 0.35 ? [116, 86, 58] : n < 0.68 ? [128, 96, 66] : [140, 106, 74];
        if (r < 0.05) c = [96, 70, 48]; else if (r > 0.975) c = [170, 150, 118];
        put(px, pz, rim ? [104, 78, 52] : c);
      } else {
        const C = Math.round(4 * S), row = Math.floor(pz / C), off = (row % 2) * Math.round(2 * S), ci = (px + off) % C, cj = pz % C;
        const id = Math.floor((px + off) / C) * 7 + row * 13, sh = Math.floor(hash3(id, 0, 0, 36) * 5) * 7 - 14;
        const mortar = ci === C - 1 || cj === C - 1;
        if (mortar && hash3(px, pz, 0, 37) > 0.93) continue; // a little moss in the joints
        // cobbles: lit top-left edge, shaded bottom-right edge
        const c = mortar ? [104, 100, 92] : (cj === 0 || ci === 0 ? [192, 188, 176] : cj === C - 2 || ci === C - 2 ? [140, 136, 128] : [160, 156, 146]).map((v) => v + sh);
        put(px, pz, rim ? [96, 92, 86] : c);
      }
    }
  }
  layer.ctx.putImageData(img, 0, 0, tx0 * P, tz0 * P, (tx1 - tx0 + 1) * P, (tz1 - tz0 + 1) * P);
  layer.tex.needsUpdate = true;
}


/** Collects boxes per material and merges them into one mesh each (fences, bridges, spring stones). */
class Batch {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0, rotX = 0) {
    const g = boxGeo(w, h, d);
    if (rotX) g.rotateX(rotX);
    if (rotY) g.rotateY(rotY);
    this.add(mat, g.translate(x, y, z));
  }
  add(mat: THREE.Material, g: THREE.BufferGeometry) { (this.parts.get(mat) ?? this.parts.set(mat, []).get(mat)!).push(g); }
  into(group: THREE.Group) {
    for (const [mat, geos] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(geos.map((g) => g.index ? g.toNonIndexed() : g)), mat);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      geos.forEach((g) => g.dispose());
    }
  }
}

/** Paths, bridges, fences and river springs — everything drawn from the world grid itself. */
export class Features {
  readonly group = new THREE.Group();

  private paths = makePathLayer();

  constructor(private world: World) { this.build(); }

  /**
   * Rebuild the meshes. `repaint`: true repaints the whole path image, a tile block repaints just those tiles
   * (paths changed there), false keeps it (only the ground under it moved).
   */
  build(repaint: boolean | TileRect = true) {
    this.group.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    this.group.clear();
    if (repaint === true) paintPaths(this.world, this.paths);
    else if (repaint) paintPaths(this.world, this.paths, repaint);
    const paths = this.buildPaths();
    if (paths) this.group.add(paths);
    const b = new Batch();
    this.buildBridges(b);
    this.buildFences(b);
    this.buildSprings(b);
    b.into(this.group);
  }

  /**
   * Paths are painted into one island-wide pixel texture (16 px per tile) in world space, so wide
   * paths are solid, edges wander organically, cobbles run on across tiles and nothing repeats.
   * Each path tile gets a quad that samples its patch of that texture.
   */
  private buildPaths() {
    const W = this.world, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.isPath(tx, tz)) continue;
      // a K × K grid per tile, draped over the hills (heights from this tile's own plateau, so a path
      // at a cliff edge never borrows the neighbour's level)
      const x0 = tx - HALF, z0 = tz - HALF, b = pos.length / 3;
      for (let j = 0; j <= K; j++) for (let i = 0; i <= K; i++) {
        const x = x0 + i / K, z = z0 + j / K;
        pos.push(x, W.tileSurface(tx, tz, x, z) + 0.004, z);
        uv.push((tx + i / K) / N, 1 - (tz + j / K) / N);
      }
      for (let j = 0; j < K; j++) for (let i = 0; i < K; i++) {
        const a = b + j * (K + 1) + i, c = a + K + 1;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals(); // lit like the slope it lies on
    const m = new THREE.Mesh(g, this.paths.mat);
    m.receiveShadow = true;
    return m;
  }

  /**
   * Bridges are a connected network, like paths: each bridged water tile links to neighbouring
   * bridges and to the bank (land on the same level). The deck fills the tile toward every link,
   * so spans run on and crossings form a square junction; railings only line sides facing open
   * water and run on into the next tile; posts sit on the shared tile edges, so they never double.
   */
  private buildBridges(b: Batch) {
    const W = this.world, deck = texMat('planks', '#d2ad83'), dark = colMat('#5a3d28'), I = 0.43;
    const isBridge = (x: number, z: number) => W.inBounds(x, z) && W.bridge[W.idx(x, z)] > 0 && W.isWater(x, z);
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!isBridge(tx, tz)) continue;
      const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5, y = W.landAt(cx, cz), lv = W.level(tx, tz);
      // link per direction (+x, −x, +z, −z): another bridge, or the bank, on the same level
      const link = DIRS.map(([dx, dz]) => {
        const nx = tx + dx, nz = tz + dz;
        return W.inBounds(nx, nz) && W.level(nx, nz) === lv && (isBridge(nx, nz) || !W.isWater(nx, nz));
      });
      const alongX = link[0] || link[1] || !(link[2] || link[3]);
      const rot = alongX ? 0 : Math.PI / 2;
      // planks across the main direction of travel, spanning the centre and any side arms
      const lo = (alongX ? link[3] : link[1]) ? -0.5 : -I, hi = (alongX ? link[2] : link[0]) ? 0.5 : I;
      for (let i = 0; i < 6; i++) {
        const t = -0.5 + (i + 0.5) / 6, w = hi - lo, m = (hi + lo) / 2;
        if (alongX) b.box(deck, 0.155, 0.06, w, cx + t, y + 0.02, cz + m);
        else b.box(deck, w, 0.06, 0.155, cx + m, y + 0.02, cz + t);
      }
      for (const s of [-0.3, 0.3]) b.box(dark, 1.0, 0.08, 0.08, alongX ? cx : cx + s, y - 0.05, alongX ? cz + s : cz, rot);
      // railings on open-water sides
      DIRS.forEach(([dx, dz], d) => {
        if (link[d]) return;
        // the rail runs along the side; it reaches the tile edge where the perpendicular side links on
        const px = dz !== 0, [nA, nB] = px ? [1, 0] : [3, 2]; // perpendicular − / + link indices
        const a = link[nA] ? -0.5 : -I, c = link[nB] ? 0.5 : I;
        const off = 0.45, len = c - a, mid = (a + c) / 2;
        const rx = px ? cx + mid : cx + dx * off, rz = px ? cz + dz * off : cz + mid;
        b.box(dark, px ? len : 0.06, 0.05, px ? 0.06 : len, rx, y + 0.44, rz);
        for (const e of [a, c]) {
          const ex = px ? cx + e : cx + dx * off, ez = px ? cz + dz * off : cz + e;
          b.box(dark, 0.07, 0.48, 0.07, ex, y + 0.24, ez);
        }
      });
    }
  }

  /** Fence posts on tiles; two rails to each neighbouring post on the same level (4-way). */
  private buildFences(b: Batch) {
    const W = this.world, wood = colMat('#8a6440'), cap = colMat('#6e4e32');
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.hasFence(tx, tz)) continue;
      const x = tx - HALF + 0.5, z = tz - HALF + 0.5, y = W.heightAt(x, z);
      b.box(wood, 0.11, 0.72, 0.11, x, y + 0.36, z);
      b.box(cap, 0.14, 0.04, 0.14, x, y + 0.74, z);
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        if (!W.hasFence(tx + dx, tz + dz) || W.level(tx + dx, tz + dz) !== W.level(tx, tz)) continue;
        // rails slope with the ground between the two posts
        const y2 = W.heightAt(x + dx, z + dz), rise = y2 - y, len = Math.hypot(1, rise);
        for (const ry of [0.28, 0.56]) {
          const g = boxGeo(len, 0.06, 0.05).rotateZ(Math.atan2(rise, 1));
          if (dz) g.rotateY(-Math.PI / 2);
          b.add(wood, g.translate(x + dx / 2, (y + y2) / 2 + ry, z + dz / 2));
        }
      }
    }
  }

  /** A ring of mossy stones where a river rises. */
  private buildSprings(b: Batch) {
    const W = this.world, mats = [colMat('#8f8a80'), colMat('#7d8a6a')];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.spring[W.idx(tx, tz)] || !W.isWater(tx, tz)) continue;
      const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5, y = W.landAt(cx, cz) - 0.12, f = W.flowOf(tx, tz);
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + hash3(tx, tz, k, 3);
        const dx = Math.cos(a), dz = Math.sin(a);
        if (f >= 0 && dx * DIRS[f][0] + dz * DIRS[f][1] > 0.6) continue; // leave the outflow open
        const r = 0.1 + hash3(tx, tz, k, 4) * 0.08;
        const g = new THREE.DodecahedronGeometry(1, 0).scale(r * 1.3, r, r * 1.3).translate(cx + dx * 0.4, y - 0.03, cz + dz * 0.4);
        b.add(mats[k % 2], g);
      }
    }
  }
}

import type { TileRect } from './regions';
import * as THREE from 'three';
import { hash3, makeRng, SPRITE, SPRITE_COUNT, toonMat } from '../render/shared';
import { atlas, CELLS } from '../render/textures';
import { LANDING, LANDING_APRON, bankMouths, landingApronWidth, landingCoords } from './bridges';
import { ecologyVariety, type Conditions, type Ecology } from './ecology';
import { DIRS, HALF, N, Surface, vnoise, World } from './world';

/** How a sprite takes its colour: grass tinted by the ground (plain, lush, dry or mossy), reeds, or its own colours. */
type Mode = 'blade' | 'lush' | 'dry' | 'moss' | 'reed' | 'own';
interface Tuft { x: number; z: number; tall: boolean; v: number; sway: number; cell: [number, number, number, number]; reed?: boolean; mode?: Mode }
export interface GrassParams { perTile: number; tallShare: number; bladeTone: number; }
export const DEFAULT_GRASS: GrassParams = { perTile: 3, tallShare: 0.35, bladeTone: 0.88 };
/** Winter reeds, dried out. */
const STRAW = new THREE.Color('#b59d68');
/** Tints toward which dry grass and moss lean, from the season's ground colour. */
const DRY = new THREE.Color('#c4b273'), MOSS = new THREE.Color('#58763f');
/** Damp ground grows a deeper, cooler green. */
const LUSH = new THREE.Color(0.84, 0.96, 0.86);
const MAX_PER_TILE = 40;
const pickCell = <T>(cells: readonly T[], r: number) => cells[Math.min(cells.length - 1, Math.floor(r * cells.length))];
/** Grass tufts along each tile edge where the ground drops to a lower level. */
const FRINGE_PER_EDGE = Math.round(4 * SPRITE_COUNT);
const CHUNK = 12;
const CHUNKS = Math.ceil(N / CHUNK);
/** Steeper than this (rise per unit) is a cliff face: bare rock, no tufts. */
const CLIFF_SLOPE = 1.1;

/** Tiny pixel grass tufts gathered at edges and in patches over the grass (never placed by the player). */
export class Grass {
  private meshes: (THREE.Mesh | null)[] = Array(CHUNKS * CHUNKS).fill(null);
  /** Tufts in each mesh, in quad order for recolouring. */
  private quads: Tuft[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  private tuftCount = 0;
  private readonly mat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide });

  params: GrassParams = { ...DEFAULT_GRASS };
  private snow = 0;
  /** Snow has settled: only a sparse share of tufts stays above it. */
  private get buried() { return this.snow >= 0.5; }
  get count() { return this.tuftCount; }
  /** Tiles where no tufts grow (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;
  /** Growing conditions; without them every tuft is plain grass. */
  ecology?: Ecology;
  /** Wildflowers are out (spring and summer). */
  private flowering = true;

  constructor(private world: World, private parent: THREE.Object3D, private ground: string) {}

  /**
   * How many tufts a tile gets relative to perTile: they gather along edges (water, paths, steps, fences,
   * buildings) and in loose meadow patches, leaving open ground calm.
   */
  private weight(tx: number, tz: number) {
    const W = this.world, lv = W.level(tx, tz);
    for (const [dx, dz] of DIRS) {
      const x = tx + dx, z = tz + dz;
      if (!W.inBounds(x, z) || W.surface(x, z) !== Surface.Grass || W.level(x, z) !== lv || this.blocked?.(x, z)) return 1.6;
    }
    if (W.hasFence(tx, tz)) return 1.6;
    const p = Math.sin(tx * 0.55 + tz * 0.3) * Math.sin(tz * 0.47 - tx * 0.21);
    return p > 0.45 ? 0.8 : 0.1;
  }

  /** Tufts per tile (x, z, tall, atlas cell, sway, tone, reed), so an edit regenerates just the tiles it touched. */
  private tiles: Tuft[][] = Array.from({ length: N * N }, () => []);

  /** Regenerate every tile's tufts and rebuild the affected meshes. */
  build() { this.rebuild([0, 0, N - 1, N - 1]); }

  /** Regenerate a block of tiles ([x0, z0, x1, z1], inclusive) and only its grass chunks. */
  rebuild(r: TileRect) { this.rebuildAreas([r]); }

  rebuildAreas(areas: readonly TileRect[]) {
    const touched = new Set<number>();
    for (const r of areas) for (let tz = Math.max(0, r[1]); tz <= Math.min(N - 1, r[3]); tz++) for (let tx = Math.max(0, r[0]); tx <= Math.min(N - 1, r[2]); tx++) {
      const i = tz * N + tx;
      this.tuftCount -= this.tiles[i].length;
      this.tiles[i] = this.grow(tx, tz);
      this.tuftCount += this.tiles[i].length;
      touched.add(Math.floor(tz / CHUNK) * CHUNKS + Math.floor(tx / CHUNK));
    }
    for (const i of touched) this.rebuildChunk(i);
  }

  private rebuildChunk(i: number) {
    const old = this.meshes[i];
    if (old) { this.parent.remove(old); old.geometry.dispose(); }
    const cx = i % CHUNKS, cz = Math.floor(i / CHUNKS);
    const q: Tuft[] = [];
    for (let tz = cz * CHUNK; tz < Math.min(N, (cz + 1) * CHUNK); tz++)
      for (let tx = cx * CHUNK; tx < Math.min(N, (cx + 1) * CHUNK); tx++) q.push(...this.tiles[tz * N + tx]);
    this.quads[i] = q;
    if (!q.length) { this.meshes[i] = null; return; }
    // one upright quad per tuft (the billboard layout: anchor per corner, corner offset, uv, normal, colour, sway)
    const n = q.length;
    const pos = new Float32Array(n * 12), corner = new Float32Array(n * 8), uv = new Float32Array(n * 8), nor = new Float32Array(n * 12);
    const sway = new Float32Array(n * 4), idx = new Uint32Array(n * 6);
    for (let k = 0; k < n; k++) {
      const t = q[k], y = this.world.groundAt(t.x, t.z) - 0.02, h = t.tall ? SPRITE * 2 : SPRITE, w = SPRITE / 2, [u0, v0, u1, v1] = t.cell;
      const xs = [-w, w, w, -w], ys = [0, 0, h, h], us = [u0, u1, u1, u0], vs = [v0, v0, v1, v1];
      for (let c = 0; c < 4; c++) {
        const v = k * 4 + c;
        pos[v * 3] = t.x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = t.z; nor[v * 3 + 1] = 1;
        corner[v * 2] = xs[c]; corner[v * 2 + 1] = ys[c]; uv[v * 2] = us[c]; uv[v * 2 + 1] = vs[c];
        sway[v] = c >= 2 ? t.sway : 0;
      }
      idx.set([k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3], k * 6);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
    g.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.frustumCulled = false; mesh.receiveShadow = true;
    this.meshes[i] = mesh;
    this.parent.add(mesh);
    this.recolorChunk(i);
  }

  /** One tile's tufts (its own random stream, so neighbours never shift when it changes). */
  private grow(tx: number, tz: number) {
    const out: Tuft[] = [], W = this.world;
    if (!W.hasLand(tx, tz) || W.surface(tx, tz) !== Surface.Grass || this.blocked?.(tx, tz)) return out;
    const mouths = bankMouths(W, tx, tz);
    for (const [dx, dz] of DIRS) {
      const x = tx + dx, z = tz + dz;
      if (W.level(x, z) === W.level(tx, tz)) mouths.push(...bankMouths(W, x, z));
    }
    const inEntrance = (x: number, z: number) => mouths.some(mouth => {
      const [along, across] = landingCoords(mouth, x, z);
      if (along < 0 || along > LANDING + LANDING_APRON * 0.8) return false;
      const width = mouth.widths[across < 0 ? 0 : 1];
      return Math.abs(across) <= landingApronWidth(width, Math.max(LANDING, along)) + SPRITE * 0.36;
    });
    const rand = makeRng(99 + (tz * N + tx) * 977);
    const n = Math.min(MAX_PER_TILE, Math.round(this.params.perTile * SPRITE_COUNT * this.weight(tx, tz) + hash3(tx, tz, 0, 7)));
    for (let k = 0; k < n; k++) {
      const x = tx - HALF + 0.04 + rand() * 0.92, z = tz - HALF + 0.04 + rand() * 0.92;
      const tall = rand() < this.params.tallShare && !W.hasFence(tx, tz), v = rand(), pick = rand(); // short grass only along fences
      if (inEntrance(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.3 || W.slopeAt(x, z) > CLIFF_SLOPE ||
          (this.buried && (tall || hash3(tx, tz, k, 61) > 0.3))) continue;
      out.push({ x, z, tall, v, sway: tall ? 1.4 : 1, cell: tall ? CELLS.tall[Math.floor(pick * CELLS.tall.length)] : CELLS.tufts[Math.floor(pick * CELLS.tufts.length)],
        mode: this.bladeMode(x, z, hash3(tx, tz, k, 62)) });
    }
    if (this.ecology && !this.buried) this.growCover(tx, tz, out, (x, z) => inEntrance(x, z));
    // A fringe of grass along the lip where this tile drops to a lower level, so the top edge of a rise reads
    // as a ragged line. Its own hashes, so the tufts above never shift.
    const lowered = DIRS.some(([dx, dz]) => W.hasLand(tx + dx, tz + dz) && W.level(tx + dx, tz + dz) < W.level(tx, tz));
    if (lowered && !W.isWater(tx, tz)) DIRS.forEach(([dx, dz], d) => {
      if (!W.hasLand(tx + dx, tz + dz) || W.level(tx + dx, tz + dz) >= W.level(tx, tz)) return;
      for (let k = 0; k < FRINGE_PER_EDGE; k++) {
        const r = (salt: number) => hash3(tx, tz, d * 16 + k, salt);
        if (this.buried && r(71) > 0.3) continue;
        const t = (k + 0.15 + r(72) * 0.7) / FRINGE_PER_EDGE - 0.5;
        const cx = tx - HALF + 0.5 + Math.abs(dz) * t, cz = tz - HALF + 0.5 + Math.abs(dx) * t;
        // Walk toward the drop; the lip is the last point still at this tile's top.
        let lip = -1;
        for (let step = 0.2; step <= 0.66; step += 1 / 32) {
          const x = cx + dx * step, z = cz + dz * step;
          if (W.groundAt(x, z) < W.topY(tx, tz) + W.hillAt(x, z) - 0.05) break;
          lip = step;
        }
        if (lip < 0) continue;
        const x = cx + dx * (lip + 0.015), z = cz + dz * (lip + 0.015);
        if (inEntrance(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.3) continue;
        const tall = r(73) < this.params.tallShare * 0.6 && !W.hasFence(tx, tz), cells = tall ? CELLS.tall : CELLS.tufts;
        out.push({ x, z, tall, v: r(74), sway: tall ? 1.4 : 1, cell: cells[Math.floor(r(75) * cells.length)] });
      }
    });
    // reeds along river banks and pond shores
    DIRS.forEach(([dx, dz], d) => {
      if (!W.isWater(tx + dx, tz + dz)) return;
      for (let k = 0; k < 2 * SPRITE_COUNT; k++) {
        if (hash3(tx, tz, d * 3 + k, 41) < (this.buried ? 0.85 : 0.45)) continue; // about one reed clump per bank side (few in winter)
        const t = 0.15 + hash3(tx, tz, d * 3 + k, 42) * 0.7, inset = 0.08 + hash3(tx, tz, d * 3 + k, 43) * 0.12;
        const x = tx - HALF + (dx ? (dx > 0 ? 1 - inset : inset) : t), z = tz - HALF + (dz ? (dz > 0 ? 1 - inset : inset) : t);
        if (inEntrance(x, z) || W.wetAt(x, z) > 0.62) continue; // reeds stand in the shallows
        out.push({ x, z, tall: true, v: 0.4 + k * 0.2, reed: true, sway: 1.1, cell: CELLS.reeds[k % 2] });
      }
    });
    return out;
  }

  /** Plain grass leans lush where it's damp and dry where it's exposed. */
  private bladeMode(x: number, z: number, r: number): Mode {
    if (!this.ecology) return 'blade';
    const c = this.ecology.sample(x, z, this.conditions), variety = ecologyVariety();
    if (c.exposure * variety > 0.35 + r * 0.4) return 'dry';
    if (c.moisture * variety > 0.3 + r * 0.4) return 'lush';
    return 'blade';
  }
  private conditions: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };

  /**
   * Ground cover chosen by growing conditions, on top of the tufts: tall lush grass, ferns and reeds' companions
   * where it's damp; ferns, moss and mushrooms in shade; clover and wildflower patches in open sun; dry grass and
   * seed heads where it's exposed; pebbles where feet wear the grass thin. Its own random stream per tile.
   */
  private growCover(tx: number, tz: number, out: Tuft[], inEntrance: (x: number, z: number) => boolean) {
    const W = this.world, eco = this.ecology!, variety = ecologyVariety(), c = this.conditions;
    if (!variety) return;
    const rand = makeRng(5003 + (tz * N + tx) * 131);
    eco.sample(tx - HALF + 0.5, tz - HALF + 0.5, c);
    // Flower and clover meadows gather in broad patches rather than spreading evenly.
    const meadow = vnoise((tx + 0.5) * 0.28, (tz + 0.5) * 0.28, 701);
    const patch = meadow > 0.6 ? 1 : meadow > 0.5 ? 0.3 : 0.04;
    const cover = 1.5 * c.moisture + 1.6 * c.shade + 1.0 * c.exposure + 0.8 * c.wear + 1.8 * patch * (1 - c.shade) * (1 - c.wear);
    const n = Math.min(MAX_PER_TILE, Math.round(variety * SPRITE_COUNT * cover + rand()));
    for (let k = 0; k < n; k++) {
      const x = tx - HALF + 0.05 + rand() * 0.9, z = tz - HALF + 0.05 + rand() * 0.9, v = rand(), pick = rand(), choose = rand();
      if (inEntrance(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.3 || W.slopeAt(x, z) > CLIFF_SLOPE) continue;
      eco.sample(x, z, c);
      const sun = 1 - c.shade, open = sun * (1 - c.wear) * (1 - 0.6 * c.moisture);
      const flowers = this.flowering ? 1 : 0;
      const weights: [number, () => Tuft][] = [
        [1.2 * c.moisture, () => ({ x, z, tall: true, v, sway: 1.4, mode: 'lush', cell: pickCell(CELLS.tall, pick) })],
        [1.4 * c.shade * (0.4 + 0.6 * c.moisture), () => ({ x, z, tall: true, v, sway: 1.1, mode: 'lush', cell: pickCell(CELLS.ferns, pick) })],
        [1.1 * c.shade + 0.3 * c.moisture, () => ({ x, z, tall: false, v, sway: 0, mode: 'moss', cell: pickCell(CELLS.moss, pick) })],
        [0.22 * c.shade, () => ({ x, z, tall: false, v, sway: 0, mode: 'own', cell: pickCell(CELLS.mushrooms, pick) })],
        [0.9 * open * patch, () => ({ x, z, tall: false, v, sway: 0.6, mode: 'own', cell: pickCell(CELLS.clover, pick) })],
        [0.9 * flowers * open * patch, () => ({ x, z, tall: false, v, sway: 1, mode: 'own', cell: pickCell(CELLS.wildflowers, pick) })],
        [0.4 * flowers * sun * (0.3 + c.moisture) * patch, () => ({ x, z, tall: true, v, sway: 1.2, mode: 'own', cell: pickCell(CELLS.tallFlowers, pick) })],
        [1.2 * c.exposure, () => ({ x, z, tall: false, v, sway: 0.8, mode: 'dry', cell: pickCell(CELLS.dry, pick) })],
        [0.7 * c.exposure * (1 - c.wear), () => ({ x, z, tall: true, v, sway: 1.4, mode: 'dry', cell: pickCell(CELLS.seedHeads, pick) })],
        [1.0 * c.wear + 0.3 * c.exposure, () => ({ x, z, tall: false, v, sway: 0, mode: 'own', cell: pickCell(CELLS.pebbles, pick) })],
      ];
      const total = weights.reduce((sum, [w]) => sum + w, 0);
      if (total < 0.05) continue;
      let at = choose * total;
      for (const [w, make] of weights) { if ((at -= w) <= 0) { out.push(make()); break; } }
    }
  }

  /** The ground moved inside `area` ([x0, z0, x1, z1]): slide the tufts there onto it (no rebuild). */
  reseat(area: readonly [number, number, number, number]) {
    for (const mesh of this.meshes) {
      if (!mesh) continue;
      const p = mesh.geometry.attributes.position as THREE.BufferAttribute, a = p.array as Float32Array;
      let changed = false;
      for (let v = 0; v < p.count; v += 4) { // four corners per tuft share its anchor point
        const x = a[v * 3], z = a[v * 3 + 2];
        if (x < area[0] || x > area[2] || z < area[1] || z > area[3]) continue;
        const y = this.world.groundAt(x, z) - 0.02;
        for (let k = 0; k < 4; k++) a[(v + k) * 3 + 1] = y;
        changed = true;
      }
      if (changed) p.needsUpdate = true;
    }
  }

  /**
   * Tufts are a shade of the ground. Under snow most are buried (the tufts are rebuilt once the snow
   * settles); the few left keep the meadow's green. Reeds dry to straw.
   */
  recolor(ground: string, snow = this.snow, flowering = this.flowering) {
    const wasBuried = this.buried, wasFlowering = this.flowering;
    this.ground = ground; this.snow = snow; this.flowering = flowering;
    if (this.buried !== wasBuried || this.flowering !== wasFlowering) { this.build(); return; }
    for (let i = 0; i < this.meshes.length; i++) this.recolorChunk(i);
  }

  private recolorChunk(i: number) {
    const mesh = this.meshes[i];
    if (!mesh) return;
    const g = new THREE.Color(this.ground), reed = new THREE.Color(this.ground).lerp(STRAW, this.snow);
    const col = mesh.geometry.attributes.color as THREE.BufferAttribute, a = col.array as Float32Array, c = new THREE.Color();
    this.quads[i].forEach((m, k) => {
      const tone = this.params.bladeTone + m.v * 0.12 + (m.v > 0.85 ? 0.3 : 0);
      switch (m.mode) {
        case 'own': c.setScalar(0.9 + m.v * 0.12); break;
        case 'lush': c.copy(g).multiply(LUSH).multiplyScalar(tone); break;
        case 'dry': c.copy(g).lerp(DRY, 0.55).multiplyScalar(tone); break;
        case 'moss': c.copy(g).lerp(MOSS, 0.5).multiplyScalar(tone * 0.92); break;
        default: c.copy(m.reed ? reed : g).multiplyScalar(tone);
      }
      for (let v = k * 4; v < k * 4 + 4; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
    });
    col.needsUpdate = true;
  }
}

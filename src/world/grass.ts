import type { TileRect } from './regions';
import * as THREE from 'three';
import { hash3, makeRng, PPU, SPRITE, SPRITE_COUNT, toonMat } from '../render/shared';
import { TUNE } from '../tune';
import { atlas, CELLS } from '../render/textures';
import { LANDING, LANDING_APRON, bankMouths, landingApronWidth, landingCoords } from './bridges';
import { ecologyVariety, type Conditions, type Ecology } from './ecology';
import { rimBlocks } from './rimRocks';
import { DIRS, HALF, N, PLANT_FLOWER, plantIn, quarterAt, Surface, vnoise, World } from './world';
import { BUND, fieldShape, harvested, hillOrigin, hillPitch, hillStands, paddyPlan, paddySheen, type PaddyPhase, type PaddyPlan } from './paddy';
import { tileRegions } from './regions';

/** How a sprite takes its colour: grass tinted by the ground (plain, lush, dry or mossy), reeds, or its own colours. */
type Mode = 'blade' | 'lush' | 'dry' | 'moss' | 'reed' | 'own' | 'vine' | 'rice';
/** `y` pins a tuft to a height off the ground (the top of a rim rock); otherwise it stands on the ground. */
/**
 * `hang` draws the sprite downward from its anchor (a vine over a rock's edge), swaying at its tip; a long vine
 * is a stack of them, each swaying `swayTop` at its upper end so the strand bends as one.
 */
interface Tuft { x: number; z: number; y?: number; hang?: boolean; swayTop?: number; tall: boolean; v: number; sway: number; cell: [number, number, number, number]; reed?: boolean; mode?: Mode; wave?: number }
export interface GrassParams { perTile: number; tallShare: number; bladeTone: number; }
export const DEFAULT_GRASS: GrassParams = { perTile: 3, tallShare: 0.35, bladeTone: 0.88 };
/** Winter reeds, dried out. */
const STRAW = new THREE.Color('#b59d68');
/** Tints toward which dry grass and moss lean, from the season's ground colour. */
const DRY = new THREE.Color('#c4b273'), MOSS = new THREE.Color('#58763f'), LEAF = new THREE.Color('#9cc256');
/** Damp ground grows a deeper, cooler green. */
const LUSH = new THREE.Color(0.84, 0.96, 0.86);
/** Rice by season (only summer's green and autumn's gold stand tall enough to show). */
const RICE: Record<PaddyPhase, THREE.Color> = { 0: new THREE.Color('#9cc85a'), 1: new THREE.Color('#6eb23c'), 2: new THREE.Color('#f2c860'), 3: new THREE.Color('#c8ae7c') };
const MAX_PER_TILE = 40;
const pickCell = <T>(cells: readonly T[], r: number) => cells[Math.min(cells.length - 1, Math.floor(r * cells.length))];
/** Grass tufts along each tile edge where the ground drops to a lower level. */
const FRINGE_PER_EDGE = Math.round(4 * SPRITE_COUNT);
const CHUNK = 6; // small enough that an edit's regrowth rebuilds little (a stroke regrows a tile or two at a time)
const CHUNKS = Math.ceil(N / CHUNK);
/** Steeper than this (rise per unit) is a cliff face: bare rock, no tufts. */
const CLIFF_SLOPE = 1.1;

/** Tiny pixel grass tufts gathered at edges and in patches over the grass (never placed by the player). */
export class Grass {
  private meshes: (THREE.Mesh | null)[] = Array(CHUNKS * CHUNKS).fill(null);
  /** Tufts in each mesh, in quad order for recolouring. */
  private quads: Tuft[][] = Array.from({ length: CHUNKS * CHUNKS }, () => []);
  private tuftCount = 0;
  private readonly mat = toonMat({ map: atlas, alphaTest: 0.5, vertexColors: true, billboard: 'upright', side: THREE.DoubleSide, settle: true, wave: true });

  params: GrassParams = { ...DEFAULT_GRASS };
  private snow = 0;
  /** Snow has settled: only a sparse share of tufts stays above it. */
  private get buried() { return this.snow >= 0.5; }
  get count() { return this.tuftCount; }
  /** Tiles where no tufts grow (under buildings). */
  blocked?: (tx: number, tz: number) => boolean;
  /** Is a point painted over (a path's curve cutting into a grass tile)? Nothing grows there. */
  onPath?: (x: number, z: number) => boolean;
  /** Is this point painted bare rock? */
  onBare?: (x: number, z: number) => boolean;
  /** Is a tile's path paint still to come (its tufts wait for it)? */
  pending?: (tx: number, tz: number) => boolean;
  /** Growing conditions; without them every tuft is plain grass. */
  ecology?: Ecology;
  /** Told which tiles just regrew (what the player planted regrows with the meadow: see world/plants). */
  onRegrow?: (areas: readonly TileRect[]) => void;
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
      // (rock is ground too: its edge with the turf thins out rather than gathering a fringe)
      const sf = W.inBounds(x, z) ? W.surface(x, z) : -1;
      if ((sf !== Surface.Grass && sf !== Surface.Rock) || W.level(x, z) !== lv || this.blocked?.(x, z)) return 1.6;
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
    this.plan = undefined; // the rice fields as they are now
    for (const r of areas) for (let tz = Math.max(0, r[1]); tz <= Math.min(N - 1, r[3]); tz++) for (let tx = Math.max(0, r[0]); tx <= Math.min(N - 1, r[2]); tx++) {
      const i = tz * N + tx;
      this.tuftCount -= this.tiles[i].length;
      this.tiles[i] = this.grow(tx, tz);
      this.tuftCount += this.tiles[i].length;
      touched.add(Math.floor(tz / CHUNK) * CHUNKS + Math.floor(tx / CHUNK));
    }
    for (const i of touched) this.rebuildChunk(i);
    this.onRegrow?.(areas);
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
    const sway = new Float32Array(n * 4), wave = new Float32Array(n * 4), idx = new Uint32Array(n * 6);
    for (let k = 0; k < n; k++) {
      const t = q[k], y = t.y ?? this.world.groundAt(t.x, t.z) - 0.02, h = t.tall ? SPRITE * 2 : SPRITE, w = SPRITE / 2, [u0, v0, u1, v1] = t.cell;
      const xs = [-w, w, w, -w], ys = t.hang ? [-h, -h, 0, 0] : [0, 0, h, h], us = [u0, u1, u1, u0], vs = [v0, v0, v1, v1];
      for (let c = 0; c < 4; c++) {
        const v = k * 4 + c;
        pos[v * 3] = t.x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = t.z; nor[v * 3 + 1] = 1;
        corner[v * 2] = xs[c]; corner[v * 2 + 1] = ys[c]; uv[v * 2] = us[c]; uv[v * 2 + 1] = vs[c];
        sway[v] = t.hang ? (c < 2 ? t.sway : t.swayTop ?? 0) : c >= 2 ? t.sway : 0;
        wave[v] = t.wave ?? 0;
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
    g.setAttribute('aWave', new THREE.BufferAttribute(wave, 1));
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
    // a path tile grows tufts too, on the grass either side of the band and along a dirt path's turf edge (not on
    // stairs, nor while its paint is still to come)
    const surf = W.surface(tx, tz), pathTile = surf === Surface.Dirt || surf === Surface.Stone;
    if (W.hasLand(tx, tz) && surf === Surface.Paddy) return this.growRice(tx, tz);
    if (!W.hasLand(tx, tz) || (surf !== Surface.Grass && surf !== Surface.Rock && !pathTile) || this.blocked?.(tx, tz)) return out;
    if (pathTile && (this.pending?.(tx, tz) || DIRS.some(([dx, dz]) => W.ramp(tx, tz, tx + dx, tz + dz)))) return out;
    if (surf === Surface.Rock && this.pending?.(tx, tz)) return out; // (where its turf shows is read from the paint)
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
    // where something was planted, the meadow's own wildflowers give way to it, and its tufts thin out: mostly under
    // tall grass, by half among flowers
    const plant = W.plant[W.idx(tx, tz)], planted = plant !== 0;
    const thinned = (x: number, z: number, k: number) => { const p = planted ? plantIn(plant, quarterAt(x, z)) : 0; return p !== 0 && hash3(tx, tz, k, 69) > (p === PLANT_FLOWER ? 0.5 : 0.25); };
    const n = Math.min(MAX_PER_TILE, Math.round(this.params.perTile * SPRITE_COUNT * this.weight(tx, tz) + hash3(tx, tz, 0, 7)));
    for (let k = 0; k < n; k++) {
      const x = tx - HALF + 0.04 + rand() * 0.92, z = tz - HALF + 0.04 + rand() * 0.92;
      const tall = rand() < this.params.tallShare && !W.hasFence(tx, tz), v = rand(), pick = rand(); // short grass only along fences
      if (inEntrance(x, z) || W.onStairs(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.3 || W.slopeAt(x, z) > CLIFF_SLOPE ||
          (this.buried && (tall || hash3(tx, tz, k, 61) > 0.3)) || thinned(x, z, k)) continue;
      // bare rock (painted): a tuft here and there, dry, as if in a crack; where the turf shows through its edge
      // (unpainted), turf
      const rock = W.rockAt(x, z), painted = this.onPath ? this.onPath(x, z) : rock > 0.5;
      if (painted) {
        // (at the rock's edge the turf's grass leans over it)
        const near = W.rockNearAt(x, z);
        if (!pathTile && near < 0.6 && hash3(tx, tz, k, 68) < 0.6 * (1 - near / 0.6) && this.onBare?.(x, z)) {
          out.push({ x, z, tall: false, v, sway: 1, mode: hash3(tx, tz, k, 67) < near * 1.3 ? 'dry' : this.bladeMode(x, z, hash3(tx, tz, k, 62)), cell: CELLS.tufts[Math.floor(pick * CELLS.tufts.length)] });
          continue;
        }
        if (rock <= 0.5 || pathTile || hash3(tx, tz, k, 64) > 0.12 * (1 - rock) + 0.06) continue;
        out.push({ x, z, tall: false, v, sway: 0.8, mode: 'dry', cell: CELLS.tufts[Math.floor(pick * CELLS.tufts.length)] });
        continue;
      }
      // beside rock the soil is thin: sparser, shorter grass, much of it dry
      const near = W.rockNearAt(x, z);
      if (near > 0 && hash3(tx, tz, k, 65) < near * 0.5) continue;
      const tallHere = tall && hash3(tx, tz, k, 66) > near * 1.5;
      out.push({ x, z, tall: tallHere, v, sway: tallHere ? 1.4 : 1, cell: tallHere ? CELLS.tall[Math.floor(pick * CELLS.tall.length)] : CELLS.tufts[Math.floor(pick * CELLS.tufts.length)],
        mode: near > 0 && hash3(tx, tz, k, 67) < near * 1.3 ? 'dry' : this.bladeMode(x, z, hash3(tx, tz, k, 62)) });
    }
    if (this.ecology && !this.buried && !planted) this.growCover(tx, tz, out, (x, z) => inEntrance(x, z));
    // Moss, tufts and the odd fern on the tops of the rim rocks, as on weathered stone.
    if (!this.buried && !W.pinned[W.idx(tx, tz)]) for (const block of rimBlocks(W, tx, tz)) {
      if (block.tier) continue; // only the tops that are the island's edge
      // Two to five per block, gathered toward its outer edge where they show against the rock face.
      const count = 2 + Math.floor(hash3(tx, tz, Math.round(block.seed * 1000), 81) * 4);
      for (let k = 0; k < count; k++) {
        const r = (salt: number) => hash3(Math.round(block.seed * 1000), k, 0, salt);
        const u = (r(82) - 0.5) * 1.3 * block.along, v = (0.15 + 0.75 * r(83)) * block.across;
        const x = block.x + block.ax * u + block.ox * v, z = block.z + block.az * u + block.oz * v;
        const y = block.top - 0.06 * (v / block.across) - 0.01, kind = r(84), pick = r(85);
        if (kind < 0.3) out.push({ x, z, y, tall: false, v: r(86), sway: 0, mode: 'moss', cell: CELLS.moss[Math.floor(pick * CELLS.moss.length)] });
        else if (kind < 0.62) out.push({ x, z, y, tall: false, v: r(86), sway: 1, mode: 'lush', cell: CELLS.tufts[Math.floor(pick * CELLS.tufts.length)] });
        else if (kind < 0.86) out.push({ x, z, y, tall: true, v: r(86), sway: 1.3, mode: 'lush', cell: CELLS.tall[Math.floor(pick * CELLS.tall.length)] });
        else out.push({ x, z, y, tall: true, v: r(86), sway: 1.1, mode: 'lush', cell: CELLS.ferns[Math.floor(pick * CELLS.ferns.length)] });
      }
      // Curtains of vines spilling over the block's outer edge: a few strands side by side, each one to three
      // sprites long (half a tile to a tile and a half), and a clump in the joint at each end now and then.
      const seed = Math.round(block.seed * 1000), outer = block.across * 0.92 + 0.03;
      for (let c = 0, curtains = Math.floor(hash3(seed, 7, 0, 91) * 2.4 * Math.min(1.5, TUNE.islandEdge.vines)); c < curtains; c++) {
        const rc = (salt: number) => hash3(seed, c, 8, salt);
        const strands = 2 + Math.floor(rc(90) * 3), spacing = 0.07 + 0.05 * rc(89);
        const centre = (rc(92) - 0.5) * 1.6 * Math.max(0, block.along - spacing * strands / 2);
        for (let k = 0; k < strands; k++) {
          const r = (salt: number) => hash3(seed, c * 8 + k, 7, salt);
          const u = centre + (k - (strands - 1) / 2) * spacing + (r(88) - 0.5) * 0.03;
          // Middle strands hang longest; never past the block's foot.
          const mid = 1 - Math.abs(k - (strands - 1) / 2) / strands;
          const segments = Math.max(1, Math.min(Math.floor((block.top - block.bottom) / (SPRITE * 2)), Math.round(0.6 + 2.4 * mid * r(87) + 0.8 * r(86))));
          const x = block.x + block.ax * u + block.ox * outer, z = block.z + block.az * u + block.oz * outer, tone = r(93);
          for (let s = 0; s < segments; s++) {
            const last = s === segments - 1;
            out.push({ x, z, y: block.top - 0.07 - s * SPRITE * 2, hang: true, tall: true, v: tone, swayTop: s * 0.3, sway: (s + 1) * 0.3,
              mode: 'vine', cell: last ? CELLS.vineTips[Math.floor(r(94 + s) * CELLS.vineTips.length)] : CELLS.vines[Math.floor(r(94 + s) * CELLS.vines.length)] });
          }
        }
      }
      for (const end of [-1, 1]) {
        if (hash3(seed, end + 2, 0, 95) > 0.45) continue;
        const u = end * block.along, v = block.across * 0.6;
        out.push({ x: block.x + block.ax * u + block.ox * v, z: block.z + block.az * u + block.oz * v, y: block.lip - 0.04,
          tall: hash3(seed, end + 2, 0, 96) < 0.5, v: hash3(seed, end + 2, 0, 97), sway: 1.2, mode: 'lush',
          cell: hash3(seed, end + 2, 0, 96) < 0.5 ? CELLS.tall[Math.floor(hash3(seed, end, 0, 98) * CELLS.tall.length)] : CELLS.tufts[Math.floor(hash3(seed, end, 0, 98) * CELLS.tufts.length)] });
      }
    }
    // A fringe of grass along the lip where this tile drops to a lower level, so the top edge of a rise reads
    // as a ragged line. Its own hashes, so the tufts above never shift.
    const lowered = DIRS.some(([dx, dz]) => W.hasLand(tx + dx, tz + dz) && W.level(tx + dx, tz + dz) < W.level(tx, tz));
    if (lowered && !W.isWater(tx, tz) && !W.isRock(tx, tz)) DIRS.forEach(([dx, dz], d) => {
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
      // thick on muddy banks, a few on sandy ones, none where the bank is rock
      const bank = W.bankKind(tx - HALF + 0.5 + dx * 0.45, tz - HALF + 0.5 + dz * 0.45), clumps = bank.mud > 0.5 ? 5 : 2;
      for (let k = 0; k < clumps * SPRITE_COUNT; k++) {
        const keep = (this.buried ? 0.15 : 0.55) * (bank.sand * 0.6 + bank.mud * 1.4) * (1 - bank.rock);
        if (hash3(tx, tz, d * 7 + k, 41) > keep) continue; // fewer in winter
        const t = 0.1 + hash3(tx, tz, d * 7 + k, 42) * 0.8, inset = 0.08 + hash3(tx, tz, d * 7 + k, 43) * 0.12;
        const x = tx - HALF + (dx ? (dx > 0 ? 1 - inset : inset) : t), z = tz - HALF + (dz ? (dz > 0 ? 1 - inset : inset) : t);
        if (inEntrance(x, z) || W.wetAt(x, z) > 0.62) continue; // reeds stand in the shallows
        out.push({ x, z, tall: true, v: 0.4 + k * 0.2, reed: true, sway: 1.1, cell: CELLS.reeds[k % 2] });
      }
    });
    return out;
  }

  /** The rice fields' season look (set by the game); changing it regrows them. */
  private paddyPhase: PaddyPhase = 0;
  setPaddyPhase(phase: PaddyPhase) {
    if (phase === this.paddyPhase) return;
    this.paddyPhase = phase;
    const W = this.world, mask = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) if (W.isPaddy(t % N, (t / N) | 0)) mask[t] = 1;
    this.rebuildAreas(tileRegions(mask));
  }
  /** The rice fields' layout, worked out once per regrowth. */
  private plan?: PaddyPlan;

  /**
   * A paddy tile's rice: a hill on every point of the grid its paint shows, all one shape and height (knee-high, so
   * the rows close over the water), in rows along its plot (green in summer, gold with bowed heads in autumn), where
   * hillStands says (clear of the bunds and the open water inside them),
   * lighter or darker under the field's sheen. Spring's seedlings and winter's stubble are too short to stand up:
   * the paint shows them. Gusts roll across.
   */
  private growRice(tx: number, tz: number) {
    const out: Tuft[] = [], phase = this.paddyPhase, W = this.world;
    if (this.buried || this.blocked?.(tx, tz)) return out;
    const plan = this.plan ??= paddyPlan(W), t = tz * N + tx;
    this.growBunds(tx, tz, plan, out);
    if (phase !== 1 && phase !== 2) return out;
    if (harvested(plan, plan.plot[t], phase)) return out; // cut, the sheaves on the rack
    const alongX = plan.alongX[t] === 1, origin = hillOrigin(plan, plan.plot[t], alongX, PPU);
    const P = PPU, pitch = hillPitch(P), cell = phase === 1 ? CELLS.rice : CELLS.riceRipe;
    // the tile's hills: rows and hills that can fall inside it (island art pixels)
    const a0 = (alongX ? tz : tx) * P - origin.across, l0 = (alongX ? tx : tz) * P - origin.along;
    for (let r = Math.floor(a0 / pitch.row) - 1; r * pitch.row < a0 + P; r++) for (let k = Math.floor(l0 / pitch.plant) - 1; k * pitch.plant < l0 + P; k++) {
      const ha = origin.across + (r + 0.5) * pitch.row, hl = origin.along + (k + 0.5) * pitch.plant;
      const px = alongX ? hl : ha, pz = alongX ? ha : hl, i = px - tx * P, j = pz - tz * P;
      if (i < 0 || i >= P || j < 0 || j >= P || !hillStands(W, plan, plan.plot[t], px, pz, P)) continue;
      out.push({ x: px / P - HALF, z: pz / P - HALF, tall: true, v: paddySheen(px, pz, P), sway: 0.4, wave: 1, mode: 'rice', cell });
    }
    return out;
  }

  /**
   * What grows on a tile's bunds, along their crowns (clear of the notches and gates): a few tufts of grass (lush in
   * spring and summer, dry in autumn and winter), white clover in spring, and in autumn red spider lilies (higanbana)
   * in clumps here and there along them, as they line the bunds of real fields at the equinox.
   */
  private growBunds(tx: number, tz: number, plan: PaddyPlan, out: Tuft[]) {
    const W = this.world, P = PPU, S = P / 16, phase = this.paddyPhase, t = tz * N + tx, shape = fieldShape(W, plan, tx, tz, P);
    const BW = BUND.outer * S, gaps: [number, number, number][] = [];
    for (let d = 0; d < 4; d++) for (const m of [plan.notch, plan.intake]) { const at = m.get(t * 4 + d); if (at !== undefined) gaps.push([d, DIRS[d][0], at * P]); }
    for (let k = 0; k < 16; k++) {
      const r = (salt: number) => hash3(tx, tz, k, salt);
      const i = r(91) * P, j = r(92) * P, e = shape.depth(i, j);
      if (e < 0.7 * S || e > BW - 1.1 * S || shape.bank(i, j)) continue;
      if (gaps.some(([d, dx, at]) => shape.side(d, i, j) < BW + 1.5 * S && Math.abs((dx ? j : i) - at) < 3 * S)) continue;
      const px = tx * P + i, pz = tz * P + j, x = px / P - HALF, z = pz / P - HALF, v = r(93), pick = r(94);
      // the lilies come up in clumps: where the clump noise is high, most spots on the crown hold one
      if (phase === 2 && vnoise(px / (9 * S), pz / (9 * S), 78) > 0.62) {
        if (r(95) < 0.8) out.push({ x, z, tall: true, v, sway: 0.8, mode: 'own', cell: pickCell(CELLS.lilies, pick) });
        continue;
      }
      if (phase === 0 && r(96) < 0.22) { out.push({ x, z, tall: false, v, sway: 0.6, mode: 'own', cell: pickCell(CELLS.clover, pick) }); continue; }
      if (r(97) < 0.28) out.push({ x, z, tall: false, v, sway: 1, mode: phase >= 2 ? 'dry' : 'lush', cell: pickCell(CELLS.tufts, pick) });
    }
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
      if (inEntrance(x, z) || W.onStairs(x, z) || !W.onDrawnLand(x, z) || W.wetAt(x, z) > 0.3 || W.slopeAt(x, z) > CLIFF_SLOPE) continue;
      eco.sample(x, z, c);
      // on bare rock only moss, in its damp or shaded hollows, now and then
      const rock = W.rockAt(x, z), painted = this.onPath ? this.onPath(x, z) : rock > 0.5;
      if (painted) {
        if (rock <= 0.5 || W.isPath(tx, tz) || rand() > 0.25 * (c.moisture + c.shade)) continue;
        out.push({ x, z, tall: false, v, sway: 0, mode: 'moss', cell: pickCell(CELLS.moss, pick) });
        continue;
      }
      // beside rock (thin soil) fewer flowers, more dry grass
      const near = W.rockNearAt(x, z), lush = 1 - Math.min(1, near * 1.4);
      const sun = 1 - c.shade, open = sun * (1 - c.wear) * (1 - 0.6 * c.moisture) * lush;
      const flowers = this.flowering ? 1 : 0;
      const weights: [number, () => Tuft][] = [
        [1.2 * c.moisture, () => ({ x, z, tall: true, v, sway: 1.4, mode: 'lush', cell: pickCell(CELLS.tall, pick) })],
        [1.4 * c.shade * (0.4 + 0.6 * c.moisture), () => ({ x, z, tall: true, v, sway: 1.1, mode: 'lush', cell: pickCell(CELLS.ferns, pick) })],
        [1.1 * c.shade + 0.3 * c.moisture, () => ({ x, z, tall: false, v, sway: 0, mode: 'moss', cell: pickCell(CELLS.moss, pick) })],
        [0.22 * c.shade, () => ({ x, z, tall: false, v, sway: 0, mode: 'own', cell: pickCell(CELLS.mushrooms, pick) })],
        [0.9 * open * patch, () => ({ x, z, tall: false, v, sway: 0.6, mode: 'own', cell: pickCell(CELLS.clover, pick) })],
        [0.9 * flowers * open * patch, () => ({ x, z, tall: false, v, sway: 1, mode: 'own', cell: pickCell(CELLS.wildflowers, pick) })],
        [0.4 * flowers * sun * (0.3 + c.moisture) * patch, () => ({ x, z, tall: true, v, sway: 1.2, mode: 'own', cell: pickCell(CELLS.tallFlowers, pick) })],
        [1.2 * c.exposure + 0.9 * near, () => ({ x, z, tall: false, v, sway: 0.8, mode: 'dry', cell: pickCell(CELLS.dry, pick) })],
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
    this.meshes.forEach((mesh, i) => {
      if (!mesh) return;
      const p = mesh.geometry.attributes.position as THREE.BufferAttribute, a = p.array as Float32Array;
      let changed = false;
      for (let v = 0; v < p.count; v += 4) { // four corners per tuft share its anchor point
        if (this.quads[i][v / 4]?.y !== undefined) continue; // on a rim rock, not the ground
        const x = a[v * 3], z = a[v * 3 + 2];
        if (x < area[0] || x > area[2] || z < area[1] || z > area[3]) continue;
        const y = this.world.groundAt(x, z) - 0.02;
        for (let k = 0; k < 4; k++) a[(v + k) * 3 + 1] = y;
        changed = true;
      }
      if (changed) p.needsUpdate = true;
    });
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
        // Vines are a fresher, lighter green than the turf, so they read against the grey rock below it.
        case 'vine': c.copy(g).lerp(LEAF, 0.45).multiplyScalar(tone * 1.08); break;
        case 'rice': c.copy(RICE[this.paddyPhase]).multiplyScalar(0.92 + m.v * 0.14); break; // the field's sheen
        default: c.copy(m.reed ? reed : g).multiplyScalar(tone);
      }
      for (let v = k * 4; v < k * 4 + 4; v++) { a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b; }
    });
    col.needsUpdate = true;
  }
}

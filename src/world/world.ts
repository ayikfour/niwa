import { TUNE } from '../tune';
import { hash3 } from '../render/shared';
import { CARVE, settle } from './hydro';
import { markTiles, tileRegions } from './regions';
import { BridgeKind, armHeight, bridgeProfiles, DECK_THICKNESS, deckBottom, bridgeKind, LANDING, LANDING_BLEND, bridgeLanding, deckCode, landingCoords, landingApproachReach, landingHeight, landingMouth, offsetTile } from './bridges';

/** Island size in tiles. Tile (x, z) covers world [x - HALF, x - HALF + 1] × [z - HALF, z - HALF + 1]. */
export const N = 48;
export const HALF = N / 2;
/** The starter scene was laid out on a 32-tile island; it sits centred, this many tiles in from the edge. */
export const STARTER_AT = (N - 32) / 2;
/** Height of one terrain step, in world units (= 12 art pixels). */
export const LH = 0.75;
export const MAX_LEVEL = 4;
/** Lowest level the ground can be dug to (still above the island's underside). */
export const MIN_LEVEL = -2;
/** How far the island's earth reaches below level 0. */
export const DEPTH = 4.5;
/** How far flat bare rock stands up out of the meadow. */
export const ROCK_RISE = 0.09;
/**
 * Hills: a smooth height offset sampled K times per tile edge on a (HN × HN) grid of tile corners and
 * sub-corners, added to each tile's plateau level. Plateau levels make cliffs; hills make slopes.
 */
export const K = 4, HN = N * K + 1;
/** How far hills may rise above / sink below a tile's plateau level (world units). */
export const HILL_MAX = 3, HILL_MIN = -1.5;
/**
 * Plateaus: tile levels turned into a soft, organic height field on a finer grid (K2 samples per tile edge).
 * Levels are looked up through a gentle noise warp (edges wander, corners round off), averaged over a small
 * disc and pushed through a steep S-curve: a steep face with a rounded grassy lip and a soft foot.
 * Under buildings the ground stays an exact, flat pad; under painted water the curve is near-sheer (waterfalls).
 */
export const K2 = 8, GN = N * K2 + 1;
/**
 * How far (tiles) the ground beside a building's pad eases to the pad's level: the land meets the pad's edge at
 * its height, so any step between them is a face on the land's side, and the island's rounded shoulder at the rim
 * fades out toward it.
 */
export const PAD_EASE = 0.5;
/** Half the width of the flat top a one-tile rise keeps (tiles): see World.keepNarrowTops. */
const NARROW_TOP = 0.22, NARROW_ROCK_TOP = 0.36;
/** Warp frequency (per tile) of plateau outlines; the amplitude, softening, face slope and roughness are in TUNE.terrain. */
const WARP_F = 0.75;

/** Smooth value noise in [0, 1) from integer hashes (deterministic: the land must rebuild identically). */
export function vnoise(x: number, y: number, salt: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(xi, yi, 0, salt), b = hash3(xi + 1, yi, 0, salt), c = hash3(xi, yi + 1, 0, salt), d = hash3(xi + 1, yi + 1, 0, salt);
  const u = s(xf), v = s(yf);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/** Gravel: raked white gravel (karesansui); Paddy: a rice field (tanada on a slope). Both painted by area, neither a path. */
export enum Surface { Grass = 0, Dirt = 1, Stone = 2, Water = 3, Gravel = 4, Paddy = 5, Rock = 6 }
/** Neighbour directions; a tile's `flow` is an index into this list (-1 = still water / none). */
/** World.canal bits: a canal runs here, it's stone-lined, it runs on toward +x, toward +z. */
export const CANAL = 1, CANAL_STONE = 2, CANAL_X = 4, CANAL_Z = 8;
export const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** World.plant: what the player planted on a meadow tile (0 nothing): tall grass, or flowers. */
export const PLANT_GRASS = 1, PLANT_FLOWER = 2;
/**
 * A tile's plants are four quarters (half a tile each way; quarter q = qx + 2·qz), each nothing, PLANT_GRASS or
 * PLANT_FLOWER, packed in its World.plant byte as 3 + Σ kind·3^q, so a drift is planted half a tile at a time.
 * 0 is nothing; 1 or 2 (a whole tile, as saved before the quarters) fill all four.
 */
export const plantIn = (v: number, q: number) => (v < 3 ? v : Math.floor((v - 3) / 3 ** q) % 3);
/** A tile's plants with one quarter set to `kind` (0 none). */
export function plantWith(v: number, q: number, kind: number) {
  let s = 0, any = false;
  for (let k = 0; k < 4; k++) { const c = k === q ? kind : plantIn(v, k); s += c * 3 ** k; any ||= c > 0; }
  return any ? 3 + s : 0;
}
/** Which quarter of its tile a point is in. */
export const quarterAt = (x: number, z: number) => ((x + HALF) % 1 >= 0.5 ? 1 : 0) + ((z + HALF) % 1 >= 0.5 ? 2 : 0);
export const dirIndex = (dx: number, dz: number) => DIRS.findIndex(([x, z]) => x === dx && z === dz);

/** Everything about the land itself (not the placed objects): what undo snapshots. */
/**
 * A flight of steps where a path crosses a level change. Along it, distances run from the edge of the drop
 * downhill (`sign`: along +x/+z or −x/−z, by `dx`/`dz`); across it, from the middle of its lanes.
 */
export interface StairFlight {
  dx: number; dz: number; sign: number; hi: number; lo: number;
  /** The upper tiles' row (x for an x-flight, else z) and its first and last lane. */
  row: number; l0: number; l1: number;
  /** Share of its lanes that are stone paths. */
  stone: number;
  /** The drop's edge (world, along), the lanes' middle (world, across) and half their width. */
  edge: number; across: number; half: number;
  /** How far it reaches back into the upper ground from the edge, and out onto the lower. */
  a: number; b: number;
  /** From the top: where each tread starts (from the edge), its depth, and its height. */
  treads: { f: number; len: number; y: number }[];
}
export interface Snap { h: Int8Array; land: Uint8Array; surf: Uint8Array; flow: Int8Array; bridge: Uint8Array; bridgeKind: Uint8Array; fence: Uint8Array; hint: Int8Array; hill: Float32Array; bund?: Uint8Array; canal?: Uint8Array; ground?: Uint8Array; plant?: Uint8Array }

/** A change of current smaller than this (in either component) isn't worth redrawing the water for. */
const FLOW_SAME = 0.03;

export class World {
  readonly h = new Int8Array(N * N);
  /** 1 where ground exists. Empty tiles expose the mist and can split the island. */
  readonly land = new Uint8Array(N * N).fill(1);
  readonly surf = new Uint8Array(N * N);
  /** Water flow direction per tile (index into DIRS), -1 for still water. Derived: see hydro.settle(). */
  readonly flow = new Int8Array(N * N).fill(-1);
  /** The drag direction water was painted in (index into DIRS, -1 none): breaks ties on flat ground. */
  readonly hint = new Int8Array(N * N).fill(-1);
  /** Bridge deck marker and a bit per connected side (another deck tile or a dry bank). */
  readonly bridge = new Uint8Array(N * N);
  /** Material per deck: 0 wood (including older saves), 1 stone slab. */
  readonly bridgeKind = new Uint8Array(N * N);
  /** 1 where a fence post stands; rails join posts on neighbouring tiles at the same level. */
  readonly fence = new Uint8Array(N * N);
  /**
   * Bunds (aze) the player raised inside rice fields, on tile edges: bit 1 the edge on a tile's +x side, bit 2 the
   * edge on its +z side. One divides a field in two where it runs between two paddy tiles on one level.
   */
  readonly bund = new Uint8Array(N * N);
  /**
   * Irrigation canals the player drew, per tile: CANAL where one runs, CANAL_STONE when it's stone-lined, and a bit
   * for each way it runs on, toward +x (CANAL_X) and toward +z (CANAL_Z): a canal joins only the tiles it was drawn
   * through, so two can run side by side.
   */
  readonly canal = new Uint8Array(N * N);
  /**
   * The ground under a path, gravel or a rice field (Surface.Grass or Surface.Rock): what's left when it's erased,
   * and (under a path or gravel) what the land around shows, a rock face at a ledge. On a tile of bare ground
   * (meadow, rock, water) the surface itself is the ground and this is unused.
   */
  readonly ground = new Uint8Array(N * N);
  /**
   * What the player planted on a tile of meadow, by quarters (see plantIn: PLANT_GRASS tall grass, PLANT_FLOWER flowers), drawn as a mass with a soft edge (world/plants).
   * A path, gravel, a field, water or rock laid over it clears it.
   */
  readonly plant = new Uint8Array(N * N);
  /** 1 under buildings (kept by Objects): the plateau stays an exact, flat pad there. Not part of the land's undo. */
  readonly pinned = new Uint8Array(N * N);
  /** Hill height offsets on the HN × HN sample grid (see K). */
  readonly hill = new Float32Array(HN * HN);
  // Plateau field (derived from levels and water by updatePlateau, never saved), GN × GN samples:
  /** Soft plateau height (world units, no hills). */
  readonly plat = new Float32Array(GN * GN);
  /** Top of the nearest cliff face above a sample (world units): where the rock texture starts. */
  readonly lip = new Float32Array(GN * GN);
  /** 1 = soft plateau, 0 = exact tile step (under buildings). */
  readonly soft = new Float32Array(GN * GN);
  /** The land surface at each sample, before any river bed is carved (plateau plus hills). */
  readonly G0 = new Float32Array(GN * GN);
  /** The ground surface at each sample (G0 minus the carved bed), for the ground mesh, normals and shading. */
  readonly G = new Float32Array(GN * GN);
  // Water (derived by hydro.settle from the land and the painted water, never saved):
  /** Per tile: 0 dry, 1 painted water, 2 a stream running on downhill from painted water. */
  readonly wet = new Uint8Array(N * N);
  /** Soft wet mask per sample (0..1; the shore lies around 0.4). */
  readonly wmask = new Float32Array(GN * GN);
  /** Water surface height per sample (NaN where there's no water). */
  readonly ws = new Float32Array(GN * GN).fill(NaN);
  /** Which way the water drains at each sample (strength = speed). */
  readonly wfx = new Float32Array(GN * GN);
  readonly wfz = new Float32Array(GN * GN);
  /** How deep the bed is carved at each sample. */
  readonly carve = new Float32Array(GN * GN);
  /**
   * How much each ground sample is rock (a Surface.Rock tile: its step up is a sheer stone face, a mesa, its top
   * bare stone) (0..1, derived by updatePlateau, never saved): on level ground the tiles'
   * share with a ragged edge; on a face, the higher tile's (a rock plateau's face is rock to its foot). The rock
   * follows the same wandering outline as the plateau, so the stone meets the lip.
   */
  readonly rockS = new Float32Array(GN * GN);
  /**
   * How near each ground sample is to rock (0..1, derived by updatePlateau, never saved): the share of rock in a
   * wider ring around it. Beside rock the soil is thin, so the turf there grows drier and sparser.
   */
  readonly rockNearS = new Float32Array(GN * GN);
  /** How far flat bare rock stands up out of the meadow at each sample (derived by updatePlateau, never saved). */
  readonly rockRiseS = new Float32Array(GN * GN);
  /** Sample block [x0, z0, x1, z1] (inclusive) the last settle wrote water into (everything outside is dry); null before the first. */
  waterBox: [number, number, number, number] | null = null;
  /** The water systems as the last settle left them, by fingerprint (see hydro.settle); null = work them all out. */
  settleCache: Map<string, number[]> | null = null;

  inBounds(x: number, z: number) { return x >= 0 && z >= 0 && x < N && z < N; }
  hasLand(x: number, z: number) { return this.inBounds(x, z) && this.land[this.idx(x, z)] === 1; }
  /** Smooth displacement shared by the ground, rock rim, and waterfall at a land/void boundary. */
  edgePoint(x: number, z: number): [number, number] {
    const u = x + HALF, v = z + HALF, E = TUNE.islandEdge;
    const ux = Math.floor(u), uz = Math.floor(v);
    // Only an island boundary can warp the mesh. Most vertices are in solid land,
    // even when a large area of water or an edited bridge needs rebuilding.
    if (ux >= 2 && uz >= 2 && ux < N - 2 && uz < N - 2) {
      let solid = true;
      for (let tz = uz - 2; tz <= uz + 2 && solid; tz++) for (let tx = ux - 2; tx <= ux + 2; tx++) {
        if (!this.land[this.idx(tx, tz)]) { solid = false; break; }
      }
      if (solid) return [x, z];
    }
    let dx = 0, dz = 0;
    const fade = (distance: number, reach: number) => {
      const t = Math.max(0, 1 - distance / reach);
      return t * t * (3 - 2 * t);
    };
    // A slow meander over several tiles breaks up long straight rims; the faster terms add the small wander.
    const wobble = (along: number, salt: number) =>
      E.outlineMeander * (vnoise(along * 0.16, salt, 93) - 0.5) * 2 +
      Math.min(0.12, E.outlineWander) * (vnoise(along * 0.54, salt, 91) - 0.5) * 2 +
      Math.min(0.02, E.outlineDetail) * (vnoise(along * 1.35, salt, 92) - 0.5) * 2;
    const vertical = (line: number, row: number) => this.hasLand(line - 1, row) !== this.hasLand(line, row);
    const horizontal = (col: number, line: number) => this.hasLand(col, line - 1) !== this.hasLand(col, line);
    const distanceToSegment = (along: number, start: number) => Math.max(start - along, 0, along - start - 1);
    // Carry outline motion inward across the fine mesh. Moving only its boundary vertices pinched the
    // next row of vertices into long, straight triangles even when the outline itself wandered.
    for (let line = ux - 1; line <= ux + 2; line++) {
      const across = fade(Math.abs(u - line), 1.4);
      if (!across) continue;
      let along = 0;
      for (let row = uz - 1; row <= uz + 1; row++) if (vertical(line, row)) along = Math.max(along, fade(distanceToSegment(v, row), 0.8));
      dx += wobble(z, 4) * across * along;
    }
    for (let line = uz - 1; line <= uz + 2; line++) {
      const across = fade(Math.abs(v - line), 1.4);
      if (!across) continue;
      let along = 0;
      for (let col = ux - 1; col <= ux + 1; col++) if (horizontal(col, line)) along = Math.max(along, fade(distanceToSegment(u, col), 0.8));
      dz += wobble(x, 8) * across * along;
    }
    // Round every exposed turn over a wide neighbourhood, including the vertices just inside the rim.
    // A single-tile move at the corner left a sharp spike between otherwise straight edge samples.
    for (let ix = ux - 1; ix <= ux + 2; ix++) for (let iz = uz - 1; iz <= uz + 2; iz++) {
      const weight = fade(Math.hypot(u - ix, v - iz), 1.4);
      if (!weight) continue;
      const nw = Number(this.hasLand(ix - 1, iz - 1)), ne = Number(this.hasLand(ix, iz - 1));
      const sw = Number(this.hasLand(ix - 1, iz)), se = Number(this.hasLand(ix, iz));
      const occupied = nw + ne + sw + se;
      if (occupied === 1 || occupied === 3) {
        dx += Math.min(0.18, E.cornerRound) * (ne + se - nw - sw) * weight;
        dz += Math.min(0.18, E.cornerRound) * (sw + se - nw - ne) * weight;
      }
    }
    // A bridge needs a real opening in the island outline. The ordinary corner rounding can
    // pull the bank's lip behind the deck's end (especially at an outer lane), leaving a sliver
    // of bridge over empty air. Ease that displacement away across each bridge mouth.
    let mouth = 0;
    for (let bz = uz - 2; bz <= uz + 1; bz++) for (let bx = ux - 2; bx <= ux + 1; bx++) {
      if (!this.inBounds(bx, bz)) continue;
      if (!deckCode(this, bx, bz)) continue;
      DIRS.forEach((_, d) => {
        if (!bridgeLanding(this, bx, bz, d)) return;
        const opening = landingMouth(this, bx, bz, d);
        const [along, across] = landingCoords(opening, x, z);
        const width = opening.widths[across < 0 ? 0 : 1];
        mouth = Math.max(mouth, fade(Math.max(0, Math.abs(along) - LANDING), 0.48) *
          fade(Math.max(0, Math.abs(across) - width - 1 / K2), 0.3));
      });
    }
    return [x + Math.max(-0.48, Math.min(0.48, dx)) * (1 - mouth),
      z + Math.max(-0.48, Math.min(0.48, dz)) * (1 - mouth)];
  }
  /** Distance from a point on a land tile to its nearest exposed island edge. */
  rimDistance(tx: number, tz: number, x: number, z: number) {
    if (!this.hasLand(tx, tz)) return Infinity;
    let distance = Infinity;
    for (let vz = tz - 1; vz <= tz + 1; vz++) for (let vx = tx - 1; vx <= tx + 1; vx++) {
      if (this.hasLand(vx, vz)) continue;
      const x0 = vx - HALF, z0 = vz - HALF;
      const dx = Math.max(x0 - x, 0, x - x0 - 1), dz = Math.max(z0 - z, 0, z - z0 - 1);
      distance = Math.min(distance, Math.hypot(dx, dz));
    }
    return distance;
  }
  /** The same rounded grass-shoulder drop used by the visible terrain mesh. */
  rimDrop(tx: number, tz: number, x: number, z: number) {
    if (this.isWater(tx, tz) || this.pinned[this.idx(tx, tz)]) return 0;
    const E = TUNE.islandEdge;
    if (E.shoulderWidth <= 0) return 0;
    const u = Math.max(0, 1 - this.rimDistance(tx, tz, x, z) / E.shoulderWidth);
    if (u <= 0) return 0;
    // the shoulder flattens out toward a building's pad (which has none), so the two meet at one height
    const pad = this.padDistance(tx, tz, x, z);
    if (pad <= 0) return 0;
    const broad = vnoise(x * 0.62, z * 0.62, 226) * 2 - 1;
    const detail = vnoise(x * 1.55, z * 1.55, 227) * 2 - 1;
    const fade = Math.min(1, pad / PAD_EASE);
    return Math.max(0, E.shoulderDrop + E.lipRelief * (broad * 0.78 + detail * 0.22)) * u * u * (2 - u) * fade * fade * (3 - 2 * fade);
  }
  /** Distance from a point on a tile to the nearest building pad on a neighbouring tile (PAD_EASE or more: none near). */
  padDistance(tx: number, tz: number, x: number, z: number) {
    let distance = PAD_EASE;
    for (let vz = tz - 1; vz <= tz + 1; vz++) for (let vx = tx - 1; vx <= tx + 1; vx++) {
      if (!this.hasLand(vx, vz) || !this.pinned[this.idx(vx, vz)]) continue;
      const x0 = vx - HALF, z0 = vz - HALF;
      distance = Math.min(distance, Math.hypot(Math.max(x0 - x, 0, x - x0 - 1), Math.max(z0 - z, 0, z - z0 - 1)));
    }
    return distance;
  }
  idx(x: number, z: number) { return z * N + x; }
  level(x: number, z: number) { return this.inBounds(x, z) ? this.h[this.idx(x, z)] : -99; }
  surface(x: number, z: number) { return this.surf[this.idx(x, z)] as Surface; }
  /** Water on the tile: painted, or a stream running on from it. */
  isWater(x: number, z: number) { return this.hasLand(x, z) && this.wet[this.idx(x, z)] > 0; }
  /** Water the player painted on the tile (what erase and the water brush work on). */
  /** Raked gravel (karesansui) on the tile. */
  /** Bare rock on the tile. */
  isRock(x: number, z: number) { return this.hasLand(x, z) && this.rockTile(this.idx(x, z)); }
  /**
   * Tile `t` shows rock: bare rock, or a path, gravel or water laid on it (water runs in a stone bed, over a rock
   * ledge as a sheer fall). A rice field is dug soil, whatever is under it.
   */
  rockTile(t: number) {
    const s = this.surf[t];
    return s === Surface.Rock || ((s === Surface.Dirt || s === Surface.Stone || s === Surface.Gravel || s === Surface.Water) && this.ground[t] === Surface.Rock);
  }
  /** The ground a tile goes back to when what's laid on it is taken away (meadow or rock). */
  baseOf(x: number, z: number): Surface.Grass | Surface.Rock { return this.ground[this.idx(x, z)] === Surface.Rock ? Surface.Rock : Surface.Grass; }
  /** How much a world point is rock (0..1): see rockS. */
  rockAt(wx: number, wz: number) { return this.field(this.rockS, wx, wz); }
  /** How near a world point is to rock (0..1): see rockNearS. */
  rockNearAt(wx: number, wz: number) { return this.field(this.rockNearS, wx, wz); }
  isGravel(x: number, z: number) { return this.hasLand(x, z) && this.surf[this.idx(x, z)] === Surface.Gravel; }
  /** A rice paddy on the tile. */
  isPaddy(x: number, z: number) { return this.hasLand(x, z) && this.surf[this.idx(x, z)] === Surface.Paddy; }
  isPainted(x: number, z: number) { return this.hasLand(x, z) && this.surf[this.idx(x, z)] === Surface.Water; }
  isPath(x: number, z: number) { if (!this.hasLand(x, z)) return false; const s = this.surf[this.idx(x, z)]; return s === Surface.Dirt || s === Surface.Stone; }
  flowOf(x: number, z: number) { return this.flow[this.idx(x, z)]; }
  /**
   * What a shore is like at a point near the water, as weights adding to 1: rocky where the bank is steep or bare
   * rock, muddy
   * (with reeds) along some stretches of calm water, sandy elsewhere. The ground's colour, the reeds, pebbles and
   * boulders all follow it, so a stretch of shore is one kind throughout.
   */
  bankKind(x: number, z: number) {
    // rocky: where the land beside the water stands a level or more above it (not just the short lip of a bank)
    const [tx, tz] = this.tileAt(x, z);
    let rise = 0;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const ax = tx + dx, az = tz + dz;
      if (!this.hasLand(ax, az)) continue;
      for (const [ex, ez] of DIRS) {
        const bx = ax + ex, bz = az + ez;
        if (!this.isWater(ax, az) && this.isWater(bx, bz)) rise = Math.max(rise, this.level(ax, az) - this.level(bx, bz));
      }
    }
    const steep = rise >= 1 ? Math.max(0, Math.min(1, (this.slopeAt(x, z) - 0.3) / 0.5)) : 0;
    const rock = Math.max(steep, Math.max(0, Math.min(1, (this.rockAt(x, z) - 0.3) / 0.4))); // (a bank of bare rock: no mud or sand)
    const flow = Math.hypot(this.field(this.wfx, x, z), this.field(this.wfz, x, z));
    const calm = 1 - Math.max(0, Math.min(1, (flow - 0.25) / 0.3));
    const stretch = Math.max(0, Math.min(1, (vnoise(x * 0.55, z * 0.55, 241) - 0.4) / 0.15));
    const mud = (1 - rock) * calm * stretch;
    return { rock, mud, sand: Math.max(0, 1 - rock - mud) };
  }
  /** Water on (x, z) drops over its side `d` into lower water inside the island (a fall within the island). */
  dropsInto(x: number, z: number, d: number) {
    const nx = x + DIRS[d][0], nz = z + DIRS[d][1];
    return this.isWater(x, z) && this.isWater(nx, nz) && this.level(nx, nz) < this.level(x, z);
  }
  /**
   * Tsutai-ochi: how many steps a fall within the island comes down in, sliding over a rock ledge between
   * each (0 = it drops in one go). A drop of two levels or more always steps; a one-level drop steps when
   * the run of tiles pouring over that edge is at least two wide, and its first tile picks it (about 2 in 5).
   */
  fallSteps(x: number, z: number, d: number) {
    if (!this.dropsInto(x, z, d)) return 0;
    const [dx, dz] = DIRS[d], drop = this.level(x, z) - this.level(x + dx, z + dz);
    if (drop >= 2) return Math.min(4, drop + 1);
    const ax = dz ? 1 : 0, az = dx ? 1 : 0, lv = this.level(x, z);
    const same = (qx: number, qz: number) => this.dropsInto(qx, qz, d) && this.level(qx, qz) === lv && this.level(qx + dx, qz + dz) === lv - 1;
    let sx = x, sz = z;
    while (same(sx - ax, sz - az)) { sx -= ax; sz -= az; }
    let len = 1;
    while (same(sx + ax * len, sz + az * len)) len++;
    const pick = (Math.imul(sx, 73856093) ^ Math.imul(sz, 19349663) ^ Math.imul(d + 1, 83492791)) >>> 0;
    return len >= 2 && (pick % 1000) / 1000 < 0.4 ? 2 : 0;
  }
  /** Water on (x, z) pours off the island over its side `d` (falls inside the island are part of the surface). */
  spills(x: number, z: number, d: number) {
    return this.isWater(x, z) && !this.hasLand(x + DIRS[d][0], z + DIRS[d][1]);
  }
  hasFence(x: number, z: number) { return this.inBounds(x, z) && this.fence[this.idx(x, z)] === 1; }
  /** The bund bit (and the tile holding it) for the edge between two side-by-side tiles; null if they aren't. */
  bundEdge(x: number, z: number, nx: number, nz: number): [number, number] | null {
    const dx = nx - x, dz = nz - z;
    if (Math.abs(dx) + Math.abs(dz) !== 1) return null;
    const [ox, oz] = dx < 0 || dz < 0 ? [nx, nz] : [x, z];
    return this.inBounds(ox, oz) ? [this.idx(ox, oz), dx ? 1 : 2] : null;
  }
  /** Does a bund stand between these two side-by-side tiles? */
  bundBetween(x: number, z: number, nx: number, nz: number) { const e = this.bundEdge(x, z, nx, nz); return !!e && (this.bund[e[0]] & e[1]) > 0; }
  /** Does an irrigation canal run on this tile? */
  isCanal(x: number, z: number) { return this.hasLand(x, z) && (this.canal[this.idx(x, z)] & CANAL) > 0; }
  /** The bit (and the tile holding it) joining a canal across the edge between two side-by-side tiles; null if they aren't. */
  canalEdge(x: number, z: number, nx: number, nz: number): [number, number] | null {
    const e = this.bundEdge(x, z, nx, nz);
    return e && [e[0], e[1] === 1 ? CANAL_X : CANAL_Z];
  }
  /** Does a canal run on from one tile to its neighbour (both canal, joined as drawn)? */
  canalJoined(x: number, z: number, nx: number, nz: number) {
    const e = this.canalEdge(x, z, nx, nz);
    return !!e && (this.canal[e[0]] & e[1]) > 0 && this.isCanal(x, z) && this.isCanal(nx, nz);
  }
  /** Plateau height of the tile (its level, without hills; the bank height for water tiles). */
  topY(x: number, z: number) { return this.level(x, z) * LH; }
  /** Hill offset at a world position (bilinear between samples). */
  hillAt(wx: number, wz: number) {
    const gx = Math.max(0, Math.min(HN - 1.0001, (wx + HALF) * K)), gz = Math.max(0, Math.min(HN - 1.0001, (wz + HALF) * K));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, H = this.hill, i = iz * HN + ix;
    return (H[i] * (1 - fx) + H[i + 1] * fx) * (1 - fz) + (H[i + HN] * (1 - fx) + H[i + HN + 1] * fx) * fz;
  }

  /** World position → tile coordinates. */
  tileAt(wx: number, wz: number) { return [Math.floor(wx + HALF), Math.floor(wz + HALF)] as const; }
  /** Ground height under a world position: plateau plus hills, less any carved river bed (from the ground samples). */
  heightAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.hasLand(x, z) ? this.field(this.G, wx, wz) : 0;
  }
  /**
   * The ground as the terrain mesh draws it: `heightAt` plus the rounded grass shoulder at an exposed
   * island edge. Near the rim the mesh vertices are displaced by `edgePoint`, so the position is first
   * mapped back to the ground sample it was drawn from. Grass, plants and fences stand on this height.
   */
  groundAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    if (!this.hasLand(x, z)) return 0;
    let [sx, sz] = this.unwarp(wx, wz), [tx, tz] = this.tileAt(sx, sz);
    if (!this.hasLand(tx, tz)) { [tx, tz] = [x, z]; sx = wx; sz = wz; }
    return this.field(this.G, sx, sz) - this.rimDrop(tx, tz, sx, sz);
  }
  /** Is this point inside the drawn island outline? A wandering rim can leave the edge of a land tile bare. */
  onDrawnLand(wx: number, wz: number) {
    return this.hasLand(...this.tileAt(...this.unwarp(wx, wz)));
  }
  /** The undisplaced ground sample drawn at a world position: `edgePoint` inverted with two fixed-point steps. */
  private unwarp(wx: number, wz: number): [number, number] {
    let sx = wx, sz = wz;
    for (let step = 0; step < 2; step++) {
      const [px, pz] = this.edgePoint(sx, sz);
      if (px === sx && pz === sz) break;
      sx = wx - (px - sx); sz = wz - (pz - sz);
    }
    return [sx, sz];
  }
  /** The land at a point before any bed is carved (bridge decks rest on it). */
  landAt(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.hasLand(x, z) ? this.landY(x, z, wx, wz) + this.hillAt(wx, wz) : 0;
  }
  /** Water surface at a point, or NaN where there's none (bilinear; any dry corner makes it dry). */
  waterAt(wx: number, wz: number) { return this.field(this.ws, wx, wz); }
  /** Which way the water runs at a point (its length the speed; 0 where it's still or dry). */
  flowAt(wx: number, wz: number): [number, number] { return [this.field(this.wfx, wx, wz), this.field(this.wfz, wx, wz)]; }
  /** The soft wet mask at a point (0 dry … 1 open water; the shore is around 0.4). */
  wetAt(wx: number, wz: number) { return this.field(this.wmask, wx, wz); }
  /** Steepness of the ground at a point: rise per unit (0 = flat; ~1.2 and up reads as a cliff face). */
  slopeAt(wx: number, wz: number) {
    const G = this.G, gx = Math.max(1, Math.min(GN - 2, Math.round((wx + HALF) * K2))), gz = Math.max(1, Math.min(GN - 2, Math.round((wz + HALF) * K2))), i = gz * GN + gx;
    return Math.hypot(G[i + 1] - G[i - 1], G[i + GN] - G[i - GN]) * K2 / 2;
  }
  /** Which way and how steeply the ground rises at a point: rise per unit along x and along z. */
  gradAt(wx: number, wz: number): [number, number] {
    const G = this.G, gx = Math.max(1, Math.min(GN - 2, Math.round((wx + HALF) * K2))), gz = Math.max(1, Math.min(GN - 2, Math.round((wz + HALF) * K2))), i = gz * GN + gx;
    return [(G[i + 1] - G[i - 1]) * K2 / 2, (G[i + GN] - G[i - GN]) * K2 / 2];
  }
  /** Plateau outline warp per sample (fixed: it depends only on position), filled on first use. */
  private static warpX: Float32Array | null = null;
  private static warpZ: Float32Array | null = null;
  private static warpAmp = NaN;
  private static warps() {
    const WARP = TUNE.terrain.edgeWander;
    if (!World.warpX || World.warpAmp !== WARP) {
      World.warpAmp = WARP;
      const X = new Float32Array(GN * GN), Z = new Float32Array(GN * GN);
      for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
        const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
        // two octaves: broad bays and headlands, plus a finer wobble so long edges never read as straight
        X[i] = x + WARP * ((vnoise(x * WARP_F, z * WARP_F, 71) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 74) * 2 - 1) * 0.35);
        Z[i] = z + WARP * ((vnoise(x * WARP_F, z * WARP_F, 72) * 2 - 1) * 0.75 + (vnoise(x * WARP_F * 2.7, z * WARP_F * 2.7, 75) * 2 - 1) * 0.35);
      }
      World.warpX = X; World.warpZ = Z;
    }
    return [World.warpX, World.warpZ!] as const;
  }
  /** Recompute the plateau field and ground samples over a block of tiles (default: the whole island). */
  updatePlateau(tx0 = 0, tz0 = 0, tx1 = N - 1, tz1 = N - 1) {
    // An absent tile borrows a nearby level so its surviving neighbours keep their cliff shape.
    const levels = this.h.slice();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (this.hasLand(tx, tz)) continue;
      let found = false;
      for (let radius = 1; radius <= 2 && !found; radius++) for (let dz = -radius; dz <= radius && !found; dz++) for (let dx = -radius; dx <= radius; dx++) {
        if (!this.hasLand(tx + dx, tz + dz)) continue;
        levels[this.idx(tx, tz)] = this.h[this.idx(tx + dx, tz + dz)]; found = true; break;
      }
      if (!found) levels[this.idx(tx, tz)] = 0;
    }
    const lv = (px: number, pz: number) => levels[Math.max(0, Math.min(N - 1, Math.floor(pz + HALF))) * N + Math.max(0, Math.min(N - 1, Math.floor(px + HALF)))];
    const rk = (px: number, pz: number) => { const t = Math.max(0, Math.min(N - 1, Math.floor(pz + HALF))) * N + Math.max(0, Math.min(N - 1, Math.floor(px + HALF))); return this.land[t] && this.rockTile(t) ? 1 : 0; };
    /**
     * The rock over the disc of points just read (`pts`, with their levels): its share among the points on the low
     * level and on the high one. A rock tile's edge with other ground wanders and breaks up (`ragged`).
     */
    const anyRock = this.surf.some((v, t) => this.land[t] > 0 && this.rockTile(t));
    const ragged = (v: number, x: number, z: number) => {
      if (v <= 0 || v >= 1) return v;
      // broad bays and points (a slow, warped noise), then a finer nibble
      const qx = x + 0.6 * (vnoise(x * 0.5, z * 0.5, 93) - 0.5), qz = z + 0.6 * (vnoise(x * 0.5, z * 0.5, 94) - 0.5);
      const n = 0.45 * vnoise(qx * 0.95, qz * 0.95, 95) + 0.33 * vnoise(x * 2.1, z * 2.1, 91) + 0.22 * vnoise(x * 5.3, z * 5.3, 92) - 0.5;
      const t = Math.min(1, Math.max(0, (v + n * 0.8 - 0.35) / 0.3));
      return t * t * (3 - 2 * t);
    };
    // where bare rock stands up (rock ground with nothing laid on it, clear of water and buildings)
    const rises = (px: number, pz: number) => {
      const tx = Math.max(0, Math.min(N - 1, Math.floor(px + HALF))), tz = Math.max(0, Math.min(N - 1, Math.floor(pz + HALF))), t = tz * N + tx;
      if (!this.land[t] || this.surf[t] !== Surface.Rock || this.pinned[t]) return 0;
      for (const [dx, dz] of DIRS) if (this.isWater(tx + dx, tz + dz)) return 0;
      return 1;
    };
    const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
    // a wider ring for how near rock is (thin soil beside it)
    const NEAR = [0.35, 0.7].flatMap((r) => Array.from({ length: 8 }, (_, k) => [Math.cos((k + r) * Math.PI / 4) * r, Math.sin((k + r) * Math.PI / 4) * r]));
    const [WX, WZ] = World.warps(), T = TUNE.terrain, R = T.edgeSoftness;
    const RING = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4) * R, Math.sin(k * Math.PI / 4) * R]);
    const gx0 = Math.max(0, (tx0 - 1) * K2), gx1 = Math.min(GN - 1, (tx1 + 2) * K2), gz0 = Math.max(0, (tz0 - 1) * K2), gz1 = Math.min(GN - 1, (tz1 + 2) * K2);
    for (let gz = gz0; gz <= gz1; gz++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx, wx = WX[i], wz = WZ[i];
        // warped level, averaged over a small disc
        let sum = lv(wx, wz), lo = sum, hi = sum;
        for (const [ox, oz] of RING) { const l = lv(wx + ox, wz + oz); sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l); }
        // rock in the disc: its share on level ground, and whether the high side of a face is rock
        let rockLo = 0, rockHi = 0, nLo = 0, nHi = 0;
        if (anyRock) for (const [ox, oz] of [[0, 0], ...RING]) {
          const l = lv(wx + ox, wz + oz), r = rk(wx + ox, wz + oz);
          if (l === lo) { rockLo += r; nLo++; }
          if (l === hi) { rockHi += r; nHi++; }
        }
        rockLo = nLo ? rockLo / nLo : 0; rockHi = nHi ? rockHi / nHi : 0;
        // (across a step, the other level counts as this point's own ground: a mesa's top is rock to its lip, and
        // the meadow at its foot isn't thinned by the rock above)
        let near = 0, rise = 0;
        if (anyRock) {
          const l0 = lv(wx, wz), r0 = rk(wx, wz), q0 = rises(wx, wz);
          for (const [ox, oz] of NEAR) {
            const same = lv(wx + ox, wz + oz) === l0;
            near += same ? rk(wx + ox, wz + oz) : r0;
            rise += same ? rises(wx + ox, wz + oz) : q0;
          }
          near /= NEAR.length; rise /= NEAR.length;
        }
        this.rockNearS[i] = near;
        // bare rock stands a little up out of the turf, rounding down to it at its edge (and to a path, water or a
        // building cut into it)
        this.rockRiseS[i] = hi === lo ? ROCK_RISE * smooth((rise - 0.5) / 0.3) : 0;
        if (hi === lo) { this.plat[i] = lo * LH; this.lip[i] = lo * LH; this.rockS[i] = ragged(rockLo, x, z); continue; }
        const sheer = rockHi > 0.5 && !this.underWater(gx, gz);
        // Spread multi-level rises over a broader shoulder, instead of stretching one narrow face vertically
        // (not a rock face: it stands sheer however tall).
        if (hi - lo > 1 && !this.underWater(gx, gz) && !sheer) {
          const wide = R * Math.min(1.8, 1 + 0.22 * (hi - lo - 1));
          sum = lv(wx, wz); lo = sum; hi = sum;
          for (let k = 0; k < 8; k++) {
            const a = k * Math.PI / 4, l = lv(wx + Math.cos(a) * wide, wz + Math.sin(a) * wide);
            sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l);
          }
        }
        // a steep S-curve: rounded lip and soft foot on land; under painted water nearly a sheer drop, so a
        // river holds its level to the brink and falls (the brink still follows the same wandering outline)
        // (a rock face: nearly sheer, like water's brink, with only a little lip and foot)
        const t = (sum / 9 - lo) / (hi - lo), half = this.underWater(gx, gz) ? Math.min(0.07, T.faceSlope) : sheer ? Math.min(0.11, T.faceSlope)
          : Math.min(0.42, T.faceSlope + 0.06 * (hi - lo - 1));
        const u = Math.min(1, Math.max(0, (t - 0.5 + half) / (2 * half))), c = u * u * (3 - 2 * u);
        // a rock face is rock to its foot (and a little apron of stone past it); rock below a meadow step starts at the foot
        this.rockS[i] = ragged(rockHi > rockLo ? rockHi : rockLo + (rockHi - rockLo) * Math.min(1, c / 0.2), x, z);
        const bump = T.faceRoughness * (vnoise(x * 5, z * 5, 73) * 2 - 1) * 4 * c * (1 - c) * Math.min(1.5, hi - lo);
        this.plat[i] = (lo + (hi - lo) * c) * LH + bump;
        this.lip[i] = hi * LH;
      }
    this.keepNarrowTops(levels, gx0, gz0, gx1, gz1);
    this.easeToPads(gx0, gz0, gx1, gz1);
    this.applyRamps(gx0, gz0, gx1, gz1);
    this.applyBridgeLandings(gx0, gz0, gx1, gz1);
    this.updateGround(gx0, gz0, gx1, gz1);
  }

  /**
   * A rise (or a dip) one tile across keeps a flat top (floor) over the middle of its tile. The soft plateau reads
   * levels through a warp and over a disc wider than half a tile, so a one-tile column never reached its level:
   * it thinned to a needle (and a one-tile ditch to a V). Along each way it's narrow (both neighbours lower, or
   * both higher), the middle of the tile holds its level, a rounded square on a lone column, a band along a ridge;
   * its faces fall over the rest of the tile. Water keeps its own shape (a one-tile stream is a carved bed).
   */
  private keepNarrowTops(levels: Int8Array, gx0: number, gz0: number, gx1: number, gz1: number) {
    const lvl = (tx: number, tz: number) => levels[Math.max(0, Math.min(N - 1, tz)) * N + Math.max(0, Math.min(N - 1, tx))];
    const narrow = (tx: number, tz: number, dx: number, dz: number) => {
      const l = lvl(tx, tz), a = lvl(tx - dx, tz - dz), b = lvl(tx + dx, tz + dz);
      return (a < l && b < l) || (a > l && b > l);
    };
    for (let tz = Math.max(0, Math.floor(gz0 / K2)); tz <= Math.min(N - 1, Math.floor(gz1 / K2)); tz++)
      for (let tx = Math.max(0, Math.floor(gx0 / K2)); tx <= Math.min(N - 1, Math.floor(gx1 / K2)); tx++) {
        if (!this.hasLand(tx, tz) || this.isWater(tx, tz) || this.isPainted(tx, tz)) continue;
        const nx = narrow(tx, tz, 1, 0), nz = narrow(tx, tz, 0, 1);
        if (!nx && !nz) continue;
        // (bare rock stands sheer: its top keeps more of the tile)
        const y = lvl(tx, tz) * LH, cx = tx + 0.5, cz = tz + 0.5, top = this.rockTile(this.idx(tx, tz)) ? NARROW_ROCK_TOP : NARROW_TOP;
        for (let gz = Math.max(gz0, tz * K2 + 1); gz <= Math.min(gz1, tz * K2 + K2 - 1); gz++)
          for (let gx = Math.max(gx0, tx * K2 + 1); gx <= Math.min(gx1, tx * K2 + K2 - 1); gx++) {
            const i = gz * GN + gx, dx = nx ? Math.abs(gx / K2 - cx) : 0, dz = nz ? Math.abs(gz / K2 - cz) : 0;
            // a rounded square: flat to `top` from the middle, falling away to the tile's edge
            const d = Math.sqrt(Math.sqrt(dx ** 4 + dz ** 4)), t = Math.min(1, Math.max(0, (d - top) / (0.5 - top)));
            const keep = 1 - t * t * (3 - 2 * t);
            if (keep <= 0) continue;
            this.plat[i] += (y - this.plat[i]) * keep;
            if (y > this.lip[i]) this.lip[i] = y;
          }
      }
  }
  /**
   * Dry ground that can ease to a building's pad: land that isn't a pad itself, water or a rice field (those keep
   * their exact level to the pad's edge, with a wall between).
   */
  private easesToPad(tx: number, tz: number) {
    return this.hasLand(tx, tz) && !this.pinned[this.idx(tx, tz)] && !this.isWater(tx, tz) && !this.isPainted(tx, tz) && !this.isPaddy(tx, tz);
  }
  /**
   * Buildings' pads: exact and flat (`soft` 0) inside, and the dry ground around meets each pad's edge at the pad's
   * level, easing to it over PAD_EASE (on the ground's side). The soft plateau knows nothing of pads: its faces
   * wander across tile edges, so without this the ground beside a pad stood at its own level only along the
   * pad's very edge (a thin fin of ground where it was higher, a trench where it was lower), with a wall between.
   * Where the ground can't ease (water, a field, pads of two levels meeting) both keep their exact levels and the
   * terrain's walls close the step.
   */
  private easeToPads(gx0: number, gz0: number, gx1: number, gz1: number) {
    const smooth = (v: number) => { const t = Math.min(1, Math.max(0, v)); return t * t * (3 - 2 * t); };
    const near: [number, number][] = [];
    for (let gz = gz0; gz <= gz1; gz++)
      for (let gx = gx0; gx <= gx1; gx++) {
        const i = gz * GN + gx, x = gx / K2 - HALF, z = gz / K2 - HALF;
        // the tiles this sample lies on (one inside a tile, two on an edge, four at a corner)
        let land = 0, pads = 0, level = 0, mixed = false, still = false;
        for (let tz = Math.ceil(gz / K2) - 1; tz <= Math.floor(gz / K2); tz++) for (let tx = Math.ceil(gx / K2) - 1; tx <= Math.floor(gx / K2); tx++) {
          if (!this.hasLand(tx, tz)) continue;
          land++;
          if (this.pinned[this.idx(tx, tz)]) { if (pads++ && this.level(tx, tz) !== level) mixed = true; level = this.level(tx, tz); }
          else if (!this.easesToPad(tx, tz)) still = true;
        }
        if (pads) {
          // on a pad (its inside, or its edge with another pad or the void): exact; on its edge with ground that
          // eases, soft at the pad's level (so both sides share the sample)
          this.soft[i] = pads === land || mixed || still ? 0 : 1;
          if (!mixed) this.plat[i] = level * LH;
          continue;
        }
        this.soft[i] = 1;
        if (still) continue;
        // pads within reach, the farthest eased first so the nearest has the last word
        near.length = 0;
        for (let tz = Math.floor(gz / K2) - 1; tz <= Math.ceil(gz / K2); tz++) for (let tx = Math.floor(gx / K2) - 1; tx <= Math.ceil(gx / K2); tx++) {
          if (!this.hasLand(tx, tz) || !this.pinned[this.idx(tx, tz)]) continue;
          const dx = Math.max(tx - HALF - x, 0, x - (tx + 1 - HALF)), dz = Math.max(tz - HALF - z, 0, z - (tz + 1 - HALF)), d = Math.hypot(dx, dz);
          if (d < PAD_EASE) near.push([d, this.level(tx, tz) * LH]);
        }
        if (!near.length) continue;
        near.sort((a, b) => b[0] - a[0]);
        for (const [d, y] of near) {
          this.plat[i] = y + (this.plat[i] - y) * smooth(d / PAD_EASE);
          // ground rising to a higher pad is a face up to the pad's edge (for the face texture)
          if (y > this.lip[i]) this.lip[i] = y;
        }
      }
  }

  /** Shape the same footprint the deck uses to rest on a dry bank. */
  private applyBridgeLandings(gx0: number, gz0: number, gx1: number, gz1: number) {
    const smooth = (t: number) => { const v = Math.max(0, Math.min(1, t)); return v * v * (3 - 2 * v); };
    const owner = (sample: number, bank: number) =>
      sample >= bank * K2 && sample <= (bank + 1) * K2 ? bank : Math.floor(sample / K2);
    let profiles: ReturnType<typeof bridgeProfiles> | undefined;
    const pads = new Map<number, { ground: number; weight: number; distance: number; shared: boolean }>();
    const pad = (tx: number, tz: number, d: number) => {
      if (!bridgeLanding(this, tx, tz, d)) return;
      const [bx, bz] = offsetTile([tx, tz], d);
      const mouth = landingMouth(this, tx, tz, d);
      const deck = landingHeight(this, tx, tz, d), stone = mouth.kind === BridgeKind.Stone;
      const bankLevel = this.level(bx, bz);
      for (let gz = Math.max(gz0, (bz - 1) * K2); gz <= Math.min(gz1, (bz + 2) * K2); gz++)
        for (let gx = Math.max(gx0, (bx - 1) * K2); gx <= Math.min(gx1, (bx + 2) * K2); gx++) {
          const x = gx / K2 - HALF, z = gz / K2 - HALF;
          const [along, across] = landingCoords(mouth, x, z);
          if (along < 0) continue;
          const reach = landingApproachReach(this, [tx, tz], d, across);
          const weight = (1 - smooth((along - reach) / LANDING_BLEND)) *
            (1 - smooth((Math.abs(across) - mouth.widths[across < 0 ? 0 : 1] - 1 / K2) / 0.32));
          if (!weight) continue;
          // Keep the shelf continuous at tile seams and only ease into
          // neighbouring banks of the same level.
          const ax = owner(gx, bx), az = owner(gz, bz);
          if (!this.hasLand(ax, az) || this.level(ax, az) !== bankLevel ||
              this.pinned[this.idx(ax, az)] || this.isWater(ax, az) || this.isPainted(ax, az)) continue;
          const index = gz * GN + gx;
          // Seat the bridge on a shallow shelf and bring the bank up to the
          // walking surface only where the planks end.
          const threshold = smooth((along - 1 / K2) / (LANDING - 1 / K2));
          const shelf = deckBottom(deck, bridgeKind(this, tx, tz)) + 0.01;
          // A stone threshold has a bevel and used to shrink short of this shelf. Keep the
          // turf below that bevel, then meet the approach after the exact end of the stone.
          const lip = stone ? 0.042 : 0.006;
          let target = shelf + threshold * (deck + DECK_THICKNESS / 2 - lip - shelf);
          if (reach > LANDING + 1e-5 && along > LANDING) {
            profiles ??= bridgeProfiles(this);
            const side = (d < 2 ? 2 : 0) + (across < 0 ? 1 : 0), [sx,sz] = DIRS[side];
            const px = x + sx * 0.5, pz = z + sz * 0.5, bank = this.tileAt(px,pz), axis = d & ~1;
            for (const shift of [0,-1,1]) {
              const tile: [number,number] = [bank[0]+DIRS[axis][0]*shift,bank[1]+DIRS[axis][1]*shift], p = profiles.get(this.idx(...tile));
              if (!p || bridgeKind(this,...tile) !== mouth.kind) continue;
              const u = (px-tile[0]+HALF-0.5)*DIRS[axis][0]+(pz-tile[1]+HALF-0.5)*DIRS[axis][1], arm = u < 0 ? axis ^ 1 : axis;
              if (Math.abs(u) > 0.5 && (!bridgeLanding(this,...tile,arm) || Math.abs(u) > 0.5+LANDING)) continue;
              const height = armHeight(p,arm,Math.abs(u)) + DECK_THICKNESS/2 - lip;
              const blend = Math.max(0,Math.min(1,reach-LANDING));
              target += (height-target)*blend;
              break;
            }
          }
          const ground = target - this.hillAt(x, z) + this.rimDrop(ax, az, x, z) + this.carve[index];
          const old = pads.get(index), distance = Math.abs(along - LANDING), shared = reach > LANDING + 1e-5 && along > LANDING;
          // A buried seat from the other lane must not pull this shared walking corner down.
          const sharedCorner = old && (shared || old.shared) && Math.abs(weight-old.weight) < 0.05;
          if (!old || (sharedCorner ? ground > old.ground : weight > old.weight || weight === old.weight && distance < old.distance)) {
            pads.set(index, { ground, weight, distance, shared });
          }
        }
    };
    for (let z = Math.max(0, Math.floor(gz0 / K2) - 2); z <= Math.min(N - 1, Math.ceil(gz1 / K2) + 1); z++)
      for (let x = Math.max(0, Math.floor(gx0 / K2) - 2); x <= Math.min(N - 1, Math.ceil(gx1 / K2) + 1); x++) {
        if (deckCode(this, x, z)) DIRS.forEach((_, d) => pad(x, z, d));
      }
    // Joined lanes share one approach. Their overlapping blend should have
    // the same strength as the rest of the ramp.
    for (const [index, { ground, weight }] of pads) this.plat[index] += (ground - this.plat[index]) * weight;
  }
  /**
   * A sample inside painted water (every tile it touches is painted): the plateau step there is near-sheer, so
   * a river crossing a level change drops as a waterfall. Samples on a bank also touch dry land, so banks stay soft.
   */
  private underWater(gx: number, gz: number) {
    for (let tz = Math.ceil(gz / K2) - 1; tz <= Math.floor(gz / K2); tz++) for (let tx = Math.ceil(gx / K2) - 1; tx <= Math.floor(gx / K2); tx++)
      if (this.inBounds(tx, tz) && !this.isPainted(tx, tz)) return false;
    return true;
  }
  /** The stair flights as last laid out (see layFlights), for the step meshes and what keeps off them. */
  flights: StairFlight[] = [];
  /**
   * Lay out a flight of steps wherever a path crosses a one-level change (steps climb one level at a time; a taller
   * drop doesn't join): neighbouring lanes are one flight, as wide as all of them. Four steps, as comfortable a
   * pitch as there's room for: a flight spreads back along a path that runs straight on (up into the upper tile
   * behind, out onto the lower one beyond), but keeps clear of a turn or junction at its head or foot (the path
   * turns on a landing there) and leaves a landing on a tile it shares with the next flight (a taller climb is
   * flights with landings between). The ground takes the
   * treads' heights across the lanes' whole width (applyRamps); the step meshes are built on them.
   */
  layFlights(): StairFlight[] {
    const groups = new Map<string, { dx: number; dz: number; hi: number; lo: number; row: number; lanes: number[]; stone: Map<number, number> }>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!this.isPath(tx, tz)) continue;
      for (const [dx, dz] of DIRS) {
        const nx = tx + dx, nz = tz + dz;
        if (!this.isPath(nx, nz) || this.level(nx, nz) !== this.level(tx, tz) - 1) continue;
        const hi = this.level(tx, tz), lo = this.level(nx, nz), row = dx ? tx : tz, key = `${dx}:${dz}:${row}:${hi}`;
        const g = groups.get(key) ?? groups.set(key, { dx, dz, hi, lo, row, lanes: [], stone: new Map() }).get(key)!;
        g.lanes.push(dx ? tz : tx);
        g.stone.set(dx ? tz : tx, +(this.surface(tx, tz) === Surface.Stone || this.surface(nx, nz) === Surface.Stone));
      }
    }
    const out: StairFlight[] = [];
    for (const g of groups.values()) {
      g.lanes.sort((a, b) => a - b);
      for (let s = 0; s < g.lanes.length;) {
        let e = s;
        while (e + 1 < g.lanes.length && g.lanes[e + 1] === g.lanes[e] + 1) e++;
        const lanes = g.lanes.slice(s, e + 1);
        out.push(this.layFlight(g.dx, g.dz, g.hi, g.lo, g.row, g.lanes[s], g.lanes[e], lanes.reduce((t, l) => t + g.stone.get(l)!, 0) / lanes.length));
        s = e + 1;
      }
    }
    return out;
  }
  /** A flight layout's fingerprint (two layouts with the same one shape the ground the same). */
  static flightKey(list: readonly StairFlight[]) {
    return list.map((s) => `${s.dx},${s.dz},${s.row},${s.l0},${s.l1},${s.hi},${s.lo},${s.a.toFixed(4)},${s.b.toFixed(4)},${s.stone}`).sort().join(';');
  }
  private layFlight(dx: number, dz: number, hi: number, lo: number, row: number, l0: number, l1: number, stone: number): StairFlight {
    const sign = dx + dz, tile = (along: number, lane: number) => (dx ? [along, lane] : [lane, along]) as [number, number];
    // how far the flight may reach into an end tile (and past it), going away from the edge along (ox, oz):
    // what it would like, and the most it may take
    const room = (along: number, lv: number, away: number): [number, number] => {
      const ox = dx ? away : 0, oz = dz ? away : 0, px = dz ? 1 : 0, pz = dx ? 1 : 0;
      const same = (x: number, z: number) => this.isPath(x, z) && this.level(x, z) === lv;
      let pref = Infinity, max = Infinity;
      for (let lane = l0; lane <= l1; lane++) {
        const [x, z] = tile(along, lane);
        const sideways = (x: number, z: number, own: boolean) => [-1, 1].some((k) => {
          const sx = x + px * k, sz = z + pz * k, l = dx ? sz : sx;
          return same(sx, sz) && !(own && l >= l0 && l <= l1);
        });
        // another level change at this tile (it's the foot of one flight and the head of the next)
        const shared = DIRS.some(([ex, ez]) => !(ex === -ox && ez === -oz) && this.ramp(x, z, x + ex, z + ez));
        let p: number, m: number;
        if (sideways(x, z, true)) { p = 0.15; m = 0.3; } // the path turns (or branches) here: it does so on a landing
        else if (shared) { p = 0.35; m = 0.35; } // keep a landing between the two flights
        else if (!same(x + ox, z + oz)) { p = 0.45; m = 0.5; } // a dead end, or the path leaves no other way
        else {
          // straight on: into the next tile, up to its middle, or all of it when the path runs straight on past it
          const bx = x + ox, bz = z + oz, plain = !sideways(bx, bz, false) && !DIRS.some(([ex, ez]) => this.ramp(bx, bz, bx + ex, bz + ez));
          p = 0.5; m = plain ? 1 : 0.6;
        }
        pref = Math.min(pref, p); max = Math.min(max, m);
      }
      return [pref, max];
    };
    const up = room(row, hi, -sign), down = room(row + sign, lo, sign);
    // the comfortable flight: four 0.3-tile treads to the level (about 32°); squeezed, the same steps, steeper
    const ideal = 1.2;
    let a = Math.min(up[0], ideal / 2), b = Math.min(down[0], ideal - a);
    a = Math.min(up[0], ideal - b);
    const rest = ideal - a - b, spareA = up[1] - a, spareB = down[1] - b;
    if (rest > 0) {
      const more = Math.min(rest, spareA + spareB), ta = Math.min(spareA, Math.max(more / 2, more - spareB));
      a += ta; b += more - ta;
    }
    const treads: StairFlight['treads'] = [], T = (a + b) / 4;
    for (let i = 0; i < 4; i++) treads.push({ f: -a + i * T, len: T, y: (hi - i / 4) * LH });
    return {
      dx, dz, hi, lo, l0, l1, row, sign, stone,
      edge: row + 0.5 - HALF + sign * 0.5, across: (l0 + l1 + 1) / 2 - HALF, half: (l1 - l0 + 1) / 2, a, b, treads,
    };
  }
  /** Does a point lie on a flight of steps (grass keeps off them)? */
  onStairs(wx: number, wz: number, margin = 0.05) {
    for (const s of this.flights) {
      const f = ((s.dx ? wx : wz) - s.edge) * s.sign, c = Math.abs((s.dx ? wz : wx) - s.across);
      if (f >= -s.a - margin && f <= s.b + margin && c <= s.half) return true;
    }
    return false;
  }
  /** The ground under each flight takes its treads' heights (across its lanes' whole width, shared edges and all). */
  private applyRamps(gx0: number, gz0: number, gx1: number, gz1: number) {
    this.flights = this.layFlights();
    // a tile can top several flights (a ridge with paths down both sides): each point takes the lowest
    const ramp = new Map<number, number>();
    for (const s of this.flights) {
      const p0 = s.edge - (s.sign > 0 ? s.a : s.b), p1 = s.edge + (s.sign > 0 ? s.b : s.a);
      const c0 = s.across - s.half + 0.02, c1 = s.across + s.half - 0.02;
      const [x0, x1, z0, z1] = s.dx ? [p0, p1, c0, c1] : [c0, c1, p0, p1];
      for (let gz = Math.max(gz0, Math.ceil((z0 + HALF) * K2 - 1e-6)); gz <= Math.min(gz1, Math.floor((z1 + HALF) * K2 + 1e-6)); gz++)
        for (let gx = Math.max(gx0, Math.ceil((x0 + HALF) * K2 - 1e-6)); gx <= Math.min(gx1, Math.floor((x1 + HALF) * K2 + 1e-6)); gx++) {
          const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx, f = ((s.dx ? x : z) - s.edge) * s.sign;
          let y = s.lo * LH;
          if (f < s.b - 1e-6) for (const t of s.treads) { if (f >= t.f - 1e-6) y = t.y; else break; }
          const was = ramp.get(i);
          if (was === undefined || y < was) ramp.set(i, y);
          this.lip[i] = Math.max(this.lip[i], s.hi * LH);
        }
    }
    for (const [i, y] of ramp) { this.plat[i] = y; this.soft[i] = 1; }
  }
  /** A path tile with a path on a lower neighbouring tile (the head of a flight of steps). */
  rampTile(tx: number, tz: number) {
    if (!this.isPath(tx, tz)) return false;
    return DIRS.some(([dx, dz]) => this.isPath(tx + dx, tz + dz) && this.level(tx + dx, tz + dz) === this.level(tx, tz) - 1);
  }
  /**
   * Do two neighbouring path tiles join across a level change? Steps climb one level at a time: across a taller
   * drop the path doesn't join (each side ends at the cliff).
   */
  ramp(ax: number, az: number, bx: number, bz: number) {
    return this.isPath(ax, az) && this.isPath(bx, bz) && Math.abs(this.level(ax, az) - this.level(bx, bz)) === 1;
  }
  /** Refresh the ground samples G0 and G over a block of samples (after hills, plateaus or water changed). */
  updateGround(gx0 = 0, gz0 = 0, gx1 = GN - 1, gz1 = GN - 1) {
    for (let gz = Math.max(0, gz0); gz <= Math.min(GN - 1, gz1); gz++) for (let gx = Math.max(0, gx0); gx <= Math.min(GN - 1, gx1); gx++) {
      const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
      // a sample on a tile edge takes the higher of the tiles it touches: at an exact step (a waterfall, a
      // building's pad) the brink belongs to the upper side, so water holds its level right to the edge
      let top = -Infinity;
      for (let tz = Math.max(0, Math.ceil(gz / K2) - 1); tz <= Math.min(N - 1, Math.floor(gz / K2)); tz++)
        for (let tx = Math.max(0, Math.ceil(gx / K2) - 1); tx <= Math.min(N - 1, Math.floor(gx / K2)); tx++) if (this.hasLand(tx, tz)) top = Math.max(top, this.landY(tx, tz, x, z));
      if (top === -Infinity) top = 0;
      this.G0[i] = top + this.hillAt(x, z) + this.rockRiseS[i];
      this.G[i] = this.G0[i] - this.carve[i];
    }
  }
  /** Bilinear lookup in a GN × GN field. */
  field(f: Float32Array, wx: number, wz: number) {
    const gx = Math.max(0, Math.min(GN - 1.0001, (wx + HALF) * K2)), gz = Math.max(0, Math.min(GN - 1.0001, (wz + HALF) * K2));
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz, i = iz * GN + ix;
    return (f[i] * (1 - fx) + f[i + 1] * fx) * (1 - fz) + (f[i + GN] * (1 - fx) + f[i + GN + 1] * fx) * fz;
  }
  /** Plateau height of tile (tx, tz) at a point: the soft field, or its exact level under a building. */
  landY(tx: number, tz: number, wx: number, wz: number) {
    const s = this.field(this.soft, wx, wz), exact = this.topY(tx, tz);
    return s <= 0 ? exact : exact + (this.field(this.plat, wx, wz) - exact) * s;
  }
  /** Top of the cliff face above a point (for the rock texture). */
  lipAt(wx: number, wz: number) { return this.field(this.lip, wx, wz); }
  /** Ground surface of tile (tx, tz) at a point: plateau plus hills, less the carved bed. */
  tileSurface(tx: number, tz: number, wx: number, wz: number) {
    return this.landY(tx, tz, wx, wz) + this.hillAt(wx, wz) - this.field(this.carve, wx, wz);
  }
  /** Height the player sees at an exposed grassy edge, after its rounded shoulder. */
  visibleSurface(tx: number, tz: number, wx: number, wz: number) {
    return this.tileSurface(tx, tz, wx, wz) - this.rimDrop(tx, tz, wx, wz);
  }
  /** Height of a ground mesh sample. Ground overlays must use the same samples and outline. */
  groundVertexY(tx: number, tz: number, i: number, j: number, x: number, z: number) {
    const sx = tx - HALF + i / K2, sz = tz - HALF + j / K2;
    const si = (tz * K2 + j) * GN + tx * K2 + i;
    const border = i === 0 || j === 0 || i === K2 || j === K2;
    const moved = Math.abs(x - sx) + Math.abs(z - sz) > 1e-5;
    // A tile's own surface can part from the shared ground sample at an exact pad.
    if (border && (this.soft[si] < 1 || moved)) return this.visibleSurface(tx, tz, sx, sz);
    return this.G[si] - this.rimDrop(tx, tz, sx, sz);
  }
  /** The visible ground surface at a world position; -Infinity off the island. */
  surfaceY(wx: number, wz: number) {
    const [x, z] = this.tileAt(wx, wz);
    return this.hasLand(x, z) ? this.tileSurface(x, z, wx, wz) : -Infinity;
  }
  /**
   * Where a ray first meets the ground: march along it through the band the land can occupy, then bisect
   * the step where it dipped below the surface (cliff faces included). Far cheaper than intersecting the
   * terrain mesh's triangles. Returns null if it misses the island.
   *
   * `sink`: the ray goes on through the first ground it meets (a rise's top or face) and meets the ground behind
   * it where it comes out, the ground the rise hides; if it never comes out, the ground it first met.
   */
  rayHit(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, sink = false) {
    if (dy >= -1e-4) return null;
    const top = MAX_LEVEL * LH + HILL_MAX + 0.01, bottom = MIN_LEVEL * LH - CARVE + HILL_MIN - 0.01;
    const t0 = (top - oy) / dy, t1 = (bottom - oy) / dy, step = 0.04;
    const below = (t: number) => oy + dy * t <= this.surfaceY(ox + dx * t, oz + dz * t);
    let prev = t0, first: readonly [number, number, number] | null = null, inside = false;
    for (let t = t0; t <= t1; t += step) {
      const under = below(t);
      if (inside) { if (!under) inside = false; prev = t; continue; }
      if (under) {
        let a = prev, b = t;
        for (let i = 0; i < 10; i++) { const m = (a + b) / 2; if (below(m)) b = m; else a = m; }
        const hit = [ox + dx * b, oy + dy * b, oz + dz * b] as const;
        if (!sink || first) return hit;
        first = hit; inside = true;
      }
      prev = t;
    }
    return first;
  }
  /** True where a tile has hills on it (any corner or sub-corner off its plateau). */
  hilly(x: number, z: number) { const [lo, hi] = this.hillRange(x, z, x, z); return Math.max(-lo, hi) > 0.04; }
  /** Highest and lowest hill offset over a rectangle of tiles (inclusive tile corners). */
  hillRange(x0: number, z0: number, x1: number, z1: number) {
    let lo = Infinity, hi = -Infinity;
    for (let gz = Math.max(0, z0 * K); gz <= Math.min(HN - 1, (z1 + 1) * K); gz++)
      for (let gx = Math.max(0, x0 * K); gx <= Math.min(HN - 1, (x1 + 1) * K); gx++) { const v = this.hill[gz * HN + gx]; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [lo, hi] as const;
  }

  snapshot(): Snap {
    return { h: this.h.slice(), land: this.land.slice(), surf: this.surf.slice(), flow: this.flow.slice(), bridge: this.bridge.slice(), bridgeKind: this.bridgeKind.slice(), fence: this.fence.slice(), hint: this.hint.slice(), hill: this.hill.slice(), bund: this.bund.slice(), canal: this.canal.slice(), ground: this.ground.slice(), plant: this.plant.slice() };
  }
  restore(s: Snap) {
    this.h.set(s.h); this.land.set(s.land); this.surf.set(s.surf); this.flow.set(s.flow);
    this.bridge.set(s.bridge); this.bridgeKind.set(s.bridgeKind ?? new Uint8Array(N * N)); this.fence.set(s.fence); this.hint.set(s.hint);
    if (s.hill) this.hill.set(s.hill); else this.hill.fill(0);
    if (s.bund) this.bund.set(s.bund); else this.bund.fill(0);
    if (s.canal) this.canal.set(s.canal); else this.canal.fill(0);
    if (s.ground) this.ground.set(s.ground); else this.ground.fill(0);
    if (s.plant) this.plant.set(s.plant); else this.plant.fill(0);
  }

  /** Copy the current terrain and water for a bridge draft. Its banks can then
   * be reshaped locally while the editor and its picking surfaces stay live. */
  copyBridgeTerrain(source: World) {
    for (const field of ['h', 'land', 'surf', 'ground', 'plant', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal', 'pinned', 'hint', 'flow', 'hill', 'plat', 'lip',
      'soft', 'G0', 'G', 'wet', 'wmask', 'ws', 'wfx', 'wfz', 'carve', 'rockS', 'rockNearS', 'rockRiseS'] as const) this[field].set(source[field]);
    this.waterBox = source.waterBox ? [...source.waterBox] : null;
    this.settleCache = null; // its water arrays are now another world's: work all of it out next time
    this.followed = false;
  }

  /** This scratch world's ground and water have been worked out from another's land (see follow). */
  private followed = false;
  /**
   * Bring a scratch world to another's land and work out its ground and water from it, as a copy followed by
   * updatePlateau, resettle and updatePlateau again would. After the first time, only around what changed since the
   * last call: an erase stroke checks the bridges for every tile it takes, and the whole island each time took a
   * tenth of a second a tile. (The same margins the game's own refresh after an edit uses, a little wider.)
   */
  follow(source: World) {
    if (!this.followed) {
      this.copyBridgeTerrain(source); this.updatePlateau(); this.resettle(); this.updatePlateau();
      this.followed = true;
      return;
    }
    const changed = new Uint8Array(N * N);
    let any = false;
    for (const field of ['h', 'land', 'surf', 'ground', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal', 'pinned', 'hint'] as const) {
      const mine = this[field], theirs = source[field];
      for (let t = 0; t < N * N; t++) if (mine[t] !== theirs[t]) { mine[t] = theirs[t]; changed[t] = 1; any = true; }
    }
    for (let i = 0; i < HN * HN; i++) if (this.hill[i] !== source.hill[i]) {
      this.hill[i] = source.hill[i]; any = true;
      const gx = i % HN, gz = (i / HN) | 0;
      markTiles(changed, [Math.max(0, Math.ceil(gx / K) - 1), Math.max(0, Math.ceil(gz / K) - 1), Math.min(N - 1, Math.floor(gx / K)), Math.min(N - 1, Math.floor(gz / K))]);
    }
    if (!any) return;
    // a flight of steps is laid out from the tiles about its head and foot: if one moved, its ground reaches further
    const moved = World.flightKey(this.layFlights()) !== World.flightKey(this.flights);
    const ground = new Uint8Array(N * N);
    for (const area of tileRegions(changed)) markTiles(ground, area, moved ? 4 : 2);
    for (const area of tileRegions(ground)) this.updatePlateau(...area);
    this.resettle();
    // then the bridges' landings, which sit on the banks the water carves, are shaped again (as the second pass over
    // the whole island did)
    const near = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) if (this.bridge[t]) markTiles(near, [t % N, (t / N) | 0, t % N, (t / N) | 0], 3);
    for (const area of tileRegions(near)) this.updatePlateau(...area);
  }

  /**
   * Settle the land after any change to levels, paths, buildings or painted water: rebuild the plateau field,
   * then work out the water from it (see hydro.settle) and carve its bed into the ground.
   * A bounded region is for scratch worlds whose entire visible terrain and water lie within that region.
   */
  solveWater(region?: readonly [number, number, number, number]) {
    this.carve.fill(0);
    this.settleCache = null; // the bed was just cleared: every water system must be worked out again
    if (region) this.updatePlateau(...region);
    else this.updatePlateau();
    settle(this);
    if (region) this.updateGround((region[0] - 1) * K2, (region[1] - 1) * K2, (region[2] + 2) * K2, (region[3] + 2) * K2);
    else this.updateGround();
  }
  /**
   * Re-settle the water after a local land change (the plateau field is already up to date): the ground is
   * refreshed only where the carved bed moved. Returns the block of tiles whose ground or water changed, or
   * null if the water came out the same.
   */
  private static prev = { carve: new Float32Array(GN * GN), wmask: new Float32Array(GN * GN), ws: new Float32Array(GN * GN), fx: new Float32Array(GN * GN), fz: new Float32Array(GN * GN), wet: new Uint8Array(N * N) };
  /** Tiles where the last resettle changed only the current (the surface must be redrawn, nothing else). */
  flowDirty: Uint8Array | null = null;
  resettle(): Uint8Array | null {
    const P = World.prev, oc = P.carve, om = P.wmask, os = P.ws, ow = P.wet;
    oc.set(this.carve); om.set(this.wmask); os.set(this.ws); ow.set(this.wet);
    P.fx.set(this.wfx); P.fz.set(this.wfz);
    const sb = settle(this); // only samples in this block can have changed
    const dirty = new Uint8Array(N * N), flowOnly = this.flowDirty = new Uint8Array(N * N);
    let x0 = GN, z0 = GN, x1 = -1, z1 = -1;
    if (sb) for (let gz = sb[1]; gz <= sb[3]; gz++) for (let gx = sb[0]; gx <= sb[2]; gx++) {
      const i = gz * GN + gx, a = os[i], b = this.ws[i];
      const still = oc[i] === this.carve[i] && om[i] === this.wmask[i] && (a === b || (a !== a && b !== b));
      if (still && Math.abs(P.fx[i] - this.wfx[i]) < FLOW_SAME && Math.abs(P.fz[i] - this.wfz[i]) < FLOW_SAME) continue; // too small a turn to see
      // only the current changed: the water surface is redrawn there, but the ground and what grows on it stay
      if (still) { markTiles(flowOnly, [Math.ceil(gx / K2) - 1, Math.ceil(gz / K2) - 1, Math.floor(gx / K2), Math.floor(gz / K2)]); continue; }
      markTiles(dirty, [Math.ceil(gx / K2) - 1, Math.ceil(gz / K2) - 1, Math.floor(gx / K2), Math.floor(gz / K2)]);
      x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); z0 = Math.min(z0, gz); z1 = Math.max(z1, gz);
    }
    for (let t = 0; t < N * N; t++) {
      if (ow[t] === this.wet[t]) continue;
      const tx = t % N, tz = (t / N) | 0;
      dirty[t] = 1;
      x0 = Math.min(x0, tx * K2); x1 = Math.max(x1, (tx + 1) * K2); z0 = Math.min(z0, tz * K2); z1 = Math.max(z1, (tz + 1) * K2);
    }
    if (x1 < 0) return flowOnly.some(Boolean) ? new Uint8Array(N * N) : null;
    this.updateGround(x0, z0, x1, z1);
    return dirty;
  }
  static same(a: Snap, b: Snap) {
    return (Object.keys(a) as (keyof Snap)[]).every((k) => { const x = a[k], y = b[k]; return !x || !y ? !x === !y : x.every((v, i) => v === y[i]); });
  }

  /** The starter landscape: a two-step hill at the back left and a low plateau at the back right. */
  static starter() {
    const w = new World();
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const wobble = (hash3(x, z, 0, 11) - 0.5) * 1.4, o = STARTER_AT;
      const dHill = Math.hypot(x - 6 - o, z - 6 - o) + wobble;
      const dPlat = Math.hypot((x - 25 - o) * 0.8, z - 5 - o) + wobble;
      let lv = 0;
      if (dHill < 4.2) lv = 2; else if (dHill < 7.6) lv = 1;
      if (dPlat < 4.6) lv = Math.max(lv, 1);
      w.h[w.idx(x, z)] = lv;
    }
    w.solveWater();
    return w;
  }
}

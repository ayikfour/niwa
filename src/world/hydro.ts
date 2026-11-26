import { linkBit } from './bridges';
import { TUNE } from '../tune';
import { DIRS, GN, HALF, K2, LH, N, Surface, vnoise, type World } from './world';

/**
 * Water, worked out from the land (never saved: it re-settles whenever the land or the painted water changes).
 *
 * 1. Wet tiles: the painted ones, plus derived streams. Where painted water has lower ground beside it (a
 *    hilltop, a pond at a plateau edge), it runs on downhill: a stream follows the steepest way down, tile by
 *    tile, until it joins other water, pours off the island, or settles in a dip.
 * 2. A soft wet mask over the fine grid: the wet tiles looked up through a gentle warp and softened, so the
 *    shore wanders instead of following tile edges.
 * 3. The surface, by priority flood from the dry land around the water: every point of a body sits at the
 *    lowest level its water could leave by, so dips fill into flat ponds, slopes carry streams down, and a
 *    steep stretch of surface (over a cliff) is a waterfall. Each point also learns which way it drains.
 * 4. A shallow bed carved into the ground under the water, fading out toward the shore.
 */

/** Water surface below the surrounding land, and how deep the bed is carved (world units). */
export const WATER_DROP = 0.12, CARVE = 0.42;
/** Extra depth carved toward the middle of wide water, and how far from the shore it reaches full (samples). */
const DEEP = 0.32, DEEP_REACH = 10;
/** Flow strength of water that drains away over flat ground, and of a closed channel following its painted direction. */
const DRAIN_FLOW = 0.6, HINT_FLOW = 0.5;
/** Shore distances are tracked this far (samples); water up to NARROW samples from its shore runs at full speed. */
const WIDE_REACH = 24, NARROW = 5;
/** How many times the shore distances spread through the water to find its width (each reaches a little further). */
const WIDTH_PASSES = 6;
/** How far water may rise between two samples and still count as the same stretch (see the outflow distance). */
const LEVEL_SLACK = 0.1;
/** How far in from the shore (samples) the current is still turned to run along the bank. */
const BANK_REACH = 4;
/** Longest derived stream (tiles); how much lower a neighbour must be for water to run on to it. */
const STREAM_MAX = 48, RUN_ON = 0.06;
/** Shore outline: warp amplitude / frequency (tiles) and softening radius. */
const WARP_F = 0.85; // amplitude and softening: TUNE.water

/** A levee above lower dry land: its flat top's least width, how much more it wanders to, and the width of its slope into the water (samples). */
const LEVEE = 0.6, LEVEE_WANDER = 1, LEVEE_SLOPE = 2;
const clamp01 =(v: number) => v < 0 ? 0 : v > 1 ? 1 : v;

/** A binary min-heap of sample indices keyed by level (typed arrays, no allocation per push). */
class Heap {
  private k = new Float64Array(1024); private v = new Int32Array(1024); size = 0;
  push(key: number, val: number) {
    if (this.size === this.v.length) {
      const k = new Float64Array(this.size * 2), v = new Int32Array(this.size * 2); k.set(this.k); v.set(this.v); this.k = k; this.v = v;
    }
    const k = this.k, v = this.v; let i = this.size++;
    while (i > 0) { const p = (i - 1) >> 1; if (k[p] <= key) break; k[i] = k[p]; v[i] = v[p]; i = p; }
    k[i] = key; v[i] = val;
  }
  /** Remove the smallest; its key and value are left in `key` / `val`. */
  key = 0; val = 0;
  pop() {
    const k = this.k, v = this.v; this.key = k[0]; this.val = v[0];
    const n = --this.size; if (!n) return;
    const lk = k[n], lv = v[n]; let i = 0;
    for (;;) {
      const l = 2 * i + 1, r = l + 1; let m = -1, mk = lk;
      if (l < n && k[l] < mk) { m = l; mk = k[l]; }
      if (r < n && k[r] < mk) { m = r; mk = k[r]; }
      if (m < 0) break;
      k[i] = k[m]; v[i] = v[m]; i = m;
    }
    k[i] = lk; v[i] = lv;
  }
}

/** Shore outline warp per sample (fixed), filled on first use. */
let warpX: Float32Array | null = null, warpZ: Float32Array | null = null, warpAmp = NaN;
function warps() {
  const WARP = TUNE.water.shoreWander;
  if (!warpX || warpAmp !== WARP) {
    warpAmp = WARP;
    warpX = new Float32Array(GN * GN); warpZ = new Float32Array(GN * GN);
    for (let gz = 0; gz < GN; gz++) for (let gx = 0; gx < GN; gx++) {
      const x = gx / K2 - HALF, z = gz / K2 - HALF, i = gz * GN + gx;
      warpX[i] = x + WARP * (vnoise(x * WARP_F, z * WARP_F, 81) * 2 - 1); warpZ[i] = z + WARP * (vnoise(x * WARP_F, z * WARP_F, 82) * 2 - 1);
    }
  }
  return [warpX, warpZ!] as const;
}

/** Lowest uncarved ground in a tile (from a 3 × 3 spread of its samples). */
function tileFloor(W: World, tx: number, tz: number) {
  let lo = Infinity;
  for (const j of [1, K2 / 2, K2 - 1]) for (const i of [1, K2 / 2, K2 - 1]) lo = Math.min(lo, W.G0[(tz * K2 + j) * GN + tx * K2 + i]);
  return lo;
}

/** Scratch buffers, reused by every settle (it runs on each edit near water; no garbage per call). Made on first use (world.ts imports this module). */
let scratch: ReturnType<typeof makeScratch> | null = null;
const makeScratch = () => ({
  floor: new Float32Array(N * N), body: new Int32Array(N * N), near: new Uint8Array(N * N), same: new Uint8Array(N * N), sys: new Int32Array(N * N), work: new Uint8Array(N * N), clearT: new Uint8Array(N * N),
  lvl: new Float32Array(GN * GN), parent: new Int32Array(GN * GN), root: new Float32Array(GN * GN), dist: new Uint8Array(GN * GN), wid: new Uint8Array(GN * GN), wtmp: new Uint8Array(GN * GN), cores: new Int32Array(GN * GN), far: new Float32Array(GN * GN), fx2: new Float32Array(GN * GN), fz2: new Float32Array(GN * GN),
  qa: new Int32Array(GN * GN), qb: new Int32Array(GN * GN), box: new Int32Array(GN * GN), heap: new Heap(),
});

/**
 * Work out the water over the land. The sample passes only run over the water systems whose inputs changed
 * since the last settle (see the fingerprints below), so an edit's cost follows the water it touches. Returns the
 * block of samples that may have changed, or null when none did.
 */
export function settle(W: World): [number, number, number, number] | null {
  const SCR = scratch ??= makeScratch();
  const wet = W.wet;
  // ---------- 1. wet tiles: painted, plus streams running on downhill ----------
  wet.fill(0);
  const floor = SCR.floor;
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    floor[tz * N + tx] = W.hasLand(tx, tz) ? tileFloor(W, tx, tz) : Infinity;
    if (W.hasLand(tx, tz) && W.surf[tz * N + tx] === Surface.Water) wet[tz * N + tx] = 1;
  }
  const free = (x: number, z: number) => W.hasLand(x, z) && !wet[z * N + x] && !W.pinned[z * N + x];
  // each painted body runs on from one place only: the steepest way off its lowest tile that has a way down
  const body = SCR.body.fill(-1), outlets: [number, number, number][] = [];
  for (let i = 0; i < N * N; i++) {
    if (wet[i] !== 1 || body[i] >= 0) continue;
    const queue = [i]; body[i] = i;
    let best: [number, number, number] | null = null; // [tile, neighbour x, neighbour z]
    let bestKey = Infinity, drains = false;
    for (let q = 0; q < queue.length; q++) {
      const t = queue[q], tx = t % N, tz = (t / N) | 0;
      for (const [dx, dz] of DIRS) {
        const x = tx + dx, z = tz + dz;
        if (!W.hasLand(x, z)) { drains = true; continue; } // reaches any exposed edge
        const j = z * N + x;
        if (wet[j] === 1 && body[j] < 0) { body[j] = i; queue.push(j); continue; }
        if (free(x, z) && floor[j] <= floor[t] - RUN_ON) {
          // lowest tile first, then the steepest drop from it
          const key = floor[t] * 100 + (floor[j] - floor[t]);
          if (key < bestKey) { bestKey = key; best = [t, x, z]; }
        }
      }
    }
    if (best && !drains) outlets.push(best);
  }
  for (const [i, x0, z0] of outlets) {
    const tx = i % N, tz = (i / N) | 0;
    {
      let x = x0, z = z0;
      // follow the steepest way down until the stream joins water, pours off the island or settles in a dip
      let px = tx, pz = tz;
      for (let step = 0; step < STREAM_MAX; step++) {
        wet[z * N + x] = 2;
        let joined = false, edge = false, bx = -1, bz = -1, best = floor[z * N + x] - 0.01;
        for (const [ex, ez] of DIRS) {
          const nx = x + ex, nz = z + ez;
          if (!W.hasLand(nx, nz)) { edge = true; continue; }
          if ((nx !== px || nz !== pz) && wet[nz * N + nx] && floor[nz * N + nx] <= floor[z * N + x] + 0.02) joined = true;
          if (free(nx, nz) && floor[nz * N + nx] < best) { best = floor[nz * N + nx]; bx = nx; bz = nz; }
        }
        if (joined || edge || bx < 0) break;
        px = x; pz = z; x = bx; z = bz;
      }
    }
  }

  // ---------- 2. soft wet mask ----------
  const M = W.wmask, SOFT_R = TUNE.water.shoreSoftness, ring = Array.from({ length: 8 }, (_, k) => [Math.cos(k * Math.PI / 4) * SOFT_R, Math.sin(k * Math.PI / 4) * SOFT_R]);
  const wetAt = (px: number, pz: number) => {
    let tx = Math.floor(px + HALF), tz = Math.floor(pz + HALF);
    tx = tx < 0 ? 0 : tx > N - 1 ? N - 1 : tx; tz = tz < 0 ? 0 : tz > N - 1 ? N - 1 : tz;
    return wet[tz * N + tx] ? 1 : 0;
  };
  // tiles within reach of the warp + softening of a wet tile (under a tile and a half): only there can the mask be non-zero
  const near = SCR.near.fill(0), [WX, WZ] = warps();
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (!wet[tz * N + tx]) continue;
    for (let z = Math.max(0, tz - 1); z <= Math.min(N - 1, tz + 2); z++) for (let x = Math.max(0, tx - 1); x <= Math.min(N - 1, tx + 2); x++) near[z * N + x] = 1;
  }
  // the block of samples the water can touch at all (what the reflections and pebbles look over)
  let nx0 = N, nz0 = N, nx1 = -1, nz1 = -1;
  for (let t = 0; t < N * N; t++) if (near[t]) { const x = t % N, z = (t / N) | 0; nx0 = Math.min(nx0, x); nx1 = Math.max(nx1, x); nz0 = Math.min(nz0, z); nz1 = Math.max(nz1, z); }
  W.waterBox = nx1 < 0 ? [0, 0, -1, -1] : [nx0 * K2, nz0 * K2, Math.min(GN - 1, (nx1 + 1) * K2), Math.min(GN - 1, (nz1 + 1) * K2)];
  const S = W.ws, FX = W.wfx, FZ = W.wfz, C = W.carve, lvl = SCR.lvl, parent = SCR.parent, root = SCR.root, dist = SCR.dist;

  // Separate water systems (groups of near tiles touching even at a corner) can't affect each other: a shore,
  // a current or a bed only reaches about a tile. Each is fingerprinted by everything that shapes it, and only
  // the systems whose fingerprint changed since the last settle are worked out again; the rest keep their
  // surface, current and bed as they are. That keeps an edit's cost to the water it touches.
  const sys = SCR.sys.fill(-1), systems: number[][] = [];
  for (let t0 = 0; t0 < N * N; t0++) {
    if (!near[t0] || sys[t0] >= 0) continue;
    const id = systems.length, tiles = [t0]; sys[t0] = id;
    for (let q = 0; q < tiles.length; q++) {
      const t = tiles[q], tx = t % N, tz = (t / N) | 0;
      for (let z = Math.max(0, tz - 1); z <= Math.min(N - 1, tz + 1); z++) for (let x = Math.max(0, tx - 1); x <= Math.min(N - 1, tx + 1); x++) {
        const u = z * N + x;
        if (near[u] && sys[u] < 0) { sys[u] = id; tiles.push(u); }
      }
    }
    systems.push(tiles);
  }
  const g0Bits = new Uint32Array(W.G0.buffer, W.G0.byteOffset, W.G0.length);
  const tuneBits = new Uint32Array(new Float32Array([TUNE.water.shoreWander, TUNE.water.shoreSoftness]).buffer);
  const fingerprint = (tiles: number[]) => {
    let h1 = 0x811c9dc5 ^ tuneBits[0], h2 = 0x9e3779b9 ^ tuneBits[1];
    const mix = (v: number) => { h1 = Math.imul(h1 ^ v, 0x01000193); h2 = Math.imul(h2 + v, 0x85ebca6b) ^ (h2 >>> 13); };
    for (const t of [...tiles].sort((p, q) => p - q)) {
      mix(t); mix(wet[t]); mix(W.h[t]); mix(W.surf[t]); mix(W.hint[t]); mix(W.bridge[t]); mix(W.bridgeKind[t]); mix(W.land[t]); mix(W.pinned[t]);
      const tx = t % N, tz = (t / N) | 0;
      for (let gz = tz * K2; gz <= Math.min(GN - 1, tz * K2 + K2); gz++) for (let gx = tx * K2; gx <= Math.min(GN - 1, tx * K2 + K2); gx++) mix(g0Bits[gz * GN + gx]);
    }
    return `${h1 >>> 0}:${h2 >>> 0}:${tiles.length}`;
  };
  const before = W.settleCache, after = new Map<string, number[]>();
  const work = SCR.work.fill(0), clear = SCR.clearT.fill(0);
  for (const tiles of systems) {
    const key = fingerprint(tiles);
    after.set(key, tiles);
    if (before?.has(key)) continue; // the same water on the same ground: its results stand
    for (const t of tiles) work[t] = clear[t] = 1;
  }
  if (before) { for (const [key, tiles] of before) if (!after.has(key)) for (const t of tiles) clear[t] = 1; }
  W.settleCache = after;
  // clear what was there (systems that changed or are gone); with no record of the last settle, clear it all
  let cx0 = GN, cz0 = GN, cx1 = -1, cz1 = -1;
  if (!before) {
    M.fill(0); S.fill(NaN); FX.fill(0); FZ.fill(0); C.fill(0);
    cx0 = 0; cz0 = 0; cx1 = GN - 1; cz1 = GN - 1;
  } else for (let t = 0; t < N * N; t++) {
    if (!clear[t]) continue;
    const tx = t % N, tz = (t / N) | 0;
    for (let gz = tz * K2; gz <= Math.min(GN - 1, tz * K2 + K2); gz++) {
      const a = gz * GN + tx * K2, b = gz * GN + Math.min(GN - 1, tx * K2 + K2) + 1;
      M.fill(0, a, b); S.fill(NaN, a, b); FX.fill(0, a, b); FZ.fill(0, a, b); C.fill(0, a, b);
    }
    cx0 = Math.min(cx0, tx * K2); cz0 = Math.min(cz0, tz * K2); cx1 = Math.max(cx1, Math.min(GN - 1, tx * K2 + K2)); cz1 = Math.max(cz1, Math.min(GN - 1, tz * K2 + K2));
  }
  const changed: [number, number, number, number] | null = cx1 < 0 ? null : [cx0, cz0, cx1, cz1];
  /** The samples of the systems being worked out, row by row (a sample on a tile corner belongs to the tiles around it). */
  const box = SCR.box; let nbox = 0;
  let wx0 = N, wz0 = N, wx1 = -1, wz1 = -1;
  for (let t = 0; t < N * N; t++) if (work[t]) { const x = t % N, z = (t / N) | 0; wx0 = Math.min(wx0, x); wx1 = Math.max(wx1, x); wz0 = Math.min(wz0, z); wz1 = Math.max(wz1, z); }
  for (let gz = wz0 * K2; gz <= Math.min(GN - 1, (wz1 + 1) * K2); gz++) for (let gx = wx0 * K2; gx <= Math.min(GN - 1, (wx1 + 1) * K2); gx++) {
    let mine = false;
    for (let tz = Math.max(0, Math.ceil(gz / K2) - 1); tz <= Math.min(N - 1, Math.floor(gz / K2)) && !mine; tz++)
      for (let tx = Math.max(0, Math.ceil(gx / K2) - 1); tx <= Math.min(N - 1, Math.floor(gx / K2)); tx++) if (work[tz * N + tx]) { mine = true; break; }
    if (!mine) continue;
    const i = gz * GN + gx;
    box[nbox++] = i; lvl[i] = NaN; parent[i] = -1; dist[i] = 255;
  }
  // A tile whose whole 3×3 neighbourhood is wet (or dry) is fully water (or land): the shore warp plus its
  // softening reach less than a tile, so only samples near a change of wet need the ring of lookups.
  const same = SCR.same;
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    let w = 0, n = 0;
    for (let z = tz - 1; z <= tz + 1; z++) for (let x = tx - 1; x <= tx + 1; x++) { n++; if (wet[Math.max(0, Math.min(N - 1, z)) * N + Math.max(0, Math.min(N - 1, x))]) w++; }
    same[tz * N + tx] = w === n ? 1 : w === 0 ? 2 : 0;
  }
  const rx = ring.map(([x]) => x), rz = ring.map(([, z]) => z);
  for (let q = 0; q < nbox; q++) {
    const i = box[q], gx = i % GN, gz = (i / GN) | 0, t = Math.min(N - 1, (gz / K2) | 0) * N + Math.min(N - 1, (gx / K2) | 0);
    if (!near[t]) continue;
    if (same[t]) { M[i] = same[t] === 1 ? 1 : 0; continue; }
    const wx = WX[i], wz = WZ[i];
    let sum = wetAt(wx, wz);
    for (let k = 0; k < 8; k++) sum += wetAt(wx + rx[k], wz + rz[k]);
    M[i] = sum / 9;
  }
  // A painted pond that pours into the void reaches the full brink. The normal shore warp must not leave
  // isolated flecks of grass between its surface and the waterfall sheet.
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (!W.isPainted(tx, tz) || !work[tz * N + tx]) continue;
    for (const [dx, dz] of DIRS) {
      if (W.hasLand(tx + dx, tz + dz)) continue;
      for (let a = 0; a <= K2; a++) for (let inward = 0; inward <= 2; inward++) {
        const gx = tx * K2 + (dx === 1 ? K2 - inward : dx === -1 ? inward : a);
        const gz = tz * K2 + (dz === 1 ? K2 - inward : dz === -1 ? inward : a);
        M[gz * GN + gx] = Math.max(M[gz * GN + gx], 0.98);
      }
    }
  }
  // bridge abutments: where a bridge meets its bank, the bank stays dry right up to the tile edge (and pokes a
  // little under the deck end), so the wandering shore never opens a gap between the deck and the land
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    const t = tz * N + tx;
    if (!W.bridge[t] || !wet[t] || !work[t]) continue;
    for (let d = 0; d < DIRS.length; d++) {
      if (!(W.bridge[t] & linkBit(d))) continue;
      const [dx, dz] = DIRS[d];
      const nx = tx + dx, nz = tz + dz;
      if (!W.hasLand(nx, nz) || wet[W.idx(nx, nz)] || W.bridge[W.idx(nx, nz)]) continue;
      // the shared edge's midpoint, in samples
      const ex = (tx + 0.5 + dx * 0.5) * K2, ez = (tz + 0.5 + dz * 0.5) * K2, R = 1.4 * K2;
      for (let gz = Math.max(0, Math.floor(ez - R)); gz <= Math.min(GN - 1, Math.ceil(ez + R)); gz++)
        for (let gx = Math.max(0, Math.floor(ex - R)); gx <= Math.min(GN - 1, Math.ceil(ex + R)); gx++) {
          const ox = (gx - ex) / K2, oz = (gz - ez) / K2;
          const along = ox * dx + oz * dz, across = Math.abs(ox * dz + oz * dx); // into the bank / sideways
          const s = clamp01((along + 0.22) / 0.2) * clamp01((0.78 - across) / 0.3) * clamp01((1.35 - along) / 0.3);
          if (s > 0) M[gz * GN + gx] *= 1 - s;
        }
    }
  }

  // Water keeps to its own level beside dry land. Where the ground rises toward higher land that isn't water (the
  // foot of a cliff beside a river, reached by the shore's wander), or falls away toward lower land that isn't water
  // (ground dug down beside a river), that stretch is shore, not water: otherwise the water would stand part way up
  // the face, or out over the low ground, as a sheet. Where the other ground is water too (a fall between painted
  // levels), the slope is the fall and stays water.
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (M[i] < 0.5) continue;
    const gx = i % GN, gz = (i / GN) | 0, tx = Math.min(N - 1, (gx / K2) | 0), tz = Math.min(N - 1, (gz / K2) | 0);
    let waterLv = -Infinity, waterLo = Infinity, dryHi = -Infinity, dryLo = Infinity;
    for (let z = Math.max(0, tz - 1); z <= Math.min(N - 1, tz + 1); z++) for (let x = Math.max(0, tx - 1); x <= Math.min(N - 1, tx + 1); x++) {
      if (!W.hasLand(x, z)) continue;
      const lv = W.level(x, z);
      if (wet[z * N + x]) { waterLv = Math.max(waterLv, lv); waterLo = Math.min(waterLo, lv); }
      else { dryHi = Math.max(dryHi, lv); dryLo = Math.min(dryLo, lv); }
    }
    if (waterLv === -Infinity) continue;
    const ground = W.G0[i] - W.hillAt(gx / K2 - HALF, gz / K2 - HALF);
    // up toward higher dry land: the foot of its bank is shore
    if (dryHi > waterLv && ground > waterLv * LH + 0.04) M[i] = Math.min(M[i], 0.3);
    // down toward lower dry land (ground dug away beside a river): water doesn't stand out over it; the bank
    // drops away dry from the water's edge (unless the lower ground is water too: then it's a fall)
    else if (dryLo < waterLo && ground < waterLo * LH - 0.1) M[i] = Math.min(M[i], 0.3);
  }
  // A levee: where water stands above lower dry land, the water's own tile keeps a strip of bank along that edge, at
  // the tile's full height (a little above the water), so something holds the water in before the ground drops
  // away; the water doesn't run right to the brink. Its width wanders along the edge; the corner of a lower tile
  // rounds it. (Where the drop is tall, or meets a path or a building, the terrain also builds a stone wall there.)
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    const t = tz * N + tx;
    if (!wet[t] || !work[t]) continue;
    const lv = W.level(tx, tz), low: number[] = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = tx + dx, z = tz + dz;
      if (!(dx || dz) || !W.hasLand(x, z) || wet[z * N + x] || W.level(x, z) >= lv) continue;
      // a corner beside a fall (the lower water's own banks) isn't a levee: the fall keeps its full width
      const fallsBy = (fx: number, fz: number) => W.hasLand(fx, fz) && wet[fz * N + fx] > 0 && W.level(fx, fz) < lv;
      if (dx && dz && (fallsBy(tx + dx, tz) || fallsBy(tx, tz + dz))) continue;
      low.push(x, z);
    }
    if (!low.length) continue;
    for (let gz = tz * K2; gz <= Math.min(GN - 1, tz * K2 + K2); gz++) for (let gx = tx * K2; gx <= Math.min(GN - 1, tx * K2 + K2); gx++) {
      let e = Infinity;
      for (let k = 0; k < low.length; k += 2) {
        const ox = Math.max(low[k] * K2 - gx, 0, gx - (low[k] + 1) * K2), oz = Math.max(low[k + 1] * K2 - gz, 0, gz - (low[k + 1] + 1) * K2);
        e = Math.min(e, Math.hypot(ox, oz));
      }
      const i = gz * GN + gx, w = LEVEE + LEVEE_WANDER * vnoise(gx / 3.5, gz / 3.5, 77);
      M[i] = Math.min(M[i], clamp01((e - w) / LEVEE_SLOPE));
    }
  }

  // ---------- 3. surface by priority flood ----------
  const G0 = W.G0, core = (i: number) => M[i] >= 0.5, heap = SCR.heap;
  const nb = (i: number, out: number[]) => {
    out.length = 0; const gx = i % GN, gz = (i / GN) | 0;
    if (gx > 0) out.push(i - 1); if (gx < GN - 1) out.push(i + 1); if (gz > 0) out.push(i - GN); if (gz < GN - 1) out.push(i + GN);
    return out;
  };
  const tmp: number[] = [];
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (!core(i)) continue;
    const gx = i % GN, gz = (i / GN) | 0;
    // water at the island's edge pours off: it can drain to nothing
    if (gx === 0 || gz === 0 || gx === GN - 1 || gz === GN - 1) { lvl[i] = G0[i]; root[i] = -Infinity; heap.push(-Infinity, i); continue; }
    for (const j of nb(i, tmp)) if (!core(j) && Number.isNaN(lvl[j])) { lvl[j] = G0[j]; root[j] = G0[j]; heap.push(G0[j], j); }
  }
  while (heap.size) {
    heap.pop();
    const l = heap.key, i = heap.val;
    for (const j of nb(i, tmp)) {
      if (!core(j) || !Number.isNaN(lvl[j])) continue;
      lvl[j] = Math.max(G0[j], Number.isFinite(l) ? l : G0[j]);
      parent[j] = i; root[j] = root[i]; // where this water finally leaves (-Infinity: off the island)
      heap.push(lvl[j], j);
    }
  }
  // Distance from the shore (in samples, capped), so wide water deepens toward its middle.
  let front = SCR.qa, next = SCR.qb, nd = 0;
  const edgeOf = (i: number) => { const gx = i % GN; return (gx > 0 && M[i - 1] < 0.5) || (gx < GN - 1 && M[i + 1] < 0.5) || (i >= GN && M[i - GN] < 0.5) || (i + GN < GN * GN && M[i + GN] < 0.5); };
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (core(i) && edgeOf(i)) { dist[i] = 1; front[nd++] = i; }
  }
  const step = (j: number, d: number, nn: number) => { if (M[j] >= 0.5 && dist[j] > d + 1) { dist[j] = d + 1; next[nn++] = j; } return nn; };
  for (let d = 1; d < WIDE_REACH && nd; d++) {
    let nn = 0;
    for (let q = 0; q < nd; q++) {
      const i = front[q], gx = i % GN;
      if (gx > 0) nn = step(i - 1, d, nn);
      if (gx < GN - 1) nn = step(i + 1, d, nn);
      if (i >= GN) nn = step(i - GN, d, nn);
      if (i + GN < GN * GN) nn = step(i + GN, d, nn);
    }
    [front, next] = [next, front]; nd = nn;
  }
  // How wide the water is around each sample: the farthest-from-shore point a few samples away within the same
  // water (the distances spread outward through it, so it never reaches across a bank). Water slows where it
  // widens, as a river does entering a lake.
  const wid = SCR.wid, cores = SCR.cores; let nc = 0;
  for (let q = 0; q < nbox; q++) { const i = box[q]; wid[i] = 0; if (core(i)) { cores[nc++] = i; wid[i] = dist[i] < 255 ? dist[i] : WIDE_REACH; } }
  const wtmp = SCR.wtmp;
  for (let q = 0; q < nbox; q++) wtmp[box[q]] = 0;
  for (let pass = 0; pass < WIDTH_PASSES; pass++) {
    for (let k = 0; k < nc; k++) wtmp[cores[k]] = wid[cores[k]];
    for (let k = 0; k < nc; k++) {
      const i = cores[k], gx = i % GN;
      let m = wtmp[i];
      if (gx > 0 && wtmp[i - 1] > m) m = wtmp[i - 1];
      if (gx < GN - 1 && wtmp[i + 1] > m) m = wtmp[i + 1];
      if (i >= GN && wtmp[i - GN] > m) m = wtmp[i - GN];
      if (i + GN < GN * GN && wtmp[i + GN] > m) m = wtmp[i + GN];
      wid[i] = m;
    }
  }
  // How far each sample is from where its water leaves (off the island's edge, or away into lower ground),
  // measured along the water and only ever downhill: water runs down this distance's slope, so the current
  // follows the channel's shape around bends and islands, and an edit only moves the flow near it.
  const far = SCR.far;
  // It leaves only where it pours off the island: at the edge of the map, or into a hole in the land (a bank
  // a little lower than the water doesn't count; water running off over dry ground is a stream of its own).
  const offLand = (j: number) => !W.hasLand(Math.min(N - 1, (j % GN) / K2 | 0), Math.min(N - 1, ((j / GN) | 0) / K2 | 0));
  for (let k = 0; k < nc; k++) {
    const i = cores[k], p = parent[i];
    far[i] = root[i] < lvl[i] - 0.05 && (p < 0 ? root[i] === -Infinity : !core(p) && offLand(p)) ? 0 : Infinity;
  }
  // A chamfer distance (a few sweeps each way) is enough: near the banks the current is turned to run along them.
  // "Downhill" allows a little rise: water lapping a few centimetres up a bank still belongs to the channel;
  // a fall drops far more.
  const R2 = Math.SQRT2;
  const relax = (i: number, j: number, w: number) => { if (core(j) && lvl[j] <= lvl[i] + LEVEL_SLACK && far[j] + w < far[i]) far[i] = far[j] + w; };
  for (let it = 0; it < 2; it++) {
    for (let k = 0; k < nc; k++) {
      const i = cores[k], gx = i % GN;
      if (gx > 0) { relax(i, i - 1, 1); relax(i, i - GN - 1, R2); }
      relax(i, i - GN, 1);
      if (gx < GN - 1) relax(i, i - GN + 1, R2);
    }
    for (let k = nc - 1; k >= 0; k--) {
      const i = cores[k], gx = i % GN;
      if (gx < GN - 1) { relax(i, i + 1, 1); relax(i, i + GN + 1, R2); }
      relax(i, i + GN, 1);
      if (gx > 0) relax(i, i + GN - 1, R2);
    }
  }
  const at = (i: number, j: number) => (core(j) && far[j] < Infinity ? far[j] : far[i]);
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (!core(i)) continue;
    if (Number.isNaN(lvl[i])) lvl[i] = G0[i];
    S[i] = lvl[i] - WATER_DROP;
    FX[i] = FZ[i] = 0;
    const t = Math.min(N - 1, ((i / GN) | 0) / K2 | 0) * N + Math.min(N - 1, (i % GN) / K2 | 0), hint = W.hint[t];
    if (far[i] < Infinity) {
      // down the distance's slope; faster where the surface falls, slower where the water is wide
      const gx = i % GN, gz = (i / GN) | 0;
      const ddx = (gx < GN - 1 ? at(i, i + 1) : far[i]) - (gx > 0 ? at(i, i - 1) : far[i]);
      const ddz = (gz < GN - 1 ? at(i, i + GN) : far[i]) - (gz > 0 ? at(i, i - GN) : far[i]);
      const len = Math.hypot(ddx, ddz), p = parent[i], fall = p >= 0 ? Math.max(0, lvl[i] - lvl[p]) * K2 : 0;
      const s = Math.min(1, DRAIN_FLOW * Math.min(1, Math.max(0.2, NARROW / Math.max(1, wid[i]))) + fall * 3);
      let vx = len > 1e-6 ? -ddx / len : 0, vz = len > 1e-6 ? -ddz / len : 0;
      // Beside a bank water runs along it: take out the part heading into or away from the shore (the distance
      // alone bulges out from every narrow place, which would fan the current in toward mid-channel).
      const mx = M[Math.min(i + 1, GN * GN - 1)] - M[Math.max(i - 1, 0)], mz = M[Math.min(i + GN, GN * GN - 1)] - M[Math.max(i - GN, 0)], ml = Math.hypot(mx, mz);
      const bank = Math.max(0, Math.min(1, 1.25 - (dist[i] - 1) / BANK_REACH));
      if (ml > 0.02 && bank > 0) {
        const nx = mx / ml, nz = mz / ml, d = vx * nx + vz * nz;
        vx -= nx * d * bank; vz -= nz * d * bank;
        const l2 = Math.hypot(vx, vz);
        if (l2 > 1e-6) { vx /= l2; vz /= l2; }
      }
      FX[i] = vx * s; FZ[i] = vz * s;
    } else if (hint >= 0 && wet[t] === 1) {
      // A still channel runs the way it was painted; other water with no way out (a pond) lies still.
      FX[i] = DIRS[hint][0] * HINT_FLOW; FZ[i] = DIRS[hint][1] * HINT_FLOW;
    }
  }
  // smooth the flow (the distance's slope still turns in steps on the sample grid)
  const fx2 = SCR.fx2, fz2 = SCR.fz2;
  for (let pass = 0; pass < 3; pass++) {
    for (let k = 0; k < nc; k++) { const i = cores[k]; fx2[i] = FX[i]; fz2[i] = FZ[i]; }
    for (let k = 0; k < nc; k++) {
      const i = cores[k], gx = i % GN;
      let sx = fx2[i], sz = fz2[i], n = 1;
      if (gx > 0 && M[i - 1] >= 0.5) { sx += fx2[i - 1]; sz += fz2[i - 1]; n++; }
      if (gx < GN - 1 && M[i + 1] >= 0.5) { sx += fx2[i + 1]; sz += fz2[i + 1]; n++; }
      if (i >= GN && M[i - GN] >= 0.5) { sx += fx2[i - GN]; sz += fz2[i - GN]; n++; }
      if (i + GN < GN * GN && M[i + GN] >= 0.5) { sx += fx2[i + GN]; sz += fz2[i + GN]; n++; }
      FX[i] = sx / n; FZ[i] = sz / n;
    }
  }
  // the surface reaches a little past the core (the ground hides what's above it): nearest core level
  let nf = 0;
  for (let q = 0; q < nbox; q++) if (core(box[q])) front[nf++] = box[q];
  for (let step = 0; step < 6 && nf; step++) {
    let nn = 0;
    for (let q = 0; q < nf; q++) {
      const i = front[q];
      for (const j of nb(i, tmp)) {
        // only in under a bank (the ground hides it there), never out over ground lower than the water
        if (!Number.isNaN(S[j]) || M[j] <= 0.02 || G0[j] < S[i] - 0.05) continue;
        S[j] = S[i]; FX[j] = FX[i]; FZ[j] = FZ[i]; next[nn++] = j;
      }
    }
    [front, next] = [next, front]; nf = nn;
  }

  // ---------- 4. carve the bed ----------
  for (let q = 0; q < nbox; q++) {
    const i = box[q], t = Math.min(1, Math.max(0, (M[i] - 0.22) / 0.56)); // a gentle bank, not a cut
    const deep = core(i) && dist[i] < 255 ? Math.min(1, Math.max(0, (dist[i] - 2) / (DEEP_REACH - 2))) : 0;
    C[i] = CARVE * t * t * (3 - 2 * t) + DEEP * deep * deep * (3 - 2 * deep);
  }

  // ---------- tile summaries: flow direction ----------
  W.flow.fill(-1);
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    const t = tz * N + tx;
    if (!wet[t]) continue;
    const c = (tz * K2 + K2 / 2) * GN + tx * K2 + K2 / 2, fx = FX[c], fz = FZ[c];
    if (Math.hypot(fx, fz) > 0.2) W.flow[t] = Math.abs(fx) > Math.abs(fz) ? (fx > 0 ? 0 : 1) : (fz > 0 ? 2 : 3);
  }
  return changed;
}

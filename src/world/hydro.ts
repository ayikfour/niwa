import { linkBit } from './bridges';
import { TUNE } from '../tune';
import { DIRS, GN, HALF, K2, N, Surface, vnoise, type World } from './world';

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
/** Longest derived stream (tiles); how much lower a neighbour must be for water to run on to it. */
const STREAM_MAX = 48, RUN_ON = 0.06;
/** Shore outline: warp amplitude / frequency (tiles) and softening radius. */
const WARP_F = 0.85; // amplitude and softening: TUNE.water

const clamp01 = (v: number) => v < 0 ? 0 : v > 1 ? 1 : v;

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
  floor: new Float32Array(N * N), body: new Int32Array(N * N), near: new Uint8Array(N * N),
  lvl: new Float32Array(GN * GN), parent: new Int32Array(GN * GN), root: new Float32Array(GN * GN), dist: new Uint8Array(GN * GN), fx2: new Float32Array(GN * GN), fz2: new Float32Array(GN * GN),
  qa: new Int32Array(GN * GN), qb: new Int32Array(GN * GN), box: new Int32Array(GN * GN), heap: new Heap(),
});

/**
 * Work out the water over the land. The sample passes only run over the block around wet tiles (and clear the
 * block the last settle used), so their cost follows the water, not the island. Returns the block of samples
 * that may have changed (old block ∪ new block), or null when there was and is no water.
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
    const tx = Math.floor(px + HALF), tz = Math.floor(pz + HALF);
    return W.inBounds(tx, tz) ? (wet[tz * N + tx] ? 1 : 0) : (wet[Math.max(0, Math.min(N - 1, tz)) * N + Math.max(0, Math.min(N - 1, tx))] ? 1 : 0);
  };
  // tiles within reach of the warp + softening of a wet tile (under a tile and a half): only there can the mask be non-zero
  const near = SCR.near.fill(0), [WX, WZ] = warps();
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (!wet[tz * N + tx]) continue;
    for (let z = Math.max(0, tz - 1); z <= Math.min(N - 1, tz + 2); z++) for (let x = Math.max(0, tx - 1); x <= Math.min(N - 1, tx + 2); x++) near[z * N + x] = 1;
  }
  // the block of samples the water can touch, and the one the last settle used: clear that, work in this
  let nx0 = N, nz0 = N, nx1 = -1, nz1 = -1;
  for (let t = 0; t < N * N; t++) if (near[t]) { const x = t % N, z = (t / N) | 0; nx0 = Math.min(nx0, x); nx1 = Math.max(nx1, x); nz0 = Math.min(nz0, z); nz1 = Math.max(nz1, z); }
  const B: [number, number, number, number] = nx1 < 0 ? [0, 0, -1, -1] : [nx0 * K2, nz0 * K2, Math.min(GN - 1, (nx1 + 1) * K2), Math.min(GN - 1, (nz1 + 1) * K2)];
  const L = W.waterBox ?? [0, 0, GN - 1, GN - 1], S = W.ws, FX = W.wfx, FZ = W.wfz, C = W.carve, lvl = SCR.lvl, parent = SCR.parent, root = SCR.root, dist = SCR.dist;
  for (let gz = L[1]; gz <= L[3]; gz++) {
    const a = gz * GN + L[0], b = gz * GN + L[2] + 1;
    M.fill(0, a, b); S.fill(NaN, a, b); FX.fill(0, a, b); FZ.fill(0, a, b); C.fill(0, a, b);
  }
  for (let gz = B[1]; gz <= B[3]; gz++) {
    const a = gz * GN + B[0], b = gz * GN + B[2] + 1;
    M.fill(0, a, b); S.fill(NaN, a, b); FX.fill(0, a, b); FZ.fill(0, a, b); C.fill(0, a, b); lvl.fill(NaN, a, b); parent.fill(-1, a, b); dist.fill(255, a, b);
  }
  const changed: [number, number, number, number] | null = L[2] < 0 && B[2] < 0 ? null
    : L[2] < 0 ? [...B] : B[2] < 0 ? [...L] : [Math.min(L[0], B[0]), Math.min(L[1], B[1]), Math.max(L[2], B[2]), Math.max(L[3], B[3])];
  W.waterBox = B;
  /** Every sample index in the water's block, row by row. */
  const box = SCR.box; let nbox = 0;
  for (let gz = B[1]; gz <= B[3]; gz++) for (let gx = B[0]; gx <= B[2]; gx++) box[nbox++] = gz * GN + gx;
  for (let q = 0; q < nbox; q++) {
    const i = box[q], gx = i % GN, gz = (i / GN) | 0;
    if (!near[Math.min(N - 1, (gz / K2) | 0) * N + Math.min(N - 1, (gx / K2) | 0)]) continue;
    const wx = WX[i], wz = WZ[i];
    let sum = wetAt(wx, wz);
    for (const [ox, oz] of ring) sum += wetAt(wx + ox, wz + oz);
    M[i] = sum / 9;
  }
  // A painted pond that pours into the void reaches the full brink. The normal shore warp must not leave
  // isolated flecks of grass between its surface and the waterfall sheet.
  for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
    if (!W.isPainted(tx, tz)) continue;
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
    if (!W.bridge[t] || !wet[t]) continue;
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
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (!core(i)) continue;
    if (Number.isNaN(lvl[i])) lvl[i] = G0[i];
    S[i] = lvl[i] - WATER_DROP;
    const p = parent[i];
    if (p >= 0) {
      // drains toward its parent; faster where the surface falls. Water whose way out lies lower runs on visibly
      // even over flat stretches; water with no way out (a pond) barely drifts toward its shore.
      const dx = (p % GN) - (i % GN), dz = ((p / GN) | 0) - ((i / GN) | 0), fall = Math.max(0, lvl[i] - lvl[p]) * K2;
      const drains = root[i] < lvl[i] - 0.05;
      const s = Math.min(1, (drains ? DRAIN_FLOW : 0.15) + fall * 3);
      FX[i] = dx * s; FZ[i] = dz * s;
      // A still channel runs the way it was painted.
      const t = Math.min(N - 1, ((i / GN) | 0) / K2 | 0) * N + Math.min(N - 1, (i % GN) / K2 | 0), hint = W.hint[t];
      if (!drains && hint >= 0 && wet[t] === 1) { FX[i] = DIRS[hint][0] * HINT_FLOW; FZ[i] = DIRS[hint][1] * HINT_FLOW; }
    }
  }
  // smooth the flow a little (the flood's parents are axis-aligned)
  const fx2 = SCR.fx2, fz2 = SCR.fz2;
  for (let q = 0; q < nbox; q++) { const i = box[q]; fx2[i] = FX[i]; fz2[i] = FZ[i]; }
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (!core(i)) continue;
    let sx = fx2[i], sz = fz2[i], n = 1;
    for (const j of nb(i, tmp)) if (core(j)) { sx += fx2[j]; sz += fz2[j]; n++; }
    FX[i] = sx / n; FZ[i] = sz / n;
  }
  // the surface reaches a little past the core (the ground hides what's above it): nearest core level
  let front = SCR.qa, next = SCR.qb, nf = 0;
  for (let q = 0; q < nbox; q++) if (core(box[q])) front[nf++] = box[q];
  for (let step = 0; step < 6 && nf; step++) {
    let nn = 0;
    for (let q = 0; q < nf; q++) {
      const i = front[q];
      for (const j of nb(i, tmp)) {
        if (!Number.isNaN(S[j]) || M[j] <= 0.02) continue;
        S[j] = S[i]; FX[j] = FX[i]; FZ[j] = FZ[i]; next[nn++] = j;
      }
    }
    [front, next] = [next, front]; nf = nn;
  }

  // ---------- 4. carve the bed ----------
  // Distance from the shore (in samples, capped), so wide water deepens toward its middle.
  let nd = 0;
  for (let q = 0; q < nbox; q++) {
    const i = box[q];
    if (!core(i)) continue;
    for (const j of nb(i, tmp)) if (!core(j)) { dist[i] = 1; front[nd++] = i; break; }
  }
  for (let d = 1; d < DEEP_REACH + 2 && nd; d++) {
    let nn = 0;
    for (let q = 0; q < nd; q++) for (const j of nb(front[q], tmp)) {
      if (!core(j) || dist[j] <= d + 1) continue;
      dist[j] = d + 1; next[nn++] = j;
    }
    [front, next] = [next, front]; nd = nn;
  }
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

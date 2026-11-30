import { hash3 } from '../render/shared';
import { DIRS, HALF, N, vnoise, World } from './world';

/**
 * How rice fields are laid out, shared by their paint (features) and their plants (grass).
 *
 * Each field (paddy tiles joined on one level) is one plot, ringed by its bund (aze); a terraced slope is a stack of
 * plots, one to a level, and the bunds the player raises inside a field (World.bund) divide it into plots that share
 * them. Within a plot, rice stands in hills on a grid, in rows along the plot's long side.
 */

/** A rice field's look by season: 0 flooded with seedlings (spring), 1 green rice (summer), 2 gold (autumn), 3 stubble (winter). */
export type PaddyPhase = 0 | 1 | 2 | 3;

export interface PaddyPlan {
  /** Each tile's plot (-1: no paddy). Tiles of one plot share a level. */
  plot: Int32Array;
  /** Rows run along x in this tile's plot (its long side), else along z. */
  alongX: Uint8Array;
  /** Bits by DIRS: that side of the tile meets another plot over a bund within one level (not the field's outer edge). */
  inner: Uint8Array;
  /** A plot's own tone, -1 to 1 (fields are planted and ripen a little apart). */
  tone: Float32Array;
  /** A plot's bounds in tiles: x0, x1, z0, z1 (inclusive), four to a plot. */
  box: Int16Array;
  /**
   * Spill notches (mizuguchi): where water passes from a plot down to the one below a terrace step, through a gap
   * in the bunds and over the wall. Keyed tile * 4 + side (DIRS), on both tiles of the step (the upper tile's side
   * toward the lower, and back); the value is where along that edge the gap is, 0 to 1 (by x or z, as the edge runs).
   */
  notch: Map<number, number>;
  /** The notches once each, from the upper side: tile, side, and where along the edge. */
  spills: { t: number; d: number; at: number }[];
  /**
   * Intake gates (suimon): where a plot that meets a river or pond at its own level (or below the water) takes its
   * water in, through a channel cut in its bank, and where a canal ends at it. Keyed tile * 4 + side, the value where
   * along that edge (0 to 1).
   */
  intake: Map<number, number>;
  /** Each tile's field shape, worked out when first asked for (see fieldShape). */
  shapes: Map<number, FieldShape>;
}

/** Lay out every rice field on the island. */
export function paddyPlan(W: World): PaddyPlan {
  const T = N * N, is = (x: number, z: number) => W.inBounds(x, z) && W.isPaddy(x, z);
  // the plots: paddy tiles joined on one level, short of the bunds the player raised
  const field = new Int32Array(T).fill(-1);
  let fields = 0;
  for (let t0 = 0; t0 < T; t0++) {
    const x0 = t0 % N, z0 = (t0 / N) | 0;
    if (field[t0] >= 0 || !is(x0, z0)) continue;
    const lv = W.level(x0, z0), q = [t0];
    field[t0] = fields;
    for (let i = 0; i < q.length; i++) {
      const x = q[i] % N, z = (q[i] / N) | 0;
      for (const [dx, dz] of DIRS) {
        const nx = x + dx, nz = z + dz, u = nz * N + nx;
        if (is(nx, nz) && field[u] < 0 && W.level(nx, nz) === lv && !W.bundBetween(x, z, nx, nz)) { field[u] = fields; q.push(u); }
      }
    }
    fields++;
  }
  // plots numbered in order, their bounds, rows along their long side, and the bunds between them
  const id = new Map<number, number>(), alongX = new Uint8Array(T), inner = new Uint8Array(T), plot = new Int32Array(T).fill(-1);
  const boxes: number[] = [], levels: number[] = [];
  for (let t = 0; t < T; t++) {
    if (field[t] < 0) continue;
    const o = field[t], x = t % N, z = (t / N) | 0;
    if (!id.has(o)) { id.set(o, boxes.length / 4); boxes.push(x, x, z, z); levels.push(W.level(x, z)); }
    const p = id.get(o)!, b = p * 4;
    plot[t] = p;
    boxes[b] = Math.min(boxes[b], x); boxes[b + 1] = Math.max(boxes[b + 1], x); boxes[b + 2] = Math.min(boxes[b + 2], z); boxes[b + 3] = Math.max(boxes[b + 3], z);
  }
  for (let t = 0; t < T; t++) {
    if (plot[t] < 0) continue;
    const x = t % N, z = (t / N) | 0, b = plot[t] * 4;
    alongX[t] = boxes[b + 1] - boxes[b] >= boxes[b + 3] - boxes[b + 2] ? 1 : 0;
    DIRS.forEach(([dx, dz], s) => {
      const nx = x + dx, nz = z + dz, u = nz * N + nx;
      if (is(nx, nz) && W.level(nx, nz) === W.level(x, z) && plot[u] !== plot[t]) inner[t] |= 1 << s;
    });
  }
  const tones = levels.map((lv, p) => hash3(boxes[p * 4], boxes[p * 4 + 2], lv, 402) * 2 - 1);
  // one notch between each plot and each plot a step below it, on one of the edges they share; and one through each
  // bund the player raised between two plots on one level (the water passes from plot to plot)
  const pick = new Map<number, { t: number; d: number; h: number }>();
  for (let t = 0; t < T; t++) {
    if (plot[t] < 0) continue;
    const x = t % N, z = (t / N) | 0;
    DIRS.forEach(([dx, dz], d) => {
      const nx = x + dx, nz = z + dz, u = nz * N + nx;
      if (!is(nx, nz) || plot[u] === plot[t] || W.level(nx, nz) > W.level(x, z) || (W.level(nx, nz) === W.level(x, z) && plot[u] < plot[t])) return;
      const key = plot[t] * 65536 + plot[u], h = hash3(x, z, d, 409), was = pick.get(key);
      if (!was || h < was.h) pick.set(key, { t, d, h });
    });
  }
  const notch = new Map<number, number>(), spills: PaddyPlan['spills'] = [];
  for (const { t, d } of pick.values()) {
    const [dx, dz] = DIRS[d], u = t + dz * N + dx, at = 0.35 + 0.3 * hash3(t, d, 0, 410);
    notch.set(t * 4 + d, at); notch.set(u * 4 + (d ^ 1), at);
    spills.push({ t, d, at });
  }
  // one intake for each plot that meets water as high as itself, on one of the edges it meets it along
  const plan0 = (x: number, z: number) => plot[z * N + x];
  const gate = new Map<number, { t: number; d: number; h: number }>();
  for (let t = 0; t < T; t++) {
    if (plot[t] < 0) continue;
    const x = t % N, z = (t / N) | 0;
    DIRS.forEach(([dx, dz], d) => {
      if (!waterSide(W, x, z, x + dx, z + dz)) return;
      // (along the middle of the water edge rather than at a corner of the field)
      const ends = [[dz, dx], [-dz, -dx]].filter(([ex, ez]) => !W.inBounds(x + ex, z + ez) || plan0(x + ex, z + ez) !== plot[t]).length;
      const h = hash3(x, z, d, 412) + ends, was = gate.get(plot[t]);
      if (!was || h < was.h) gate.set(plot[t], { t, d, h });
    });
  }
  const intake = new Map<number, number>();
  for (const { t, d } of gate.values()) intake.set(t * 4 + d, 0.35 + 0.3 * hash3(t, d, 0, 413));
  // and a gate wherever a canal runs into a plot on its own level: where it ends beside the field, or runs straight on
  // into it from a junction; through the middle of the edge (one gate to a canal tile, on the side it runs straight
  // on into if it can)
  const fed = new Map<number, { t: number; d: number; h: number }>();
  for (let t = 0; t < T; t++) {
    if (plot[t] < 0) continue;
    const x = t % N, z = (t / N) | 0;
    DIRS.forEach(([dx, dz], d) => {
      const cx = x + dx, cz = z + dz;
      if (!canalSide(W, x, z, cx, cz)) return;
      // (it runs on into the field from the tile before it: joined on the side away from the field)
      const joins = DIRS.map(([jx, jz], j) => W.canalJoined(cx, cz, cx + jx, cz + jz) ? j : -1).filter((j) => j >= 0), straight = joins.includes(d);
      if (joins.length > 1 && !straight) return; // (a canal running past the field, not into it)
      const u = cz * N + cx, h = hash3(x, z, d, 414) + (joins.length && !straight ? 1 : 0), was = fed.get(u);
      if (!was || h < was.h) fed.set(u, { t, d, h });
    });
  }
  for (const { t, d } of fed.values()) intake.set(t * 4 + d, 0.5);
  return { plot, alongX, inner, tone: Float32Array.from(tones), box: Int16Array.from(boxes), notch, spills, intake, shapes: new Map() };
}

// ---------- the hills of rice ----------
// In island art pixels (PPU a tile), at 16 px a tile times S. A crop reads by its order: every hill exactly on
// the grid, rows 4.5 apart with water showing between them, hills 2.5 apart so each row is one unbroken line.
/** The hill grid's pitch across the rows and along them, for this many pixels a tile. */
export function hillPitch(ppu: number) { const S = ppu / 16; return { row: 4.5 * S, plant: 2.5 * S }; }

/**
 * Where a plot's hill grid starts, across its rows and along them (art pixels): the grid is centred in the plot,
 * so its first and last rows stand the same way in from the bunds either side, and so do the ends of the rows.
 * Hill k of row r stands at origin + (r + 0.5, k + 0.5) pitches.
 */
export function hillOrigin(plan: PaddyPlan, plot: number, alongX: boolean, ppu: number) {
  const p = hillPitch(ppu), b = plan.box, o = plot * 4;
  const [a0, a1, l0, l1] = alongX ? [b[o + 2], b[o + 3], b[o], b[o + 1]] : [b[o], b[o + 1], b[o + 2], b[o + 3]];
  const across = (a1 - a0 + 1) * ppu, along = (l1 - l0 + 1) * ppu;
  return { across: a0 * ppu + (across % p.row) / 2, along: l0 * ppu + (along % p.plant) / 2 };
}

/** Paddy water in the path image (its alpha code): it mirrors what stands around it (see the path material). */
export const PATH_WATER = 16;

/** Does a field on tile (x, z) meet water across its edge toward (nx, nz), the water as high as the field or higher
 * (so the field's side there is a bank holding it back)? */
export function waterSide(W: World, x: number, z: number, nx: number, nz: number) {
  return W.inBounds(nx, nz) && W.isWater(nx, nz) && W.level(nx, nz) >= W.level(x, z);
}

/** Does a field on tile (x, z) meet a canal on its own level across its edge toward (nx, nz)? */
export function canalSide(W: World, x: number, z: number, nx: number, nz: number) {
  return W.isCanal(nx, nz) && W.level(nx, nz) === W.level(x, z);
}

/** The bund's width at the field's outer edge, its half on either side of a bund between plots, the open water
 * inside it before the first row, and the broader bank on a side that holds back a river or pond (in 16-px units:
 * times PPU / 16 for art pixels). */
export const BUND = { outer: 3.2, inner: 3.2, lip: 0.5, water: 0.8, bank: 5.6 };

/**
 * One paddy tile's field: how far in from the foot of its bund (art pixels) a point of the tile lies. Below 0 is
 * not field at all: the paint leaves it to the ground, and no rice stands there.
 *
 * A field's outer edge runs along its tile's edge, a pixel or so uneven (shaped by hand), but where the ground falls
 * or rises at a step (a terrace wall, a cliff, a shore, the island's rim) the field begins only where the ground has
 * levelled out at its own height, so it never climbs a face. Between two plots of one field the bund is straight
 * and shared (half on either side).
 */
export interface FieldShape {
  /** Depth into the field at a point of the tile (art pixels from its corner). */
  depth(x: number, z: number): number;
  /** The same, measured from one side only (DIRS index; Infinity where that side is no edge of the field). */
  side(d: number, x: number, z: number): number;
  /** How far in from where the field begins along one side (pixels, not stretched over a bank); Infinity as side(). */
  from(d: number, x: number, z: number): number;
  /** Is the nearest edge at this point a bank against water? */
  bank(x: number, z: number): boolean;
  /** Is the nearest edge at this point a bund shared with the next plot on this level (the middle of the bund at the tile's edge)? */
  inner(x: number, z: number): boolean;
}

export function fieldShape(W: World, plan: PaddyPlan, tx: number, tz: number, ppu: number): FieldShape {
  const key = tz * N + tx, was = plan.shapes.get(key);
  if (was) return was;
  const P = ppu, S = P / 16, BW = BUND.outer * S, BI = BUND.inner * S, me = plan.plot[key], lv = W.level(tx, tz), top = W.topY(tx, tz);
  const other = (x: number, z: number) => !W.inBounds(x, z) || plan.plot[z * N + x] !== me;
  const inner = (x: number, z: number) => W.inBounds(x, z) && W.isPaddy(x, z) && W.level(x, z) === lv;
  // is the ground here at the field's own height, not on the face of a step falling away or rising beside it? (the
  // terrain rounds each step off over a broad gentle ledge a few centimetres high, which the field may lie over)
  const level = (wx: number, wz: number) => Math.abs(W.groundAt(wx, wz) - top - W.hillAt(wx, wz)) < 0.12;
  // how far in (pixels) from a point on the tile's edge, walking along (ix, iz), the ground has levelled out
  const lip = (wx: number, wz: number, ix: number, iz: number) => {
    let s = 0;
    while (s < 0.45 * P && !level(wx + ix * s / P, wz + iz * s / P)) s++;
    return s;
  };
  // a hand-shaped edge: a pixel or so in and out along it
  const wobble = (u: number, v: number) => vnoise(u * 3.2, v * 3.1, 411) * 1.2 * S;
  // each side that is an edge of the plot: a bund shared with the next plot, or the field's outer edge, set in
  // along it pixel by pixel
  const sides: ({ inner: boolean; bank: boolean; inset: Float32Array | null } | null)[] = DIRS.map(([dx, dz]) => {
    // (a bund the player raised shows wherever it runs, even one that doesn't close a plot off)
    if (!other(tx + dx, tz + dz) && !W.bundBetween(tx, tz, tx + dx, tz + dz)) return null;
    if (inner(tx + dx, tz + dz)) return { inner: true, bank: false, inset: null };
    const inset = new Float32Array(P), ax = Math.abs(dz), az = Math.abs(dx);
    const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5;
    for (let a = 0; a < P; a++) {
      const u = (a + 0.5) / P - 0.5, wx = ex + ax * u, wz = ez + az * u;
      inset[a] = lip(wx, wz, -dx, -dz) + wobble(dx ? wz : wx, dx ? wx : wz);
    }
    return { inner: false, bank: waterSide(W, tx, tz, tx + dx, tz + dz), inset };
  });
  const from = (d: number, x: number, z: number) => {
    const sd = sides[d];
    if (!sd) return Infinity;
    const [dx, dz] = DIRS[d], dist = dx ? (dx < 0 ? x : P - x) : (dz < 0 ? z : P - z);
    if (sd.inner) return dist + BW - BI;
    return dist - sd.inset![Math.max(0, Math.min(P - 1, Math.floor(dx ? z : x)))];
  };
  // against water the bund is a broad bank: its width is drawn out to BANK, over which depth runs up to the bund's
  const BANK = BUND.bank * S;
  const sideAt = (d: number, x: number, z: number) => {
    const v = from(d, x, z);
    return sides[d]?.bank ? (v < BANK ? v * BW / BANK : v - BANK + BW) : v;
  };
  // a corner where only the diagonal is another plot or other ground (the inside of an L): round about its point,
  // set in as far as the ground there needs
  const corners: [number, number, number][] = [];
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    if (!other(tx + dx, tz + dz) || sides[DIRS.findIndex(([a, b]) => a === dx && b === 0)] || sides[DIRS.findIndex(([a, b]) => a === 0 && b === dz)]) continue;
    const cx = dx < 0 ? 0 : P, cz = dz < 0 ? 0 : P;
    const off = inner(tx + dx, tz + dz) ? BW - BI : -lip(tx - HALF + cx / P, tz - HALF + cz / P, -dx * Math.SQRT1_2, -dz * Math.SQRT1_2);
    corners.push([cx, cz, off]);
  }
  const shape: FieldShape = {
    side: sideAt, from,
    bank(x, z) {
      let best = Infinity, bank = false;
      for (let d = 0; d < 4; d++) { const v = sideAt(d, x, z); if (v < best) { best = v; bank = !!sides[d]?.bank; } }
      return bank;
    },
    inner(x, z) {
      let best = Infinity, inner = false;
      for (let d = 0; d < 4; d++) { const v = sideAt(d, x, z); if (v < best) { best = v; inner = !!sides[d]?.inner; } }
      return inner;
    },
    depth(x, z) {
      let e = Infinity;
      for (let d = 0; d < 4; d++) if (sides[d]) e = Math.min(e, sideAt(d, x, z));
      for (const [cx, cz, off] of corners) e = Math.min(e, Math.hypot(x - cx, z - cz) + off);
      return e;
    },
  };
  plan.shapes.set(key, shape);
  return shape;
}

/**
 * Does a hill of this plot, at this island art pixel, stand? Only inside the plot's field, clear of the bunds,
 * their lip and the open water: so a row ends on a whole hill, and the paint and the plants end on the same line.
 */
export function hillStands(W: World, plan: PaddyPlan, plot: number, px: number, pz: number, ppu: number) {
  const tx = Math.floor(px / ppu), tz = Math.floor(pz / ppu);
  if (!W.inBounds(tx, tz) || plan.plot[tz * N + tx] !== plot) return false;
  const S = ppu / 16;
  return fieldShape(W, plan, tx, tz, ppu).depth(px - tx * ppu, pz - tz * ppu) >= (BUND.outer + BUND.lip + BUND.water) * S;
}

/**
 * A field's sheen, 0 to 1, at an island art pixel: broad soft bands where the light lies on the leaves, so the
 * rice reads as one surface (the paint and the plants share it).
 */
export function paddySheen(px: number, pz: number, ppu: number) {
  const S = ppu / 16;
  return vnoise(px / (36 * S) + pz / (90 * S), pz / (36 * S), 408);
}

/** Is this plot cut already? In autumn about a third of the plots are harvested: stubble, and a rack of sheaves drying. */
export function harvested(plan: PaddyPlan, plot: number, phase: PaddyPhase) { return phase === 2 && plot >= 0 && plan.tone[plot] < -0.3; }

/** A harvested plot in autumn: cut stubble on drying mud, straw strewn about. */
export const HARVEST_COLORS = { lit: [206, 176, 112], mid: [172, 142, 90], dark: [128, 104, 68], ground: [118, 96, 68], glint: [136, 128, 112], shadow: [94, 76, 54], bund: [138, 134, 72], lip: [92, 80, 56] };

/** Colours of a field by season: the plants (lit, mid, shaded), the water or mud between them (with the sky in
 * it, and the plants' shadow), and the bunds (crown, and the dark wet lip at their foot). */
export const PADDY_COLORS: Record<PaddyPhase, { lit: number[]; mid: number[]; dark: number[]; ground: number[]; glint: number[]; shadow: number[]; bund: number[]; lip: number[] }> = {
  // flooded: teal like the ponds (the path material mirrors the sky and the banks in it), seedlings in their rows
  0: { lit: [112, 156, 70], mid: [80, 124, 58], dark: [58, 96, 50], ground: [88, 148, 148], glint: [126, 180, 172], shadow: [64, 116, 118], bund: [104, 132, 70], lip: [70, 92, 78] },
  // green rice, deep and saturated (the meadow is muted); under it dark green water, the sky only a glint here and there
  1: { lit: [122, 170, 60], mid: [84, 136, 46], dark: [52, 94, 38], ground: [40, 72, 58], glint: [92, 138, 136], shadow: [30, 54, 42], bund: [112, 136, 76], lip: [44, 60, 48] },
  // ripe: gold heads, drying stalks, damp mud between
  2: { lit: [236, 200, 104], mid: [204, 160, 70], dark: [150, 112, 52], ground: [112, 92, 64], glint: [132, 114, 84], shadow: [80, 64, 46], bund: [138, 134, 72], lip: [92, 80, 56] },
  // stubble on wet mud, the sky in the puddles
  3: { lit: [186, 160, 112], mid: [150, 126, 90], dark: [110, 92, 68], ground: [104, 86, 64], glint: [118, 134, 140], shadow: [84, 70, 54], bund: [118, 108, 80], lip: [78, 66, 52] },
};

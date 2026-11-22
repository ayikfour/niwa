import type { Rng } from '../build';
import type { Dir, Kind } from './plan';

/**
 * Where a house's windows and doors go, how many, and what shape: pure rules over the bays of each wall.
 *
 *  1. Fill every bay: paper rooms (shoji, some slid open, now and then the storm shutters drawn) along a garden
 *     side, a shop lattice on a townhouse front, solid wall (plaster or boards) everywhere else.
 *  2. The main entrance at the front, its shape by kind: a farmhouse's plank door with a wicket (ōdo), a lattice
 *     door (kōshi-do) for a townhouse or villa, paper doors for a cottage, the low crawl-in door of a tea hut.
 *  3. A second, plainer door where the house would need one: the farmhouse kitchen door at the earth-floored end,
 *     a back door, the tea hut's upright guest entrance on a side.
 *  4. Windows in the solid bays: as many as the wall is long times the kind's density, never none on a wall that
 *     would otherwise be blank; spaced evenly (symmetric for a villa or townhouse, off the corners for a farmhouse,
 *     deliberately irregular for a tea hut), one shape per wall except in a tea hut.
 */

export type Fill = 'shoji' | 'open' | 'amado' | 'plaster' | 'board' | 'lattice';
/** Barred (renji), projecting lattice (kōshi), paper (shoji-mado), round (maru), tea hut reed lattice (shitaji), small high (taka). */
export type WindowType = 'renji' | 'koshi' | 'paper' | 'round' | 'shitaji' | 'taka';
/** Plank door with wicket (ōdo), lattice door (kōshi-do), paper doors, plain board door, tea hut crawl-in (nijiri). */
export type DoorType = 'odo' | 'koshido' | 'shojido' | 'plankdoor' | 'nijiri';
/** An opening in a bay: its width, bottom and top (heights above the ground) and offset from the bay's middle. */
export interface Hole { type: WindowType | DoorType; w: number; y0: number; y1: number; dx: number }
/** A bay's fill, its opening, and (above a low door) a second, small window. */
export interface Bay { fill: Fill; hole?: Hole; above?: Hole }

const DOORS = new Set<Hole['type']>(['odo', 'koshido', 'shojido', 'plankdoor', 'nijiri']);
export const isDoor = (h?: Hole) => !!h && DOORS.has(h.type);
/** A bay you can see into or through: paper, an open room, a lattice, or any hole. */
export const isOpening = (b: Bay) => !!b.hole || !!b.above || b.fill === 'shoji' || b.fill === 'open' || b.fill === 'lattice';
/** Paper that glows at night. */
export const isPaper = (b: Bay) => b.fill === 'shoji' || b.fill === 'open' || (b.fill === 'lattice' && !b.hole) || (!!b.hole && ['paper', 'shitaji', 'round', 'shojido'].includes(b.hole.type));

export interface WallInfo { n: number; bw: number; garden: boolean }
export interface OpeningCtx {
  kind: Kind;
  floor: number;
  /** Top of the doors and room openings (the head rail, kamoi). */
  head: number;
  plate: number;
  walls: [WallInfo, WallInfo, WallInfo, WallInfo];
  doorEnd: 'left' | 'right';
  solid: 'plaster' | 'board';
}

type Weighted<T> = readonly (readonly [T, number])[];
function choose<T>(rng: Rng, options: Weighted<T>): T {
  let total = 0;
  for (const [, w] of options) total += w;
  let r = rng() * total;
  for (const [v, w] of options) if ((r -= w) <= 0) return v;
  return options[options.length - 1][0];
}
const range = (rng: Rng, a: number, b: number) => a + (b - a) * rng();

/** Windows per bay of wall. */
const DENSITY: Record<Kind, number> = { minka: 0.3, koya: 0.36, sukiya: 0.4, chashitsu: 0.6, machiya: 0.5 };

/** Bay index next to the front corner on an end wall (bays run left to right seen from outside). */
const frontBay = (d: Dir, n: number) => (d === 1 ? 0 : n - 1);
const backBay = (d: Dir, n: number) => (d === 1 ? n - 1 : 0);

function gardenFills(n: number, kind: Kind, rng: Rng): Fill[] {
  const fills: Fill[] = [];
  for (let i = 0; i < n; i++) fills.push(choose(rng, kind === 'sukiya' ? [['shoji', 0.55], ['open', 0.45]] : [['shoji', 0.7], ['open', 0.3]]));
  // the storm shutters, when drawn, are a run at one end (where their box is), never the whole side
  if (n >= 3 && rng() < 0.35) {
    const k = Math.max(1, Math.floor(n / 3)), left = rng() < 0.5;
    for (let i = 0; i < k; i++) fills[left ? i : n - 1 - i] = 'amado';
  }
  return fills;
}

export function doorHole(type: Hole['type'], bw: number, c: OpeningCtx, rng: Rng): Hole {
  switch (type) {
    case 'odo': return { type, w: Math.min(bw - 0.06, 0.95), y0: 0.02, y1: c.head, dx: 0 };
    case 'koshido': return { type, w: Math.min(bw - 0.06, 0.86), y0: 0.02, y1: c.head, dx: 0 };
    case 'shojido': return { type, w: Math.min(bw - 0.06, 0.8), y0: c.floor, y1: c.head, dx: 0 };
    case 'plankdoor': {
      const w = Math.min(0.5, bw * 0.62);
      return { type, w, y0: 0.02, y1: Math.min(c.head, c.floor + 0.98), dx: (rng() - 0.5) * (bw - w - 0.1) * 0.6 };
    }
    case 'nijiri': {
      const w = 0.34;
      return { type, w, y0: c.floor + 0.06, y1: c.floor + 0.42, dx: (rng() < 0.5 ? -1 : 1) * Math.max(0, (bw - w) / 2 - 0.1) };
    }
    default: return windowHole(type, bw, c, rng);
  }
}

export function windowHole(type: Hole['type'], bw: number, c: OpeningCtx, rng: Rng): Hole {
  const f = c.floor, jitter = c.kind === 'minka' || c.kind === 'koya' ? (rng() - 0.5) * 0.08 : 0;
  switch (type) {
    case 'renji': return { type, w: Math.min(0.62, bw * 0.6), y0: f + 0.52, y1: Math.min(c.head - 0.08, f + 0.9), dx: jitter };
    case 'koshi': return { type, w: Math.min(0.74, bw * 0.72), y0: f + 0.45, y1: Math.min(c.head - 0.06, f + 0.93), dx: jitter };
    case 'paper': return { type, w: Math.min(0.66, bw * 0.62), y0: f + 0.42, y1: c.head - 0.02, dx: 0 };
    case 'round': {
      const r = Math.min(0.25, bw * 0.28), cy = Math.min(f + 0.7, c.head - r - 0.06);
      return { type, w: 2 * r, y0: cy - r, y1: cy + r, dx: 0 };
    }
    case 'shitaji': {
      // a tea room's windows sit at different heights and sizes on purpose: low ones light the mat, high ones the alcove
      const w = Math.min(bw * 0.72, range(rng, 0.26, 0.48)), h = range(rng, 0.28, 0.5);
      const sill = f + choose(rng, [[0.12, 0.35], [0.35, 0.35], [0.6, 0.3]]);
      const y1 = Math.min(c.head - 0.04, sill + h);
      return { type, w, y0: Math.min(sill, y1 - 0.2), y1, dx: (rng() - 0.5) * (bw - w - 0.08) };
    }
    case 'taka': {
      // a small window up under the eaves (above the head rail), falling back to a barred window if there's no room
      const y1 = c.plate - 0.16, y0 = Math.max(c.head + 0.08, y1 - 0.24);
      if (y1 - y0 < 0.12) return windowHole('renji', bw, c, rng);
      return { type, w: Math.min(0.45, bw * 0.5), y0, y1, dx: 0 };
    }
    default: return doorHole(type, bw, c, rng);
  }
}

function pickWindow(kind: Kind, rng: Rng): WindowType {
  switch (kind) {
    case 'minka': return choose(rng, [['renji', 0.6], ['koshi', 0.4]]);
    case 'koya': return choose(rng, [['renji', 0.45], ['koshi', 0.3], ['paper', 0.25]]);
    case 'sukiya': return choose(rng, [['paper', 0.7], ['koshi', 0.3]]);
    case 'chashitsu': return choose(rng, [['shitaji', 0.8], ['paper', 0.2]]);
    case 'machiya': return choose(rng, [['renji', 0.5], ['paper', 0.5]]);
  }
}

/** k of the candidate bays, spread along the wall. */
export function spread(cands: number[], k: number, n: number, kind: Kind, rng: Rng): number[] {
  if (k >= cands.length) return [...cands];
  if (kind === 'chashitsu') {
    const pool = [...cands], out: number[] = [];
    while (out.length < k) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]);
    return out;
  }
  // a farmhouse or cottage keeps its windows off the corner bays when it can
  let pool = cands;
  if ((kind === 'minka' || kind === 'koya') && n >= 3) {
    const inner = cands.filter((i) => i > 0 && i < n - 1);
    if (Math.ceil(inner.length / 2) >= k) pool = inner; // (only if they still fit with wall between them)
  }
  // the set of k bays closest to even spacing along the whole wall (one window: its middle), with wall between
  // any two windows whenever some set allows it; ties go to the set nearer the wall's middle. Walls are a handful
  // of bays, so every set is tried.
  const marks = Array.from({ length: k }, (_, j) => (j + 0.5) * n / k - 0.5);
  const cost = (set: number[]) => {
    let c = 0;
    set.forEach((i, j) => { c += Math.abs(i - marks[j]) + Math.abs(i - (n - 1) / 2) * 1e-3; if (j && i - set[j - 1] === 1) c += 100; });
    return c;
  };
  let best: number[] = [], bestCost = Infinity;
  const pick = (from: number, set: number[]) => {
    if (set.length === k) { const c = cost(set); if (c < bestCost) { bestCost = c; best = [...set]; } return; }
    for (let i = from; i <= pool.length - (k - set.length); i++) pick(i + 1, [...set, pool[i]]);
  };
  pick(0, []);
  return best;
}

export function layoutOpenings(c: OpeningCtx, rng: Rng): [Bay[], Bay[], Bay[], Bay[]] {
  const { kind } = c;
  const walls = ([0, 1, 2, 3] as Dir[]).map((d): Bay[] => {
    const { n, garden } = c.walls[d];
    if (garden) return gardenFills(n, kind, rng).map((fill) => ({ fill }));
    if (kind === 'machiya' && d === 0) return Array.from({ length: n }, () => ({ fill: 'lattice' as Fill }));
    // a cottage's front without a veranda is still its rooms' paper front
    if (kind === 'koya' && d === 0) return Array.from({ length: n }, () => ({ fill: 'shoji' as Fill }));
    return Array.from({ length: n }, () => ({ fill: c.solid as Fill }));
  }) as [Bay[], Bay[], Bay[], Bay[]];

  // ---------- the main entrance ----------
  const front = walls[0], nf = front.length, bw0 = c.walls[0].bw;
  const door = kind === 'koya' && nf >= 3 ? Math.floor(nf / 2) : c.doorEnd === 'left' ? 0 : nf - 1;
  const main: DoorType = kind === 'minka' ? 'odo' : kind === 'machiya' || kind === 'sukiya' ? 'koshido'
    : kind === 'chashitsu' ? 'nijiri' : choose(rng, [['shojido', 0.5], ['plankdoor', 0.5]]);
  front[door] = { fill: kind === 'machiya' ? 'lattice' : c.solid, hole: doorHole(main, bw0, c, rng) };
  // a tea hut sets a small window over its crawl-in door (on a one-bay front, the only window there is)
  if (main === 'nijiri') {
    const h = front[door].hole!, y0 = h.y1 + 0.12, y1 = c.head - 0.06;
    if (y1 - y0 >= 0.16) front[door].above = { type: 'shitaji', w: Math.min(0.42, bw0 * 0.6), y0, y1: Math.min(y1, y0 + 0.34), dx: h.dx * 0.5 };
  }
  // a farmhouse's earth-floored work room (doma) is solid wall with a big lattice window beside the door
  if (kind === 'minka' && nf >= 4) {
    const k = door === 0 ? 1 : nf - 2;
    front[k] = { fill: c.solid, hole: windowHole('koshi', bw0, c, rng) };
  }

  // ---------- a second door ----------
  const plain = (d: Dir, i: number, type: DoorType = 'plankdoor') => {
    const w = walls[d];
    if (i >= 0 && i < w.length && !w[i].hole && (w[i].fill === 'plaster' || w[i].fill === 'board')) w[i] = { fill: w[i].fill, hole: doorHole(type, c.walls[d].bw, c, rng) };
  };
  if (kind === 'minka' && rng() < 0.75) {
    // the kitchen door, on the end wall by the doma, near the front
    const d: Dir = c.doorEnd === 'left' ? 3 : 1;
    plain(d, frontBay(d, walls[d].length));
  } else if ((kind === 'sukiya' && rng() < 0.5) || (kind === 'koya' && rng() < 0.35) || (kind === 'machiya' && rng() < 0.6)) {
    const n = walls[2].length;
    plain(2, n >= 3 ? 1 + Math.floor(rng() * (n - 2)) : Math.floor(rng() * n));
  } else if (kind === 'chashitsu' && rng() < 0.45) {
    // the guest entrance (kinin-guchi): upright paper doors on a side
    const d: Dir = rng() < 0.5 ? 1 : 3;
    if (!c.walls[d].garden && walls[d].length >= 2) plain(d, Math.floor(rng() * walls[d].length), 'shojido');
  }

  // ---------- windows ----------
  let round = kind === 'sukiya' ? rng() < 0.4 : kind === 'chashitsu' ? rng() < 0.35 : false;
  ([0, 1, 2, 3] as Dir[]).forEach((d) => {
    const w = walls[d], n = w.length, bw = c.walls[d].bw;
    const cands = w.map((b, i) => (!b.hole && (b.fill === 'plaster' || b.fill === 'board') ? i : -1)).filter((i) => i >= 0);
    if (!cands.length) return;
    // a townhouse's side walls are party walls: just a small high window toward the back
    if (kind === 'machiya' && d % 2 === 1) {
      const i = backBay(d, n);
      if (cands.includes(i)) w[i] = { fill: w[i].fill, hole: windowHole('taka', bw, c, rng) };
      return;
    }
    // (doors don't use up a wall's windows: a door alone still leaves the rest of the wall blank)
    const holes = w.filter((b) => (b.hole && !isDoor(b.hole)) || b.above).length, blank = !w.some((b) => b.above || (isOpening(b) && !isDoor(b.hole)));
    // (outside a tea hut, no more than every other bay, so windows keep wall between them)
    const most = kind === 'chashitsu' ? cands.length : Math.ceil(cands.length / 2);
    const k = Math.min(most, Math.max(blank ? 1 : 0, Math.round(n * DENSITY[kind]) - holes));
    if (k <= 0) return;
    const type = pickWindow(kind, rng);
    const chosen = spread(cands, k, n, kind, rng);
    // one round window per house at most, on an end wall: the window nearest the wall's middle
    const mid = round && d % 2 === 1 ? chosen.reduce((a, b) => (Math.abs(b - (n - 1) / 2) < Math.abs(a - (n - 1) / 2) ? b : a)) : -1;
    for (const i of chosen) {
      let t = kind === 'chashitsu' ? pickWindow(kind, rng) : type;
      if (i === mid) { t = 'round'; round = false; }
      w[i] = { fill: w[i].fill, hole: windowHole(t, bw, c, rng) };
    }
  });
  return walls;
}

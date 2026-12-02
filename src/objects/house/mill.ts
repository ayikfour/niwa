import type { Rng } from '../build';
import { TUNE } from '../../tune';
import type { Block, BlockDefaults } from './blocks';
import { APRON_NEAR, APRON_REACH, APRON_SHARED, BASE_OUT, HARVEST, LANTERN, MAX_STEPS, STEP_DEEP, STEP_RISE, stepsReach, tileX, wallLen, wallMid, type Apron } from './kura';
import type { Dir, Roof } from './plan';
import { STILL, type Edge, type HouseSite, type WheelSpot } from './site';

/**
 * The watermill (suisha-goya): a low gabled workshop in the townhouse's own timber, boards and white plaster, a broad
 * wheel turning in the water beside it, its outer bearing in a little roofed box on a pier.
 *
 * Characters, drawn first from the seed: boards (lapped boards under battens from the ground to the head, as a
 * townhouse's, a white band under the eaves) or half (white plaster panels over a board wainscot, the wheel's wall all
 * boards); a tile roof or cedar shingles, its gables white between the timbers, the purlins' ends and bargeboards
 * showing under deep verges.
 *
 * Two to six tiles across its front, two or three deep. Where it stands decides the rest (HouseSite, as a house's):
 * - the wheel goes on the side with the water, the one it runs best along; a run long enough takes two or three
 *   wheels in a row. Its axle is set by the water's height: a mill on a high bank hangs its wheel down to the water;
 * - where higher water lies just upstream, a flume on trestles brings it to the wheel from above;
 * - the bank along the wheel's side is walled in stone, boulders along its edge;
 * - with no water left (dug away since) the wheel stands idle on dry ground, if there's room for it;
 * - the door goes where a path comes, never on the wheel's side, nor onto water, the rim, a bank or a building;
 * - across a level step it stands on its highest ground, a stone base built up under its low side;
 * - on damp ground its stones and its wheel grow mossy;
 * - rice fields round it: what it works on through the autumn, stacked outside.
 *
 * Its own frame: the lot centred at the origin, the front +Z. Pure data, in ken (`scale` tiles per ken), but for the
 * wheels, in world units; built by millMesh.
 */

export type MillCharacter = 'boards' | 'half';
/** A wheel: its middle along its side (world units from the lot's middle), the water's surface relative to the floor base, and the water's run there as planned. */
export interface MillWheel { x: number; dy: number; flow: number }
/** A barred window in a side's frame (x along the wall, y its sill). */
export interface MillWindow { d: Dir; x: number; y: number; w: number; h: number }

export interface MillPlan {
  character: MillCharacter;
  tw: number;
  td: number;
  scale: number;
  fw: number;
  fd: number;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  base: number;
  under: number;
  plate: number;
  roof: Roof;
  ridgeX: boolean;
  /** The ridge's height (ken), and the top of the walls' openings, under the white band (the head rail). */
  ridge: number;
  head: number;
  /** A door in a gable end has a small hood over it: its top at the wall (0: none, the eaves cover it). */
  hood: number;
  /** How damp its ground is (0..1): moss on its stones and its wheel. */
  damp: number;
  door: { d: Dir; x: number; w: number; h: number; steps: number; ground: number };
  windows: MillWindow[];
  /** The wheels' side (null: none), the wheels in a row along it, and whether they stand on dry ground. */
  wheelSide: Dir | null;
  wheels: MillWheel[];
  dry: boolean;
  /** The flume: from the higher water at x0 (along the wheel's side, world units) to the wheel nearest it; the water's height there. */
  flume: { wheel: number; x0: number; y: number; up: 1 | -1 } | null;
  /** The skirt of boards round the foot of the walls: up to here. */
  skirt: number;
  aprons: Apron[];
  flank: { x: number; z: number; ground: number }[];
  lantern: { x: number; y: number; z: number; r: number; h: number; cap: number; cord: number };
  bales: number;
  nio: number;
  cart: boolean;
  rice: boolean;
  /** How late or early its miller keeps (0..1). */
  lag: number;
  roofTone: string;
  plaster: string;
  boards: string;
  timber: string;
  lattice: string;
}

type Weighted<T> = readonly (readonly [T, number])[];
function choose<T>(rng: Rng, options: Weighted<T>): T {
  let total = 0;
  for (const [, w] of options) total += w;
  let r = rng() * total;
  for (const [v, w] of options) if ((r -= w) <= 0) return v;
  return options[options.length - 1][0];
}

export const MILL_DEFAULTS: BlockDefaults = { w: 3, d: 2, h: 1 };
export const MILL_FRONT = [2, 6] as const, MILL_DEPTH = [2, 3] as const;
/**
 * Measures (ken): the floor, the walls' top, the eaves and verges, the roof's thickness and pitch (eased on a deep mill:
 * its ridge no higher over the walls than `rise`), the head of its openings under the white band, the wainscot's top
 * over the floor, the door, a window and its sill over the floor. Heights never come from the seed.
 */
export const MILL = { base: 0.26, plate: 2.02, eave: 0.42, verge: 0.4, thick: 0.1, slope: 0.58, rise: 1.02, band: 0.36, skirt: 0.62, door: [0.92, 1.1] as const, window: [0.62, 0.56] as const, sill: 0.74 };
/** How far the walls stand in from the lot's edge (room for the eaves). */
export const MILL_SIDE = 0.5;
/**
 * The wheel (world units): its rim, its paddles' tips, how deep they dip, half its thickness, how far its middle
 * stands out from the lot's edge, half the water it needs along the bank, and how far apart wheels in a row stand.
 */
export const WHEEL = { r: 0.82, tip: 0.86, dip: 0.2, half: 0.2, out: 0.38, reach: 0.82, pitch: 2, most: 3 };
/** The highest and lowest water a wheel will stand in, relative to the mill's floor base. */
export const WATER_RANGE = [-1.15, 0.2] as const;
/** A wheel's axle over its water; and over dry ground, standing idle. */
export const axleOver = WHEEL.tip - WHEEL.dip;
/** Higher water this much above the wheel's (at least) feeds it by a flume from as far upstream as this. */
export const HEAD_MIN = 0.45, HEAD_FAR = 3.2;
/** The flume's channel falls this much from the water it takes to the wheel. */
export const FLUME_FALL = 0.06;

/** The wheels a run of spots takes: evenly spaced over it, each with the water of the spot nearest. */
export function wheelsFor(run: WheelSpot[]): MillWheel[] {
  if (!run.length) return [];
  const t0 = run[0].x, t1 = run[run.length - 1].x, m = Math.min(WHEEL.most, Math.floor((t1 - t0) / WHEEL.pitch + 1e-6) + 1);
  const gap = m > 1 ? Math.min(WHEEL.pitch * 1.15, (t1 - t0) / (m - 1)) : 0;
  return Array.from({ length: m }, (_, k) => {
    const x = (t0 + t1) / 2 + (k - (m - 1) / 2) * gap;
    const s = run.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a));
    return { x, dy: s.dy, flow: s.flow };
  });
}
/** Spots next to each other make one run (the same stretch of water). */
export function wheelRuns(spots: readonly WheelSpot[]): WheelSpot[][] {
  const runs: WheelSpot[][] = [];
  for (const s of spots) {
    const r = runs[runs.length - 1], p = r?.[r.length - 1];
    if (p && s.x - p.x < 0.55 && Math.abs(s.dy - p.dy) < 0.08) r.push(s); else runs.push([s]);
  }
  return runs;
}

export function planMill(rng: Rng, block: Pick<Block, 'w' | 'd'> = MILL_DEFAULTS, site?: HouseSite, scale = TUNE.buildings.houseScale): MillPlan {
  const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));
  const tw = clamp(block.w, MILL_FRONT), td = clamp(block.d, MILL_DEPTH), fw = tw / scale, fd = td / scale;
  // ---------- character: every roll first, so a resize or a new neighbour keeps the mill ----------
  const character = choose<MillCharacter>(rng, [['half', 0.62], ['boards', 0.38]]), tiled = rng() < 0.65;
  // (the townhouse's own colours: town.ts)
  const timber = choose(rng, [['#3a2c24', 0.6], ['#46342a', 0.4]]), boards = choose(rng, [['#8c6c52', 0.5], ['#7a5c46', 0.3], ['#94765a', 0.2]]);
  const plaster = choose(rng, [['#f2eee4', 0.7], ['#ebe5d6', 0.3]]), roofTone = tiled ? choose(rng, [['#bca5a3', 0.6], ['#aa9593', 0.4]]) : choose(rng, [['#8aa6d6', 0.6], ['#7d98c8', 0.4]]);
  const lattice = rng() < 0.3 ? '#7a3a28' : '#6a4a34', winRoll = rng(), lag = rng(), squareRoll = rng();
  const damp = site?.environment?.length ? site.environment.reduce((a, e) => a + Math.max(e.moisture, e.shade * 0.7), 0) / site.environment.length : 0.35;

  // ---------- the body and its roof ----------
  const hw = fw / 2 - MILL_SIDE, hd = fd / 2 - MILL_SIDE, cx = 0, cz = 0;
  const ridgeX = tw === td ? squareRoll < 0.5 : tw > td, bs = ridgeX ? hd : hw;
  const { base, plate, eave, verge, thick } = MILL, head = plate - MILL.band;
  const slope = Math.min(MILL.slope, MILL.rise / bs) * TUNE.buildings.roofPitch;
  const roof: Roof = { form: 'kirizuma', mat: tiled ? 'kawara' : 'shingle', slope, eave, verges: [verge, verge], sori: 0, lift: 0, thick, hip: 0, ridgeX, slats: false };
  const ridge = plate + slope * bs;

  // ---------- the wheels: the side whose water runs best ----------
  const sides = site?.sides, geo = { cx, cz, hw, hd, scale };
  const edge = (d: Dir): Edge[] => sides?.[d].tiles ?? [];
  const tilesOf = (d: Dir) => (d % 2 === 0 ? tw : td);
  const pathShare = (d: Dir) => edge(d).filter((e) => e === 'path').length / tilesOf(d);
  let wheelSide: Dir | null = null, wheels: MillWheel[] = [], run: WheelSpot[] = [], dry = false;
  if (!site) { wheelSide = 1; wheels = [{ x: 0, dy: WHEEL.dip + 0.03, flow: 0.6 }]; } // (the menu's picture: standing on its ground)
  else {
    let best = -Infinity;
    for (const d of [0, 1, 2, 3] as Dir[]) for (const r of wheelRuns(sides![d].wheels ?? [])) {
      const w = wheelsFor(r), flow = w.reduce((a, b) => a + Math.abs(b.flow), 0) / w.length;
      const score = Math.min(1, flow) * 4 + w.length + (r.some((s) => s.head) ? 1.5 : 0) - pathShare(d) * 2 - (d === 0 ? 0.4 : 0);
      if (score > best) { best = score; wheelSide = d; wheels = w; run = r; }
    }
    if (wheelSide === null) {
      // no water left: the wheel stands idle where there's level, free ground for it, away from any path
      const room = (d: Dir) => edge(d).every((e) => e === 'open' || e === 'garden') && (sides![d].terrain ?? []).every((t) => Math.abs(t.height) < 0.2);
      const d = ([1, 3, 2, 0] as Dir[]).find(room);
      if (d !== undefined) { wheelSide = d; wheels = [{ x: 0, dy: WHEEL.dip + 0.03, flow: 0 }]; dry = true; }
    }
  }
  // the flume: from the higher water upstream to the wheel nearest it
  let flume: MillPlan['flume'] = null;
  const fed = run.filter((s) => s.head);
  if (fed.length && wheels.length) {
    const up = Math.sign(fed[0].head!.x - fed[0].x) as 1 | -1, k = up > 0 ? wheels.length - 1 : 0;
    const s = fed.reduce((a, b) => (Math.abs(b.x - wheels[k].x) < Math.abs(a.x - wheels[k].x) ? b : a));
    if ((s.head!.x - wheels[k].x) * up > WHEEL.tip + 0.1) flume = { wheel: k, x0: s.head!.x, y: s.head!.y, up };
  }

  // ---------- the door: where a path comes, else the front; never the wheel's side ----------
  const under = Math.max(0, ...(site?.under ?? [0])) / scale;
  const groundOut = (d: Dir, t: number) => (sides?.[d].terrain?.[t]?.height ?? 0) / scale;
  const blocked = (e: Edge) => e === 'water' || e === 'rim' || e === 'house' || e === 'building';
  const [dw, dh] = MILL.door;
  // (its two leaves slide apart: room for half of it either side)
  const doorX = (d: Dir, t: number) => { const lim = Math.max(0, wallLen(geo, d) / 2 - dw - 0.1); return Math.max(-lim, Math.min(lim, tileX(geo, d, t, tilesOf(d)))); };
  const stepsFor = (g: number) => {
    const n = Math.max(1, Math.ceil((base - g) / STEP_RISE - 1e-6));
    return n <= MAX_STEPS && BASE_OUT + n * STEP_DEEP <= stepsReach({ scale }, MILL_SIDE) + 1e-6 ? n : -1;
  };
  type Cand = { d: Dir; x: number; steps: number; ground: number; score: number };
  const cands: Cand[] = [], last: Cand[] = [];
  for (const d of [0, 2, 1, 3] as Dir[]) for (let t = 0; t < tilesOf(d); t++) {
    const n = tilesOf(d), e = edge(d)[t] ?? 'open', x = doorX(d, t), mid = Math.abs(t + 0.5 - n / 2);
    const g = Math.min(0, groundOut(d, t)), c = { d, x, ground: g, score: (d === 0 ? 3 : d === 2 ? 2 : 1) - mid * 0.6 };
    last.push({ ...c, steps: Math.min(MAX_STEPS, Math.max(1, Math.ceil((base - g) / STEP_RISE - 1e-6))), score: c.score - (d === wheelSide ? 50 : 0) - (blocked(e) ? 20 : 0) - (groundOut(d, t) > base - 0.02 ? 10 : 0) });
    if (d === wheelSide || (site && blocked(e)) || (site && groundOut(d, t) > base - 0.02)) continue;
    const steps = stepsFor(g);
    if (steps < 0) continue;
    cands.push({ ...c, steps, score: c.score + (e === 'path' ? 10 : 0) - steps * 0.1 });
  }
  const top = (cands.length ? cands : last).sort((a, b) => b.score - a.score)[0];
  const door = { d: top.d, x: top.x, w: dw, h: dh, steps: top.steps, ground: top.ground };
  // (a gable end: no eaves over it)
  const hood = (door.d % 2 === 1) === ridgeX ? base + dh + 0.3 : 0;

  // ---------- windows: lattices, in the bays between the posts, clear of the door's leaves and the axles ----------
  const [ww, wh] = MILL.window, windows: MillWindow[] = [];
  for (const d of [0, 1, 2, 3] as Dir[]) {
    if (site && edge(d).length && edge(d).every((e) => e === 'house' || e === 'building')) continue;
    const L = wallLen(geo, d), n = millBays(L), free: number[] = [];
    for (let k = 0; k < n; k++) {
      const x = -L / 2 + L * (k + 0.5) / n;
      if (d === door.d && Math.abs(x - door.x) < door.w + ww / 2 + 0.1) continue;
      if (d === wheelSide && wheels.some((w) => Math.abs(x - w.x / scale + wallMid(geo, d)) < ww / 2 + 0.3)) continue;
      free.push(x);
    }
    // (about every other bay, never two side by side on a short wall)
    free.forEach((x, i) => { if (free.length === 1 || i % 2 === (winRoll < 0.5 ? 0 : 1)) windows.push({ d, x, y: base + MILL.sill, w: ww, h: wh }); });
  }

  // ---------- aprons: free, level ground just outside the lot, where the season's things stand ----------
  const runs: (Apron & { score: number })[] = [], free = (e: Edge) => e === 'open' || e === 'garden';
  for (const d of [0, 1, 2, 3] as Dir[]) {
    if (d === wheelSide) continue;
    const n = tilesOf(d), tiles = site ? edge(d) : Array.from({ length: n }, (): Edge => 'open');
    const span = (t: number): [number, number] => [tileX(geo, d, t, n) - 0.5 / scale, tileX(geo, d, t, n) + 0.5 / scale];
    const keep: [number, number][] = door.d === d ? [[door.x - door.w / 2 - 0.35, door.x + door.w / 2 + 0.35]] : [];
    const ok = tiles.map((e, t) => free(e) && Math.abs(groundOut(d, t)) <= 0.25 && !keep.some(([a, b]) => span(t)[0] < b && a < span(t)[1]));
    for (let t = 0; t < n; t++) {
      if (!ok[t]) continue;
      let u = t;
      while (u + 1 < n && ok[u + 1]) u++;
      const x0 = span(t)[0], x1 = span(u)[1], ground = Math.min(...tiles.slice(t, u + 1).map((_, k) => groundOut(d, t + k)));
      const front: -1 | 1 = d === 1 ? -1 : 1;
      const toward: -1 | 1 = d === door.d ? (door.x < (x0 + x1) / 2 ? -1 : 1) : door.d === 2 ? (-front as -1 | 1) : front;
      const shared = !!sides?.[d].crowded?.slice(t, u + 1).some(Boolean);
      runs.push({ d, x0, x1, z0: APRON_NEAR, z1: MILL_SIDE + (shared ? APRON_SHARED : APRON_REACH) / scale, ground, toward, score: (x1 - x0) + (d === door.d ? 0.5 : 0) });
      t = u;
    }
  }
  runs.sort((a, b) => b.score - a.score);
  const aprons: Apron[] = runs.slice(0, 1).concat(runs.filter((r) => runs[0] && r.d !== runs[0].d).slice(0, 1)).map(({ score: _, ...a }) => a);
  const flank: MillPlan['flank'] = [];
  for (const sx of [-1, 1]) {
    const x = door.x + sx * (door.w / 2 + 0.62), n = tilesOf(door.d), z = MILL_SIDE + 0.05;
    const t = Math.floor((x + wallMid(geo, door.d)) * scale + n / 2);
    if (t < 0 || t >= n) continue;
    if (site && (blocked(edge(door.d)[t]) || edge(door.d)[t] === 'path' || Math.abs(groundOut(door.d, t)) > 0.25)) continue;
    flank.push({ x, z, ground: Math.min(0, groundOut(door.d, t)) });
  }
  // the lantern: out under the eaves' edge, beside the door
  const { r, h, cap, cord } = LANTERN, sx = door.x > 0 ? -1 : 1;
  const lantern = { x: door.x + sx * (door.w / 2 + 0.3), y: plate - slope * eave - thick - cord - cap - h / 2 - 0.1, z: eave + 0.1, r, h, cap, cord };

  const paddy = site?.paddy ?? { rice: 0, reaped: 0 };
  return {
    character, tw, td, scale, fw, fd, cx, cz, hw, hd, base, under, plate, roof, ridgeX, ridge, head, hood, damp, door, windows, wheelSide, wheels, dry, flume,
    skirt: base + MILL.skirt, aprons, flank, lantern,
    bales: paddy.rice > 0 ? Math.min(HARVEST.most, HARVEST.farm + Math.floor(paddy.reaped / HARVEST.per)) : HARVEST.town,
    nio: paddy.reaped >= HARVEST.nioFrom ? Math.min(3, 1 + Math.floor(paddy.reaped / HARVEST.nioPer)) : 0,
    cart: paddy.reaped >= HARVEST.cartFrom, rice: paddy.rice > 0, lag,
    roofTone, plaster, boards, timber, lattice,
  };
}

/** How many bays (between posts) a wall this long has. */
export function millBays(len: number) { return Math.max(2, Math.round(len / 1.02)); }
/** Whether a plan's wheels have water that turns them (or a flume to). */
export const millRuns = (p: Pick<MillPlan, 'wheels' | 'dry' | 'flume'>) => !p.dry && (!!p.flume || p.wheels.some((w) => Math.abs(w.flow) >= STILL));

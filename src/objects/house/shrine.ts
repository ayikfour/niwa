import type { Rng } from '../build';
import { TUNE } from '../../tune';
import type { Block, BlockDefaults } from './blocks';
import type { HouseSite } from './site';
import type { RoofMat } from './plan';

/**
 * The shrine (jinja): a hall on a raised floor, a railed veranda round it, its roof brought forward over the steps on
 * two posts, under it the straw rope, the bell and its cord, the offering box before the doors. Built in the townhouse's
 * own timber, white plaster, lattice and tile (or cedar shingles); what makes it a shrine is its parts.
 *
 * Two tiles across it is a wayside shrine (hokora): one bay on a tall stone base, all of it small. From three it is a
 * hall of three bays, then five.
 *
 * Forms, drawn first from the seed:
 * - nagare: a gable roof, its ridge along the front; the middle of its front slope sweeps on down over the steps;
 * - irimoya: a hip-and-gable roof, a cusped gable (karahafu) over the steps;
 * - kasuga: the gable faces the front, a pent canopy under it over the steps (three tiles across at most: a wider
 *   hall's gable would be out of scale; it takes the nagare roof there).
 *
 * The land round it decides whom it is for (see `dedication`), which colours its timber:
 * - inari: rice fields round it. Vermilion;
 * - forest: trees all round it. Weathered grey boards, shingles, mossy stones;
 * - benten: water along much of its lot. Lacquered rails, white snakes; steps down to the water where it fronts on it;
 * - village: anywhere else. The townhouse's dark timber and white plaster.
 *
 * On a slope the hall keeps the high ground: the court lies at its own level below, stone stairs up to the hall's
 * terrace, the guardians at their head; and steps lead on down where the ground falls away before the lot. Its way and
 * gates move over to meet a path that comes up off the middle. With its front shut in (water, the rim, a bank or a
 * building) and a path at its back, it stands the other way round. The stoutest tree close by wears its rope.
 *
 * Its own frame: the lot centred at the origin, the front +Z. Pure data, in ken (`scale` tiles per ken); built by
 * shrineMesh.
 */

export type ShrineForm = 'nagare' | 'irimoya' | 'kasuga';
export type Dedication = 'village' | 'inari' | 'forest' | 'benten';

export interface ShrinePlan {
  form: ShrineForm;
  dedication: Dedication;
  /** A wayside shrine: one bay, small. */
  mini: boolean;
  tw: number;
  td: number;
  scale: number;
  fw: number;
  fd: number;
  /** The hall's middle and half sizes (its walls). */
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  /** The stone base's top, the floor, the head rail over the doors, the walls' top. */
  base: number;
  floor: number;
  head: number;
  plate: number;
  under: number;
  /** How far the veranda stands out (front and sides), and the stone base past it. */
  veranda: number;
  apron: number;
  /** Over the steps (z from the front wall): the posts, the canopy's edge and its top there (a karahafu's: at its eaves); half the width between the posts. */
  porch: { post: number; edge: number; canopy: number; half: number };
  /** The steps: how many, each one's depth, half their width; their foot's z from the front wall. */
  steps: { n: number; deep: number; half: number; foot: number };
  /** Bays across the front (odd) and along each side. */
  bays: number;
  sideBays: number;
  roof: { mat: RoofMat; thick: number; eave: number; verge: number; ridge: number; slope: number; sori: number; lift: number; a: number; b: number };
  /** Crossed finials at the ridge's ends, and logs across it (0: a tile ridge with end tiles). */
  chigi: boolean;
  logs: number;
  timber: string;
  plaster: string;
  boards: string;
  lattice: string;
  roofTone: string;
  /** The rails and canopy posts: the timber's colour, or lacquered. */
  rail: string;
  /** How damp its ground is (0..1): moss on its stones. */
  damp: number;
  lag: number;
  /** Which way it faces: the lot's front, or (2) its back. */
  face: 0 | 2;
  /** The court before it (absent: no room for one). */
  court?: Court;
  feast: Feast;
  /** Steps down before the lot, where the ground falls away there. */
  out: Flight | null;
  /** Its sacred tree's trunk (world units, in its own frame). */
  tree?: HouseSite['tree'];
  /** The sanctuary (honden) behind the hall: a small shrine of its own, its middle's z, built larger by `scale`. */
  inner?: { plan: ShrinePlan; z: number; scale: number };
}
/**
 * The court: its ground from z0 to z1 (half as wide as `half`), the paved way up its middle, the gates over it, stone
 * lanterns, a pair of guardians either side of the hall's axis (x: how far out), a fence round it, and, where there's room, the
 * basin to rinse the hands at (under a roof on a wide lot) on one side and the rack of votive plaques on the other.
 */
/**
 * Where its year is set out (ken): the lines along the court's sides that banners stand and lanterns hang on (`y`: its
 * ground), the banners on them, the ground before the hall either side of the porch (`w` wide), the summer bower
 * over the way (its middle, half its width, how long and high) and pots of hydrangeas (`r` across), the winter fire; and how big its festival is (0–3, by the houses round it).
 */
export interface Feast {
  tier: 0 | 1 | 2 | 3;
  rails: { x: number; z0: number; z1: number; y: number }[];
  banners: { x: number; y: number; z: number }[];
  offer: { x: number; y: number; z: number; w: number }[];
  bower: { x: number; y: number; z: number; half: number; long: number; h: number } | null;
  pots: { x: number; y: number; z: number; r: number }[];
  fire: { x: number; y: number; z: number } | null;
}
/** Stone stairs: `n` treads from z0 (their top, at y0) to z1 (their foot, at y1); `water`: a broad landing down into water, its last tread just over it. */
export interface Flight { z0: number; z1: number; y0: number; y1: number; n: number; water?: boolean }
export interface Court {
  z0: number; z1: number; half: number;
  way: number;
  gates: { z: number; half: number; h: number; r: number }[];
  style: 'vermilion' | 'timber' | 'stone';
  lanterns: { x: number; z: number; scale: number }[];
  guardians: { x: number; z: number; scale: number; y: number } | null;
  fence: number;
  /** The way's and gates' middle (x), where they meet a path off the middle, and where the way crosses over to it (z). */
  x: number;
  bend: number;
  /** The hall's terrace ends at `terrace` (z1: no step); the court lies at `level` (≤ 0) before it, `stairs` down to it. */
  terrace: number;
  level: number;
  stairs: Flight | null;
  basin: { x: number; z: number; roofed: boolean } | null;
  rack: { x: number; z: number } | null;
}

type Weighted<T> = readonly (readonly [T, number])[];
function choose<T>(rng: Rng, options: Weighted<T>): T {
  let total = 0;
  for (const [, w] of options) total += w;
  let r = rng() * total;
  for (const [v, w] of options) if ((r -= w) <= 0) return v;
  return options[options.length - 1][0];
}

export const SHRINE_DEFAULTS: BlockDefaults = { w: 3, d: 4, h: 1, longest: 7 };
export const SHRINE_FRONT = [2, 5] as const, SHRINE_DEPTH = [2, 7] as const;
/** How deep a hall's own ground is, a wayside shrine's, and the sanctuary's behind a hall (tiles): the rest before it is its court. */
export const HALL_DEEP = 3, MINI_DEEP = 2, INNER_DEEP = 2, INNER_FROM = 7, INNER_SCALE = 1.3;
/** The summer bower: how long at least and at most, how high, and how far from the hall's steps. */
export const BOWER = { least: 0.6, longest: 2.2, h: 2.1, off: 0.35 };
/** Heights (ken) over the ground, never from the seed: a hall's, and a wayside shrine's. */
export const HALL = { base: 0.16, floor: 0.7, head: 1.96, plate: 2.44, veranda: 0.38, eave: 0.44, back: 0.44, apron: 0.06, steps: 4, deep: 0.16, post: 0.11 };
export const MINI = { base: 0.5, floor: 0.84, head: 1.68, plate: 1.95, veranda: 0.2, eave: 0.34, back: 0.32, apron: 0.1, steps: 3, deep: 0.13, post: 0.075 };
/** The roof's fall: how steep at the ridge, and where the swept front ends. */
export const FALL = { top: 0.8, end: 0.2 };
/** How far past the front wall the swept roof's whole width comes (over the veranda); its middle comes on over the steps. */
export const FRONT_EAVE = 0.5;
/** Room kept between the roof and the lot's edge. */
export const LOT = 0.04;
/** Rice fields (tiles within reach) that make it an Inari shrine; the trees close round it (within this many tiles of its lot) that make it the forest's. */
export const INARI_RICE = 12, FOREST_TREES = 5, TREE_REACH = 2.5;
/** How far round it (tiles) its village reaches, and the houses that make each tier of its festival. */
export const VILLAGE_REACH = 12, TIER_HOUSES = [2, 5, 8] as const;
/** Share of its lot's edge along water (and at least this many tiles) that makes it Benten's. */
export const BENTEN_SHARE = 0.34, BENTEN_LEAST = 4;
/** Stone stairs (ken): the most a step rises, a tread's depth, how far steps may reach out before the lot; a drop too small for any. */
export const STAIR = { rise: 0.25, deep: 0.19, reach: 0.74, least: 0.12 };
/** A landing on water: how far it reaches out and starts in from the lot's front, its treads' depth, how far its last one stands over the water, how much wider than the way it is (each side). */
export const LANDING = { out: 1.2, in: 0.5, deep: 0.34, over: 0.05, wide: 0.5 };
export const VERMILION = '#a8452f';

/** A hip or gable roof sits this much over the wall plate (its sag must clear the beam); how far a karahafu swells, and its board's depth. */
export const ON = 0.1, SWELL = 0.5, KARA_THICK = 0.09;
/** The camera looks down at 30°, corner on: what a roof's edge hides of the wall behind it, per unit it stands out. */
export const HIDES = 0.5 / 0.6124;
/** How much of the doors (under the canopy), of the front either side of it, and of the side walls shows to the camera (shares of floor to head). */
export function sight(p: ShrinePlan) {
  const R = p.roof, share = (y: number) => Math.max(0, Math.min(1, (y - p.floor) / (p.head - p.floor)));
  const canopy = p.form === 'irimoya' ? p.porch.canopy + SWELL - 2 * KARA_THICK : p.porch.canopy - (p.form === 'nagare' ? R.thick : CANOPY_THICK);
  const under = (o: number, rise: number) => p.plate + ON - R.slope * rise - R.thick - HIDES * o;
  const run = p.mini ? p.porch.edge : FRONT_EAVE;
  return {
    doors: share(canopy - HIDES * p.porch.edge),
    front: share(p.form === 'nagare' ? R.ridge - fall(R, p.hd + run) - R.thick - HIDES * run : p.form === 'irimoya' ? under(R.eave, R.eave) : p.plate),
    sides: share(p.form === 'nagare' ? p.plate : under(R.eave, R.eave)),
  };
}
/** A pent canopy's thickness. */
export const CANOPY_THICK = 0.1;
/** How far the swept roof has fallen `s` from its ridge. */
export const fall = (r: { a: number; b: number }, s: number) => r.a * s - r.b * s * s;

/** Whom the land round a lot makes its shrine for. */
export function dedicationOf(site?: HouseSite): Dedication {
  const round = site ? site.sides.flatMap((d) => d.tiles) : [], wet = round.filter((e) => e === 'water').length;
  return (site?.paddy?.rice ?? 0) >= INARI_RICE ? 'inari' : wet >= BENTEN_LEAST && wet >= round.length * BENTEN_SHARE ? 'benten' : (site?.trees ?? 0) >= FOREST_TREES ? 'forest' : 'village';
}
/** A site as seen from the lot's other end. */
function turned(site: HouseSite): HouseSite {
  const [a, b, c, d] = site.sides;
  return { ...site, sides: [c, d, a, b], under: site.under && [...site.under].reverse(), environment: site.environment && [...site.environment].reverse(),
    tree: site.tree && { ...site.tree, x: -site.tree.x, z: -site.tree.z } };
}
/** Whether a way in could start at a side: its middle neither shut in nor up a bank. */
function openAt(site: HouseSite, d: 0 | 2) {
  const { tiles, terrain } = site.sides[d], n = tiles.length;
  return [Math.floor((n - 1) / 2), Math.ceil((n - 1) / 2)].some((t) => !['rim', 'house', 'building', 'water'].includes(tiles[t]) && (terrain?.[t]?.height ?? 0) < 0.3);
}
export function planShrine(rng: Rng, block: Pick<Block, 'w' | 'd'> = SHRINE_DEFAULTS, site?: HouseSite, scale = TUNE.buildings.houseScale): ShrinePlan {
  const face = site && !openAt(site, 0) && openAt(site, 2) && site.sides[2].tiles.includes('path') ? 2 : 0;
  return { ...layOut(rng, block, site && face ? turned(site) : site, scale), face };
}
function layOut(rng: Rng, block: Pick<Block, 'w' | 'd'> = SHRINE_DEFAULTS, site?: HouseSite, scale = TUNE.buildings.houseScale, as?: Pick<ShrinePlan, 'dedication'> & { mat: RoofMat }): ShrinePlan {
  const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.max(lo, Math.min(hi, v));
  const tw = clamp(block.w, SHRINE_FRONT), td = clamp(block.d, SHRINE_DEPTH), fw = tw / scale, fd = td / scale, mini = tw === 2, M = mini ? MINI : HALL;
  // ---------- character: every roll first, so a resize or a new neighbour keeps the shrine ----------
  const rolled = choose<ShrineForm>(rng, [['nagare', 0.42], ['irimoya', 0.33], ['kasuga', 0.25]]), tiled = rng() < 0.6, chigiRoll = rng(), logRoll = rng(), railRoll = rng();
  const dark = choose(rng, [['#3f3027', 0.6], ['#4b382c', 0.4]]), latticeRoll = rng(), plaster = choose(rng, [['#f2eee4', 0.7], ['#ebe5d6', 0.3]]);
  const tileTone = choose(rng, [['#bca5a3', 0.6], ['#aa9593', 0.4]]), shingleTone = choose(rng, [['#8aa6d6', 0.6], ['#7d98c8', 0.4]]), lag = rng(), gateRoll = rng(), handRoll = rng();
  const form: ShrineForm = as ? 'nagare' : (rolled === 'kasuga' && tw > 3) || (rolled === 'irimoya' && mini) ? 'nagare' : rolled;

  // ---------- whom it is for: what the land round it is ----------
  const env = site?.environment ?? [], mean = (f: (e: { moisture: number; shade: number }) => number) => (env.length ? env.reduce((s, e) => s + f(e), 0) / env.length : 0);
  const damp = env.length ? mean((e) => Math.max(e.moisture, e.shade * 0.7)) : 0.35;
  const dedication: Dedication = as ? as.dedication : dedicationOf(site);
  const mat: RoofMat = as ? as.mat : dedication === 'forest' ? 'shingle' : form === 'irimoya' || tiled ? 'kawara' : 'shingle';
  const timber = dedication === 'inari' ? VERMILION : dedication === 'forest' ? '#564839' : dark;
  const lattice = dedication === 'inari' ? '#6e3426' : dedication === 'forest' ? '#6b5a47' : latticeRoll < 0.4 || dedication === 'benten' ? '#7a3a28' : '#6a4a34';
  const boards = dedication === 'forest' ? '#84715d' : '#8c6c52';

  // ---------- the hall, at the back of the lot; its porch and steps before it ----------
  const half = fw / 2, hw = mini ? 0.72 : half - Math.max(M.eave, M.veranda + M.apron) - LOT, deep = td >= 3;
  const edge = mini ? 0.62 : 0.95, hd = mini ? 0.56 : deep ? 1.06 : 0.74;
  // (the roof's back edge at the lot's, but a wayside shrine stands a little in from it)
  // (a deep lot keeps its back for the sanctuary)
  const behind = !mini && td >= INNER_FROM ? INNER_DEEP / scale : 0;
  const cz = mini ? -(edge - M.back) / 2 - (fd / 2 - MINI_DEEP / 2 / scale) : -fd / 2 + LOT + M.back + hd + behind, cx = 0;
  const post = edge - (mini ? 0.12 : 0.16), steps = { n: M.steps, deep: M.deep, half: mini ? 0.3 : 0.62, foot: 0 };
  steps.foot = M.veranda + steps.n * steps.deep;
  // (odd: the doors in the middle)
  const bays = mini ? 1 : tw >= 4 ? 5 : 3, sideBays = mini ? 1 : deep ? 2 : 1;

  // ---------- its roof ----------
  const pitch = TUNE.buildings.roofPitch, thick = mat === 'kawara' ? 0.11 : mini ? 0.12 : 0.17, eave = M.eave;
  let ridge: number, a = 0, b = 0, slope = 0, sori = 0.18, lift = 0;
  if (form === 'nagare') {
    // steep at the ridge, easing all the way to the swept edge
    const run = hd + edge, top = FALL.top * pitch;
    a = top; b = (top - FALL.end * pitch) / (2 * run);
    // (over the back wall, where the short back slope falls straight)
    ridge = M.plate + thick + a * hd + 0.03; lift = mini ? 0.04 : 0.1;
  } else {
    // (pitched by its span: the gable no taller than a house's)
    const span = form === 'kasuga' ? hw : hd;
    slope = Math.min(span < 0.8 && !mini ? 1.0 : 0.82, 1.02 / span) * pitch; lift = form === 'irimoya' ? 0.22 : 0;
    ridge = M.plate + slope * span;
  }
  // the canopy over the steps: high and short, so the doors behind it show (see `sight`)
  const canopy = form === 'nagare' ? ridge - fall({ a, b }, hd + edge) : form === 'irimoya' ? M.plate + ON - slope * eave - 0.14 : M.plate - (mini ? 0.1 : 0.16);
  const chigi = mat === 'shingle' ? chigiRoll < 0.8 : form !== 'irimoya' && chigiRoll < 0.3;
  // ---------- the ground before it: rows of the lot, and what lies past its front ----------
  const deepCourt = td - (mini ? MINI_DEEP : HALL_DEEP) - (behind ? INNER_DEEP : 0), foot = cz + hd + steps.foot, front = fd / 2;
  const rowTop = (j: number) => (site?.under ? -Math.min(...site.under.slice(j * tw, (j + 1) * tw)) / scale : 0), rowZ = (j: number) => -fd / 2 + j / scale;
  const way = mini ? 0.36 : 0.66, gateHalf = mini ? 0.52 : tw >= 4 ? 1.16 : 0.96, gateR = mini ? 0.075 : 0.12;
  // the way meets a path that comes up off the middle (as far over as the gate has room to go)
  const ahead = site?.sides[0], tileAt = (t: number) => (t + 0.5 - tw / 2) / scale, pathAt = (ahead?.tiles ?? []).map((e, t) => (e === 'path' ? tileAt(t) : NaN)).filter((x) => !Number.isNaN(x));
  let x = 0;
  if (deepCourt > 0 && pathAt.length && !pathAt.some((v) => Math.abs(v) < 0.1) && !(pathAt.some((v) => v < 0) && pathAt.some((v) => v > 0))) {
    const at = pathAt.reduce((a, v) => (Math.abs(v) < Math.abs(a) ? v : a)), room = half - 0.05 - gateHalf - gateR * 1.4 - 0.08;
    x = Math.max(-room, Math.min(room, at));
  }
  const ti = Math.max(0, Math.min(tw - 1, Math.floor((x * scale) + tw / 2))), outside = ahead?.terrain?.[ti];
  /** Steps down from `y0` before the lot, starting no nearer than `from`. */
  const flightOut = (y0: number, from: number): Flight | null => {
    if (outside?.water !== undefined) {
      // water: a broad landing down to it, every tread over the water (they'd be lost under it)
      const y1 = outside.water / scale + LANDING.over, drop = y0 - y1, n = Math.max(3, Math.ceil(drop / STAIR.rise - 1e-6)), z1 = front + LANDING.out;
      return drop < 0 ? null : { z0: Math.max(from, z1 - Math.max(n * LANDING.deep, LANDING.out + LANDING.in)), z1, y0, y1, n, water: true };
    }
    const y1 = outside && ahead!.tiles[ti] !== 'rim' ? outside.height / scale : y0, drop = y0 - y1;
    if (drop < STAIR.least || !outside?.clear) return null;
    const n = Math.max(1, Math.ceil(drop / STAIR.rise - 1e-6)), run = n * STAIR.deep, z1 = front + Math.min(STAIR.reach, run), z0 = Math.max(from, z1 - run);
    return (z1 - z0) / n < 0.07 ? null : { z0, z1, y0, y1, n };
  };

  // ---------- the court before it ----------
  let court: Court | undefined, out: Flight | null = null;
  if (deepCourt > 0) {
    const z0 = cz + hd + M.veranda + M.apron, z1 = front - 0.05;
    // the terrace: up to where the ground has stepped down for good; the court at the highest of what's left
    let r = td;
    while (r > 0 && rowTop(r - 1) < -STAIR.least) r--;
    let terrace = Math.max(foot + 0.3, rowZ(r)), level = r < td ? Math.max(...Array.from({ length: td - r }, (_, i) => rowTop(r + i))) : 0, stairs: Flight | null = null;
    if (level < 0) {
      const n = Math.ceil(-level / STAIR.rise - 1e-6), end = terrace + n * STAIR.deep;
      if (end + 0.28 > front - 0.3) { level = 0; terrace = z1; } else stairs = { z0: terrace, z1: end, y0: 0, y1: level, n };
    } else terrace = z1;
    out = flightOut(level, Math.max((stairs?.z1 ?? foot) + 0.75, front - 1.4));
    const gateZ = Math.min(front - 0.32, (out?.z0 ?? front) - 0.24);
    const base = stairs ? stairs.z0 : foot, way0 = stairs ? stairs.z1 : foot, L = gateZ - base;
    // (no room to bring the way across: it stays in the middle, the gate wide enough for half a tile)
    if (mini || L < 3.3 || (stairs && gateZ - stairs.z1 < 1.6)) x = 0;
    // an Inari shrine's gates stand one after another: all the way up to a wayside one, a few at a hall's
    const gap = mini ? 0.5 : 0.62, most = Math.max(1, Math.floor((gateZ - Math.max(way0 + 0.35, x ? (stairs ? stairs.z1 + 0.5 : base + L * 0.46) + way * 0.62 + 0.2 : -Infinity)) / gap) + 1);
    const n = dedication !== 'inari' ? 1 : Math.min(most, mini ? 9 : 2 + Math.min(2, deepCourt - 1));
    /** Along the court (0..1), clear of the terrace's wall by `r`. */
    const at = (t: number, r = 0) => Math.max(base + L * t, stairs ? stairs.z0 + r + 0.08 : -Infinity);
    const wide = tw >= 4, roomy = !mini && L >= 3.3, long = L >= 5, basinZ = at(long ? 0.58 : 0.46, 0.85), lx = wide ? 1.64 : 1.4;
    const hand = x ? -Math.sign(x) : handRoll < 0.5 ? 1 : -1, bend = stairs ? stairs.z1 + 0.5 : at(0.46);
    // (either side of the way, where there's room between it and the fence)
    const pair = (dx: number, z: number, scale: number) => [x - dx, x + dx].filter((v) => Math.abs(v) + 0.24 * scale <= half - 0.18 && !(x && Math.abs(z - bend) < way * 0.62 + 0.26)).map((v) => ({ x: v, z, scale }));
    const lanterns = mini ? pair(0.95, at(0.62, 0.2), 0.72) : pair(lx, at(long ? 0.8 : roomy ? 0.76 : 0.64, 0.25), 1);
    if (!mini && long) lanterns.push(...pair(lx, at(0.37, 0.25), 1).filter(() => !x));
    // (at the head of the stairs, when there are any)
    const gz = stairs ? stairs.z0 - (mini ? 0.28 : 0.44) : at(mini ? 0.22 : long ? 0.16 : 0.2);
    court = {
      z0, z1, half: half - 0.05, way, x, bend, terrace, level, stairs,
      gates: Array.from({ length: n }, (_, k) => ({ z: gateZ - k * gap, half: gateHalf, h: mini ? 1.7 : wide ? 2.75 : 2.5, r: gateR })),
      style: dedication === 'inari' || dedication === 'benten' ? 'vermilion' : dedication === 'forest' ? (gateRoll < 0.6 ? 'stone' : 'timber') : gateRoll < 0.45 ? 'vermilion' : gateRoll < 0.75 ? 'timber' : 'stone',
      lanterns, guardians: mini && deepCourt < 2 ? null : { x: mini ? 0.92 : 1.28, z: gz, scale: mini ? 0.62 : 1, y: stairs ? 0 : level },
      fence: mini ? 0 : 0.42,
      basin: roomy ? { x: hand * (half - (wide ? 1.12 : 0.62)), z: basinZ, roofed: wide } : null,
      rack: roomy && wide && !x ? { x: -hand * (half - 1.05), z: basinZ } : null,
    };
    // (a court cramped by stairs at both ends goes without what no longer fits)
    const near = (x: number, z: number, r: number, gates: boolean) => (gates && court!.gates.some((g) => [-1, 1].some((e) => Math.hypot(x - court!.x - e * g.half, z - g.z) < r + g.r * 1.4 + 0.02)))
      || (!!court!.guardians && [-1, 1].some((e) => Math.hypot(x - e * court!.guardians!.x, z - court!.guardians!.z) < r + 0.36 * court!.guardians!.scale));
    const G = court.guardians;
    if (G && court.gates.some((g) => [-1, 1].some((e) => [-1, 1].some((f) => Math.hypot(e * G.x - court!.x - f * g.half, G.z - g.z) < 0.36 * G.scale + g.r * 1.4)))) court.guardians = null;
    court.lanterns = court.lanterns.filter((l) => !near(l.x, l.z, 0.24 * l.scale, true));
    if (court.basin && near(court.basin.x, court.basin.z, court.basin.roofed ? 0.83 : 0.4, true)) court.basin = null;
    if (court.rack && near(court.rack.x, court.rack.z, 0.72, true)) court.rack = null;
  } else out = flightOut(0, Math.min(front, foot + 0.12));
  // the sanctuary behind: a small shrine of the same timber and roof
  let inner: ShrinePlan['inner'];
  if (behind) {
    let s = Math.floor(lag * 1e9) | 1;
    const roll = () => { s = Math.imul(s ^ s >>> 15, 0x2c1b3c6d) | 0; s ^= s >>> 12; return (s >>> 0) / 4294967296; };
    const plan = layOut(roll, { w: 2, d: 2 }, undefined, scale, { dedication, mat });
    Object.assign(plan, { timber, lattice, plaster, boards, roofTone: mat === 'kawara' ? tileTone : dedication === 'forest' ? '#7f9a86' : shingleTone, rail: dedication === 'inari' || dedication === 'benten' || railRoll < 0.35 && dedication === 'village' ? VERMILION : timber, damp });
    inner = { plan, z: -fd / 2 + INNER_DEEP / 2 / scale, scale: INNER_SCALE };
  }
  // ---------- where its year is set out ----------
  const C = court, V = M.veranda, zF = cz + hd, porchHalf = mini ? hw * 0.82 : Math.min(hw - 0.1, tw >= 4 ? 1.35 : 1.05);
  const houses = site?.houses ?? 0, feast: Feast = { tier: TIER_HOUSES.filter((n) => houses >= n).length as Feast['tier'], rails: [], banners: [], offer: [], bower: null, pots: [], fire: null };
  /** What stands in the court, as circles on the level at y. */
  const stood: [number, number, number, number][] = [];
  if (C) {
    for (const l of C.lanterns) stood.push([l.x, l.z, 0.26 * l.scale, C.level]);
    if (C.guardians) for (const e of [-1, 1]) stood.push([e * C.guardians.x, C.guardians.z, 0.36 * C.guardians.scale, C.guardians.y]);
    if (C.basin) stood.push([C.basin.x, C.basin.z, C.basin.roofed ? 0.86 : 0.4, C.level]);
    if (C.rack) stood.push([C.rack.x, C.rack.z, 0.76, C.level]);
    for (const g of C.gates) for (const e of [-1, 1]) stood.push([C.x + e * g.half, g.z, g.r * 1.5, C.level]);
  }
  const clear = (x: number, z: number, r: number) => stood.every(([a, b, q]) => Math.hypot(a - x, b - z) > q + r);
  if (C) {
    const X = C.half - 0.22, zEnd = Math.min(C.z1 - 0.25, (out && Math.abs(out.z0) < C.z1 ? out.z0 : C.z1) - (out?.water ? 0.1 : 0.25));
    for (const e of [-1, 1]) {
      if (C.stairs) { if (C.terrace - C.z0 > 1.1) feast.rails.push({ x: e * X, z0: C.z0 + 0.3, z1: C.terrace - 0.25, y: 0 }); if (zEnd - C.terrace > 0.9) feast.rails.push({ x: e * X, z0: C.terrace + 0.25, z1: zEnd, y: C.level }); }
      else feast.rails.push({ x: e * X, z0: C.z0 + 0.3, z1: zEnd, y: C.level });
    }
    // (the court's own level first: its rails lead the festival)
    feast.rails.sort((a, b) => a.y - b.y);
    for (const r of feast.rails) {
      const n = Math.max(1, Math.min(2, Math.round((r.z1 - r.z0) / 2)));
      for (let i = 0; i < n; i++) { const z = r.z1 - (r.z1 - r.z0) * (i + 0.35) / n; if (clear(r.x - Math.sign(r.x) * 0.2, z, 0.28)) feast.banners.push({ x: r.x, y: r.y, z }); }
    }
    if (!mini) {
      // the bower: over the way, between the gates and what stands before the hall, as long as there's room for
      const foot0 = C.stairs?.z1 ?? zF + steps.foot, lo = Math.max(foot0 + BOWER.off, C.x ? C.bend + way * 0.62 + 0.2 : -Infinity), hi = C.gates[C.gates.length - 1].z - 0.42, w = way + 0.26;
      for (let long = Math.min(BOWER.longest, hi - lo); long >= BOWER.least && !feast.bower; long -= 0.15) for (let z = (lo + hi) / 2, k = 0; k < 9 && !feast.bower; k++) {
        const at = z + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.14;
        if (at - long / 2 < lo - 1e-9 || at + long / 2 > hi + 1e-9) continue;
        if ([-1, 1].every((e) => [-1, -0.5, 0, 0.5, 1].every((f) => clear(C.x + e * w, at + f * long / 2, 0.1)))) feast.bower = { x: C.x, y: C.level, z: at, half: w, long, h: BOWER.h };
      }
      // the fire: the clearest bit of gravel
      for (let z = C.z1 - 0.9; z > Math.max(C.stairs ? C.terrace + 0.7 : C.z0 + 1.4) && !feast.fire; z -= 0.2) for (const x of [half - 0.95, -(half - 0.95), way + 0.72, -(way + 0.72)])
        if (!feast.fire && Math.abs(x - C.x) > way + 0.5 && Math.abs(x) > way + 0.5 && Math.abs(x) < half - 0.75 && clear(x, z, 0.6)) feast.fire = { x, y: C.level, z };
    }
  } else for (const e of [-1, 1]) feast.banners.push({ x: e * (mini ? hw + 0.3 : hw + V - 0.1), y: 0, z: zF + V + M.apron + (mini ? 0.1 : 0.22) });
  for (const e of [-1, 1]) {
    const x0 = porchHalf + 0.2, x1 = mini ? hw + V + 0.3 : hw + V - 0.05, o = { x: e * (x0 + x1) / 2, y: 0, z: zF + V + M.apron + (mini ? 0.22 : 0.32), w: x1 - x0 };
    if (clear(o.x, o.z, Math.min(0.5, o.w / 2))) feast.offer.push(o);
    if (feast.offer.includes(o) && o.w >= (mini ? 0.3 : 0.5)) feast.pots.push({ x: o.x, y: 0, z: o.z, r: mini ? 0.24 : 0.3 });
  }
  // hydrangeas in pots along the fence (more of them in a grove), clear of the ways
  if (C) for (const r of feast.rails) {
    const R = mini ? 0.24 : 0.34, e = Math.sign(r.x), x = e * (C.half - 0.12 - R), n = Math.floor((r.z1 - r.z0 - 0.1) / (R * 2.1));
    for (let i = 0; i < n; i++) {
      const z = r.z0 + (r.z1 - r.z0) * (i + 0.5) / n, skip = ((Math.sin((i + 1) * 12.9898 + e * 4.1 + lag * 78.233) * 43758.5453) % 1 + 1) % 1;
      if (skip > (dedication === 'forest' ? 1 : mini ? 0.6 : 0.88) || z < zF + steps.foot && Math.abs(x) - R < hw + V + M.apron) continue;
      const off = z > C.bend - way ? Math.min(Math.abs(x), Math.abs(x - C.x)) : Math.abs(x);
      if (off - R < way + 0.05 || (feast.bower && Math.abs(x - C.x) - R < feast.bower.half + 0.1) || !clear(x, z, R * 0.9) || (out && Math.abs(x - C.x) - R < way + (out.water ? LANDING.wide : 0) && z + R > out.z0)) continue;
      if (feast.pots.every((q) => Math.hypot(q.x - x, q.z - z) > (q.r + R) * 0.85)) feast.pots.push({ x, y: r.y, z, r: R });
    }
  }
  return {
    form, dedication, mini, tw, td, scale, fw, fd, cx, cz, hw, hd, base: M.base, floor: M.floor, head: M.head, plate: M.plate,
    under: Math.max(0, ...(site?.under ?? [0])) / scale, veranda: M.veranda, apron: M.apron,
    porch: { post, edge, canopy, half: porchHalf }, steps, bays, sideBays,
    roof: { mat, thick, eave, verge: mini ? 0.3 : 0.44, ridge, slope, sori, lift, a, b },
    chigi, logs: chigi && !mini ? (logRoll < 0.5 ? 3 : 5) : chigi ? 2 : 0,
    timber, plaster, boards, lattice, roofTone: mat === 'kawara' ? tileTone : dedication === 'forest' ? '#7f9a86' : shingleTone,
    rail: dedication === 'inari' || dedication === 'benten' || (dedication === 'village' && railRoll < 0.35) ? VERMILION : timber, damp, lag, court, inner, feast, out, tree: site?.tree, face: 0,
  };
}

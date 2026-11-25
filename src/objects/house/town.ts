import type { Rng } from '../build';
import { TUNE } from '../../tune';
import { doorHole, isDoor, spread, windowHole, type Bay, type Fill, type OpeningCtx } from './openings';
import type { Dir, Roof } from './plan';
import { isView, type Edge, type HouseSite } from './site';
import { planProps, propBounds, PROP_ROLLS, type Decoration, type Prop } from './props';
import { canReach, planAccesses, sideTile, type AccessPlan } from './terrain';
import { steppedBody, type UpperBody } from './massing';

/**
 * The townhouse: the menu's house. Its storeys and frontage are set (by the player, later with handles); the seed
 * decides the rest. Pure data, built by townMesh.
 *
 * Massing, from the ground up: a stone plinth; storeys of dark boards, each with a white plaster band under the
 * head of its wall; between two storeys a pent roof (front only, wrapping the sides, or all round); the main roof
 * of charcoal tile (gable with its ridge along the street, or hip-and-gable). A one-storey house wears a pent roof
 * over its shop front instead, under a taller band.
 *
 * Fronts: the ground floor has the entrance at one end (lattice or paper doors, often a curtain), then shoji or a
 * shop lattice, now and then the shutters drawn at the far end. An upper floor has a balcony with shoji behind it,
 * or a row of windows in the boards. Sides and back are boards with windows spaced along them (at least one per
 * wall), a back door now and then, and sometimes a small pent roof on a side by the front corner.
 *
 * Lengths are in ken (one bay); `scale` (tiles per ken) shrinks the built house to its tiles.
 */

export interface Tier { sides: Dir[]; out: number; slope: number; y: number }
export interface Level {
  /** This storey's floor, head rail (top of its doors and windows) and wall top. */
  floor: number;
  head: number;
  plate: number;
  /** Bays per side (0 front, 1 right, 2 back, 3 left), left to right seen from outside. */
  sides: [Bay[], Bay[], Bay[], Bay[]];
  /** The pent roof at the top of this storey (between it and the next, or a shop-front hood on a one-storey house). */
  tier: Tier | null;
}
export interface TownPlan {
  /** A smaller upper range, above a sloped roof over the exposed ground floor. */
  upper?: UpperBody;
  storeys: number;
  /** Frontage and depth in tiles. */
  tw: number;
  td: number;
  scale: number;
  /** The lot (ken) and the walled body in it. */
  fw: number;
  fd: number;
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  plinth: number;
  levels: Level[];
  roof: Roof;
  /** A balcony on an upper floor's front over bays [from, to]. */
  balcony: { level: number; from: number; to: number } | null;
  /**
   * A veranda (engawa) on the ground floor of a side that looks out on water or a garden, over bays [from, to]
   * (shoji behind it), `deep` out from the wall, under its own pent roof unless the storeys' one covers it.
   */
  veranda: { d: Dir; from: number; to: number; deep: number; skirt: { out: number; slope: number; y: number } | null } | null;
  /**
   * The ground under the house where it falls away below the floor: each tile's drop (world units; i along the
   * frontage, then j toward the front). Built up in stone, or on stilts where it falls far.
   */
  ground: { under: number[] } | null;
  /** Ground and surface outside each side, retained for entrance and foundation construction. */
  site?: HouseSite;
  accesses: AccessPlan[];
  /** A row house (nagaya: long and shallow): its front a run of units, each its own door and window. */
  nagaya: boolean;
  /** Lanterns, a sign, plants, a bicycle… (see props.ts). */
  props: Prop[];
  decoration: Decoration;
  /** A small pent roof low on a side, over bays [from, to]. */
  sidePent: { d: 1 | 3; from: number; to: number; out: number; slope: number; y: number } | null;
  doorEnd: 'left' | 'right';
  /** The main entrance: its side and bay (the front, unless a path only reaches a side; none on a wing no path comes to). */
  entry: { d: Dir; bay: number } | null;
  /** The main house, or a wing of a merged house (no shop front, no door but to a path). */
  role: 'main' | 'wing';
  /** Sides joined, as a wing, to the part of the house that outranks it: built on past the lot in under its eaves. */
  joined: [boolean, boolean, boolean, boolean];
  /** Party walls per side (built up to the lot's edge, no windows), and how far each wall stands in from the lot's edge. */
  party: [boolean, boolean, boolean, boolean];

  inset: [number, number, number, number];
  timber: string;
  board: string;
  plaster: string;
  roofTone: string;
  lattice: string;
  noren: string | null;
}

type Weighted<T> = readonly (readonly [T, number])[];
function choose<T>(rng: Rng, options: Weighted<T>): T {
  let total = 0;
  for (const [, w] of options) total += w;
  let r = rng() * total;
  for (const [v, w] of options) if ((r -= w) <= 0) return v;
  return options[options.length - 1][0];
}

const KEN = 0.92, OVERHANG = 0.1;
/** Height of a storey's doors and windows, and the least white band above them. */
const GROUND_H = 1.0, UPPER_H = 0.92, BAND = 0.4;
const TIER_SLOPE = 0.32;
/** How much taller a storey makes the house (ken), near enough: what a handle drag counts a storey as. */
export const STOREY_RISE = UPPER_H + BAND + 0.14;
/** How much an upper storey adds to a house's height exactly (ken): what a part on low ground grows downward by. */
export const STOREY_UP = UPPER_H + BAND;

export const STOREYS = [1, 3] as const, FRONTAGE = [2, 6] as const;
const whole = (v: number | undefined, [lo, hi]: readonly [number, number], dflt: number) =>
  v === undefined || !Number.isFinite(v) ? dflt : Math.max(lo, Math.min(hi, Math.round(v)));
/** A record's storeys (its `h`) and frontage in tiles (its `s`), whole and in range; absent: two storeys, three tiles. */
export const townStoreys = (h?: number) => whole(h, STOREYS, 2);
export const townFrontage = (s?: number) => whole(s, FRONTAGE, 3);

/** How far a wall's eaves and pent roof may reach past it at the front: every front stands this far back, so a row lines up. */
const FRONT_REACH = 0.5;
/** A party wall stands this far in from the line between two houses; its roof stops just short of the line. */
const PARTY_GAP = 0.04;
/** A veranda's deck, and its pent roof's reach, from the wall. */
const VERANDA_DECK = 0.36, VERANDA_OUT = 0.46;
/** How far a wing builds on past its lot, in under the eaves of the part it joins (whose wall stands at least this far in). */
const JOIN_REACH = 0.25;
/** The most a roof rises from eave to ridge (ken): this, and this much more per ken of run to the ridge. */
const ROOF_RISE = 1.05, ROOF_RISE_PER = 0.14;

type Geo = Pick<TownPlan, 'tw' | 'td' | 'scale' | 'cx' | 'cz' | 'hw' | 'hd'>;
// a side's own axis runs from the body's middle; the lot's middle is `off` along it
const off = (g: Geo, d: number) => [g.cx, -g.cz, -g.cx, g.cz][d];
/** The tile (as the site lists a side's tiles) that bay `j` of `n` on side `d` looks out on. */
export function bayTile(g: Geo, n: number, d: number, j: number) {
  const len = d % 2 === 0 ? g.tw : g.td, bw = (d % 2 === 0 ? 2 * g.hw : 2 * g.hd) / n, x = -n * bw / 2 + (j + 0.5) * bw + off(g, d);
  return Math.max(0, Math.min(len - 1, Math.floor(x * g.scale + len / 2)));
}
/** The bay (of `n` on side `d`) in front of the side's tile `i`. */
export function tileBay(g: Geo, n: number, d: number, i: number) {
  const len = d % 2 === 0 ? g.tw : g.td, bw = (d % 2 === 0 ? 2 * g.hw : 2 * g.hd) / n, x = (i + 0.5 - len / 2) / g.scale - off(g, d);
  return Math.max(0, Math.min(n - 1, Math.floor((x + n * bw / 2) / bw)));
}

/**
 * `site`: what lies around the house (see HouseSite). Without one (the menu's thumbnail, the audit's bare runs)
 * the house stands alone with its door at the front. `role`: the main house, or a wing of a merged house.
 */
export function planTown(rng: Rng, storeys = 2, tw = 3, td = 3, scale = TUNE.buildings.houseScale, site?: HouseSite, role: 'main' | 'wing' = 'main', step?: 1 | 3): TownPlan {
  storeys = Math.max(STOREYS[0], Math.min(STOREYS[1], Math.round(storeys)));
  const fw = tw / scale, fd = td / scale;
  const single = storeys === 1;
  const party: TownPlan['party'] = [false, !!site?.sides[1].party, false, !!site?.sides[3].party];
  const joined = ([0, 1, 2, 3] as const).map((d) => !party[d] && site?.sides[d].join === 'wing') as TownPlan['joined'];
  // (closed walls: a party wall built to the lot's edge, a wing's join built on past it)
  const closed = (d: number) => party[d] || joined[d];
  // the sides of a part that outranks others of its house, where they stand against it
  const holds = (d: number) => !!site?.sides[d].wing?.some((v) => v);
  const anyParty = party[1] || party[3], anyJoin = joined.some((x) => x);

  // ---------- the house's character, drawn first and always the same way, so that the same seed resized (more
  // storeys, a wider frontage) is still the same house: its colours, roof, pent roofs, entrance and window shapes
  const look = {
    timber: choose(rng, [['#3a2c24', 0.6], ['#46342a', 0.4]]),
    board: choose(rng, [['#8c6c52', 0.5], ['#7a5c46', 0.3], ['#94765a', 0.2]]),
    plaster: choose(rng, [['#f2eee4', 0.7], ['#ebe5d6', 0.3]]),
    // (the tile texture is blue-green grey: a warm tint brings it to charcoal)
    roofTone: choose(rng, [['#bca5a3', 0.6], ['#aa9593', 0.4]]),
    // shop-front lattice: warm wood, or bengara red
    lattice: rng() < 0.3 ? '#7a3a28' : '#6a4a34',
    noren: rng() < 0.7 ? choose(rng, [['#2e3d5c', 0.55], ['#e8e2d2', 0.2], ['#6b4a35', 0.25]]) : null,
  };
  const formRoll = rng(), slopeRoll = rng(), eaveRoll = rng(), liftRoll = rng(), hipRoll = rng();
  const wrapRoll = rng(), outRoll = rng(), balconyRoll = rng();
  const doorEnd: 'left' | 'right' = rng() < 0.5 ? 'left' : 'right';
  const middle: Fill = choose(rng, [['shoji', 0.55], ['lattice', 0.45]]), amadoRoll = rng();
  const doorType = choose(rng, [['koshido', 0.6], ['shojido', 0.4]] as const);
  const upperType = choose(rng, [['paper', 0.6], ['koshi', 0.25], ['renji', 0.15]] as const);
  const wallTypes = [0, 1, 2].map((i) => ([1, 2, 3] as Dir[]).map(() => choose(rng, i === 0 ? [['renji', 0.45], ['koshi', 0.3], ['paper', 0.25]] as const : [['paper', 0.6], ['renji', 0.4]] as const)));
  const backDoor = rng() < 0.5, sidePentRoll = rng(), sidePentSide: 1 | 3 = rng() < 0.5 ? 1 : 3;
  const propRolls = Array.from({ length: PROP_ROLLS }, () => rng());

  // ---------- roof ----------
  // (a hipped end can't run against a neighbour: a house in a row has gable ends)
  const form: Roof['form'] = !anyParty && !anyJoin && formRoll < (single ? 0.5 : 0.4) ? 'irimoya' : 'kirizuma';
  // (a townhouse's eaves are shallower than a farmhouse's: its walls, and their white bands, show under them)
  const slope = (0.5 + 0.1 * slopeRoll) * TUNE.buildings.roofPitch, eave = 0.36 + 0.06 * eaveRoll;
  const roof: Roof = { form, mat: 'kawara', slope, eave, sori: 0.14, lift: 0.04 + 0.04 * liftRoll, thick: 0.1, hip: form === 'irimoya' ? 0.42 + 0.13 * hipRoll : 0, ridgeX: true, slats: false };

  // ---------- pent roofs between storeys: front only, wrapping the sides, or all round ----------
  const wrap = single || wrapRoll < 0.55 ? 'front' : wrapRoll < 0.85 ? 'sides' : 'all';
  // (not along a closed wall, nor one where another part of the house stands)
  const tierSides = (wrap === 'front' ? [0] : wrap === 'sides' ? [0, 1, 3] : [0, 1, 2, 3]).filter((d) => !closed(d) && !holds(d)) as Dir[];
  // (in a row the pent roofs meet at the party walls: one depth, so they run on as one)
  const tierOut = anyParty ? (single ? 0.41 : 0.46) : single ? 0.38 + 0.06 * outRoll : 0.42 + 0.08 * outRoll;
  const balconyOn = !single && step === undefined && balconyRoll < 0.55;

  // ---------- body in its lot: what reaches out past each wall, and a doorstep's room at the front ----------
  // ---------- the side it opens to: the back or a side with the longest run of water or garden past it ----------
  const longest = <T>(xs: T[], ok: (x: T, i: number) => boolean) => {
    let best: [number, number] = [0, -1], from = 0;
    xs.forEach((x, i) => { if (!ok(x, i)) from = i + 1; else if (i - from > best[1] - best[0]) best = [from, i]; });
    return best;
  };
  let open: Dir | null = null, openRun = 0;
  const viewAt = (d: Dir, t: number) => !!site && isView(site.sides[d].tiles[t]) && (site.sides[d].terrain?.[t]?.height ?? 0) <= 0.08;
  for (const d of [2, 1, 3] as Dir[]) {
    if (closed(d) || !site) continue;
    const [a, b] = longest(site.sides[d].tiles, (_, t) => viewAt(d, t));
    if (b - a + 1 > openRun) { openRun = b - a + 1; open = d; }
  }

  // (the main house's front stands back with the street's; a wing's is just a wall)
  const reach = [0, 1, 2, 3].map((d) => d === 0 && role === 'main' ? FRONT_REACH : Math.max(eave, tierSides.includes(d as Dir) ? tierOut : 0, d === open ? VERANDA_OUT : 0));
  const inset = reach.map((r, d) => (party[d] ? PARTY_GAP : joined[d] ? -JOIN_REACH : r - OVERHANG)) as TownPlan['inset'];
  if (!joined[0] && role === 'main') inset[0] += 0.22;
  // Preset ranges share an exact wall line; this never changes the rules for older joined saves.
  if (site?.fitted) for (const d of [0, 1, 2, 3]) {
    if (joined[d]) inset[d] = -0.08;
    else if (holds(d)) inset[d] = 0.04;
  }
  // the roof stops at a party wall's line, and at a wing's end in under the part it joins
  const cut = (d: number) => (party[d] ? PARTY_GAP - 0.01 : joined[d] ? 0.01 : eave);
  const hw = (fw - inset[1] - inset[3]) / 2, cx = (inset[3] - inset[1]) / 2;
  const hd = (fd - inset[0] - inset[2]) / 2, cz = (inset[2] - inset[0]) / 2;
  // a wing runs its ridge along its length (an L's or a T's arm meets the main house gable end on); the main house
  // along the street. Then its ends (cut at a join) are the ridge's: the sides, or the front and back.
  // (against a party wall: along the street, so its cut end, not an eave, meets the neighbour)
  roof.ridgeX = role === 'main' || hd <= hw * 1.1 || anyParty;
  if (roof.ridgeX) { roof.verges = [cut(3), cut(1)]; if (joined[0] || joined[2]) roof.eaves = [cut(0), cut(2)]; }
  else { roof.verges = [cut(0), cut(2)]; if (joined[1] || joined[3]) roof.eaves = [cut(1), cut(3)]; }
  // a hip-and-gable needs its gable: too short a ridge would close it to a pyramid, so a gable roof instead
  if (roof.form === 'irimoya') {
    const ax = (roof.ridgeX ? hw : hd) + eave, az = (roof.ridgeX ? hd : hw) + eave;
    if (ax - Math.min(az, roof.hip * az) < 0.5) { roof.form = 'kirizuma'; roof.hip = 0; }
  }
  // a deep house's roof would tower over its walls at the usual pitch: it eases as the run to the ridge grows, so
  // a large house has a broad, low roof (as large Japanese houses do)
  {
    // (by the lot, not the walls: the same house resized keeps its roof)
    const run = (roof.ridgeX ? fd : fw) / 2, most = ROOF_RISE + ROOF_RISE_PER * run;
    if (roof.slope * run > most) roof.slope = most / run;
  }
  const nx = Math.max(2, Math.round(2 * hw / KEN)), nz = Math.max(2, Math.round(2 * hd / KEN));
  // long and shallow: a row of homes
  let nagaya = role === 'main' && tw >= 5 && td <= 2 && !closed(0);
  const count = (d: number) => (d % 2 === 0 ? nx : nz), bwOf = (d: number) => (d % 2 === 0 ? 2 * hw : 2 * hd) / count(d);

  // ---------- heights ----------
  const plinth = 0.16;
  const levels: Level[] = [];
  let floor = plinth;
  for (let i = 0; i < storeys; i++) {
    const top = i === storeys - 1, head = floor + (i === 0 ? GROUND_H : UPPER_H);
    let plate = head + BAND + (i === 0 ? 0.04 : 0);
    let tier: Tier | null = null;
    if (!top) {
      // between storeys: the pent roof meets the wall just above the next floor, clear of the windows over it
      tier = { sides: tierSides, out: tierOut, slope: TIER_SLOPE, y: plate + 0.14 };
    } else if (single) {
      // a one-storey house: a hood over the shop front, in a taller band (the main eave comes down over it)
      tier = { sides: tierSides.includes(0) ? [0] : [], out: tierOut, slope: TIER_SLOPE, y: head + 0.12 + TIER_SLOPE * tierOut };
      plate = Math.max(plate, tier.y + 0.08 + slope * eave, tier.y + 0.42);
    }
    // the main eave clears the top storey's head
    if (top) plate = Math.max(plate, head + 0.06 + slope * eave);
    levels.push({ floor, head, plate, sides: [[], [], [], []], tier });
    floor = plate;
  }

  // ---------- what each bay faces: the tile past it (left to right seen from outside, as the site lists them) ----------
  const geo = { tw, td, scale, cx, cz, hw, hd };
  const tileOfBay = (d: number, j: number) => bayTile(geo, count(d), d, j), bayOfTile = (d: number, i: number) => tileBay(geo, count(d), d, i);
  const faces = (d: number, j: number) => site?.sides[d].tiles[tileOfBay(d, j)] ?? 'open';
  // windows only where they look out on something: not into a closed wall or against another building (on storey
  // `level`: over a lower part of the same house, from the storey above its top, it looks out again)
  const wingAt = (d: number, j: number) => site?.sides[d].wing?.[tileOfBay(d, j)] ?? 0;
  const lookOut = (d: number, level = 0) => closed(d) ? [] : [...Array(count(d)).keys()].filter((j) =>
    (faces(d, j) !== 'house' || (wingAt(d, j) > 0 && level >= wingAt(d, j) + 1)) && faces(d, j) !== 'building');
  // most of a side's bays face this
  const mostly = (d: number, ok: (e: Edge) => boolean) => !closed(d) && [...Array(count(d)).keys()].filter((j) => ok(faces(d, j))).length * 2 > count(d);


  // ---------- the entrance: where a path comes up to the house ----------
  // a path along the front: the door at the end it comes to; else a path to a side: the door there, in the bay
  // nearest the path's front end; a path at the back: a back door to it (as well). The door is never against another
  // part of the house: the front's bays nearest that end, else a side's nearest the front. A wing has a door only
  // where a path comes to it.
  const pathTiles = (d: number) => closed(d) ? [] : (site?.sides[d].tiles ?? []).map((e, i) => (e === 'path' && canReach(site, d as Dir, i, levels[0].floor * scale) ? i : -1)).filter((i) => i >= 0);
  const doorable = (d: number, j: number) => {
    if (!lookOut(d).includes(j) || faces(d, j) === 'rim') return false;
    const side = d as Dir, bw = bwOf(d), x = -(d % 2 ? hd : hw) + (j + 0.5) * bw;
    const a = sideTile(geo, side, x - (bw - 0.06) / 2), b = sideTile(geo, side, x + (bw - 0.06) / 2);
    const height = site?.sides[d].terrain?.[tileOfBay(d, j)]?.height ?? 0;
    for (let t = a; t <= b; t++) {
      if (!canReach(site, side, t, levels[0].floor * scale)) return false;
      if (Math.abs((site?.sides[d].terrain?.[t]?.height ?? height) - height) > 0.06) return false;
    }
    return true;
  };
  let end = doorEnd, entry: TownPlan['entry'] = null, backPath = -1;
  // (a side's tiles run left to right seen from outside: the right side's from its front end, the left side's from its back)
  const sideEntry = (only: (d: Dir) => number[]) => ([3, 1] as const).map((d) => ({ d, at: only(d) })).filter((s) => s.at.length)
    .map(({ d, at }) => ({ d, i: d === 3 ? Math.max(...at) : Math.min(...at) }))
    .sort((a, b) => (a.d === 3 ? td - 1 - a.i : a.i) - (b.d === 3 ? td - 1 - b.i : b.i))
    .map(({ d, i }) => ({ d, bay: bayOfTile(d, i) })).find(({ d, bay }) => doorable(d, bay)) ?? null;
  const front = pathTiles(0);
  if (front.length) {
    const mid = front.reduce((a, i) => a + i, 0) / front.length, c = (tw - 1) / 2;
    if (Math.abs(mid - c) > 1e-6) end = mid < c ? 'left' : 'right';
  }
  // (with a path along the front: the bay facing the path nearest the end it comes to; else the end's)
  const frontDoor = () => {
    const from = end === 'left' ? 0 : nx - 1, ok = lookOut(0).filter((j) => doorable(0, j));
    const onPath = ok.filter((j) => front.includes(tileOfBay(0, j)));
    const pick = (onPath.length ? onPath : ok).sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
    return pick.length ? { d: 0 as Dir, bay: pick[0] } : null;
  };
  if (front.length) entry = frontDoor();
  if (!entry) entry = sideEntry(pathTiles);
  if (!entry && role === 'main') entry = frontDoor() ?? sideEntry((d) => (closed(d) ? [] : [...Array(td).keys()].filter((i) => doorable(d, bayOfTile(d, i)))));
  // (last of all, the back: a house always has a way in)
  if (!entry && role === 'main') { const at = lookOut(2).filter((j) => doorable(2, j)).sort((x, y) => Math.abs(x - (nx - 1) / 2) - Math.abs(y - (nx - 1) / 2))[0]; if (at !== undefined) entry = { d: 2, bay: at }; }
  if (pathTiles(2).length) { const at = pathTiles(2); backPath = bayOfTile(2, at[Math.floor(at.length / 2)]); if (!doorable(2, backPath)) backPath = -1; }
  if (entry?.d === 0) end = entry.bay < nx / 2 ? 'left' : 'right';

  // ---------- fronts and walls ----------
  const ctx = (L: Level): OpeningCtx => ({ kind: 'machiya', floor: L.floor, head: L.head, plate: L.plate, doorEnd: end, solid: 'board',
    walls: [0, 1, 2, 3].map((d) => ({ n: count(d), bw: bwOf(d), garden: false })) as OpeningCtx['walls'] });
  const fills = (n: number, f: Fill): Bay[] => Array.from({ length: n }, () => ({ fill: f }));

  // ground floor front: the entrance at one end (when it is at the front), the rooms or the shop along the rest (a
  // wing: shoji rooms); boards where it stands against something
  const g0 = levels[0], front0 = fills(nx, 'board'), atFront = entry?.d === 0, door = atFront ? entry!.bay : end === 'left' ? 0 : nx - 1, far = nx - 1 - door;
  const open0 = lookOut(0), fill0: Fill = role === 'wing' ? 'shoji' : middle;
  for (const i of open0) if (i !== door || !atFront) front0[i] = { fill: fill0 };
  // (the shutters drawn at the far end only when the front has rooms or a shop open besides)
  if (nx >= 3 && amadoRoll < 0.4 && open0.includes(far) && far !== door && open0.some((j) => j !== far && (j !== door || !atFront))) front0[far] = { fill: 'amado' };
  if (atFront) front0[door] = { fill: 'board', hole: doorHole(doorType, bwOf(0), ctx(g0), rng) };
  // (only with the front open along most of it: a row of homes faces the street)
  nagaya &&= open0.length >= 4;
  if (nagaya) {
    // a row of homes: each its own door (lattice, or plain boards now and then) and a lattice window beside it
    const from = atFront ? door : 0;
    for (const j of open0) {
      if (atFront && j === door) continue;
      front0[j] = (j - from) % 2 === 0 ? doorable(0, j) ? { fill: 'board', hole: doorHole(j % 3 === 0 ? 'plankdoor' : 'koshido', bwOf(0), ctx(g0), rng) } : { fill: 'board' }
        : { fill: 'board', hole: windowHole('koshi', bwOf(0), ctx(g0), rng) };
    }
    nagaya = front0.filter((b) => isDoor(b.hole)).length >= 2;
  }
  g0.sides[0] = front0;

  // upper floors' fronts: a balcony with shoji, or windows in the boards
  let balcony: TownPlan['balcony'] = null;
  for (let i = 1; i < storeys; i++) {
    // (a balcony only on a front that looks out all along; windows where it looks out)
    const L = levels[i], f = fills(nx, 'board'), cands = lookOut(0, i);
    if (balconyOn && i === 1 && role === 'main' && cands.length === nx) {
      const from = nx >= 4 ? 1 : 0, to = nx >= 4 ? nx - 2 : nx - 1;
      for (let k = from; k <= to; k++) f[k] = { fill: 'shoji' };
      balcony = { level: i, from, to };
    } else {
      const k = Math.min(Math.max(1, Math.ceil(nx / 2)), Math.ceil(cands.length / 2));
      if (k > 0) for (const b of spread(cands, k, nx, 'sukiya', rng)) f[b] = { fill: 'board', hole: windowHole(upperType, bwOf(0), ctx(L), rng) };
    }
    L.sides[0] = f;
  }

  // the veranda: along the longest run of bays on the open side that look out on water or garden (two at least),
  // clear of a door; its own pent roof over it unless the storeys' one runs along that side
  let veranda: TownPlan['veranda'] = null;
  if (open !== null) {
    const d = open, [a, b] = longest([...Array(count(d)).keys()], (j) => viewAt(d, tileOfBay(d, j)) && !(entry?.d === d && entry.bay === j) && !(d === 2 && j === backPath));
    if (b - a >= 1) {
      const out = VERANDA_OUT, covered = !single && tierSides.includes(d);
      veranda = { d, from: a, to: b, deep: VERANDA_DECK, skirt: covered ? null : { out, slope: TIER_SLOPE, y: g0.head + 0.1 + TIER_SLOPE * out } };
    }
  }

  // sides and back, every storey: boards with windows spread along them, one shape per wall
  // - the ground floor: not in the bay of a side entrance or a back door, shoji along the veranda, and toward the
  //   island's edge closed (only one barred window, when the wall would have nothing else)
  // - upper floors: paper windows, more of them, over water or a garden; one looking out over the edge
  levels.forEach((L, i) => ([1, 2, 3] as Dir[]).forEach((d) => {
    const n = count(d), w = fills(n, 'board'), ground = L === g0, view = mostly(d, isView), edge = mostly(d, (e) => e === 'rim');
    const onVeranda = (j: number) => ground && veranda?.d === d && j >= veranda.from && j <= veranda.to;
    const cands = lookOut(d, i).filter((j) => !(ground && entry?.d === d && j === entry.bay) && !(ground && d === 2 && j === backPath)
      && !onVeranda(j) && !(ground && faces(d, j) === 'rim'));
    const type = !ground && (view || edge) ? 'paper' : wallTypes[Math.min(i, 2)][d - 1];
    const want = !ground && edge ? 1 : !ground && view ? Math.ceil(n / 2) : Math.max(1, Math.round(n * (ground ? 0.34 : 0.3)));
    const k = Math.min(want, Math.ceil(cands.length / 2));
    if (k > 0) for (const b of spread(cands, k, n, 'sukiya', rng)) w[b] = { fill: 'board', hole: windowHole(type, bwOf(d), ctx(L), rng) };
    for (let j = 0; j < n; j++) if (onVeranda(j)) w[j] = { fill: 'shoji' };
    if (ground && k === 0 && !closed(d) && entry?.d !== d && !(d === 2 && backPath >= 0)) {
      // a wall closed toward the edge: one barred window, in the bay nearest the middle that may have one
      const high = lookOut(d).filter((j) => !(entry?.d === d && j === entry.bay) && !(d === 2 && j === backPath) && !onVeranda(j))
        .sort((p, q) => Math.abs(p - (n - 1) / 2) - Math.abs(q - (n - 1) / 2))[0];
      if (high !== undefined) w[high] = { fill: 'board', hole: windowHole('renji', bwOf(d), ctx(L), rng) };
    }
    L.sides[d] = w;
  }));
  // a side entrance where the path comes
  if (entry && entry.d !== 0) g0.sides[entry.d][entry.bay] = { fill: 'board', hole: doorHole(doorType, bwOf(entry.d), ctx(g0), rng) };
  // a back door on the ground floor: to the path behind, or now and then in a bay without a window
  if (backPath >= 0) g0.sides[2][backPath] = { fill: 'board', hole: doorHole('plankdoor', bwOf(2), ctx(g0), rng) };
  else if (backDoor && !closed(2) && !mostly(2, (e) => e === 'rim')) {
    // (in a bay that looks out on something: not onto the veranda, out over the edge or against a neighbour)
    const back = g0.sides[2], free = lookOut(2).filter((i) => !back[i].hole && back[i].fill !== 'shoji' && doorable(2, i));
    if (free.length) { const i = free[Math.floor(rng() * free.length)]; back[i] = { fill: 'board', hole: doorHole('plankdoor', bwOf(2), ctx(g0), rng) }; }
  }

  // a small pent roof low on a side, by the front corner, when the storeys' pent roof doesn't wrap that side
  let sidePent: TownPlan['sidePent'] = null;
  const pentSide: 1 | 3 | null = !party[sidePentSide] ? sidePentSide : !party[4 - sidePentSide] ? (4 - sidePentSide) as 1 | 3 : null;
  if (entry && (entry.d === 1 || entry.d === 3)) {
    // over a side entrance, always
    const out = 0.36, d = entry.d;
    sidePent = { d, from: entry.bay, to: entry.bay, out, slope: TIER_SLOPE, y: g0.head + 0.1 + TIER_SLOPE * out };
  } else if (pentSide && !tierSides.includes(pentSide) && sidePentRoll < 0.45 && lookOut(pentSide).length && veranda?.d !== pentSide && !mostly(pentSide, (e) => e === 'rim')
    && g0.sides[pentSide].some((b) => b.hole)) {
    // it shelters the window (or door) nearest the front corner, reaching on to the corner when it's a bay or two away
    const d = pentSide, n = nz, w = g0.sides[d], corner = d === 1 ? 0 : n - 1;
    const held = w.map((b, j) => (b.hole ? j : -1)).filter((j) => j >= 0).sort((a, b) => Math.abs(a - corner) - Math.abs(b - corner))[0];
    const at = held ?? lookOut(d).sort((a, b) => Math.abs(a - corner) - Math.abs(b - corner))[0], near = Math.abs(at - corner) <= 1 && lookOut(d).includes(corner) ? corner : at;
    const from = Math.min(at, near), to = Math.max(at, near), out = 0.36;
    if (held === undefined) w[at] = { fill: 'board', hole: windowHole('koshi', bwOf(d), ctx(g0), rng) };
    sidePent = { d, from, to, out, slope: TIER_SLOPE, y: g0.head + 0.1 + TIER_SLOPE * out };
  }

  // the things about the house: against bays that look out on something (not over the edge)
  const { props, decoration } = planProps({
    levels, lens: [2 * hw, 2 * hd, 2 * hw, 2 * hd], entry, role, balcony, veranda, sidePent,
    shop: middle === 'lattice',
    room: [inset[0], inset[1], inset[2], inset[3]],
    roofY: g0.tier ? g0.tier.y - g0.tier.slope * 0.4 : g0.plate,
    free: (d, j) => lookOut(d).includes(j) && faces(d, j) !== 'rim',
    supported: (d, x0, x1) => {
      if (!site?.under) return true;
      const n = d % 2 === 0 ? tw : td, offset = [cx, -cz, -cx, cz][d];
      const a = Math.max(0, Math.floor((x0 + offset) * scale + n / 2));
      const b = Math.min(n - 1, Math.floor((x1 + offset) * scale + n / 2 - 1e-6));
      for (let t = a; t <= b; t++) {
        const [i, j] = d === 0 ? [t, td - 1] : d === 1 ? [tw - 1, td - 1 - t] : d === 2 ? [tw - 1 - t, 0] : [0, t];
        if ((site.under[j * tw + i] ?? 0) / scale > 0.08) return false;
      }
      return true;
    },
  }, propRolls);

  const plan = {
    props, decoration, storeys, tw, td, scale, fw, fd, cx, cz, hw, hd, plinth, levels, roof, balcony, sidePent, veranda, nagaya, doorEnd: end,
    ground: site?.under ? { under: site.under } : null, site, entry, role, joined, party, inset, ...look,
  };
  const result: TownPlan = { ...plan, accesses: planAccesses(plan) };
  if (step !== undefined) {
    result.upper = steppedBody(result, step);
    if (result.upper) {
      // The first upper windows sit above the lower range's roof flashing.
      for (const side of levels[1].sides) for (const bay of side) if (bay.hole)
        bay.hole.y0 = Math.min(bay.hole.y1 - 0.18, Math.max(bay.hole.y0, result.upper.collarY + 0.08));
      const clearY = result.upper.collarY + 0.06;
      result.props = result.props.filter((pr) => pr.level !== 1 || propBounds(pr, levels[1], levels[0].tier?.y ?? levels[0].plate).every((b) => b.y0 >= clearY));
    }
  }
  return result;
}

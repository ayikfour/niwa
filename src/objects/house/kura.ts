import type { Rng } from '../build';
import { TUNE } from '../../tune';
import type { Block, BlockDefaults } from './blocks';
import type { Dir, Roof } from './plan';
import type { Edge, HouseSite } from './site';

/**
 * The kura: a fireproof storehouse (dozō). A timber frame buried in thick mud walls under lime plaster, so it reads
 * as one solid, nearly blind mass: a plastered body on a stone base, a thick plaster band (hachimaki) under the
 * eaves, and over it a tile roof that floats on its own (oki-yane), a dark gap between it and the walls. One pair of
 * heavy plastered doors (kannon-biraki) in a stepped surround under a small tile hood, stone steps up to it; a few
 * small windows high up, their thick shutters swung open against the wall, bars in the opening and a small tile
 * hood over each; the family's crest in each gable.
 *
 * Characters, drawn first from the seed:
 * - namako: the town kura. White plaster over a skirt of grey square tiles set diagonally, raised white joints.
 * - black: a merchant's kura. Black plaster all over, a heavier stepped band and ridge, the crest in white.
 * - farm: plaster above, a skirt of weathered cedar boards below, held by battens and rails.
 *
 * Two tiles across its gable ends, 2–4 tiles long (its ridge runs the length), low or tall (storeys 1–2). Where it
 * stands decides the rest (HouseSite, read like a house's):
 * - the door goes where a path comes: a gable end (front first, then back), else the long side the path runs by
 *   (with no path, the front); never onto water, the rim, higher ground or another building;
 * - a side wholly against another kura lined up with it is a party wall: the two build to the line between them,
 *   their eaves (or verges) stopping there (no windows, skirt, hooks or crest in the gap). Side by side along their
 *   long walls they make a row of gables; gable end to gable end, one long block under a running ridge;
 * - a side on water gets stone steps (gangi) down to it;
 * - across a level step it stands on its highest ground, the stone base built up under its low side, the door's
 *   steps running down as far as the ground falls.
 *
 * Its own frame: the lot centred at the origin, the front (+Z) one gable end. Pure data, in ken, shrunk to its
 * tiles by `scale` (tiles per ken), like the townhouse; built by kuraMesh.
 */

export type KuraCharacter = 'namako' | 'black' | 'farm';
export type CrestKind = 'maru' | 'hishi' | 'nibiki' | 'yama';

/** A window in a side's frame (x along the wall, left to right from outside; y its sill), w by h. */
export interface KuraWindow { d: Dir; x: number; y: number; w: number; h: number }
/** A stretch of free ground beside a kura (see KuraPlan.aprons). */
export interface Apron { d: Dir; x0: number; x1: number; z0: number; z1: number; ground: number; toward: -1 | 1 }
/** A patch where the plaster has come away, showing the mud wall behind (a side's frame, centred at x, y). */
export interface KuraPatch { d: Dir; x: number; y: number; w: number; h: number }

export interface KuraPlan {
  character: KuraCharacter;
  /** Lot in tiles (frontage, length) and in ken; tiles per ken. */
  tw: number;
  td: number;
  scale: number;
  fw: number;
  fd: number;
  tall: boolean;
  /** The walled body: its middle (cx, cz) and half width and length. */
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  /** Sides built to the line shared with the next kura: a long side in a row of gables, a gable end in a block end to end. */
  party: [boolean, boolean, boolean, boolean];
  /** Top of the stone base: the floor, and the doorsill. */
  base: number;
  /** How far the ground falls below the kura's own under its lowest tile (ken): the stone base reaches down to it. */
  under: number;
  /** The plaster band under the eaves: bottom and top, how far it stands out, stepped (under it, a smaller step). */
  band: { y0: number; y1: number; out: number; step: boolean };
  /** The floating roof's plate (it rests this far above the band: the dark gap between). */
  plate: number;
  roof: Roof;
  /** The skirt round the foot of the walls: up to this height (namako tiles, boards, a black koshimaki). */
  skirt: number;
  /**
   * The door: its side and place along it (a side's frame), its size, the hood over it, and the stone steps down
   * from the sill to the ground outside (`ground`: that ground's height, ken; `steps`: how many).
   */
  door: { d: Dir; x: number; w: number; h: number; hood: { w: number; out: number; y: number }; steps: number; ground: number };
  /**
   * Stone steps (gangi) down a side into the water it stands on: a stone landing from the wall to the bank's edge
   * (`from` out), then `steps` steps down into the water; centred at x, w wide.
   */
  landing: { d: Dir; x: number; w: number; from: number; steps: number } | null;
  windows: KuraWindow[];
  crest: { kind: CrestKind; y: number; r: number };
  patches: KuraPatch[];
  /**
   * Aprons: free, level ground just outside the kura's lot along a side (open grass or garden: never a path, water,
   * the rim or another building, nor the door's approach), from past the eaves out over the next tile, where the
   * season's things stand big enough to be seen. In a side's frame: x0..x1 along it, z0..z1 out from the wall, the
   * ground's height; `toward`: which end of it is nearer the door (things are set out from that end). Up to two, the
   * first the better; none where the kura is hemmed in.
   */
  aprons: Apron[];
  /** Either side of the door's steps (its side's frame): where a koinobori pole or the kadomatsu stand, if there's ground. */
  flank: { x: number; z: number; ground: number }[];
  /**
   * The paper lantern hung under a front corner of the door's hood (its side's frame: the middle of the lantern's
   * body, its radius and height, its caps and cord), lit when the kura works on into the dusk at harvest; none on a party wall.
   */
  lantern: { x: number; y: number; z: number; r: number; h: number; cap: number; cord: number } | null;
  /** Autumn's harvest: bales (a few for any kura, many beside fields being reaped), straw stacks (niō), a loaded cart. */
  bales: number;
  nio: number;
  cart: boolean;
  /** Rice fields round it (a farm kura): seed rice soaks by it in spring. */
  rice: boolean;
  /** Carp streamers (koinobori) fly by its door in spring (a family with a son). */
  koi: boolean;
  /** Its doors stay shut even on a fine day (not in use); and how early in the morning it opens (0..1, later ones open nearer full day). */
  idle: boolean;
  lag: number;
  /** Colours: plaster (walls, band, gables), door leaves, roof tiles, skirt, joints, and the crest. */
  plaster: string;
  leaf: string;
  roofTone: string;
  skirtTone: string;
  joint: string;
  ink: string;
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

/** A kura's size before it is resized: two tiles across, three long, tall. Its length and storeys ranges. */
export const KURA_DEFAULTS: BlockDefaults = { w: 2, d: 3, h: 2 };
export const KURA_LENGTH = [2, 4] as const, KURA_STOREYS = [1, 2] as const;
/**
 * A kura's measures (ken): the stone base's top (the floor), the wall up to the band's top over the floor (tall:
 * its roof at a two-storey house's wall top, its ridge well under the house's; low: like a one-storey house), the
 * band (a black kura's heavier), the gap under the floating roof, the roof's pitch, a window's opening, the skirt's
 * top over the floor by character, and the door (a man's height, like the house's).
 */
export const KURA_MEASURE = {
  base: 0.26, tall: 2.4, low: 1.88, band: 0.22, bandBlack: 0.26, gap: 0.2, slope: 0.66, window: 0.37,
  skirt: { namako: 0.92, farm: 1.08, black: 0.45 } as Record<KuraCharacter, number>, door: [0.86, 1.04] as const,
};
/** How far the body stands in from the lot's long sides and its gable ends (room for the eaves, and the door's steps). */
export const KURA_SIDE = 0.5, KURA_END = 0.55;
/** A party wall stands this far in from the line between two kura. */
export const KURA_PARTY_GAP = 0.04;
/** How far the roof reaches past the gable ends (the long sides' eaves reach `roof.eave`). */
export const KURA_VERGE = 0.2;
/** Stone steps up to the door: each this deep, and at most this many; the base stands out from the wall this much. */
export const STEP_DEEP = 0.24, MAX_STEPS = 7, BASE_OUT = 0.06;
/** The most a step may rise (ken): a door whose ground falls further than its steps can take goes elsewhere. */
export const STEP_RISE = 0.3;
/** The water landing's steps down from the bank: each this deep and this high, and how far down they go (under the water). */
export const GANGI_DEEP = 0.18, GANGI_RISE = 0.14, GANGI_DOWN = 0.56;
/** A window's frame round its opening. */
export const WIN_FRAME = 0.08;
/** How far a window reaches along its wall each way from its middle: the opening, its frame and a shutter (as wide as half of them) open flat beside it. */
export const winReach = (w: number) => w + 2 * WIN_FRAME;
/** Room over the skirt for the tiled ledge (mizukiri) along its top, under anything above it. */
export const LEDGE_ROOM = 0.14;
/** The door's stepped surround, past the opening at each side and above it. */
export const DOOR_SURROUND = 0.18;
/** How far the door leaves swing open (rad); where each leaf's hinge stands out from the wall, and its thickness. */
export const DOOR_OPEN = 2.8, LEAF_Z = 0.13, LEAF_T = 0.1;
/** The door hood's fall per ken out from the wall, and its tiles' thickness at the edge. */
export const HOOD_SLOPE = 0.38, HOOD_THICK = 0.08;
/**
 * The harvest lantern (chōchin): its radius and height (twice life, or it doesn't read), the cord it hangs by from
 * under the hood's edge, and how far in from the hood's corner it hangs.
 */
export const LANTERN = { r: 0.2, h: 0.5, cap: 0.045, cord: 0.07, inset: 0.21, out: 0.02 };

/**
 * Autumn's harvest: bales (tawara) a kura with no fields near stacks, the most, and how many reaped paddy tiles
 * nearby make one more beyond `farm`; reaped tiles for a straw stack (niō, up to three), and for a loaded cart.
 */
export const HARVEST = { town: 4, farm: 6, most: 36, per: 2, nioFrom: 6, nioPer: 30, cartFrom: 12 };
/** A bale's length and radius (ken): half as big again as life, as the house's things are drawn, or they don't read. */
export const BALE_LEN = 0.75, BALE_R = 0.24;
/** The aprons start past the eaves (ken from the wall), and reach this far over the next tile (share of a tile). */
export const APRON_NEAR = 0.5, APRON_REACH = 0.85, APRON_SHARED = 0.45;

/** A side's wall length (ken). */
export const wallLen = (p: Pick<KuraPlan, 'hw' | 'hd'>, d: Dir) => (d % 2 === 0 ? 2 * p.hw : 2 * p.hd);
/** The middle of a side's wall, measured along that side (left to right seen from outside) from the lot's middle. */
export const wallMid = (p: Pick<KuraPlan, 'cx' | 'cz'>, d: Dir) => [p.cx, -p.cz, -p.cx, p.cz][d];
/** Where along side `d`'s wall (its frame's x) the middle of the side's tile `t` of `n` is. */
export const tileX = (p: Pick<KuraPlan, 'cx' | 'cz' | 'scale'>, d: Dir, t: number, n: number) => (t + 0.5 - n / 2) / p.scale - wallMid(p, d);

/** How far the door's steps may run past its wall: to the lot's edge and a tile beyond (onto the path). */
export const stepsReach = (p: Pick<KuraPlan, 'scale'>, margin: number) => margin + 1 / p.scale;

/**
 * `block`: its size (frontage, length, storeys; see blocks.ts). `site`: where it stands (absent: the menu's
 * thumbnail, the study's bare runs; it stands alone, its door at the front).
 */
export function planKura(rng: Rng, block: Pick<Block, 'w' | 'd' | 'h'> = KURA_DEFAULTS, site?: HouseSite, scale = TUNE.buildings.houseScale): KuraPlan {
  // (always two tiles across its gable ends)
  const tw = KURA_DEFAULTS.w, td = Math.max(KURA_LENGTH[0], Math.min(KURA_LENGTH[1], block.d)), fw = tw / scale, fd = td / scale;
  const tall = block.h >= 2;
  // ---------- character, and every measure the seed draws: first, so a resize or a new neighbour keeps the kura ----------
  const character = choose<KuraCharacter>(rng, [['namako', 0.45], ['farm', 0.4], ['black', 0.15]]);
  const black = character === 'black', aged = !black && rng() < 0.35;
  // (lime plaster a little warm and dulled with age, never a fresh white: the townhouse's bands are the bright white)
  const plaster = black ? choose(rng, [['#2f3032', 0.6], ['#363739', 0.4]]) : aged ? '#e0d8c6' : choose(rng, [['#ece6d8', 0.6], ['#e6dfcf', 0.4]]);
  const roofTone = black ? '#9a8f8d' : choose(rng, [['#bca5a3', 0.6], ['#aa9593', 0.4]]);
  const skirtTone = character === 'namako' ? choose(rng, [['#646a6e', 0.6], ['#5a6064', 0.4]]) : character === 'farm' ? choose(rng, [['#7a5c46', 0.55], ['#6e5240', 0.45]]) : '#232426';
  const crestKind = choose<CrestKind>(rng, [['maru', 0.3], ['hishi', 0.25], ['nibiki', 0.25], ['yama', 0.2]]);
  // every height from its storeys (and its skirt from its character), never the seed, like the townhouse's storeys:
  // kura of a height line up, their eaves, bands, ridges and doors level along a row or a block
  const { base, gap, slope: pitch, door: [dw, dh] } = KURA_MEASURE, wallTop = base + (tall ? KURA_MEASURE.tall : KURA_MEASURE.low);
  const bandH = black ? KURA_MEASURE.bandBlack : KURA_MEASURE.band, slope = pitch * TUNE.buildings.roofPitch;
  const ws = KURA_MEASURE.window * (tall ? 1 : 0.85), skirtRoll = KURA_MEASURE.skirt[character];
  const windowRolls = [1, 3].map(() => ({ n: rng(), jitter: range(rng, -0.08, 0.08) })), backRoll = rng(), sideRoll = rng();

  // ---------- the body in its lot: in from the sides, or up to the line shared with the next kura in a row ----------
  const sides = site?.sides;
  const party = ([0, 1, 2, 3] as Dir[]).map((d) => !!sides?.[d].party) as KuraPlan['party'];
  const right = party[1] ? fw / 2 - KURA_PARTY_GAP : fw / 2 - KURA_SIDE, left = party[3] ? -fw / 2 + KURA_PARTY_GAP : -fw / 2 + KURA_SIDE;
  const front = party[0] ? fd / 2 - KURA_PARTY_GAP : fd / 2 - KURA_END, back = party[2] ? -fd / 2 + KURA_PARTY_GAP : -fd / 2 + KURA_END;
  const hw = (right - left) / 2, cx = (right + left) / 2, hd = (front - back) / 2, cz = (front + back) / 2;
  const band = { y0: wallTop - bandH, y1: wallTop, out: black ? 0.09 : 0.07, step: true };
  const plate = wallTop + gap;
  // (a body widened to a party wall keeps its ridge where it was: the pitch eases instead)
  const roof: Roof = {
    form: 'kirizuma', mat: 'kawara', slope: slope * Math.min(1, (fw / 2 - KURA_SIDE) / hw), eave: 0.42, sori: 0.06, lift: 0.03, thick: black ? 0.16 : 0.13, hip: 0, ridgeX: false,
    // (short verges, as on a real kura: the plastered gable and its crest show under them)
    // (the roof's frame turned: its −x end is the front), stopping at the line where the next kura runs on
    verges: [party[0] ? KURA_PARTY_GAP * 0.5 : KURA_VERGE, party[2] ? KURA_PARTY_GAP * 0.5 : KURA_VERGE],
    // the long sides' eaves (the roof's frame turned: its +z is the right side), stopping at a party wall's line
    eaves: [party[1] ? KURA_PARTY_GAP * 0.5 : 0.42, party[3] ? KURA_PARTY_GAP * 0.5 : 0.42],
  };
  const sill = band.y0 - 0.26 - ws;
  const skirt = Math.min(sill - WIN_FRAME - LEDGE_ROOM, base + skirtRoll);
  const hood = { w: dw + 2 * DOOR_SURROUND + 0.24, out: 0.42, y: base + dh + DOOR_SURROUND + 0.16 };
  const geo = { cx, cz, hw, hd, scale };
  // (each side's margin: from its wall to the lot's edge)
  const margin = (d: Dir) => (party[d] ? KURA_PARTY_GAP : d % 2 === 0 ? KURA_END : KURA_SIDE);

  // ---------- the ground: under it (the stone base), and outside each side's tiles ----------
  const under = Math.max(0, ...(site?.under ?? [0])) / scale;
  const groundOut = (d: Dir, t: number) => (sides?.[d].terrain?.[t]?.height ?? 0) / scale;
  const stepsFor = (g: number, m: number) => {
    const drop = base - g, n = Math.max(1, Math.ceil(drop / STEP_RISE - 1e-6));
    return n <= MAX_STEPS && BASE_OUT + n * STEP_DEEP <= stepsReach({ scale }, m) + 1e-6 ? n : -1;
  };

  // ---------- the door: where a path comes (a gable end first), else the front ----------
  const edge = (d: Dir): Edge[] => sides?.[d].tiles ?? [];
  const blocked = (e: Edge) => e === 'water' || e === 'rim' || e === 'house' || e === 'building';
  type Cand = { d: Dir; x: number; t: number; n: number; steps: number; ground: number; score: number };
  const cands: Cand[] = [];
  for (const d of [0, 2, 1, 3] as Dir[]) {
    if (party[d]) continue;
    const tiles = edge(d), n = d % 2 === 0 ? tw : td, L = wallLen(geo, d);
    // a gable end: the door in its middle (the tiles either side of it); a long side: at the path tile nearest the middle
    const mid = (t: number) => Math.abs(t + 0.5 - n / 2) + (tiles[t] === 'path' ? 0 : n);
    const at = d % 2 === 0 ? [0] : Array.from({ length: n }, (_, t) => t).sort((a, b) => mid(a) - mid(b));
    for (const t of at) {
      if (site && blocked(tiles[t] ?? 'open')) continue;
      const x = d % 2 === 0 ? 0 : Math.max(-L / 2 + hood.w / 2 + 0.1, Math.min(L / 2 - hood.w / 2 - 0.1, tileX(geo, d, t, n)));
      // the ground under the door's steps: the side's tiles it stands before
      const ts = d % 2 === 0 ? [0, n - 1] : [t];
      if (ts.some((k) => site && blocked(tiles[k] ?? 'open'))) continue;
      const ground = Math.min(...ts.map((k) => groundOut(d, k)));
      if (ground > base - 0.02 && site) continue; // (higher ground outside: no door into a bank)
      const steps = stepsFor(Math.min(ground, 0), margin(d));
      if (steps < 0) continue;
      const path = ts.filter((k) => tiles[k] === 'path').length;
      // a path to it first; then a gable end over a long side, the front over the back; a short flight over a long one
      cands.push({ d, x, t, n, steps, ground: Math.min(ground, 0), score: path * 10 + (d === 0 ? 3 : d === 2 ? 2 : 0) - steps * 0.1 });
      break;
    }
  }
  cands.sort((a, b) => b.score - a.score);
  // nowhere to put it by the rules (water, the rim, buildings all round, or ground falling too far): the side with
  // the least in its way, the front first
  const fallback = () => {
    // (a gable end needs both its tiles clear, a long side one; level ground over a bank)
    const tiles = (d: Dir) => edge(d).map((e, t) => ({ e, t })).filter(({ e }) => !blocked(e));
    const fit = (d: Dir) => (d % 2 === 0 ? tiles(d).length === edge(d).length : tiles(d).length > 0) ? 2 : 0;
    const level = (d: Dir) => (edge(d).every((_, t) => groundOut(d, t) <= base - 0.02) ? 1 : 0);
    const d = ([0, 2, 1, 3] as Dir[]).filter((k) => !party[k]).sort((a, b) => fit(b) + level(b) - fit(a) - level(a))[0] ?? 0;
    const n = edge(d).length || (d % 2 === 0 ? tw : td), t = d % 2 === 0 ? 0 : edge(d).findIndex((e) => !blocked(e));
    const L = wallLen(geo, d), x = d % 2 === 0 || t < 0 ? 0 : Math.max(-L / 2 + hood.w / 2 + 0.1, Math.min(L / 2 - hood.w / 2 - 0.1, tileX(geo, d, t, n)));
    const ground = Math.min(0, ...(d % 2 === 0 ? [0, n - 1] : [Math.max(0, t)]).map((k) => groundOut(d, k)));
    return { d, x, ground, steps: Math.min(MAX_STEPS, Math.max(1, Math.ceil((base - ground) / STEP_RISE - 1e-6))) };
  };
  const best = cands[0] ?? fallback();
  const door = { d: best.d, x: best.x, w: dw, h: dh, hood, steps: Math.max(1, Math.min(MAX_STEPS, best.steps)), ground: best.ground };

  // ---------- a landing of stone steps down into the water a side stands on ----------
  let landing: KuraPlan['landing'] = null;
  for (const d of [0, 2, 1, 3] as Dir[]) {
    const tiles = edge(d);
    if (!site || party[d] || d === door.d || tiles.filter((e) => e === 'water').length * 2 < tiles.length) continue;
    const L = wallLen(geo, d), w = Math.min(1.1, L - 0.6);
    // (in the middle of the water's run along the side)
    const wet = tiles.map((e, t) => (e === 'water' ? t : -1)).filter((t) => t >= 0), mid = (wet[0] + wet[wet.length - 1]) / 2;
    const x = d % 2 === 0 ? 0 : Math.max(-L / 2 + w / 2 + 0.15, Math.min(L / 2 - w / 2 - 0.15, tileX(geo, d, mid, tiles.length)));
    landing = { d, x, w, from: margin(d), steps: Math.ceil(GANGI_DOWN / GANGI_RISE) };
    break;
  }

  // ---------- windows (never on the ground floor, the front, a party wall, or a wall against another building) ----------
  const windows: KuraWindow[] = [];
  const faces = (d: Dir) => !party[d] && !(site && edge(d).length && edge(d).every((e) => e === 'house' || e === 'building'));
  const doorClear = (w: KuraWindow) => w.d !== door.d || !overlaps(windowBox(w), doorBox({ ...door, base }), 0.1);
  const longSide = (d: Dir, roll: { n: number; jitter: number }, most: number) => {
    const L = wallLen(geo, d), reach = winReach(ws), fit = Math.floor((L - 0.3) / (2 * reach + 0.35));
    const n = Math.min(fit, most, roll.n < 0.2 ? 0 : roll.n < 0.62 ? 1 : 2 + (roll.n > 0.9 ? 1 : 0));
    for (let k = 0; k < n; k++) {
      const x = -L / 2 + L * (k + 0.5) / n + (n === 1 ? roll.jitter * L : 0);
      const w = { d, x: Math.max(-L / 2 + reach + 0.1, Math.min(L / 2 - reach - 0.1, x)), y: sill, w: ws, h: ws };
      if (doorClear(w)) windows.push(w);
    }
  };
  if (tall) {
    ([1, 3] as Dir[]).forEach((d, k) => { if (faces(d)) longSide(d, windowRolls[k], 3); });
    if (backRoll < 0.35 && faces(2) && door.d !== 2) windows.push({ d: 2, x: 0, y: sill, w: ws, h: ws });
  } else ([1, 3] as Dir[]).forEach((d, k) => { if (faces(d) && (sideRoll < 0.5) === (k === 0)) longSide(d, { n: 0.5, jitter: windowRolls[k].jitter }, 1); });
  // never a blind kura: one window on an open long side at least (if it has one), else on a gable end
  if (!windows.some((w) => w.d % 2 === 1)) {
    for (const d of (sideRoll < 0.5 ? [1, 3] : [3, 1]) as Dir[]) {
      if (!faces(d)) continue;
      const before = windows.length;
      longSide(d, { n: 0.5, jitter: 0 }, 1);
      if (windows.length > before) break;
      // (the door's in the way of the middle one: one end or the other)
      const L = wallLen(geo, d), reach = winReach(ws);
      for (const x of [-L / 2 + reach + 0.15, L / 2 - reach - 0.15]) {
        const w = { d, x, y: sill, w: ws, h: ws };
        if (doorClear(w)) { windows.push(w); break; }
      }
      if (windows.length > before) break;
    }
  }
  if (!windows.length) for (const d of [2, 0] as Dir[]) {
    const w = { d, x: 0, y: sill, w: ws, h: ws };
    if (faces(d) && doorClear(w)) { windows.push(w); break; }
  }

  // ---------- aprons: free, level ground just outside the lot, past the eaves, where the season's things stand ----------
  const free = (e: Edge) => e === 'open' || e === 'garden';
  const runs: (Apron & { score: number })[] = [];
  for (const d of [0, 1, 2, 3] as Dir[]) {
    if (party[d]) continue;
    const tiles = site ? edge(d) : Array.from({ length: d % 2 === 0 ? tw : td }, (): Edge => 'open'), n = tiles.length;
    // (the door's approach and the water steps keep their tiles)
    const keep: [number, number][] = [];
    if (door.d === d) keep.push([door.x - door.hood.w / 2 - 0.2, door.x + door.hood.w / 2 + 0.2]);
    if (landing?.d === d) keep.push([landing.x - landing.w / 2 - 0.1, landing.x + landing.w / 2 + 0.1]);
    const span = (t: number): [number, number] => [tileX(geo, d, t, n) - 0.5 / scale, tileX(geo, d, t, n) + 0.5 / scale];
    const ok = tiles.map((e, t) => free(e) && Math.abs(groundOut(d, t)) <= 0.25 && !keep.some(([a, b]) => span(t)[0] < b && a < span(t)[1]));
    for (let t = 0; t < n; t++) {
      if (!ok[t]) continue;
      let u = t;
      while (u + 1 < n && ok[u + 1]) u++;
      const x0 = span(t)[0], x1 = span(u)[1], ground = Math.min(...tiles.slice(t, u + 1).map((_, k) => groundOut(d, t + k)));
      // (the door's end: the door itself on this side, else the front end of a long side, or its back if the door is)
      const front: -1 | 1 = d === 1 ? -1 : 1;
      const toward: -1 | 1 = d === door.d ? (door.x < (x0 + x1) / 2 ? -1 : 1) : door.d === 2 ? (-front as -1 | 1) : front;
      // (over the whole next tile, or half of it where another building stands beyond it and shares it)
      const shared = !!sides?.[d].crowded?.slice(t, u + 1).some(Boolean);
      runs.push({ d, x0, x1, z0: APRON_NEAR, z1: margin(d) + (shared ? APRON_SHARED : APRON_REACH) / scale, ground, toward, score: (x1 - x0) + (d % 2 === 1 ? 1 : 0) + (d === door.d ? 0.5 : 0) });
      t = u;
    }
  }
  runs.sort((a, b) => b.score - a.score);
  // (the best, and the best on another side)
  const aprons: Apron[] = runs.slice(0, 1).concat(runs.filter((r) => runs[0] && r.d !== runs[0].d).slice(0, 1)).map(({ score: _, ...a }) => a);
  // either side of the door's steps, on ground that will take a pole or a pine
  const flank: KuraPlan['flank'] = [];
  if (!party[door.d]) {
    const n = (site ? edge(door.d) : []).length || (door.d % 2 === 0 ? tw : td), L = wallLen(geo, door.d);
    for (const sx of [-1, 1]) {
      const x = door.x + sx * (door.hood.w / 2 + 0.28), z = BASE_OUT + 0.45;
      if (Math.abs(x) > L / 2 + margin((sx > 0 ? (door.d + 1) % 4 : (door.d + 3) % 4) as Dir) - 0.1) continue;
      const t = Math.max(0, Math.min(n - 1, Math.floor((x + wallMid(geo, door.d)) * scale + n / 2)));
      const e = site ? edge(door.d)[t] : 'open';
      if (blocked(e) || Math.abs(groundOut(door.d, t)) > 0.25) continue;
      flank.push({ x, z, ground: z > margin(door.d) ? Math.min(0, groundOut(door.d, t)) : 0 });
    }
  }
  // the lantern, under the hood's front corner nearer the wall's middle, out past where the door leaves lie open
  const lantern = party[door.d] ? null : (() => {
    const sx = door.x > 0 ? -1 : 1, { r, h, cap, cord } = LANTERN;
    const eave = door.hood.y - HOOD_SLOPE * door.hood.out - HOOD_THICK;
    return { x: door.x + sx * (door.hood.w / 2 - LANTERN.inset), y: eave - cord - cap - h / 2, z: door.hood.out + LANTERN.out, r, h, cap, cord };
  })();
  const paddy = site?.paddy ?? { rice: 0, reaped: 0 };
  const bales = paddy.rice > 0 ? Math.min(HARVEST.most, HARVEST.farm + Math.floor(paddy.reaped / HARVEST.per)) : HARVEST.town;
  const nio = paddy.reaped >= HARVEST.nioFrom ? Math.min(3, 1 + Math.floor(paddy.reaped / HARVEST.nioPer)) : 0;

  // ---------- the crest, in each gable ----------
  const rise = roof.slope * hw;
  const crest = { kind: crestKind, y: plate + rise * 0.4, r: Math.min(0.3, rise * 0.3) };

  // ---------- where the plaster has come away (an old kura): on bare plaster, clear of everything else ----------
  const patches: KuraPatch[] = [];
  if (aged) {
    const want = 2 + Math.floor(rng() * 3);
    for (let tries = 0; patches.length < want && tries < 40; tries++) {
      const d = Math.floor(rng() * 4) as Dir, L = wallLen(geo, d);
      const w = range(rng, 0.2, 0.45), h = range(rng, 0.12, 0.28);
      const x = range(rng, -L / 2 + w / 2 + 0.15, L / 2 - w / 2 - 0.15), y = range(rng, skirt + h / 2 + 0.12, band.y0 - h / 2 - 0.12);
      const p = { d, x, y, w, h };
      if (!party[d] && patchClear(p, { windows, door, skirt, band, base }, patches)) patches.push(p);
    }
  }

  // (drawn last, so they never change the rest of the kura)
  const idle = rng() < 0.2, lag = rng(), koi = rng() < 0.75;
  return {
    character, tw, td, scale, fw, fd, tall, cx, cz, hw, hd, party, base, under, band, plate, roof, skirt, door, landing, windows, crest, patches,
    aprons, flank, lantern, bales, nio, cart: paddy.reaped >= HARVEST.cartFrom, rice: paddy.rice > 0, koi, idle, lag,
    plaster, leaf: black ? '#262729' : aged ? '#ddd5c3' : '#e9e4d8', roofTone, skirtTone,
    joint: aged ? '#e0dacb' : '#eeeae0', ink: black ? '#eeeae0' : '#2e2f31',
  };
}

type Box = [number, number, number, number];
export const overlaps = (a: Box, b: Box, gap = 0) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
/** What a window takes up on its wall (x0, y0, x1, y1): its frame, its open shutters, its hood. */
export const windowBox = (w: KuraWindow): Box => [w.x - winReach(w.w), w.y - WIN_FRAME, w.x + winReach(w.w), w.y + w.h + WIN_FRAME + 0.16];
/** What the door takes up on its wall: its surround and the hood over it. */
export const doorBox = (door: Pick<KuraPlan['door'], 'x' | 'hood'> & { base: number }): Box => [door.x - door.hood.w / 2, door.base, door.x + door.hood.w / 2, door.hood.y + 0.06];
function patchClear(p: KuraPatch, k: Pick<KuraPlan, 'windows' | 'door' | 'skirt' | 'band' | 'base'>, others: KuraPatch[]) {
  const b: Box = [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2];
  if (b[1] < k.skirt + 0.08 || b[3] > k.band.y0 - 0.08) return false;
  if (k.windows.some((w) => w.d === p.d && overlaps(b, windowBox(w), 0.08))) return false;
  if (p.d === k.door.d && overlaps(b, doorBox({ ...k.door, base: k.base }), 0.08)) return false;
  return !others.some((o) => o.d === p.d && overlaps(b, [o.x - o.w / 2, o.y - o.h / 2, o.x + o.w / 2, o.y + o.h / 2], 0.1));
}

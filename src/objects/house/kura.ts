import type { Rng } from '../build';
import { TUNE } from '../../tune';
import type { Dir, Roof } from './plan';

/**
 * The kura: a fireproof storehouse (dozō). A timber frame buried in thick mud walls under lime plaster, so it reads
 * as one solid, nearly blind mass: a tall plastered body on a stone base, a thick plaster band (hachimaki) under the
 * eaves, and over it a tile roof that floats on its own (oki-yane), a dark gap between it and the walls. One pair of
 * heavy plastered doors (kannon-biraki) in a stepped surround under a small tile hood, stone steps up to it; a few
 * small windows high up on the sides and back, their thick shutters swung open against the wall, bars in the opening and a small tile hood
 * over each; the family's crest in the gable.
 *
 * Characters, drawn first from the seed:
 * - namako: the town kura. White plaster over a skirt of grey square tiles set diagonally, raised white joints.
 * - black: a merchant's kura. Black plaster all over, a heavier stepped band and ridge, the crest in white.
 * - farm: plaster above, a skirt of weathered cedar boards below, held by battens and rails.
 *
 * Its gable end is its front (+Z), where the door is; the ridge runs front to back. Pure data, in ken, shrunk to
 * its tiles by `scale` (tiles per ken), like the townhouse; built by kuraMesh.
 */

export type KuraCharacter = 'namako' | 'black' | 'farm';
export type CrestKind = 'maru' | 'hishi' | 'nibiki' | 'yama';

/** A window in a side's frame (x along the wall, left to right from outside; y its sill), w by h. */
export interface KuraWindow { d: Dir; x: number; y: number; w: number; h: number }
/** A patch where the plaster has come away, showing the mud wall behind (a side's frame, centred at x, y). */
export interface KuraPatch { d: Dir; x: number; y: number; w: number; h: number }

export interface KuraPlan {
  character: KuraCharacter;
  /** Lot in tiles (frontage, depth) and in ken; tiles per ken. */
  tw: number;
  td: number;
  scale: number;
  fw: number;
  fd: number;
  /** The walled body: half width and depth, and its middle's offset toward the front (z). */
  hw: number;
  hd: number;
  cz: number;
  /** Top of the stone base: the floor, and the doorsill. */
  base: number;
  /** The plaster band under the eaves: bottom and top, how far it stands out, and a second, lower step (black kura). */
  band: { y0: number; y1: number; out: number; step: boolean };
  /** The floating roof's plate (it rests this far above the band: the dark gap between). */
  plate: number;
  roof: Roof;
  /** The skirt round the foot of the walls: up to this height (namako tiles, charred boards, a black koshimaki). */
  skirt: number;
  door: { w: number; h: number; hood: { w: number; out: number; y: number }; steps: number };
  windows: KuraWindow[];
  crest: { kind: CrestKind; y: number; r: number };
  patches: KuraPatch[];
  /** Colours: plaster (walls, band, gables), door leaves, roof tiles, skirt, and the crest. */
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

/** The kura's lot in tiles: two wide (its gable front), three deep. */
export const KURA_TILES: [number, number] = [2, 3];
/** How far the body stands in from the lot's sides, back and front (room for the eaves; at the front, the door's steps). */
export const KURA_SIDE = 0.5, KURA_BACK = 0.5, KURA_FRONT = 0.58;
/** How far the roof reaches past the gable ends (the long sides' eaves reach `roof.eave`). */
export const KURA_VERGE = 0.2;
/** Stone steps up to the door: each this deep; the base stands out from the wall this much. */
export const STEP_DEEP = 0.24, BASE_OUT = 0.06;
/** A window's frame round its opening, and the gap between a window's open shutters and anything else on the wall. */
export const WIN_FRAME = 0.08, WIN_GAP = 0.14;
/** How far a window reaches along its wall each way from its middle: the opening, its frame and the two shutters open flat beside it. */
export const winReach = (w: number) => w / 2 + WIN_FRAME + w / 2;
/** Room over the skirt for the tiled ledge (mizukiri) along its top, under anything above it. */
export const LEDGE_ROOM = 0.14;
/** The door's stepped surround, past the opening at each side and above it. */
export const DOOR_SURROUND = 0.18;

/** A side's wall length (ken). */
export const wallLen = (p: Pick<KuraPlan, 'hw' | 'hd'>, d: Dir) => (d % 2 === 0 ? 2 * p.hw : 2 * p.hd);

export function planKura(rng: Rng, scale = TUNE.buildings.houseScale): KuraPlan {
  const [tw, td] = KURA_TILES, fw = tw / scale, fd = td / scale;
  // ---------- character: drawn first, so the rest of the kura follows from it ----------
  const character = choose<KuraCharacter>(rng, [['namako', 0.45], ['farm', 0.4], ['black', 0.15]]);
  const black = character === 'black', aged = !black && rng() < 0.35;
  // (lime plaster a little warm and dulled with age, never a fresh white: the townhouse's bands are the bright white)
  const plaster = black ? choose(rng, [['#2f3032', 0.6], ['#363739', 0.4]]) : aged ? '#e0d8c6' : choose(rng, [['#ece6d8', 0.6], ['#e6dfcf', 0.4]]);
  const roofTone = black ? '#9a8f8d' : choose(rng, [['#bca5a3', 0.6], ['#aa9593', 0.4]]);
  const skirtTone = character === 'namako' ? choose(rng, [['#646a6e', 0.6], ['#5a6064', 0.4]]) : character === 'farm' ? choose(rng, [['#7a5c46', 0.55], ['#6e5240', 0.45]]) : '#232426';
  const crestKind = choose<CrestKind>(rng, [['maru', 0.3], ['hishi', 0.25], ['nibiki', 0.25], ['yama', 0.2]]);

  // ---------- massing ----------
  const hw = fw / 2 - KURA_SIDE, hd = (fd - KURA_BACK - KURA_FRONT) / 2, cz = (KURA_BACK - KURA_FRONT) / 2;
  const base = range(rng, 0.22, 0.3);
  // beside a house it is the lesser building: a tall kura (a loft inside) takes its roof up to a two-storey
  // house's wall top, its ridge well under the house's; a low one stands like a one-storey house
  const tall = rng() < 0.6, wallTop = base + (tall ? range(rng, 2.3, 2.5) : range(rng, 1.82, 1.95));
  const bandH = black ? 0.26 : range(rng, 0.2, 0.24);
  const band = { y0: wallTop - bandH, y1: wallTop, out: black ? 0.09 : 0.07, step: true };
  const plate = wallTop + range(rng, 0.18, 0.22);
  const roof: Roof = {
    form: 'kirizuma', mat: 'kawara', slope: range(rng, 0.62, 0.7) * TUNE.buildings.roofPitch, eave: 0.42,
    sori: 0.06, lift: 0.03, thick: black ? 0.16 : 0.13, hip: 0, ridgeX: false,
    // (short verges, as on a real kura: the plastered gable and its crest show under them)
    verges: [KURA_VERGE, KURA_VERGE],
  };
  // windows: few, small, high, their hoods clear of the band (a low kura's a little smaller); the skirt and the
  // tiled ledge along its top stop under them
  const ws = range(rng, 0.34, 0.4) * (tall ? 1 : 0.85), sill = band.y0 - 0.26 - ws;
  const skirt = Math.min(sill - WIN_FRAME - LEDGE_ROOM,
    character === 'namako' ? base + range(rng, 0.8, 1.05) : character === 'farm' ? base + range(rng, 0.95, 1.2) : base + 0.45);

  // ---------- the door, in the middle of the front gable ----------
  // (a man's height, like the house's doors)
  const dw = range(rng, 0.82, 0.9), dh = range(rng, 1.0, 1.08);
  const door = { w: dw, h: dh, hood: { w: dw + 2 * DOOR_SURROUND + 0.24, out: 0.42, y: base + dh + DOOR_SURROUND + 0.16 }, steps: base > 0.26 ? 2 : 1 };

  // ---------- windows (never on the ground floor) ----------
  const windows: KuraWindow[] = [];
  if (tall) {
    // (the front is the door under its hood, and the crest over it in the gable: no window)
    // the long sides: one or two each (one side may be blind); the back gable: now and then one
    for (const d of [1, 3] as Dir[]) {
      const n = choose(rng, [[0, 0.2], [1, 0.45], [2, 0.35]] as const), L = 2 * hd;
      if (n === 1) windows.push({ d, x: range(rng, -0.25, 0.25) * L, y: sill, w: ws, h: ws });
      if (n === 2) { const at = L * range(rng, 0.22, 0.27); windows.push({ d, x: -at, y: sill, w: ws, h: ws }, { d, x: at, y: sill, w: ws, h: ws }); }
    }
    if (rng() < 0.35) windows.push({ d: 2, x: 0, y: sill, w: ws, h: ws });
    // never a blind kura: one window on a long side at least
    if (!windows.some((w) => w.d % 2 === 1)) windows.push({ d: rng() < 0.5 ? 1 : 3, x: 0, y: sill, w: ws, h: ws });
  }
  // a low kura: one window high on a long side, under the band
  else windows.push({ d: rng() < 0.5 ? 1 : 3, x: 0, y: sill, w: ws, h: ws });

  // ---------- the crest, in the gable (both ends) ----------
  const rise = roof.slope * hw;
  const crest = { kind: crestKind, y: plate + rise * 0.4, r: Math.min(0.3, rise * 0.3) };

  // ---------- where the plaster has come away (an old kura): on bare plaster, clear of everything else ----------
  const patches: KuraPatch[] = [];
  if (aged) {
    const want = 2 + Math.floor(rng() * 3);
    for (let tries = 0; patches.length < want && tries < 40; tries++) {
      const d = Math.floor(rng() * 4) as Dir, L = wallLen({ hw, hd }, d);
      const w = range(rng, 0.2, 0.45), h = range(rng, 0.12, 0.28);
      const x = range(rng, -L / 2 + w / 2 + 0.15, L / 2 - w / 2 - 0.15), y = range(rng, skirt + h / 2 + 0.12, band.y0 - h / 2 - 0.12);
      const p = { d, x, y, w, h };
      if (patchClear(p, { windows, door, skirt, band, base }, patches)) patches.push(p);
    }
  }

  return {
    character, tw, td, scale, fw, fd, hw, hd, cz, base, band, plate, roof, skirt, door, windows, crest, patches,
    plaster, leaf: black ? '#262729' : aged ? '#ddd5c3' : '#e9e4d8', roofTone, skirtTone,
    joint: aged ? '#e0dacb' : '#eeeae0', ink: black ? '#eeeae0' : '#2e2f31',
  };
}

type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box, gap = 0) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
/** What a window takes up on its wall (x0, y0, x1, y1): its frame, its open shutters, its hood. */
export const windowBox = (w: KuraWindow): Box => [w.x - winReach(w.w), w.y - WIN_FRAME, w.x + winReach(w.w), w.y + w.h + WIN_FRAME + 0.16];
/** What the door takes up on the front: its surround and the hood over it. */
export const doorBox = (door: KuraPlan['door'], base: number): Box => [-door.hood.w / 2, base, door.hood.w / 2, door.hood.y + 0.06];
function patchClear(p: KuraPatch, k: Pick<KuraPlan, 'windows' | 'door' | 'skirt' | 'band' | 'base'>, others: KuraPatch[]) {
  const b: Box = [p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2];
  if (b[1] < k.skirt + 0.08 || b[3] > k.band.y0 - 0.08) return false;
  if (k.windows.some((w) => w.d === p.d && overlaps(b, windowBox(w), 0.08))) return false;
  if (p.d === 0 && overlaps(b, doorBox(k.door, k.base), 0.08)) return false;
  return !others.some((o) => o.d === p.d && overlaps(b, [o.x - o.w / 2, o.y - o.h / 2, o.x + o.w / 2, o.y + o.h / 2], 0.1));
}

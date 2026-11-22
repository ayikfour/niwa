import type { Rng } from '../build';
import { TUNE } from '../../tune';
import { isDoor, isPaper, layoutOpenings, type Bay } from './openings';
export type { Bay } from './openings';

/**
 * The rules that turn a footprint (in tiles) and a seed into a house plan: what kind of house it is, its roof,
 * what each side shows and how tall everything stands. Pure data: `houseMesh` builds the plan.
 *
 * Local space as for every model: the footprint is centred on x = z = 0, the ground is y = 0, the front faces +Z.
 * One tile is one ken (the bay a traditional house is measured in), so bays come out about a tile wide.
 */

/** The house offered in the menu: a farmhouse on a 3 × 3 lot (one model, refined until it's right). */
export const MODEL = { tiles: [3, 3] as [number, number], opts: { kind: 'minka', yard: true } as PlanOptions };
export const planModel = (rng: Rng, scale = TUNE.buildings.houseScale) => planHouse(MODEL.tiles[0], MODEL.tiles[1], rng, scale, MODEL.opts);

/** The footprints (tiles) of the earlier procedural houses (still loadable, no longer in the menu). */
export const HOME_SIZES = [[2, 2], [3, 3], [3, 5], [4, 4], [4, 5], [5, 6], [6, 6]] as const;

/** Tea hut, cottage, farmhouse, townhouse, garden villa. */
export type Kind = 'chashitsu' | 'koya' | 'minka' | 'machiya' | 'sukiya';
/** Gable, hipped, hip-and-gable. */
export type RoofForm = 'kirizuma' | 'yosemune' | 'irimoya';
/** Fired tile, thatch, bark or wood shingle. */
export type RoofMat = 'kawara' | 'thatch' | 'shingle';
/** 0 front (+Z), 1 right (+X), 2 back (−Z), 3 left (−X). */
export type Dir = 0 | 1 | 2 | 3;

export interface Roof {
  form: RoofForm;
  mat: RoofMat;
  /** Rise per unit run. */
  slope: number;
  /** How far the eaves reach past the walls. */
  eave: number;
  /** How much the slope sags (a concave sweep, steeper near the ridge). */
  sori: number;
  /** How far the eave corners turn up. */
  lift: number;
  /** Thickness at the eave edge. */
  thick: number;
  /** Hip-and-gable: share of the run that is hipped before the gable takes over. */
  hip: number;
  /** The ridge runs along X (else along Z). */
  ridgeX: boolean;
  /** Hip-and-gable: a lattice of slats over the small gable (else plain, like a townhouse's white gable). */
  slats?: boolean;
  /**
   * Gable roof: how far it reaches past the end walls at −X and +X (else `eave`). Short at a party wall, where it
   * stops at the line between two houses (no ridge-end tile there: the neighbour's roof runs on).
   */
  verges?: [number, number];
  /** Gable roof: how far it reaches past the front (+Z) and back walls (else `eave`); short where a wing joins the part it serves. */
  eaves?: [number, number];
}
/** A pent roof (hisashi) along one side, below the main eave: over a veranda, or a shop front. */
export interface Skirt { mat: RoofMat; slope: number; out: number; y: number }
export interface Side {
  /** Bays left to right as seen from outside. */
  bays: Bay[];
  /** Veranda (engawa) depth, 0 for none, over bays [from, to]. */
  engawa: number;
  from: number;
  to: number;
  skirt: Skirt | null;
  /** Bays lit at night (rooms with a lamp). */
  lit: number[];
}
export interface HousePlan {
  kind: Kind;
  fw: number;
  fd: number;
  /** The walled body: centre and half sizes. */
  cx: number;
  cz: number;
  hw: number;
  hd: number;
  /** Floor, head rail (top of doors and room openings) and wall-plate heights. */
  floor: number;
  head: number;
  plate: number;
  roof: Roof;
  sides: [Side, Side, Side, Side];
  /** Upper wall: earth plaster or boards; lower wall (wainscot): boards, charred boards or plaster. */
  upper: 'plaster' | 'board';
  lower: 'board' | 'yakisugi' | 'plaster';
  plaster: string;
  timber: string;
  /** How big a ken is in tiles: the builder shrinks the plan (laid out in ken) by this. */
  scale: number;
  /** Shop-front lattice colour (bengara red or dark timber). */
  lattice: string;
  roofTone: string;
  /** Doorway curtain colour, if any. */
  noren: string | null;
  /** A firewood stack against a wall, in front of a bay with no door. */
  firewood: { d: Dir; bay: number } | null;
  /** A hearth inside: smoke from the ridge. */
  smoke: boolean;
  /** A low upper storey with slit windows over a shop front (townhouse). */
  mushiko: boolean;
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

/** Most the roof may reach past the footprint. */
const OVERHANG = 0.1;
/** Typical bay width (a ken, a little under a tile so the eaves fit). */
const KEN = 0.92;

function pickKind(fw: number, fd: number, rng: Rng): Kind {
  const short = Math.min(fw, fd), area = fw * fd;
  if (short <= 2) return 'chashitsu';
  // a narrow front on a deep lot is a townhouse
  if (fw <= 3 && fd >= 4) return choose(rng, [['machiya', 0.75], ['koya', 0.25]]);
  if (area <= 12) return choose(rng, [['koya', 0.7], ['chashitsu', 0.12], ['minka', 0.18]]);
  if (area <= 20) return choose(rng, [['minka', 0.55], ['sukiya', 0.35], ['koya', 0.1]]);
  return choose(rng, [['minka', 0.5], ['sukiya', 0.5]]);
}

function pickRoof(kind: Kind, rng: Rng): Pick<Roof, 'form' | 'mat'> {
  switch (kind) {
    case 'chashitsu': {
      // a low gable or hip-and-gable; a pyramid only under thatch (a rustic hut), never a tiled kiosk
      const mat = choose<RoofMat>(rng, [['thatch', 0.45], ['shingle', 0.55]]);
      return { mat, form: mat === 'thatch'
        ? choose(rng, [['irimoya', 0.5], ['yosemune', 0.35], ['kirizuma', 0.15]])
        : choose(rng, [['kirizuma', 0.6], ['irimoya', 0.4]]) };
    }
    case 'koya': return {
      mat: choose(rng, [['kawara', 0.4], ['thatch', 0.3], ['shingle', 0.3]]),
      form: choose(rng, [['kirizuma', 0.6], ['yosemune', 0.2], ['irimoya', 0.2]]),
    };
    case 'minka': {
      const mat = choose<RoofMat>(rng, [['thatch', 0.7], ['kawara', 0.3]]);
      return { mat, form: mat === 'thatch'
        ? choose(rng, [['yosemune', 0.45], ['irimoya', 0.45], ['kirizuma', 0.1]])
        : choose(rng, [['irimoya', 0.5], ['kirizuma', 0.3], ['yosemune', 0.2]]) };
    }
    case 'machiya': return { mat: 'kawara', form: 'kirizuma' };
    case 'sukiya': return {
      mat: choose(rng, [['kawara', 0.45], ['shingle', 0.55]]),
      form: choose(rng, [['irimoya', 0.7], ['yosemune', 0.2], ['kirizuma', 0.1]]),
    };
  }
}

function roofShape(mat: RoofMat, kind: Kind, rng: Rng) {
  switch (mat) {
    // (thatch on a tea hut is pitched lower: a steep thatch on something that small turns into an A-frame)
    case 'thatch': return { slope: kind === 'chashitsu' ? range(rng, 0.82, 0.95) : range(rng, 1.0, 1.2), eave: range(rng, 0.42, 0.5), sori: 0, lift: 0, thick: range(rng, 0.24, 0.3) };
    case 'kawara': return { slope: range(rng, 0.52, 0.62), eave: range(rng, 0.4, 0.48) + (kind === 'sukiya' ? 0.08 : 0), sori: 0.14, lift: kind === 'machiya' ? 0.02 : range(rng, 0.05, 0.1), thick: 0.1 };
    case 'shingle': return { slope: range(rng, 0.64, 0.76), eave: range(rng, 0.38, 0.46) + (kind === 'sukiya' ? 0.08 : 0), sori: 0.18, lift: range(rng, 0.04, 0.08), thick: 0.07 };
  }
}

/** The skirt over a veranda or shop front is lighter than the main roof: tile or shingle under thatch. */
function skirtMat(main: RoofMat, kind: Kind, rng: Rng): RoofMat {
  if (main !== 'thatch') return main;
  if (kind === 'chashitsu') return 'shingle'; // a tea hut's thatch over a shingled entry roof
  return choose(rng, [['kawara', 0.7], ['shingle', 0.3]]);
}
const SKIRT_SLOPE: Record<RoofMat, number> = { kawara: 0.34, shingle: 0.3, thatch: 0.42 };

/**
 * A house for a footprint of fw × fd tiles. `scale` is how big a ken is in tiles: below 1 the house is laid out
 * on a footprint that many times larger in ken (more, smaller bays; lower walls and doors) and shrunk back to its
 * tiles when built, so it sits smaller in the landscape. Its kind still comes from the tiles.
 * The plan's lengths are in ken; `scale` is kept in it for the builder.
 */
export interface PlanOptions {
  /** Always this kind (otherwise the footprint picks one). */
  kind?: Kind;
  /** Leave some of the lot as yard: a front yard for the doorstep, and now and then a strip at the sides. */
  yard?: boolean;
}
export function planHouse(tw: number, td: number, rng: Rng, scale = TUNE.buildings.houseScale, opts: PlanOptions = {}): HousePlan {
  const kind = opts.kind ?? pickKind(tw, td, rng), fw = tw / scale, fd = td / scale;
  const { form, mat } = pickRoof(kind, rng);
  const shape = roofShape(mat, kind, rng);
  shape.slope *= TUNE.buildings.roofPitch;
  const hip = form === 'yosemune' ? 1 : form === 'irimoya' ? range(rng, 0.42, 0.58) : 0;

  // ---------- which side does what ----------
  // The entrance is at the front (paths lead to a building's +Z side). A veranda faces the garden: the front,
  // and for a villa it wraps round one end too.
  const engawa = [0, 0, 0, 0], skirtOut: (number | null)[] = [null, null, null, null];
  const doorEnd = rng() < 0.5 ? 'left' : 'right';
  const wrap: Dir = rng() < 0.5 ? 1 : 3;
  switch (kind) {
    case 'minka':
      engawa[0] = range(rng, 0.6, 0.75);
      skirtOut[0] = engawa[0] + 0.2;
      // a thatched farmhouse often wears a tiled skirt all round, or at least at the back too
      if (mat === 'thatch') {
        const all = rng() < 0.55;
        if (all || rng() < 0.5) skirtOut[2] = 0.42;
        if (all) skirtOut[1] = skirtOut[3] = 0.42;
      }
      break;
    case 'sukiya':
      engawa[0] = engawa[wrap] = range(rng, 0.72, 0.88);
      skirtOut[0] = skirtOut[wrap] = engawa[0] + 0.18;
      break;
    case 'koya':
      if (rng() < 0.55) engawa[0] = range(rng, 0.42, 0.5); // a narrow veranda, under the main eave
      break;
    case 'chashitsu':
      // a low pent roof over the crawl-in door (tsuke-hisashi), and sometimes a narrow veranda on a side
      skirtOut[0] = range(rng, 0.38, 0.48);
      if (rng() < 0.5) engawa[wrap] = 0.34;
      break;
    case 'machiya':
      skirtOut[0] = 0.46;
      break;
  }

  // ---------- body: the walls stand in from the footprint far enough for what reaches out past them ----------
  const inset = [0, 1, 2, 3].map((d) => {
    const reach = Math.max(shape.eave, skirtOut[d] ?? 0, engawa[d] ? engawa[d] + 0.14 : 0);
    return Math.max(0.15, reach - OVERHANG);
  });
  if (opts.yard) {
    // the house stands back in its lot: a front yard for the doorstep (so it stays longer than deep), and now
    // and then a little room at the sides, so not every house fills its lot the same
    inset[0] += fd * range(rng, 0.06, 0.16);
    const side = rng() < 0.5 ? 0 : fw * range(rng, 0, 0.1);
    inset[1] += side / 2; inset[3] += side / 2;
  }
  const hw = (fw - inset[1] - inset[3]) / 2, cx = (inset[3] - inset[1]) / 2;
  const hd = (fd - inset[0] - inset[2]) / 2, cz = (inset[2] - inset[0]) / 2;

  // ---------- heights ----------
  const floor = { chashitsu: 0.24, koya: 0.3, minka: 0.4, sukiya: 0.46, machiya: 0.12 }[kind];
  const headH = kind === 'chashitsu' ? 0.86 : 1.02;
  let plate = floor + { chashitsu: 1.12, koya: 1.3, minka: 1.42, sukiya: 1.48, machiya: 1.36 }[kind] + range(rng, -0.04, 0.06);
  const sm = skirtMat(mat, kind, rng), skirts: (Skirt | null)[] = skirtOut.map((out) => {
    if (out === null) return null;
    const slope = SKIRT_SLOPE[sm];
    // standing room at the outer edge, then up the slope to where it meets the wall
    return { mat: sm, slope, out, y: floor + headH + 0.1 + slope * out };
  });
  for (const s of skirts) if (s) {
    // the main eave comes down over the skirt's top, never into it
    plate = Math.max(plate, s.y + 0.08 + shape.slope * shape.eave);
  }
  // the main eave always clears the tops of the doors and windows, so they show under it
  plate = Math.max(plate, floor + headH + 0.06 + shape.slope * shape.eave);
  const mushiko = kind === 'machiya';
  if (mushiko && skirts[0]) plate = Math.max(plate, skirts[0].y + 0.62);

  // ---------- bays: what fills each, and where the windows and doors go (openings.ts) ----------
  const nx = Math.max(1, Math.round(2 * hw / KEN)), nz = Math.max(1, Math.round(2 * hd / KEN));
  const solid = kind === 'koya' ? choose<'board' | 'plaster'>(rng, [['board', 0.5], ['plaster', 0.5]]) : kind === 'minka' ? choose<'board' | 'plaster'>(rng, [['board', 0.4], ['plaster', 0.6]]) : 'plaster';
  const head = floor + headH;
  const len = (d: number) => (d % 2 === 0 ? 2 * hw : 2 * hd), count = (d: number) => (d % 2 === 0 ? nx : nz);
  const walls = layoutOpenings({
    kind, floor, head, plate, doorEnd, solid,
    walls: [0, 1, 2, 3].map((d) => ({ n: count(d), bw: len(d) / count(d), garden: engawa[d] > 0 })) as never,
  }, rng);
  const sides = ([0, 1, 2, 3] as Dir[]).map((d): Side => {
    const bays = walls[d], n = bays.length;
    const side: Side = { bays, engawa: engawa[d], from: 0, to: n - 1, skirt: skirts[d], lit: [] };
    if (side.engawa) {
      // the veranda runs along the rooms, not past the entrance
      const rooms = bays.map((b, i) => (['shoji', 'open', 'amado'].includes(b.fill) && !b.hole ? i : -1)).filter((i) => i >= 0);
      if (rooms.length) { side.from = Math.min(...rooms); side.to = Math.max(...rooms); }
      else side.engawa = 0;
    }
    // a lamp in a room or two behind the paper
    const paper = bays.map((b, i) => (isPaper(b) ? i : -1)).filter((i) => i >= 0);
    for (let k = 0; k < Math.min(2, paper.length); k++) {
      const i = paper[Math.floor(rng() * paper.length)];
      if (!side.lit.includes(i)) side.lit.push(i);
    }
    return side;
  }) as [Side, Side, Side, Side];

  // ---------- materials ----------
  const timber = kind === 'sukiya' ? choose(rng, [['#6e5641', 0.6], ['#5b4636', 0.4]])
    : kind === 'minka' ? choose(rng, [['#3b2f27', 0.6], ['#4a3a2e', 0.4]]) : choose(rng, [['#4a3a2e', 0.5], ['#5b4636', 0.5]]);
  const plaster = kind === 'sukiya' || kind === 'chashitsu' ? choose(rng, [['#c8b48e', 0.5], ['#d6c7a3', 0.3], ['#bfa57e', 0.2]])
    : kind === 'machiya' ? choose(rng, [['#e2dccb', 0.6], ['#d4cab2', 0.4]]) : choose(rng, [['#d3c6a6', 0.5], ['#c9b994', 0.5]]);
  const roofTone = mat === 'thatch' ? choose(rng, [['#e2d2a2', 0.5], ['#d6c596', 0.3], ['#e8d9ac', 0.2]])
    : mat === 'kawara' ? choose(rng, [['#8f9a9c', 0.6], ['#7f898c', 0.4]]) : choose(rng, [['#8a6a52', 0.6], ['#7a5d49', 0.4]]);
  // firewood stacks against a plain wall, clear of the doors (a window above it is fine)
  const woodSpots = ([1, 2, 3] as Dir[]).flatMap((d) => engawa[d] ? [] : sides[d].bays
    .map((b, i) => ({ d, bay: i, ok: !isDoor(b.hole) && (b.fill === 'plaster' || b.fill === 'board') && !(b.hole && b.hole.y0 < floor + 0.5) }))
    .filter((x) => x.ok)).map(({ d, bay }) => ({ d, bay }));
  return {
    kind, fw, fd, cx, cz, hw, hd, floor, head, plate, scale,
    // the ridge runs parallel to the front (the long slope over the entrance, not a shed's gable end) unless the
    // body is clearly deeper; a hipped roof always ridges along its longer side
    roof: { form, mat, hip, ridgeX: kind === 'machiya' || (form === 'kirizuma' ? hw >= hd - 0.3 : hw >= hd), ...shape },
    sides,
    upper: kind === 'koya' && solid === 'board' ? 'board' : 'plaster',
    lower: kind === 'minka' || kind === 'koya' ? choose(rng, [['board', 0.6], ['yakisugi', 0.4]]) : kind === 'machiya' ? choose(rng, [['board', 0.5], ['yakisugi', 0.5]]) : 'plaster',
    plaster, timber, roofTone,
    lattice: kind === 'machiya' && rng() < 0.5 ? '#5e3024' : '#3a2c24',
    noren: kind === 'machiya' || kind === 'minka' || (kind === 'koya' && rng() < 0.5)
      ? choose(rng, [['#2e3d5c', 0.55], ['#e8e2d2', 0.2], ['#6b4a35', 0.25]]) : null,
    firewood: (kind === 'minka' || (kind === 'koya' && rng() < 0.4)) && woodSpots.length ? woodSpots[Math.floor(rng() * woodSpots.length)] : null,
    smoke: mat === 'thatch' && (kind === 'minka' || (kind === 'koya' && rng() < 0.4)),
    mushiko,
  };
}

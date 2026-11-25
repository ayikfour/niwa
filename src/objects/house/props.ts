import { isDoor, type Bay } from './openings';
import type { Dir } from './plan';

/** Ornaments in a wall's frame: x along it, z outward, lengths in ken. */
export type PropKind = 'chochin' | 'kanban' | 'bench' | 'pots' | 'bicycle' | 'inuyarai' | 'buckets' | 'sudare' | 'laundry' | 'firewood' | 'barrel' | 'toro';
export interface Prop {
  kind: PropKind;
  d: Dir;
  level: number;
  x: number;
  /** Visible width; for paired lanterns, the distance between their centres. */
  w: number;
  /** Appearance belongs to the ornament, independent of the house mesh's random stream. */
  seed: number;
  tone?: string;
  n?: number;
  /** Lantern distance from the wall, shortened where a side has less room. */
  z?: number;
}
export interface Decoration {
  theme: 'shop' | 'garden' | 'working' | 'quiet';
  density: 'sparse' | 'normal' | 'busy';
  budget: number;
}
type PropLevel = { floor: number; head: number; plate: number; sides: Bay[][] };
export interface PropCtx {
  levels: PropLevel[];
  lens: number[];
  /** Room from each wall to the lot's edge. */
  room: number[];
  entry: { d: Dir; bay: number } | null;
  role: 'main' | 'wing';
  /** The seeded house character, even when its current frontage has no lattice bays. */
  shop: boolean;
  balcony: { level: number; from: number; to: number } | null;
  veranda: { d: Dir; from: number; to: number; deep: number } | null;
  sidePent: { d: number; from: number; to: number } | null;
  free: (d: Dir, j: number) => boolean;
  /** Local ground support across this ornament's width, including on terraced sites. */
  supported: (d: Dir, x0: number, x1: number) => boolean;
  roofY: number;
}

/** Keep these rolls before the variable-sized wall planning, so resizing preserves the household. */
export const PROP_ROLLS = 14;
/** Shared with the renderer: scale, offset from the wall. Ground props stay readable at island zoom. */
export const PROP_SCALE: Partial<Record<PropKind, readonly [number, number]>> = {
  bench: [1.35, 0.04], pots: [1.4, 0.06], bicycle: [1, 0.08], buckets: [1.5, 0.02],
  toro: [1, 0], firewood: [1.3, 0], barrel: [1.3, 0],
};
export const isGroundProp = (p: Pick<Prop, 'kind'>) => p.kind in PROP_SCALE || p.kind === 'inuyarai';
export const propCost = (p: Prop) => ({ chochin: p.w ? 1 : 0.6, kanban: 1, bench: 1.3, pots: 1.2, bicycle: 1.6,
  inuyarai: 1.2, buckets: 0.6, sudare: 0.3, laundry: 0.8, firewood: 1.1, barrel: 0.7, toro: 1 })[p.kind];

export interface PropBounds { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number }
/** Conservative visible bounds, including brackets, plant crowns, sign frames and enlarged ground props. */
export function propBounds(p: Prop, L: Pick<PropLevel, 'floor' | 'head' | 'plate'>, roofY: number): PropBounds[] {
  const b = (x: number, w: number, y0: number, y1: number, z0: number, z1: number): PropBounds => ({ x0: x - w / 2, x1: x + w / 2, y0, y1, z0, z1 });
  if (p.kind === 'chochin') return (p.w ? [p.x, p.x - p.w] : [p.x]).map((x) => b(x, 0.25, L.head - 0.32, L.head + 0.29, 0, (p.z ?? 0.3) + 0.125));
  if (p.kind === 'kanban') return [p.n === 0 ? b(p.x, p.w, roofY, roofY + 0.55, 0.375, 0.48) : b(p.x, 0.24, L.head - 0.65, L.head + 0.04, 0, 0.17)];
  if (p.kind === 'sudare') return [b(p.x, p.w + 0.04, L.head - (L.head - L.floor) * 0.62 - 0.03, L.head + 0.01, 0.04, 0.1)];
  if (p.kind === 'laundry') return [b(p.x, p.w + 0.1, L.floor + 0.4, L.floor + 0.8, 0.27, 0.33)];
  if (p.kind === 'inuyarai') return [b(p.x, p.w + 0.02, -0.011, 0.74, 0.02, 0.35)];
  const [s, z] = PROP_SCALE[p.kind]!;
  const height = { bench: L.floor + 0.26, pots: 0.55, bicycle: 0.52, buckets: 0.38, firewood: 0.46, barrel: 0.34, toro: 0.7 }[p.kind];
  const depth = { bench: 0.3, pots: 0.25, bicycle: 0.21, buckets: 0.21, firewood: 0.22, barrel: 0.26, toro: 0.35 }[p.kind];
  return [b(p.x, p.w, 0, height * s, z, z + depth * s)];
}
export function propOverlap(a: PropBounds, b: PropBounds, gap = 0.06) {
  return a.x0 < b.x1 + gap && a.x1 + gap > b.x0 && a.y0 < b.y1 + 0.03 && a.y1 + 0.03 > b.y0 && a.z0 < b.z1 + 0.02 && a.z1 + 0.02 > b.z0;
}

/** A stable seed for each kind, rather than for its current position or order in the chosen list. */
function seedFor(r: number[], kind: PropKind) {
  const salt = ['chochin', 'kanban', 'bench', 'pots', 'bicycle', 'inuyarai', 'buckets', 'sudare', 'laundry', 'firewood', 'barrel', 'toro'].indexOf(kind) + 1;
  let n = Math.floor(r[10] * 0x100000000) ^ Math.imul(salt, 0x9e3779b9);
  n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  return (n ^ (n >>> 16)) >>> 0;
}

export function planProps(c: PropCtx, r: number[]): { props: Prop[]; decoration: Decoration } {
  const out: Prop[] = [], g = c.levels[0], main = c.role === 'main';
  const theme: Decoration['theme'] = c.shop && main ? 'shop' : r[5] < 0.4 ? 'garden' : r[5] < 0.73 ? 'working' : 'quiet';
  const density: Decoration['density'] = r[2] < 0.25 ? 'sparse' : r[2] < 0.8 ? 'normal' : 'busy';
  const bw = (d: number) => c.lens[d] / g.sides[d].length, bx = (d: number, j: number) => -c.lens[d] / 2 + (j + 0.5) * bw(d);
  const freeBays = (d: Dir) => g.sides[d].map((b, j) => (!b.hole && b.fill !== 'amado' && c.free(d, j) ? j : -1)).filter((j) => j >= 0);
  const available = freeBays(0).length * bw(0);
  const budget = Math.min(6, (1.4 + available * 0.55 + (c.levels.length > 1 ? 0.6 : 0)) * ({ sparse: 0.65, normal: 1, busy: 1.35 })[density] * (main ? 1 : 0.6));
  const decoration = { theme, density, budget };
  const door = c.entry?.d === 0 ? c.entry.bay : -1;
  const near = (d: Dir, from: number) => freeBays(d).sort((a, b) => Math.abs(a - from) - Math.abs(b - from));
  const accent = ['#2f5b47', '#8e2f2a', '#2e3d5c', '#c9c3b4'][Math.floor(r[1] * 4)];
  type Choice = { rank: number; options: Prop[] };
  const choices: Choice[] = [];
  const preferred: Record<Decoration['theme'], PropKind[]> = {
    shop: ['kanban', 'chochin', 'bench'], garden: ['pots', 'toro', 'barrel'],
    working: ['bicycle', 'firewood', 'laundry'], quiet: ['inuyarai', 'chochin', 'sudare'],
  };
  const offer = (kind: PropKind, options: Omit<Prop, 'kind' | 'seed'>[]) => {
    const seed = seedFor(r, kind), fav = preferred[theme].indexOf(kind);
    choices.push({ rank: (fav < 0 ? 4 : fav) + (seed % 997) / 997, options: options.map((p) => ({ ...p, kind, seed })) });
  };

  // The same footprints check every candidate, rather than giving some ornaments unreserved corner positions.
  const fits = (p: Prop) => {
    if (p.kind === 'chochin' && (p.z ?? 0.3) < 0.14) return false;
    if (p.kind === 'pots' && p.w / (p.n ?? 3) < 0.27) return false;
    if (p.kind === 'bench' && p.w < 0.35 || p.kind === 'firewood' && p.w < 0.3 || p.kind === 'inuyarai' && p.w < 0.3) return false;
    const bounds = propBounds(p, c.levels[p.level], c.roofY), ground = isGroundProp(p);
    for (const a of bounds) {
      if (a.x0 < -c.lens[p.d] / 2 + 0.06 || a.x1 > c.lens[p.d] / 2 - 0.06 || a.z1 > c.room[p.d] - 0.01) return false;
      const bays = g.sides[p.d];
      for (let j = 0; j < bays.length; j++) {
        const x0 = bx(p.d, j) - bw(p.d) / 2, x1 = x0 + bw(p.d);
        if (a.x1 <= x0 + 1e-6 || a.x0 >= x1 - 1e-6) continue;
        if (!c.free(p.d, j)) return false;
        const bay = bays[j];
        if (ground && (bay.hole || bay.fill === 'amado')) return false;
        if (ground && c.veranda?.d === p.d && j >= c.veranda.from && j <= c.veranda.to) return false;
        if (ground && c.sidePent?.d === p.d && j >= c.sidePent.from && j <= c.sidePent.to) return false;
        // Mounted ornaments may sit above a door, but never across the opening or its frame.
        if (!ground && bay.hole) {
          const h = bay.hole, hx = bx(p.d, j) + h.dx;
          if (a.x0 < hx + h.w / 2 + 0.08 && a.x1 > hx - h.w / 2 - 0.08 && a.y0 < h.y1 + 0.04 && a.y1 > h.y0) return false;
        }
      }
      if (ground && !c.supported(p.d, a.x0, a.x1)) return false;
      for (const q of out) if (q.d === p.d && propBounds(q, c.levels[q.level], c.roofY).some((b) => propOverlap(a, b))) return false;
    }
    return true;
  };

  if (c.entry && r[0] < (theme === 'shop' ? 0.85 : 0.6)) {
    const d = c.entry.d, h = g.sides[d][c.entry.bay].hole, x = bx(d, c.entry.bay) + (h?.dx ?? 0);
    const half = (h?.w ?? 0.6) / 2 + 0.23, inward = x > 0 ? -1 : 1, z = Math.min(0.3, c.room[d] - 0.14);
    const tone = r[1] < 0.55 ? '#b5352b' : 'paper', options: Omit<Prop, 'kind' | 'seed'>[] = [];
    if (r[0] < 0.3) options.push({ d, level: 0, x: x + half, w: 2 * half, tone, z });
    options.push({ d, level: 0, x: x + inward * half, w: 0, tone, z }, { d, level: 0, x: x - inward * half, w: 0, tone, z });
    offer('chochin', options);
  }
  if (main && theme === 'shop' && g.sides[0].some((b) => b.fill === 'lattice')) {
    if (r[3] < 0.9) offer('kanban', c.levels.length > 1 ? [{ d: 0, level: 0, x: 0, w: Math.min(1.4, c.lens[0] * 0.45), n: 0 }]
      : near(0, door >= 0 ? door : 0).map((j) => ({ d: 0, level: 0, x: bx(0, j), w: 0.24, n: 1 })));
    if (r[4] < 0.7) offer('bench', near(0, door >= 0 ? door : 0).map((j) => ({ d: 0, level: 0, x: bx(0, j), w: Math.min(0.85, bw(0) - 0.18) })));
  } else if (main) {
    if (theme === 'garden' || r[3] < 0.5) offer('pots', near(0, door >= 0 ? door : 0).map((j) => {
      const w = Math.min(1.25, bw(0) - 0.18);
      return { d: 0, level: 0, x: bx(0, j), w, n: Math.max(1, Math.min(3 + Math.floor(r[6] * 3), Math.floor(w / 0.27))) };
    }));
    if (theme === 'working' || r[4] < 0.25) offer('bicycle', near(0, door >= 0 ? door : 0).reverse().map((j) => ({ d: 0, level: 0, x: bx(0, j), w: 0.94, tone: accent })));
  }
  if (main && (theme === 'quiet' || r[7] < 0.3)) offer('inuyarai', freeBays(0).map((j) => ({ d: 0, level: 0, x: bx(0, j), w: bw(0) - 0.2 })));
  if (main && r[8] < 0.25) offer('buckets', near(0, door >= 0 ? door : 0).reverse().map((j) => ({ d: 0, level: 0, x: bx(0, j), w: 0.48 })));
  if (c.balcony && r[9] < (theme === 'working' ? 0.75 : 0.4)) {
    const b = c.balcony, w = (b.to - b.from + 1) * bw(0) - 0.25;
    if (w >= 0.4) offer('laundry', [{ d: 0, level: b.level, x: (bx(0, b.from) + bx(0, b.to)) / 2, w,
      n: Math.max(1, Math.min(2 + Math.floor(r[6] * 3), Math.floor(w / 0.32))), tone: accent }]);
  } else if (r[9] < 0.6) {
    const level = c.balcony ? 2 : 1;
    // Light window treatments share the budget, so a row of blinds doesn't consume every decoration slot.
    const windows = c.levels[level]?.sides[0] ?? [];
    const max = density === 'sparse' ? 1 : density === 'normal' ? 2 : 3;
    windows.map((b, j) => ({ b, j })).filter(({ b }) => b.hole && !isDoor(b.hole)).slice(0, max).forEach(({ b, j }) => {
      offer('sudare', [{ d: 0, level, x: bx(0, j) + b.hole!.dx, w: b.hole!.w + 0.06 }]);
    });
  }
  const v = c.veranda;
  if (v && (theme === 'garden' || r[11] < 0.6)) {
    const ends = [v.to + 1, v.from - 1].filter((j) => j >= 0 && j < g.sides[v.d].length);
    offer('toro', ends.map((j) => ({ d: v.d, level: 0, x: bx(v.d, j), w: 0.3 })));
  }
  const sides = (r[12] < 0.5 ? [1, 3, 2] : [3, 1, 2]) as Dir[];
  const utility = sides.flatMap((d) => near(d, d === 1 ? g.sides[d].length - 1 : 0).filter((j) => g.sides[d][j].fill === 'board').map((j) => ({ d, level: 0, x: bx(d, j), w: Math.min(0.86, bw(d) - 0.18) })));
  if (theme === 'working' || r[13] < 0.3) offer('firewood', utility);
  else if (theme === 'garden' || r[13] < 0.6) offer('barrel', utility.map((p) => ({ ...p, w: 0.34 })));

  let spent = 0;
  for (const choice of choices.sort((a, b) => a.rank - b.rank)) {
    const p = choice.options.find((p) => p.w >= 0 && spent + propCost(p) <= budget + 1e-6 && fits(p));
    if (p) { out.push(p); spent += propCost(p); }
  }
  return { props: out, decoration };
}

import { isDoor, type Bay } from './openings';
import type { Dir } from './plan';

/**
 * The things around a lived-in townhouse: lanterns by the door, a shop sign and a bench or potted plants and a
 * bicycle, a curved bamboo guard along the front, fire buckets; blinds or laundry upstairs; firewood, a rain
 * barrel, a stone lantern by the veranda. A few each (the street shouldn't clutter), gathered by the entrance,
 * chosen by the house's character (a shop or a home) and what is around it. Chosen with the plan (house/town.ts),
 * drawn with the house (propsMesh.ts).
 *
 * Positions are in a side's frame (ken): x along the wall left to right seen from outside, z out from it.
 */
export type PropKind = 'chochin' | 'kanban' | 'bench' | 'pots' | 'bicycle' | 'inuyarai' | 'buckets' | 'sudare' | 'laundry' | 'firewood' | 'barrel' | 'toro';
export interface Prop {
  kind: PropKind;
  d: Dir;
  /** The storey it belongs to (its floor, head and wall top). */
  level: number;
  /** Middle along the wall, and width along it. */
  x: number;
  w: number;
  /** A colour of its own (a lantern's paper, a bicycle's frame), and a variant number. */
  tone?: string;
  n?: number;
}

/** What the props are chosen from: the plan's storeys and fronts so far, and what each bay looks out on. */
export interface PropCtx {
  levels: { floor: number; head: number; plate: number; sides: Bay[][] }[];
  /** Wall lengths per side (ken). */
  lens: number[];
  entry: { d: Dir; bay: number } | null;
  /** A wing of a merged house: no shop or home front of its own (the main house has those). */
  role: 'main' | 'wing';
  balcony: { level: number; from: number; to: number } | null;
  veranda: { d: Dir; from: number; to: number; deep: number } | null;
  sidePent: { d: number; from: number; to: number } | null;
  /** May a prop stand against this ground-floor bay (not a party wall, nor against a neighbour or over the edge)? */
  free: (d: Dir, j: number) => boolean;
}

/** How many rolls the props take, drawn with the house's character so a resized house keeps its things. */
export const PROP_ROLLS = 14;
const MOST = 5;

export function planProps(c: PropCtx, r: number[]): Prop[] {
  const out: Prop[] = [], g = c.levels[0];
  const bw = (d: number) => c.lens[d] / c.levels[0].sides[d].length, bx = (d: number, j: number) => -c.lens[d] / 2 + (j + 0.5) * bw(d);
  const add = (p: Prop) => { if (out.length < MOST) out.push(p); };
  const front = g.sides[0], shop = front.some((b) => b.fill === 'lattice');
  // front bays a thing may stand against: no door, not the shutters drawn
  const taken = new Set<number>();
  const frontFree = front.map((b, j) => (!b.hole && b.fill !== 'amado' && c.free(0, j) ? j : -1)).filter((j) => j >= 0);
  const door = c.entry?.d === 0 ? c.entry.bay : -1, main = c.role === 'main';
  const near = (from: number) => [...frontFree].filter((j) => !taken.has(j)).sort((a, b) => Math.abs(a - from) - Math.abs(b - from));

  // paper lanterns by the main door, red or white (they light up at night)
  if (r[0] < 0.6 && c.entry) {
    // one on the side toward the wall's middle, or a pair when both fit on the wall
    const d = c.entry.d, h = g.sides[d][c.entry.bay].hole, x = bx(d, c.entry.bay) + (h?.dx ?? 0), half = (h?.w ?? 0.6) / 2 + 0.13;
    const inward = x > 0 ? -1 : 1, fits = (v: number) => Math.abs(v) <= c.lens[d] / 2 - 0.1;
    const pair = r[2] < 0.5 && fits(x - half) && fits(x + half);
    add({ kind: 'chochin', d, level: 0, x: pair ? x + half : x + inward * half, w: pair ? 2 * half : 0, tone: r[1] < 0.55 ? '#b5352b' : 'paper' });
  }
  if (!main) { /* a wing: its things are upstairs and at the sides */ } else if (shop) {
    // a shop: its sign (up on the pent roof, or hung by the door of a one-storey shop) and a fold-down bench
    if (r[3] < 0.65) add({ kind: 'kanban', d: 0, level: 0, x: c.levels.length > 1 ? 0 : (door >= 0 ? bx(0, door) : 0), w: Math.min(1.4, c.lens[0] * 0.45), n: c.levels.length > 1 ? 0 : 1 });
    const bench = near(door >= 0 ? door : front.length / 2)[0];
    if (r[4] < 0.45 && bench !== undefined) { taken.add(bench); add({ kind: 'bench', d: 0, level: 0, x: bx(0, bench), w: Math.min(0.85, bw(0) * 0.9) }); }
  } else {
    // a home: potted plants by the door, a bicycle against the wall further along
    const pots = near(door >= 0 ? door : 0)[0];
    if (r[3] < 0.7 && pots !== undefined) { taken.add(pots); add({ kind: 'pots', d: 0, level: 0, x: bx(0, pots), w: bw(0) * 0.8, n: 3 + Math.floor(r[5] * 3) }); }
    const bike = near(door >= 0 ? door : 0).reverse()[0];
    if (r[4] < 0.4 && bike !== undefined && bw(0) >= 0.9) { taken.add(bike); add({ kind: 'bicycle', d: 0, level: 0, x: bx(0, bike), w: 0.88, tone: ['#2f5b47', '#8e2f2a', '#2a2d33', '#c9c3b4'][Math.floor(r[6] * 4)] }); }
  }
  // the curved bamboo guard (inuyarai) along the foot of the front, over a run of the free bays
  const guard = frontFree.filter((j) => !taken.has(j));
  if (main && r[7] < 0.35 && guard.length) {
    let a = guard[0], b = a;
    for (const j of guard.slice(1)) if (j === b + 1 && b - a < 1) b = j;
    for (let j = a; j <= b; j++) taken.add(j);
    add({ kind: 'inuyarai', d: 0, level: 0, x: (bx(0, a) + bx(0, b)) / 2, w: (b - a + 1) * bw(0) - 0.12 });
  }
  // the neighbourhood's fire buckets, stacked by the far corner from the door
  if (main && r[8] < 0.2) {
    const far = door >= 0 && door < front.length / 2 ? 1 : -1;
    add({ kind: 'buckets', d: 0, level: 0, x: far * (c.lens[0] / 2 - 0.2), w: 0.3 });
  }
  // upstairs: laundry out on the balcony, or blinds over the front windows
  if (c.balcony && r[9] < 0.35) {
    const L = c.balcony.level, x0 = -c.lens[0] / 2 + c.balcony.from * bw(0), x1 = -c.lens[0] / 2 + (c.balcony.to + 1) * bw(0);
    add({ kind: 'laundry', d: 0, level: L, x: (x0 + x1) / 2, w: x1 - x0 - 0.2, n: 2 + Math.floor(r[10] * 3) });
  } else if (c.levels.length > 1 && r[9] < 0.4) {
    const L = c.balcony ? 2 : 1;
    c.levels[L]?.sides[0].forEach((b, j) => { if (b.hole && !isDoor(b.hole)) out.length < MOST && out.push({ kind: 'sudare', d: 0, level: L, x: bx(0, j) + b.hole.dx, w: b.hole.w + 0.06 }); });
  }
  // by the veranda, a stone lantern just past its end
  const v = c.veranda;
  if (v && r[11] < 0.7) {
    const n = g.sides[v.d].length, end = v.to < n - 1 ? v.to + 1 : v.from > 0 ? v.from - 1 : -1;
    if (end >= 0 && c.free(v.d, end) && !g.sides[v.d][end].hole) add({ kind: 'toro', d: v.d, level: 0, x: bx(v.d, end), w: 0.3 });
  }
  // on a side: firewood stacked under the eaves, or a rain barrel, in a plain bay toward the back
  for (const d of (r[12] < 0.5 ? [1, 3] : [3, 1]) as Dir[]) {
    if (r[13] > 0.55 || out.length >= MOST) break;
    const bays = g.sides[d], back = d === 1 ? [...bays.keys()].reverse() : [...bays.keys()];
    const at = back.find((j) => !bays[j].hole && bays[j].fill === 'board' && c.free(d, j) && v?.d !== d
      && !(c.sidePent?.d === d && j >= c.sidePent.from && j <= c.sidePent.to));
    if (at === undefined) continue;
    add({ kind: r[13] < 0.3 ? 'firewood' : 'barrel', d, level: 0, x: bx(d, at), w: bw(d) * 0.8 });
    break;
  }
  return out;
}

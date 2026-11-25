import { bounds, normalize, partition, type Block, type Part } from './blocks';
import type { TownPlan } from './town';

export interface HouseMassing {
  kind: 'stepped' | 'notched' | 'legacy';
  /** The cutaway corner (front left or front right), stable when the lot is resized. */
  hand: 1 | 3;
  parts: Part[];
}
const mix = (seed: number) => {
  let n = (seed ^ 0x715c39ab) | 0;
  n = Math.imul(n ^ n >>> 16, 0x45d9f3b);
  return (n ^ n >>> 16) >>> 0;
};

/** One editable lot, with a seeded shape inside it. Older joined records keep their original partition. */
export function houseMassing(blocks: Block[], seed = 7): HouseMassing {
  const code = mix(seed), hand = code & 2 ? 1 : 3;
  if (blocks.length !== 1) return { kind: 'legacy', hand, parts: partition(blocks) };
  const [b] = normalize(blocks), { W, D } = bounds([b]);
  const kind = code & 1 ? 'notched' : 'stepped';
  // A narrow lot cannot lose a corner without reducing its rooms to a sliver. Its preset resumes on widening.
  if (kind === 'stepped' || W < 3 || D < 3) return { kind, hand, parts: [{ ...b, rank: 0 }] };
  const cw = Math.max(1, Math.floor(W / 3)), cd = Math.max(1, Math.floor(D / 3));
  const wingW = W - cw, rearD = D - cd, left = hand === 3;
  return { kind, hand, parts: [
    { i: 0, j: 0, w: W, d: rearD, h: b.h, rank: 0 },
    { i: left ? cw : 0, j: rearD, w: wingW, d: cd, h: 1, rank: 1 },
    { i: left ? 0 : wingW, j: rearD, w: cw, d: cd, h: 0, rank: 2, court: true },
  ] };
}

export type Body = Pick<TownPlan, 'cx' | 'cz' | 'hw' | 'hd'>;
export interface UpperBody extends Body { collarY: number; out: number }

/** The upper range withdraws from the front and one end; party walls stay on their shared boundary. */
export function steppedBody(p: TownPlan, hand: 1 | 3): UpperBody | undefined {
  if (p.storeys < 2) return;
  const front = Math.min(0.9, p.hd * 0.42), side = Math.min(0.85, p.hw * 0.42);
  const cuts = [p.party[0] || p.joined[0] ? 0 : front, 0, 0, 0];
  if (!p.party[hand] && !p.joined[hand]) cuts[hand] = side;
  const hw = p.hw - (cuts[1] + cuts[3]) / 2, hd = p.hd - (cuts[0] + cuts[2]) / 2;
  return { hw, hd, cx: p.cx + (cuts[3] - cuts[1]) / 2, cz: p.cz + (cuts[2] - cuts[0]) / 2,
    collarY: p.levels[0].plate + 0.12 + Math.max(...cuts) * 0.32,
    out: Math.max(p.roof.eave, p.levels[0].tier?.out ?? 0.42) };
}

/** Same mapping for upper walls, their ornaments and their lights. Heights stay in the original storey frame. */
export function upperPoint(p: TownPlan, x: number, z: number): [number, number] {
  const u = p.upper;
  return u ? [u.cx + (x - p.cx) * u.hw / p.hw, u.cz + (z - p.cz) * u.hd / p.hd] : [x, z];
}

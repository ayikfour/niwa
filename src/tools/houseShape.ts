import { bounds, packBlocks, type Block } from '../objects/house/blocks';
import { itemBlocks } from '../objects/catalog';
import { sideAxes } from '../objects/house/site';
import type { Rec } from '../world/objects';

/**
 * A house's own frame in the world: its blocks (normalized), the union's size, the ways its frontage (`along`) and
 * front (`out`) run, and where its local corner (i, j) = (0, 0) is.
 */
export function frameOf(r: Pick<Rec, 'item' | 'x' | 'z' | 'rot' | 's' | 'h' | 'b'>) {
  const bs = itemBlocks(r.item, r), { W, D } = bounds(bs), { along, out } = sideAxes(r.rot, 0);
  const ox = r.x - along[0] * W / 2 - out[0] * D / 2, oz = r.z - along[1] * W / 2 - out[1] * D / 2;
  return { bs, W, D, along, out, ox, oz };
}
type Frame = ReturnType<typeof frameOf>;

/** The world point of a local point (i, j in tiles from the corner). */
export const toWorld = (f: Frame, i: number, j: number): [number, number] =>
  [f.ox + f.along[0] * i + f.out[0] * j, f.oz + f.along[1] * i + f.out[1] * j];
/** The local point of a world point. */
export const toLocal = (f: Frame, x: number, z: number): [number, number] =>
  [(x - f.ox) * f.along[0] + (z - f.oz) * f.along[1], (x - f.ox) * f.out[0] + (z - f.oz) * f.out[1]];

/** The house with these blocks (in `f`'s local tiles, any offset): re-centred on their union, the same way round. */
export function withBlocks<R extends Rec>(r: R, f: Frame, blocks: Block[]): R {
  const mi = Math.min(...blocks.map((b) => b.i)), mj = Math.min(...blocks.map((b) => b.j));
  const { W, D } = bounds(blocks), [x, z] = toWorld(f, mi + W / 2, mj + D / 2);
  const out: R = { ...r, x, z, b: packBlocks(blocks) };
  delete out.h; delete out.s;
  return out;
}

/** Which of the house's blocks the world point (x, z) is on (the first; -1: none). */
export function blockAt(r: Rec, x: number, z: number) {
  const f = frameOf(r), [i, j] = toLocal(f, x, z);
  return f.bs.findIndex((b) => i >= b.i && i <= b.i + b.w && j >= b.j && j <= b.j + b.d);
}

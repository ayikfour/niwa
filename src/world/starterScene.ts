import { ITEMS, type ItemId } from '../objects/catalog';
import { makeRng } from '../render/shared';
import { Editor } from './edit';
import { Objects } from './objects';
import { dirIndex, HALF, N, STARTER_AT as O } from './world';

type Spot = [ItemId, number, number, number?]; // item, tile x, tile z, rotation

// A cottage with its well and barn on the open meadow, woods on the hill, pines on the plateau.
const HAND: Spot[] = [
  ['cottage', 15, 19, 0], ['well', 19, 22, 0], ['barn', 22, 18, 1],
  ['lantern', 14, 22], ['lantern', 17, 22],
  ['oak', 5, 5], ['oak', 8, 4], ['oak', 3, 8], ['oak', 9, 8], ['oak', 12, 12], ['oak', 6, 11],
  ['pine', 25, 4], ['pine', 27, 6], ['pine', 23, 3], ['pine', 29, 3], ['pine', 28, 9],
  ['bush', 13, 17], ['bush', 18, 17], ['bush', 11, 21], ['bush', 20, 25],
  ['flowers', 15, 23], ['flowers', 16, 24], ['flowers', 13, 24], ['flowers', 19, 25], ['flowers', 9, 15], ['flowers', 22, 23],
  ['tallGrass', 10, 19], ['tallGrass', 11, 23], ['tallGrass', 26, 21], ['tallGrass', 7, 18],
  ['rock', 20, 12], ['rock', 8, 15], ['rock', 27, 26],
];

/** The starter land features: a river from a spring on the hill, over two steps and off the front edge;
 *  a path from the cottage across a bridge; a stone forecourt; a pond; a little pen by the barn. */
export function starterLand(ed: Editor) {
  // (laid out on a 32-tile island; O shifts it to the middle of the bigger one)
  for (let z = 8 + O; z < N; z++) ed.water(7 + O, z, dirIndex(0, 1)); // down the hill and off the front edge → waterfall
  ed.paint(21 + O, 9 + O, 1);
  for (let x = 2 + O; x <= 12 + O; x++) ed.path(x, 21 + O, false, 1);
  for (let x = 13 + O; x <= 18 + O; x++) ed.path(x, 21 + O, true, 1);
  // a little pen against the barn's doors
  for (let x = 25 + O; x <= 28 + O; x++) { ed.fence(x, 16 + O); ed.fence(x, 20 + O); }
  for (let z = 17 + O; z <= 19 + O; z++) ed.fence(28 + O, z);
  ed.world.solveWater();
}

/** Fill the island with the starter scene (anything that doesn't fit is skipped). */
export function loadStarter(objects: Objects) {
  const rng = makeRng(2024);
  const add = (item: ItemId, x: number, z: number, rot: number) => {
    if (!objects.check(item, x, z, rot).ok) return;
    objects.add(objects.rec(item, x, z, rot, Math.floor(rng() * 2 ** 31)));
  };
  for (const [item, hx, hz, rot = 0] of HAND) {
    const tx = hx + O, tz = hz + O;
    const jx = (rng() - 0.5) * 0.4, jz = (rng() - 0.5) * 0.4;
    if (ITEMS[item].grid) { const [x, z] = Objects.snap(item, tx, tz, rot); add(item, x, z, rot); }
    else add(item, tx - HALF + 0.5 + jx, tz - HALF + 0.5 + jz, rot);
  }
  // a loose ring of trees along the island edge (as many per tile of rim as on the original island)
  for (let i = 0; i < Math.round(40 * N / 32); i++) {
    const side = Math.floor(rng() * 4), t = rng() * N, inset = 0.8 + rng() * 1.6;
    const x = side === 0 ? inset : side === 1 ? N - inset : t, z = side === 2 ? inset : side === 3 ? N - inset : t;
    add(rng() < 0.55 ? 'oak' : rng() < 0.6 ? 'pine' : 'bush', x - HALF, z - HALF, 0);
  }
}

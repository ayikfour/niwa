import { ITEMS, type ItemId } from '../objects/catalog';
import { makeRng } from '../render/shared';
import { Editor } from './edit';
import { Objects } from './objects';
import { dirIndex, HALF, N, STARTER_AT as O } from './world';

type Spot = [ItemId, number, number, number?]; // item, tile x, tile z, rotation

// Landscape-led starter: groves around a stream, a house and storehouse in the meadow,
// and a small shrine and gate tucked into the far side of the island.
const HAND: Spot[] = [
  ['house1', 16, 19], ['barn', 21, 17], ['well', 18, 23],
  ['shrine2', 27, 13], ['torii', 25, 17], ['lantern', 24, 18], ['lantern', 28, 16],
  ['oak', 4, 5], ['oak', 8, 4], ['oak', 3, 9], ['oak', 10, 9], ['oak', 13, 14], ['oak', 6, 13],
  ['maple', 11, 6], ['maple', 10, 13], ['maple', 12, 25], ['maple', 28, 24], ['maple', 24, 27],
  ['maple', 17, 28], ['maple', 30, 27],
  ['pine', 25, 4], ['pine', 28, 6], ['pine', 22, 3], ['pine', 30, 4], ['pine', 29, 9],
  ['bamboo', 30, 20], ['bamboo', 31, 22], ['bamboo', 27, 21], ['bamboo', 3, 24], ['bamboo', 5, 25],
  ['bamboo', 16, 29], ['bamboo', 21, 27], ['bamboo', 29, 22],
  ['bush', 13, 18], ['bush', 18, 17], ['bush', 11, 21], ['bush', 20, 25], ['bush', 27, 22],
  ['bush', 15, 28], ['bush', 22, 28], ['bush', 19, 11],
  ['flowers', 15, 23], ['flowers', 16, 24], ['flowers', 13, 24], ['flowers', 19, 25], ['flowers', 9, 15],
  ['tallGrass', 10, 19], ['tallGrass', 11, 23], ['tallGrass', 26, 21], ['tallGrass', 7, 18],
  ['rock', 20, 12], ['rock', 8, 15], ['rock', 27, 26], ['rock', 4, 20], ['rock', 22, 10],
  ['rock', 17, 27], ['rock', 21, 26], ['rock', 11, 16],
];

/** A hill-fed stream, a pond, a winding earthen walk and a stone path by the buildings. */
export function starterLand(ed: Editor) {
  for (let z = 8 + O; z < N; z++) ed.water(7 + O, z, dirIndex(0, 1));
  ed.paint(21 + O, 9 + O, 1);
  ed.world.solveWater(); // paths crossing the new stream must become bridges
  for (let x = 2 + O; x <= 11 + O; x++) ed.path(x, 22 + O, false);
  ed.bridge([[6 + O, 22 + O], [7 + O, 22 + O], [8 + O, 22 + O]], true);
  for (let z = 20 + O; z <= 22 + O; z++) ed.path(11 + O, z, false);
  for (let x = 12 + O; x <= 24 + O; x++) ed.path(x, 21 + O, x >= 13 + O);
  for (let z = 16 + O; z <= 20 + O; z++) ed.path(24 + O, z, true);
  for (let x = 25 + O; x <= 27 + O; x++) ed.path(x, 16 + O, true);
  for (let z = 14 + O; z <= 16 + O; z++) ed.path(27 + O, z, true);
  for (let x = 13 + O; x <= 18 + O; x++) ed.fence(x, 25 + O);
  for (let z = 22 + O; z <= 24 + O; z++) ed.fence(13 + O, z);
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
  // A varied tree line makes the meadow read as a clearing rather than an empty square.
  const pickRim = (v: number): ItemId => v < 0.28 ? 'oak' : v < 0.5 ? 'pine' : v < 0.78 ? 'maple' : v < 0.92 ? 'bamboo' : 'bush';
  // a loose ring of trees along the island edge (as many per tile of rim as on the original island)
  for (let i = 0; i < Math.round(40 * N / 32); i++) {
    const side = Math.floor(rng() * 4), t = rng() * N, inset = 0.8 + rng() * 1.6;
    const x = side === 0 ? inset : side === 1 ? N - inset : t, z = side === 2 ? inset : side === 3 ? N - inset : t;
    add(pickRim(rng()), x - HALF, z - HALF, 0);
  }
}

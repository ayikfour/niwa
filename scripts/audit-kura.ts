/**
 * Checks the kura rules over many seeds. `npm run audit:kura`.
 * Prints how its designs come out (characters, heights, windows, crests), and fails (exit 1) when a rule is broken:
 * anything spilling out of its lot (walls, band, eaves, verges, the door's hood and steps), a window low on the wall
 * or in the skirt, a window whose hood runs into the band, two windows (with their open shutters) touching, a window
 * past the end of its wall, a window on the front, a kura with no window on a long side, a door
 * whose hood runs into the band, a crest that doesn't fit its gable, a patch of bare mud over something else, or a
 * kura out of scale with the houses (see TOWN).
 */
import { DOOR_SURROUND, KURA_VERGE, planKura, STEP_DEEP, BASE_OUT, wallLen, windowBox, doorBox, type KuraPlan } from '../src/objects/house/kura';

/** The game's seeded rng (render/shared.ts pulls in the browser, so it's repeated here). */
function makeRng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Box = [number, number, number, number];
const overlaps = (a: Box, b: Box, gap = 0) => a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
/**
 * A townhouse's wall top (its roof's plate) and ridge, one storey and two (ken, measured from planTown): beside a
 * house the kura is the lesser building. A tall kura's roof rests no higher than a two-storey house's wall top and
 * its ridge stays under that house's; a low one stands at least as high as a one-storey house's walls.
 */
const TOWN = { plate1: 1.83, plate2: 2.92, ridge2: 4.0 };

function check(p: KuraPlan): string[] {
  const bad: string[] = [], e = 1e-6;
  // in its lot: the long sides' eaves and band, the gables' verges and ridge-end tiles, the hood and steps at the
  // front (an eave's thickness hangs straight down from its edge)
  const sideReach = p.hw + Math.max(p.roof.eave, p.band.out);
  if (sideReach > p.fw / 2 + e) bad.push(`eaves spill out of the lot sideways (${sideReach.toFixed(2)} > ${(p.fw / 2).toFixed(2)})`);
  const back = -p.cz + p.hd + Math.max(KURA_VERGE + 0.1, p.band.out, BASE_OUT);
  if (back > p.fd / 2 + e) bad.push('the back spills out of the lot');
  const front = p.cz + p.hd + Math.max(KURA_VERGE + 0.1, p.door.hood.out, BASE_OUT + p.door.steps * STEP_DEEP);
  if (front > p.fd / 2 + e) bad.push(`the front spills out of the lot (${front.toFixed(2)} > ${(p.fd / 2).toFixed(2)})`);
  // the door: under the band, its hood over it
  if (p.door.hood.y + 0.06 > p.band.y0 - 0.05) bad.push('the door hood runs into the band');
  if (p.door.hood.y < p.base + p.door.h + DOOR_SURROUND) bad.push('the door hood sits on the door');
  if (p.door.hood.w / 2 > p.hw - 0.05) bad.push('the door hood is wider than the gable');
  // windows: high, clear of the skirt, the band, the wall's ends, each other, the door
  if (!p.windows.some((w) => w.d % 2 === 1)) bad.push('no window on a long side');
  if (p.windows.some((w) => w.d === 0)) bad.push('a window on the front (the door and crest have it)');
  p.windows.forEach((w, i) => {
    const b = windowBox(w), L = wallLen(p, w.d);
    if (w.y < p.base + 0.85) bad.push(`a window low on the wall (sill ${(w.y - p.base).toFixed(2)} up)`);
    if (b[1] < p.skirt + 0.05) bad.push('a window in the skirt');
    if (b[3] > p.band.y0 + e) bad.push('a window hood runs into the band');
    if (b[0] < -L / 2 + 0.05 || b[2] > L / 2 - 0.05) bad.push('a window past the end of its wall');
    p.windows.forEach((o, j) => { if (j > i && o.d === w.d && overlaps(b, windowBox(o), 0.1)) bad.push('two windows touching'); });
  });
  // the crest, in the gable triangle (under the roof's thickness), clear of the band
  const rise = p.roof.slope * p.hw, top = (x: number) => p.plate + rise * (1 - Math.abs(x) / p.hw) - p.roof.thick * 0.6;
  const { y, r } = p.crest;
  if (y - r < p.plate + 0.02) bad.push('the crest hangs below the gable');
  if (y + r > top(0) - 0.04 || y > top(r) - 0.02) bad.push('the crest runs into the roof');
  // patches: on bare plaster
  p.patches.forEach((q, i) => {
    const b: Box = [q.x - q.w / 2, q.y - q.h / 2, q.x + q.w / 2, q.y + q.h / 2];
    if (b[1] < p.skirt || b[3] > p.band.y0) bad.push('a patch in the skirt or band');
    if (p.windows.some((w) => w.d === q.d && overlaps(b, windowBox(w)))) bad.push('a patch over a window');
    if (q.d === 0 && overlaps(b, doorBox(p.door, p.base))) bad.push('a patch over the door');
    if (p.patches.some((o, j) => j !== i && o.d === q.d && overlaps(b, [o.x - o.w / 2, o.y - o.h / 2, o.x + o.w / 2, o.y + o.h / 2]))) bad.push('two patches overlap');
  });
  // its height beside a house
  const ridge = p.plate + rise;
  if (p.band.y1 < TOWN.plate1) bad.push(`the walls are low (${p.band.y1.toFixed(2)})`);
  if (p.plate > TOWN.plate2 + 0.1) bad.push(`the roof sits over a two-storey house's walls (${p.plate.toFixed(2)})`);
  if (ridge > TOWN.ridge2 - 0.2) bad.push(`the ridge reaches a two-storey house's (${ridge.toFixed(2)})`);
  return bad;
}

const SEEDS = 20000;
const tally = new Map<string, number>(), fails = new Map<string, number>();
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
let failed = 0, first = '';
const ridges: number[] = [];
for (let seed = 1; seed <= SEEDS; seed++) {
  const p = planKura(makeRng(seed));
  count(tally, `character ${p.character}`);
  count(tally, `crest ${p.crest.kind}`);
  count(tally, `windows ${p.windows.length}`);
  count(tally, p.patches.length ? 'aged (patches)' : 'no patches');
  count(tally, `${p.door.steps} step(s)`);
  ridges.push(p.plate + p.roof.slope * p.hw);
  const bad = check(p);
  if (bad.length) { failed++; for (const b of new Set(bad)) count(fails, b); if (!first) first = `seed ${seed}: ${bad.join('; ')}`; }
}
console.log(`kura: ${SEEDS} seeds`);
for (const [k, v] of [...tally].sort()) console.log(`  ${k.padEnd(28)} ${(100 * v / SEEDS).toFixed(1)}%`);
ridges.sort((a, b) => a - b);
console.log(`  ridge height (ken)           ${ridges[0].toFixed(2)} – ${ridges[ridges.length - 1].toFixed(2)}, median ${ridges[ridges.length >> 1].toFixed(2)}`);
if (failed) {
  console.log(`\nFAIL: ${failed} seeds break a rule`);
  for (const [k, v] of [...fails].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${k}`);
  console.log(`  first: ${first}`);
  process.exit(1);
}
console.log('\nall rules hold');

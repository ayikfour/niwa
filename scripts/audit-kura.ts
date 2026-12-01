/**
 * Checks the kura rules over many seeds. `npm run audit:kura`.
 * Prints how its designs come out (characters, heights, windows, crests), and fails (exit 1) when a rule is broken:
 * anything spilling out of its lot (walls, band, eaves, verges, the door's hood and steps), a window low on the wall
 * or in the skirt, a window whose hood runs into the band, two windows (with their open shutters) touching, a window
 * past the end of its wall, a window into the door's hood, a kura with no window on a long side, a door
 * whose hood runs into the band, a crest that doesn't fit its gable, a patch of bare mud over something else, or a
 * kura out of scale with the houses (see TOWN), or a harvest lantern not hung under the door's hood, in the way of
 * the door leaves swung open, or hung on a party wall.
 */
import { BASE_OUT, DOOR_OPEN, DOOR_SURROUND, HOOD_SLOPE, HOOD_THICK, LEAF_T, LEAF_Z, KURA_LENGTH, KURA_STOREYS, KURA_VERGE, overlaps, planKura, STEP_DEEP, STEP_RISE, stepsReach, wallLen, windowBox, doorBox, type KuraPlan } from '../src/objects/house/kura';
import type { Edge, HouseSite, SideSite } from '../src/objects/house/site';
import type { Dir } from '../src/objects/house/plan';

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

/**
 * Made-up surroundings for a kura `len` tiles long: past each tile open ground, a path, water, the rim, another
 * kura or building; now and then a side a party wall (a long side in a row, a gable end in a block); the ground outside now level, now fallen away (a level
 * step down), now risen (a bank); the ground under it now and then falling away too (world units).
 */
function randomSite(rng: () => number, len: number): HouseSite {
  const pick = (): Edge => { const r = rng(); return r < 0.4 ? 'open' : r < 0.6 ? 'path' : r < 0.7 ? 'water' : r < 0.78 ? 'rim' : r < 0.88 ? 'house' : r < 0.94 ? 'building' : 'garden'; };
  const slope = rng() < 0.3;
  const sides = ([0, 1, 2, 3] as Dir[]).map((d): SideSite => {
    const n = d % 2 === 0 ? 2 : len, party = rng() < (d % 2 === 1 ? 0.2 : 0.15), all = rng() < 0.3 ? pick() : null;
    const tiles = Array.from({ length: n }, () => (party ? 'house' : all ?? pick()));
    const fall = slope && rng() < 0.5 ? -(0.2 + rng() * 0.9) : 0, bank = !slope && rng() < 0.08 ? 0.3 + rng() * 0.4 : 0;
    return { tiles, party, terrain: tiles.map(() => ({ height: fall + bank, clear: true })) };
  }) as HouseSite['sides'];
  const rice = rng() < 0.5 ? Math.floor(rng() * 120) : 0;
  return { sides, under: Array.from({ length: 2 * len }, () => (slope && rng() < 0.5 ? rng() * 0.8 : 0)), paddy: { rice, reaped: Math.floor(rice * rng()) } };
}
/**
 * A townhouse's wall top (its roof's plate) and ridge, one storey and two (ken, measured from planTown): beside a
 * house the kura is the lesser building. A tall kura's roof rests no higher than a two-storey house's wall top and
 * its ridge stays under that house's; a low one stands at least as high as a one-storey house's walls.
 */
const TOWN = { plate1: 1.83, plate2: 2.92, ridge2: 4.0 };

function check(p: KuraPlan, site?: HouseSite): string[] {
  const bad: string[] = [], e = 1e-6, door = p.door;
  // in its lot: the long sides' eaves and band (to the line at a party wall), the gables' verges and ridge-end
  // tiles (an eave's thickness hangs straight down from its edge)
  for (const [d, k, sx] of [[1, 0, 1], [3, 1, -1]] as const) {
    const reach = sx * p.cx + p.hw + (p.party[d] ? p.roof.eaves![k] : Math.max(p.roof.eave, p.band.out));
    if (reach > p.fw / 2 + e) bad.push(`eaves spill out of the lot sideways${p.party[d] ? ' at a party wall' : ''}`);
    if (p.party[d] && p.roof.eaves![k] > 0.05) bad.push('an eave runs past the line at a party wall');
  }
  for (const [d, k, sz] of [[0, 0, 1], [2, 1, -1]] as const) {
    const reach = sz * p.cz + p.hd + (p.party[d] ? p.roof.verges![k] : Math.max(KURA_VERGE + 0.1, p.band.out, BASE_OUT));
    if (reach > p.fd / 2 + e) bad.push(`a gable end spills out of the lot${p.party[d] ? ' at a party wall' : ''}`);
    if (p.party[d] && p.roof.verges![k] > 0.05) bad.push('a verge runs past the line at a party wall');
  }
  // the door: on an open side, its hood on its wall and under the band, its steps a fair rise, down to the ground
  // and no further out than a tile past the lot
  const L = wallLen(p, door.d), margin = [p.fd / 2 - p.cz - p.hd, p.fw / 2 - p.cx - p.hw, p.fd / 2 + p.cz - p.hd, p.fw / 2 + p.cx - p.hw][door.d];
  // (only a kura walled in on every side has its door in one: it has no other)
  if (p.party[door.d] && !p.party.every(Boolean)) bad.push('the door in a party wall');
  const walledIn = p.party.every(Boolean);
  if (!walledIn) {
    if (Math.abs(door.x) + door.hood.w / 2 > L / 2 + e) bad.push('the door hood runs past its wall');
    if (door.hood.out > margin + e) bad.push('the door hood spills out of the lot');
    if (BASE_OUT + door.steps * STEP_DEEP > stepsReach(p, margin) + e) bad.push('the door steps run out more than a tile past the lot');
    if ((p.base - door.ground) / (door.steps + 1) > STEP_RISE + e && site) bad.push(`the door steps rise too steeply (${((p.base - door.ground) / (door.steps + 1)).toFixed(2)})`);
    if (door.hood.y + 0.06 > p.band.y0 - 0.05) bad.push('the door hood runs into the band');
    if (door.hood.y < p.base + door.h + DOOR_SURROUND) bad.push('the door hood sits on the door');
  }
  if (site) {
    const tiles = site.sides[door.d].tiles, ts = door.d % 2 === 0 ? [0, 1] : tiles.map((_, t) => t).filter((t) => Math.abs((t + 0.5 - tiles.length / 2) / p.scale - (door.d === 1 ? -p.cz : p.cz) - door.x) < 0.5 / p.scale + 1e-6);
    // (onto water, the rim or a building only when every side that could take it is like that)
    const blocked = (e: Edge) => ['water', 'rim', 'house', 'building'].includes(e);
    const usable = (d: Dir, t: number) => !blocked(site.sides[d].tiles[t]) && site.sides[d].terrain![t].height / p.scale <= p.base - 0.02;
    const somewhere = ([0, 1, 2, 3] as Dir[]).some((d) => !p.party[d] && (d % 2 === 0 ? site.sides[d].tiles.every((_, t) => usable(d, t)) : site.sides[d].tiles.some((_, t) => usable(d, t))));
    if (somewhere && ts.some((t) => blocked(tiles[t]))) bad.push('the door opens onto water, the rim or a building');
    // a path straight up to the front, on level ground: the door is there
    const f = site.sides[0];
    if (door.d !== 0 && f.tiles.every((t) => t === 'path') && f.terrain!.every((t) => t.height <= 0)) bad.push('a path comes to the front but the door is elsewhere');
    // a side mostly on water (not the door's, nor a party wall): steps down to it
    const wet = ([0, 1, 2, 3] as Dir[]).filter((d) => d !== door.d && !p.party[d] && site.sides[d].tiles.filter((t) => t === 'water').length * 2 >= site.sides[d].tiles.length);
    if (wet.length && !p.landing) bad.push('a side on water with no steps down to it');
    if (p.landing && (p.landing.d === door.d || p.party[p.landing.d])) bad.push('water steps on the door side or a party wall');
    // the stone base reaches down to the lowest ground under it
    if (p.under * p.scale < Math.max(0, ...(site.under ?? [0])) - e) bad.push('the stone base stops short of the ground');
  }
  // aprons: on free tiles (open grass or garden) past the eaves, off a side that isn't a party wall, clear of the
  // door's approach and the water steps, inside the side's run of tiles; at most two, on different sides
  if (p.aprons.length > 2 || (p.aprons.length === 2 && p.aprons[0].d === p.aprons[1].d)) bad.push('aprons doubled up');
  for (const a of p.aprons) {
    const n = (site?.sides[a.d].tiles.length ?? (a.d % 2 === 0 ? 2 : p.td)), mid = [p.cx, -p.cz, -p.cx, p.cz][a.d];
    if (p.party[a.d]) bad.push('an apron against a party wall');
    if (a.z0 < p.roof.eave) bad.push('an apron under the eaves');
    if (a.x0 < -n / 2 / p.scale - mid - e || a.x1 > n / 2 / p.scale - mid + e) bad.push('an apron past its side\'s tiles');
    if (a.d === door.d && a.x0 < door.x + door.hood.w / 2 && door.x - door.hood.w / 2 < a.x1) bad.push('an apron across the door\'s approach');
    if (p.landing?.d === a.d && a.x0 < p.landing.x + p.landing.w / 2 && p.landing.x - p.landing.w / 2 < a.x1) bad.push('an apron on the water steps');
    if (site) for (let t = 0; t < n; t++) {
      const c = (t + 0.5 - n / 2) / p.scale - mid;
      if (c > a.x0 && c < a.x1 && !['open', 'garden'].includes(site.sides[a.d].tiles[t])) bad.push(`an apron on ${site.sides[a.d].tiles[t]}`);
    }
  }
  for (const f of p.flank) if (Math.abs(f.x - door.x) < door.hood.w / 2) bad.push('a flank in the door\'s way');
  // the harvest lantern: under the hood's edge, within its width, clear of the door leaves lying open
  if (p.lantern) {
    const L = p.lantern, eave = door.hood.y - HOOD_SLOPE * door.hood.out - HOOD_THICK;
    if (p.party[door.d]) bad.push('a lantern on a party wall');
    if (L.y + L.h / 2 + L.cap + L.cord > eave + e) bad.push('a lantern hung above the hood\'s edge');
    if (Math.abs(L.x - door.x) + L.r > door.hood.w / 2 + e) bad.push('a lantern out past the hood');
    if (L.z - L.r < 0.11) bad.push('a lantern against the wall');
    let near = Infinity;
    for (const sx of [-1, 1]) {
      // (a leaf reaches from its hinge at the opening's side toward the middle, turned out about the hinge)
      const hx = door.x + sx * door.w / 2, lsx = -sx, lw = door.w / 2, th = -lsx * DOOR_OPEN;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 3; j++) {
        const x = lsx * lw * i / 12, z = LEAF_T * j / 3;
        const wx = hx + x * Math.cos(th) + z * Math.sin(th), wz = LEAF_Z - x * Math.sin(th) + z * Math.cos(th);
        near = Math.min(near, Math.hypot(wx - L.x, wz - L.z));
      }
    }
    if (near < L.r + 0.02 && L.y - L.h / 2 - L.cap < p.base + door.h) bad.push(`a lantern in the way of the open door (${near.toFixed(2)} from it)`);
  } else if (!p.party[door.d]) bad.push('no lantern by the door');
  if (p.bales < 4 || p.bales > 36) bad.push(`${p.bales} bales`);
  if (p.nio > 3) bad.push(`${p.nio} straw stacks`);
  // windows: high, clear of the skirt, the band, the wall's ends, each other, the door; none in a party wall
  // (a blind kura only when every wall is a party wall or against a building, or its door leaves no room)
  const open = ([0, 1, 2, 3] as Dir[]).filter((d) => !p.party[d] && !(site && site.sides[d].tiles.every((t) => t === 'house' || t === 'building')));
  if (open.some((d) => d !== door.d) && !p.windows.length) bad.push('a blind kura');
  if (p.windows.some((w) => p.party[w.d])) bad.push('a window in a party wall');
  if (p.windows.some((w) => w.d === door.d && overlaps(windowBox(w), doorBox({ ...door, base: p.base }), 0.05))) bad.push('a window runs into the door\'s hood');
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
    if (q.d === door.d && overlaps(b, doorBox({ ...door, base: p.base }))) bad.push('a patch over the door');
    if (p.party[q.d]) bad.push('a patch in a party wall');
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
const lengths = KURA_LENGTH[1] - KURA_LENGTH[0] + 1, heights = KURA_STOREYS[1] - KURA_STOREYS[0] + 1;
for (let seed = 1; seed <= SEEDS; seed++) {
  // every size in turn; each planned alone, and again in made-up surroundings
  const block = { w: 2, d: KURA_LENGTH[0] + seed % lengths, h: KURA_STOREYS[0] + Math.floor(seed / lengths) % heights };
  const site = randomSite(makeRng(seed * 7919 + 1), block.d);
  for (const [p, at] of [[planKura(makeRng(seed), block), undefined], [planKura(makeRng(seed), block, site), site]] as const) {
    const where = at ? 'in a site' : 'alone';
    if (at) {
      count(tally, `door ${['front', 'right side', 'back', 'left side'][p.door.d]}`);
      count(tally, p.landing ? 'water steps' : 'no water steps');
      count(tally, p.party[1] || p.party[3] ? 'in a row (party wall)' : 'free-standing');
      count(tally, `${p.aprons.length} apron(s)`);
    } else {
      count(tally, `character ${p.character}`);
      count(tally, `crest ${p.crest.kind}`);
      count(tally, `windows ${p.windows.length}`);
      count(tally, p.patches.length ? 'aged (patches)' : 'no patches');
      ridges.push(p.plate + p.roof.slope * p.hw);
    }
    count(tally, `${p.door.steps} step(s)`);
    const bad = check(p, at);
    if (bad.length) { failed++; for (const b of new Set(bad)) count(fails, `${b} (${where})`); if (!first) first = `seed ${seed} ${where}, ${block.d} long, ${block.h} storeys: ${bad.join('; ')}` + (at ? `\n    sides ${at.sides.map((x, d) => `${d}${x.party ? 'P' : ''}:${x.tiles.join(',')}@${x.terrain![0].height.toFixed(2)}`).join(' | ')}; door ${p.door.d} at ${p.door.x.toFixed(2)}` : ''); }
  }
}
console.log(`kura: ${SEEDS} seeds, each alone and in made-up surroundings`);
for (const [k, v] of [...tally].sort()) console.log(`  ${k.padEnd(28)} ${(100 * v / SEEDS).toFixed(1)}%`); // (steps: of both runs)
ridges.sort((a, b) => a - b);
console.log(`  ridge height (ken)           ${ridges[0].toFixed(2)} – ${ridges[ridges.length - 1].toFixed(2)}, median ${ridges[ridges.length >> 1].toFixed(2)}`);
if (failed) {
  console.log(`\nFAIL: ${failed} plans break a rule`);
  for (const [k, v] of [...fails].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${k}`);
  console.log(`  first: ${first}`);
  process.exit(1);
}
console.log('\nall rules hold');

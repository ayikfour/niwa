/**
 * Checks the watermill rules over many seeds. `npm run audit:mill`.
 * Prints how its designs come out, and fails (exit 1) when a rule is broken: the roof spilling out of its lot or
 * hanging over a door; a door that doesn't fit under the head rail, or in a gable end without a hood; a door on the wheel's side, or onto water, the rim or a building when another
 * side would take it, or whose leaves have no room to slide; windows past their wall, up in the white band or down in the wainscot, touching each other, the door's
 * leaves or an axle; a wheel off the spots the water gives it, or two wheels touching; a flume from downstream, or
 * ending inside its wheel's reach; an idle wheel with water about; an apron on the
 * wheel's side, on anything but free ground or across the door; a mill that changes when resized or given a
 * neighbour; a ridge out of scale with the houses.
 */
import { axleOver, HEAD_FAR, HEAD_MIN, MILL, MILL_DEPTH, MILL_FRONT, MILL_SIDE, planMill, WATER_RANGE, WHEEL, wheelRuns, type MillPlan } from '../src/objects/house/mill';
import { BASE_OUT, STEP_DEEP, STEP_RISE, stepsReach, tileX, wallLen, wallMid } from '../src/objects/house/kura';
import type { Edge, HouseSite, SideSite, WheelSpot } from '../src/objects/house/site';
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

/** Made-up surroundings: now and then a side on water (running either way, or still; now and then a fall upstream). */
function randomSite(rng: () => number, w: number, d: number): HouseSite {
  const pick = (): Edge => { const r = rng(); return r < 0.45 ? 'open' : r < 0.65 ? 'path' : r < 0.73 ? 'rim' : r < 0.83 ? 'house' : r < 0.9 ? 'building' : 'garden'; };
  const slope = rng() < 0.3, wetSide = rng() < 0.85 ? Math.floor(rng() * 4) : -1;
  const sides = ([0, 1, 2, 3] as Dir[]).map((s): SideSite => {
    const n = s % 2 === 0 ? w : d, wet = s === wetSide || rng() < 0.12, all = rng() < 0.3 ? pick() : null;
    const tiles = Array.from({ length: n }, () => (wet && rng() < 0.92 ? 'water' : all ?? pick()) as Edge);
    const fall = slope && rng() < 0.5 ? -(0.2 + rng() * 0.9) : 0, bank = !slope && rng() < 0.08 ? 0.3 + rng() * 0.4 : 0;
    const wheels: WheelSpot[] = [];
    if (wet) {
      const dy = WATER_RANGE[0] + rng() * (WATER_RANGE[1] - WATER_RANGE[0]), flow = rng() < 0.25 ? 0 : (rng() - 0.5) * 1.6, head = rng() < 0.3 && Math.abs(flow) > 0.05;
      const up = -Math.sign(flow), hx = up * (n / 2 - 1 + WHEEL.tip + 0.2 + rng() * 1.5), hy = dy + HEAD_MIN + rng() * 1.2;
      for (let t = -n / 2 + 1; t <= n / 2 - 1 + 1e-6; t += 0.5) {
        const i = t + n / 2; // (a wheel's reach: the two tiles either side of it, or three)
        const ok = [Math.floor(i - 0.86), Math.floor(i), Math.floor(i + 0.86)].every((k) => tiles[Math.max(0, Math.min(n - 1, k))] === 'water');
        if (ok) wheels.push({ x: t, dy, flow, ...(head && Math.abs(hx - t) <= HEAD_FAR ? { head: { x: hx, y: hy } } : {}) });
      }
    }
    return { tiles, party: false, wheels, terrain: tiles.map(() => ({ height: fall + bank, clear: true })) };
  }) as HouseSite['sides'];
  const rice = rng() < 0.5 ? Math.floor(rng() * 120) : 0;
  return { sides, under: Array.from({ length: w * d }, () => (slope && rng() < 0.5 ? rng() * 0.8 : 0)), paddy: { rice, reaped: Math.floor(rice * rng()) },
    environment: Array.from({ length: w * d }, () => ({ moisture: rng(), shade: rng() })) };
}
/** A one-storey house's wall top and ridge (ken), measured from planTown: a mill stands no taller than one. */
const TOWN = { plate1: 1.83, ridge1: 2.95 };

function check(p: MillPlan, site?: HouseSite): string[] {
  const bad: string[] = [], e = 1e-6, { door } = p, n = (d: Dir) => (d % 2 === 0 ? p.tw : p.td);
  // the roof in its lot, and high enough to walk under; the door under the head rail, a hood over one in a gable end
  const reach = Math.max(p.roof.eave, MILL.verge);
  if (p.hw + reach > p.fw / 2 + e || p.hd + reach > p.fd / 2 + e) bad.push('the roof spills out of the lot');
  if (p.base + door.h + 0.08 > p.head) bad.push('the door runs into the head rail');
  if (((door.d % 2 === 1) === p.ridgeX) !== p.hood > 0) bad.push('a hood where the eaves are, or none in a gable end');
  if (p.hood && p.hood > p.plate) bad.push('the hood up in the gable');
  const eave = p.plate - p.roof.slope * p.roof.eave - p.roof.thick;
  if (eave < p.base + door.h - 0.06) bad.push(`the eaves hang over the door (${eave.toFixed(2)})`);
  if (p.ridge > TOWN.ridge1 + 0.15) bad.push(`the ridge is over a one-storey house's (${p.ridge.toFixed(2)})`);
  if (p.ridge < TOWN.plate1 + 0.6) bad.push(`the ridge is low (${p.ridge.toFixed(2)})`);
  // the door
  const L = wallLen(p, door.d);
  if (Math.abs(door.x) + door.w > L / 2 + e) bad.push('no room for the door\'s leaves to slide');
  if (door.d === p.wheelSide) bad.push('the door on the wheel\'s side');
  if (site) {
    const blocked = (x: Edge) => ['water', 'rim', 'house', 'building'].includes(x);
    const steps = (g: number) => Math.max(1, Math.ceil((p.base - Math.min(0, g)) / STEP_RISE - 1e-6));
    const usable = (d: Dir, t: number) => { const g = site.sides[d].terrain![t].height / p.scale; return d !== p.wheelSide && !blocked(site.sides[d].tiles[t]) && g <= p.base - 0.02 && steps(g) <= 7 && BASE_OUT + steps(g) * STEP_DEEP <= stepsReach(p, MILL_SIDE); };
    const anywhere = ([0, 1, 2, 3] as Dir[]).some((d) => site.sides[d].tiles.some((_, t) => usable(d, t)));
    // (the door may be kept off its tile's middle so its leaves can slide: some tile it stands before must do)
    const mine = site.sides[door.d].tiles.some((_, t) => usable(door.d, t) && Math.abs(Math.max(-(L / 2 - door.w - 0.1), Math.min(L / 2 - door.w - 0.1, tileX(p, door.d, t, n(door.d)))) - door.x) < 0.02 + (L / 2 < door.w + 0.1 ? 1 : 0));
    if (anywhere && !mine) bad.push('the door onto water, the rim, a bank or a building');
    const paths = ([0, 1, 2, 3] as Dir[]).filter((d) => site.sides[d].tiles.some((x, t) => x === 'path' && usable(d, t)));
    if (paths.length && !paths.includes(door.d)) bad.push('a path comes up to it but the door is elsewhere');
    if (p.under * p.scale < Math.max(0, ...site.under!) - e) bad.push('the stone base stops short of the ground');
    // the wheels, on the water's own spots
    const any = site.sides.some((s) => s.wheels!.length);
    if (any && (p.dry || p.wheelSide === null)) bad.push('an idle wheel with water about');
    if (any && p.wheelSide !== null) {
      const run = wheelRuns(site.sides[p.wheelSide].wheels!).find((r) => p.wheels.every((w) => w.x >= r[0].x - e && w.x <= r[r.length - 1].x + e));
      if (!run) bad.push('a wheel off its water');
      else if (p.wheels.length < Math.min(3, Math.floor((run[run.length - 1].x - run[0].x) / WHEEL.pitch + 1e-6) + 1)) bad.push('fewer wheels than the water takes');
    }
    if (p.dry && site.sides[p.wheelSide!].tiles.some((x) => x !== 'open' && x !== 'garden')) bad.push('an idle wheel on ground that isn\'t free');
    if (p.flume) {
      const w = p.wheels[p.flume.wheel];
      if (p.flume.up === Math.sign(w.flow)) bad.push('a flume from downstream');
      if ((p.flume.x0 - w.x) * p.flume.up < WHEEL.tip) bad.push('a flume that starts in its wheel');
      if (p.flume.y - w.dy < HEAD_MIN - e) bad.push('a flume with no fall');
      if (p.wheels.some((o, k) => k !== p.flume!.wheel && (o.x - w.x) * p.flume!.up > 0)) bad.push('a flume across another wheel');
    }
  }
  p.wheels.forEach((w, i) => p.wheels.forEach((o, j) => { if (j > i && Math.abs(w.x - o.x) < 2 * WHEEL.tip + 0.02) bad.push('two wheels touching'); }));
  for (const w of p.wheels) if (Math.abs(w.x) + WHEEL.r > n(p.wheelSide!) / 2 + 0.01) bad.push('a wheel past the end of its wall');
  // windows
  p.windows.forEach((w, i) => {
    const WL = wallLen(p, w.d);
    if (Math.abs(w.x) + w.w / 2 > WL / 2 - 0.08) bad.push('a window past the end of its wall');
    if (w.d === door.d && Math.abs(w.x - door.x) < door.w + w.w / 2) bad.push('a window behind the door\'s leaves');
    if (w.y + w.h + 0.06 > p.head) bad.push('a window up in the white band');
    if (w.y - 0.08 < p.skirt) bad.push('a window down in the wainscot');
    if (w.d === p.wheelSide) for (const q of p.wheels) if (Math.abs(q.x / p.scale - wallMid(p, w.d) - w.x) < w.w / 2 + 0.22) bad.push('a window on an axle');
    p.windows.forEach((o, j) => { if (j > i && o.d === w.d && Math.abs(o.x - w.x) < w.w + 0.15) bad.push('two windows touching'); });
  });
  // aprons
  if (p.aprons.length > 2 || (p.aprons.length === 2 && p.aprons[0].d === p.aprons[1].d)) bad.push('aprons doubled up');
  for (const a of p.aprons) {
    if (a.d === p.wheelSide) bad.push('an apron on the wheel\'s side');
    if (a.z0 < p.roof.eave) bad.push('an apron under the eaves');
    if (a.d === door.d && a.x0 < door.x + door.w / 2 && door.x - door.w / 2 < a.x1) bad.push('an apron across the door');
    if (site) for (let t = 0; t < n(a.d); t++) { const c = tileX(p, a.d, t, n(a.d)); if (c > a.x0 && c < a.x1 && !['open', 'garden'].includes(site.sides[a.d].tiles[t])) bad.push(`an apron on ${site.sides[a.d].tiles[t]}`); }
  }
  for (const f of p.flank) if (Math.abs(f.x - door.x) < door.w / 2 + 0.3) bad.push('a flank in the door\'s way');
  if (p.lantern.y - p.lantern.h / 2 < p.base) bad.push('the lantern hangs on the ground');
  if (p.bales < 4 || p.bales > 36 || p.nio > 3) bad.push('too much or too little harvest');
  return bad;
}

const SEEDS = 20000, tally = new Map<string, number>(), fails = new Map<string, number>();
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
let failed = 0, first = '';
const same = (p: MillPlan) => [p.character, p.roof.mat, p.roofTone, p.plaster, p.lattice, p.boards, p.timber, p.lag, p.base, p.plate, p.door.w, p.door.h].join();
for (let seed = 1; seed <= SEEDS; seed++) {
  const w = MILL_FRONT[0] + seed % (MILL_FRONT[1] - MILL_FRONT[0] + 1), d = MILL_DEPTH[0] + Math.floor(seed / 5) % (MILL_DEPTH[1] - MILL_DEPTH[0] + 1);
  const site = randomSite(makeRng(seed * 7919 + 1), w, d), alone = planMill(makeRng(seed), { w, d }), placed = planMill(makeRng(seed), { w, d }, site);
  if (same(alone) !== same(placed) || same(alone) !== same(planMill(makeRng(seed), { w: 2, d: 2 }))) { failed++; count(fails, 'changes when resized or moved'); }
  for (const [p, at] of [[alone, undefined], [placed, site]] as const) {
    if (at) {
      count(tally, `wheels ${p.dry ? 'idle' : p.wheels.length}`); count(tally, `door ${['front', 'right', 'back', 'left'][p.door.d]}`);
      count(tally, p.flume ? 'flume' : 'no flume'); count(tally, `${p.aprons.length} apron(s)`);
    } else { count(tally, `walls ${p.character}`); count(tally, `roof ${p.roof.mat}`); count(tally, `windows ${p.windows.length}`); }
    const bad = check(p, at);
    if (bad.length) { failed++; for (const b of new Set(bad)) count(fails, `${b} (${at ? 'in a site' : 'alone'})`); first ||= `seed ${seed}, ${w}×${d}${at ? ' in a site' : ''}: ${bad.join('; ')}` + (at ? ` | wheel side ${p.wheelSide}, door ${p.door.d} at ${p.door.x.toFixed(2)} | ${at.sides.map((s) => s.tiles.join(',')).join(' | ')} | ${at.sides.map((s) => s.terrain![0].height.toFixed(2)).join()}` : ''); }
  }
}
console.log(`mill: ${SEEDS} seeds, each alone and in made-up surroundings`);
for (const [k, v] of [...tally].sort()) console.log(`  ${k.padEnd(24)} ${(100 * v / SEEDS).toFixed(1)}%`);
console.log(`  wheel top over its water ${(axleOver + WHEEL.tip).toFixed(2)} (world units); door ${MILL.door.join(' × ')} ken`);
if (failed) {
  console.log(`\nFAIL: ${failed} plans break a rule`);
  for (const [k, v] of [...fails].sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${k}`);
  console.log(`  first: ${first}`);
  process.exit(1);
}
console.log('\nall rules hold');

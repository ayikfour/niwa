/**
 * Checks the shrine rules over many seeds. `npm run audit:shrine`.
 * Prints how its designs come out, and fails (exit 1) when a rule is broken: anything past the lot (roof, veranda,
 * stone base, canopy); a canopy too low to walk under, or that the steps run out past; a canopy or eaves that hide the doors, the front or the sides from the camera; the roof cutting
 * into the walls' tops; steps too steep, or wider than the canopy's posts; an even number of bays (no doors in the
 * middle); doors, lattices or rails with no room; a form its width can't carry; a shrine that changes when resized or
 * moved; a ridge out of scale with the houses; the wrong dedication for its land; a
 * court's things past its edge, on the paved way, in each other or in the steps; a gate too low or narrow, or that hides
 * the doors; a court or sanctuary missing, or one with no room.
 */
import { BENTEN_LEAST, BENTEN_SHARE, BOWER, fall, FOREST_TREES, FRONT_EAVE, HALL, HALL_DEEP, HIDES, INARI_RICE, INNER_DEEP, LANDING, INNER_FROM, MINI, MINI_DEEP, STAIR, planShrine, SHRINE_DEPTH, SHRINE_FRONT, sight, TIER_HOUSES, type ShrinePlan } from '../src/objects/house/shrine';
import type { Edge, HouseSite } from '../src/objects/house/site';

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
function randomSite(rng: () => number, w: number, d: number): HouseSite {
  const pick = (): Edge => { const r = rng(); return r < 0.55 ? 'open' : r < 0.72 ? 'path' : r < 0.78 ? 'rim' : r < 0.84 ? 'house' : r < 0.9 ? 'building' : 'garden'; };
  // ground that steps down along the lot, toward its front (or its back, or not at all)
  const one = 0.75 / 1, steps = rng() < 0.55 ? 0 : rng() < 0.6 ? 1 : 2, cuts = Array.from({ length: steps }, () => Math.floor(rng() * (d + 1))), up = rng() < 0.25;
  const rows = Array.from({ length: d + 2 }, (_, j) => -one * cuts.filter((c) => c < (up ? d + 1 - j : j)).length), top = Math.max(...rows.slice(1, d + 1)), row = (j: number) => Math.max(-1.6, rows[j + 1] - top);
  const under = Array.from({ length: w * d }, (_, k) => Math.max(0, -row(Math.floor(k / w)) + (rng() < 0.05 ? 0.05 : 0)));
  const side = (n: number, wet: boolean, height: (t: number) => number) => {
    const real = rng() < 0.7, all = rng() < 0.4 ? pick() : null, tiles = Array.from({ length: n }, (): Edge => (wet ? 'water' : all ?? pick()));
    return { tiles, party: false, terrain: tiles.map((e, t) => ({ height: e === 'rim' ? 0 : height(t), clear: e === 'open' || e === 'path' || e === 'garden', ...(e === 'water' && real ? { water: height(t) - 0.12 } : {}) })) };
  };
  const wet = () => rng() < 0.2, rice = rng() < 0.4 ? Math.floor(rng() * 60) : 0, shade = rng(), trees = Math.floor(rng() * 9);
  return { sides: [side(w, wet(), () => row(d)), side(d, wet(), (t) => row(d - 1 - t)), side(w, wet(), () => row(-1)), side(d, wet(), (t) => row(t))], under, paddy: { rice, reaped: 0 }, trees, houses: Math.floor(rng() * 12),
    tree: trees && rng() < 0.7 ? { x: w / 2 + 1, y: 0.5, z: 0.3, r: 0.1 + rng() * 0.2 } : undefined,
    environment: Array.from({ length: w * d }, () => ({ moisture: rng(), shade })) };
}
/** A one-storey house's ridge and a two-storey one's (ken), measured from planTown: a hall stands between them, a wayside shrine under both. */
const ONE = 2.95, TWO = 4.01;

const foot0 = (p: ShrinePlan) => p.cz + p.hd + p.steps.foot;
function check(p: ShrinePlan, site?: HouseSite): string[] {
  const bad: string[] = [], e = 1e-6, M = p.mini ? MINI : HALL, { hw, hd, cz, porch, steps, roof } = p, front = cz + hd;
  // in the lot
  const sideReach = Math.max(p.form === 'kasuga' ? roof.eave : roof.verge, p.form === 'irimoya' ? roof.eave : 0, p.veranda + p.apron);
  if (hw + sideReach > p.fw / 2 + e) bad.push(`past the lot's sides (${(hw + sideReach - p.fw / 2).toFixed(2)})`);
  if (cz - hd - M.back < -p.fd / 2 - e) bad.push('the roof past the back of the lot');
  if (front + porch.edge > p.fd / 2 + e) bad.push(`the canopy past the front of the lot (${(front + porch.edge - p.fd / 2).toFixed(2)})`);
  if (hw < 0.6 || hd < 0.5) bad.push('a sliver of a hall');
  // the roof over the walls, and the canopy over the steps
  if (p.form === 'nagare') {
    const top = (z: number) => roof.ridge - fall(roof, z);
    if (top(hd) - roof.thick < p.plate - e || roof.ridge - roof.a * hd - roof.thick < p.plate - e) bad.push('the roof cuts into the walls');
    const y = top(hd + porch.edge) - roof.thick;
    if (y < (p.mini ? 1.05 : 1.5)) bad.push(`the canopy is low (${y.toFixed(2)})`);
    if (roof.a - 2 * roof.b * (hd + porch.edge) < 0.15) bad.push('the swept front runs flat');
    if (!p.mini && FRONT_EAVE > porch.edge - 0.3) bad.push('no canopy past the eaves');
  } else if (p.plate - roof.slope * roof.eave < (p.mini ? 1.3 : 1.6)) bad.push('the eaves are low');
  // what the camera sees under it all (the whole point of raising the roof and shortening it)
  const s = sight(p);
  if (s.doors < 0.45) bad.push(`the canopy hides the doors (${(100 * s.doors).toFixed(0)}% show, ${p.form}, ${p.tw}×${p.td})`);
  if (s.front < 0.55) bad.push(`the eaves hide the front (${(100 * s.front).toFixed(0)}% shows, ${p.form}, ${p.tw}×${p.td})`);
  if (s.sides < 0.6) bad.push(`the eaves hide the sides (${(100 * s.sides).toFixed(0)}% shows, ${p.form}, ${p.tw}×${p.td})`);
  if (steps.foot > porch.edge + 0.15) bad.push('the steps run out past the canopy');
  if (porch.post < steps.foot + 0.02 && porch.half < steps.half + 0.12) bad.push('the posts stand on the steps');
  if (porch.post > porch.edge - 0.1) bad.push('the posts stand past the canopy');
  // the steps
  const rise = p.floor / (steps.n + 1);
  if (rise / steps.deep > 2.2) bad.push(`the steps are steep (${(rise / steps.deep).toFixed(2)})`);
  if (steps.half + 0.1 > porch.half) bad.push('the steps are wider than the porch');
  if (porch.half > hw) bad.push('the porch is wider than the hall');
  // bays
  if (p.bays % 2 === 0) bad.push('no middle bay for the doors');
  const bw = 2 * hw / p.bays;
  if (bw < 0.85) bad.push(`narrow bays (${bw.toFixed(2)})`);
  if (bw > 1.6) bad.push(`gaping bays (${bw.toFixed(2)})`);
  if (hw + p.veranda - 0.05 - (steps.half + 0.08) < (p.mini ? 0.2 : 0.5)) bad.push('no rail beside the steps');
  // form and scale
  if (p.form === 'kasuga' && p.tw > 3) bad.push('a gable front too wide');
  if (p.form === 'irimoya' && (p.mini || roof.mat !== 'kawara') && p.dedication !== 'forest') bad.push('a hip-and-gable roof it can\'t carry');
  if (p.mini ? roof.ridge > ONE : roof.ridge < ONE || roof.ridge > TWO - 0.4) bad.push(`the ridge is out of scale (${roof.ridge.toFixed(2)}, ${p.form}, ${p.tw}×${p.td})`);
  if (p.chigi !== p.logs > 0) bad.push('logs without finials');
  // the court
  const deep = p.td - (p.mini ? MINI_DEEP : HALL_DEEP) - (!p.mini && p.td >= INNER_FROM ? INNER_DEEP : 0), c = p.court;
  if (!c !== deep <= 0) bad.push('a court missing, or one with no room');
  if (c) {
    const foot = front + steps.foot;
    if (c.z0 > c.z1 - 0.8 || c.z1 > p.fd / 2) bad.push('the court off its ground');
    // what stands in it, as circles [what, x, z, radius]
    const things: [string, number, number, number][] = [];
    for (const L of c.lanterns) things.push(['lantern', L.x, L.z, 0.24 * L.scale]);
    if (c.guardians) for (const e of [-1, 1]) things.push(['guardian', e * c.guardians.x, c.guardians.z, 0.34 * c.guardians.scale]);
    if (c.basin) things.push(['basin', c.basin.x, c.basin.z, c.basin.roofed ? 0.82 : 0.38]);
    if (c.rack) things.push(['rack', c.rack.x, c.rack.z, 0.7]);
    for (const g of c.gates) for (const e of [-1, 1]) things.push(['gate', c.x + e * g.half, g.z, g.r * 1.4]);
    for (const [k, x, z, r] of things) {
      if (Math.abs(x) + r > c.half + 0.01 || z + r > c.z1 + 0.01 || z - r < c.z0 - 0.01) bad.push(`a ${k} past the court's edge (${p.tw}×${p.td})`);
      // (before the bend the way runs up the middle, past it to the gates)
      const on = z > c.bend ? Math.abs(x - c.x) : Math.abs(x);
      if (on - r < c.way - 0.02 - (k === 'gate' ? 0.06 : 0)) bad.push(`a ${k} on the paved way (${p.tw}×${p.td})`);
      if (c.x && Math.abs(z - c.bend) < c.way * 0.62 + r - 0.05 && x > Math.min(0, c.x) - c.way - r + 0.05 && x < Math.max(0, c.x) + c.way + r - 0.05) bad.push(`a ${k} where the way crosses over (${p.tw}×${p.td})`);
      // on one level or the other, clear of the wall between and the stairs
      if (c.stairs) {
        const above = k === 'guardian';
        if (above ? z + r > c.terrace + 0.02 : z - r < c.terrace - 0.02) bad.push(`a ${k} across the terrace's wall (${p.tw}×${p.td})`);
        if (!above && Math.abs(x) - r < c.way + 0.1 && z - r < c.stairs.z1) bad.push(`a ${k} on the stairs (${p.tw}×${p.td})`);
      }
      if (p.out && Math.abs(x - c.x) - r < c.way + (p.out.water && k !== 'gate' ? LANDING.wide : 0) && z + r > p.out.z0) bad.push(`a ${k} on the steps down (${p.tw}×${p.td})`);
      if (Math.abs(x) - r < steps.half + 0.12 && z - r < foot) bad.push(`a ${k} in the steps (${p.tw}×${p.td})`);
    }
    things.forEach((a, i) => things.forEach((b, j) => { if (j > i && a[0] !== 'gate' && Math.hypot(a[1] - b[1], a[2] - b[2]) < a[3] + b[3]) bad.push(`a ${a[0]} in a ${b[0]} (${p.tw}×${p.td})`); }));
    for (const g of c.gates) {
      if (g.z - 0.1 < (c.stairs?.z1 ?? foot) + 0.15) bad.push(`a gate on the steps (${p.tw}×${p.td})`);
      if (g.h * 0.74 < (p.mini ? 1.1 : 1.7)) bad.push('a gate too low');
      // (what its lintel hides of the hall: nothing above the floor)
      if (!p.mini && g.h + c.level - HIDES * (g.z - front) > p.floor + 0.35 * (p.head - p.floor) && p.dedication !== 'inari') bad.push(`the gate hides the doors (${p.tw}×${p.td})`);
    }
    if (c.gates.length > 1 && p.dedication !== 'inari') bad.push('a row of gates at a shrine that isn\'t Inari');
    if (!site && !!c.basin !== (!p.mini && deep >= 2)) bad.push('a basin missing or crowded in');
    if (c.level > 1e-9 || !c.stairs !== c.level >= 0) bad.push('a court on another level with no stairs, or stairs to nowhere');
    if (c.stairs) {
      const f = c.stairs;
      if (f.z0 < foot + 0.28 || f.z1 > c.z1 - 0.25) bad.push('the stairs with no room');
      if (site) for (let j = 0; j < p.td; j++) if (-p.fd / 2 + (j + 0.5) / p.scale > c.terrace) for (let i = 0; i < p.tw; i++) {
        const k = p.face ? site.under!.length - 1 - (j * p.tw + i) : j * p.tw + i;
        if (-site.under![k] / p.scale > c.level + 1e-6) bad.push('the court cut into the ground');
      }
    }
    if (Math.abs(c.x) + Math.max(...c.gates.map((g) => g.half + g.r * 1.4)) > c.half) bad.push('the gate past the fence');
  }
  for (const f of [p.court?.stairs, p.out]) if (f) {
    if (f.water) { if (f.z1 > p.fd / 2 + LANDING.out + e || f.z1 - f.z0 < 1) bad.push('a landing with no room'); continue; }
    const rise = (f.y0 - f.y1) / f.n, run = (f.z1 - f.z0) / f.n;
    if (rise > STAIR.rise + 0.001 || rise <= 0) bad.push(`stairs that rise ${rise.toFixed(2)}`);
    if (run < 0.07 || rise / run > 3.6) bad.push(`steep stairs (${(rise / run).toFixed(1)})`);
  }
  if (p.out) {
    if (!p.out.water && p.out.z1 > p.fd / 2 + STAIR.reach + e) bad.push('steps down past the next tile');
    if (p.court && p.court.gates[0].z + 0.1 > p.out.z0) bad.push('a gate on the steps down');
    if (p.court && p.out.z0 < (p.court.stairs?.z1 ?? foot0(p)) + 0.4) bad.push('the steps down run into the stairs');
  }
  // where its year is set out: on the lot, clear of what stands there and of the way
  {
    const F = p.feast, stood: [string, number, number, number][] = [];
    if (c) {
      for (const L of c.lanterns) stood.push(['lantern', L.x, L.z, 0.2 * L.scale]);
      if (c.guardians) for (const e of [-1, 1]) stood.push(['guardian', e * c.guardians.x, c.guardians.z, 0.32 * c.guardians.scale]);
      if (c.basin) stood.push(['basin', c.basin.x, c.basin.z, c.basin.roofed ? 0.8 : 0.36]);
      if (c.rack) stood.push(['rack', c.rack.x, c.rack.z, 0.66]);
    }
    const free = (what: string, x: number, z: number, r: number) => { for (const [k, a, b, q] of stood) if (Math.hypot(a - x, b - z) < q + r) bad.push(`${what} in a ${k} (${p.tw}×${p.td})`); };
    for (const r of F.rails) { if (r.z1 - r.z0 < 0.6 || !c) bad.push(`a rail with no length (${p.tw}×${p.td})`); else if (Math.abs(r.x) > c.half || r.z1 > c.z1 || r.z0 < c.z0) bad.push('a rail past the court'); }
    if (c && !F.rails.length) bad.push(`a court with no rails (${p.tw}×${p.td})`);
    for (const b of F.banners) { if (Math.abs(b.x) > p.fw / 2 || b.z > p.fd / 2) bad.push('a banner past the lot'); if (c) free('a banner', b.x - Math.sign(b.x) * 0.2, b.z, 0.24); }
    if (F.bower) {
      const B = F.bower;
      if (!c || Math.abs(B.x - c.x) > e || B.half < c.way + 0.15) bad.push('the bower off the way');
      for (const x of [-1, 1]) for (const z of [-1, 0, 1]) free('the bower', B.x + x * B.half, B.z + z * B.long / 2, 0.08);
      if (c && B.z + B.long / 2 > c.gates[c.gates.length - 1].z - 0.35) bad.push('the bower in a gate');
      if (c && B.z - B.long / 2 < (c.stairs?.z1 ?? foot0(p)) + 0.3) bad.push('the bower on the steps');
      if (B.long < BOWER.least - e) bad.push('a bower too short');
      if (c && Math.abs(B.x) + B.half + 0.25 > c.half) bad.push('the bower past the fence');
      if (c && B.h + c.level - HIDES * (B.z - B.long / 2 - front) > p.floor + 0.4 * (p.head - p.floor)) bad.push('the bower hides the doors');
    }
    for (const [i, q] of F.pots.entries()) {
      if (Math.abs(q.x) + q.r > p.fw / 2 || q.z + q.r > p.fd / 2) bad.push(`a pot past the lot (${p.tw}×${p.td})`);
      free('a pot', q.x, q.z, q.r * 0.7);
      for (let j = i + 1; j < F.pots.length; j++) { const o = F.pots[j]; if (Math.hypot(o.x - q.x, o.z - q.z) < (o.r + q.r) * 0.8) bad.push(`pots in each other (${p.tw}×${p.td})`); }
      if (c) for (const g of c.gates) for (const x of [-1, 1]) if (Math.hypot(c.x + x * g.half - q.x, g.z - q.z) < q.r * 0.8 + g.r) bad.push(`a pot in a gate (${p.tw}×${p.td})`);
      if (c && q.z > foot0(p) && Math.min(Math.abs(q.x), q.z > c.bend ? Math.abs(q.x - c.x) : Infinity) - q.r < c.way - 0.02) bad.push(`a pot on the way (${p.tw}×${p.td})`);
      if (Math.abs(q.x) - q.r < steps.half + 0.05 && q.z - q.r < foot0(p)) bad.push(`a pot in the steps (${p.tw}×${p.td})`);
    }
    if (F.fire) { free('the fire', F.fire.x, F.fire.z, 0.55); if (c && (Math.abs(F.fire.x - c.x) < c.way + 0.4 || Math.abs(F.fire.x) + 0.45 > c.half)) bad.push('the fire on the way, or on the fence'); }
    for (const o of F.offer) { if (Math.abs(o.x) - o.w / 2 < porch.half) bad.push('offerings in the porch'); if (Math.abs(o.x) + o.w / 2 > p.fw / 2 || o.z + 0.3 > p.fd / 2) bad.push(`offerings past the lot (${p.tw}×${p.td})`); }
    const want = TIER_HOUSES.filter((n) => (site?.houses ?? 0) >= n).length;
    if (F.tier !== want) bad.push('a festival out of step with its village');
  }
  if (!!p.inner !== (!p.mini && p.td >= INNER_FROM)) bad.push('a sanctuary missing');
  if (p.inner) {
    const { plan: q, z, scale: s } = p.inner;
    if (z + s * (q.cz + q.hd + q.porch.edge) > cz - hd - M.back + 0.02) bad.push('the sanctuary runs into the hall');
    if (z + s * (q.cz - q.hd - MINI.back) < -p.fd / 2 - e) bad.push('the sanctuary past the back of the lot');
    if (s * (q.hw + MINI.veranda + MINI.apron) > p.fw / 2) bad.push('the sanctuary past the lot\'s sides');
    if (s * q.roof.ridge > roof.ridge + 0.2) bad.push('the sanctuary stands over the hall');
    if (q.timber !== p.timber || q.dedication !== p.dedication) bad.push('a sanctuary of another timber');
  }
  if (site) {
    const round = site.sides.flatMap((d) => d.tiles), wet = round.filter((x) => x === 'water').length;
    const want = site.paddy!.rice >= INARI_RICE ? 'inari' : wet >= BENTEN_LEAST && wet >= round.length * BENTEN_SHARE ? 'benten' : site.trees! >= FOREST_TREES ? 'forest' : 'village';
    if (p.dedication !== want) bad.push(`${p.dedication} where it should be ${want}`);
    if (p.under * p.scale < Math.max(0, ...site.under!) - e) bad.push('the stone base stops short of the ground');
    // which way round: only turned when its front is shut in and a path lies behind
    const shut = (d: 0 | 2) => { const s = site.sides[d], n = s.tiles.length; return ![Math.floor((n - 1) / 2), Math.ceil((n - 1) / 2)].some((t) => !['rim', 'house', 'building', 'water'].includes(s.tiles[t]) && s.terrain![t].height < 0.3); };
    if ((p.face === 2) !== (shut(0) && !shut(2) && site.sides[2].tiles.includes('path'))) bad.push('the wrong way round');
    if (p.court && !p.court.stairs && p.court.level === 0) {
      // the way meets the path that comes up to it, where there's room
      const f = site.sides[p.face].tiles.map((x, t) => (x === 'path' ? (t + 0.5 - p.tw / 2) / p.scale : NaN)).filter((x) => !Number.isNaN(x));
      if (f.length && !(f.some((x) => x < 0) && f.some((x) => x > 0)) && p.tw >= 4 && p.court.basin && Math.min(...f.map((x) => Math.abs(x - p.court!.x))) > 0.5 / p.scale + 0.9) bad.push('the way misses its path');
    }
    if (!!p.tree !== !!site.tree) bad.push('a sacred tree without its rope');
  } else if (p.dedication !== 'village') bad.push('a dedication with no land');
  return bad;
}

const SEEDS = 20000, tally = new Map<string, number>(), fails = new Map<string, number>(), ridges: number[] = [];
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
let failed = 0, first = '';
const same = (p: ShrinePlan) => [p.plaster, p.lag].join();
for (let seed = 1; seed <= SEEDS; seed++) {
  const w = SHRINE_FRONT[0] + seed % (SHRINE_FRONT[1] - SHRINE_FRONT[0] + 1), d = SHRINE_DEPTH[0] + Math.floor(seed / 4) % (SHRINE_DEPTH[1] - SHRINE_DEPTH[0] + 1);
  const site = randomSite(makeRng(seed * 7919 + 1), w, d), alone = planShrine(makeRng(seed), { w, d }), placed = planShrine(makeRng(seed), { w, d }, site);
  if (same(alone) !== same(placed) || alone.form !== placed.form || same(alone) !== same(planShrine(makeRng(seed), { w: 5, d: 3 }))) { failed++; count(fails, 'changes when resized or moved'); }
  // (its own look where nothing about the land says otherwise, whatever its size)
  const three = planShrine(makeRng(seed), { w: 3, d: 3 }), five = planShrine(makeRng(seed), { w: 5, d: 3 });
  if (three.timber !== five.timber || three.lattice !== five.lattice || three.rail !== five.rail || (three.form === five.form && three.roof.mat !== five.roof.mat)) { failed++; count(fails, 'changes its colours when resized'); }
  for (const [p, at] of [[alone, undefined], [placed, site]] as const) {
    if (!at) { count(tally, `form ${p.form}`); count(tally, `roof ${p.roof.mat}`); count(tally, p.chigi ? `finials, ${p.logs} logs` : 'end tiles or plain'); if (!p.mini) ridges.push(p.roof.ridge); }
    else { count(tally, `for ${p.dedication}`); if (p.court) { count(tally, `gates ${Math.min(4, p.court.gates.length)}${p.court.gates.length >= 4 ? '+' : ''}`); count(tally, `gate ${p.court.style}`); } if (p.inner) count(tally, 'sanctuary'); if (p.face) count(tally, 'turned round'); count(tally, `festival ${p.feast.tier}`); if (p.feast.bower) count(tally, 'summer bower'); if (p.feast.pots.length) count(tally, 'hydrangeas'); if (p.feast.fire) count(tally, 'winter fire'); if (p.court?.stairs) count(tally, 'court below its terrace'); if (p.out) count(tally, p.out.water ? 'landing on water' : 'steps down before it'); if (p.court?.x) count(tally, 'way off the middle'); }
    const bad = check(p, at);
    if (bad.length) { failed++; for (const b of new Set(bad)) count(fails, `${b} (${at ? 'in a site' : 'alone'})`); first ||= `seed ${seed}, ${w}×${d}${at ? ' in a site' : ''}: ${bad.join('; ')}${at ? ` | face ${p.face} | under ${at.under!.filter((_, k) => k % w === 0).map((v) => v.toFixed(2))} | front ${at.sides[p.face].tiles} ${at.sides[p.face].terrain!.map((t) => t.height.toFixed(2))} | terrace ${p.court?.terrace.toFixed(2)} level ${p.court?.level.toFixed(2)} stairs ${JSON.stringify(p.court?.stairs)} out ${JSON.stringify(p.out)} gates ${p.court?.gates.map((g) => g.z.toFixed(2))} x ${p.court?.x}` : ''}`; }
  }
}
console.log(`${SEEDS} shrines, each alone and in a site`);
for (const [k, n] of [...tally].sort()) console.log(`  ${k.padEnd(26)} ${(100 * n / SEEDS).toFixed(1)}%`);
ridges.sort((a, b) => a - b);
console.log(`  a hall's ridge (ken)       ${ridges[0].toFixed(2)} – ${ridges[ridges.length - 1].toFixed(2)}, median ${ridges[ridges.length >> 1].toFixed(2)}`);
if (failed) {
  console.log(`\n${failed} broken:`);
  for (const [k, n] of [...fails].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(`  ${n}× ${k}`);
  console.log(`first: ${first}`);
  process.exit(1);
}
console.log('\nall rules hold');

/**
 * Checks the house rules over many seeds: the menu's townhouse at every storey count and frontage, and the farmhouse
 * model before it. `npm run audit:houses`.
 * Prints how its designs come out (roofs, sizes, doors and windows and their shapes), and fails (exit 1) when a
 * rule is broken: a wall with nothing in it, a wall with only a door, a house with no front door, an opening that
 * doesn't fit its bay or runs above the wall, two windows side by side, an eave that hangs down over the tops of
 * the openings, or a house that spills out of its lot. Townhouses are also planned in made-up surroundings (paths,
 * neighbours, party walls) and checked against them: no window into a party wall or against a neighbour, the main
 * door at the end of the front a path comes to, or on the side a path reaches.
 */
import { planModel } from '../src/objects/house/plan';
import { bayTile, FRONTAGE, planTown, STOREYS } from '../src/objects/house/town';
import { connected, grid, normalize, partition, type Block } from '../src/objects/house/blocks';
import type { Edge, HouseSite, SideSite } from '../src/objects/house/site';
import { isDoor, isOpening } from '../src/objects/house/openings';
import { isGroundProp, propBounds, propCost, propOverlap } from '../src/objects/house/props';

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

/** Made-up surroundings: each tile past a side is open, a path, a neighbour, water…; now and then a side is a party wall. */
function randomSite(rng: () => number, tw: number, td: number): HouseSite {
  const pick = (): Edge => { const r = rng(); return r < 0.4 ? 'open' : r < 0.55 ? 'path' : r < 0.65 ? 'house' : r < 0.7 ? 'building' : r < 0.8 ? 'water' : r < 0.88 ? 'garden' : r < 0.96 ? 'rim' : 'step'; };
  const sides = [0, 1, 2, 3].map((d) => {
    const len = d % 2 === 0 ? tw : td, party = d % 2 === 1 && rng() < 0.3;
    // now and then a whole side the same (a pond behind, the island's edge)
    const all = rng() < 0.25 ? pick() : null;
    const side: SideSite = { party, tiles: Array.from({ length: len }, () => (party ? 'house' : all ?? pick())) };
    // another part of the same (merged) house: one this part is a wing of, or wings standing on some of its tiles
    if (!party && rng() < 0.12) { side.join = 'wing'; side.tiles = side.tiles.map(() => 'house'); }
    else if (!party && side.tiles.includes('house') && rng() < 0.4) side.wing = side.tiles.map((e) => (e === 'house' ? 1 + Math.floor(rng() * 3) : 0));
    return side;
  });
  return { sides: sides as HouseSite['sides'], under: rng() < 0.25 ? Array.from({ length: tw * td }, () => rng() < 0.5 ? 0 : 0.75) : undefined };
}

const SEEDS = 20000;
interface Tally { houses: number; doors: number; windows: number; shapes: Record<string, number>; broken: Record<string, number> }
const byKind: Record<string, Tally> = {};
const examples: string[] = [];
const props: Record<string, number> = {};

const roofs: Record<string, number> = {}, sizes = { w: [Infinity, -Infinity], d: [Infinity, -Infinity] };
for (let s = 0; s < SEEDS; s++) {
  const seed = s * 7919 + 1, p = planModel(makeRng(seed));
  const t = byKind[p.kind] ??= { houses: 0, doors: 0, windows: 0, shapes: {}, broken: {} };
  const fail = (rule: string) => {
    t.broken[rule] = (t.broken[rule] ?? 0) + 1;
    if (examples.length < 8) examples.push(`${rule}: seed ${seed}`);
  };
  const roof = `${p.roof.form} ${p.roof.mat}${p.sides.filter((x) => x.skirt).length > 1 ? ' + skirts' : ''}`;
  roofs[roof] = (roofs[roof] ?? 0) + 1;
  // the walled body in tiles
  const bw = 2 * p.hw * p.scale, bd = 2 * p.hd * p.scale;
  sizes.w = [Math.min(sizes.w[0], bw), Math.max(sizes.w[1], bw)]; sizes.d = [Math.min(sizes.d[0], bd), Math.max(sizes.d[1], bd)];
  // body and eaves stay inside the lot (the eaves may reach 0.1 ken over)
  if (Math.abs(p.cx) + p.hw + p.roof.eave > p.fw / 2 + 0.1 + 1e-6 || Math.abs(p.cz) + p.hd + p.roof.eave > p.fd / 2 + 0.1 + 1e-6) fail('spills out of its lot');
  t.houses++;
  const eaveY = p.plate - p.roof.slope * p.roof.eave;
  p.sides.forEach((side, k) => {
    const bw = (k % 2 === 0 ? 2 * p.hw : 2 * p.hd) / side.bays.length;
    if (!side.bays.some(isOpening)) fail('blank wall');
    else if (!side.bays.some((b) => b.above || (isOpening(b) && !isDoor(b.hole)))) fail('wall with only a door');
    side.bays.forEach((b, i) => {
      if (b.above) { t.windows++; t.shapes[b.above.type + ' (over door)'] = (t.shapes[b.above.type + ' (over door)'] ?? 0) + 1; if (b.hole && b.above.y0 < b.hole.y1 + 0.05) fail('window over a door overlaps it'); }
      if (!b.hole) return;
      t.shapes[b.hole.type] = (t.shapes[b.hole.type] ?? 0) + 1;
      if (isDoor(b.hole)) t.doors++; else t.windows++;
      if (Math.abs(b.hole.dx) + b.hole.w / 2 > bw / 2 + 1e-6 || b.hole.y0 < 0 || b.hole.y1 - b.hole.y0 < 0.15 || b.hole.y1 > p.plate - 0.05) fail('opening outside its bay');
      if (!side.skirt && b.hole.y1 > eaveY + 1e-6 && b.hole.type !== 'taka') fail('eave over an opening');
      const next = side.bays[i + 1]?.hole;
      if (next && !isDoor(b.hole) && !isDoor(next) && p.kind !== 'chashitsu') fail('windows side by side');
    });
  });
  if (!p.sides[0].bays.some((b) => isDoor(b.hole))) fail('no front door');
}

console.log(`${SEEDS} designs · body ${sizes.w[0].toFixed(2)}–${sizes.w[1].toFixed(2)} × ${sizes.d[0].toFixed(2)}–${sizes.d[1].toFixed(2)} tiles`);
console.log('roofs: ' + Object.entries(roofs).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(100 * v / SEEDS).toFixed(0)}%`).join(', '));
// ---------- the townhouse ----------
{
  const t: Tally = byKind.townhouse = { houses: 0, doors: 0, windows: 0, shapes: {}, broken: {} };
  let rows = 0;
  for (let st = STOREYS[0]; st <= STOREYS[1]; st++) for (let tw = 1; tw <= FRONTAGE[1]; tw++) for (let td = 1; td <= FRONTAGE[1]; td++) for (let s = 0; s < 300; s++) {
    // (from 1 tile: a merged house's parts may be that narrow)
    // half alone (no site: the door at the front), half in made-up surroundings; now and then a wing of a merged house
    const seed = s * 7919 + st * 131 + tw * 17 + td * 3, site = s % 2 ? randomSite(makeRng(seed + 1), tw, td) : undefined;
    const role = site && s % 5 === 1 ? 'wing' : 'main';
    const p = planTown(makeRng(seed), st, tw, td, undefined, site, role);
    const fail = (rule: string) => {
      t.broken[rule] = (t.broken[rule] ?? 0) + 1;
      if (examples.length < 8 && !examples.some((x) => x.includes(rule))) examples.push(`townhouse ${rule}: ${st} storeys, ${tw}×${td}, seed ${seed}${site ? ` in a site (${role})` : ''}`);
    };
    const faces = (d: number, j: number) => site?.sides[d].tiles[bayTile(p, p.levels[0].sides[d].length, d, j)] ?? 'open';
    const closed = (d: number) => p.party[d] || p.joined[d];
    const paths = (d: number) => (site && !closed(d) ? site.sides[d].tiles.map((e, i) => (e === 'path' ? i : -1)).filter((i) => i >= 0) : []);
    const v = p.veranda, e = p.entry;
    // a bay a door may open in: not in a closed wall, not against another building or part of the house
    const doorable = (d: number, j: number) => !closed(d) && faces(d, j) !== 'house' && faces(d, j) !== 'building' && faces(d, j) !== 'rim';
    const any = (d: number) => p.levels[0].sides[d].some((_, j) => doorable(d, j));
    if (e) {
      const b = p.levels[0].sides[e.d][e.bay];
      if (!b || !isDoor(b.hole)) fail('no door at the entrance');
      if (!doorable(e.d, e.bay)) fail('entrance against the house or a neighbour');
    } else if (role === 'main' && [0, 1, 2, 3].some(any)) fail('no main door');
    if (paths(0).length && any(0)) {
      // the door at the front, facing the path where a bay that may have it does
      const n = p.levels[0].sides[0].length, onPath = [...Array(n).keys()].filter((j) => doorable(0, j) && paths(0).includes(bayTile(p, n, 0, j)));
      if (!e || e.d !== 0 || (onPath.length && !onPath.includes(e.bay))) fail('door away from the path');
    } else if (!paths(0).length && (paths(1).length || paths(3).length)) {
      if (e && e.d !== 1 && e.d !== 3 && e.d !== 0) fail('door away from the path');
    } else if (!paths(0).length && role === 'wing' && e) fail('a door on a wing no path comes to');
    if ((p.party.some((x) => x) || p.joined.some((x) => x)) && p.roof.form !== 'kirizuma') fail('hipped end on a party wall or join');
    if (p.roof.form === 'irimoya') {
      const ax = (p.roof.ridgeX ? p.hw : p.hd) + p.roof.eave, az = (p.roof.ridgeX ? p.hd : p.hw) + p.roof.eave;
      if (ax - Math.min(az, p.roof.hip * az) < 0.3) fail('hip-and-gable closed to a pyramid');
    }
    // a long shallow house is a row of homes
    if (p.nagaya) {
      rows++;
      if (p.levels[0].sides[0].filter((b) => isDoor(b.hole)).length < 2) fail('a row house of one door');
    }
    // the things about the house: a few, never against a door or window (lanterns and blinds belong by them), never
    // on a party wall or against a neighbour, and none twice
    if (p.props.reduce((n, q) => n + propCost(q), 0) > p.decoration.budget + 1e-6) fail('over decoration budget');
    if (new Set(p.props.map((q) => q.kind)).size !== p.props.length && !p.props.every((q) => q.kind === 'sudare' || p.props.filter((o) => o.kind === q.kind).length === 1)) fail('a prop twice');
    for (const q of p.props) {
      props[q.kind] = (props[q.kind] ?? 0) + 1;
      if (p.party[q.d]) fail('prop on a party wall');
      const bays = p.levels[q.level].sides[q.d], len = q.d % 2 === 0 ? 2 * p.hw : 2 * p.hd, bw = len / bays.length;
      if (Math.abs(q.x) > len / 2 + 0.05 || (q.kind === 'chochin' && Math.abs(q.x - q.w) > len / 2 + 0.05)) fail('prop off its wall');
      if (['bench', 'pots', 'bicycle', 'firewood', 'barrel', 'inuyarai'].includes(q.kind)) bays.forEach((b, j) => {
        const x0 = -len / 2 + j * bw, x1 = x0 + bw;
        if (b.hole && Math.min(x1, q.x + q.w / 2) - Math.max(x0, q.x - q.w / 2) > 0.05) fail(`${q.kind} in front of an opening`);
      });
      if (q.kind === 'sudare' && !bays.some((b, j) => b.hole && Math.abs(-len / 2 + (j + 0.5) * bw + b.hole.dx - q.x) < 1e-6)) fail('blind with no window');
      const tier = p.levels[0].tier, roofY = tier ? tier.y - tier.slope * 0.4 : p.levels[0].plate;
      const room = [p.inset[0], p.inset[1], p.inset[2], p.inset[3]];
      const bounds = propBounds(q, p.levels[q.level], roofY);
      for (const a of bounds) {
        if (a.x0 < -len / 2 || a.x1 > len / 2 || a.z1 > room[q.d]) fail('ornament outside its lot');
        for (const other of p.props) if (other !== q && other.d === q.d && propBounds(other, p.levels[other.level], roofY).some((b) => propOverlap(a, b, 0))) fail('ornaments intersect');
        const ground = p.levels[0].sides[q.d], gbw = len / ground.length;
        ground.forEach((b, j) => {
          const x0 = -len / 2 + j * gbw, x1 = x0 + gbw;
          if (Math.min(x1, a.x1) - Math.max(x0, a.x0) < 1e-6) return;
          if (['house', 'building', 'rim'].includes(faces(q.d, j))) fail('ornament against a neighbour or edge');
          if (isGroundProp(q) && b.hole) fail('ground ornament obstructs an opening or step');
        });
        if (isGroundProp(q) && site?.under) {
          const n = q.d % 2 === 0 ? p.tw : p.td, offset = [p.cx, -p.cz, -p.cx, p.cz][q.d];
          for (let t = 0; t < n; t++) {
            const x0 = (t - n / 2) / p.scale - offset, x1 = x0 + 1 / p.scale;
            if (Math.min(x1, a.x1) - Math.max(x0, a.x0) < 1e-6) continue;
            const [i, j] = q.d === 0 ? [t, p.td - 1] : q.d === 1 ? [p.tw - 1, p.td - 1 - t] : q.d === 2 ? [p.tw - 1 - t, 0] : [0, t];
            if (site.under[j * p.tw + i] / p.scale > 0.08) fail('ground ornament over a drop');
          }
        }
      }
    }
    // a veranda looks out on water or a garden all along, with shoji behind it
    if (v) for (let j = v.from; j <= v.to; j++) {
      if (faces(v.d, j) !== 'water' && faces(v.d, j) !== 'garden') fail('veranda not facing water or garden');
      if (p.levels[0].sides[v.d][j].fill !== 'shoji' || p.levels[0].sides[v.d][j].hole) fail('veranda without shoji');
    }
    // a back looking out on water or garden all along (no party wall, no path behind) has a veranda
    // (unless the way in is there)
    if (site && !closed(2) && e?.d !== 2 && site.sides[2].tiles.every((e) => e === 'water' || e === 'garden') && p.levels[0].sides[2].length >= 3 && !v) fail('no veranda to the water or garden behind');
    // toward the island's edge the ground floor is closed: no door, and a barred window only where the wall has nothing else
    for (let d = 1; d < 4; d++) {
      const bays = p.levels[0].sides[d];
      bays.forEach((b, j) => {
        if (!b.hole || faces(d, j) !== 'rim') return;
        if (isDoor(b.hole)) fail('door to the edge');
        else if (b.hole.type !== 'renji' || bays.filter((c) => c.hole).length > 1) fail('open toward the edge');
      });
    }
    if (paths(2).length && !p.levels[0].sides[2].some((b, j) => isDoor(b.hole) && paths(2).includes(bayTile(p, p.levels[0].sides[2].length, 2, j)))) fail('no back door to the path behind');
    t.houses++;
    const reach = (d: number) => Math.max(p.roof.eave, p.levels.some((L) => L.tier?.sides.includes(d as 0)) ? Math.max(...p.levels.map((L) => (L.tier?.sides.includes(d as 0) ? L.tier.out : 0))) : 0);
    // each side: what reaches past the wall (the roof's end, short at a party wall; a pent roof) against the room to the lot's edge
    const verandaReach = (d: number) => (v && v.d === d ? Math.max(v.deep, v.skirt?.out ?? 0) : 0);
    // (a roof's ridge ends reach out by its verges, its long sides by its eaves: which sides those are follows the ridge)
    const ends = (d: number) => (p.roof.ridgeX ? d === 1 || d === 3 : d === 0 || d === 2);
    const roofReach = (d: number) => p.roof.form !== 'kirizuma' ? p.roof.eave
      : ends(d) ? p.roof.verges?.[p.roof.ridgeX ? (d === 3 ? 0 : 1) : (d === 0 ? 0 : 1)] ?? p.roof.eave
      : p.roof.eaves?.[p.roof.ridgeX ? (d === 0 ? 0 : 1) : (d === 1 ? 0 : 1)] ?? p.roof.eave;
    const room = [p.fd / 2 - (p.cz + p.hd), p.fw / 2 - (p.cx + p.hw), p.fd / 2 + (p.cz - p.hd), p.fw / 2 + (p.cx - p.hw)];
    for (let d = 0; d < 4; d++) {
      const tierReach = Math.max(0, ...p.levels.map((L) => (L.tier?.sides.includes(d as 0) ? L.tier.out : 0)));
      // (a wing builds on in under the part it joins)
      if (Math.max(roofReach(d), tierReach, verandaReach(d)) > room[d] + (p.party[d] ? 0 : p.joined[d] ? 0.27 : 0.1) + 1e-6) fail('spills out of its lot');
      if (v && v.d === d && v.deep > room[d] + 1e-6) fail('veranda deck out of its lot');
    }
    // every wall that looks out on something has an opening in it
    for (let d = 0; d < 4; d++) {
      const looks = !closed(d) && p.levels[0].sides[d].some((_, j) => faces(d, j) !== 'house' && faces(d, j) !== 'building');
      if (looks && !p.levels.some((L) => L.sides[d].some(isOpening))) fail('blank wall');
    }
    p.levels.forEach((L, i) => {
      // (a front that looks out on something, on this storey: over a lower part of the house from the storey above its top)
      const frontLooks = !closed(0) && L.sides[0].some((_, j) => faces(0, j) !== 'house' && faces(0, j) !== 'building');
      if (frontLooks && i === 0 && !L.sides[0].some(isOpening) && !L.sides[0].some((b) => b.fill === 'shoji' || b.fill === 'lattice')) fail('storey with a blank front');
      const top = i === p.levels.length - 1, eaveY = L.plate - p.roof.slope * p.roof.eave, below = p.levels[i - 1]?.tier;
      L.sides.forEach((bays, d) => {
        const bw = (d % 2 === 0 ? 2 * p.hw : 2 * p.hd) / bays.length;
        bays.forEach((b, j) => {
          if (!b.hole) return;
          t.shapes[b.hole.type] = (t.shapes[b.hole.type] ?? 0) + 1;
          if (isDoor(b.hole)) t.doors++; else t.windows++;
          if (closed(d)) fail(p.party[d] ? 'opening in a party wall' : "opening in a wing's join");
          else if (faces(d, j) === 'house' || faces(d, j) === 'building') {
            // over a lower part of the same house a window may look out again, from the storey above its top
            const wing = site?.sides[d].wing?.[bayTile(p, bays.length, d, j)] ?? 0;
            if (isDoor(b.hole) || !(faces(d, j) === 'house' && wing > 0 && i >= wing + 1)) fail(wing ? "opening under a lower part's roof" : 'opening against a neighbour');
          }
          if (Math.abs(b.hole.dx) + b.hole.w / 2 > bw / 2 + 1e-6 || b.hole.y1 > L.head + 1e-6 || b.hole.y1 - b.hole.y0 < 0.15 || (i > 0 && b.hole.y0 < L.floor)) fail('opening outside its bay');
          if (top && b.hole.y1 > eaveY + 1e-6) fail('eave over an opening');
          if (L.tier?.sides.includes(d as 0) && b.hole.y1 > L.tier.y - L.tier.slope * L.tier.out - 0.02) fail('pent roof over an opening');
          if (below?.sides.includes(d as 0) && b.hole.y0 < below.y + 0.05) fail('window under the pent roof below');
          if (i === 0 && p.sidePent?.d === d && j >= p.sidePent.from && j <= p.sidePent.to && b.hole.y1 > p.sidePent.y - p.sidePent.slope * p.sidePent.out - 0.02) fail('side pent roof over an opening');
          const next = bays[j + 1]?.hole;
          if (next && !isDoor(b.hole) && !isDoor(next)) fail('windows side by side');
        });
      });
    });
  }
  console.log(`row houses ${rows} of the townhouses`);
  // the handles resize a house without turning it into another: the same seed keeps its colours, roof and entrance
  // at every storey count and frontage
  const same = (q: ReturnType<typeof planTown>) => [q.timber, q.board, q.plaster, q.roofTone, q.lattice, q.noren, q.doorEnd, q.roof.slope.toFixed(4), q.roof.eave.toFixed(4)].join('|');
  for (let s = 0; s < 1000; s++) {
    const original = planTown(makeRng(s), 2, 3), ref = same(original), forms = new Set<string>();
    const identities = new Map<string, string>();
    for (let st = STOREYS[0]; st <= STOREYS[1]; st++) for (let tw = FRONTAGE[0]; tw <= FRONTAGE[1]; tw++) {
      const q = planTown(makeRng(s), st, tw);
      if (q.decoration.theme !== original.decoration.theme || q.decoration.density !== original.decoration.density) t.broken['household changes when resized'] = (t.broken['household changes when resized'] ?? 0) + 1;
      for (const prop of q.props) {
        const identity = `${prop.seed}:${prop.tone ?? ''}`, previous = identities.get(prop.kind);
        if (previous && previous !== identity) t.broken['ornament appearance changes when resized'] = (t.broken['ornament appearance changes when resized'] ?? 0) + 1;
        identities.set(prop.kind, identity);
      }
      if (same(q) !== ref) {
        t.broken['changes when resized'] = (t.broken['changes when resized'] ?? 0) + 1;
        if (examples.length < 8) examples.push(`townhouse changes when resized: seed ${s} at ${st} storeys, ${tw} wide`);
      }
      // (a narrow house can't hip: it has no room for the gable, and takes a gable roof)
      if (st > 1 && tw >= 3) forms.add(q.roof.form);
    }
    if (forms.size > 1) t.broken['roof form changes when resized'] = (t.broken['roof form changes when resized'] ?? 0) + 1;
  }
}

// ---------- merged houses: their blocks cut into parts ----------
{
  const broken: Record<string, number> = {};
  const fail = (rule: string) => { broken[rule] = (broken[rule] ?? 0) + 1; };
  let shapes = 0, parts = 0;
  for (let s = 0; s < 20000; s++) {
    const rng = makeRng(s * 31 + 7), n = 2 + Math.floor(rng() * 3), bs: Block[] = [];
    const size = () => 2 + Math.floor(rng() * 5);
    bs.push({ i: 0, j: 0, w: size(), d: size(), h: 1 + Math.floor(rng() * 3) });
    // each next block put down over one already there (a house joins only what it lands on)
    while (bs.length < n) {
      const o = bs[Math.floor(rng() * bs.length)], w = size(), d = size();
      bs.push({ i: o.i - w + 1 + Math.floor(rng() * (o.w + w - 1)), j: o.j - d + 1 + Math.floor(rng() * (o.d + d - 1)), w, d, h: 1 + Math.floor(rng() * 3) });
    }
    shapes++;
    if (!connected(bs)) fail('blocks put down over each other come apart');
    const g = grid(normalize(bs)), cut = partition(bs), seen = new Int8Array(g.W * g.D);
    parts += cut.length;
    for (const q of cut) for (let j = q.j; j < q.j + q.d; j++) for (let i = q.i; i < q.i + q.w; i++) {
      if (seen[j * g.W + i]++) fail('parts overlap');
    }
    if (g.h.some((v, k) => v > 0 && !seen[k])) fail('a tile left out of the parts');
    if (cut[0].h !== Math.max(...cut.map((q) => q.h))) fail('the main part not the tallest');
    if (cut.some((q) => !q.court && (q.h < 1 || q.h > 3))) fail('a part with no storeys');
  }
  // a large house of one rectangle: its rooms round a court, which is wide enough to see into (three tiles across, two deep)
  for (let w = 2; w <= 6; w++) for (let d = 2; d <= 6; d++) {
    const cut = partition([{ i: 0, j: 0, w, d, h: 2 }]), court = cut.find((q) => q.court);
    if ((w >= 5 && d >= 5) !== !!court) fail(court ? 'a court in a small house' : 'no court in a large house');
    if (court && (court.w < 3 || court.d < 2)) fail('a court too small to see into');
    if (court && cut[0].j + cut[0].d !== d) fail('the main range not along the street');
    if (court && cut.some((q) => !q.court && q !== cut[0] && q.h !== 1)) fail('rooms round the court above one storey');
  }
  console.log(`merged     ${shapes} shapes · ${(parts / shapes).toFixed(2)} parts each`);
  for (const [rule, k] of Object.entries(broken)) { console.log(`           ✗ ${rule}: ${k}`); examples.push(`merged: ${rule}`); }
  if (Object.keys(broken).length) byKind.merged = { houses: 0, doors: 0, windows: 0, shapes: {}, broken };
}

const propTotal = byKind.townhouse.houses;
console.log('props per 100 townhouses: ' + Object.entries(props).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(100 * v / propTotal).toFixed(0)}`).join(', '));
let broken = 0;
for (const [kind, t] of Object.entries(byKind)) {
  const shapes = Object.entries(t.shapes).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${(v / t.houses).toFixed(2)}`).join(', ');
  console.log(`${kind.padEnd(10)} ${String(t.houses).padStart(5)} houses · ${(t.doors / t.houses).toFixed(2)} doors, ${(t.windows / t.houses).toFixed(2)} windows each · ${shapes}`);
  for (const [rule, n] of Object.entries(t.broken)) { console.log(`           ✗ ${rule}: ${n}`); broken += n; }
}
if (broken) { console.log(`\n${broken} broken rules, e.g.\n  ${examples.join('\n  ')}`); process.exit(1); }
console.log('\nAll house rules hold.');

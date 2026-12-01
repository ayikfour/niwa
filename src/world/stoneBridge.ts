import { hash3 } from '../render/shared';
import { BridgeKind, DECK_HALF, LANDING, STONE_THICKNESS, STONE_ARCH_RISE, STONE_ARCH_RING, bridgeKind, bridgeJunctions, bridgeLanding, deckBottom, deckCode, deckTop, bankMouths, landingCoords, landingApproachReach, armHeight, bridgeArmSections, joinedArm, joinedDeck, junctionBounds, linkBit, offsetTile, type BridgeTile, type DeckProfile } from './bridges';
import { stoneBridgeDetails, pickStoneBlock, type StoneDetails } from './stoneBridgeDetails';
import { DIRS, HALF, type World } from './world';
import { pathClearance } from './pathClearance';
import { archDrop, fitSpanArch, spanHasRoad } from './bridgeArch';

/** Bearing spacing and grade limits for garden slabs, in world/tile units. */
export const STONE_MAX_SPAN = 2, STONE_MAX_GRADE = 0.5;
const PIER_HALF = 0.18;
export interface StoneSlab {
  x: number; z: number; direction: number; length: number; width: number;
  /** Walking height at the centre and change from the negative to positive local end. */
  top: number; rise: number; seed: number; tiles: BridgeTile[]; landing: boolean; square?: boolean;
  /** Coplanar junction pieces meet without an inset bevel on their top surface. */
  seamless?: boolean;
}
export interface StonePier { x: number; z: number; direction: number; length: number; width: number; base: number; top: number; wet: boolean; footing: number; water?: number }
export interface StoneArch {
  x: number; z: number; direction: number; length: number; width: number;
  /** Upper masonry plane at the crown, grade along the span, and opening rise. */
  top: number; grade: number; opening: number; seed: number;
  ring?: number; steps?: number; stones?: number; fullSpan?: boolean;
  /** Optional graded roof above the arch, relative to its centre. */
  roof?: [number, number][];
}
export interface StoneLayout extends StoneDetails { slabs: StoneSlab[]; piers: StonePier[]; abutments: StonePier[]; arches: StoneArch[]; problem: string | null }
type PathAt = (x: number, z: number, radius: number) => boolean;

/** Shared layout: complete masonry bearings, or one full-span arch above a lower road. */
export function stoneBridgeLayout(W: World, profiles: ReadonlyMap<number, DeckProfile>, pathAt: PathAt = pathClearance(W)): StoneLayout {
  const slabs: StoneSlab[] = [], piers: StonePier[] = [], abutments: StonePier[] = [], arches: StoneArch[] = [], visited = new Set<number>();
  const nodes = bridgeJunctions(W);
  let problem: string | null = null;
  const fail = (why: string) => { problem ??= why; };
  const isStone = (tile: BridgeTile) => !!deckCode(W, ...tile) && bridgeKind(W, ...tile) === BridgeKind.Stone;
  const inRun = (tile: BridgeTile, code: number) => isStone(tile) && !nodes.has(W.idx(...tile)) && deckCode(W, ...tile) === code;
  const add = (x: number, z: number, direction: number, length: number, width: number, a: number, b: number, tiles: BridgeTile[], landing = false, continuous = false) => {
    if (length <= 0) return;
    const seed = hash3(tiles[0][0], tiles[0][1], Math.round((x + z) * 32), 1701);
    // Bearing stations split the substructure, not the walking surface.
    slabs.push({ x, z, direction, length, width, top: deckTop((a + b) / 2), rise: b - a, seed, tiles, landing, square: continuous || length < 0.2 });
    if (Math.abs(b - a) / length > STONE_MAX_GRADE + 1e-5) fail('stone slabs need gentler banks; lower the high bank or lengthen the crossing');
  };
  // A probe has no side effects: failed candidates never poison a later valid support layout.
  type Bearing = { pier?: StonePier; problem?: string };
  const probe = (x: number, z: number, direction: number, width: number, height: number, length = PIER_HALF * 2, bankFoot = false): Bearing => {
    let low = Infinity, high = -Infinity, wet = false, waterLevel = -Infinity;
    const [ax, az] = DIRS[direction], top = deckBottom(height, BridgeKind.Stone);
    // A building beside the bearing only meets its buried footing skirt, so only the masonry body
    // (inset from its outer face, which lies on the tile edge) has to stay off a building's tiles.
    const body = (u: number, v: number) => Math.abs(u) < length / 2 + 1e-6 && Math.abs(v) < width / 2 - 0.02;
    const sample = (u: number, v: number): string | undefined => {
      const px = x + ax * u + az * v, pz = z + az * u + ax * v, [tx, tz] = W.tileAt(px, pz);
      if (!W.hasLand(tx, tz) || !W.onDrawnLand(px, pz)) return 'stone piers need solid ground or a riverbed; use wood across empty sky';
      const water = W.waterAt(px, pz), inWater = Number.isFinite(water) && W.wetAt(px, pz) > 0.3;
      const ground = inWater ? W.heightAt(px, pz) : W.groundAt(px, pz);
      // A bank approach shares its buried seat. A lower path beneath a bank-side
      // platform still needs an opening, so it cannot share a solid masonry pier.
      const lowerPath = deckCode(W, tx, tz) && top - ground >= 0.45;
      const buriedApproach = ground >= top - 0.06 && bankMouths(W, tx, tz).some(mouth => {
        const profile = profiles.get(W.idx(tx - mouth.dx, tz - mouth.dz));
        const d = DIRS.findIndex(([dx, dz]) => dx === mouth.dx && dz === mouth.dz);
        return !!profile && Math.abs(top - deckBottom(profile.faces[d], BridgeKind.Stone)) < 0.03;
      });
      if ((W.pinned[W.idx(tx, tz)] && body(u, v)) || W.hasFence(tx, tz) || ((!bankFoot || lowerPath) && !buriedApproach && pathAt(px, pz, 0.08)))
        return 'a required stone pier would block a path, fence or building';
      if (inWater && !bankFoot) {
        const surfaceAt = (x: number, z: number) => { const y = W.waterAt(x, z); return Number.isFinite(y) ? y : water; };
        const fall = Math.abs(surfaceAt(px + 0.2, pz) - surfaceAt(px - 0.2, pz)) + Math.abs(surfaceAt(px, pz + 0.2) - surfaceAt(px, pz - 0.2));
        if (!(fall < 0.25)) return 'a required stone pier sits on a waterfall; move the crossing';
      }
      wet ||= inWater;
      if (inWater) waterLevel = Math.max(waterLevel, water);
      low = Math.min(low, ground); high = Math.max(high, ground);
    };
    for (const u of [-length / 2, 0, length / 2]) for (const v of [-width / 2, 0, width / 2]) {
      const problem = sample(u, v); if (problem) return { problem };
    }
    const footing = 0.08 + Math.min(0.28, Math.max(0, top - high - 1) * 0.07);
    // Cover the whole expanded foot, including a path or missing ground between its corners.
    const nu = Math.ceil((length + footing) / 0.12), nv = Math.ceil((width + footing) / 0.12);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const problem = sample((i / nu - 0.5) * (length + footing), (j / nv - 0.5) * (width + footing));
      if (problem) return { problem };
    }
    return top <= low + 0.025 && !bankFoot ? {} : { pier: { x, z, direction, length, width, base: Math.min(low - 0.08,top - 0.12), top, wet, footing, water: wet ? waterLevel : undefined } };
  };
  const pier = (x: number, z: number, direction: number, width: number, height: number, length = PIER_HALF * 2, bank = false, bankFoot = bank) => {
    const bearing = probe(x, z, direction, width, height, length, bankFoot);
    if (bearing.problem) fail(bearing.problem);
    else if (bearing.pier) (bank ? abutments : piers).push(bearing.pier);
  };

  const addLanding = (x: number, z: number, direction: number, width: number, height: number, tiles: BridgeTile[], bearing?: Bearing) => {
    const [dx, dz] = DIRS[direction], axis = direction & ~1;
    add(x + dx * LANDING / 2, z + dz * LANDING / 2, axis, LANDING, width, height, height, tiles, true);
    // The same seat rule serves a straight end, bend or junction, extending into the dry bank.
    const into = (LANDING - PIER_HALF) / 2;
    if (bearing) { if (bearing.pier) abutments.push(bearing.pier); }
    else pier(x + dx * into, z + dz * into, axis, width + 0.12, height, LANDING + PIER_HALF, true);
  };

  for (const [index, deck] of profiles) {
    if (!isStone(deck.tile)) continue;
    const { tile, center, faces } = deck, [tx, tz] = tile, code = deckCode(W, tx, tz);
    const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;
    if (nodes.has(index)) {
      const bounds = junctionBounds(W, profiles, deck), px = cx + (bounds[0] - bounds[1]) / 2, pz = cz + (bounds[2] - bounds[3]) / 2;
      if (!visited.has(index)) add(px, pz, 0, bounds[0] + bounds[1], bounds[2] + bounds[3], center, center, [tile], false, true);
      const meetsBank = DIRS.some((_, d) => bridgeLanding(W, tx, tz, d));
      pier(cx, cz, 0, DECK_HALF * 2 + 0.12, center, DECK_HALF * 2, false, meetsBank);
      DIRS.forEach(([dx, dz], d) => {
        if (!(code & linkBit(d))) return;
        const length = 0.5 - DECK_HALF, sign = dx + dz, across = d < 2 ? 2 : 0;
        const lo = joinedArm(W, profiles, deck, d, across ^ 1) ? 0.5 : DECK_HALF, hi = joinedArm(W, profiles, deck, d, across) ? 0.5 : DECK_HALF;
        add(cx + dx * (0.5 + DECK_HALF) / 2 + dz * sign * (hi - lo) / 2, cz + dz * (0.5 + DECK_HALF) / 2 + dx * sign * (hi - lo) / 2, d & ~1, length, hi + lo,
          sign > 0 ? center : faces[d], sign > 0 ? faces[d] : center, [tile]);
        if (bridgeLanding(W, tx, tz, d)) addLanding(cx + dx * 0.5, cz + dz * 0.5, d, DECK_HALF * 2, faces[d], [tile]);
      });
      continue;
    }
    if (visited.has(index)) continue;
    const d = code & 3 ? 0 : 2, across = d === 0 ? 2 : 0;
    const before = offsetTile(tile, d ^ 1);
    if (inRun(before, code)) continue;
    const run: DeckProfile[] = [];
    let next: DeckProfile | undefined = deck;
    while (next && inRun(next.tile, code)) {
      run.push(next); visited.add(W.idx(...next.tile));
      next = profiles.get(W.idx(...offsetTile(next.tile, d)));
    }
    // Merge only whole matching lanes; a partial overlap keeps its own edge and bearing line.
    const lanes: DeckProfile[][] = [run];
    while (lanes.at(-1)!.every(p => joinedDeck(W, profiles, p, across))) {
      const lane = lanes.at(-1)!.map(p => profiles.get(W.idx(...offsetTile(p.tile, across)))!);
      if (inRun(offsetTile(lane[0].tile, d ^ 1), code) || inRun(offsetTile(lane.at(-1)!.tile, d), code)) break;
      lanes.push(lane); lane.forEach(p => visited.add(W.idx(...p.tile)));
    }
    const [dx, dz] = DIRS[d], [sx, sz] = DIRS[across], L = run.length;
    const tiles = lanes.flat().map(p => p.tile), width = DECK_HALF * 2 + lanes.length - 1;
    const x = cx + sx * (lanes.length - 1) / 2, z = cz + sz * (lanes.length - 1) / 2;
    const at = (u: number) => [x + dx * u, z + dz * u] as const;
    const roadSpan = spanHasRoad(W, { x: x + dx * (L - 1) / 2, z: z + dz * (L - 1) / 2, direction: d, length: L, width }, pathAt);
    const height = (u: number) => {
      const i = Math.max(0, Math.min(L - 1, Math.floor(u + 0.5))), t = Math.max(0, Math.min(1, u - i + 0.5)), p = run[i];
      return t < 0.5 ? p.faces[d ^ 1] + (p.center - p.faces[d ^ 1]) * t * 2 :
        p.center + (p.faces[d] - p.center) * (t * 2 - 1);
    };
    const profileKnots = Array.from({ length: 2 * L - 1 }, (_, i) => i / 2);
    // A bank seat may shorten into its bank to keep its exposed front and foot clear
    // of a lower path. The landing/deck never extends farther across the cliff top.
    const ends = [[-0.5, run[0], d ^ 1], [L - 0.5, run.at(-1)!, d]] as const;
    const seats = ends.map(([u, end, side]) => {
      const bank = bridgeLanding(W, ...end.tile, side), sign = side === d ? 1 : -1;
      let problem: string | undefined;
      for (const retreat of bank ? [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35] : [0]) {
        const into = bank ? (LANDING - PIER_HALF + retreat) / 2 : 0;
        const [px, pz] = at(u + sign * into);
        const bearing = probe(px, pz, d, width + 0.12, height(u), bank ? LANDING + PIER_HALF - retreat : PIER_HALF * 2, bank);
        if (!bearing.problem) return { u: u + sign * retreat, bearing, bank };
        problem ??= bearing.problem;
      }
      return { u, bank, bearing: { problem } as Bearing };
    });
    if (seats.some(s => s.bearing.problem)) { for (const seat of seats) if (seat.bearing.problem) fail(seat.bearing.problem); continue; }
    const start = seats[0].u, finish = seats[1].u;
    const cache = new Map<number, Bearing>();
    const bearingAt = (u: number) => {
      const key = Math.round(u * 1e6);
      if (!cache.has(key)) { const [px, pz] = at(u); cache.set(key, probe(px, pz, d, width + 0.12, height(u))); }
      return cache.get(key)!;
    };
    const minSpan = 0.5, initialCount = Math.ceil((finish - start) / STONE_MAX_SPAN);
    // Preserve the original even layout on a clear site. Otherwise search all nearby
    // ground along this span; a fixed window around nominal stations misses valid gaps.
    let stations: number[] | undefined = roadSpan ? [start, finish] : undefined, bearingProblem: string | undefined;
    const even = Array.from({ length: initialCount + 1 }, (_, i) => start + (finish - start) * i / initialCount);
    if (!stations && even.slice(1, -1).every(u => !bearingAt(u).problem)) stations = even;
    if (!stations) {
      type Route = { u: number; stations: number[]; cost: number };
      const routes: Route[] = [{ u: start, stations: [start], cost: 0 }];
      const points = Array.from({ length: Math.max(0, Math.floor((finish - start - 2 * minSpan) / 0.05) + 1) }, (_, i) => start + minSpan + i * 0.05);
      for (const u of [...points, finish]) {
        const end = Math.abs(u - finish) < 1e-5;
        if (!end) {
          const bearing = bearingAt(u);
          if (bearing.problem) { bearingProblem ??= bearing.problem; continue; }
        }
        let best: Route | undefined, cost = Infinity;
        for (const previous of routes) {
          const gap = u - previous.u;
          if (gap < minSpan - 1e-5 || gap > STONE_MAX_SPAN + 1e-5) continue;
          // Fewer piers first, then balanced spans. Every state represents a fully
          // supported route; rejected probes cannot leave a partial bridge behind.
          const score = previous.cost + (end ? 0 : 1000) + gap * gap;
          if (score < cost) { cost = score; best = previous; }
        }
        if (!best) continue;
        const next = { u, stations: [...best.stations, u], cost };
        if (end) stations = next.stations;
        else routes.push(next);
      }
    }
    if (!stations) { fail(bearingProblem ?? 'stone piers need a clear footing within reach of each span'); continue; }
    for (const u of stations.slice(1, -1)) { const bearing = bearingAt(u); if (bearing.pier) piers.push(bearing.pier); }
    for (let k = 1; k < stations.length; k++) {
      const a = stations[k - 1], b = stations[k];
      const va = Math.max(-0.5, a), vb = Math.min(L - 0.5, b);
      const cuts = [va, ...profileKnots.filter(u => u > va + 1e-5 && u < vb - 1e-5 &&
        Math.abs((height(u) - height(u - 0.01)) - (height(u + 0.01) - height(u))) > 1e-6), vb];
      for (let j = 1; j < cuts.length; j++) {
        const from = cuts[j - 1], to = cuts[j], [px, pz] = at((from + to) / 2);
        add(px, pz, d, to - from, width, height(from), height(to), tiles, false, cuts.length > 2);
      }
      // Each opening springs from the inner faces of its two masonry bearings. Full-width
      // spandrels and soffits fill the space up to the deck instead of hanging a curved trim below it.
      const clear = b - a - PIER_HALF * 2;
      let opening = Math.min(STONE_ARCH_RISE, clear * 0.42);
      if (clear > 0.2) {
        const mid = (a + b) / 2, [px, pz] = at(mid), grade = (height(vb) - height(va)) / (vb - va);
        const top = deckBottom(height(mid), BridgeKind.Stone);
        const roof: [number, number][] = [-clear/2, ...profileKnots.map(u => u - mid)
            .filter(u => u > -clear/2 && u < clear/2), clear/2].map(u => [u, deckBottom(height(mid + u), BridgeKind.Stone)]);
        if (roadSpan) {
          const arch = fitSpanArch(W, { x: px, z: pz, direction: d, length: clear, width: width - 0.02, top, grade, roof,
            ring: Math.min(0.3, STONE_ARCH_RING + Math.max(0, clear - 2) * 0.02) }, pathAt);
          if (!arch) fail('the road needs more headroom beneath the full stone arch; raise the banks or move the crossing');
          else arches.push({ ...arch, roof, seed: hash3(tx, tz, 0, 1710), stones: Math.min(95, 2 * Math.ceil(clear * 2) + 1), fullSpan: true });
          continue;
        }
        // Curved spandrels follow the walking profile without demanding an extra pier at every grade knot.
        let required = 0;
        for (const [u,y] of roof) {
          const drop = 1-Math.sqrt(Math.max(0,1-(2*u/clear)**2));
          if(drop>1e-6) required=Math.max(required,(top+grade*u-y)/drop);
        }
        opening=Math.max(opening,required);
        let fits = opening <= STONE_ARCH_RISE + 1e-5;
        for (let sample = 0; sample <= 12; sample++) {
          const t = sample / 12, u = (t - 0.5) * clear, drop = 1 - Math.sqrt(Math.max(0, 1 - (2 * t - 1) ** 2));
          for (const v of [-width / 2, 0, width / 2]) {
            const [qx, qz] = at(mid + u), x = qx + sx * v, z = qz + sz * v;
            const water = W.waterAt(x, z), ground = Number.isFinite(water) && W.wetAt(x, z) > 0.3 ? W.heightAt(x, z) : W.groundAt(x, z);
            const room = top + grade * u - STONE_ARCH_RING - ground - 0.04;
            if (drop > 1e-4) opening = Math.min(opening, room / drop);
            else if (room < 0) fits = false;
          }
        }
        if (fits && opening >= Math.max(0.12,required)) arches.push({ x: px, z: pz, direction: d, length: clear, width: width - 0.02, top, grade, opening, roof, seed: hash3(tx, tz, k, 1710) });
      }
    }
    ends.forEach(([u, , side], i) => {
      const seat = seats[i];
      if (seat.bank) {
        const [px, pz] = at(u); addLanding(px, pz, side, width, height(u), tiles, seat.bearing);
      } else if (seat.bearing.pier) piers.push(seat.bearing.pier);
    });
  }

  // Partial parallel runs need the same continuous walking surface as complete merged spans.
  // Their structural slabs remain separate, so fill only the uncovered strip at their shared edge.
  const covers = (x: number, z: number) => slabs.some(s => {
    const [ax, az] = DIRS[s.direction], u = (x - s.x) * ax + (z - s.z) * az, v = (x - s.x) * az + (z - s.z) * ax;
    return Math.abs(u) <= s.length / 2 + 1e-5 && Math.abs(v) <= s.width / 2 + 1e-5;
  });
  for (const deck of profiles.values()) if (isStone(deck.tile)) for (let arm = 0; arm < 4; arm++) {
    if (!(deckCode(W, ...deck.tile) & linkBit(arm))) continue;
    const [ax, az] = DIRS[arm], across = arm < 2 ? 2 : 0;
    for (const section of bridgeArmSections(W, profiles, deck, arm)) for (const side of [across, across ^ 1]) {
      if (!(side === across ? section.hi : section.lo)) continue;
      const [sx, sz] = DIRS[side], mid = (section.from + section.to) / 2;
      const x = deck.tile[0] - HALF + 0.5 + ax * mid + sx * 0.5, z = deck.tile[1] - HALF + 0.5 + az * mid + sz * 0.5;
      const steps = Math.ceil((section.to-section.from)/0.04);
      if (Array.from({length:steps+1},(_,i)=>section.from+1e-5+(section.to-section.from-2e-5)*i/steps).every(u => [-0.035, 0.035].every(v =>
        covers(x + ax * (u - mid) + sx * v, z + az * (u - mid) + sz * v)))) continue;
      const height = (u: number) => u >= 0.5 ? deck.faces[arm] : armHeight(deck, arm, u);
      const sign = ax + az, a = height(section.from), b = height(section.to);
      // A strip beside a neighbouring bank pad shares that pad's buried seat.
      const neighbour = W.tileAt(x + sx * 0.02, z + sz * 0.02);
      const landing = section.from >= 0.5 || !deckCode(W, ...neighbour) && W.hasLand(...neighbour) && !W.isWater(...neighbour);
      add(x, z, arm & ~1, section.to - section.from, 0.28, sign > 0 ? a : b, sign > 0 ? b : a, [deck.tile], landing, true);
    }
  }

  const onBankSeat = (x: number, z: number, underside: number) => {
    const [tx, tz] = W.tileAt(x, z);
    return bankMouths(W, tx, tz).some(mouth => {
      const [u, v] = landingCoords(mouth, x, z), tile: BridgeTile = [tx - mouth.dx, tz - mouth.dz];
      const profile = profiles.get(W.idx(...tile)), d = DIRS.findIndex(([dx, dz]) => dx === mouth.dx && dz === mouth.dz);
      return !!profile && u >= -0.01 && u <= landingApproachReach(W, tile, d, v) + 0.01 && v >= -mouth.widths[0] - 0.14 && v <= mouth.widths[1] + 0.14 &&
        Math.abs(underside - deckBottom(profile.faces[d], BridgeKind.Stone)) < 0.03;
    });
  };
  const headroom = (x: number, z: number, underside: number) => {
    if (!pathAt(x, z, 0) || onBankSeat(x, z, underside)) return;
    const [tx, tz] = W.tileAt(x, z);
    // Bank approach paint can fray under the first stones; only an explicit lower
    // path needs walking clearance. Landing shelves themselves are at deck height.
    if (W.isPath(tx, tz) && W.hasLand(tx, tz) && !W.isWater(tx, tz) && underside - W.visibleSurface(tx, tz, x, z) < 0.45 - 1e-5)
      fail('the path needs more headroom below the stone masonry; raise the banks or move the crossing');
  };
  for (const arch of arches) {
    const [ax, az] = DIRS[arch.direction], nu = Math.ceil(arch.length / 0.1), nv = Math.ceil(arch.width / 0.1);
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const t = i / nu, u = (t - 0.5) * arch.length, v = (j / nv - 0.5) * arch.width;
      const drop = arch.opening * archDrop(t, arch.steps ?? 16);
      headroom(arch.x + ax * u + az * v, arch.z + az * u + ax * v, arch.top + arch.grade * u - (arch.ring ?? STONE_ARCH_RING) - drop);
    }
  }
  // Check the final underside, including edges, rather than the planner's approximate centreline.
  for (const slab of slabs) {
    const [dx, dz] = DIRS[slab.direction];
    const nu = Math.ceil(slab.length * 10), nv = Math.ceil(slab.width * 10);
    for (let k = 0; k <= nu; k++) for (let j = 0; j <= nv; j++) {
      const t = k / nu, u = (t - 0.5) * slab.length, v = (j / nv - 0.5) * 0.9 * slab.width;
      const x = slab.x + dx * u + dz * v, z = slab.z + dz * u + dx * v, bottom = slab.top + slab.rise * (t - 0.5) - STONE_THICKNESS;
      const [tx, tz] = W.tileAt(x, z), water = W.waterAt(x, z);
      if (!slab.landing) headroom(x, z, bottom);
      if (!slab.landing && !W.hasLand(tx, tz)) fail('stone slabs need a grounded crossing; use wood across empty sky');
      if (Number.isFinite(water) && W.wetAt(x, z) > 0.3 && bottom < water + 0.025) fail('stone slabs need more clearance above the water; raise the banks');
      if (!slab.landing && W.hasLand(tx, tz) && !W.isWater(tx, tz) && W.groundAt(x, z) > slab.top + slab.rise * (t - 0.5) - 0.04 && !onBankSeat(x, z, bottom))
        fail('the ground meets the stone slab; lower the ground beneath the crossing');
    }
  }
  return { slabs, piers, abutments, arches, problem, ...stoneBridgeDetails(W, profiles, slabs) };
}

/** The eight-sided footprint keeps shared ends square and chips only the outside corners. */
export function slabRing(slab: StoneSlab, inset = 0): [number, number][] {
  const l = slab.length / 2 - inset, w = slab.width / 2 - inset;
  if (slab.landing || slab.square) return [[-l, -w], [l, -w], [l, w], [-l, w]];
  const c = Math.min(l * 0.3, 0.035 + slab.seed * 0.02);
  return [[-l + c, -w], [l - c, -w], [l, -w + c], [l, w - c], [l - c, w], [-l + c, w], [-l, w - c], [-l, -w + c]];
}

/** Top-plane picking from the same bevelled polygon as the renderer; there are no phantom rails. */
export function pickStoneDeck(W: World, layout: StoneLayout, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
  let hit: { tile: BridgeTile; x: number; y: number; z: number; t: number } | null = null;
  for (const slab of layout.slabs) {
    const [ax, az] = DIRS[slab.direction], grade = slab.rise / slab.length;
    const denom = dy - grade * (dx * ax + dz * az);
    if (denom >= -1e-6) continue;
    const t = (slab.top + grade * ((ox - slab.x) * ax + (oz - slab.z) * az) - oy) / denom;
    if (t < 0 || hit && t >= hit.t) continue;
    const x = ox + dx * t, z = oz + dz * t, u = (x - slab.x) * ax + (z - slab.z) * az, v = (x - slab.x) * az + (z - slab.z) * ax;
    // Include the bevel footprint: joined beds must not leave an unpickable crack at a grade change.
    const ring = slabRing(slab);
    if (ring.some(([a, b], i) => { const [c, d] = ring[(i + 1) % ring.length]; return (c - a) * (v - b) - (d - b) * (u - a) < -1e-6; })) continue;
    const tile = W.tileAt(x, z), owner = slab.tiles.find(p => p[0] === tile[0] && p[1] === tile[1]) ?? slab.tiles.reduce((a, b) =>
      Math.hypot(a[0] - tile[0], a[1] - tile[1]) < Math.hypot(b[0] - tile[0], b[1] - tile[1]) ? a : b);
    hit = { tile: owner, x, y: oy + dy * t, z, t };
  }
  for (const block of layout.blocks) {
    const t = pickStoneBlock(block, ox, oy, oz, dx, dy, dz);
    if (t === null || hit && t >= hit.t) continue;
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t, tile = W.tileAt(x, z);
    const owner = block.tiles.find(p => p[0] === tile[0] && p[1] === tile[1]) ?? block.tiles.reduce((a, b) =>
      Math.hypot(a[0] - tile[0], a[1] - tile[1]) < Math.hypot(b[0] - tile[0], b[1] - tile[1]) ? a : b);
    hit = { tile: owner, x, y, z, t };
  }

  return hit;
}

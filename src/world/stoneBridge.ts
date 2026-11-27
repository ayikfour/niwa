import { hash3 } from '../render/shared';
import { BridgeKind, DECK_HALF, LANDING, STONE_THICKNESS, STONE_ARCH_RISE, STONE_ARCH_RING, bridgeKind, bridgeJunctions, bridgeLanding, deckBottom, deckCode, deckTop, bankMouths, landingCoords, armHeight, bridgeArmSections, joinedArm, joinedDeck, junctionBounds, linkBit, offsetTile, type BridgeTile, type DeckProfile } from './bridges';
import { stoneBridgeDetails, pickStoneBlock, type StoneDetails } from './stoneBridgeDetails';
import { DIRS, HALF, type World } from './world';
import { pathClearance } from './pathClearance';
import { archDrop, fitSpanArch, spanHasRoad } from './bridgeArch';
import { junctionPlatforms } from './bridgeJunctions';

/** Bearing spacing and grade limits for garden slabs, in world/tile units. */
export const STONE_MAX_SPAN = 2, STONE_MAX_GRADE = 0.5;
const JOINT = 0.024, PIER_HALF = 0.18;
export interface StoneSlab {
  x: number; z: number; direction: number; length: number; width: number;
  /** Walking height at the centre and change from the negative to positive local end. */
  top: number; rise: number; seed: number; tiles: BridgeTile[]; landing: boolean; square?: boolean;
}
export interface StonePier { x: number; z: number; direction: number; length: number; width: number; base: number; top: number; wet: boolean; footing: number; junction?: boolean; water?: number }
export interface StoneCorbel { x: number; z: number; length: number; width: number; base: number; top: number }
export interface StoneArch {
  x: number; z: number; direction: number; length: number; width: number;
  /** Upper masonry plane at the crown, grade along the span, and opening rise. */
  top: number; grade: number; opening: number; seed: number;
  ring?: number; steps?: number; stones?: number; fullSpan?: boolean;
  /** Optional graded roof above a single underpass arch, relative to its centre. */
  roof?: [number, number][];
}
export interface StoneLayout extends StoneDetails { slabs: StoneSlab[]; piers: StonePier[]; abutments: StonePier[]; arches: StoneArch[]; corbels: StoneCorbel[]; problem: string | null }
type PathAt = (x: number, z: number, radius: number) => boolean;

/** Shared layout: complete masonry bearings, or one full-span arch above a lower road. */
export function stoneBridgeLayout(W: World, profiles: ReadonlyMap<number, DeckProfile>, pathAt: PathAt = pathClearance(W)): StoneLayout {
  const slabs: StoneSlab[] = [], piers: StonePier[] = [], abutments: StonePier[] = [], arches: StoneArch[] = [], visited = new Set<number>();
  const nodes = bridgeJunctions(W);
  const corbels: StoneCorbel[] = [];
  let problem: string | null = null;
  const fail = (why: string) => { problem ??= why; };
  const isStone = (tile: BridgeTile) => !!deckCode(W, ...tile) && bridgeKind(W, ...tile) === BridgeKind.Stone;
  const inRun = (tile: BridgeTile, code: number) => isStone(tile) && !nodes.has(W.idx(...tile)) && deckCode(W, ...tile) === code;
  const add = (x: number, z: number, direction: number, length: number, width: number, a: number, b: number, tiles: BridgeTile[], landing = false, continuous = false) => {
    if (length <= 0) return;
    const seed = hash3(tiles[0][0], tiles[0][1], Math.round((x + z) * 32), 1701);
    // Bank ends and short junction connectors stay continuous. Only structural joints get a gap.
    const gap = landing || continuous || length < 0.2 ? 0 : JOINT;
    slabs.push({ x, z, direction, length: length - gap, width, top: deckTop((a + b) / 2), rise: (b - a) * (length - gap) / length, seed, tiles, landing, square: continuous || length < 0.2 });
    if (Math.abs(b - a) / length > STONE_MAX_GRADE + 1e-5) fail('stone slabs need gentler banks; lower the high bank or lengthen the crossing');
  };
  // A probe has no side effects: failed candidates never poison a later valid support layout.
  type Bearing = { pier?: StonePier; problem?: string };
  const probe = (x: number, z: number, direction: number, width: number, height: number, length = PIER_HALF * 2, bankFoot = false): Bearing => {
    let low = Infinity, high = -Infinity, wet = false, waterLevel = -Infinity;
    const [ax, az] = DIRS[direction], top = deckBottom(height, BridgeKind.Stone);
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
      if (W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz) || ((!bankFoot || lowerPath) && !buriedApproach && pathAt(px, pz, 0.08)))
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
    return top <= low + 0.025 ? {} : { pier: { x, z, direction, length, width, base: low - 0.08, top, wet, footing, water: wet ? waterLevel : undefined } };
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

  for (const group of junctionPlatforms(W, profiles)) {
    if (!isStone(group.tiles[0].tile)) continue;
    if (group.tiles.some(p => W.isPath(...p.tile))) fail('a required stone junction pier would block a path; cross beneath a straight span');
    const top = deckBottom(group.height, BridgeKind.Stone), majorX = group.width >= group.depth;
    const count = Math.max(1, Math.ceil(Math.max(group.width, group.depth) / 2.5));
    const capHeight = Math.min(0.42, 0.18 + Math.max(0, Math.max(group.width, group.depth) - 0.88) * 0.12);
    const core = Math.min(0.82, 0.50 + Math.max(0, Math.max(group.width, group.depth) - 0.88) * 0.12);
    const cells = group.tiles.map(p => {
      const x = p.tile[0]-HALF+0.5, z = p.tile[1]-HALF+0.5;
      const ext = DIRS.map((_,d) => group.ids.has(W.idx(...offsetTile(p.tile,d))) ? 0.5 :
        group.ports.some(q => q.deck === p && q.direction === d && deckCode(W,...offsetTile(p.tile,d))) ? 0.5+PIER_HALF : DECK_HALF);
      return { x0:x-ext[1],x1:x+ext[0],z0:z-ext[3],z1:z+ext[2] };
    });
    const bounds = { x0:Math.min(...cells.map(c=>c.x0)),x1:Math.max(...cells.map(c=>c.x1)),z0:Math.min(...cells.map(c=>c.z0)),z1:Math.max(...cells.map(c=>c.z1)) };
    for (let i=0;i<count;i++) {
      const x0=majorX?bounds.x0+(bounds.x1-bounds.x0)*i/count:bounds.x0, x1=majorX?bounds.x0+(bounds.x1-bounds.x0)*(i+1)/count:bounds.x1;
      const z0=majorX?bounds.z0:bounds.z0+(bounds.z1-bounds.z0)*i/count, z1=majorX?bounds.z1:bounds.z0+(bounds.z1-bounds.z0)*(i+1)/count;
      let x=(x0+x1)/2,z=(z0+z1)/2;
      if (!group.rectangular) {
        const cell = cells.reduce((a,b) => Math.hypot((a.x0+a.x1)/2-x,(a.z0+a.z1)/2-z) < Math.hypot((b.x0+b.x1)/2-x,(b.z0+b.z1)/2-z) ? a : b);
        x=(cell.x0+cell.x1)/2; z=(cell.z0+cell.z1)/2;
      }
      const bearing=probe(x,z,0,core,group.height-capHeight,core);
      if (bearing.problem) fail(bearing.problem);
      else if (bearing.pier) piers.push({...bearing.pier,junction:true});
      const layers=4;
      for(let k=0;k<layers;k++) {
        const f=k/(layers-1),a=x0+(x-core/2-x0)*f,b=x1+(x+core/2-x1)*f,c=z0+(z-core/2-z0)*f,d=z1+(z+core/2-z1)*f;
        for(const cell of cells) {
          const loX=Math.max(a,cell.x0),hiX=Math.min(b,cell.x1),loZ=Math.max(c,cell.z0),hiZ=Math.min(d,cell.z1);
          if(hiX-loX<0.01||hiZ-loZ<0.01)continue;
          corbels.push({x:(loX+hiX)/2,z:(loZ+hiZ)/2,length:hiX-loX,width:hiZ-loZ,base:top-capHeight*(k+1)/layers,top:top-capHeight*k/layers});
        }
      }
    }
  }

  for (const [index, deck] of profiles) {
    if (!isStone(deck.tile)) continue;
    const { tile, center, faces } = deck, [tx, tz] = tile, code = deckCode(W, tx, tz);
    const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;
    if (nodes.has(index)) {
      const bounds = junctionBounds(W, profiles, deck), px = cx + (bounds[0] - bounds[1]) / 2, pz = cz + (bounds[2] - bounds[3]) / 2;
      if (!visited.has(index)) add(px, pz, 0, bounds[0] + bounds[1], bounds[2] + bounds[3], center, center, [tile], false, true);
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
      return p.faces[d ^ 1] + (p.faces[d] - p.faces[d ^ 1]) * t;
    };
    // A bank seat may shorten into its bank to keep its exposed front and foot clear
    // of a lower path. The landing/deck never extends farther across the cliff top.
    const ends = [[-0.5, run[0], d ^ 1], [L - 0.5, run.at(-1)!, d]] as const;
    const seats = ends.map(([u, end, side]) => {
      const bank = bridgeLanding(W, ...end.tile, side), sign = side === d ? 1 : -1;
      let problem: string | undefined;
      for (const retreat of bank ? [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35] : [0]) {
        const into = bank ? (LANDING - PIER_HALF + retreat) / 2 : 0;
        const [px, pz] = at(u + sign * into);
        const shared = !bank && nodes.has(W.idx(...offsetTile(end.tile,side)));
        const bearing: Bearing = shared ? {} : probe(px, pz, d, width + 0.12, height(u), bank ? LANDING + PIER_HALF - retreat : PIER_HALF * 2, bank);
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
    if (!roadSpan) {
      // A staggered bank creates a genuine grade break. Give it a bearing rather than
      // letting a straight arch chord protrude through the two adjacent slab planes.
      const breaks = Array.from({length: L - 1}, (_, i) => i + 0.5).filter(u =>
        Math.abs((height(u) - height(u - 0.01)) - (height(u + 0.01) - height(u))) > 1e-6);
      for (const u of breaks) if (!stations.some(v => Math.abs(v - u) < 1e-5)) {
        const bearing = bearingAt(u);
        if (bearing.problem) fail(bearing.problem); else stations.push(u);
      }
      stations.sort((a, b) => a - b);
    }
    for (const u of stations.slice(1, -1)) { const bearing = bearingAt(u); if (bearing.pier) piers.push(bearing.pier); }
    for (let k = 1; k < stations.length; k++) {
      const a = stations[k - 1], b = stations[k];
      const va = Math.max(-0.5, a), vb = Math.min(L - 0.5, b);
      const cuts = [va, ...Array.from({length: L - 1}, (_, i) => i + 0.5).filter(u => u > va + 1e-5 && u < vb - 1e-5 &&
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
        let top = deckBottom(height(va) + grade * (mid - va), BridgeKind.Stone);
        if (roadSpan) {
          const roof: [number, number][] = [-clear/2, ...Array.from({length: L - 1}, (_, i) => i + 0.5 - mid)
            .filter(u => u > -clear/2 && u < clear/2), clear/2].map(u => [u, deckBottom(height(mid + u), BridgeKind.Stone)]);
          // Keep the curved ring below every slab plane; the spandrel roof follows actual bank anchors.
          top += Math.min(0, ...roof.map(([u, y]) => y - top - grade * u));
          const arch = fitSpanArch(W, { x: px, z: pz, direction: d, length: clear, width: width - 0.02, top, grade,
            ring: Math.min(0.3, STONE_ARCH_RING + Math.max(0, clear - 2) * 0.02) }, pathAt);
          if (!arch) fail('the road needs more headroom beneath the full stone arch; raise the banks or move the crossing');
          else arches.push({ ...arch, roof, seed: hash3(tx, tz, 0, 1710), stones: Math.min(95, 2 * Math.ceil(clear * 2) + 1), fullSpan: true });
          continue;
        }
        let fits = true;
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
        if (fits && opening >= 0.12) arches.push({ x: px, z: pz, direction: d, length: clear, width: width - 0.02, top, grade, opening, seed: hash3(tx, tz, k, 1710) });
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
      if ([-0.035, 0.035].every(v => covers(x + sx * v, z + sz * v))) continue;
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
      return !!profile && u >= -0.01 && u <= LANDING + 0.01 && v >= -mouth.widths[0] - 0.14 && v <= mouth.widths[1] + 0.14 &&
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
  for(const c of corbels) for(let i=0;i<=Math.ceil(c.length/0.1);i++) for(let j=0;j<=Math.ceil(c.width/0.1);j++)
    headroom(c.x+(i/Math.ceil(c.length/0.1)-0.5)*c.length,c.z+(j/Math.ceil(c.width/0.1)-0.5)*c.width,c.base);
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
      if (!slab.landing && W.hasLand(tx, tz) && !W.isWater(tx, tz) && W.groundAt(x, z) > bottom + 0.04 && !onBankSeat(x, z, bottom))
        fail('the ground meets the stone slab; lower the ground beneath the crossing');
    }
  }
  return { slabs, piers, abutments, arches, corbels, problem, ...stoneBridgeDetails(W, profiles, slabs) };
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
    const ring = slabRing(slab, Math.min(0.018, slab.length * 0.15));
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

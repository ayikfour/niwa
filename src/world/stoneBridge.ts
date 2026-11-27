import { hash3 } from '../render/shared';
import { BridgeKind, DECK_HALF, LANDING, STONE_THICKNESS, STONE_ARCH_RISE, STONE_ARCH_RING, bridgeKind, bridgeLanding, bridgeUnderpass, deckBottom, deckCode, deckTop, joinedDeck, linkBit, offsetTile, straightDeck, type BridgeTile, type DeckProfile } from './bridges';
import { stoneBridgeDetails, pickStoneBlock, type StoneDetails } from './stoneBridgeDetails';
import { DIRS, HALF, type World } from './world';

/** Bearing spacing and grade limits for garden slabs, in world/tile units. */
export const STONE_MAX_SPAN = 2, STONE_MAX_GRADE = 0.5;
const JOINT = 0.024, PIER_HALF = 0.18;
export interface StoneSlab {
  x: number; z: number; direction: number; length: number; width: number;
  /** Walking height at the centre and change from the negative to positive local end. */
  top: number; rise: number; seed: number; tiles: BridgeTile[]; landing: boolean;
}
export interface StonePier { x: number; z: number; direction: number; length: number; width: number; base: number; top: number; wet: boolean; footing: number }
export interface StoneArch {
  x: number; z: number; direction: number; length: number; width: number;
  /** Upper masonry plane at the crown, grade along the span, and opening rise. */
  top: number; grade: number; opening: number; seed: number;
}
export interface StoneLayout extends StoneDetails { slabs: StoneSlab[]; piers: StonePier[]; abutments: StonePier[]; arches: StoneArch[]; problem: string | null }
type PathAt = (x: number, z: number, radius: number) => boolean;

/** One deterministic layout shared by validation, drawing, previews and picking. Piers are required. */
export function stoneBridgeLayout(W: World, profiles: ReadonlyMap<number, DeckProfile>, pathAt: PathAt = (x, z) => {
  const [tx, tz] = W.tileAt(x, z); return W.isPath(tx, tz);
}): StoneLayout {
  const slabs: StoneSlab[] = [], piers: StonePier[] = [], abutments: StonePier[] = [], arches: StoneArch[] = [], visited = new Set<number>();
  let problem: string | null = null;
  const fail = (why: string) => { problem ??= why; };
  const isStone = (tile: BridgeTile) => !!deckCode(W, ...tile) && bridgeKind(W, ...tile) === BridgeKind.Stone;
  const add = (x: number, z: number, direction: number, length: number, width: number, a: number, b: number, tiles: BridgeTile[], landing = false) => {
    if (length <= 0) return;
    const seed = hash3(tiles[0][0], tiles[0][1], Math.round((x + z) * 32), 1701);
    // Ends on a bank stay on the exact ground sample. Only structural joints get a gap.
    const gap = landing ? 0 : JOINT;
    slabs.push({ x, z, direction, length: length - gap, width, top: deckTop((a + b) / 2), rise: (b - a) * (length - gap) / length, seed, tiles, landing });
    if (Math.abs(b - a) / length > STONE_MAX_GRADE + 1e-5) fail('stone slabs need gentler banks; lower the high bank or lengthen the crossing');
  };
  const pier = (x: number, z: number, direction: number, width: number, height: number, length = PIER_HALF * 2, bank = false, bankFoot = bank) => {
    let low = Infinity, high = -Infinity, wet = false;
    const [ax, az] = DIRS[direction];
    for (const u of [-length / 2, 0, length / 2]) for (const v of [-width / 2, 0, width / 2]) {
      const px = x + ax * u + az * v, pz = z + az * u + ax * v, [tx, tz] = W.tileAt(px, pz);
      if (!W.hasLand(tx, tz) || !W.onDrawnLand(px, pz)) { fail('stone piers need solid ground or a riverbed; use wood across empty sky'); return; }
      if (W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz) || (!bankFoot && pathAt(px, pz, 0.08))) { fail('a required stone pier would block a path, fence or building'); return; }
      const water = W.waterAt(px, pz), inWater = Number.isFinite(water) && W.wetAt(px, pz) > 0.3;
      if (inWater && !bankFoot) {
        // Missing water across the shore is dry land, not an infinite waterfall gradient.
        const surfaceAt = (x: number, z: number) => { const y = W.waterAt(x, z); return Number.isFinite(y) ? y : water; };
        const fall = Math.abs(surfaceAt(px + 0.2, pz) - surfaceAt(px - 0.2, pz)) + Math.abs(surfaceAt(px, pz + 0.2) - surfaceAt(px, pz - 0.2));
        if (!(fall < 0.25)) { fail('a required stone pier sits on a waterfall; move the crossing'); return; }
      }
      wet ||= inWater;
      const ground = inWater ? W.heightAt(px, pz) : W.groundAt(px, pz);
      low = Math.min(low, ground); high = Math.max(high, ground);
    }
    const top = deckBottom(height, BridgeKind.Stone);
    // A masonry foundation seats into the hillside down to its lowest sampled bearing.
    // Height and a stepped bank are not placement failures: tall piers get a broader buried foot.
    const footing = 0.08 + Math.min(0.28, Math.max(0, top - high - 1) * 0.07);
    // Probe the expanded footing too: every exposed bottom corner reaches the bed, including
    // stepped valley floors. A tall pier must not silently grow into a path or off the island.
    for (const u of [-(length + footing)/2,0,(length + footing)/2]) for (const v of [-(width + footing)/2,0,(width + footing)/2]) {
      const px=x+ax*u+az*v,pz=z+az*u+ax*v,[tx,tz]=W.tileAt(px,pz);
      if (!W.hasLand(tx,tz)||!W.onDrawnLand(px,pz)) { fail('a stone foundation needs ground or a riverbed beneath its full width');return; }
      if (W.pinned[W.idx(tx,tz)]||W.hasFence(tx,tz)||(!bankFoot&&pathAt(px,pz,0.08))) { fail('a stone foundation would block a path, fence or building');return; }
      const surface=W.waterAt(px,pz),inWater=Number.isFinite(surface)&&W.wetAt(px,pz)>0.3;
      low=Math.min(low,inWater?W.heightAt(px,pz):W.groundAt(px,pz));wet ||= inWater;
    }
    // A bank already touching the underside is a bearing itself.
    if (top <= low + 0.025) return;
    (bank ? abutments : piers).push({ x, z, direction, length, width, base: low - 0.08, top, wet, footing });
  };

  const addLanding = (x: number, z: number, direction: number, width: number, height: number, tiles: BridgeTile[]) => {
    const [dx, dz] = DIRS[direction], axis = direction & ~1;
    add(x + dx * LANDING / 2, z + dz * LANDING / 2, axis, LANDING, width, height, height, tiles, true);
    // The same seat rule serves a straight end, bend or junction, extending into the dry bank.
    const into = (LANDING - PIER_HALF) / 2;
    pier(x + dx * into, z + dz * into, axis, width + 0.12, height, LANDING + PIER_HALF, true);
  };

  for (const [index, deck] of profiles) {
    if (!isStone(deck.tile)) continue;
    if (W.isPath(...deck.tile) && !bridgeUnderpass(W, deck)) fail('the existing path needs more headroom below the stone masonry; raise the banks or move the crossing');
    const { tile, center, faces } = deck, [tx, tz] = tile, code = deckCode(W, tx, tz);
    const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;
    if (!straightDeck(code)) {
      add(cx, cz, 0, DECK_HALF * 2, DECK_HALF * 2, center, center, [tile]);
      const meetsBank = DIRS.some((_, d) => bridgeLanding(W, tx, tz, d));
      pier(cx, cz, 0, DECK_HALF * 2 + 0.12, center, DECK_HALF * 2, false, meetsBank);
      DIRS.forEach(([dx, dz], d) => {
        if (!(code & linkBit(d))) return;
        const length = 0.5 - DECK_HALF, sign = dx + dz;
        add(cx + dx * (0.5 + DECK_HALF) / 2, cz + dz * (0.5 + DECK_HALF) / 2, d & ~1, length, DECK_HALF * 2,
          sign > 0 ? center : faces[d], sign > 0 ? faces[d] : center, [tile]);
        if (bridgeLanding(W, tx, tz, d)) addLanding(cx + dx * 0.5, cz + dz * 0.5, d, DECK_HALF * 2, faces[d], [tile]);
      });
      continue;
    }
    if (visited.has(index)) continue;
    const d = code & 3 ? 0 : 2, across = d === 0 ? 2 : 0;
    const before = offsetTile(tile, d ^ 1);
    if (isStone(before) && deckCode(W, ...before) === code) continue;
    const run: DeckProfile[] = [];
    let next: DeckProfile | undefined = deck;
    while (next && isStone(next.tile) && deckCode(W, ...next.tile) === code) {
      run.push(next); visited.add(W.idx(...next.tile));
      next = profiles.get(W.idx(...offsetTile(next.tile, d)));
    }
    // Merge only whole matching lanes; a partial overlap keeps its own edge and bearing line.
    const lanes: DeckProfile[][] = [run];
    while (lanes.at(-1)!.every(p => joinedDeck(W, profiles, p, across))) {
      const lane = lanes.at(-1)!.map(p => profiles.get(W.idx(...offsetTile(p.tile, across)))!);
      if (isStone(offsetTile(lane[0].tile, d ^ 1)) && deckCode(W, ...offsetTile(lane[0].tile, d ^ 1)) === code ||
          isStone(offsetTile(lane.at(-1)!.tile, d)) && deckCode(W, ...offsetTile(lane.at(-1)!.tile, d)) === code) break;
      lanes.push(lane); lane.forEach(p => visited.add(W.idx(...p.tile)));
    }
    const [dx, dz] = DIRS[d], [sx, sz] = DIRS[across], L = run.length;
    const tiles = lanes.flat().map(p => p.tile), width = DECK_HALF * 2 + lanes.length - 1;
    const x = cx + sx * (lanes.length - 1) / 2, z = cz + sz * (lanes.length - 1) / 2;
    const at = (u: number) => [x + dx * u, z + dz * u] as const;
    const height = (u: number) => {
      const i = Math.max(0, Math.min(L - 1, Math.floor(u + 0.5))), t = Math.max(0, Math.min(1, u - i + 0.5)), p = run[i];
      return p.faces[d ^ 1] + (p.faces[d] - p.faces[d ^ 1]) * t;
    };
    const count = Math.ceil(L / STONE_MAX_SPAN);
    for (let k = 0; k < count; k++) {
      const a = -0.5 + L * k / count, b = -0.5 + L * (k + 1) / count;
      const [px, pz] = at((a + b) / 2);
      add(px, pz, d, b - a, width, height(a), height(b), tiles);
      if (k) { const [px, pz] = at(a); pier(px, pz, d, width + 0.12, height(a)); }
      // Each opening springs from the inner faces of its two masonry bearings. Full-width
      // spandrels and soffits fill the space up to the deck instead of hanging a curved trim below it.
      const clear = b - a - PIER_HALF * 2;
      let opening = Math.min(STONE_ARCH_RISE, clear * 0.42);
      if (clear > 0.2) {
        const mid = (a + b) / 2, [px, pz] = at(mid), top = deckBottom(height(mid), BridgeKind.Stone);
        const grade = (height(b) - height(a)) / (b - a);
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
    for (const [u, end, side] of [[-0.5, run[0], d ^ 1], [L - 0.5, run.at(-1)!, d]] as const) {
      if (bridgeLanding(W, ...end.tile, side)) {
        const [px, pz] = at(u); addLanding(px, pz, side, width, height(u), tiles);
      } else {
        const [px, pz] = at(u); pier(px, pz, d, width + 0.12, height(u));
      }
    }
  }

  // Check the final underside, including edges, rather than the planner's approximate centreline.
  for (const slab of slabs) {
    const [dx, dz] = DIRS[slab.direction];
    for (let k = 0; k <= Math.ceil(slab.length * 8); k++) for (const side of [-0.45, 0, 0.45]) {
      const t = k / Math.ceil(slab.length * 8), u = (t - 0.5) * slab.length, v = side * slab.width;
      const x = slab.x + dx * u + dz * v, z = slab.z + dz * u + dx * v, bottom = slab.top + slab.rise * (t - 0.5) - STONE_THICKNESS;
      const [tx, tz] = W.tileAt(x, z), water = W.waterAt(x, z);
      if (!slab.landing && !W.hasLand(tx, tz)) fail('stone slabs need a grounded crossing; use wood across empty sky');
      if (Number.isFinite(water) && W.wetAt(x, z) > 0.3 && bottom < water + 0.025) fail('stone slabs need more clearance above the water; raise the banks');
      if (!slab.landing && W.hasLand(tx, tz) && !W.isWater(tx, tz) && W.groundAt(x, z) > bottom + 0.04)
        fail('the ground meets the stone slab; lower the ground beneath the crossing');
    }
  }
  return { slabs, piers, abutments, arches, problem, ...stoneBridgeDetails(W, profiles, slabs) };
}

/** The eight-sided footprint keeps shared ends square and chips only the outside corners. */
export function slabRing(slab: StoneSlab, inset = 0): [number, number][] {
  const l = slab.length / 2 - inset, w = slab.width / 2 - inset;
  if (slab.landing) return [[-l, -w], [l, -w], [l, w], [-l, w]];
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

import { TUNE } from '../tune';
import { DIRS, HALF, N, Surface, dirIndex, type World } from './world';

export type BridgeTile = [x: number, z: number];
export const DECK = 16;
export const BridgeKind = { Wood: 0, Stone: 1 } as const;
export type BridgeKind = typeof BridgeKind[keyof typeof BridgeKind];
export const STONE_THICKNESS = 0.16;
/** Space for visible masonry openings; the bank approaches rise to the lifted deck. */
export const STONE_LIFT = 0.55;
export const STONE_ARCH_RISE = 0.42, STONE_ARCH_RING = 0.14;
/** Profiles use a deck reference plane; the walking surface lies just above it. */
export const deckTop = (height: number) => height + DECK_THICKNESS / 2;
export const deckBottom = (height: number, kind: BridgeKind) => deckTop(height) - (kind === BridgeKind.Stone ? STONE_THICKNESS : DECK_THICKNESS);
export const bridgeKind = (world: World, x: number, z: number): BridgeKind =>
  world.inBounds(x, z) && world.bridgeKind[world.idx(x, z)] === BridgeKind.Stone ? BridgeKind.Stone : BridgeKind.Wood;
// Keep the last plank on a ground-mesh sample (K2 samples per tile).
export const LANDING = 3 / 8;
export const LANDING_BLEND = 0.76;
export const LANDING_APRON = 0.36;
export const DECK_THICKNESS = 0.07;
export const DECK_HALF = 0.44;
export const linkBit = (direction: number) => 1 << direction;
export const straightDeck = (code: number) => (code & 15) === 3 || (code & 15) === 12;
export const offsetTile = ([x, z]: BridgeTile, d: number): BridgeTile => [x + DIRS[d][0], z + DIRS[d][1]];
export const directionTo = ([x, z]: BridgeTile, [nx, nz]: BridgeTile) => dirIndex(nx - x, nz - z);

export function deckCode(world: World, x: number, z: number) {
  return world.inBounds(x, z) ? world.bridge[world.idx(x, z)] : 0;
}

export function bridgeLanding(world: World, x: number, z: number, d: number) {
  if (!(deckCode(world, x, z) & linkBit(d))) return false;
  const bank = offsetTile([x, z], d);
  return !deckCode(world, ...bank) && world.hasLand(...bank) && !world.isWater(...bank) && !world.isPainted(...bank);
}

export function bankHeight(world: World, x: number, z: number) {
  return world.topY(x, z) + world.hillAt(x - HALF + 0.5, z - HALF + 0.5) + 0.06;
}

/** Through lanes retain their shared side when one tile gains an extra branch. */
export function parallelDeck(world: World, tile: BridgeTile, d: number) {
  const code = deckCode(world, ...tile), other = offsetTile(tile, d), axis = d < 2 ? 2 : 0;
  const through = linkBit(axis) | linkBit(axis ^ 1);
  if ((code & through) !== through || (deckCode(world, ...other) & through) !== through || bridgeKind(world, ...tile) !== bridgeKind(world, ...other)) return false;
  return [axis, axis ^ 1].every(side => bridgeLanding(world, ...tile, side) === bridgeLanding(world, ...other, side));
}

/** A junction occupies the full width of its through lanes, even on lanes without a branch bit. */
export function bridgeJunctions(world: World) {
  const nodes = new Set<number>();
  world.bridge.forEach((code, i) => { if (code && !straightDeck(code)) nodes.add(i); });
  if (!nodes.size) return nodes;
  let changed = true;
  while (changed) {
    changed = false;
    world.bridge.forEach((code, i) => {
      if (!code || nodes.has(i)) return;
      const tile: BridgeTile = [i % N, Math.floor(i / N)], across = code & 3 ? 2 : 0;
      if ([across, across ^ 1].some(d => parallelDeck(world, tile, d) && nodes.has(world.idx(...offsetTile(tile, d))))) {
        nodes.add(i); changed = true;
      }
    });
  }
  return nodes;
}

/** Left and right extents of a deck at its bank, including joined lanes. */
export function landingWidths(world: World, tile: BridgeTile, d: number) {
  const across = d < 2 ? 2 : 0;
  return [parallelDeck(world, tile, across + 1) ? 0.5 : DECK_HALF,
    parallelDeck(world, tile, across) ? 0.5 : DECK_HALF] as const;
}

export interface LandingMouth {
  x: number; z: number;
  dx: number; dz: number;
  widths: readonly [number, number];
  kind: BridgeKind;
}

export function landingMouth(world: World, x: number, z: number, d: number): LandingMouth {
  const [dx, dz] = DIRS[d];
  return { x: x - HALF + 0.5 + dx * 0.5, z: z - HALF + 0.5 + dz * 0.5, dx, dz,
    widths: landingWidths(world, [x, z], d), kind: bridgeKind(world, x, z) };
}

/** The entrances that overlap this dry bank tile. */
export function bankMouths(world: World, x: number, z: number): LandingMouth[] {
  return DIRS.flatMap(([dx, dz], d) => bridgeLanding(world, x + dx, z + dz, d ^ 1) ?
    [landingMouth(world, x + dx, z + dz, d ^ 1)] : []);
}

export function landingCoords(mouth: LandingMouth, x: number, z: number) {
  const { dx, dz } = mouth, u = x - mouth.x, v = z - mouth.z;
  return [u * dx + v * dz, u * Math.abs(dz) + v * Math.abs(dx)] as const;
}

export function landingApronWidth(width: number, along: number) {
  return width * Math.max(0, 1 - 0.48 * (along - LANDING) / LANDING_APRON);
}

export function landingHeight(world: World, x: number, z: number, d: number) {
  const bank = offsetTile([x, z], d);
  let height = bankHeight(world, ...bank);
  const across = d < 2 ? 2 : 0;
  for (const side of [across, across + 1]) {
    let tile: BridgeTile = [x, z];
    while (parallelDeck(world, tile, side)) {
      tile = offsetTile(tile, side);
      height = Math.max(height, bankHeight(world, ...offsetTile(tile, d)));
    }
  }
  return height + (bridgeKind(world, x, z) === BridgeKind.Stone ? STONE_LIFT : 0);
}

/** Terrain effects of each bank entrance, including changes to neighbouring lanes. */
export function bridgeLandingState(world: World) {
  const state = new Map<number, number>();
  for (let index = 0; index < world.bridge.length; index++) {
    if (!world.bridge[index]) continue;
    const tile: BridgeTile = [index % N, Math.floor(index / N)];
    DIRS.forEach((_, d) => {
      if (!bridgeLanding(world, ...tile, d)) return;
      const across = d < 2 ? 2 : 0;
      const widths = Number(parallelDeck(world, tile, across)) + 2 * Number(parallelDeck(world, tile, across + 1));
      // Keep height and lane widths in one comparable value. Heights vary continuously.
      state.set(index * 4 + d, landingHeight(world, ...tile, d) + widths * 16 + bridgeKind(world, ...tile) * 64);
    });
  }
  return state;
}

export interface DeckProfile {
  tile: BridgeTile;
  center: number;
  faces: [number, number, number, number];
}

/** Matching parallel spans at the same heights share one deck, with no railing between them. */
export function joinedDeck(world: World, profiles: ReadonlyMap<number, DeckProfile>, deck: DeckProfile, d: number) {
  if (!parallelDeck(world, deck.tile, d)) return false;
  const neighbour = profiles.get(world.idx(...offsetTile(deck.tile, d)));
  const axis = d < 2 ? 2 : 0;
  return !!neighbour && Math.abs(deck.center - neighbour.center) < 0.035 &&
    [axis, axis ^ 1].every(i => Math.abs(deck.faces[i] - neighbour.faces[i]) < 0.035);
}

/** Short junction arms can also share a side through their explicit cross-connection. */
export function joinedArm(world: World, profiles: ReadonlyMap<number, DeckProfile>, deck: DeckProfile, arm: number, side: number) {
  if (joinedDeck(world, profiles, deck, side)) return true;
  const code = deckCode(world, ...deck.tile), tile = offsetTile(deck.tile, side), other = deckCode(world, ...tile), neighbour = profiles.get(world.idx(...tile));
  return !!neighbour && bridgeKind(world, ...deck.tile) === bridgeKind(world, ...tile) &&
    !!(code & linkBit(arm)) && (!!(other & linkBit(arm)) || joinedDeck(world, profiles, neighbour, arm)) &&
    !!(code & linkBit(side)) && !!(other & linkBit(side ^ 1)) &&
    Math.abs(deck.faces[side] - neighbour.faces[side ^ 1]) < 0.035 &&
    Math.abs(deck.faces[arm] - (other & linkBit(arm) ? neighbour.faces[arm] : neighbour.faces[side ^ 1])) < 0.035;
}

/** The level junction platform extends to the edge of a joined through lane. */
export function junctionBounds(world: World, profiles: ReadonlyMap<number, DeckProfile>, deck: DeckProfile) {
  return DIRS.map((_, d) => joinedDeck(world, profiles, deck, d) ? 0.5 : DECK_HALF);
}

// The railing as `Features.buildBridges` draws it, above the planks: two bars, and posts with caps.
const RAIL_BARS = [0.37, 0.67], BAR_HALF = 0.038;
const RAIL_TOP = 0.83;
/** Half the width of a post cap, which is also how far it stands past the planks. */
const POST_HALF = 0.07;
/** Distance from the deck's edge line within which a ray is at the railing (the bars are 6.5 cm thick). */
const RAIL_BAND = 0.038;
/**
 * Where posts stand along a railing, as distances from the tile's centre. Each rail segment has a post
 * at its start, so a straight span has them at the centre and the tile edges; a bend or junction's
 * short arms start at the corner of its level centre. Both have one at a landing's end.
 */
const STRAIGHT_POSTS = [0, 0.5, 0.5 + LANDING], CORNER_POSTS = [DECK_HALF, 0.5, 0.5 + LANDING];
const nearPost = (along: number, posts: readonly number[]) => posts.some(p => Math.abs(Math.abs(along) - p) <= POST_HALF);

/**
 * The walking surface of one deck tile at a world position, as `Features.buildBridges` draws it:
 * a straight span grades from face to face, a bend or junction has a level centre with graded arms,
 * and a landing carries the end face onto the bank. `plank` is set over the planks, `rail` over a
 * railing's line, and `post` where one of its posts stands. Sides joined to a matching parallel lane
 * have no railing; there the planks run on to the tile's side.
 */
export function deckSurface(world: World, decks: ReadonlyMap<number, DeckProfile>, deck: DeckProfile, x: number, z: number) {
  const [tx, tz] = deck.tile, code = deckCode(world, tx, tz), straight = straightDeck(code);
  if (bridgeKind(world, tx, tz) === BridgeKind.Stone) return null;
  const a = x - (tx - HALF + 0.5), b = z - (tz - HALF + 0.5);
  const edge = DECK_HALF + POST_HALF;
  if (!straight && Math.abs(a) <= edge && Math.abs(b) <= edge) {
    // Railings close the unlinked sides of the level centre. Only they stand past the planks.
    let rail = false, post = false;
    DIRS.forEach(([dx, dz], d) => {
      if (code & linkBit(d) || joinedDeck(world, decks, deck, d) || Math.abs(a * dx + b * dz - DECK_HALF) > RAIL_BAND) return;
      rail = true;
      post ||= nearPost(a * dz + b * dx, CORNER_POSTS);
    });
    const bounds = junctionBounds(world, decks, deck);
    const plank = a >= -bounds[1] && a <= bounds[0] && b >= -bounds[3] && b <= bounds[2];
    if (rail || plank) return { y: deck.center, plank, rail, post };
  }
  for (let d = 0; d < DIRS.length; d++) {
    if (!(code & linkBit(d))) continue;
    const [dx, dz] = DIRS[d], along = a * dx + b * dz;
    // The world axis across this arm, and the neighbouring lane on the side the point is on.
    const across = d < 2 ? b : a, lateral = d < 2 ? (b > 0 ? 2 : 3) : (a > 0 ? 0 : 1);
    const railed = !joinedArm(world, decks, deck, d, lateral);
    const rail = railed && Math.abs(Math.abs(across) - DECK_HALF) <= RAIL_BAND;
    const reach = bridgeLanding(world, tx, tz, d) ? 0.5 + LANDING : 0.5;
    const plank = along <= reach && Math.abs(across) <= (railed ? DECK_HALF : 0.5);
    const start = straight ? 0 : DECK_HALF;
    if (along < start || !(plank || (rail && along <= reach + POST_HALF && Math.abs(across) <= edge))) continue;
    const t = Math.max(0, Math.min(1, (along - start) / (0.5 - start)));
    return { y: deck.center + (deck.faces[d] - deck.center) * t, plank, rail, post: rail && nearPost(along, straight ? STRAIGHT_POSTS : CORNER_POSTS) };
  }
  return null;
}

/**
 * The first deck a ray meets: its planks, railing bars or posts. Marches the ray over the deck heights
 * instead of intersecting the merged bridge meshes, so hovering costs a few hundred table lookups
 * rather than a test against every plank and post. Gaps in a railing stay open, so a deck can be
 * picked through the railing in front of it.
 */
export function pickDeck(world: World, decks: ReadonlyMap<number, DeckProfile>,
  ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) {
  if (!decks.size || dy >= -1e-4) return null;
  let low = Infinity, high = -Infinity, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const { tile: [tx, tz], center, faces } of decks.values()) {
    low = Math.min(low, center, ...faces);
    high = Math.max(high, center, ...faces);
    x0 = Math.min(x0, tx); x1 = Math.max(x1, tx); z0 = Math.min(z0, tz); z1 = Math.max(z1, tz);
  }
  let t0 = (high + RAIL_TOP - oy) / dy, t1 = (low - DECK_THICKNESS - 0.1 - oy) / dy;
  // Clip to the decks' footprint, one tile wider for landings, so a ray elsewhere costs nothing.
  for (const [o, d, min, max] of [[ox, dx, x0 - HALF - 1, x1 - HALF + 2], [oz, dz, z0 - HALF - 1, z1 - HALF + 2]]) {
    if (Math.abs(d) < 1e-9) { if (o < min || o > max) return null; continue; }
    const a = (min - o) / d, b = (max - o) / d;
    t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
  }
  if (t0 > t1) return null;
  // Steps of 1/32 tile across the ground and at most 3 cm of height.
  const step = Math.min(1 / 32 / Math.max(Math.hypot(dx, dz), 1e-3), 0.03 / -dy);
  for (let t = Math.max(0, t0); t <= t1; t += step) {
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    const [cx, cz] = world.tileAt(x, z);
    // A landing reaches onto the neighbouring bank tile.
    for (const [nx, nz] of [[cx, cz], [cx + 1, cz], [cx - 1, cz], [cx, cz + 1], [cx, cz - 1]] as const) {
      if (!deckCode(world, nx, nz)) continue;
      const deck = decks.get(world.idx(nx, nz));
      const surface = deck && deckSurface(world, decks, deck, x, z);
      if (!surface) continue;
      const above = y - surface.y;
      // The planks are centred on the deck height.
      const solid = (surface.plank && Math.abs(above) <= DECK_THICKNESS / 2 + 0.01) || (surface.rail && above >= 0 &&
        (RAIL_BARS.some(bar => Math.abs(above - bar) <= BAR_HALF) || (surface.post && above <= RAIL_TOP)));
      if (solid) return { tile: deck.tile, x, y: surface.y, z };
    }
  }
  return null;
}

/** Dry ground with enough slab clearance to consider a separate path.
 * The stone layout also checks its actual arches and foundations before a path is committed.
 */
export function bridgeUnderpass(world: World, deck: DeckProfile) {
  const [x, z] = deck.tile;
  if (!world.hasLand(x, z) || world.isWater(x, z)) return false;
  const code = deckCode(world, x, z);
  const low = deck.faces.reduce((y, face, d) => code & linkBit(d) ? Math.min(y, face) : y, deck.center);
  const kind = bridgeKind(world, x, z);
  return deckBottom(low, kind) + DECK_THICKNESS / 2 - world.visibleSurface(x, z, x - HALF + 0.5, z - HALF + 0.5) >= 0.45;
}

/** Height an arched water crossing gains at its middle: more for a longer span, scaled by Bridges › arch. */
export const archRise = (length: number) => Math.max(0, TUNE.bridges.arch) * Math.min(0.75, 0.1 + 0.08 * length);

/** Compute one shared elevation for each deck seam, with bank faces held at their landing heights. */
export function bridgeProfiles(world: World) {
  const decks = new Map<number, DeckProfile>();
  const nodes = bridgeJunctions(world);
  const fixedFaces = new Map<number, (number | undefined)[]>();
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    if (!deckCode(world, x, z)) continue;
    const index = world.idx(x, z);
    const banks = DIRS.map((_, d) => bridgeLanding(world, x, z, d) ? landingHeight(world, x, z, d) : undefined);
    const anchors = banks.filter((y): y is number => y !== undefined);
    const wx = x - HALF + 0.5, wz = z - HALF + 0.5;
    const wet = world.isWater(x, z) ? world.waterAt(wx, wz) : NaN;
    const center = anchors.length ? anchors.reduce((sum, y) => sum + y, 0) / anchors.length :
      Number.isFinite(wet) ? wet + 0.08 : world.hasLand(x, z) ? bankHeight(world, x, z) : 0;
    decks.set(index, { tile: [x, z], center, faces: [center, center, center, center] });
    fixedFaces.set(index, banks);
  }

  // Solve junction elevations on the span network. A long straight span has the
  // same linear grade as a short one because the solve does not step tile by tile.
  type End = { deck?: DeckProfile; bank?: number; landing?: boolean };
  type Span = { tiles: DeckProfile[]; direction: number; ends: [End, End] };
  const spans: Span[] = [];
  const junctions = new Map<number, { deck: DeckProfile; links: { other: End; length: number }[] }>();
  const neighbour = (deck: DeckProfile, d: number) => {
    const tile = offsetTile(deck.tile, d);
    return deckCode(world, ...tile) & linkBit(d ^ 1) ? decks.get(world.idx(...tile)) : undefined;
  };
  const addSpan = (span: Span) => {
    spans.push(span);
    span.ends.forEach((end, i) => {
      if (!end.deck) return;
      const id = world.idx(...end.deck.tile);
      if (!junctions.has(id)) junctions.set(id, { deck: end.deck, links: [] });
      junctions.get(id)!.links.push({ other: span.ends[1 - i], length: Math.max(0.12, span.tiles.length) });
    });
  };
  const anchor = (deck: DeckProfile, d: number): End => {
    const bank = fixedFaces.get(world.idx(...deck.tile))![d];
    const other = neighbour(deck, d);
    return bank !== undefined ? { bank, landing: true } : other ? { deck: other } : { bank: deck.center };
  };
  for (const [index, deck] of decks) {
    const code = world.bridge[index];
    if (!nodes.has(index)) {
      const d = code & 3 ? 0 : 2;
      const before = neighbour(deck, d ^ 1);
      if (before && !nodes.has(world.idx(...before.tile))) continue;
      const tiles = [deck];
      for (;;) {
        const after = neighbour(tiles.at(-1)!, d);
        if (!after || nodes.has(world.idx(...after.tile))) break;
        tiles.push(after);
      }
      addSpan({ tiles, direction: d, ends: [anchor(deck, d ^ 1), anchor(tiles.at(-1)!, d)] });
    } else {
      DIRS.forEach((_, d) => {
        if (!(code & linkBit(d))) return;
        const other = neighbour(deck, d), bank = fixedFaces.get(index)![d];
        if (bank !== undefined) addSpan({ tiles: [], direction: d, ends: [{ deck }, { bank }] });
        if (other && !(d & 1) && nodes.has(world.idx(...other.tile))) {
          addSpan({ tiles: [], direction: d, ends: [{ deck }, { deck: other }] });
        }
      });
    }
  }

  // Matched lanes share the same end platform. A branch must not pull just one lane
  // up while its parallel neighbour keeps the old grade and grows an interior rail.
  const parent = new Map([...nodes].map(i => [i, i]));
  const root = (i: number): number => { const p = parent.get(i)!; if (p === i) return i; const r = root(p); parent.set(i, r); return r; };
  const unite = (a: DeckProfile, b: DeckProfile) => {
    if (bridgeKind(world, ...a.tile) === bridgeKind(world, ...b.tile)) parent.set(root(world.idx(...b.tile)), root(world.idx(...a.tile)));
  };
  for (const id of nodes) {
    const deck = decks.get(id)!;
    for (const d of [0, 2]) {
      const tile = offsetTile(deck.tile, d), other = world.idx(...tile);
      if (nodes.has(other) && parallelDeck(world, deck.tile, d)) unite(deck, decks.get(other)!);
    }
  }
  const spanAt = new Map<number, Span>();
  for (const span of spans) for (const deck of span.tiles) spanAt.set(world.idx(...deck.tile), span);
  for (const span of spans) {
    if (!span.tiles.length) continue;
    const across = span.direction === 0 ? 2 : 0, other = spanAt.get(world.idx(...offsetTile(span.tiles[0].tile, across)));
    if (!other || other === span || other.direction !== span.direction || other.tiles.length !== span.tiles.length ||
        !span.tiles.every((p, i) => { const q = offsetTile(p.tile, across); return q[0] === other.tiles[i].tile[0] && q[1] === other.tiles[i].tile[1] && bridgeKind(world, ...p.tile) === bridgeKind(world, ...q); }) ||
        !span.ends.every((e, i) => !!e.deck === !!other.ends[i].deck && !!e.landing === !!other.ends[i].landing)) continue;
    span.ends.forEach((e, i) => { if (e.deck && other.ends[i].deck) unite(e.deck, other.ends[i].deck!); });
  }
  const groups = new Map<number, { decks: DeckProfile[]; links: { other: End; length: number }[] }>();
  for (const [id, node] of junctions) {
    const r = root(id), group = groups.get(r) ?? { decks: [], links: [] };
    group.decks.push(node.deck);
    group.links.push(...node.links.filter(l => !l.other.deck || root(world.idx(...l.other.deck.tile)) !== r));
    groups.set(r, group);
  }
  for (const group of groups.values()) {
    const average = group.decks.reduce((n, d) => n + d.center, 0) / group.decks.length;
    for (const deck of group.decks) deck.center = average;
  }
  const height = (end: End) => end.deck?.center ?? end.bank!;
  for (let pass = 0; pass < N * 2; pass++) {
    let change = 0;
    for (const { decks, links } of groups.values()) {
      const weight = links.reduce((sum, link) => sum + 1 / link.length, 0);
      if (!weight) continue;
      const next = links.reduce((sum, link) => sum + height(link.other) / link.length, 0) / weight;
      for (const deck of decks) { change = Math.max(change, Math.abs(deck.center - next)); deck.center = next; }
    }
    if (change < 0.0001) break;
  }

  for (const deck of decks.values()) deck.faces.fill(deck.center);
  for (const { tiles, direction: d, ends } of spans) {
    const [a, b] = ends.map(height);
    if (!tiles.length) {
      const seam = ends[0].deck && ends[1].deck ? (a + b) / 2 : ends[0].bank ?? b;
      if (ends[0].deck) ends[0].deck.faces[d] = seam;
      if (ends[1].deck) ends[1].deck.faces[d ^ 1] = seam;
      continue;
    }
    // A water crossing from bank to bank rises in a gentle arch; every other span grades straight.
    const rise = tiles.every(deck => bridgeKind(world, ...deck.tile) === BridgeKind.Wood) && ends[0].landing && ends[1].landing && tiles.filter(deck => world.isWater(...deck.tile)).length * 2 >= tiles.length
      ? archRise(tiles.length) : 0;
    const sample = (t: number) => a + (b - a) * t / tiles.length + rise * Math.sin(Math.PI * t / tiles.length);
    tiles.forEach((deck, i) => {
      deck.center = sample(i + 0.5);
      deck.faces[d ^ 1] = sample(i);
      deck.faces[d] = sample(i + 1);
    });
  }
  return decks;
}

/** Convert version-one tile codes into explicit deck and bank connections. */
export function migrateBridges(bridge: Uint8Array, land: Uint8Array, heights: Int8Array, surface: Uint8Array) {
  const old = bridge.slice();
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const index = z * N + x, code = old[index];
    if (!code || code & DECK) continue;
    let links = DECK;
    DIRS.forEach(([dx, dz], d) => {
      const nx = x + dx, nz = z + dz;
      if (nx < 0 || nx >= N || nz < 0 || nz >= N) return;
      const other = nz * N + nx, adjacent = old[other];
      const onAxis = (d < 2) === (code % 2 === 1);
      if (adjacent ? (code >= 3 ? adjacent === code && onAxis : adjacent < 3 && heights[other] === heights[index]) :
        land[other] && surface[other] !== Surface.Water &&
        (code >= 3 ? onAxis : heights[other] === heights[index] && (onAxis || surface[other] === Surface.Dirt || surface[other] === Surface.Stone))) {
        links |= linkBit(d);
      }
    });
    bridge[index] = links;
  }
}

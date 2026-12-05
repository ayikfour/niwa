import { ITEM_IDS, ITEMS, type ItemId } from '../objects/catalog';
import type { Objects, Rec } from './objects';
import { BridgeKind, bridgeKind, DECK, bankHeight, bridgeProfiles, bridgeUnderpass, deckCode, directionTo, linkBit, offsetTile, straightDeck, type BridgeTile, type DeckProfile } from './bridges';
import { bridgeSupportProblem, nearPath, needsBridgeSupportValidation } from './bridgeSupportRules';
import { CANAL, CANAL_STONE, DIRS, HALF, HN, K, MAX_LEVEL, MIN_LEVEL, N, plantWith, Surface, World } from './world';

/** Plants that may share a tile with a fence (small enough to grow between the rails). */
export const UNDER_FENCE: ItemId[] = ['flowers', 'tallGrass'];
/** Water brush radii (tiles from the centre tile) per width step: 1 tile, 3×3, rounded 5×5, rounded 7×7. */
export const WATER_R = [0, 1.5, 2.3, 3.2];
/** What may stand in raked gravel: rocks, moss, lanterns, basins and the like (not grass plants). */
const IN_GRAVEL: ItemId[] = ITEM_IDS.filter((id) => !ITEMS[id].grass && !ITEMS[id].habitat);

export interface BridgeChange { links: number; kind: BridgeKind }
export type BridgePlan = ReadonlyMap<number, BridgeChange>;

/**
 * Editing the land: paths, water, fences, terrain height. Each op returns the placed objects it had
 * to sweep away (plants on a new path or water), so the caller can put them in the undo step.
 * Buildings are never disturbed: their tiles are skipped.
 */
export class Editor {
  constructor(readonly world: World, readonly objects: Objects) {}

  private building(x: number, z: number) { return this.objects.blocksLand(x, z); }

  /** Remove scatter objects standing on a tile (optionally keeping some kinds). */
  sweep(x: number, z: number, keep: ItemId[] = []): Rec[] {
    const out: Rec[] = [];
    for (const r of this.objects.records) {
      if (ITEMS[r.item].grid || keep.includes(r.item)) continue;
      const [tx, tz] = this.world.tileAt(r.x, r.z);
      if (tx === x && tz === z) { this.objects.remove(r.id); out.push(r); }
    }
    return out;
  }

  // ---------- paths & bridges ----------
  pathProblem: string | null = null;
  /** Paint a dry tile. Tools pass water crossings to the shared bridge planner. */
  path(x: number, z: number, stone: boolean, profiles?: ReadonlyMap<number, DeckProfile>): Rec[] | null {
    const W = this.world;
    this.pathProblem = null;
    if (!W.hasLand(x, z) || W.isWater(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z), surface = stone ? Surface.Stone : Surface.Dirt;
    if (W.surf[i] === surface) return null;
    if (deckCode(W, x, z)) {
      const deck = (profiles ?? bridgeProfiles(W)).get(i);
      if (!deck || !bridgeUnderpass(W, deck)) { this.pathProblem = 'the path needs more headroom below the bridge'; return null; }
    }
    // A new ribbon may curve into a neighbouring support too. Test the candidate path
    // before sweeping plants, and use the same adaptive layout as drawing/placement.
    let nearBridge = false;
    for (let dz = -2; dz <= 2 && !nearBridge; dz++) for (let dx = -2; dx <= 2; dx++)
      if (deckCode(W, x + dx, z + dz)) { nearBridge = true; break; }
    if (nearBridge) {
      const draft = this.bridgeDraft ??= new World();
      draft.copyBridgeTerrain(W); draft.surf[i] = surface; draft.updatePlateau();
      this.pathProblem = bridgeSupportProblem(draft);
      if (this.pathProblem) return null;
    }
    this.layOn(i); W.surf[i] = surface;
    return this.sweep(x, z, W.fence[i] ? UNDER_FENCE : []);
  }

  bridgeAnchor(x: number, z: number) {
    const W = this.world;
    return W.inBounds(x, z) && !this.building(x, z) &&
      (deckCode(W, x, z) > 0 || (W.hasLand(x, z) && !W.isWater(x, z)));
  }

  /** Expand axis-aligned waypoint legs to a route, including both endpoints. */
  bridgeRoute(points: BridgeTile[]) {
    const route = points.slice(0, 1);
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1], [nx, nz] = points[i];
      const dx = Math.sign(nx - x), dz = Math.sign(nz - z);
      if (dx && dz) return [];
      for (let step = 1; step <= Math.abs(nx - x) + Math.abs(nz - z); step++) {
        route.push([x + step * dx, z + step * dz]);
      }
    }
    return route;
  }

  /** Why the last `bridgePlan` was refused, phrased to follow "Can't build here:". */
  bridgeProblem: string | null = null;

  /** Validate the entire route before writing any links. The Path tool uses the water-only rule. */
  bridgePlan(route: BridgeTile[], waterOnly = false, profiles?: ReadonlyMap<number, DeckProfile>, kind: BridgeKind = BridgeKind.Wood): BridgePlan | false {
    const W = this.world, last = route.length - 1;
    const fail = (problem: string) => { this.bridgeProblem = problem; return false as const; };
    this.bridgeProblem = null;
    if (last < 1) return fail('choose a destination');
    for (const tile of route) {
      if (!W.inBounds(...tile)) return fail('it runs off the edge of the canvas');
      if (this.building(...tile)) return fail('a building is in the way');
    }
    if (!this.bridgeAnchor(...route[0]) || !this.bridgeAnchor(...route[last])) return fail('each end needs dry ground or a deck');
    const seen = new Set<number>(), anchors = [0];
    let newLink = false;
    for (let i = 0; i <= last; i++) {
      const tile = route[i], [x, z] = tile, index = W.idx(x, z);
      if (seen.has(index)) return fail('the route crosses itself');
      seen.add(index);
      const code = deckCode(W, x, z);
      if (i > 0 && (i === last || code)) anchors.push(i);
      if (i === 0) continue;
      const previous = route[i - 1], d = directionTo(previous, tile);
      if (d < 0) return fail('the route must run in straight steps');
      if (!((code & linkBit(d ^ 1)) || (deckCode(W, ...previous) & linkBit(d)))) newLink = true;
    }
    if (!newLink) return fail('these are already connected');

    // Every deck met along the route is a junction. Validate each new leg against its
    // own anchors so a crossing can meet the existing bridge at the right elevation.
    const height = (tile: BridgeTile) => {
      if (!deckCode(W, ...tile)) return bankHeight(W, ...tile);
      profiles ??= bridgeProfiles(W);
      const deck = profiles.get(W.idx(...tile))?.center ?? bankHeight(W, ...tile);
      return deck;
    };
    for (let leg = 1; leg < anchors.length; leg++) {
      const from = anchors[leg - 1], to = anchors[leg];
      if (to === from + 1) {
        const a = deckCode(W, ...route[from]), b = deckCode(W, ...route[to]);
        const d = directionTo(route[from], route[to]);
        if (!a && !b) return fail('the banks need a deck between them');
        if (waterOnly && !(a && b) && !((a & linkBit(d)) || (b & linkBit(d ^ 1)))) return fail('a path only bridges water');
        continue;
      }
      const a = height(route[from]), b = height(route[to]);
      // Bank lips constrain routes independently of the clearance-driven interior crown.
      const groundLimit = Math.min(height(route[from]), height(route[to])) - 0.15;
      for (let i = from + 1; i < to; i++) {
        const [x, z] = route[i], wet = W.isWater(x, z);
        if (waterOnly && !wet) return fail('a path only bridges water');
        const wx = x - HALF + 0.5, wz = z - HALF + 0.5;
        if (W.hasLand(x, z) && !wet && W.tileSurface(x, z, wx, wz) >= groundLimit) return fail('the ground is in the way');
        if (wet && W.waterAt(wx, wz) > a + (b - a) * (i - from) / (to - from) + 0.08) return fail('the deck would sit below the water');
      }
    }
    const links = new Map<number, BridgeChange>();
    route.forEach((tile, i) => {
      const code = deckCode(W, ...tile);
      if ((i === 0 || i === last) && !code) return;
      let next = code | DECK;
      if (i) next |= linkBit(directionTo(tile, route[i - 1]));
      if (i < last) next |= linkBit(directionTo(tile, route[i + 1]));
      if (next !== code) links.set(W.idx(...tile), { links: next, kind: code ? bridgeKind(W, ...tile) : kind });
    });
    if (kind === BridgeKind.Wood && !needsBridgeSupportValidation(W) && !route.slice(1, last).some(tile => nearPath(W, ...tile))) return links;
    // Apply only to a scratch world: reject material conflicts and validate both support families.
    const draft = this.bridgeDraft ??= new World();
    draft.copyBridgeTerrain(W);
    for (const [index, change] of links) { draft.bridge[index] = change.links; draft.bridgeKind[index] = change.kind; }
    for (const [index, change] of links) {
      const tile: BridgeTile = [index % N, Math.floor(index / N)];
      const kinds = new Set<BridgeKind>([change.kind]);
      DIRS.forEach((_, d) => { if (change.links & linkBit(d)) {
        const other = offsetTile(tile, d);
        if (deckCode(draft, ...other)) kinds.add(bridgeKind(draft, ...other));
      } });
      if (kinds.size > 1 && !straightDeck(change.links)) return fail('wood and stone can meet end to end; use one material at a bend or junction');
      // Adding an arm beside a material boundary must also keep the old neighbour straight.
      const meetsMixedJunction = DIRS.some((_, d) => {
        const other = offsetTile(tile, d), code = deckCode(draft, ...other);
        return (change.links & linkBit(d)) && code && bridgeKind(draft, ...other) !== change.kind && !straightDeck(code);
      });
      if (meetsMixedJunction) return fail('wood and stone can meet end to end; use one material at a bend or junction');
    }
    if (needsBridgeSupportValidation(draft)) {
      draft.updatePlateau(); draft.resettle(); draft.updatePlateau();
      const problem = bridgeSupportProblem(draft);
      if (problem) return fail(problem);
    }
    return links;
  }

  private bridgeDraft?: World;

  /** Validate a terrain stroke against its settled candidate before retaining any swept plants. */
  supportProblem() {
    if (!needsBridgeSupportValidation(this.world)) return null;
    // (the scratch world follows the island: after the first check, only what changed since is worked out again)
    const draft = this.bridgeDraft ??= new World();
    draft.follow(this.world);
    return bridgeSupportProblem(draft);
  }

  /** Work out the bridge check's scratch copy of the island ahead (idle time), so a stroke's first check is quick too. */
  prepareChecks() { if (needsBridgeSupportValidation(this.world)) (this.bridgeDraft ??= new World()).follow(this.world); }

  erasePath(x: number, z: number) {
    this.pathProblem = null;
    return this.world.isPath(x, z) && this.eraseSurface(x, z);
  }

  /** Surface erasures waiting for one bridge check together (an eraser brush takes many tiles in one move). */
  private held: { index: number; surf: number; hint: number; to: Surface }[] | null = null;
  /** Hold the bridge checks of the surface erasures that follow, until checkHeld. */
  holdChecks() { this.held = []; }
  /**
   * Check the held erasures together. If the bridges would not stand, each is put back and tried again on its own, in
   * order, as if nothing had been held. Returns the tiles that were refused (pathProblem says why).
   */
  checkHeld(): Set<number> {
    const held = this.held ?? [], refused = new Set<number>();
    this.held = null;
    if (!held.length) return refused;
    this.pathProblem = this.supportProblem();
    if (!this.pathProblem) return refused;
    const W = this.world;
    for (let k = held.length - 1; k >= 0; k--) { W.surf[held[k].index] = held[k].surf; W.hint[held[k].index] = held[k].hint; }
    let problem: string | null = null;
    for (const { index, to } of held) if (!this.eraseSurface(index % N, Math.floor(index / N), to)) { refused.add(index); problem = this.pathProblem; }
    this.pathProblem = problem;
    return refused;
  }

  /** A path, gravel, a field or water is laid on tile `i`: remember the bare ground it covers (to come back when it goes). */
  /** About to lay a path, gravel, a field or water on a tile: its ground is remembered, what was planted there goes. */
  private layOn(i: number) {
    const s = this.world.surf[i];
    if (s === Surface.Grass || s === Surface.Rock) this.world.ground[i] = s;
    this.world.plant[i] = 0;
  }

  /**
   * Ground surfaces remain editable below decks, including water around a bearing. `to`: the ground left, by
   * default what was under the path, gravel or field.
   */
  private eraseSurface(x: number, z: number, to: Surface = this.world.baseOf(x, z)) {
    const W = this.world, index = W.idx(x, z), before = W.surf[index], hint = W.hint[index];
    W.surf[index] = to; W.hint[index] = -1;
    if (this.held) { this.held.push({ index, surf: before, hint, to }); return true; }
    this.pathProblem = this.supportProblem();
    if (this.pathProblem) { W.surf[index] = before; W.hint[index] = hint; return false; }
    return true;
  }

  bridge(route: BridgeTile[], waterOnly = false, kind: BridgeKind = BridgeKind.Wood): Rec[] | null {
    const plan = this.bridgePlan(route, waterOnly, undefined, kind);
    if (!plan) return null;
    const W = this.world, removed: Rec[] = [];
    for (const [index, change] of plan) {
      const fresh = !W.bridge[index];
      W.bridge[index] = change.links; W.bridgeKind[index] = change.kind;
      if (fresh && W.land[index]) removed.push(...this.sweep(index % N, Math.floor(index / N)));
    }
    return removed;
  }

  /** Follow one straight span to its banks, bends or junctions. */
  private bridgeSection(tile: BridgeTile, direction?: number): BridgeTile[] {
    const W = this.world, code = deckCode(W, ...tile);
    if (!code || (direction !== undefined && !(code & linkBit(direction)))) return [];
    const d = direction ?? DIRS.findIndex((_, side) => code & linkBit(side));
    if (d < 0) return [tile];
    const follow = (side: number) => {
      const route: BridgeTile[] = [];
      let current = tile;
      while (deckCode(W, ...current) & linkBit(side)) {
        current = offsetTile(current, side);
        route.push(current);
        if (!straightDeck(deckCode(W, ...current)) || bridgeKind(W, ...current) !== bridgeKind(W, ...tile)) break;
      }
      return route;
    };
    return [...(straightDeck(code) ? follow(d ^ 1).reverse() : []), tile, ...follow(d)];
  }

  private bridgeSections(tile: BridgeTile, direction?: number) {
    const W = this.world, route = this.bridgeSection(tile, direction);
    if (!route.length) return [];
    const sections = [route], first = route[0], last = route.at(-1)!;
    if (route.length < 3 || deckCode(W, ...first) || deckCode(W, ...last)) return sections;
    const across = first[0] === last[0] ? 0 : 2;
    for (const side of [across, across + 1]) {
      let lane = route;
      for (;;) {
        const next = lane.map(tile => offsetTile(tile, side));
        if (!W.hasLand(...next[0]) || !W.hasLand(...next.at(-1)!) ||
            W.isWater(...next[0]) || W.isWater(...next.at(-1)!) ||
            next.some((tile, i) => deckCode(W, ...tile) !== deckCode(W, ...route[i]) || (deckCode(W, ...tile) && bridgeKind(W, ...tile) !== bridgeKind(W, ...route[i])))) break;
        sections.push(next);
        lane = next;
      }
    }
    return sections;
  }

  bridgeTiles(x: number, z: number, direction?: number) {
    return this.bridgeSections([x, z], direction).flat().filter(tile => deckCode(this.world, ...tile) && bridgeKind(this.world, ...tile) === bridgeKind(this.world, x, z));
  }

  private clearBridgeSection(route: BridgeTile[]) {
    const W = this.world;
    const unlink = (tile: BridgeTile, other: BridgeTile) => {
      const code = deckCode(W, ...tile);
      if (!code) return;
      const remaining = code & ~linkBit(directionTo(tile, other));
      W.bridge[W.idx(...tile)] = remaining === DECK ? 0 : remaining;
      if (!W.bridge[W.idx(...tile)]) W.bridgeKind[W.idx(...tile)] = BridgeKind.Wood;
    };
    if (route.length === 1) { W.bridge[W.idx(...route[0])] = 0; W.bridgeKind[W.idx(...route[0])] = BridgeKind.Wood; }
    for (let i = 1; i < route.length; i++) {
      unlink(route[i - 1], route[i]);
      unlink(route[i], route[i - 1]);
    }
  }

  /** Move the selected span as a unit, keeping any other branches attached to their old junctions. */
  moveBridge(x: number, z: number, dx: number, dz: number, direction?: number): Rec[] | null {
    const plan = this.moveBridgePlan(x, z, dx, dz, direction);
    if (!plan) return null;
    const W = this.world, removed: Rec[] = [];
    for (const [index, change] of plan) {
      const fresh = !W.bridge[index] && change.links;
      W.bridge[index] = change.links; W.bridgeKind[index] = change.kind;
      if (fresh && W.land[index]) removed.push(...this.sweep(index % N, Math.floor(index / N)));
    }
    return removed;
  }

  /**
   * Dry-run a move without changing the world: every tile whose links would change, with its new
   * links (0 where a deck goes away). Null when the span can't go there; `bridgeProblem` says why.
   */
  moveBridgePlan(x: number, z: number, dx: number, dz: number, direction?: number): BridgePlan | null {
    this.bridgeProblem = null;
    if (!dx && !dz) return null;
    const W = this.world, routes = this.bridgeSections([x, z], direction), before = W.bridge.slice(), beforeKinds = W.bridgeKind.slice();
    if (!routes.length) return null;
    const kind = bridgeKind(W, x, z);
    routes.forEach(route => this.clearBridgeSection(route));
    // Apply each lane in turn, as the real move does, so joined lanes are checked against each other.
    let ok = true;
    for (const route of routes) {
      const plan = this.bridgePlan(route.map(([x, z]): BridgeTile => [x + dx, z + dz]), false, undefined, kind);
      if (!plan) { ok = false; break; }
      for (const [index, change] of plan) { W.bridge[index] = change.links; W.bridgeKind[index] = change.kind; }
    }
    const changes = new Map<number, BridgeChange>();
    if (ok) for (let i = 0; i < before.length; i++) if (W.bridge[i] !== before[i] || W.bridgeKind[i] !== beforeKinds[i]) changes.set(i, { links: W.bridge[i], kind: W.bridgeKind[i] as BridgeKind });
    W.bridge.set(before); W.bridgeKind.set(beforeKinds);
    return ok ? changes : null;
  }

  private clearSpansLandingAt(x: number, z: number) {
    if (deckCode(this.world, x, z)) return;
    DIRS.forEach((_, d) => {
      const tile = offsetTile([x, z], d);
      if (deckCode(this.world, ...tile) & linkBit(d ^ 1)) {
        const route = this.bridgeSection(tile, d);
        this.clearBridgeSection(straightDeck(deckCode(this.world, ...tile)) ? route : [[x, z], tile]);
      }
    });
  }

  // ---------- water ----------
  /** Turn a tile into water; `hint` is the direction it was painted in (flow is solved from the land). */
  water(x: number, z: number, hint = -1): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z);
    if (W.isPainted(x, z)) { if (hint >= 0) W.hint[i] = hint; return null; }
    this.clearSpansLandingAt(x, z);
    this.layOn(i); W.surf[i] = Surface.Water; W.hint[i] = hint; W.fence[i] = 0;
    this.clearCanal(x, z);
    return this.sweep(x, z);
  }

  /**
   * Tiles a water brush of width index `size` centred on tile (cx, cz) covers: one tile at size 0,
   * otherwise a rounded square. Wider brushes never climb above the centre tile's level.
   */
  brushTiles(cx: number, cz: number, size: number) {
    const W = this.world, r = WATER_R[size] ?? 0, out: [number, number][] = [], lv = W.level(cx, cz), k = Math.ceil(r);
    for (let dz = -k; dz <= k; dz++) for (let dx = -k; dx <= k; dx++) {
      const x = cx + dx, z = cz + dz;
      if (Math.hypot(dx, dz) > r || !W.hasLand(x, z) || W.level(x, z) > lv) continue;
      out.push([x, z]);
    }
    return out;
  }
  /** Paint water with the brush; returns swept plants, or null if nothing changed. */
  paint(cx: number, cz: number, size: number, hint = -1): Rec[] | null {
    let changed = false;
    const out: Rec[] = [];
    for (const [x, z] of this.brushTiles(cx, cz, size)) { const r = this.water(x, z, hint); if (r) { changed = true; out.push(...r); } }
    return changed ? out : null;
  }

  // ---------- planting ----------
  /**
   * Plant a quarter of a meadow tile (`q`, see plantIn; `kind`: PLANT_GRASS tall grass, PLANT_FLOWER flowers; one
   * replaces the other). Only bare meadow takes it: not a path, gravel, a field, water or rock, nor under a building
   * or a bridge. Trees and the like standing there stay. Returns [] (nothing is swept), or null if nothing changed.
   */
  plant(x: number, z: number, q: number, kind: number): Rec[] | null {
    const W = this.world;
    if (!W.inBounds(x, z) || !W.hasLand(x, z) || W.surface(x, z) !== Surface.Grass || W.isCanal(x, z) || W.bridge[W.idx(x, z)] || this.building(x, z)) return null;
    const i = W.idx(x, z), v = plantWith(W.plant[i], q, kind);
    if (W.plant[i] === v) return null;
    W.plant[i] = v;
    return [];
  }

  // ---------- raked gravel ----------
  /** Lay raked gravel (karesansui) on a dry tile; grass plants on it go, rocks and ornaments stay. */
  gravel(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || W.isWater(x, z) || this.building(x, z) || W.bridge[W.idx(x, z)] || W.isGravel(x, z)) return null;
    this.layOn(W.idx(x, z)); W.surf[W.idx(x, z)] = Surface.Gravel;
    this.clearCanal(x, z);
    return this.sweep(x, z, IN_GRAVEL);
  }

  // ---------- ground: meadow, rock (and water, above) ----------
  /**
   * Paint a tile's ground. Bare ground (meadow, rock, painted water) is replaced; under a path, gravel or a field the
   * ground beneath changes and what's laid on it stays (a path across rock, for Erase to take back to rock). Water
   * turned to dry ground waits on the bridge check, as erasing it did. Returns the plants it cleared (rock: nothing
   * grows in it; stones and ornaments stay), or null if nothing changed.
   */
  ground(x: number, z: number, to: Surface.Grass | Surface.Rock): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
    const i = W.idx(x, z), from = W.surf[i];
    if (from === Surface.Water) { this.pathProblem = null; if (!this.eraseSurface(x, z, to)) return null; }
    else if (from === Surface.Grass || from === Surface.Rock) { if (from === to) return null; W.surf[i] = to; if (to === Surface.Rock) W.plant[i] = 0; }
    else if (W.ground[i] === to) return null; // (laid on it already)
    W.ground[i] = to;
    if (to === Surface.Grass) return [];
    W.canal[i] |= W.canal[i] & CANAL ? CANAL_STONE : 0; // a canal through rock is cut in stone
    return this.sweep(x, z, IN_GRAVEL);
  }
  rock(x: number, z: number) { return this.ground(x, z, Surface.Rock); }
  meadow(x: number, z: number) { return this.ground(x, z, Surface.Grass); }

  /** Make a dry tile a rice paddy; whatever stood on it is cleared (a field is all paddy). */
  paddy(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || W.isWater(x, z) || this.building(x, z) || W.bridge[W.idx(x, z)] || W.isPaddy(x, z)) return null;
    this.layOn(W.idx(x, z)); W.surf[W.idx(x, z)] = Surface.Paddy; W.fence[W.idx(x, z)] = 0;
    this.clearCanal(x, z);
    // a fresh field: no bund left on its edges from a field that stood here before
    for (const [dx, dz] of DIRS) { const e = W.bundEdge(x, z, x + dx, z + dz); if (e) W.bund[e[0]] &= ~e[1]; }
    return this.sweep(x, z);
  }

  // ---------- irrigation canals ----------
  /**
   * Run a canal onto a dry tile (earth-banked, or stone-lined), joined to the tile the stroke came from when that's
   * a canal beside it. It may cross a path (a plank bridge carries the path over), not water, a field, gravel, a
   * bridge or a building. Returns the plants it cleared, or null if nothing changed.
   */
  canal(x: number, z: number, stone: boolean, from?: readonly [number, number]): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || W.isWater(x, z) || W.isPainted(x, z) || W.isPaddy(x, z) || W.isGravel(x, z) || W.bridge[W.idx(x, z)] || this.building(x, z)) return null;
    const i = W.idx(x, z), was = W.canal[i];
    stone ||= W.isRock(x, z); // (cut into rock: stone-lined, whichever canal was drawn)
    W.canal[i] = (was & ~CANAL_STONE) | CANAL | (stone ? CANAL_STONE : 0); W.plant[i] = 0;
    const e = from && W.isCanal(from[0], from[1]) ? W.canalEdge(x, z, from[0], from[1]) : null;
    let joined = false;
    if (e && !(W.canal[e[0]] & e[1])) { W.canal[e[0]] |= e[1]; joined = true; }
    if (W.canal[i] === was && !joined) return null;
    return was & CANAL ? [] : this.sweep(x, z, W.fence[i] ? UNDER_FENCE : []);
  }
  /** Take the canal off a tile, and its joins to the tiles beside. */
  clearCanal(x: number, z: number) {
    const W = this.world;
    if (!W.inBounds(x, z) || !W.canal[W.idx(x, z)]) return false;
    for (const [dx, dz] of DIRS) { const e = W.canalEdge(x, z, x + dx, z + dz); if (e) W.canal[e[0]] &= ~e[1]; }
    W.canal[W.idx(x, z)] = 0;
    return true;
  }

  // ---------- rice bunds ----------
  /**
   * The two tiles either side of a grid line between two neighbouring grid corners (corner (i, j) is the corner of
   * tile (i, j) toward -x and -z), or null when the corners aren't neighbours.
   */
  static bundSides(a: readonly [number, number], b: readonly [number, number]): [[number, number], [number, number]] | null {
    const dx = b[0] - a[0], dz = b[1] - a[1], i = Math.min(a[0], b[0]), j = Math.min(a[1], b[1]);
    if (Math.abs(dx) + Math.abs(dz) !== 1) return null;
    return dx ? [[i, j - 1], [i, j]] : [[i - 1, j], [i, j]];
  }
  /** Can a bund stand on this grid line: between two paddy tiles of one field, on one level? */
  canBund(a: readonly [number, number], b: readonly [number, number]) {
    const W = this.world, s = Editor.bundSides(a, b);
    return !!s && s.every(([x, z]) => W.inBounds(x, z) && W.isPaddy(x, z)) && W.level(...s[0]) === W.level(...s[1]);
  }
  /** Is there a bund on this grid line? */
  hasBund(a: readonly [number, number], b: readonly [number, number]) {
    const s = Editor.bundSides(a, b);
    return !!s && this.world.bundBetween(s[0][0], s[0][1], s[1][0], s[1][1]);
  }
  /** Raise (or take away) a bund on the grid line between two neighbouring corners. True if it changed. */
  bund(a: readonly [number, number], b: readonly [number, number], on: boolean) {
    const W = this.world, s = Editor.bundSides(a, b);
    if (!s || (on && !this.canBund(a, b)) || this.hasBund(a, b) === on) return false;
    const e = W.bundEdge(s[0][0], s[0][1], s[1][0], s[1][1]);
    if (!e) return false;
    if (on) W.bund[e[0]] |= e[1]; else W.bund[e[0]] &= ~e[1];
    return true;
  }

  // ---------- fences ----------
  /** Put a fence post on a tile (rails to neighbouring posts are drawn automatically). */
  fence(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z) || W.isWater(x, z) || W.hasFence(x, z)) return null;
    W.fence[W.idx(x, z)] = 1;
    return this.sweep(x, z, UNDER_FENCE);
  }

  // ---------- terrain ----------
  /** Set a tile's ground level (water on it moves with the land). Buildings' tiles are left alone. */
  setLevel(x: number, z: number, lv: number) {
    const W = this.world;
    lv = Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, lv));
    if (!W.hasLand(x, z) || this.building(x, z) || W.level(x, z) === lv) return false;
    W.h[W.idx(x, z)] = lv;
    return true;
  }

  /** Round brush footprint, clipped to the world grid. */
  private roundTiles(cx: number, cz: number, size: number, include: (x: number, z: number) => boolean) {
    const r = WATER_R[size] ?? 0, reach = Math.ceil(r), out: BridgeTile[] = [];
    for (let dz = -reach; dz <= reach; dz++) for (let dx = -reach; dx <= reach; dx++) {
      const x = cx + dx, z = cz + dz;
      if (dx * dx + dz * dz <= r * r && this.world.inBounds(x, z) && include(x, z)) out.push([x, z]);
    }
    return out;
  }

  landTiles(cx: number, cz: number, size: number) {
    return this.roundTiles(cx, cz, size, (x, z) => this.world.hasLand(x, z));
  }

  emptyTiles(cx: number, cz: number, size: number) {
    return this.roundTiles(cx, cz, size, (x, z) => !this.world.hasLand(x, z));
  }

  eraseTiles(cx: number, cz: number, size: number) {
    return this.roundTiles(cx, cz, size, (x, z) => this.world.hasLand(x, z) || !!deckCode(this.world, x, z));
  }

  /** Remove a tile and everything placed on it except buildings, which block terrain edits. */
  removeLand(x: number, z: number): Rec[] | null {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return null;
    const removed = this.sweep(x, z), i = W.idx(x, z);
    this.clearSpansLandingAt(x, z);
    // (its ground is kept: restored, a tile of rock comes back rock)
    const base = W.surf[i] === Surface.Rock ? Surface.Rock : W.surf[i] === Surface.Grass ? Surface.Grass : W.baseOf(x, z);
    W.land[i] = 0; W.surf[i] = base; W.ground[i] = base; W.fence[i] = 0; W.hint[i] = -1; W.plant[i] = 0;
    this.clearCanal(x, z);
    return removed;
  }

  /** Restore a removed tile at its previous level. Its cleared features stay cleared. */
  restoreLand(x: number, z: number) {
    const W = this.world;
    if (!W.inBounds(x, z) || W.hasLand(x, z)) return false;
    W.land[W.idx(x, z)] = 1;
    return true;
  }

  /** Return a tile to the default level and clear old smooth-height samples there. */
  flattenLevel(x: number, z: number) {
    const W = this.world;
    if (!W.hasLand(x, z) || this.building(x, z)) return false;
    let changed = this.setLevel(x, z, 0);
    for (let gz = z * K; gz <= (z + 1) * K; gz++) for (let gx = x * K; gx <= (x + 1) * K; gx++) {
      const i = gz * HN + gx;
      if (W.hill[i] !== 0) { W.hill[i] = 0; changed = true; }
    }
    return changed;
  }

  eraseBridge(x: number, z: number, direction?: number) {
    const W = this.world, before = W.bridge.slice(), kinds = W.bridgeKind.slice();
    this.bridgeProblem = null;
    this.bridgeSections([x, z], direction).forEach(route => this.clearBridgeSection(route));
    // Removing a junction can merge runs and relocate their bearing stations. Validate what remains.
    if (needsBridgeSupportValidation(W)) {
      const draft = this.bridgeDraft ??= new World();
      draft.copyBridgeTerrain(W); draft.updatePlateau(); draft.resettle(); draft.updatePlateau();
      this.bridgeProblem = bridgeSupportProblem(draft);
      if (this.bridgeProblem) { W.bridge.set(before); W.bridgeKind.set(kinds); return false; }
    }
    return before.some((code, i) => code !== W.bridge[i]);
  }

  // ---------- erase ----------
  /**
   * Remove the land feature on a tile: fence, else bund, bridge, canal, path, gravel, then paddy. Not the ground
   * (meadow, water, rock): that changes only by painting another ground over it.
   */
  erase(wx: number, wz: number, onlyPeek = false, preferGround = false): string | null {
    this.pathProblem = null;
    const W = this.world, [x, z] = W.tileAt(wx, wz);
    if (!W.inBounds(x, z)) return null;
    const i = W.idx(x, z);
    if (W.fence[i]) { if (!onlyPeek) W.fence[i] = 0; return 'fence'; }
    // a bund in a rice field, near the cursor: it goes before the field itself
    if (W.isPaddy(x, z)) {
      const fx = wx + HALF - x, fz = wz + HALF - z;
      const near = ([[1 - fx, x + 1, z], [fx, x - 1, z], [1 - fz, x, z + 1], [fz, x, z - 1]] as const).filter(([d, nx, nz]) => d < 0.25 && W.bundBetween(x, z, nx, nz)).sort((p, q) => p[0] - q[0])[0];
      if (near) {
        if (!onlyPeek) { const e = W.bundEdge(x, z, near[1], near[2])!; W.bund[e[0]] &= ~e[1]; }
        return 'bund';
      }
    }
    if (W.bridge[i] && !preferGround) {
      if (!onlyPeek && !this.eraseBridge(x, z)) return null;
      return 'bridge';
    }
    // a canal goes before the path it crosses
    if (W.isCanal(x, z)) { if (!onlyPeek) this.clearCanal(x, z); return 'canal'; }
    if (W.isPath(x, z)) return onlyPeek || this.erasePath(x, z) ? 'path' : null;
    // what was planted on the meadow (the meadow itself stays)
    if (W.plant[i]) { if (!onlyPeek) W.plant[i] = 0; return 'plants'; }
    const surface = W.isGravel(x, z) ? 'gravel' : W.isPaddy(x, z) ? 'paddy' : null;
    if (surface) return onlyPeek || this.eraseSurface(x, z) ? surface : null;
    return null;
  }
}


import { TUNE } from '../tune';
import { BridgeKind, bridgeKind, bridgeJunctions, DECK_HALF, DECK_THICKNESS, LANDING, bridgeLanding, deckCode, joinedDeck, linkBit, offsetTile, straightDeck, type DeckProfile } from './bridges';
import { DEPTH, DIRS, HALF, type World } from './world';
import { spanHasRoad } from './bridgeArch';
import { pathClearance } from './pathClearance';
import { timberBridgeArch, type TimberArch } from './timberBridgeArch';
import { junctionPlatforms } from './bridgeJunctions';

/**
 * Bridge substructure, laid out from the same deck heights the bridge mesh uses. Modelled on braced timber
 * trestles: square towers of posts, X-braced on every face of every storey, with through-ties at the storey
 * lines, a two-layer cap beam under the deck and stringers running from support to support.
 *
 * Rules:
 * - A lower road selects continuous timber arch ribs across the whole straight span, seated at both ends.
 *   Their shared curve clears the complete walking ribbon, including joined/wide path tiles.
 * - Without a lower road a straight span never goes more than `TUNE.bridges.maxSpan` tiles
 *   unsupported: it gets ceil(length / maxSpan) - 1 supports, evenly spaced from its own two ends, so an
 *   edit elsewhere never moves them. Each support finds its own footing (sliding up to 0.4 tiles); one that
 *   can't stand is left out without disturbing the others.
 * - Every bend or junction gets a four-post tower under its level centre.
 * - Height picks the form: no support below MIN_CLEAR, a single braced bent up to TOWER_HEIGHT, a tower of
 *   two rows above that, deeper when very tall, with its outer legs splayed for a broader base.
 * - Width picks the posts: one line under each deck edge and one under each seam between joined lanes.
 * - What lies below picks the footing: a stone plinth per leg on dry ground or in shallow water (each at its
 *   own height on a slope), a tapered stone pier with pointed ends in open water, and legs that run down
 *   into the clouds past the island's edge. A path below gets an opening: no bracing below head height.
 */

export type PathClearance = (x: number, z: number, radius: number) => boolean;
export interface Point { x: number; y: number; z: number }
export type Segment = [Point, Point];
/** A post from its foot (on its plinth, pier, riverbed or in the clouds) to its top, with iron bands at `bands` heights. */
export interface Leg { foot: Point; top: Point; plinthBase?: number; bands: number[] }
/** A stone pier: a tapered block whose long axis (ax, az) runs across the deck, with pointed ends. */
export interface Pier { x: number; z: number; ax: number; az: number; length: number; width: number; base: number; top: number }
/** Caps are given at the top of the cap stack; `halfWidth` past the deck's edges. Sills are single beams under
 * the planks of a low crossing on piles, given at their centre. */
export interface Tower { legs: Leg[]; caps: Segment[]; sills: Segment[]; bolsters: Segment[]; braces: Segment[]; ties: Segment[]; pier?: Pier; junction?: boolean }
interface Abutment { x: number; z: number; deck: number; center: number; slopeLength: number; direction: number; width: number }

/** The layers under the planks, top to bottom: stringers, then a two-layer cap beam on the posts. */
export const STRINGER = { width: 0.08, height: 0.09 };
export const CAP = { upper: 0.12, lower: 0.08, reach: 0.1 };
export const capTop = (deck: number) => deck - DECK_THICKNESS / 2 - STRINGER.height;
const legTop = (deck: number) => capTop(deck) - CAP.upper - CAP.lower;

/** Clear height (cap to footing) below which a deck needs no support, and above which a bent becomes a tower. */
const MIN_CLEAR = 0.4, TOWER_HEIGHT = 1.4, TALL = 3;
/** Distance between a tower's two rows of posts, and its usual storey height. */
const TOWER_DEPTH = 0.44, TALL_DEPTH = 0.6, STOREY = 1.0;
/** Below this height a storey gets ties but no X-brace. */
const MIN_BRACED = 0.35;
const HEADROOM = 1.0, FOOT_HALF = 0.12, SHIFTS = [0, -0.2, 0.2, -0.4, 0.4];
/** Offsets a single foot may take across the deck (negative = toward the middle) to find footing. */
const FOOT_STEPS = [0, -0.08, -0.16, 0.12, 0.22, 0.32];
const FOOTPRINT = [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** Inset of the edge posts from the deck's edge. */
const EDGE_INSET = 0.08;
/** Braces sit on the outside face of the posts. */
const BRACE_OFFSET = 0.075;
/** Piles stand just outside the deck's edges, their heads a little above the planks; a sill under the planks joins them. */
const PILE_OUT = 0.07, PILE_HEAD = 0.03, SILL = 0.07;
/** Piles carry only a deck just above the water; a higher arch carries itself. */
const PILE_MAX = 0.45;

type Stand = { kind: 'plinth'; base: number; top: number } | { kind: 'water'; bed: number; surface: number } | { kind: 'void' };

/** What a post at this point would stand on, or undefined where it can't stand. */
function standAt(W: World, x: number, z: number, pathAt: PathClearance): Stand | undefined {
  const [tx, tz] = W.tileAt(x, z);
  if (!W.hasLand(tx, tz) || !W.onDrawnLand(x, z)) {
    // Past the island's edge the post runs into the clouds, clear of the rock lip that rolls out below the grass.
    return FOOTPRINT.every(([dx, dz]) => !W.onDrawnLand(x + dx * 0.28, z + dz * 0.28)) ? { kind: 'void' } : undefined;
  }
  if (W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz) || pathAt(x, z, FOOT_HALF + 0.06)) return;
  const surface = W.waterAt(x, z);
  if (Number.isFinite(surface) && W.wetAt(x, z) > 0.3) {
    // A waterfall or a steep stream is no place for a pier.
    const fall = Math.abs(W.waterAt(x + 0.2, z) - W.waterAt(x - 0.2, z)) + Math.abs(W.waterAt(x, z + 0.2) - W.waterAt(x, z - 0.2));
    if (!(fall < 0.25)) return;
    const bed = W.heightAt(x, z);
    return surface - bed < 0.12 ? { kind: 'plinth', base: bed - 0.09, top: Math.max(bed + 0.13, surface + 0.05) } : { kind: 'water', bed, surface };
  }
  let low = Infinity, high = -Infinity;
  for (const [dx, dz] of FOOTPRINT) {
    const wx = x + dx * FOOT_HALF, wz = z + dz * FOOT_HALF, [fx, fz] = W.tileAt(wx, wz);
    if (!W.hasLand(fx, fz) || W.rimDistance(fx, fz, wx, wz) < 0.16) return;
    const y = W.groundAt(wx, wz);
    low = Math.min(low, y);
    high = Math.max(high, y);
  }
  if (high - low > 0.55) return;
  return { kind: 'plinth', base: low - 0.09, top: Math.max(low + 0.11, high + 0.04) };
}

/** A support's frame: its centre, the span direction (a) and the across direction (s), in world units. */
interface Frame {
  x: number; z: number; ax: number; az: number; sx: number; sz: number;
  /** Row offsets along the span, and post-line offsets across it. */
  rows: number[]; lines: number[];
  /** Deck height at a row offset. */
  deckAt: (row: number) => number;
  /** Half the deck's width, for the cap beam. */
  halfWidth: number;
  /** Bends and junctions have no stringers, so their towers carry short beams between the rows instead. */
  bolsters: boolean;
}

interface Built { tower: Tower; clear: number; overVoid: boolean }

function buildTower(W: World, f: Frame, pathAt: PathClearance, walkingGround: (x: number, z: number) => number): Built | undefined {
  const at = (row: number, line: number) => ({ x: f.x + f.ax * row + f.sx * line, z: f.z + f.az * row + f.sz * line });
  const tops = f.rows.map(row => legTop(f.deckAt(row)));
  const outerLine = Math.max(...f.lines.map(Math.abs)), outerRow = Math.max(...f.rows.map(Math.abs));

  const stand = (batter: number) => {
    const feet: { x: number; z: number }[][] = [], stands: Stand[][] = [];
    for (const row of f.rows) {
      const rowFeet: { x: number; z: number }[] = [], rowStands: Stand[] = [];
      for (const line of f.lines) {
        // Only the outer posts splay; the base grows broader as the tower gets taller.
        const across = Math.abs(line) === outerLine ? Math.sign(line) * batter : 0;
        const along = f.rows.length > 1 ? Math.sign(row) * batter * 0.6 : 0;
        // A foot on a cliff lip steps back onto the ground or out past the rock, leaning its post a little.
        const outward = Math.sign(line) || 1;
        let found: { foot: { x: number; z: number }; stand: Stand } | undefined;
        for (const step of FOOT_STEPS) {
          const foot = at(row + along, line + across + outward * step), stand = standAt(W, foot.x, foot.z, pathAt);
          if (stand) { found = { foot, stand }; break; }
        }
        if (!found) return;
        rowFeet.push(found.foot);
        rowStands.push(found.stand);
      }
      feet.push(rowFeet);
      stands.push(rowStands);
    }
    return { feet, stands };
  };
  const unbattered = stand(0);
  if (!unbattered) return;
  const all = unbattered.stands.flat();
  const inWater = all.some(s => s.kind === 'water'), overVoid = all.some(s => s.kind === 'void');
  if (inWater && overVoid) return;

  // A pier lifts every post onto one level just above the water.
  let pier: Pier | undefined, pierTop = -Infinity;
  if (inWater) {
    let base = Infinity;
    for (const s of all) {
      if (s.kind === 'water') { pierTop = Math.max(pierTop, s.surface + 0.18); base = Math.min(base, s.bed); }
      else if (s.kind === 'plinth') { pierTop = Math.max(pierTop, s.top); base = Math.min(base, s.base); }
    }
    const row = (Math.min(...f.rows) + Math.max(...f.rows)) / 2, c = at(row, 0);
    const rowSpread = Math.max(...f.rows) - Math.min(...f.rows), lineSpread = Math.max(...f.lines) - Math.min(...f.lines);
    pier = { x: c.x, z: c.z, ax: f.sx, az: f.sz, length: lineSpread + 0.34, width: rowSpread + 0.34, base: base - 0.15, top: pierTop };
  }
  const standTop = (s: Stand) => pier ? pierTop : s.kind === 'plinth' ? s.top : s.kind === 'void' ? -DEPTH : s.bed;
  const lowestTop = Math.min(...tops);
  const clear = lowestTop - Math.max(...all.map(standTop));
  const tallest = lowestTop - Math.min(...all.filter(s => s.kind !== 'void').map(standTop), overVoid ? -DEPTH : Infinity);
  // Too low for a pier: a crossing just above the water stands on piles instead.
  if (clear < MIN_CLEAR) return inWater ? buildPiles(W, f, pathAt) : undefined;

  // Splay a tall tower's outer posts slightly, unless that moves a foot somewhere it can't stand.
  const batter = pier ? 0 : Math.min(0.12, 0.025 * Math.min(tallest, 6));
  const layout = (batter > 0.04 && stand(batter)) || unbattered;
  const legs: Leg[][] = layout.feet.map((row, r) => row.map((foot, j) => {
    const s = layout.stands[r][j], top = at(f.rows[r], f.lines[j]);
    return {
      foot: { ...foot, y: standTop(s) }, top: { ...top, y: tops[r] },
      plinthBase: !pier && s.kind === 'plinth' ? s.base : undefined,
      bands: s.kind === 'void' ? [] : [standTop(s) + 0.1, standTop(s) + 0.17],
    };
  }));
  const flat = legs.flat();
  const solidTops = layout.stands.flat().filter(s => s.kind !== 'void').map(standTop);

  // Storey lines run down from the cap. Over solid ground they divide the height evenly and end just above the
  // highest footing; legs that run into the clouds keep their storeys until the fog hides them.
  const top = lowestTop - 0.03, lines = [top];
  if (solidTops.length) {
    const span = top - (Math.max(...solidTops) + 0.2), n = Math.max(1, Math.round(span / STOREY));
    for (let k = 1; k <= n; k++) lines.push(top - k * span / n);
  }
  if (overVoid) while (lines.at(-1)! - STOREY > -DEPTH + 0.6) lines.push(lines.at(-1)! - STOREY);

  const legAt = (leg: Leg, y: number): Point => {
    const t = (y - leg.foot.y) / (leg.top.y - leg.foot.y);
    return { x: leg.foot.x + (leg.top.x - leg.foot.x) * t, y, z: leg.foot.z + (leg.top.z - leg.foot.z) * t };
  };
  // Faces across the deck carry the X-braces; the short faces between a tower's rows only have ties,
  // so two braced faces seen together never read as a lattice.
  const faces: [Leg, Leg, boolean][] = [];
  for (const row of legs) for (let j = 1; j < row.length; j++) faces.push([row[j - 1], row[j], true]);
  if (legs.length > 1) for (let j = 0; j < legs[0].length; j++) faces.push([legs[0][j], legs[1][j], false]);

  const braces: Segment[] = [], ties: Segment[] = [];
  for (const [a, b, braced] of faces) {
    const bottom = Math.max(a.foot.y, b.foot.y) + 0.1;
    // A path under this face keeps its headroom clear of bracing and ties.
    let floor = bottom;
    for (let i = 1; i < 10; i++) {
      const t = i / 10, x = a.foot.x + (b.foot.x - a.foot.x) * t, z = a.foot.z + (b.foot.z - a.foot.z) * t;
      if (pathAt(x, z, 0.1)) floor = Math.max(floor, walkingGround(x, z) + HEADROOM);
    }
    // Braces sit on the face's outside, away from the tower's centre.
    const mx = (a.top.x + b.top.x) / 2 - f.x, mz = (a.top.z + b.top.z) / 2 - f.z;
    let nx = -(b.top.z - a.top.z), nz = b.top.x - a.top.x;
    const length = Math.hypot(nx, nz) || 1;
    nx /= length; nz /= length;
    if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
    const out = (p: Point): Point => ({ x: p.x + nx * BRACE_OFFSET, y: p.y, z: p.z + nz * BRACE_OFFSET });
    for (let k = 0; k + 1 < lines.length; k++) {
      const upper = lines[k], lower = lines[k + 1];
      if (lower < floor) break;
      if (braced && upper - lower >= MIN_BRACED) {
        braces.push([out(legAt(a, upper)), out(legAt(b, lower))], [out(legAt(b, upper)), out(legAt(a, lower))]);
      }
      // The short faces between rows tie every other storey, and at the bottom, so a tall tower's sides
      // don't read as ladders.
      const lowest = k + 2 >= lines.length || lines[k + 2] < floor;
      if (lower < top - 0.15 && (braced || (k + 1) % 2 === 0 || lowest)) ties.push([legAt(a, lower), legAt(b, lower)]);
    }
  }

  const caps: Segment[] = f.rows.map(row => {
    const reach = f.halfWidth + CAP.reach, y = capTop(f.deckAt(row));
    return [{ ...at(row, -reach), y }, { ...at(row, reach), y }];
  });
  const bolsters: Segment[] = [];
  if (f.bolsters && f.rows.length > 1) for (const line of f.lines) {
    const y = capTop(f.deckAt(0)) + STRINGER.height / 2;
    bolsters.push([{ ...at(-outerRow - 0.1, line), y }, { ...at(outerRow + 0.1, line), y }]);
  }
  return { tower: { legs: flat, caps, sills: [], bolsters, braces, ties, pier }, clear, overVoid };
}

/**
 * Piles for a crossing just above the water: one post outside each deck edge (and under each lane seam),
 * from the riverbed to a little above the planks, an iron band at the waterline, and a sill under the planks.
 */
function buildPiles(W: World, f: Frame, pathAt: PathClearance): Built | undefined {
  const at = (row: number, line: number) => ({ x: f.x + f.ax * row + f.sx * line, z: f.z + f.az * row + f.sz * line });
  const outer = Math.max(...f.lines.map(Math.abs));
  const lines = f.lines.map(line => Math.abs(line) === outer ? Math.sign(line) * (f.halfWidth + PILE_OUT) : line);
  const legs: Leg[] = [], sills: Segment[] = [];
  let surfaceTop = -Infinity;
  for (const row of f.rows) {
    const deck = f.deckAt(row);
    for (const line of lines) {
      const p = at(row, line), s = standAt(W, p.x, p.z, pathAt);
      if (!s || s.kind === 'void') return;
      const surface = W.waterAt(p.x, p.z), foot = s.kind === 'water' ? s.bed : s.base + 0.09;
      if (Number.isFinite(surface)) surfaceTop = Math.max(surfaceTop, surface);
      legs.push({ foot: { ...p, y: foot }, top: { ...p, y: deck + PILE_HEAD },
        bands: Number.isFinite(surface) ? [surface + 0.03] : [foot + 0.1] });
    }
    const y = deck - DECK_THICKNESS / 2 - SILL / 2, reach = f.halfWidth + PILE_OUT + 0.06;
    sills.push([{ ...at(row, -reach), y }, { ...at(row, reach), y }]);
  }
  const clear = Math.min(...f.rows.map(f.deckAt)) - surfaceTop;
  // The planks need some air above the water for piles to read, and no more than a low deck's worth.
  if (!(clear >= 0.1) || clear > PILE_MAX) return;
  return { tower: { legs, caps: [], sills, bolsters: [], braces: [], ties: [] }, clear, overVoid: false };
}

/** Decoration derived from the same deck heights used by the bridge mesh. */
export function bridgeSupports(W: World, profiles: ReadonlyMap<number, DeckProfile>, pathAt: PathClearance = pathClearance(W)) {
  const towers: Tower[] = [], stringers: Segment[] = [], abutments: Abutment[] = [], visited = new Set<DeckProfile>();
  const nodes = bridgeJunctions(W), inRun = (tile: [number, number], code: number) => bridgeKind(W, ...tile) === BridgeKind.Wood && !nodes.has(W.idx(...tile)) && deckCode(W, ...tile) === code;
  const arches: TimberArch[] = [], roadAt = pathClearance(W);
  let problem: string | null = null;
  const walkingGround = (x: number, z: number) => {
    const [tx, tz] = W.tileAt(x, z);
    return W.hasLand(tx, tz) ? W.groundAt(x, z) : -Infinity;
  };
  const maxSpan = Math.max(1, TUNE.bridges.maxSpan);

  for (const group of junctionPlatforms(W, profiles)) {
    if (bridgeKind(W,...group.tiles[0].tile)!==BridgeKind.Wood) continue;
    if (group.tiles.some(p=>W.isPath(...p.tile))) { problem ??= 'a lower road cannot pass through a wooden junction support; cross beneath a straight span'; continue; }
    const count=Math.max(1,Math.ceil(Math.max(group.width,group.depth)/2.5)), majorX=group.width>=group.depth;
    for(let i=0;i<count;i++) {
      let x=group.x+(majorX?(i-(count-1)/2)*group.width/count:0), z=group.z+(!majorX?(i-(count-1)/2)*group.depth/count:0);
      let width=majorX?group.width/count:group.width, depth=majorX?group.depth:group.depth/count;
      if(!group.rectangular) {
        const nearest=group.tiles.reduce((a,b)=>Math.hypot(a.tile[0]-HALF+0.5-x,a.tile[1]-HALF+0.5-z)<Math.hypot(b.tile[0]-HALF+0.5-x,b.tile[1]-HALF+0.5-z)?a:b);
        x=nearest.tile[0]-HALF+0.5;z=nearest.tile[1]-HALF+0.5;width=depth=DECK_HALF*2;
      }
      const row=Math.max(0.25,depth/2-EDGE_INSET), line=Math.max(0.25,width/2-EDGE_INSET);
      const built=buildTower(W,{x,z,ax:0,az:1,sx:1,sz:0,rows:[-row,row],lines:[-line,line],deckAt:()=>group.height,halfWidth:width/2,bolsters:true},pathAt,walkingGround);
      if(!built) { problem ??= 'the junction needs clear ground beneath its shared timber frame'; continue; }
      const tower=built.tower; tower.junction=true;
      if(built.clear<2.8) tower.braces=[];
      for(const leg of tower.legs) {
        const drop=Math.min(0.4,(leg.top.y-leg.foot.y)*0.35), reach=Math.min(0.3,width/4,depth/4);
        if(drop<0.10)continue;
        for(const axis of ['x','z'] as const) {
          const end={...leg.top,y:capTop(group.height)-0.04}; end[axis]+=Math.sign((axis==='x'?x:z)-leg.top[axis])*reach;
          tower.braces.push([{...leg.top,y:leg.top.y-drop},end]);
        }
      }
      if (i === 0) for(const p of group.tiles) DIRS.forEach(([dx,dz],d)=>{
        if(!(deckCode(W,...p.tile)&linkBit(d)))return;
        const other=offsetTile(p.tile,d), joined=group.ids.has(W.idx(...other));
        if(joined && d%2) return;
        const a={x:p.tile[0]-HALF+0.5,y:capTop(group.height)+STRINGER.height/2,z:p.tile[1]-HALF+0.5};
        tower.bolsters.push([a,{x:a.x+dx*(joined?1:0.68),y:a.y,z:a.z+dz*(joined?1:0.68)}]);
      });
      towers.push(tower);
    }
  }

  for (const deck of profiles.values()) {
    if (bridgeKind(W, ...deck.tile) === BridgeKind.Stone) continue;
    const { tile: [tx, tz] } = deck, code = deckCode(W, tx, tz);
    const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;

    // A cliff seat belongs to the bank, so it only extends a short way into the void.
    if (!W.hasLand(tx, tz)) DIRS.forEach(([dx, dz], d) => {
      if (!bridgeLanding(W, tx, tz, d)) return;
      const lateral = d < 2 ? 2 : 0;
      if (joinedDeck(W, profiles, deck, lateral + 1)) return;
      let lanes = 1, last = deck;
      while (joinedDeck(W, profiles, last, lateral)) {
        last = profiles.get(W.idx(...offsetTile(last.tile, lateral)))!;
        lanes++;
      }
      const side = (lanes - 1) / 2;
      abutments.push({ x: cx + dx * 0.5 + Math.abs(dz) * side, z: cz + dz * 0.5 + Math.abs(dx) * side,
        deck: deck.faces[d], center: deck.center, slopeLength: straightDeck(code) ? 0.5 : 0.5 - DECK_HALF,
        direction: d, width: lanes - 0.18 });
    });

    // Shared junction frames above already carry these tiles.
    if (nodes.has(W.idx(tx, tz))) continue;

    if (visited.has(deck)) continue;
    const along = code & linkBit(0) ? 0 : 2, across = along === 0 ? 2 : 0;
    if (inRun(offsetTile(deck.tile, along ^ 1), code)) continue;
    const run: DeckProfile[] = [];
    let next: DeckProfile | undefined = deck;
    while (next && inRun(next.tile, code)) {
      run.push(next);
      const tile = offsetTile(next.tile, along);
      next = W.inBounds(...tile) ? profiles.get(W.idx(...tile)) : undefined;
    }
    // Matched parallel spans share their supports. The end check avoids grouping lanes
    // that only share part of their length.
    let lanes = 1, lastLane = run;
    while (lastLane.every(profile => joinedDeck(W, profiles, profile, across))) {
      const adjacent = lastLane.map(profile => profiles.get(W.idx(...offsetTile(profile.tile, across)))!);
      if (inRun(offsetTile(adjacent[0].tile, along ^ 1), code) || inRun(offsetTile(adjacent.at(-1)!.tile, along), code)) break;
      adjacent.forEach(profile => visited.add(profile));
      lastLane = adjacent;
      lanes++;
    }

    const [dx, dz] = DIRS[along], [sx, sz] = DIRS[across];
    const L = run.length, laneCenter = (lanes - 1) / 2, halfWidth = DECK_HALF + laneCenter;
    // Each tile grades from its back face to its centre and on to its front face, as the deck is drawn,
    // so the substructure follows an arched span too.
    const heightAt = (u: number) => {
      const i = Math.max(0, Math.min(L - 1, Math.floor(u + 0.5)));
      const t = Math.max(0, Math.min(1, u - i + 0.5)), { faces, center } = run[i];
      return t < 0.5 ? faces[along ^ 1] + (center - faces[along ^ 1]) * t * 2 : center + (faces[along] - center) * (t * 2 - 1);
    };
    const point = (u: number, v: number) => ({ x: cx + dx * u + sx * (laneCenter + v), z: cz + dz * u + sz * (laneCenter + v) });
    // One post line under each deck edge and one under each seam between joined lanes.
    const lines = [-(halfWidth - EDGE_INSET)];
    for (let k = 1; k < lanes; k++) lines.push(k - 0.5 - laneCenter);
    lines.push(halfWidth - EDGE_INSET);

    // Stringers run under every post line, onto each landing.
    const start = bridgeLanding(W, ...run[0].tile, along ^ 1) ? -0.5 - LANDING + 0.05 : -0.5;
    const end = bridgeLanding(W, ...run[L - 1].tile, along) ? L - 0.5 + LANDING - 0.05 : L - 0.5;
    // A knot at every tile edge and centre, where the deck itself bends.
    const knots = [start, ...Array.from({ length: 2 * L + 1 }, (_, i) => i / 2 - 0.5).filter(u => u > start && u < end), end];
    for (const v of lines) for (let i = 1; i < knots.length; i++) {
      const [u0, u1] = [knots[i - 1], knots[i]];
      const y = (u: number) => capTop(heightAt(Math.max(-0.5, Math.min(L - 0.5, u)))) + STRINGER.height / 2;
      stringers.push([{ ...point(u0, v), y: y(u0) }, { ...point(u1, v), y: y(u1) }]);
    }

    const middle = (L - 1) / 2, centre = point(middle, 0);
    const frame = { x: centre.x, z: centre.z, direction: along, length: L, width: halfWidth * 2 };
    if (spanHasRoad(W, frame, roadAt)) {
      const built = timberBridgeArch(W, frame, lines, u => capTop(heightAt(middle + u)), roadAt);
      if (built.arch) arches.push(built.arch);
      else problem ??= built.problem ?? 'the timber arch cannot clear the road';
      continue;
    }

    // Supports at even spacing between the span's ends, each placed on its own.
    const count = Math.ceil(L / maxSpan - 1e-6) - 1;
    for (let k = 1; k <= count; k++) {
      const station = -0.5 + L * k / (count + 1);
      for (const shift of SHIFTS) {
        const u = station + shift;
        const frame = (rows: number[]): Frame => ({ ...point(u, 0), ax: dx, az: dz, sx, sz, rows, lines,
          deckAt: row => heightAt(u + row), halfWidth, bolsters: false });
        const fits = (rows: number[]) => u + Math.min(...rows) > -0.4 && u + Math.max(...rows) < L - 0.6;
        // Probe with a single bent: short supports stay bents, tall ones become towers.
        const bent = fits([0]) ? buildTower(W, frame([0]), pathAt, walkingGround) : undefined;
        let built = bent && bent.clear < TOWER_HEIGHT && !bent.overVoid ? bent : undefined;
        if (!built) {
          const depth = (bent?.clear ?? 0) > TALL || bent?.overVoid ? TALL_DEPTH : TOWER_DEPTH;
          const rows = [-depth / 2, depth / 2];
          built = (fits(rows) ? buildTower(W, frame(rows), pathAt, walkingGround) : undefined) ?? bent;
        }
        if (built) { towers.push(built.tower); break; }
      }
    }
  }
  return { towers, stringers, abutments, arches, problem };
}

import type { Dir } from './plan';

/**
 * What a house knows of where it stands: for each of its sides (0 front, 1 right, 2 back, 3 left, as it is turned),
 * what lies just past each tile along it, left to right seen from outside. Read by the world (Objects.houseSiteFor),
 * used by the plan (where the door goes, which walls get windows, which run up against a neighbour).
 *
 * - `path`: a path, `water`: water (or water just past a strip of bank), `garden`: raked gravel,
 *   trees or garden things close by, `rim`: the island's edge (no land), `step`: ground on another level,
 *   `house`: another townhouse, `building`: any other building, `open`: the rest.
 */
export type Edge = 'open' | 'path' | 'water' | 'garden' | 'rim' | 'step' | 'house' | 'building';
/** What a house opens up to (a veranda, shoji, paper windows): water and garden. */
export const isView = (e: Edge) => e === 'water' || e === 'garden';

/**
 * A place along a side where a mill's waterwheel can stand in the water (a mill only): its middle along the side
 * (world units from the lot's middle, left to right seen from outside), the water's surface relative to the floor
 * base, how fast it runs along the side there (signed), and, where higher water lies just upstream, where that
 * begins and how high it is (a flume brings it to the wheel).
 */
export interface WheelSpot { x: number; dy: number; flow: number; head?: { x: number; y: number } }

export interface SideSite {
  tiles: Edge[];
  /** Outside ground at each tile's centre, relative to this part's floor base (world units).
   * Surface and elevation are independent: a lower path is still a path. `water`: the water's surface there (a shrine's). */
  terrain?: { height: number; clear: boolean; stone?: boolean; water?: number }[];
  /**
   * A party wall: the whole side runs against one neighbouring townhouse lined up with this one (a left or right
   * side, the two fronts the same way). The houses then build up to the line between them, as a street does.
   */
  party: boolean;
  /** Where a mill's wheel can stand along this side, left to right (a mill only). */
  wheels?: WheelSpot[];
  /** Per tile: another building stands a tile further out (a kura then keeps to its half of the ground between). */
  crowded?: boolean[];
  /** Against another part of the same house that outranks this one: this part builds on in under its eaves (a wing). */
  join?: 'wing';
  /** Against other parts of the same house this one outranks: per tile, the storeys of the part standing there (0: none). */
  wing?: number[];
}
export interface HouseSite {
  /** Fitted contacts inside one generated notched lot. */
  fitted?: boolean;
  sides: [SideSite, SideSite, SideSite, SideSite];
  /**
   * The ground under this part: its floor's height above the house's (world units; a merged house's parts may stand
   * at different heights on a slope), and how far the ground under each of its tiles (i along the frontage, then j
   * toward the front) falls below that floor: built up with stone, or stilts.
   */
  base?: number;
  under?: number[];
  /** Storeys this part grows downward (its ground a full storey below the house's floor): 0 or 1. */
  extra?: number;
  /** Existing island growing conditions, in the same tile order as `under`. */
  environment?: { moisture: number; shade: number }[];
  /** Rice fields near it (a kura's): paddy tiles within reach, and how many of them are reaped in autumn. */
  paddy?: { rice: number; reaped: number };
  /** How many trees stand close round it (a shrine's). */
  trees?: number;
  /** How many houses stand within reach (a shrine's village). */
  houses?: number;
  /** The stoutest of them (a shrine's sacred tree): where its trunk is at `y` (world units, from the lot's middle in its own frame and from the floor base), and how thick there. */
  tree?: { x: number; y: number; z: number; r: number };
}

/** Water running slower than this along a wheel hardly turns it (still water, as a pond's). */
export const STILL = 0.12;
/** Changes only when something a house would show changed (it is rebuilt then). */
export const houseSiteKey = (s: HouseSite) => (s.fitted ? 'F' : '') + (s.under ? `${s.extra ?? 0}/${(s.base ?? 0).toFixed(2)}:${s.under.map((v) => v.toFixed(2)).join(',')};` : '') + s.sides.map((d) => (d.party ? 'P' : '') + (d.join ? 'J' : '') + (d.wing ? `W${d.wing.join('')}` : '') + (d.crowded?.some(Boolean) ? `C${d.crowded.map(Number).join('')}` : '')
  + (d.wheels ? 'W' + d.wheels.map((w) => `${w.x.toFixed(1)},${w.dy.toFixed(2)},${Math.abs(w.flow) < STILL ? 0 : Math.sign(w.flow)}${w.head ? `^${w.head.x.toFixed(1)},${w.head.y.toFixed(2)}` : ''}`).join(';') : '')
  + d.tiles.map((e) => e[0]).join('') + (d.terrain ? ':' + d.terrain.map((t) => `${t.height.toFixed(2)},${+t.clear},${+!!t.stone}${t.water === undefined ? '' : `~${t.water.toFixed(2)}`}`).join(';') : '')).join('|')
  + (s.environment ? '/' + s.environment.map((e) => `${e.moisture.toFixed(1)},${e.shade.toFixed(1)}`).join(';') : '')
  + (s.trees !== undefined ? `/T${Math.min(s.trees, 9)}` : '') + (s.tree ? `t${[s.tree.x, s.tree.y, s.tree.z, s.tree.r].map((v) => v.toFixed(2)).join()}` : '')
  + (s.houses !== undefined ? `/H${Math.min(s.houses, 12)}` : '')
  + (s.paddy ? `/R${s.paddy.rice},${s.paddy.reaped}` : '');


/** A house's sites, one per part (see Objects.houseSitesFor). */
export const isHouseSites = (s: unknown): s is HouseSite[] => Array.isArray(s);

/**
 * Each local side's direction in the world for a house turned `rot` quarter turns: the way along it (left to
 * right seen from outside) and the way out of it, as [x, z].
 */
export function sideAxes(rot: number, d: Dir) {
  const k = (rot + d) % 4;
  return { along: ([[1, 0], [0, -1], [-1, 0], [0, 1]] as const)[k], out: ([[0, 1], [1, 0], [0, -1], [-1, 0]] as const)[k] };
}

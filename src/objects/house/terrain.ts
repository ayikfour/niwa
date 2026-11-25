import { isDoor } from './openings';
import type { Dir } from './plan';
import type { HouseSite } from './site';
import type { TownPlan } from './town';

/** Site-responsive construction, all in the house's ken frame unless marked world units. */
export const STILTS_FROM = 0.8;
export const MAX_ACCESS_DROP = 1.65;
export interface AccessPlan {
  d: Dir; bay: number; x: number; w: number;
  landing: number;
  end: number;
  ground: number;
  /** A tread's outer edge and height; the final edge meets the outside ground. */
  steps: { from: number; to: number; top: number }[];
  surface: 'stone' | 'earth';
}
export type TerrainHouse = Pick<TownPlan, 'tw' | 'td' | 'fw' | 'fd' | 'scale' | 'cx' | 'cz' | 'hw' | 'hd' | 'plinth' | 'levels' | 'ground' | 'inset' | 'party' | 'joined' | 'site'>;

export function localTile(p: Pick<TerrainHouse, 'tw' | 'td' | 'scale'>, x: number, z: number) {
  const i = Math.max(0, Math.min(p.tw - 1, Math.floor(x * p.scale + p.tw / 2)));
  const j = Math.max(0, Math.min(p.td - 1, Math.floor(z * p.scale + p.td / 2)));
  return j * p.tw + i;
}
export const groundDrop = (p: Pick<TerrainHouse, 'tw' | 'td' | 'scale' | 'ground'>, x: number, z: number) =>
  (p.ground?.under[localTile(p, x, z)] ?? 0) / p.scale;

/** A point in a side's frame to the house's frame. */
export function sidePoint(p: Pick<TerrainHouse, 'cx' | 'cz' | 'hw' | 'hd'>, d: Dir, x: number, z: number): [number, number] {
  return d === 0 ? [p.cx + x, p.cz + p.hd + z] : d === 1 ? [p.cx + p.hw + z, p.cz - x]
    : d === 2 ? [p.cx - x, p.cz - p.hd - z] : [p.cx - p.hw - z, p.cz + x];
}
export function sideTile(p: Pick<TerrainHouse, 'tw' | 'td' | 'scale' | 'cx' | 'cz'>, d: Dir, x: number) {
  const n = d % 2 ? p.td : p.tw, offset = [p.cx, -p.cz, -p.cx, p.cz][d];
  return Math.max(0, Math.min(n - 1, Math.floor((x + offset) * p.scale + n / 2)));
}
export function canReach(site: HouseSite | undefined, d: Dir, t: number, floor: number) {
  const outside = site?.sides[d].terrain?.[t];
  return !outside || outside.clear && outside.height <= floor - 0.02 && outside.height >= -MAX_ACCESS_DROP;
}

/** Stone where the ground is close; timber only over the exposed, deeper portions. */
export function foundationCells(p: TerrainHouse) {
  const lip = (d: Dir) => p.party[d] || p.joined[d] ? 0 : 0.07;
  const x0 = p.cx - p.hw - lip(3), x1 = p.cx + p.hw + lip(1), z0 = p.cz - p.hd - lip(2), z1 = p.cz + p.hd + lip(0);
  const cells: { x0: number; x1: number; z0: number; z1: number; bottom: number; kind: 'stone' | 'timber'; damp: number }[] = [];
  for (let j = 0; j < p.td; j++) for (let i = 0; i < p.tw; i++) {
    // Legacy wings can build slightly beyond their own lot, under the main house's eaves.
    const a = i === 0 ? x0 : Math.max(x0, (i - p.tw / 2) / p.scale), b = i === p.tw - 1 ? x1 : Math.min(x1, (i + 1 - p.tw / 2) / p.scale);
    const c = j === 0 ? z0 : Math.max(z0, (j - p.td / 2) / p.scale), e = j === p.td - 1 ? z1 : Math.min(z1, (j + 1 - p.td / 2) / p.scale);
    if (b - a < 0.01 || e - c < 0.01) continue;
    const drop = p.ground?.under[j * p.tw + i] ?? 0, env = p.site?.environment?.[j * p.tw + i];
    cells.push({ x0: a, x1: b, z0: c, z1: e, bottom: -drop / p.scale, kind: drop > STILTS_FROM ? 'timber' : 'stone',
      damp: env ? Math.max(env.moisture, env.shade * 0.7) : 0 });
  }
  return cells;
}

export function planAccesses(p: TerrainHouse): AccessPlan[] {
  const out: AccessPlan[] = [];
  for (const d of [0, 1, 2, 3] as Dir[]) {
    const bays = p.levels[0].sides[d], len = d % 2 ? 2 * p.hd : 2 * p.hw, bw = len / bays.length;
    bays.forEach((b, bay) => {
      if (!b.hole || !isDoor(b.hole)) return;
      const x = -len / 2 + (bay + 0.5) * bw + b.hole.dx, t = sideTile(p, d, x);
      const edge = p.site?.sides[d], outside = edge?.terrain?.[t], [ix, iz] = sidePoint(p, d, x, 0);
      const inner = -groundDrop(p, ix, iz), room = Math.max(0.12, p.inset[d]);
      const useOutside = !!outside?.clear && (edge!.tiles[t] === 'path' || outside.height < -0.08);
      const ground = useOutside ? outside!.height / p.scale : inner;
      // The foot stays within the clear approach tile, and never extends into a second tile.
      const end = useOutside ? room + 0.5 / p.scale : Math.min(room - 0.02, 0.34);
      const landing = Math.min(0.28, end * 0.45), top = p.levels[0].floor - 0.025;
      const total = top - ground;
      const count = total > 0.12 / p.scale ? Math.min(12, Math.max(2, Math.ceil(total * p.scale / 0.17))) : 1;
      const steps = Array.from({ length: count }, (_, k) => ({ from: landing + (end - landing) * k / count,
        to: landing + (end - landing) * (k + 1) / count, top: top - total * (k + 1) / (count + 1) }));
      out.push({ d, bay, x, w: Math.min(bw - 0.06 - Math.abs(b.hole.dx) * 2, b.hole.w + 0.16), landing, end, ground, steps,
        surface: outside?.stone ? 'stone' : 'earth' });
    });
  }
  return out;
}

/** Each outer veranda post reaches the local ground, independently of the rest of the house. */
export function verandaSupports(p: Pick<TownPlan, 'veranda'> & TerrainHouse) {
  const v = p.veranda;
  if (!v) return [];
  const len = v.d % 2 ? 2 * p.hd : 2 * p.hw, bw = len / p.levels[0].sides[v.d].length;
  const x0 = -len / 2 + v.from * bw, x1 = -len / 2 + (v.to + 1) * bw, n = Math.max(1, Math.round((x1 - x0) / bw));
  return Array.from({ length: n + 1 }, (_, k) => {
    const x = x0 + 0.04 + (x1 - x0 - 0.08) * k / n, z = v.deep - 0.06;
    const [hx, hz] = sidePoint(p, v.d, x, z), drop = groundDrop(p, hx, hz);
    const outside = p.site?.sides[v.d].terrain?.[sideTile(p, v.d, x)];
    return { x, z, bottom: -drop, rail: Math.max(drop * p.scale, -(outside?.height ?? 0)) > 0.45 };
  });
}

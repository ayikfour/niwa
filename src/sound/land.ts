import type { Kind, Source } from './scape';

/**
 * What the land sounds of: its woods, water, fields and houses, gathered into places to be heard from. Read from the
 * game's own land and things (as plainly as it can be, so it can be tested without them).
 */
export interface Land {
  /** Tiles a side; tile (x, z) covers world [x - half, x - half + 1]. */
  n: number; half: number;
  isWater(x: number, z: number): boolean; isPaddy(x: number, z: number): boolean; isCanal(x: number, z: number): boolean;
  /** The way a tile's water runs (-1 still). */
  flowOf(x: number, z: number): number;
  level(x: number, z: number): number;
  /** Does the water on a tile fall, on a side: off the island, or to lower water. */
  spills(x: number, z: number, d: number): boolean; dropsInto(x: number, z: number, d: number): boolean;
}
export interface Thing {
  item: string; x: number; z: number;
  /** How much it's at what it does (0..1; 1 unless said): a wheel turning, a fire burning. */
  on?: number;
  tips?: () => number; open?: boolean; chimes?: boolean; feast?: number;
}
/** What a thing is to the ear: a tree (how big; whether it keeps its leaves), bamboo, a house, or only a roof. */
export type Voice = { tree: number; ever: boolean } | { bamboo: number } | 'house' | 'roof' | null;

const EVER = new Set(['pine', 'cedar']);
/** A single thing that's heard where it stands: what it is to the ear, how much of it there is, and how far it reaches from its middle. */
export type Single = { kind: Kind; k: number; r: number };
const SINGLE: Record<string, Single> = {
  jinja: { kind: 'shrine', k: 1, r: 2.2 }, shrine: { kind: 'shrine', k: 0.8, r: 1.4 },
  mill: { kind: 'mill', k: 1, r: 0.8 }, irrigationWheel: { kind: 'wheel', k: 0.75, r: 0.5 }, shishiOdoshi: { kind: 'shishi', k: 1, r: 0.5 }, tsukubai: { kind: 'tsukubai', k: 1, r: 0.5 },
  taimatsu: { kind: 'fire', k: 0.5, r: 0.3 }, kagaribi: { kind: 'fire', k: 0.8, r: 0.4 }, takibi: { kind: 'fire', k: 1, r: 0.5 }, noroshi: { kind: 'fire', k: 1, r: 0.6 },
};
export const singleOf = (item: string): Single | null => SINGLE[item] ?? (item.startsWith('shrine') ? { kind: 'shrine', k: 1, r: 2.2 } : null);

const NO_ROOF = new Set(['torii', 'toriiGate', 'well', 'riceRack', 'pondLanding', 'wisteriaArbor']);
export function voiceOf(item: string, spec: { category: string; canopy?: number }): Voice {
  if (item === 'bamboo') return { bamboo: 1 };
  if (item === 'sasa') return { bamboo: 0.3 };
  if (spec.canopy) return { tree: spec.canopy / 1.2, ever: EVER.has(item) };
  if (spec.category === 'House') return 'house';
  return (spec.category === 'Buildings' || spec.category === 'Shrine') && !NO_ROOF.has(item) ? 'roof' : null;
}

/** Side of the squares things are gathered in (tiles). */
const CELL = 4;
type Cell = { w: number; x: number; z: number; xx: number; ever: number };

export function readLand(land: Land, things: readonly Thing[], voice: (item: string) => Voice): Source[] {
  const { n, half } = land, C = Math.ceil(n / CELL), grid = new Map<string, (Cell | undefined)[]>();
  const put = (kind: string, x: number, z: number, w: number, ever = 0) => {
    const g = grid.get(kind) ?? grid.set(kind, []).get(kind)!, i = Math.min(C - 1, Math.max(0, Math.floor((z + half) / CELL))) * C + Math.min(C - 1, Math.max(0, Math.floor((x + half) / CELL)));
    const c = g[i] ??= { w: 0, x: 0, z: 0, xx: 0, ever: 0 };
    c.w += w; c.x += x * w; c.z += z * w; c.xx += (x * x + z * z) * w; c.ever += ever * w;
  };
  const out: Source[] = [];
  for (const t of things) {
    const one = singleOf(t.item);
    if (one) { const k = one.k * (t.on ?? 1); if (k > 0.02) out.push({ kind: one.kind, x: t.x, z: t.z, r: one.r, k, tips: t.tips, open: t.open, chimes: t.chimes, feast: t.feast }); }
    const v = voice(t.item); if (!v) continue;
    if (v === 'house') { put('village', t.x, t.z, 1); put('roof', t.x, t.z, 1); } else if (v === 'roof') put('roof', t.x, t.z, 1);
    else if ('tree' in v) put('forest', t.x, t.z, v.tree, v.ever ? 1 : 0); else put('bamboo', t.x, t.z, v.bamboo);
  }
  for (let tz = 0; tz < n; tz++) for (let tx = 0; tx < n; tx++) {
    const x = tx - half + 0.5, z = tz - half + 0.5;
    if (land.isPaddy(tx, tz)) put('paddy', x, z, 1);
    if (land.isCanal(tx, tz)) put('brook', x, z, 0.3);
    if (!land.isWater(tx, tz)) continue;
    put(land.flowOf(tx, tz) >= 0 ? 'brook' : 'pond', x, z, 1);
    for (let d = 0; d < 4; d++) {
      const [dx, dz] = DIRS[d];
      if (land.spills(tx, tz, d)) put('fall', x + dx * 0.5, z + dz * 0.5, 1.5);
      else if (land.dropsInto(tx, tz, d)) put('fall', x + dx * 0.5, z + dz * 0.5, land.level(tx, tz) - land.level(tx + dx, tz + dz));
    }
  }
  for (const [kind, cells] of grid) for (let i = 0; i < C * C; i++) {
    const c = cells[i]; if (!c) continue;
    // (what stands in the squares around adds to it: a wood is more than its trees)
    let by = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) { const u = i % C + a, v = Math.floor(i / C) + b; if ((a || b) && u >= 0 && v >= 0 && u < C && v < C) by += cells[v * C + u]?.w ?? 0; }
    const x = c.x / c.w, z = c.z / c.w, k = 1 - Math.exp(-(c.w + by * LEAN) / ENOUGH[kind as keyof typeof ENOUGH]);
    out.push({ kind: kind as Source['kind'], x, z, r: 0.6 + Math.sqrt(Math.max(0, c.xx / c.w - x * x - z * z)) * 1.3, k, ever: c.ever / c.w });
  }
  return out;
}
/** As World's. */
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** How much a square's neighbours count toward it, and how much of each there is when there's plenty. */
const LEAN = 0.2, ENOUGH = { forest: 1.8, bamboo: 2, village: 1.6, roof: 0.7, paddy: 4, brook: 2, pond: 5, fall: 0.9 };

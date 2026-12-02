/**
 * A house's footprint as blocks: rectangles of tiles in the house's own frame (i along its frontage, j toward its
 * front), each with its storeys. New houses use one block; older saved houses may contain several
 * joined blocks. The footprint is the blocks' union. A single lot gets its seeded ranges from massing.ts;
 * older joined unions are cut into rectangles (parts),
 * the highest and largest one the main house, the rest its wings. Pure: shared by the world, the plan and the audit.
 */
export interface Block { i: number; j: number; w: number; d: number; h: number }
/** A rectangle of the union to build as one body: its storeys, and its rank (0: the main house); or a court left open. */
export interface Part extends Block { rank: number; court?: boolean }

export const STOREYS = [1, 3] as const, SIDE = [2, 6] as const;
const clampInt = (v: number | undefined, [lo, hi]: readonly [number, number], dflt: number) =>
  v === undefined || !Number.isFinite(v) ? dflt : Math.max(lo, Math.min(hi, Math.round(v)));

/** A record's size when it has no blocks yet: frontage, depth and storeys (the townhouse's; a kura has its own), and the shortest and longest a side of it may be (absent: SIDE's). */
export interface BlockDefaults { w: number; d: number; h: number; least?: number; longest?: number }
const TOWN_DEFAULTS: BlockDefaults = { w: 3, d: 3, h: 2 };
/**
 * A record's blocks: its own, or the one block its storeys (`h`) and frontage (`s`) make, `dflt.d` deep (absent:
 * the item's defaults, `dflt`; a townhouse's: two storeys, three tiles by three).
 */
export function blocksOf(r: { h?: number; s?: number; b?: number[] }, dflt: BlockDefaults = TOWN_DEFAULTS): Block[] {
  if (r.b && r.b.length >= 5 && r.b.length % 5 === 0) {
    const out: Block[] = [], side = [dflt.least ?? SIDE[0], dflt.longest ?? SIDE[1]] as const;
    for (let k = 0; k < r.b.length; k += 5) out.push({
      i: Math.round(r.b[k]), j: Math.round(r.b[k + 1]), w: clampInt(r.b[k + 2], side, 3), d: clampInt(r.b[k + 3], side, 3), h: clampInt(r.b[k + 4], STOREYS, 2),
    });
    return normalize(out);
  }
  return [{ i: 0, j: 0, w: clampInt(r.s, SIDE, dflt.w), d: dflt.d, h: clampInt(r.h, STOREYS, dflt.h) }];
}
export const packBlocks = (bs: Block[]) => normalize(bs).flatMap((b) => [b.i, b.j, b.w, b.d, b.h]);

/** Shifted so the union's corner is at (0, 0). */
export function normalize(bs: Block[]): Block[] {
  const mi = Math.min(...bs.map((b) => b.i)), mj = Math.min(...bs.map((b) => b.j));
  return bs.map((b) => ({ ...b, i: b.i - mi, j: b.j - mj }));
}
/** The union's bounding box (tiles), and its offset when the blocks aren't normalized. */
export function bounds(bs: Block[]) {
  const i0 = Math.min(...bs.map((b) => b.i)), j0 = Math.min(...bs.map((b) => b.j));
  const i1 = Math.max(...bs.map((b) => b.i + b.w)), j1 = Math.max(...bs.map((b) => b.j + b.d));
  return { i0, j0, W: i1 - i0, D: j1 - j0 };
}

/** The union as a grid (W × D) of the storeys standing on each tile (0: outside the house). */
export function grid(bs: Block[]) {
  const { i0, j0, W, D } = bounds(bs), h = new Int8Array(W * D);
  for (const b of bs) for (let j = b.j; j < b.j + b.d; j++) for (let i = b.i; i < b.i + b.w; i++) {
    const k = (j - j0) * W + (i - i0);
    h[k] = Math.max(h[k], b.h);
  }
  return { W, D, h, at: (i: number, j: number) => (i < 0 || j < 0 || i >= W || j >= D ? 0 : h[j * W + i]) };
}

/** Is the union one piece (every tile reaches every other through shared edges)? */
export function connected(bs: Block[]) {
  const { W, D, h } = grid(bs), seen = new Uint8Array(W * D), start = h.findIndex((v) => v > 0);
  if (start < 0) return false;
  const stack = [start];
  seen[start] = 1;
  while (stack.length) {
    const k = stack.pop()!, i = k % W, j = (k / W) | 0;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = i + di, y = j + dj, q = y * W + x;
      if (x < 0 || y < 0 || x >= W || y >= D || !h[q] || seen[q]) continue;
      seen[q] = 1; stack.push(q);
    }
  }
  return h.every((v, k) => !v || seen[k]);
}

/**
 * The union cut into rectangles to build, as few as it can: again and again the largest rectangle left over (ties:
 * nearer the corner). Each part takes the storeys most of its tiles have (ties: the more), and the parts are
 * ranked by storeys and size (rank 0: the main house). Coordinates are the normalized union's.
 */
export function partition(bs: Block[]): Part[] {
  const ring = courtyard(bs);
  if (ring) return ring;
  const g = grid(normalize(bs)), left = Uint8Array.from(g.h, (v) => (v ? 1 : 0)), parts: Block[] = [];
  const { W, D } = g;
  while (left.some((v) => v)) {
    let best: Block | null = null;
    for (let j0 = 0; j0 < D; j0++) for (let i0 = 0; i0 < W; i0++) {
      if (!left[j0 * W + i0]) continue;
      // widest run on each row down from (i0, j0), narrowing as it goes
      let wMax = W - i0;
      for (let j = j0; j < D; j++) {
        let w = 0;
        while (w < wMax && left[j * W + i0 + w]) w++;
        if (!w) break;
        wMax = w;
        if (!best || w * (j - j0 + 1) > best.w * best.d) best = { i: i0, j: j0, w, d: j - j0 + 1, h: 0 };
      }
    }
    const b = best!, count = [0, 0, 0, 0];
    for (let j = b.j; j < b.j + b.d; j++) for (let i = b.i; i < b.i + b.w; i++) { left[j * W + i] = 0; count[g.h[j * W + i]]++; }
    b.h = count.reduce((m, c, h) => (c >= count[m] && h ? h : m), 1);
    parts.push(b);
  }
  return parts.map((p, k) => ({ p, k })).sort((a, b) => b.p.h - a.p.h || b.p.w * b.p.d - a.p.w * a.p.d || a.k - b.k)
    .map(({ p }, rank) => ({ ...p, rank }));
}

/** The local tiles just past side `d` (0 front, 1 right, 2 back, 3 left) of a block, left to right seen from outside. */
export function sideCells(p: Pick<Block, 'i' | 'j' | 'w' | 'd'>, side: number): [number, number][] {
  return side === 0 ? Array.from({ length: p.w }, (_, k) => [p.i + k, p.j + p.d])
    : side === 1 ? Array.from({ length: p.d }, (_, k) => [p.i + p.w, p.j + p.d - 1 - k])
    : side === 2 ? Array.from({ length: p.w }, (_, k) => [p.i + p.w - 1 - k, p.j - 1])
    : Array.from({ length: p.d }, (_, k) => [p.i - 1, p.j + k]);
}

/** Courtyard houses: from this size both ways, a house all of one rectangle keeps an open court in its middle. */
export const COURT_FROM = 5;

/**
 * A large house of one rectangle, cut as a courtyard house: a range two tiles deep along the street (the house's
 * storeys, the main house), one storey of rooms one tile deep down the sides and across the back, and the court
 * they all look onto in the middle.
 */
function courtyard(bs: Block[]): Part[] | null {
  const g = grid(normalize(bs)), { W, D } = g;
  if (W < COURT_FROM || D < COURT_FROM || g.h.some((v) => !v)) return null;
  const count = [0, 0, 0, 0];
  for (const v of g.h) count[v]++;
  const h = count.reduce((m, c, k) => (c >= count[m] && k ? k : m), 1);
  return [
    { i: 0, j: D - 2, w: W, d: 2, h, rank: 0 },
    { i: 0, j: 0, w: W, d: 1, h: 1, rank: 1 },
    { i: 0, j: 1, w: 1, d: D - 3, h: 1, rank: 2 },
    { i: W - 1, j: 1, w: 1, d: D - 3, h: 1, rank: 3 },
    { i: 1, j: 1, w: W - 2, d: D - 3, h: 0, rank: 4, court: true },
  ];
}

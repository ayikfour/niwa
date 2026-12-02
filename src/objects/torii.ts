import * as THREE from 'three';
import { boxGeo, colMat, texMat } from '../render/textures';
import type { Model, Rng } from './build';
import { blocksOf, type BlockDefaults } from './house/blocks';
import { mergeStatic } from './mergeStatic';

/**
 * Torii: two posts leaning a little inward, a tie beam through them, a double lintel over it swept up at its ends, a
 * strut and plaque between. Vermilion (black feet and cap), plain weathered timber, or grey stone; a rope across the
 * timber and stone ones.
 *
 * The gate the player places is one to five tiles wide (its handles set it; put down on a path it takes the path's
 * width), its posts at the path's edges, so a path runs through it; the wider, the taller. One after the other along
 * a path, gates close up, two to a tile, into a tunnel, all in one style (its eldest's).
 */

export type ToriiStyle = 'vermilion' | 'timber' | 'stone';
/** What a gate knows of its place: whether others stand right before or behind it, the row's style seed, whether it stands in water. */
export interface GateSite { gate: true; row: boolean; style: number; water: boolean }
export const gateKey = (s: GateSite) => `G${s.row ? 'r' : ''}${s.water ? 'w' : ''}:${s.style}`;
export const isGateSite = (s: unknown): s is GateSite => !!s && !Array.isArray(s) && (s as GateSite).gate === true;
/** How wide it may be (tiles). */
export const GATE_WIDTH = [1, 5] as const;
export const GATE_DEFAULTS: BlockDefaults = { w: 1, d: 1, h: 1, least: 1 };
/** The gate (world units): how far its posts stand from the middle of one tile, how tall it is, and how much taller for each tile more. */
export const GATE = { post: 0.56, h: 1.5, more: 0.32, gap: 0.5 };

export function styleOf(seed: number): ToriiStyle {
  let n = Math.imul(seed ^ seed >>> 16 ^ 0x5bd1e995, 0x45d9f3b);
  n = Math.imul(n ^ n >>> 15, 0x2c1b3c6d);
  const r = ((n ^ n >>> 13) >>> 0) / 4294967296;
  return r < 0.62 ? 'vermilion' : r < 0.82 ? 'timber' : 'stone';
}
interface ToriiMats { post: THREE.Material; beam: THREE.Material; cap: THREE.Material; foot: THREE.Material; plaque: THREE.Material }
export function toriiMats(style: ToriiStyle, mossy = false): ToriiMats {
  if (style === 'vermilion') return { post: colMat('#b84a30'), beam: colMat('#b84a30'), cap: colMat('#33302e'), foot: colMat('#33302e'), plaque: colMat('#c9a24e') };
  if (style === 'timber') return { post: colMat('#7a6250'), beam: colMat('#7a6250'), cap: colMat('#584639'), foot: texMat('stone', '#a7a498'), plaque: colMat('#d8c9a8') };
  const s = colMat(mossy ? '#8b9279' : '#a8a69b');
  return { post: s, beam: s, cap: colMat(mossy ? '#7c8468' : '#98968b'), foot: texMat('stone', mossy ? '#8b9279' : '#a7a498'), plaque: colMat('#77756c') };
}
const STRAW = colMat('#cdb377'), PAPER = colMat('#f4f0e6');

/**
 * A gate in its own frame (the way through along z, x across): its posts `half` either side of the middle, its lintel's
 * top at `h`, posts `r` thick and down to `foot`.
 */
export function toriiInto(g: THREE.Object3D, m: ToriiMats, o: { half: number; h: number; r: number; z?: number; foot?: number; rope?: boolean; plaque?: boolean }) {
  const { half, h, r } = o, z = o.z ?? 0, foot = o.foot ?? -0.05;
  const box = (w: number, hh: number, d: number, x: number, y: number, mat: THREE.Material, rot = 0, dz = 0) => {
    const b = new THREE.Mesh(boxGeo(w, hh, d), mat); b.position.set(x, y, z + dz); b.rotation.z = rot; g.add(b);
  };
  const lean = r * 0.7, beamY = h * 0.74;
  for (const e of [-1, 1]) {
    const top = h - r * 2.2, len = top - foot, p = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.88, r * 1.08, len, 8), m.post);
    p.position.set(e * (half - lean / 2), foot + len / 2, z); p.rotation.z = e * Math.atan2(lean, len); g.add(p);
    const f = new THREE.Mesh(new THREE.CylinderGeometry(r * 1.28, r * 1.4, h * 0.13 - foot, 8), m.foot);
    f.position.set(e * half, (foot + h * 0.13) / 2, z); g.add(f);
    // wedges where the tie beam goes through
    box(r * 0.7, r * 0.5, r * 1.9, e * (half - lean * 0.8 + r * 1.35), beamY + r * 0.75, m.beam);
  }
  /** A beam along x from −w to w, `hh` tall about y(x), in short lengths. */
  const along = (w: number, y: (x: number) => number, hh: number, d: number, mat: THREE.Material, n: number) => {
    for (let i = 0; i < n; i++) {
      const a = -w + 2 * w * i / n, b = -w + 2 * w * (i + 1) / n, ya = y(a), yb = y(b), len = Math.hypot(b - a, yb - ya);
      box(len + (n > 1 ? 0.012 : 0), hh, d, (a + b) / 2, (ya + yb) / 2, mat, Math.atan2(yb - ya, b - a));
    }
  };
  const reach = half + r * 5, sweep = (x: number) => r * 1.5 * Math.pow(Math.abs(x) / reach, 3);
  along(half + r * 2.6, () => beamY, r * 1.5, r * 1.1, m.beam, 1);
  along(reach * 0.95, (x) => h - r * 2.1 + sweep(x), r * 1.5, r * 1.7, m.beam, 8);
  along(reach, (x) => h - r * 0.65 + sweep(x), r * 1.1, r * 2.3, m.cap, 8);
  // the strut between lintel and tie beam, a plaque on it
  const y0 = beamY + r * 0.7, y1 = h - r * 2.8;
  box(r * 1.3, y1 - y0, r * 1.2, 0, (y0 + y1) / 2, m.beam);
  if (o.plaque !== false) box(r * 2.3, (y1 - y0) * 1.1, r * 0.5, 0, (y0 + y1) / 2, m.plaque, 0, r * 0.85);
  if (o.rope) {
    const w = half - r, sag = (x: number) => beamY - r * 1.4 - r * 1.6 * (1 - (x / w) ** 2);
    along(w, sag, r * 1.05, r * 1.05, STRAW, 8);
    for (const u of [-0.5, 0, 0.5]) { const x = u * w; for (let i = 0; i < 3; i++) box(r * 0.9, r * 0.85, 0.012, x + (i % 2 ? 1 : -1) * r * 0.35, sag(x) - r * (1.1 + i * 0.85), PAPER, 0, r * 0.6); }
  }
}

/** The gate the player places (world units, the way through along z). */
export function toriiGate(_rng: Rng, site?: unknown, shape?: { seed?: number; b?: number[] }): Model {
  const s: GateSite = isGateSite(site) ? site : { gate: true, row: false, style: shape?.seed ?? 3, water: false }, w = blocksOf({ b: shape?.b }, GATE_DEFAULTS)[0].w;
  const root = new THREE.Group(), style = styleOf(s.style), m = toriiMats(style), half = GATE.post + (w - 1) / 2, h = GATE.h + GATE.more * (w - 1), r = (s.row ? 0.062 : 0.075) + 0.013 * (w - 1);
  for (const z of s.row ? [-GATE.gap / 2, GATE.gap / 2] : [0])
    toriiInto(root, m, { half, h, r, z, foot: s.water ? -1.1 : -0.12, rope: style !== 'vermilion' && !s.row, plaque: !s.row });
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [], box: new THREE.Box3().setFromObject(root) };
}
/** The first torii (two tiles across; kept for the islands it stands on): the same gate, as wide as it was. */
export function toriiWide(_rng: Rng): Model {
  const root = new THREE.Group();
  toriiInto(root, toriiMats('vermilion'), { half: 0.78, h: 1.9, r: 0.095, foot: -0.4 });
  mergeStatic(root);
  return { root, recolor: () => {}, lights: [] };
}

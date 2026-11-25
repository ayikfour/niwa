import * as THREE from 'three';
import { colMat, texMat } from '../../render/textures';
import { box, STONE, STONE_D, type Mats } from './houseMesh';
import type { Dir } from './plan';
import { skirtRoof } from './roof';
import { foundationCells, groundDrop, localTile, sidePoint, verandaSupports, STILTS_FROM } from './terrain';
import type { TownPlan } from './town';

const MOSS = colMat('#64734c'), MOSS_L = colMat('#7b855b');
const SOIL = colMat('#94856c'), GRAVEL = colMat('#b8b0a0');
const DRY_STONE = texMat('stone', '#99968b'), DAMP_STONE = texMat('stone', '#818777');

function sideFrame(p: TownPlan, d: Dir) {
  const g = new THREE.Group(), [x, z] = sidePoint(p, d, 0, 0);
  g.position.set(x, 0, z); g.rotation.y = d * Math.PI / 2;
  return g;
}

/** Foundations are chosen per terrain cell, so a hillside house can have both stone and timber beneath it. */
export function buildHouseGround(k: THREE.Object3D, p: TownPlan, m: Mats) {
  const cells = foundationCells(p);
  const x0 = Math.min(...cells.map((c) => c.x0)), x1 = Math.max(...cells.map((c) => c.x1));
  const z0 = Math.min(...cells.map((c) => c.z0)), z1 = Math.max(...cells.map((c) => c.z1));
  for (const c of cells) {
    const w = c.x1 - c.x0, d = c.z1 - c.z0, x = (c.x0 + c.x1) / 2, z = (c.z0 + c.z1) / 2;
    const stone = c.damp >= 0.4 ? DAMP_STONE : DRY_STONE;
    box(k, w, p.plinth, d, x, p.plinth / 2, z, c.kind === 'timber' ? m.amado : stone);
    if (c.kind !== 'stone' || c.bottom >= -0.01) continue;
    box(k, w, -c.bottom, d, x, c.bottom / 2, z, stone);
    // Small moss patches hug exposed footings; their position stays fixed as growing conditions change.
    if (c.damp >= 0.4) {
      const h = Math.min(0.18, -c.bottom * 0.35), y = c.bottom + h / 2 + 0.015;
      for (const zz of [c.z0 === z0 ? z0 : NaN, c.z1 === z1 ? z1 : NaN]) if (Number.isFinite(zz))
        box(k, w * 0.65, h, 0.025, x - w * 0.08, y, zz, MOSS);
      for (const xx of [c.x0 === x0 ? x0 : NaN, c.x1 === x1 ? x1 : NaN]) if (Number.isFinite(xx))
        box(k, 0.025, h * 0.8, d * 0.55, xx, y, z + d * 0.08, MOSS_L);
    }
  }
  // A regular post grid is retained only over deep cells. Neighbouring stone cells support the uphill side.
  const nx = Math.max(2, Math.ceil((x1 - x0) / 0.9)), nz = Math.max(2, Math.ceil((z1 - z0) / 0.9));
  const posts = new Map<string, { x: number; z: number; bottom: number }>();
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = x0 + 0.06 + (x1 - x0 - 0.12) * i / nx, z = z0 + 0.06 + (z1 - z0 - 0.12) * j / nz;
    const drop = groundDrop(p, x, z);
    if (drop * p.scale <= STILTS_FROM) continue;
    const bottom = -drop;
    box(k, 0.11, drop - 0.04, 0.11, x, (bottom + 0.04) / 2, z, m.timber);
    box(k, 0.2, 0.08, 0.2, x, bottom + 0.04, z, STONE_D);
    posts.set(`${i},${j}`, { x, z, bottom });
  }
  for (const [key, a] of posts) {
    const [i, j] = key.split(',').map(Number);
    for (const b of [posts.get(`${i + 1},${j}`), posts.get(`${i},${j + 1}`)]) {
      if (!b) continue;
      for (let y = -0.32; y > Math.max(a.bottom, b.bottom) + 0.12; y -= 0.62) {
        box(k, Math.abs(b.x - a.x) + 0.07, 0.07, Math.abs(b.z - a.z) + 0.07, (a.x + b.x) / 2, y, (a.z + b.z) / 2, m.timber);
      }
    }
  }

  for (const a of p.accesses) {
    const g = sideFrame(p, a.d); k.add(g);
    const top = p.levels[0].floor - 0.025, bottom = Math.min(a.ground, -groundDrop(p, ...sidePoint(p, a.d, a.x, 0)));
    box(g, a.w, top - bottom, a.landing, a.x, (top + bottom) / 2, a.landing / 2, STONE);
    a.steps.forEach((s, i) => box(g, a.w, s.top - bottom, s.to - s.from, a.x, (s.top + bottom) / 2, (s.from + s.to) / 2, i % 2 ? STONE_D : STONE));
    // A small, level arrival patch joins the stair foot to the path or garden approach.
    box(g, a.w + 0.12, 0.012, 0.16, a.x, a.ground + 0.006, a.end + 0.07, a.surface === 'stone' ? GRAVEL : SOIL);
  }
  // Gravel under sheltered eaves follows each terrain tile, with gaps for doorways and raised verandas.
  for (const d of [0, 1, 2, 3] as Dir[]) {
    if (p.party[d] || p.joined[d]) continue;
    const deep = Math.min(0.3, p.inset[d] - 0.04);
    if (deep < 0.13) continue;
    const g = sideFrame(p, d), len = d % 2 ? 2 * p.hd : 2 * p.hw, n = d % 2 ? p.td : p.tw;
    const offset = [p.cx, -p.cz, -p.cx, p.cz][d];
    for (let t = 0; t < n; t++) {
      const a = Math.max(-len / 2 + 0.03, (t - n / 2) / p.scale - offset), b = Math.min(len / 2 - 0.03, (t + 1 - n / 2) / p.scale - offset);
      if (b - a < 0.1 || p.accesses.some((q) => q.d === d && q.x + q.w / 2 + 0.08 > a && q.x - q.w / 2 - 0.08 < b)) continue;
      const x = (a + b) / 2, [hx, hz] = sidePoint(p, d, x, (0.09 + deep) / 2), drop = groundDrop(p, hx, hz);
      const env = p.site?.environment?.[localTile(p, hx, hz)];
      box(g, b - a, 0.012, deep - 0.09, x, -drop + 0.006, (deep + 0.09) / 2, env && env.moisture > 0.5 ? SOIL : GRAVEL);
    }
    k.add(g);
  }
}

/** A veranda whose feet reach the slope; exposed outer spans receive rails and bracing. */
export function buildVeranda(g: THREE.Object3D, p: TownPlan, m: Mats) {
  const v = p.veranda;
  if (!v) return;
  const L = p.levels[0], len = v.d % 2 ? 2 * p.hd : 2 * p.hw, bw = len / L.sides[v.d].length;
  const x0 = -len / 2 + v.from * bw, x1 = -len / 2 + (v.to + 1) * bw, D = v.deep, y = L.floor - 0.03, w = x1 - x0, cx = (x0 + x1) / 2;
  box(g, w, 0.05, D, cx, y, D / 2, m.deck);
  box(g, w, 0.06, 0.05, cx, y - 0.03, D - 0.025, m.timber);
  const supports = verandaSupports(p);
  supports.forEach((s, i) => {
    box(g, 0.06, y - s.bottom - 0.04, 0.06, s.x, (y + s.bottom + 0.04) / 2, s.z, m.timber);
    box(g, 0.16, 0.08, 0.16, s.x, s.bottom + 0.04, s.z, STONE_D);
    if (v.skirt) {
      const top = v.skirt.y - v.skirt.slope * (D - 0.05) - 0.05;
      box(g, 0.06, top - y, 0.06, s.x, (top + y) / 2, s.z, m.timber);
    }
    const next = supports[i + 1];
    if (!next || !(s.rail || next.rail)) return;
    const span = next.x - s.x, mid = (s.x + next.x) / 2;
    box(g, span, 0.045, 0.055, mid, y + 0.48, D - 0.03, m.timber);
    box(g, span, 0.035, 0.04, mid, y + 0.1, D - 0.03, m.timber);
    for (let j = 0; j <= Math.ceil(span / 0.18); j++) box(g, 0.025, 0.38, 0.025, s.x + span * j / Math.ceil(span / 0.18), y + 0.29, D - 0.03, m.timber);
    const braceY = Math.max(s.bottom, next.bottom) + 0.2;
    if (braceY < -0.1) box(g, span, 0.06, 0.06, mid, braceY, s.z, m.timber);
  });
  for (const [s, x] of [[supports[0], x0], [supports[supports.length - 1], x1]] as const) if (s.rail) {
    box(g, 0.045, 0.045, D, x, y + 0.48, D / 2, m.timber);
    box(g, 0.045, 0.48, 0.045, x, y + 0.24, D - 0.03, m.timber);
  }
  if (v.skirt) {
    box(g, w, 0.06, 0.07, cx, v.skirt.y - v.skirt.slope * (D - 0.05) - 0.07, D - 0.05, m.timber);
    skirtRoof(g, x0 - 0.06, x1 + 0.06, v.skirt.out, v.skirt.y, v.skirt.slope, 0.07, m.skirt);
  }
  const [hx, hz] = sidePoint(p, v.d, cx, D), drop = groundDrop(p, hx, hz);
  if (drop * p.scale < 0.12) box(g, 0.4, Math.max(0.06, y + drop - 0.05), 0.18, cx, (y - drop - 0.05) / 2, D + 0.09, STONE);
}

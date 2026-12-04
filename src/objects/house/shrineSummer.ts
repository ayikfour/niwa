import * as THREE from 'three';
import { colMat } from '../../render/textures';
import { makeRng, toonMat, U } from '../../render/shared';
import { gustAt } from '../../world/weather';
import { lanternPaper } from '../build';
import { mergeInPlace } from '../mergeStatic';
import { box } from './houseMesh';
import type { ShrinePlan } from './shrine';

/**
 * A shrine's summer (where it goes: ShrinePlan.feast): glass wind chimes (furin) with paper wishes under them, hung from
 * a bower over the way, along the court's sides or under the eaves; hydrangeas in pots along the fence; their heads
 * afloat in the basin. Each chime swings on its own: a little in a breeze, thrown downwind as a gust comes through.
 */
const CLOTH = '#f4efe2', GLASS = {
  village: ['#62b4e8', '#f58a9c', '#ffd86a', '#74d19a', '#b493f0', '#eef8fa'],
  inari: ['#f2664c', '#ffc04e', '#fff0d2', '#f58a9c', '#f2664c', '#72c4dc'],
  benten: ['#54a4ee', '#7edbea', '#b2e6fa', '#5489e0', '#eef8fa', '#a2b2f4'],
  forest: ['#74d19a', '#b8e67a', '#62b4e8', '#eef8fa', '#56c09c', '#ffe88c'],
} as const;
const BLOOMS = { village: ['#7698d2', '#9d8bd0', '#d08fbe', '#e9e6f0'], inari: ['#d98aa8', '#e9e2ea', '#c77fb4', '#8f94d4'], benten: ['#6f9fdc', '#8fb6e6', '#e6ecf4', '#8a8fd8'], forest: ['#6f92d0', '#8f86cc', '#a3b4e0', '#7fa0d6'] } as const;
const glassMat = toonMat({ vertexColors: true, flat: true });
/** How far apart chimes hang along a bar (ken). */
const GAP = 0.38;

interface Chime { x: number; y: number; z: number; k: number }

export interface ShrineSummer { glow: THREE.Vector3 | null; /** How many chimes hang. */ chimes: number; update(t: number): void }

export function buildSummer(p: ShrinePlan, into: THREE.Group): ShrineSummer {
  const rnd = makeRng(Math.round(p.lag * 1e6) + 311), F = p.feast, chimes: Chime[] = [], still = new THREE.Group(); into.add(still);
  const pole = colMat(p.dedication === 'inari' ? p.rail : '#a87f58'), wood = pole;
  let glow: THREE.Vector3 | null = null;
  /** A row of chimes from a to b along one axis, each on a cord of its own length. */
  const row = (n: number, at: (u: number) => [number, number, number], k = 1) => { for (let i = 0; i < n; i++) { const [x, y, z] = at(n === 1 ? 0.5 : i / (n - 1)); chimes.push({ x, y, z, k }); } };

  // ---------- the bower over the way: a plain frame, a row of chimes down each side and across its ends, open above ----------
  if (F.bower) {
    const B = F.bower, w = B.half, zs = [B.z - B.long / 2, ...(B.long > 1.5 ? [B.z] : []), B.z + B.long / 2], H = B.h;
    for (const z of zs) {
      for (const e of [-1, 1]) { box(still, 0.11, H, 0.11, B.x + e * w, B.y + H / 2, z, pole); box(still, 0.2, 0.1, 0.2, B.x + e * w, B.y + 0.1, z, colMat('#918e83')); }
      box(still, 2 * w + 0.56, 0.11, 0.1, B.x, B.y + H, z, pole);
    }
    const n = Math.max(2, Math.round((B.long - 0.24) / 0.46) + 1);
    for (const e of [-1, 1]) {
      const y = H - 0.1;
      box(still, 0.1, 0.1, B.long + 0.4, B.x + e * w, B.y + y, B.z, pole);
      box(still, 0.05, 0.06, B.long, B.x + e * w, B.y + 0.5, B.z, pole);
      row(n, (u) => [B.x + e * w, B.y + y - 0.02, B.z - (B.long / 2 - 0.16) * (1 - 2 * u)], 1.2);
    }
    // (and across its ends, over the heads of those who come through)
    for (const z of [zs[0], zs[zs.length - 1]]) row(3, (u) => [B.x + (w - 0.42) * (2 * u - 1), B.y + H - 0.06, z], 1.1);
    // a paper lantern in its middle, for the evenings
    box(still, 2 * w, 0.05, 0.05, B.x, B.y + H + 0.02, B.z, pole);
    box(still, 0.2, 0.26, 0.2, B.x, B.y + H - 0.2, B.z, lanternPaper);
    glow = new THREE.Vector3(B.x, B.y + H - 0.4, B.z);
  } else if (p.court && !p.mini) {
    // ---------- no room for one: on frames along the court's sides ----------
    for (const r of F.rails) {
      const L = r.z1 - r.z0, n = Math.max(1, Math.round(L / 1.6)), H = 1.5;
      for (let i = 0; i <= n; i++) box(still, 0.08, H + 0.1, 0.08, r.x, r.y + H / 2, r.z0 + L * i / n, wood);
      box(still, 0.06, 0.07, L + 0.3, r.x, r.y + H, (r.z0 + r.z1) / 2, wood);
      row(Math.max(2, Math.round((L - 0.2) / (GAP * 1.1))), (u) => [r.x, r.y + H - 0.02, r.z0 + 0.12 + (L - 0.24) * u]);
    }
  }
  // ---------- under the front eaves, either side of the porch (a wayside one's: along its canopy's edge) ----------
  const ez = p.cz + p.hd + 0.4, ey = p.head + 0.2;
  if (p.mini) row(5, (u) => [p.porch.half * 1.05 * (2 * u - 1), p.porch.canopy - 0.1, p.cz + p.hd + p.porch.edge + 0.03], 0.85);
  else for (const e of [-1, 1]) {
    const x0 = p.porch.half + 0.26, x1 = p.hw + 0.12; row(Math.max(2, Math.round((x1 - x0) / GAP) + 1), (u) => [e * (x0 + (x1 - x0) * u), ey, ez], 0.95);
  }

  // ---------- hydrangeas ----------
  const blooms = BLOOMS[p.dedication], pot = colMat('#6d7f86'), leaf = [colMat('#4f7d4c'), colMat('#5d8c55')];
  const ball = (x: number, y: number, z: number, rx: number, ry: number, detail: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.IcosahedronGeometry(1, detail), mat); m.scale.set(rx, ry, rx); m.position.set(x, y, z); m.rotation.y = rnd() * 3; still.add(m);
  };
  F.pots.forEach((q, i) => {
    const r = q.r, hue = colMat(blooms[(i * 3 + Math.floor(p.lag * 40)) % blooms.length]), pale = colMat(blooms[(i + 2) % blooms.length]);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.5, 0.2, 8), pot); c.position.set(q.x, q.y + 0.1, q.z); still.add(c);
    for (let j = 0; j < 3; j++) { const a = j * 2.1 + i; ball(q.x + Math.cos(a) * r * 0.36, q.y + 0.34, q.z + Math.sin(a) * r * 0.36, r * 0.66, r * 0.6, 1, leaf[j % 2]); }
    const n = r > 0.3 ? 8 : 6;
    for (let j = 0; j < n; j++) {
      const a = j * 2.4 + i, d = j === 0 ? 0 : r * (0.45 + 0.4 * (j / n)), y = q.y + 0.34 + r * (0.66 - 0.36 * (d / r));
      ball(q.x + Math.cos(a) * d, y, q.z + Math.sin(a) * d, r * 0.33, r * 0.27, 0, j % 4 === 3 ? pale : hue);
    }
  });

  // ---------- heads afloat in the basin ----------
  if (p.court?.basin) {
    const b = p.court.basin, w = (b.roofed ? 0.86 : 0.66) - 0.22, d = (b.roofed ? 0.46 : 0.42) - 0.2, n = b.roofed ? 10 : 7;
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) / n - 0.5, v = ((i * 0.618) % 1) - 0.5;
      ball(b.x + w * u, p.court.level + 0.06 + 0.5, b.z + d * v, 0.095, 0.06, 0, colMat(blooms[i % blooms.length]));
    }
  }
  mergeInPlace(still);

  // ---------- the chimes: one mesh, its points moved here ----------
  const bell = new THREE.LatheGeometry([[0, 0], [0.085, -0.025], [0.14, -0.1], [0.145, -0.17], [0.115, -0.225]].map(([x, y]) => new THREE.Vector2(x, y)), 7).toNonIndexed(), rest: number[] = [], part: number[] = [], own: number[] = [], color: number[] = [], normal: number[] = [];
  // (outside out, its flare closed below so it isn't seen through)
  const tri = (a: number[], b: number[], c: number[], which: number, i: number, col: THREE.Color) => { for (const v of [a, b, c]) { rest.push(...v); part.push(which); own.push(i); color.push(col.r, col.g, col.b); normal.push(0, 0.4, 0.9); } };
  const G = GLASS[p.dedication], bp = bell.attributes.position, tones = G.map((c) => new THREE.Color(c)), light = tones.map((c) => c.clone().lerp(new THREE.Color('#ffffff'), 0.45)), paper = new THREE.Color(CLOTH), dark = new THREE.Color('#4a3f36');
  chimes.forEach((c, i) => {
    const t = (i * 5 + Math.floor(rnd() * 3)) % tones.length, k = c.k, drop = (0.06 + 0.1 * rnd()) * k;
    const v = (j: number) => [bp.getX(j) * k, -drop + bp.getY(j) * k, bp.getZ(j) * k];
    // (a band round its middle, its crown pale)
    for (let j = 0; j < bp.count; j += 3) { const my = (bp.getY(j) + bp.getY(j + 1) + bp.getY(j + 2)) / 3, col = my > -0.06 ? light[t] : my < -0.18 ? light[t] : tones[t]; tri(v(j), v(j + 2), v(j + 1), 0, i, col); tri(v(j), v(j + 1), v(j + 2), 0, i, col); }
    const q = (hw: number, y0: number, y1: number, which: number, col: THREE.Color) => { const A = [-hw, y0, 0], B = [hw, y0, 0], C = [-hw, y1, 0], D = [hw, y1, 0]; for (const [a, b, d] of [[A, C, B], [B, C, D], [A, B, C], [B, D, C]]) tri(a, b, d, which, i, col); };
    q(0.012 * k, 0, -drop, 0, dark);
    q(0.012 * k, -drop - 0.2 * k, -drop - 0.34 * k, 1, dark);
    q(0.075 * k, -drop - 0.34 * k, -drop - 0.64 * k, 1, i % 3 ? paper : light[(t + 1) % light.length]);
  });
  bell.dispose();
  if (!chimes.length) return { glow, chimes: 0, update: () => {} };
  const geo = new THREE.BufferGeometry(), N = part.length, pos = new THREE.BufferAttribute(new Float32Array(N * 3), 3); pos.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', pos); geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(N * 2), 2));
  const mesh = new THREE.Mesh(geo, glassMat); mesh.castShadow = mesh.receiveShadow = true; into.add(mesh);
  const at = chimes.map(() => rnd() * 20), turn = chimes.map(() => Math.PI / 4 + (rnd() - 0.5) * 1.2), A = chimes.map(() => new Float32Array(12));
  const update = (t: number) => {
    const gale = U.uGale.value, breeze = Math.min(U.uSway.value, 1.2), e = into.matrixWorld.elements, W = U.uWindDir.value, S = Math.hypot(e[0], e[2]) || 1;
    const lx = (e[0] * W.x + e[2] * W.y) / S, lz = (e[8] * W.x + e[10] * W.y) / S;
    chimes.forEach((c, i) => {
      const g = gustAt(e[0] * c.x + e[8] * c.z + e[12], e[2] * c.x + e[10] * c.z + e[14], U.uWindRun.value), o = A[i], s = at[i];
      // the bell's lean downwind and across it, and its paper's further (it's light: it streams out)
      const lean = (Math.sin(t * 1.9 + s) * 0.07 + Math.sin(t * 3.7 + s * 2) * 0.04) * (0.3 + breeze) + gale * (0.2 + 0.4 * g + 0.2 * Math.sin(t * 6.1 + s)), side = (Math.sin(t * 2.3 + s * 3) * 0.06) * (0.3 + breeze) + gale * 0.16 * Math.sin(t * 5.1 + s * 1.3);
      const far = lean * 1.5 + Math.sin(t * 2.7 + s * 1.7) * 0.12 * breeze + gale * (0.3 + 0.25 * g + 0.22 * Math.sin(t * 8.3 + s * 2.1)), a = turn[i] + Math.sin(t * 1.1 + s) * (0.5 + gale);
      o[0] = lx * lean - lz * side; o[1] = lz * lean + lx * side; o[2] = lx * far - lz * side; o[3] = lz * far + lx * side; o[4] = Math.cos(a); o[5] = Math.sin(a); o[6] = 1 / Math.hypot(1, o[0], o[1]); o[7] = 1 / Math.hypot(1, o[2], o[3]);
    });
    const P = pos.array as Float32Array;
    for (let i = 0; i < N; i++) {
      const c = chimes[own[i]], o = A[own[i]], x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2], rx = x * o[4] - z * o[5], rz = x * o[5] + z * o[4];
      // (what hangs below the cord's end swings about the bar; the paper, about the bell's mouth)
      const joint = -0.3 * c.k, up = part[i] ? Math.max(y, joint) : y, down = y - up, f = o[6], h = o[7];
      P[i * 3] = c.x + rx - up * o[0] * f - down * o[2] * h; P[i * 3 + 1] = c.y + up * f + down * h; P[i * 3 + 2] = c.z + rz - up * o[1] * f - down * o[3] * h;
    }
    pos.needsUpdate = true;
  };
  update(0);
  geo.computeBoundingBox(); geo.computeBoundingSphere(); geo.boundingSphere!.radius += 0.6;
  return { glow, chimes: chimes.length, update };
}

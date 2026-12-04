import * as THREE from 'three';
import { colMat } from '../../render/textures';
import { makeRng, U } from '../../render/shared';
import { lanternPaper, type Model, type Rng } from '../build';
import { takibi } from '../lampModels';
import { gustAt } from '../../world/weather';
import { mergeInPlace as mergeStatic } from '../mergeStatic';
import { box } from './houseMesh';
import { kadomatsu, rick, type SeasonKey } from './kuraSeasons';
import { chochinRed } from './propsMesh';
import { beam } from './roof';
import type { ShrinePlan } from './shrine';
import { buildSummer } from './shrineSummer';

/**
 * A shrine's year (where it all goes: ShrinePlan.feast), as masses that show at the island's scale:
 *
 * - spring: tall banners (nobori) along the court, or either side of the steps; they ripple in the breeze and stream
 *   downwind from their bending poles on a windy day;
 * - summer: the great ring of reeds (chinowa) set up over the way, and tanabata bamboo by the porch, hung with paper
 *   strips (taken in from the rain);
 * - autumn: the festival: lanterns strung along the court (the more houses round it, the more of them), rice bales and
 *   sake casks before the hall;
 * - winter: pines at the steps (kadomatsu), a thick new rope, and a bonfire in the court at dusk.
 */
export interface ShrineSeasons {
  groups: Record<SeasonKey, THREE.Group>;
  /** Where the festival's lanterns, the summer bower's, and the bonfire throw light (ken). */
  festival: THREE.Vector3[];
  summer: THREE.Vector3 | null;
  fire: THREE.Vector3 | null;
  /** Are chimes hung in summer? */
  chimes: boolean;
  update(t: number): void;
}
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const ROPE = colMat('#d8c489'), WOOD = colMat('#6a4f3a'), CORD = colMat('#3a332c');
const CLOTH = colMat('#f1ece0'), INK = colMat('#2f2c2a'), PURPLE = colMat('#5d3f6e'), RED = colMat('#b5412f'), STRAW = colMat('#cdb377'), CAP = colMat('#2c2624'), CASK = colMat('#eee6d2');
/** Lanterns along a string, a tier (0–3) of festival: how far apart, and how many rows. */
export const TIERS = [{ gap: 0.95, rows: 1, cross: false }, { gap: 0.58, rows: 1, cross: false }, { gap: 0.58, rows: 2, cross: false }, { gap: 0.58, rows: 2, cross: true }] as const;

function cyl(g: THREE.Object3D, r0: number, r1: number, len: number, x: number, y: number, z: number, mat: THREE.Material, seg = 8) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, len, seg), mat); m.position.set(x, y, z); g.add(m); return m;
}
/** A paper lantern hung by its top at (x, y, z). */
function lantern(g: THREE.Object3D, x: number, y: number, z: number, red: boolean, k = 1) {
  cyl(g, 0.11 * k, 0.11 * k, 0.04 * k, x, y - 0.03 * k, z, CAP, 6);
  cyl(g, 0.165 * k, 0.165 * k, 0.28 * k, x, y - 0.19 * k, z, red ? chochinRed : lanternPaper, 7);
  cyl(g, 0.09 * k, 0.09 * k, 0.04 * k, x, y - 0.35 * k, z, CAP, 6);
}

/** A banner's cloth, as cells across and down: its writing is a column of strokes in the middle ones. */
const CELLS = { x: 5, y: 25 } as const;
/** Banner `bi`'s cell (from the pole out, from the top down): its band, its writing, or its field. */
function bannerCell(i: number, j: number): 'band' | 'ink' | 'field' {
  if (j < 3 || j >= CELLS.y - 2) return 'band';
  const r = j - 5;
  if (i < 1 || i > 3 || r < 0 || r >= 16) return 'field';
  const q = r % 4, g = r >> 2;
  return q === 3 ? 'field' : q === 1 ? (i === 2 || g % 2 === 0 ? 'ink' : 'field') : q === 0 ? (g === 2 ? (i !== 2 ? 'ink' : 'field') : 'ink') : i === (g % 2 ? 3 : 1) || (g === 3 && i === 2) ? 'ink' : 'field';
}

/**
 * The banners: each laced to its pole along one side and its top to a short arm, as they're really hung. All of a
 * shrine's are one mesh a colour, whose points are moved here: the cloth ripples outward and down from its pole, a
 * little in a breeze; on a windy day it swings round downwind, thrashes as each gust comes through with its loose
 * corner flying up, and the pole gives.
 */
function buildBanners(p: ShrinePlan, into: THREE.Group, rnd: Rng, small: number): (t: number) => void {
  interface Pt { b: number; u: number; y: number; n: number; s: number }
  const parts = new Map<THREE.Material, { pts: Pt[]; normals: number[]; index: number[] }>(), poles = p.feast.banners;
  const part = (m: THREE.Material) => parts.get(m) ?? parts.set(m, { pts: [], normals: [], index: [] }).get(m)!;
  const inari = p.dedication === 'inari', h = 3.5 * small, w = 0.46 * small, H = h - 1.0 * small, gap = 0.05, at = poles.map(() => rnd() * 9);
  /** A part of banner b that moves with it: a geometry placed as (out from the pole, up, across). */
  const solid = (b: number, geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const q = part(mat), base = q.pts.length, pos = geo.attributes.position, nrm = geo.attributes.normal, ix = geo.index!;
    for (let i = 0; i < pos.count; i++) { q.pts.push({ b, u: pos.getX(i), y: pos.getY(i), n: pos.getZ(i), s: 0 }); q.normals.push(nrm.getX(i), nrm.getY(i), nrm.getZ(i)); }
    for (let i = 0; i < ix.count; i++) q.index.push(base + ix.getX(i));
    geo.dispose();
  };
  poles.forEach((_, b) => {
    solid(b, new THREE.CylinderGeometry(0.035, 0.05, h, 7, 7).translate(0, h / 2, 0), WOOD);
    solid(b, new THREE.CylinderGeometry(0.07, 0.07, 0.1, 6).translate(0, h + 0.03, 0), ROPE);
    solid(b, new THREE.BoxGeometry(w + 0.1, 0.035, 0.035).translate(w / 2, h - 0.1, 0), WOOD);
    // (every other one dyed)
    const red = inari || p.dedication === 'benten', dyed = inari || b % 4 === 1 || b % 4 === 2, dye = red ? RED : PURPLE;
    const look = { field: dyed ? dye : CLOTH, band: dyed ? CLOTH : dye, ink: dyed ? CLOTH : INK }, seen = new Map<string, number>();
    for (let j = 0; j < CELLS.y; j++) for (let i = 0; i < CELLS.x; i++) {
      const mat = look[bannerCell(i, j)], q = part(mat);
      const pt = (k: number, l: number) => {
        const key = `${mat.uuid}${k},${l}`, had = seen.get(key); if (had !== undefined) return had;
        const s = l / CELLS.y; q.pts.push({ b, u: gap + w * k / CELLS.x, y: h - 0.12 - H * s, n: 0, s }); q.normals.push(0, 0, 1);
        seen.set(key, q.pts.length - 1); return q.pts.length - 1;
      };
      const A = pt(i, j), B = pt(i + 1, j), C = pt(i, j + 1), D = pt(i + 1, j + 1);
      q.index.push(A, C, B, B, C, D, A, B, C, B, D, C); // (both faces)
    }
  });
  const meshes = [...parts].map(([mat, q]) => {
    const geo = new THREE.BufferGeometry(), pos = new THREE.BufferAttribute(new Float32Array(q.pts.length * 3), 3), nrm = new THREE.BufferAttribute(new Float32Array(q.pts.length * 3), 3);
    pos.setUsage(THREE.DynamicDrawUsage); nrm.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('position', pos); geo.setAttribute('normal', nrm); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(q.pts.length * 2), 2)); geo.setIndex(q.index);
    const mesh = new THREE.Mesh(geo, mat); mesh.castShadow = mesh.receiveShadow = true; into.add(mesh);
    return { geo, pos, nrm, ...q };
  });
  const state = poles.map((b) => ({ c: -Math.sign(b.x) || -1, s: 0, gust: 0, bx: 0, bz: 0, t: 0 }));
  const pose = (t: number) => {
    const gale = U.uGale.value, breeze = Math.min(U.uSway.value, 1.2), e = into.matrixWorld.elements, W = U.uWindDir.value;
    // the wind in the shrine's own frame (it may be turned)
    const lx = e[0] * W.x + e[2] * W.y, lz = e[8] * W.x + e[10] * W.y, down = Math.atan2(lz, lx);
    poles.forEach((b, i) => {
      const o = state[i], gust = gustAt(e[0] * b.x + e[8] * b.z + e[12], e[2] * b.x + e[10] * b.z + e[14], U.uWindRun.value), rest = b.x > 0 ? Math.PI : 0;
      // hung in over the court at rest; round to the wind as it rises
      let turn = down - rest; turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      const round = Math.min(1, gale * 1.15), a = rest + turn * round + (Math.sin(t * 1.25 + at[i]) * 0.6 + Math.sin(t * 2.9 + at[i] * 2.3) * 0.4) * (0.1 + 0.14 * breeze) * (1 - 0.35 * gale)
        + gale * (0.2 + 0.25 * gust) * Math.sin(t * 5.3 + at[i] * 1.7);
      const give = gale * (0.14 + 0.3 * gust + 0.05 * Math.sin(t * 3.4 + at[i])) * small, len = Math.hypot(lx, lz) || 1;
      o.c = Math.cos(a); o.s = Math.sin(a); o.gust = gust; o.bx = lx / len * give; o.bz = lz / len * give; o.t = t + at[i];
    });
    for (const m of meshes) {
      const P = m.pos.array as Float32Array, N = m.nrm.array as Float32Array;
      m.pts.forEach((q, k) => {
        const o = state[q.b], b = poles[q.b], f = Math.max(0, (q.u - gap) / w), bend = (q.y / h) ** 2;
        let u = q.u, y = q.y, n = q.n;
        if (q.s > 0) {
          const free = f * (0.3 + 0.7 * q.s), force = gale * (0.75 + 0.6 * o.gust), twist = force * q.s * (0.35 + 0.65 * Math.sin(o.t * 4.7 - 3.4 * q.s) * (0.6 + 0.4 * Math.sin(o.t * 2.3)));
          n += small * free * ((0.03 + 0.03 * breeze) * Math.sin(3 * f + 4 * q.s - o.t * 2.1) + force * 0.17 * Math.sin(4.2 * f + 6.5 * q.s - o.t * 8.2) + force * 0.05 * Math.sin(7 * f - 5 * q.s - o.t * 13.1));
          // (the loose edge flaps round, more the lower down, so it narrows and spreads; its corner flies up and out)
          u += f * w * (Math.cos(twist) - 1) + small * force * f * q.s * 0.16; n += f * w * Math.sin(twist) * 0.8;
          y += small * force * f * q.s * q.s * (0.42 + 0.2 * Math.sin(o.t * 5.6 + 2 * f));
        }
        P[k * 3] = b.x + u * o.c - n * o.s + o.bx * bend; P[k * 3 + 1] = b.y + y - bend * Math.hypot(o.bx, o.bz) * 0.3; P[k * 3 + 2] = b.z + u * o.s + n * o.c + o.bz * bend;
        const nx = m.normals[k * 3], nz = m.normals[k * 3 + 2];
        N[k * 3] = nx * o.c - nz * o.s; N[k * 3 + 1] = m.normals[k * 3 + 1]; N[k * 3 + 2] = nx * o.s + nz * o.c;
      });
      m.pos.needsUpdate = m.nrm.needsUpdate = true;
    }
  };
  pose(0);
  // (room for every way they may swing)
  for (const m of meshes) { m.geo.computeBoundingBox(); m.geo.computeBoundingSphere(); m.geo.boundingSphere!.radius += 1.2 * small; }
  return pose;
}

export function buildShrineSeasons(p: ShrinePlan): ShrineSeasons {
  const groups: Record<SeasonKey, THREE.Group> = { spring: new THREE.Group(), summer: new THREE.Group(), autumn: new THREE.Group(), winter: new THREE.Group() };
  const F = p.feast, rnd = makeRng(Math.round(p.lag * 1e6) + 77), small = p.mini ? 0.66 : 1;
  const festival: THREE.Vector3[] = [], swings: { o: THREE.Object3D; axis: 'x' | 'y' | 'z'; by: number; at: number }[] = [];
  /** Static things of a season, merged. */
  const still = (s: SeasonKey) => { const g = new THREE.Group(); groups[s].add(g); return g; };

  // ---------- spring: banners ----------
  const fly = buildBanners(p, groups.spring, rnd, small);

  // ---------- summer: wind chimes and hydrangeas ----------
  const summer = buildSummer(p, groups.summer);

  // ---------- autumn: the festival ----------
  const T = TIERS[F.tier], stands = still('autumn');
  F.rails.forEach((r, ri) => {
    const L = r.z1 - r.z0, n = Math.max(1, Math.round(L / 1.5)), h = (T.rows > 1 ? 2.05 : 1.7) * (p.mini ? 0.72 : 1);
    for (let i = 0; i <= n; i++) cyl(stands, 0.04, 0.05, h + 0.1, r.x, r.y + (h + 0.1) / 2, r.z0 + L * i / n, WOOD, 6);
    for (let row = 0; row < T.rows; row++) {
      // (strung on a line of its own, so it swings about it)
      const line = new THREE.Group(), y = h - row * 0.48 * small; line.position.set(r.x, r.y + y, 0); groups.autumn.add(line);
      box(line, 0.025, 0.025, L, 0, 0, r.z0 + L / 2, CORD);
      const m = Math.max(1, Math.floor(L / T.gap));
      for (let i = 0; i < m; i++) lantern(line, 0, -0.01, r.z0 + L * (i + 0.5) / m, (i + row) % 2 === 0, small);
      mergeStatic(line);
      swings.push({ o: line, axis: 'z', by: 0.16, at: ri * 1.7 + row });
    }
    const lights = Math.max(1, Math.round(L / 1.7));
    for (let i = 0; i < lights; i++) festival.push(v3(r.x, r.y + h - 0.3, r.z0 + L * (i + 0.5) / lights));
  });
  // strings across the court, side to side
  if (T.cross && F.rails.length >= 2) {
    const low = F.rails.filter((r) => r.y === F.rails[0].y), z0 = Math.max(...low.map((r) => r.z0)), z1 = Math.min(...low.map((r) => r.z1)), X = Math.abs(F.rails[0].x), y = F.rails[0].y + 2.5;
    const n = Math.max(1, Math.floor((z1 - z0) / 1.25));
    for (let k = 0; k < n; k++) {
      const z = z0 + (z1 - z0) * (k + 0.5) / n, line = new THREE.Group(); line.position.set(0, y, z); groups.autumn.add(line);
      for (const e of [-1, 1]) cyl(stands, 0.04, 0.05, 2.6, e * X, F.rails[0].y + 1.3, z, WOOD, 6);
      const m = Math.max(4, Math.round(2 * X / 0.62)), at = (u: number) => v3(X * u, -0.28 * (1 - u * u), 0);
      for (let i = 0; i < 8; i++) beam(line, at(-1 + i / 4), at(-1 + (i + 1) / 4), 0.025, 0.025, CORD);
      for (let i = 0; i < m; i++) { const q = at(-1 + 2 * (i + 0.5) / m); lantern(line, q.x, q.y, 0, i % 2 === 0); }
      mergeStatic(line);
      swings.push({ o: line, axis: 'x', by: 0.18, at: k * 2.3 });
      festival.push(v3(0, y - 0.4, z));
    }
  }
  // under the front eaves, either side of the porch
  const eaves = new THREE.Group(); eaves.position.set(0, p.head + 0.16, p.cz + p.hd + (p.mini ? 0.3 : 0.4)); groups.autumn.add(eaves);
  if (!p.mini) for (const e of [-1, 1]) { const x0 = p.porch.half + 0.34, n = Math.floor((p.hw - x0 + 0.1) / 0.42); for (let i = 0; i <= n; i++) lantern(eaves, e * (x0 + i * 0.42), 0, 0, i % 2 === 0); }
  else for (const e of [-1, 1]) lantern(eaves, e * (p.porch.half + 0.14), 0, 0.2, true, 0.8);
  mergeStatic(eaves); swings.push({ o: eaves, axis: 'x', by: 0.14, at: 4 });
  // rice on one side, casks of sake on the other
  F.offer.forEach((o, i) => {
    if (o.w < 0.75) return;
    if (i === 0) { rick(stands, o.x, o.z, o.y, 1, true); return; }
    const cols = o.w > 1.2 ? 3 : 2, rows = Math.min(3, 1 + Math.max(1, F.tier)), r = 0.2;
    box(stands, cols * 0.44 + 0.1, 0.1, 0.5, o.x, o.y + 0.05, o.z, WOOD);
    for (let j = 0; j < rows; j++) for (let q = 0; q < cols; q++) {
      const x = o.x + (q - (cols - 1) / 2) * 0.43, y = o.y + 0.1 + j * 0.41 + 0.2;
      cyl(stands, r, r * 0.94, 0.38, x, y, o.z, CASK, 10);
      for (const dy of [-0.15, 0.15]) cyl(stands, r * 1.03, r * 1.03, 0.04, x, y + dy, o.z, ROPE, 10);
      box(stands, 0.16, 0.16, 0.03, x, y, o.z + r * 0.97, (q + j) % 2 ? RED : INK);
    }
  });
  mergeStatic(stands);

  // ---------- winter: pines at the steps, the bonfire ----------
  const cold = still('winter');
  for (const o of F.offer) {
    const g = new THREE.Group(); g.position.set(Math.sign(o.x) * Math.min(Math.abs(o.x), p.porch.half + 0.6 * small), o.y, o.z); g.scale.setScalar(p.mini ? 0.62 : 1.15); cold.add(g);
    kadomatsu(g, 0, 0, 0);
  }
  mergeStatic(cold);
  let blaze: Model | null = null, fire: THREE.Vector3 | null = null;
  if (F.fire) {
    blaze = takibi(makeRng(Math.round(p.lag * 1e6) + 3));
    blaze.root.scale.setScalar(1.15 / p.scale); blaze.root.position.set(F.fire.x, F.fire.y + 0.04, F.fire.z); groups.winter.add(blaze.root);
    // (old charms and ropes piled by it)
    const pile = still('winter');
    for (let i = 0; i < 7; i++) { const b = box(pile, 0.22, 0.1, 0.16, F.fire.x + 0.52 + (rnd() - 0.5) * 0.16, F.fire.y + 0.1 + i * 0.05, F.fire.z - 0.34 + (rnd() - 0.5) * 0.16, [STRAW, CLOTH, RED][i % 3]); b.rotation.y = rnd() * 3; }
    mergeStatic(pile);
    fire = v3(F.fire.x, F.fire.y + 0.7, F.fire.z);
  }
  return {
    groups, festival, fire, summer: summer.glow, chimes: summer.chimes > 0,
    update: (t) => {
      const wind = Math.min(U.uSway.value, 1.6), gale = U.uGale.value;
      if (groups.spring.visible) fly(t);
      if (groups.summer.visible) summer.update(t);
      for (const s of swings) s.o.rotation[s.axis] = s.by * (Math.sin(t * 1.25 + s.at) * 0.6 + Math.sin(t * 2.9 + s.at * 2.3) * 0.4) * (0.25 + wind * 0.75) + (s.axis === 'y' ? 0 : s.by * gale * 0.8);
      if (blaze && groups.winter.visible) blaze.animate?.(t, 1 - Math.min(1, U.uRain.value * 2));
    },
  };
}

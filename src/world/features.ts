import { rgb, TUNE } from '../tune';
import * as THREE from 'three';
import type { BridgeFx } from './bridgeFx';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, PPU, toonMat } from '../render/shared';
import { boxGeo, colMat, texMat } from '../render/textures';
import { BridgeKind, bridgeKind, DECK_HALF, DECK_THICKNESS, LANDING, LANDING_APRON, bankMouths, bridgeLanding, bridgeLandingState, bridgeProfiles,
  armHeight, bridgeArmSections, deckCode, joinedDeck, junctionBounds, landingApronWidth, landingCoords, linkBit, offsetTile, straightDeck, type DeckProfile } from './bridges';
import { CAP, STRINGER, bridgeSupports, type Pier, type Point } from './bridgeSupports';
import { stonePierGeometry, stonePierOutline, type WaterContact } from './stonePierMesh';
import { timberArchGeometry } from './timberBridgeArch';
import { stoneBridgeLayout, type StoneLayout } from './stoneBridge';
import { stoneSlabGeometry, stoneArchGeometry, stoneArchRingGeometry, stoneParapetGeometry, stoneCopingGeometry, ARCH_STONES } from './stoneBridgeMesh';
import type { BridgePlan } from './edit';
import { tileRegions, type TileRect } from './regions';
import { buildPathNet, SEG, type PathNet, type Threshold } from './pathNet';
import type { Conditions, Ecology } from './ecology';
import { DIRS, GN, HALF, K2, LH, N, Surface, World } from './world';
import { gateGroup, spillMesh } from './paddySpill';
import { buildCanalNet, canalGroup, paintCanals, type CanalFeed, type CanalNet } from './canal';
import { rackGroup } from './paddyRacks';
import { BED, bedOrigin, covered, HOOP, hoopStart, narukoGroup, nursery, nurseryGroup, strawGroup } from './paddyProps';
import { BUND, canalSide, fieldShape, harvested, HARVEST_COLORS, hillOrigin, hillPitch, hillStands, PADDY_COLORS, paddyPlan, paddySheen, PATH_WATER, type PaddyPhase, type PaddyPlan } from './paddy';
import { lanternPaper } from '../objects/build';

// ---------- path painting ----------
// One texel per art pixel; noise scales and edge widths are in 16-px units times S, so paths keep the same
// shape at any density and the extra pixels go into finer edges and cobbles.
const P = PPU, S = PPU / 16, PX = N * P;
/** The path surface is built in chunks of this many tiles a side. */
const CHUNK = 6, CHUNKS = Math.ceil(N / CHUNK);
/**
 * One island's path image and material. Each Features owns its own: the build menu's scratch island
 * must never paint over the real island's paths.
 */
function makePathLayer(showGrid: boolean) {
  const canvas = typeof document === 'undefined' ? new OffscreenCanvas(PX, PX) : document.createElement('canvas');
  canvas.width = canvas.height = PX;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(PX, PX);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.colorSpace = THREE.SRGBColorSpace;
  const mat = toonMat({ map: tex, alphaTest: 0.5, snowMix: 0.5, ground: true, form: 0.45, gridTiles: showGrid ? N : 0, pathCodes: PX, settle: true });
  mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -1;
  return { ctx, img, tex, mat };
}
type PathLayer = ReturnType<typeof makePathLayer>;

/** Smooth value noise in [0, 1). */
function vnoise(x: number, y: number, salt: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi, s = (t: number) => t * t * (3 - 2 * t);
  const a = hash3(xi, yi, 0, salt), b = hash3(xi + 1, yi, 0, salt), c = hash3(xi, yi + 1, 0, salt), d = hash3(xi + 1, yi + 1, 0, salt);
  return a + (b - a) * s(xf) + (c - a) * s(yf) + (a - b - c + d) * s(xf) * s(yf);
}

/** Something standing in raked gravel (a rock, a lantern, a basin): the rake circles it. `r` is its radius. */
export interface GravelIsland { x: number; z: number; r: number }

/** For each tile of an area surface (gravel, paddy), whether its body (same surface, same level) runs longer
 * along x than along z: gravel is raked, and rice planted, along a body's long side. */
function bodyAxes(W: World, surface: Surface) {
  const along = new Int8Array(N * N).fill(-1), seen = new Uint8Array(N * N);
  const is = (x: number, z: number) => W.hasLand(x, z) && W.surface(x, z) === surface;
  for (let t0 = 0; t0 < N * N; t0++) {
    if (seen[t0] || !is(t0 % N, (t0 / N) | 0)) continue;
    const body = [t0]; seen[t0] = 1;
    let x0 = N, x1 = -1, z0 = N, z1 = -1;
    for (let q = 0; q < body.length; q++) {
      const t = body[q], x = t % N, z = (t / N) | 0;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      for (const [dx, dz] of DIRS) {
        const nx = x + dx, nz = z + dz, u = nz * N + nx;
        if (W.inBounds(nx, nz) && !seen[u] && is(nx, nz) && W.level(nx, nz) === W.level(x, z)) { seen[u] = 1; body.push(u); }
      }
    }
    for (const t of body) along[t] = x1 - x0 >= z1 - z0 ? 1 : 0;
  }
  return along;
}

/**
 * Raked gravel (karesansui), one tile of it: pale gravel combed into even grooves along its body's long side,
 * in rings around whatever stands in it, edged with a kerb of small stones and a little moss where it meets
 * other ground.
 */
function paintGravel(W: World, tx: number, tz: number, put: (px: number, pz: number, c: number[]) => void, islands: readonly GravelIsland[], alongX: boolean) {
  const SP = Math.round(4 * S), RINGS = 4;
  const near = islands.filter((o) => Math.abs(o.x - (tx - HALF + 0.5)) < 1.5 + o.r && Math.abs(o.z - (tz - HALF + 0.5)) < 1.5 + o.r);
  const open = (dx: number, dz: number) => !W.isGravel(tx + dx, tz + dz);
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const px = tx * P + i, pz = tz * P + j, x = (px + 0.5) / P - HALF, z = (pz + 0.5) / P - HALF;
    // how far (in art pixels) to the nearest side or corner that meets other ground
    let edge = Infinity;
    if (open(-1, 0)) edge = Math.min(edge, i + 0.5); if (open(1, 0)) edge = Math.min(edge, P - i - 0.5);
    if (open(0, -1)) edge = Math.min(edge, j + 0.5); if (open(0, 1)) edge = Math.min(edge, P - j - 0.5);
    for (const [dx, dz, cx, cz] of [[-1, -1, 0, 0], [1, -1, P, 0], [-1, 1, 0, P], [1, 1, P, P]]) if (open(dx, dz)) edge = Math.min(edge, Math.hypot(i + 0.5 - cx, j + 0.5 - cz));
    edge += (vnoise(px / (3 * S), pz / (3 * S), 61) - 0.5) * 1.6 * S;
    if (edge < 2.6 * S) {
      // the kerb: small rounded stones, moss and grass between them
      const cell = Math.floor(px / (2.5 * S)) * 31 + Math.floor(pz / (2.5 * S)) * 17, h = hash3(cell, 0, 0, 62);
      if (edge < 0.8 * S || hash3(px, pz, 0, 63) < 0.22) put(px, pz, h > 0.5 ? [86, 104, 72] : [74, 92, 64]);
      else put(px, pz, h > 0.66 ? [150, 146, 136] : h > 0.33 ? [128, 125, 117] : [112, 110, 104]);
      continue;
    }
    // the rake: rings around anything standing in the gravel, straight grooves elsewhere
    let v = alongX ? pz : px, ring = Infinity;
    for (const o of near) ring = Math.min(ring, (Math.hypot(x - o.x, z - o.z) - o.r) * P);
    if (ring < RINGS * SP) v = Math.max(0, ring);
    const k = ((v % SP) + SP) % SP, grain = hash3(px, pz, 0, 64);
    let c = k < S ? [168, 165, 154] : k < 2 * S ? [231, 228, 218] : [211, 207, 195];
    if (grain < 0.07) c = c.map((q) => q - 14); else if (grain > 0.97) c = c.map((q) => q + 8);
    put(px, pz, c);
  }
}

/** Does any of this tile's ground show rock (the rock study)? Its rock (or the stones off its edge) is painted. */
function rockTile(W: World, tx: number, tz: number) {
  if (!W.hasLand(tx, tz)) return false;
  for (let gz = tz * K2; gz <= (tz + 1) * K2; gz++) for (let gx = tx * K2; gx <= (tx + 1) * K2; gx++) if (W.rockS[gz * GN + gx] > 0.12 || W.rockNearS[gz * GN + gx] > 0.08) return true;
  return false;
}

/** Weathered grey stone: a warmer and a cooler plate, a pale and a dark one. */
const ROCK_TONES = [[158, 154, 143], [146, 145, 137], [170, 165, 152], [136, 135, 128]];
/**
 * Bare rock, one tile of it (the rock study): the top of a rock plateau or an outcrop, as one weathered slab (not
 * laid stones): broad patches of warmer and cooler grey, paler where it weathers; a few long cracks wandering across
 * it and broken off, finer short ones between, each crack's one lip lit and the other in shade; moss in the cracks
 * where it's damp and shaded; lichen in pale spots and the odd rust one; pits. Where the rock meets other ground its edge breaks up, and loose stones lie off it in the
 * grass. Steep ground is left to the cliff (the ground's own rock face).
 */
function paintRock(W: World, tx: number, tz: number, put: (px: number, pz: number, c: number[], code?: number) => void, cond?: (x: number, z: number) => Conditions) {
  const damp = cond ? (() => { const c = cond(tx - HALF + 0.5, tz - HALF + 0.5); return Math.min(1, c.moisture + 0.7 * c.shade); })() : 0;
  const steep = new Map<number, boolean>();
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const px = tx * P + i, pz = tz * P + j, x = (px + 0.5) / P - HALF, z = (pz + 0.5) / P - HALF;
    // the edge with the turf: over how near the rock is (a band about a tile and a half wide), a broad wander into
    // bays and points, and a finer nibble
    const edge = W.rockNearAt(x, z) + (vnoise(px / (2 * S), pz / (2 * S), 131) - 0.5) * 0.24 + (vnoise(px / (10 * S), pz / (10 * S), 132) - 0.5) * 0.34;
    if (edge < 0.18) continue;
    const ck = ((pz >> 2) * PX + (px >> 2));
    let st = steep.get(ck);
    if (st === undefined) { st = W.slopeAt(x, z) > 0.85; steep.set(ck, st); }
    if (st) continue;
    // small patches of the rock showing through the turf just off its edge
    const patch = edge > 0.3 && edge < 0.5 && vnoise(px / (4 * S), pz / (4 * S), 173) > 0.66 - (edge - 0.3) * 0.5;
    if (edge < 0.5 && !patch) {
      // loose stones off the edge, in the grass: a few small rounded ones, lit above and shaded below
      const sx = Math.floor(px / (3 * S)), sz = Math.floor(pz / (3 * S)), h = hash3(sx, sz, 0, 133);
      if (h > (edge - 0.18) * 1.3) continue;
      const ox = (sx + 0.3 + 0.4 * hash3(sx, sz, 1, 133)) * 3 * S, oz = (sz + 0.3 + 0.4 * hash3(sx, sz, 2, 133)) * 3 * S, r = (0.55 + 0.5 * hash3(sx, sz, 3, 133)) * S;
      const dx = px + 0.5 - ox, dz = pz + 0.5 - oz, d = Math.hypot(dx, dz);
      if (d > r) continue;
      const t = ROCK_TONES[Math.floor(hash3(sx, sz, 4, 133) * 4)], k = dz > r * 0.35 ? 0.76 : dz < -r * 0.3 ? 1.08 : 0.95;
      put(px, pz, t.map((v) => v * k), PATH_BARE);
      continue;
    }
    // near its edge the turf comes in: pockets of it in the slab, fewer further in (unpainted: the ground's own
    // turf shows, in its season, and grass may grow there)
    const inward = Math.max(0, Math.min(1, (edge - 0.5) / 0.25));
    if (inward < 1 && vnoise(px / (5 * S), pz / (5 * S), 171) > 0.54 + 0.36 * inward) continue;
    // the slab: broad patches of one grey or another, paler where it weathers and greyer in the hollows
    const w = vnoise(px / (16 * S), pz / (16 * S), 139), weather = w > 0.62 ? 1.06 : w < 0.36 ? 0.93 : 1;
    const tone = Math.min(3, Math.floor(vnoise(px / (11 * S), pz / (11 * S), 153) * 4.4));
    let c = ROCK_TONES[tone].map((v) => v * weather);
    // joints: a few long cracks wandering across it (where a smooth noise crosses its middle), broken off here and
    // there, and shorter fine ones between; each crack's one lip lit and the other in shade
    const bend = 6 * S * (vnoise(px / (20 * S), pz / (20 * S), 155) - 0.5), qx = px + bend, qz = pz - bend;
    const n1 = vnoise(qx / (10 * S), qz / (10 * S), 151) - 0.5, on1 = vnoise(px / (12 * S), pz / (12 * S), 157) > 0.42;
    const n2 = vnoise(qx / (4 * S), qz / (4 * S), 159) - 0.5, on2 = vnoise(px / (6 * S), pz / (6 * S), 161) > 0.68;
    // (wider toward the edge, where the turf grows into them)
    const widen = 1 + 1.6 * (1 - inward);
    const crack = (on1 && Math.abs(n1) < 0.024 * widen) || (on2 && Math.abs(n2) < 0.03 * widen);
    if (crack && inward < 1 && (on1 && Math.abs(n1) < 0.024 * (widen - 1) || on2 && Math.abs(n2) < 0.03 * (widen - 1))) continue;
    if (crack) {
      // a darker line of the rock itself, or grown with moss where it's damp and shaded
      const g = vnoise(px / (4 * S), pz / (4 * S), 143) + damp * 0.45;
      c = g > 0.88 ? [94, 114, 70] : g > 0.74 ? [96, 108, 80] : c.map((v) => v * 0.66);
    } else if (on1 && Math.abs(n1) < 0.06) c = c.map((v) => v * (n1 > 0 ? 1.06 : 0.88));
    else {
      const lichen = vnoise(px / (3 * S), pz / (3 * S), 145), h = hash3(px, pz, 0, 147);
      if (lichen > 0.8 && h > 0.45) c = h > 0.96 ? [176, 136, 92] : [186, 183, 152];
      else if (h < 0.018) c = c.map((v) => v * 0.8); // pits
    }
    // the turf's edge hangs a little over the rock: a ragged line of shade just inside it
    if ((edge < 0.535 || patch) && hash3(px, pz, 1, 147) < 0.8) c = c.map((v) => v * (patch ? 0.9 : 0.78));
    put(px, pz, c, PATH_BARE);
  }
}

/**
 * A rice paddy, one tile of it, in its season. It reads as a crop by its order and as a paddy by its water: hills
 * exactly on a grid in unbroken rows along their plot's long side, flat colours under one broad sheen (never
 * speckle), and the water showing between the rows. Flooded and bright with the sky, seedlings in rows, in spring;
 * rows of green rice over sky-blue water in summer; gold over damp mud in autumn; stubble on wet mud with puddles
 * in winter. A raised grass bund (aze) rings each plot, its inner face dropping in shadow to a dark wet lip and a
 * band of open water; between two plots of one field the bund is shared (half on either side). Its water is marked
 * (PATH_WATER) for the path material to mirror the sky and what stands around in. Where a terrace steps down to
 * the next plot, a notch (mizuguchi) breaks both bunds, framed by two stones: water runs through it in spring and
 * summer (foaming where it lands below), and it stands dry once the fields are drained.
 */
function paintPaddy(W: World, tx: number, tz: number, put: (px: number, pz: number, c: number[], code?: number) => void, plan: PaddyPlan, season: PaddyPhase) {
  const t = tz * N + tx, me = plan.plot[t], lv = W.level(tx, tz), alongX = plan.alongX[t] === 1;
  // a plot harvested in autumn looks like the winter's stubble, in the autumn's colours
  const cut = harvested(plan, me, season), phase: PaddyPhase = cut ? 3 : season, C = cut ? HARVEST_COLORS : PADDY_COLORS[phase];
  const tone = plan.tone[me] ?? 0, pitch = hillPitch(P), origin = hillOrigin(plan, me, alongX, P);
  // each plot a little apart: greener or yellower, a touch lighter or darker
  const shift = (c: number[]) => [c[0] * (1 + 0.04 * tone) + 5 * tone, c[1] * (1 + 0.04 * tone) + 2 * tone, c[2] * (1 + 0.04 * tone) - 3 * tone];
  const lit = shift(C.lit), mid = shift(C.mid), dark = shift(C.dark), litMid = mixC(mid, lit, 0.5), darkMid = mixC(mid, dark, 0.5);
  const BW = BUND.outer * S, LIP = BW + BUND.lip * S, shape = fieldShape(W, plan, tx, tz, P);
  // the notches in this tile's edges: which side, where along it, and whether the water comes in (from above)
  const notches: [number, number, number, boolean][] = [];
  DIRS.forEach(([dx, dz], s) => { const at = plan.notch.get(t * 4 + s); if (at !== undefined) notches.push([s, dx, at * P, W.level(tx + dx, tz + dz) > lv]); });
  const wet = phase <= 1, WATER = wet ? PATH_WATER : 0, FOAM = [214, 228, 230], STONE = [132, 130, 120];
  // the intake from the river or pond beside, if this tile has it: which side, and where along it
  // (a canal's gate cuts through a plain bund; a river's through the broad bank)
  const BANK = BUND.bank * S, TRACK = [146, 126, 94];
  // (a nursery plot in spring is sown in beds, not planted in rows)
  const sown = phase === 0 && nursery(plan, me), bedO = sown ? bedOrigin(plan, me, alongX, P) : 0, bedP = (BED.bed + BED.walk) * S;
  const sheetStart = sown ? hoopStart(plan, me, alongX, P) : 0;
  const gates: [number, number, number, number][] = [];
  DIRS.forEach(([dx, dz], s) => { const at = plan.intake.get(t * 4 + s); if (at !== undefined) gates.push([s, dx, at * P, canalSide(W, tx, tz, tx + dx, tz + dz) ? BW : BANK]); });
  // hill size (half across the row, half along it): seedlings stand apart; grown hills join into unbroken rows
  const grow = phase === 0 ? 0.9 + 0.15 * tone : 1;
  const ra = [0.85, 1.1, 1.2, 0.5][phase] * S * grow, rl = [0.8, 1.6, 1.6, 0.55][phase] * S * grow;
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const px = tx * P + i, pz = tz * P + j, x = i + 0.5, z = j + 0.5;
    // how far into the field (art pixels), measured from the bund's outer foot; outside it, the ground shows
    const h = hash3(px, pz, 0, 72), dith = (px ^ pz) & 1 ? 0.04 : -0.04;
    // the intake: a channel cut through the bank from the river to the field, open water beyond the gate (mid-bank)
    // all year, and inside it while the fields are flooded; mud where it's let dry
    let fed = false;
    for (const [side, dx, at, reach] of gates) {
      const off = Math.abs((dx ? z : x) - at), from = shape.from(side, x, z);
      if (off >= 1.6 * S || from >= reach + BUND.lip * S + 0.4 * S) continue;
      fed = true;
      if (off >= 1.1 * S) { if (from >= -0.5 * S) put(px, pz, from < reach ? C.lip : C.bund.map((v) => v * 0.8)); else fed = false; }
      else if (from < reach / 2 || wet) put(px, pz, from > reach - 1.5 * S && wet && h > 0.55 ? C.glint : C.ground, PATH_WATER);
      else put(px, pz, C.lip);
      break;
    }
    if (fed) continue;
    const e = shape.depth(x, z);
    if (e < 0) continue;
    // a notch through the bund: a stone either side, the water running through (white where it falls in below)
    let notched = false;
    for (const [side, dx, at, inflow] of notches) {
      const dist = shape.side(side, x, z), off = Math.abs((dx ? z : x) - at);
      if (dist >= LIP + 0.4 * S || off >= 1.7 * S) continue;
      notched = true;
      if (off > 1.0 * S && dist < BW) put(px, pz, dist < BW / 2 === off < 1.35 * S ? STONE : STONE.map((v) => v * 0.76));
      else if (!wet) put(px, pz, C.lip);
      else if (inflow && dist < LIP && h > 0.3 + 0.12 * dist / S) put(px, pz, FOAM, WATER); // churned white, settling as it spreads
      else put(px, pz, h > 0.6 ? C.glint : C.ground, WATER);
      break;
    }
    if (notched) continue;
    if (e < BW) {
      // a raised grass ridge: its outer foot, a crown of grass mottled light and dark like the meadow (a few bright
      // blades, clover flowers in spring, fallen red petals under the spider lilies in autumn), and the inner face
      // dropping in shadow. A bund shared by two plots (its middle on the tile's edge) has a broken earth track worn
      // down its middle, and a broad bank against water one along its crown.
      const shared = shape.inner(x, z), face = e > BW - 0.9 * S, foot = !shared && e < 0.6 * S;
      const m = vnoise(px / (2.2 * S), pz / (2.2 * S), 77) + (h - 0.5) * 0.3;
      let c = face ? C.bund.map((v) => v * 0.7) : foot ? C.bund.map((v) => v * 0.86)
        : m < 0.36 ? C.bund.map((v, q) => v * 0.9 - (q === 1 ? 0 : 4)) : m > 0.7 ? C.bund.map((v, q) => v * 1.14 + (q === 2 ? 0 : 6)) : C.bund.map((v) => v * 1.03);
      if (!face && !foot) {
        if (h > 0.94) c = c.map((v) => v + 16);
        else if (season === 0 && h < 0.035) c = [226, 228, 214];
        else if (season === 2 && h < 0.05 && vnoise(px / (9 * S), pz / (9 * S), 78) > 0.62) c = [204, 54, 46];
      }
      const wear = vnoise((px + pz) / (3.5 * S), (px - pz) / (40 * S), 79);
      if (shared && e < 0.75 * S && wear > 0.28 && h < 0.92) c = h < 0.15 ? TRACK.map((v) => v - 16) : wear > 0.6 ? TRACK : mixC(TRACK, C.bund, 0.4);
      if (Math.abs(e - BW * 0.45) < 0.45 * S && h < 0.85 && shape.bank(x, z)) c = h < 0.12 ? TRACK.map((v) => v - 14) : TRACK;
      put(px, pz, c); continue;
    }
    if (e < LIP) { put(px, pz, C.lip); continue; } // the wet foot of the bund
    if (sown) {
      // a nursery plot in spring: long beds sown thick with seedlings, walkways of water between them and round them
      const across = (alongX ? pz : px) + 0.5 - bedO, f = across - Math.floor(across / bedP) * bedP;
      if (e < LIP + BUND.water * S || f < BED.walk * S) { put(px, pz, h > 0.72 ? C.glint : C.ground, PATH_WATER); continue; }
      const n = vnoise(px / (1.6 * S), pz / (1.6 * S), 81) + (h - 0.5) * 0.5;
      let c = f < (BED.walk + 0.8) * S ? SEED_DARK : n > 0.66 ? SEED_LIT : n < 0.34 ? SEED_DARK : SEED;
      if (covered(plan, me, Math.floor(across / bedP))) {
        // a sheet over the hoops: the seedlings pale and soft through it, a hoop's line across it every so often, its
        // edges along the bed a shade darker where it's pinned down
        const along = (alongX ? px : pz) + 0.5 - sheetStart, rib = Math.abs((along / (HOOP * P)) % 1 - 0.5) * HOOP * P < 0.75;
        c = mixC(c, SHEET, 0.5);
        if (rib) c = mixC(c, SHEET_RIB, 0.6);
        else if (f < (BED.walk + 0.9) * S || f > (BED.walk + BED.bed - 0.9) * S) c = mixC(c, SHEET_RIB, 0.35);
        else if (h > 0.93) c = mixC(c, SHEET, 0.5); // a glint on the sheet
      }
      put(px, pz, c);
      continue;
    }
    // the nearest hill: its row, then the hills along it (exactly on the grid)
    const across = (alongX ? pz + 0.5 : px + 0.5) - origin.across, along = (alongX ? px + 0.5 : pz + 0.5) - origin.along;
    const r = Math.floor(across / pitch.row), da = (across - (r + 0.5) * pitch.row) / ra, k = Math.floor(along / pitch.plant);
    let dl = Infinity, kq = k;
    for (let q = k - 1; q <= k + 1; q++) { const l = Math.abs(along - (q + 0.5) * pitch.plant) / rl; if (l < dl) { dl = l; kq = q; } }
    const d = Math.hypot(da, dl), hc = origin.across + (r + 0.5) * pitch.row, hl = origin.along + (kq + 0.5) * pitch.plant;
    const stands = e >= LIP && hillStands(W, plan, me, alongX ? hl : hc, alongX ? hc : hl, P);
    if (stands && d < 1) {
      // the row's lit side, its body and its shaded side, the body lighter or darker under the sheen
      const sheen = paddySheen(px, pz, P) + dith;
      let c = da < -0.4 ? lit : da > 0.45 ? dark : sheen > 0.6 ? litMid : sheen < 0.4 ? darkMid : mid;
      if (phase === 2 && da < 0 && sheen > 0.5) c = lit; // ripe heads catching the light
      put(px, pz, c); continue;
    }
    // between the rows: the plants' shadow on their far side, then water with the sky in it, or mud
    let c = C.ground, code = WATER;
    const sky = vnoise(px / (14 * S), pz / (5 * S), 74) + (vnoise(px / (3 * S), pz / (3 * S), 75) - 0.5) * 0.25 + dith;
    if (stands && da > 0 && da < 1.45 && phase !== 3) c = C.shadow;
    else if (phase === 0) { if (sky > 0.62) c = C.glint; else if (sky < 0.3) c = C.shadow.map((v, q) => (v + C.ground[q]) / 2); }
    else if (phase === 1 && sky > 0.7) c = C.glint;
    else if (cut) { if (h > 0.93) c = h > 0.975 ? lit : mid; } // drying mud, straw strewn about
    else if (phase === 3) { if (vnoise(px / (6 * S), pz / (6 * S), 73) > 0.66) { c = C.glint; code = PATH_WATER; } else if (h > 0.96) c = mid; }
    put(px, pz, c, code);
  }
}

/** A nursery bed's seedlings: bright, thick and fine. */
const SEED = [118, 170, 72], SEED_LIT = [154, 202, 96], SEED_DARK = [86, 138, 60];
/** A nursery bed's sheet: pale, the seedlings showing through it, and the line of a hoop under it. */
const SHEET = [214, 222, 208], SHEET_RIB = [150, 160, 138];
/** Mud, dust and the sky in a puddle, for the conditions a path lies in. */
const MUD = [86, 64, 46], DUST = [150, 126, 94], PUDDLE = [104, 122, 130], MOSS = [86, 104, 64], GROUT = [100, 106, 98];
const mixC = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);

/**
 * One stone of a stone path, laid in its own frame: `s` runs along the path (from the start of its stretch) and `a`
 * across it (from the centreline), within a half width `w`: slabs of varied lengths across the path, in two
 * staggered lanes where it's broad. Each has its own tone and a lit and a shaded edge; the joints between are
 * grout or moss (more moss where it's damp or shaded), now and then grass. Null: grass shows through there.
 */
function stoneAt(s: number, a: number, w: number, seed: number, px: number, pz: number, damp: number) {
  const j = 1; // joints a pixel or two wide (at 32 px a tile a path is only some 26 px across)
  // one lane of slabs, or two staggered ones on a broad path
  const lanes = w > 0.42 * P ? 2 : 1, split = (hash3(seed, 3, 0, 511) - 0.5) * 0.16 * P;
  const lane = lanes === 2 && a > split ? 1 : 0;
  const lo = lanes === 2 && lane ? split : -w, hi = lanes === 2 && !lane ? split : w, len = (lanes === 2 ? 0.36 : 0.3) * P;
  // walk the stones of this lane from just before the stretch's start until one covers s
  let b0 = -(1 + hash3(seed, lane + 7, 0, 512)) * len, k = 0, b1 = b0;
  for (; k < 12; k++) {
    b1 = b0 + len * (0.7 + 0.6 * hash3(seed, lane + 7, k, 513));
    if (s < b1) break;
    b0 = b1;
  }
  const id = hash3(seed, lane + 7, k, 514), edge = Math.min(s - b0, b1 - s, a - lo, hi - a);
  if (edge < j) {
    if (hash3(px, pz, 0, 515) > 0.82) return null; // grass in the joint
    return hash3(px, pz, 0, 516) < 0.35 + 0.5 * damp ? MOSS : GROUT;
  }
  const base = 140 + (id - 0.5) * 28, warm = (hash3(seed, lane, k, 517) - 0.5) * 8;
  let c = [base + warm, base + 7, base - 2];
  // lit on the near edges, shaded on the far ones; moss creeping in from the edges where it's damp
  if (s - b0 < 1.5 * S || a - lo < 1.5 * S) c = c.map((v) => v + 16);
  else if (b1 - s < 1.5 * S || hi - a < 1.5 * S) c = c.map((v) => v - 14);
  if (edge < 2 * S && hash3(px, pz, 0, 518) < damp * 0.45) c = mixC(c, MOSS, 0.7);
  return c;
}

/**
 * What a path pixel tells the shader, in its alpha (255 less these bits; anything at or above half is drawn):
 * dirt (sunk a little below the turf: its edges take the light and shade of a low bank), a low spot where rain
 * stands, the trodden middle (snow lies thinner there), and the turf edge (grass may stand on it).
 */
export const PATH_DIRT = 1, PATH_RUT = 2, PATH_TROD = 4, PATH_TURF = 8;
/** Bare rock in the path image (above the canals' codes): snow lies on it whole, as on the meadow, not trodden thin. */
export const PATH_BARE = 64;
/** Something a path steps around (in island pixels): it bends away and narrows a little. */
export interface PathObstacle { x: number; z: number; r: number }
/** What stands beside the paths, from the game: what they step around, and tree roots running across them. */
export interface PathSurroundings {
  /** Obstacles near a tile. */
  obstacles?: (tx: number, tz: number) => PathObstacle[];
  /** Roots near a tile, each a line of points (x, z, radius; island pixels) from the trunk outward. */
  roots?: (tx: number, tz: number) => number[][];
}

/**
 * Repaint the path image over a block of tiles (default: all of it): paths from the network's smooth
 * centrelines, plus the gravel, the rice fields and the worn patches at bridge landings.
 */
function paintPaths(W: World, layer: PathLayer, net: PathNet, r: TileRect = [0, 0, N - 1, N - 1], islands: readonly GravelIsland[] = [], phase: PaddyPhase = 0,
  cond?: (x: number, z: number) => Conditions, only?: ReadonlySet<number>, bodies?: { gravel: Int8Array; paddy: PaddyPlan }, around?: PathSurroundings, canals?: CanalNet) {
  const tx0 = Math.max(0, r[0]), tz0 = Math.max(0, r[1]), tx1 = Math.min(N - 1, r[2]), tz1 = Math.min(N - 1, r[3]);
  if (tx0 > tx1 || tz0 > tz1) return;
  const img = layer.img, data = img.data, G = net.seg;
  // (`only`: just these tiles of the block; the rest of it keeps what's there)
  if (only) for (const t of only) { const x = t % N, z = (t / N) | 0; for (let pz = z * P; pz < (z + 1) * P; pz++) data.fill(0, (pz * PX + x * P) * 4, (pz * PX + (x + 1) * P) * 4); }
  else for (let pz = tz0 * P; pz < (tz1 + 1) * P; pz++) data.fill(0, (pz * PX + tx0 * P) * 4, (pz * PX + (tx1 + 1) * P) * 4);
  const put = (px: number, pz: number, c: number[], code = 0) => { const i = (pz * PX + px) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255 - code; };
  const worn = rgb(TUNE.paths.dirtMid), wornLight = rgb(TUNE.paths.dirtLight), axes = bodies?.gravel ?? bodyAxes(W, Surface.Gravel), plan = bodies?.paddy ?? paddyPlan(W);
  const T = TUNE.paths, dirtW = T.width * P, stoneW = Math.max(0.4, T.width) * P;
  const dark = rgb(T.dirtDark), midC = rgb(T.dirtMid), light = rgb(T.dirtLight), rut = dark.map((v) => v - 12);
  // junctions: where two chains meet, their union is rounded (a smooth minimum over this many pixels)
  const K = 0.18 * P, smin = (a: number, b: number) => { const h = Math.max(K - Math.abs(a - b), 0) / K; return Math.min(a, b) - h * h * K * 0.25; };
  const chainD: number[] = [], chainId: number[] = [], FAR2 = (stoneW * 1.15 + T.edgeRoughness * S + 3 * S) ** 2;
  const none: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
  // how far a path bends away from what stands beside it, and how far off that starts
  const SHY = 0.2 * P, SHY_REACH = 0.8 * P;
  for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
    if (only && !only.has(tz * N + tx)) continue;
    if (!W.isWater(tx, tz) && rockTile(W, tx, tz)) paintRock(W, tx, tz, put, cond);
    if (W.isGravel(tx, tz)) { paintGravel(W, tx, tz, put, islands, axes[tz * N + tx] === 1); continue; }
    if (W.isPaddy(tx, tz)) { paintPaddy(W, tx, tz, put, plan, phase); continue; }
    if (!W.hasLand(tx, tz) || W.isWater(tx, tz)) continue;
    const t = tz * N + tx, path = W.isPath(tx, tz), lv = W.level(tx, tz), mouths = bankMouths(W, tx, tz);
    // the curves cut a little into the grass tiles beside a path (never under a building or onto another surface)
    // (only the pieces on this level that can reach into this tile at all)
    const tcx = (tx + 0.5) * P, tcz = (tz + 0.5) * P, reach2 = (1.35 * P) ** 2;
    const segs = path || (W.surface(tx, tz) === Surface.Grass && !W.pinned[t]) ? net.bins[t].filter((i) => {
      const o = i * SEG;
      if (G[o + 12] > lv || lv > G[o + 13]) return false;
      const ax = G[o], az = G[o + 1], ex = G[o + 2] - ax, ez = G[o + 3] - az, l = ex * ex + ez * ez;
      const u = l ? Math.max(0, Math.min(1, ((tcx - ax) * ex + (tcz - az) * ez) / l)) : 0, qx = tcx - ax - ex * u, qz = tcz - az - ez * u;
      return qx * qx + qz * qz < reach2;
    }) : [];
    const boxes = net.boxes[t], doors = net.doors[t];
    if (!segs.length && !mouths.length) continue;
    const obs = segs.length && around?.obstacles ? around.obstacles(tx, tz).filter((o) => Math.hypot(o.x - tcx, o.z - tcz) < o.r + SHY_REACH + 0.75 * P) : [];
    const roots = segs.length && around?.roots ? around.roots(tx, tz) : [];
    // the stairs' ramp is no slope for rain to cut into (its treads are flat)
    const ramped = path && DIRS.some(([dx, dz]) => W.ramp(tx, tz, tx + dx, tz + dz));
    // inside a broad plaza (a tile here or beside it has path all round) people cross every way: no tracks, no turf
    const deep = (x: number, z: number) => W.isPath(x, z) && [-1, 0, 1].every((dz) => [-1, 0, 1].every((dx) => W.isPath(x + dx, z + dz) && W.level(x + dx, z + dz) === W.level(x, z)));
    const broad = path && (deep(tx, tz) || DIRS.some(([dx, dz]) => deep(tx + dx, tz + dz)));
    // off a path tile, only the strip a curve's band can reach into (most of a grass tile beside a path is grass)
    let i0 = 0, i1 = P - 1, j0 = 0, j1 = P - 1;
    if (!path && !mouths.length) {
      const far = Math.sqrt(FAR2) + (obs.length ? SHY : 0);
      let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
      for (const k of segs) {
        const o = k * SEG;
        x0 = Math.min(x0, G[o], G[o + 2]); x1 = Math.max(x1, G[o], G[o + 2]); z0 = Math.min(z0, G[o + 1], G[o + 3]); z1 = Math.max(z1, G[o + 1], G[o + 3]);
      }
      i0 = Math.max(0, Math.floor(x0 - far) - tx * P); i1 = Math.min(P - 1, Math.ceil(x1 + far) - tx * P);
      j0 = Math.max(0, Math.floor(z0 - far) - tz * P); j1 = Math.min(P - 1, Math.ceil(z1 + far) - tz * P);
    }
    // the conditions and the ground's slope, sampled once for each 4 × 4 pixels
    const condAt: (Conditions | undefined)[] = [], slopeAt: ([number, number] | undefined)[] = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = tx * P + i, pz = tz * P + j, x = px + 0.5, z = pz + 0.5;
      // beside a rock, a lantern or a trunk the path bends away and narrows (the band is drawn as if this pixel
      // stood that much nearer to it)
      let sx = x, sz = z, pinch = 0;
      for (const o of obs) {
        const ox = x - o.x, oz = z - o.z, dd = Math.hypot(ox, oz), R = o.r + SHY_REACH;
        if (dd >= R || dd < 1e-3) continue;
        const k = Math.min(1, (R - dd) / SHY_REACH), f = k * k * (3 - 2 * k);
        sx -= ox / dd * f * SHY; sz -= oz / dd * f * SHY; pinch = Math.max(pinch, f);
      }
      // the nearest centreline of each chain nearby, and the nearest of all (whose stretch we're on); and the
      // nearest walked line (an inner one is only filled in, never walked along)
      chainD.length = 0; chainId.length = 0;
      let best = Infinity, bi = -1, bt = 0, walked = Infinity;
      for (const k of segs) {
        const o = k * SEG, ax = G[o], az = G[o + 1], ex = G[o + 2] - ax, ez = G[o + 3] - az, l = ex * ex + ez * ez;
        const u = l ? Math.max(0, Math.min(1, ((sx - ax) * ex + (sz - az) * ez) / l)) : 0;
        const qx = sx - ax - ex * u, qz = sz - az - ez * u, d2 = qx * qx + qz * qz, c = G[o + 15];
        const at = chainId.indexOf(c);
        if (at < 0) { chainId.push(c); chainD.push(d2); } else if (d2 < chainD[at]) chainD[at] = d2;
        if (d2 < best) { best = d2; bi = k; bt = u; }
        if (!G[o + 16] && d2 < walked) walked = d2;
      }
      // too far from any path to be painted (the widest band, with its rough edge): nothing more to work out
      if (best > FAR2 && !boxes.length && !doors.length && !mouths.length) continue;
      best = Math.sqrt(best);
      let d = Infinity;
      for (const cd of chainD) d = d === Infinity ? Math.sqrt(cd) : smin(d, Math.sqrt(cd));
      // what the stretch carries here
      let stone = 0, traffic = 0.5, tip = 0, s = 0, a = 0, seed = 0, framed = bi >= 0;
      if (bi >= 0) {
        const o = bi * SEG, f = (k: number) => G[o + k] + (G[o + k + 1] - G[o + k]) * bt;
        const q = f(4), qm = (G[o + 4] + G[o + 5]) / 2;
        stone = f(6); traffic = f(8); tip = f(10); seed = G[o + 14];
        s = (q - Math.floor(qm)) * P;
        const ex = G[o + 2] - G[o], ez = G[o + 3] - G[o + 1], l = Math.hypot(ex, ez);
        a = l ? ((sx - G[o]) * ez - (sz - G[o + 1]) * ex) / l : 0;
        if (!l) framed = false;
      }
      // plazas (solid where four path tiles meet) and door thresholds fill outright
      let inBox = false;
      for (let k = 0; k < boxes.length; k += 5) {
        const qx = Math.max(boxes[k] - sx, 0, sx - boxes[k + 2]), qz = Math.max(boxes[k + 1] - sz, 0, sz - boxes[k + 3]), bd = Math.hypot(qx, qz);
        if (bd < 0.5) inBox = true;
        if (bd < d) { if (bd <= best) { stone = boxes[k + 4]; traffic = 0.7; tip = 0; framed = false; } d = bd; }
      }
      let door = false;
      for (const dr of doors) {
        const into = (dr.x - x) * dr.dx + (dr.z - z) * dr.dz, side = Math.abs((x - dr.x) * dr.dz - (z - dr.z) * dr.dx);
        if (into >= -0.5 && into < 0.34 * P && side < 0.44 * P) { door = true; d = 0; stone = dr.stone; traffic = 1; tip = 0; framed = false; }
      }
      // a bridge's landing: the band opens out to the deck's width, and stops under its last plank
      let w = ((dirtW + (stoneW - dirtW) * stone) * (0.88 + 0.24 * traffic) * (1 - 0.25 * tip) +
        (1 - stone) * T.widthVariation * P * (vnoise(px / (14 * S), pz / (14 * S), 39) * 2 - 1)) * (1 - 0.22 * pinch);
      let apron = false, underDeck = false;
      for (const mouth of mouths) {
        const [into, across] = landingCoords(mouth, x / P - HALF, z / P - HALF);
        const width = mouth.widths[across < 0 ? 0 : 1];
        const stoneLanding = mouth.kind === BridgeKind.Stone;
        // The path previously resurfaced across the final stone pixels, fighting the bevel and grass.
        if (path && (!stoneLanding || into >= 0) && into < LANDING + (stoneLanding ? 0 : -2 / P) && Math.abs(across) < width) underDeck = true;
        if (!path) {
          // a small worn patch grounds the threshold even where the approach was left grassy
          if (into < LANDING - 1 / P || into > LANDING + LANDING_APRON) continue;
          const reach = landingApronWidth(width, into) - 0.012;
          const fade = Math.min(1, (reach - Math.abs(across)) * 12, (LANDING + LANDING_APRON - into) * 9);
          if (fade > hash3(px, pz, 0, 81)) { apron = true; d = 0; }
          continue;
        }
        const taper = Math.max(0, 1 - (into - LANDING - 1 / P) / 0.50);
        if (!taper) continue;
        const apronWidth = THREE.MathUtils.lerp(w / P, width, Math.min(1, taper));
        if (Math.abs(across) <= apronWidth) { apron = true; d = Math.min(d, Math.abs(across) * P); w = Math.max(w, apronWidth * P); }
      }
      if (underDeck) continue;
      if (!path && apron && !segs.length) { put(px, pz, vnoise(px / (4 * S), pz / (4 * S), 34) > 0.62 ? wornLight : worn, PATH_DIRT); continue; }
      if (d === Infinity) continue;
      // rough edge: a slow wander, a finer nibble, and single pixels dithered across the last one; on dirt the turf
      // reaches in here and there in tongues; a dead end also frays out into the grass
      const edge = w + (vnoise(px / (5 * S), pz / (5 * S), 31) * 2 - 1) * T.edgeRoughness * S * (1 - 0.6 * stone) + (vnoise(px / 2, pz / 2, 38) - 0.5) * 1.6 * S -
        (1 - stone) * Math.max(0, vnoise(px / (2.4 * S), pz / (2.4 * S), 48) - 0.6) * 6 * S;
      if (!apron && !door && (d > edge + 0.5 || (d > edge - 0.5 && hash3(px, pz, 0, 40) > 0.5))) continue;
      if (tip > 0.2 && hash3(px, pz, 0, 43) < tip * 0.9 * Math.min(1, d / Math.max(1, w))) continue;
      // off a path tile, keep off water and the ground under a building
      if (!path && (W.wetAt(x / P - HALF, z / P - HALF) > 0.3)) continue;
      const rim = d > edge - 1.5;
      const ck = (j >> 2) * 8 + (i >> 2);
      let C = condAt[ck];
      if (!C) C = condAt[ck] = cond ? { ...cond((tx * P + (i | 3) - 1) / P - HALF, (tz * P + (j | 3) - 1) / P - HALF) } : none;
      const damp = Math.min(1, Math.max(C.moisture, C.shade * 0.8));
      // dirt and stone blend where they meet: stones scattered into the dirt, earth washed over the slabs
      const isStone = stone > 0.97 || (stone > 0.03 && stone + (vnoise(px / (3 * S), pz / (3 * S), 44) - 0.5) * 0.8 > 0.5);
      if (!isStone) {
        // grass clumps, more on a quiet path and toward a dead end, mostly toward the edges
        const g = T.grassClumps * (1.7 - 1.4 * traffic + tip), tuftAt = 1 - 0.24 * g, tuftMid = 1 - 0.14 * g;
        const tuft = vnoise(px / (2.2 * S), pz / (2.2 * S), 32) > (d > w * 0.6 ? tuftAt : tuftMid) && hash3(px, pz, 0, 33) > 0.3;
        if (!apron && !door && !rim && tuft) continue;
        // a wide path is walked in tracks: between them, away from any walked line, the turf holds on in patches
        const dw = Math.sqrt(walked), quiet = !door && !apron && !broad && (inBox || dw > best + 1) ? Math.max(0, Math.min(1, (dw - 0.2 * P) / (0.14 * P))) : 0;
        if (quiet > 0 && vnoise(px / (2.6 * S), pz / (2.6 * S), 49) + (hash3(px, pz, 0, 54) - 0.5) * 0.25 < quiet * 0.75) continue;
        // a firm, paler tread down the middle and looser, darker soil toward the sides, mottled in broad patches
        const mid = d < w * 0.42;
        const n = vnoise(px / (5 * S), pz / (5 * S), 34) + (vnoise(px / (1.6 * S), pz / (1.6 * S), 36) - 0.5) * 0.3 + (mid ? 0.2 : d > w * 0.7 ? -0.14 : 0);
        let c = n < 0.36 ? dark : n < 0.7 ? midC : light, code = PATH_DIRT;
        if (rim && c === light) c = midC;
        if (mid && traffic > 0.3 && tip < 0.5 && !quiet) code |= PATH_TROD;
        // on a busy path, two ruts; and low spots down the middle where the rain stands
        const ra = Math.abs(a) / Math.max(1, w), rr = hash3(px, pz, 0, 35);
        if (framed && traffic > 0.55 && ra > 0.3 && ra < 0.44 && vnoise(px / (3 * S), pz / (3 * S), 46) > 0.32) { c = rut; code |= PATH_RUT; }
        if (d < w * 0.5 && vnoise(px / (7 * S), pz / (7 * S), 50) > 0.74 - 0.12 * traffic) code |= PATH_RUT;
        if (rr < 0.04) c = dark.map((v) => v - 14); else if (rr > 0.996) c = [158, 132, 100];
        const peb = d > w * 0.65 && vnoise(px / (1.3 * S), pz / (1.3 * S), 41) > 1 - 0.1 * T.pebbles * (1 + C.exposure);
        if (peb && !rim) c = hash3(px, pz, 0, 42) > 0.6 ? [136, 124, 106] : [116, 104, 90];
        // on a slope the rain runs down the path in thin grooves and washes stones out
        if (!ramped) {
          let gr = slopeAt[ck];
          if (!gr) gr = slopeAt[ck] = W.gradAt((tx * P + (i | 3) - 1) / P - HALF, (tz * P + (j | 3) - 1) / P - HALF);
          const sl = Math.hypot(gr[0], gr[1]);
          if (sl > 0.12 && sl < 1.2) {
            const ux = -gr[0] / sl, uz = -gr[1] / sl, k = Math.min(1, (sl - 0.12) / 0.4);
            const down = px * ux + pz * uz, cross = pz * ux - px * uz;
            if (!rim && vnoise(cross / (1.1 * S), down / (7 * S), 52) > 1 - 0.24 * k) { c = rut; code |= PATH_RUT; }
            else if (hash3(px, pz, 0, 53) < 0.035 * k) c = [128, 118, 104];
          }
        }
        // a tree's roots run across it, showing where the soil has worn off them
        for (const L of roots) for (let k = 0; k + 5 < L.length; k += 3) {
          const ax = L[k], az = L[k + 1], ex = L[k + 3] - ax, ez = L[k + 4] - az, l = ex * ex + ez * ez;
          const u = l ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l)) : 0, qx = x - ax - ex * u, qz = z - az - ez * u;
          const rad = Math.max(1.15, (L[k + 2] + (L[k + 5] - L[k + 2]) * u)), dd = Math.hypot(qx, qz);
          if (dd > rad || vnoise(px / (2.5 * S), pz / (2.5 * S), 51) < 0.2) continue;
          // lit along one side of its back, dark below
          c = dd < rad * 0.55 && qx * ez - qz * ex > 0 ? [122, 98, 74] : [80, 60, 46]; code = PATH_DIRT;
        }
        if (d > edge - 1.5 * S) code |= PATH_TURF;
        // damp ground darkens to mud, with puddles in the wet; exposed ground dries to dust; shade grows moss
        c = mixC(c, MUD, 0.55 * C.moisture);
        c = mixC(c, DUST, 0.4 * C.exposure * (1 - C.moisture));
        if (!rim && C.moisture > 0.45 && vnoise(px / (5 * S), pz / (5 * S), 45) > 1.08 - 0.4 * C.moisture) c = vnoise(px / (5 * S), pz / (5 * S), 45) > 1.13 - 0.4 * C.moisture ? PUDDLE : mixC(PUDDLE, MUD, 0.5);
        if (C.shade > 0.2 && d > w * 0.45 && hash3(px, pz, 0, 47) < 0.14 * C.shade) c = MOSS;
        put(px, pz, c, code);
      } else {
        // laid along the path (plazas and thresholds square to the island)
        let c = framed ? stoneAt(s, a, w, seed, px, pz, damp)
          : stoneAt(px % (2 * P), pz % (0.32 * P) - 0.16 * P, 0.16 * P, hash3(Math.floor(pz / (0.32 * P)), 0, 0, 519), px, pz, damp);
        if (!c) continue;
        if (rim) c = [91, 99, 89];
        c = mixC(c, [94, 100, 96], 0.3 * C.moisture);
        c = mixC(c, [176, 176, 164], 0.2 * C.exposure);
        put(px, pz, c);
      }
    }
  }
  // the canals, over it all (a canal crossing a path cuts through it)
  paintCanals(W, canals ?? buildCanalNet(W, plan), [tx0, tz0, tx1, tz1], only, put, phase);
  layer.ctx.putImageData(img, 0, 0, tx0 * P, tz0 * P, (tx1 - tx0 + 1) * P, (tz1 - tz0 + 1) * P);
}

/** The bridge's lacquer: vermilion railings and supports, with dark brown caps and beams. */
const BRIDGE_RED = '#a34a37', BRIDGE_DARK = '#4a332c';
/** Crossings at least this long (tiles) carry a lantern at each landing. */
const LANTERN_SPAN = 4;
/** A bronze onion finial (giboshi) for the posts at a bridge's landings, from its base on the post cap. */
const FINIAL = new THREE.LatheGeometry([[0, 0], [0.068, 0], [0.068, 0.02], [0.045, 0.035], [0.074, 0.075], [0.068, 0.11],
  [0.04, 0.14], [0.012, 0.17], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 8);

/** Tiles in the straight run that starts at `tile` and continues in direction `d`. */
function spanLength(W: World, tile: readonly [number, number], d: number) {
  let length = 1, current: [number, number] = [tile[0], tile[1]];
  while (bridgeKind(W, ...current) === BridgeKind.Wood && straightDeck(deckCode(W, ...current)) && deckCode(W, ...current) & linkBit(d)) {
    current = offsetTile(current, d);
    if (!deckCode(W, ...current)) break;
    length++;
  }
  return length;
}

/**
 * A tapered stone pier with pointed ends along its long axis, from below the bed to just above the water.
 * Indexed, with its own vertices per face (flat normals) and world-scaled UVs, like `boxGeo`.
 */
function pierGeometry({ x, z, ax, az, length, width, base, top }: Pier) {
  const ring = (inset: number) => {
    const half = length / 2 - inset, side = width / 2 - inset, nose = Math.min(0.3, width / 2) - inset * 0.5;
    // Around the footprint: one pointed end, one long side, the other pointed end, the other long side.
    return ([[-half - nose, 0], [-half, -side], [half, -side], [half + nose, 0], [half, side], [-half, side]] as const)
      .map(([l, w]) => new THREE.Vector3(x + ax * l - az * w, 0, z + az * l + ax * w));
  };
  const lower = ring(0).map(p => p.setY(base)), upper = ring(0.06).map(p => p.setY(top));
  const position: number[] = [], normal: number[] = [], uv: number[] = [], index: number[] = [];
  const face = (corners: THREE.Vector3[], uvs: [number, number][]) => {
    const n = new THREE.Vector3().subVectors(corners[1], corners[0]).cross(new THREE.Vector3().subVectors(corners[2], corners[0])).normalize();
    const first = position.length / 3;
    corners.forEach((c, i) => { position.push(c.x, c.y, c.z); normal.push(n.x, n.y, n.z); uv.push(...uvs[i]); });
    for (let i = 1; i + 1 < corners.length; i++) index.push(first, first + i, first + i + 1);
  };
  let around = 0;
  for (let i = 0; i < lower.length; i++) {
    const j = (i + 1) % lower.length, edge = lower[i].distanceTo(lower[j]);
    // Wound so the normal faces out of the footprint.
    face([lower[i], upper[i], upper[j], lower[j]],
      [[around / 2, base / 2], [around / 2, top / 2], [(around + edge) / 2, top / 2], [(around + edge) / 2, base / 2]]);
    around += edge;
  }
  face([...upper].reverse(), [...upper].reverse().map(p => [p.x / 2, p.z / 2] as [number, number]));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** Collects boxes per material and merges them into one mesh each. */
class Batch {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  box(mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0, rotX = 0) {
    const g = boxGeo(w, h, d);
    if (rotX) g.rotateX(rotX);
    if (rotY) g.rotateY(rotY);
    this.add(mat, g.translate(x, y, z));
  }
  add(mat: THREE.Material, g: THREE.BufferGeometry) { (this.parts.get(mat) ?? this.parts.set(mat, []).get(mat)!).push(g); }
  into(group: THREE.Group) {
    for (const [mat, list] of this.parts) {
      // (boxes and cylinders are indexed, a rough stone isn't: when they share a material, all go unindexed)
      const geos = list.some((g) => !g.index) && list.some((g) => g.index) ? list.map((g) => g.index ? g.toNonIndexed() : g) : list;
      const m = new THREE.Mesh(mergeGeometries(geos), mat);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      geos.forEach((g) => g.dispose()); list.forEach((g) => g.dispose());
    }
  }
}

/** Paths, bridges and fences drawn from the world grid. */
export class Features {
  readonly group = new THREE.Group();
  /** Live bridge decks, kept apart so a draft can hide them while it shows its own. */
  readonly bridgeGroup = new THREE.Group();
  readonly supportGroup = new THREE.Group();
  readonly stoneBridgeGroup = new THREE.Group();
  stoneLayout: StoneLayout = { slabs: [], piers: [], abutments: [], arches: [], blocks: [], paving: [], problem: null };
  private readonly bridgePreviewGroup = new THREE.Group();
  private bridgeDraft?: World;

  private paths: PathLayer;
  bridgeElevations: ReturnType<typeof bridgeProfiles> = new Map();
  /** The bridge lanterns' light positions. */
  private lamps: THREE.Vector3[] = [];

  /** Add the bridge lanterns to the night light pools after `start` lamps already set; returns the new count. */
  lights(out: THREE.Vector4[], start: number, kinds?: number[], halos?: number[]) {
    let n = start;
    for (const p of this.lamps) { if (n >= out.length) break; if (kinds) kinds[n] = 1; if (halos) halos[n] = 1; out[n++].set(p.x, p.y, p.z, 3.4); }
    return n;
  }

  /** The path image's surface, in chunks of CHUNK × CHUNK tiles (an edit rebuilds only the chunks it reaches). */
  private readonly pathGroup = new THREE.Group();
  private readonly pathChunks = new Map<number, THREE.Mesh>();
  /** The renderer (set by the game): a repaint uploads just the block it changed instead of the whole image. */
  renderer?: THREE.WebGLRenderer;
  /**
   * While set, a local repaint is queued rather than done at once: `update` (run each frame) paints the queued
   * tiles a few at a time, the nearest to `focus` first, so no single frame carries the whole repaint. The game
   * sets it; the build menu's scratch island paints at once.
   */
  deferPaint = false;
  /** While set (a stroke is being drawn), the queue's catch-up (surface and grass for the curves) waits. */
  holdSettle = false;
  /** Gravel bodies' long axes and the rice fields' layout, as of the last build (painting tile by tile reuses them). */
  private bodies?: { gravel: Int8Array; paddy: PaddyPlan };
  focus: [number, number] = [0, 0];
  private queue = new Set<number>();
  /** Tiles painted since the queue last ran dry (their surface chunks and grass catch up then). */
  private settled = new Set<number>();
  /** Called when a queued repaint has finished, with the tiles it covered (the game regrows the grass there). */
  onPainted?: (areas: TileRect[]) => void;

  /** Paint queued tiles for up to `budget` ms (the nearest to the focus first); when the queue runs dry, settle. */
  update(budget = 2) {
    if (!this.queue.size) {
      if (this.settled.size && !this.holdSettle) this.settle();
      return;
    }
    const start = performance.now(), [fx, fz] = this.focus;
    const order = [...this.queue].sort((a, b) => Math.hypot(a % N - fx, ((a / N) | 0) - fz) - Math.hypot(b % N - fx, ((b / N) | 0) - fz));
    const eco = this.ecology, c: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 }, cond = eco ? (x: number, z: number) => eco.sample(x, z, c) : undefined;
    this.bodies ??= { gravel: bodyAxes(this.world, Surface.Gravel), paddy: paddyPlan(this.world) };
    const painted: number[] = [];
    // one tile at a time (from a few hundredths of a millisecond beside a path to a couple for stone), until the budget is spent
    for (const t of order) {
      this.queue.delete(t); this.settled.add(t);
      const x = t % N, z = (t / N) | 0;
      paintPaths(this.world, this.paths, this.net, [x, z, x, z], this.gravelIslands?.() ?? [], this.paddyPhase, cond, undefined, this.bodies, this.around, this.canals);
      painted.push(t);
      if (performance.now() - start > budget) break;
    }
    // Only the tiles painted go up, a run of them along a row at a time: they're often scattered over the island,
    // and the block around them all could be the whole image, sent again every frame until the queue runs dry.
    painted.sort((a, b) => a - b);
    for (let i = 0; i < painted.length;) {
      let j = i + 1;
      while (j < painted.length && painted[j] === painted[j - 1] + 1 && painted[j] % N !== 0) j++;
      const z = (painted[i] / N) | 0;
      this.upload([painted[i] % N, z, painted[j - 1] % N, z]);
      i = j;
    }
    if (!this.queue.size && !this.holdSettle) this.settle();
  }
  /**
   * After a queued repaint (once the stroke is over): the surface takes in the grass tiles the curves now reach
   * into, and the grass there makes way. Only those tiles: a path tile's own surface and grass were done already.
   */
  private settle() {
    const W = this.world, mask = new Uint8Array(N * N);
    for (const t of this.settled) {
      const x = t % N, z = (t / N) | 0;
      // (path tiles too: tufts stand on their unpainted ground, and on the turf edge, which waited for the paint)
      // (and rock: where the turf shows through its edge is read from the paint)
      if (W.hasLand(x, z) && (W.isPath(x, z) || W.isCanal(x, z) || rockTile(W, x, z) || (W.surface(x, z) === Surface.Grass && (this.net.bins[t].length || this.canals.bins[t].length)))) mask[t] = 1;
    }
    this.settled.clear();
    const areas = tileRegions(mask), dirty = new Set<number>();
    for (const [ax0, az0, ax1, az1] of areas)
      for (let cz = Math.floor(az0 / CHUNK); cz <= Math.floor(az1 / CHUNK); cz++)
        for (let cx = Math.floor(ax0 / CHUNK); cx <= Math.floor(ax1 / CHUNK); cx++) dirty.add(cz * CHUNKS + cx);
    this.buildPaths(dirty);
    this.onPainted?.(areas);
  }

  /** `build`: false leaves the first build to the caller (once it has set the thresholds and conditions). */
  constructor(private world: World, showGrid = false, build = true) {
    this.paths = makePathLayer(showGrid);
    this.net = buildPathNet(world, []);
    this.canals = buildCanalNet(world, paddyPlan(world));
    if (build) this.build();
  }

  /**
   * Rebuild the meshes. `repaint`: true repaints the whole path image, a tile block repaints just those tiles
   * (paths changed there), false keeps it. `ground`: where the ground moved (the path surface follows it there);
   * without it, a partial repaint that changed nothing still redraws the whole surface.
   */
  build(repaint: boolean | readonly TileRect[] = true, ground?: readonly TileRect[], changed?: readonly TileRect[]) {
    this.clearBridgePreview();
    this.net = buildPathNet(this.world, this.thresholds?.() ?? []);
    const plan = paddyPlan(this.world);
    this.canals = buildCanalNet(this.world, plan, this.canalFeeds?.() ?? []);
    // the stairs, door stones and fences are rebuilt only when they could have changed: the ground moved under
    // them, or their layout did (a stroke on open ground leaves them be)
    const key = this.propKey(), props = repaint === true || !ground || ground.length > 0 || key !== this.propsKey;
    for (const o of [...this.group.children]) {
      if (o === this.pathGroup || (o === this.propGroup && !props)) continue;
      // (the bridges are freed by rebuildBridges, which may keep the old ones a moment as they come apart)
      if (o === this.bridgeGroup || o === this.supportGroup || o === this.stoneBridgeGroup) { this.group.remove(o); continue; }
      o.traverse((m) => { if ((m as THREE.Mesh).geometry) (m as THREE.Mesh).geometry.dispose(); });
      if (o === this.propGroup) this.propGroup.clear();
      this.group.remove(o);
    }
    this.bodies = undefined;
    if (repaint === true) this.paint();
    else if (repaint) for (const area of repaint) this.paint(area);
    // the surface chunks the repaint or the moved ground reached (a curve paints a tile beyond its own: one more);
    // mid-stroke just where path tiles came or went (the grass tiles the curves reach join when the stroke settles)
    const areas = repaint === true ? null : this.deferPaint && changed ? [...changed, ...(ground ?? [])] : [...(repaint || []), ...(ground ?? [])];
    // (a queued repaint settles the curves' grass tiles into the surface when it's done)
    if (!areas || (!areas.length && !ground)) this.buildPaths();
    else {
      const dirty = new Set<number>();
      for (const [x0, z0, x1, z1] of areas)
        for (let cz = Math.floor(Math.max(0, z0 - 1) / CHUNK); cz <= Math.floor(Math.min(N - 1, z1 + 1) / CHUNK); cz++)
          for (let cx = Math.floor(Math.max(0, x0 - 1) / CHUNK); cx <= Math.floor(Math.min(N - 1, x1 + 1) / CHUNK); cx++) dirty.add(cz * CHUNKS + cx);
      this.buildPaths(dirty);
    }
    if (!this.pathGroup.parent) this.group.add(this.pathGroup);
    if (props) {
      const b = new Batch();
      this.buildStairs(b);
      this.buildDoorStones(b);
      this.buildFences(b);
      b.into(this.propGroup);
      this.propsKey = key;
    }
    this.buildSpills(plan);
    this.group.add(this.propGroup, this.bridgeGroup, this.supportGroup, this.stoneBridgeGroup, this.bridgePreviewGroup, this.spillGroup, this.rackGroup, this.gateGroup, this.canalGroup, this.strawGroup, this.narukoGroup, this.nurseryGroup);
    this.rebuildBridges();
  }

  /** Water spilling down the rice terraces' walls through their notches (only while the fields hold water). */
  private readonly spillGroup = new THREE.Group();
  /** Racks of sheaves drying on the harvested plots (only in autumn). */
  private readonly rackGroup = new THREE.Group();
  /** The intake gates where fields take water in from a river or pond (their boards up or down by the season). */
  private readonly gateGroup = new THREE.Group();
  /** Straw stacked on the fields (winter), bird clappers strung over them (summer and autumn), nursery hoops (spring). */
  private readonly strawGroup = new THREE.Group();
  private readonly narukoGroup = new THREE.Group();
  private readonly nurseryGroup = new THREE.Group();
  private narukoSwing?: (t: number) => void;
  /** Move what moves in the fields (the clappers in the wind), each frame. */
  animate(t: number) { if (this.narukoGroup.visible) this.narukoSwing?.(t); }
  private fieldsInSeason() {
    const p = this.paddyPhase;
    this.spillGroup.visible = p <= 1; // drained for the harvest and the winter
    this.rackGroup.visible = p === 2;
    this.strawGroup.visible = p === 3;
    this.narukoGroup.visible = p === 1 || p === 2;
    this.nurseryGroup.visible = p === 0;
  }
  /** The canals' weirs (and the water pouring down below them) and their plank bridges. */
  private readonly canalGroup = new THREE.Group();
  /** The canals as last laid out (their smooth lines, weirs and crossings). */
  private canals!: CanalNet;
  /** Where waterwheels' troughs pour out (set by the game): a canal starting there takes its water from them. */
  canalFeeds?: () => CanalFeed[];
  private buildSpills(plan: PaddyPlan) {
    this.spillGroup.clear(); this.rackGroup.clear(); this.gateGroup.clear(); this.canalGroup.clear();
    this.strawGroup.clear(); this.narukoGroup.clear(); this.nurseryGroup.clear();
    this.strawGroup.add(strawGroup(this.world, plan));
    const naruko = narukoGroup(this.world, plan);
    this.narukoGroup.add(naruko.group); this.narukoSwing = naruko.animate;
    this.nurseryGroup.add(nurseryGroup(this.world, plan));
    this.canalGroup.add(canalGroup(this.world, this.canals));
    const mesh = spillMesh(this.world, plan);
    if (mesh) this.spillGroup.add(mesh);
    this.rackGroup.add(rackGroup(this.world, plan));
    this.gateGroup.add(gateGroup(this.world, plan, this.paddyPhase));
    this.fieldsInSeason();
  }

  /** The stairs, door stones and fences, and what they were last built from. */
  private readonly propGroup = new THREE.Group();
  private propsKey = '';
  private propKey() {
    const W = this.world, eco = this.ecology, c: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
    let fence = 0;
    for (let i = 0; i < W.fence.length; i++) if (W.fence[i]) fence = (fence * 31 + i * 7 + W.fence[i]) % 1e9;
    const flights = W.flights.map((s) => {
      const f = (s.b - s.a) / 2, shade = eco ? eco.sample(s.dx ? s.edge + s.sign * f : s.across, s.dx ? s.across : s.edge + s.sign * f, c).shade : 0;
      return `${s.dx},${s.dz},${s.row},${s.l0},${s.l1},${s.hi},${s.lo},${s.a.toFixed(3)},${s.b.toFixed(3)},${s.stone},${shade > 0.35 ? (shade * 10 | 0) : 0}`;
    });
    const doors = this.net.doors.flat().map((d) => `${d.x},${d.z},${d.dx},${d.dz}`);
    return `${flights.join(';')}|${doors.join(';')}|${fence}`;
  }
  /** The path network as last built (its smooth centrelines, plazas and door thresholds). */
  private net!: PathNet;
  /** Building fronts a path may lead to (set by the game): the path runs up to the door. */
  thresholds?: () => Threshold[];
  /** Growing conditions (set by the game): paths look damp, dusty or mossy by them. */
  ecology?: Ecology;
  /** What stands beside the paths (set by the game): they step around it, and roots run across them. */
  around?: PathSurroundings;
  /** Is this tile waiting in the paint queue (its paint is stale)? */
  queued(tx: number, tz: number) { return this.queue.has(tz * N + tx); }
  private paint(area?: TileRect, only?: ReadonlySet<number>) {
    if (area && this.deferPaint && !only) {
      // queued: painted over the next frames
      for (let z = Math.max(0, area[1]); z <= Math.min(N - 1, area[3]); z++) for (let x = Math.max(0, area[0]); x <= Math.min(N - 1, area[2]); x++) this.queue.add(z * N + x);
      return;
    }
    if (!area) { this.queue.clear(); this.settled.clear(); }
    const eco = this.ecology, c: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
    paintPaths(this.world, this.paths, this.net, area, this.gravelIslands?.() ?? [], this.paddyPhase, eco ? (x, z) => eco.sample(x, z, c) : undefined, only, undefined, this.around, this.canals);
    this.upload(area);
  }
  /**
   * Send a repainted block to the GPU. The whole image (1536² pixels) goes up only when there's no renderer yet,
   * the image hasn't been uploaded, or it's all been repainted; otherwise just the block is written into it.
   */
  private upload(area?: TileRect) {
    const tex = this.paths.tex, r = this.renderer;
    const props = r?.properties.get(tex) as { __webglTexture?: WebGLTexture; __version?: number } | undefined;
    if (!area || !r || !props?.__webglTexture || props.__version !== tex.version) { tex.needsUpdate = true; return; }
    const tx0 = Math.max(0, area[0]), tz0 = Math.max(0, area[1]), tx1 = Math.min(N - 1, area[2]), tz1 = Math.min(N - 1, area[3]);
    if (tx0 > tx1 || tz0 > tz1) return;
    // A row of tiles at a time, through one buffer kept for it (a row's worth): nothing new is made per upload.
    const src = this.paths.img.data, x0 = tx0 * P, w = (tx1 - tx0 + 1) * P, h = P, n = w * h * 4;
    const block = (this.strip ??= new Uint8ClampedArray(PX * P * 4)).subarray(0, n);
    const part = (this.part ??= new THREE.DataTexture(null, 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType));
    part.image = { data: block, width: w, height: h };
    for (let tz = tz0; tz <= tz1; tz++) {
      const z0 = tz * P;
      for (let j = 0; j < h; j++) block.set(src.subarray(((z0 + j) * PX + x0) * 4, ((z0 + j) * PX + x0 + w) * 4), j * w * 4);
      // the image is flipped on upload (rows run bottom up on the GPU): the block lands that many rows from the bottom
      r.copyTextureToTexture(this.at.set(x0, PX - z0 - h), part, tex);
    }
  }
  /** The buffer a row of tiles goes up through, the stand-in texture that carries it, and where it lands. */
  private strip?: Uint8ClampedArray;
  private part?: THREE.DataTexture;
  private readonly at = new THREE.Vector2();
  /**
   * Repaint the paths over these tiles (all of them when omitted) without rebuilding anything (the conditions
   * changed). `queued`: over the next frames rather than now.
   */
  repaintPaths(areas?: readonly TileRect[], queued = false) {
    if (!areas) { this.paint(); return; }
    const was = this.deferPaint;
    this.deferPaint = queued;
    for (const a of areas) this.paint(a);
    this.deferPaint = was;
  }
  /** Does any of this tile's path image hold paint (a path's curve reaching in from beside it)? */
  private painted(tx: number, tz: number) {
    const d = this.paths.img.data;
    for (let j = 0; j < P; j++) for (let i = (tz * P + j) * PX + tx * P, e = i + P; i < e; i++) if (d[i * 4 + 3]) return true;
    return false;
  }
  /** Is this point painted bare rock (PATH_BARE)? */
  onBare(x: number, z: number) {
    const px = Math.floor((x + HALF) * P), pz = Math.floor((z + HALF) * P);
    if (px < 0 || pz < 0 || px >= PX || pz >= PX) return false;
    const a = this.paths.img.data[(pz * PX + px) * 4 + 3];
    return a > 0 && 255 - a >= PATH_BARE;
  }
  /** Is this point painted (a path, gravel, a field, a landing's worn patch)? Grass keeps off it, but for a dirt path's turf edge. */
  onPath(x: number, z: number) {
    const px = Math.floor((x + HALF) * P), pz = Math.floor((z + HALF) * P);
    if (px < 0 || pz < 0 || px >= PX || pz >= PX) return false;
    const a = this.paths.img.data[(pz * PX + px) * 4 + 3];
    return a > 0 && !((255 - a) & PATH_TURF);
  }

  /** What stands in raked gravel (set by the game; the rake circles it). */
  gravelIslands?: () => GravelIsland[];
  /** Repaint every tile of raked gravel (after something in it was placed, moved or removed). */
  repaintGravel() {
    const W = this.world, mask = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) if (W.isGravel(t % N, (t / N) | 0)) mask[t] = 1;
    for (const area of tileRegions(mask)) this.paint(area);
  }
  /** The rice fields' season look; changing it repaints them. */
  paddyPhase: PaddyPhase = 0;
  setPaddyPhase(phase: PaddyPhase) {
    if (phase === this.paddyPhase) return;
    this.paddyPhase = phase;
    this.fieldsInSeason();
    this.gateGroup.traverse((m) => { if ((m as THREE.Mesh).geometry) (m as THREE.Mesh).geometry.dispose(); });
    this.gateGroup.clear(); this.gateGroup.add(gateGroup(this.world, this.bodies?.paddy ?? paddyPlan(this.world), phase)); // boards up or down
    const W = this.world, mask = new Uint8Array(N * N);
    // (and the canals: their banks' grass turns with the fields')
    for (let t = 0; t < N * N; t++) if (W.isPaddy(t % N, (t / N) | 0) || this.canals.bins[t].length) mask[t] = 1;
    for (const area of tileRegions(mask)) this.paint(area);
  }

  /** Bridge posts standing in water (for the wakes around them), as of the last bridge build. */
  wetPosts: WaterContact[] = [];

  /** Goes up whenever a rebuild actually changed the bridges, so what's derived from them can tell. */
  bridgeVersion = 0;
  private bridgeSig = '';

  /** Bridges building and coming apart (set by main once the edit effects exist). */
  bridgeFx?: BridgeFx;
  /** The decks as last built (to tell which came and went), with their profiles. */
  private builtBridge?: Uint8Array;
  private builtKind?: Uint8Array;

  rebuildBridges() {
    this.clearBridgePreview();
    const W = this.world, oldProfiles = this.bridgeElevations;
    const old = [this.bridgeGroup, this.supportGroup, this.stoneBridgeGroup].flatMap((g) => g.children as THREE.Mesh[]);
    this.bridgeGroup.clear(); this.supportGroup.clear(); this.stoneBridgeGroup.clear();
    const bridges = new Batch();
    const profiles = this.bridgeElevations = bridgeProfiles(this.world);
    this.lamps = [];
    this.buildBridges(bridges, this.world, profiles, undefined, this.lamps);
    bridges.into(this.bridgeGroup);
    const supports = new Batch();
    this.buildBridgeSupports(supports, this.world, profiles);
    supports.into(this.supportGroup);
    const stone = new Batch();
    this.stoneLayout = this.buildStoneBridges(stone, this.world, profiles);
    stone.into(this.stoneBridgeGroup);
    // their shadows build and come apart with them
    if (this.bridgeFx) for (const g of [this.bridgeGroup, this.supportGroup, this.stoneBridgeGroup]) for (const m of g.children) (m as THREE.Mesh).customDepthMaterial = this.bridgeFx.depth;
    // which decks came and went since the last build: they build themselves, or come apart (keeping the old meshes)
    const added = new Set<number>(), removed = new Set<number>(), was = this.builtBridge, wasKind = this.builtKind;
    if (was && wasKind) for (let i = 0; i < W.bridge.length; i++) {
      const before = !!was[i], now = !!W.bridge[i], kind = before && now && wasKind[i] !== W.bridgeKind[i];
      if (now && (!before || kind)) added.add(i);
      if (before && (!now || kind)) removed.add(i);
    }
    const kept = was && wasKind && this.bridgeFx?.changed(added, removed, profiles, { bridge: was, profiles: oldProfiles, meshes: old });
    if (!kept) for (const mesh of old) mesh.geometry.dispose();
    this.builtBridge = W.bridge.slice(); this.builtKind = W.bridgeKind.slice();
    // a cheap fingerprint of the geometry: edits near water rebuild the bridges, usually to the same shape
    let count = 0, sum = 0;
    for (const g of [this.bridgeGroup, this.supportGroup, this.stoneBridgeGroup]) g.traverse((o) => {
      const p = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry.getAttribute('position') : null;
      if (!p) return;
      count += p.count;
      for (let i = 0; i < p.count; i += 7) sum += p.getX(i) * 1.3 + p.getY(i) * 2.1 + p.getZ(i) * 0.7;
    });
    const sig = `${count}:${sum.toFixed(3)}:${this.world.bridgeKind.join('')}`;
    if (sig !== this.bridgeSig) { this.bridgeSig = sig; this.bridgeVersion++; }
  }

  previewBridge(plan: BridgePlan) {
    this.clearBridgePreview();
    const W = this.world, draft = this.bridgeDraft ??= new World();
    draft.copyBridgeTerrain(W);
    for (const [index, change] of plan) { draft.bridge[index] = change.links; draft.bridgeKind[index] = change.kind; }
    const before = bridgeLandingState(W), after = bridgeLandingState(draft), banks = new Uint8Array(N * N);
    for (const face of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(face) === after.get(face)) continue;
      const index = Math.floor(face / 4), bank = offsetTile([index % N, Math.floor(index / N)], face % 4);
      banks[W.idx(...bank)] = 1;
    }
    for (const bounds of tileRegions(banks)) draft.updatePlateau(...bounds);
    if (draft.bridgeKind.some((kind, i) => kind === BridgeKind.Stone && !!draft.bridge[i])) { draft.resettle(); draft.updatePlateau(); }
    const profiles = bridgeProfiles(draft), batch = new Batch();
    this.buildBridges(batch, draft, profiles, plan);
    const livePosts = this.wetPosts;
    try {
      this.buildBridgeSupports(batch, draft, profiles);
      this.buildStoneBridges(batch, draft, profiles, plan);
    } finally { this.wetPosts = livePosts; }
    batch.into(this.bridgePreviewGroup);
    // Draw the draft network in place of the live meshes so a new connection
    // actually opens the old railing and shows any changes to nearby spans.
    this.bridgeGroup.visible = this.supportGroup.visible = this.stoneBridgeGroup.visible = false;
    return profiles;
  }

  clearBridgePreview() {
    for (const mesh of this.bridgePreviewGroup.children) (mesh as THREE.Mesh).geometry.dispose();
    this.bridgePreviewGroup.clear();
    this.bridgeGroup.visible = this.supportGroup.visible = this.stoneBridgeGroup.visible = true;
  }

  /**
   * Paths are painted into one island-wide pixel texture (one texel per art pixel) in world space as
   * ribbons (see ribbonOf), so turns curve, edges wander, cobbles run on across tiles and nothing repeats.
   * Each path tile samples its patch of that texture on a copy of the ground triangles.
   */
  private buildPaths(only?: ReadonlySet<number>) {
    for (let id = 0; id < CHUNKS * CHUNKS; id++) {
      if (only && !only.has(id)) continue;
      const old = this.pathChunks.get(id);
      if (old) { old.geometry.dispose(); this.pathGroup.remove(old); this.pathChunks.delete(id); }
      const cx = id % CHUNKS, cz = Math.floor(id / CHUNKS);
      const m = this.buildPathChunk([cx * CHUNK, cz * CHUNK, Math.min(N - 1, cx * CHUNK + CHUNK - 1), Math.min(N - 1, cz * CHUNK + CHUNK - 1)]);
      if (m) { this.pathGroup.add(m); this.pathChunks.set(id, m); }
    }
  }
  private buildPathChunk([tx0, tz0, tx1, tz1]: TileRect) {
    const W = this.world, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
      const grass = W.hasLand(tx, tz) && W.surface(tx, tz) === Surface.Grass && !W.isWater(tx, tz);
      if (!W.isPath(tx, tz) && !W.isGravel(tx, tz) && !W.isPaddy(tx, tz) && !W.isCanal(tx, tz) && !(!W.isWater(tx, tz) && rockTile(W, tx, tz)) && !(grass && (bankMouths(W, tx, tz).length ||
        (!W.pinned[tz * N + tx] && (this.net.bins[tz * N + tx].length || this.canals.bins[tz * N + tx].length) && this.painted(tx, tz))))) continue;
      // Follow the rendered cliff shoulder and bridge landing. A coarser, unwarped overlay can
      // cut across planks or stick out from the bank even when the ground itself fits the bridge.
      const x0 = tx - HALF, z0 = tz - HALF, b = pos.length / 3;
      for (let j = 0; j <= K2; j++) for (let i = 0; i <= K2; i++) {
        const [x, z] = W.edgePoint(x0 + i / K2, z0 + j / K2);
        pos.push(x, W.groundVertexY(tx, tz, i, j, x, z), z);
        uv.push((tx + i / K2) / N, 1 - (tz + j / K2) / N);
      }
      for (let j = 0; j < K2; j++) for (let i = 0; i < K2; i++) {
        const a = b + j * (K2 + 1) + i, c = a + K2 + 1;
        idx.push(a, c, a + 1, a + 1, c, c + 1);
      }
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals(); // lit like the slope it lies on
    const m = new THREE.Mesh(g, this.paths.mat);
    m.receiveShadow = true;
    return m;
  }

  /** The path image on the stairs' earth treads (where the band doesn't reach, plain earth). */
  private treadMat?: THREE.Material;
  /**
   * The steps of each flight (laid out by the world: see World.layFlights), as wide as its path. A dirt path's
   * flight is maruta-kaidan: earth treads (showing the path itself, its wear, damp and moss) held by round logs
   * pinned with a stake at each end. A stone path's flight is cut blocks in the open, or rough natural stones where
   * it's shaded (under trees), mossy with the shade. Stones are set into the bank along both sides, and a larger
   * one marks the head and the foot. On bare rock (the rock study) any flight is cut into the rock itself: steps of
   * the same grey stone, a little worn, with no logs, moss or stones set beside (the rock is its own bank).
   */
  private buildStairs(b: Batch) {
    const W = this.world, T = TUNE.paths, rise = LH / 4;
    // (all ride settling land with the ground they're laid on)
    const blocks = [texMat('stone', '#a8a89d', true), texMat('stone', '#9c9c91', true)], riserStone = texMat('stone', '#878a80', true);
    // (plain colours, the rock's own greys: the coursed-stone texture is far darker, and took them to a dark olive)
    const cut = [colMat('#a9a497', true), colMat('#a19d90', true)], cutRiser = colMat('#94918a', true);
    const rock = texMat('stone', '#9a998c', true), mossy = texMat('stone', '#87936f', true), log = texMat('bark', '#7a5c43', true), grain = colMat('#b48d5e', true), stake = texMat('bark', '#5e4634', true);
    const tread = this.treadMat ??= toonMat({ map: this.paths.tex, pathCodes: PX, pathFallback: T.dirtMid, snowMix: 0.5, ground: true, settle: true });
    const eco = this.ecology, cond: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
    for (const s of W.flights) {
      // the flight's own frame: f along it from the edge (downhill), c across from its middle
      const at = (f: number, c: number): [number, number] => s.dx ? [s.edge + s.sign * f, s.across + c] : [s.across + c, s.edge + s.sign * f];
      const box = (mat: THREE.Material, f0: number, f1: number, c0: number, c1: number, y0: number, y1: number, worldUV = false) => {
        const [xa, za] = at(f0, c0), [xb, zb] = at(f1, c1);
        const g = boxGeo(Math.abs(xb - xa), y1 - y0, Math.abs(zb - za)).translate((xa + xb) / 2, (y0 + y1) / 2, (za + zb) / 2);
        if (worldUV) {
          const p = g.attributes.position, uv = g.attributes.uv;
          for (let k = 0; k < p.count; k++) uv.setXY(k, (p.getX(k) + HALF) / N, 1 - (p.getZ(k) + HALF) / N);
        }
        b.add(mat, g);
      };
      const stone = s.stone >= 0.5, w = (s.l1 - s.l0) + 2 * (stone ? Math.max(0.4, T.width) : T.width) + 0.06;
      const seed = (k: number, salt: number) => hash3(s.row * 7 + s.l0 * 131 + s.hi * 17, k, s.dx * 3 + s.dz, salt);
      const [mx, mz] = at((s.b - s.a) / 2, 0), shade = eco ? eco.sample(mx, mz, cond).shade : 0;
      const stoneMat = (k: number) => seed(k, 640) < shade * 0.8 ? mossy : rock;
      const n = s.treads.length;
      // cut into bare rock: the head of the flight (its upper tiles) is rock
      const [hx, hz] = at(-s.a * 0.5, 0), onRock = W.rockAt(hx, hz) > 0.5;
      s.treads.forEach((t, i) => {
        const front = t.f + t.len, low = t.y - rise - 0.05;
        if (onRock) {
          // steps cut square into the rock, as wide as the path, each a touch off the last (hand-cut), the nosing worn
          const ww = w + (seed(i, 603) - 0.5) * 0.05, off = (seed(i, 604) - 0.5) * 0.03;
          // (standing clear of the path painted over the stairs' ramp, which goes mossy in the shade of the face)
          box(cut[seed(i, 605) < 0.5 ? 0 : 1], t.f - 0.01, front + 0.012, off - ww / 2, off + ww / 2, low, t.y + 0.04);
          box(cutRiser, front + 0.008, front + 0.014, off - ww / 2 + 0.01, off + ww / 2 - 0.01, t.y - rise - 0.02, t.y + 0.03);
          return;
        }
        if (!stone) {
          // earth held by a log across the front, a stake driven in before each end
          const r = rise * 0.46;
          box(tread, t.f, front - r * 0.6, -w / 2, w / 2, low, t.y + 0.012, true);
          const [lx, lz] = at(front - r * 0.85, 0), ly = t.y + 0.022 - r;
          const len = w + 0.04, g = new THREE.CylinderGeometry(r, r * 0.94, len, 8, 1, true);
          if (s.dx) g.rotateX(Math.PI / 2); else g.rotateZ(Math.PI / 2);
          b.add(log, g.translate(lx, ly, lz));
          for (const e of [-1, 1]) {
            const cap = new THREE.CircleGeometry(r * 0.96, 8);
            if (s.dx) cap.rotateY(e > 0 ? 0 : Math.PI); else cap.rotateY(e > 0 ? Math.PI / 2 : -Math.PI / 2);
            const [cx, cz] = at(front - r * 0.85, e * len / 2);
            b.add(grain, cap.translate(cx, ly, cz));
            const h = rise + 0.07, [sx, sz] = at(front + 0.018, e * (w / 2 - 0.06));
            b.add(stake, new THREE.CylinderGeometry(0.019, 0.022, h, 5).translate(sx, t.y + 0.045 - h / 2, sz));
          }
        } else if (shade > 0.35) {
          // rough stones, one or two to a step (one more on a deep one), each a little proud or sunk
          const count = (w > 0.55 ? 2 : 1) + (t.len > 0.42 ? 1 : 0);
          for (let k = 0; k < count; k++) {
            const c = (k + 0.5) / count * w - w / 2 + (seed(i * 4 + k, 642) - 0.5) * 0.04;
            this.rough(b, stoneMat(i * 4 + k), at(t.f + t.len / 2 + 0.012, c), (s.dx ? t.len / 2 + 0.03 : w / count / 2) * 0.98, (s.dx ? w / count / 2 : t.len / 2 + 0.03) * 0.98,
              (seed(i * 4 + k, 643) - 0.5) * 0.25, t.y + 0.02 + (seed(i * 4 + k, 644) - 0.5) * 0.02, low, i * 4 + k + s.row * 97);
          }
        } else {
          // hand-laid blocks: each a little wider or narrower, set a touch off line, in two tones
          const ww = w + (seed(i, 601) - 0.5) * 0.06, off = (seed(i, 602) - 0.5) * 0.04;
          box(blocks[i % 2], t.f, front + 0.012, off - ww / 2, off + ww / 2, low, t.y + 0.025);
          box(riserStone, front + 0.008, front + 0.014, off - ww / 2 + 0.01, off + ww / 2 - 0.01, t.y - rise - 0.02, t.y + 0.012);
        }
        // stones set into the bank along both sides (fewer beside logs, whose stakes already hold the edge)
        if (i % (stone ? 2 : 4) === 1 || i === n - 1) for (const e of [-1, 1]) {
          const k = i * 2 + (e > 0 ? 1 : 0), rad = 0.09 + 0.05 * seed(k, 645);
          this.rough(b, stoneMat(k + 50), at(t.f + t.len / 2, e * (w / 2 + rad * 0.7)), rad, rad * (0.8 + 0.3 * seed(k, 646)),
            seed(k, 647) * 3, t.y + 0.04 + 0.07 * seed(k, 648), t.y - rise - 0.08, k + 500 + s.row * 31);
        }
      });
      // a larger stone at each side of the head and the foot
      if (!onRock) for (const [f, y, salt] of [[-s.a + 0.12, s.hi * LH + 0.07, 0], [s.b - 0.1, s.lo * LH + 0.12, 1]] as const) for (const e of [-1, 1]) {
        const k = 900 + salt * 2 + (e > 0 ? 1 : 0), rad = 0.12 + 0.05 * seed(k, 649);
        this.rough(b, stoneMat(k), at(f, e * (w / 2 + rad * 0.6)), rad, rad * 0.85, seed(k, 650) * 3, y + 0.04 * seed(k, 651), y - 0.25, k + s.row * 53);
      }
    }
  }
  /**
   * A rough stone: an irregular, flat-topped lump (eight sides, a bevelled shoulder, flaring a little toward its
   * buried foot) around (x, z), radii rx and rz, turned by `rot`.
   */
  private rough(b: Batch, mat: THREE.Material, [x, z]: [number, number], rx: number, rz: number, rot: number, top: number, foot: number, seed: number) {
    const n = 8, cs = Math.cos(rot), sn = Math.sin(rot);
    const ring = Array.from({ length: n }, (_, k) => {
      const a = k / n * Math.PI * 2 + (hash3(seed, k, 0, 611) - 0.5) * 0.5, q = 0.86 + 0.28 * hash3(seed, k, 0, 612);
      const u = Math.cos(a) * rx * q, v = Math.sin(a) * rz * q;
      return [u * cs - v * sn, u * sn + v * cs];
    });
    const pos: number[] = [], up = top - 0.028;
    const tri = (p: number[][], out: [number, number, number]) => {
      // wound to face out (away from the stone's middle, or up)
      const [a, b2, c] = p, ux = b2[0] - a[0], uy = b2[1] - a[1], uz = b2[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const q = nx * out[0] + ny * out[1] + nz * out[2] < 0 ? [a, c, b2] : [a, b2, c];
      for (const v of q) pos.push(v[0] + x, v[1], v[2] + z);
    };
    for (let k = 0; k < n; k++) {
      const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % n], mx = (ax + bx) / 2, mz = (az + bz) / 2;
      tri([[0, top, 0], [ax * 0.8, top, az * 0.8], [bx * 0.8, top, bz * 0.8]], [0, 1, 0]);
      tri([[ax * 0.8, top, az * 0.8], [bx * 0.8, top, bz * 0.8], [bx, up, bz]], [mx, 0.6, mz]);
      tri([[ax * 0.8, top, az * 0.8], [bx, up, bz], [ax, up, az]], [mx, 0.6, mz]);
      tri([[ax, up, az], [bx, up, bz], [bx * 1.1, foot, bz * 1.1]], [mx, 0, mz]);
      tri([[ax, up, az], [bx * 1.1, foot, bz * 1.1], [ax * 1.1, foot, az * 1.1]], [mx, 0, mz]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const uv: number[] = [];
    for (let k = 0; k < pos.length; k += 3) uv.push(pos[k] * 2 + pos[k + 1], pos[k + 2] * 2 + pos[k + 1]);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    b.add(mat, g);
  }

  /** Deck strips and rails share the same edges, including the openings at bends and branches. */
  // (bridges, their supports and stone bridges ride settling land, blended between tiles: a deck eases from the
  // bank that stays to the bank that moves; and they come and go as buildings do: see world/bridgeFx)
  private buildBridges(batch: Batch, W: World, profiles: ReadonlyMap<number, DeckProfile>, preview?: BridgePlan, lamps?: THREE.Vector3[]) {
    const timber = [texMat('planks', '#a88b69', 'bridge'), colMat(BRIDGE_RED, 'bridge'), colMat(BRIDGE_DARK, 'bridge')] as const;
    const highlight = preview ? [texMat('planks', '#d9bb87', 'bridge'), colMat('#be8150', 'bridge'), colMat('#644637', 'bridge')] as const : timber;
    const sill = texMat('planks', '#977451', 'bridge'), draftSill = preview ? texMat('planks', '#bd9b6b', 'bridge') : sill;
    let [deck, rail, cap] = timber;
    const bronze = colMat('#6f6640', 'bridge'), iron = colMat('#2b2927', 'bridge');
    const strip = (mat: THREE.Material, alongX: boolean, x: number, z: number, y: number,
      length: number, width: number, thickness: number, rise: number) => {
      const geometry = boxGeo(alongX ? length : width, thickness, alongX ? width : length);
      const grade = rise / length;
      if (grade) geometry.applyMatrix4(new THREE.Matrix4().makeShear(alongX ? grade : 0, 0, 0, 0, 0, alongX ? 0 : grade));
      batch.add(mat, geometry.translate(x, y, z));
    };
    const post = (x: number, z: number, y: number) => {
      batch.box(rail, 0.095, 0.76, 0.095, x, y + 0.38, z);
      batch.box(cap, 0.14, 0.08, 0.14, x, y + 0.78, z);
    };
    const railing = (x: number, z: number, alongX: boolean, length: number, y: number, rise = 0, postInset = 0) => {
      for (const railY of [0.37, 0.67]) strip(rail, alongX, x, z, y + railY, length, 0.065, 0.065, rise);
      // A post at the start of each rail segment keeps the corners free of duplicate posts.
      const postX = x - (alongX ? length / 2 - postInset : 0), postZ = z - (alongX ? 0 : length / 2 - postInset);
      post(postX, postZ, y - rise / 2 + rise * postInset / length);
    };
    const planks = (x: number, z: number, alongX: boolean, length: number, width: number, y: number, rise: number) => {
      const count = Math.ceil(length * 6);
      for (let i = 0; i < count; i++) {
        const offset = (i + 0.5) / count - 0.5;
        strip(deck, alongX, x + (alongX ? length * offset : 0), z + (alongX ? 0 : length * offset),
          y + rise * offset, length / count, width, DECK_THICKNESS, rise / count);
      }
    };
    for (const [index, profile] of profiles) {
      if (bridgeKind(W, ...profile.tile) === BridgeKind.Stone) continue;
      [deck, rail, cap] = preview?.has(index) ? highlight : timber;
      const { tile, center, faces } = profile, [tx, tz] = tile;
      const code = deckCode(W, tx, tz), straight = straightDeck(code);
      const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;
      const joined = (d: number) => joinedDeck(W, profiles, profile, d);
      if (!straight) {
        // The middle of every bend or junction is a single level deck.
        const bounds = junctionBounds(W, profiles, profile);
        planks(cx + (bounds[0] - bounds[1]) / 2, cz + (bounds[2] - bounds[3]) / 2, true, bounds[0] + bounds[1], bounds[2] + bounds[3], center, 0);
        DIRS.forEach(([dx, dz], d) => {
          if (code & linkBit(d) || joined(d)) return;
          const across = d < 2 ? 2 : 0, lo = bounds[across ^ 1], hi = bounds[across], mid = (hi - lo) / 2;
          railing(cx + dx * DECK_HALF + Math.abs(dz) * mid, cz + dz * DECK_HALF + Math.abs(dx) * mid, dz !== 0, lo + hi, center);
        });
      }
      DIRS.forEach(([dx, dz], d) => {
        if (!(code & linkBit(d))) return;
        const alongX = dx !== 0, sign = dx + dz;
        const sections = bridgeArmSections(W, profiles, profile, d);
        for (const section of sections) {
          const joinedLo = section.lo, joinedHi = section.hi;
          const lo = joinedLo ? -0.5 : -DECK_HALF, hi = joinedHi ? 0.5 : DECK_HALF;
          const across = (lo + hi) / 2, width = hi - lo;
          const face = faces[d], height=(u:number)=>u>=0.5?face:straight?armHeight(profile,d,u):center+(face-center)*Math.max(0,(u-DECK_HALF)/(0.5-DECK_HALF));
          const piece = (from: number, to: number, y0: number, y1: number, landing = false) => {
            const mid = (from + to) / 2, y = (y0 + y1) / 2, rise = (y1 - y0) * sign;
            const x = cx + dx * mid, z = cz + dz * mid, length = to - from;
            const px = x + dz * sign * across, pz = z + dx * sign * across;
            if (landing && Math.abs(to-0.5-LANDING)<1e-5) {
              const band = Math.min(0.115,length*0.4), bias = band / 2;
              planks(px - dx * bias, pz - dz * bias, alongX, length - band, width, y, 0);
              // A continuous end board gives the planks a visible threshold
              // and uses the same width and height as the bank shelf.
              const sillOffset = (length - band) / 2;
              strip(preview?.has(index) ? draftSill : sill, alongX, px + dx * sillOffset, pz + dz * sillOffset,
                y, band, width, DECK_THICKNESS, 0);
            } else planks(px, pz, alongX, length, width, y, rise);
            const begin = sign > 0 ? from : to;
            const before = sections.find(s => s !== section && Math.abs((sign > 0 ? s.to : s.from) - begin) < 1e-5);
            if (!joinedLo) railing(x + (alongX ? 0 : lo), z + (alongX ? lo : 0), alongX, length, y, rise, before?.lo ? 0.07 : 0);
            if (!joinedHi) railing(x + (alongX ? 0 : hi), z + (alongX ? hi : 0), alongX, length, y, rise, before?.hi ? 0.07 : 0);
          };
          piece(section.from,section.to,height(section.from),height(section.to),section.from>=0.5);
          // The rail helper owns its negative-world end. Cap a newly exposed positive end
          // where the next piece opens into a neighbouring landing or lane.
          const end = sign > 0 ? section.to : section.from;
          const mate = sections.find(s => s !== section && Math.abs((sign > 0 ? s.from : s.to) - end) < 1e-5);
          if (mate) {
            const insetEnd = end - sign * 0.07, x = cx + dx * insetEnd, z = cz + dz * insetEnd;
            if (!joinedLo && mate.lo) post(x + (alongX ? 0 : lo), z + (alongX ? lo : 0), height(insetEnd));
            if (!joinedHi && mate.hi) post(x + (alongX ? 0 : hi), z + (alongX ? hi : 0), height(insetEnd));
          }
          if (bridgeLanding(W, tx, tz, d) && Math.abs(section.to-0.5-LANDING)<1e-5) {
            const x = cx + dx * (0.5+LANDING), z = cz + dz * (0.5+LANDING);
            if (sign > 0) {
              if (!joinedLo) post(x + (alongX ? 0 : lo), z + (alongX ? lo : 0), face);
              if (!joinedHi) post(x + (alongX ? 0 : hi), z + (alongX ? hi : 0), face);
            }
            // Bronze finials crown the posts at each end of the crossing.
            for (const [joinedSide, side] of [[joinedLo, lo], [joinedHi, hi]] as const) {
              if (!joinedSide) batch.add(bronze, FINIAL.clone().translate(x + (alongX ? 0 : side), face + 0.82, z + (alongX ? side : 0)));
            }
            // A long crossing hangs a lantern from the end post on its +x/+z side, just outside the railing.
            if (!joinedHi && spanLength(W, tile, d ^ 1) >= LANTERN_SPAN) {
              const ox = alongX ? 0 : 1, oz = alongX ? 1 : 0, px = x + ox * hi, pz = z + oz * hi;
              const lx = px + ox * 0.17, lz = pz + oz * 0.17, ly = face + 0.56;
              batch.box(cap, alongX ? 0.05 : 0.2, 0.04, alongX ? 0.2 : 0.05, px + ox * 0.09, face + 0.72, pz + oz * 0.09);
              batch.box(iron, 0.015, 0.06, 0.015, lx, face + 0.67, lz);
              batch.box(cap, 0.14, 0.03, 0.14, lx, ly + 0.09, lz);
              batch.box(lanternPaper, 0.11, 0.15, 0.11, lx, ly, lz);
              batch.box(cap, 0.12, 0.025, 0.12, lx, ly - 0.085, lz);
              lamps?.push(new THREE.Vector3(lx, ly, lz));
            }
          }
        }
      });
    }
  }

  private buildStoneBridges(batch: Batch, W: World, profiles: ReadonlyMap<number, DeckProfile>, preview?: BridgePlan) {
    // Use the same conservative path footprint as placement validation, including paths still queued for paint.
    const layout = stoneBridgeLayout(W, profiles);
    const stones = ['#b3b4a6', '#a6aa9c', '#c0beae'].map(c => texMat('slab', c, 'bridge'));
    const draft = texMat('slab', '#d2cbb0', 'bridge'), pierStone = texMat('stone', '#92958a', 'bridge'), moss = texMat('stone', '#87936f', 'bridge');
    const conditions: Conditions = { moisture: 0, shade: 0, exposure: 0, wear: 0 };
    const bed = texMat('slab', '#888e84', 'bridge');
    for (const slab of layout.slabs) {
      const changed = preview && slab.tiles.some(tile => preview.has(W.idx(...tile)));
      batch.add(changed ? draft : bed, stoneSlabGeometry(slab));
    }
    for (const slab of layout.paving) {
      const changed = preview && slab.tiles.some(tile => preview.has(W.idx(...tile)));
      batch.add(changed ? draft : stones[Math.min(2, Math.floor(slab.seed * 3))], stoneSlabGeometry(slab, 0.04));
    }
    const wall = texMat('stone', '#d0cebd', 'bridge'), coping = ['#b5b7a5', '#bec0ae', '#c7c6b4'].map(c => texMat('slab', c, 'bridge'));
    for (const block of layout.blocks) {
      const changed = preview && block.tiles.some(tile => preview.has(W.idx(...tile)));
      const mat = block.role === 'wall' ? wall : coping[Math.min(2, Math.floor(block.seed * 3))];
      const geometry = block.role === 'wall' ? stoneParapetGeometry(block) : block.rounded ? stoneCopingGeometry(block) :
        stoneSlabGeometry({x:block.x,z:block.z,direction:block.direction,length:block.length,width:block.width,
          top:block.y+block.height/2,rise:block.grade*block.length,seed:block.seed,tiles:block.tiles,landing:false},block.height);
      batch.add(changed ? draft : mat, geometry);
      if (block.role === 'wall') {
        const c = this.ecology?.sample(block.x, block.z, conditions), damp = c ? Math.max(c.moisture, c.shade) : 0.4;
        if (block.seed < damp * 0.7) {
          const [dx,dz] = DIRS[block.direction], side = -(block.normal ?? 1) * 0.065;
          const patch = boxGeo(dx ? Math.min(0.28,block.length*0.5) : 0.025,0.006,dz ? Math.min(0.28,block.length*0.5) : 0.025);
          patch.applyMatrix4(new THREE.Matrix4().makeShear(dx*block.grade,0,0,0,0,dz*block.grade));
          batch.add(moss,patch.translate(block.x+dz*side,block.y-block.height/2+0.008,block.z+dx*side));
        }
      }
    }
    const masonry = texMat('stone', '#c7c6b6', 'bridge');
    const ring = ['#b9b7a4', '#aaa997', '#c5c0ad'].map(c => texMat('slab', c, 'bridge'));
    for (const arch of layout.arches) {
      batch.add(preview ? draft : masonry, stoneArchGeometry(arch));
      for (let i = 0; i < (arch.stones ?? ARCH_STONES); i++) batch.add(preview ? draft : ring[i % ring.length], stoneArchRingGeometry(arch, i));
    }
    for (const p of [...layout.piers, ...layout.abutments]) {
      const alongX = p.direction === 0;
      const h = p.top - p.base, cap = Math.min(0.1, h / 3), foot = Math.min(0.16, h, p.wet && p.water !== undefined ? Math.max(0.01, p.water - 0.02 - p.base) : Infinity);
      const mat = preview ? draft : pierStone;
      // The pier is wider than the deck and reaches from the buried footing to the spring seats.
      batch.box(mat, alongX ? p.length + p.footing : p.width + p.footing, foot, alongX ? p.width + p.footing : p.length + p.footing, p.x, p.base + foot / 2, p.z);
      if (p.wet) {
        const wetTop = Math.min(p.top, (p.water ?? p.base) + 0.085), wetBottom = Math.max(p.base, (p.water ?? p.base) - 0.07);
        if (wetBottom > p.base) batch.add(mat, stonePierGeometry(p, p.base, wetBottom));
        if (wetTop > wetBottom) batch.add(preview ? draft : moss, stonePierGeometry(p, wetBottom, wetTop));
        if (p.top > wetTop) batch.add(preview ? draft : masonry, stonePierGeometry(p, wetTop, p.top));
      } else batch.box(preview ? draft : masonry, alongX ? p.length : p.width, h, alongX ? p.width : p.length, p.x, (p.top + p.base) / 2, p.z);
      batch.box(preview ? draft : ring[1], alongX ? p.length + 0.06 : p.width + 0.06, cap, alongX ? p.width + 0.06 : p.length + 0.06, p.x, p.top - cap / 2, p.z);
      if (!preview && p.wet && p.water !== undefined && p.top > p.water) this.wetPosts.push({ x: p.x, z: p.z, outline: stonePierOutline(p, p.water) });
    }
    return layout;
  }

  /** Read the painted path footprint, including wide paths, turns, and path-width settings. */
  private pathOccupies(x: number, z: number, radius: number, W = this.world) {
    const [tx, tz] = W.tileAt(x, z);
    if (W.rimDistance(tx, tz, x, z) < 1.4) {
      const [warpedX, warpedZ] = W.edgePoint(x, z);
      x += x - warpedX;
      z += z - warpedZ;
    }
    const left = Math.max(0, Math.floor((x + HALF - radius) * P)), right = Math.min(PX - 1, Math.ceil((x + HALF + radius) * P));
    const top = Math.max(0, Math.floor((z + HALF - radius) * P)), bottom = Math.min(PX - 1, Math.ceil((z + HALF + radius) * P));
    let hasPath = false;
    for (let pz = Math.floor(top / P); pz <= Math.floor(bottom / P) && !hasPath; pz++) {
      for (let px = Math.floor(left / P); px <= Math.floor(right / P) && !hasPath; px++) hasPath = W.isPath(px, pz);
    }
    if (!hasPath) return false;
    const data = this.paths.img.data;
    for (let pz = top; pz <= bottom; pz++) for (let px = left; px <= right; px++) {
      if (data[(pz * PX + px) * 4 + 3] && W.isPath(Math.floor(px / P), Math.floor(pz / P))) return true;
    }
    return false;
  }

  private buildBridgeSupports(batch: Batch, W: World, profiles: ReadonlyMap<number, DeckProfile>) {
    const { towers, stringers, abutments, arches } = bridgeSupports(W, profiles, (x, z, radius) => this.pathOccupies(x, z, radius, W));
    // The same lacquer as the railings: vermilion posts and ties, deeper red braces, and the railing caps'
    // dark brown for the beams under the deck. Iron bands at the post feet; pale cut stone.
    const post = colMat(BRIDGE_RED, 'bridge'), brace = colMat('#86392c', 'bridge'), capWood = colMat(BRIDGE_DARK, 'bridge'), iron = colMat('#2b2927', 'bridge');
    const stone = texMat('stone', '#928876', 'bridge'), plinthStone = texMat('stone', '#b8b1a1', 'bridge'), pierStone = texMat('stone', '#a29a89', 'bridge');
    const up = new THREE.Vector3(0, 1, 0);
    /** A square timber from a to b, optionally run past both ends. */
    const beam = (material: THREE.Material, a: Point, b: Point, size: number, extend = 0) => {
      const delta = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z), length = delta.length();
      const geometry = boxGeo(size, length + extend * 2, size);
      geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, delta.normalize()));
      batch.add(material, geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
    };
    /** A level-section beam along x or z (from a to b), sheared to follow a grade. */
    const run = (material: THREE.Material, a: Point, b: Point, height: number, depth: number, extend = 0) => {
      const dx = b.x - a.x, dz = b.z - a.z, alongX = Math.abs(dx) >= Math.abs(dz), length = Math.abs(alongX ? dx : dz);
      const geometry = boxGeo(alongX ? length + extend * 2 : depth, height, alongX ? depth : length + extend * 2);
      const grade = (b.y - a.y) / (alongX ? dx : dz);
      if (grade) geometry.applyMatrix4(new THREE.Matrix4().makeShear(alongX ? grade : 0, 0, 0, 0, 0, alongX ? 0 : grade));
      batch.add(material, geometry.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2));
    };
    const toward = (a: Point, b: Point, by: number): Point => {
      const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return { x: a.x + (b.x - a.x) / length * by, y: a.y, z: a.z + (b.z - a.z) / length * by };
    };

    for (const [a, b] of stringers) run(capWood, a, b, STRINGER.height, STRINGER.width);
    this.wetPosts = [];
    for (const arch of arches) {
      for (const rib of arch.ribs) for (const layer of [0, 1]) batch.add(layer ? capWood : post, timberArchGeometry(arch, rib, layer));
      for (const [a, b] of arch.struts) beam(post, a, b, 0.075);
      for (const [a, b] of arch.ties) beam(capWood, a, b, 0.06);
      for (const seat of arch.seats) {
        const alongX = seat.direction === 0, h = seat.top - seat.base;
        batch.box(stone, alongX ? seat.length : seat.width, h, alongX ? seat.width : seat.length, seat.x, (seat.top + seat.base) / 2, seat.z);
        if (seat.wet) this.wetPosts.push({ x: seat.x, z: seat.z });
      }
    }
    for (const { legs, caps, sills, bolsters, braces, ties, pier } of towers) {
      if (pier) batch.add(pierStone, pierGeometry(pier));
      for (const { foot, top, plinthBase, bands } of legs) {
        if (foot.y < W.waterAt(foot.x, foot.z)) this.wetPosts.push({ x: foot.x, z: foot.z });
        if (plinthBase !== undefined) batch.box(plinthStone, 0.25, foot.y - plinthBase, 0.25, foot.x, (foot.y + plinthBase) / 2, foot.z);
        beam(post, foot, top, 0.14);
        for (const y of bands) {
          const t = (y - foot.y) / (top.y - foot.y);
          batch.box(iron, 0.155, 0.03, 0.155, foot.x + (top.x - foot.x) * t, y, foot.z + (top.z - foot.z) * t);
        }
      }
      // A two-layer cap: the lower layer is shorter, so the beam ends step out under the deck's edge.
      for (const [a, b] of caps) {
        run(capWood, { ...a, y: a.y - CAP.upper / 2 }, { ...b, y: b.y - CAP.upper / 2 }, CAP.upper, 0.14);
        const inset = CAP.reach - 0.03;
        run(capWood, { ...toward(a, b, inset), y: a.y - CAP.upper - CAP.lower / 2 },
          { ...toward(b, a, inset), y: b.y - CAP.upper - CAP.lower / 2 }, CAP.lower, 0.12);
      }
      for (const [a, b] of bolsters) run(capWood, a, b, STRINGER.height, STRINGER.width);
      for (const [a, b] of sills) run(capWood, a, b, 0.07, 0.1);
      for (const [a, b] of braces) beam(brace, a, b, 0.055);
      // Through-ties pass the posts and stand proud on both sides.
      for (const [a, b] of ties) beam(post, a, b, 0.075, 0.07);
    }
    for (const { x, z, deck, center, slopeLength, direction, width } of abutments) {
      const [dx, dz] = DIRS[direction];
      // Each tier recedes toward the bank. The buried half joins the stone to the actual cliff.
      const tier = (reach: number, intoBank: number, w: number, y: number, h: number) => {
        const piece = (from: number, to: number, start: number, end: number) => {
          const length = to - from, offset = (from + to) / 2, grade = (end - start) / length;
          const geometry = boxGeo(dx ? length : w, h, dz ? length : w);
          if (grade) geometry.applyMatrix4(new THREE.Matrix4().makeShear(dx * grade, 0, 0, 0, 0, dz * grade));
          batch.add(stone, geometry.translate(x + dx * offset, (start + end) / 2 - y, z + dz * offset));
        };
        if (Math.abs(deck - center) < 1e-6) {
          piece(-reach, intoBank, deck, deck);
          return;
        }
        // The exposed stone follows the underside of the deck. At a bend,
        // the short sloping arm gives way to the flat center of the deck.
        const slope = Math.min(reach, slopeLength);
        if (reach > slope) piece(-reach, -slope, center, center);
        piece(-slope, 0, deck + (center - deck) * slope / slopeLength, deck);
        piece(0, intoBank, deck, deck);
      };
      tier(0.39, 0.33, width + 0.08, 0.11, 0.17);
      tier(0.33, 0.40, width, 0.29, 0.24);
      tier(0.24, 0.43, width - 0.10, 0.48, 0.18);
    }
  }

  /** Fence posts on tiles; two rails to each neighbouring post on the same level (4-way). */
  /** A flat step stone (kutsunugi-ishi) where a path meets a building's front. */
  private buildDoorStones(b: Batch) {
    const W = this.world, mat = texMat('stone', '#b8b7aa', true);
    for (const list of this.net.doors) for (const dr of list) {
      const x = dr.x / P - HALF - dr.dx * 0.19, z = dr.z / P - HALF - dr.dz * 0.19, y = W.groundAt(x, z);
      const along = 0.48 + 0.08 * (hash3(Math.round(x * 8), Math.round(z * 8), 0, 603) - 0.5), deep = 0.27, h = 0.08;
      b.box(mat, dr.dx ? deep : along, h, dr.dz ? deep : along, x, y + h / 2 - 0.02, z);
    }
  }

  private buildFences(b: Batch) {
    const W = this.world, wood = colMat('#667c55', true), cap = colMat('#3f5143', true);
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.hasFence(tx, tz)) continue;
      const x = tx - HALF + 0.5, z = tz - HALF + 0.5, y = W.groundAt(x, z);
      b.box(wood, 0.09, 0.72, 0.09, x, y + 0.36, z);
      for (const h of [0.27, 0.53]) b.box(cap, 0.11, 0.035, 0.11, x, y + h, z);
      for (const [dx, dz] of [[1, 0], [0, 1]]) {
        if (!W.hasFence(tx + dx, tz + dz) || W.level(tx + dx, tz + dz) !== W.level(tx, tz)) continue;
        // rails slope with the ground between the two posts
        const y2 = W.groundAt(x + dx, z + dz), rise = y2 - y, len = Math.hypot(1, rise);
        for (const ry of [0.29, 0.55]) {
          const g = boxGeo(len, 0.055, 0.055).rotateZ(Math.atan2(rise, 1));
          if (dz) g.rotateY(-Math.PI / 2);
          b.add(wood, g.translate(x + dx / 2, (y + y2) / 2 + ry, z + dz / 2));
        }
      }
    }
  }

}

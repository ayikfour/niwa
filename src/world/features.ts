import { rgb, TUNE } from '../tune';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hash3, PPU, toonMat } from '../render/shared';
import { boxGeo, colMat, texMat } from '../render/textures';
import { DECK_HALF, DECK_THICKNESS, LANDING, LANDING_APRON, bankMouths, bridgeLanding, bridgeLandingState, bridgeProfiles,
  deckCode, directionTo, joinedDeck, landingApronWidth, landingCoords, linkBit, offsetTile, straightDeck, type DeckProfile, type LandingMouth } from './bridges';
import { CAP, STRINGER, bridgeSupports, type Pier, type Point } from './bridgeSupports';
import type { BridgePlan } from './edit';
import { tileRegions, type TileRect } from './regions';
import { DIRS, HALF, K2, LH, N, Surface, World } from './world';

// ---------- path painting ----------
// One texel per art pixel; noise scales and edge widths are in 16-px units times S, so paths keep the same
// shape at any density and the extra pixels go into finer edges and cobbles.
const P = PPU, S = PPU / 16, PX = N * P;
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
  const mat = toonMat({ map: tex, alphaTest: 0.5, snowMix: 0.5, ground: true, form: 0.45, gridTiles: showGrid ? N : 0 });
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

/**
 * A path tile's ribbon, in island pixels: the centreline pieces (segments, with curves already cut into
 * short segments) and the solid squares where four path tiles meet. Links run to the four edge
 * midpoints (and to a corner, for a diagonal step with nothing beside it); a turn curves from one
 * midpoint to the other around the tile centre, so painted corners become bends and staircases wiggle.
 */
interface Ribbon { seg: number[]; box: number[]; bridge: LandingMouth[] }
function ribbonOf(W: World, tx: number, tz: number): Ribbon {
  const seg: number[] = [], box: number[] = [];
  const cx = (tx + 0.5) * P, cz = (tz + 0.5) * P, h = P / 2;
  const joinsFrom = (fx: number, fz: number, x: number, z: number) => {
    if (!W.inBounds(x, z)) return false;
    const direction = directionTo([x, z], [fx, fz]);
    return (direction >= 0 && bridgeLanding(W, x, z, direction)) ||
      (W.isPath(x, z) && (W.level(x, z) === W.level(fx, fz) || (direction >= 0 && W.ramp(fx, fz, x, z))));
  };
  const joins = (x: number, z: number) => joinsFrom(tx, tz, x, z);
  const link = DIRS.map(([dx, dz]) => joins(tx + dx, tz + dz));
  // is a path tile a turn (exactly one link along x and one along z)?
  const turn = (x: number, z: number) => {
    if (!W.isPath(x, z)) return false;
    const l = DIRS.map(([dx, dz]) => joinsFrom(x, z, x + dx, z + dz));
    return l.filter(Boolean).length === 2 && l[0] !== l[1];
  };
  const mid = (d: number) => [cx + DIRS[d][0] * h, cz + DIRS[d][1] * h];
  const line = (ax: number, az: number, bx: number, bz: number) => seg.push(ax, az, bx, bz);
  // a bend from one edge midpoint to another, pulled toward the centre (quadratic, in short pieces);
  // `k` straightens it toward the chord (0 = round bend, 1 = straight across the corner)
  const bend = (a: number, b: number, k = 0) => {
    const [ax, az] = mid(a), [bx, bz] = mid(b);
    const cx2 = cx + ((ax + bx) / 2 - cx) * k, cz2 = cz + ((az + bz) / 2 - cz) * k;
    let px = ax, pz = az;
    for (let q = 1; q <= 8; q++) {
      const t = q / 8, u = 1 - t, x = u * u * ax + 2 * u * t * cx2 + t * t * bx, z = u * u * az + 2 * u * t * cz2 + t * t * bz;
      line(px, pz, x, z); px = x; pz = z;
    }
  };
  const n = link.filter(Boolean).length;
  const perp = (a: number, b: number) => (a < 2) !== (b < 2); // DIRS: 0, 1 run along x; 2, 3 along z
  if (n === 2 && link[0] !== link[1]) {
    // a turn: one bend. In a staircase (the tiles it links to turn too) it cuts across the corner,
    // so a diagonal stroke reads as a gently winding diagonal, not a zigzag
    const [a, b] = link.flatMap((l, d) => l ? [d] : []);
    const stairs = [a, b].filter((d) => turn(tx + DIRS[d][0], tz + DIRS[d][1])).length;
    bend(a, b, [0, 0.45, 0.8][stairs]);
  } else {
    // straight runs, ends and junctions: spokes to the centre, with bends filling the inner corners
    link.forEach((l, d) => { if (l) { const [x, z] = mid(d); line(cx, cz, x, z); } });
    if (n >= 3) for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) if (link[a] && link[b] && perp(a, b)) bend(a, b);
    if (n === 0) line(cx, cz, cx, cz); // a lone tile: a round patch
  }
  // diagonal steps with no path beside them: a spoke to the shared corner
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    if (!joins(tx + dx, tz + dz) || joins(tx + dx, tz) || joins(tx, tz + dz)) continue;
    line(cx, cz, cx + dx * h, cz + dz * h);
  }
  // wide paths: where this tile and the three around a corner are all path, fill the quarter between the centres
  for (const [dx, dz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    if (!(joins(tx + dx, tz) && joins(tx, tz + dz) && joins(tx + dx, tz + dz))) continue;
    box.push(Math.min(cx, cx + dx * h), Math.min(cz, cz + dz * h), Math.max(cx, cx + dx * h), Math.max(cz, cz + dz * h));
  }
  return { seg, box, bridge: bankMouths(W, tx, tz) };
}

/** Distance (px) from a point to a ribbon's centreline and fills. */
function ribbonDist(r: Ribbon, x: number, z: number) {
  let d2 = Infinity;
  const s = r.seg;
  for (let k = 0; k < s.length; k += 4) {
    const ax = s[k], az = s[k + 1], ex = s[k + 2] - ax, ez = s[k + 3] - az, l = ex * ex + ez * ez;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l)) : 0;
    const qx = x - ax - ex * t, qz = z - az - ez * t;
    d2 = Math.min(d2, qx * qx + qz * qz);
  }
  const b = r.box;
  for (let k = 0; k < b.length; k += 4) {
    const qx = Math.max(b[k] - x, 0, x - b[k + 2]), qz = Math.max(b[k + 1] - z, 0, z - b[k + 3]);
    d2 = Math.min(d2, qx * qx + qz * qz);
  }
  return Math.sqrt(d2);
}

/** Repaint the path image over a block of tiles (default: all of it). */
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

/** A rice field's look by season: 0 flooded with seedlings (spring), 1 green rice (summer), 2 gold (autumn), 3 stubble (winter). */
export type PaddyPhase = 0 | 1 | 2 | 3;
const PADDY: Record<PaddyPhase, { base: number[]; row: number[]; fleck: number[]; bund: number[] }> = {
  0: { base: [96, 132, 146], row: [102, 150, 72], fleck: [140, 172, 182], bund: [96, 134, 64] },
  1: { base: [86, 134, 60], row: [64, 104, 46], fleck: [128, 172, 84], bund: [88, 126, 58] },
  2: { base: [196, 158, 70], row: [158, 122, 52], fleck: [224, 192, 106], bund: [146, 138, 70] },
  3: { base: [116, 96, 70], row: [160, 136, 98], fleck: [104, 122, 128], bund: [118, 106, 80] },
};

/**
 * A rice paddy, one tile of it, in its season: flooded and mirror-bright with rows of seedlings in spring, rows of
 * green rice in summer, gold in autumn, wet stubble with puddles in winter. Rows run along the long side of its
 * field; a grass bund (aze) rings the field wherever it meets other ground or a paddy on another level.
 */
function paintPaddy(W: World, tx: number, tz: number, put: (px: number, pz: number, c: number[]) => void, alongX: boolean, phase: PaddyPhase) {
  const C = PADDY[phase], lv = W.level(tx, tz);
  const open = (dx: number, dz: number) => !W.isPaddy(tx + dx, tz + dz) || W.level(tx + dx, tz + dz) !== lv;
  for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
    const px = tx * P + i, pz = tz * P + j;
    let edge = Infinity;
    if (open(-1, 0)) edge = Math.min(edge, i + 0.5); if (open(1, 0)) edge = Math.min(edge, P - i - 0.5);
    if (open(0, -1)) edge = Math.min(edge, j + 0.5); if (open(0, 1)) edge = Math.min(edge, P - j - 0.5);
    for (const [dx, dz, cx, cz] of [[-1, -1, 0, 0], [1, -1, P, 0], [-1, 1, 0, P], [1, 1, P, P]]) if (open(dx, dz)) edge = Math.min(edge, Math.hypot(i + 0.5 - cx, j + 0.5 - cz));
    edge += (vnoise(px / (4 * S), pz / (4 * S), 71) - 0.5) * 1.2 * S;
    if (edge < 2.4 * S) { put(px, pz, edge > 1.7 * S ? C.bund.map((v) => v - 26) : hash3(px, pz, 0, 72) > 0.85 ? C.bund.map((v) => v + 14) : C.bund); continue; }
    const row = alongX ? pz : px, plant = alongX ? px : pz, n = vnoise(px / (6 * S), pz / (6 * S), 73), h = hash3(px, pz, 0, 74);
    let c = C.base;
    if (phase === 0) {
      if (n > 0.62) c = C.fleck; // the sky in the flooded field
      if (row % Math.round(4 * S) < S && plant % Math.round(3 * S) < S) c = C.row;
    } else if (phase === 3) {
      if (n > 0.66) c = C.fleck; // puddles
      else if (row % Math.round(3 * S) < S && plant % Math.round(2 * S) < S) c = C.row;
    } else {
      if (row % Math.round(3 * S) < 0.8 * S) c = C.row;
      else if (h > 0.93) c = C.fleck;
    }
    put(px, pz, c);
  }
}

function paintPaths(W: World, layer: PathLayer, r: TileRect = [0, 0, N - 1, N - 1], islands: readonly GravelIsland[] = [], phase: PaddyPhase = 0) {
  const tx0 = Math.max(0, r[0]), tz0 = Math.max(0, r[1]), tx1 = Math.min(N - 1, r[2]), tz1 = Math.min(N - 1, r[3]);
  if (tx0 > tx1 || tz0 > tz1) return;
  const img = layer.img, data = img.data;
  for (let pz = tz0 * P; pz < (tz1 + 1) * P; pz++) data.fill(0, (pz * PX + tx0 * P) * 4, (pz * PX + (tx1 + 1) * P) * 4);
  const put = (px: number, pz: number, c: number[]) => { const i = (pz * PX + px) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; };
  // ribbons of the block and a ring around it (a pixel near a tile edge measures the neighbour's ribbon too)
  const rib = new Map<number, Ribbon>();
  const ribbon = (x: number, z: number) => {
    const k = z * N + x;
    let v = rib.get(k);
    if (!v) { v = W.isPath(x, z) ? ribbonOf(W, x, z) : { seg: [], box: [], bridge: [] }; rib.set(k, v); }
    return v;
  };
  const worn = rgb(TUNE.paths.dirtMid), wornLight = rgb(TUNE.paths.dirtLight), axes = bodyAxes(W, Surface.Gravel), rows = bodyAxes(W, Surface.Paddy);
  for (let tz = tz0; tz <= tz1; tz++) for (let tx = tx0; tx <= tx1; tx++) {
    if (W.isGravel(tx, tz)) { paintGravel(W, tx, tz, put, islands, axes[tz * N + tx] === 1); continue; }
    if (W.isPaddy(tx, tz)) { paintPaddy(W, tx, tz, put, rows[tz * N + tx] === 1, phase); continue; }
    if (!W.isPath(tx, tz)) {
      if (!W.hasLand(tx, tz) || W.surface(tx, tz) !== Surface.Grass) continue;
      const mouths = bankMouths(W, tx, tz);
      if (!mouths.length) continue;
      // A small worn patch grounds the threshold even where the player has
      // left the approach grassy. Dither back into the grass along its edge.
      for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
        const px = tx * P + i, pz = tz * P + j;
        const x = (px + 0.5) / P - HALF, z = (pz + 0.5) / P - HALF;
        for (const mouth of mouths) {
          const [along, across] = landingCoords(mouth, x, z);
          if (along < LANDING - 1 / P || along > LANDING + LANDING_APRON) continue;
          const width = mouth.widths[across < 0 ? 0 : 1];
          const reach = landingApronWidth(width, along) - 0.012;
          const fade = Math.min(1, (reach - Math.abs(across)) * 12, (LANDING + LANDING_APRON - along) * 9);
          if (fade <= hash3(px, pz, 0, 81)) continue;
          put(px, pz, vnoise(px / (4 * S), pz / (4 * S), 34) > 0.62 ? wornLight : worn);
          break;
        }
      }
      continue;
    }
    const stone = W.surface(tx, tz) === Surface.Stone, own = ribbon(tx, tz);
    const near: Ribbon[] = [own];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const x = tx + dx, z = tz + dz;
      if (W.inBounds(x, z) && W.isPath(x, z) && W.level(x, z) === W.level(tx, tz)) near.push(ribbon(x, z));
    }
    // half-width (tiles): earth wanders; the stone path keeps an even line of broad slabs
    const T = TUNE.paths, base = stone ? Math.max(0.4, T.width) : T.width, swing = stone ? 0.03 : T.widthVariation;
    const dark = rgb(T.dirtDark), midC = rgb(T.dirtMid), light = rgb(T.dirtLight);
    const tuftAt = 1 - (1 - 0.76) * T.grassClumps, tuftMid = 1 - (1 - 0.86) * T.grassClumps, pebAt = 1 - 0.1 * T.pebbles;
    for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) {
      const px = tx * P + i, pz = tz * P + j, x = px + 0.5, z = pz + 0.5;
      let d = Infinity;
      for (const rb of near) d = Math.min(d, ribbonDist(rb, x, z));
      let w = (base + swing * (vnoise(px / (14 * S), pz / (14 * S), 39) * 2 - 1)) * P;
      // Give each landing its own apron. The very end sits under the last
      // plank and tapers back into the user's painted ribbon.
      let apron = false, underDeck = false;
      for (const mouth of own.bridge) {
        const [into, across] = landingCoords(mouth, x / P - HALF, z / P - HALF);
        const width = mouth.widths[across < 0 ? 0 : 1];
        if (into < LANDING - 2 / P && Math.abs(across) < width) underDeck = true;
        const taper = Math.max(0, 1 - (into - LANDING - 1 / P) / 0.50);
        if (!taper) continue;
        const apronWidth = THREE.MathUtils.lerp(w / P, width, Math.min(1, taper));
        if (Math.abs(across) <= apronWidth) {
          apron = true;
          d = Math.min(d, Math.abs(across) * P);
          w = Math.max(w, apronWidth * P);
        }
      }
      if (underDeck) continue;
      // rough edge: a slow wander, a finer nibble, and single pixels dithered across the last one
      const edge = w + (vnoise(px / (5 * S), pz / (5 * S), 31) * 2 - 1) * T.edgeRoughness * S + (vnoise(px / 2, pz / 2, 38) - 0.5) * 1.6 * S;
      if (!apron && (d > edge + 0.5 || (d > edge - 0.5 && hash3(px, pz, 0, 40) > 0.5))) continue;
      const rim = d > edge - 1.5;
      if (!stone) {
        // occasional grass clumps, scattered by noise rather than on a grid, mostly toward the edges
        const tuft = vnoise(px / (2.2 * S), pz / (2.2 * S), 32) > (d > w * 0.6 ? tuftAt : tuftMid) && hash3(px, pz, 0, 33) > 0.3;
        if (!apron && !rim && tuft) continue;
        // a worn, darker track down the middle; pebbles toward the edges
        const n = vnoise(px / (4 * S), pz / (4 * S), 34), rr = hash3(px, pz, 0, 35), mid = d < w * 0.45;
        // mottled in close tones (a light tone over large patches reads as pale blotches once graded)
        let c = n < 0.38 ? dark : n < 0.8 ? midC : light;
        if (mid && n < 0.5) c = dark.map((v) => v - 4);
        // dark grit, and only a rare pale fleck: light specks read as white dots once dithered
        if (rr < 0.05) c = [96, 70, 48]; else if (rr > 0.996) c = [158, 132, 100];
        // a few small pebbles, only in the outer band, close to the dirt in tone
        const peb = d > w * 0.65 && vnoise(px / (1.3 * S), pz / (1.3 * S), 41) > pebAt;
        put(px, pz, rim ? [104, 78, 52] : peb ? (hash3(px, pz, 0, 42) > 0.6 ? [136, 124, 106] : [116, 104, 90]) : c);
      } else {
        const C = Math.round(10 * S), row = Math.floor(pz / C), off = (row % 2) * Math.round(5 * S), ci = (px + off) % C, cj = pz % C;
        const id = Math.floor((px + off) / C) * 7 + row * 13, sh = Math.floor(hash3(id, 0, 0, 36) * 5) * 5 - 10;
        const joint = ci < S || cj < S;
        if (joint && hash3(px, pz, 0, 37) > 0.55) continue; // grass and moss between broad stones
        const c = joint ? [84, 100, 79] : (cj < 2 * S || ci < 2 * S ? [174, 180, 167] : cj > C - 3 * S || ci > C - 3 * S ? [118, 126, 119] : [146, 153, 143]).map((v) => v + sh);
        put(px, pz, rim ? [91, 99, 89] : c);
      }
    }
  }
  layer.ctx.putImageData(img, 0, 0, tx0 * P, tz0 * P, (tx1 - tx0 + 1) * P, (tz1 - tz0 + 1) * P);
  layer.tex.needsUpdate = true;
}

/** The bridge's lacquer: vermilion railings and supports, with dark brown caps and beams. */
const BRIDGE_RED = '#a34a37', BRIDGE_DARK = '#4a332c';
/** Paper of the lanterns at a long crossing's landings: cream by day, lit like the windows at night (main.ts). */
export const lanternPaper = new THREE.MeshBasicMaterial({ color: '#e6d8b8' });
/** Crossings at least this long (tiles) carry a lantern at each landing. */
const LANTERN_SPAN = 4;
/** A bronze onion finial (giboshi) for the posts at a bridge's landings, from its base on the post cap. */
const FINIAL = new THREE.LatheGeometry([[0, 0], [0.068, 0], [0.068, 0.02], [0.045, 0.035], [0.074, 0.075], [0.068, 0.11],
  [0.04, 0.14], [0.012, 0.17], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y)), 8);

/** Tiles in the straight run that starts at `tile` and continues in direction `d`. */
function spanLength(W: World, tile: readonly [number, number], d: number) {
  let length = 1, current: [number, number] = [tile[0], tile[1]];
  while (straightDeck(deckCode(W, ...current)) && deckCode(W, ...current) & linkBit(d)) {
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
    for (const [mat, geos] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(geos), mat);
      m.castShadow = m.receiveShadow = true;
      group.add(m);
      geos.forEach((g) => g.dispose());
    }
  }
}

/** Paths, bridges and fences drawn from the world grid. */
export class Features {
  readonly group = new THREE.Group();
  /** Live bridge decks, kept apart so a draft can hide them while it shows its own. */
  readonly bridgeGroup = new THREE.Group();
  readonly supportGroup = new THREE.Group();
  private readonly bridgePreviewGroup = new THREE.Group();
  private bridgeDraft?: World;

  private paths: PathLayer;
  bridgeElevations: ReturnType<typeof bridgeProfiles> = new Map();
  /** The bridge lanterns' light positions. */
  private lamps: THREE.Vector3[] = [];

  /** Add the bridge lanterns to the night light pools after `start` lamps already set; returns the new count. */
  lights(out: THREE.Vector4[], start: number) {
    let n = start;
    for (const p of this.lamps) { if (n >= out.length) break; out[n++].set(p.x, p.y, p.z, 2.1); }
    return n;
  }

  constructor(private world: World, showGrid = false) {
    this.paths = makePathLayer(showGrid);
    this.build();
  }

  /**
   * Rebuild the meshes. `repaint`: true repaints the whole path image, a tile block repaints just those tiles
   * (paths changed there), false keeps it (only the ground under it moved).
   */
  build(repaint: boolean | readonly TileRect[] = true) {
    this.clearBridgePreview();
    this.group.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    this.group.clear();
    this.bridgeGroup.clear(); this.supportGroup.clear();
    const islands = this.gravelIslands?.() ?? [];
    if (repaint === true) paintPaths(this.world, this.paths, undefined, islands, this.paddyPhase);
    else if (repaint) for (const area of repaint) paintPaths(this.world, this.paths, area, islands, this.paddyPhase);
    const paths = this.buildPaths();
    if (paths) this.group.add(paths);
    const b = new Batch();
    this.buildStairs(b);
    this.buildFences(b);
    b.into(this.group);
    this.group.add(this.bridgeGroup, this.supportGroup, this.bridgePreviewGroup);
    this.rebuildBridges();
  }

  /** What stands in raked gravel (set by the game; the rake circles it). */
  gravelIslands?: () => GravelIsland[];
  /** Repaint every tile of raked gravel (after something in it was placed, moved or removed). */
  repaintGravel() {
    const W = this.world, mask = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) if (W.isGravel(t % N, (t / N) | 0)) mask[t] = 1;
    const islands = this.gravelIslands?.() ?? [];
    for (const area of tileRegions(mask)) paintPaths(W, this.paths, area, islands, this.paddyPhase);
  }
  /** The rice fields' season look; changing it repaints them. */
  paddyPhase: PaddyPhase = 0;
  setPaddyPhase(phase: PaddyPhase) {
    if (phase === this.paddyPhase) return;
    this.paddyPhase = phase;
    const W = this.world, mask = new Uint8Array(N * N);
    for (let t = 0; t < N * N; t++) if (W.isPaddy(t % N, (t / N) | 0)) mask[t] = 1;
    const islands = this.gravelIslands?.() ?? [];
    for (const area of tileRegions(mask)) paintPaths(W, this.paths, area, islands, phase);
  }

  /** Bridge posts standing in water (for the wakes around them), as of the last bridge build. */
  wetPosts: { x: number; z: number }[] = [];

  /** Goes up whenever a rebuild actually changed the bridges, so what's derived from them can tell. */
  bridgeVersion = 0;
  private bridgeSig = '';

  rebuildBridges() {
    this.clearBridgePreview();
    for (const mesh of this.bridgeGroup.children) (mesh as THREE.Mesh).geometry.dispose();
    this.bridgeGroup.clear();
    const bridges = new Batch();
    const profiles = this.bridgeElevations = bridgeProfiles(this.world);
    this.lamps = [];
    this.buildBridges(bridges, this.world, profiles, undefined, this.lamps);
    bridges.into(this.bridgeGroup);
    for (const mesh of this.supportGroup.children) (mesh as THREE.Mesh).geometry.dispose();
    this.supportGroup.clear();
    const supports = new Batch();
    this.buildBridgeSupports(supports, this.world, profiles);
    supports.into(this.supportGroup);
    // a cheap fingerprint of the geometry: edits near water rebuild the bridges, usually to the same shape
    let count = 0, sum = 0;
    for (const g of [this.bridgeGroup, this.supportGroup]) g.traverse((o) => {
      const p = (o as THREE.Mesh).isMesh ? (o as THREE.Mesh).geometry.getAttribute('position') : null;
      if (!p) return;
      count += p.count;
      for (let i = 0; i < p.count; i += 7) sum += p.getX(i) * 1.3 + p.getY(i) * 2.1 + p.getZ(i) * 0.7;
    });
    const sig = `${count}:${sum.toFixed(3)}`;
    if (sig !== this.bridgeSig) { this.bridgeSig = sig; this.bridgeVersion++; }
  }

  previewBridge(plan: BridgePlan) {
    this.clearBridgePreview();
    const W = this.world, draft = this.bridgeDraft ??= new World();
    draft.copyBridgeTerrain(W);
    for (const [index, links] of plan) draft.bridge[index] = links;
    const before = bridgeLandingState(W), after = bridgeLandingState(draft), banks = new Uint8Array(N * N);
    for (const face of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(face) === after.get(face)) continue;
      const index = Math.floor(face / 4), bank = offsetTile([index % N, Math.floor(index / N)], face % 4);
      banks[W.idx(...bank)] = 1;
    }
    for (const bounds of tileRegions(banks)) draft.updatePlateau(...bounds);
    const profiles = bridgeProfiles(draft), batch = new Batch();
    this.buildBridges(batch, draft, profiles, plan);
    this.buildBridgeSupports(batch, draft, profiles);
    batch.into(this.bridgePreviewGroup);
    // Draw the draft network in place of the live meshes so a new connection
    // actually opens the old railing and shows any changes to nearby spans.
    this.bridgeGroup.visible = this.supportGroup.visible = false;
    return profiles;
  }

  clearBridgePreview() {
    for (const mesh of this.bridgePreviewGroup.children) (mesh as THREE.Mesh).geometry.dispose();
    this.bridgePreviewGroup.clear();
    this.bridgeGroup.visible = this.supportGroup.visible = true;
  }

  /**
   * Paths are painted into one island-wide pixel texture (one texel per art pixel) in world space as
   * ribbons (see ribbonOf), so turns curve, edges wander, cobbles run on across tiles and nothing repeats.
   * Each path tile samples its patch of that texture on a copy of the ground triangles.
   */
  private buildPaths() {
    const W = this.world, pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.isPath(tx, tz) && !W.isGravel(tx, tz) && !W.isPaddy(tx, tz) && !(W.hasLand(tx, tz) && W.surface(tx, tz) === Surface.Grass && bankMouths(W, tx, tz).length)) continue;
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

  /** Exposed treads and risers over each connected level change. */
  private buildStairs(b: Batch) {
    const W = this.world, stone = texMat('stone', '#a8a89d'), earth = colMat('#70563e');
    type Edge = { tx: number; tz: number; dx: number; dz: number; hi: number; lo: number; type: number; lane: number };
    const groups = new Map<string, Edge[]>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.isPath(tx, tz)) continue;
      for (const [dx, dz] of DIRS) {
        const nx = tx + dx, nz = tz + dz;
        if (!W.isPath(nx, nz) || W.level(nx, nz) >= W.level(tx, tz)) continue;
        const hi = W.level(tx, tz), lo = W.level(nx, nz);
        const type = W.surface(tx, tz) * 4 + W.surface(nx, nz);
        const key = `${dx}:${dz}:${dx ? tx : tz}:${hi}:${lo}:${type}`;
        (groups.get(key) ?? groups.set(key, []).get(key)!).push({ tx, tz, dx, dz, hi, lo, type, lane: dx ? tz : tx });
      }
    }
    for (const edges of groups.values()) {
      edges.sort((a, b) => a.lane - b.lane);
      for (let start = 0; start < edges.length;) {
        let end = start;
        while (end + 1 < edges.length && edges[end + 1].lane === edges[end].lane + 1) end++;
        const e = edges[start], drop = e.hi - e.lo, steps = 4 * drop;
        const run = Math.min(2, Math.max(1, drop * 0.75 + 0.25));
        const width = end - start + 1 - 0.12;
        const laneCenter = (edges[start].lane + edges[end].lane) / 2 + 0.5 - HALF;
        const boundary = (e.dx ? e.tx : e.tz) + 0.5 - HALF + (e.dx || e.dz) * 0.5;
        const mat = Math.floor(e.type / 4) === Surface.Stone || e.type % 4 === Surface.Stone ? stone : earth;
        for (let i = 0; i < steps; i++) {
          const t = (i + 0.5) / steps, rise = LH / 4;
          const y = e.hi * LH - i * rise + 0.025, len = run / steps + 0.012;
          const along = boundary + (t - 0.5) * run * (e.dx || e.dz);
          b.box(mat, e.dx ? len : width, rise + 0.045, e.dz ? len : width,
            e.dx ? along : laneCenter, y - (rise + 0.045) / 2, e.dz ? along : laneCenter);
        }
        start = end + 1;
      }
    }
  }

  /** Deck strips and rails share the same edges, including the openings at bends and branches. */
  private buildBridges(batch: Batch, W: World, profiles: ReadonlyMap<number, DeckProfile>, preview?: BridgePlan, lamps?: THREE.Vector3[]) {
    const timber = [texMat('planks', '#a88b69'), colMat(BRIDGE_RED), colMat(BRIDGE_DARK)] as const;
    const highlight = preview ? [texMat('planks', '#d9bb87'), colMat('#be8150'), colMat('#644637')] as const : timber;
    const sill = texMat('planks', '#977451'), draftSill = preview ? texMat('planks', '#bd9b6b') : sill;
    let [deck, rail, cap] = timber;
    const bronze = colMat('#6f6640'), iron = colMat('#2b2927');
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
    const railing = (x: number, z: number, alongX: boolean, length: number, y: number, rise = 0) => {
      for (const railY of [0.37, 0.67]) strip(rail, alongX, x, z, y + railY, length, 0.065, 0.065, rise);
      // A post at the start of each rail segment keeps the corners free of duplicate posts.
      const postX = x - (alongX ? length / 2 : 0), postZ = z - (alongX ? 0 : length / 2);
      post(postX, postZ, y - rise / 2);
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
      [deck, rail, cap] = preview?.has(index) ? highlight : timber;
      const { tile, center, faces } = profile, [tx, tz] = tile;
      const code = deckCode(W, tx, tz), straight = straightDeck(code);
      const cx = tx - HALF + 0.5, cz = tz - HALF + 0.5;
      const joined = (d: number) => joinedDeck(W, profiles, profile, d);
      if (!straight) {
        // The middle of every bend or junction is a single level deck.
        planks(cx, cz, true, DECK_HALF * 2, DECK_HALF * 2, center, 0);
        DIRS.forEach(([dx, dz], d) => {
          if (code & linkBit(d)) return;
          railing(cx + dx * DECK_HALF, cz + dz * DECK_HALF, dz !== 0, DECK_HALF * 2, center);
        });
      }
      DIRS.forEach(([dx, dz], d) => {
        if (!(code & linkBit(d))) return;
        const alongX = dx !== 0, sign = dx + dz, crossDir = alongX ? 2 : 0;
        const joinedLo = straight && joined(crossDir + 1), joinedHi = straight && joined(crossDir);
        const lo = joinedLo ? -0.5 : -DECK_HALF, hi = joinedHi ? 0.5 : DECK_HALF;
        const across = (lo + hi) / 2, width = hi - lo;
        const start = straight ? 0 : DECK_HALF, end = 0.5, face = faces[d];
        const piece = (from: number, to: number, y0: number, y1: number, landing = false) => {
          const mid = (from + to) / 2, y = (y0 + y1) / 2, rise = (y1 - y0) * sign;
          const x = cx + dx * mid, z = cz + dz * mid, length = to - from;
          const px = x + dz * sign * across, pz = z + dx * sign * across;
          if (landing) {
            const band = 0.115, bias = band / 2;
            planks(px - dx * bias, pz - dz * bias, alongX, length - band, width, y, 0);
            // A continuous end board gives the planks a visible threshold
            // and uses the same width and height as the bank shelf.
            const sillOffset = (length - band) / 2;
            strip(preview?.has(index) ? draftSill : sill, alongX, px + dx * sillOffset, pz + dz * sillOffset,
              y, band, width, DECK_THICKNESS, 0);
          } else planks(px, pz, alongX, length, width, y, rise);
          if (!joinedLo) railing(x + (alongX ? 0 : lo), z + (alongX ? lo : 0), alongX, length, y, rise);
          if (!joinedHi) railing(x + (alongX ? 0 : hi), z + (alongX ? hi : 0), alongX, length, y, rise);
        };
        piece(start, end, center, face);
        if (bridgeLanding(W, tx, tz, d)) {
          piece(end, end + LANDING, face, face, true);
          const x = cx + dx * (end + LANDING), z = cz + dz * (end + LANDING);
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
      });
    }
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
    const { towers, stringers, abutments } = bridgeSupports(W, profiles, (x, z, radius) => this.pathOccupies(x, z, radius, W));
    // The same lacquer as the railings: vermilion posts and ties, deeper red braces, and the railing caps'
    // dark brown for the beams under the deck. Iron bands at the post feet; pale cut stone.
    const post = colMat(BRIDGE_RED), brace = colMat('#86392c'), capWood = colMat(BRIDGE_DARK), iron = colMat('#2b2927');
    const stone = texMat('stone', '#928876'), plinthStone = texMat('stone', '#b8b1a1'), pierStone = texMat('stone', '#a29a89');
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
  private buildFences(b: Batch) {
    const W = this.world, wood = colMat('#667c55'), cap = colMat('#3f5143');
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

import * as THREE from 'three';
import { hash3, makeRng, PPU, toonMat } from './shared';

// Textures are generated once with a fixed seed so the look is stable between sessions.
const rand = makeRng(7);
type Put = (x: number, y: number, r: number, g: number, b: number, a?: number) => void;

export function pixelCanvas(w: number, h: number, draw: (put: Put) => void) {
  const c = typeof document === 'undefined' ? new OffscreenCanvas(w, h) : document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d')!, img = ctx.createImageData(w, h);
  const put: Put = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = (y * w + x) * 4; img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = a;
  };
  draw(put);
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter; t.generateMipmaps = false;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const jitter = (v: number, a: number) => Math.max(0, Math.min(255, Math.round(v + (rand() - 0.5) * 2 * a)));

// ---------- billboard atlas 128×48 ----------
// leaf clusters (16×16, top row: no longer used since trees became solid, but still drawn so the seeded
// drawing of every later cell stays the same), short tufts / flowers / sprouts (8×8), tall grass & reeds (8×16)
export const ATW = 128, ATH = 48;
export const atlas = pixelCanvas(ATW, ATH, (put) => {
  for (let v = 0; v < 4; v++) {
    const ox = v * 16, blobs = Array.from({ length: 3 + (v % 2) }, () => [4.5 + rand() * 7, 4.5 + rand() * 7, 3 + rand() * 1.8]);
    const inside = (x: number, y: number) => blobs.some(([cx, cy, r]) => (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 < r * r);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (!inside(x, y)) continue;
      let s = 205;
      if (!inside(x - 1, y - 1) || !inside(x, y - 1)) s = 255;
      else if (!inside(x + 1, y + 1) || !inside(x, y + 1)) s = 150;
      else if (rand() < 0.14) s = 172;
      put(ox + x, y, s, s, s);
    }
  }
  for (let v = 0; v < 2; v++) {
    const ox = 64 + v * 16;
    const inside = (x: number, y: number) => { if (y < 3 || y > 13) return false; const hw = (y - 2) * 0.62 + (v ? 0.5 : 0); return Math.abs(x + 0.5 - 8) < hw + ((x * 7 + y * 3) % 3 === 0 ? 0.6 : 0); };
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
      if (!inside(x, y)) continue;
      let s = 200;
      if (!inside(x, y - 1) || !inside(x - 1, y)) s = 250;
      else if (!inside(x, y + 1)) s = 135;
      else if (x > 8 && rand() < 0.3) s = 165;
      put(ox + x, y, s, s, s);
    }
  }
  for (let v = 0; v < 4; v++) {
    const ox = v * 8, n = 3 + Math.floor(rand() * 3);
    for (let b = 0; b < n; b++) {
      let x = 1 + Math.floor(rand() * 6); const h = 3 + Math.floor(rand() * 5), lean = rand() < 0.5 ? -1 : 1;
      for (let k = 0; k < h; k++) { if (k > 1 && k % 3 === 0) x += lean; const s = k === h - 1 ? 255 : 190 + k * 8; put(ox + x, 23 - k, s, s, s); }
    }
  }
  const heads = [[214, 82, 60], [238, 234, 220], [110, 140, 210], [236, 200, 80], [170, 120, 200], [232, 150, 172]];
  heads.forEach((c, i) => {
    const ox = 32 + i * 8;
    for (let y = 20; y <= 23; y++) put(ox + 3, y, 78, 122, 54);
    put(ox + 4, 22, 92, 140, 60);
    [[3, 17], [2, 18], [4, 18], [3, 19], [3, 18]].forEach(([x, y], k) => {
      const [r, g, b] = k === 4 ? [250, 228, 140] : c; put(ox + x, y, r, g, b);
    });
  });
  [[3, 23], [3, 22], [2, 21], [4, 21], [1, 20], [5, 20], [3, 21]].forEach(([x, y]) => put(80 + x, y, 120, 176, 70));
  put(81, 20, 160, 210, 100); put(85, 20, 160, 210, 100);
  for (let v = 0; v < 6; v++) {
    const ox = v * 8, n = 3 + Math.floor(rand() * 3);
    for (let b = 0; b < n; b++) {
      let x = 1 + Math.floor(rand() * 6); const h = 6 + Math.floor(rand() * 9), lean = rand() < 0.5 ? -1 : 1;
      for (let k = 0; k < h; k++) {
        if (k > 2 && k % 4 === 0) x += lean;
        const s = k < 3 ? 150 : k === h - 1 ? 255 : 205 + Math.min(40, k * 3);
        put(ox + Math.max(0, Math.min(7, x)), 47 - k, s, s, s);
      }
    }
  }
  for (let v = 0; v < 2; v++) {
    const ox = 48 + v * 8;
    const stalks: [number, number, boolean][] = v ? [[2, 12, true], [5, 9, false]] : [[3, 13, true], [1, 8, false], [6, 11, true]];
    for (const [x, h, head] of stalks) {
      for (let k = 0; k < h; k++) { const [r, g, b] = k < 3 ? [70, 104, 52] : [98, 140, 66]; put(ox + x, 47 - k, r, g, b); }
      if (head) for (let k = h - 4; k < h - 1; k++) { put(ox + x, 47 - k, 120, 78, 46); put(ox + x + 1, 47 - k, 96, 60, 36); }
    }
    put(ox + 2, 41, 120, 160, 80); put(ox + 4, 40, 120, 160, 80);
  }
  // Japanese iris: long blade leaves and three falling violet petals around a pale centre.
  for (let v = 0; v < 2; v++) {
    const ox = 64 + v * 8, petal = v ? [128, 112, 178] : [87, 107, 178];
    for (let y = 39; y <= 47; y++) {
      put(ox + 3, y, 78, 119, 74);
      if (y > 42) { put(ox + Math.max(0, 3 - Math.floor((y - 42) / 2)), y, 92, 133, 78); put(ox + Math.min(7, 4 + Math.floor((y - 42) / 2)), y, 73, 111, 69); }
    }
    for (const [x, y] of [[1, 36], [2, 35], [2, 34], [3, 35], [4, 34], [5, 35], [6, 36], [1, 37], [2, 38], [5, 38], [6, 37]]) {
      put(ox + x, y, petal[0], petal[1], petal[2]);
    }
    put(ox + 3, 36, 224, 199, 110); put(ox + 4, 36, 232, 220, 169);
  }
});
/** UV rect [u0, v0, u1, v1] of an atlas cell given in pixels. */
export const cell = (x: number, y: number, w: number, h: number): [number, number, number, number] => [x / ATW, 1 - (y + h) / ATH, (x + w) / ATW, 1 - y / ATH];
export const CELLS = {
  tufts: [0, 1, 2, 3].map(v => cell(v * 8, 16, 8, 8)),
  tall: [0, 1, 2, 3, 4, 5].map(v => cell(v * 8, 32, 8, 16)),
  flowers: [0, 1, 2, 3, 4, 5].map(i => cell(32 + i * 8, 16, 8, 8)),
  irises: [cell(64, 32, 8, 16), cell(72, 32, 8, 16)],
  sprout: cell(80, 16, 8, 8),
  reeds: [cell(48, 32, 8, 16), cell(56, 32, 8, 16)],
};

// ---------- texture helpers ----------
// Textures repeat every 2 world units and are drawn at the art density (2 × PPU px per repeat), so every texel
// is one art pixel. Feature sizes (planks, tiles, stones) are in world units; the extra pixels at higher
// densities go into 1-px detail: bevel highlights and shadows, grain, gaps, nails, moss, speckle.
const S = PPU / 16;          // detail scale relative to the original 16 px per tile
const T = Math.round(32 * S); // texture size in px (one 2-unit repeat)
const q = (n: number) => Math.max(1, Math.round(n * S));
const clamp8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
/** Value noise that tiles over the texture: `cells` lattice cells across T. */
function tnoise(x: number, y: number, cells: number, salt: number) {
  const f = cells / T, gx = x * f, gy = y * f, xi = Math.floor(gx), yi = Math.floor(gy), xf = gx - xi, yf = gy - yi;
  const h = (a: number, b: number) => hash3(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, 0, salt);
  const sm = (t: number) => t * t * (3 - 2 * t), u = sm(xf), v = sm(yf);
  return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
const add = (c: number[], d: number) => c.map((v) => v + d);

// ---------- soil profile (island rim and terrain steps) ----------
// 2 × 4 world units, tiles horizontally. Top to bottom:
// grass lip → dark humus with roots → warm clay subsoil with pebbles → cool stony soil with embedded rocks.
function drawSoil(p: Put) {
  const W = T, H = 2 * T, TAU = Math.PI * 2;
  // wavy horizon boundaries (periodic in x so the texture tiles)
  const wave = (x: number, a: number, b: number, ph: number) => (a * Math.sin(TAU * x / W + ph) + b * Math.sin(TAU * 3 * x / W + ph * 2.1)) * S;
  const humusEnd = (x: number) => 15 * S + wave(x, 1.6, 0.8, 0.4);
  const clayEnd = (x: number) => 35 * S + wave(x, 2.2, 1.0, 2.0);
  const drip = Array.from({ length: W }, (_, x) => Math.round((2 + tnoise(x, 0, 16, 40) * 3 + (rand() < 0.15 ? 1.5 : 0)) * S));

  const base = new Array<number[]>(W * H);
  const set = (x: number, y: number, c: number[]) => { if (y >= 0 && y < H) base[y * W + (((x % W) + W) % W)] = c; };
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
  const HUMUS = [74, 52, 36], CLAY = [128, 90, 58], DEEP = [96, 78, 64];

  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const r = rand(), n = tnoise(x, y, 8, 41);
    let c: number[];
    if (y < drip[x]) c = y === 0 ? [104, 150, 66] : y >= drip[x] - 1 ? [58, 92, 44] : (n > 0.55 ? [92, 136, 60] : [80, 122, 54]);
    else if (y < humusEnd(x)) {
      c = mix(HUMUS, [86, 62, 42], (y - drip[x]) / (14 * S));
      if (n > 0.66) c = add(c, 6);
      if (r < 0.06) c = [52, 36, 26]; else if (r < 0.09) c = [104, 78, 54];
    } else if (y < clayEnd(x)) {
      c = mix(CLAY, [116, 84, 58], (y - humusEnd(x)) / (20 * S));
      // faint horizontal layering in the clay, with a lighter line under each dark one
      const band = ((y + wave(x, 0.8, 0.4, 1.3)) % (6 * S) + 6 * S) % (6 * S);
      if (band < 1) c = add(c, -10); else if (band < 2) c = add(c, 5);
      if (r < 0.05) c = add(c, 14); else if (r < 0.1) c = add(c, -14);
    } else {
      c = mix(DEEP, [74, 62, 54], (y - clayEnd(x)) / (H - 35 * S));
      if (n < 0.3) c = add(c, -6);
      if (r < 0.07) c = add(c, -12); else if (r < 0.11) c = add(c, 10);
    }
    set(x, y, c);
  }

  // roots: thin wandering strands hanging down from the grass into the humus and clay
  for (let k = 0; k < Math.round(9 * S); k++) {
    let x = Math.floor(rand() * W), y = q(3) + Math.floor(rand() * q(3));
    const len = Math.round((6 + rand() * 16) * S), col = rand() < 0.5 ? [140, 108, 72] : [58, 40, 28];
    for (let i = 0; i < len; i++) {
      set(x, y, col);
      y++; if (rand() < 0.35) x += rand() < 0.5 ? -1 : 1;
      if (i > 4 && rand() < 0.12) set(x + (rand() < 0.5 ? -1 : 1), y, col); // a little fork
    }
  }

  // rounded stones: highlight on top-left, shadow on bottom-right, dark rim, wrapping across the seam
  const stone = (cx: number, cy: number, rx: number, ry: number, tone: number) => {
    for (let y = Math.floor(cy - ry) - 1; y <= cy + ry + 1; y++) for (let dx = -Math.ceil(rx) - 1; dx <= rx + 1; dx++) {
      const nx = dx / rx, ny = (y - cy) / ry, d = nx * nx + ny * ny;
      if (d > 1) continue;
      const light = -nx * 0.5 - ny * 0.8;
      let s = tone + (light > 0.55 ? 34 : light > 0.25 ? 16 : light < -0.35 ? -26 : 0) + (rand() < 0.1 ? -8 : 0);
      if (d > 0.72 && light < 0) s -= 18; // dark rim reads as the stone's outline
      set(Math.round(cx + dx), y, [s, s + 2, s + 4]);
    }
  };
  for (let k = 0; k < Math.round(10 * S); k++) stone(rand() * W, (20 + rand() * 13) * S, (1 + rand() * 0.8) * S, (0.8 + rand() * 0.5) * S, 128 + rand() * 18); // pebbles in the clay
  for (let k = 0; k < Math.round(9 * S); k++) stone(rand() * W, (40 + rand() * 22) * S, (2 + rand() * 2.5) * S, (1.5 + rand() * 1.6) * S, 104 + rand() * 20); // rocks in the deep soil

  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = base[y * W + x];
    p(x, y, clamp8(c[0]), clamp8(c[1]), clamp8(c[2]));
  }
}

/**
 * Vertical planks `w` world-px wide (before scaling): 1-px gap on the right, 1-px highlight on the left,
 * grain streaks, staggered end joints with a pair of nails, the odd knot. `tone` maps a grey level to a colour.
 */
function planks(p: Put, tone: (v: number) => number[], light = 146) {
  const PW = q(4), JOINT = q(16);
  const knots = Array.from({ length: T / PW }, (_, i) => [Math.floor(rand() * T), hash3(i, 0, 0, 51) < 0.45]);
  for (let x = 0; x < T; x++) {
    const plank = Math.floor(x / PW), px = x % PW, sh = ((plank * 37) % 5) * 6 - 12;
    for (let y = 0; y < T; y++) {
      let v = light + sh;
      const jy = ((y + plank * q(11)) % JOINT + JOINT) % JOINT;
      if (px === PW - 1) v = light - 58;                                   // gap between planks
      else if (jy === 0) v -= 34;                                          // end joint
      else {
        if (px === 0) v += 12;                                             // lit plank edge
        if (tnoise(x * 3, y, 6, 52 + plank) > 0.68) v -= 12;               // grain streaks run along the plank
        if ((jy === 1 || jy === JOINT - 1) && (px === 1 || px === PW - 3)) v = light - 64; // nails
        const [ky, on] = knots[plank] as [number, boolean];
        const kd = Math.hypot((px - PW / 2) / (PW / 3), (y - ky) / q(2));
        if (on && kd < 1) v -= kd < 0.5 ? 34 : 16;                         // knot
        if (rand() < 0.03) v -= 14;
      }
      const [r, g, b] = tone(v);
      p(x, y, clamp8(r), clamp8(g), clamp8(b));
    }
  }
}

/** Overlapping roof tiles / shingles: top highlight row, body, a darker lip and a shadow line under each row. */
function roofTiles(p: Put, tileW: number, stagger: number, body: number[], wood: boolean) {
  const RH = q(4), TW = q(tileW), SG = q(stagger);
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const row = Math.floor(y / RH), ry = y % RH, xx = x + (row % 2) * SG, tx = xx % TW, tile = Math.floor(xx / TW) + row * 9;
    const sh = ((tile * 53) % 7) * 5 - 15;
    let c = add(body, sh - (ry / RH) * 14);                   // each tile darkens toward its lower edge
    if (ry === 0) c = add(c, 26);                             // lit top edge
    if (ry === RH - 2) c = add(c, -18);
    if (ry === RH - 1) c = add(body, -62);                    // shadow under the row above
    else if (tx === TW - 1) c = add(c, -34);                  // side gap
    else if (tx === 0) c = add(c, 8);
    if (wood && ry > 0 && ry < RH - 1 && tnoise(xx * 2, y * 4, 8, 61) > 0.7) c = add(c, -12); // grain
    if (!wood && ry > 0 && ry < RH - 2 && hash3(x, y, 0, 62) < 0.025) c = [120, 126, 74];      // moss specks
    if (((tile * 17) % 23) === 0 && ry > 0 && ry < RH - 1) c = add(c, wood ? -20 : -12);       // the odd weathered tile
    p(x, y, clamp8(c[0]), clamp8(c[1]), clamp8(c[2]));
  }
}

/** Rounded grey kawara ridges: highlight on each crest, dark trough and staggered tile ends. */
function kawara(p: Put) {
  const CW = q(4), RH = q(8), base = [112, 123, 126];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const row = Math.floor(y / RH), shift = row % 2 ? Math.round(CW / 2) : 0;
    const u = (x + shift) % CW, v = y % RH, crest = Math.cos((u / CW) * Math.PI * 2);
    const tone = crest > 0.65 ? 22 : crest < -0.5 ? -20 : 0;
    const joint = v === RH - 1 ? -36 : v === 0 ? 12 : 0;
    const grain = hash3(x, y, 0, 63) > 0.94 ? -10 : 0;
    const c = add(base, tone + joint + grain);
    p(x, y, clamp8(c[0]), clamp8(c[1]), clamp8(c[2]));
  }
}

// ---------- surface textures ----------
export const TEX = {
  // lime plaster: soft mottling, fine speckle, a few hairline cracks
  plaster: pixelCanvas(T, T, (p) => {
    const crack = new Set<number>();
    for (let k = 0; k < Math.round(3 * S); k++) {
      let x = Math.floor(rand() * T), y = Math.floor(rand() * T);
      for (let i = 0; i < q(5) + rand() * q(5); i++) { crack.add(((y % T) + T) % T * T + ((x % T) + T) % T); y++; if (rand() < 0.4) x += rand() < 0.5 ? -1 : 1; }
    }
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const m = tnoise(x, y, 6, 71), k = m < 0.33 ? -8 : m > 0.7 ? 6 : 0, r = rand();
      const d = crack.has(y * T + x) ? -26 : r < 0.035 ? -14 : r > 0.985 ? 8 : 0;
      p(x, y, jitter(196 + k + d, 3), jitter(204 + k + d, 3), jitter(176 + k + d, 3));
    }
  }),
  planks: pixelCanvas(T, T, (p) => planks(p, (v) => [v, v * 0.67, v * 0.41], 146)),
  // light, near-neutral boards that take a paint colour well (barn)
  boards: pixelCanvas(T, T, (p) => planks(p, (v) => [v, v * 0.97, v * 0.93], 214)),
  roof: pixelCanvas(T, T, (p) => roofTiles(p, 4, 2, [178, 94, 60], false)),
  shingle: pixelCanvas(T, T, (p) => roofTiles(p, 6, 3, [186, 122, 66], true)),
  tile: pixelCanvas(T, T, kawara),
  thatch: pixelCanvas(T, T, (p) => roofTiles(p, 6, 3, [160, 143, 103], true)),
  // coursed stone: each block lit on its top-left edge, shadowed on its bottom-right, speckled, in grey mortar
  stone: pixelCanvas(T, T, (p) => {
    const BH = q(5), BW = q(6), SG = q(3);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const row = Math.floor(y / BH), xx = x + (row % 2) * SG, sx = xx % BW, sy = y % BH, st = Math.floor(xx / BW) + row * 11;
      const sh = ((st * 29) % 6) * 6 - 15;
      let c: number[];
      if (sx === BW - 1 || sy === BH - 1) c = [88, 92, 94];                 // mortar
      else {
        c = [150 + sh, 154 + sh, 150 + sh];
        if (sy === 0 || sx === 0) c = add(c, 26);                          // lit edges
        else if (sy === BH - 2 || sx === BW - 2) c = add(c, -20);          // shaded edges
        if (tnoise(x, y, 10, 81 + st) > 0.66) c = add(c, -8);
        if (rand() < 0.04) c = add(c, -14);
      }
      p(x, y, clamp8(c[0]), clamp8(c[1]), clamp8(c[2]));
    }
  }),
  dirt: pixelCanvas(T, T, (p) => {
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const r = rand(), n = tnoise(x, y, 8, 91);
      let c = n < 0.35 ? [104, 74, 50] : n > 0.68 ? [122, 88, 60] : [112, 80, 54];
      if (r < 0.06) c = [84, 58, 40]; else if (r < 0.1) c = [146, 110, 76];
      p(x, y, c[0], c[1], c[2]);
    }
  }),
  // bark: vertical ridges split by dark, slightly wandering furrows, lit on one side
  bark: pixelCanvas(T, T, (p) => {
    const furrows = Array.from({ length: Math.round(6 * S) }, (_, i) => [(i + rand() * 0.6) * T / Math.round(6 * S), rand() * 6]);
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      let v = 0;
      for (const [fx, ph] of furrows) {
        const cx = fx + Math.sin(y * 0.35 / S + ph) * 0.9 * S + Math.sin(y * 0.11 / S + ph * 2) * 0.6 * S;
        const d = ((x - cx) % T + T) % T;
        if (d < 1) v = -30; else if (d < 2 && v === 0) v = 14;               // furrow, then the lit ridge edge
      }
      if (v === 0 && tnoise(x, y * 0.4, 8, 101) > 0.65) v = -8;
      if (rand() < 0.04) v -= 14;
      p(x, y, clamp8(112 + v), clamp8(76 + v * 0.7), clamp8(50 + v * 0.5));
    }
  }),
  // island cliff: grass lip → soil with pebbles & roots → layered rock. 2 × 4 units.
  cliff: pixelCanvas(T, 2 * T, (p) => drawSoil(p)),
};
TEX.cliff.wrapT = THREE.ClampToEdgeWrapping;
export type TexName = keyof typeof TEX;

/** Box whose UVs tile the texture at 2 world units per repeat (one texture = 2 × PPU art px). */
export function boxGeo(w: number, h: number, d: number) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / 2, uv.getY(i) * dims[f][1] / 2); }
  return g;
}

const MATS: Record<string, THREE.Material> = {};
/** Bark keeps most of its warmth in shade (see shadowHue); everything else takes the full cool shadow. */
const SHADOW_HUE: Partial<Record<TexName, number>> = { bark: 0.25 };
export const texMat = (name: TexName, color = '#ffffff') => (MATS[name + color] ||= toonMat({ map: TEX[name], color, flat: true, shadowHue: SHADOW_HUE[name] ?? 1 }));
export const colMat = (color: string) => (MATS[color] ||= toonMat({ color, flat: true }));

import * as THREE from 'three';
import { hash3, makeRng, PPU, toonMat, type Sway } from './shared';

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
export const ATW = 128, ATH = 64;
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
  drawGroundCover(put);
  drawRice(put);
  drawSpiderLily(put);
});

/**
 * Ground cover chosen by growing conditions (world/ecology): the 8×8 row at y 24 and the 8×16 cells from x 80
 * on the bottom row. Greyscale sprites take the ground's colour; coloured ones keep their own. Its own random
 * stream, so every texture drawn after the atlas keeps its look.
 */
function drawGroundCover(put: Put) {
  const r = makeRng(911), clampX = (x: number) => Math.max(0, Math.min(7, x));
  const col = (ox: number, x: number, y: number, c: readonly number[]) => put(ox + clampX(x), y, c[0], c[1], c[2]);
  // clover: a low mat of three-lobed leaves, one variant with a pink head
  for (let v = 0; v < 2; v++) {
    const ox = v * 8, head = [232, 172, 192];
    for (const [cx, cy] of v ? [[2, 30], [5, 31], [6, 29]] : [[1, 31], [4, 30], [6, 31]]) {
      col(ox, cx - 1, cy, [86, 134, 62]); col(ox, cx + 1, cy, [86, 134, 62]);
      col(ox, cx, cy, [104, 156, 72]); col(ox, cx, cy - 1, [126, 176, 88]);
    }
    // Most clover shows only leaves; the second variant carries a pink head.
    if (!v) continue;
    for (const y of [27, 28]) col(ox, 4, y, [92, 140, 64]);
    for (const [x, y] of [[3, 25], [4, 25], [5, 25], [3, 26], [5, 26], [4, 24]]) col(ox, x, y, head);
    col(ox, 4, 26, [250, 244, 220]);
  }
  // dry grass: thin splayed blades with pale seed tips
  for (let v = 0; v < 2; v++) {
    const ox = 16 + v * 8;
    for (let b = 0, n = 4 + Math.floor(r() * 2); b < n; b++) {
      const x0 = 1 + Math.floor(r() * 6), h = 4 + Math.floor(r() * 4), lean = r() < 0.5 ? -1 : 1;
      for (let k = 0; k < h; k++) { const s = k === h - 1 ? 250 : 170 + k * 11; put(ox + clampX(x0 + Math.round(k * lean * 0.35)), 31 - k, s, s, s); }
    }
  }
  // moss: a low speckled mound
  for (let v = 0; v < 2; v++) {
    const ox = 32 + v * 8, widths = v ? [3.2, 2.6, 1.4] : [3.4, 2.2, 1.1];
    widths.forEach((hw, row) => {
      const y = 31 - row;
      for (let x = 0; x < 8; x++) {
        if (Math.abs(x + 0.5 - 4) >= hw) continue;
        const s = row === widths.length - 1 || Math.abs(x + 0.5 - 4) >= hw - 1 && row > 0 ? 235 : r() < 0.3 ? 165 : 195;
        put(ox + x, y, s, s, s);
      }
    });
  }
  // mushrooms: cream stems under a red, white-spotted cap, or a pair of brown ones
  for (let v = 0; v < 2; v++) {
    const ox = 48 + v * 8, cap = v ? [150, 104, 70] : [182, 72, 54], lit = v ? [176, 128, 88] : [206, 96, 72];
    for (const y of [30, 31]) { col(ox, 3, y, [226, 214, 190]); col(ox, 4, y, [206, 192, 168]); }
    for (let x = 1; x <= 6; x++) col(ox, x, 29, cap);
    for (let x = 2; x <= 5; x++) col(ox, x, 28, lit);
    if (!v) { col(ox, 2, 29, [240, 232, 220]); col(ox, 5, 28, [240, 232, 220]); }
    else { col(ox, 6, 31, [226, 214, 190]); for (const x of [5, 6, 7]) col(ox, x, 30, cap); }
  }
  // pebbles: two or three small stones, lit from above
  for (let v = 0; v < 2; v++) {
    const ox = 64 + v * 8;
    for (const [cx, w] of v ? [[2, 2], [5, 1]] : [[1, 1], [4, 2], [7, 0]]) {
      for (let x = cx - w; x <= cx + w; x++) { col(ox, x, 31, [112, 110, 102]); col(ox, x, 30, [150, 148, 138]); }
      if (w > 0) for (let x = cx - w + 1; x <= cx + w - 1; x++) col(ox, x, 29, [184, 182, 170]);
    }
  }
  // wildflower clusters: a few stems with small heads (white, yellow, lilac, pink)
  [[238, 234, 220], [236, 206, 90], [176, 140, 206], [230, 156, 176]].forEach((c, i) => {
    const ox = 80 + i * 8;
    for (const x of [1, 3, 5, 6].filter(() => r() < 0.8)) {
      const h = 3 + Math.floor(r() * 4);
      for (let k = 0; k < h; k++) col(ox, x, 31 - k, k < 2 ? [74, 116, 54] : [92, 138, 64]);
      col(ox, x, 31 - h, c); if (r() < 0.6) col(ox, x + 1, 31 - h, c);
      if (i === 0) col(ox, x, 31 - h, [250, 232, 150]);
    }
  });
  // ferns: arching fronds with leaflets on the outer side
  for (let v = 0; v < 2; v++) {
    const ox = 80 + v * 8;
    for (const [dir, len] of v ? [[-1, 12], [1, 10], [1, 13]] : [[-1, 13], [1, 11], [-1, 9]]) {
      for (let k = 0; k < len; k++) {
        const x = Math.round(3.5 + dir * (k * k) / (len * 3.2)), y = 47 - Math.round(k * 0.95), s = 165 + Math.min(80, k * 7);
        put(ox + clampX(x), y, s, s, s);
        if (k > 2 && k % 2 === 0) put(ox + clampX(x + dir), y, s - 25, s - 25, s - 25);
      }
    }
  }
  // seed-head grass: tall thin stalks topped with oat-like heads
  for (let v = 0; v < 2; v++) {
    const ox = 96 + v * 8;
    for (const x of v ? [2, 5] : [1, 4, 6]) {
      const h = 10 + Math.floor(r() * 5);
      for (let k = 0; k < h; k++) { const s = k > h - 5 ? 245 : 175 + k * 4; put(ox + x, 47 - k, s, s, s); }
      for (let k = h - 5; k < h - 1; k += 2) put(ox + clampX(x + (k % 4 ? 1 : -1)), 47 - k, 225, 225, 225);
    }
  }
  // hanging vines (top row, x 96..127), drawn grey so they take the ground's green. The first two cells are
  // runs of a long strand (its stem enters and leaves at x = 3, so they stack end to end); the last two are its
  // tip, wandering and thinning, one with a side strand. Leaves on alternate sides, lighter toward the end.
  const leafy = (ox: number, x: number, y: number, k: number) => {
    const side = k % 2 ? 1 : -1, leaf = 205 + Math.min(45, y * 3);
    put(ox + clampX(x + side), y, leaf, leaf, leaf);
    if (r() < 0.6) put(ox + clampX(x + side * 2), y + (r() < 0.5 ? 1 : 0), leaf - 25, leaf - 25, leaf - 25);
  };
  [0, 1, 2, 3].forEach(v => {
    const ox = 96 + v * 8, tip = v >= 2, len = v === 2 ? 13 : v === 3 ? 10 : 16;
    let x = 3;
    for (let y = 0; y < len; y++) {
      // runs bow out by a pixel and come back; tips wander off
      if (!tip) x = y > 4 && y < 11 && v === 1 ? 4 : 3;
      else if (y > 3 && r() < 0.3) x = clampX(x + (r() < 0.5 ? -1 : 1));
      const s = tip ? 160 + y * 5 : 150;
      put(ox + x, y, s, s, s);
      if ((y + v) % 2 === 0) leafy(ox, x, y, (y >> 1) + v);
    }
    if (tip) put(ox + x, len, 235, 235, 235);
    if (v === 3) for (let y = 3, bx = 5; y < 12; y++) {
      if (y > 6 && r() < 0.3) bx = clampX(bx + 1);
      put(ox + bx, y, 170 + y * 5, 170 + y * 5, 170 + y * 5);
      if (y % 3 === 0) put(ox + clampX(bx + 1), y, 220, 220, 220);
    }
  });
  // tall wildflowers: a stem with stacked bell blooms (lilac, white)
  [[164, 128, 198], [236, 232, 222]].forEach((c, v) => {
    const ox = 112 + v * 8;
    for (let y = 34; y <= 47; y++) col(ox, 3, y, y > 42 ? [74, 116, 54] : [92, 138, 64]);
    for (const [x, y] of [[2, 44], [4, 41], [1, 43], [5, 40]]) col(ox, x, y, [102, 150, 70]);
    for (const [x, y] of [[2, 39], [4, 38], [2, 37], [4, 36], [3, 35], [3, 34]]) col(ox, x, y, c);
  });
}
/**
 * A hill of rice (8×16, bottom row): one shape for every hill, so a field reads as planted. Green, a tall fan of
 * blades (knee-high against the grass), lit on one side; ripe, the same with its heads bowed over to both sides.
 * Grey, tinted by the season (see Grass).
 */
function drawRice(put: Put) {
  // blades from the foot (x) to the tip (x, height): the middle ones upright, the outer ones leaning out
  const blades = [[3, 0, 7], [3, 1, 9], [3, 3, 10], [4, 4, 10], [4, 6, 9], [4, 7, 7], [3, 2, 8], [4, 5, 8]];
  [16, 24].forEach((ox, v) => {
    for (let x = 2; x <= 5; x++) for (let y = 13; y <= 15; y++) put(ox + x, y + 48, 118, 118, 118); // the dense foot
    for (const [bx, tx, h] of blades) for (let k = 0; k < h; k++) {
      const f = k / (h - 1), x = Math.round(bx + (tx - bx) * f * f), y = 63 - k;
      const s = Math.round(126 + 92 * f + (x < 4 ? 12 : -8));
      put(ox + x, y, s, s, s);
    }
    // ripe: each outer blade's head bows over and hangs a few grains down its outer side
    if (v) for (const [, tx, h] of blades) {
      if (Math.abs(tx - 3.5) < 2) continue;
      const side = tx < 4 ? -1 : 1, top = 63 - h + 1;
      for (let k = 0; k < 3; k++) { const s = 236 - k * 10, x = Math.max(0, Math.min(7, tx + (k ? side : 0))); put(ox + x, top + k, s, s, s); }
    }
  });
}
/**
 * Higanbana (red spider lily, 8×16, bottom row, in its own colours): a bare stem, no leaves, topped by a crimson
 * umbel of curled-back petals and long stamens arching out; two of them a little apart.
 */
function drawSpiderLily(put: Put) {
  const STEM = [84, 128, 58], STEM_LIT = [112, 156, 70], RED = [238, 50, 46], DARK = [184, 30, 36], LIT = [255, 118, 96];
  [32, 40].forEach((ox, v) => {
    const sx = v ? 4 : 3, top = v ? 54 : 52, p = (x: number, y: number, c: number[]) => { if (x >= 0 && x < 8) put(ox + x, y, c[0], c[1], c[2]); };
    for (let y = top + 2; y <= 63; y++) p(sx, y, y < top + 5 ? STEM_LIT : STEM);
    // the umbel: a dark heart, red petals round it curling back, lit on top
    for (const [dx, dy, c] of [[-1, 1, DARK], [0, 1, DARK], [1, 1, DARK], [-2, 0, RED], [-1, 0, RED], [0, 0, LIT], [1, 0, RED], [2, 0, RED],
      [-1, -1, LIT], [0, -1, RED], [1, -1, LIT], [-2, 1, RED], [2, 1, DARK], [-3, 0, DARK], [3, 0, RED], [0, 2, DARK]] as [number, number, number[]][]) p(sx + dx, top + dy, c);
    // the stamens arching up and out past the petals
    for (const [dx, dy] of [[-3, -1], [-3, -2], [3, -1], [3, -2], [-1, -2], [1, -3], [0, -2]]) p(sx + dx, top + dy, dy < -1 && Math.abs(dx) === 3 ? LIT : RED);
  });
}
/** UV rect [u0, v0, u1, v1] of an atlas cell given in pixels. */
export const cell = (x: number, y: number, w: number, h: number): [number, number, number, number] => [x / ATW, 1 - (y + h) / ATH, (x + w) / ATW, 1 - y / ATH];
export const CELLS = {
  tufts: [0, 1, 2, 3].map(v => cell(v * 8, 16, 8, 8)),
  tall: [0, 1, 2, 3, 4, 5].map(v => cell(v * 8, 32, 8, 16)),
  flowers: [0, 1, 2, 3, 4, 5].map(i => cell(32 + i * 8, 16, 8, 8)),
  irises: [cell(64, 32, 8, 16), cell(72, 32, 8, 16)],
  sprout: cell(80, 16, 8, 8),
  reeds: [cell(48, 32, 8, 16), cell(56, 32, 8, 16)],
  // ground cover chosen by growing conditions (see drawGroundCover)
  clover: [cell(0, 24, 8, 8), cell(8, 24, 8, 8)],
  dry: [cell(16, 24, 8, 8), cell(24, 24, 8, 8)],
  moss: [cell(32, 24, 8, 8), cell(40, 24, 8, 8)],
  mushrooms: [cell(48, 24, 8, 8), cell(56, 24, 8, 8)],
  pebbles: [cell(64, 24, 8, 8), cell(72, 24, 8, 8)],
  wildflowers: [80, 88, 96, 104].map(x => cell(x, 24, 8, 8)),
  ferns: [cell(80, 32, 8, 16), cell(88, 32, 8, 16)],
  seedHeads: [cell(96, 32, 8, 16), cell(104, 32, 8, 16)],
  tallFlowers: [cell(112, 32, 8, 16), cell(120, 32, 8, 16)],
  /** Vines hanging from their top edge (drawn top-down, anchored at the cell's top): runs of a strand that stack
   * end to end, and the strand's tips. */
  vines: [96, 104].map(x => cell(x, 0, 8, 16)),
  vineTips: [112, 120].map(x => cell(x, 0, 8, 16)),
  /** A hill of rice: green (summer), and ripe with bowed heads (autumn). */
  rice: cell(16, 48, 8, 16),
  riceRipe: cell(24, 48, 8, 16),
  /** Red spider lilies (higanbana), in their own colours. */
  lilies: [cell(32, 48, 8, 16), cell(40, 48, 8, 16)],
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

// ---------- faceted stone for the floating plateau ----------
// A repeating stone field; height and colour come from the wall mesh, so no horizontal soil bands appear.
function drawPlateau(p: Put) {
  const W = T, H = T;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const broad = tnoise(x, y, 5, 41), small = tnoise(x, y, 12, 43);
    const cellX = Math.floor(x / (5 * S)), cellY = Math.floor(y / (5 * S));
    const facet = hash3(cellX, cellY, 0, 44);
    const edge = x % (5 * S) < S || y % (5 * S) < S;
    const v = Math.round((broad - 0.5) * 35 + (small - 0.5) * 22 + (facet - 0.5) * 26 - (edge ? 6 : 0));
    p(x, y, clamp8(218 + v), clamp8(216 + v), clamp8(200 + v));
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
  // A bridge slab is one stone, with broad mineral variation rather than masonry joints.
  // Coordinate hashes do not consume the shared texture RNG, preserving every existing material.
  slab: pixelCanvas(T, T, (p) => {
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
      const tone = tnoise(x, y, 18, 1702) > 0.6 ? 8 : tnoise(x, y, 18, 1702) < 0.35 ? -7 : 0;
      const grain = hash3(x, y, 0, 1703) > 0.975 ? -15 : 0;
      p(x, y, 235 + tone + grain, 237 + tone + grain, 231 + tone + grain);
    }
  }),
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
  // Repeating, faceted plateau rock. The wall mesh supplies the warm-to-cool depth gradient.
  cliff: pixelCanvas(T, T, (p) => drawPlateau(p)),
};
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
/** `settle`: rides settling land after an edit (fences, stairs, door stones; see toonMat), a separate material. */
type Settle = boolean | 'smooth' | 'bridge';
const settleKey = (settle: Settle) => settle ? `~${settle}` : '';
export const texMat = (name: TexName, color = '#ffffff', settle: Settle = false) =>
  (MATS[name + color + settleKey(settle)] ||= toonMat({ map: TEX[name], color, flat: true, shadowHue: SHADOW_HUE[name] ?? 1, settle }));
export const colMat = (color: string, settle: Settle = false) => (MATS[color + settleKey(settle)] ||= toonMat({ color, flat: true, settle }));
/**
 * A tree part that bends in the wind with its kind (see toonMat's `sway`): bark (`tex`) or a plain colour, one
 * shared material per look and kind. Its meshes must be baked into the tree's own space (bakeSway).
 */
export const swayMat = (color: string, sway: Sway, tex?: TexName) =>
  (MATS[`${tex ?? ''}${color}~sway${sway.bend ?? 1},${sway.from ?? 0.8},${sway.curve ?? 0},${sway.flutter ?? 0}`] ||=
    toonMat({ map: tex ? TEX[tex] : null, color, flat: true, shadowHue: tex ? SHADOW_HUE[tex] ?? 1 : 1, sway }));

/**
 * Bake each mesh's own placement into its geometry, so the vertices are in the tree's space (its base at the
 * origin) and every part bends alike in the wind. The groups between the root and the meshes may scale or turn
 * the tree but must not move it.
 */
export function bakeSway<T extends THREE.Object3D>(root: T): T {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.updateMatrix();
    m.geometry.applyMatrix4(m.matrix);
    m.position.set(0, 0, 0); m.quaternion.identity(); m.scale.set(1, 1, 1);
    m.updateMatrix();
  });
  return root;
}

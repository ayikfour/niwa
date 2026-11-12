import * as THREE from 'three';
import { makeRng, toonMat } from './shared';

// Textures are generated once with a fixed seed so the look is stable between sessions.
const rand = makeRng(7);
type Put = (x: number, y: number, r: number, g: number, b: number, a?: number) => void;

export function pixelCanvas(w: number, h: number, draw: (put: Put) => void) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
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
});
/** UV rect [u0, v0, u1, v1] of an atlas cell given in pixels. */
export const cell = (x: number, y: number, w: number, h: number): [number, number, number, number] => [x / ATW, 1 - (y + h) / ATH, (x + w) / ATW, 1 - y / ATH];
export const CELLS = {
  tufts: [0, 1, 2, 3].map(v => cell(v * 8, 16, 8, 8)),
  tall: [0, 1, 2, 3, 4, 5].map(v => cell(v * 8, 32, 8, 16)),
  flowers: [0, 1, 2, 3, 4, 5].map(i => cell(32 + i * 8, 16, 8, 8)),
  sprout: cell(80, 16, 8, 8),
  reeds: [cell(48, 32, 8, 16), cell(56, 32, 8, 16)],
};

// ---------- soil profile (island rim and terrain steps) ----------
// 32 × 64 px = 2 × 4 world units, tiles horizontally. Top to bottom:
// grass lip → dark humus with roots → warm clay subsoil with pebbles → cool stony soil with embedded rocks.
function drawSoil(p: Put) {
  const W = 32, H = 64, TAU = Math.PI * 2;
  // wavy horizon boundaries (periodic in x so the texture tiles)
  const wave = (x: number, a: number, b: number, ph: number) => a * Math.sin(TAU * x / W + ph) + b * Math.sin(TAU * 3 * x / W + ph * 2.1);
  const humusEnd = (x: number) => 15 + wave(x, 1.6, 0.8, 0.4);
  const clayEnd = (x: number) => 35 + wave(x, 2.2, 1.0, 2.0);
  const drip = Array.from({ length: W }, () => 2 + Math.floor(rand() * 3) + (rand() < 0.2 ? 2 : 0));

  const base = new Array<number[]>(W * H);
  const set = (x: number, y: number, c: number[]) => { if (y >= 0 && y < H) base[y * W + (((x % W) + W) % W)] = c; };
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
  const HUMUS = [74, 52, 36], CLAY = [128, 90, 58], DEEP = [96, 78, 64];

  for (let x = 0; x < W; x++) for (let y = 0; y < H; y++) {
    const r = rand();
    let c: number[];
    if (y < drip[x]) c = y === 0 ? [104, 150, 66] : y === drip[x] - 1 ? [58, 92, 44] : [80, 122, 54];
    else if (y < humusEnd(x)) {
      c = mix(HUMUS, [86, 62, 42], (y - drip[x]) / 14);
      if (r < 0.07) c = [52, 36, 26]; else if (r < 0.1) c = [104, 78, 54];
    } else if (y < clayEnd(x)) {
      const t = (y - humusEnd(x)) / 20;
      c = mix(CLAY, [116, 84, 58], t);
      // faint horizontal layering in the clay
      if (Math.abs(((y + wave(x, 0.8, 0.4, 1.3)) % 6) - 0) < 0.6) c = c.map(v => v - 8);
      if (r < 0.06) c = c.map(v => v + 14); else if (r < 0.11) c = c.map(v => v - 14);
    } else {
      const t = (y - clayEnd(x)) / (H - 35);
      c = mix(DEEP, [74, 62, 54], t);
      if (r < 0.08) c = c.map(v => v - 12); else if (r < 0.12) c = c.map(v => v + 10);
    }
    set(x, y, c);
  }

  // roots: thin wandering strands hanging down from the grass into the humus and clay
  for (let k = 0; k < 9; k++) {
    let x = Math.floor(rand() * W), y = 3 + Math.floor(rand() * 3);
    const len = 6 + Math.floor(rand() * 16), col = rand() < 0.5 ? [140, 108, 72] : [58, 40, 28];
    for (let i = 0; i < len; i++) {
      set(x, y, col);
      y++; if (rand() < 0.35) x += rand() < 0.5 ? -1 : 1;
      if (i > 4 && rand() < 0.15) set(x + (rand() < 0.5 ? -1 : 1), y, col); // a little fork
    }
  }

  // rounded stones: highlight on top-left, shadow on bottom-right, wrapping across the seam
  const stone = (cx: number, cy: number, rx: number, ry: number, tone: number) => {
    for (let y = Math.floor(cy - ry) - 1; y <= cy + ry + 1; y++) for (let dx = -Math.ceil(rx) - 1; dx <= rx + 1; dx++) {
      const nx = dx / rx, ny = (y - cy) / ry, d = nx * nx + ny * ny;
      if (d > 1) continue;
      const light = -nx * 0.5 - ny * 0.8;
      let s = tone + (light > 0.45 ? 26 : light < -0.35 ? -26 : 0) + (rand() < 0.1 ? -8 : 0);
      if (d > 0.72 && light < 0) s -= 18; // dark rim reads as the stone's outline
      set(Math.round(cx + dx), y, [s, s + 2, s + 4]);
    }
  };
  for (let k = 0; k < 10; k++) stone(rand() * W, 20 + rand() * 13, 1 + rand() * 0.8, 0.8 + rand() * 0.5, 128 + rand() * 18);   // pebbles in the clay
  for (let k = 0; k < 9; k++) stone(rand() * W, 40 + rand() * 22, 2 + rand() * 2.5, 1.5 + rand() * 1.6, 104 + rand() * 20); // rocks in the deep soil

  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = base[y * W + x];
    p(x, y, Math.round(c[0]), Math.round(c[1]), Math.round(c[2]));
  }
}

// ---------- surface textures ----------
export const TEX = {
  plaster: pixelCanvas(32, 32, (p) => { for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const k = rand() < 0.06 ? -14 : 0; p(x, y, jitter(196 + k, 4), jitter(204 + k, 4), jitter(176 + k, 4)); } }),
  planks: pixelCanvas(32, 32, (p) => {
    for (let x = 0; x < 32; x++) {
      const plank = Math.floor(x / 4), sh = ((plank * 37) % 5) * 6 - 12;
      for (let y = 0; y < 32; y++) {
        let r = 146 + sh, g = 98 + sh * 0.7, b = 60 + sh * 0.5;
        if (x % 4 === 3) { r = 88; g = 56; b = 36; } else if ((y + plank * 11) % 16 === 0) { r -= 30; g -= 22; b -= 14; } else if (rand() < 0.05) { r -= 18; g -= 12; b -= 8; }
        p(x, y, r, g, b);
      }
    }
  }),
  // light, near-neutral boards that take a paint colour well (barn)
  boards: pixelCanvas(32, 32, (p) => {
    for (let x = 0; x < 32; x++) {
      const plank = Math.floor(x / 4), sh = ((plank * 37) % 5) * 5 - 10;
      for (let y = 0; y < 32; y++) {
        let v = 214 + sh;
        if (x % 4 === 3) v = 132; else if ((y + plank * 11) % 16 === 0) v -= 34; else if (rand() < 0.05) v -= 18;
        p(x, y, v, v * 0.97, v * 0.93);
      }
    }
  }),
  roof: pixelCanvas(32, 32, (p) => {
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const row = Math.floor(y / 4), ry = y % 4, tx = (x + (row % 2) * 2) % 4, tile = Math.floor((x + (row % 2) * 2) / 4) + row * 9;
      const sh = ((tile * 53) % 7) * 5 - 15;
      let c = ry === 0 ? [204, 116, 74] : ry === 3 ? [118, 58, 40] : [176, 92, 58];
      if (tx === 3 && ry !== 3) c = [140, 70, 46];
      if (((tile * 17) % 23) === 0 && ry === 1) c = [150, 120, 70];
      p(x, y, c[0] + sh, c[1] + sh * 0.6, c[2] + sh * 0.4);
    }
  }),
  shingle: pixelCanvas(32, 32, (p) => {
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const row = Math.floor(y / 4), ry = y % 4, tx = (x + (row % 2) * 3) % 6, tile = Math.floor((x + (row % 2) * 3) / 6) + row * 7;
      const sh = ((tile * 31) % 5) * 6 - 12;
      let c = ry === 0 ? [214, 146, 84] : ry === 3 ? [130, 80, 44] : [186, 122, 66];
      if (tx === 5 && ry !== 3) c = [146, 92, 52];
      p(x, y, c[0] + sh, c[1] + sh * 0.7, c[2] + sh * 0.4);
    }
  }),
  stone: pixelCanvas(32, 32, (p) => {
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const row = Math.floor(y / 5), ox = (row % 2) * 3, sx = (x + ox) % 6, sy = y % 5, st = Math.floor((x + ox) / 6) + row * 11;
      const sh = ((st * 29) % 6) * 6 - 15, mortar = sx === 5 || sy === 4;
      const c = mortar ? [92, 96, 98] : sy === 0 ? [176, 178, 172] : [146, 150, 146];
      p(x, y, c[0] + (mortar ? 0 : sh), c[1] + (mortar ? 0 : sh), c[2] + (mortar ? 0 : sh));
    }
  }),
  dirt: pixelCanvas(32, 32, (p) => { for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) { const r = rand(); const c = r < 0.08 ? [84, 58, 40] : r < 0.16 ? [140, 104, 72] : [112, 80, 54]; p(x, y, c[0], c[1], c[2]); } }),
  bark: pixelCanvas(32, 32, (p) => { for (let x = 0; x < 32; x++) { const s = ((x * 13) % 5) * 8 - 16; for (let y = 0; y < 32; y++) { const d = rand() < 0.08 ? -22 : 0; p(x, y, 110 + s + d, 76 + s * 0.7 + d, 52 + s * 0.5 + d); } } }),
  // island cliff: grass lip → soil with pebbles & roots → layered rock. 32 × 64 px = 2 × 4 units.
  cliff: pixelCanvas(32, 64, (p) => drawSoil(p)),
};
TEX.cliff.wrapT = THREE.ClampToEdgeWrapping;
export type TexName = keyof typeof TEX;

/** Box whose UVs tile the texture at 2 world units per repeat (= 32 px textures at 16 PPU). */
export function boxGeo(w: number, h: number, d: number) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * dims[f][0] / 2, uv.getY(i) * dims[f][1] / 2); }
  return g;
}

const MATS: Record<string, THREE.Material> = {};
export const texMat = (name: TexName, color = '#ffffff') => (MATS[name + color] ||= toonMat({ map: TEX[name], color, flat: true }));
export const colMat = (color: string) => (MATS[color] ||= toonMat({ color, flat: true }));

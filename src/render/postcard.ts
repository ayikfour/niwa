/**
 * Postcards: a shot of the island at a size made for posting, drawn at the island's own art density (as in play) and
 * scaled up a whole number of times, so every art pixel lands on the platform's size as a crisp block (no
 * resampling). How close the shot is, is how big those blocks are: 1× to 4×, in the island's own zoom steps.
 */
export interface Format {
  /** The ratio, as it's written. */
  label: string;
  /** Where it's for. */
  use: string;
  /** The exported size in pixels. */
  out: readonly [number, number];
}

/** Each shape lying down and standing up (a square is the same either way). */
const SQUARE: Format = { label: '1:1', use: 'Square post', out: [1080, 1080] };
export const FORMATS: readonly (readonly [wide: Format, tall: Format])[] = [
  [{ label: '16:9', use: 'Landscape, for X', out: [1920, 1080] }, { label: '9:16', use: 'Reels and Stories', out: [1080, 1920] }],
  [{ label: '5:4', use: 'Landscape post', out: [1350, 1080] }, { label: '4:5', use: 'Instagram portrait', out: [1080, 1350] }],
  [{ label: '5:3', use: 'Wide post', out: [1800, 1080] }, { label: '3:5', use: 'Tall post', out: [1080, 1800] }],
  [SQUARE, SQUARE],
];
/** A shot's zoom: export pixels per art pixel, in the island's own steps (its zoom is screen pixels per art pixel). */
export const SHOT_ZOOMS = [1, 2, 3, 4] as const;
export const clampShotZoom = (z: unknown) => (typeof z === 'number' && Number.isFinite(z) ? Math.max(1, Math.min(4, Math.round(z))) : 2);

/**
 * How big the file is: as made for posting (1080 on the short side), or twice that each way, 4K. A bigger file is the
 * same picture (the same art pixels, framed the same) with every block twice as wide: crisp on a 4K screen, as a
 * wallpaper, and through a platform's shrinking and recompression.
 */
export const SIZES = [{ label: '1080p', k: 1 }, { label: '4K', k: 2 }] as const;
/** A format at a size (`k` times as wide and tall). */
export const sized = (f: Format, k: number): Format => (k === 1 ? f : { ...f, out: [f.out[0] * k, f.out[1] * k] });

/**
 * A shot in art pixels, how many times it's scaled up as the camera frames it (its zoom: `lens`, which the lens'
 * effects are set by, so a bigger file is the same picture), and in the file (`print`: the zoom times the size).
 */
export interface Shot { w: number; h: number; lens: number; print: number }
/**
 * The shot for a format (as made for posting) at a zoom and a size: enough art pixels to cover it (a size that
 * doesn't divide evenly, 1350 at 4×, takes one more art pixel, and the print trims the spare pixels evenly off both sides).
 */
export const shotOf = (f: Format, zoom: number, k = 1): Shot => ({ w: Math.ceil(f.out[0] / zoom), h: Math.ceil(f.out[1] / zoom), lens: zoom, print: zoom * k });

/** A small seeded random (each press of the seal differs, but one press is one look). */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; };
}

const SEAL_FONT = '800 29px "Shippori Mincho", "Hiragino Mincho ProN", "Yu Mincho", serif';

/**
 * The Niwa mark: the carved hanko the island presses on every placement, with 庭 (niwa, garden) cut out in relief.
 * Drawn on a canvas `px` pixels square, in the seal's own 60-unit design: a vermilion block, a thin carved border,
 * the kanji; ink that thins toward one side and skips in small speckles, and an edge that isn't quite straight.
 */
export function drawSeal(px: number, seed: number) {
  const c = document.createElement('canvas');
  c.width = c.height = px;
  const g = c.getContext('2d')!, r = rng(seed), k = px / 60;
  g.scale(k, k);
  // the block, its corners nudged a little off true
  const j = () => (r() - 0.5) * 0.9;
  g.beginPath();
  g.moveTo(9 + j(), 4 + j()); g.lineTo(51 + j(), 4 + j()); g.quadraticCurveTo(56, 4, 56 + j(), 9 + j());
  g.lineTo(56 + j(), 51 + j()); g.quadraticCurveTo(56, 56, 51 + j(), 56 + j());
  g.lineTo(9 + j(), 56 + j()); g.quadraticCurveTo(4, 56, 4 + j(), 51 + j());
  g.lineTo(4 + j(), 9 + j()); g.quadraticCurveTo(4, 4, 9 + j(), 4 + j()); g.closePath();
  const a = r() * Math.PI * 2, ca = Math.cos(a) * 30, sa = Math.sin(a) * 30;
  const ink = g.createLinearGradient(30 - ca, 30 - sa, 30 + ca, 30 + sa);
  ink.addColorStop(0, 'rgba(196, 63, 40, .98)'); ink.addColorStop(1, 'rgba(184, 54, 31, .86)');
  g.fillStyle = ink; g.fill();
  // carved away: the border line and the kanji
  g.globalCompositeOperation = 'destination-out';
  g.lineWidth = 1.6; g.strokeStyle = '#000';
  g.beginPath(); g.roundRect(9, 9, 42, 42, 3); g.stroke();
  g.font = SEAL_FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#000';
  g.fillText('庭', 30, 40.5);
  // where the ink skipped: fine speckles, more of them on the thin side
  for (let i = 0; i < 170; i++) {
    const x = 4 + r() * 52, y = 4 + r() * 52, thin = ((x - 30) * Math.cos(a) + (y - 30) * Math.sin(a)) / 30; // -1 … 1
    if (r() > 0.45 + thin * 0.35) continue;
    g.globalAlpha = 0.5 + r() * 0.5;
    g.beginPath(); g.arc(x, y, 0.2 + r() * r() * 0.75, 0, Math.PI * 2); g.fill();
  }
  return c;
}

/** The kanji in the seal's face has loaded (the page only fetches the glyphs it uses). */
export const sealReady = () => document.fonts.load(SEAL_FONT, '庭').catch(() => []);

/**
 * A printer for one format: it takes the art image as the GPU reads it (rows bottom-up, RGBA) and draws it scaled
 * up pixel for pixel onto a full-size canvas, with the seal pressed in its corner. The canvas is reused for every
 * print (a video's frames each go through it); one printer presses one seal, so a video's seal holds still.
 */
export async function createPrinter(format: Format, shot: Shot, seed = Math.floor(Math.random() * 1e9)) {
  const { w, h, print: k } = shot, [W, H] = format.out;
  const ox = -Math.floor((w * k - W) / 2), oy = -Math.floor((h * k - H) / 2); // (the spare export pixels, trimmed evenly)
  const small = document.createElement('canvas');
  small.width = w; small.height = h;
  const sg = small.getContext('2d')!, img = new ImageData(w, h), row = w * 4;
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d')!;
  // the seal sits where a postage stamp does: the top-right corner, upright, as far from the top as from the side
  await sealReady();
  const short = Math.min(W, H), size = Math.round(short * 0.075), margin = Math.round(short * 0.042);
  const r = rng(seed ^ 0x5ea1), seal = drawSeal(size, seed), tilt = (r() - 0.5) * 0.05;
  const cx = W - margin - size / 2, cy = margin + size / 2;
  return {
    canvas,
    print(px: Uint8Array) {
      for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * row, (h - y) * row), y * row);
      for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; // a postcard has no see-through sky
      sg.putImageData(img, 0, 0);
      g.imageSmoothingEnabled = false;
      g.drawImage(small, ox, oy, w * k, h * k);
      g.save();
      g.translate(cx, cy); g.rotate(tilt); g.globalAlpha = 0.95;
      g.drawImage(seal, -size / 2, -size / 2);
      g.restore();
      return canvas;
    },
  };
}

/** Develop a shot into a PNG (see createPrinter). */
export async function develop(px: Uint8Array, shot: Shot, format: Format, seed?: number): Promise<Blob> {
  const canvas = (await createPrinter(format, shot, seed)).print(px);
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('Could not develop the postcard'))), 'image/png'));
}

/** A name for the file: niwa-2026-12-02-143005-16x9.png (or .mp4) */
export function postcardName(format: Format, ext = 'png', d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0');
  return `niwa-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${format.label.replace(':', 'x')}.${ext}`;
}

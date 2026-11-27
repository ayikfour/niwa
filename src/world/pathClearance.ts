import { PPU } from '../render/shared';
import { TUNE } from '../tune';
import { buildPathNet, SEG } from './pathNet';
import { HALF, N, type World } from './world';

/** The walkable ribbon, including bends and plazas, shared by stone validation and rendering.
 * Loose edge pixels may fray beyond it; the small margin keeps masonry clear of the walking band.
 */
export function pathClearance(W: World) {
  const net = buildPathNet(W), G = net.seg;
  if (!net.count) return () => false;
  return (x: number, z: number, radius: number) => {
    const [tx, tz] = W.tileAt(x, z);
    if (!W.hasLand(tx, tz) || W.isWater(tx, tz)) return false;
    const px = (x + HALF) * PPU, pz = (z + HALF) * PPU, level = W.level(tx, tz);
    const extra = (radius + 0.04) * PPU;
    const reach = Math.ceil(radius), seen = new Set<number>();
    for (let j = Math.max(0, tz - reach); j <= Math.min(N - 1, tz + reach); j++)
      for (let i = Math.max(0, tx - reach); i <= Math.min(N - 1, tx + reach); i++) {
        const tile = j * N + i;
        for (const k of net.bins[tile]) {
          if (seen.has(k)) continue;
          seen.add(k);
          const o = k * SEG;
          if (level < G[o + 12] || level > G[o + 13]) continue;
          const dx = G[o + 2] - G[o], dz = G[o + 3] - G[o + 1], l = dx * dx + dz * dz;
          const t = l ? Math.max(0, Math.min(1, ((px - G[o]) * dx + (pz - G[o + 1]) * dz) / l)) : 0;
          const stone = G[o + 6] + (G[o + 7] - G[o + 6]) * t;
          const width = TUNE.paths.width * (1 - stone) + Math.max(0.4, TUNE.paths.width) * stone;
          const band = (width * 1.12 + TUNE.paths.widthVariation * (1 - stone)) * PPU + extra;
          if (Math.hypot(px - G[o] - dx * t, pz - G[o + 1] - dz * t) <= band) return true;
        }
        if (W.level(i, j) !== level) continue;
        const boxes = net.boxes[tile];
        for (let k = 0; k < boxes.length; k += 5)
          if (Math.hypot(Math.max(boxes[k] - px, 0, px - boxes[k + 2]), Math.max(boxes[k + 1] - pz, 0, pz - boxes[k + 3])) <= extra) return true;
      }
    return false;
  };
}

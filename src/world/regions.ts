import { N } from './world';

export type TileRect = readonly [number, number, number, number];

export function markTiles(mask: Uint8Array, [x0, z0, x1, z1]: TileRect, margin = 0) {
  const left = Math.max(0, x0 - margin), right = Math.min(N - 1, x1 + margin);
  for (let z = Math.max(0, z0 - margin); z <= Math.min(N - 1, z1 + margin); z++) {
    mask.fill(1, z * N + left, z * N + right + 1);
  }
}

/** Pack marked tiles into rectangles without including the space between distant edits. */
export function tileRegions(mask: Uint8Array): TileRect[] {
  const result: [number, number, number, number][] = [];
  let previous = new Map<number, [number, number, number, number]>();
  for (let z = 0; z < N; z++) {
    const current = new Map<number, [number, number, number, number]>();
    for (let x = 0; x < N;) {
      if (!mask[z * N + x]) { x++; continue; }
      const start = x;
      while (x < N && mask[z * N + x]) x++;
      const key = start * N + x - 1;
      const rect = previous.get(key);
      if (rect) { rect[3] = z; current.set(key, rect); }
      else {
        const region: [number, number, number, number] = [start, z, x - 1, z];
        result.push(region);
        current.set(key, region);
      }
    }
    previous = current;
  }
  return result;
}

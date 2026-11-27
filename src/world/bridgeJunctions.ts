import { bridgeJunctions, bridgeKind, deckCode, linkBit, offsetTile, parallelDeck, type BridgeTile, type DeckProfile } from './bridges';
import { DIRS, HALF, type World } from './world';

export interface JunctionPlatform {
  tiles: DeckProfile[]; ids: Set<number>; x: number; z: number; width: number; depth: number; height: number; rectangular: boolean;
  ports: { deck: DeckProfile; direction: number }[];
}

/** One foundation decision for a whole connected, level junction, independent of its tile count. */
export function junctionPlatforms(W: World, profiles: ReadonlyMap<number, DeckProfile>) {
  const nodes = bridgeJunctions(W), seen = new Set<number>(), out: JunctionPlatform[] = [];
  for (const id of nodes) {
    if (seen.has(id)) continue;
    const first = profiles.get(id)!, tiles: DeckProfile[] = [], ids = new Set<number>(), queue = [id];
    seen.add(id);
    for (const current of queue) {
      const deck = profiles.get(current)!; tiles.push(deck); ids.add(current);
      DIRS.forEach((_, d) => {
        const tile = offsetTile(deck.tile, d), i = W.idx(...tile), other = profiles.get(i);
        if (!nodes.has(i) || seen.has(i) || !other || bridgeKind(W, ...tile) !== bridgeKind(W, ...first.tile) || Math.abs(other.center - first.center) > 0.035) return;
        if (!(deckCode(W, ...deck.tile) & linkBit(d)) && !parallelDeck(W, deck.tile, d)) return;
        seen.add(i); queue.push(i);
      });
    }
    const xs = tiles.map(p => p.tile[0]), zs = tiles.map(p => p.tile[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const ports = tiles.flatMap(deck => DIRS.flatMap((_, direction) => {
      const next: BridgeTile = offsetTile(deck.tile, direction);
      return deckCode(W, ...deck.tile) & linkBit(direction) && !ids.has(W.idx(...next)) ? [{ deck, direction }] : [];
    }));
    out.push({ tiles, ids, ports, x: (x0 + x1) / 2 - HALF + 0.5, z: (z0 + z1) / 2 - HALF + 0.5,
      width: x1 - x0 + 0.88, depth: z1 - z0 + 0.88, height: first.center, rectangular: tiles.length === (x1 - x0 + 1) * (z1 - z0 + 1) });
  }
  return out;
}


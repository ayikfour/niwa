import { createDialKit } from 'dialkit/vanilla';
import { PPU } from '../render/shared';
import { TUNE, type Tune } from '../tune';
import { DEFAULT_GRASS, type GrassParams } from '../world/grass';

/**
 * The Nature, World and Buildings tuning panels. They share the look panel's root (the T key shows them all)
 * and write straight into TUNE; `onChange` hears which groups moved so main.ts can rebuild just those.
 */
export type TuneGroup = keyof Tune | 'grass';

const T = TUNE, G = DEFAULT_GRASS;
const col = (v: string) => ({ type: 'color' as const, default: v });

const NATURE = {
  wind: {
    strength: [T.wind.strength, 0, 3, 0.05], gusts: [T.wind.gusts, 0, 2, 0.05],
    treeSway: [T.wind.treeSway, 0, 3, 0.05], grassSway: [T.wind.grassSway, 0, 3, 0.05],
  },
  trees: {
    _collapsed: true,
    scale: [T.trees.scale, 0.8, 2, 0.05], trunk: [T.trees.trunk, 0.6, 2, 0.05], crown: [T.trees.crown, 0.6, 1.5, 0.05],
    puffs: [T.trees.puffs, 0.5, 2, 0.1], lumps: [T.trees.lumps, 0, 0.25, 0.01],
  },
  grass: { _collapsed: true, perTile: [G.perTile, 0, 40, 1], tallShare: [G.tallShare, 0, 1, 0.01], bladeTone: [G.bladeTone, 0.4, 1.3, 0.01] },
};
// wander + softness stay within about a tile: local refreshes only look that far around an edit
const WORLD = {
  terrain: {
    edgeWander: [T.terrain.edgeWander, 0, 0.55, 0.01], edgeSoftness: [T.terrain.edgeSoftness, 0.1, 0.45, 0.01],
    faceSlope: [T.terrain.faceSlope, 0.05, 0.5, 0.01], faceRoughness: [T.terrain.faceRoughness, 0, 0.25, 0.01],
  },
  islandEdge: {
    _collapsed: true,
    outlineWander: [T.islandEdge.outlineWander, 0, 0.48, 0.01], outlineDetail: [T.islandEdge.outlineDetail, 0, 0.12, 0.01],
    shoulderWidth: [T.islandEdge.shoulderWidth, 0, 0.6, 0.01], shoulderDrop: [T.islandEdge.shoulderDrop, 0, 0.25, 0.005],
    exposedWidth: [T.islandEdge.exposedWidth, 0, 0.85, 0.01], exposedAmount: [T.islandEdge.exposedAmount, 0, 1, 0.01],
    patchThreshold: [T.islandEdge.patchThreshold, 0.25, 0.7, 0.01], faceInset: [T.islandEdge.faceInset, 0.1, 1.25, 0.01],
  },
  debris: {
    _collapsed: true,
    density: [T.debris.density, 0, 0.1, 0.001], length: [T.debris.length, 1.4, 5, 0.05],
    lengthVariation: [T.debris.lengthVariation, 0, 0.7, 0.01],
    depth: [T.debris.depth, 0.8, 2.5, 0.05], height: [T.debris.height, 1, 6, 0.05],
    gap: [T.debris.gap, 0.3, 2, 0.05], drop: [T.debris.drop, 0, 1.5, 0.05],
    gapVariation: [T.debris.gapVariation, 0, 0.8, 0.01], dropVariation: [T.debris.dropVariation, 0, 0.85, 0.01],
    baseTaper: [T.debris.baseTaper, 0.3, 1, 0.01], irregularity: [T.debris.irregularity, 0, 0.22, 0.01],
  },
  water: {
    _collapsed: true,
    shoreWander: [T.water.shoreWander, 0, 0.55, 0.01], shoreSoftness: [T.water.shoreSoftness, 0.1, 0.45, 0.01],
    sand: col(T.water.sand), bed: col(T.water.bed),
  },
  paths: {
    _collapsed: true,
    width: [T.paths.width, 0.2, 0.48, 0.01], widthVariation: [T.paths.widthVariation, 0, 0.15, 0.01], edgeRoughness: [T.paths.edgeRoughness, 0, 5, 0.1],
    dirtDark: col(T.paths.dirtDark), dirtMid: col(T.paths.dirtMid), dirtLight: col(T.paths.dirtLight),
    pebbles: [T.paths.pebbles, 0, 3, 0.1], grassClumps: [T.paths.grassClumps, 0, 2, 0.1],
  },
  rendering: { _collapsed: true, pixelsPerTile: { type: 'select' as const, options: ['16', '32'], default: String(PPU) } },
};
const BUILDINGS = {
  buildings: { roofPitch: [T.buildings.roofPitch, 0.6, 1.6, 0.05], windowGlow: col(T.buildings.windowGlow), smoke: [T.buildings.smoke, 0, 1, 0.05] },
};

type Values = Record<string, Record<string, unknown>>;

export function createWorldPanels(onChange: (groups: Set<TuneGroup>, grass: GrassParams) => void) {
  const grass: GrassParams = { ...DEFAULT_GRASS };
  /** Copy a panel's folders into TUNE (and the grass params), noting which groups changed. */
  const apply = (v: Values, changed: Set<TuneGroup>, first: boolean) => {
    for (const [group, body] of Object.entries(v)) {
      if (group === 'rendering') {
        const ppu = Number(body.pixelsPerTile);
        // the art density is fixed at load: switch it by reloading with ?ppu (only when picked, so a ?ppu link still wins)
        if (!first && ppu && ppu !== PPU) { const u = new URL(location.href); u.searchParams.set('ppu', String(ppu)); location.replace(u); }
        continue;
      }
      const target = (group === 'grass' ? grass : (TUNE as Record<string, Record<string, unknown>>)[group]) as Record<string, unknown>;
      if (!target) continue;
      for (const [k, x] of Object.entries(body)) if (k in target && target[k] !== x) { target[k] = x; changed.add(group as TuneGroup); }
    }
  };
  const mount = (name: string, id: string, config: object) => {
    const kit = createDialKit(name, config as never, { id, persist: true, defaultCollapsed: true } as never);
    let first = true;
    kit.subscribe((v) => {
      const changed = new Set<TuneGroup>();
      apply(v as Values, changed, first);
      // the first call (saved values on load) always reports, so main applies them once
      if (changed.size || first) onChange(first ? new Set([...changed, 'grass']) : changed, grass);
      first = false;
    });
    return kit;
  };
  return { nature: mount('Nature', 'niwa-nature-1', NATURE), world: mount('World', 'niwa-world-1', WORLD), buildings: mount('Buildings', 'niwa-buildings-1', BUILDINGS) };
}

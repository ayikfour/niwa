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
    heightTint: [T.terrain.heightTint, 0, 0.1, 0.005], footShadow: [T.terrain.footShadow, 0, 0.5, 0.01], strata: [T.terrain.strata, 0, 1.5, 0.05],
  },
  islandEdge: {
    _collapsed: true,
    outlineWander: [T.islandEdge.outlineWander, 0, 0.12, 0.01], outlineDetail: [T.islandEdge.outlineDetail, 0, 0.02, 0.005],
    cornerRound: [T.islandEdge.cornerRound, 0, 0.18, 0.01], outlineMeander: [T.islandEdge.outlineMeander, 0, 0.3, 0.01],
    shoulderWidth: [T.islandEdge.shoulderWidth, 0, 0.95, 0.01], shoulderDrop: [T.islandEdge.shoulderDrop, 0, 0.45, 0.005],
    lipRelief: [T.islandEdge.lipRelief, 0, 0.35, 0.005],
    exposedWidth: [T.islandEdge.exposedWidth, 0, 0.85, 0.01], exposedAmount: [T.islandEdge.exposedAmount, 0, 1, 0.01],
    patchThreshold: [T.islandEdge.patchThreshold, 0.25, 0.7, 0.01], faceInset: [T.islandEdge.faceInset, 0.1, 1.25, 0.01], rocks: [T.islandEdge.rocks, 0, 1.5, 0.05], vines: [T.islandEdge.vines, 0, 1.5, 0.05],
  },
  water: {
    _collapsed: true,
    shoreWander: [T.water.shoreWander, 0, 0.55, 0.01], shoreSoftness: [T.water.shoreSoftness, 0.1, 0.45, 0.01],
    sand: col(T.water.sand), bed: col(T.water.bed), pebbles: [T.water.pebbles, 0, 2, 0.05],
  },
  paths: {
    _collapsed: true,
    width: [T.paths.width, 0.2, 0.48, 0.01], widthVariation: [T.paths.widthVariation, 0, 0.15, 0.01], edgeRoughness: [T.paths.edgeRoughness, 0, 5, 0.1],
    dirtDark: col(T.paths.dirtDark), dirtMid: col(T.paths.dirtMid), dirtLight: col(T.paths.dirtLight),
    pebbles: [T.paths.pebbles, 0, 3, 0.1], grassClumps: [T.paths.grassClumps, 0, 2, 0.1],
  },
  ecology: { _collapsed: true, tint: [T.ecology.tint, 0, 2, 0.05], variety: [T.ecology.variety, 0, 2, 0.05] },
  bridges: { _collapsed: true, maxSpan: [T.bridges.maxSpan, 1.5, 6, 0.25], arch: [T.bridges.arch, 0, 2, 0.05] },
  rendering: { _collapsed: true, pixelsPerTile: { type: 'select' as const, options: ['16', '32'], default: String(PPU) } },
};
const BUILDINGS = {
  buildings: { roofPitch: [T.buildings.roofPitch, 0.6, 1.6, 0.05], houseScale: [T.buildings.houseScale, 0.5, 1, 0.02], windowGlow: col(T.buildings.windowGlow), smoke: [T.buildings.smoke, 0, 1, 0.05] },
};

const X = T.fx;
/** Edit effects: every folder writes into TUNE.fx (read as each effect starts, so no rebuild). */
const EFFECTS = {
  replay: {
    place: { type: 'action' as const, label: 'Replay place (selected, else nearest)' },
    remove: { type: 'action' as const, label: 'Replay remove' },
  },
  feel: {
    speed: [X.speed, 0.25, 3, 0.05], slowMotion: [X.slowMotion, 0.05, 1, 0.05],
    damping: [X.damping, 0.4, 0.99, 0.01], undoTime: [X.undoTime, 0.2, 1, 0.05],
    reducedMotion: X.reducedMotion, fadeTime: [X.fadeTime, 0.05, 1, 0.01],
  },
  building: {
    buildingIn: [X.buildingIn, 0.1, 0.8, 0.01], buildingDrop: [X.buildingDrop, 0, 1.5, 0.05], buildingSquash: [X.buildingSquash, 0, 0.12, 0.005],
    buildingOut: [X.buildingOut, 0.1, 1.5, 0.01],
  },
  plants: {
    treeIn: [X.treeIn, 0.1, 1, 0.01], treeOut: [X.treeOut, 0.1, 1.5, 0.01],
    plantIn: [X.plantIn, 0.05, 0.6, 0.01], plantStagger: [X.plantStagger, 0, 0.3, 0.01],
  },
  small: { smallIn: [X.smallIn, 0.05, 0.6, 0.01], smallDrop: [X.smallDrop, 0, 1, 0.05], smallOut: [X.smallOut, 0.05, 1, 0.01] },
  moveTurn: { move: [X.move, 0.05, 0.6, 0.01], moveLift: [X.moveLift, 0, 0.6, 0.01], turn: [X.turn, 0.05, 0.6, 0.01] },
  land: { landSettle: [X.landSettle, 0.05, 1, 0.01], landRise: [X.landRise, 0, 3, 0.05], landOut: [X.landOut, 0.1, 1.5, 0.05], landCrumble: [X.landCrumble, 0, 3, 0.1], landDust: [X.landDust, 0, 3, 0.1] },
  dissolve: { dissolveBand: [X.dissolveBand, 0.05, 1.5, 0.05], motes: [X.motes, 0, 3, 0.1] },
  dust: { dust: [X.dust, 0, 3, 0.1], dustSize: [X.dustSize, 0.3, 3, 0.05], dustLife: [X.dustLife, 0.3, 3, 0.05] },
};

type Values = Record<string, Record<string, unknown>>;

/** Bring the old default island rim forward without discarding a player's other World panel edits. */
function migrateIslandEdge() {
  try {
    const key = 'dialkit:niwa-world-1', done = 'niwa-island-edge-v2';
    if (localStorage.getItem(done)) return;
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const state = JSON.parse(raw) as Record<string, unknown>;
    const defaults: Record<string, [number, number]> = {
      'islandEdge.outlineWander': [0.36, T.islandEdge.outlineWander],
      'islandEdge.outlineDetail': [0.08, T.islandEdge.outlineDetail],
      'islandEdge.cornerRound': [0.16, T.islandEdge.cornerRound],
      'islandEdge.shoulderWidth': [0.38, T.islandEdge.shoulderWidth],
      'islandEdge.shoulderDrop': [0.085, T.islandEdge.shoulderDrop],
      'islandEdge.exposedWidth': [0.54, T.islandEdge.exposedWidth],
      'islandEdge.exposedAmount': [0.7, T.islandEdge.exposedAmount],
    };
    for (const slot of ['values', 'baseValues']) {
      const values = state[slot];
      if (!values || typeof values !== 'object') continue;
      const v = values as Record<string, unknown>;
      for (const [path, [oldValue, newValue]] of Object.entries(defaults)) {
        if (typeof v[path] === 'number' && Math.abs(v[path] - oldValue) < 1e-3) v[path] = newValue;
      }
      for (const [path, max] of [['islandEdge.outlineWander', 0.12], ['islandEdge.outlineDetail', 0.02], ['islandEdge.cornerRound', 0.18]] as const) {
        if (typeof v[path] === 'number') v[path] = Math.min(max, v[path]);
      }
    }
    localStorage.setItem(key, JSON.stringify(state));
    localStorage.setItem(done, '1');
  } catch { /* Storage may be unavailable; the current session still uses the code defaults. */ }
}

export function createWorldPanels(onChange: (groups: Set<TuneGroup>, grass: GrassParams) => void, onFx?: (action: string) => void) {
  migrateIslandEdge();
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
      const fx = group in EFFECTS && group !== 'replay';
      const target = (group === 'grass' ? grass : fx ? TUNE.fx : (TUNE as Record<string, Record<string, unknown>>)[group]) as Record<string, unknown>;
      if (!target) continue;
      for (const [k, x] of Object.entries(body)) if (k in target && target[k] !== x) { target[k] = x; changed.add(fx ? 'fx' : group as TuneGroup); }
    }
  };
  const mount = (name: string, id: string, config: object, onAction?: (action: string) => void) => {
    const kit = createDialKit(name, config as never, { id, persist: true, defaultCollapsed: true, onAction } as never);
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
  return { nature: mount('Nature', 'niwa-nature-1', NATURE), world: mount('World', 'niwa-world-1', WORLD), buildings: mount('Buildings', 'niwa-buildings-1', BUILDINGS),
    effects: mount('Effects', 'niwa-effects-3', EFFECTS, onFx) };
}

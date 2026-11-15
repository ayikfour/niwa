/**
 * World settings the tuning panels can change at runtime (Nature, World, Buildings). Code that builds the
 * land, water, paths, trees and buildings reads these values when it builds, so a change only needs the
 * matching rebuild (see main.ts). The defaults are the game's look; nothing here is saved with the island.
 * No imports: world, hydro and the builders all read this, and it must load before any of them.
 */
export const TUNE = {
  wind: {
    /** Multiplies the weather's wind (sway, smoke and rain drift). */
    strength: 1,
    /** How much the breeze rises and falls (0 = steady). */
    gusts: 1,
    /** Tree crowns' lean, and grass tufts' sway, per unit of wind. */
    treeSway: 1,
    grassSway: 1,
  },
  trees: {
    /** Oaks and pines are built at this scale. */
    scale: 1.35,
    /** Trunk height (oak, pine), crown size (oak, bush), puffs per crown, lumpiness of each puff. */
    trunk: 1,
    crown: 1,
    puffs: 1,
    lumps: 0.09,
  },
  terrain: {
    /** How far plateau outlines wander from the tile edges (tiles). */
    edgeWander: 0.42,
    /** Softening radius of plateau edges (tiles): rounder corners and lips. */
    edgeSoftness: 0.36,
    /** Half-width of the S-curve across a level step (0.05 = a sheer face, 0.5 = a gentle slope). */
    faceSlope: 0.25,
    /** Bumps on cliff faces (world units). */
    faceRoughness: 0.08,
  },
  islandEdge: {
    /** Wander of the exposed island outline (tiles), distinct from plateau level transitions. */
    outlineWander: 0.36,
    outlineDetail: 0.08,
    /** How far the dry grass rounds down toward the cliff face. */
    shoulderWidth: 0.38,
    shoulderDrop: 0.085,
    /** Width and colour strength of exposed rock patches in the grassy rim. */
    exposedWidth: 0.54,
    exposedAmount: 0.7,
    patchThreshold: 0.48,
    /** How much the rock shell recedes as it descends into the clouds. */
    faceInset: 0.78,
  },
  debris: {
    /** Chance per dry exposed edge; pieces are stable for a given island shape. */
    density: 0.082,
    /** Typical top slab dimensions, rock depth, and distance from the parent island (world units). */
    length: 3.5,
    depth: 1.35,
    height: 4.5,
    gap: 0.9,
    drop: 1,
    /** Per-piece variation around the typical length, gap, and drop (0 = uniform). */
    lengthVariation: 0.35,
    gapVariation: 0.5,
    dropVariation: 0.6,
    /** Width of the underside relative to the top, and outline variation. */
    baseTaper: 0.72,
    irregularity: 0.22,
  },
  water: {
    /** How far shorelines wander from the tile edges (tiles), and their softening radius. */
    shoreWander: 0.42,
    shoreSoftness: 0.38,
    /** The sandy band along shores, and the bed under the water. */
    sand: '#b3a27a',
    bed: '#5f5340',
  },
  paths: {
    /** Dirt path half-width (tiles), how much it varies along the path, and the edge's roughness (art px). */
    width: 0.34,
    widthVariation: 0.08,
    edgeRoughness: 2.2,
    /** Dirt mottling: dark, mid and light tones. */
    dirtDark: '#705238',
    dirtMid: '#7a5a3e',
    dirtLight: '#826042',
    /** Pebbles and grass clumps (1 = the default amount, 0 = none). */
    pebbles: 1,
    grassClumps: 1,
  },
  buildings: {
    /** Roof steepness (multiplies each building's roof rise). */
    roofPitch: 1,
    /** Lit windows at night. */
    windowGlow: '#ffd27a',
    /** Chimney smoke (0 = none). */
    smoke: 1,
  },
};

export type Tune = typeof TUNE;

/** '#rrggbb' → [r, g, b] (0–255). */
export const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

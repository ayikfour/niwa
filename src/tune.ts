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
    /** Ground lightens per level of height (and darkens when sunken), so raised land stands apart from the land behind. */
    heightTint: 0.04,
    /** Darkening on lower ground at the foot of a rise, like the shade a cliff throws on what's below it. */
    footShadow: 0.2,
    /** Faint ledge lines on steep faces at every level, so a cliff's height can be counted. */
    strata: 1,
  },
  islandEdge: {
    /** Wander of the exposed island outline (tiles), distinct from plateau level transitions. */
    outlineWander: 0.12,
    outlineDetail: 0.02,
    /** Slow meander of long rims over several tiles (tiles). */
    outlineMeander: 0.16,
    /** Pull exposed grid corners toward the land to soften headlands and notches. */
    cornerRound: 0.18,
    /** How far the dry grass rounds down toward the cliff face. */
    shoulderWidth: 0.78,
    shoulderDrop: 0.3,
    /** Broad, continuous height variation along the grass and rock lip. */
    lipRelief: 0.24,
    /** Width and colour strength of exposed rock patches in the grassy rim. */
    exposedWidth: 0.38,
    exposedAmount: 0.42,
    patchThreshold: 0.48,
    /** How much the rock shell recedes as it descends into the clouds. */
    faceInset: 0.78,
    /** Sandstone blocks along dry rims and slabs through the turf beside them (0 = a smooth shell only). */
    rocks: 1,
    /** How many curtains of vines hang off the rim rocks. */
    vines: 1,
  },
  water: {
    /** How far shorelines wander from the tile edges (tiles), and their softening radius. */
    shoreWander: 0.42,
    shoreSoftness: 0.38,
    /** The sandy band along shores, and the bed under the water. */
    sand: '#b3a27a',
    bed: '#5f5340',
    /** Suhama: how thickly rounded pebbles cover calm, gently sloping shores (0 = none). */
    pebbles: 1,
  },
  paths: {
    /** Dirt path half-width (tiles), how much it varies along the path, and the edge's roughness (art px). */
    width: 0.34,
    widthVariation: 0.08,
    edgeRoughness: 2.2,
    /** Dirt: the loose soil at the sides, the mid tone, and the firm, paler tread (a palette step apart, or they snap to one colour). */
    dirtDark: '#604430',
    dirtMid: '#7c5b3e',
    dirtLight: '#9c7b55',
    /** Pebbles and grass clumps (1 = the default amount, 0 = none). */
    pebbles: 1,
    grassClumps: 1,
  },
  ecology: {
    /** How strongly moisture, shade, exposure and wear tint the ground (0 = one even green). */
    tint: 1,
    /** How much they change what grows: clover, wildflowers, ferns, moss, dry grass (0 = grass only). */
    variety: 1,
  },
  bridges: {
    /** Longest stretch of a straight span without a support under it (tiles). */
    maxSpan: 3,
    /** How high a bank-to-bank water crossing arches (0 = straight; 1 rises about a tenth of its length). */
    arch: 1,
  },
  buildings: {
    /** Roof steepness (multiplies each building's roof rise). */
    roofPitch: 1,
    /** Procedural houses: how big one ken (a bay) is in tiles. Smaller: lower walls, smaller doors, more bays. */
    houseScale: 0.62,
    /** Lit windows at night. */
    windowGlow: '#ffd27a',
    /** Chimney smoke (0 = none). */
    smoke: 1,
  },
  /** The see-through hole around what the cursor works on (render/see.ts). Sizes are tiles, times seconds. */
  see: {
    on: true,
    /**
     * How far the hole's soft rim reaches past what the work covers (a brush, the thing being placed; nothing for a
     * single spot), and where the rim's dither starts (a share of that).
     */
    radius: 2.3, edge: 0.12,
    fadeIn: 0.12, fadeOut: 0.2,
  },
  /** Edit effects (world/fx.ts): read when each effect starts. Times are seconds, heights tiles, angles degrees. */
  fx: {
    /** Divides every effect's time (2 = twice as fast). */
    speed: 0.8,
    /** Only for looking at them: multiplies the effects' clock (0.1 = ten times slower). */
    slowMotion: 1,
    /** The settle spring's damping: 1 never overshoots, lower overshoots more (0.75 ≈ 3%, 0.52 ≈ 15%). */
    damping: 0.52,
    /** Undo and redo replay at this share of the time, with half the dust. */
    undoTime: 0.6,
    /** Reduced motion (on by itself with the system setting; this forces it, to try it): things only dither in and out, over fadeTime. */
    reducedMotion: false, fadeTime: 0.25,
    /** Buildings coming and going (bridges too: they drop in and dissolve away the same way). */
    buildingIn: 0.49, buildingDrop: 1.45, buildingSquash: 0.085,
    buildingOut: 0.55,
    treeIn: 0.38, treeOut: 0.45,
    smallIn: 0.2, smallDrop: 0.2, smallOut: 0.25,
    /** Removal dithers away from the top down: how soft the edge is (world units), and the pale motes it sheds. */
    dissolveBand: 0.35, motes: 1,
    /** Land: raised, dug and restored ground settles over this long; removed land dissolves over landOut, crumbling. */
    landSettle: 0.2, landRise: 1.2, landOut: 0.45, landCrumble: 1, landDust: 1,
    plantIn: 0.16, plantStagger: 0.06,
    move: 0.22, moveLift: 0.15, turn: 0.22,
    /** Dust: how many puffs, how big, how long they last (1 = as designed). */
    dust: 2.1, dustSize: 1, dustLife: 1,
  },
};

export type Tune = typeof TUNE;

/** '#rrggbb' → [r, g, b] (0–255). */
export const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };

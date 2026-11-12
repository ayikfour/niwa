import type { Look } from './post';

/**
 * Calm-look prototype. Everything here sits beside the current look rather than replacing it, so the two
 * can be compared live (toggle or split screen). Delete this module once the winners are promoted.
 */
export type StyleMode = 'current' | 'calm' | 'split';

/** The calm changes, each switchable on its own to see what it contributes. */
export interface CalmLayers {
  /** Lower saturation, teal-lifted shadows, warm soft highlights, split toning. */
  grading: boolean;
  /** Snap to the fixed calm palette with ordered dithering. */
  palette: boolean;
  /** Fewer grass tufts, gathered at edges and in patches, closer to the ground colour; less shading dither. */
  ground: boolean;
  /** No bright rim on top edges; a cooler, softer outline. */
  edges: boolean;
  /** Puff-cluster oaks and bushes, tiered pines (solid volumes instead of leaf cards). */
  trees: boolean;
  /** Oaks and pines about a third larger. */
  bigTrees: boolean;
  /** Smooth, rounded rocks. */
  rocks: boolean;
  /** Soft dark blobs on the ground under things; overlapping blobs darken the forest floor. */
  ao: boolean;
  /** Soft, dithered shadow edges and a lighter shadow tone. */
  shadows: boolean;
}

export const STYLE = {
  mode: 'split' as StyleMode,
  /** Where the split line sits, as a fraction of the screen width (Current on the left). */
  split: 0.5,
  layers: { grading: true, palette: true, ground: true, edges: true, trees: true, bigTrees: true, rocks: true, ao: true, shadows: true } as CalmLayers,
};

export const CALM_GRADING: Partial<Look> = {
  // between washed-out and neon: a little under full saturation, slightly darker, deep near-black darks
  saturation: 0.9, contrast: 1.04, exposure: 0.94, lift: '#06090a', gain: '#fffbea',
  shadowColor: '#7f97bd', highlightColor: '#fff3cc', highlightBoost: 1.18,
  // warmth only in the mid-tones' toning; light enough that snow stays white
  shafts: 0.15, tone: 0.25, toneShadow: '#5f8f99', toneHigh: '#efe3c2',
};
export const CALM_EDGES: Partial<Look> = { rim: 0, outline: 0.8, outlineColor: '#6f7590' };
/** Soft shadows: a lighter shadow tone and more dither, so the wide filtered edge breaks into a dithered fade. */
export const CALM_SHADOWS: Partial<Look> = { shadowColor: '#8ea3c6', dither: 0.22 };
/** Shadow-map filter radius (texels) on the calm side; the current side keeps 1. */
export const CALM_SHADOW_RADIUS = 22;
/** How much the bigger-trees layer scales oaks and pines. */
export const BIG_TREES = 1.35;
export const CALM_GROUND = { dither: 0.06, perTile: 3, bladeTone: 0.88 };

/** The calm side's tuned (daytime) look, built over the panel's look so sun and camera tweaks apply to both. */
export function calmBase(base: Look, L: CalmLayers = STYLE.layers): Look {
  return {
    ...base,
    ...(L.grading ? CALM_GRADING : {}),
    ...(L.edges ? CALM_EDGES : {}),
    ...(L.palette ? { palette: 1 } : {}),
    ...(L.ground ? { dither: CALM_GROUND.dither } : {}),
    ...(L.shadows ? CALM_SHADOWS : {}),
  };
}

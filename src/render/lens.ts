import type { Look } from './look';

/**
 * The postcard camera's lens: how the shot is finished, on top of the island's look at that time of day. It only
 * applies while the viewfinder is framing a shot, so it never changes how the game itself looks. Kept for next time.
 */
export interface Lens {
  /** Tilt-shift blur, 0 (none) to 1 (dramatic). */
  blur: number;
  /** Where it's sharp, in the shot's half-sizes from its middle (y up), and how much of it. */
  focusX: number; focusY: number; focusSize: number;
  /** A round sharp spot, or a straight band across the shot (the classic tilt-shift). */
  spot: boolean;
  /** Low mist in the hollows, 0 to 1. */
  mist: number;
  /** The light rays and the lanterns' glow at night, as a share of the time of day's own (1 = as it is). */
  rays: number; glow: number;
  /** Darkened corners, 0 to 1. */
  vignette: number;
}

export const DEFAULT_LENS: Lens = {
  blur: 0.1, focusX: -0.05, focusY: -0.05, focusSize: 0.51, spot: true,
  mist: 0, rays: 1, glow: 1, vignette: 0.27,
};
/** Blur 1 is this much tilt-shift (the game's own lens is 2.5). */
export const MAX_TILT = 24;

/** Finish this frame's look with the lens (called on the frame's own copy of the look). */
export function applyLens(L: Look, lens: Lens) {
  L.tiltShift = lens.blur * MAX_TILT;
  L.focusX = lens.focusX; L.focusY = lens.focusY; L.focusSize = lens.focusSize; L.focusRoundness = lens.spot ? 1 : 0;
  // mist gathers in the low ground first: the haze sits low and thickens with distance from the camera
  if (lens.mist > 0) { L.hazeDensity += lens.mist * 0.55; L.hazeHeight = Math.min(L.hazeHeight, -1.6 + lens.mist * 1.4); L.hazeDistance = Math.min(L.hazeDistance, 6); }
  L.shafts *= lens.rays; L.halo *= lens.glow;
  L.vignette = lens.vignette;
}

const KEY = 'niwa:lens';
export function readLens(): Lens {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Lens>;
    const out = { ...DEFAULT_LENS };
    for (const k of Object.keys(DEFAULT_LENS) as (keyof Lens)[]) if (typeof v[k] === typeof DEFAULT_LENS[k]) (out as Record<string, unknown>)[k] = v[k];
    return out;
  } catch { return { ...DEFAULT_LENS }; }
}
export function keepLens(lens: Lens) { try { localStorage.setItem(KEY, JSON.stringify(lens)); } catch { /* not kept */ } }

import * as THREE from 'three';

/** Most colours the post pass can snap to. */
export const MAX_PAL = 96;

/**
 * Niwa's calm palette (prototype). Muted, hue-shifted ramps: darks lean blue-teal or violet, lights lean
 * warm yellow, nothing fully saturated. Each ramp runs dark → light.
 */
export const CALM_PALETTE = [
  // foliage & grass: blue-teal darks → olive → warm sage lights
  '#1c2b2a', '#263a33', '#31493a', '#3e5a40', '#4d6a45', '#5f7a4b', '#748a54', '#8c9d61', '#a8b273', '#c4c78e',
  // deep foliage (bluer, for canopy shadow and pines)
  '#203530', '#2c463c', '#3a5a48', '#4d6e55',
  // olive greens → soft yellow-green highlights (sunlit canopy tops and meadow); rich, not neon
  '#2d4a2a', '#3c5f33', '#4d7238', '#5f843e', '#739447', '#88a552', '#a0b660', '#b8c776',
  // cool shadows & night (blue-violet)
  '#0c1018', '#141b28', '#1e2738', '#2b3549', '#3d475d', '#566176', '#737d90', '#949cab',
  // wood & soil
  '#261c1a', '#3a2923', '#53382b', '#6d4932', '#8a5d3d', '#a6774c', '#c09466',
  // dirt paths (greyer, lighter browns)
  '#5c4c3d', '#76614b', '#907a5c', '#ab9572',
  // roofs (terracotta, slate)
  '#4a2723', '#5e3029', '#7d4232', '#9b583c', '#b9744c', '#cf9465', '#3a4152', '#4f586b',
  // stone & plaster neutrals (stone cool, plaster warm cream)
  '#46474a', '#5d5f5f', '#787a72', '#96978a', '#b5b4a4', '#d3cfbe',
  '#a89c84', '#c7bb9f', '#e2d9bf',
  // water
  '#1d3f4a', '#285a62', '#3b7676', '#5a9488', '#8ab7a5',
  // warm light (lamps, windows, sunlit highlights)
  '#c98f4f', '#ddb06a', '#ecce8f', '#f6e6b8',
  // snow & whites (cool, so snow never snaps to the warm plaster creams)
  '#9eacb8', '#b6c3cc', '#cdd7dc', '#e2e8e8', '#f3f4ee',
  // flowers & accents (dusty pink, mauve, muted red, ochre)
  '#8f4656', '#b8707f', '#7d6f9e', '#a8546a', '#c9a64e',
  // autumn leaves (rust → orange → amber)
  '#7a3322', '#9c4429', '#bb5a30', '#cf7a3b', '#dc9a4a', '#e6b65e',
  // blossom (spring canopies)
  '#c99aa6', '#ddb7bc', '#ecd3d0',
];

/** sRGB hex → OKLab, matching the post shader. */
function oklab(hex: string) {
  const c = new THREE.Color(hex); // three converts sRGB hex to linear on read
  const l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
  const m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
  const s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
  const [L, M, S] = [l, m, s].map(Math.cbrt);
  return new THREE.Vector3(
    0.2104542553 * L + 0.7936177850 * M - 0.0040720468 * S,
    1.9779984951 * L - 2.4285922050 * M + 0.4505937099 * S,
    0.0259040371 * L + 0.7827717662 * M - 0.8086757660 * S,
  );
}
const rgb = (hex: string) => { const n = parseInt(hex.slice(1), 16); return new THREE.Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };

/** How many palette entries are real; the arrays are padded to MAX_PAL because three uploads the declared size. */
export const PALETTE_COUNT = CALM_PALETTE.length;
const pad = (a: THREE.Vector3[]) => [...a, ...Array.from({ length: MAX_PAL - a.length }, () => new THREE.Vector3())];
export const PALETTE_LAB = pad(CALM_PALETTE.map(oklab));
export const PALETTE_RGB = pad(CALM_PALETTE.map(rgb));

import * as THREE from 'three';
import { GUST_GLSL, WIND_DIR } from '../world/weather';

/**
 * Art pixels per world unit (one tile): 32, so objects get enough pixels for fine detail and the island is
 * shown at a small pixel scale (zoom 2 by default). ?ppu=16 in the URL brings back the old density for
 * comparison. World-space pixel patterns in the shaders (leaf clumps, flecks, ripples, foam, snow grain,
 * waterfall streaks) scale with it so they stay the same size in art pixels.
 */
export const PPU = (() => { const v = Number(new URLSearchParams(location.search).get('ppu')); return v >= 8 && v <= 64 ? v : 32; })();
/** World size of an 8-px atlas sprite cell (tufts, flowers): one texel per art pixel at any density. */
export const SPRITE = 8 / PPU;
/** How many more sprites cover the same ground than at the original 16 px per tile (they're smaller). */
export const SPRITE_COUNT = PPU / 16;

// ---------- seeded randomness ----------
export function makeRng(seed: number) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Stable hash of integer coordinates → [0, 1). */
export function hash3(a: number, b: number, c = 0, salt = 0) {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 1274126177) ^ Math.imul(salt | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export const lin = (hex: string) => { const c = new THREE.Color(hex); return new THREE.Vector3(c.r, c.g, c.b); };
export const srgb = (hex: string) => { const c = new THREE.Color(hex).convertLinearToSRGB(); return new THREE.Vector3(c.r, c.g, c.b); };
export const sstep = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/**
 * Lamps and lit windows that cast light pools at night (nearest to the camera's view win). Each pixel only checks
 * the few near it (the lamp grid), so the count costs little; it's held by the shaders' uniform space. A town
 * house brings about a dozen, so 32 left a zoomed-out village with its far side dark.
 */
export const MAX_LAMPS = 128;
/** Rings spreading on the water at once (koi rising, things dropping in). */
export const MAX_RINGS = 8;

/**
 * Lamp light by area: the island in LAMP_CELL-unit cells, each listing (up to LAMP_SLOTS) the lamps whose pool
 * reaches it, so a fragment loops over the few lamps near it instead of all of them. A crowded cell is marked
 * to loop over every lamp instead (slower there, never a seam).
 */
export const LAMP_CELL = 4, LAMP_SLOTS = 16;
const LAMP_ALL = 254, LAMP_END = 255;
export class LampGrid {
  readonly size: number;
  readonly origin: number;
  readonly tex: THREE.DataTexture;
  private readonly data: Uint8Array;
  private readonly count: Uint8Array;
  constructor(half: number) {
    this.origin = -half - LAMP_CELL;
    this.size = Math.ceil((2 * half + 2 * LAMP_CELL) / LAMP_CELL);
    this.data = new Uint8Array(this.size * this.size * LAMP_SLOTS).fill(LAMP_END);
    this.count = new Uint8Array(this.size * this.size);
    this.tex = new THREE.DataTexture(this.data, this.size * LAMP_SLOTS / 4, this.size, THREE.RGBAFormat, THREE.UnsignedByteType);
    this.tex.needsUpdate = true;
  }
  /** List each lamp (x, y, z, radius) in the cells its pool's footprint touches. */
  fill(lamps: THREE.Vector4[], n: number, bounds: THREE.Vector4) {
    const { data, count, size, origin } = this;
    data.fill(LAMP_END); count.fill(0);
    // the box around every pool (inside the grid), for the shaders' first, cheapest test
    const end = origin + size * LAMP_CELL;
    bounds.set(Infinity, Infinity, -Infinity, -Infinity);
    for (let i = 0; i < n; i++) {
      const l = lamps[i], r = Math.abs(l.w);
      bounds.set(Math.min(bounds.x, l.x - r), Math.min(bounds.y, l.z - r), Math.max(bounds.z, l.x + r), Math.max(bounds.w, l.z + r));
    }
    if (n) bounds.set(Math.max(bounds.x, origin), Math.max(bounds.y, origin), Math.min(bounds.z, end), Math.min(bounds.w, end));
    else bounds.set(0, 0, 0, 0);
    for (let i = 0; i < n; i++) {
      const l = lamps[i], r = Math.abs(l.w); // (a lantern's reach is stored negative)
      const x0 = Math.max(0, Math.floor((l.x - r - origin) / LAMP_CELL)), x1 = Math.min(size - 1, Math.floor((l.x + r - origin) / LAMP_CELL));
      const z0 = Math.max(0, Math.floor((l.z - r - origin) / LAMP_CELL)), z1 = Math.min(size - 1, Math.floor((l.z + r - origin) / LAMP_CELL));
      for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
        const c = cz * size + cx, at = c * LAMP_SLOTS;
        if (data[at] === LAMP_ALL) continue;
        if (count[c] === LAMP_SLOTS) { data[at] = LAMP_ALL; continue; }
        data[at + count[c]++] = i;
      }
    }
    this.tex.needsUpdate = true;
  }
}
const NO_LAMP_GRID = new THREE.DataTexture(new Uint8Array([LAMP_END, LAMP_END, LAMP_END, LAMP_END]), 1, 1);
NO_LAMP_GRID.needsUpdate = true;

// ---------- uniforms shared by every toon material ----------
export const U = {
  uEditorGrid: { value: 0 },
  /** Strength of the ledge lines on steep ground at every level (TUNE.terrain.strata). */
  uStrata: { value: 1 },
  uTime: { value: 0 }, uSway: { value: 0 }, uTreeSway: { value: 1 }, uGrassSway: { value: 1 },
  // a windy day (0..1), which way the wind blows, and the gust clock (world/weather: gustAt)
  uGale: { value: 0 }, uWindDir: { value: new THREE.Vector2(WIND_DIR[0], WIND_DIR[1]) }, uWindRun: { value: 0 },
  // weather: how wet the ground is (rain darkens up-facing surfaces)
  uWet: { value: 0 },
  uT1: { value: 0.72 }, uT2: { value: 1.1 }, uT3: { value: 1.6 }, uHalfMix: { value: 0.55 }, uDither: { value: 0.14 },
  uShadowTint: { value: new THREE.Vector3() }, uHighTint: { value: new THREE.Vector3() },
  uShadowStrength: { value: 1 }, uContactShadow: { value: 1 },
  uSunTint: { value: new THREE.Vector3(1, 1, 1) }, uSkyTint: { value: new THREE.Vector3(1, 1, 1) }, uBounceTint: { value: new THREE.Vector3(1, 1, 1) },
  uBounceStrength: { value: 1 },
  uDitherPattern: { value: 0 }, uDitherSize: { value: 1 },
  // cloud shadows: how many, how big, how fast, and how far they've drifted downwind (uCloudRun, from the speed)
  uCloud: { value: 0 }, uCloudScale: { value: 0.12 }, uCloudSpeed: { value: 0.35 }, uCloudRun: { value: new THREE.Vector2() },
  // form light: the sun's compass direction (xz), so slopes read even when the sun is overhead
  uFormDir: { value: new THREE.Vector2(0, 1) },
  uFormStrength: { value: 1 },
  uWaterDeep: { value: new THREE.Vector3() }, uWaterMid: { value: new THREE.Vector3() }, uWaterShallow: { value: new THREE.Vector3() }, uFoamColor: { value: new THREE.Vector3(1, 1, 1) },
  uShoreBands: { value: new THREE.Vector2(0.45, 0.8) }, uRipples: { value: 0.05 }, uFoam: { value: 0.6 }, uFlowSpeed: { value: 0.5 }, uIce: { value: 0 },
  // rain on the water (rings), and rings where a koi rose or something touched the surface: x, z, start time, size
  uRain: { value: 0 }, uRings: { value: Array.from({ length: MAX_RINGS }, () => new THREE.Vector4(0, 0, -99, 0)) },
  // reflections: the island's heights (ground, tree crowns and their kind; world/reflectMap) traced along the
  // view, the horizontal direction away from the camera and the tangent of its elevation, and what they show
  uHeightMap: { value: null as THREE.Texture | null }, uMapXf: { value: new THREE.Vector2(0, 0) },
  uViewDir: { value: new THREE.Vector2(0, -1) }, uViewTan: { value: 0.577 }, uReflect: { value: 1 },
  uSkyRefl: { value: new THREE.Vector3(0.5, 0.65, 0.75) }, uReflGround: { value: new THREE.Vector3(0.1, 0.16, 0.08) },
  // the colour of each group the water mirrors (world/reflectMap MIRROR): tree crowns, bridges, buildings, stone
  uReflKinds: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0.1, 0.2, 0.1)) },
  // time of day: a tint over every lit surface, and warm light pools around lamps and windows at night
  uTint: { value: new THREE.Vector3(1, 1, 1) }, uNight: { value: 0 },
  /** x, y, z and reach; a lantern's reach is negative (its kind rides in the sign, sparing a second array). */
  uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4()) }, uLampCount: { value: 0 },
  uLampColor: { value: new THREE.Vector3(1.0, 0.7, 0.36) },
  uWindowLightColor: { value: new THREE.Vector3(1.0, 0.7, 0.36) },
  uLampGrid: { value: NO_LAMP_GRID as THREE.Texture }, uLampBounds: { value: new THREE.Vector4() }, uLampGridInfo: { value: new THREE.Vector4(0, 0, 1 / LAMP_CELL, 0) },
  uLampFalloff: { value: 1.2 }, uLampHue: { value: 0.65 }, uLampFacing: { value: 0.85 },
  // winter: snow settles on up-facing surfaces
  uPPU: { value: PPU },
  uSnow: { value: 0 }, uSnowColor: { value: new THREE.Vector3(0.74, 0.83, 0.95) },
  // the island's ground maps (snow, flowers) span it whole: (half the island, its tiles), to map world xz to them
  uIsleSpan: { value: new THREE.Vector2(24, 48) },
  // how deep the snow lies on the ground, island-wide (world/snowMap); off for the build menu's thumbnails
  uSnowMap: { value: null as THREE.Texture | null }, uSnowMapOn: { value: 0 },
  // the season's accent (blossom, autumn reds) as small flecks on solid canopies
  uAccent: { value: new THREE.Vector3(1, 1, 1) }, uAccentShare: { value: 0 },
  // land settling after an edit (world/terrain): per tile, how far its ground shows from where it now is; what
  // stands on the ground (grass) rides along. uSettleSpan: (half the canvas, its tiles) to map world xz to the map.
  uSettleMap: { value: null as THREE.Texture | null }, uSettleOn: { value: 0 }, uSettleSpan: { value: new THREE.Vector2(24, 48) },
  // bridges coming and going (world/bridgeFx), the way buildings do: per tile, when it started and which way (uBuildA:
  // start, 1 arriving / 11 leaving), and its deck and water heights (uBuildB), on the effects' own clock
  uBuildA: { value: null as THREE.Texture | null }, uBuildB: { value: null as THREE.Texture | null }, uBuildOn: { value: 0 },
  uBuildClock: { value: 0 }, uBuildIn: { value: 0.3 }, uBuildOut: { value: 0.55 }, uBuildDrop: { value: 0.35 },
  uBuildSquash: { value: 0.03 }, uBuildBand: { value: 0.35 }, uBuildCalm: { value: 0 }, uBuildDamp: { value: 0.75 },
  // the see-through hole (render/see.ts): what the cursor works on, the camera's forward, how far across the view
  // it's cut through (uSeeCore: what the work covers) and its dithered rim reaches past that (uSeeR), where the
  // rim's dither starts (a share of it), how much of it shows, and what's never cut: anything less than uSeeNear
  // nearer the camera than uSeeAt, or lower than uSeeFloor
  uSeeAt: { value: new THREE.Vector3() }, uSeeView: { value: new THREE.Vector3(0, -1, 0) }, uSeeR: { value: 2.3 }, uSeeCore: { value: 0 },
  uSeeEdge: { value: 0.12 }, uSeeOn: { value: 0 }, uSeeNear: { value: 0 }, uSeeFloor: { value: 0 },
  // the ground's height (render/see.ts), and world xz → its texture coordinates (scale, offset)
  uSeeGround: { value: null as THREE.Texture | null }, uSeeGroundXf: { value: new THREE.Vector2(0, 0) },
};

export const NOISE = `
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i] / 16.0; }
`;

/** Used by light bands, posterisation and palette matching; never animated, so noise does not shimmer. */
export const DITHER = `
uniform float uDitherPattern; uniform float uDitherSize;
float artDither(vec2 px){
  vec2 p = floor(px / max(uDitherSize, 1.0));
  if (uDitherPattern > 1.5) return hash2(p);
  if (uDitherPattern > 0.5) {
    vec2 q = mod(p, 2.0);
    return (q.y < 0.5 ? q.x * 2.0 : 3.0 - q.x * 2.0) / 4.0;
  }
  return bayer4(p);
}`;

const TOON_HEAD = `varying vec3 vWPos; varying vec3 vWNrm; uniform float uPPU;
uniform vec3 uTint; uniform float uNight; uniform vec4 uLamps[${MAX_LAMPS}]; uniform int uLampCount; uniform vec3 uLampColor; uniform vec3 uWindowLightColor; uniform float uLampFalloff; uniform float uLampHue; uniform float uLampFacing; uniform float uLampFace; uniform sampler2D uLampGrid; uniform vec4 uLampGridInfo; uniform vec4 uLampBounds;
uniform float uShadowStrength; uniform vec3 uSunTint; uniform vec3 uSkyTint; uniform vec3 uBounceTint; uniform float uBounceStrength;
uniform float uWet; uniform float uSnow; uniform vec3 uSnowColor; uniform float uSnowable; uniform float uSnowUp; uniform float uSnowMix; uniform float uSnowCover; uniform float uSnowGround;
uniform vec2 uIsleSpan; uniform sampler2D uSnowMap; uniform float uSnowMapOn;
uniform vec2 uFormDir; uniform float uForm; uniform float uFormStrength; uniform vec3 uShadowTint; uniform float uShadowHue; uniform vec3 uHighTint; uniform float uDither; uniform float uDitherScale;
uniform float uT1; uniform float uT2; uniform float uT3; uniform float uHalfMix;
uniform float uFacetFill;
uniform float uCloud; uniform float uCloudScale; uniform vec2 uCloudRun; uniform float uTime;
float pathCode = 0.0;
${NOISE}
${DITHER}
`;

/**
 * The see-through hole (render/see.ts): around what the cursor works on, whatever stands nearer the camera and
 * higher up is cut away, fully in the middle and in an ordered dither toward the edge (on the art pixels, so the
 * edge is a crisp lattice like the light bands'). A placement ghost (NO_SEE) is never cut.
 */
const SEE_HEAD = `uniform vec3 uSeeAt; uniform vec3 uSeeView; uniform float uSeeR; uniform float uSeeEdge; uniform float uSeeOn;
uniform float uSeeNear; uniform float uSeeFloor; uniform float uSeeCore; uniform sampler2D uSeeGround; uniform vec2 uSeeGroundXf;
`;
const SEE_BODY = `
#ifndef NO_SEE
  if (uSeeOn > 0.0) {
    vec3 seeD = vWPos - uSeeAt;
    float toward = -dot(seeD, uSeeView), across = length(seeD + toward * uSeeView);
    // a ragged rim, not a ring: the reach wavers with noise fixed to the surfaces (so it doesn't crawl as the hole
    // moves), and the dither thins out over most of the radius
    float reach = max(0.0, across - uSeeCore) / uSeeR + 0.38 * (vnoise(vWPos.xz * 1.3 + vWPos.y * 0.9) - 0.5) + 0.12 * (vnoise(vWPos.xz * 4.1 - vWPos.y * 3.3) - 0.5);
    float seeCut = uSeeOn * pow(1.0 - smoothstep(uSeeEdge, 1.0, reach), 1.6)
      * smoothstep(uSeeNear + 0.15, uSeeNear + 0.45, toward) * smoothstep(uSeeFloor + 0.2, uSeeFloor + 0.45, vWPos.y);
    // only where the view, followed down past this surface to the target's foot, comes out over open ground: a
    // rise's top or face hides its own inside (nothing's drawn there), and cutting it would show the sky beneath
    // the island. (Bytes: (h + 2) / 10, as world/reflectMap's.)
    if (seeCut > 0.0) {
      vec3 seeQ = vWPos + uSeeView * ((vWPos.y - uSeeFloor) / max(-uSeeView.y, 0.05));
      float seeG = texture2D(uSeeGround, seeQ.xz * uSeeGroundXf.x + uSeeGroundXf.y).r * 10.0 - 2.0;
      seeCut *= 1.0 - smoothstep(uSeeFloor + 0.15, uSeeFloor + 0.4, seeG);
    }
    if (bayer4(floor(gl_FragCoord.xy)) < seeCut - 0.001) discard;
  }
#endif
`;

// Banded, hue-shifted lighting: luminance of the lit result picks one of four bands.
const TOON_BODY = `
{
  float base = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 1e-4);
  float L = dot(outgoingLight, vec3(0.299, 0.587, 0.114)) / base;
  if (uCloud > 0.0) {
    vec2 q = vWPos.xz * uCloudScale + uCloudRun;
    float n = vnoise(q) * 0.65 + vnoise(q * 2.1 + 7.0) * 0.35;
    L *= 1.0 - uCloud * smoothstep(0.5, 0.64, n);
  }
  // form light (ground): slopes facing the sun's compass direction brighten, those facing away darken,
  // however high the sun stands; flat ground is untouched
  if (uForm > 0.0) L += uForm * uFormStrength * dot(normalize(vWNrm).xz, uFormDir);
  float dz = (artDither(gl_FragCoord.xy) - 0.47) * uDither * uDitherScale;
  L += dz;
#ifdef PATH_CODES
  // dirt sits below the turf: within a pixel or two of the edge toward the sun, the bank shades it; at the far
  // edge the bank's face catches the light (the map is flipped: +z on the island runs down the image)
  // (canal water, coded 32 and up, carries its flow in the low bits instead)
  if (pathCode < 32.0 && mod(pathCode, 2.0) > 0.5) {
    vec2 sd = vec2(uFormDir.x, -uFormDir.y), t1 = floor(sd + 0.5) / PATH_CODES, t2 = floor(sd * 2.0 + 0.5) / PATH_CODES;
    // (into the toon bands outright, as a hand-drawn bevel: the pixel against the bank in shadow, the next in half shade)
    if (texture2D(map, vMapUv + t1).a < 0.5) L = min(L, uT1 - 0.03);
    else if (texture2D(map, vMapUv + t2).a < 0.5) L = min(L, uT2 - 0.03);
    else if (texture2D(map, vMapUv - t1).a < 0.5) L = max(L, uT3 + 0.03);
  }
#endif
  vec3 c = diffuseColor.rgb;
  // snow: how much settles comes from the snow map on the ground, a per-surface share elsewhere (roofs and
  // rocks stay patchy); large blobs with fine grain at their edges, and a dithered band of thin snow around them
  bool snowed = false;
  if (uSnow > 0.0 && uSnowable > 0.5 && vWNrm.y > uSnowUp) {
    float up = vWNrm.y, cov = uSnowCover;
    if (uSnowGround > 0.5 && uSnowMapOn > 0.5) cov = texture2D(uSnowMap, (vWPos.xz + uIsleSpan.x) / uIsleSpan.y).r;
    cov *= uSnow * mix(0.8, 1.0, smoothstep(uSnowUp, 1.0, up)); // slopes hold a little less
#ifdef PATH_CODES
    if (pathCode < 32.0 && mod(floor(pathCode / 4.0), 2.0) > 0.5) cov *= 0.4; // trodden down the middle
#endif
    float n = vnoise(vWPos.xz * 1.7 + 11.0) * 0.55 + vnoise(vWPos.xz * 5.0) * 0.3 + vnoise(vWPos.xz * uPPU) * 0.15;
    float lim = cov * 1.2 - 0.1;
    if (n < lim || (n < lim + 0.07 && bayer4(gl_FragCoord.xy) < 0.5)) {
      // soft drifts: broad bands of brighter snow
      float drift = vnoise(vWPos.xz * 0.42 + 7.0) * 0.7 + vnoise(vWPos.xz * 1.3) * 0.3;
      float mixIn = uSnowMix;
#ifdef PATH_CODES
      if (pathCode >= 64.0) mixIn = 1.0; // bare rock (PATH_BARE): snow lies on it whole, as on the ground
#endif
      c = mix(c, uSnowColor * (drift > 0.6 ? 1.07 : 1.0), mixIn);
      snowed = true;
      L -= dz * 0.75; // little band dither on snow: between two near-whites it reads as a checker over the whole field
    }
  }
  if (uWet > 0.0 && !snowed && uSnowable > 0.5) c *= 1.0 - 0.17 * uWet * step(0.3, vWNrm.y); // rain-darkened ground and roofs
#ifdef PATH_CODES
  // dirt soaks darker still, and in steady rain its low spots fill with water (grey with the sky, a lit pixel or two)
  if (uWet > 0.0 && !snowed && pathCode < 32.0 && mod(pathCode, 2.0) > 0.5) {
    c *= 1.0 - 0.12 * uWet;
    if (mod(floor(pathCode / 2.0), 2.0) > 0.5 && uWet > 0.3) {
      c = mix(c, vec3(0.13, 0.18, 0.22), smoothstep(0.3, 0.7, uWet));
      L += 0.12 * smoothstep(0.3, 0.7, uWet);
    }
  }
#endif
  vec3 albedo = c;
  vec3 sT = mix(vec3(dot(uShadowTint, vec3(0.299, 0.587, 0.114))), uShadowTint, uShadowHue);
  if (L < uT1) c *= sT;
  else if (L < uT2) c *= mix(sT, vec3(1.0), uHalfMix);
  // faceted stone (uFacetFill): in shade, each plane still takes its own share of the open sky's light, so a stone's
  // planes read apart there too: one turned up or squarely away from the sun eases toward half shade (its own
  // colour, not a paler shadow), one turned down darkens
  if (uFacetFill > 0.0 && L < uT2) {
    vec3 fn = normalize(vWNrm);
    float lift = clamp(uFacetFill * (0.4 * max(fn.y, 0.0) + 0.26 * dot(fn.xz, -uFormDir)), 0.0, 1.0);
    if (L < uT1) c = mix(c, albedo * mix(sT, vec3(1.0), uHalfMix), lift * 0.7);
    c *= 1.0 - 0.3 * uFacetFill * max(-fn.y, 0.0);
  }
  else if (L >= uT3 && !snowed) c *= uHighTint; // no warm highlight on snow: it only dithered into yellow specks
  // The toon bands replace Lambert's colour. Restore the light's hue separately, retaining
  // the existing neutral look and giving direct light and shaded fill distinct colours.
  float direct = dot(reflectedLight.directDiffuse, vec3(0.299, 0.587, 0.114));
  float indirect = dot(reflectedLight.indirectDiffuse, vec3(0.299, 0.587, 0.114));
  float share = direct / max(direct + indirect, 1e-4);
  float skyWeight = clamp(vWNrm.y * 0.5 + 0.5, 0.0, 1.0);
  float groundWeight = (1.0 - skyWeight) * uBounceStrength * 0.26;
  vec3 fillTint = (uBounceTint * groundWeight + uSkyTint * skyWeight) / max(groundWeight + skyWeight, 1e-4);
  vec3 lightTint = mix(fillTint, uSunTint, share);
  c *= lightTint / max(dot(lightTint, vec3(0.299, 0.587, 0.114)), 1e-4);
  c *= uTint;
  // lamp light: a few hard-edged steps, dithered between them, like hand-painted light pools. A hot core
  // that falls off fast (the falloff power), and firelight that turns what it touches amber instead of
  // only brightening its own colour (the lamp hue: green grass reads warm, not lime).
  // Most of the screen is out of every lamp's reach: a fragment outside the box around all the pools (a uniform
  // test), or in a cell no pool reaches (one grid read), leaves before any lamp work.
  if (uNight > 0.01 && uLampCount > 0 && all(greaterThanEqual(vWPos.xz, uLampBounds.xy)) && all(lessThan(vWPos.xz, uLampBounds.zw))) {
    ivec2 lampCell = ivec2(floor((vWPos.xz - uLampGridInfo.xy) * uLampGridInfo.z));
    // this cell's lamps (see LampGrid): up to ${LAMP_SLOTS} indices, or every lamp where the cell is crowded
    vec4 ids = texelFetch(uLampGrid, ivec2(lampCell.x * ${LAMP_SLOTS / 4}, lampCell.y), 0) * 255.0;
    if (ids.x < 254.5) {
    float lantern = 0.0, windowLight = 0.0;
    // surfaces turned away from a lamp stay dark (a soft wrap, so side walls still catch some); camera-facing
    // billboards (grass, flowers) have no real normal and skip it
    vec3 nrm = normalize(vWNrm);
    float facing = uLampFace * uLampFacing;
    bool every = ids.x > 253.5;
    for (int k = 0; k < ${MAX_LAMPS}; k++) {
      int i = k;
      if (every) { if (k >= uLampCount) break; }
      else {
        if (k >= ${LAMP_SLOTS}) break;
        if (k > 0 && (k & 3) == 0) ids = texelFetch(uLampGrid, ivec2(lampCell.x * ${LAMP_SLOTS / 4} + (k >> 2), lampCell.y), 0) * 255.0;
        float f = ids[k & 3];
        if (f > 254.5) break;
        i = int(f + 0.5);
      }
      vec4 l = uLamps[i];
      vec3 toL = l.xyz - vWPos;
      float d2 = dot(toL, toL), reach = abs(l.w);
      if (d2 >= reach * reach) continue; // out of reach: most lamps, for most of the screen
      float dist = sqrt(d2);
      float g = pow(1.0 - dist / reach, uLampFalloff);
      if (facing > 0.0) g *= mix(1.0, smoothstep(-0.35, 0.5, dot(nrm, toL / max(dist, 1e-4))), facing);
      if (l.w < 0.0) lantern += g; else windowLight += g; // a lantern; windows and doorways give window light
    }
    float total = lantern + windowLight;
    if (total > 0.0) {
      float q = floor(min(total * 2.0, 1.5) * 4.0 + bayer4(gl_FragCoord.xy) * 0.95) / 4.0; // the core overshoots: hot
      vec3 lampColor = (uLampColor * lantern + uWindowLightColor * windowLight) / total;
      vec3 lit = mix(albedo, vec3(dot(albedo, vec3(0.299, 0.587, 0.114))), uLampHue);
#ifdef ON_WATER
      // water gives back the flame's colour, not its own blue-green (mixed with that, a pool came out milky)
      lit = vec3(dot(albedo, vec3(0.299, 0.587, 0.114))) * 0.45;
#endif
      c += lit * lampColor * q * uNight * 1.25;
    }
    }
  }
  outgoingLight = c;
}
#include <opaque_fragment>`;

/** How a kind of tree gives in the wind (toonMat's `sway`). */
export interface Sway { bend?: number; from?: number; curve?: number; flutter?: number }

const WIND_HEAD ='uniform float uGale;\nuniform vec2 uWindDir;\nuniform float uWindRun;\n' + GUST_GLSL + '\n';
// (a crown merged with others (world/batch.ts) carries its tree's base and scale in aSwayO: xyz where it stands in
// the merged mesh's frame, w its scale)
const SWAY_HEAD = 'uniform float uTime;\nuniform float uSway;\nuniform float uTreeSway;\nuniform float uBend;\nuniform float uSwayFrom;\nuniform float uCurve;\nuniform float uFlutter;\n#ifdef SWAY_BATCHED\nattribute vec4 aSwayO;\n#endif\n' + WIND_HEAD;

/**
 * Tree crowns lean with the wind: more the higher up, each tree on its own phase (a pixel or so at the top).
 * On a windy day the whole tree gives way downwind, further as each gust (gustAt) rolls through and rocking back
 * as it passes, and the leaves shiver at the edges. `position` is the tree's own space (its base at the origin):
 * builders bake their parts into it (bakeSway). uBend: how far a kind gives (a pine little, bamboo a lot), uCurve:
 * how much more the top bends than the middle, uSwayFrom: the height it starts bending from, uFlutter: leaves.
 */
const CROWN_SWAY = `#include <begin_vertex>
  {
    // sp: the vertex in the tree's own space; sk: the tree's scale (a merged crown is drawn in its area's frame,
    // only moved: aSwayO is where the tree stands in it)
#ifdef SWAY_BATCHED
    vec3 sp = (position - aSwayO.xyz) / aSwayO.w, o = vec3(aSwayO.x + modelMatrix[3][0], 0.0, aSwayO.z + modelMatrix[3][2]);
    float sk = aSwayO.w;
#else
    vec3 sp = position, o = vec3(modelMatrix[3][0], 0.0, modelMatrix[3][2]);
    float sk = 1.0;
#endif
    vec3 sw = vec3(0.0);
    float h = max(0.0, sp.y - uSwayFrom), hs = h * (1.0 + uCurve * h);
    float t = uTime * 1.1 + o.x * 0.61 + o.z * 0.37, calm = min(uSway, 1.4) * (1.0 - 0.5 * uGale);
    sw.x += (sin(t) * 0.7 + sin(t * 2.3) * 0.3 + 0.4) * 0.022 * hs * calm * uTreeSway;
    sw.z += (cos(t * 0.8) * 0.6 + 0.2) * 0.014 * hs * calm * uTreeSway;
    if (uGale > 0.0) {
      // the wind in the model's own frame (it may be turned and scaled)
      vec3 wl = normalize((vec4(uWindDir.x, 0.0, uWindDir.y, 0.0) * modelMatrix).xyz);
      float g = gustAt(o.xz);
      float rock = sin(uTime * 2.1 + o.x * 1.3 + o.z * 0.7) * (0.3 + 0.7 * g);
      float push = uGale * (0.03 + 0.08 * g + 0.016 * rock) * hs * uBend * uTreeSway;
      sw.xz += wl.xz * push;
      sw.y -= push * push * 0.5 / max(0.6, h); // a limb keeps about its length as it bends over
      float f = sin(uTime * 9.0 + sp.x * 11.0 + sp.y * 7.0 + sp.z * 13.0 + o.x);
      sw += vec3(f, 0.5 * f, -f) * 0.012 * uFlutter * uGale * (0.4 + g) * min(h, 1.5);
    }
    transformed += sw * sk;
  }`;

const BB_HEAD = 'attribute vec2 aCorner;\nattribute float aSway;\nuniform float uTime;\nuniform float uSway;\nuniform float uGrassSway;\n' + WIND_HEAD;
/** Grass and flowers flicker in the breeze; on a windy day their tips are pressed over downwind, harder in a gust. */
const bbBody = (type: string) => `
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  ${type === 'upright' ? 'camR = normalize(vec3(camR.x, 0.0, camR.z)); camU = vec3(0.0, 1.0, 0.0);' : ''}
  vec3 transformed = position + camR * aCorner.x + camU * aCorner.y;
  transformed.xz += vec2(sin(uTime * 1.7 + position.x * 0.9 + position.z * 0.7), cos(uTime * 1.3 + position.z)) * 0.045 * aSway * min(uSway, 1.4) * uGrassSway;
  if (uGale > 0.0) transformed.xz += uWindDir * aSway * uGale * (0.025 + 0.06 * gustAt(position.xz)
    + 0.012 * sin(uTime * 6.0 + position.x * 3.1 + position.z * 2.3)) * uGrassSway;`;

/**
 * Inami: gusts rolling across a field of rice as broad bands, bending the blades over and turning up their paler
 * undersides as they pass (aWave: how much a sprite takes part).
 */
const WAVE_HEAD = 'attribute float aWave;\nvarying float vWave;\n';
const WAVE_BODY = `
  {
    vec2 wd = uWindDir;
    float across = dot(position.xz, vec2(-wd.y, wd.x));
    // (rolling in on the gust clock: quicker the harder it blows)
    float ph = dot(position.xz, wd) * 0.7 - uWindRun * 1.3 + 1.3 * sin(across * 0.23 + uTime * 0.13);
    float g = pow(0.5 + 0.5 * sin(ph), 6.0) * aWave * min(1.0, uGrassSway);
    float top = aCorner.y > 0.0 ? 1.0 : 0.0;
    transformed.xz += wd * g * top * 0.06 * (0.5 + uSway);
    vWave = g * (0.5 + 0.5 * top);
  }`;

/**
 * Paddy and canal water (path pixels coded 16, see PATH_WATER; a canal's also 32 and its flow, see PATH_FLOW): shallow,
 * it mirrors the sky and what stands around it, traced over the island's height map as the ponds do (a little short
 * of their reach), with slow wave lines drifting across (streaks sliding downstream on a canal), rain rings, and a
 * skin of ice in winter.
 */
const PADDY_WATER_HEAD = `uniform sampler2D uHeightMap; uniform vec2 uMapXf; uniform vec2 uViewDir; uniform float uViewTan; uniform float uReflect;
uniform vec3 uSkyRefl; uniform vec3 uReflGround; uniform vec3 uReflKinds[8]; uniform float uRain; uniform float uIce; uniform vec3 uWaterShallow;
`;
const PADDY_WATER_BODY = `
  if (mod(floor(pathCode / 16.0), 2.0) > 0.5) {
    vec2 ap = (floor(vWPos.xz * uPPU) + 0.5) / uPPU;
    vec3 wc = diffuseColor.rgb, lite = mix(wc, uWaterShallow * 1.2 + 0.04, 0.5);
    if (uReflect > 0.0) {
      float wob = (vnoise(ap * 2.4 + vec2(uTime * 0.37, -uTime * 0.29)) - 0.5) * 0.04;
      vec2 o = vWPos.xz + vec2(-uViewDir.y, uViewDir.x) * wob, hit = o;
      float kind = -1.0, was = vWPos.y;
      for (int i = 2; i <= 22; i++) {
        float st = float(i) * (0.06 + 0.0025 * float(i));
        hit = o + uViewDir * st;
        vec4 hm = texture2D(uHeightMap, hit * uMapXf.x + uMapXf.y);
        float rise = vWPos.y + st * uViewTan;
        if (hm.g > 0.0 && hm.g * 10.0 - 2.0 > was && hm.a * 10.0 - 2.0 < rise) { kind = floor(hm.b * 255.0 / 36.0 + 0.5); break; }
        was = rise;
        // (the ground's heights are stored in 4 cm steps: the field's own ground never counts as standing above it)
        if (hm.r * 10.0 - 2.0 > rise + 0.06) { kind = 8.0; break; }
      }
      if (kind >= 0.0) {
        vec3 rc = kind > 7.5 ? uReflGround : uReflKinds[int(kind)];
        if (kind < 3.5) rc *= vnoise(hit * 7.0) > 0.58 ? 1.25 : 0.9; // leaf clumps
        wc = mix(wc, rc, 0.62 * uReflect);
      } else wc = mix(wc, uSkyRefl, 0.14 * uReflect);
    }
    if (pathCode >= 32.0) {
      // a canal: light streaks sliding downstream (its way in eighths of a turn, from +x toward +z), stilled by ice
      float an = mod(pathCode, 8.0) * 0.7853982;
      vec2 fd = vec2(cos(an), sin(an)), fs = vec2(-fd.y, fd.x);
      float st = vnoise(vec2(dot(ap, fd) * 5.0 - uTime * 1.6, dot(ap, fs) * 16.0));
      if (st > 0.7 && hash2(floor(ap * uPPU / 2.0) + 7.0) > 0.2) wc = mix(wc, lite, 0.5 * (1.0 - uIce));
    } else {
      // slow wave lines drifting across, broken into dashes
      float n = vnoise(ap * 0.8 + vec2(uTime * 0.035, uTime * 0.02));
      if (fract(n * 5.0 + uTime * 0.06) < 0.05 && hash2(floor(ap * uPPU / 3.0)) > 0.3) wc = mix(wc, lite, 0.6);
    }
    // rain: little rings spreading where drops land
    if (uRain > 0.02) {
      vec2 cc = floor(ap * 4.0);
      float h0 = hash2(cc + 31.0), per = 0.7 + h0 * 0.6, rn = floor(uTime / per + h0 * 7.0), ph = fract(uTime / per + h0 * 7.0);
      vec2 ctr = (cc + 0.3 + 0.4 * vec2(hash2(cc + rn * 1.7), hash2(cc + rn * 2.3 + 5.0))) / 4.0;
      float R = 0.015 + ph * 0.06;
      if (hash2(cc + rn * 0.91) < uRain * 0.7 && ph < 0.75 && abs(length(ap - ctr) - R) < 0.6 / uPPU) wc = mix(wc, lite, 0.7);
    }
    // a thin skin of ice in the cold, pale and scratched
    if (uIce > 0.0) wc = mix(wc, vec3(0.74, 0.82, 0.86) * (hash2(floor(ap * uPPU / 2.0)) > 0.9 ? 1.08 : 1.0), 0.55 * uIce);
    diffuseColor.rgb = wc;
  }`;

// water: colour bands by distance to the shore, ripples drifting with the flow, shore foam, sparkles (from the lab)
const WATER_VHEAD = 'attribute float aShore;\nattribute float aDepth;\nattribute vec2 aFlow;\nattribute float aSteep;\nattribute float aFoot;\nvarying float vShore;\nvarying float vDepth;\nvarying vec2 vFlow;\nvarying float vSteep;\nvarying float vFoot;\n';
const WATER_FHEAD = `varying float vShore; varying float vDepth; varying vec2 vFlow; varying float vSteep; varying float vFoot;
uniform vec3 uWaterDeep; uniform vec3 uWaterMid; uniform vec3 uWaterShallow; uniform vec3 uFoamColor;
uniform vec2 uShoreBands; uniform float uRipples; uniform float uFoam; uniform float uFlowSpeed; uniform float uIce;
uniform float uRain; uniform vec4 uRings[${MAX_RINGS}];
uniform sampler2D uHeightMap; uniform vec2 uMapXf; uniform vec2 uViewDir; uniform float uViewTan; uniform float uReflect;
uniform vec3 uSkyRefl; uniform vec3 uReflGround; uniform vec3 uReflKinds[8];
`;
const WATER_BODY = `
{
  float dith = bayer4(gl_FragCoord.xy);
  // everything below is worked out per art pixel, so the patterns stay crisp pixel art
  vec2 ap = (floor(vWPos.xz * uPPU) + 0.5) / uPPU;
  float fl = length(vFlow);
  vec2 fd = fl > 0.01 ? vFlow / fl : vec2(0.7071, 0.7071), fs = vec2(-fd.y, fd.x);
  float moving = smoothstep(0.25, 0.5, fl);
  vec3 lite = uWaterShallow * 1.2 + 0.04;

  // colour by depth: shallow at the banks, deepening toward the middle of wide water (dithered band edges)
  float sh = vShore + (dith - 0.5) * 0.16;
  // the band edges wander in soft patches (with only a little fine dither), so water whose depth sits right on
  // an edge reads as mottled light and dark rather than an even checker of dots
  float dp = 1.0 - clamp(vDepth / 0.62, 0.0, 1.0) + (vnoise(ap * 2.2 + vec2(uTime * 0.03, -uTime * 0.02)) - 0.5) * 0.16 + (dith - 0.5) * 0.04;
  vec3 wc = dp < uShoreBands.x ? uWaterDeep : (dp < uShoreBands.y ? uWaterMid : uWaterShallow);

  // the bed shows through the shallows: pebbles, and light rippling across them
  float shallow = 1.0 - smoothstep(0.08, 0.26, vDepth);
  if (shallow > 0.0) {
    vec2 pc = floor(vWPos.xz * uPPU / 2.0);
    float pb = hash2(pc + 17.0);
    if (pb > 1.0 - 0.18 * shallow) wc *= pb > 0.97 ? 1.12 : 0.82;
    vec2 cq = vWPos.xz * 2.6 - fd * uTime * 0.25 * moving;
    float cs = abs(vnoise(cq + vec2(uTime * 0.31, uTime * 0.17)) - vnoise(cq * 1.3 + vec2(4.0 - uTime * 0.23, 1.0 + uTime * 0.29)));
    if (cs < 0.07 * shallow) wc = mix(wc, lite, 0.6);
  }

  // reflections: what stands beyond the water (banks, tree crowns) mirrored in it, found by tracing the
  // reflected view ray over the island's height map; where it meets nothing, the sky. Still water mirrors
  // clearly with a slow shimmer at the edges; running water breaks the image into streaks along the flow.
  if (uReflect > 0.0) {
    float wob = (vnoise(ap * 2.4 + vec2(uTime * 0.37, -uTime * 0.29) - fd * uTime * 1.5 * moving) - 0.5) * (0.04 + 0.14 * moving);
    vec2 o = vWPos.xz + fs * wob;
    float kind = -1.0;
    vec2 hit = o;
    float was = vWPos.y;
    for (int i = 1; i <= 24; i++) {
      float s = float(i) * (0.06 + 0.0025 * float(i)); // finer near the pixel, reaching about three tiles out
      hit = o + uViewDir * s;
      vec4 hm = texture2D(uHeightMap, hit * uMapXf.x + uMapXf.y);
      float rise = vWPos.y + s * uViewTan;
      // something standing there, if the ray's climb since the last step overlaps it from bottom to top (so it
      // can pass under a bridge deck, and still catch a thin one), or the ground
      if (hm.g > 0.0 && hm.g * 10.0 - 2.0 > was && hm.a * 10.0 - 2.0 < rise) { kind = floor(hm.b * 255.0 / 36.0 + 0.5); break; }
      was = rise;
      if (hm.r * 10.0 - 2.0 > rise) { kind = 8.0; break; }
    }
    float clear = (1.0 - moving * 0.55) * uReflect;
    if (kind >= 0.0) {
      vec3 rc = kind > 7.5 ? uReflGround : uReflKinds[int(kind)];
      if (kind < 3.5) rc *= vnoise(hit * 7.0) > 0.58 ? 1.25 : 0.9; // leaf clumps
      // running water: the image only shows in broken dashes along the current
      float keep = moving > 0.0 ? hash2(vec2(floor(dot(ap, fs) * uPPU), floor((dot(ap, fd) - uTime * 0.6) * uPPU / 4.0))) : 1.0;
      if (keep > moving * 0.6) wc = mix(wc, rc, 0.72 * clear);
    } else wc = mix(wc, uSkyRefl, 0.1 * clear * (1.0 - shallow * 0.5));
  }

  // a gust crossing the water on a windy day roughens it: a darker, fretted patch (a cat's paw) sweeping
  // downwind, breaking up the mirror image, ticked with little ripples across the wind
  if (uGale > 0.0) {
    float gp = gustAt(vWPos.xz) * uGale * (0.55 + 0.9 * vnoise(ap * 0.9 - uWindDir * uWindRun * 1.4));
    float cat = smoothstep(0.22, 0.55, gp) * (1.0 - moving * 0.5);
    if (cat > dith * 0.85 + 0.08) {
      wc = mix(wc, uWaterDeep * 0.9, 0.5);
      vec2 ws = vec2(-uWindDir.y, uWindDir.x);
      float tick = hash2(vec2(floor(dot(ap, ws) * uPPU / 3.0), floor((dot(ap, uWindDir) - uWindRun * 0.5) * uPPU / 2.0)));
      if (tick > 0.88) wc = mix(wc, lite, 0.55);
    }
  }

  // running water: short light streaks scrolling downstream, in columns across the flow
  float u = dot(ap, fd), v = dot(ap, fs);
  float col = floor(v * uPPU);
  float sp = uFlowSpeed * (1.2 + 1.8 * fl) * (0.8 + 0.4 * hash2(vec2(col, 3.0)));
  float seg = floor((u - uTime * sp) * uPPU / 6.0);
  float streak = hash2(vec2(col, seg));
  float density = (0.05 + 0.08 * fl + vFoot * 0.35 + uRipples) * moving;
  if (streak > 1.0 - density) wc = streak > 1.0 - density * 0.12 && fl > 0.7 ? uFoamColor : mix(wc, lite, 0.75);

  // still water: slow wave lines drifting across, broken into dashes
  if (moving < 1.0 && dith >= moving) {
    float n = vnoise(ap * 0.8 + vec2(uTime * 0.035, uTime * 0.02));
    float w = fract(n * 5.0 + uTime * 0.06);
    if (w < 0.05 + uRipples && hash2(floor(ap * uPPU / 3.0)) > 0.3) wc = mix(wc, lite, 0.7);
  }

  // rings: a koi rising, a leaf landing; a thin ring spreads and fades, a smaller one following it
  for (int i = 0; i < ${MAX_RINGS}; i++) {
    vec4 r = uRings[i];
    float age = (uTime - r.z) / 2.2;
    if (age < 0.0 || age > 1.0) continue;
    float d = length(ap - r.xy), R = r.w * sqrt(age);
    float ring = max(1.0 - abs(d - R) * uPPU, age > 0.25 ? 1.0 - abs(d - R * 0.55) * uPPU : 0.0);
    if (ring > 0.4 && hash2(floor(ap * uPPU) + floor(age * 6.0)) > age * 0.9) wc = mix(wc, lite, 0.85);
  }
  // rain: drops land all over, each a little ring that spreads and is gone within a second
  if (uRain > 0.02) {
    vec2 cc = floor(ap * 4.0);
    float h0 = hash2(cc + 31.0), per = 0.7 + h0 * 0.6, n = floor(uTime / per + h0 * 7.0), ph = fract(uTime / per + h0 * 7.0);
    vec2 ctr = (cc + 0.3 + 0.4 * vec2(hash2(cc + n * 1.7), hash2(cc + n * 2.3 + 5.0))) / 4.0;
    float R = 0.015 + ph * 0.075;
    if (hash2(cc + n * 0.91) < uRain * 0.7 && ph < 0.75 && abs(length(ap - ctr) - R) < 0.6 / uPPU) wc = mix(wc, lite, 0.7);
  }

  // glints: a few pixels twinkle in turn, drifting with the current
  vec2 gc = floor((vWPos.xz - fd * uTime * sp * 0.4 * moving) * uPPU / 2.0);
  float gh = hash2(gc + 5.3);
  if (gh > 0.988 && sin(uTime * (1.2 + gh * 6.0) + hash2(gc) * 6.283) > 0.8) wc = uFoamColor;

  // shore foam: a line along the bank that slowly creeps in and pulls back, with a wet line behind it
  float breath = sin(uTime * 0.9 + vnoise(ap * 1.3) * 6.283) * 0.06;
  float fz = 1.0 - uFoam * 0.3 + breath + (hash2(floor(ap * uPPU)) - 0.5) * 0.08;
  if (uFoam > 0.0 && vShore > fz) wc = uFoamColor;
  else if (uFoam > 0.0 && vShore > fz - 0.07 && breath < 0.0) wc = mix(wc, lite, 0.5);

  // foot of a fall: white water churning away downstream, darker just beyond
  if (vFoot > 0.0 && vSteep < 0.6) {
    float fr = hash2(floor((vWPos.xz - fd * uTime * 0.7) * uPPU * 0.5) + floor(uTime * 4.0) * 3.7 * step(0.6, vFoot));
    if (fr < vFoot * 0.85) wc = uFoamColor; else if (vFoot > 0.2) wc = mix(wc, uWaterDeep, 0.3);
  }
  // under a fall's sheet the steep surface is dark, wet rock with a few trickles (the sheet carries the water)
  if (vSteep > 0.6) {
    vec3 rock = uWaterDeep * vec3(0.55, 0.6, 0.58);
    float tc = floor(dot(vWPos.xz, fs) * uPPU);
    float tr = hash2(vec2(tc, floor((vWPos.y + uTime * 1.4) * uPPU / 4.0)));
    vec3 face = hash2(vec2(tc, 9.0)) > 0.8 && tr > 0.4 ? lite : rock;
    if (dith < smoothstep(0.6, 1.0, vSteep)) wc = face;
  }
  if (uIce > 0.0) {
    // winter: moving water stays open (darker, cooler); ice shelves grow from the banks, wider on still
    // water, and still ponds freeze over in a few broad sheets with crack lines
    bool still = length(vFlow) < 0.5;
    float shelf = sh + (vnoise(vWPos.xz * 3.0) - 0.5) * 0.25;
    bool ice = shelf > mix(1.6, still ? 0.42 : 0.7, uIce) || (still && vnoise(vWPos.xz * 0.8 + 2.0) > mix(1.2, 0.58, uIce));
    if (ice) {
      wc = vec3(0.5, 0.7, 0.76);
      if (abs(vnoise(vWPos.xz * 2.2 + 5.0) - 0.5) < 0.022) wc *= 0.8; // cracks
    } else wc *= mix(vec3(1.0), vec3(0.8, 0.9, 1.04), uIce);
  }
  diffuseColor.rgb = wc;
}`;

// tree canopies: leaf clumps a few art pixels across, painted into the albedo in world space (brighter on top)
const CLUMP_BODY = `
{
  // accent flecks ~3 art px across, gathered loosely into drifts so they read as blossom / turning leaves
  if (uAccentOn > 0.5 && uAccentShare > 0.0) {
    vec3 cell = floor(vWPos * 5.0 * uPPU / 16.0);
    float h = hash2(cell.xz + cell.y * 7.13), grp = vnoise(vWPos.xz * 1.1 + vWPos.y * 0.7);
    if (h * (0.55 + 0.9 * grp) > 1.0 - uAccentShare * 1.2) diffuseColor.rgb = uAccent * vColor;
  }
  vec3 q = vWPos * 3.2 * uPPU / 16.0;
  float n = vnoise(vec2(q.x + q.y * 0.8, q.z - q.y * 0.6)) * 0.62 + vnoise(vec2(q.x * 2.3 - q.y, q.z * 2.3 + q.y * 1.3)) * 0.38;
  n += vWNrm.y * 0.12;
  diffuseColor.rgb *= n > 0.62 ? 1.18 : (n < 0.4 ? 0.8 : 1.0);
}`;

// ground: steep faces (cliffs, steep banks) show the soil-and-rock texture instead of grass, mapped across the
// face horizontally and down from the top of the face (vLip), with a dithered seam where grass gives way
const ROCK_BODY = `
{
  vec3 rn = normalize(vWNrm);
  float steep = 1.0 - rn.y;
  float m = smoothstep(0.42, 0.56, steep);
  if (m > 0.0 && bayer4(gl_FragCoord.xy) < m) {
    float u = abs(rn.x) > abs(rn.z) ? vWPos.z : vWPos.x;
    vec2 ruv = vec2(u / 2.0, 1.0 - clamp(vLip - vWPos.y, 0.0, 3.98) / 4.0);
    diffuseColor.rgb = texture2D(uRockMap, ruv).rgb;
  }
}`;

export type Billboard = 'sphere' | 'upright' | null;
export type Settle = boolean | 'rising' | 'smooth' | 'bridge';

// ---------- settling land and building bridges (vertex chunks shared by toonMat and the bridges' shadow pass) ----------
export const SETTLE_HEAD = 'uniform sampler2D uSettleMap;\nuniform float uSettleOn;\nuniform vec2 uSettleSpan;\n';
/** Move `transformed` by the land's settle offset where `at` (an expression for the local position) stands. */
export function settleBody(settle: Settle, at: string) {
  const smooth = settle === 'smooth' || settle === 'bridge';
  return `if (uSettleOn > 0.5) { vec2 at = (modelMatrix * vec4(${at}, 1.0)).xz;
    ${smooth ? `vec2 g = at + uSettleSpan.x - 0.5, gi = floor(g), gf = g - gi;
    float s00 = texture2D(uSettleMap, (gi + 0.5) / uSettleSpan.y).r, s10 = texture2D(uSettleMap, (gi + vec2(1.5, 0.5)) / uSettleSpan.y).r;
    float s01 = texture2D(uSettleMap, (gi + vec2(0.5, 1.5)) / uSettleSpan.y).r, s11 = texture2D(uSettleMap, (gi + 1.5) / uSettleSpan.y).r;
    float rise = mix(mix(s00, s10, gf.x), mix(s01, s11, gf.x), gf.y);` : 'float rise = texture2D(uSettleMap, (at + uSettleSpan.x) / uSettleSpan.y).r;'}
    transformed.y += ${settle === 'rising' ? 'min(rise, 0.0)' : 'rise'}; }`;
}

export const BUILD_VS_HEAD = `uniform sampler2D uBuildA; uniform sampler2D uBuildB; uniform float uBuildOn; uniform float uBuildClock;
uniform float uBuildIn; uniform float uBuildOut; uniform float uBuildDrop; uniform float uBuildSquash; uniform float uBuildBand;
uniform float uBuildCalm; uniform float uBuildDamp; varying float vBuildShow; varying float vBuildCut; varying vec3 vBuildPos;
// the edit effects' settle (world/settle.ts, with TUNE.fx.damping): one squash that eases back
float buildPulse(float u) { if (u <= 0.0 || u >= 1.0) return 0.0;
  float z = clamp(uBuildDamp, 0.3, 0.99), zd = sqrt(1.0 - z * z), w = 4.0 / z, peak = atan(zd / z) / (w * zd);
  return exp(-z * w * u) * sin(w * zd * u) / (exp(-z * w * peak) * sin(w * zd * peak)); }
`;
/**
 * A bridge coming and going as a building does (world/fx), by its tiles in uBuildA/B. Arriving, it drops in from
 * uBuildDrop above, lands halfway through and settles with a slight squash about its deck. Leaving (BRIDGE_GHOST: the
 * old meshes kept a moment, drawing only the tiles that went), it dithers away from the top down (vBuildCut: the edge,
 * done per pixel). With reduced motion it only dithers in or out (vBuildShow: 0 hidden, 1 shown).
 */
export const BUILD_VS_BODY = `
  vBuildShow = 1.0; vBuildCut = 1e6;
  if (uBuildOn > 0.5) {
    vec3 bw = (modelMatrix * vec4(transformed, 1.0)).xyz;
    vec2 buv = (floor(bw.xz + uSettleSpan.x) + 0.5) / uSettleSpan.y;
    vec4 ba = texture2D(uBuildA, buv), bb = texture2D(uBuildB, buv);
    #ifdef BRIDGE_GHOST
    if (ba.y > 10.5) {
      float u = clamp((uBuildClock - ba.x) / uBuildOut, 0.0, 1.0), e = u * u * (3.0 - 2.0 * u);
      // from just over its rails down to the water (or just under the deck, on a bank)
      float top = bb.x + 0.95, bottom = min(bb.y > -50.0 ? bb.y : bb.x - 0.3, bb.x - 0.3);
      if (uBuildCalm > 0.5) vBuildShow = 1.0 - u;
      else vBuildCut = top + uBuildBand * 1.4 - (top - bottom + 2.8 * uBuildBand) * e;
    } else vBuildShow = 0.0;
    #else
    if (ba.y > 0.5 && ba.y < 10.5) {
      float u = (uBuildClock - ba.x) / uBuildIn;
      if (uBuildCalm > 0.5) vBuildShow = clamp(u, 0.0, 1.0);
      else if (u < 0.5) transformed.y += uBuildDrop * (1.0 - (u / 0.5) * (u / 0.5));
      else transformed.y += (bb.x - bw.y) * buildPulse((u - 0.5) / 0.5) * uBuildSquash;
    }
    #endif
  }
  vBuildPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`;
export const BUILD_FS_HEAD = `varying float vBuildShow; varying float vBuildCut; varying vec3 vBuildPos; uniform float uBuildBand;
float buildBayer(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i] / 16.0; }
float buildHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;
/** (the same ragged, dithered edge as objects dissolving away: see world/fx) */
export const BUILD_FS_BODY = `
  if (vBuildCut < 1e5) {
    vec3 c = floor(vBuildPos * 7.0);
    float n = buildHash(c.xz + c.y * vec2(13.1, 7.7)) - 0.5;
    if (buildBayer(gl_FragCoord.xy) >= clamp((vBuildCut - vBuildPos.y + n * uBuildBand * 0.7) / uBuildBand, 0.0, 1.0)) discard;
  }
  if (vBuildShow < 0.999 && buildBayer(gl_FragCoord.xy) >= vBuildShow) discard;`;

/** The shadow pass for bridges: it settles and builds the same way, so the shadow comes and goes with the bridge. */
export function bridgeDepthMaterial(ghost = false) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.vertexShader = (ghost ? '#define BRIDGE_GHOST\n' : '') + SETTLE_HEAD + BUILD_VS_HEAD + s.vertexShader.replace('#include <project_vertex>',
      settleBody('bridge', 'transformed') + BUILD_VS_BODY + '\n  #include <project_vertex>');
    s.fragmentShader = BUILD_FS_HEAD + s.fragmentShader.replace('void main() {', 'void main() {' + BUILD_FS_BODY);
  };
  m.customProgramCacheKey = () => `bridge-depth-${ghost}`;
  return m;
}

export interface ToonOpts {
  color?: string; map?: THREE.Texture | null; alphaTest?: number; vertexColors?: boolean;
  billboard?: Billboard; flat?: boolean; ditherScale?: number; side?: THREE.Side; water?: boolean;
  /** Paint leaf clumps into the colour (tree canopies). */
  clumps?: boolean;
  /** With clumps: sprinkle the season's accent colour as flecks. */
  accent?: boolean;
  /**
   * Rides on settling land (uSettleMap), sampled where each vertex (a billboard: its anchor) stands: grass, paths.
   * 'rising': only on land coming up into place (water: where the ground sinks, water at its new level is simply
   * uncovered as the ground goes down, as if it flowed in; lifted with the old ground it would stand above it).
   * 'smooth': blended between tile centres, for what spans tiles that don't settle themselves (a bridge's deck
   * eases from the bank that stays to the bank that moves, instead of jumping at the tile edge).
   * 'bridge': smooth, and builds itself (and comes apart) by the bridge build clock (see BUILD_VS_BODY).
   */
  settle?: Settle;
  /**
   * Sway in the wind like a tree crown (clumps always do): branches that carry a crown. Or how the kind gives in a
   * windy day (see CROWN_SWAY): `bend` (1 = a sakura), `from` (height it starts bending, default 0.8), `curve`
   * (the top bends more, for bamboo), `flutter` (leaves shiver: on for clumps, off for bare wood by default).
   */
  sway?: boolean | Sway;
  /** Billboards: gusts roll across them as bands (inami, over rice), by their aWave attribute. */
  wave?: boolean;
  /**
   * How much of the shadow tint's hue this surface takes (1 = all of it; lower keeps warm colours warm in
   * shade, e.g. bark, which otherwise turns grey under the cool blue shadow).
   */
  shadowHue?: number;
  /** Form light strength (ground): see uFormDir. */
  form?: number;
  /** Ground only: texture for steep faces (needs an aLip attribute: the height of the top of the face). */
  rock?: THREE.Texture | null;
  /** How fully snow covers it (paths: trodden, so the ground shows through). */
  snowMix?: number;
  /** Ground: snow depth comes from the island's snow map. */
  ground?: boolean;
  /** Draw the editor grid from tile-aligned UVs. The value is the number of tiles per side. */
  gridTiles?: number;
  /** Ground: faint ledge lines across steep faces at every multiple of this height (the level height), 0 = none. */
  strata?: number;
  /**
   * The path image (its size in texels): the map's alpha carries what each path pixel is (see PATH_DIRT in
   * features). Dirt lies a little below the turf: the edge toward the sun is shaded by the low bank, the far edge
   * lit; rain stands in its low spots, and snow lies thinner on the trodden middle.
   */
  pathCodes?: number;
  /** With pathCodes, drawn without a cut-out: where the path image is empty, this colour (the stairs' earth). */
  pathFallback?: string;
  /** Faceted stone: in shade, its planes still differ by how they face the open sky (0 off; about 1). */
  facets?: number;
}

export function toonMat({ color = '#ffffff', map = null, alphaTest = 0, vertexColors = false, billboard = null, flat = false, ditherScale = 1, side = THREE.FrontSide, water = false, clumps = false, accent = false, sway = false, wave = false, snowMix = 1, ground = false, shadowHue = 1, form = 0, rock = null, gridTiles = 0, strata = 0, pathCodes = 0, pathFallback, settle = false, facets = 0 }: ToonOpts = {}) {
  const m = new THREE.MeshLambertMaterial({ color, map, alphaTest, vertexColors, flatShading: flat, side });
  if (pathCodes) m.defines = { PATH_CODES: pathCodes.toFixed(1) };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.uniforms.uDitherScale = { value: ditherScale };
    s.uniforms.uAccentOn = { value: accent ? 1 : 0 };
    s.uniforms.uShadowHue = { value: shadowHue };
    s.uniforms.uForm = { value: form };
    s.uniforms.uFacetFill = { value: facets };
    s.uniforms.uLampFace = { value: billboard ? 0 : 1 };
    if (rock) s.uniforms.uRockMap = { value: rock };
    // water ices over instead; grass tufts already take the season's ground colour
    s.uniforms.uSnowable = { value: water || billboard === 'upright' ? 0 : 1 };
    // tree crowns hold snow only on their tops, so the green still shows on the sides
    s.uniforms.uSnowMix = { value: snowMix };
    s.uniforms.uSnowGround = { value: ground ? 1 : 0 };
    // share of a surface the snow covers: ground (when there's no map) nearly all, crowns their tops, the rest patchy
    s.uniforms.uSnowCover = { value: ground ? 0.9 : clumps ? (accent ? 0.78 : 0.6) : 0.55 };
    s.uniforms.uSnowUp = { value: clumps ? (accent ? 0.7 : 0.86) : 0.45 }; // pines (no accent): just the tier tops
    let vs = 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + (billboard ? BB_HEAD : '') + (water ? WATER_VHEAD : '') + s.vertexShader;
    if (billboard) vs = (wave ? WAVE_HEAD : '') + vs.replace('#include <begin_vertex>', bbBody(billboard) + (wave ? WAVE_BODY : ''));
    if (water) vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vShore = aShore; vDepth = aDepth; vFlow = aFlow; vSteep = aSteep; vFoot = aFoot;');
    if (clumps || sway) {
      const o = typeof sway === 'object' ? sway : {};
      s.uniforms.uBend = { value: o.bend ?? 1 }; s.uniforms.uSwayFrom = { value: o.from ?? 0.8 };
      s.uniforms.uCurve = { value: o.curve ?? 0 }; s.uniforms.uFlutter = { value: o.flutter ?? (clumps ? 1 : 0) };
      vs = SWAY_HEAD + vs.replace('#include <begin_vertex>', CROWN_SWAY);
    }
    if (rock) vs = 'attribute float aLip;\nvarying float vLip;\n' + vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vLip = aLip;');
    if (strata) vs = 'attribute float aRock;\nvarying float vRock;\n' + vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vRock = aRock;');
    if (gridTiles) vs = 'varying vec2 vGridUV;\n' + vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vGridUV = uv;');
    if (settle) vs = SETTLE_HEAD + (settle === 'bridge' ? BUILD_VS_HEAD : '') + vs.replace('#include <project_vertex>',
      settleBody(settle, billboard ? 'position' : 'transformed') + (settle === 'bridge' ? BUILD_VS_BODY : '') + '\n  #include <project_vertex>');
    s.vertexShader = vs.replace('#include <project_vertex>', '#include <project_vertex>\n  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    let fs = TOON_HEAD + SEE_HEAD + (water ? WATER_FHEAD : '') + s.fragmentShader.replace('#include <opaque_fragment>', TOON_BODY).replace('void main() {', 'void main() {' + SEE_BODY);
    if (settle === 'bridge') fs = BUILD_FS_HEAD + fs.replace('void main() {', 'void main() {' + BUILD_FS_BODY);
    const shadowSample = 'getShadow( directionalShadowMap[ i ], directionalLightShadow.shadowMapSize, directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, vDirectionalShadowCoord[ i ] )';
    fs = fs.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(shadowSample, `mix(1.0, ${shadowSample}, uShadowStrength)`));
    if (pathCodes) fs = fs.replace('#include <map_fragment>', '#include <map_fragment>\n  pathCode = sampledDiffuseColor.a < 0.5 ? 0.0 : floor((1.0 - sampledDiffuseColor.a) * 255.0 + 0.5);' +
      (pathFallback ? '\n  if (sampledDiffuseColor.a < 0.5) diffuseColor = vec4(uPathFallback, 1.0);' : ''));
    if (pathFallback) { s.uniforms.uPathFallback = { value: new THREE.Color(pathFallback) }; fs = 'uniform vec3 uPathFallback;\n' + fs; }
    if (pathCodes) fs = PADDY_WATER_HEAD + fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + PADDY_WATER_BODY);
    if (water) fs = '#define ON_WATER\n' + WIND_HEAD + fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + WATER_BODY);
    if (billboard && wave) fs = 'varying float vWave;\n' + fs.replace('#include <color_fragment>', '#include <color_fragment>\n  diffuseColor.rgb *= 1.0 + 0.3 * vWave;');
    if (rock) fs = 'uniform sampler2D uRockMap;\nvarying float vLip;\n' + fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + ROCK_BODY);
    if (clumps) fs = 'uniform vec3 uAccent; uniform float uAccentShare; uniform float uAccentOn;\n' + fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + CLUMP_BODY);
    if (gridTiles) {
      s.uniforms.uGridTiles = { value: gridTiles };
      fs = 'varying vec2 vGridUV;\nuniform float uGridTiles;\nuniform float uEditorGrid;\n' + fs.replace('#include <opaque_fragment>', `
  vec2 tile = vGridUV * uGridTiles;
  vec2 pixel = max(fwidth(tile), vec2(0.0001));
  vec2 line = 1.0 - smoothstep(vec2(0.15), vec2(0.85), abs(fract(tile + 0.5) - 0.5) / pixel);
  float grid = max(line.x, line.y) * smoothstep(0.25, 0.65, normalize(vWNrm).y);
  outgoingLight *= 1.0 - 0.22 * grid * uEditorGrid;
  #include <opaque_fragment>`);
    }
    if (strata) {
      // Steep ground (the faces between levels) is drawn as a cliff, worked out per art pixel in world space: a
      // dark earth band under each lip with roots hanging into it, then rock in courses and blocks (lit top edges,
      // shadowed undersides and joints, so blocks stand out of the face), mossy where the face turns from the sun,
      // with wet gullies where rain runs down and a ragged undercut shadow under the lip. Some stretches are
      // mostly rock, others mostly earth. The ground's own colour (season, damp, soil) tints all of it.
      const LH = strata.toFixed(4);
      fs = 'uniform float uStrata;\nvarying float vRock;\n' + fs.replace('#include <color_fragment>', `#include <color_fragment>
  {
    vec3 n = normalize(vWNrm);
    float steepness = smoothstep(0.35, 0.6, 1.0 - n.y);
    if (steepness > 0.0 && uStrata > 0.0) {
      vec2 side = length(n.xz) > 1e-3 ? normalize(vec2(-n.z, n.x)) : vec2(1.0, 0.0);
      float u = floor(dot(vWPos.xz, side) * uPPU) / uPPU, y = floor(vWPos.y * uPPU) / uPPU, px = 1.0 / uPPU;
      float band = floor(y / ${LH}), above = y - band * ${LH}, below = ${LH} - above; // below the lip of this level
      vec3 soil = diffuseColor.rgb, c = soil;
      // a rock plateau's face (vRock) is rock to the lip: no earth band, no roots, grey stone from its own colour
      float bare = smoothstep(0.35, 0.65, vRock);
      float rocky = max(bare, smoothstep(0.35, 0.65, vnoise(vec2(u * 0.45, band * 3.7 + 1.0))));
      float earthDepth = (0.1 + 0.07 * vnoise(vec2(u * 2.0, band * 5.1)) + 0.12 * (1.0 - rocky)) * (1.0 - bare);
      if (below < earthDepth) {
        // the earth under the turf, roots hanging into it
        c = soil * 0.78;
        float col = floor(u * uPPU), root = hash2(vec2(col, band + 7.0));
        if (root > 0.82 && below < earthDepth * (0.6 + 0.7 * hash2(vec2(col, band + 9.0)))) c = soil * 0.52;
      } else {
        // rock in rough courses broken into blocks: the bedding wavers and swells, blocks step in and out, and
        // only some joints and undersides catch a shadow, so it reads as weathered rock rather than masonry
        float h = above + 0.03 * band + 0.035 * (vnoise(vec2(u * 2.7, band * 1.3)) - 0.5);
        h += 0.03 * sin(h * 23.0 + band * 1.7); // courses of varying thickness
        float courseH = 0.13, ci = floor(h / courseH), cy = h - ci * courseH;
        float blockL = 0.2 + 0.4 * hash2(vec2(ci, band + 5.0)), shift = hash2(vec2(ci, band + 11.0)) * blockL;
        float bi = floor((u + shift) / blockL), bx = u + shift - bi * blockL, tone = hash2(vec2(bi, ci + band * 17.0));
        float proud = hash2(vec2(bi + 3.0, ci + band * 7.0)); // how far this block stands out of the face
        vec3 stone = mix(mix(vec3(0.2, 0.19, 0.165), soil, 0.35), soil * 0.95, bare) * (0.82 + 0.36 * tone);
        c = mix(soil * (0.9 + 0.2 * tone), stone, rocky);
        bool topEdge = proud > 0.35 && cy > courseH - 1.5 * px, under = proud > 0.45 && cy < (1.0 + 2.0 * proud) * px;
        bool joint = hash2(vec2(bi, ci + 29.0)) > 0.35 && bx < px;
        if (topEdge) c *= 1.12 + 0.12 * proud;
        if (under) c *= 0.66; else if (joint) c *= 0.75;
        // moss on block tops and in the joints, more on faces turned from the sun and toward the foot
        float shade = 0.5 - 0.5 * dot(normalize(n.xz + 1e-4), uFormDir);
        float mossy = vnoise(vec2(u * 3.0, y * 3.0 + band)) + shade * 0.35;
        mossy -= 0.12 * bare; // bare rock dries out: less moss
        if ((topEdge || joint) && mossy > 0.78) c = vec3(0.12, 0.18, 0.07) * (0.9 + 0.3 * tone);
        else if (mossy > 0.93 && hash2(floor(vec2(u, y) * uPPU)) > 0.4) c = vec3(0.1, 0.15, 0.06);
      }
      // bare rock greyer and a touch cooler than earth, so a sunlit face stays grey stone rather than warming to
      // sand under a low warm sun (the palette takes a faintly warm grey to beige and ochre)
      c = mix(c, vec3(dot(c, vec3(0.3, 0.59, 0.11))), 0.55 * bare);
      c *= mix(vec3(1.0), vec3(0.92, 0.97, 1.08), bare);
      // (a rock face stands mostly behind its blocks: darker, so the joints between them read as gaps)
      c *= 1.0 - 0.28 * bare;
      // wet gullies where rain runs down the face, darker toward its foot (on bare rock instead: dark streaks where
      // water runs off the lip, each its own length, fading as it goes down; and lichen, pale or rusty, in patches
      // on the drier, sunnier faces)
      float gully = vnoise(vec2(u * 2.6, band * 2.3 + 4.0));
      if (gully > 0.78) c *= 1.0 - 0.28 * smoothstep(0.78, 0.9, gully) * (0.4 + 0.6 * below / ${LH}) * (1.0 - bare);
      if (bare > 0.0) {
        float sc = floor(u * 9.0), sx = u * 9.0 - sc, streak = hash2(vec2(sc, band + 41.0));
        float len = ${LH} * (0.25 + 0.75 * hash2(vec2(sc, band + 43.0)));
        float wide = 0.25 + 0.5 * hash2(vec2(sc, band + 47.0)), edgeU = abs(sx - 0.5) * 2.0;
        if (streak > 0.72 && below < len && edgeU < wide + 0.25 * vnoise(vec2(u * 30.0, y * 12.0))) c *= 1.0 - 0.3 * bare * (1.0 - below / len);
        float sunny = 0.5 + 0.5 * dot(normalize(n.xz + 1e-4), uFormDir), lich = vnoise(vec2(u * 4.0 + 7.0, y * 4.0 + band));
        if (lich > 0.74 - 0.08 * sunny && hash2(floor(vec2(u, y) * uPPU)) > 0.3)
          c = mix(c, hash2(vec2(floor(u * 2.0), band + 53.0)) > 0.8 ? vec3(0.62, 0.42, 0.26) : vec3(0.68, 0.68, 0.55), 0.55 * bare);
      }
      // the turf overhangs the lip a little: a ragged shadow just under it
      if (bare < 0.5 && below < 0.035 + 0.03 * hash2(vec2(floor(u * uPPU / 2.0), band))) c *= 0.55;
      // the old ledge line at each level's foot still marks the levels
      float ledge = 1.0 - smoothstep(0.02, 0.045, above);
      c *= 1.0 + 0.2 * ledge;
      diffuseColor.rgb = mix(diffuseColor.rgb, c, steepness * min(1.0, uStrata));
    }
  }`);
    }
    s.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `toon-${billboard}-${ditherScale}-${water}-${clumps}-${sway}-${wave}-${!!rock}-${!!gridTiles}-${strata}-${pathCodes}-${!!pathFallback}-${settle}`;
  // what merging objects (world/batch.ts) needs to know: a crown that bends reads its tree's place from its
  // vertices; a camera-facing card can't be merged at all
  m.userData.sway = !!(clumps || sway);
  if (billboard) m.userData.batch = false;
  return m;
}

const swayBatched = new WeakMap<THREE.Material, THREE.Material>();
/**
 * The same material for crowns merged with others (world/batch.ts): it bends each by the place and scale its
 * vertices carry (aSwayO), and shares the original's colour, so a season's recolouring reaches both.
 */
export function batchedSway(m: THREE.MeshLambertMaterial): THREE.Material {
  let v = swayBatched.get(m) as THREE.MeshLambertMaterial | undefined;
  if (!v) {
    v = m.clone();
    v.color = m.color; v.emissive = m.emissive;
    v.defines = { ...m.defines, SWAY_BATCHED: '' };
    v.onBeforeCompile = (s, r) => m.onBeforeCompile(s, r);
    v.customProgramCacheKey = () => m.customProgramCacheKey() + '-batched';
    swayBatched.set(m, v);
  }
  return v;
}

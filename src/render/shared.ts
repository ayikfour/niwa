import * as THREE from 'three';

/** One world unit = one tile = 16 art pixels, always. */
export const PPU = 16;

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

/** Lamps and lit windows that cast light pools at night (nearest to the camera's view win). */
export const MAX_LAMPS = 32;

// ---------- uniforms shared by every toon material ----------
export const U = {
  uTime: { value: 0 }, uSway: { value: 0 },
  uT1: { value: 0.72 }, uT2: { value: 1.1 }, uT3: { value: 1.6 }, uHalfMix: { value: 0.55 }, uDither: { value: 0.14 },
  uShadowTint: { value: new THREE.Vector3() }, uHighTint: { value: new THREE.Vector3() },
  uCloud: { value: 0 }, uCloudScale: { value: 0.12 }, uCloudSpeed: { value: 0.35 },
  uWaterDeep: { value: new THREE.Vector3() }, uWaterMid: { value: new THREE.Vector3() }, uWaterShallow: { value: new THREE.Vector3() }, uFoamColor: { value: new THREE.Vector3(1, 1, 1) },
  uShoreBands: { value: new THREE.Vector2(0.45, 0.8) }, uRipples: { value: 0.05 }, uFoam: { value: 0.6 }, uFlowSpeed: { value: 0.5 }, uIce: { value: 0 },
  // time of day: a tint over every lit surface, and warm light pools around lamps and windows at night
  uTint: { value: new THREE.Vector3(1, 1, 1) }, uNight: { value: 0 },
  uLamps: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4()) }, uLampCount: { value: 0 },
  uLampColor: { value: new THREE.Vector3(1.0, 0.7, 0.36) },
  // winter: snow settles on up-facing surfaces
  uSnow: { value: 0 }, uSnowColor: { value: new THREE.Vector3(0.86, 0.9, 0.95) },
  // calm prototype: the season's accent (blossom, autumn reds) as small flecks on solid canopies
  uAccent: { value: new THREE.Vector3(1, 1, 1) }, uAccentShare: { value: 0 },
};

export const NOISE = `
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i] / 16.0; }
`;

const TOON_HEAD = `varying vec3 vWPos; varying vec3 vWNrm;
uniform vec3 uTint; uniform float uNight; uniform vec4 uLamps[${MAX_LAMPS}]; uniform int uLampCount; uniform vec3 uLampColor;
uniform float uSnow; uniform vec3 uSnowColor; uniform float uSnowable;
uniform vec3 uShadowTint; uniform vec3 uHighTint; uniform float uDither; uniform float uDitherScale;
uniform float uT1; uniform float uT2; uniform float uT3; uniform float uHalfMix;
uniform float uCloud; uniform float uCloudScale; uniform float uCloudSpeed; uniform float uTime;
${NOISE}`;

// Banded, hue-shifted lighting: luminance of the lit result picks one of four bands.
const TOON_BODY = `
{
  float base = max(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)), 1e-4);
  float L = dot(outgoingLight, vec3(0.299, 0.587, 0.114)) / base;
  if (uCloud > 0.0) {
    vec2 q = vWPos.xz * uCloudScale + vec2(uTime * uCloudSpeed, uTime * uCloudSpeed * 0.4);
    float n = vnoise(q) * 0.65 + vnoise(q * 2.1 + 7.0) * 0.35;
    L *= 1.0 - uCloud * smoothstep(0.5, 0.64, n);
  }
  L += (bayer4(gl_FragCoord.xy) - 0.47) * uDither * uDitherScale;
  vec3 c = diffuseColor.rgb;
  // snow: patchy on gentle slopes, solid on flat tops
  if (uSnow > 0.0 && uSnowable > 0.5) {
    float up = vWNrm.y, n = vnoise(vWPos.xz * 3.1) * 0.6 + vnoise(vWPos.xz * 9.0 + 3.0) * 0.4;
    if (up > 0.45 && n < uSnow * (0.35 + up * 0.75) - 0.08) c = uSnowColor;
  }
  vec3 albedo = c;
  if (L < uT1) c *= uShadowTint;
  else if (L < uT2) c *= mix(uShadowTint, vec3(1.0), uHalfMix);
  else if (L >= uT3) c *= uHighTint;
  c *= uTint;
  // lamp light: a few hard-edged steps, dithered between them, like hand-painted light pools
  if (uNight > 0.01) {
    float g = 0.0;
    for (int i = 0; i < ${MAX_LAMPS}; i++) {
      if (i >= uLampCount) break;
      vec4 l = uLamps[i];
      g += max(0.0, 1.0 - distance(vWPos, l.xyz) / l.w);
    }
    float q = floor(min(g, 1.0) * 3.0 + bayer4(gl_FragCoord.xy) * 0.95) / 3.0;
    c += albedo * uLampColor * q * uNight * 1.25;
  }
  outgoingLight = c;
}
#include <opaque_fragment>`;

const BB_HEAD = 'attribute vec2 aCorner;\nattribute float aSway;\nuniform float uTime;\nuniform float uSway;\n';
const bbBody = (type: string) => `
  vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  ${type === 'upright' ? 'camR = normalize(vec3(camR.x, 0.0, camR.z)); camU = vec3(0.0, 1.0, 0.0);' : ''}
  vec3 transformed = position + camR * aCorner.x + camU * aCorner.y;
  transformed.xz += vec2(sin(uTime * 1.7 + position.x * 0.9 + position.z * 0.7), cos(uTime * 1.3 + position.z)) * 0.045 * aSway * uSway;`;

// water: colour bands by distance to the shore, ripples drifting with the flow, shore foam, sparkles (from the lab)
const WATER_VHEAD = 'attribute float aShore;\nattribute vec2 aFlow;\nvarying float vShore;\nvarying vec2 vFlow;\n';
const WATER_FHEAD = `varying float vShore; varying vec2 vFlow;
uniform vec3 uWaterDeep; uniform vec3 uWaterMid; uniform vec3 uWaterShallow; uniform vec3 uFoamColor;
uniform vec2 uShoreBands; uniform float uRipples; uniform float uFoam; uniform float uFlowSpeed; uniform float uIce;
`;
const WATER_BODY = `
{
  float sh = vShore + (bayer4(gl_FragCoord.xy) - 0.5) * 0.16;
  vec3 wc = sh < uShoreBands.x ? uWaterDeep : (sh < uShoreBands.y ? uWaterMid : uWaterShallow);
  vec2 p = vWPos.xz - vFlow * uTime * uFlowSpeed;
  if (hash2(floor(p * vec2(16.0 / 3.0, 16.0))) > 1.0 - uRipples) wc = mix(wc, uWaterShallow * 1.2 + 0.04, 0.75);
  if (hash2(floor(vWPos.xz * 16.0) + floor(uTime * 2.0) * 13.1) > 0.996) wc = uFoamColor;
  float fz = 1.0 - uFoam * 0.3 + (hash2(floor(vWPos.xz * 16.0) + floor(uTime * 3.0) * 7.3) - 0.5) * 0.14;
  if (uFoam > 0.0 && vShore > fz) wc = uFoamColor;
  wc = mix(wc, vec3(0.62, 0.74, 0.8), uIce * 0.55);
  diffuseColor.rgb = wc;
}`;

// calm prototype: leaf clumps a few art pixels across, painted into the albedo in world space (brighter on top)
const CLUMP_BODY = `
{
  // accent flecks ~3 art px across, gathered loosely into drifts so they read as blossom / turning leaves
  if (uAccentOn > 0.5 && uAccentShare > 0.0) {
    vec3 cell = floor(vWPos * 5.0);
    float h = hash2(cell.xz + cell.y * 7.13), grp = vnoise(vWPos.xz * 1.1 + vWPos.y * 0.7);
    if (h * (0.55 + 0.9 * grp) > 1.0 - uAccentShare * 1.2) diffuseColor.rgb = uAccent * vColor;
  }
  vec3 q = vWPos * 3.2;
  float n = vnoise(vec2(q.x + q.y * 0.8, q.z - q.y * 0.6)) * 0.62 + vnoise(vec2(q.x * 2.3 - q.y, q.z * 2.3 + q.y * 1.3)) * 0.38;
  n += vWNrm.y * 0.12;
  diffuseColor.rgb *= n > 0.62 ? 1.18 : (n < 0.4 ? 0.8 : 1.0);
}`;

export type Billboard = 'sphere' | 'upright' | null;
export interface ToonOpts {
  color?: string; map?: THREE.Texture | null; alphaTest?: number; vertexColors?: boolean;
  billboard?: Billboard; flat?: boolean; ditherScale?: number; side?: THREE.Side; water?: boolean;
  /** Paint leaf clumps into the colour (calm prototype foliage). */
  clumps?: boolean;
  /** With clumps: sprinkle the season's accent colour as flecks. */
  accent?: boolean;
}

export function toonMat({ color = '#ffffff', map = null, alphaTest = 0, vertexColors = false, billboard = null, flat = false, ditherScale = 1, side = THREE.FrontSide, water = false, clumps = false, accent = false }: ToonOpts = {}) {
  const m = new THREE.MeshLambertMaterial({ color, map, alphaTest, vertexColors, flatShading: flat, side });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.uniforms.uDitherScale = { value: ditherScale };
    s.uniforms.uAccentOn = { value: accent ? 1 : 0 };
    // water ices over instead; grass tufts already take the season's ground colour
    s.uniforms.uSnowable = { value: water || billboard === 'upright' ? 0 : 1 };
    let vs = 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + (billboard ? BB_HEAD : '') + (water ? WATER_VHEAD : '') + s.vertexShader;
    if (billboard) vs = vs.replace('#include <begin_vertex>', bbBody(billboard));
    if (water) vs = vs.replace('#include <begin_vertex>', '#include <begin_vertex>\n  vShore = aShore; vFlow = aFlow;');
    s.vertexShader = vs.replace('#include <project_vertex>', '#include <project_vertex>\n  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\n  vWNrm = normalize(mat3(modelMatrix) * objectNormal);');
    let fs = TOON_HEAD + (water ? WATER_FHEAD : '') + s.fragmentShader.replace('#include <opaque_fragment>', TOON_BODY);
    if (water) fs = fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + WATER_BODY);
    if (clumps) fs = 'uniform vec3 uAccent; uniform float uAccentShare; uniform float uAccentOn;\n' + fs.replace('#include <color_fragment>', '#include <color_fragment>\n' + CLUMP_BODY);
    s.fragmentShader = fs;
  };
  m.customProgramCacheKey = () => `toon-${billboard}-${ditherScale}-${water}-${clumps}`;
  return m;
}

export function bbDepthMat(map: THREE.Texture, type: Exclude<Billboard, null>) {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5, side: THREE.DoubleSide });
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = U.uTime; s.uniforms.uSway = U.uSway;
    s.vertexShader = BB_HEAD + s.vertexShader.replace('#include <begin_vertex>', bbBody(type));
  };
  m.customProgramCacheKey = () => `bbdepth-${type}`;
  return m;
}

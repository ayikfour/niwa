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

// ---------- uniforms shared by every toon material ----------
export const U = {
  uTime: { value: 0 }, uSway: { value: 0 },
  uT1: { value: 0.72 }, uT2: { value: 1.1 }, uT3: { value: 1.6 }, uHalfMix: { value: 0.55 }, uDither: { value: 0.14 },
  uShadowTint: { value: new THREE.Vector3() }, uHighTint: { value: new THREE.Vector3() },
  uCloud: { value: 0 }, uCloudScale: { value: 0.12 }, uCloudSpeed: { value: 0.35 },
  uWaterDeep: { value: new THREE.Vector3() }, uWaterMid: { value: new THREE.Vector3() }, uWaterShallow: { value: new THREE.Vector3() }, uFoamColor: { value: new THREE.Vector3(1, 1, 1) },
  uShoreBands: { value: new THREE.Vector2(0.45, 0.8) }, uRipples: { value: 0.05 }, uFoam: { value: 0.6 }, uFlowSpeed: { value: 0.5 }, uIce: { value: 0 },
};

export const NOISE = `
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
float bayer4(vec2 p){ ivec2 q = ivec2(mod(p, 4.0)); int i = q.x + q.y * 4;
  float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[i] / 16.0; }
`;

const TOON_HEAD = `varying vec3 vWPos;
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
  if (L < uT1) c *= uShadowTint;
  else if (L < uT2) c *= mix(uShadowTint, vec3(1.0), uHalfMix);
  else if (L >= uT3) c *= uHighTint;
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

export type Billboard = 'sphere' | 'upright' | null;
export interface ToonOpts {
  color?: string; map?: THREE.Texture | null; alphaTest?: number; vertexColors?: boolean;
  billboard?: Billboard; flat?: boolean; ditherScale?: number; side?: THREE.Side;
}

export function toonMat({ color = '#ffffff', map = null, alphaTest = 0, vertexColors = false, billboard = null, flat = false, ditherScale = 1, side = THREE.FrontSide }: ToonOpts = {}) {
  const m = new THREE.MeshLambertMaterial({ color, map, alphaTest, vertexColors, flatShading: flat, side });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, U);
    s.uniforms.uDitherScale = { value: ditherScale };
    let vs = 'varying vec3 vWPos;\n' + (billboard ? BB_HEAD : '') + s.vertexShader;
    if (billboard) vs = vs.replace('#include <begin_vertex>', bbBody(billboard));
    s.vertexShader = vs.replace('#include <project_vertex>', '#include <project_vertex>\n  vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = TOON_HEAD + s.fragmentShader.replace('#include <opaque_fragment>', TOON_BODY);
  };
  m.customProgramCacheKey = () => `toon-${billboard}-${ditherScale}`;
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

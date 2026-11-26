import * as THREE from 'three';

/** Most colours the post pass can snap to. */
export const MAX_PAL = 96;

import { PALETTE, PALETTE_RAMPS } from './paletteData';
import type { Look } from './look';
export { PALETTE } from './paletteData';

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
export const PALETTE_COUNT = PALETTE.length;
const pad = (a: THREE.Vector3[]) => [...a, ...Array.from({ length: MAX_PAL - a.length }, () => new THREE.Vector3())];
export const PALETTE_LAB = pad(PALETTE.map(oklab));
export const PALETTE_RGB = pad(PALETTE.map(rgb));

/** Colour families adjust output ramps, retaining each colour's place in the indexed palette. */
export function tunedPalette(look: Pick<Look, 'paletteColors' | 'familyAdjustments'>): string[] {
  const colors = PALETTE.map((fallback, i) => /^#[\da-f]{6}$/i.test(look.paletteColors[i] ?? '') ? look.paletteColors[i] : fallback);
  const c = new THREE.Color(), hsl = { h: 0, s: 0, l: 0 };
  for (const ramp of PALETTE_RAMPS) {
    if (!ramp.family) continue;
    const a = look.familyAdjustments[ramp.family];
    if (!a || (!a.hue && !a.saturation && !a.lightness)) continue;
    for (let i = ramp.start; i < ramp.start + ramp.count; i++) {
      c.set(colors[i]).getHSL(hsl, THREE.SRGBColorSpace);
      c.setHSL(hsl.h + a.hue / 360, THREE.MathUtils.clamp(hsl.s + a.saturation, 0, 1), THREE.MathUtils.clamp(hsl.l + a.lightness, 0, 1), THREE.SRGBColorSpace);
      colors[i] = `#${c.getHexString()}`;
    }
  }
  return colors;
}

let paletteKey = PALETTE.join('');
let lastColors: string[] | null = null, lastFamilies: Look['familyAdjustments'] | null = null;
export function setPalette(look: Pick<Look, 'paletteColors' | 'familyAdjustments'>) {
  if (look.paletteColors === lastColors && look.familyAdjustments === lastFamilies) return;
  lastColors = look.paletteColors; lastFamilies = look.familyAdjustments;
  const colors = tunedPalette(look), key = colors.join('');
  if (key === paletteKey) return;
  paletteKey = key;
  // Keep matching against the original ramps: changing a foliage stop should recolour that stop,
  // rather than make its pixels jump to an unrelated family. Only the output colours change.
  colors.forEach((hex, i) => PALETTE_RGB[i].copy(rgb(hex)));
}

// ---------- lookup table ----------
/** Grid levels per channel of the palette lookup table. */
export const LUT_N = 64;
/**
 * The palette match, precomputed for every colour on a LUT_N³ grid (sRGB, as the post pass sees it): the
 * nearest entry, the second nearest and how far between them (0 = on the nearest, 0.5 = halfway), with hue
 * and colourfulness weighted twice lightness so muted colours don't fall onto the greys. Laid out as a
 * (LUT_N·LUT_N) × LUT_N texture: x = r + b·LUT_N, y = g. One texture read replaces a search over the whole
 * palette per art pixel. Built once on the GPU (a JS loop over 262k colours × the palette takes ~1 s).
 */
const lutRT = new THREE.WebGLRenderTarget(LUT_N * LUT_N, LUT_N, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: false });
export const PALETTE_LUT = lutRT.texture;
let lutBuilt = false;
const lutMat = new THREE.ShaderMaterial({
  uniforms: { uPal: { value: PALETTE_LAB }, uCount: { value: PALETTE_COUNT } },
  vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: `uniform vec3 uPal[${MAX_PAL}]; uniform int uCount;
    vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
    void main(){
      vec2 p = floor(gl_FragCoord.xy);
      vec3 c = toLin(vec3(mod(p.x, ${LUT_N}.0), p.y, floor(p.x / ${LUT_N}.0)) / ${LUT_N - 1}.0);
      vec3 lms = pow(max(vec3(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b,
                              0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b,
                              0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b), 0.0), vec3(1.0 / 3.0));
      vec3 lab = vec3(0.2104542553 * lms.x + 0.7936177850 * lms.y - 0.0040720468 * lms.z,
                      1.9779984951 * lms.x - 2.4285922050 * lms.y + 0.4505937099 * lms.z,
                      0.0259040371 * lms.x + 0.7827717662 * lms.y - 0.8086757660 * lms.z);
      float d1 = 1e9, d2 = 1e9; int i1 = 0, i2 = 0;
      for (int i = 0; i < ${MAX_PAL}; i++) {
        if (i >= uCount) break;
        vec3 e = uPal[i] - lab; e.yz *= 2.0;
        float d = dot(e, e);
        if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = i; } else if (d < d2) { d2 = d; i2 = i; }
      }
      float t = sqrt(d1) / max(sqrt(d1) + sqrt(d2), 1e-5);
      gl_FragColor = vec4(float(i1) / 255.0, float(i2) / 255.0, t, 1.0);
    }`,
});
const lutScene = new THREE.Scene(), lutCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
lutScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lutMat));
/** Build the stable palette-index lookup once; edited ramps only update its output colours. */
export function ensurePaletteLut(renderer: THREE.WebGLRenderer) {
  if (lutBuilt) return;
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(lutRT); renderer.render(lutScene, lutCamera); renderer.setRenderTarget(prev);
  lutBuilt = true;
}

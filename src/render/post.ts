import * as THREE from 'three';
import { NOISE, U, lin, srgb } from './shared';
import { MAX_PAL, PALETTE_COUNT, PALETTE_LAB, PALETTE_RGB } from './palette';

/** Everything that shapes the final look. This is the daytime light; the clock blends dawn, dusk and night over it (see world/sky). */
export interface Look {
  sunAzimuth: number; sunElevation: number; sunIntensity: number; ambient: number; shadows: boolean;
  shadowBand: number; halfBand: number; highlightBand: number; halfMix: number;
  shadowColor: string; highlightColor: string; highlightBoost: number; dither: number;
  edges: boolean; edgeThreshold: number; rim: number; rimColor: string; outline: number; outlineColor: string;
  shafts: number; shaftAngle: number; shaftWidth: number; shaftSpeed: number;
  clouds: number; cloudScale: number; cloudSpeed: number;
  exposure: number; saturation: number; contrast: number; gain: string; lift: string; posterize: number; background: string;
  waterDeep: string; waterMid: string; waterShallow: string; foamColor: string;
  shoreBand1: number; shoreBand2: number; foam: number; ripples: number; flowSpeed: number;
  /** Split toning: shadows lean toward one hue, highlights toward another (0 = off). */
  tone: number; toneShadow: string; toneHigh: string;
  /** Snap every pixel to the fixed palette, dithering between the two nearest entries near their midpoint. */
  palette: boolean; paletteDither: number;
  /** Shadow-map filter radius in texels: wide, so shadow edges fade (the banding and dither turn the fade into steps). */
  shadowSoftness: number;
}

// The calm look: muted-but-rich colour locked to a fixed palette, cool soft shadows, no bright rim.
export const DEFAULT_LOOK: Look = {
  sunAzimuth: 120, sunElevation: 55, sunIntensity: 1.25, ambient: 0.42, shadows: true, shadowSoftness: 22,
  shadowBand: 0.72, halfBand: 1.10, highlightBand: 1.60, halfMix: 0.55,
  shadowColor: '#8ea3c6', highlightColor: '#fff3cc', highlightBoost: 1.18, dither: 0.22,
  edges: true, edgeThreshold: 0.35, rim: 0, rimColor: '#ffffe6', outline: 0.8, outlineColor: '#6f7590',
  shafts: 0.15, shaftAngle: 62, shaftWidth: 26, shaftSpeed: 0.25,
  clouds: 0.3, cloudScale: 0.12, cloudSpeed: 0.35,
  exposure: 0.94, saturation: 0.9, contrast: 1.04, gain: '#fffbea', lift: '#06090a', posterize: 0, background: '#15191a',
  waterDeep: '#2f6f7a', waterMid: '#3f8f93', waterShallow: '#74b6aa', foamColor: '#e3efe9',
  shoreBand1: 0.45, shoreBand2: 0.8, foam: 0.6, ripples: 0.05, flowSpeed: 0.5,
  tone: 0.25, toneShadow: '#5f8f99', toneHigh: '#efe3c2', palette: true, paletteDither: 0.4,
};

/**
 * Two passes. The art pass runs once per art pixel: edges, light shafts, grading, toning and the palette lock
 * (by far the most expensive part, so it must not run per screen pixel). The upscale pass then shows the
 * art image pixel-perfect with a sub-pixel offset for smooth panning.
 */
export function createPost(rt: THREE.WebGLRenderTarget) {
  const art = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: false });
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: rt.texture }, tDepth: { value: rt.depthTexture }, uRes: { value: new THREE.Vector2() }, uScreen: { value: new THREE.Vector2() },
      uOffset: { value: new THREE.Vector2() }, uScale: { value: 4 }, uDpr: { value: 1 }, uTime: U.uTime,
      uEdges: { value: 1 }, uEdge: { value: 0.35 / 300 }, uRim: { value: 0.15 }, uRimColor: { value: new THREE.Vector3(1, 1, 0.9) },
      uOutline: { value: 1 }, uOutlineColor: { value: new THREE.Vector3(0.66, 0.68, 0.76) },
      uShafts: { value: 0.3 }, uShaftDir: { value: new THREE.Vector2(1, 0) }, uShaftWidth: { value: 26 }, uShaftSpeed: { value: 0.25 },
      uExposure: { value: 1 }, uSat: { value: 1 }, uContrast: { value: 1 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uPosterize: { value: 0 }, uBg: { value: new THREE.Vector3() }, uBgAlpha: { value: 1 },
      uTone: { value: 0 }, uToneShadow: { value: new THREE.Vector3(1, 1, 1) }, uToneHigh: { value: new THREE.Vector3(1, 1, 1) },
      uPal: { value: PALETTE_LAB }, uPalRgb: { value: PALETTE_RGB }, uPalCount: { value: PALETTE_COUNT }, uPalOn: { value: 0 }, uPalDither: { value: 0.6 },
    },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${NOISE}
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uRes; uniform vec2 uScreen; uniform vec2 uOffset;
      uniform float uScale; uniform float uDpr; uniform float uTime;
      uniform float uEdges; uniform float uEdge; uniform float uRim; uniform vec3 uRimColor; uniform float uOutline; uniform vec3 uOutlineColor;
      uniform float uShafts; uniform vec2 uShaftDir; uniform float uShaftWidth; uniform float uShaftSpeed;
      uniform float uExposure; uniform float uSat; uniform float uContrast; uniform vec3 uLift; uniform vec3 uGain; uniform float uPosterize; uniform vec3 uBg; uniform float uBgAlpha;
      uniform float uTone; uniform vec3 uToneShadow; uniform vec3 uToneHigh;
      uniform vec3 uPal[${MAX_PAL}]; uniform vec3 uPalRgb[${MAX_PAL}]; uniform int uPalCount; uniform float uPalOn; uniform float uPalDither;
      float D(vec2 p){ return texture2D(tDepth, (p + 0.5) / uRes).r; }
      vec3 toLin(vec3 c){ return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
      vec3 oklab(vec3 c){
        c = toLin(clamp(c, 0.0, 1.0));
        vec3 lms = vec3(0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b,
                        0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b,
                        0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b);
        lms = pow(max(lms, 0.0), vec3(1.0 / 3.0));
        return vec3(0.2104542553 * lms.x + 0.7936177850 * lms.y - 0.0040720468 * lms.z,
                    1.9779984951 * lms.x - 2.4285922050 * lms.y + 0.4505937099 * lms.z,
                    0.0259040371 * lms.x + 0.7827717662 * lms.y - 0.8086757660 * lms.z);
      }
      void main(){
        vec2 px = floor(gl_FragCoord.xy); // one fragment per art pixel
        vec4 src = texture2D(tColor, (px + 0.5) / uRes);
        if (src.a < 0.01) { gl_FragColor = vec4(uBg, uBgAlpha); return; }
        vec3 c = pow(max(src.rgb * uExposure, 0.0), vec3(1.0 / 2.2));
        if (uEdges > 0.5) {
          float d = D(px);
          float dUp = D(px + vec2(0.0, 1.0)), dDn = D(px - vec2(0.0, 1.0)), dL = D(px - vec2(1.0, 0.0)), dR = D(px + vec2(1.0, 0.0));
          if (dUp - d > uEdge) c = c * (1.0 + uRim * uRimColor) + uRim * 0.15;
          else if (max(max(dDn, dL), dR) - d > uEdge) c *= mix(vec3(1.0), uOutlineColor, uOutline);
        }
        if (uShafts > 0.0) {
          float q = dot(px, uShaftDir) / uShaftWidth;
          float s = vnoise(vec2(q + uTime * uShaftSpeed, 0.5)) * 0.7 + vnoise(vec2(q * 2.3 - uTime * uShaftSpeed * 0.6, 3.5)) * 0.3;
          float mask = smoothstep(0.55, 0.85, s) * uShafts;
          if (bayer4(px) < mask) c = c * vec3(1.1, 1.09, 1.0) + vec3(0.035, 0.03, 0.012);
        }
        c = c * uGain + uLift * (1.0 - c);
        float l = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(l), c, uSat);
        c = (c - 0.5) * uContrast + 0.5;
        if (uTone > 0.0) {
          // tints normalised to unit brightness, so toning shifts hue without darkening
          float lt = dot(clamp(c, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
          vec3 ts = uToneShadow / max(dot(uToneShadow, vec3(0.299, 0.587, 0.114)), 1e-3);
          vec3 th = uToneHigh / max(dot(uToneHigh, vec3(0.299, 0.587, 0.114)), 1e-3);
          c = mix(c, c * mix(ts, th, smoothstep(0.15, 0.75, lt)), uTone);
        }
        if (uPosterize > 1.5) c = floor(c * uPosterize + bayer4(px) * 0.999) / uPosterize;
        if (uPalOn > 0.5) {
          // nearest two palette colours in OKLab; ordered dither picks between them by how close each is
          vec3 lab = oklab(c);
          float d1 = 1e9, d2 = 1e9; int i1 = 0, i2 = 0;
          for (int i = 0; i < ${MAX_PAL}; i++) {
            if (i >= uPalCount) break;
            vec3 e = uPal[i] - lab; e.yz *= 2.0; // keep hue and colourfulness, so muted colours don't fall onto the greys
            float d = dot(e, e);
            if (d < d1) { d2 = d1; i2 = i1; d1 = d; i1 = i; } else if (d < d2) { d2 = d; i2 = i; }
          }
          // t: 0 = exactly the nearest colour, 0.5 = halfway to the second. Only colours near halfway dither,
          // so flat areas stay one clean colour and the checker appears only along transitions.
          float t = sqrt(d1) / max(sqrt(d1) + sqrt(d2), 1e-5);
          float p = smoothstep(0.5 - 0.5 * uPalDither, 0.5, t) * 0.5;
          int k = (bayer4(px) < p) ? i2 : i1;
          c = uPalRgb[k];
        }
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  // upscale: shares the camera rig's uniforms with the art pass
  const u = mat.uniforms;
  const up = new THREE.ShaderMaterial({
    uniforms: { tArt: { value: art.texture }, uRes: u.uRes, uScreen: u.uScreen, uOffset: u.uOffset, uScale: u.uScale, uDpr: u.uDpr },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tArt; uniform vec2 uRes; uniform vec2 uScreen; uniform vec2 uOffset; uniform float uScale; uniform float uDpr;
      void main(){
        vec2 css = gl_FragCoord.xy / uDpr;
        vec2 px = floor((css - uScreen * 0.5) / uScale + uRes * 0.5 + uOffset);
        gl_FragColor = texture2D(tArt, (px + 0.5) / uRes);
      }`,
  });
  const quad = new THREE.PlaneGeometry(2, 2), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const artScene = new THREE.Scene(), scene = new THREE.Scene();
  artScene.add(new THREE.Mesh(quad, mat)); scene.add(new THREE.Mesh(quad, up));
  return {
    /** The art pass material: the look and the camera rig write its uniforms. */
    mat,
    /** Run both passes onto the screen. */
    render(renderer: THREE.WebGLRenderer) {
      this.renderArt(renderer);
      renderer.setRenderTarget(null); renderer.render(scene, camera);
    },
    /** Only the art pass: the finished image at art resolution (used for the build menu's thumbnails). */
    renderArt(renderer: THREE.WebGLRenderer) {
      if (art.width !== rt.width || art.height !== rt.height) art.setSize(rt.width, rt.height);
      renderer.setRenderTarget(art); renderer.render(artScene, camera);
      return art;
    },
  };
}

export function applyLook(P: Look, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, post: THREE.ShaderMaterial, center: THREE.Vector3) {
  const u = post.uniforms;
  const az = THREE.MathUtils.degToRad(P.sunAzimuth), el = THREE.MathUtils.degToRad(P.sunElevation);
  sun.position.set(center.x + Math.cos(el) * Math.sin(az) * 40, Math.sin(el) * 40, center.z + Math.cos(el) * Math.cos(az) * 40);
  sun.target.position.copy(center);
  sun.intensity = Math.PI * P.sunIntensity; hemi.intensity = Math.PI * P.ambient;
  sun.castShadow = P.shadows; sun.shadow.radius = P.shadowSoftness;
  U.uT1.value = P.shadowBand; U.uT2.value = P.halfBand; U.uT3.value = P.highlightBand; U.uHalfMix.value = P.halfMix; U.uDither.value = P.dither;
  U.uShadowTint.value.copy(lin(P.shadowColor)); U.uHighTint.value.copy(lin(P.highlightColor)).multiplyScalar(P.highlightBoost);
  U.uCloud.value = P.clouds; U.uCloudScale.value = P.cloudScale; U.uCloudSpeed.value = P.cloudSpeed;
  U.uWaterDeep.value.copy(lin(P.waterDeep)); U.uWaterMid.value.copy(lin(P.waterMid)); U.uWaterShallow.value.copy(lin(P.waterShallow)); U.uFoamColor.value.copy(lin(P.foamColor));
  U.uShoreBands.value.set(P.shoreBand1, P.shoreBand2); U.uRipples.value = P.ripples; U.uFoam.value = P.foam; U.uFlowSpeed.value = P.flowSpeed;
  u.uEdges.value = P.edges ? 1 : 0; u.uEdge.value = P.edgeThreshold / 300; u.uRim.value = P.rim; u.uRimColor.value.copy(srgb(P.rimColor));
  u.uOutline.value = P.outline; u.uOutlineColor.value.copy(srgb(P.outlineColor));
  const sa = THREE.MathUtils.degToRad(P.shaftAngle);
  u.uShafts.value = P.shafts; u.uShaftDir.value.set(Math.cos(sa), Math.sin(sa)); u.uShaftWidth.value = P.shaftWidth; u.uShaftSpeed.value = P.shaftSpeed;
  u.uExposure.value = P.exposure; u.uSat.value = P.saturation; u.uContrast.value = P.contrast;
  u.uLift.value.copy(srgb(P.lift)); u.uGain.value.copy(srgb(P.gain)); u.uPosterize.value = P.posterize;
  u.uBg.value.copy(srgb(P.background));
  u.uTone.value = P.tone; u.uToneShadow.value.copy(srgb(P.toneShadow)); u.uToneHigh.value.copy(srgb(P.toneHigh));
  u.uPalOn.value = P.palette ? 1 : 0; u.uPalDither.value = P.paletteDither;
  if (document.body.style.background !== P.background) document.body.style.background = P.background;
}

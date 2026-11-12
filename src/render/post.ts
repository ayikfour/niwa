import * as THREE from 'three';
import { NOISE, U, lin, srgb } from './shared';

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
}

// Tuned defaults carried over from the Pixzels shading lab.
export const DEFAULT_LOOK: Look = {
  sunAzimuth: 120, sunElevation: 55, sunIntensity: 1.25, ambient: 0.42, shadows: true,
  shadowBand: 0.72, halfBand: 1.10, highlightBand: 1.60, halfMix: 0.55,
  shadowColor: '#a1b0d6', highlightColor: '#fffadb', highlightBoost: 1.22, dither: 0.14,
  edges: true, edgeThreshold: 0.35, rim: 0.15, rimColor: '#ffffe6', outline: 1.0, outlineColor: '#a8adc2',
  shafts: 0.3, shaftAngle: 62, shaftWidth: 26, shaftSpeed: 0.25,
  clouds: 0.3, cloudScale: 0.12, cloudSpeed: 0.35,
  exposure: 1.0, saturation: 0.84, contrast: 0.97, gain: '#fffaed', lift: '#080809', posterize: 0, background: '#15191a',
  waterDeep: '#2f6f7a', waterMid: '#3f8f93', waterShallow: '#74b6aa', foamColor: '#e3efe9',
  shoreBand1: 0.45, shoreBand2: 0.8, foam: 0.6, ripples: 0.05, flowSpeed: 0.5,
};

/** Edges, light shafts, grading, and the pixel-perfect upscale with a sub-pixel offset for smooth panning. */
export function createPost(rt: THREE.WebGLRenderTarget) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: rt.texture }, tDepth: { value: rt.depthTexture }, uRes: { value: new THREE.Vector2() }, uScreen: { value: new THREE.Vector2() },
      uOffset: { value: new THREE.Vector2() }, uScale: { value: 4 }, uDpr: { value: 1 }, uTime: U.uTime,
      uEdges: { value: 1 }, uEdge: { value: 0.35 / 300 }, uRim: { value: 0.15 }, uRimColor: { value: new THREE.Vector3(1, 1, 0.9) },
      uOutline: { value: 1 }, uOutlineColor: { value: new THREE.Vector3(0.66, 0.68, 0.76) },
      uShafts: { value: 0.3 }, uShaftDir: { value: new THREE.Vector2(1, 0) }, uShaftWidth: { value: 26 }, uShaftSpeed: { value: 0.25 },
      uExposure: { value: 1 }, uSat: { value: 1 }, uContrast: { value: 1 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uPosterize: { value: 0 }, uBg: { value: new THREE.Vector3() },
    },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${NOISE}
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uRes; uniform vec2 uScreen; uniform vec2 uOffset;
      uniform float uScale; uniform float uDpr; uniform float uTime;
      uniform float uEdges; uniform float uEdge; uniform float uRim; uniform vec3 uRimColor; uniform float uOutline; uniform vec3 uOutlineColor;
      uniform float uShafts; uniform vec2 uShaftDir; uniform float uShaftWidth; uniform float uShaftSpeed;
      uniform float uExposure; uniform float uSat; uniform float uContrast; uniform vec3 uLift; uniform vec3 uGain; uniform float uPosterize; uniform vec3 uBg;
      float D(vec2 p){ return texture2D(tDepth, (p + 0.5) / uRes).r; }
      void main(){
        vec2 css = gl_FragCoord.xy / uDpr;
        vec2 px = floor((css - uScreen * 0.5) / uScale + uRes * 0.5 + uOffset);
        vec4 src = texture2D(tColor, (px + 0.5) / uRes);
        if (src.a < 0.01) { gl_FragColor = vec4(uBg, 1.0); return; }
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
        if (uPosterize > 1.5) c = floor(c * uPosterize + bayer4(px) * 0.999) / uPosterize;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat));
  return { mat, scene, camera: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
}

export function applyLook(P: Look, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, post: THREE.ShaderMaterial, center: THREE.Vector3) {
  const u = post.uniforms;
  const az = THREE.MathUtils.degToRad(P.sunAzimuth), el = THREE.MathUtils.degToRad(P.sunElevation);
  sun.position.set(center.x + Math.cos(el) * Math.sin(az) * 40, Math.sin(el) * 40, center.z + Math.cos(el) * Math.cos(az) * 40);
  sun.target.position.copy(center);
  sun.intensity = Math.PI * P.sunIntensity; hemi.intensity = Math.PI * P.ambient;
  sun.castShadow = P.shadows;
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
  if (document.body.style.background !== P.background) document.body.style.background = P.background;
}

import * as THREE from 'three';
import { NOISE, U, lin, srgb } from './shared';
import { ensurePaletteLut, LUT_N, MAX_PAL, PALETTE_LUT, PALETTE_RGB } from './palette';
import { createBloom } from './bloom';
import { DAY_LIGHTING } from './lighting';

/** Everything that shapes the final look. This is the daytime light; the clock blends dawn, dusk and night over it (see world/sky). */
export interface Look {
  sunAzimuth: number; sunElevation: number; sunIntensity: number; ambient: number; shadows: boolean;
  shadowBand: number; halfBand: number; highlightBand: number; halfMix: number;
  shadowColor: string; highlightColor: string; highlightBoost: number; dither: number;
  edges: boolean; edgeThreshold: number; rim: number; rimColor: string; outline: number; outlineColor: string;
  /** Outline along top silhouettes too (a plateau's far edge, a roof against the ground behind it), 0 = off. */
  topOutline: number;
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

/** Sun & shadow is the default daytime look; world/sky moves it through the day. */
export const DEFAULT_LOOK: Look = DAY_LIGHTING.look;

/**
 * The art pass runs once per art pixel: atmosphere, edges, grading, toning and the palette lock
 * (by far the most expensive part, so it must not run per screen pixel). The upscale pass then shows the
 * art image pixel-perfect with a sub-pixel offset for smooth panning. Night lighting runs two optional
 * half-resolution Gaussian passes before the art pass.
 */
export function createPost(rt: THREE.WebGLRenderTarget) {
  const art = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: false });
  const bloom = createBloom(rt);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: rt.texture }, tDepth: { value: rt.depthTexture }, uRes: { value: new THREE.Vector2() }, uScreen: { value: new THREE.Vector2() },
      uOffset: { value: new THREE.Vector2() }, uScale: { value: 4 }, uDpr: { value: 1 }, uTime: U.uTime,
      uEdges: { value: 1 }, uEdge: { value: 0.35 / 300 }, uRim: { value: 0.15 }, uRimColor: { value: new THREE.Vector3(1, 1, 0.9) },
      uOutline: { value: 1 }, uTopOutline: { value: 0.6 }, uOutlineColor: { value: new THREE.Vector3(0.66, 0.68, 0.76) },
      uShafts: { value: 0.3 }, uShaftDir: { value: new THREE.Vector2(1, 0) }, uShaftWidth: { value: 26 }, uShaftSpeed: { value: 0.25 },
      uExposure: { value: 1 }, uSat: { value: 1 }, uContrast: { value: 1 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uPosterize: { value: 0 }, uBg: { value: new THREE.Vector3() }, uBgAlpha: { value: 1 },
      uGardenMist: { value: 0 }, uBloomStrength: { value: 0 },
      tBloom: { value: bloom.texture }, uBloomRadius: { value: 4 }, uBloomThreshold: { value: 0.4 }, uBloomWarmOnly: { value: 1 },
      uFogOn: { value: 0 }, uFogY: { value: -2.6 }, uFogInvVP: { value: new THREE.Matrix4() }, uFogColor: { value: new THREE.Vector3() },
      uTone: { value: 0 }, uToneShadow: { value: new THREE.Vector3(1, 1, 1) }, uToneHigh: { value: new THREE.Vector3(1, 1, 1) },
      tPalLut: { value: PALETTE_LUT }, uPalRgb: { value: PALETTE_RGB }, uPalOn: { value: 0 }, uPalDither: { value: 0.6 },
    },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${NOISE}
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uRes; uniform vec2 uScreen; uniform vec2 uOffset;
      uniform float uScale; uniform float uDpr; uniform float uTime;
      uniform float uEdges; uniform float uEdge; uniform float uRim; uniform vec3 uRimColor; uniform float uOutline; uniform float uTopOutline; uniform vec3 uOutlineColor;
      uniform float uShafts; uniform vec2 uShaftDir; uniform float uShaftWidth; uniform float uShaftSpeed;
      uniform float uExposure; uniform float uSat; uniform float uContrast; uniform vec3 uLift; uniform vec3 uGain; uniform float uPosterize; uniform vec3 uBg; uniform float uBgAlpha;
      uniform float uGardenMist; uniform float uBloomStrength;
      uniform sampler2D tBloom;
      uniform float uFogOn; uniform float uFogY; uniform mat4 uFogInvVP; uniform vec3 uFogColor;
      uniform float uTone; uniform vec3 uToneShadow; uniform vec3 uToneHigh;
      uniform sampler2D tPalLut; uniform vec3 uPalRgb[${MAX_PAL}]; uniform float uPalOn; uniform float uPalDither;
      float D(vec2 p){ return texture2D(tDepth, (p + 0.5) / uRes).r; }
      vec3 worldAt(vec2 ndc, float depth){
        vec4 p = uFogInvVP * vec4(ndc, depth, 1.0);
        return p.xyz / p.w;
      }
      float mist(vec2 xz){
        vec2 drift = vec2(uTime * 0.009, uTime * 0.004);
        float n = 0.62 * vnoise(xz * 0.16 + drift) + 0.38 * vnoise(xz * 0.34 - drift * 0.6 + 17.0);
        float reach = max(abs(xz.x), abs(xz.y)) + (n - 0.5) * 4.0;
        return (1.0 - smoothstep(38.0, 70.0, reach)) * (0.76 + 0.22 * n);
      }
      vec3 paletteColor(vec3 c, vec2 px){
        if (uPalOn < 0.5) return c;
        vec3 gq = floor(clamp(c, 0.0, 1.0) * ${LUT_N - 1}.0 + 0.5);
        vec4 e = texture2D(tPalLut, vec2((gq.r + gq.b * ${LUT_N}.0 + 0.5) / ${LUT_N * LUT_N}.0, (gq.g + 0.5) / ${LUT_N}.0));
        float t = e.b;
        float p = smoothstep(0.5 - 0.5 * uPalDither, 0.5, t) * 0.5;
        int k = int(((bayer4(px) < p) ? e.g : e.r) * 255.0 + 0.5);
        return uPalRgb[k];
      }
      void main(){
        vec2 px = floor(gl_FragCoord.xy); // one fragment per art pixel
        vec4 src = texture2D(tColor, (px + 0.5) / uRes);
        if (src.a < 0.01) {
          if (uFogOn < 0.5) { gl_FragColor = vec4(uBg, uBgAlpha); return; }
          vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
          vec3 nearP = worldAt(ndc, -1.0), farP = worldAt(ndc, 1.0);
          float along = (uFogY - nearP.y) / (farP.y - nearP.y);
          vec2 xz = mix(nearP.xz, farP.xz, along);
          float fog = mist(xz);
          if (fog < 0.005) { gl_FragColor = vec4(uBg, uBgAlpha); return; }
          gl_FragColor = vec4(mix(uBg, uFogColor, fog), 1.0);
          return;
        }
        vec3 light = src.rgb;
        if (uBloomStrength > 0.0) {
          light += texture2D(tBloom, (px + 0.5) / uRes).rgb * uBloomStrength;
        }
        vec3 c = pow(max(light * uExposure, 0.0), vec3(1.0 / 2.2));
        if (uEdges > 0.5) {
          float d = D(px);
          float dUp = D(px + vec2(0.0, 1.0)), dDn = D(px - vec2(0.0, 1.0)), dL = D(px - vec2(1.0, 0.0)), dR = D(px + vec2(1.0, 0.0));
          // A surface farther away just above: a top silhouette, like a plateau's far edge against the land behind.
          if (dUp - d > uEdge) c = (c * (1.0 + uRim * uRimColor) + uRim * 0.15) * mix(vec3(1.0), uOutlineColor, uTopOutline);
          else if (max(max(dDn, dL), dR) - d > uEdge) c *= mix(vec3(1.0), uOutlineColor, uOutline);
        }
        if (uShafts > 0.0) {
          float q = dot(px, uShaftDir) / uShaftWidth;
          float s = vnoise(vec2(q + uTime * uShaftSpeed, 0.5)) * 0.7 + vnoise(vec2(q * 2.3 - uTime * uShaftSpeed * 0.6, 3.5)) * 0.3;
          float mask = smoothstep(0.55, 0.85, s) * uShafts;
          if (bayer4(px) < mask) c = c * vec3(1.1, 1.09, 1.0) + vec3(0.035, 0.03, 0.012);
        }
        if (uGardenMist > 0.0) {
          vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
          vec3 p = worldAt(ndc, D(px) * 2.0 - 1.0);
          float hollow = 1.0 - smoothstep(0.0, 3.0, p.y);
          float patches = 0.45 + 0.55 * vnoise(p.xz * 0.16 + vec2(uTime * 0.006, 0.0));
          float depth = smoothstep(-0.75, 0.9, ndc.y);
          float veil = uGardenMist * hollow * patches * (0.35 + 0.65 * depth);
          c = mix(c, uFogColor, veil);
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
        c = paletteColor(c, px);
        if (uFogOn > 0.5) {
          vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
          vec3 nearP = worldAt(ndc, -1.0), farP = worldAt(ndc, 1.0);
          float along = (uFogY - nearP.y) / (farP.y - nearP.y);
          vec2 xz = mix(nearP.xz, farP.xz, along);
          float y = worldAt(ndc, D(px) * 2.0 - 1.0).y;
          // Fully converge with the sky's mist color before the cliff geometry ends.
          float below = 1.0 - smoothstep(-3.8, -2.0, y);
          c = mix(c, mix(uBg, uFogColor, mist(xz)), below);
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
      ensurePaletteLut(renderer);
      if (art.width !== rt.width || art.height !== rt.height) art.setSize(rt.width, rt.height);
      if (u.uBloomStrength.value > 0) bloom.render(renderer, u.uBloomRadius.value, u.uBloomThreshold.value, u.uBloomWarmOnly.value);
      renderer.setRenderTarget(art); renderer.render(artScene, camera);
      return art;
    },
  };
}

export function applyLook(P: Look, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, post: THREE.ShaderMaterial, center: THREE.Vector3) {
  const u = post.uniforms;
  const az = THREE.MathUtils.degToRad(P.sunAzimuth), el = THREE.MathUtils.degToRad(P.sunElevation);
  U.uFormDir.value.set(Math.sin(az), Math.cos(az));
  sun.position.set(center.x + Math.cos(el) * Math.sin(az) * 40, Math.sin(el) * 40, center.z + Math.cos(el) * Math.cos(az) * 40);
  sun.target.position.copy(center);
  U.uLightDir.value.copy(sun.position).sub(center).normalize();
  sun.intensity = Math.PI * P.sunIntensity; hemi.intensity = Math.PI * P.ambient;
  sun.castShadow = P.shadows; sun.shadow.radius = P.shadowSoftness;
  U.uT1.value = P.shadowBand; U.uT2.value = P.halfBand; U.uT3.value = P.highlightBand; U.uHalfMix.value = P.halfMix; U.uDither.value = P.dither;
  U.uShadowTint.value.copy(lin(P.shadowColor)); U.uHighTint.value.copy(lin(P.highlightColor)).multiplyScalar(P.highlightBoost);
  U.uCloud.value = P.clouds; U.uCloudScale.value = P.cloudScale; U.uCloudSpeed.value = P.cloudSpeed;
  U.uWaterDeep.value.copy(lin(P.waterDeep)); U.uWaterMid.value.copy(lin(P.waterMid)); U.uWaterShallow.value.copy(lin(P.waterShallow)); U.uFoamColor.value.copy(lin(P.foamColor));
  U.uShoreBands.value.set(P.shoreBand1, P.shoreBand2); U.uRipples.value = P.ripples; U.uFoam.value = P.foam; U.uFlowSpeed.value = P.flowSpeed;
  u.uEdges.value = P.edges ? 1 : 0; u.uEdge.value = P.edgeThreshold / 300; u.uRim.value = P.rim; u.uRimColor.value.copy(srgb(P.rimColor));
  u.uOutline.value = P.outline; u.uTopOutline.value = P.topOutline ?? DEFAULT_LOOK.topOutline; u.uOutlineColor.value.copy(srgb(P.outlineColor));
  const sa = THREE.MathUtils.degToRad(P.shaftAngle);
  u.uShafts.value = P.shafts; u.uShaftDir.value.set(Math.cos(sa), Math.sin(sa)); u.uShaftWidth.value = P.shaftWidth; u.uShaftSpeed.value = P.shaftSpeed;
  u.uExposure.value = P.exposure; u.uSat.value = P.saturation; u.uContrast.value = P.contrast;
  u.uLift.value.copy(srgb(P.lift)); u.uGain.value.copy(srgb(P.gain)); u.uPosterize.value = P.posterize;
  u.uBg.value.copy(srgb(P.background));
  u.uTone.value = P.tone; u.uToneShadow.value.copy(srgb(P.toneShadow)); u.uToneHigh.value.copy(srgb(P.toneHigh));
  u.uPalOn.value = P.palette ? 1 : 0; u.uPalDither.value = P.paletteDither;
  if (typeof document !== 'undefined' && document.body.style.background !== P.background) document.body.style.background = P.background;
}

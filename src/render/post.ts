import * as THREE from 'three';
import { DITHER, NOISE, U, lin, srgb } from './shared';
import { ensurePaletteLut, setPalette, LUT_N, MAX_PAL, PALETTE_LUT, PALETTE_RGB } from './palette';

import { DEFAULT_LOOK, type Look, type CelestialLight } from './look';
export { DEFAULT_LOOK, type Look } from './look';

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
      uOutline: { value: 1 }, uTopOutline: { value: 0.6 }, uOutlineColor: { value: new THREE.Vector3(0.66, 0.68, 0.76) },
      uShafts: { value: 0.3 }, uShaftDir: { value: new THREE.Vector2(1, 0) }, uShaftWidth: { value: 26 }, uShaftSpeed: { value: 0.25 },
      uExposure: { value: 1 }, uSat: { value: 1 }, uContrast: { value: 1 }, uLift: { value: new THREE.Vector3() }, uGain: { value: new THREE.Vector3(1, 1, 1) },
      uWhiteBalance: { value: new THREE.Vector3(1, 1, 1) }, uVibrance: { value: 0 },
      uTonal: { value: new THREE.Vector3() }, uPoints: { value: new THREE.Vector2(0, 1) },
      uPosterize: { value: 0 }, uBg: { value: new THREE.Vector3() }, uBgAlpha: { value: 1 },
      uFogOn: { value: 0 }, uFogY: { value: -2.6 }, uFogInvVP: { value: new THREE.Matrix4() }, uFogColor: { value: new THREE.Vector3() },
      uHazeDensity: { value: 0 }, uHazeHeight: { value: 2 }, uHazeDistance: { value: 12 }, uHazeCamera: { value: new THREE.Vector3() },
      uTone: { value: 0 }, uToneShadow: { value: new THREE.Vector3(1, 1, 1) }, uToneHigh: { value: new THREE.Vector3(1, 1, 1) },
      uToneMid: { value: new THREE.Vector3(1, 1, 1) }, uToneMidStrength: { value: 0 }, uToneBalance: { value: 0 },
      uDitherPattern: U.uDitherPattern, uDitherSize: U.uDitherSize,
      tPalLut: { value: PALETTE_LUT }, uPalRgb: { value: PALETTE_RGB }, uPalOn: { value: 0 }, uPalDither: { value: 0.6 },
    },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${NOISE}
      ${DITHER}
      uniform sampler2D tColor; uniform sampler2D tDepth; uniform vec2 uRes; uniform vec2 uScreen; uniform vec2 uOffset;
      uniform float uScale; uniform float uDpr; uniform float uTime;
      uniform float uEdges; uniform float uEdge; uniform float uRim; uniform vec3 uRimColor; uniform float uOutline; uniform float uTopOutline; uniform vec3 uOutlineColor;
      uniform float uShafts; uniform vec2 uShaftDir; uniform float uShaftWidth; uniform float uShaftSpeed;
      uniform float uExposure; uniform float uSat; uniform float uContrast; uniform vec3 uLift; uniform vec3 uGain; uniform float uPosterize; uniform vec3 uBg; uniform float uBgAlpha;
      uniform vec3 uWhiteBalance; uniform float uVibrance; uniform vec3 uTonal; uniform vec2 uPoints;
      uniform float uFogOn; uniform float uFogY; uniform mat4 uFogInvVP; uniform vec3 uFogColor;
      uniform float uHazeDensity; uniform float uHazeHeight; uniform float uHazeDistance; uniform vec3 uHazeCamera;
      uniform float uTone; uniform vec3 uToneShadow; uniform vec3 uToneHigh;
      uniform vec3 uToneMid; uniform float uToneMidStrength; uniform float uToneBalance;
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
        float p = uPalDither > 0.0 ? smoothstep(0.5 - 0.5 * uPalDither, 0.5, t) * 0.5 : 0.0;
        int k = int(((artDither(px) < p) ? e.g : e.r) * 255.0 + 0.5);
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
        vec3 c = pow(max(src.rgb * uExposure, 0.0), vec3(1.0 / 2.2));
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
        c = c * uGain + uLift * (1.0 - c);
        c *= uWhiteBalance;
        float l = dot(c, vec3(0.299, 0.587, 0.114)); c = mix(vec3(l), c, uSat);
        float chroma = (max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b)) / max(max(max(c.r, c.g), c.b), 1e-4);
        c = mix(vec3(l), c, 1.0 + uVibrance * (1.0 - clamp(chroma, 0.0, 1.0)));
        c = (c - 0.5) * uContrast + 0.5;
        c = (c - uPoints.x) / max(uPoints.y - uPoints.x, 0.05);
        float tonalL = clamp(dot(c, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
        vec3 weights = vec3(1.0 - smoothstep(0.05, 0.5, tonalL),
                            smoothstep(0.05, 0.4, tonalL) * (1.0 - smoothstep(0.6, 0.95, tonalL)),
                            smoothstep(0.5, 0.95, tonalL));
        c += dot(weights, uTonal) * 0.35;
        if (uTone > 0.0) {
          // tints normalised to unit brightness, so toning shifts hue without darkening
          float lt = dot(clamp(c, 0.0, 1.0), vec3(0.299, 0.587, 0.114));
          vec3 ts = uToneShadow / max(dot(uToneShadow, vec3(0.299, 0.587, 0.114)), 1e-3);
          vec3 th = uToneHigh / max(dot(uToneHigh, vec3(0.299, 0.587, 0.114)), 1e-3);
          c = mix(c, c * mix(ts, th, smoothstep(0.15 + uToneBalance * 0.2, 0.75 + uToneBalance * 0.2, lt)), uTone);
        }
        vec3 tm = uToneMid / max(dot(uToneMid, vec3(0.299, 0.587, 0.114)), 1e-3);
        c = mix(c, c * tm, weights.y * uToneMidStrength);
        if (uHazeDensity > 0.0) {
          vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
          vec3 wp = worldAt(ndc, D(px) * 2.0 - 1.0);
          vec3 view = normalize(worldAt(ndc, 1.0) - worldAt(ndc, -1.0));
          float distanceFog = max(0.0, dot(wp - uHazeCamera, view) - uHazeDistance);
          float heightFog = 1.0 - smoothstep(uHazeHeight, uHazeHeight + 4.0, wp.y);
          float haze = (1.0 - exp(-distanceFog * uHazeDensity * 0.03)) * heightFog;
          c = mix(c, uFogColor, haze);
        }
        if (uPosterize > 1.5) c = floor(c * uPosterize + artDither(px) * 0.999) / uPosterize;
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
      renderer.setRenderTarget(art); renderer.render(artScene, camera);
      return art;
    },
  };
}

export function applyLook(P: Look, sun: THREE.DirectionalLight, hemi: THREE.HemisphereLight, post: THREE.ShaderMaterial, center: THREE.Vector3,
  moon?: { light: THREE.DirectionalLight; state: CelestialLight }) {
  const u = post.uniforms;
  const az = THREE.MathUtils.degToRad(P.sunAzimuth), el = THREE.MathUtils.degToRad(P.sunElevation);
  U.uFormDir.value.set(Math.sin(az), Math.cos(az));
  sun.position.set(center.x + Math.cos(el) * Math.sin(az) * 40, Math.sin(el) * 40, center.z + Math.cos(el) * Math.cos(az) * 40);
  sun.target.position.copy(center);
  sun.intensity = Math.PI * P.sunIntensity; hemi.intensity = Math.PI * P.ambient;
  sun.color.set(P.sunColor); hemi.color.set(P.skyColor); hemi.groundColor.set(P.groundColor).multiplyScalar(P.groundBounce);
  sun.castShadow = P.shadows && P.sunIntensity > 0; sun.shadow.radius = P.shadowSoftness;
  U.uShadowStrength.value = P.shadowStrength; U.uContactShadow.value = P.contactShadow;
  U.uSunTint.value.copy(lin(P.sunColor)); U.uSkyTint.value.copy(lin(P.skyColor));
  U.uFormStrength.value = 1;
  if (moon) {
    const M = moon.state, ma = THREE.MathUtils.degToRad(M.azimuth), me = THREE.MathUtils.degToRad(M.elevation);
    moon.light.position.set(center.x + Math.cos(me) * Math.sin(ma) * 40, center.y + Math.sin(me) * 40, center.z + Math.cos(me) * Math.cos(ma) * 40);
    moon.light.target.position.copy(center);
    moon.light.intensity = Math.PI * M.intensity; moon.light.color.set(M.color);
    moon.light.castShadow = P.shadows && M.intensity > 0; moon.light.shadow.radius = P.shadowSoftness;
    const total = P.sunIntensity + M.intensity;
    // Toon shading replaces Lambert's output colour: retain both sources' hue and let the
    // dominant source steer form shading without a sudden sun-to-moon direction switch.
    if (total > 0) {
      U.uSunTint.value.multiplyScalar(P.sunIntensity).addScaledVector(lin(M.color), M.intensity).divideScalar(total);
      U.uFormDir.value.multiplyScalar(P.sunIntensity).addScaledVector(MOON_DIR.set(Math.sin(ma), Math.cos(ma)), M.intensity).normalize();
    }
    if (P.lightingMode === 'followTime') U.uFormStrength.value = Math.min(1, total);
  }
  U.uBounceTint.value.copy(lin(P.groundColor)).divide(BOUNCE_BASE);
  U.uBounceStrength.value = P.groundBounce;
  U.uDitherPattern.value = ['ordered4', 'ordered2', 'noise'].indexOf(P.ditherPattern); U.uDitherSize.value = P.ditherSize;
  const lw = P.lanternWarmth, ww = P.windowWarmth;
  U.uLampColor.value.set(1 + lw * 0.18, 0.7 * (1 - lw * 0.08), 0.36 * (1 - lw * 0.6)).multiplyScalar(P.lanternBrightness);
  U.uWindowLightColor.value.set(1 + ww * 0.18, 0.7 * (1 - ww * 0.08), 0.36 * (1 - ww * 0.6)).multiplyScalar(P.windowBrightness);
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
  u.uWhiteBalance.value.set(1 + P.temperature * 0.18 + P.tint * 0.06, 1 - P.tint * 0.12, 1 - P.temperature * 0.18 + P.tint * 0.06);
  u.uVibrance.value = P.vibrance;
  u.uTonal.value.set(P.shadowsAdjustment, P.midtonesAdjustment, P.highlightsAdjustment); u.uPoints.value.set(P.blackPoint, P.whitePoint);
  u.uLift.value.copy(srgb(P.lift)); u.uGain.value.copy(srgb(P.gain)); u.uPosterize.value = P.posterize;
  u.uBg.value.copy(srgb(P.background));
  u.uTone.value = P.tone; u.uToneShadow.value.copy(srgb(P.toneShadow)); u.uToneHigh.value.copy(srgb(P.toneHigh));
  u.uToneMid.value.copy(srgb(P.toneMid)); u.uToneMidStrength.value = P.toneMidStrength; u.uToneBalance.value = P.toneBalance;
  u.uFogColor.value.copy(srgb(P.hazeColor)); u.uHazeDensity.value = P.hazeDensity; u.uHazeHeight.value = P.hazeHeight; u.uHazeDistance.value = P.hazeDistance;
  u.uPalOn.value = P.palette ? 1 : 0; u.uPalDither.value = P.paletteDither;
  setPalette(P);
  if (typeof document !== 'undefined' && document.body.style.background !== P.background) document.body.style.background = P.background;
}

const BOUNCE_BASE = lin('#8a8f7a');
const MOON_DIR = new THREE.Vector2();

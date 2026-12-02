import * as THREE from 'three';
import { DITHER, MAX_LAMPS, NOISE, U, lin, srgb } from './shared';
import { ensurePaletteLut, setPalette, LUT_N, MAX_PAL, PALETTE_LUT, PALETTE_RGB } from './palette';

import { DEFAULT_LOOK, type Look, type CelestialLight } from './look';
export { DEFAULT_LOOK, type Look } from './look';

/** Most Gaussian taps either side for the tilt-shift blur (at half resolution, so it caps at BLUR_TAPS * 0.8 art pixels). */
const BLUR_TAPS = 12;

/**
 * Two passes. The art pass runs once per art pixel: edges, light shafts, grading, toning and the palette lock
 * (by far the most expensive part, so it must not run per screen pixel). The upscale pass then shows the
 * art image pixel-perfect with a sub-pixel offset for smooth panning.
 */
export function createPost(rt: THREE.WebGLRenderTarget) {
  const art = new THREE.WebGLRenderTarget(1, 1, { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, depthBuffer: false });
  // Tilt-shift: the scene blurred once (premultiplied, so the sky's empty pixels drop out instead of darkening the
  // edges). The art pass crossfades sharp to blurred by distance from the focus, before grading. Only the island
  // blurs: the sky has no depth to fog a blurred fringe with, so silhouettes stay crisp against it.
  // It runs at half resolution (a blur loses nothing there): the scene averaged 2 × 2 into blurC, then blurred
  // across into blurA and down into blurB, with only as many taps as the strength needs.
  const blurOpts = { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false };
  const blurA = new THREE.WebGLRenderTarget(1, 1, blurOpts), blurB = new THREE.WebGLRenderTarget(1, 1, blurOpts), blurC = new THREE.WebGLRenderTarget(1, 1, blurOpts);
  const downMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: rt.texture }, uSrcRes: { value: new THREE.Vector2() } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uSrcRes;
      vec4 at(vec2 p){
        vec4 s = texture2D(tSrc, (p + 0.5) / uSrcRes);
        s.a = s.a < 0.01 ? 0.0 : 1.0; s.rgb *= s.a; // the scene's alpha only marks sky
        return s;
      }
      void main(){
        vec2 p = floor(gl_FragCoord.xy) * 2.0;
        gl_FragColor = (at(p) + at(p + vec2(1.0, 0.0)) + at(p + vec2(0.0, 1.0)) + at(p + vec2(1.0, 1.0))) * 0.25;
      }`,
  });
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: blurC.texture }, uRes: { value: new THREE.Vector2() }, uDir: { value: new THREE.Vector2(1, 0) }, uSigma: { value: 1 }, uTaps: { value: 1 } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tSrc; uniform vec2 uRes; uniform vec2 uDir; uniform float uSigma; uniform float uTaps;
      void main(){
        vec2 px = floor(gl_FragCoord.xy) + 0.5;
        vec4 sum = texture2D(tSrc, px / uRes); float wsum = 1.0;
        for (int i = 1; i <= ${BLUR_TAPS}; i++) {
          float f = float(i);
          if (f > uTaps) break;
          float w = exp(-f * f / (2.0 * uSigma * uSigma));
          sum += (texture2D(tSrc, (px + uDir * f) / uRes) + texture2D(tSrc, (px - uDir * f) / uRes)) * w; wsum += 2.0 * w;
        }
        gl_FragColor = sum / wsum;
      }`,
  });
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tBlur: { value: blurB.texture }, uTiltBlur: { value: 0 }, uFocus: { value: new THREE.Vector2() }, uFocusSize: { value: 0.35 },
      // halos: the on-screen night lamps, already projected to art pixels (x, y, depth, a lamp's halo share / 0 window) by setHalos
      uHalos: { value: Array.from({ length: MAX_LAMPS }, () => new THREE.Vector4()) }, uHaloCount: { value: 0 },
      uNight: U.uNight, uLampColor: U.uLampColor, uPxPerUnit: { value: 32 }, uDepthTol: { value: 0.002 }, uHalo: { value: 0 }, uHaloSize: { value: 1 },
      tGlow: { value: null as THREE.Texture | null }, uGlowOn: { value: 0 },
      uFocusSoft: { value: 0.6 }, uFocusRound: { value: 1 }, uVignette: { value: 0 }, uVignetteColor: { value: new THREE.Vector3(1, 1, 1) }, uVignetteDesat: { value: 0 },
      tColor: { value: rt.texture }, tDepth: { value: rt.depthTexture }, uRes: { value: new THREE.Vector2() }, uScreen: { value: new THREE.Vector2() },
      uOffset: { value: new THREE.Vector2() }, uScale: { value: 4 }, uDpr: { value: 1 }, uTime: U.uTime,
      // uScale: output pixels per render pixel (the lens is set in those); uShow: screen pixels per render pixel, and
      // uCenter: where the image's middle shows (device-independent pixels, from the bottom left); uView: half the
      // framed view in render pixels (the screen, or a viewfinder's shot), which the focus and vignette are set on
      uShow: { value: 4 }, uCenter: { value: new THREE.Vector2() }, uClip: { value: new THREE.Vector2(1e6, 1e6) }, uView: { value: new THREE.Vector2(1, 1) },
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
      uniform float uScale; uniform float uDpr; uniform float uTime; uniform vec2 uView;
      uniform float uEdges; uniform float uEdge; uniform float uRim; uniform vec3 uRimColor; uniform float uOutline; uniform float uTopOutline; uniform vec3 uOutlineColor;
      uniform float uShafts; uniform vec2 uShaftDir; uniform float uShaftWidth; uniform float uShaftSpeed;
      uniform float uExposure; uniform float uSat; uniform float uContrast; uniform vec3 uLift; uniform vec3 uGain; uniform float uPosterize; uniform vec3 uBg; uniform float uBgAlpha;
      uniform vec3 uWhiteBalance; uniform float uVibrance; uniform vec3 uTonal; uniform vec2 uPoints;
      uniform float uFogOn; uniform float uFogY; uniform mat4 uFogInvVP; uniform vec3 uFogColor;
      uniform float uHazeDensity; uniform float uHazeHeight; uniform float uHazeDistance; uniform vec3 uHazeCamera;
      uniform float uTone; uniform vec3 uToneShadow; uniform vec3 uToneHigh;
      uniform vec3 uToneMid; uniform float uToneMidStrength; uniform float uToneBalance;
      uniform sampler2D tPalLut; uniform vec3 uPalRgb[${MAX_PAL}]; uniform float uPalOn; uniform float uPalDither;
      uniform sampler2D tBlur; uniform float uTiltBlur; uniform vec2 uFocus; uniform float uFocusSize; uniform float uFocusSoft; uniform float uFocusRound;
      uniform float uVignette; uniform vec3 uVignetteColor; uniform float uVignetteDesat;
      uniform float uNight; uniform vec3 uLampColor; uniform float uHalo; uniform sampler2D tGlow; uniform float uGlowOn;
      float D(vec2 p){ return texture2D(tDepth, (p + 0.5) / uRes).r; }
      // -1..1 across the visible screen (the render target is a little larger, and pans by a sub-pixel offset),
      // measured from the focus point
      vec2 fromFocus(vec2 px){ return (px + 0.5 - (uRes * 0.5 + uOffset)) / max(uView, vec2(1.0)) - uFocus; }
      // 0 inside the sharp area, 1 fully out of focus: a horizontal band at roundness 0, an oval at 1
      float defocus(vec2 px){
        vec2 d = fromFocus(px);
        return smoothstep(uFocusSize, uFocusSize + uFocusSoft, mix(abs(d.y), length(d), uFocusRound));
      }
      vec3 vignette(vec3 c, vec2 px){
        if (uVignette <= 0.0 && uVignetteDesat <= 0.0) return c;
        float v = smoothstep(0.35, 1.45, length(fromFocus(px)));
        c = mix(c, vec3(dot(c, vec3(0.299, 0.587, 0.114))), v * uVignetteDesat);
        return mix(c, c * uVignetteColor, v * uVignette);
      }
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
      vec4 skyAt(vec2 px){
        if (uFogOn < 0.5) return vec4(uBg, uBgAlpha);
        vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
        vec3 nearP = worldAt(ndc, -1.0), farP = worldAt(ndc, 1.0);
        float along = (uFogY - nearP.y) / (farP.y - nearP.y);
        vec2 xz = mix(nearP.xz, farP.xz, along);
        float fog = mist(xz);
        if (fog < 0.005) return vec4(uBg, uBgAlpha);
        return vec4(mix(uBg, uFogColor, fog), 1.0);
      }
      void main(){
        vec2 px = floor(gl_FragCoord.xy); // one fragment per art pixel
        vec4 src = texture2D(tColor, (px + 0.5) / uRes);
        bool sky = src.a < 0.01;
        float blurK = 0.0;
        if (uTiltBlur > 0.0 && !sky) {
          blurK = defocus(px);
          vec4 m = mix(vec4(src.rgb, 1.0), texture2D(tBlur, (px + 0.5) / uRes), blurK);
          src = vec4(m.rgb / max(m.a, 1e-3), 1.0);
        }
        if (src.a < 0.01) {
          vec4 s = skyAt(px);
          gl_FragColor = vec4(vignette(s.rgb, px), s.a);
          return;
        }
        vec3 c = pow(max(src.rgb * uExposure, 0.0), vec3(1.0 / 2.2));
        if (uEdges > 0.5 && blurK < 0.99) {
          vec3 unlined = c;
          float d = D(px);
          float dUp = D(px + vec2(0.0, 1.0)), dDn = D(px - vec2(0.0, 1.0)), dL = D(px - vec2(1.0, 0.0)), dR = D(px + vec2(1.0, 0.0));
          // A surface farther away just above: a top silhouette, like a plateau's far edge against the land behind.
          if (dUp - d > uEdge) c = (c * (1.0 + uRim * uRimColor) + uRim * 0.15) * mix(vec3(1.0), uOutlineColor, uTopOutline);
          else if (max(max(dDn, dL), dR) - d > uEdge) c *= mix(vec3(1.0), uOutlineColor, uOutline);
          c = mix(c, unlined, blurK); // outlines melt away out of focus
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
        c = vignette(c, px);
        if (uGlowOn > 0.5) c += uLampColor * floor(min(texture2D(tGlow, (px + 0.5) / uRes).r * uHalo, 1.25) * 4.0 + artDither(px) * 0.95) / 4.0 * 0.45 * uNight;
        if (uPosterize > 1.5) c = floor(c * uPosterize + artDither(px) * 0.999) / uPosterize;
        c = paletteColor(c, px);
        if (uFogOn > 0.5) {
          vec2 ndc = (px + 0.5) / uRes * 2.0 - 1.0;
          vec3 nearP = worldAt(ndc, -1.0), farP = worldAt(ndc, 1.0);
          float along = (uFogY - nearP.y) / (farP.y - nearP.y);
          vec2 xz = mix(nearP.xz, farP.xz, along);
          float y = worldAt(ndc, D(px) * 2.0 - 1.0).y;
          // Fully converge with the sky's mist color before the cliff geometry ends (vignetted like the sky
          // around it, or the hidden cliff shows through as a ghost silhouette).
          float below = 1.0 - smoothstep(-3.8, -2.0, y);
          c = mix(c, vignette(mix(uBg, uFogColor, mist(xz)), px), below);
        }
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
      }`,
  });
  // upscale: shares the camera rig's uniforms with the art pass
  const u = mat.uniforms;
  // The halos' glow, at a quarter of the art resolution each way: it's smooth, so the art pass can sample it
  // (and still step and dither it per art pixel) instead of looping over every halo for every pixel.
  const GLOW_DOWN = 4;
  const glow = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, depthBuffer: false });
  u.tGlow.value = glow.texture;
  const glowMat = new THREE.ShaderMaterial({
    uniforms: {
      tDepth: u.tDepth, uRes: u.uRes, uTime: u.uTime, uHalos: u.uHalos, uHaloCount: u.uHaloCount, uHaloSize: u.uHaloSize,
      uPxPerUnit: u.uPxPerUnit, uDepthTol: u.uDepthTol, uGlowRes: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `${NOISE}
      uniform sampler2D tDepth; uniform vec2 uRes; uniform float uTime; uniform vec4 uHalos[${MAX_LAMPS}]; uniform int uHaloCount;
      uniform float uHaloSize; uniform float uPxPerUnit; uniform float uDepthTol; uniform vec2 uGlowRes;
      float D(vec2 p){ return texture2D(tDepth, (p + 0.5) / uRes).r; }
      // Glow in the air around the night's light sources: lanterns a full halo, windows a smaller, fainter
      // one, each flickering a little like a flame. A source hidden behind something nearer (a roof) has none.
      float halo(vec2 px){
        float glow = 0.0;
        for (int i = 0; i < ${MAX_LAMPS}; i++) {
          if (i >= uHaloCount) break;
          vec4 h = uHalos[i];
          bool lantern = h.w > 0.0; // (its w: a lamp's share of the full halo)
          vec2 dv = px + 0.5 - h.xy;
          float r = uHaloSize * uPxPerUnit * (lantern ? h.w : 0.65), d2 = dot(dv, dv);
          if (d2 >= r * r) continue;
          float d = sqrt(d2) / r;
          if (D(floor(h.xy)) < h.z - uDepthTol * (lantern ? 1.0 : 2.5)) continue; // windows sit under eaves
          float f = 1.0 - d, flicker = 0.85 + 0.15 * vnoise(vec2(uTime * 3.1 + float(i) * 7.3, float(i) * 1.7));
          glow += f * f * flicker * (lantern ? h.w : 0.45);
        }
        return glow;
      }
      void main(){
        // this texel's centre in art pixels
        gl_FragColor = vec4(halo((floor(gl_FragCoord.xy) + 0.5) * uRes / uGlowRes - 0.5), 0.0, 0.0, 1.0);
      }`,
  });
  const up = new THREE.ShaderMaterial({
    uniforms: { tArt: { value: art.texture }, uRes: u.uRes, uCenter: u.uCenter, uOffset: u.uOffset, uShow: u.uShow, uDpr: u.uDpr, uClip: u.uClip },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D tArt; uniform vec2 uRes; uniform vec2 uCenter; uniform vec2 uOffset; uniform float uShow; uniform float uDpr; uniform vec2 uClip;
      void main(){
        vec2 css = gl_FragCoord.xy / uDpr;
        vec2 px = floor((css - uCenter) / uShow + uRes * 0.5 + uOffset);
        // past the image (a viewfinder's shot is smaller than the screen) or its edge: the page's own dark
        if (any(greaterThan(abs(css - uCenter), uClip)) || any(lessThan(px, vec2(0.0))) || any(greaterThanEqual(px, uRes))) { gl_FragColor = vec4(0.082, 0.098, 0.102, 1.0); return; }
        gl_FragColor = texture2D(tArt, (px + 0.5) / uRes);
      }`,
  });
  const quad = new THREE.PlaneGeometry(2, 2), camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const artScene = new THREE.Scene(), scene = new THREE.Scene(), blurScene = new THREE.Scene();
  const glowScene = new THREE.Scene(), downScene = new THREE.Scene();
  downScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), downMat));
  artScene.add(new THREE.Mesh(quad, mat)); scene.add(new THREE.Mesh(quad, up)); blurScene.add(new THREE.Mesh(quad, blurMat)); glowScene.add(new THREE.Mesh(quad, glowMat));
  const b = blurMat.uniforms;
  const blur = (renderer: THREE.WebGLRenderer, src: THREE.Texture, dest: THREE.WebGLRenderTarget, x: number, y: number) => {
    b.tSrc.value = src; b.uDir.value.set(x, y);
    renderer.setRenderTarget(dest); renderer.render(blurScene, camera);
  };
  const hv = new THREE.Vector3();
  return {
    /** The art pass material: the look and the camera rig write its uniforms. */
    mat,
    /**
     * Project the night lamps for the halos once per frame (not once per art pixel): their art-pixel position and
     * depth, keeping only those whose glow reaches the screen. `viewProj` is the render camera's, this frame.
     */
    setHalos(lamps: THREE.Vector4[], kinds: number[], shares: number[], count: number, viewProj: THREE.Matrix4, pxPerUnit: number, depthTol: number) {
      const u = mat.uniforms, res = u.uRes.value as THREE.Vector2, out = u.uHalos.value as THREE.Vector4[];
      u.uPxPerUnit.value = pxPerUnit; u.uDepthTol.value = depthTol;
      let n = 0;
      if (u.uNight.value > 0.01 && u.uHalo.value > 0) for (let i = 0; i < count; i++) {
        if (kinds[i] === 2) continue; // a doorway's spill has no source to glow around
        hv.set(lamps[i].x, lamps[i].y, lamps[i].z).applyMatrix4(viewProj);
        const x = (hv.x * 0.5 + 0.5) * res.x, y = (hv.y * 0.5 + 0.5) * res.y, r = u.uHaloSize.value * pxPerUnit;
        if (x < -r || y < -r || x > res.x + r || y > res.y + r) continue;
        out[n++].set(x, y, hv.z * 0.5 + 0.5, kinds[i] === 1 ? shares[i] : 0);
      }
      u.uHaloCount.value = n;
    },
    /** Run both passes onto the screen; returns the art image (a viewfinder reads its shot from it). */
    render(renderer: THREE.WebGLRenderer) {
      const out = this.renderArt(renderer);
      renderer.setRenderTarget(null); renderer.render(scene, camera);
      return out;
    },
    /** Only the art pass: the finished image at art resolution (used for the build menu's thumbnails). */
    renderArt(renderer: THREE.WebGLRenderer) {
      ensurePaletteLut(renderer);
      if (art.width !== rt.width || art.height !== rt.height) art.setSize(rt.width, rt.height);
      if (u.uTiltBlur.value > 0) {
        const hw = Math.ceil(rt.width / 2), hh = Math.ceil(rt.height / 2);
        if (blurA.width !== hw || blurA.height !== hh) { blurA.setSize(hw, hh); blurB.setSize(hw, hh); blurC.setSize(hw, hh); }
        // the strength is in screen pixels, so the lens stays the same at every zoom (and in half-res pixels here)
        const sigma = Math.max(0.35, Math.min(u.uTiltBlur.value / u.uScale.value / 2, BLUR_TAPS / 2.5));
        b.uRes.value.set(hw, hh); b.uSigma.value = sigma; b.uTaps.value = Math.ceil(sigma * 2.5);
        downMat.uniforms.uSrcRes.value.set(rt.width, rt.height);
        renderer.setRenderTarget(blurC); renderer.render(downScene, camera);
        blur(renderer, blurC.texture, blurA, 1, 0); blur(renderer, blurA.texture, blurB, 0, 1);
      }
      u.uGlowOn.value = u.uNight.value > 0.01 && u.uHalo.value > 0 && u.uHaloCount.value > 0 ? 1 : 0;
      if (u.uGlowOn.value) {
        const gw = Math.ceil(rt.width / GLOW_DOWN), gh = Math.ceil(rt.height / GLOW_DOWN);
        if (glow.width !== gw || glow.height !== gh) { glow.setSize(gw, gh); glowMat.uniforms.uGlowRes.value.set(gw, gh); }
        renderer.setRenderTarget(glow); renderer.render(glowScene, camera);
      }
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
    // Only the stronger of sun and moon casts shadows: both at once doubled the shadow pass through dawn and dusk.
    // Around the hand-over the shadows fade out and back in, so they never jump direction.
    const s = P.sunIntensity, m = M.intensity;
    sun.castShadow = P.shadows && s > 0 && s >= m;
    moon.light.castShadow = P.shadows && m > 0 && m > s; moon.light.shadow.radius = P.shadowSoftness;
    if (s + m > 0) U.uShadowStrength.value = P.shadowStrength * THREE.MathUtils.smoothstep(Math.abs(s - m) / (s + m), 0, 0.3);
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
  U.uLampFalloff.value = P.lampFalloff; U.uLampHue.value = P.lampHue; U.uLampFacing.value = P.lampFacing;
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
  u.uTiltBlur.value = P.tiltShift; u.uFocus.value.set(P.focusX, P.focusY); u.uFocusSize.value = P.focusSize;
  u.uFocusSoft.value = P.focusSoftness; u.uFocusRound.value = P.focusRoundness;
  u.uHalo.value = P.halo; u.uHaloSize.value = P.haloSize;
  u.uVignette.value = P.vignette; u.uVignetteColor.value.copy(srgb(P.vignetteColor)); u.uVignetteDesat.value = P.vignetteDesaturate;
  setPalette(P);
  if (typeof document !== 'undefined' && document.body.style.background !== P.background) document.body.style.background = P.background;
}

const BOUNCE_BASE = lin('#8a8f7a');
const MOON_DIR = new THREE.Vector2();

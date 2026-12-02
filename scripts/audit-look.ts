import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { DEFAULT_LOOK, DEFAULT_PERIODS, freshLook } from '../src/render/look';
import { PALETTE, PALETTE_RAMPS } from '../src/render/paletteData';
import { PALETTE_LAB, PALETTE_RGB, setPalette, tunedPalette } from '../src/render/palette';
import { PERIOD_HOURS, skyAt, createSky } from '../src/world/sky';

Object.assign(globalThis, { location: { search: '' } });
const { applyLook, createPost } = await import('../src/render/post');
const { toonMat, U } = await import('../src/render/shared');
const { DEFAULT_TUNING, LOOK_CONFIG, LOOK_BINDINGS, migrateLookState, panelPatch, readTuning } = await import('../src/ui/lookConfig');

const close = (a: number, b: number, message = '') => assert.ok(Math.abs(a - b) < 1e-6, `${message}: ${a} ≠ ${b}`);
const sky = createSky;

test('every look value has one panel control and survives a complete round trip', () => {
  const leaves = (o: object, p = ''): string[] => Object.entries(o).flatMap(([k, v]) => {
    const path = p ? `${p}.${k}` : k;
    return v && typeof v === 'object' ? leaves(v, path) : [path];
  });
  const paths = LOOK_BINDINGS.map(b => b.model);
  assert.equal(new Set(paths).size, paths.length, 'controls must not write competing values');
  assert.deepEqual(new Set(paths), new Set(leaves(DEFAULT_TUNING)));
  assert.deepEqual(readTuning(panelPatch(DEFAULT_TUNING)), DEFAULT_TUNING);
  const a = readTuning({}), b = readTuning({});
  a.paletteColors[0] = '#ff0000'; a.timeOfDay.night.lightIntensity = 0;
  assert.equal(b.paletteColors[0], PALETTE[0]);
  assert.equal(DEFAULT_LOOK.timeOfDay.night.lightIntensity, 1.25);
  assert.equal(DEFAULT_LOOK.timeOfDay.night.moonElevation, 51);
});

test('targeted resets leave other sections, camera and drawing values alone', () => {
  const look = structuredClone(DEFAULT_TUNING);
  look.temperature = 0.6; look.sunIntensity = 2; look.paletteColors[0] = '#123456'; look.zoom = 4;
  const values = panelPatch(look);
  Object.assign(values, panelPatch(DEFAULT_TUNING, 'colourGrading'));
  const reset = readTuning(values);
  assert.equal(reset.temperature, 0); assert.equal(reset.sunIntensity, 2);
  assert.equal(reset.paletteColors[0], '#123456'); assert.equal(reset.zoom, 4);
  const ramp = panelPatch(DEFAULT_TUNING, 'palette.advanced.ramps.blossom');
  assert.deepEqual(Object.keys(ramp), ['palette']);
  const range = PALETTE_RAMPS.find(r => r.key === 'blossom')!;
  const changed = readTuning({ palette: { advanced: { ramps: { blossom: { colour1: '#ff0000' } } } } });
  assert.equal(changed.paletteColors[range.start], '#ff0000');
  assert.equal(changed.paletteColors[range.start - 1], PALETTE[range.start - 1]);
});

test('legacy values, base version and named versions migrate without losing edits or metadata', () => {
  const state = {
    values: { 'colourGrading.tone': 0.7, 'colourGrading.palette': false, 'sunAndShadows.sunAzimuth': 210 },
    baseValues: { 'colourGrading.lift': '#112233', 'colourGrading.paletteDither': 0.2 },
    presets: [{ id: 'saved', name: 'Evening', thumbnail: 'keep', values: { 'colourGrading.toneShadow': '#667788', 'camera.zoom': 3 } }],
    activePresetId: 'saved',
  };
  const migrated = migrateLookState(structuredClone(state)) as typeof state;
  const v = migrated.values as Record<string, unknown>;
  assert.equal(v['colourGrading.advanced.splitToning.tone'], 0.7);
  assert.equal(v['palette.palette'], false); assert.equal(v['sunAndShadows.sunAzimuth'], 210);
  assert.equal((migrated.baseValues as Record<string, unknown>)['colourGrading.advanced.lift'], '#112233');
  assert.equal((migrated.presets[0].values as Record<string, unknown>)['colourGrading.advanced.splitToning.toneShadow'], '#667788');
  assert.equal(migrated.presets[0].thumbnail, 'keep'); assert.equal(migrated.activePresetId, 'saved');
  assert.deepEqual(migrateLookState(structuredClone(migrated)), migrated, 'migration is idempotent');
});

test('legacy moon defaults migrate once, preserving custom looks and every saved version', () => {
  const state = {
    values: { 'timeOfDay.night.moonIntensity': 0.9, 'atmosphere.shafts': 0.44 },
    baseValues: { 'timeOfDay.night.moonIntensity': 0.9, 'timeOfDay.night.sceneTint': '#334455' },
    presets: [
      { name: 'Former default', values: { 'timeOfDay.night.moonIntensity': 0.9 } },
      { name: 'Custom moon', values: { 'timeOfDay.night.moonIntensity': 0.45 } },
    ],
  };
  const migrated = migrateLookState(structuredClone(state), true) as typeof state;
  assert.equal(migrated.values['timeOfDay.night.moonIntensity'], 1.25);
  assert.equal(migrated.values['atmosphere.shafts'], 0.44);
  assert.equal(migrated.baseValues['timeOfDay.night.sceneTint'], '#334455');
  assert.equal(migrated.presets[0].values['timeOfDay.night.moonIntensity'], 1.25);
  assert.equal(migrated.presets[1].values['timeOfDay.night.moonIntensity'], 0.45);
  assert.deepEqual(migrateLookState(structuredClone(migrated), true), migrated);
  assert.equal((migrateLookState(structuredClone(state)) as typeof state).values['timeOfDay.night.moonIntensity'], 0.9, 'a later deliberate 0.9 is not repeatedly migrated');
});

test('invalid persisted input cannot introduce NaN, out-of-range values or unknown colour modes', () => {
  const t = readTuning({
    sunAndShadows: { sunIntensity: Infinity, groundBounce: -5, lightingMode: 'invalid', sunColor: 'bad' },
    colourGrading: { temperature: 5, advanced: { tonalRanges: { blackPoint: 100, whitePoint: -100 } } },
    palette: { ditherPattern: 'invalid' },
  });
  assert.equal(t.sunIntensity, DEFAULT_LOOK.sunIntensity); assert.equal(t.groundBounce, 0);
  assert.equal(t.sunColor, '#ffffff'); assert.equal(t.lightingMode, 'followTime');
  assert.equal(t.temperature, 1); assert.equal(t.blackPoint, 0.2); assert.equal(t.whitePoint, 0.6);
  assert.equal(t.ditherPattern, 'ordered4');
});

test('named DialKit versions restore the complete look, including profiles and individual palette stops', async () => {
  const { createDialKit, DialStore } = await import('dialkit/vanilla');
  const kit = createDialKit('Look audit', LOOK_CONFIG, { id: 'niwa-look-audit', persist: false });
  try {
    const first = structuredClone(DEFAULT_TUNING);
    first.temperature = 0.5; first.paletteColors[85] = '#ffcccc'; first.timeOfDay.night.lightIntensity = 0.4;
    kit.setValues(panelPatch(first) as never);
    const saved = DialStore.savePreset(kit.id, 'Warm blossom');
    const second = structuredClone(DEFAULT_TUNING);
    second.temperature = -0.5; second.paletteColors[85] = '#aabbff'; second.timeOfDay.night.lightIntensity = 1.2;
    kit.setValues(panelPatch(second) as never);
    DialStore.savePreset(kit.id, 'Cool blossom');
    DialStore.loadPreset(kit.id, saved);
    assert.deepEqual(readTuning(kit.getValues()), first);
    assert.equal(DialStore.getPresets(kit.id).length, 2);
    kit.setValues(panelPatch(DEFAULT_TUNING, 'palette.advanced.ramps.blossom') as never);
    const reset = readTuning(kit.getValues());
    assert.equal(reset.paletteColors[85], PALETTE[85]); assert.equal(reset.temperature, 0.5);
    assert.equal(reset.timeOfDay.night.lightIntensity, 0.4);
  } finally { kit.destroy(); }
});

test('daytime uses the day controls and each exact phase uses its own lighting profile', () => {
  const base = freshLook(), out = sky();
  base.sunIntensity = 1.8; base.sunColor = '#ffeedd';
  skyAt(base, 12, out);
  close(out.look.sunIntensity, 1.8); assert.equal(out.look.sunColor, '#ffeedd');
  close(out.look.sunElevation, base.sunElevation); assert.deepEqual(out.tint.toArray(), [1, 1, 1]);
  for (const p of ['dawn', 'dusk', 'night'] as const) {
    const profile = base.timeOfDay[p];
    profile.lightIntensity = 0; profile.lightColor = '#223344';
    skyAt(base, PERIOD_HOURS[p], out);
    close(out.look.sunIntensity, 0, p);
    assert.equal(p === 'night' ? out.moon.color : out.look.sunColor, '#223344');
    if (p === 'night') close(out.moon.intensity, 0);
    assert.equal(out.look.hazeColor, profile.hazeColor);
  }
  assert.equal(DEFAULT_PERIODS.night.lightIntensity, 1.25);
});

const direction = (azimuth: number, elevation: number) => {
  const az = azimuth * Math.PI / 180, el = elevation * Math.PI / 180;
  return new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
};
test('a subdued moon look retains an independent orbit and stays below the brighter toon bands', () => {
  const base = freshLook();
  // Keep coverage for the subdued look independently of the artist's current code defaults.
  base.timeOfDay.night.lightIntensity = 0.12; base.timeOfDay.night.moonElevation = 35;
  const flatLight = (hour: number) => {
    const s = skyAt(base, hour, sky());
    return s.look.ambient + s.look.sunIntensity * Math.sin(s.look.sunElevation * Math.PI / 180) + s.moon.intensity * Math.sin(s.moon.elevation * Math.PI / 180);
  };
  assert.ok(flatLight(0) < flatLight(19 + 23 / 60), 'midnight stays dimmer than the reported evening time');
  const midnight = skyAt(base, 0, sky());
  close(midnight.look.sunIntensity, 0); close(midnight.moon.intensity, 0.12); close(midnight.moon.elevation, 35);
  for (let hour = 19.8; hour < 28.6; hour += 0.1) {
    const s = skyAt(base, hour, sky());
    // Upper bound across all surface normals, including maximum band dither and ground form light.
    const strength = s.look.sunIntensity + s.moon.intensity;
    const brightest = s.look.ambient + strength + 0.3 * Math.min(1, strength) + (15 / 16 - 0.47) * s.look.dither;
    assert.ok(brightest < s.look.shadowBand, `night must not cross a brighter toon band at ${hour % 24}`);
  }
  base.sunAzimuth = 310; base.sunElevation = 89;
  const changedSun = skyAt(base, 0, sky());
  assert.deepEqual(changedSun.moon, midnight.moon, 'daytime sun controls cannot move or strengthen the moon');
  base.timeOfDay.night.moonAzimuth = 200; base.timeOfDay.night.moonElevation = 25;
  const changedMoon = skyAt(base, 0, sky());
  close(changedMoon.moon.azimuth, 200); close(changedMoon.moon.elevation, 25);
  const midday = skyAt(base, 12, sky());
  close(midday.moon.intensity, 0); close(midday.look.sunIntensity, base.sunIntensity);
});

test('sun and moon fade continuously without the former 19:18 and 05:18 direction flips', () => {
  const base = freshLook();
  for (const hour of [0, 4.6, 5.3, 6, 6.2, 18, 18.2, 19.3, 19.8]) {
    const before = skyAt(base, hour - 1e-6, sky()), after = skyAt(base, hour + 1e-6, sky());
    assert.ok(Math.abs(before.look.sunIntensity - after.look.sunIntensity) < 1e-5, `sun intensity jump at ${hour}`);
    assert.ok(Math.abs(before.moon.intensity - after.moon.intensity) < 1e-5, `moon intensity jump at ${hour}`);
    if (before.look.sunIntensity > 1e-4) close(direction(before.look.sunAzimuth, before.look.sunElevation).distanceTo(direction(after.look.sunAzimuth, after.look.sunElevation)), 0, 'sun direction');
    if (before.moon.intensity > 1e-4) close(direction(before.moon.azimuth, before.moon.elevation).distanceTo(direction(after.moon.azimuth, after.moon.elevation)), 0, 'moon direction');
  }
  const dusk = skyAt(base, 19, sky());
  assert.ok(dusk.look.sunIntensity > 0 && dusk.moon.intensity > 0, 'both sources coexist during the handoff');
});

test('time profiles interpolate continuously across midnight and preserve the input look', () => {
  const base = freshLook(), copy = structuredClone(base), before = sky(), after = sky();
  skyAt(base, 24 - 1e-7, before); skyAt(base, 0, after);
  close(before.look.sunIntensity, after.look.sunIntensity);
  close(before.tint.distanceTo(after.tint), 0);
  for (const hour of [0, 4.6, 5.3, 6.2, 8, 12, 16.4, 18.2, 19.3, 19.8, 23.99, 24, -1]) {
    skyAt(base, hour, after);
    assert.ok(Number.isFinite(after.look.sunElevation)); assert.ok(after.night >= 0 && after.night <= 1);
  }
  assert.deepEqual(base, copy);
});

test('manual lighting holds the chosen sun and night effects independently of the clock', () => {
  const base = freshLook(); base.lightingMode = 'manual'; base.manualNight = 0.7;
  base.sunElevation = 8; base.sunAzimuth = 320; base.sunIntensity = 0.2;
  for (const hour of [0, 6.2, 12, 18.2, 23]) {
    const out = skyAt(base, hour, sky());
    assert.deepEqual(out.look, base); assert.equal(out.night, 0.7); assert.deepEqual(out.tint.toArray(), [1, 1, 1]);
    assert.equal(out.moon.intensity, 0);
  }
});

test('ramp edits and family recolouring retain palette indices and leave other families unchanged', () => {
  const look = freshLook();
  assert.deepEqual(tunedPalette(look), PALETTE);
  look.familyAdjustments.foliage = { hue: 40, saturation: 0.1, lightness: 0.05 };
  const tuned = tunedPalette(look), touched = new Set(PALETTE_RAMPS.filter(r => r.family === 'foliage').flatMap(r => Array.from({ length: r.count }, (_, i) => r.start + i)));
  assert.equal(tuned.length, PALETTE.length);
  tuned.forEach((hex, i) => { if (!touched.has(i)) assert.equal(hex, PALETTE[i]); });
  assert.notEqual(tuned[0], PALETTE[0]);
  const lab = PALETTE_LAB.map(v => v.toArray());
  setPalette(look);
  assert.notDeepEqual(PALETTE_RGB[0].toArray(), new THREE.Vector3(28 / 255, 43 / 255, 42 / 255).toArray());
  assert.deepEqual(PALETTE_LAB.map(v => v.toArray()), lab, 'matching stays stable while output colours change');
  look.paletteColors[85] = 'invalid'; assert.equal(tunedPalette(look)[85], PALETTE[85]);
  setPalette(freshLook());
});

test('lighting, grading, haze and dither controls reach the actual rendering uniforms', () => {
  const look = freshLook(), post = createPost(new THREE.WebGLRenderTarget(4, 4));
  const sun = new THREE.DirectionalLight(), hemi = new THREE.HemisphereLight();
  look.sunColor = '#ff8844'; look.skyColor = '#88bbff'; look.groundBounce = 0;
  look.shadowStrength = 0.3; look.contactShadow = 0; look.ditherPattern = 'noise'; look.ditherSize = 3;
  look.temperature = 0.8; look.tint = -0.4; look.vibrance = 0.6;
  look.shadowsAdjustment = 0.7; look.highlightsAdjustment = -0.5;
  look.toneMid = '#cc8899'; look.toneMidStrength = 0.2; look.toneBalance = 0.5;
  look.hazeDensity = 0.4; look.hazeHeight = 5; look.hazeDistance = 30;
  look.lanternBrightness = 0; look.windowBrightness = 2; look.windowWarmth = 0;
  applyLook(look, sun, hemi, post.mat, new THREE.Vector3());
  const u = post.mat.uniforms;
  assert.equal(sun.color.getHexString(), 'ff8844'); assert.equal(hemi.color.getHexString(), '88bbff');
  assert.equal(hemi.groundColor.getHex(), 0); close(U.uShadowStrength.value, 0.3); close(U.uContactShadow.value, 0);
  assert.equal(U.uDitherPattern.value, 2); assert.equal(U.uDitherSize.value, 3);
  assert.equal(u.uVibrance.value, 0.6); assert.deepEqual(u.uTonal.value.toArray(), [0.7, 0, -0.5]);
  assert.equal(u.uToneMidStrength.value, 0.2); assert.equal(u.uToneBalance.value, 0.5);
  assert.equal(u.uHazeDensity.value, 0.4); assert.equal(u.uHazeHeight.value, 5); assert.equal(u.uHazeDistance.value, 30);
  assert.equal(U.uLampColor.value.length(), 0); close(U.uWindowLightColor.value.x, 2);
  applyLook(freshLook(), sun, hemi, post.mat, new THREE.Vector3());
  assert.deepEqual(u.uWhiteBalance.value.toArray(), [1, 1, 1]);
});

test('toon shader hooks include adjustable cast shadows and keep preprocessor directives on new lines', () => {
  for (const options of [{}, { water: true }, { clumps: true }, { billboard: 'upright' as const }]) {
    const material = toonMat(options);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.lambert.vertexShader, fragmentShader: THREE.ShaderLib.lambert.fragmentShader };
    material.onBeforeCompile(shader as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
    assert.ok(shader.fragmentShader.includes('mix(1.0, getShadow( directionalShadowMap'));
    assert.ok(shader.fragmentShader.includes('artDither(gl_FragCoord.xy)'));
    assert.ok(!/[^\n\s][ \t]*#(?:define|include|if)/.test(shader.fragmentShader), 'preprocessor directive glued to previous statement');
  }
});

test('resolved moonlight reaches a separate light and inactive sources do not render shadow maps', () => {
  const base = freshLook(), post = createPost(new THREE.WebGLRenderTarget(4, 4));
  const sun = new THREE.DirectionalLight(), moon = new THREE.DirectionalLight(), hemi = new THREE.HemisphereLight();
  const s = skyAt(base, 0, sky());
  applyLook(s.look, sun, hemi, post.mat, new THREE.Vector3(), { light: moon, state: s.moon });
  close(sun.intensity, 0); assert.equal(sun.castShadow, false);
  close(moon.intensity, 1.25 * Math.PI); assert.equal(moon.castShadow, true);
  close(s.moon.elevation, 51); close(U.uFormStrength.value, 1);
  close(moon.position.clone().normalize().dot(direction(s.moon.azimuth, s.moon.elevation)), 1);
  skyAt(base, 12, s);
  applyLook(s.look, sun, hemi, post.mat, new THREE.Vector3(), { light: moon, state: s.moon });
  close(moon.intensity, 0); assert.equal(moon.castShadow, false); assert.equal(sun.castShadow, true);
  close(U.uFormStrength.value, 1);
  base.lightingMode = 'manual'; skyAt(base, 0, s);
  applyLook(s.look, sun, hemi, post.mat, new THREE.Vector3(), { light: moon, state: s.moon });
  close(moon.intensity, 0); close(sun.intensity, Math.PI * base.sunIntensity);
});

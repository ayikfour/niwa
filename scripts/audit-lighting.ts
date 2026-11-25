/** Approved visual anchors, whole-cycle continuity, weather and clock behavior. npm run audit:lighting */
import assert from 'node:assert/strict';
import { Color } from 'three';
import anchors from './fixtures/lighting-anchors.json';
import { DAY_LIGHTING, NIGHT_LIGHTING } from '../src/render/lighting';
import { Clock, createSky, skyAt } from '../src/world/sky';

const base = { ...DAY_LIGHTING.look };
const close = (a: number, b: number, context: string, tolerance = 1e-8) =>
  assert(Math.abs(a - b) < tolerance, `${context}: ${a} != ${b}`);
const sample = (hour: number, overcast = 0) => skyAt(base, hour, createSky(), overcast);
const angle = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const colourKeys = ['tint', 'skyColor', 'groundColor', 'fogColor', 'lampColor'] as const;
const effects = ['groundHaze', 'leaf', 'lampGain', 'lampShape', 'bloom'] as const;

// These snapshots came from the approved experiment, before its sampler or default look was changed.
for (const [name, expected] of Object.entries({ day: anchors.day, night: anchors.night })) {
  const actual = sample(expected.referenceHour);
  for (const key of Object.keys(expected.look) as (keyof typeof expected.look)[]) {
    const target = expected.look[key], value = actual.look[key];
    if (typeof target === 'number') close(value as number, target, `${name}.${key}`);
    else assert.equal(value, target, `${name}.${key}`);
  }
  for (const key of colourKeys) actual[key].forEach((v, i) => close(v, expected[key][i], `${name}.${key}[${i}]`));
  for (const key of effects) close(actual[key], expected[key], `${name}.${key}`);
}

const unchanged = JSON.stringify([base, DAY_LIGHTING, NIGHT_LIGHTING]);
let checks = 0;
for (const overcast of [0, 0.35, 0.7, 1]) {
  for (let minute = 0; minute <= 1440; minute++) {
    const hour = minute / 60, sky = sample(hour, overcast);
    assert(sky.night >= 0 && sky.night <= 1);
    for (const value of Object.values(sky.look)) {
      if (typeof value === 'number') assert(Number.isFinite(value));
      if (typeof value === 'string') assert.match(value, /^#[\da-f]{6}$/i);
    }
    assert(sky.look.sunElevation >= 17 && sky.look.sunElevation <= 89);
    assert(sky.look.sunAzimuth >= 0 && sky.look.sunAzimuth < 360);
    assert(sky.look.shadowBand < sky.look.halfBand && sky.look.halfBand < sky.look.highlightBand);
    for (const key of colourKeys) assert(sky[key].every(v => Number.isFinite(v) && v >= 0));
    assert(sky.bloom >= 0 && sky.bloom <= NIGHT_LIGHTING.bloom);
    assert(sky.look.palette);
    const clear = sample(hour);
    assert(sky.look.sunIntensity <= clear.look.sunIntensity + 1e-9);
    assert(sky.look.ambient >= clear.look.ambient - 1e-9);
    assert(sky.leaf <= clear.leaf + 1e-9);
    if (overcast === 1) { assert.equal(sky.look.shafts, 0); assert.equal(sky.look.clouds, 0); assert.equal(sky.leaf, 0); }
    // No direction jump where the old code switched sun/moon, across noon, or through midnight.
    const next = sample(hour + 0.001, overcast);
    assert(angle(sky.look.sunAzimuth, next.look.sunAzimuth) < 0.1);
    assert(Math.abs(sky.look.sunElevation - next.look.sunElevation) < 0.1);
    close(sky.night, next.night, 'continuous night amount', 0.002);
    for (const key of ['highlightColor', 'gain', 'toneHigh'] as const) {
      const c = new Color(sky.look[key]), n = new Color(next.look[key]);
      assert(Math.max(Math.abs(c.r - n.r), Math.abs(c.g - n.g), Math.abs(c.b - n.b)) < 0.015,
        `${key} must fade continuously through the clock`);
    }
    sky.tint.forEach((v, c) => close(v, next.tint[c], 'continuous surface tint', 0.002));
    checks++;
  }
}
assert.equal(JSON.stringify([base, DAY_LIGHTING, NIGHT_LIGHTING]), unchanged, 'Sampling must not mutate authored profiles');
assert.deepEqual(sample(0), sample(24), 'Midnight must wrap without a visual discontinuity');
assert.deepEqual(sample(-3), sample(21));
assert(sample(12).look.sunElevation > sample(16.6).look.sunElevation, 'Noon shadows should be shorter');
assert.equal(sample(12).bloom, 0, 'Daytime skips bloom');
assert(sample(18.2).bloom > 0 && sample(18.2).bloom < sample(21).bloom, 'Bloom fades in through dusk');
assert.equal(sample(12).night, 0); assert.equal(sample(21).night, 1);
// High sun must not stack amber highlights with a blue-suppressing surface tint.
const noon = sample(12.45), afternoon = sample(16.6);
assert(Math.max(...noon.tint) - Math.min(...noon.tint) < 0.01, 'Midday surface tint must be neutral');
const noonWhite = new Color(noon.look.highlightColor), afternoonWhite = new Color(afternoon.look.highlightColor);
assert(noonWhite.b / noonWhite.r > 0.8, 'Midday whites must retain their blue channel');
assert(noonWhite.b / noonWhite.r > afternoonWhite.b / afternoonWhite.r, 'Noon must be less amber than afternoon');
assert(noon.look.tone < afternoon.look.tone, 'Reduce the stacked split tone at noon');
for (const key of ['contrast', 'highlightBoost', 'shadowBand', 'halfBand', 'highlightBand', 'waterDeep', 'waterMid', 'waterShallow'] as const) {
  assert.equal(noon.look[key], afternoon.look[key], `Neutral noon must preserve ${key}`);
}
const manual = { ...base, shadows: false, palette: false };
assert.equal(skyAt(manual, 21, createSky()).look.shadows, false);
assert.equal(skyAt(manual, 21, createSky()).look.palette, false);
const clock = new Clock(); clock.hour = 23.99; clock.update(1);
assert.equal(clock.day, 2); assert(clock.hour >= 0 && clock.hour < 24);
clock.playing = false; const paused = clock.hour; clock.update(10); assert.equal(clock.hour, paused);
clock.hour = 18.2; assert.equal(clock.label, '18:12');
clock.hour = 16.6; assert.equal(clock.label, '16:36');
console.log(`Lighting audit passed: approved anchors, ${checks} time/weather samples, continuous directions, bloom, and clock wrap/pause.`);

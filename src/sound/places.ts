import { Tape, between, bed, biquad, bubble, grain, hz, mix, pitchBetween, smooth, struck, sweep, tightBand, tone, wander, SR, type Rng } from './dsp';
import { jingle, knock, one, ring, type Sound } from './touch';

/** Where you are: the air, water, creatures, people and things of the island. */

/** Drops: `n` small bubbles over a loop, louder ones rarer. */
function drops(t: Tape, r: Rng, n: number, lo: number, hi: number, ms: [number, number], gain: number, wide = 0.8, when: (u: number) => number = (u) => u) {
  for (let i = 0; i < n; i++) t.add(bubble(pitchBetween(r, lo, hi), between(r, ms[0], ms[1]) / 1000, between(r, 0.05, 0.5)), when(r()) * t.seconds, gain * r() ** 2.2, (r() - 0.5) * 2 * wide);
}
/** Leaves: fine grains in gusts. */
function leaves(t: Tape, r: Rng, n: number, lo: number, hi: number, gain: number, g: (t: number) => number, ms = 8) {
  for (let i = 0; i < n; i++) { const at = r() * t.seconds, k = g(at); if (r() < k) t.add(grain(r, pitchBetween(r, lo, hi), between(r, ms * 0.5, ms * 1.6), 1), at, gain * k * between(r, 0.2, 1), (r() - 0.5) * 1.6); }
}
/** A bird's note: its pitch from a to b (and a bend between), in a soft swell. */
const chirp = (secs: number, a: number, b: number, c = (a + b) / 2, parts: readonly number[] = [1, 0.06]) =>
  tone(secs, (t) => { const u = t / secs; return (1 - u) * (1 - u) * a + 2 * u * (1 - u) * c + u * u * b; }, (t) => Math.sin(Math.PI * Math.min(1, t / secs)) ** 0.8, parts);
/** Far away: duller, quieter at the edges. */
const far = (t: Tape, f: number) => t.filter('low', f, 0.6);

export const PLACES: Record<string, Sound> = {
  // ---------- air and weather ----------
  breeze: { label: 'Open meadow', when: 'Grass and open ground', group: 'Air and weather', loop: true, takes: 1, make: ring(19, -34, (t, r) => {
    const w = wander(r, 19, 1, 5); bed(t, r, 'band', 420, 0.35, 0.5, (s) => 0.3 + 0.7 * w(s), 0.7); bed(t, r, 'band', 2600, 0.4, 0.1, (s) => w(s) ** 2.2, 0.9);
  }) },
  forest: { label: 'Forest leaves', when: 'Among trees', group: 'Air and weather', loop: true, takes: 1, make: ring(23, -33, (t, r) => {
    const w = wander(r, 23, 1, 7); bed(t, r, 'band', 900, 0.4, 0.28, (s) => 0.25 + 0.75 * w(s), 1.1); bed(t, r, 'band', 3800, 0.45, 0.24, (s) => 0.12 + w(s) ** 2, 1.1);
    leaves(t, r, 1500, 2400, 7000, 0.14, (s) => 0.15 + 0.85 * w(s) ** 2);
  }) },
  bamboo: { label: 'Bamboo grove', when: 'Among bamboo', group: 'Air and weather', loop: true, takes: 1, make: ring(21, -33, (t, r) => {
    const w = wander(r, 21, 1, 6); bed(t, r, 'band', 3900, 0.6, 0.26, (s) => 0.15 + w(s) ** 2, 0.8); bed(t, r, 'band', 700, 0.4, 0.16, w);
    leaves(t, r, 1200, 3000, 6800, 0.13, w, 11);
    // stems knock in the gusts, and one now and then creaks
    for (let i = 0; i < 16; i++) { const at = r() * 21; if (w(at) < 0.5) continue; const f = pitchBetween(r, 380, 760); t.add(struck([[f, 1, 0.13], [f * 2.76, 0.4, 0.07], [f * 5.2, 0.1, 0.04]], 0.3, r, 0.001), at, 0.16 * between(r, 0.3, 1) * w(at), (r() - 0.5) * 1.4); }
  }) },
  gale: { label: 'Windy day', when: 'Windy weather', group: 'Air and weather', loop: true, takes: 1, make: ring(17, -28, (t, r) => {
    const w = wander(r, 17, 1, 8), w2 = wander(r, 17, 2, 9);
    bed(t, r, 'low', 260, 0.7, 1.1, (s) => 0.35 + 0.65 * w(s), 0.5); bed(t, r, 'band', 620, 0.6, 0.45, (s) => 0.2 + w(s) ** 1.6, 0.6); bed(t, r, 'band', 3200, 0.4, 0.17, (s) => w(s) ** 2, 0.6);
    // a low moan round the eaves
    for (const c of [t.l, t.r]) { const x = tightBand(17, r, 400, 14, 8); for (let i = 0; i < t.n; i++) c[i] += x[i] * 1.6 * w2(i / SR) ** 3; }
  }) },
  rainLeaves: { label: 'Rain on leaves', when: 'Rain, over ground and trees', group: 'Air and weather', loop: true, takes: 1, make: ring(13, -28, (t, r) => {
    bed(t, r, 'band', 2900, 0.45, 0.2); bed(t, r, 'band', 1100, 0.4, 0.12, wander(r, 13, 1, 5));
    for (let i = 0; i < 2600; i++) t.add(grain(r, pitchBetween(r, 1100, 5200), between(r, 1.5, 6), 1), r() * 13, 0.35 * r() ** 3, (r() - 0.5) * 1.8);
    drops(t, r, 120, 500, 1600, [8, 22], 0.22);
  }) },
  rainRoof: { label: 'Rain on roof tiles', when: 'Rain, over houses', group: 'Air and weather', loop: true, takes: 1, reworked: true, make: ring(13, -27, (t, r) => {
    // dry clay: short hard ticks with no water in them, over the roof's own low drumming
    for (let i = 0; i < 3000; i++) { const f = pitchBetween(r, 1500, 3400), g = r() ** 2.2; t.add(struck([[f, 1, 0.007], [f * 1.43, 0.8, 0.005], [f * 2.2, 0.4, 0.004]], 0.016, r, 0.0003), r() * 13, 0.3 * g, (r() - 0.5) * 1.7); }
    for (let i = 0; i < 900; i++) { const f = pitchBetween(r, 240, 560); t.add(struck([[f, 1, 0.03], [f * 1.7, 0.4, 0.018]], 0.05, r, 0.001), r() * 13, 0.2 * r() ** 2, (r() - 0.5) * 1.4); }
    bed(t, r, 'band', 1500, 0.5, 0.05); bed(t, r, 'band', 420, 0.6, 0.05);
    // off the eaves onto stone: a spat, not a plop
    for (let k = 0; k < 4; k++) { const p = (r() - 0.5) * 1.4, gap = 13 / Math.round(between(r, 16, 24)), from = r() * gap; for (let s = 0; s < 12.9; s += gap) t.add(grain(r, between(r, 1300, 2100), 7, 0.8), from + s + 0.05 * r(), 0.3, p); }
  }) },
  rainWater: { label: 'Rain on water', when: 'Rain, over ponds and paddies', group: 'Air and weather', loop: true, takes: 1, reworked: true, make: ring(13, -29, (t, r) => {
    bed(t, r, 'band', 1100, 0.4, 0.09); bed(t, r, 'low', 420, 0.5, 0.06);
    drops(t, r, 1900, 330, 1250, [8, 24], 0.26); drops(t, r, 190, 190, 420, [25, 60], 0.24);
  }) },
  snow: { label: 'Snow hush', when: 'Snowfall (everything else is muffled too)', group: 'Air and weather', loop: true, takes: 1, reworked: true, make: ring(23, -31, (t, r) => {
    // a soft, close wind that breathes, and now and then snow sliding off a branch
    const w = wander(r, 23, 1, 5); bed(t, r, 'band', 520, 0.45, 0.6, (s) => 0.35 + 0.65 * w(s), 0.8); bed(t, r, 'band', 1400, 0.4, 0.14, (s) => w(s) ** 1.6, 0.8);
    for (let k = 0; k < 4; k++) t.add(sweep(0.9, r, (u) => 900 - 520 * u, (u) => smooth(0, 0.18, u) * (1 - u) ** 1.8, 0.7), 2 + k * 5.5 + 2 * r(), 0.22, (r() - 0.5) * 1.4);
  }) },

  // ---------- water ----------
  brook: { label: 'Brook', when: 'Beside a stream', group: 'Water', loop: true, takes: 1, make: ring(17, -30, (t, r) => {
    const w = wander(r, 17, 3, 11);
    bed(t, r, 'band', 780, 0.45, 0.1, (s) => 0.6 + 0.4 * w(s)); bed(t, r, 'band', 2300, 0.5, 0.05, (s) => 0.5 + 0.5 * w(s));
    drops(t, r, 2600, 420, 2400, [8, 34], 0.22); drops(t, r, 300, 240, 520, [25, 70], 0.25, 0.6);
  }) },
  fall: { label: 'Waterfall', when: 'Near a fall', group: 'Water', loop: true, takes: 1, make: ring(13, -27, (t, r) => {
    bed(t, r, 'low', 700, 0.5, 0.35, (s) => 0.9 + 0.1 * Math.sin(s * 6.28318 * 3 / 13)); bed(t, r, 'band', 1700, 0.35, 0.22); bed(t, r, 'band', 5200, 0.5, 0.06);
    drops(t, r, 900, 260, 1100, [10, 40], 0.25);
  }) },
  pond: { label: 'Still pond', when: 'Beside still water', group: 'Water', loop: true, takes: 1, make: ring(23, -38, (t, r) => {
    const w = wander(r, 23, 6, 14); bed(t, r, 'low', 420, 0.5, 0.12, (s) => w(s) ** 3);
    for (let k = 0; k < 17; k++) { const at = r() * 23, p = (r() - 0.5) * 1.4; for (let i = 0; i < 9; i++) t.add(bubble(pitchBetween(r, 300, 900), between(r, 0.02, 0.06), 0.3), at + r() * 0.5, 0.1 * r(), p + (r() - 0.5) * 0.3); }
  }, -20) },
  paddy: { label: 'Rice field', when: 'By rice fields', group: 'Water', loop: true, takes: 1, reworked: true, make: ring(19, -33, (t, r) => {
    // the rice brushing together, and a thin steady run of water through the notch in the bund
    const w = wander(r, 19, 1, 6), q = wander(r, 19, 20, 60);
    bed(t, r, 'band', 2700, 0.5, 0.2, (s) => 0.15 + 0.85 * w(s) ** 1.6, 0.6); bed(t, r, 'band', 900, 0.4, 0.06, w);
    leaves(t, r, 1300, 1900, 5200, 0.1, (s) => 0.2 + 0.8 * w(s), 12);
    bed(t, r, 'band', 1250, 1, 0.07, (s) => 0.6 + 0.4 * q(s)); drops(t, r, 1500, 520, 1300, [4, 12], 0.06, 0.4);
  }) },

  // ---------- creatures (heard, not seen) ----------
  sparrow: { label: 'Sparrows', when: 'Daytime, by houses', group: 'Creatures', takes: 6, make: one(1.5, -22, (t, r) => {
    const n = 2 + Math.floor(r() * 4), p = (r() - 0.5) * 1.2; let at = 0.02;
    for (let i = 0; i < n; i++) { const f = between(r, 3500, 4400), s = between(r, 0.05, 0.09); t.add(chirp(s, f * 0.9, f * between(r, 0.78, 0.95), f * 1.18), at, between(r, 0.4, 1), p); at += s + between(r, 0.08, 0.24); }
  }) },
  uguisu: { label: 'Bush warbler', when: 'Spring mornings, near trees', group: 'Creatures', takes: 3, hard: true, make: one(2.4, -21, (t, r) => {
    // ho——, hokekyo: a long pure swell, then a leap, a drop, and a fast fall
    const k = between(r, 0.96, 1.05), f = 1180 * k;
    t.add(tone(1.05, () => f, (s) => smooth(0, 0.85, s) ** 1.6 * smooth(0, 0.06, 1.05 - s), [1, 0.02]), 0.02, 0.75);
    t.add(chirp(0.1, 2050 * k, 2500 * k), 1.12, 0.9); t.add(chirp(0.15, 2900 * k, 3900 * k, 4300 * k), 1.235, 1); t.add(chirp(0.22, 3300 * k, 1900 * k, 2100 * k), 1.4, 0.85);
  }) },
  kite: { label: 'Black kite', when: 'High over open land, clear days', group: 'Creatures', takes: 3, hard: true, make: one(2.6, -25, (t, r) => {
    const f = 2700 * between(r, 0.95, 1.05); // piiii—hyorororo
    t.add(tone(2.2, (s) => f * (1 + 0.16 * smooth(0, 0.5, s) - 0.4 * smooth(0.75, 2.2, s)) * (1 + (s > 0.8 ? 0.045 * Math.sin((s - 0.8) * 6.283 * 9.5) : 0)), (s) => smooth(0, 0.2, s) * smooth(0, 0.5, 2.2 - s) * (s > 0.8 ? 0.62 + 0.38 * Math.cos((s - 0.8) * 6.283 * 9.5) : 1), [1, 0.1, 0.03]), 0.05, 1, 0.3);
    far(t, 3800);
  }) },
  crow: { label: 'Crow', when: 'Dusk, toward the hills', group: 'Creatures', takes: 3, hard: true, make: one(1.9, -25, (t, r) => {
    const f = between(r, 440, 520); let at = 0.03;
    for (let i = 0; i < 2 + Math.floor(r() * 2); i++) {
      const x = tone(0.36, (s) => f * (1.1 - 0.25 * (s / 0.36)) * (1 + 0.05 * Math.sin(s * 430)), (s) => Math.sin(Math.PI * s / 0.36) ** 0.6, [0.5, 0.8, 1, 0.9, 0.7, 0.5, 0.35, 0.2]);
      biquad(x, 'band', 1350, 0.8); t.add(x, at, 1, -0.2); at += between(r, 0.46, 0.56);
    }
    far(t, 2200);
  }) },
  frogs: { label: 'Frogs', when: 'By paddies, early summer nights', group: 'Creatures', loop: true, takes: 1, reworked: true, make: ring(17, -30, (t, r) => {
    for (let k = 0; k < 8; k++) {
      const f = pitchBetween(r, 430, 820), p = (r() - 0.5) * 1.8, g = between(r, 0.12, 1) ** 1.6, rate = between(r, 2.2, 3.2), purr = between(r, 34, 52);
      // each keeps its own beat for a while, rests, and starts again
      for (let at = r() * 4; at < 17 - 1; at += between(r, 2.5, 6)) { const n = 4 + Math.floor(r() * 9); for (let i = 0; i < n; i++, at += 1 / rate) {
        const x = tone(0.21, (s) => f * (1 + 0.06 * s / 0.21), (s) => Math.sin(Math.PI * s / 0.21) * (0.5 + 0.5 * Math.sin(s * 6.283 * purr)), [1, 0.7, 0.35, 0.12]); t.add(x, at, g * between(r, 0.8, 1), p);
      } }
    }
  }, -15) },
  higurashi: { label: 'Evening cicada', when: 'Summer dawn and dusk, forest', group: 'Creatures', takes: 3, hard: true, make: one(5.2, -24, (t, r) => {
    // kana-kana-kana: quick clear pulses that slow, sink and die away
    const f = 4250 * between(r, 0.97, 1.03), p = (r() - 0.5) * 1.2; let at = 0.05, gap = 0.1;
    for (let i = 0; at < 4.7; i++) { const u = at / 4.7, s = gap * 0.92; t.add(tone(s, (q) => f * (1 - 0.1 * u) * (1 + 0.035 * q / s), (q) => Math.sin(Math.PI * q / s) ** 0.7, [1, 0.12]), at, smooth(0, 0.12, u) * (1 - u) ** 0.9, p); at += gap; gap *= 1.018; }
  }) },
  minmin: { label: 'Summer cicadas', when: 'Summer days, forest', group: 'Creatures', loop: true, takes: 1, hard: true, make: ring(15, -35, (t, r) => {
    for (let k = 0; k < 3; k++) { const f = pitchBetween(r, 3400, 5200), w = wander(r, 15, 1, 4), p = (r() - 0.5) * 1.6, x = tightBand(15, r, f, 9, 6); const am = Math.round(between(r, 30, 90) * 15) / 15 * 6.28318;
      for (let i = 0; i < x.length; i++) { const s = i / SR; x[i] *= (0.5 + 0.5 * Math.sin(s * am)) * (0.2 + 0.8 * w(s)); } t.add(x.subarray(0, t.n) as Float32Array, 0, 1, p); }
  }) },
  suzumushi: { label: 'Bell crickets', when: 'Autumn nights, grass', group: 'Creatures', loop: true, takes: 1, make: ring(19, -35, (t, r) => {
    for (let k = 0; k < 4; k++) {
      const f = pitchBetween(r, 3900, 4500), p = (r() - 0.5) * 1.8, g = between(r, 0.15, 1) ** 1.5;
      for (let at = r() * 3; at < 17; at += between(r, 2.2, 4.5)) { const s = between(r, 1.1, 1.7), x = tone(s, () => f, (q) => smooth(0, 0.25, q) * smooth(0, 0.5, s - q) * (0.55 + 0.45 * Math.sin(q * 6.283 * 27)), [1, 0.05]); t.add(x, at, g, p); }
    }
  }, -18) },
  koorogi: { label: 'Field crickets', when: 'Late summer and autumn nights', group: 'Creatures', loop: true, takes: 1, make: ring(17, -36, (t, r) => {
    for (let k = 0; k < 5; k++) {
      const f = pitchBetween(r, 3200, 4100), p = (r() - 0.5) * 1.8, g = between(r, 0.15, 1), rate = between(r, 1.1, 1.7);
      const n = Math.round(17 * rate), from = r(); // (a whole number of chirps, so it goes on past the seam)
      for (let c = 0; c < n; c++) for (let i = 0; i < 4; i++) t.add(chirp(0.045, f, f * 0.99, f * 1.005, [1]), from + c * 17 / n + i * 0.062, g * [0.5, 0.8, 1, 0.9][i], p);
    }
  }, -19) },
  owl: { label: 'Owl', when: 'Deep night, forest', group: 'Creatures', takes: 2, make: one(3.2, -25, (t, r) => {
    const f = 335 * between(r, 0.96, 1.04), hoo = (at: number, s: number, g: number) => t.add(tone(s, (q) => f * (1 - 0.04 * q / s), (q) => Math.sin(Math.PI * Math.min(1, q / s)) ** 0.7, [1, 0.12, 0.03]), at, g);
    hoo(0.05, 0.42, 0.8); hoo(0.62, 0.22, 0.5); hoo(1.75, 0.2, 0.45); hoo(2.02, 0.3, 0.7); hoo(2.4, 0.5, 0.9); far(t, 1600);
  }) },

  // ---------- village and shrine ----------
  villageDay: { label: 'Village by day', when: 'Among houses, daytime', group: 'Village and shrine', loop: true, takes: 1, make: ring(27, -38, (t, r) => {
    // someone planes, someone chops, geta pass by, a broom
    for (let k = 0; k < 3; k++) { const at = 2 + k * 9 + r() * 3, p = (r() - 0.5) * 1.4; for (let i = 0; i < 3 + r() * 3; i++) knock(t, r, at + i * 1.15 + 0.08 * r(), between(r, 190, 230), 0.28, 1.6, p); }
    for (let k = 0; k < 2; k++) { const at = 5 + k * 13, from = r() < 0.5 ? -0.9 : 0.9; for (let i = 0; i < 12; i++) knock(t, r, at + i * 0.47 + 0.02 * r(), i % 2 ? 610 : 560, 0.16 * Math.sin(Math.PI * (i + 1) / 13), 1, mix(from, -from, i / 11)); }
    for (let k = 0; k < 2; k++) { const at = 10 + k * 12 + r(), p = (r() - 0.5); for (let i = 0; i < 5; i++) t.add(sweep(0.42, r, (u) => 2300 + 900 * u, (u) => Math.sin(Math.PI * u) ** 1.5, 0.7), at + i * 0.85, 0.05, p + (i % 2 ? 0.1 : -0.1)); }
    far(t, 2600); bed(t, r, 'low', 300, 0.5, 0.02);
  }, -19) },
  nightWatch: { label: 'Fire watch', when: 'Among houses, at night', group: 'Village and shrine', takes: 2, make: one(3.4, -22, (t, r) => {
    // the watchman's clappers: chon, chon … chon
    for (const [at, g] of [[0.05, 0.8], [0.85, 1], [1.65, 0.7]]) t.add(struck([[1180, 1, 0.22], [1870, 0.6, 0.16], [3010, 0.3, 0.1]], 1, r, 0.0005), at, g * 0.5, -0.35);
    far(t, 3000);
  }) },
  shrineHush: { label: 'Shrine grounds', when: 'In a shrine precinct', group: 'Village and shrine', loop: true, takes: 1, make: ring(23, -38, (t, r) => {
    const w = wander(r, 23, 1, 5); bed(t, r, 'band', 520, 0.4, 0.2, (s) => 0.3 + 0.7 * w(s), 1); bed(t, r, 'band', 3300, 0.5, 0.05, (s) => w(s) ** 2);
    // the purification basin, slowly
    for (let s = 0.4; s < 22.5; s += between(r, 0.5, 1.5)) t.add(bubble(pitchBetween(r, 900, 1500), 0.03, 0.3), s, 0.1 * between(r, 0.3, 1), 0.35);
  }, -19) },
  suzu: { label: 'Shrine bell', when: 'At a shrine, now and then', group: 'Village and shrine', takes: 3, make: one(2.8, -16, (t, r) => {
    // the rope is shaken: the pellet rattles round the big round bell three times
    for (let k = 0; k < 3; k++) for (let i = 0; i < 4; i++) { const at = 0.03 + k * 0.34 + i * between(r, 0.045, 0.075), g = (0.6 + 0.4 * r()) * (i ? 0.6 : 1) * (1 - 0.15 * k); t.add(struck([[915, 0.7, 0.5], [1490, 1, 0.45], [2280, 0.6, 0.35], [3390, 0.4, 0.25], [4720, 0.22, 0.18]].map(([f, a, d]) => [f * (1 + 0.01 * (r() - 0.5)), a, d] as const), 1.2, r, 0.0005), at, 0.22 * g, (r() - 0.5) * 0.2); }
  }) },
  kagura: { label: 'Kagura bells', when: 'Placing an offering; a festival day', group: 'Village and shrine', takes: 3, make: one(2.4, -18, (t, r) => { jingle(t, r, 0.02, 0.14, 12, 0.3); jingle(t, r, 0.55, 0.5, 22, 0.24); }) },
  bonsho: { label: 'Distant temple bell', when: 'Dusk, from beyond the island', group: 'Village and shrine', takes: 2, make: one(11, -17, (t, r) => {
    const f = 104; // one long stroke, its tone beating as it fades
    t.add(struck([[f, 0.8, 11], [f * 1.006, 0.6, 10], [f * 1.98, 0.8, 7], [f * 2.0, 0.4, 6.5], [f * 2.97, 0.4, 4], [f * 4.12, 0.28, 2.6], [f * 5.43, 0.2, 1.6], [f * 6.8, 0.12, 1]], 10.9, r, 0.012), 0.02, 0.4);
    t.add(sweep(0.12, r, () => 220, (u) => (1 - u) ** 2, 1), 0.02, 0.2); far(t, 1400);
    const n = t.n; t.each((v, i) => v * smooth(0, 0.25, 1 - i / n));
  }) },
  taiko: { label: 'Distant drum', when: 'A festival evening', group: 'Village and shrine', takes: 2, make: one(4.2, -17, (t, r) => {
    for (const [at, g] of [[0.03, 1], [1.15, 0.9], [1.95, 0.75], [2.45, 0.6], [2.75, 0.5], [2.98, 0.45], [3.15, 0.4]]) {
      t.add(tone(0.9, (s) => 72 + 26 * Math.exp(-s * 24), (s) => Math.exp(-s * 5.5) * Math.min(1, s / 0.004), [0.6, 1, 0.6, 0.25]), at, g * 0.6); t.add(sweep(0.08, r, () => 600, (u) => (1 - u) ** 2, 0.8), at, g * 0.12);
    }
    far(t, 900);
  }) },

  // ---------- objects ----------
  shishi: { label: 'Shishi-odoshi', when: 'Each time it tips and knocks', group: 'Objects', takes: 4, make: one(1.9, -14, (t, r) => {
    // it tips and pours, swings back, and knocks on the stone (0.9 s after it tips, as the model moves)
    for (let i = 0; i < 46; i++) t.add(bubble(pitchBetween(r, 480, 1700), between(r, 0.012, 0.04), 0.4), 0.1 + 0.62 * r() ** 0.9, 0.12 * r(), (r() - 0.5) * 0.4);
    t.add(sweep(0.5, r, (u) => 1700 - 500 * u, (u) => Math.sin(Math.PI * u), 0.7), 0.1, 0.04);
    const f = 545 * between(r, 0.98, 1.02);
    t.add(struck([[f, 1, 0.2], [f * 1.49, 0.35, 0.14], [f * 2.74, 0.5, 0.09], [f * 4.9, 0.2, 0.05]], 0.7, r, 0.0008), 0.9, 0.5); t.add(grain(r, 3200, 4), 0.9, 0.5);
    t.add(struck([[f, 1, 0.12], [f * 2.74, 0.3, 0.06]], 0.4, r, 0.001), 1.05, 0.06);
  }) },
  suikin: { label: 'Water harp', when: 'At a tsukubai basin', group: 'Objects', loop: true, takes: 1, make: ring(21, -35, (t, r) => {
    // suikinkutsu: drops fall into a buried jar and ring in it
    const jar = [81, 83, 86, 88, 90].map(hz);
    for (let at = 0.3; at < 20.5; at += between(r, 0.35, 1.9)) { const f = jar[Math.floor(r() * 5)] * between(r, 0.997, 1.003), p = (r() - 0.5) * 0.7; t.add(struck([[f, 1, 0.7], [f * 1.505, 0.28, 0.45], [f * 2.66, 0.14, 0.25]], 1, r, 0.002), at, 0.16 * between(r, 0.25, 1), p); t.add(bubble(f * 0.75, 0.018, 0.5), at, 0.06, p); if (r() < 0.4) t.add(struck([[f * 1.335, 1, 0.5]], 0.7, r, 0.002), at + between(r, 0.09, 0.2), 0.05, p); }
    drops(t, r, 130, 900, 2000, [8, 18], 0.05, 0.3);
  }, -21) },
  mill: { label: 'Watermill', when: 'Near a turning mill', group: 'Objects', loop: true, takes: 1, make: ring(16, -29, (t, r) => {
    // twelve paddles slap round, the axle creaks once a turn, and the pestle drops twice
    for (let turn = 0; turn < 4; turn++) {
      for (let k = 0; k < 12; k++) { const at = turn * 4 + k / 3 + 0.02 * r(); t.add(sweep(0.26, r, (u) => 1100 - 500 * u, (u) => Math.sin(Math.PI * u ** 0.6) ** 1.4, 0.6), at, 0.1 * between(r, 0.7, 1), (r() - 0.5) * 0.5); for (let i = 0; i < 9; i++) t.add(bubble(pitchBetween(r, 400, 1500), between(r, 0.012, 0.04), 0.4), at + r() * 0.3, 0.1 * r(), (r() - 0.5) * 0.7); }
      for (let k = 0; k < 2; k++) { const f = between(r, 205, 235), at = turn * 4 + 0.4 + k * 2 + 0.1 * r(), x = tone(0.42, (s) => f * (1 + 0.3 * s + 0.03 * Math.sin(s * 120)), (s) => Math.sin(Math.PI * s / 0.42) ** 2 * (0.6 + 0.4 * Math.sin(s * 6.283 * 38)), [0.4, 1, 0.7, 0.5, 0.4, 0.2]); t.add(biquad(x, 'band', 900, 0.9), at, 0.05, 0.2); knock(t, r, turn * 4 + 1.2 + k * 2, 128, 0.32, 2, -0.2); }
    }
    bed(t, r, 'band', 900, 0.5, 0.03);
  }, -14) },
  wheel: { label: 'Waterwheel', when: 'By a turning field waterwheel', group: 'Objects', loop: true, takes: 1, make: ring(14, -31, (t, r) => {
    // a light wheel: paddles dipping, ladles emptying into the trough, a thin pour off its end, the axle creaking once a turn
    for (let turn = 0; turn < 2; turn++) {
      for (let k = 0; k < 14; k++) {
        const at = turn * 7 + k / 2 + 0.03 * r(); t.add(sweep(0.2, r, (u) => 1500 - 600 * u, (u) => Math.sin(Math.PI * u ** 0.6) ** 1.4, 0.6), at, 0.05 * between(r, 0.6, 1), (r() - 0.5) * 0.5);
        for (let i = 0; i < 8; i++) t.add(bubble(pitchBetween(r, 600, 2100), between(r, 0.01, 0.03), 0.4), at + 0.15 + r() * 0.3, 0.09 * r(), (r() - 0.5) * 0.7);
      }
      const f = between(r, 290, 330); t.add(biquad(tone(0.3, (s) => f * (1 + 0.25 * s), (s) => Math.sin(Math.PI * s / 0.3) ** 2 * (0.6 + 0.4 * Math.sin(s * 6.283 * 34)), [0.4, 1, 0.6, 0.4, 0.2]), 'band', 1100, 0.9), turn * 7 + 2 + r(), 0.035, 0.15);
    }
    drops(t, r, 230, 800, 2200, [8, 20], 0.06, 0.3); bed(t, r, 'band', 1500, 0.5, 0.025);
  }, -16) },
  furin: { label: 'Wind chimes', when: 'A shrine in summer, with each gust', group: 'Objects', takes: 5, make: one(3, -19, (t, r) => {
    const n = 2 + Math.floor(r() * 3); let at = 0.02;
    for (let i = 0; i < n; i++) { const f = hz([93, 95, 98, 100, 102][Math.floor(r() * 5)]) * between(r, 0.995, 1.005); t.add(struck([[f, 1, 1.7], [f * 1.0025, 0.5, 1.6], [f * 2.32, 0.3, 0.7], [f * 3.9, 0.16, 0.35]], 2.4, r, 0.0006), at, 0.4 * between(r, 0.3, 1), (r() - 0.5) * 1); at += between(r, 0.09, 0.38); }
  }) },
  fireLoop: { label: 'Fire', when: 'By a torch or bonfire', group: 'Objects', loop: true, takes: 1, make: ring(13, -32, (t, r) => {
    const w = wander(r, 13, 3, 12); bed(t, r, 'band', 330, 0.6, 0.3, (s) => 0.4 + 0.6 * w(s)); bed(t, r, 'band', 1300, 0.4, 0.03, w);
    for (let k = 0; k < 46; k++) { const at = r() * 13, big = r() ** 3, n = 1 + Math.floor(r() * 5); for (let i = 0; i < n; i++) t.add(grain(r, pitchBetween(r, 1100, 5600), between(r, 0.8, 4), 1.2), at + r() * 0.12, 0.12 + 0.75 * big * r(), (r() - 0.5) * 0.7); }
  }, -15) },
  hiss: { label: 'Rain on the fire', when: 'Rain puts a fire out', group: 'Objects', takes: 3, make: one(2.4, -19, (t, r) => {
    for (let k = 0; k < 9; k++) { const s = between(r, 0.25, 0.7); t.add(sweep(s, r, (u) => 4200 - 1800 * u, (u) => smooth(0, 0.06, u) * Math.exp(-u * 4), 0.7), r() ** 1.4 * 1.6, 0.2 * between(r, 0.3, 1), (r() - 0.5) * 0.4); }
    t.add(sweep(2.2, r, (u) => 3600 - 1800 * u, (u) => smooth(0, 0.1, u) * (1 - u) ** 2, 0.6), 0, 0.12);
  }) },
};

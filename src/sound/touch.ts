import { Tape, between, bed, bubble, grain, hz, pitchBetween, seeded, smooth, struck, sweep, vary, wander, type Rng } from './dsp';

/**
 * Touch: what the player's hand does. Made of the island's own materials (wood, paper, earth, stone, water), short and
 * low, and where a sound has a pitch it's a note of the music's scale. Each comes in a few takes so a run of them
 * never repeats; levels here are relative to each other (the mixer sets them as a whole).
 */
export interface Sound {
  label: string;
  /** What the player does, or where it's heard. */
  when: string;
  group: Group;
  /** Loops while it's held or near. */
  loop?: boolean;
  /** How many takes there are to choose between. */
  takes: number;
  /** Changed after the first listening: to be heard again. */
  reworked?: boolean;
  /** Likely to need a recording: the hardest kind to synthesise. */
  hard?: boolean;
  /** Played from a recording (src/sound/recorded). */
  recorded?: boolean;
  make(seed: number): Tape;
}
export type Group = 'Interface' | 'Building' | 'Land' | 'Air and weather' | 'Water' | 'Creatures' | 'Village and shrine' | 'Objects';

type Modes = readonly (readonly [number, number, number])[];
const WOOD: Modes = [[1, 1, 0.09], [2.57, 0.45, 0.05], [4.2, 0.22, 0.03], [6.4, 0.1, 0.02]];
const scaled = (m: Modes, f: number, g = 1, t = 1): Modes => m.map(([a, b, c]) => [a * f, b * g, c * t] as const);

/** A knock on wood at `f` Hz. `hollow` rings longer. */
function knock(t: Tape, r: Rng, at: number, f: number, gain: number, hollow = 1, pan = 0) {
  t.add(struck(vary(scaled(WOOD, f, 1, hollow), r, 0.02), 0.35 * Math.max(1, hollow), r), at, gain * 0.5, pan);
  t.add(grain(r, Math.min(7000, f * 4.5), 5), at, gain * 0.5, pan);
}
/** A body of earth or timber coming down: a low thump with its dust. */
function thump(t: Tape, r: Rng, at: number, f: number, gain: number, dust = 0.4) {
  // (its weight sits at 130–320 Hz, not lower: laptop speakers play nothing under that)
  t.add(struck([[f, 0.55, 0.16], [f * 1.62, 1, 0.14], [f * 2.4, 0.75, 0.11], [f * 3.35, 0.4, 0.07]], 0.4, r, 0.002), at, gain * 0.55);
  const x = sweep(0.22, r, (u) => 420 - 260 * u, (u) => Math.min(1, u * 40) * Math.exp(-u * 8), 0.8);
  t.add(x, at, gain * 0.35);
  const y = sweep(0.34, r, (u) => 2400 - 900 * u, (u) => smooth(0, 0.12, u) * Math.exp(-u * 5), 0.8);
  t.add(y, at + 0.015, gain * dust * 0.1);
}
/** A handful of grains: `n` of them from `at`, bunched at the start, thinning out over `over` seconds. */
function scatter(t: Tape, r: Rng, at: number, over: number, n: number, lo: number, hi: number, ms: number, gain: number, wide = 0.5) {
  for (let i = 0; i < n; i++) t.add(grain(r, pitchBetween(r, lo, hi), between(r, ms * 0.6, ms * 1.4)), at + over * r() ** 1.8, gain * between(r, 0.2, 1), (r() - 0.5) * 2 * wide);
}
const one = (secs: number, peak: number, f: (t: Tape, r: Rng) => void) => (seed: number) => { const t = new Tape(secs); f(t, seeded(seed * 17 + 3)); t.filter('high', 45, 0.6); return t.trim().peakAt(peak); };
/** A loop at `level` dB, its loudest moments no higher than `top` dB (for those made of few events). */
const ring = (secs: number, level: number, f: (t: Tape, r: Rng) => void, top = -11) => (seed: number) => { const t = new Tape(secs, true); f(t, seeded(seed * 29 + 11)); return t.levelAt(level, top); };

/** The notes pitched touches use: D, E, F♯, A, B (the bright folk scale the music is in). */
const SCALE = [69, 71, 74, 76, 78, 81];
const scaleNote = (seed: number) => hz(SCALE[seed % SCALE.length]);

/** A soft wooden bar (a marimba's) struck with felt. */
function bar(t: Tape, r: Rng, at: number, midi: number, gain: number, ring: number, pan: number) {
  t.add(struck([[hz(midi), 1, 0.42 * ring], [hz(midi) * 3.93, 0.09, 0.09 * ring], [hz(midi) * 0.5, 0.12, 0.16 * ring]], 0.6, r, 0.0035), at, gain * 0.5, pan);
}

export const TOUCH: Record<string, Sound> = {
  // ---------- interface ----------
  tick: { label: 'Tap', when: 'Any button', group: 'Interface', takes: 4, make: one(0.16, -17, (t, r) => { knock(t, r, 0.002, 1180, 1, 0.45); }) },
  tool: { label: 'Paper slide', when: 'Change tool, switch tab', group: 'Interface', takes: 4, make: one(0.4, -18, (t, r) => {
    t.add(sweep(0.17, r, (u) => 1500 + 2300 * u, (u) => smooth(0, 0.3, u) * (1 - smooth(0.6, 1, u)), 0.9), 0, 0.16, -0.12);
    knock(t, r, 0.165, 720, 0.75, 0.55, 0.1); t.filter('low', 4200);
  }) },
  // a panel rising or going away: two soft wooden bars, up a fifth and back down, as quiet as the glass it's on
  open: { label: 'Soft bars, rising', when: 'Open Build or a panel', group: 'Interface', takes: 2, make: one(0.8, -20, (t, r) => { bar(t, r, 0, 74, 0.7, 0.8, -0.08); bar(t, r, 0.078, 81, 1, 1, 0.08); t.filter('low', 3000); }) },
  close: { label: 'Soft bars, falling', when: 'Close a panel', group: 'Interface', takes: 2, make: one(0.6, -22, (t, r) => { bar(t, r, 0, 81, 0.6, 0.5, 0.08); bar(t, r, 0.062, 74, 1, 0.65, -0.08); t.filter('low', 2600); }) },
  pick: { label: 'Woodblock', when: 'Select something on the island', group: 'Interface', takes: 1, make: one(0.5, -17, (t, r) => { knock(t, r, 0.002, hz(74), 1, 2.2); }) },
  deny: { label: 'Muffled knock', when: "Can't place it here", group: 'Interface', takes: 3, reworked: true, make: one(0.4, -13, (t, r) => {
    // two dull knocks on a damped block, the second lower: plain on any speaker
    knock(t, r, 0.002, 430, 0.9, 0.5); knock(t, r, 0.105, 340, 1, 0.55); t.filter('low', 1500);
  }) },
  step: { label: 'Bamboo tick', when: 'Each step of a slider', group: 'Interface', takes: 6, make: (seed) => one(0.12, -22, (t, r) => { t.add(struck(vary([[scaleNote(seed) * 2, 1, 0.045], [scaleNote(seed) * 5.4, 0.3, 0.02]], r, 0.004), 0.1, r), 0.002, 0.5); t.add(grain(r, 5200, 2), 0.002, 0.3); })(seed) },
  season: { label: 'Koto sweep', when: 'The season turns', group: 'Interface', takes: 2, make: () => new Tape(0.1) }, // (made of the koto: see music.ts)
  shutter: { label: 'Hyōshigi clap', when: 'Take a photo', group: 'Interface', takes: 3, make: one(0.9, -12, (t, r) => {
    t.add(struck(vary([[1320, 1, 0.16], [2090, 0.75, 0.12], [3370, 0.5, 0.08], [4850, 0.28, 0.05], [690, 0.25, 0.1]], r, 0.015), 0.8, r, 0.0003), 0.002, 0.5);
    t.add(grain(r, 4200, 4, 0.7), 0.002, 0.7);
  }) },

  // ---------- building ----------
  house: { label: 'Timber lands', when: 'Place a house or storehouse', group: 'Building', takes: 4, make: one(0.95, -8, (t, r) => {
    thump(t, r, 0.004, 86, 1, 0.5);
    knock(t, r, 0.004, 232, 0.8, 1.4); knock(t, r, 0.03, 318, 0.42, 1.2, -0.25);
    // its joints take up the weight
    knock(t, r, 0.17 + 0.03 * r(), 410, 0.24, 1.1, 0.3); knock(t, r, 0.27 + 0.04 * r(), 540, 0.11, 1, -0.2);
    scatter(t, r, 0.05, 0.45, 16, 1500, 4200, 5, 0.09);
  }) },
  small: { label: 'Wood set down', when: 'Place a lamp post, rack or fence', group: 'Building', takes: 4, make: one(0.5, -13, (t, r) => {
    knock(t, r, 0.003, 330, 0.9, 1.1); knock(t, r, 0.07 + 0.015 * r(), 400, 0.28, 0.9, 0.15); thump(t, r, 0.003, 130, 0.35, 0.3);
  }) },
  stone: { label: 'Stone set down', when: 'Place a stone lantern, basin or rock', group: 'Building', takes: 4, make: one(0.6, -11, (t, r) => {
    const m: Modes = [[910, 0.7, 0.07], [1460, 1, 0.06], [2330, 0.6, 0.045], [3720, 0.35, 0.03], [5210, 0.15, 0.02]];
    t.add(struck(vary(m, r, 0.06), 0.3, r, 0.0005), 0.003, 0.3); t.add(struck(vary(m, r, 0.06), 0.3, r, 0.0005), 0.052 + 0.02 * r(), 0.09, 0.15);
    thump(t, r, 0.003, 112, 0.75, 0.25); scatter(t, r, 0.02, 0.22, 12, 2200, 5200, 4, 0.12, 0.3);
  }) },
  tree: { label: 'Leaves settle', when: 'Place or grow a tree', group: 'Building', takes: 4, make: one(0.95, -14, (t, r) => {
    thump(t, r, 0.004, 104, 0.5, 0.2);
    for (let i = 0; i < 90; i++) { const u = r() ** 1.5; t.add(grain(r, pitchBetween(r, 2300, 7200), between(r, 5, 14), 1), 0.015 + u * 0.62, 0.2 * (1 - u) ** 1.2 * between(r, 0.3, 1), (r() - 0.5) * 1.3); }
    t.add(sweep(0.6, r, (u) => 3600 - 1100 * u, (u) => smooth(0, 0.14, u) * Math.exp(-u * 4.5), 0.6), 0.01, 0.06);
  }) },
  shrine: { label: 'Timber and suzu', when: 'Place a shrine or torii', group: 'Building', takes: 3, make: one(2, -9, (t, r) => {
    thump(t, r, 0.004, 78, 1, 0.45); knock(t, r, 0.004, 205, 0.8, 1.6); knock(t, r, 0.16, 365, 0.25, 1.2, 0.3);
    jingle(t, r, 0.3, 0.5, 11, 0.16);
  }) },
  bridge: { label: 'Planks go down', when: 'Build a bridge', group: 'Building', takes: 3, make: one(0.95, -11, (t, r) => {
    for (let i = 0; i < 4; i++) { knock(t, r, 0.004 + i * 0.085 + 0.012 * r(), [300, 336, 285, 262][i], 0.85 - 0.1 * i, 1.5, -0.45 + 0.3 * i); thump(t, r, 0.004 + i * 0.085, 120, 0.25, 0.1); }
    splash(t, r, 0.2, 0.35);
  }) },
  fire: { label: 'Fire takes', when: 'Place a torch or fire', group: 'Building', takes: 3, make: one(1.1, -14, (t, r) => {
    t.add(sweep(0.55, r, (u) => 260 + 520 * Math.sin(u * 3.1), (u) => smooth(0, 0.22, u) * (1 - smooth(0.4, 1, u)), 0.6), 0, 0.5);
    for (let i = 0; i < 12; i++) t.add(grain(r, pitchBetween(r, 1400, 5200), between(r, 1.5, 5), 1.2), 0.12 + r() * 0.8, between(r, 0.1, 0.5), (r() - 0.5) * 0.6);
  }) },
  remove: { label: 'Crumbles away', when: 'Remove something', group: 'Building', takes: 4, make: one(0.95, -15, (t, r) => {
    t.add(sweep(0.7, r, (u) => 2600 * (1 - u) + 500, (u) => smooth(0, 0.1, u) * (1 - u) ** 1.6, 0.7), 0, 0.1);
    for (let i = 0; i < 60; i++) { const u = r() ** 1.3; t.add(grain(r, pitchBetween(r, 900, 3200) * (1 - 0.45 * u), between(r, 4, 11)), 0.01 + u * 0.66, 0.25 * (1 - u) * between(r, 0.3, 1), (r() - 0.5) * 0.9); }
    knock(t, r, 0.02, 250, 0.2, 0.7); t.filter('low', 3800);
  }) },
  undo: { label: 'Drawn back', when: 'Undo (redo: the same, rising)', group: 'Building', takes: 3, make: one(0.42, -18, (t, r) => {
    t.add(sweep(0.2, r, (u) => 2600 - 1700 * u, (u) => smooth(0, 0.85, u) * (1 - smooth(0.9, 1, u)), 0.9), 0, 0.15); knock(t, r, 0.185, 440, 0.6, 0.7);
  }) },

  // ---------- land ----------
  raise: { label: 'Earth rises', when: 'Raise the land a level', group: 'Land', takes: 5, make: one(0.6, -12, (t, r) => {
    t.add(sweep(0.18, r, (u) => 260 + 480 * u, (u) => smooth(0, 0.5, u) * (1 - smooth(0.75, 1, u)), 0.8), 0, 0.22);
    thump(t, r, 0.13, 98, 0.9, 0.35); scatter(t, r, 0.12, 0.34, 18, 900, 3000, 6, 0.14);
  }) },
  lower: { label: 'Earth is dug', when: 'Lower the land a level', group: 'Land', takes: 5, make: one(0.65, -12, (t, r) => {
    t.add(sweep(0.16, r, (u) => 1900 - 700 * u, (u) => smooth(0, 0.2, u) * (1 - smooth(0.6, 1, u)), 1.1), 0, 0.14);
    thump(t, r, 0.13, 82, 0.75, 0.3); scatter(t, r, 0.14, 0.42, 26, 700, 2600, 7, 0.16);
  }) },
  gravel: { label: 'Gravel', when: 'While laying a path or gravel', group: 'Land', loop: true, takes: 1, make: ring(5, -27, (t, r) => {
    // (footfalls of grains, uneven, as a rake or a tread goes)
    for (let k = 0; k < 14; k++) { const at = k * 5 / 14 + 0.06 * r(); for (let i = 0; i < 34; i++) t.add(grain(r, pitchBetween(r, 1000, 3600), between(r, 3, 9)), at + 0.2 * r() ** 1.4, between(r, 0.05, 0.5), (r() - 0.5) * 1.2); }
    bed(t, r, 'band', 2000, 0.5, 0.03);
  }) },
  earth: { label: 'Soil', when: 'While shaping hills or planting a field', group: 'Land', loop: true, takes: 1, make: ring(5, -27, (t, r) => {
    const w = wander(r, 5, 5, 12); bed(t, r, 'low', 380, 0.6, 0.5, w);
    for (let i = 0; i < 260; i++) t.add(grain(r, pitchBetween(r, 500, 2200), between(r, 4, 12)), r() * 5, between(r, 0.03, 0.25), (r() - 0.5));
  }) },
  pour: { label: 'Water fills', when: 'While painting water', group: 'Land', loop: true, takes: 1, make: ring(5, -26, (t, r) => {
    for (let i = 0; i < 420; i++) t.add(bubble(pitchBetween(r, 320, 1500), between(r, 0.012, 0.05), between(r, 0.1, 0.6)), r() * 5, 0.22 * r() ** 2, (r() - 0.5) * 0.9);
    bed(t, r, 'band', 1100, 0.6, 0.05, wander(r, 5, 4, 9));
  }) },
  splash: { label: 'Splash', when: 'Water meets the bank; a bridge over water', group: 'Land', takes: 4, make: one(0.9, -13, (t, r) => splash(t, r, 0.005, 1)) },
  grass: { label: 'Turf laid', when: 'Grass over, paint meadow', group: 'Land', takes: 4, make: one(0.4, -17, (t, r) => {
    t.add(sweep(0.26, r, (u) => 3300 + 900 * Math.sin(u * 3), (u) => smooth(0, 0.35, u) * (1 - smooth(0.5, 1, u)), 0.7), 0, 0.14); thump(t, r, 0.1, 120, 0.2, 0.1); t.filter('low', 3600);
  }) },
};

/** A splash: the slap, then the cavity's bubbles and falling drops. */
export function splash(t: Tape, r: Rng, at: number, gain: number) {
  t.add(sweep(0.35, r, (u) => 2300 - 1300 * u, (u) => smooth(0, 0.05, u) * Math.exp(-u * 6), 0.6), at, gain * 0.3);
  for (let i = 0; i < 26; i++) { const u = r() ** 1.6; t.add(bubble(pitchBetween(r, 420, 1900), between(r, 0.012, 0.045), between(r, 0.1, 0.7)), at + 0.02 + u * 0.5, gain * 0.28 * (1 - u) * between(r, 0.3, 1), (r() - 0.5) * 0.9); }
}

/** Small round bells shaken together (suzu): many, each its own pitch. */
export function jingle(t: Tape, r: Rng, at: number, over: number, n: number, gain: number, pan = 0) {
  for (let i = 0; i < n; i++) {
    const f = pitchBetween(r, 2700, 4700), u = r();
    t.add(struck([[f, 1, 0.5], [f * 1.52, 0.5, 0.35], [f * 2.27, 0.25, 0.22]], 0.6, r, 0.0005), at + u * over, gain * between(r, 0.3, 1) * (1 - 0.6 * u), pan + (r() - 0.5) * 0.5);
  }
}
export { one, ring, knock, thump };

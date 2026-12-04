import { LAYERS, Tape, biquad, clamp, db, withKnobs, type Layer } from './dsp';
import type { Voice } from './instruments';
import { mixdown } from './player';
import { PLACES } from './places';
import { TOUCH, type Sound } from './touch';
import recorded from './recorded/recorded.json';
import saved from './tuning.json';

/**
 * What's been tuned by ear at the sound desk (/tool/sound), over the sounds as written. Kept in tuning.json, which the
 * desk saves as you go; anything not in it is as written.
 */
export interface Tweak {
  /** dB; milliseconds; share of its length kept (1 all); 0..3 times the usual unevenness between plays. */
  level: number; attack: number; tail: number; vary: number;
  /** Semitones; Hz; Hz; 0 mono … 2 wide; 0..1 more of the room. */
  pitch: number; bright: number; lowCut: number; width: number; room: number;
  /** × how long things ring, × how many grains and drops; each layer's gain in dB. */
  ring: number; density: number; body: number; grain: number; drop: number; air: number; voice: number;
}
export const PLAIN: Tweak = { level: 0, attack: 0, tail: 1, vary: 1, pitch: 0, bright: 20000, lowCut: 20, width: 1, room: 0, ring: 1, density: 1, body: 0, grain: 0, drop: 0, air: 0, voice: 0 };
export interface TrackTweak { voice?: Voice; gain?: number; pan?: number; room?: number; velocity?: number; attack?: number; release?: number; octave?: number; bright?: number; lowCut?: number; loose?: number; mute?: boolean; solo?: boolean }
export interface SongTweak { tempo?: number; key?: number; tracks?: Record<string, TrackTweak> }
export interface Tuning { sounds: Record<string, Partial<Tweak>>; songs: Record<string, SongTweak>; faders: Record<'music' | 'nature' | 'village' | 'touch', number> }
export const TUNING = saved as unknown as Tuning;

/** Every sound by name. */
export const SOUNDS: Record<string, Sound> = { ...TOUCH, ...PLACES };
// (some are recordings; what they were before is kept in their place, should one go)
for (const id of Object.keys(recorded.loops)) SOUNDS[id] = { ...SOUNDS[id], recorded: true };
for (const [id, takes] of Object.entries(recorded.takes)) SOUNDS[id] = { ...SOUNDS[id], takes, recorded: true };
SOUNDS.season = { ...TOUCH.season, make: () => mixdown().trim().peakAt(-12) };

/** Render one take of a sound with its tweak (as saved, unless given one). */
export function render(id: string, take: number, tweak: Partial<Tweak> = TUNING.sounds[id] ?? {}): { tape: Tape; layers: Layer[] } {
  const s = SOUNDS[id], k = { ...PLAIN, ...tweak };
  const { out, layers } = withKnobs({ pitch: 2 ** (k.pitch / 12), ring: k.ring, density: k.density, ...Object.fromEntries(LAYERS.map((l) => [l, db(k[l])])) }, () => s.make(take % s.takes));
  const shaped = Object.keys(tweak).length > 0;
  if (shaped) shape(out, k, !!s.loop);
  return { tape: out, layers: LAYERS.filter((l) => layers.has(l)) };
}
/** …a recording's. */
export function tweaked(t: Tape, tweak: Partial<Tweak>, loop: boolean) { shape(t, { ...PLAIN, ...tweak }, loop); return t; }
function shape(t: Tape, k: Tweak, loop: boolean) {
  if (k.lowCut > 21) t.filter('high', k.lowCut, 0.7);
  if (k.bright < 19000) for (const c of [t.l, t.r]) biquad(c, 'low', k.bright, 0.7, t.ring);
  if (k.width !== 1) for (let i = 0; i < t.n; i++) { const m = (t.l[i] + t.r[i]) / 2, s = (t.l[i] - t.r[i]) / 2 * k.width; t.l[i] = m + s; t.r[i] = m - s; }
  if (!loop) {
    const a = k.attack / 1000, end = t.seconds * k.tail;
    t.each((v, i) => { const s = i / 44100; return v * (a > 0 ? Math.min(1, s / a) : 1) * (k.tail < 1 ? clamp((end - s) / (end * 0.5), 0, 1) ** 1.5 : 1); });
  }
  const g = Math.min(db(k.level), db(-1) / (t.peak || 1));
  t.each((v) => v * g);
}

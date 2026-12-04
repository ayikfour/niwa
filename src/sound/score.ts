import { fits, ILL, suits, type Mood } from './bgm';
import { biquad, db, SR } from './dsp';
import type { Loop } from './engine';
import { createNature, type View } from './nature';
import { SONGS } from './stream';
import { SOUNDS } from './tuning';

/**
 * A film's sound. Its pictures are stepped, not played, so its sound can't be recorded: while a clip is filmed, what
 * would be heard is written down frame by frame (a score), by the same rules as in the game and in the film's own
 * time. Then the scores of the clips that make a video are set down together, offline, with one song under them all.
 */
export type Line = { t: number } & (
  | { do: 'loop'; id: string; gain: number; pan: number; dull: number; glide: number }
  | { do: 'hit'; id: string; gain: number; pan: number; dull: number; rate?: number; take?: number }
  | { do: 'muffle'; v: number });
export interface Score { lines: Line[]; /** What the island was like. */ mood: Mood }
export interface FilmEar {
  /** A frame's been stepped, so many seconds into the clip. */
  frame(t: number): void;
  /** In a lapse a thing of this size (0: a flower, 1: a house) arrives, landing in `wait` seconds; a fire was put out. */
  built(size: number, pan: number, wait: number): void; douse(x: number, z: number): void;
  done(): Score;
}
/**
 * A lapse is heard being built by one sound alone, wood set down, as each thing lands: overlapping, like dominoes, no
 * two closer than this (seconds). One that would come too late after what's seen isn't heard.
 */
export const BUILT = 'small', APART = 0.06, LATE = 0.2;
/** How loud a thing of this size is (0: a flower, 1: a house). */
const BY_SIZE = 0.64;
export function createFilmEar(view: () => View, mood: Mood, rnd: () => number = Math.random): FilmEar {
  const lines: Line[] = []; let now = 0, heard = -1;
  const landing: { at: number; pan: number; size: number }[] = [], takes = SOUNDS[BUILT].takes;
  const loop = (id: string): Loop => {
    const set = (gain: number, pan = 0, dull = 0, glide = 0.3) => lines.push({ t: now, do: 'loop', id, gain, pan, dull, glide });
    return { id, set: (...a) => void set(...a), stop: (fade = 0.4) => void set(0, 0, 0, fade) };
  };
  const nature = createNature({ loop, hit: (id, o) => lines.push({ t: now + (o.delay ?? 0), do: 'hit', id, gain: o.gain, pan: o.pan, dull: o.dull }), make: () => {}, muffle: (v) => lines.push({ t: now, do: 'muffle', v }), drop: () => {}, has: () => true }, () => ({ ...view(), held: false }), rnd, true);
  /** When each thing that landed is heard (never the same take twice running). */
  const built = (): Line[] => {
    const out: Line[] = []; let last = -9, take = Math.floor(rnd() * takes);
    for (const l of landing.sort((a, b) => a.at - b.at)) {
      const t = Math.max(l.at, last + APART); if (t - l.at > LATE) continue;
      out.push({ t, do: 'hit', id: BUILT, gain: 1 - BY_SIZE * (1 - l.size), pan: l.pan, dull: 0, take: take = (take + 1 + Math.floor(rnd() * (takes - 1))) % takes }); last = t;
    }
    return out;
  };
  return {
    frame(t) { now = t; if (heard < 0 || t - heard >= 0.2) { heard = t; nature.update(t); } },
    built: (size, pan, wait) => void landing.push({ at: now + wait, pan, size }), douse: (x, z) => nature.douse(x, z),
    done: () => ({ lines: [...lines, ...built()].sort((a, b) => a.t - b.t), mood }),
  };
}

/** The song that goes with a film: the one picked, the one playing if it suits, or the one that suits best. */
export function songFor(m: Mood, picked: string | null, playing: string | null) {
  return picked ?? (playing && fits(playing, m) >= ILL ? playing : SONGS.reduce((a, b) => (suits(b.id, m) > suits(a.id, m) ? b : a)).id);
}
/** Seconds into a song a film of this length takes it up from: past its opening, when there isn't time for that. */
export function songFrom(id: string, seconds: number) {
  const s = SONGS.find((x) => x.id === id)!, theme = s.sections.find((p) => p.name !== 'In');
  return seconds >= 40 || !theme ? 0 : theme.bar * s.meter * 60 / s.tempo;
}

export interface FilmClip { seconds: number; score: Score | null }
/** Before the film, cut off once it's made: what's going on at its start is going on already. */
export const PRE = 1.5;
/** How loud it's made (dB, near enough LUFS): with music, and the island alone; the most it's turned up for that, and its highest peak. */
export const LOUD = -17, LOUD_ALONE = -24, MOST = 18, PEAK = -1.2;
/** From one clip to the next (seconds). */
const CUT = 0.35;

/** Every line of the clips, one after another, in the film's own time (from PRE): what stops at a cut is faded over it. */
export function film(clips: readonly FilmClip[]): { lines: Line[]; seconds: number } {
  const lines: Line[] = []; let at = PRE, on = new Map<string, Line & { do: 'loop' }>();
  clips.forEach((c, k) => {
    const start = k ? at - CUT / 3 : 0.05, own = c.score?.lines.filter((l) => l.t < c.seconds) ?? [], opens = new Set(own.filter((l) => l.do === 'loop' && l.t < 0.05).map((l) => (l as { id: string }).id));
    for (const [id, l] of on) if (!opens.has(id)) lines.push({ ...l, t: start, gain: 0, glide: CUT });
    on = new Map();
    for (const l of own) {
      const first = l.t < 0.05 && l.do !== 'hit';
      lines.push({ ...l, t: first ? start : at + l.t, ...(first && l.do === 'loop' ? { glide: CUT } : {}) } as Line);
      if (l.do === 'loop') { if (l.gain > 0) on.set(l.id, l); else on.delete(l.id); }
    }
    at += c.seconds;
  });
  return { lines: lines.sort((a, b) => a.t - b.t), seconds: at - PRE };
}

/** How loud it is (dB), as the ear takes it, leaving out what's far quieter than the rest. */
export function loudness(sides: readonly Float32Array[]) {
  const W = Math.round(0.4 * SR), n = sides[0].length, e: number[] = [];
  const heard = sides.map((s) => { const h = biquad(s.slice(), 'high', 1500, 0.7), y = s.slice(); for (let i = 0; i < n; i++) y[i] += 0.58 * h[i]; return biquad(y, 'high', 60, 0.5); });
  for (let p = 0; p === 0 || p + W <= n; p += W >> 2) { let s = 0; for (const y of heard) for (let i = p; i < Math.min(n, p + W); i++) s += y[i] * y[i]; e.push(s / Math.min(W, n)); }
  const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / (l.length || 1), all = mean(e);
  return 10 * Math.log10(mean(e.filter((v) => v >= all * 0.1)) + 1e-12) - 0.7;
}
/** Bring it to this loudness, its peaks held under PEAK. */
export const level = (sides: readonly Float32Array[], to: number) => limit(sides, db(Math.min(MOST, to - loudness(sides))));
/** Turn it up so much (a gain), its peaks held under PEAK. */
export function limit(sides: readonly Float32Array[], gain = 1) {
  const n = sides[0].length, top = db(PEAK), W = Math.round(0.004 * SR);
  // a limiter that sees what's coming: the least gain wanted in the last W samples, averaged over the next W of those
  const need = new Float32Array(n + W).fill(1), least = new Float32Array(n + W), q = new Int32Array(n + W); let head = 0, tail = 0, sum = 0;
  for (let i = 0; i < n; i++) { const p = gain * Math.max(Math.abs(sides[0][i]), Math.abs(sides[1][i])); if (p > top) need[i] = top / p; }
  for (let i = 0; i < n + W; i++) { while (tail > head && need[q[tail - 1]] >= need[i]) tail--; q[tail++] = i; if (q[head] <= i - W) head++; least[i] = need[q[head]]; }
  for (let i = 0; i < W; i++) sum += least[i];
  for (let i = 0; i < n; i++) { const g = gain * sum / W; for (const s of sides) s[i] *= g; sum += (least[i + W] ?? 1) - least[i]; }
}

import type { Voice } from './instruments';

/** What the music is written with: notes as text, chords by name, and the ways an accompaniment moves. */
export interface SongNote { at: number; len: number; midi: number; v: number; bend?: number; shake?: boolean; /** Semitones to a quick note just before it. */ grace?: number }
export interface Track { id: string; label: string; voice: Voice; notes: SongNote[]; /** Starting level (dB), pan and room (0..1). */ gain: number; pan: number; room: number }
export interface Section { name: string; bar: number; bars: number }
export interface Song { id: string; label: string; about: string; /** Not in the game yet: only at the desk, to be heard. */ draft?: boolean; /** What it's in (pitch classes; the bright folk scale on D if not said), and the track with its tune (the koto). */ home?: number; scale?: number[]; lead?: string; tempo: number; /** Beats in a bar. */ meter: number; bars: number; sections: Section[]; chords: string[]; tracks: Track[] }

export const NAMES: Record<string, number> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
export const KINDS: Record<string, number[]> = { '': [0, 4, 7], m: [0, 3, 7], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], sus: [0, 5, 7], add9: [0, 4, 7, 14], m9: [0, 3, 7, 10, 14], sus2: [0, 2, 7], '6': [0, 4, 7, 9], '7': [0, 4, 7, 10], maj9: [0, 4, 7, 11, 14] };
export const pc = (s: string) => NAMES[s];
/** A chord by name ('Bm7', 'A/C#'): its bass and its notes' pitch classes. */
export function chord(name: string) {
  const [body, over] = name.split('/'), m = /^([A-G]#?)(.*)$/.exec(body)!, root = pc(m[1]);
  return { bass: over ? pc(over) : root, notes: KINDS[m[2]].map((i) => (root + i) % 12) };
}
export const near = (p: number, around: number) => { let m = Math.floor(around / 12) * 12 + p; while (m - around > 6) m -= 12; while (around - m > 6) m += 12; return m; };
/** A chord's notes gathered near a pitch, low to high. */
export const voiced = (name: string, around: number, n = 3) => { const c = chord(name), out = [...new Set(c.notes.map((p) => near(p, around)))].sort((a, b) => a - b); while (out.length > n) out.shift(); return out; };

/** Notes as text: 'A4:1 B4:.5 -:2 | …' (pitch:beats, '-' a rest, '|' only to read by; '~' shaken, '^' a little louder, "'" a quick note over it first, ',' under it, '_' slid up to). */
export function line(text: string, at: number, v: number, o: { octave?: number } = {}): SongNote[] {
  const out: SongNote[] = []; let t = at;
  for (const w of text.split(/[\s|]+/)) {
    if (!w) continue;
    const m = /^(-|[A-G]#?\d):([\d.]+)([~^',_]*)$/.exec(w); if (!m) throw new Error(`Not a note: ${w}`);
    const len = +m[2];
    if (m[1] !== '-') { const p = /^([A-G]#?)(\d)$/.exec(m[1])!; out.push({ at: t, len, midi: 12 * (+p[2] + 1) + pc(p[1]) + (o.octave ?? 0) * 12, v: v * (m[3].includes('^') ? 1.15 : 1), shake: m[3].includes('~') || undefined, grace: m[3].includes("'") ? 2 : m[3].includes(',') ? -2 : undefined, bend: m[3].includes('_') ? 1 : undefined }); }
    t += len;
  }
  return out;
}
/** Breath: each phrase of `bars` swells toward its middle and eases off. */
export const breathe = (notes: SongNote[], beats: number, deep = 0.12) => notes.map((n) => ({ ...n, v: n.v * (1 - deep + 2 * deep * Math.sin(Math.PI * ((n.at % beats) / beats))) }));
export const times = <T,>(n: number, f: (i: number) => T[]) => Array.from({ length: n }, (_, i) => f(i)).flat();

export type Feel = (bar: number, name: string, at: number) => SongNote[];
/** Rolling eighths, the left hand opening the chord out. */
export const rolling = (v: number): Feel => (_, name, at) => {
  const c = chord(name), low = near(c.bass, 43), up = voiced(name, 59, 3), pat = [low, up[0], up[1], up[2] ?? up[1], up[1], up[2] ?? up[1], up[1], up[0]];
  return pat.map((midi, i) => ({ at: at + i * 0.5, len: i ? 0.9 : 2, midi, v: v * (i === 0 ? 1.1 : i % 2 ? 0.72 : 0.86) }));
};
/** A waltz: the bass, then the chord twice. */
export const waltz = (v: number): Feel => (_, name, at) => [{ at, len: 2.4, midi: near(chord(name).bass, 43), v: v * 1.05 }, ...[1, 2].flatMap((b) => voiced(name, 60, 3).map((midi) => ({ at: at + b, len: 0.85, midi, v: v * (b === 1 ? 0.72 : 0.62) })))];
/** A walking sway: bass on one and three, the chord lightly after each. */
export const sway = (v: number): Feel => (_, name, at) => { const c = chord(name), low = near(c.bass, 43), five = near((c.notes[2] ?? c.notes[0]) % 12, 50); return [{ at, len: 1.4, midi: low, v }, { at: at + 2, len: 1.4, midi: five, v: v * 0.85 }, ...[1, 3].flatMap((b) => voiced(name, 61, 3).map((midi) => ({ at: at + b, len: 0.8, midi, v: v * 0.62 })))]; };
/** Slow wide chords, with a small bell-like figure over them. */
export const drift = (v: number): Feel => (bar, name, at) => { const c = chord(name), up = voiced(name, 62, 3); return [{ at, len: 4, midi: near(c.bass, 43), v }, { at, len: 4, midi: near(c.notes[2] ?? c.notes[0], 52), v: v * 0.7 }, ...[1, 1.5, 2, 3, 3.5].map((b, i) => ({ at: at + b, len: 1.2, midi: up[(i + bar) % up.length] + (i === 2 ? 12 : 0), v: v * (0.6 + 0.12 * (i === 2 ? 1 : 0)) }))]; };

export const M = (name: string) => ({ piano: { label: 'Piano', voice: 'piano' as Voice, gain: -5, pan: -0.12, room: 0.35 }, koto: { label: 'Koto', voice: 'koto' as Voice, gain: -2, pan: 0.1, room: 0.4 }, strings: { label: 'Strings', voice: 'strings' as Voice, gain: -3, pan: 0, room: 0.5 }, bass: { label: 'Bass', voice: 'bass' as Voice, gain: -1, pan: 0, room: 0.12 }, second: { label: 'Second koto', voice: 'harp' as Voice, gain: -6, pan: -0.35, room: 0.45 }, flute: { label: 'Flute', voice: 'flute' as Voice, gain: -2, pan: 0.06, room: 0.6 }, low: { label: 'Shakuhachi', voice: 'shakuhachi' as Voice, gain: -2, pan: -0.06, room: 0.7 }, kokyu: { label: 'Kokyū', voice: 'kokyu' as Voice, gain: -2, pan: 0.05, room: 0.55 }, shamisen: { label: 'Shamisen', voice: 'shamisen' as Voice, gain: -3, pan: 0.12, room: 0.35 }, harp: { label: 'Harp', voice: 'harp' as Voice, gain: -5, pan: -0.4, room: 0.45 }, high: { label: 'High strings', voice: 'strings' as Voice, gain: -6, pan: 0.25, room: 0.6 }, drum: { label: 'Soft drum', voice: 'drum' as Voice, gain: -9, pan: 0, room: 0.45 }, pulse: { label: 'Pulse', voice: 'wood' as Voice, gain: -12, pan: 0.25, room: 0.4 } }[name]!);
export const track = (id: string, notes: SongNote[]): Track => ({ id, ...M(id), notes: notes.sort((a, b) => a.at - b.at) });

/** Long chords for the strings: each held through its bars, voices moving as little as they can. */
export function pads(chords: string[], meter: number, from: number, to: number, v: number, around = 64): SongNote[] {
  const out: SongNote[] = [];
  for (let b = from; b < to;) { let n = 1; while (b + n < to && chords[b + n] === chords[b] && n < 2) n++; for (const midi of voiced(chords[b], around, 3)) out.push({ at: b * meter, len: n * meter, midi, v }); b += n; }
  return out;
}
export const comp = (chords: string[], meter: number, feel: Feel, from = 0, to = chords.length) => times(to - from, (i) => feel(from + i, chords[from + i], (from + i) * meter));
/** The bass, under the piano's left hand (G1 to G2): each root the nearest one to the last, so the line steps rather than leaps. */
export const roots = (chords: string[], meter: number, from: number, to: number, v: number, beats: number[]) => {
  let last = 38;
  const step = (p: number) => { let m = 31 + ((p - 31) % 12 + 12) % 12; if (m + 12 <= 43 && Math.abs(m + 12 - last) < Math.abs(m - last)) m += 12; return m; };
  return times(to - from, (i) => beats.map((b, k) => { const c = chord(chords[from + i]), midi = step(k % 2 ? c.notes[2] ?? c.bass : c.bass); if (!(k % 2)) last = midi; return { at: (from + i) * meter + b, len: (beats[k + 1] ?? meter) - b - 0.1, midi, v: v * (k ? 0.8 : 1) }; }));
};
/** The second koto's quiet answer: a chord strummed upward. */
export const strum = (name: string, at: number, v: number, n = 4): SongNote[] => { const u = voiced(name, 66, 3); return [...u, u[0] + 12, u[1] + 12].slice(0, n).map((midi, i) => ({ at: at + i * 0.11, len: 2, midi, v: v * (0.75 + 0.08 * i) })); };
export const ends = (parts: [string, number][]) => { let bar = 0; return parts.map(([name, bars]) => { const s = { name, bar, bars }; bar += bars; return s; }); };


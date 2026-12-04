import { breathe, chord, ends, line, near, pads, roots, strum, times, track, voiced, type Feel, type Song, type SongNote } from './compose';

/**
 * The songs the day is told by, morning to night: each led by another instrument, in another key and over another kind
 * of movement, so they don't all sound like the koto over a piano.
 */

/** Harp in threes: up through the chord and back. */
const ripple = (v: number): Feel => (_, name, at) => { const c = chord(name), u = voiced(name, 62, 3), p = [near(c.bass, 50), u[0], u[1], u[2] ?? u[0] + 12, u[1], u[0]]; return p.map((midi, i) => ({ at: at + i * 0.5, len: 1.4, midi, v: v * [1, 0.66, 0.74, 0.86, 0.7, 0.62][i] })); };
/** Harp over four beats: wide and unhurried, the top note left to ring. */
const open = (v: number): Feel => (bar, name, at) => { const c = chord(name), u = voiced(name, 64, 3), p = [near(c.bass, 47), near(c.notes[2] ?? c.notes[0], 55), u[0], u[1], u[2] ?? u[0] + 12]; return p.map((midi, i) => ({ at: at + [0, 0.5, 1, 1.5, bar % 2 ? 2 : 2.5][i], len: 3, midi, v: v * (1 - 0.07 * i) })); };
/** Piano in walking quarters, the hands far apart. */
const stroll = (v: number): Feel => (_, name, at) => { const c = chord(name), u = voiced(name, 60, 3); return [{ at, len: 3.6, midi: near(c.bass, 41), v }, ...[1, 2, 3].map((b, i) => ({ at: at + b, len: 1.1, midi: u[[0, 2, 1][i]] ?? u[0], v: v * [0.62, 0.72, 0.6][i] })), { at: at + 2, len: 1.6, midi: u[0] + 12, v: v * 0.42 }]; };
/** Shamisen keeping time under someone else's tune: a low note, then the chord's fifth plucked twice. */
const strumming = (v: number): Feel => (_, name, at) => { const c = chord(name), low = near(c.bass, 52), five = near(c.notes[2] ?? c.notes[0], 59); return [[0, low, 1], [1, five, 0.7], [1.5, five, 0.5], [2, low, 0.85], [3, five, 0.7], [3.5, five + (c.notes[0] === c.bass ? 0 : 2), 0.45]].map(([b, midi, k]) => ({ at: at + b, len: 0.6, midi, v: v * k })); };
const bars = (chords: string[], meter: number, feel: Feel, spans: [number, number][]) => spans.flatMap(([a, b]) => times(b - a, (i) => feel(a + i, chords[a + i], (a + i) * meter)));
const last = (at: number, notes: number[], v: number): SongNote[] => notes.map((midi, i) => ({ at: at + i * 0.12, len: 4, midi, v }));

/** First light: a bamboo flute over a harp in threes, the strings opening under it. */
function firstLight(): Song {
  const I = ['Gmaj7', 'Cadd9', 'Gmaj7', 'Dsus'], A = ['G', 'D/F#', 'Em7', 'D', 'Cmaj7', 'G/B', 'Am7', 'D'], A2 = ['G', 'D/F#', 'Em7', 'Bm7', 'Cmaj7', 'D', 'G', 'G'];
  const B = ['Em7', 'Bm7', 'C', 'G/B', 'Am7', 'Em7', 'C', 'D'], B2 = ['Em7', 'Bm7', 'C', 'G/B', 'Am7', 'D', 'G', 'G'], O = ['Cadd9', 'G/B', 'Cadd9', 'G'];
  const chords = [...I, ...A, ...A2, ...B, ...B2, ...A, ...A2, ...O], at = (b: number) => b * 3;
  const a = "D5:2' B4:1 | A4:2 B4:1 | D5:1 E5:1 G5:1 | F#5:2~ -:1 | G5:2_ E5:1 | D5:2 B4:1 | A4:1 B4:1 D5:1 | A4:2~ -:1", a2 = "D5:2' B4:1 | A4:2 B4:1 | D5:1 E5:1 G5:1 | F#5:1 E5:1 D5:.75 -:.25 | E5:2' G5:1 | A5:1 G5:1 F#5:1 | G5:3~ | -:3";
  const b = "B5:2.75~ -:.25 | A5:1 G5:1 F#5:1 | G5:2 E5:1 | D5:2.5~ -:.5 | E5:1 G5:1 A5:1 | B5:2' G5:1 | A5:1 G5:1 E5:1 | F#5:2~ -:1", b2 = "B5:2' D6:1 | B5:1 A5:1 F#5:1 | G5:2 A5:1 | B5:2~ G5:.75 -:.25 | E5:1 G5:1 A5:1 | F#5:2_ D5:1 | G5:3~ | -:3";
  return { id: 'firstLight', label: 'First light', about: 'Morning: a bamboo flute over a harp in threes.', lead: 'flute', home: 7, scale: [7, 9, 11, 2, 4, 6], tempo: 72, meter: 3, bars: chords.length, chords, sections: ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['B', 8], ['A', 8], ['A', 8], ['Out', 4]]), tracks: [
    track('flute', breathe([...line(a, at(4), 0.5), ...line(a2, at(12), 0.54), ...line(b, at(20), 0.6), ...line(b2, at(28), 0.66), ...line(a, at(36), 0.5), ...line(a2, at(44), 0.52), ...line('E5:2 D5:1 | B4:3 | E5:2 D5:1 | G4:3~', at(52), 0.36)], 24, 0.16)),
    track('harp', breathe([...bars(chords, 3, ripple(0.36), [[0, 20], [24, 55]]), ...last(at(55), [43, 59, 62, 67], 0.3)], 12, 0.1)),
    track('strings', breathe([...pads(chords, 3, 12, 20, 0.34, 62), ...pads(chords, 3, 20, 36, 0.46, 64), ...pads(chords, 3, 40, 56, 0.4, 62)], 48, 0.2)),
    track('high', breathe(pads(chords, 3, 28, 36, 0.36, 76), 24, 0.2)),
    track('bass', roots(chords, 3, 12, 54, 0.4, [0]).filter((n) => n.at < at(20) || n.at >= at(24))),
    track('second', [20, 21, 22, 23].flatMap((x) => strum(chords[x], at(x), 0.34, 5))),
  ] };
}

/** Planting song: the shamisen's tune with a spring in it, and the flute taking the middle. */
function plantingSong(): Song {
  const I = ['D', 'D', 'C', 'G'], A = ['D', 'D', 'C', 'G', 'D', 'Bm7', 'Em7', 'A'], B = ['G', 'A/G', 'F#m7', 'Bm7', 'Em7', 'A', 'D', 'D'], C = ['D', 'C', 'G', 'A'], O = ['C', 'G', 'D', 'D'];
  const chords = [...I, ...A, ...A, ...B, ...C, ...A, ...B, ...A, ...O], at = (b: number) => b * 4;
  const a = 'A4:.5 D5:.5 D5:.5 E5:.5 D5:.5 B4:.5 A4:1 | F#4:.5 A4:.5 B4:.5 A4:.5 F#4:1 E4:1 | G4:.5 A4:.5 G4:.5 E4:.5 G4:1 A4:1 | B4:.5^ D5:.5 B4:.5 A4:.5 B4:2~ | A4:.5 D5:.5 D5:.5 E5:.5 F#5:.5 E5:.5 D5:1 | B4:.5 D5:.5 B4:.5 A4:.5 F#4:1 A4:1 | G4:.5 A4:.5 B4:.5 D5:.5 E5:.5 D5:.5 B4:1 | A4:1.5 A4:.5 A4:1 -:1';
  const b = "B5:1.5' A5:.5 B5:1 D6:1 | A5:3~ -:1 | A5:1.5 F#5:.5 A5:1 B5:1 | F#5:3~ -:1 | G5:1 A5:1 B5:1 G5:1 | E5:1.5_ F#5:.5 A5:2 | D5:3.5~ -:.5 | -:4", riff = 'D4:.5 D4:.5 A4:.5 D4:.5 D5:.5 A4:.5 D4:1 | C4:.5 C4:.5 G4:.5 C4:.5 E4:.5 G4:.5 C4:1 | B3:.5 D4:.5 G4:.5 B4:.5 A4:.5 G4:.5 D4:1 | A3:.5 E4:.5 A4:.5 B4:.5 A4:1 -:1';
  const beat = (from: number, to: number, k = 1) => times(to - from, (i): SongNote[] => [{ at: at(from + i), len: 1, midi: 45, v: 0.5 * k }, { at: at(from + i) + 2.5, len: 1, midi: 45, v: 0.3 * k }, ...(i % 4 === 3 ? [{ at: at(from + i) + 3, len: 0.5, midi: 50, v: 0.3 * k }, { at: at(from + i) + 3.5, len: 0.5, midi: 50, v: 0.36 * k }] : [])]);
  const ticks = (from: number, to: number) => times(to - from, (i): SongNote[] => [1, 3].map((x) => ({ at: at(from + i) + x, len: 0.5, midi: 74, v: x === 1 ? 0.28 : 0.36 })));
  return { id: 'plantingSong', label: 'Planting song', about: 'Midday: the shamisen’s tune with a spring in it; the flute takes the middle.', lead: 'shamisen', scale: [2, 4, 6, 7, 9, 11, 0, 1], tempo: 86, meter: 4, bars: chords.length, chords, sections: ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['Riff', 4], ['A', 8], ['B', 8], ['A', 8], ['Out', 4]]), tracks: [
    track('shamisen', breathe([...bars(chords, 4, strumming(0.34), [[0, 4], [20, 28], [40, 48]]), ...line(a, at(4), 0.56), ...line(a, at(12), 0.6), ...line(riff, at(28), 0.56), ...line(a, at(32), 0.6), ...line(a, at(48), 0.58), ...line('G4:1 E4:1 G4:2 | B4:1 A4:1 G4:2 | A4:.5 D5:.5 A4:1 F#4:2 | D4:4', at(56), 0.44)], 16, 0.1)),
    track('flute', breathe([...line("-:2 A5:1 B5:.5 A5:.5 | F#5:3~ -:1", at(18), 0.36), ...line(b, at(20), 0.58), ...line('-:4 | -:2 G5:1 E5:1 | D5:3~ -:1', at(37), 0.34), ...line(b, at(40), 0.62), ...line('-:4 | -:2 A5:1 B5:.5 A5:.5 | F#5:3~ -:1', at(53), 0.36)], 16, 0.14)),
    track('harp', breathe(bars(chords, 4, (_, name, t) => [1, 3].flatMap((x) => voiced(name, 66, 3).map((midi, i) => ({ at: t + x + 0.5 + i * 0.03, len: 0.8, midi, v: 0.24 }))), [[12, 28], [32, 56]]), 16, 0.08)),
    track('strings', breathe([...pads(chords, 4, 20, 28, 0.42, 64), ...pads(chords, 4, 40, 56, 0.4, 64)], 32, 0.16)),
    track('bass', roots(chords, 4, 4, 58, 0.44, [0, 2])), track('drum', [...beat(2, 20, 0.8), ...beat(28, 40), ...beat(44, 56, 0.9)]), track('pulse', [...ticks(12, 20), ...ticks(28, 40), ...ticks(48, 56)]),
  ] };
}

/** Homeward: a bowed kokyū singing low over a piano in walking quarters, with one borrowed minor chord on the way. */
function homeward(): Song {
  const I = ['Dadd9', 'Gmaj7', 'Dadd9', 'Asus'], A = ['Dadd9', 'A/C#', 'Bm7', 'F#m7', 'Gmaj7', 'D/F#', 'Em7', 'A'], A2 = ['Dadd9', 'A/C#', 'Bm7', 'F#m7', 'Gmaj7', 'D/F#', 'Em7', 'D'];
  const B = ['Bm7', 'Gmaj7', 'D/F#', 'A', 'Bm7', 'Gmaj7', 'Em7', 'A'], B2 = ['G', 'A/G', 'F#m7', 'Bm7', 'G', 'Gm', 'D/F#', 'A'], O = ['G', 'Gm', 'D', 'D'];
  const chords = [...I, ...A, ...A2, ...B, ...B2, ...A2, ...O], at = (b: number) => b * 4;
  const a = 'A4:2.5 B4:.5 D5:1 | C#5:2~ A4:1.75 -:.25 | B4:1.5 C#5:.5 D5:1 F#5:1 | E5:3~ -:1 | D5:2 B4:1 D5:1 | A4:2.5~ F#4:1.25 -:.25 | G4:1 B4:1 D5:1 E5:1 | C#5:2.5~ -:1.5', a2 = "A4:2.5 B4:.5 D5:1 | C#5:2 E5:1.75~ -:.25 | F#5:1.5' E5:.5 D5:1 B4:1 | A4:3~ -:1 | B4:1 D5:1 G5:2~ | F#5:2 E5:.75 -:.25 D5:1 | E5:1.5 D5:.5 C#5:1 E5:1 | D5:3~ -:1";
  const b = "D5:1 F#5:1 B5:2~ | A5:1.5 G5:.5 F#5:1.75 -:.25 | A5:2.75~ F#5:1 -:.25 | E5:3~ -:1 | F#5:1 E5:1 D5:2 | B4:1 D5:1 G5:1.75~ -:.25 | F#5:1 E5:1 D5:1 B4:1 | C#5:2 E5:1.75~ -:.25", b2 = 'D5:1 G5:1 B5:2~ | A5:2.75 G5:1 -:.25 | F#5:1.5 E5:.5 C#5:2 | D5:3~ -:1 | B4:1 D5:1 G5:2~ | D5:2 A#4:1.75~ -:.25 | A4:3.5~ -:.5 | -:4';
  return { id: 'homeward', label: 'Homeward', about: 'Dusk: a bowed kokyū singing low over a walking piano.', lead: 'kokyu', scale: [2, 4, 6, 7, 9, 11, 1, 10], tempo: 63, meter: 4, bars: chords.length, chords, sections: ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['B', 8], ['A', 8], ['Out', 4]]), tracks: [
    track('kokyu', breathe([...line(a, at(4), 0.48), ...line(a2, at(12), 0.52), ...line(b, at(20), 0.6), ...line(b2, at(28), 0.64), ...line(a2, at(36), 0.5), ...line('B4:2 D5:2 | A#4:3.5~ -:.5 | A4:6~', at(44), 0.36)], 32, 0.16)),
    track('piano', breathe([...bars(chords, 4, stroll(0.36), [[0, 47]]), ...last(at(47), [38, 57, 62, 66], 0.28)], 16, 0.1)),
    track('strings', breathe([...pads(chords, 4, 12, 20, 0.34, 59), ...pads(chords, 4, 20, 36, 0.48, 62), ...pads(chords, 4, 36, 48, 0.36, 59)], 64, 0.22)), track('high', breathe(pads(chords, 4, 28, 36, 0.34, 74), 32, 0.2)),
    track('low', breathe([...line('-:2 F#4:2 | E4:3~ -:1', at(10), 0.32), ...line('-:2 A4:1 B4:1 | A4:3~ -:1', at(34), 0.34)], 8, 0.1)),
    track('bass', roots(chords, 4, 12, 44, 0.42, [0, 2])), track('second', [20, 22, 24, 26].flatMap((x) => strum(chords[x], at(x) + 2, 0.28, 4))),
  ] };
}

/** Moon well: the koto in short phrases with the night round them, and a shakuhachi answering from far off. */
function moonWell(): Song {
  const I = ['Cmaj7', 'Cmaj7', 'G/B', 'G/B'], A = ['Cmaj7', 'Cmaj7', 'G/B', 'G/B', 'Am7', 'Am7', 'Dsus', 'D'], B = ['Em7', 'Bm7', 'Cmaj7', 'G', 'Am7', 'Bm7', 'Cmaj7', 'Dsus'], O = ['Cmaj7', 'D', 'G', 'G'];
  const chords = [...I, ...A, ...A, ...B, ...A, ...B, ...O], at = (b: number) => b * 4;
  const a = 'B4:1 E5:1 G5:2~ | -:2 D5:1 E5:1 | B4:1 D5:3~ | -:4 | E5:1 G5:1 A5:2~ | -:2 G5:1 E5:1 | D5:4~ | -:4', call = '-:4 | -:4 | -:2 B4:2 | D5:3~ -:1 | -:4 | -:4 | -:1 A4:1 B4:2 | A4:3.5~ -:.5';
  const b = "G4:1 B4:1 E5:2~ | D5:2.75~ B4:1 -:.25 | G4:1 A4:1 B4:1.75~ -:.25 | B4:3.5~ -:.5 | E5:2 D5:1 A4:1 | B4:1.75 -:.25 D5:2 | E5:1.5' D5:.5 B4:2~ | A4:3.5~ -:.5";
  return { id: 'moonWell', label: 'Moon well', about: 'Night: the koto in short phrases, a shakuhachi answering from far off.', lead: 'koto', home: 7, scale: [7, 9, 11, 2, 4, 6], tempo: 58, meter: 4, bars: chords.length, chords, sections: ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['A', 8], ['B', 8], ['Out', 4]]), tracks: [
    track('koto', breathe([...line(a, at(4), 0.46), ...line(a, at(12), 0.5), ...line(a, at(28), 0.5), ...[22, 23, 38, 39].flatMap((x) => strum(chords[x], at(x) + 2, 0.34, 5)), ...line('B4:1 E5:1 G5:2 | A5:2 F#5:2 | G5:6', at(44), 0.36)], 16, 0.14)),
    track('low', breathe([...line(call, at(12), 0.36), ...line(b, at(20), 0.52), ...line(call, at(28), 0.38), ...line(b, at(36), 0.56), ...line('-:4 | -:4 | B4:3~ -:1', at(44), 0.3)], 32, 0.14)),
    track('harp', breathe([...bars(chords, 4, open(0.32), [[0, 47]]), ...last(at(47), [43, 59, 62, 67], 0.28)], 16, 0.1)),
    track('strings', breathe([...pads(chords, 4, 0, 4, 0.22, 60), ...pads(chords, 4, 4, 48, 0.36, 60)], 64, 0.24)), track('high', breathe([...pads(chords, 4, 20, 28, 0.28, 74), ...pads(chords, 4, 36, 44, 0.32, 74)], 32, 0.2)),
    track('bass', roots(chords, 4, 12, 46, 0.36, [0])),
  ] };
}
/** A whole song up or down (dB): blown and bowed notes hold where plucked ones die away, so their songs come out fuller. */
const by = (gain: number, s: Song): Song => ({ ...s, tracks: s.tracks.map((t) => ({ ...t, gain: t.gain + gain })) });
export const DAY_SONGS: readonly Song[] = [by(-4, firstLight()), plantingSong(), by(-2.5, homeward()), moonWell()];

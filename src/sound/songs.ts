import { breathe, comp, drift, ends, line, pads, roots, rolling, strum, sway, times, track, waltz, type Song, type SongNote } from './compose';
import { DAY_SONGS } from './daySongs';
import { seeded } from './dsp';

export type { Section, Song, SongNote, Track } from './compose';
/**
 * The music as it's written: tracks of notes in beats, in bars and sections. The four here are in D, on the bright folk
 * scale without its fourth and seventh (D E F♯ A B), over full warm chords. What's tuned by ear (tempo, levels,
 * instruments) lives in tuning.ts; player.ts plays it.
 */

/** Veranda: piano rolling like a slow walk, the koto singing over it, strings coming in the second time round. */
function veranda(): Song {
  const I = ['D', 'G/D', 'D', 'Asus'], A = ['D', 'A/C#', 'Bm7', 'F#m7', 'G', 'D/F#', 'Em7', 'A'], A2 = ['D', 'A/C#', 'Bm7', 'F#m7', 'Gmaj7', 'A', 'D', 'D'];
  const B = ['Gmaj7', 'A', 'F#m7', 'Bm7', 'Em7', 'A', 'D', 'D'], B2 = ['Gmaj7', 'D/F#', 'F#m7', 'Bm7', 'Em7', 'Asus', 'A', 'A'], O = ['Gmaj7', 'Em7', 'D', 'D'];
  const sections = ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['B', 8], ['A', 8], ['A', 8], ['Out', 4]]), chords = [...I, ...A, ...A2, ...B, ...B2, ...A, ...A2, ...O];
  const a = 'F#5:1.5^ E5:.5 D5:1 A4:1 | E5:2 A4:1 B4:1 | D5:1.5 E5:.5 F#5:1 A5:1 | F#5:3~ -:1 | B5:1.5^ A5:.5 F#5:1 E5:1 | F#5:1.5 E5:.5 D5:2~ | E5:1 F#5:1 D5:1 B4:1 | A4:1 B4:1 E5:2~';
  const a2 = 'F#5:1.5^ E5:.5 D5:1 A4:1 | E5:2 A4:1 B4:1 | D5:1.5 E5:.5 F#5:1 A5:1 | F#5:3~ -:1 | B5:1.5^ A5:.5 F#5:1 A5:1 | E5:2 F#5:.5 E5:.5 B4:1 | D5:4~ | -:1';
  const b = 'D5:1 E5:1 F#5:1 B5:1 | A5:3~ F#5:.5 E5:.5 | F#5:1.5 E5:.5 F#5:1 A5:1 | B5:2^ A5:1 F#5:1 | E5:1.5 F#5:.5 E5:1 D5:1 | B4:1 D5:1 E5:2~ | F#5:4~ | -:1';
  const b2 = 'D5:1 E5:1 F#5:1 B5:1 | D6:2^ B5:1 A5:1 | A5:1.5 B5:.5 A5:1 F#5:1 | F#5:2~ E5:1 D5:1 | E5:1 F#5:1 A5:1 B5:1 | A5:4~ | -:1';
  const fill = (bar: number) => line('A4:.5 D5:.5 F#5:.5 A5:.5 D6:2', bar * 4 + 1, 0.3), koto = [
    ...line(a, 16, 0.56), ...line(a2, 48, 0.58), ...fill(19), ...line(b, 80, 0.56), ...line(b2, 112, 0.62), ...line('E5:.5 F#5:.5 A5:.5 B5:.5', 112 + 30, 0.34),
    ...line(a, 144, 0.6), ...line(a2, 176, 0.58), ...line('F#5:2 A5:2 | D6:4', 208, 0.36), ...line('A5:1 F#5:1 D5:6', 216, 0.3)];
  return { id: 'veranda', label: 'Veranda', about: 'A piano at walking pace, the koto singing over it.', tempo: 72, meter: 4, bars: chords.length, sections, chords, tracks: [
    track('koto', breathe(koto, 16)), track('piano', breathe(comp(chords, 4, rolling(0.36), 0, 55).concat([{ at: 220, len: 4, midi: 38, v: 0.32 }, { at: 220.1, len: 4, midi: 57, v: 0.28 }, { at: 220.2, len: 4, midi: 62, v: 0.28 }, { at: 220.3, len: 4, midi: 66, v: 0.28 }]), 16, 0.08)),
    track('strings', breathe([...pads(chords, 4, 12, 20, 0.4), ...pads(chords, 4, 28, 36, 0.46, 66), ...pads(chords, 4, 36, 56, 0.48, 66)], 32, 0.1)),
    track('bass', roots(chords, 4, 12, 52, 0.42, [0, 2])), track('second', [12, 20, 28, 36, 44].flatMap((x) => strum(chords[x], x * 4, 0.32))),
  ] };
}
/** Terraces: a slow waltz. */
function terraces(): Song {
  const I = ['D', 'A/C#', 'G', 'A'], A = ['D', 'A/C#', 'Bm', 'A', 'G', 'D/F#', 'Em7', 'A', 'D', 'A/C#', 'Bm', 'G', 'Em7', 'A', 'D', 'D'];
  const B = ['G', 'D/F#', 'Em7', 'A', 'F#m7', 'Bm', 'Em7', 'A', 'G', 'A/G', 'F#m7', 'Bm', 'G', 'A', 'D', 'D'], O = ['G', 'A', 'D', 'D'];
  const chords = [...I, ...A, ...B, ...A, ...B, ...A, ...O], sections = ends([['In', 4], ['A', 16], ['B', 16], ['A', 16], ['B', 16], ['A', 16], ['Out', 4]]);
  const a = 'F#5:2^ E5:1 | E5:2 A4:1 | D5:1 E5:1 F#5:1 | A5:2~ F#5:1 | B5:2^ A5:1 | F#5:2 D5:1 | E5:1 F#5:1 E5:1 | A4:3~ | F#5:2 E5:1 | E5:2 A5:1 | F#5:1 E5:1 D5:1 | B4:2 A4:1 | B4:1 D5:1 E5:1 | F#5:2 E5:1 | D5:3~ | -:3';
  const b = 'B5:2^ B5:1 | A5:2 F#5:1 | E5:1 F#5:1 A5:1 | B5:3~ | A5:2 F#5:1 | F#5:1 E5:1 D5:1 | E5:2 D5:1 | E5:3~ | D6:2^ B5:1 | A5:2 B5:1 | A5:1 F#5:1 E5:1 | F#5:3~ | B4:1 D5:1 E5:1 | F#5:2 E5:1 | D5:3~ | -:3';
  const at = (bar: number) => bar * 3;
  return { id: 'terraces', label: 'Terraces', about: 'A slow waltz over the rice fields.', tempo: 92, meter: 3, bars: chords.length, sections, chords, tracks: [
    track('koto', breathe([...line(a, at(4), 0.55), ...line(b, at(20), 0.58), ...line(b, at(52), 0.62), ...line(a, at(68), 0.56), ...line('F#5:3 | E5:3 | D5:6', at(84), 0.36)], 12)),
    // (the middle time round, the piano takes the tune and the koto answers)
    track('piano', breathe([...comp(chords, 3, waltz(0.33), 0, 87), ...line(a, at(36), 0.44, { octave: -1 }), { at: at(87), len: 3, midi: 38, v: 0.3 }, { at: at(87) + 0.15, len: 3, midi: 62, v: 0.26 }, { at: at(87) + 0.3, len: 3, midi: 66, v: 0.26 }], 12, 0.07)),
    track('strings', breathe([...pads(chords, 3, 20, 36, 0.42, 66), ...pads(chords, 3, 52, 88, 0.46, 66)], 24, 0.1)), track('bass', roots(chords, 3, 20, 84, 0.4, [0])),
    track('second', [4, 8, 12, 36, 40, 44, 48, 68, 76].flatMap((x) => strum(chords[x], at(x), 0.3)).concat([39, 43, 47].flatMap((x) => line('A4:.5 B4:.5 D5:.5 E5:.5 F#5:1', at(x), 0.34)))),
  ] };
}
/** Lantern road: a folk tune with a lilt, the koto calling and the piano answering. */
function lanterns(): Song {
  const I = ['D', 'D', 'G', 'A'], A = ['D', 'D', 'G', 'D', 'Bm', 'A', 'G', 'D'], B = ['G', 'D/F#', 'G', 'D/F#', 'Em7', 'A', 'Em7', 'A'], O = ['G', 'A', 'D', 'D'];
  const chords = [...I, ...A, ...A, ...B, ...A, ...B, ...A, ...O], sections = ends([['In', 4], ['A', 8], ['A', 8], ['B', 8], ['A', 8], ['B', 8], ['A', 8], ['Out', 4]]);
  const a = 'D5:.75^ E5:.25 F#5:.75 E5:.25 D5:1 B4:1 | A4:.75 B4:.25 D5:1 A4:2~ | B4:.75 D5:.25 E5:1 D5:.75 E5:.25 F#5:1 | F#5:.75 A5:.25 F#5:.75 E5:.25 D5:2~ | B5:1^ A5:.75 F#5:.25 A5:1 F#5:1 | E5:.75 F#5:.25 E5:.75 D5:.25 B4:1 A4:1 | B4:.75 D5:.25 E5:1 F#5:.75 E5:.25 E5:1 | D5:3~ -:1';
  const call = 'D6:1^ B5:.75 A5:.25 B5:1 A5:1 | A5:.75 B5:.25 A5:.75 F#5:.25 D5:2~ | -:8 | E5:1 F#5:.75 A5:.25 B5:1 A5:1 | F#5:.75 A5:.25 F#5:.75 E5:.25 E5:2~ | -:8', reply = 'D5:1 B4:.75 A4:.25 B4:1 A4:1 | A4:.75 B4:.25 D5:.75 B4:.25 A4:2', reply2 = 'E5:1 D5:.75 B4:.25 A4:1 B4:1 | D5:.75 E5:.25 D5:.75 B4:.25 A4:2';
  const at = (bar: number) => bar * 4, beat = times(56 - 8, (i) => [{ at: at(4 + i) + 1, len: 0.5, midi: 74, v: 0.3 }, { at: at(4 + i) + 3, len: 0.5, midi: 74, v: 0.36 }, ...(i % 4 === 3 ? [{ at: at(4 + i) + 3.5, len: 0.5, midi: 78, v: 0.22 }] : [])]);
  return { id: 'lanterns', label: 'Lantern road', about: 'A folk tune with a lilt: the koto calls, the piano answers.', tempo: 76, meter: 4, bars: chords.length, sections, chords, tracks: [
    track('koto', breathe([...line('A4:.75 B4:.25 D5:3', 8, 0.34), ...line(a, at(4), 0.55), ...line(a, at(12), 0.58), ...line(call, at(20), 0.6), ...line(a, at(28), 0.57), ...line(call, at(36), 0.62), ...line(a, at(44), 0.58), ...line('B4:.75 D5:.25 E5:1 F#5:2 | E5:2 B4:1 A4:1 | D5:8', at(52), 0.36)], 16)),
    track('piano', breathe([...comp(chords, 4, sway(0.34), 0, 55), ...[20, 36].flatMap((x) => [...line(reply, at(x + 2), 0.42), ...line(reply2, at(x + 6), 0.42)]), { at: at(55), len: 4, midi: 38, v: 0.3 }, { at: at(55), len: 4, midi: 62, v: 0.26 }, { at: at(55), len: 4, midi: 66, v: 0.26 }], 16, 0.07)),
    track('strings', breathe([...pads(chords, 4, 20, 28, 0.42, 66), ...pads(chords, 4, 36, 56, 0.45, 66)], 32, 0.1)), track('bass', roots(chords, 4, 12, 52, 0.44, [0, 2])),
    track('second', [12, 14, 16, 18, 28, 30, 32, 34, 44, 46, 48, 50].flatMap((x) => strum(chords[x], at(x) + 2, 0.28, 3))), track('pulse', beat),
  ] };
}
/** Drifting: the most dreaming of them. Wide slow chords, the koto in short phrases with room between. */
function drifting(): Song {
  const A = ['Gmaj7', 'Gmaj7', 'D/F#', 'D/F#', 'Em7', 'Em7', 'Asus', 'A'], B = ['Gmaj7', 'A/G', 'F#m7', 'Bm7', 'Em7', 'A', 'D', 'D'], I = ['Gmaj7', 'Gmaj7', 'D/F#', 'D/F#'], O = ['Gmaj7', 'Gmaj7', 'D', 'D'];
  const chords = [...I, ...A, ...B, ...A, ...B, ...O], sections = ends([['In', 4], ['A', 8], ['B', 8], ['A', 8], ['B', 8], ['Out', 4]]), at = (bar: number) => bar * 4;
  const a = 'F#5:1.5^ E5:.5 D5:2~ | -:2 A4:1 B4:1 | D5:1 F#5:1 A5:2~ | -:4 | B5:1.5^ A5:.5 F#5:2~ | -:2 E5:1 D5:1 | E5:4~ | -:4', b = 'D5:1 F#5:1 B5:2~ | A5:3 F#5:1 | A5:1.5^ F#5:.5 E5:2~ | D5:2 F#5:2 | E5:1 D5:1 B4:2~ | D5:1 E5:1 F#5:2 | D5:4~ | -:4';
  return { id: 'drifting', label: 'Drifting', about: 'Wide slow chords; the koto in short phrases with room between.', tempo: 64, meter: 4, bars: chords.length, sections, chords, tracks: [
    track('koto', breathe([...line(a, at(4), 0.5), ...line(b, at(12), 0.54), ...line(a, at(20), 0.52), ...line(b, at(28), 0.56), ...line('F#5:2 D5:2 | A4:4 | D5:8', at(36), 0.34)], 16)),
    track('piano', breathe([...comp(chords, 4, drift(0.34), 0, 39), { at: at(39), len: 4, midi: 38, v: 0.3 }, { at: at(39) + 0.2, len: 4, midi: 57, v: 0.24 }, { at: at(39) + 0.4, len: 4, midi: 66, v: 0.24 }], 16, 0.07)),
    track('strings', breathe(pads(chords, 4, 2, 40, 0.44, 66), 32, 0.12)), track('bass', roots(chords, 4, 12, 36, 0.42, [0])),
    track('second', [5, 7, 9, 21, 23, 25].flatMap((x) => strum(chords[x], at(x), 0.3, 4))),
  ] };
}
export const SONGS: readonly Song[] = [veranda(), terraces(), lanterns(), drifting(), ...DAY_SONGS];

/** The season turning: the strings swept from low to high. */
export const SWEEP: readonly SongNote[] = [50, 54, 57, 59, 62, 64, 66, 69, 71, 74, 76, 78].map((midi, i) => ({ at: 0.02 + 0.95 * (i / 11) ** 0.8, len: 2, midi, v: 0.25 + 0.2 * i / 11 }));
/** A player's small unevenness (seconds), the same every time for a given note. */
export const loose = (seed: number, amount: number) => (seeded(seed)() - 0.5) * 2 * amount;

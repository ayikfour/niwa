/**
 * Measures every sound (nobody can review these by reading them): that it renders, doesn't clip or click, fades out,
 * loops without a seam, sits at a sensible level and isn't harsh; and that the strings play in tune.
 * `npm run audit:sound [-- --wav <folder>]` also writes them out as WAV files.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { SR, Tape, biquad, hz } from '../src/sound/dsp';
import { VOICES, play, type Voice } from '../src/sound/instruments';
import { events, mixdown } from '../src/sound/player';
import { MIX, trimOf } from '../src/sound/mix';
import { SONGS, type Song } from '../src/sound/songs';
import { LAYERS } from '../src/sound/dsp';
import { SOUNDS, TUNING, render } from '../src/sound/tuning';
import { SONG_LIST } from '../src/sound/list';
import { SONGS as BAKED } from '../src/sound/stream';
import { ILL, choose, fits, suits, turned, type Mood } from '../src/sound/bgm';
import { readLand, singleOf, voiceOf, type Land, type Thing } from '../src/sound/land';
import { createNature, type View } from '../src/sound/nature';
import { APART, BUILT, createFilmEar, film, level as levelled, loudness, PEAK, PRE, songFor, songFrom, type FilmClip, type Line } from '../src/sound/score';
import { BUS_OF_GROUP } from '../src/sound/mix';
import { around, CALLS, type Ear, type Now } from '../src/sound/scape';
import recorded from '../src/sound/recorded/recorded.json';
import { sizeOf, createHands, voicesOf, type LandTool } from '../src/sound/hands';

const say = (ok: boolean, what: string) => { if (!ok) bad.push(what); };
const dB = (v: number) => 20 * Math.log10(v + 1e-9), bad: string[] = [];
const wavDir = process.argv.includes('--wav') ? process.argv[process.argv.indexOf('--wav') + 1] : null;
function wav(name: string, t: Tape) {
  if (!wavDir) return;
  mkdirSync(wavDir, { recursive: true });
  const b = Buffer.alloc(44 + t.n * 4);
  b.write('RIFF', 0); b.writeUInt32LE(36 + t.n * 4, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(2, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 4, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(t.n * 4, 40);
  for (let i = 0; i < t.n; i++) for (const [k, c] of [[0, t.l], [2, t.r]] as const) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, c[i])) * 32767), 44 + i * 4 + k);
  writeFileSync(`${wavDir}/${name}.wav`, b);
}
/** What's heard: the recording, where there's one (its loop, without what's run on at its ends). */
const decode = (file: string) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', `src/sound/recorded/${file}.mp3`, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1e9 }), x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); return x; };
function heardAs(id: string, take: number) {
  if (!SOUNDS[id].recorded) return render(id, take);
  const L = (recorded.loops as Record<string, number>)[id], x = decode(L ? id : `${id}-${take}`), P = Math.round(recorded.pad * SR), y = L ? x.subarray(P, P + Math.round(L * SR)) : x, t = new Tape(y.length / SR, !!L);
  t.l.set(y.subarray(0, t.n)); t.r.set(t.l);
  if (L) { const W = 4000, a = x.subarray(P - W / 2, P + W / 2), b = x.subarray(P - W / 2 + Math.round(L * SR), P + W / 2 + Math.round(L * SR)); let s = 0, p = 1e-12, q = 1e-12; for (let i = 0; i < W; i++) { s += a[i] * b[i]; p += a[i] * a[i]; q += b[i] * b[i]; } say(s / Math.sqrt(p * q) > 0.85 || Math.sqrt(p / W) < 0.003, `${id}: the recording doesn't run on into itself (${(s / Math.sqrt(p * q)).toFixed(2)})`); }
  return { tape: t, layers: LAYERS.slice(0, 1) };
}
const energy = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return s; };
/** Share of the energy in a band (as dB below the whole). */
const part = (t: Tape, kind: 'low' | 'high', f: number) => { const x = t.l.slice(); biquad(x, kind, f); biquad(x, kind, f); return dB(Math.sqrt(energy(x) / (energy(t.l) || 1))); };

console.log('sound            take  secs   peak    rms   <120Hz  >6kHz   ms');
for (const [id, s] of Object.entries(SOUNDS)) {
  const takes = Array.from({ length: s.takes }, (_, k) => k);
  for (const k of takes) {
    const t0 = performance.now(), { tape: t, layers } = heardAs(id, k), ms = performance.now() - t0, name = `${id}#${k}`;
    const ok = [...t.l, ...t.r].every(Number.isFinite);
    say(layers.length > 0 && layers.every((l) => LAYERS.includes(l)), `${name}: on no layer`);
    say(ok, `${name}: not a number somewhere`); if (!ok) continue;
    const peak = dB(t.peak), rms = dB(t.rms);
    if (k === 0) console.log(id.padEnd(16), String(k).padStart(4), t.seconds.toFixed(1).padStart(6), peak.toFixed(1).padStart(7), rms.toFixed(1).padStart(7), part(t, 'low', 120).toFixed(1).padStart(7), part(t, 'high', 6000).toFixed(1).padStart(7));
    say(peak <= -2.9, `${name}: peak ${peak.toFixed(1)} dB`);
    say(rms > -62, `${name}: all but silent (${rms.toFixed(1)} dB)`);
    let mean = 0; for (const v of t.l) mean += v / t.n;
    say(Math.abs(mean) < 0.003, `${name}: off centre by ${mean.toFixed(4)}`);
    if (s.loop) {
      // across the seam it should move no more than it does anywhere else
      for (const c of [t.l, t.r]) {
        let m = 0; for (let i = 1; i < t.n; i++) m += (c[i] - c[i - 1]) ** 2;
        const usual = Math.sqrt(m / t.n), at = Math.abs(c[0] - c[t.n - 1]);
        say(at < usual * 5, `${name}: a click where it loops (${(at / usual).toFixed(1)}× its usual step)`);
        const q = Math.round(0.25 * SR), a = Math.sqrt(energy(c.subarray(0, q)) / q), b = Math.sqrt(energy(c.subarray(t.n - q)) / q);
        if (s.group === 'Air and weather') say(Math.abs(dB(a) - dB(b)) < 9, `${name}: level jumps ${(dB(a) - dB(b)).toFixed(1)} dB where it loops`);
      }
      say(s.group !== 'Creatures' || peak - rms < 40, `${name}: lone spikes (crest ${(peak - rms).toFixed(0)} dB)`);
    } else {
      const tail = Math.round(0.02 * SR), head = Math.abs(t.l[0]), end = Math.sqrt(energy(t.l.subarray(t.n - tail)) / tail);
      say(head < 0.002, `${name}: starts with a click`);
      say(dB(end) < peak - 34, `${name}: cut off (its last moment is only ${(peak - dB(end)).toFixed(0)} dB down)`);
    }
    if (s.group === 'Interface' || s.group === 'Building' || s.group === 'Land') say(part(t, 'high', 6000) < -9, `${name}: harsh (${part(t, 'high', 6000).toFixed(1)} dB above 6 kHz)`);
    if (s.group === 'Building' || s.group === 'Land') say(part(t, 'low', 120) < -5, `${name}: mostly under 120 Hz, lost on laptop speakers (${part(t, 'low', 120).toFixed(1)} dB)`);
    if (wavDir && k === 0) wav(`${s.group.replace(/ /g, '-').toLowerCase()}--${id}`, t);
  }
}

/** The pitch of a note near `f`: the lag its wave repeats at, several periods on. */
function pitch(x: Float32Array, f: number) {
  const from = Math.round(0.45 * SR), n = Math.round(0.35 * SR), periods = Math.max(4, Math.round(f * 0.04));
  let best = -2, at = 0;
  const lo = Math.floor(SR / f * periods * 0.988), hi = Math.ceil(SR / f * periods * 1.012), c: number[] = [];
  for (let L = lo; L <= hi; L++) { let a = 0, b = 0, d = 0; for (let i = from; i < from + n; i++) { a += x[i] * x[i + L]; b += x[i] * x[i]; d += x[i + L] * x[i + L]; } const v = a / Math.sqrt(b * d + 1e-12); c.push(v); if (v > best) { best = v; at = L; } }
  const k = at - lo, p = k > 0 && k < c.length - 1 ? (c[k - 1] - c[k + 1]) / (2 * (c[k - 1] - 2 * c[k] + c[k + 1])) : 0;
  return SR / ((at + p) / periods);
}
console.log('\ntuning (cents off)');
for (const v of ['koto', 'piano', 'strings', 'bass', 'roundBass', 'harp'] as Voice[]) {
  const row = (v === 'bass' || v === 'roundBass' ? [31, 38, 43] : v === 'piano' ? [38, 50, 62, 69, 81] : [55, 62, 69, 74, 81]).map((m) => { const t = play(v, { midi: m, v: 0.5 }), c = 1200 * Math.log2(pitch(t.l, hz(m)) / hz(m)); say(Math.abs(c) < 9, `${v} ${m}: ${c.toFixed(1)} cents out`); say(energy(t.l.subarray(Math.round(0.45 * SR), Math.round(0.8 * SR))) > 1e-3, `${v} ${m}: gone within half a second`); return `${m}:${c.toFixed(1)}`; });
  console.log(v.padEnd(8), row.join('  '));
}
// what's blown or bowed: in tune where it's held, speaking softly, its waver no wider than a voice's
for (const v of ['flute', 'shakuhachi', 'kokyu'] as Voice[]) {
  const row = [64, 69, 74, 79].map((m) => { const t = play(v, { midi: m, v: 0.55, phrase: [{ t: 0, d: 1.2, midi: m, v: 0.55 }] }), c = 1200 * Math.log2(pitch(t.l, hz(m)) / hz(m)); say(Math.abs(c) < 22, `${v} ${m}: ${c.toFixed(0)} cents off`); return `${m}:${c.toFixed(1)}`; });
  console.log(v.padEnd(10), row.join('  '));
}
for (const v of Object.keys(VOICES) as Voice[]) for (const m of [50, 74]) { const t = play(v, { midi: m, v: 0.6 }); say([...t.l].every(Number.isFinite) && t.peak < 1 && t.peak > 0.05, `${v} ${m}: peak ${dB(t.peak).toFixed(1)}`); wav(`note--${v}--${m}`, t); }

// ---------- the hand ----------
{
  let log: { id: string; gain: number; pan: number; delay: number; take?: number; rate?: number }[] = [], loops: string[] = [], level = -1;
  const h = createHands({ hit: (id, o) => log.push({ id, ...o }), loop: (id) => { loops.push(id); return { set: (g) => { level = g; }, stop: () => { level = -2; } }; } }, () => 0.5);
  const heard = (t: number) => { log = []; h.frame(t); return log.map((l) => l.id).sort().join(); };
  const is = (what: string, got: unknown, want: unknown) => say(JSON.stringify(got) === JSON.stringify(want), `hand: ${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  const items = [...readFileSync('src/objects/catalog.ts', 'utf8').match(/export type ItemId = ([^;]+);/)![1].matchAll(/'(\w+)'/g)].map((m) => m[1]);
  say(items.length > 40, 'hand: no items read');
  for (const id of items) for (const [v] of voicesOf(id)) say(!!SOUNDS[v] && !SOUNDS[v].loop, `hand: ${id} has no sound ${v}`);
  const e = (how: 'place' | 'move' | 'remove' | 'size', id: number, item: string, wait = 0) => h.edit({ how, id, item: item as never, wait, pan: 0 });
  e('place', 1, 'minka', 0.3); is('a house', heard(1), 'house'); is('lands when it lands', log[0].delay, 0.3);
  e('remove', 1, 'minka'); e('move', 1, 'minka'); is('a move is one sound', heard(2), 'house');
  e('remove', 1, 'minka'); is('a removal', heard(3), 'remove'); const alone = log[0].gain;
  e('remove', 5, 'minka'); e('place', 6, 'minka'); heard(4); say(log.find((l) => l.id === 'remove')!.gain < alone * 0.5, 'hand: what a building sweeps away is as loud as the building');
  for (let i = 0; i < 500; i++) e('remove', 100 + i, 'oak'); heard(5); say(log.length <= 3, `hand: clearing plays ${log.length} at once`);
  h.ui('tick'); h.ui('close'); h.ui('tool'); is('one of the interface at a time', heard(6), 'tool');
  h.ui('step', 1); is('a step', heard(7), 'step'); is('the top of a slider', log[0].take, 5);
  h.undo(true); h.ui('tick'); is('redo', heard(8), 'undo'); say(log[0].rate! > 1, 'hand: redo does not rise');
  let n = 0, quiet = 9; for (let i = 0; i < 120; i++) { h.land('raise', 0); heard(10 + i / 60); n += log.length; for (const l of log) quiet = Math.min(quiet, l.gain); }
  say(n <= 42 && quiet < 0.45, `hand: a fast stroke plays ${n} in 2 s, down to ${quiet.toFixed(2)}`);
  h.land('water', 0.3); heard(20); is('water pours', [loops.at(-1), level], ['pour', 1]); heard(20.2); is('and goes on', level, 1); heard(20.5); is('and stops when it stops', level, 0); heard(25); is('and is let go', level, -2);
  for (const t of 'dirtPath stonePath gravel paddy aze canal stoneCanal fence water raise lower flatten removeLand restoreLand bridge stoneBridge'.split(' ') as LandTool[]) { h.land(t, 0); heard(30 + Math.random()); for (const l of log) say(!!SOUNDS[l.id], `hand: ${t} asks for ${l.id}`); }
  for (const l of loops) say(!!SOUNDS[l]?.loop, `hand: ${l} isn't a loop`);
}

// ---------- which song when ----------
{
  const PLAYS = SONGS.filter((s) => !s.draft);
  try { execFileSync('npm', ['run', '-s', 'bake', '--', '--check'], { stdio: 'inherit' }); } catch { say(false, 'music: songs to bake again (npm run bake)'); }
  say(BAKED.every((b) => b.tempo > 0 && b.bars > 0 && b.sections.length > 0), 'music: a song not baked');
  say(SONG_LIST.length === PLAYS.length && PLAYS.every((s) => SONG_LIST.some((l) => l.id === s.id && l.label === s.label)), 'music: the list to choose from isn\'t the songs');
  const at = (hour: number, season: Mood['season'], sky: Mood['sky'] = 'clear'): Mood => ({ hour, season, sky });
  const moods: [string, Mood, string][] = [
    ['spring morning', at(7, 'spring'), 'firstLight'], ['windy morning', at(8, 'spring', 'wind'), 'firstLight'], ['spring rain', at(10, 'spring', 'rain'), 'veranda'], ['summer noon', at(12, 'summer'), 'plantingSong'], ['summer evening', at(20, 'summer'), 'lanterns'],
    ['autumn harvest', at(13.5, 'autumn'), 'plantingSong'], ['autumn dusk', at(17.5, 'autumn'), 'homeward'], ['windy dusk', at(17.5, 'autumn', 'wind'), 'homeward'], ['harvest moon', at(22, 'autumn'), 'moonWell'], ['rainy night', at(23, 'summer', 'rain'), 'drifting'],
    ['winter morning', at(8, 'winter'), 'firstLight'], ['snowy noon', at(12, 'winter', 'snow'), 'drifting'], ['winter dusk', at(17, 'winter'), 'homeward'], ['snowy night', at(22, 'winter', 'snow'), 'drifting']];
  const ids = new Set(PLAYS.map((s) => s.id)), play = (m: (i: number) => Mood, times: number) => { const n: Record<string, number> = {}, played: string[] = []; for (let i = 0; i < times; i++) { const id = choose(m(i), played); say(id !== played.at(-1) && ids.has(id), `music: ${id} twice running, or not in the game`); n[id] = (n[id] ?? 0) + 1; played.push(id); if (played.length > 4) played.shift(); } return n; };
  const row = (n: Record<string, number>, times: number) => PLAYS.map((s) => [s.id, (n[s.id] ?? 0) / times] as const).filter(([, k]) => k >= 0.02).sort((x, y) => y[1] - x[1]).map(([id, k]) => `${id} ${Math.round(k * 100)}%`).join('  ');
  console.log('\nmusic by mood');
  for (const [name, m, best] of moods) {
    console.log(name.padEnd(18), row(play(() => m, 4000), 4000));
    say(PLAYS.every((s) => suits(s.id, m) <= suits(best, m)), `music: ${best} isn't what suits ${name}`);
  }
  // days on end (a song to every three hours), by season and with its own weather
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (const sky of ['clear', 'wind', season === 'winter' ? 'snow' : 'rain'] as const) { const n = play((i) => at(i * 3.1 % 24, season, sky), 8000); console.log(`  ${season} ${sky}`.padEnd(18), row(n, 8000)); say(Object.values(n).every((k) => k < 8000 * 0.5), `music: one song most of the time (${season}, ${sky})`); if (sky === 'clear') say(Object.keys(n).length === PLAYS.length, `music: a song never heard in ${season}`); }
  for (const a of [at(12, 'spring'), at(23.9, 'winter')]) { const later = { ...a, hour: (a.hour + 0.25 / 60 * 4) % 24, pace: 4 / 60 }; say(!turned(a, later, 0.25), 'music: time going by counts as a change'); say(turned(a, { ...later, sky: 'wind' }, 0.25) && turned(a, { ...later, hour: (later.hour + 0.3) % 24 }, 0.25) && turned(a, { ...later, hour: (later.hour + 23.5) % 24 }, 0.25), 'music: a change goes unnoticed'); }
  say(fits('moonWell', at(10, 'spring')) < ILL && fits('plantingSong', at(12, 'winter', 'snow')) < ILL && fits('firstLight', at(7, 'spring', 'rain')) < ILL && fits('firstLight', at(8, 'spring', 'wind')) >= ILL, 'music: makes way when it needn\'t, or not when it should');
  for (const s of PLAYS) for (let h = 0; h < 24; h += 0.05) { const a = suits(s.id, { hour: h, season: 'spring', sky: 'clear' }), b = suits(s.id, { hour: h + 0.05, season: 'spring', sky: 'clear' }); say(a > 0 && Number.isFinite(a) && Math.abs(a - b) < 0.05, `music: ${s.id} jumps at ${h.toFixed(2)}`); }
}

const mixes = new Map<Song, Tape>(), mixed = (s: Song) => { let t = mixes.get(s); if (!t) mixes.set(s, t = mixdown(s, TUNING.songs[s.id] ?? {})); return t; };
// ---------- the hand over the music ----------
/** Loudness in tenths of a second, weighted as ears are (dB). */
function loud(t: Tape) {
  const W = Math.round(0.1 * SR), e = new Float64Array(t.n), out: number[] = [];
  for (const c of [t.l, t.r]) { const x = c.slice(), h = c.slice(); biquad(h, 'high', 1500, 0.7); for (let i = 0; i < x.length; i++) x[i] += 0.58 * h[i]; biquad(x, 'high', 60, 0.5); for (let i = 0; i < x.length; i++) e[i] += x[i] * x[i]; }
  for (let p = 0; p === 0 || p + W <= t.n; p += W >> 1) { let s = 0; for (let i = p; i < Math.min(t.n, p + W); i++) s += e[i]; out.push(10 * Math.log10(s / W + 1e-12)); }
  return out;
}
const songLoud = SONGS.map((s) => { const l = loud(mixed(s)).sort((a, b) => a - b); return { id: s.id, mid: l[l.length >> 1] + MIX.music, top: l[Math.floor(l.length * 0.95)] + MIX.music }; });
console.log('\nmusic, usual and loud (dB):', songLoud.map((l) => `${l.id} ${l.mid.toFixed(0)}/${l.top.toFixed(0)}`).join('  '));
for (const l of songLoud) say(Math.abs(l.mid - songLoud[0].mid) < 3.5, `${l.id}: ${(l.mid - songLoud[0].mid).toFixed(1)} dB from the first song`);
{
  const mid = songLoud.reduce((a, l) => a + l.mid, 0) / songLoud.length, row: string[] = [];
  for (const [id, s] of Object.entries(SOUNDS)) if (['Interface', 'Building', 'Land'].includes(s.group) && !s.loop) { const d = Math.max(...loud(render(id, 0).tape)) + trimOf(id, s.group) - mid; row.push(`${id} ${d > 0 ? '+' : ''}${d.toFixed(0)}`); say(d > -1.5, `${id}: ${d.toFixed(1)} dB under the music`); }
  console.log('touches over it:', row.join('  '));
}

// ---------- nature, the village and things around the view ----------
{
  // a small island: a stream from the hills that falls off its edge, a pond, paddies, a wood, bamboo and some houses
  const n = 48, half = 24, inside = (x: number, z: number) => x >= 0 && z >= 0 && x < n && z < n;
  const stream = (x: number, z: number) => x === 15 && z >= 8, pond = (x: number, z: number) => x >= 30 && x < 35 && z >= 34 && z < 38, high = (z: number) => (z < 20 ? 2 : 0);
  const land: Land = {
    n, half, isWater: (x, z) => inside(x, z) && (stream(x, z) || pond(x, z)), isPaddy: (x, z) => x >= 24 && x < 31 && z >= 22 && z < 28, isCanal: (x, z) => z === 21 && x >= 18 && x < 30, flowOf: (x, z) => (stream(x, z) ? 2 : -1),
    level: (_x, z) => high(z), spills: (x, z, d) => stream(x, z) && d === 2 && z === 47, dropsInto: (x, z, d) => stream(x, z) && d === 2 && z === 19,
  };
  const things: Thing[] = []; const add = (item: string, x: number, z: number) => things.push({ item, x: x - half + 0.5, z: z - half + 0.5 });
  for (let i = 0; i < 26; i++) add(['oak', 'cedar', 'maple'][i % 3], 2 + (i * 5) % 11, 2 + (i * 7) % 13);
  for (let i = 0; i < 12; i++) add('bamboo', 3 + i % 4, 30 + Math.floor(i / 4));
  for (const [x, z] of [[36, 10], [40, 12], [36, 15], [41, 17]]) add('house1', x, z);
  add('kura', 33, 12); add('lantern', 30, 12); add('oak', 44, 44);
  let tipAt = 3; const tips = () => 7 - (((clockT - tipAt) % 7) + 7) % 7; let clockT = 0;
  const put = (item: string, x: number, z: number, o: Partial<Thing> = {}) => things.push({ item, x: x - half + 0.5, z: z - half + 0.5, ...o });
  put('jinja', 44, 28, { open: true, chimes: true, feast: 2 }); put('mill', 17, 36, { on: 0.8 }); put('irrigationWheel', 23, 25, { on: 0.7 }); put('tsukubai', 22, 44); put('shishiOdoshi', 10, 42, { tips }); put('takibi', 46, 4, { on: 1 }); put('taimatsu', 45, 6, { on: 1 }); put('taimatsu', 44, 40, { on: 0 }); put('mill', 2, 46, { on: 0 });
  const voice = (item: string) => voiceOf(item, item === 'house1' ? { category: 'House' } : item === 'kura' || item === 'jinja' || item === 'mill' ? { category: 'Buildings' } : item === 'lantern' || singleOf(item) ? { category: 'Decor' } : { category: 'Nature', canopy: 1.2 });
  const sources = readLand(land, things, voice), of = (k: string) => sources.filter((s) => s.kind === k);
  console.log('\nland:', [...new Set(sources.map((s) => s.kind))].map((k) => `${k} ${of(k).length}`).join('  '));
  for (const k of ['forest', 'bamboo', 'brook', 'fall', 'pond', 'paddy', 'village', 'roof', 'shrine', 'mill', 'wheel', 'tsukubai', 'shishi', 'fire']) say(of(k).length > 0, `nature: no ${k} read from the land`);
  say(sources.every((s) => [s.x, s.z, s.r, s.k].every(Number.isFinite) && s.k! > 0 && s.k! <= 1 && s.r < 5), 'nature: a place out of range');
  say(of('fire').length === 2 && of('mill').length === 1, `things: ${of('fire').length} fires, ${of('mill').length} mills (those out and still aren't heard)`);
  say(of('fall').length === 2, `nature: ${of('fall').length} falls`);
  const alone = of('forest').find((s) => s.x > 18)!, wood = Math.max(...of('forest').map((s) => s.k!));
  say(alone.k! < 0.5 && wood > 0.85, `nature: one tree ${alone.k!.toFixed(2)}, the wood ${wood.toFixed(2)}`);
  say(readLand({ ...land, isWater: () => false, isPaddy: () => false, isCanal: () => false, spills: () => false, dropsInto: () => false }, [], voice).length === 0, 'nature: bare land sounds of something');

  const ear = (x: number, z: number, zoom = 2): Ear => ({ x: x - half, z: z - half, rightX: Math.SQRT1_2, rightZ: -Math.SQRT1_2, zoom }), now = (hour: number, season: Now['season'], sky: Partial<Now> = {}): Now => ({ hour, season, rain: 0, snow: 0, gale: 0, ...sky });
  const nature = (id: string) => BUS_OF_GROUP[SOUNDS[id].group] === 'nature', hears = (e: Ear, w: Now) => new Map([...around(e, sources, w)].filter(([id]) => nature(id)));
  const spots: [string, Ear][] = [['wood', ear(7, 8)], ['stream', ear(15, 30)], ['fall', ear(15, 46)], ['paddies', ear(27, 25)], ['pond', ear(32, 36)], ['houses', ear(38, 13)], ['bamboo', ear(4.5, 31)], ['open', ear(24, 6)], ['far', ear(24, 24, 1)], ['close', ear(15, 30, 4)]];

  const skies: [string, Partial<Now>][] = [['clear', {}], ['rain', { rain: 1 }], ['snow', { snow: 1 }], ['wind', { gale: 1, gust: () => 0.5 }]];
  // what belongs where
  const g = (where: string, id: string, w: Now) => hears(spots.find(([s]) => s === where)![1], w).get(id)?.gain ?? 0;
  for (const [where, id, w] of [['wood', 'forest', now(12, 'spring')], ['wood', 'minmin', now(13, 'summer')], ['stream', 'brook', now(12, 'spring')], ['fall', 'fall', now(12, 'spring')], ['paddies', 'frogs', now(22, 'summer')], ['paddies', 'paddy', now(12, 'summer')], ['pond', 'pond', now(12, 'spring')], ['pond', 'rainWater', now(12, 'spring', { rain: 1 })], ['houses', 'rainRoof', now(12, 'spring', { rain: 1 })], ['bamboo', 'bamboo', now(12, 'spring')], ['open', 'suzumushi', now(22, 'autumn')], ['open', 'snow', now(12, 'winter', { snow: 1 })], ['open', 'gale', now(12, 'autumn', { gale: 1 })]] as const) say(g(where, id, w) > 0.35, `nature: ${id} at the ${where} is only ${g(where, id, w).toFixed(2)}`);
  for (const [where, id, w] of [['wood', 'minmin', now(13, 'winter')], ['paddies', 'frogs', now(12, 'summer')], ['houses', 'forest', now(12, 'spring')], ['open', 'fall', now(12, 'spring')], ['wood', 'minmin', now(13, 'summer', { rain: 1 })], ['open', 'suzumushi', now(13, 'autumn')]] as const) say(g(where, id, w) < 0.12, `nature: ${id} at the ${where}: ${g(where, id, w).toFixed(2)}`);
  say(g('wood', 'forest', now(12, 'winter')) < g('wood', 'forest', now(12, 'summer')) * 0.75, 'nature: bare trees rustle as much');
  const left = hears(ear(19, 26), now(12, 'spring')).get('brook')!, right = hears(ear(11, 34), now(12, 'spring')).get('brook')!;
  say(left.pan < -0.1 && right.pan > 0.1, `nature: the stream is at ${left.pan.toFixed(2)} and ${right.pan.toFixed(2)}`);
  // nothing jumps as the view moves, the day goes by, or the weather turns
  const apart = (a: ReturnType<typeof hears>, b: ReturnType<typeof hears>, what: string, most: number) => { for (const id of new Set([...a.keys(), ...b.keys()])) { const x = a.get(id), y = b.get(id), d = Math.abs((x?.gain ?? 0) - (y?.gain ?? 0)); say(d < most, `nature: ${id} jumps by ${d.toFixed(2)} ${what}`); if (x && y && Math.min(x.gain, y.gain) > 0.1) say(Math.abs(x.pan - y.pan) < 0.2, `nature: ${id} jumps aside by ${(x.pan - y.pan).toFixed(2)} ${what}`); } };
  for (const [, sky] of skies) for (const z of [8, 25, 36, 46]) { let was = hears(ear(0, z), now(18, 'summer', sky)); for (let x = 0.25; x < 48; x += 0.25) { const is = hears(ear(x, z), now(18, 'summer', sky)); apart(was, is, `at ${x},${z}`, 0.12); was = is; } }
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (const [name, e] of spots) { let was = hears(e, now(0, season)); for (let h = 0.05; h <= 24; h += 0.05) { const is = hears(e, now(h % 24, season)); apart(was, is, `at ${h.toFixed(2)} (${season}, ${name})`, 0.12); was = is; } }
  for (const sky of ['rain', 'snow', 'gale'] as const) for (const [name, e] of spots) { let was = hears(e, now(12, 'summer')); for (let k = 0.05; k <= 1.001; k += 0.05) { const is = hears(e, now(12, 'summer', { [sky]: k })); apart(was, is, `as ${sky} comes (${name})`, 0.12); was = is; } }
  // how loud it comes to, against the music
  const level = new Map<string, number>(), mean = (id: string) => { let l = level.get(id); if (l === undefined) { const a = loud(heardAs(id, 0).tape); l = a.reduce((s, x) => s + 10 ** (x / 10), 0) / a.length * 10 ** ((trimOf(id, SOUNDS[id].group) + MIX.nature) / 10); level.set(id, l); } return l; };
  const mid = songLoud.reduce((a, l) => a + l.mid, 0) / songLoud.length;
  console.log(`nature against the music (dB; music ${mid.toFixed(0)})`);
  for (const [season, hour, sky] of [['spring', 10, 'clear'], ['summer', 13, 'clear'], ['summer', 22, 'clear'], ['autumn', 22, 'clear'], ['summer', 13, 'rain'], ['autumn', 13, 'wind'], ['winter', 13, 'snow'], ['winter', 22, 'clear']] as const) {
    const w = now(hour, season, skies.find(([s]) => s === sky)![1]), row: string[] = [];
    for (const [name, e] of spots) { let s = 0; const h = hears(e, w); for (const [id, l] of h) s += mean(id) * l.gain ** 2; const d = 10 * Math.log10(s + 1e-12) - mid; row.push(`${name} ${d.toFixed(0)}`); say(d < 5 && d > -12, `nature: ${d.toFixed(0)} dB against the music at the ${name} (${season} ${hour} h, ${sky})`); }
    console.log(`${season} ${hour} h ${sky}`.padEnd(20), row.join('  '));
  }
  for (const id of ['minmin', 'koorogi', 'suzumushi', 'frogs', 'brook', 'fall', 'pond']) { const d = 10 * Math.log10(mean(id)) - mid; say(d > -6 && d < 5, `nature: ${id} is ${d.toFixed(0)} dB against the music`); }
  console.log('loudest parts:', [...level].sort((a, b) => b[1] - a[1]).map(([id, l]) => `${id} ${(10 * Math.log10(l) - mid).toFixed(0)}`).join('  '));
  console.log('calls:', CALLS.filter((c) => nature(c.id)).map((c) => `${c.id} ${(Math.max(...loud(heardAs(c.id, 0).tape)) + trimOf(c.id, SOUNDS[c.id].group) + MIX.nature - mid).toFixed(0)}`).join('  '));
  // playing it
  const open = new Map<string, number>(), hits: [string, number][] = [], drops: string[] = []; let t = 0, most = 0, worst = 0; const view: View = { ...now(13, 'summer'), ear: ear(7, 8), held: false, land: () => sources };
  const p = createNature({ loop: (id) => { say(!open.has(id), `nature: ${id} plays twice`); open.set(id, 0); return { id, set: (g) => { worst = Math.max(worst, g - (open.get(id) ?? 0)); open.set(id, g); }, stop: () => open.delete(id) }; }, hit: (id, o) => { hits.push([id, t]); say(o.gain > 0 && Math.abs(o.pan) <= 1 && nature(id), `nature: call ${id} at ${o.gain}, ${o.pan}`); }, make: () => {}, muffle: () => {}, drop: (id) => drops.push(id), has: nature }, () => view, (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })());
  const run = (secs: number) => { for (let i = 0; i < secs * 4; i++) { t += 0.25; p.update(t); most = Math.max(most, open.size); } };
  run(1); say((open.get('forest') ?? 1) < 0.3, 'nature: starts at full'); run(20); say((open.get('forest') ?? 0) > 0.6 && open.has('minmin'), `nature: in the wood: ${[...open].map(([a, b]) => `${a} ${b.toFixed(2)}`)}`);
  view.ear = ear(38, 40); view.hour = 22; run(12); say(!open.has('minmin') && !open.has('forest') === !around(view.ear, sources, view).has('forest'), `nature: still plays ${[...open.keys()]}`); run(100); say(drops.includes('minmin') && drops.every((id) => !open.has(id)), `nature: keeps ${drops}`);
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (let h = 0; h < 24; h += 0.5) { view.season = season; view.hour = h; view.ear = spots[Math.floor(h * 2) % spots.length][1]; run(15); }
  say(most <= 12, `nature: ${most} loops at once`); say(worst < 1.3, `nature: a loop set ${worst.toFixed(2)} louder at a go`); say(hits.every((h, i) => !i || h[1] - hits[i - 1][1] >= 1), 'nature: calls on top of each other');
  const calls = new Set(hits.map((h) => h[0])); for (const c of CALLS.filter((c) => nature(c.id))) say(calls.has(c.id), `nature: ${c.id} never calls`);
  console.log(`played a year of days: at most ${most} loops at once, ${hits.length} calls (one every ${(t / hits.length).toFixed(0)} s): ${[...calls].join(' ')}`);
  const was = hits.length; view.held = true; run(120); say(hits.length === was, 'nature: calls while a film is made'); view.held = false; p.stop(); say(open.size === 0, 'nature: plays on when off');

  // the village and the things in it
  const at: [string, Ear][] = [['houses', ear(38, 13)], ['shrine', ear(44, 28)], ['mill', ear(17, 36, 3)], ['wheel', ear(23, 25, 3)], ['basin', ear(22, 44, 3)], ['fire', ear(46, 4, 3)], ['shishi', ear(10, 42, 3)]], own = (id: string) => BUS_OF_GROUP[SOUNDS[id].group] === 'village';
  const spot = (n: string) => at.find(([a]) => a === n)![1], gv = (where: string, id: string, w: Now) => around(spot(where), sources, w).get(id)?.gain ?? 0;
  for (const [where, id, w] of [['houses', 'villageDay', now(12, 'spring')], ['shrine', 'shrineHush', now(12, 'spring')], ['mill', 'mill', now(12, 'spring')], ['wheel', 'wheel', now(12, 'summer')], ['basin', 'suikin', now(12, 'winter')], ['fire', 'fireLoop', now(22, 'spring')]] as const) say(gv(where, id, w) > 0.35, `things: ${id} at the ${where} is only ${gv(where, id, w).toFixed(2)}`);
  for (const [where, id, w] of [['houses', 'villageDay', now(23, 'spring')], ['houses', 'villageDay', now(12, 'spring', { rain: 1 })], ['mill', 'mill', now(12, 'winter')], ['wheel', 'wheel', now(12, 'winter')], ['houses', 'mill', now(12, 'spring')], ['mill', 'fireLoop', now(22, 'spring')]] as const) say(gv(where, id, w) < 0.1, `things: ${id} at the ${where}: ${gv(where, id, w).toFixed(2)}`);
  const all = (e: Ear, w: Now) => around(e, sources, w);
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (const [name, e] of at) { let was = all(e, now(0, season)); for (let h = 0.05; h <= 24; h += 0.05) { const is = all(e, now(h % 24, season)); apart(was, is, `at ${h.toFixed(2)} (${season}, ${name})`, 0.12); was = is; } }
  for (const z of [4, 13, 28, 36, 43]) { let was = all(ear(0, z, 3), now(19, 'spring')); for (let x = 0.2; x < 48; x += 0.2) { const is = all(ear(x, z, 3), now(19, 'spring')); apart(was, is, `at ${x.toFixed(1)},${z}`, 0.2); was = is; } }
  const meanV = (id: string) => { const a = loud(heardAs(id, 0).tape); return 10 * Math.log10(a.reduce((s, x) => s + 10 ** (x / 10), 0) / a.length) + trimOf(id, SOUNDS[id].group) + MIX.village - mid; };
  const loopsOf = Object.keys(SOUNDS).filter((id) => own(id) && SOUNDS[id].loop), callsOf = [...new Set([...CALLS.map((c) => c.id).filter(own), 'shishi', 'hiss'])];
  console.log('village and things against the music (dB):', loopsOf.map((id) => `${id} ${meanV(id).toFixed(0)} (to ${(Math.max(...loud(heardAs(id, 0).tape)) + trimOf(id, SOUNDS[id].group) + MIX.village - mid).toFixed(0)})`).join('  '));
  const peakV = (id: string) => Math.max(...loud(heardAs(id, 0).tape)) + trimOf(id, SOUNDS[id].group) + MIX.village - mid;
  console.log('their calls:', callsOf.map((id) => `${id} ${peakV(id).toFixed(0)}`).join('  '));
  console.log('as heard there:', at.map(([name, e]) => `${name} ` + [...all(e, now(name === 'fire' ? 22 : 12, 'spring'))].filter(([id]) => own(id)).map(([id, l]) => `${id} ${(meanV(id) + 20 * Math.log10(l.gain)).toFixed(0)}`).join(' ')).join('  |  '));
  for (const id of loopsOf) say(meanV(id) > -8 && meanV(id) < 2, `things: ${id} is ${meanV(id).toFixed(0)} dB against the music`);
  for (const id of callsOf) say(peakV(id) > -1 && peakV(id) < 12, `things: ${id} is ${peakV(id).toFixed(0)} dB over the music`);
  // playing them
  const open2 = new Map<string, number>(), hits2: { id: string; t: number; delay: number; gain: number }[] = [], made = new Set<string>(); let most2 = 0, muted = false;
  const v2: View = { ...now(12, 'summer'), ear: spot('shishi'), held: false, land: () => sources };
  const p2 = createNature({ loop: (id) => { open2.set(id, 0); return { id, set: (g) => { open2.set(id, g); }, stop: () => open2.delete(id) }; }, hit: (id, o) => { say(made.has(id), `things: ${id} wasn't made ready`); hits2.push({ id, t: clockT, delay: o.delay ?? 0, gain: o.gain }); }, make: (id) => made.add(id), muffle: () => {}, drop: (id) => made.delete(id), has: (id) => !muted || !own(id) }, () => v2, (() => { let s = 11; return () => (s = (s * 16807) % 2147483647) / 2147483647; })());
  const run2 = (secs: number) => { for (let i = 0; i < secs * 4; i++) { clockT += 0.25 * (0.9 + 0.2 * ((i * 7) % 5) / 4); p2.update(clockT); most2 = Math.max(most2, open2.size); } };
  run2(120);
  const knocks = hits2.filter((h) => h.id === 'shishi').map((h) => h.t + h.delay);
  say(knocks.length >= 15 && knocks.every((k) => { const p = (((k - tipAt) % 7) + 7) % 7; return Math.min(p, 7 - p) < 0.02; }), `things: ${knocks.length} knocks in two minutes, off by up to ${Math.max(...knocks.map((k) => { const p = (((k - tipAt) % 7) + 7) % 7; return Math.min(p, 7 - p); })).toFixed(2)} s`);
  say(knocks.every((k, i) => !i || k - knocks[i - 1] > 6.5), 'things: a tube knocks twice');
  const count = (id: string, secs: number) => { const n = hits2.length; run2(secs); return hits2.slice(n).filter((h) => h.id === id).length; };
  v2.ear = spot('shrine'); run2(20); const calm = count('furin', 120); v2.gale = 1; v2.gust = () => 0.7; const blowy = count('furin', 120); say(calm > 10 && blowy > calm * 1.6, `things: chimes ${calm} calm, ${blowy} in a gale`); v2.gale = 0;
  v2.season = 'autumn'; v2.hour = 18.5; const n0 = hits2.length; run2(15); say(hits2.slice(n0).some((h) => h.id === 'taiko') && hits2.slice(n0).some((h) => h.id === 'bonsho'), `things: at dusk in autumn only ${hits2.slice(n0).map((h) => h.id)}`);
  for (const season of ['spring', 'summer', 'autumn', 'winter'] as const) for (let h = 0; h < 24; h += 0.5) { v2.season = season; v2.hour = h; v2.ear = at[Math.floor(h * 2) % at.length][1]; run2(20); }
  v2.season = 'autumn'; v2.hour = 12; v2.ear = spot('shrine'); run2(100);
  const called2 = new Set(hits2.map((h) => h.id)); for (const c of CALLS) if (own(c.id)) say(called2.has(c.id), `things: ${c.id} never calls`);
  v2.ear = spot('fire'); v2.hour = 22; run2(10); const h0 = hits2.length; for (let i = 0; i < 9; i++) p2.douse(46 - half, 4 - half); say(hits2.length - h0 === 4, `things: nine fires out, ${hits2.length - h0} hisses`);
  muted = true; run2(20); say(![...open2.keys()].some(own), 'things: played with their fader down'); say(most2 <= 14, `things: ${most2} loops at once`); p2.stop(); say(open2.size === 0, 'things: play on when off');
  console.log(`played among things: at most ${most2} loops at once, ${hits2.length} calls, ${knocks.length} knocks in two minutes, chimes ${calm} calm and ${blowy} in a gale`);

  // a film's sound: what's heard is written down frame by frame, clips go one after another, and it comes to one loudness
  const rnd = () => { let s = 5; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
  const shoot = (secs: number, where: string, o: Partial<View>): FilmClip => {
    const v: View = { ...now(12, 'spring'), ear: spot(where), held: true, land: () => sources, ...o }, ear = createFilmEar(() => v, { hour: v.hour, season: v.season, sky: 'clear' }, rnd());
    clockT = 0; for (let i = 0; i < secs * 60; i++) { clockT = i / 60; ear.frame(i / 60); }
    return { seconds: secs, score: ear.done() };
  };
  const one = shoot(10, 'shishi', {}), hitsOf = (c: FilmClip) => c.score!.lines.filter((l) => l.do === 'hit');
  const tipsAt = hitsOf(one).filter((l) => l.id === 'shishi').map((l) => l.t); say(tipsAt.length === 2 && tipsAt.every((t, i) => Math.abs(t - (3 + 7 * i)) < 0.02), `film: the tube tips at ${tipsAt.map((t) => t.toFixed(2))}, not 3 and 10`);
  say(one.score!.lines.some((l) => l.do === 'loop' && l.t === 0 && l.gain > 0.3), 'film: nothing is heard at its start');
  say(hitsOf(shoot(5, 'houses', {})).length > 0, 'film: nothing calls in five seconds among houses');
  const two = shoot(5, 'fire', { hour: 22 }), joined = film([one, two, { seconds: 3, score: null }]); say(Math.abs(joined.seconds - 18) < 1e-6, `film: ${joined.seconds} s of 18`);
  say(joined.lines.every((l, i) => !i || l.t >= joined.lines[i - 1].t) && joined.lines.every((l) => l.t < PRE + 18 + 1), 'film: lines out of order');
  const gains = (t: number) => { const g = new Map<string, number>(); for (const l of joined.lines) if (l.do === 'loop' && l.t <= t) g.set(l.id, l.gain); return g; };
  say((gains(PRE + 10.1).get('fireLoop') ?? 0) > 0.3 && !(gains(PRE + 9.5).get('fireLoop')! > 0.01), 'film: the second clip is heard in the first, or not at all');
  say([...gains(PRE + 15.5)].every(([, g]) => g === 0), `film: a clip with nothing to hear plays ${[...gains(PRE + 15.5)].filter(([, g]) => g).map(([id]) => id)}`);
  const lapse = createFilmEar(() => ({ ...now(12, 'spring'), ear: spot('houses'), held: true, land: () => sources }), { hour: 12, season: 'spring', sky: 'clear' }, rnd());
  for (let i = 0; i < 300; i++) { if (i < 200 && i % 6 === 0) lapse.built(i % 12 ? 0 : 1, i / 300 - 0.5, 0.2); if (i === 220) for (let k = 0; k < 20; k++) lapse.built(0.5, 0, 0); lapse.frame(i / 60); }
  const built = lapse.done().lines.filter((l) => l.do === 'hit' && BUS_OF_GROUP[SOUNDS[l.id].group] === 'touch') as (Line & { do: 'hit' })[];
  say(built.length >= 34 && built.length <= 40 && built.every((l) => l.id === BUILT && l.rate === undefined), `film: a lapse is built to ${built.length} of ${[...new Set(built.map((l) => l.id))]}`);
  say(built.every((l, i) => !i || (l.t - built[i - 1].t >= APART - 1e-6 && l.take !== built[i - 1].take)), `film: built at ${built.map((l) => l.t.toFixed(2))}`);
  say(Math.abs(built[0].gain - 1) < 1e-6 && built[1].gain < 0.4 && Math.abs(built[0].t - 0.2) < 0.03 && sizeOf('flowers') === 0 && sizeOf('bush') === 0 && sizeOf('house1') === 1 && sizeOf('lantern') === 0.6 && sizeOf('oak') === 0.4, 'film: big and small things heard alike, or late');
  say(songFor({ hour: 22, season: 'autumn', sky: 'clear' }, null, null) === 'moonWell' && songFor({ hour: 22, season: 'autumn', sky: 'clear' }, 'veranda', 'moonWell') === 'veranda' && songFor({ hour: 12, season: 'spring', sky: 'clear' }, null, 'moonWell') !== 'moonWell', 'film: the wrong song');
  for (const s of SONGS) { const a = songFrom(s.id, 10); say(a >= 0 && a < 30 && songFrom(s.id, 60) === 0, `film: ${s.id} from ${a}`); }
  const noise = rnd(), raw = () => [0, 1].map(() => Float32Array.from({ length: SR * 4 }, (_, i) => (noise() - 0.5) * 0.04 + (i % 20000 === 7000 ? 0.9 : 0)));
  const sides = raw(); levelled(sides, -17); let pk = 0; for (const s of sides) for (const v of s) pk = Math.max(pk, Math.abs(v)); say(pk <= 10 ** (PEAK / 20) + 1e-4, `film: peaks at ${(20 * Math.log10(pk)).toFixed(2)} dB`); say(Math.abs(loudness(sides) + 17) < 1.5, `film: comes to ${loudness(sides).toFixed(1)} dB`);
  const hush = [0, 1].map(() => new Float32Array(SR)); levelled(hush, -17); say(hush.every((s) => s.every((v) => v === 0)), 'film: silence is not silent');
  console.log(`film: ${one.score!.lines.length} lines in ten seconds, levelled to ${loudness(sides).toFixed(1)} dB at a peak of ${(20 * Math.log10(pk)).toFixed(1)}`);
}

console.log('\nsongs             secs  notes   peak    rms  <120Hz');
const PENT = [2, 4, 6, 9, 11];
for (const s of SONGS) {
  const t = mixed(s), all = s.tracks.flatMap((k) => k.notes);
  console.log(s.id.padEnd(17), t.seconds.toFixed(0).padStart(5), String(all.length).padStart(6), dB(t.peak).toFixed(1).padStart(7), dB(t.rms).toFixed(1).padStart(7), part(t, 'low', 120).toFixed(1).padStart(7));
  say(dB(t.peak) < -1, `${s.id}: clips (${dB(t.peak).toFixed(1)} dB)`);
  say(s.chords.length === s.bars && s.sections.reduce((a, b) => a + b.bars, 0) === s.bars, `${s.id}: ${s.chords.length} chords, ${s.bars} bars, sections ${s.sections.reduce((a, b) => a + b.bars, 0)}`);
  for (const n of all) say(Number.isFinite(n.at) && n.at >= 0 && n.at < s.bars * s.meter && n.midi >= 31 && n.midi <= 96, `${s.id}: a note out of range (${n.midi} at ${n.at})`);
  // the tune: on its scale, one note at a time (but for a fill), each long note at ease with its chord
  const lead = s.tracks.find((k) => k.id === (s.lead ?? 'koto'))!.notes, names = 'C C# D D# E F F# G G# A A# B'.split(' '), under = s.tracks.find((k) => k.id === 'piano') ?? s.tracks.find((k) => k.id === 'harp')!;
  lead.forEach((n, i) => {
    say((s.scale ?? PENT).includes(n.midi % 12), `${s.id}: ${names[n.midi % 12]} at bar ${Math.floor(n.at / s.meter) + 1} is off the scale`);
    const m = lead[i + 1]; if (m && n.at + n.len > m.at + 0.01) say(n.v < 0.4 || m.v < 0.4, `${s.id}: tune overlaps itself at bar ${Math.floor(n.at / s.meter) + 1}`);
    const bar = Math.floor(n.at / s.meter), low = under.notes.filter((q) => q.at >= bar * s.meter && q.at < (bar + 1) * s.meter && q.midi < 72);
    if (n.len >= 1.5) for (const q of new Set(low.map((x) => x.midi % 12))) { const d = (n.midi - q + 24) % 12; if (d === 1 || d === 11) console.log(`  note: ${s.id} bar ${bar + 1}: ${names[n.midi % 12]} (${n.len} beats) a semitone ${d === 1 ? 'over' : 'under'} ${names[q]} of ${s.chords[bar]}`); }
  });
  // what's blown or bowed is one note at a time, and stops for breath
  for (const k of s.tracks) if (VOICES[k.voice].sung) for (const e of events(s, k, {})) { const d = e.note.phrase!; say(e.held < 14, `${s.id}: ${k.id} holds its breath ${e.held.toFixed(0)} s from bar ${Math.floor(e.at / s.meter) + 1}`); for (let i = 1; i < d.length; i++) say(d[i].t >= d[i - 1].t + d[i - 1].d - 0.02, `${s.id}: ${k.id} sounds two at once at bar ${Math.floor(e.at / s.meter) + 1}`); }
  wav(`song--${s.id}`, t);
}
console.log(bad.length ? `\n${bad.length} faults:\n` + bad.map((b) => '  ' + b).join('\n') : '\nno faults');
process.exit(bad.length ? 1 : 0);

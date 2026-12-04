/**
 * Bakes the game's songs: each played whole, with its room, into a small file the game streams (a song's notes kept
 * ready to play took up to 150 MB; its file takes next to nothing). `npm run bake` bakes those that have changed since
 * (what they're written in, how they're tuned, or the instruments); the desk runs it after a song is tuned there.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { SR, Tape, db, room } from '../src/sound/dsp';
import { BAKED } from '../src/sound/mix';
import { mixdown } from '../src/sound/player';
import { SONGS } from '../src/sound/songs';
import { TUNING } from '../src/sound/tuning';

const OUT = 'src/sound/baked', code = createHash('sha1');
for (const f of ['dsp', 'instruments', 'player', 'compose']) code.update(readFileSync(`src/sound/${f}.ts`));
code.update(readFileSync('scripts/bake-songs.ts'));
const CODE = code.digest('hex');
export interface Baked { made: string; tempo: number; key: number; bars: number; meter: number; sections: { name: string; bar: number }[] }
const list = JSON.parse(existsSync(`${OUT}/songs.json`) ? readFileSync(`${OUT}/songs.json`, 'utf8') : '{}') as Record<string, Baked>;

/** Convolve with the room, by blocks. */
function inRoom(x: Float32Array, h: Float32Array): Float32Array {
  const N = 1 << 18, L = N - h.length + 1, out = new Float32Array(x.length + h.length), [hr, hi] = [new Float64Array(N), new Float64Array(N)]; hr.set(h); fft(hr, hi, 1);
  for (let a = 0; a < x.length; a += L) {
    const r = new Float64Array(N), i = new Float64Array(N); r.set(x.subarray(a, Math.min(x.length, a + L))); fft(r, i, 1);
    for (let k = 0; k < N; k++) { const u = r[k] * hr[k] - i[k] * hi[k]; i[k] = r[k] * hi[k] + i[k] * hr[k]; r[k] = u; }
    fft(r, i, -1); for (let k = 0; k < N && a + k < out.length; k++) out[a + k] += r[k] / N;
  }
  return out;
}
function fft(r: Float64Array, i: Float64Array, dir: 1 | -1) {
  const N = r.length;
  for (let k = 1, j = 0; k < N; k++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (k < j) { [r[k], r[j]] = [r[j], r[k]]; [i[k], i[j]] = [i[j], i[k]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const h = len >> 1, cos = new Float64Array(h), sin = new Float64Array(h); for (let k = 0; k < h; k++) { cos[k] = Math.cos(2 * Math.PI * k / len); sin[k] = -dir * Math.sin(2 * Math.PI * k / len); }
    for (let s = 0; s < N; s += len) for (let k = 0; k < h; k++) { const p = s + k, q = p + h, u = r[q] * cos[k] - i[q] * sin[k], v = r[q] * sin[k] + i[q] * cos[k]; r[q] = r[p] - u; i[q] = i[p] - v; r[p] += u; i[p] += v; }
  }
}

let hall: Tape | null = null;
for (const s of SONGS.filter((x) => !x.draft)) {
  const tune = TUNING.songs[s.id] ?? {}, made = createHash('sha1').update(CODE).update(JSON.stringify([s, tune])).digest('hex').slice(0, 16), file = `${OUT}/${s.id}.webm`;
  if (list[s.id]?.made === made && existsSync(file)) continue;
  if (process.argv.includes('--check')) { console.log(`${s.id} has changed since it was baked`); process.exitCode = 1; continue; }
  hall ??= room(2.6, 5, 4200);
  const dry = mixdown(s, tune), wet = mixdown(s, tune, true), w = { l: inRoom(wet.l, hall.l), r: inRoom(wet.r, hall.r) }, n = dry.n, k = db(BAKED), pcm = new Float32Array(n * 2), out = Math.round(0.5 * SR);
  let peak = 0;
  for (let i = 0; i < n; i++) { const g = k * Math.min(1, (n - i) / out); pcm[2 * i] = (dry.l[i] + w.l[i]) * g; pcm[2 * i + 1] = (dry.r[i] + w.r[i]) * g; peak = Math.max(peak, Math.abs(pcm[2 * i]), Math.abs(pcm[2 * i + 1])); }
  if (peak > 1) console.warn(`${s.id}: its peaks reach ${(20 * Math.log10(peak)).toFixed(1)} dB`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', '-', '-c:a', 'libopus', '-b:a', '96k', '-vbr', 'constrained', '-map_metadata', '-1', '-fflags', '+bitexact', file], { input: Buffer.from(pcm.buffer) });
  list[s.id] = { made, tempo: tune.tempo ?? s.tempo, key: tune.key ?? 0, bars: s.bars, meter: s.meter, sections: s.sections.reduce<Baked['sections']>((a, q) => [...a, { name: q.name, bar: q.bar }], []) };
  writeFileSync(`${OUT}/songs.json`, JSON.stringify(list, null, 2) + '\n');
  console.log(`baked ${s.id} (peak ${(20 * Math.log10(peak)).toFixed(1)} dB)`);
}

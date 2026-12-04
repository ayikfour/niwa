/**
 * Cuts recordings into the game's sounds: `node scripts/cut-recordings.mjs <folder of recordings>` writes
 * src/sound/recorded (mono MP3s, small and the same everywhere). What's a loop is made to run on into itself, with a
 * quarter second of its other end at each end, so where the decoder starts it doesn't matter (see renders.ts).
 */
import { execFileSync } from 'node:child_process';
import { readdirSync, rmSync, writeFileSync } from 'node:fs';
const SR = 44100, PAD = 0.25, from = process.argv[2], out = 'src/sound/recorded';
const read = (file, filters) => { const b = execFileSync('ffmpeg', ['-v', 'error', '-i', `${from}/${file}.mp3`, '-af', filters, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1e9 }); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const cut = (x, a, b) => x.slice(Math.round(a * SR), Math.round(b * SR));
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length), peak = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0), gain = (x, k) => x.map((v) => v * k);
/** To a level (dB), its peaks rounded off at -3 dB. */
const level = (x, dB) => { const y = gain(x, 10 ** (dB / 20) / rms(x)); return y.map((v) => (Math.abs(v) < 0.4 ? v : Math.sign(v) * (0.4 + 0.3 * Math.tanh((Math.abs(v) - 0.4) / 0.3)))); };
/** Its loudest tenth of a second at a level. */
const loudest = (x, dB) => { const W = SR / 10; let m = 1e-9; for (let i = 0; i + W <= x.length || i === 0; i += W / 4) m = Math.max(m, rms(x.subarray(i, Math.min(x.length, i + W)))); const k = Math.min(10 ** (dB / 20) / m, 0.7 / peak(x)); return gain(x, k); };
const fade = (x, a = 0.01, b = 0.03) => x.map((v, i) => v * Math.min(1, i / (a * SR), (x.length - 1 - i) / (b * SR)));
/** A stretch run on into itself over its last `over` seconds. */
const ring = (x, over) => { const k = Math.round(over * SR), n = x.length - k, y = x.slice(0, n); for (let i = 0; i < k; i++) { const u = i / k * Math.PI / 2; y[i] = x[i] * Math.sin(u) + x[n + i] * Math.cos(u); } return y; };
const write = (name, x) => execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', '-', '-c:a', 'libmp3lame', '-b:a', '96k', '-map_metadata', '-1', `${out}/${name}.mp3`], { input: Buffer.from(x.buffer, x.byteOffset, x.byteLength) });
const made = { pad: PAD, loops: {}, takes: {} };
const loop = (id, x, dB) => { made.loops[id] = x.length / SR; const p = Math.round(PAD * SR), y = level(x, dB), z = new Float32Array(y.length + 2 * p); z.set(y, p); z.set(y.subarray(y.length - p), 0); z.set(y.subarray(0, p), p + y.length); write(id, z); console.log(id.padEnd(10), (y.length / SR).toFixed(4), 's loop'); };
const calls = (id, x, spans, dB, pad = 0.03) => (made.takes[id] = spans.length, spans).forEach(([a, b], k) => { write(`${id}-${k}`, loudest(fade(cut(x, Math.max(0, a - pad), b + pad * 2)), dB)); if (!k) console.log(id.padEnd(10), spans.length, 'takes'); });
for (const f of readdirSync(out)) if (f.endsWith('.mp3')) rmSync(`${out}/${f}`);

loop('minmin', ring(cut(read('cicadas', 'highpass=f=1200,highpass=f=1200'), 0.7, 9.2), 1), -28);
loop('koorogi', fade(cut(read('cricket', 'highpass=f=2000,highpass=f=2000'), 0.85, 19.8), 0.02, 0.02), -28);
loop('fireLoop', ring(cut(read('fire', 'highpass=f=60'), 0.05, 6.1), 0.5), -28);
loop('brook', ring(cut(read('river', 'highpass=f=80'), 0.1, 11), 1.2), -28);
loop('fall', ring(cut(read('waterfall', 'highpass=f=60'), 20, 33), 1.5), -28);
{ // (the steadiest stretch of the rain)
  const x = read('rain over roof', 'highpass=f=80'), L = 14, W = SR / 2; let best = 0, least = Infinity;
  for (let a = 1; a + L < x.length / SR - 1; a++) { const e = []; for (let i = a * SR; i + W < (a + L) * SR; i += W) e.push(20 * Math.log10(rms(x.subarray(i, i + W)))); const m = e.reduce((s, v) => s + v, 0) / e.length, d = e.reduce((s, v) => s + (v - m) ** 2, 0); if (d < least) { least = d; best = a; } }
  loop('rainRoof', ring(cut(x, best, best + L), 1.5), -28);
}
{ // one frog made several: its calls at random, each a little higher or lower, nearer or further
  const x = read('frog', 'highpass=f=250'), parts = [[0.31, 0.7], [1.05, 1.77], [2.16, 2.55], [2.9, 3.62], [4.19, 4.58], [5.23, 5.62]].map(([a, b]) => fade(cut(x, a, b), 0.008, 0.02)), L = 15, y = new Float32Array(L * SR);
  let s = 11; const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (const [pitch, loud, every] of [[1, 1, 1.5], [0.9, 0.6, 1.9], [1.1, 0.5, 1.7], [0.96, 0.35, 1.3]]) for (let t = r(); t < L - 0.2; t += every * (0.5 + r())) {
    const p = parts[r() < 0.12 ? (r() < 0.5 ? 1 : 3) : [0, 2, 4, 5][Math.floor(r() * 4)]], rate = pitch * (0.98 + r() * 0.04), g = loud * (0.7 + r() * 0.3);
    for (let i = 0; i < p.length / rate - 1; i++) { const u = i * rate, k = Math.floor(u); y[(Math.round(t * SR) + i) % y.length] += g * (p[k] + (p[Math.min(k + 1, p.length - 1)] - p[k]) * (u - k)); }
  }
  loop('frogs', y, -28);
}
calls('crow', read('crow', 'highpass=f=300'), [[2.21, 2.5], [2.21, 3.43], [3.15, 3.43]], -18);
calls('owl', read('owl', 'highpass=f=250,lowpass=f=3000'), [[0.5, 4.95], [16.8, 20.8], [6.18, 7.28]], -20, 0.06);
calls('sparrow', read('sparrow', 'highpass=f=1500'), [[0.39, 1.0], [1.45, 2.28], [2.1, 2.28], [3.24, 3.42], [4.37, 4.55], [5.52, 6.64], [6.45, 7.45], [7.31, 8.53]], -20);
writeFileSync(`${out}/recorded.json`, JSON.stringify(made, null, 2) + '\n');

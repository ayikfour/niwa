import { SR, Tape, room, type Layer } from './dsp';
import { play, type Note, type Voice } from './instruments';
import { SOUNDS, render, tweaked, type Tweak } from './tuning';

/** Renders sounds away from the page, so nothing stutters while they're made. */
export type Job = { key: string } & ({ kind: 'sound'; id: string; take: number; tweak: Partial<Tweak> } | { kind: 'shape'; data: Float32Array; tweak: Partial<Tweak>; loop: boolean } | { kind: 'note'; voice: Voice; note: Note; /** Seconds of it wanted (all of it, if not said). */ secs?: number } | { kind: 'room' } | { kind: 'roomed'; /** The sound (one side, or the left). */ data: Float32Array; right: Float32Array | null; share: number; loop: boolean });
export interface Made { key: string; l: Float32Array; /** Not given when both sides are the same. */ r: Float32Array | null; layers: Layer[] }
self.onmessage = ({ data }: MessageEvent<Job>) => {
  if (data.kind === 'roomed') { const { l, r } = roomed(data.data, data.right, data.share, data.loop); (self as unknown as Worker).postMessage({ key: data.key, l, r, layers: [] } satisfies Made, r ? [l.buffer, r.buffer] : [l.buffer]); return; }
  const { tape, layers } = data.kind === 'sound' ? render(data.id, data.take, data.tweak) : { tape: data.kind === 'note' ? play(data.voice, data.note) : data.kind === 'shape' ? shaped(data.data, data.tweak, data.loop) : room(2.6, 5, 4200), layers: [] };
  let { l, r }: { l: Float32Array; r: Float32Array | null } = tape;
  if (data.kind === 'note') {
    // (a song holds a hundred of these: no more of each than it needs)
    const n = data.secs ? Math.min(tape.n, Math.ceil(data.secs * SR)) : tape.n;
    if (n < tape.n) { l = l.slice(0, n); r = r!.slice(0, n); }
  }
  // a loop is kept as one side of itself, as loud as the two together (it's played twice over to be wide again: see engine.ts)
  if (data.kind === 'sound' && SOUNDS[data.id].loop) {
    const was = tape.rms, one = l.map((v, i) => (v + r![i]) / 2); let s = 0; for (const v of one) s += v * v;
    const k = was / (Math.sqrt(s / one.length) || 1); l = one.map((v) => v * k); r = null;
  } else if (l.every((v, i) => v === r![i])) r = null;
  (self as unknown as Worker).postMessage({ key: data.key, l, r, layers } satisfies Made, r ? [l.buffer, r.buffer] : [l.buffer]);
};
function shaped(x: Float32Array, tweak: Partial<Tweak>, loop: boolean) { const t = new Tape(x.length / SR, loop); t.l.set(x.subarray(0, t.n)); t.r.set(t.l); return tweaked(t, tweak, loop); }

/**
 * A sound with its share of the room in it: what the page's ConvolverNode would make of it (the room unnormalised,
 * each side of it on the sound's own side), worked out here so the page makes nothing for it but the result. (Made
 * there, in a context of its own each, it left a few hundred MB of the audio thread's memory behind it till the page
 * next collected its garbage.) A loop comes back the length it goes round, the room's ringing wrapped onto its start
 * as it is going round and round, in one side as loud as the two (it's played on both); anything else keeps its
 * ringing on after it, in both.
 */
let theRoom: { l: Float32Array; r: Float32Array } | null = null;
function roomed(x: Float32Array, right: Float32Array | null, share: number, loop: boolean): { l: Float32Array; r: Float32Array | null } {
  const ir = theRoom ??= room(2.6, 5, 4200), n = x.length, m = ir.l.length;
  if (loop) {
    const h = new Float32Array(m); for (let i = 0; i < m; i++) h[i] = (ir.l[i] + ir.r[i]) * share * Math.SQRT1_2;
    const y = convolve(x, h), out = new Float32Array(n);
    for (let i = 0; i < y.length; i++) out[i % n] += y[i];
    for (let i = 0; i < n; i++) out[i] += x[i];
    return { l: out, r: null };
  }
  const side = (d: Float32Array, h: Float32Array) => {
    const y = convolve(d, h), out = new Float32Array(n + m);
    for (let i = 0; i < y.length; i++) out[i] = y[i] * share;
    for (let i = 0; i < n; i++) out[i] += d[i];
    return out;
  };
  return { l: side(x, ir.l), r: side(right ?? x, ir.r) };
}
/** x ⊛ h, all of it (x.length + h.length - 1), added up block by block through the FFT. */
function convolve(x: Float32Array, h: Float32Array): Float64Array {
  const m = h.length, N = 1 << Math.max(15, Math.ceil(Math.log2(2 * m))), L = N - m + 1, y = new Float64Array(x.length + m - 1);
  const hr = new Float64Array(N), hi = new Float64Array(N); hr.set(h); fft(hr, hi, false);
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let s = 0; s < x.length; s += L) {
    re.fill(0); im.fill(0);
    const e = Math.min(x.length, s + L); for (let i = s; i < e; i++) re[i - s] = x[i];
    fft(re, im, false);
    for (let k = 0; k < N; k++) { const a = re[k], b = im[k]; re[k] = a * hr[k] - b * hi[k]; im[k] = a * hi[k] + b * hr[k]; }
    fft(re, im, true);
    const top = Math.min(N, y.length - s); for (let i = 0; i < top; i++) y[s + i] += re[i];
  }
  return y;
}
/** In place, radix 2; the inverse scaled by 1/N. */
function fft(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (inverse ? 2 : -2) * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const p = i + k, q = p + half, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

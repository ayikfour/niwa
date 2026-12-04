/**
 * The building blocks of every sound: plain arithmetic on sample arrays, no Web Audio. Sounds are rendered to buffers
 * once and played from them, so they come out the same in a page, in a worker and in Node (scripts/audit-sound.ts).
 */
export const SR = 44100;
export type Rng = () => number;

/** A small seeded generator (the same seed always makes the same sound). */
export function seeded(seed: number): Rng {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const db = (v: number) => 10 ** (v / 20);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** MIDI note number to Hz (69 = A4 = 440). */
export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);
export const between = (r: Rng, a: number, b: number) => a + (b - a) * r();
/** A value between a and b, evenly spread in ratio (for pitches). */
export const pitchBetween = (r: Rng, a: number, b: number) => a * (b / a) ** r();

/**
 * What a sound is made of. Every sound is mixed from these few layers, so one set of knobs can shape any of them
 * (see tuning.ts): `body` things struck, `grain` sand, leaves and ticks, `drop` bubbles, `air` noise, `voice` tones.
 */
export type Layer = 'body' | 'grain' | 'drop' | 'air' | 'voice';
export const LAYERS: readonly Layer[] = ['body', 'grain', 'drop', 'air', 'voice'];
/** Multipliers while a sound is rendered: pitch, how long things ring, how many grains and drops, each layer's gain. */
export type Knobs = Record<Layer | 'pitch' | 'ring' | 'density', number>;
const PLAIN: Knobs = { pitch: 1, ring: 1, density: 1, body: 1, grain: 1, drop: 1, air: 1, voice: 1 };
let K: Knobs = PLAIN, used = new Set<Layer>(), thin: Rng = Math.random;
const layerOf = new WeakMap<Float32Array, Layer>();
/** Render with the knobs turned; also tells which layers the sound uses. */
export function withKnobs<T>(k: Partial<Knobs>, f: () => T): { out: T; layers: Set<Layer> } {
  K = { ...PLAIN, ...k }; used = new Set(); thin = seeded(99);
  try { return { out: f(), layers: used }; } finally { K = PLAIN; }
}
/** Put a sound on its layer, at that layer's gain. */
function on(layer: Layer, x: Float32Array) {
  used.add(layer); layerOf.set(x, layer);
  const g = K[layer]; if (g !== 1) for (let i = 0; i < x.length; i++) x[i] *= g;
  return x;
}

/**
 * Stereo sound being built. A `ring` is a loop: anything written past its end comes round to its start, so it has no
 * seam to hear.
 */
export class Tape {
  readonly l: Float32Array; readonly r: Float32Array; readonly n: number;
  constructor(readonly seconds: number, readonly ring = false) {
    this.n = Math.round(seconds * SR);
    this.l = new Float32Array(this.n); this.r = new Float32Array(this.n);
  }
  /** Mix a mono sound in at `at` seconds, panned -1 (left) to 1 (right), at constant power. */
  add(src: Float32Array, at: number, gain = 1, pan = 0): this {
    if (K.density !== 1) {
      const l = layerOf.get(src);
      if (l === 'grain' || l === 'drop') {
        if (thin() > K.density) return this;
        // (more of them: the same one again a little later, or anywhere in a loop)
        if (thin() < K.density - 1) this.lay1(src, at + (this.ring ? thin() * this.seconds : 0.01 + 0.06 * thin()), gain * 0.9, clamp(pan + thin() - 0.5, -1, 1));
      }
    }
    return this.lay1(src, at, gain, pan);
  }
  private lay1(src: Float32Array, at: number, gain: number, pan: number) {
    const a = (clamp(pan, -1, 1) + 1) * Math.PI / 4, gl = Math.cos(a) * gain * Math.SQRT2, gr = Math.sin(a) * gain * Math.SQRT2;
    let i = Math.round(at * SR);
    if (this.ring) i = ((i % this.n) + this.n) % this.n;
    for (let k = 0; k < src.length; k++, i++) {
      if (i >= this.n) { if (!this.ring) return this; i -= this.n; }
      if (i < 0) continue;
      this.l[i] += src[k] * gl; this.r[i] += src[k] * gr;
    }
    return this;
  }
  /** Mix a stereo sound in. */
  lay(src: Tape, at = 0, gain = 1) {
    let i = Math.round(at * SR);
    if (this.ring) i = ((i % this.n) + this.n) % this.n;
    for (let k = 0; k < src.n; k++, i++) {
      if (i >= this.n) { if (!this.ring) return this; i -= this.n; }
      if (i < 0) continue;
      this.l[i] += src.l[k] * gain; this.r[i] += src.r[k] * gain;
    }
    return this;
  }
  each(f: (v: number, i: number) => number) {
    for (const c of [this.l, this.r]) for (let i = 0; i < this.n; i++) c[i] = f(c[i], i);
    return this;
  }
  filter(kind: FilterKind, f: number, q = 0.707) {
    for (const c of [this.l, this.r]) biquad(c, kind, f, q, this.ring);
    return this;
  }
  get peak() { let p = 0; for (const c of [this.l, this.r]) for (let i = 0; i < this.n; i++) p = Math.max(p, Math.abs(c[i])); return p; }
  get rms() { let s = 0; for (const c of [this.l, this.r]) for (let i = 0; i < this.n; i++) s += c[i] * c[i]; return Math.sqrt(s / (2 * this.n)); }
  /** Set the loudest sample to `v` dB. */
  peakAt(v: number) { const k = db(v) / (this.peak || 1); return this.each((x) => x * k); }
  /** Set the overall level (RMS) to `v` dB, but never let a peak past `top` dB. */
  levelAt(v: number, top = -3) { const k = Math.min(db(v) / (this.rms || 1), db(top) / (this.peak || 1)); return this.each((x) => x * k); }
  /** A short fade at each end, so a one-shot never clicks on or off. */
  trim(inS = 0.0015, outS = 0.02) {
    const a = Math.round(inS * SR), b = Math.round(outS * SR), n = this.n;
    return this.each((v, i) => v * Math.min(1, i / a, (n - 1 - i) / b));
  }
}

export const mono = (seconds: number) => new Float32Array(Math.max(1, Math.round(seconds * SR)));

export type FilterKind = 'low' | 'high' | 'band';
/** Filter in place (RBJ biquad). A `ring` is run round twice, so the filter is already moving when the loop begins. */
export function biquad(x: Float32Array, kind: FilterKind, f: number, q = 0.707, ring = false) {
  const w = 2 * Math.PI * clamp(f, 10, SR * 0.45) / SR, c = Math.cos(w), al = Math.sin(w) / (2 * q), a0 = 1 + al;
  const [b0, b1, b2] = kind === 'low' ? [(1 - c) / 2, 1 - c, (1 - c) / 2] : kind === 'high' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [al, 0, -al];
  const A1 = -2 * c / a0, A2 = (1 - al) / a0, B0 = b0 / a0, B1 = b1 / a0, B2 = b2 / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  if (ring) for (let i = Math.max(0, x.length - SR); i < x.length; i++) {
    const v = x[i], y = B0 * v + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y;
  }
  for (let i = 0; i < x.length; i++) {
    const v = x[i], y = B0 * v + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

/** White noise, on no layer. */
export function noise(seconds: number, r: Rng) { const x = mono(seconds); for (let i = 0; i < x.length; i++) x[i] = r() * 2 - 1; return x; }
/** Noise through a band at `f`. */
export const band = (seconds: number, r: Rng, f: number, q = 0.8) => on('air', biquad(noise(seconds, r), 'band', f * K.pitch, q));
/** A steep band (a ring-friendly one, filtered twice). */
export const tightBand = (seconds: number, r: Rng, f: number, q: number, q2: number) => biquad(band(seconds, r, f, q), 'band', f * K.pitch, q2, true);

/** A band of noise whose centre and loudness move: `f(u)` and `g(u)` over the sound, u 0..1 (a swept state-variable filter). */
export function sweep(seconds: number, r: Rng, f: (u: number) => number, g: (u: number) => number, q = 1.2) {
  const x = mono(seconds); let lo = 0, bp = 0;
  for (let i = 0; i < x.length; i++) {
    const u = i / x.length, k = 2 * Math.sin(Math.PI * Math.min(f(u) * K.pitch, SR / 7) / SR);
    lo += k * bp; const hi = (r() * 2 - 1) - lo - bp / q; bp += k * hi;
    x[i] = bp * g(u);
  }
  return on('air', x);
}

/** Something struck: damped sines, each [Hz, strength, seconds to fall 60 dB]. `soft` rounds off the attack (seconds). */
export function struck(modes: readonly (readonly [number, number, number])[], seconds: number, r: Rng, soft = 0.0006) {
  const x = mono(seconds * Math.max(1, K.ring));
  for (const [f0, g, t0] of modes) {
    const f = f0 * K.pitch, t60 = t0 * K.ring;
    if (f > SR * 0.45) continue;
    const w = 2 * Math.PI * f / SR, d = 10 ** (-3 / (Math.max(0.004, t60) * SR)), p = r() * 0.6, k = 2 * Math.cos(w) * d, d2 = d * d;
    let y1 = Math.sin(p - w) / d, y2 = Math.sin(p - 2 * w) / d2;
    for (let i = 0; i < x.length; i++) { const y = k * y1 - d2 * y2; y2 = y1; y1 = y; x[i] += y * g; }
  }
  const a = Math.max(1, soft * SR);
  for (let i = 0; i < Math.min(x.length, a * 8); i++) x[i] *= 1 - Math.exp(-i / a);
  return on('body', x);
}
/** The same modes nudged apart a little, as no two pieces of wood are the same. */
export const vary = (modes: readonly (readonly [number, number, number])[], r: Rng, by = 0.03) =>
  modes.map(([f, g, t]) => [f * (1 + (r() - 0.5) * 2 * by), g * between(r, 0.8, 1.2), t * between(r, 0.85, 1.15)] as const);

/** A tiny burst of noise round `f`: a grain of sand, a leaf, a drop's tick. */
export function grain(r: Rng, f: number, ms: number, q = 1.5) {
  const n = ms * K.ring / 1000, x = biquad(noise(n * 4, r), 'band', f * K.pitch, q), t = n * SR;
  for (let i = 0; i < x.length; i++) x[i] *= Math.min(1, i / (SR * 0.0004)) * Math.exp(-i / t * 1.6) * Math.min(1, (x.length - i) / 20);
  return on('grain', x);
}

/** A bubble closing under water: a sine that rises as it dies (the sound every drop, trickle and stream is made of). */
export function bubble(f0: number, secs: number, rise = 0.25) {
  const f = f0 * K.pitch, seconds = secs * K.ring, n = seconds * 3, x = mono(n); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR; ph += 2 * Math.PI * f * (1 + rise * t / seconds) / SR;
    x[i] = Math.sin(ph) * Math.exp(-t / seconds * 2.2) * Math.min(1, t / 0.0012) * Math.min(1, (x.length - i) / 60);
  }
  return on('drop', x);
}

/** A tone with its own pitch and loudness over time: `f(t)` Hz and `g(t)`, t in seconds; `parts` are harmonic strengths. */
export function tone(seconds: number, f: (t: number) => number, g: (t: number) => number, parts: readonly number[] = [1]) {
  const x = mono(seconds); let ph = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / SR, hzNow = f(t) * K.pitch; ph += 2 * Math.PI * hzNow / SR;
    let v = 0; for (let k = 0; k < parts.length; k++) if (hzNow * (k + 1) < SR * 0.45) v += Math.sin(ph * (k + 1)) * parts[k];
    x[i] = v * g(t);
  }
  return on('voice', x);
}

/** A slow wandering value 0..1 that comes round smoothly every `seconds` (for loops): a few sines that each fit it whole. */
export function wander(r: Rng, seconds: number, from = 1, to = 6) {
  const ws = Array.from({ length: 4 }, () => [Math.round(between(r, from, to)), r() * 6.283, between(r, 0.5, 1)]);
  const sum = ws.reduce((s, w) => s + w[2], 0);
  return (t: number) => 0.5 + 0.5 * ws.reduce((s, [k, p, g]) => s + Math.sin(t / seconds * k * 6.28318 + p) * g, 0) / sum;
}

/** A loop of noise in a band, each side its own, swelling by `g(t)` (a ring-friendly wander). */
export function bed(t: Tape, r: Rng, kind: FilterKind, f: number, q: number, gain: number, g: (t: number) => number = () => 1, drift = 0) {
  const src: Float32Array[] = [0, 1].map(() => { return on('air', biquad(noise(t.seconds, r).subarray(0, t.n) as Float32Array, kind, f * K.pitch, q, t.ring)); });
  for (const [c, x] of [[t.l, src[0]], [t.r, src[1]]] as const) for (let i = 0; i < t.n; i++) {
    const s = i / SR;
    c[i] += x[i] * gain * g(t.ring ? (s + (c === t.r ? drift : 0)) % t.seconds : s);
  }
  return t;
}

/** A reverberating space's echo (for convolving): a fine early scatter, then a tail that darkens as it goes. */
export function room(seconds: number, seed: number, dark = 5000, pre = 0.012) {
  const t = new Tape(seconds + pre), r = seeded(seed);
  for (const c of [t.l, t.r]) {
    let y = 0;
    for (let i = Math.round(pre * SR); i < t.n; i++) {
      const s = i / SR - pre, k = 1 - Math.exp(-2 * Math.PI * Math.max(350, dark * Math.exp(-s / seconds * 2.6)) / SR);
      y += k * ((r() * 2 - 1) - y);
      c[i] = y * 10 ** (-3 * s / seconds) * Math.min(1, s / 0.004);
    }
    for (let e = 0; e < 9; e++) c[Math.round((pre * 0.4 + r() * 0.05) * SR)] += (r() - 0.5) * 0.9;
  }
  let e = 0; for (const c of [t.l, t.r]) for (const v of c) e += v * v;
  const k = 1 / Math.sqrt(e / 2);
  return t.each((v) => v * k);
}

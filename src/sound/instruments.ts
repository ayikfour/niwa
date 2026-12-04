import { SR, Tape, biquad, hz, mono, noise, seeded, struck, band, clamp, type Rng } from './dsp';

/**
 * The music's instruments. A note is rendered whole and dry, left to ring; how long it's held, its attack and its
 * release are shaped as it plays (see player.ts), so they can be tuned by ear without rendering again.
 */
export type Voice = 'flute' | 'shakuhachi' | 'kokyu' | 'shamisen' | 'koto' | 'piano' | 'strings' | 'bass' | 'roundBass' | 'harp' | 'wood' | 'drum';
export const VOICES: Record<Voice, { label: string; /** Attack and release (seconds) it starts with, and whether a note rings past its length. */ attack: number; release: number; rings: boolean; /** Level (dB) that brings it beside the others. */ gain: number; /** Blown or bowed: a phrase is one breath, rendered whole. */ sung?: boolean; /** It can be shaken and pressed. */ shakes?: boolean }> = {
  koto: { label: 'Koto', attack: 0, release: 1.6, rings: true, gain: 0, shakes: true },
  shamisen: { label: 'Shamisen', attack: 0, release: 0.5, rings: true, gain: 0, shakes: true },
  flute: { label: 'Shinobue (flute)', attack: 0, release: 0.3, rings: false, gain: 0, sung: true },
  shakuhachi: { label: 'Shakuhachi (low flute)', attack: 0, release: 0.35, rings: false, gain: 0, sung: true },
  kokyu: { label: 'Kokyū (bowed)', attack: 0, release: 0.35, rings: false, gain: 0, sung: true },
  piano: { label: 'Felt piano', attack: 0, release: 0.5, rings: false, gain: 0 },
  strings: { label: 'Strings', attack: 0.5, release: 1.1, rings: false, gain: -7 },
  bass: { label: 'Upright bass', attack: 0, release: 0.3, rings: false, gain: 3 },
  roundBass: { label: 'Round bass', attack: 0, release: 0.25, rings: false, gain: 2 },
  harp: { label: 'Harp', attack: 0, release: 1.2, rings: true, gain: 0 },
  wood: { label: 'Woodblock', attack: 0, release: 0.2, rings: true, gain: -6 },
  drum: { label: 'Soft drum', attack: 0, release: 0.4, rings: true, gain: -3 },
};
export interface Note {
  midi: number;
  /** How hard it's played (0..1). */
  v: number;
  /** Semitones the string is pressed up to just after it's plucked (oshide). */
  bend?: number;
  /** Shaken after it sounds. */
  shake?: boolean;
  /** For what's blown or bowed: the whole phrase (seconds from its start). */
  phrase?: PhraseNote[];
}
export interface PhraseNote { t: number; d: number; midi: number; v: number; shake?: boolean; grace?: number; bend?: number }

export const noteKey = (voice: Voice, n: Note, secs?: number) => ['n', voice, n.midi, n.v, n.bend, n.shake, secs, n.phrase && JSON.stringify(n.phrase)].join();

export function play(voice: Voice, n: Note, seed = 1): Tape {
  const r = seeded(seed * 31 + n.midi * 7 + Math.round(n.v * 9));
  switch (voice) {
    case 'flute': return blown(n, r, SHINOBUE);
    case 'shakuhachi': return blown(n, r, SHAKUHACHI);
    case 'kokyu': return bowed(n, r);
    case 'shamisen': return shamisen(n, r);
    case 'koto': return string(n, r, { ring: 1, bright: 0.55, pick: 0.11, nail: 0.4 });
    case 'harp': return string(n, r, { ring: 1, bright: 0.22, pick: 0.3, nail: 0.03 });
    case 'bass': return bass(n, r, { ring: 2.8, pick: 0.17, soft: 460, stiff: 0.00016, thump: 1, wood: 1 });
    case 'roundBass': return bass(n, r, { ring: 4.2, pick: 0.3, soft: 260, stiff: 0.00006, thump: 0.25, wood: 0 });
    case 'piano': return piano(n, r);
    case 'strings': return ensemble(n, r);
    case 'wood': return wood(n, r);
    case 'drum': return drum(n);
  }
}

/** A plucked string: a burst going round and round a delay as long as the note's wave, a little duller each time. */
function string(n: Note, r: Rng, o: { ring: number; bright: number; pick: number; nail: number }): Tape {
  const f = hz(n.midi), secs = clamp(3.4 * o.ring * (220 / f) ** 0.35, 1.2, 5.5), x = mono(secs), P = SR / f, size = Math.ceil(P * 1.35) + 8, line = new Float32Array(size * 2);
  // the pluck: noise shaped by where along the string it's struck and how hard
  const L = Math.round(P), ex = new Float32Array(L), open = clamp(o.bright * (0.45 + 0.75 * n.v), 0.05, 0.95);
  let lp = 0; for (let i = 0; i < L * 2; i++) { lp += (0.12 + 0.75 * open) * ((r() * 2 - 1) - lp); ex[i % L] = lp; }
  const at = Math.max(1, Math.round(L * o.pick)), pk = ex.map((v, i) => v - ex[(i + L - at) % L] * 0.92);
  let dc = 0; for (const v of pk) dc += v / L;
  let top = 0; for (const v of pk) top = Math.max(top, Math.abs(v - dc));
  // per trip round the loop: how much is lost overall (from the ring time), and how much duller it gets
  const t60 = secs * 1.05, loss = 10 ** (-3 / (t60 * f)), damp = clamp(0.5 - 0.42 * o.bright * (0.6 + 0.4 * n.v), 0.04, 0.5) * clamp((f / 400) ** 0.25, 0.6, 1.1) * (o.bright < 0.3 ? 0.9 : 0.62);
  let w = 0, y1 = 0, ap = 0, apIn = 0;
  const read = (d: number) => { const q = (w - d + line.length * 2) % line.length, i = Math.floor(q), k = q - i; return line[i] * (1 - k) + line[(i + 1) % line.length] * k; };
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    let cents = 0;
    if (n.bend) cents += n.bend * smoothstep(0.14, 0.34, t) * (1 - (n.shake ? 0.25 + 0.25 * Math.cos(t * 31) : 0));
    if (n.shake && !n.bend) cents += 0.16 * smoothstep(0.35, 0.8, t) * Math.sin((t - 0.35) * 2 * Math.PI * 5.1) * Math.exp(-t * 0.5);
    // a hard pluck starts a hair sharp and settles
    cents += 0.11 * n.v * Math.exp(-t * 22);
    // (the loop's filters hold it back by the rest)
    const s = read(P / 2 ** (cents / 12) - 1.128 - damp);
    const y = (s * (1 - damp) + y1 * damp) * loss; y1 = s;
    const z = -0.06 * y + apIn + 0.06 * ap; apIn = y; ap = z; // (a touch of stiffness)
    const inp = i < L ? (pk[i] - dc) / top : 0;
    line[w] = z + inp; w = (w + 1) % line.length;
    x[i] = z + inp;
  }
  // the body: paulownia, warm round 200–500 Hz, a little honk near 900
  const body = x.slice(); biquad(body, 'band', 270, 0.9);
  const honk = x.slice(); biquad(honk, 'band', 820, 1.6);
  biquad(x, 'high', 70); biquad(x, 'low', 2200 + 6500 * o.bright, 0.6);
  for (let i = 0; i < x.length; i++) x[i] = x[i] * 0.75 + body[i] * 0.55 + honk[i] * 0.25;
  // the plectrum's nail against the string
  const nail = band(0.03, r, 2600 + 1400 * n.v, 0.9);
  for (let i = 0; i < nail.length; i++) x[i] += nail[i] * o.nail * n.v * Math.exp(-i / (SR * 0.004)) * 0.6;
  for (let i = 0; i < x.length; i++) x[i] *= Math.min(1, i / 30) * smoothstep(0, 0.35 * secs, secs - i / SR);
  const t = new Tape(secs);
  t.add(x, 0, 1, 0);
  return t.peakAt(-9 + 9 * Math.log2(0.35 + n.v));
}

/**
 * A bass, plucked with the flesh of a finger: the note itself and the octave over it carry it, and what's above (so it's
 * heard on small speakers too) blooms a moment after the pluck and dies away first. Built of partials, not from the
 * koto's string: that one's overtones drown the note this far down.
 */
function bass(n: Note, r: Rng, o: { ring: number; pick: number; soft: number; stiff: number; thump: number; wood: number }): Tape {
  const f = hz(n.midi), secs = clamp(o.ring * (55 / f) ** 0.3 * 1.25, 1.6, 5.5), x = mono(secs), top = o.soft * (0.65 + 0.9 * n.v);
  for (let h = 1; h <= 16 && f * h < 2200; h++) {
    const F = f * h * Math.sqrt((1 + o.stiff * h * h) / (1 + o.stiff));
    // where it's plucked, the soft finger, and the belly: full round 100 Hz, giving out under 45
    const g = Math.abs(Math.sin(Math.PI * h * o.pick)) / h ** 0.65 / (1 + (F / top) ** 2) * (1 + 0.5 * o.wood * Math.exp(-(((F - 105) / 45) ** 2)) + 0.35 * o.wood * Math.exp(-(((F - 215) / 60) ** 2))) / (1 + (40 / F) ** 4);
    const t60 = secs * 0.95 / (1 + 0.32 * (h - 1)), slow = 6.9 / t60, fast = slow * 2.6, bloom = h < 3 ? 0.007 : 0.012 + 0.006 * Math.min(h, 8) * o.wood, p = h === 1 ? 0 : r() * 0.9;
    let ph = p;
    for (let i = 0, end = Math.min(x.length, t60 * 1.3 * SR); i < end; i++) {
      const t = i / SR;
      // (a plucked string starts a little sharp and settles)
      ph += 6.28318 * F * (1 + 0.006 * n.v * Math.exp(-t * 16)) / SR;
      x[i] += Math.sin(ph) * g * (1 - Math.exp(-t / bloom)) * (0.6 * Math.exp(-t * slow) + 0.4 * Math.exp(-t * fast));
    }
  }
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  // leaning into the string thickens it a little
  const lean = 0.5 + 0.7 * n.v; for (let i = 0; i < x.length; i++) x[i] = Math.tanh(x[i] / peak * lean + 0.12) - Math.tanh(0.12);
  // the finger leaving the string, and the belly's knock
  const knock = struck([[92, 1, 0.14], [148, 0.6, 0.1], [236, 0.3, 0.06]], 0.3, r, 0.003), skin = band(0.08, r, 620, 0.7);
  for (let i = 0; i < knock.length; i++) x[i] += knock[i] * 0.11 * o.thump * (0.5 + n.v);
  for (let i = 0; i < skin.length; i++) x[i] += skin[i] * 0.16 * o.thump * n.v * Math.min(1, i / 90) * Math.exp(-i / (SR * 0.009));
  biquad(x, 'high', 30); biquad(x, 'low', 1900, 0.6);
  for (let i = 0; i < x.length; i++) x[i] *= Math.min(1, i / 60) * smoothstep(0, 0.35 * secs, secs - i / SR);
  const t = new Tape(secs);
  t.add(x, 0, 1, 0);
  return t.peakAt(-9 + 9 * Math.log2(0.35 + n.v));
}

/** A felt-muted upright: soft hammers, few upper partials, two strings a hair apart, a long warm fall. */
function piano(n: Note, r: Rng): Tape {
  const f = hz(n.midi), secs = clamp(5.5 * (262 / f) ** 0.4, 2.2, 7), B = 0.00035 * (f / 262) ** 1.2, soft = 1.35 - 0.6 * n.v, t = new Tape(secs);
  for (const [k, cents, pan] of [[0, -0.6, -0.18], [1, 0.7, 0.18]]) {
    const modes: [number, number, number][] = [];
    for (let h = 1; h <= 14; h++) {
      const g = Math.exp(-(h - 1) * 0.42 * soft * (f / 300) ** 0.25) * (h === 1 ? 1 : 0.85) * (1 - 0.5 * Math.abs(Math.sin(Math.PI * h / 8)) ** 8);
      const F = f * h * Math.sqrt(1 + B * h * h) * 2 ** (cents / 1200), t60 = secs * 1.05 / (1 + 0.28 * (h - 1));
      // (it falls fast at first, then sings on)
      modes.push([F, g * 0.62, t60 * 0.42], [F * 1.0002, g * 0.38, t60]);
    }
    void k; t.add(struck(modes, secs, r, 0.003), 0, 1, pan);
  }
  // felt on the string, and the key's bed
  const felt = band(0.09, r, 480 + 260 * n.v, 0.7); for (let i = 0; i < felt.length; i++) felt[i] *= Math.exp(-i / (SR * 0.012));
  t.add(felt, 0, 0.5 * t.peak * (0.4 + n.v) * 0.25);
  t.filter('low', 1500 + 3600 * n.v, 0.5).trim(0.002, 0.5);
  return t.peakAt(-9 + 8 * Math.log2(0.35 + n.v));
}

/** A small string section: several bowed strings, each wavering on its own, rounded off. Held as long as it's asked for. */
function ensemble(n: Note, r: Rng): Tape {
  const f = hz(n.midi), secs = 9, t = new Tape(secs), T = 2048, cycle = new Float32Array(T);
  // one bowed cycle: a saw's partials, falling away early, with a body's bump
  for (let h = 1; h <= 18; h++) { if (f * h > 7000) break; const F = f * h, g = (1 / h) * (1 / (1 + (F / 1700) ** 2)) * (1 + 0.5 * Math.exp(-(((F - 480) / 260) ** 2))); for (let i = 0; i < T; i++) cycle[i] += Math.sin(i / T * 6.28318 * h) * g; }
  for (let v = 0; v < 6; v++) {
    const x = mono(secs), cents = (v - 2.5) * 3.2 + (r() - 0.5) * 2, rate = 4.4 + r() * 1.2, deep = 5 + r() * 5, p = r() * 6.28, late = 0.5 + r() * 0.5, sway = 0.15 + r() * 0.3, sp = r() * 6.28;
    let ph = r();
    for (let i = 0; i < x.length; i++) {
      const s = i / SR; ph += f * 2 ** ((cents + deep * smoothstep(late, late + 1, s) * Math.sin(s * 6.28318 * rate + p)) / 1200) / SR; ph -= Math.floor(ph);
      const q = ph * T, a = Math.floor(q), k = q - a;
      x[i] = (cycle[a] * (1 - k) + cycle[(a + 1) % T] * k) * (0.9 + 0.1 * Math.sin(s * 6.28318 * sway + sp));
    }
    t.add(x, 0, 1, (v - 2.5) / 3);
  }
  const air = noise(secs, r); biquad(air, 'band', 3200, 0.6); t.add(air, 0, 0.05 * t.peak);
  t.filter('high', 110, 0.6).trim(0.01, 0.3);
  return t.peakAt(-11 + 7 * Math.log2(0.35 + n.v));
}

function wood(n: Note, r: Rng): Tape {
  const t = new Tape(0.5), f = hz(n.midi);
  t.add(struck([[f, 1, 0.16], [f * 2.57, 0.3, 0.08], [f * 4.3, 0.08, 0.04]], 0.45, r, 0.0015), 0);
  return t.filter('low', 3200).trim(0.001, 0.05).peakAt(-12 + 9 * Math.log2(0.35 + n.v));
}
function drum(n: Note): Tape {
  const t = new Tape(0.9), x = mono(0.9), f = hz(n.midi); let ph = 0;
  for (let i = 0; i < x.length; i++) { const s = i / SR; ph += 6.28318 * f * (1 + 0.35 * Math.exp(-s * 30)) / SR; x[i] = (Math.sin(ph) + 0.55 * Math.sin(ph * 1.59) * Math.exp(-s * 8) + 0.3 * Math.sin(ph * 2.14) * Math.exp(-s * 12)) * Math.exp(-s * 6.5) * Math.min(1, s / 0.006); }
  t.add(x, 0);
  return t.trim(0.001, 0.1).peakAt(-10 + 9 * Math.log2(0.35 + n.v));
}

const smoothstep = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ---------- what's blown and bowed: a phrase in one breath ----------
interface Breath { /** Seconds to speak, to slide between notes, and to let go. */ speak: number; slide: number; fall: number; /** Cents it starts under, how far it wavers (cents) and how fast (Hz), and how much its loudness wavers with it. */ scoop: number; waver: number; rate: number; pulse: number }
/** The line a phrase draws: its pitch (Hz) and how strongly it's sounded (0..1), sample by sample. */
function lineOf(n: Note, r: Rng, b: Breath) {
  const ps: PhraseNote[] = n.phrase ?? [{ t: 0, d: 1.6, midi: n.midi, v: n.v }], end = ps[ps.length - 1].t + ps[ps.length - 1].d, secs = end + b.fall + 0.25, N = Math.round(secs * SR), f = new Float32Array(N), a = new Float32Array(N);
  const p1 = r() * 6.28, p2 = r() * 6.28, rate = b.rate * (0.94 + 0.12 * r());
  let k = 0, ph = r() * 6.28, lv = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    while (k + 1 < ps.length && t >= ps[k + 1].t) k++;
    const q = ps[k], was = ps[k - 1], s = t - q.t, left = end - t;
    // from the last note to this one, through a little note on the way when there is one
    let m = q.midi;
    if (q.grace && s < 0.085) m += q.grace * (1 - smoothstep(0.055, 0.085, s));
    if (was) { const to = q.grace ? q.midi + q.grace : q.midi; if (s < b.slide) m = was.midi + (to - was.midi) * smoothstep(0, b.slide, s); }
    let cents = 0;
    if (!was) cents -= b.scoop * Math.exp(-s / 0.07);
    if (q.bend) cents -= 100 * q.bend * (1 - smoothstep(0.05, 0.3, s));
    // it begins still, and starts to waver as it's held
    const held = smoothstep(0.28, 0.85, s) * smoothstep(0.45, 0.9, q.d), deep = held * (q.shake ? 1.5 : 1);
    ph += 2 * Math.PI * rate * (1 + 0.12 * Math.sin(t * 0.9 + p1)) / SR;
    cents += b.waver * deep * Math.sin(ph) + 2.5 * Math.sin(t * 2.3 + p1) + 1.8 * Math.sin(t * 5.7 + p2);
    if (left < 0.12) cents -= 14 * smoothstep(0.12, -0.2, left);
    f[i] = hz(m) * 2 ** (cents / 1200);
    // each note swells a little and eases; tongued again if it's the same one, else hardly parted
    const shape = 0.82 + 0.18 * smoothstep(0, 0.4, s / Math.max(0.2, q.d)) - 0.22 * smoothstep(0.55, 1, s / Math.max(0.2, q.d)) * smoothstep(0.5, 1.4, q.d);
    const again = was && was.midi === q.midi && !q.grace, part = was ? 1 - (again ? 0.75 : 0.28) * Math.exp(-(((s - 0.012) / 0.028) ** 2)) : 1;
    const want = (0.3 + 0.9 * q.v) * shape * (1 - 0.25 * deep * b.pulse * (0.5 + 0.5 * Math.sin(ph + 0.6))) * (1 + 0.04 * Math.sin(t * 3.1 + p2));
    lv += (want - lv) * Math.min(1, 1 / (0.03 * SR));
    a[i] = lv * part * smoothstep(0, b.speak, t) * smoothstep(-b.fall, 0.02, left);
  }
  return { f, a, N, starts: ps.map((q, i) => ({ t: q.t, first: i === 0, again: i > 0 && ps[i - 1].midi === q.midi })), top: Math.max(...ps.map((q) => q.v)) };
}
/** Pink-ish breath through a filter that follows the pitch (`h` times it). */
function breathAt(f: Float32Array, r: Rng, h: number, q: number) {
  const x = new Float32Array(f.length); let lo = 0, bp = 0;
  for (let i = 0; i < x.length; i++) { const k = 2 * Math.sin(Math.PI * Math.min(f[i] * h, SR / 7) / SR); lo += k * bp; const hi = (r() * 2 - 1) - lo - bp / q; bp += k * hi; x[i] = bp / Math.sqrt(q); }
  return x;
}
interface Pipe extends Breath { /** Each harmonic, dB under the first, played softly; and how many dB more when blown hard. */ parts: number[]; push: number[]; /** How much breath is heard, steadily and as each note begins; how bright. */ air: number; chiff: number; top: number }
/** (Harmonics and waver after low flutes as they're heard in recordings: nearly a pure tone when soft.) */
const SHINOBUE: Pipe = { speak: 0.055, slide: 0.04, fall: 0.2, scoop: 28, waver: 13, rate: 4.9, pulse: 0.6, parts: [0, -15, -23, -33, -38, -46], push: [0, 6, 8, 9, 9, 8], air: 0.05, chiff: 0.16, top: 6500 };
const SHAKUHACHI: Pipe = { speak: 0.13, slide: 0.075, fall: 0.32, scoop: 55, waver: 19, rate: 4.3, pulse: 0.9, parts: [0, -22, -27, -38, -42, -50], push: [0, 10, 9, 10, 8, 8], air: 0.11, chiff: 0.2, top: 4800 };
function blown(n: Note, r: Rng, o: Pipe): Tape {
  const { f, a, N, starts, top } = lineOf(n, r, o), x = new Float32Array(N), p = o.parts.map(() => r() * 6.28), g0 = o.parts.map((d) => 10 ** (d / 20)), g1 = o.parts.map((d, h) => 10 ** ((d + o.push[h]) / 20));
  for (let i = 0; i < N; i++) {
    const v = a[i], hard = Math.min(1, v * v); let y = 0;
    for (let h = 0; h < p.length; h++) { const F = f[i] * (h + 1); if (F > 9000) break; p[h] += 6.283185 * F / SR; if (p[h] > 1e4) p[h] -= 6.283185 * Math.floor(p[h] / 6.283185); y += Math.sin(p[h]) * (g0[h] + (g1[h] - g0[h]) * hard); }
    x[i] = y * v;
  }
  // the breath: round the note and its octave, and over the top as each note speaks
  const b1 = breathAt(f, r, 1, 5), b2 = breathAt(f, r, 2.02, 4), wide = noise(N / SR, r); biquad(wide, 'band', 2600, 0.5);
  const spit = new Float32Array(N);
  for (const s of starts) { if (!s.first && !s.again) continue; const at = Math.round(s.t * SR); for (let i = 0; i < 0.16 * SR && at + i < N; i++) { const t = i / SR; spit[at + i] += (s.first ? 1 : 0.6) * smoothstep(0, 0.018, t) * Math.exp(-t / 0.045); } }
  for (let i = 0; i < N; i++) { const s = Math.sqrt(a[i]); x[i] += (b1[i] * 0.55 + b2[i] * 0.35) * o.air * s + wide[i] * (o.air * 0.22 * s + o.chiff * spit[i] * (0.4 + 0.6 * top)); }
  biquad(x, 'high', 120); biquad(x, 'low', o.top, 0.6);
  const t = new Tape(N / SR); t.add(x, 0, 1, 0);
  return t.trim(0.004, 0.05).peakAt(-11 + 8 * Math.log2(0.35 + top));
}
/** A bowed lute: a thin reedy tone rounded by its skin-covered belly. */
function bowed(n: Note, r: Rng): Tape {
  const { f, a, N, top } = lineOf(n, r, { speak: 0.11, slide: 0.085, fall: 0.25, scoop: 22, waver: 17, rate: 5.2, pulse: 0.25 }), x = new Float32Array(N), H = 16, g = Array.from({ length: H }, (_, h) => 1 / (h + 1) ** 1.15 * (h % 2 ? 0.85 : 1)), c = new Float32Array(N);
  let ph = r();
  for (let i = 0; i < N; i++) {
    ph += f[i] / SR; ph -= Math.floor(ph);
    const w = 6.283185 * ph, two = 2 * Math.cos(w); let s0 = 0, s1 = Math.sin(w), y = 0;
    for (let h = 0; h < H; h++) { const F = f[i] * (h + 1); if (F > 7500) break; y += s1 * g[h] / (1 + (F / (1500 + 1500 * a[i])) ** 2); const s2 = two * s1 - s0; s0 = s1; s1 = s2; }
    x[i] = y * a[i];
  }
  const b1 = x.slice(), b2 = x.slice(), b3 = x.slice(); biquad(b1, 'band', 430, 1.1); biquad(b2, 'band', 980, 1.8); biquad(b3, 'band', 2300, 1.4);
  const rosin = noise(N / SR, r); biquad(rosin, 'band', 3000, 0.7);
  for (let i = 0; i < N; i++) c[i] = x[i] * 0.45 + b1[i] * 0.7 + b2[i] * 0.45 + b3[i] * 0.2 + rosin[i] * 0.012 * a[i];
  biquad(c, 'high', 150); biquad(c, 'low', 4600, 0.6);
  const t = new Tape(N / SR); t.add(c, 0, 1, 0);
  return t.trim(0.004, 0.05).peakAt(-12 + 8 * Math.log2(0.35 + top));
}
/** A shamisen: gut strings struck by a broad plectrum that slaps the skin under them. Short, dry, woody. */
function shamisen(n: Note, r: Rng): Tape {
  const s = string(n, r, { ring: 0.42, bright: 0.5, pick: 0.09, nail: 0.5 }), f = hz(n.midi), skin = struck([[205, 1, 0.09], [348, 0.7, 0.07], [620, 0.45, 0.05], [1130, 0.2, 0.03]], 0.25, r, 0.0012), p = s.peak;
  s.add(skin, 0, p * (0.16 + 0.3 * n.v), 0);
  // the buzz of the string against the neck, as it dies
  const buzz = s.l.slice(); for (let i = 0; i < buzz.length; i++) buzz[i] = Math.tanh(buzz[i] / p * 2.6) * p * 0.5; biquad(buzz, 'band', Math.min(3200, f * 5), 0.8);
  s.add(buzz, 0, 0.16, 0);
  return s.filter('low', 5200, 0.6).peakAt(-10 + 9 * Math.log2(0.35 + n.v));
}

import { Tape, clamp, db } from './dsp';
import { MIX } from './mix';
import type { SoundEngine } from './engine';
import { VOICES, noteKey, play, type Note, type Voice } from './instruments';
import { SWEEP, loose, type Song, type SongNote, type Track } from './songs';
import type { SongTweak, TrackTweak } from './tuning';

/** A track as it'll be played: as written, with what's been tuned. */
export function settings(song: Song, track: Track, tune: SongTweak = {}) {
  const k: TrackTweak = tune.tracks?.[track.id] ?? {}, voice: Voice = k.voice ?? track.voice, V = VOICES[voice], solo = Object.values(tune.tracks ?? {}).some((t) => t.solo);
  return { voice, gain: k.gain ?? track.gain, trim: V.gain, pan: k.pan ?? track.pan, room: k.room ?? track.room, velocity: k.velocity ?? 1, attack: k.attack ?? V.attack, release: k.release ?? V.release, octave: k.octave ?? 0, bright: k.bright ?? 20000, lowCut: k.lowCut ?? 20, loose: k.loose ?? 0.012, rings: V.rings, silent: !!k.mute || (solo && !k.solo) };
}
export type Settings = ReturnType<typeof settings>;
const pitch = (n: SongNote, s: Settings, key: number) => n.midi + s.octave * 12 + (s.voice === 'wood' || s.voice === 'drum' ? 0 : key);
const soft = (n: SongNote, s: Settings) => clamp(Math.round(n.v * s.velocity * 8) / 8, 0.125, 1);

/** Something to play: a note, or (for what's sung or blown in one breath) a whole phrase. `held` and `rel` in seconds. */
export interface Ev { at: number; voice: Voice; note: Note; held: number; rel: number; seed: number; key: string }
/** A track's notes as they'll be played. Those that ring on their own are asked of their instrument one by one (few enough different ones that they're worth keeping). */
export function events(song: Song, track: Track, tune: SongTweak, s = settings(song, track, tune)): Ev[] {
  const spb = 60 / (tune.tempo ?? song.tempo), key = tune.key ?? 0, rel = Math.max(0.03, s.release), V = VOICES[s.voice];
  if (s.silent) return [];
  if (V.sung) {
    const out: Ev[] = []; let run: SongNote[] = [];
    const flush = () => {
      if (!run.length) return;
      const t0 = run[0].at, ms = (b: number) => Math.round(b * spb * 1000) / 1000, last = run[run.length - 1];
      const note: Note = { midi: pitch(run[0], s, key), v: soft(run[0], s), phrase: run.map((n, i) => ({ t: ms(n.at - t0), d: ms(Math.max(0.05, Math.min(n.len, (run[i + 1]?.at ?? Infinity) - n.at))), midi: pitch(n, s, key), v: clamp(Math.round(n.v * s.velocity * 20) / 20, 0.1, 1), ...(n.shake ? { shake: true } : {}), ...(n.grace ? { grace: n.grace } : {}), ...(n.bend ? { bend: n.bend } : {}) })) };
      out.push({ at: t0, voice: s.voice, note, held: ms(last.at + last.len - t0) + 0.15, rel: Math.max(rel, 0.25), seed: out.length * 13 + note.midi, key: noteKey(s.voice, note) });
      run = [];
    };
    for (const n of track.notes) {
      const p = run[run.length - 1];
      if (p && !(n.at > p.at + 0.04 && n.at <= p.at + p.len + 0.06 && n.at + n.len - run[0].at <= 20)) flush();
      run.push(n);
    }
    flush();
    return out;
  }
  return track.notes.map((n, i) => {
    const note: Note = { midi: pitch(n, s, key), v: soft(n, s), shake: V.shakes ? n.shake : undefined, bend: V.shakes ? n.bend : undefined };
    return { at: n.at, voice: s.voice, note, held: s.rings ? Math.max(n.len * spb, 0.6) + (s.voice === 'koto' ? 0.5 : 0) : Math.max(0.08, n.len * spb), rel, seed: i * 13 + n.midi, key: noteKey(s.voice, note) };
  });
}
/** Every different note a song needs, in the order it first comes, and how much of each (seconds; all of a phrase). */
export interface Need { voice: Voice; note: Note; key: string; at: number; secs?: number }
export function needs(song: Song, tune: SongTweak): Need[] {
  const out = new Map<string, Need>(), spb = 60 / (tune.tempo ?? song.tempo);
  for (const t of song.tracks) for (const e of events(song, t, tune)) {
    const secs = e.note.phrase ? undefined : Math.ceil((e.held + e.rel * 1.6) * 10 + 1) / 10, o = out.get(e.key);
    if (!o) out.set(e.key, { voice: e.voice, note: e.note, key: e.key, at: e.at * spb, secs }); else { o.at = Math.min(o.at, e.at * spb); if (secs) o.secs = Math.max(o.secs ?? 0, secs); }
  }
  return [...out.values()].sort((a, b) => a.at - b.at);
}

/** Plays a song through the engine, a couple of seconds ahead of itself; what's tuned meanwhile is heard at once. */
export class Player {
  private tracks = new Map<string, { in: GainNode; lp: BiquadFilterNode; hp: BiquadFilterNode; pan: StereoPannerNode; send: GainNode; meter: AnalyserNode; upto: number; live: Set<{ stop(): void; at: number }> }>();
  /** Everything it plays goes out through here (what's heard, and what goes to the room), to be brought in and let go as one. */
  private out: { dry: GainNode; lp: BiquadFilterNode; wet: GainNode } | null = null; private leaving = 0;
  private evs = new Map<string, { s: Settings; list: Ev[] }>();
  private t0 = 0; private from = 0; private timer = 0; private gone = 0;
  playing = false;
  /** Repeat these bars [from, to) instead of going on. */
  loop: [number, number] | null = null;
  onEnd?: () => void;
  /** `only`: how much of each note has been made, when it won't change (the desk keeps them whole). */
  constructor(private engine: SoundEngine, public song: Song, public tune: SongTweak, private only?: Map<string, number | undefined>) {}

  get tempo() { return this.tune.tempo ?? this.song.tempo; }
  private get spb() { return 60 / this.tempo; }
  /** Where it is, in beats. */
  get beat() { return this.playing ? Math.max(this.from, this.from + (this.engine.ctx.currentTime - this.t0) / this.spb) : this.from; }
  get beats() { return this.song.bars * this.song.meter; }
  /** Seconds until its last bar is over. */
  get left() { return this.playing ? this.t0 + (this.beats - this.from) * this.spb - this.engine.ctx.currentTime : 0; }
  level(id: string) { const m = this.tracks.get(id)?.meter; if (!m) return 0; const b = new Float32Array(512); m.getFloatTimeDomainData(b); let p = 0; for (const v of b) p = Math.max(p, Math.abs(v)); return p; }

  private way() {
    if (!this.out) {
      const x = this.engine.ctx, dry = x.createGain(), lp = x.createBiquadFilter(), wet = x.createGain();
      lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = 20000;
      lp.connect(dry).connect(this.engine.input('music')); wet.connect(this.engine.hall);
      this.out = { dry, lp, wet };
    }
    return this.out;
  }
  /** Along a quarter of a sine, so what goes and what comes together stay as loud as either. */
  private swell(from: number, to: number, at: number, secs: number) {
    const a = Math.asin(from), b = Math.asin(to), curve = Float32Array.from({ length: 64 }, (_, i) => Math.sin(a + (b - a) * i / 63));
    for (const g of [this.way().dry, this.way().wet]) { g.gain.cancelScheduledValues(0); g.gain.setValueAtTime(from, this.engine.ctx.currentTime); g.gain.setValueCurveAtTime(curve, at, secs); }
  }
  /** Play on while it fades into the distance, then stop. */
  leave(secs: number) {
    const t = this.engine.ctx.currentTime, { lp } = this.way();
    if (this.leaving || !this.playing) { if (!this.leaving) this.stop(); return; }
    this.swell(clamp(this.way().dry.gain.value, 0.01, 1), 0, t + 0.02, secs);
    lp.frequency.setValueAtTime(9000, t); lp.frequency.exponentialRampToValueAtTime(700, t + secs);
    this.leaving = window.setTimeout(() => this.stop(0.1), secs * 1000 + 100);
  }
  /** Seconds from now to the first bar (or so many beats) at least `secs` on. */
  onAfter(secs: number, beats = this.song.meter) { const len = beats * this.spb, b = this.beat / beats + secs / len; return secs + (Math.ceil(b - 1e-6) - b) * len; }

  private chain(id: string) {
    let c = this.tracks.get(id);
    if (!c) {
      const x = this.engine.ctx, input = x.createGain(), lp = x.createBiquadFilter(), hp = x.createBiquadFilter(), pan = x.createStereoPanner(), send = x.createGain(), meter = x.createAnalyser();
      input.channelCount = 2; input.channelCountMode = 'explicit'; // (a note the same on both sides is panned as a stereo one)
      lp.type = 'lowpass'; hp.type = 'highpass'; lp.Q.value = hp.Q.value = 0.5; meter.fftSize = 512;
      input.connect(lp).connect(hp).connect(pan).connect(meter).connect(this.way().lp); meter.connect(send).connect(this.way().wet);
      this.tracks.set(id, c = { in: input, lp, hp, pan, send, meter, upto: 0, live: new Set() });
    }
    return c;
  }
  private of(t: Track) { let e = this.evs.get(t.id); if (!e) { const s = settings(this.song, t, this.tune); this.evs.set(t.id, e = { s, list: events(this.song, t, this.tune, s) }); } return e; }
  /** Take up what's been tuned (levels at once; instruments and timing from the next notes on). */
  refresh() {
    this.evs.clear();
    for (const t of this.song.tracks) {
      const { s } = this.of(t), c = this.chain(t.id), g = this.engine;
      g.glide(c.in.gain, s.silent ? 0 : db(s.gain + s.trim), 0.1); g.glide(c.lp.frequency, s.bright, 0.1); g.glide(c.hp.frequency, s.lowCut, 0.1); g.glide(c.pan.pan, s.pan, 0.1); g.glide(c.send.gain, s.room * g.faderOf('music') * db(MIX.music), 0.1);
    }
  }
  private note(e: Ev) { return this.engine.note(e.voice, e.note, this.only?.get(e.key)); }
  /** Play from a beat, `delay` seconds from now (coming in over the first `swell` seconds). */
  async start(beat = this.from, delay = 0.08, swell = 0) {
    this.stop(0.08);
    const run = ++this.gone, asked = this.engine.ctx.currentTime;
    this.from = clamp(beat, 0, this.beats - 0.01);
    this.refresh();
    await Promise.all(this.song.tracks.flatMap((t) => this.of(t).list.filter((e) => this.ends(e) > this.from && e.at < this.from + 4).map((e) => this.note(e))));
    if (run !== this.gone) return;
    this.t0 = Math.max(this.engine.ctx.currentTime + 0.08, asked + delay); this.playing = true;
    if (swell) this.swell(0.3, 1, this.t0, swell);
    for (const t of this.song.tracks) this.chain(t.id).upto = this.from - 1e-6;
    // (a phrase already under way is picked up where it's got to)
    for (const t of this.song.tracks) for (const e of this.of(t).list) if (e.note.phrase && e.at < this.from - 1e-6 && this.ends(e) > this.from + 0.1) void this.put(this.chain(t.id), e, this.of(t).s, (this.from - e.at) * this.spb);
    this.timer = window.setInterval(() => this.ahead(), 120); this.ahead();
  }
  /** The beat a phrase is over at (a note that rings, where it began: it isn't picked up halfway). */
  private ends(e: Ev) { return e.note.phrase ? e.at + e.held / this.spb : e.at + 1e-6; }
  private ahead() {
    const now = this.engine.ctx.currentTime, end = this.loop ? this.loop[1] * this.song.meter : this.beats;
    const until = Math.min(end, this.from + (now + 1.6 - this.t0) / this.spb);
    for (const t of this.song.tracks) {
      const c = this.chain(t.id), { s, list } = this.of(t);
      if (until <= c.upto) continue;
      for (const e of list) if (e.at >= c.upto && e.at < until) void this.put(c, e, s);
      c.upto = until;
    }
    if (this.beat >= end) {
      if (this.loop) void this.start(this.loop[0] * this.song.meter);
      else if (now > this.t0 + (end - this.from) * this.spb + 4) { this.stop(); this.from = 0; this.onEnd?.(); }
    }
  }
  private async put(c: NonNullable<ReturnType<Player['chain']>>, e: Ev, s: Settings, into = 0) {
    const x = this.engine.ctx, run = this.gone, at = this.t0 + (into ? 0 : (e.at - this.from) * this.spb + loose(e.seed, s.loose)), buf = await this.note(e);
    if (run !== this.gone) return;
    const src = x.createBufferSource(), g = x.createGain(), t = Math.max(x.currentTime, at), held = e.held - into, a = into ? Math.max(0.06, s.attack) : s.attack;
    src.buffer = buf; src.connect(g).connect(c.in);
    g.gain.setValueAtTime(a > 0.002 ? 0 : 1, t); if (a > 0.002) g.gain.linearRampToValueAtTime(1, t + Math.min(a, held));
    g.gain.setTargetAtTime(0, t + held, e.rel / 3);
    src.start(t, into); src.stop(t + held + e.rel * 1.6);
    const l = { at: t, stop: () => { try { src.stop(); } catch { /* over */ } } }; c.live.add(l); src.onended = () => { c.live.delete(l); g.disconnect(); };
  }
  stop(fade = 0.25) {
    if (this.playing) this.from = Math.min(this.beat, this.beats);
    this.playing = false; this.gone++; clearInterval(this.timer); clearTimeout(this.leaving);
    const now = this.engine.ctx.currentTime;
    for (const c of this.tracks.values()) {
      this.engine.glide(c.in.gain, 0, fade); const was = [...c.live]; c.live.clear();
      for (const l of was) if (l.at > now) l.stop(); else setTimeout(() => l.stop(), fade * 1500);
      // (a fresh chain next time, so the old one can fade out undisturbed)
      setTimeout(() => c.meter.disconnect(), fade * 1500 + 2500);
    }
    this.tracks.clear();
  }
  seek(beat: number) { if (this.playing) void this.start(beat); else this.from = clamp(beat, 0, this.beats - 0.01); }
}

/**
 * A song in one dry recording (the season's sweep when it's not given one): for measuring, and for baking; `wet` is
 * what its tracks send to the room instead.
 */
export function mixdown(song?: Song, tune: SongTweak = {}, wet = false): Tape {
  const cache = new Map<string, Tape>(), get = (v: Voice, n: Note) => { const k = noteKey(v, n); let t = cache.get(k); if (!t) cache.set(k, t = play(v, n)); return t; };
  if (!song) { const t = new Tape(5.5); for (const n of SWEEP) t.lay(get('koto', { midi: n.midi, v: Math.round(n.v * 16) / 16 }), n.at); return t; }
  const spb = 60 / (tune.tempo ?? song.tempo), all = new Tape(song.bars * song.meter * spb + 5);
  for (const t of song.tracks) {
    const s = settings(song, t, tune), shaped = s.bright < 19000 || s.lowCut > 21, out = shaped ? new Tape(all.seconds) : all;
    for (const e of events(song, t, tune, s)) {
      const src = get(e.voice, e.note), k = db(s.gain + s.trim) * (wet ? s.room : 1), at = Math.round(Math.max(0, e.at * spb + loose(e.seed, s.loose)) * 44100), a = s.attack * 44100, h = e.held * 44100, r = e.rel / 3 * 44100, gl = k * Math.cos((s.pan + 1) * Math.PI / 4) * Math.SQRT2, gr = k * Math.sin((s.pan + 1) * Math.PI / 4) * Math.SQRT2;
      const len = Math.min(src.n, Math.round(h + r * 5), out.n - at);
      for (let j = 0; j < len; j++) { const g = (a > 0 ? Math.min(1, j / a) : 1) * (j > h ? Math.exp(-(j - h) / r) : 1); out.l[at + j] += src.l[j] * g * gl; out.r[at + j] += src.r[j] * g * gr; }
    }
    if (shaped) { if (s.bright < 19000) out.filter('low', s.bright, 0.5); if (s.lowCut > 21) out.filter('high', s.lowCut, 0.5); all.lay(out); }
  }
  return all;
}

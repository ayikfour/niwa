import songs from './baked/songs.json';
import type { SoundEngine } from './engine';
import { SONG_LIST } from './list';
import { BAKED } from './mix';

/** A song as it was baked (scripts/bake-songs.ts): the game streams it, so next to none of it is in memory. */
export interface Song { id: string; label: string; tempo: number; /** Semitones it's moved by. */ key: number; bars: number; meter: number; sections: { name: string; bar: number }[] }
export const SONGS: readonly Song[] = SONG_LIST.map(({ id, label }) => ({ id, label, ...(songs as Record<string, Omit<Song, 'id' | 'label'>>)[id] }));
const files = () => import.meta.glob('./baked/*.webm', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/** Where a song's file is. */
export const songFile = (id: string) => files()[`./baked/${id}.webm`];

/** Streams one song through the engine: brought in, sent off into the distance, stopped and taken up again. */
export class Stream {
  private el = new Audio(); private way: { lp: BiquadFilterNode; g: GainNode; src: MediaElementAudioSourceNode } | null = null;
  private engine: SoundEngine | null = null; private timers: number[] = []; private from = 0; private gone = false; private run = 0;
  playing = false; private leaving = false;
  /** Enough of it has come to play it through. */
  ready = false;
  readonly loaded: Promise<void>;
  constructor(readonly song: Song, told?: (k: number) => void) {
    const { el } = this; el.preload = 'auto'; el.src = songFile(song.id);
    this.loaded = new Promise((yes, no) => {
      el.addEventListener('canplaythrough', () => { this.ready = true; yes(); }, { once: true });
      el.addEventListener('error', () => { if (!this.gone) no(new Error(`${song.label} can't be played`)); });
    });
    el.addEventListener('progress', () => { if (el.buffered.length) told?.(Math.min(1, el.buffered.end(0) / 14)); });
    el.addEventListener('ended', () => { if (!this.leaving) this.playing = false; });
    el.load();
  }
  private get spb() { return 60 / this.song.tempo; }
  get beats() { return this.song.bars * this.song.meter; }
  get beat() { return this.playing ? this.el.currentTime / this.spb : this.from; }
  /** Seconds until its last bar is over. */
  get left() { return this.playing ? this.beats * this.spb - this.el.currentTime : 0; }
  /** Seconds from now to the first bar (or so many beats) at least `secs` on. */
  onAfter(secs: number, beats = this.song.meter) { const len = beats * this.spb, b = this.beat / beats + secs / len; return secs + (Math.ceil(b - 1e-6) - b) * len; }

  private chain(e: SoundEngine) {
    if (!this.way) {
      const x = e.ctx, lp = x.createBiquadFilter(), g = x.createGain(), up = x.createGain(), src = x.createMediaElementSource(this.el);
      lp.type = 'lowpass'; lp.Q.value = 0.5; lp.frequency.value = 20000; up.gain.value = 10 ** (-BAKED / 20);
      src.connect(lp).connect(g).connect(up).connect(e.input('music'));
      this.way = { lp, g, src }; this.engine = e; x.addEventListener('statechange', this.asleep);
    }
    return this.way;
  }
  /** The file waits while the sound's asleep. */
  private asleep = () => { if (!this.playing) return; if (this.engine!.ctx.state === 'running') void this.el.play().catch(() => {}); else this.el.pause(); };
  private later(f: () => void, secs: number) { this.timers.push(window.setTimeout(f, secs * 1000)); }
  /** Along a quarter of a sine, so what goes and what comes together stay as loud as either. */
  private swell(from: number, to: number, at: number, secs: number) {
    const p = this.way!.g.gain, a = Math.asin(from), b = Math.asin(to), now = this.engine!.ctx.currentTime;
    p.cancelScheduledValues(0); p.setValueAtTime(from, now);
    p.setValueCurveAtTime(Float32Array.from({ length: 64 }, (_, i) => Math.sin(a + (b - a) * i / 63)), Math.max(at, now + 0.01), secs);
  }
  /** Play on from where it is, `delay` seconds from now (coming in over the first `swell` seconds). */
  async start(e: SoundEngine, delay = 0.08, swell = 0) {
    this.clear(); const run = ++this.run, { lp } = this.chain(e); lp.frequency.cancelScheduledValues(0); lp.frequency.value = 20000;
    this.playing = true; this.leaving = false;
    const at = this.from * this.spb; if (Math.abs(this.el.currentTime - at) > 0.02) this.el.currentTime = at;
    this.swell(swell ? 0.3 : 1, 1, e.ctx.currentTime + delay, Math.max(swell, 0.05));
    // (a file takes a moment to set off)
    await new Promise<void>((go) => this.later(go, Math.max(0, delay - 0.03)));
    if (run !== this.run) return;
    if (e.ctx.state === 'running') try { await this.el.play(); } catch (err) { if (run === this.run) { this.playing = false; throw err; } }
  }
  /** Play on while it fades into the distance, then be gone. */
  leave(secs: number) {
    if (this.leaving) return; if (!this.playing) { this.end(); return; }
    this.leaving = true; const { lp, g } = this.way!, t = this.engine!.ctx.currentTime;
    this.swell(Math.min(1, Math.max(0.01, g.gain.value)), 0, t + 0.02, secs);
    lp.frequency.setValueAtTime(9000, t); lp.frequency.exponentialRampToValueAtTime(700, t + secs);
    this.later(() => this.end(), secs + 0.15);
  }
  /** Stop; it can be taken up again from there. */
  stop(fade = 0.25) {
    if (!this.playing) return;
    this.from = Math.min(this.beat, this.beats - 0.01); this.playing = false; this.clear(); const run = ++this.run;
    const p = this.way!.g.gain, t = this.engine!.ctx.currentTime; p.cancelScheduledValues(0); p.setValueAtTime(p.value, t); p.setTargetAtTime(0, t, fade / 3);
    this.later(() => { if (run === this.run) this.el.pause(); }, fade * 1.5);
  }
  private clear() { for (const t of this.timers.splice(0)) clearTimeout(t); }
  /** Let go of it for good. */
  end(fade = 0) {
    if (this.gone) return;
    if (fade && this.playing) { this.stop(fade); this.later(() => this.end(), fade * 1.5 + 0.05); return; }
    this.clear(); this.gone = true; this.playing = false; this.run++;
    this.el.pause(); this.el.removeAttribute('src'); this.el.load();
    this.way?.src.disconnect(); this.way?.g.disconnect(); this.engine?.ctx.removeEventListener('statechange', this.asleep);
  }
}

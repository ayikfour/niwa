import { SR, clamp, db } from './dsp';
import type { Note, Voice } from './instruments';
import { BUSES, BUS_OF_GROUP, DIP, MIX, trimOf, type Bus } from './mix';
import { Renders, type Rendered } from './renders';
import type { Group } from './touch';
import { SOUNDS, TUNING, type Tweak } from './tuning';

/** Plays the sounds: four faders (music, nature, village, touch), a room to sound in, and a limiter at the end. */
export type { Bus } from './mix';
export { BUSES } from './mix';
export const BUS_OF = BUS_OF_GROUP;
/** What's heard all round rather than from one thing. */
const WIDE = new Set<Group>(['Air and weather', 'Water', 'Creatures']);
/** How much of each fader's sound goes into the room (the music's tracks each send their own). */
const SEND: Record<Bus, number> = { music: 0, nature: 0.05, village: 0.25, touch: 0.1 };

export interface Loop { set(gain: number, pan?: number, dull?: number, glide?: number): void; stop(fade?: number): void; readonly id: string }

export class SoundEngine {
  /** At the sounds' own rate, whatever the speakers' (a convolver won't take any other). */
  readonly ctx: AudioContext;
  private master: GainNode;
  private bus = {} as Record<Bus, { in: GainNode; lp: BiquadFilterNode; dip: GainNode; level: GainNode }>;
  private faders = { ...TUNING.faders };
  /** What each sound's tweak is now (the desk hands in its own while tuning). */
  tweakOf: (id: string) => Partial<Tweak> = (id) => TUNING.sounds[id] ?? {};
  /** The room: whatever's sent here sounds in it. */
  readonly hall: ConvolverNode;
  private takes = new Map<string, number>();
  /** What's going out now (for the meter). */
  readonly meter: AnalyserNode;
  /** A film's sound is set down ahead of time rather than played: the moment (seconds in) that's being set down. */
  at: number | null = null;
  /** Where chance comes from (a film's comes out the same each time). */
  rnd: () => number = Math.random;

  /** `film`: what to set a film's sound down on, in place of the speakers. */
  constructor(private renders = new Renders(), film?: OfflineAudioContext) {
    // (a film's has no need of waking or sleeping, which is all it lacks)
    const ctx = this.ctx = (film as unknown as AudioContext | undefined) ?? new AudioContext({ latencyHint: 'interactive', sampleRate: SR });
    this.master = ctx.createGain(); this.meter = ctx.createAnalyser();
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9; limit.ratio.value = 8; limit.knee.value = 8; limit.attack.value = 0.004; limit.release.value = 0.2;
    this.master.gain.value = 0;
    this.master.connect(limit).connect(this.meter).connect(ctx.destination);
    const hall = this.hall = ctx.createConvolver(); hall.normalize = false;
    void renders.room().then((r) => { hall.buffer = r.buf; }); hall.connect(this.master);
    for (const id of BUSES) {
      const input = ctx.createGain(), lp = ctx.createBiquadFilter(), dip = ctx.createGain(), level = ctx.createGain(), send = ctx.createGain();
      lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.5; send.gain.value = SEND[id];
      input.gain.value = db(MIX[id]); input.connect(lp).connect(dip).connect(level); level.connect(this.master); level.connect(send).connect(hall);
      this.bus[id] = { in: input, lp, dip, level };
    }
  }

  private get now() { return this.at ?? this.ctx.currentTime; }
  /** Browsers keep quiet until the first click or key: call this from one. */
  wake() { if (this.ctx.state !== 'running') void this.ctx.resume(); }
  glide(p: AudioParam, v: number, s = 0.15) { p.setTargetAtTime(v, this.now, s / 3); }
  mute(on: boolean) { this.volume(on ? 0 : 1); }
  /** Everything, 0..1 (1: as it's mixed). */
  volume(v: number) { this.glide(this.master.gain, v ** 1.6, 0.4); }
  fader(bus: Bus, v: number) { this.faders[bus] = v; this.glide(this.bus[bus].level.gain, faderGain(v)); }
  faderOf(bus: Bus) { return faderGain(this.faders[bus]); }
  input(bus: Bus): AudioNode { return this.bus[bus].in; }
  /** The music steps back a moment, so what the hand just did is heard. */
  private stepBack(when: number) {
    const g = this.bus.music.dip.gain;
    g.setTargetAtTime(db(-DIP), Math.max(when, this.now), 0.03); g.setTargetAtTime(1, Math.max(when, this.now) + 0.3, 0.3);
  }
  /** Muffle a bus (0 clear … 1 as if through snow). */
  muffle(bus: Bus, v: number) { this.glide(this.bus[bus].lp.frequency, 20000 * (1500 / 20000) ** clamp(v, 0, 1), 1.5); }

  /** What's around the view and the music step aside (a film's own sound is being heard), or come back. */
  aside(on: boolean) { for (const b of ['music', 'nature', 'village'] as const) this.glide(this.bus[b].dip.gain, on ? 0 : 1, 0.8); }

  /** A sound as it's tuned now, made the first time it's asked for. */
  sound(id: string, take = 0, tweak = this.tweakOf(id)) { return this.renders.sound(id, take, tweak); }
  /** Let go of a sound (it's made again if it's wanted again). */
  drop(id: string) { this.renders.drop(id); }
  async note(voice: Voice, note: Note, secs?: number) { return (await this.renders.note(voice, note, secs)).buf; }

  private chain(bus: Bus, gain: number, pan: number, dull: number, wet = 0) {
    const { ctx } = this, g = ctx.createGain(), p = ctx.createStereoPanner(), lp = ctx.createBiquadFilter();
    g.gain.value = gain; p.pan.value = clamp(pan, -1, 1); lp.type = 'lowpass'; lp.Q.value = 0.4; lp.frequency.value = duller(dull);
    lp.channelCount = 2; lp.channelCountMode = 'explicit'; // (a sound the same on both sides is panned as a stereo one)
    lp.connect(p).connect(g).connect(this.bus[bus].in);
    if (wet > 0) { const s = ctx.createGain(); s.gain.value = wet * this.faderOf(bus); g.connect(s).connect(this.hall); }
    return { g, p, lp };
  }
  private source(buf: AudioBuffer, to: AudioNode) { const s = this.ctx.createBufferSource(); s.buffer = buf; s.connect(to); return s; }

  /**
   * Play a sound once: another take than last time, a hair different in pitch and loudness. `delay` (seconds) after
   * now; `late`: rather not at all than more than this late (seconds), when it's still being made.
   */
  async hit(id: string, o: { gain?: number; pan?: number; dull?: number; take?: number; tweak?: Partial<Tweak>; delay?: number; rate?: number; late?: number } = {}) {
    const s = SOUNDS[id], last = this.takes.get(id) ?? -1, when = this.now + (o.delay ?? 0), asked = performance.now();
    let take = o.take ?? Math.floor(this.rnd() * s.takes);
    if (o.take === undefined && take === last && s.takes > 1) take = (take + 1) % s.takes;
    this.takes.set(id, take);
    const k = o.tweak ?? this.tweakOf(id), vary = k.vary ?? 1, { buf } = this.renders.ready(id, take, k) ?? await this.sound(id, take, k);
    if (o.late !== undefined && performance.now() - asked > 1000 * (o.late + (o.delay ?? 0))) return null;
    const { g, lp } = this.chain(BUS_OF[s.group], (o.gain ?? 1) * db(trimOf(id, s.group)) * db((this.rnd() - 0.5) * 2 * vary), o.pan ?? 0, o.dull ?? 0, k.room ?? 0), src = this.source(buf, lp);
    src.onended = () => g.disconnect();
    // (nothing with a pitch of its own is detuned far enough to leave the scale)
    src.playbackRate.value = (o.rate ?? 1) * (1 + (this.rnd() - 0.5) * 0.012 * vary);
    if (s.group === 'Building' || s.group === 'Land') this.stepBack(when);
    src.start(Math.max(when, this.now));
    return { take, stop: () => { try { src.stop(); } catch { /* over already */ } }, seconds: buf.duration };
  }

  /** A loop, silent until it's `set` (it comes up over `rise` seconds). It starts somewhere in its middle, so loops never line up. */
  loop(id: string, tweak = this.tweakOf(id), rise = 0.3): Loop {
    let node: (ReturnType<SoundEngine['chain']> & { srcs: AudioBufferSourceNode[] }) | null = null, want = { gain: 0, pan: 0, dull: 0 }, over = false;
    const { group } = SOUNDS[id], trim = db(trimOf(id, group)), wide = WIDE.has(group) ? Math.min(1, 0.9 * (tweak.width ?? 1)) : 0;
    const begin = ({ buf, span: [a, b] = [0, buf.duration] }: Rendered) => {
      if (over) return;
      const c = this.chain(BUS_OF[group], 0, want.pan, want.dull, tweak.room ?? 0);
      // what's all round is the same loop twice, one on each side, from two places in it: as wide as one in stereo, for half the memory
      const from = this.rnd() * (b - a), srcs = (wide ? [-wide, wide] : [0]).map((side, k) => {
        const to = wide ? this.ctx.createStereoPanner() : c.lp, s = this.source(buf, to); if (to !== c.lp) { (to as StereoPannerNode).pan.value = side; to.connect(c.lp); }
        s.loop = true; s.loopStart = a; s.loopEnd = b; s.start(this.at ?? 0, a + (from + k * (b - a) * 0.43) % (b - a)); return s;
      });
      node = { ...c, srcs };
      this.glide(node.g.gain, want.gain * trim, rise);
    }, made = this.renders.ready(id, 0, tweak);
    if (made) begin(made); else this.sound(id, 0, tweak).then(begin).catch((e) => console.warn(`No ${id}:`, e));
    return {
      id,
      set: (gain, pan = 0, dull = 0, glide = 0.3) => {
        want = { gain, pan, dull };
        if (node) { this.glide(node.g.gain, gain * trim, glide); this.glide(node.p.pan, clamp(pan, -1, 1), glide); this.glide(node.lp.frequency, duller(dull), glide); }
      },
      stop: (fade = 0.4) => { over = true; if (node) { this.glide(node.g.gain, 0, fade); for (const s of node.srcs) s.stop(this.now + fade * 1.6); const { g } = node; node.srcs[0].onended = () => g.disconnect(); node = null; } },
    };
  }
}
const faderGain = (v: number) => (v <= 0 ? 0 : v ** 1.6 * 1.6);
/** Distance takes the top off a sound: 0 near … 1 far. */
const duller = (v: number) => 18000 * (900 / 18000) ** clamp(v, 0, 1);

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
  /**
   * Each fader's way to the speakers: what comes in at `in` also goes to the room (by SEND); a loop comes in at
   * `loops`, a way of its own that doesn't, as it carries its share of the room already (see roomed).
   */
  private bus = {} as Record<Bus, { in: GainNode; lp: BiquadFilterNode[]; dip: GainNode[]; level: GainNode[]; loops: GainNode; send: GainNode | null; until: number }>;
  /** Not a film's: loops carry their room in them, so the room only works while something short sounds in it. */
  private readonly live: boolean;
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
    this.live = !film;
    this.master = ctx.createGain(); this.meter = ctx.createAnalyser();
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -9; limit.ratio.value = 8; limit.knee.value = 8; limit.attack.value = 0.004; limit.release.value = 0.2;
    this.master.gain.value = 0;
    this.master.connect(limit).connect(this.meter).connect(ctx.destination);
    const hall = this.hall = ctx.createConvolver(); hall.normalize = false;
    void renders.room().then((r) => { hall.buffer = r.buf; }); hall.connect(this.master);
    for (const id of BUSES) {
      const way = () => {
        const input = ctx.createGain(), lp = ctx.createBiquadFilter(), dip = ctx.createGain(), level = ctx.createGain();
        lp.type = 'lowpass'; lp.frequency.value = 20000; lp.Q.value = 0.5;
        input.gain.value = db(MIX[id]); input.connect(lp).connect(dip).connect(level).connect(this.master);
        return { input, lp, dip, level };
      };
      const main = way(), loops = way(), send = ctx.createGain();
      // (a film's always sends; live, a fader sends only while something's sounding on it: see sends)
      send.gain.value = SEND[id]; send.connect(hall);
      if (film && SEND[id] > 0) main.level.connect(send);
      this.bus[id] = { in: main.input, lp: [main.lp, loops.lp], dip: [main.dip, loops.dip], level: [main.level, loops.level], loops: loops.input, send: SEND[id] > 0 ? send : null, until: -1 };
    }
  }

  private get now() { return this.at ?? this.ctx.currentTime; }
  /**
   * Live, a fader's way into the room is joined only while something on it is sounding (until `until`, seconds of
   * the sound's clock): a room joined to a filter, even one with nothing coming through it, keeps working, a tenth of
   * a core for nothing. Let go a little after the last sound ends (the room rings on by itself).
   */
  private sends(bus: Bus, until: number) {
    const b = this.bus[bus];
    if (!this.live || !b.send) return;
    if (b.until < 0) b.level[0].connect(b.send);
    const was = b.until;
    b.until = Math.max(b.until, until);
    if (was >= 0) return;
    const check = () => {
      if (this.ctx.currentTime < b.until + 0.2) { setTimeout(check, Math.max(50, (b.until + 0.25 - this.ctx.currentTime) * 1000)); return; }
      b.level[0].disconnect(b.send!); b.until = -1;
    };
    setTimeout(check, Math.max(50, (b.until + 0.25 - this.ctx.currentTime) * 1000));
  }
  /** Browsers keep quiet until the first click or key: call this from one. */
  wake() { if (this.ctx.state !== 'running') void this.ctx.resume(); }
  glide(p: AudioParam, v: number, s = 0.15) { p.setTargetAtTime(v, this.now, s / 3); }
  mute(on: boolean) { this.volume(on ? 0 : 1); }
  /** Everything, 0..1 (1: as it's mixed). */
  volume(v: number) { this.glide(this.master.gain, v ** 1.6, 0.4); }
  fader(bus: Bus, v: number) { this.faders[bus] = v; for (const l of this.bus[bus].level) this.glide(l.gain, faderGain(v)); }
  faderOf(bus: Bus) { return faderGain(this.faders[bus]); }
  input(bus: Bus): AudioNode { return this.bus[bus].in; }
  /** The music steps back a moment, so what the hand just did is heard. */
  private stepBack(when: number) {
    for (const { gain: g } of this.bus.music.dip) { g.setTargetAtTime(db(-DIP), Math.max(when, this.now), 0.03); g.setTargetAtTime(1, Math.max(when, this.now) + 0.3, 0.3); }
  }
  /** Muffle a bus (0 clear … 1 as if through snow). */
  muffle(bus: Bus, v: number) { for (const lp of this.bus[bus].lp) this.glide(lp.frequency, 20000 * (1500 / 20000) ** clamp(v, 0, 1), 1.5); }

  /** What's around the view and the music step aside (a film's own sound is being heard), or come back. */
  aside(on: boolean) { for (const b of ['music', 'nature', 'village'] as const) for (const d of this.bus[b].dip) this.glide(d.gain, on ? 0 : 1, 0.8); }

  /** A sound as it's tuned now, made the first time it's asked for. */
  sound(id: string, take = 0, tweak = this.tweakOf(id)) { return this.renders.sound(id, take, tweak); }
  /** Let go of a sound (it's made again if it's wanted again). */
  drop(id: string) { this.renders.drop(id); }
  async note(voice: Voice, note: Note, secs?: number) { return (await this.renders.note(voice, note, secs)).buf; }

  private chain(bus: Bus, gain: number, pan: number, dull: number, wet = 0, loop = false) {
    const { ctx } = this, g = ctx.createGain(), p = ctx.createStereoPanner(), lp = ctx.createBiquadFilter();
    g.gain.value = gain; p.pan.value = clamp(pan, -1, 1); lp.type = 'lowpass'; lp.Q.value = 0.4; lp.frequency.value = duller(dull);
    lp.channelCount = 2; lp.channelCountMode = 'explicit'; // (a sound the same on both sides is panned as a stereo one)
    lp.connect(p).connect(g).connect(loop ? this.bus[bus].loops : this.bus[bus].in);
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
    // what's heard around the view carries its share of the room in itself, once that's made (until then, and for
    // the hand's own sounds, the room's played live): the room then has little to work on but the hand's
    const k = o.tweak ?? this.tweakOf(id), vary = k.vary ?? 1, bus = BUS_OF[s.group], share = SEND[bus] + (k.room ?? 0) / db(MIX[bus]), own = this.live && (bus === 'nature' || bus === 'village');
    let roomed = own ? this.renders.roomed(id, take, k, false) : undefined;
    // (it may have been asked for again ahead of time: what's kept stands for it)
    if (roomed) this.renders.forget(id, take, k);
    const made = roomed ?? this.renders.ready(id, take, k) ?? await this.sound(id, take, k);
    if (o.late !== undefined && performance.now() - asked > 1000 * (o.late + (o.delay ?? 0))) return null;
    if (own && !roomed) { roomed = this.renders.roomed(id, take, k, false); if (!roomed) void this.roomed(made, share, { id, take, tweak: k }); }
    const buf = (roomed ?? made).buf;
    const { g, lp } = this.chain(bus, (o.gain ?? 1) * db(trimOf(id, s.group)) * db((this.rnd() - 0.5) * 2 * vary), o.pan ?? 0, o.dull ?? 0, roomed ? 0 : k.room ?? 0, !!roomed), src = this.source(buf, lp);
    src.onended = () => g.disconnect();
    // (nothing with a pitch of its own is detuned far enough to leave the scale)
    src.playbackRate.value = (o.rate ?? 1) * (1 + (this.rnd() - 0.5) * 0.012 * vary);
    if (s.group === 'Building' || s.group === 'Land') this.stepBack(when);
    src.start(Math.max(when, this.now));
    if (!roomed) this.sends(bus, Math.max(when, this.now) + buf.duration / src.playbackRate.value);
    return { take, stop: () => { try { src.stop(); } catch { /* over already */ } }, seconds: roomed?.secs ?? made.secs ?? made.buf.duration };
  }

  /**
   * A sound with its share of the room in it (`share`: the room's level against it), made once, by a worker (see
   * renderWorker's roomed): a loop with the room's ringing wrapped round onto its start, so it loops as smoothly as
   * before; anything else keeps its ringing on after it. It's kept in place of the sound as made.
   */
  private roomed(r: Rendered, share: number, of: { id: string; take: number; tweak: Partial<Tweak> }, loop = false): Promise<Rendered> {
    const soon = loop ? loopSoon : hitSoon;
    let p = soon.get(r);
    if (!p) soon.set(r, p = (async () => {
      if (share <= 0) { this.renders.keepRoomed(of.id, of.take, of.tweak, loop, r); return r; }
      // (a loop only as far as it goes round)
      const rate = r.buf.sampleRate, [a, b] = loop ? r.span ?? [0, r.buf.duration] : [0, r.buf.duration], s0 = Math.round(a * rate), n = Math.round(b * rate) - s0;
      const data = r.buf.getChannelData(0).slice(s0, s0 + n), right = !loop && r.buf.numberOfChannels > 1 ? r.buf.getChannelData(1).slice() : null;
      const made = await this.renders.withRoom(`${of.id}#${of.take}`, data, right, share, loop);
      const done: Rendered = { buf: made.buf, layers: r.layers, secs: loop ? undefined : r.buf.duration };
      this.renders.keepRoomed(of.id, of.take, of.tweak, loop, done);
      return done;
    })());
    return p;
  }

  /** A loop, silent until it's `set` (it comes up over `rise` seconds). It starts somewhere in its middle, so loops never line up. */
  loop(id: string, tweak = this.tweakOf(id), rise = 0.3): Loop {
    let node: (ReturnType<SoundEngine['chain']> & { srcs: AudioBufferSourceNode[] }) | null = null, want = { gain: 0, pan: 0, dull: 0 }, over = false;
    const { group } = SOUNDS[id], trim = db(trimOf(id, group)), wide = WIDE.has(group) ? Math.min(1, 0.9 * (tweak.width ?? 1)) : 0;
    // (playing live, a loop carries its share of the room in itself: the room has only short sounds to work on)
    const bus = BUS_OF[group], room = SEND[bus] + (tweak.room ?? 0) / db(MIX[bus]);
    const begin = ({ buf, span: [a, b] = [0, buf.duration] }: Rendered) => {
      if (over) return;
      const c = this.chain(bus, 0, want.pan, want.dull, this.live ? 0 : tweak.room ?? 0, this.live);
      // what's all round is the same loop twice, one on each side, from two places in it: as wide as one in stereo, for half the memory
      const from = this.rnd() * (b - a), srcs = (wide ? [-wide, wide] : [0]).map((side, k) => {
        const to = wide ? this.ctx.createStereoPanner() : c.lp, s = this.source(buf, to); if (to !== c.lp) { (to as StereoPannerNode).pan.value = side; to.connect(c.lp); }
        s.loop = true; s.loopStart = a; s.loopEnd = b; s.start(this.at ?? 0, a + (from + k * (b - a) * 0.43) % (b - a)); return s;
      });
      node = { ...c, srcs };
      this.glide(node.g.gain, want.gain * trim, rise);
    }, kept = this.live ? this.renders.roomed(id, 0, tweak, true) : undefined, made = kept ? undefined : this.renders.ready(id, 0, tweak);
    if (kept) { this.renders.forget(id, 0, tweak); begin(kept); }
    else if (made && !this.live) begin(made);
    else (made ? Promise.resolve(made) : this.sound(id, 0, tweak)).then((r) => (this.live ? this.roomed(r, room, { id, take: 0, tweak }, true) : r)).then(begin).catch((e) => console.warn(`No ${id}:`, e));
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
/** Loops and other sounds with their room in them, made and being made, by the sound as made (let go with it). */
// (a sound being given its share of the room, by the sound as made: asked for twice, it's made once)
const loopSoon = new WeakMap<Rendered, Promise<Rendered>>(), hitSoon = new WeakMap<Rendered, Promise<Rendered>>();
const faderGain = (v: number) => (v <= 0 ? 0 : v ** 1.6 * 1.6);
/** Distance takes the top off a sound: 0 near … 1 far. */
const duller = (v: number) => 18000 * (900 / 18000) ** clamp(v, 0, 1);

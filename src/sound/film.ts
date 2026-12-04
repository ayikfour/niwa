import { db, SR } from './dsp';
import { BUSES, SoundEngine, type Bus, type Loop } from './engine';
import { BAKED } from './mix';
import type { Renders } from './renders';
import { BUILT, film, level, limit, LOUD, LOUD_ALONE, PRE, songFrom, type FilmClip, type Line } from './score';
import { songFile } from './stream';
import { SOUNDS } from './tuning';

export { createFilmEar, songFor } from './score';
export interface FilmMix { /** The song under it (none: the island alone). */ song: string | null; /** Where the faders are (0..1). */ faders: Record<Bus, number> }
/**
 * How a lapse's building is heard (tuned by ear): its loudest moment at so many dB against a video levelled to LOUD,
 * with more of the knock (over 420 Hz, where small speakers are heard) than of the thump under 190.
 */
const KNOCK = -9, OVER = 9, UNDER = -5;
/** Its second, softer tap (from here, in seconds): a house's is left some of it, so that it's still softer; smaller things knock once. */
const TAP = 0.066, LEFT = 0.3;
async function knocks(lines: readonly (Line & { do: 'hit' })[], N: number, take: (k: number) => Promise<AudioBuffer>): Promise<AudioBuffer> {
  const x = new OfflineAudioContext(2, N, SR), low = x.createBiquadFilter(), high = x.createBiquadFilter(), top = x.createDynamicsCompressor();
  low.type = 'lowshelf'; low.frequency.value = 190; low.gain.value = UNDER; high.type = 'highshelf'; high.frequency.value = 420; high.gain.value = OVER;
  top.threshold.value = -4; top.knee.value = 3; top.ratio.value = 18; top.attack.value = 0.002; top.release.value = 0.09;
  low.connect(high).connect(top).connect(x.destination);
  const even = new Map<number, number>();
  for (const l of lines) {
    const buf = await take(l.take!), s = x.createBufferSource(), g = x.createGain(), p = x.createStereoPanner();
    // (every take as loud at its loudest, over 15 ms)
    let k = even.get(l.take!); if (k === undefined) {
      let most = 1e-9; const W = 662, d = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
      for (let i = 0; i + W <= Math.min(buf.length, 6000); i += W) { let e = 0; for (const c of d) for (let j = i; j < i + W; j++) e += c[j] * c[j]; most = Math.max(most, e / (d.length * W)); }
      even.set(l.take!, k = db(KNOCK) / Math.sqrt(most));
    }
    const at = Math.max(0, l.t - PRE), v = k * l.gain;
    g.gain.setValueAtTime(v, at); g.gain.setValueAtTime(v, at + TAP - 0.026); g.gain.linearRampToValueAtTime(l.gain > 0.99 ? v * LEFT : 0, at + TAP);
    s.buffer = buf; p.pan.value = l.pan; s.connect(g).connect(p).connect(low); s.start(at);
  }
  return x.startRendering();
}

/** The sound of these clips, one after another. */
export async function mixFilm(clips: readonly FilmClip[], o: FilmMix, renders: Renders): Promise<AudioBuffer> {
  const { lines: all, seconds } = film(clips), isKnock = (l: Line): l is Line & { do: 'hit' } => l.do === 'hit' && l.id === BUILT, lines = all.filter((l) => !isKnock(l)), built = all.filter(isKnock), N = Math.round(seconds * SR), x = new OfflineAudioContext(2, N + Math.ceil(PRE * SR), SR), e = new SoundEngine(renders, x);
  let seed = 7; e.rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // (which take each call is, as it'll be made)
  const said = lines.map((l) => { if (l.do !== 'hit') return l; const n = SOUNDS[l.id].takes; return { ...l, take: l.take ?? Math.floor(e.rnd() * n) }; });
  const want = new Map<string, [string, number]>(); for (const l of said) if (l.do !== 'muffle') { const k = l.do === 'hit' ? l.take! : 0; want.set(`${l.id}#${k}`, [l.id, k]); }
  const ready = () => [...want.values()].every(([id, k]) => renders.ready(id, k, e.tweakOf(id)));
  const song = o.song ? fetch(songFile(o.song)).then((r) => r.arrayBuffer()).then((b) => x.decodeAudioData(b)) : null;
  await renders.room();
  for (let k = 0; k < 4 && !ready(); k++) await Promise.all([...want.values()].map(([id, t]) => renders.sound(id, t, e.tweakOf(id))));
  e.at = 0; e.volume(1); for (const b of BUSES) e.fader(b, o.faders[b]);
  if (song) {
    const from = songFrom(o.song!, seconds), all = await song, s = x.createBufferSource(), g = x.createGain(), a = Math.round(from * SR), n = Math.min(all.length - a, N), part = new AudioBuffer({ numberOfChannels: all.numberOfChannels, length: n, sampleRate: SR });
    for (let c = 0; c < all.numberOfChannels; c++) part.copyToChannel(all.getChannelData(c).subarray(a, a + n), c);
    s.buffer = part; g.gain.setValueAtTime(0, PRE); g.gain.linearRampToValueAtTime(db(-BAKED), PRE + (from ? 0.35 : 0.02));
    s.connect(g).connect(e.input('music')); s.start(PRE);
  }
  const loops = new Map<string, Loop>();
  for (const l of said) {
    e.at = l.t;
    if (l.do === 'muffle') { e.muffle('nature', l.v); e.muffle('village', l.v); }
    else if (l.do === 'hit') void e.hit(l.id, { gain: l.gain, pan: l.pan, dull: l.dull, rate: l.rate, take: l.take });
    else { let p = loops.get(l.id); if (!p) loops.set(l.id, p = e.loop(l.id, undefined, l.t < PRE ? 0.3 : l.glide)); p.set(l.gain, l.pan, l.dull, l.glide); }
  }
  const whole = await x.startRendering(), from = Math.ceil(PRE * SR), out = new AudioBuffer({ numberOfChannels: 2, length: N, sampleRate: SR }), sides = [0, 1].map((c) => whole.getChannelData(c).slice(from, from + N)) as [Float32Array, Float32Array];
  level(sides, o.song ? LOUD : LOUD_ALONE);
  // what's built is set over that, as loud whatever's under it
  if (built.length) {
    const k = await knocks(built, N, async (t) => (await renders.sound(BUILT, t, e.tweakOf(BUILT))).buf);
    sides.forEach((s, c) => { const d = k.getChannelData(c); for (let i = 0; i < N; i++) s[i] += d[i]; });
    limit(sides);
  }
  // in from nothing in a blink; out over the last breath (longer, under music)
  const IN = Math.round(0.04 * SR), OUT = Math.round(Math.min(o.song ? 1.6 : 0.8, seconds * 0.3) * SR);
  for (const s of sides) { for (let i = 0; i < Math.min(IN, N); i++) s[i] *= i / IN; for (let i = 0; i < OUT && i < N; i++) s[N - 1 - i] *= Math.sin(Math.PI / 2 * i / OUT); }
  sides.forEach((s, c) => out.copyToChannel(s, c));
  return out;
}

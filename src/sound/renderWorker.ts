import { SR, Tape, room, type Layer } from './dsp';
import { play, type Note, type Voice } from './instruments';
import { SOUNDS, render, tweaked, type Tweak } from './tuning';

/** Renders sounds away from the page, so nothing stutters while they're made. */
export type Job = { key: string } & ({ kind: 'sound'; id: string; take: number; tweak: Partial<Tweak> } | { kind: 'shape'; data: Float32Array; tweak: Partial<Tweak>; loop: boolean } | { kind: 'note'; voice: Voice; note: Note; /** Seconds of it wanted (all of it, if not said). */ secs?: number } | { kind: 'room' });
export interface Made { key: string; l: Float32Array; /** Not given when both sides are the same. */ r: Float32Array | null; layers: Layer[] }
self.onmessage = ({ data }: MessageEvent<Job>) => {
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

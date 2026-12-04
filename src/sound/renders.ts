import { SR, type Layer } from './dsp';
import { noteKey, type Note, type Voice } from './instruments';
import recorded from './recorded/recorded.json';
import type { Job, Made } from './renderWorker';
import type { Tweak } from './tuning';

export interface Rendered { buf: AudioBuffer; layers: Layer[]; /** What of a loop goes round (seconds; all of it, if not said). */ span?: [number, number]; /** Seconds of the sound itself, when its ringing's been added on (`kept`). */ secs?: number }
/** How soon a sound's wanted: at once, soon (made ahead), or whenever there's time. */
export const NOW = 0, SOON = 1, LATER = 2;
/** The recordings' files, by their names. */
const FILES = import.meta.glob('./recorded/*.mp3', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const fileOf = (id: string, take: number) => FILES[`./recorded/${id}.mp3`] ?? FILES[`./recorded/${id}-${take}.mp3`];
const LOOPS = recorded.loops as Record<string, number>;
/** How many workers make sounds, and how long they stay once there's nothing to make (each keeps tens of megabytes). */
const WORKERS = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2)), STAY = 3000;

/** Every sound made so far, and the workers that make them (they can start before there's anything to play them on). */
export class Renders {
  private idle: Worker[] = []; private busy = 0; private rest = 0;
  private queue: { job: Job; when: number }[] = [];
  private waiting = new Map<string, (b: Rendered) => void>();
  private asked = new Map<string, Promise<Rendered>>();
  private done = new Map<string, Rendered>();
  /** Sounds with their share of the room in them, kept in place of the sounds as made (engine's roomed): `key`+`:loop`/`:hit`. */
  private roomedOnes = new Map<string, Rendered>();
  private hire() {
    const w = new Worker(new URL('./renderWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }: MessageEvent<Made>) => {
      const buf = new AudioBuffer({ numberOfChannels: data.r ? 2 : 1, length: data.l.length, sampleRate: SR }); buf.copyToChannel(data.l, 0); if (data.r) buf.copyToChannel(data.r, 1);
      const r = { buf, layers: data.layers };
      if (this.asked.has(data.key)) this.done.set(data.key, r);
      this.waiting.get(data.key)?.(r); this.waiting.delete(data.key);
      this.busy--; this.idle.push(w); this.next();
      if (!this.busy) { clearTimeout(this.rest); this.rest = window.setTimeout(() => { if (!this.busy) for (const i of this.idle.splice(0)) i.terminate(); }, STAY); }
    };
    return w;
  }
  private next() {
    while (this.queue.length && this.busy < WORKERS) {
      let k = 0; for (let i = 1; i < this.queue.length; i++) if (this.queue[i].when < this.queue[k].when) k = i;
      const w = this.idle.pop() ?? this.hire(), [{ job }] = this.queue.splice(k, 1); this.busy++;
      // (what's sent to be worked on is handed over, not copied: it isn't wanted here again)
      w.postMessage(job, job.kind === 'shape' ? [job.data.buffer] : job.kind === 'roomed' ? [job.data.buffer, ...(job.right ? [job.right.buffer] : [])] : []);
    }
  }
  private job(job: Job, when: number) {
    let p = this.asked.get(job.key);
    if (!p) { p = new Promise((res) => { this.waiting.set(job.key, res); this.queue.push({ job, when }); }); this.asked.set(job.key, p); this.next(); }
    else { const q = this.queue.find((x) => x.job.key === job.key); if (q) q.when = Math.min(q.when, when); }
    return p;
  }
  private key(id: string, take: number, tweak: Partial<Tweak>) { return `${id}#${take}#${JSON.stringify(tweak)}`; }
  /** A sound as it's tuned, made the first time it's asked for. */
  sound(id: string, take: number, tweak: Partial<Tweak>, when = NOW) {
    const key = this.key(id, take, tweak), file = fileOf(id, take);
    if (!file) return this.job({ key, kind: 'sound', id, take, tweak }, when);
    let p = this.asked.get(key);
    if (!p) { this.asked.set(key, p = this.recording(key, id, file, tweak)); p.then((r) => { if (this.asked.get(key) === p) this.done.set(key, r); }, () => this.asked.delete(key)); }
    return p;
  }
  /** A recording, as it's tuned. */
  private async recording(key: string, id: string, file: string, tweak: Partial<Tweak>): Promise<Rendered> {
    const got = await fetch(file); if (!got.ok) throw new Error(`${file}: ${got.status}`);
    let buf = await new OfflineAudioContext(1, 1, SR).decodeAudioData(await got.arrayBuffer());
    const loop = LOOPS[id], span: [number, number] | undefined = loop ? [recorded.pad, recorded.pad + loop] : undefined;
    if (Object.keys(tweak).length) ({ buf } = await this.job({ key: `${key}:shaped`, kind: 'shape', data: buf.getChannelData(0).slice(), tweak, loop: false }, NOW).finally(() => { this.asked.delete(`${key}:shaped`); this.done.delete(`${key}:shaped`); }));
    return { buf, layers: [], span };
  }
  /** …if it's been made already. */
  ready(id: string, take: number, tweak: Partial<Tweak>) { return this.done.get(this.key(id, take, tweak)); }
  /** A sound with its share of the room in it, if it's been made. */
  roomed(id: string, take: number, tweak: Partial<Tweak>, loop: boolean) { return this.roomedOnes.get(`${this.key(id, take, tweak)}:${loop ? 'loop' : 'hit'}`); }
  /**
   * Keep a sound with its share of the room in it, and let go of the sound as made: playing live, it's not wanted
   * again (a film, which sets its own room, has it made again).
   */
  keepRoomed(id: string, take: number, tweak: Partial<Tweak>, loop: boolean, r: Rendered) {
    const key = this.key(id, take, tweak);
    this.roomedOnes.set(`${key}:${loop ? 'loop' : 'hit'}`, r);
    this.forget(key);
  }
  /** A sound (channels as made) with its share of the room in it, made away from the page (renderWorker's roomed). */
  withRoom(key: string, data: Float32Array, right: Float32Array | null, share: number, loop: boolean) {
    const k = `${key}:roomed:${loop ? 'loop' : 'hit'}`;
    return this.job({ key: k, kind: 'roomed', data, right, share, loop }, SOON).finally(() => { this.asked.delete(k); this.done.delete(k); });
  }
  /** Let go of a sound as made (not while it's being made: it's waited for). */
  forget(id: string, take?: number, tweak?: Partial<Tweak>) {
    const key = take === undefined ? id : this.key(id, take, tweak ?? {});
    if (this.done.has(key)) { this.done.delete(key); this.asked.delete(key); }
  }
  /** Let go of a sound's takes. */
  drop(id: string) {
    for (const k of this.done.keys()) if (k.startsWith(id + '#')) { this.done.delete(k); this.asked.delete(k); }
    for (const k of this.roomedOnes.keys()) if (k.startsWith(id + '#')) this.roomedOnes.delete(k);
  }
  /** A note, or the first `secs` of it. */
  note(voice: Voice, note: Note, secs?: number, when = NOW) { return this.job({ key: noteKey(voice, note, secs), kind: 'note', voice, note, secs }, when); }
  /** The room everything sounds in. */
  room() { return this.job({ key: 'room', kind: 'room' }, NOW); }
}

import { SoundEngine } from '../../src/sound/engine';
import { TUNING, type SongTweak, type TrackTweak, type Tuning, type Tweak } from '../../src/sound/tuning';

/** What the desk holds: the tuning (saved into the project), verdicts and notes, undo, and hearing it as written. */
export interface Verdict { v?: 'keep' | 'rework' | 'drop'; note?: string }
interface Notes { verdicts: Record<string, Verdict>; overall: string }

export const engine = new SoundEngine();
const raw = async <T,>(url: string, or: T): Promise<T> => { try { const r = await fetch(url, { cache: 'no-store' }); return r.ok ? await r.json() as T : or; } catch { return or; } };
/** Fresh from the project's files (an import could be an older copy). */
export const tuning: Tuning = await raw('/src/sound/tuning.json', structuredClone(TUNING));
export const notes: Notes = await raw('/work/sound-notes.json', { verdicts: {}, overall: '' });

type Why = 'tuning' | 'notes' | 'ab';
const heard = new Set<(why: Why) => void>();
export const onChange = (f: (why: Why) => void) => { heard.add(f); };
const tell = (why: Why) => heard.forEach((f) => f(why));

// ---------- saving ----------
let timer = 0, status = 'Saved', statusTo: (s: string) => void = () => {};
export const onStatus = (f: (s: string) => void) => { statusTo = f; f(status); };
const say = (s: string) => { status = s; statusTo(s); };
async function write() {
  say('Saving');
  try { const r = await fetch('/tool/sound/save', { method: 'POST', body: JSON.stringify({ tuning, notes }) }); say(r.ok ? 'Saved' : "Couldn't save"); } catch { say("Couldn't save"); }
}
function save() { say('Saving'); clearTimeout(timer); timer = window.setTimeout(() => void write(), 500); }
addEventListener('pagehide', () => { if (status === 'Saving') navigator.sendBeacon('/tool/sound/save', JSON.stringify({ tuning, notes })); });

// ---------- undo ----------
const past: string[] = [], future: string[] = [];
let lastKey = '', lastAt = 0;
const snap = () => JSON.stringify({ sounds: tuning.sounds, songs: tuning.songs });
/** Change the tuning. Changes under one key in quick succession undo together. */
export function change(key: string, f: () => void) {
  const now = performance.now();
  if (key !== lastKey || now - lastAt > 900) { past.push(snap()); if (past.length > 200) past.shift(); }
  lastKey = key; lastAt = now; future.length = 0;
  f(); save(); tell('tuning');
}
function step(from: string[], to: string[]) {
  const s = from.pop(); if (!s) return;
  to.push(snap()); Object.assign(tuning, JSON.parse(s)); lastKey = ''; save(); tell('tuning');
}
export const undo = () => step(past, future);
export const redo = () => step(future, past);
export const canUndo = () => past.length > 0, canRedo = () => future.length > 0;
export function noted(f: () => void) { f(); save(); tell('notes'); }
export function setFader(b: keyof Tuning['faders'], v: number) { tuning.faders[b] = v; engine.fader(b, v); save(); }

// ---------- as written, or as tuned ----------
let written = false;
export const asWritten = () => written;
export function setWritten(on: boolean) { written = on; tell('ab'); }
export const soundTweak = (id: string): Partial<Tweak> => (written ? {} : tuning.sounds[id] ?? {});
export const songTweak = (id: string): SongTweak => (written ? {} : tuning.songs[id] ?? {});
engine.tweakOf = soundTweak;
export function setSound(id: string, k: keyof Tweak, v: number, plain: number) {
  change(`${id}.${k}`, () => { const t = tuning.sounds[id] ??= {}; if (v === plain) delete t[k]; else t[k] = v; if (!Object.keys(t).length) delete tuning.sounds[id]; });
}
export function setSong(id: string, k: 'tempo' | 'key', v: number, plain: number) {
  change(`${id}.${k}`, () => { const t = tuning.songs[id] ??= {}; if (v === plain) delete t[k]; else t[k] = v; });
}
export function setTrack<K extends keyof TrackTweak>(song: string, track: string, k: K, v: TrackTweak[K] | undefined) {
  change(`${song}.${track}.${k}`, () => { const t = ((tuning.songs[song] ??= {}).tracks ??= {})[track] ??= {}; if (v === undefined) delete t[k]; else t[k] = v; });
}

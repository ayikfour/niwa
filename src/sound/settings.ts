import tuned from './tuning.json';
import type { Bus } from './engine';
import { SONG_LIST } from './list';

/** The player's own sound settings, all 0..1: the master (0 is off; `last` is where it was before), and each fader (as tuned at the desk until it's moved). Kept between visits. */
export interface SoundSettings { master: number; last: number; vol: Partial<Record<Bus, number>>; /** The song picked to play (none: what suits the island). */ song?: string }
const KEY = 'niwa:sound', unit = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1;
export function readSound(): SoundSettings {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<SoundSettings>, vol: SoundSettings['vol'] = {};
    for (const b of ['music', 'nature', 'village', 'touch'] as Bus[]) { const x = v.vol?.[b]; if (unit(x)) vol[b] = x; }
    return { master: unit(v.master) ? v.master : 1, last: unit(v.last) && v.last > 0 ? v.last : 1, vol, song: SONG_LIST.some((s) => s.id === v.song) ? v.song : undefined };
  } catch { return { master: 1, last: 1, vol: {} }; }
}
export function keepSound(s: SoundSettings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* not kept */ } }
export const volume = (s: SoundSettings, b: Bus) => s.vol[b] ?? tuned.faders[b];

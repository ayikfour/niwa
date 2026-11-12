import { ITEMS, type ItemId } from '../objects/catalog';
import type { Rec } from './objects';
import { SEASON_ORDER, type SeasonName } from './seasons';
import { WEATHER_ORDER, type WeatherKind } from './weather';
import { N, World, type Snap } from './world';

/** The single autosave slot. Bump VERSION when the format changes; older saves are then ignored. */
const KEY = 'niwa:save', VERSION = 1;

/** What a save holds besides the land and objects. */
export interface SaveMeta { hour: number; day: number; speed: 1 | 4; playing: boolean; season: SeasonName; letChange: boolean; weather: WeatherKind; autoWeather: boolean }
export interface Save { land: Snap; objects: Rec[]; meta: SaveMeta }

// the land arrays are small (32×32 bytes each): base64 keeps the save compact
const LAND = ['h', 'surf', 'hint', 'bridge', 'fence'] as const;
const b64 = (a: Int8Array | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(a.buffer, a.byteOffset, a.byteLength)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function writeSave(world: World, objects: Rec[], meta: SaveMeta) {
  const land: Record<string, string> = {};
  for (const k of LAND) land[k] = b64(world[k]);
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const data = { v: VERSION, land, objects: objects.map((r) => [r.item, r3(r.x), r3(r.z), r.rot, r.seed]), meta: { ...meta, hour: r3(meta.hour) } };
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

/** The saved island, or null when there is none or it can't be read (the caller then keeps the starter scene). */
export function readSave(): Save | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.v !== VERSION) return null;
    const land = { flow: new Int8Array(N * N).fill(-1), spring: new Uint8Array(N * N) } as Snap;
    for (const k of LAND) {
      const bytes = unb64(d.land[k]);
      if (bytes.length !== N * N) return null;
      land[k] = (k === 'h' || k === 'hint' ? new Int8Array(bytes.buffer) : bytes) as never;
    }
    const objects: Rec[] = [];
    (d.objects as [ItemId, number, number, number, number][]).forEach(([item, x, z, rot, seed], i) => {
      if (item in ITEMS && [x, z, rot, seed].every(Number.isFinite)) objects.push({ id: i + 1, item, x, z, rot: rot & 3, seed });
    });
    const m = d.meta ?? {};
    const meta: SaveMeta = {
      hour: Number.isFinite(m.hour) ? ((m.hour % 24) + 24) % 24 : 9,
      day: Number.isInteger(m.day) && m.day > 0 ? m.day : 1,
      speed: m.speed === 4 ? 4 : 1,
      playing: m.playing !== false,
      season: SEASON_ORDER.includes(m.season) ? m.season : 'spring',
      letChange: m.letChange === true,
      weather: WEATHER_ORDER.includes(m.weather) ? m.weather : 'clear',
      autoWeather: m.autoWeather !== false,
    };
    return { land, objects, meta };
  } catch {
    return null;
  }
}



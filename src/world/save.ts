import { ITEMS, type ItemId } from '../objects/catalog';
import type { Rec } from './objects';
import { SEASON_ORDER, type SeasonName } from './seasons';
import { WEATHER_ORDER, type WeatherKind } from './weather';
import { migrateBridges } from './bridges';
import { HN, K, N, World, type Snap } from './world';

const HILL_Q = 1024;

/** The single autosave slot. Older versions are read through their migrations. */
const KEY = 'niwa:save', VERSION = 3;

/** What a save holds besides the land and objects. */
export interface SaveMeta { hour: number; day: number; speed: 1 | 4; playing: boolean; season: SeasonName; letChange: boolean; weather: WeatherKind; autoWeather: boolean }
export interface Save { land: Snap; objects: Rec[]; meta: SaveMeta }

// the land arrays are small (N×N bytes each): base64 keeps the save compact
const LAND = ['h', 'land', 'surf', 'hint', 'bridge', 'bridgeKind', 'fence', 'bund', 'canal', 'ground', 'plant'] as const;
const b64 = (a: Int8Array | Uint8Array | Int16Array) => {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let out = '';
  for (let i = 0; i < u.length; i += 8192) out += String.fromCharCode(...u.subarray(i, i + 8192)); // chunked: argument limits
  return btoa(out);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export function writeSave(world: World, objects: Rec[], meta: SaveMeta) {
  const land: Record<string, string> = {};
  for (const k of LAND) land[k] = b64(world[k]);
  // hills: 1/1024-unit steps in 16 bits (well under an art pixel)
  land.hill = b64(Int16Array.from(world.hill, (v) => Math.round(v * HILL_Q)));
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  const data = { v: VERSION, land, objects: objects.map((r) => r.b ? [r.item, r3(r.x), r3(r.z), r.rot, r.seed, r3(r.h ?? 0), r3(r.s ?? 0), r.b]
    : r.h !== undefined || r.s !== undefined ? [r.item, r3(r.x), r3(r.z), r.rot, r.seed, r3(r.h ?? 0), r3(r.s ?? 0)] : [r.item, r3(r.x), r3(r.z), r.rot, r.seed]), meta: { ...meta, hour: r3(meta.hour) } };
  try { localStorage.setItem(KEY, JSON.stringify(data)); return true; } catch { return false; }
}

/** The saved island, or null when there is none or it can't be read (the caller then keeps the starter scene). */
export function readSave(): Save | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.v !== 1 && d?.v !== 2 && d?.v !== VERSION) return null;
    const land = { flow: new Int8Array(N * N).fill(-1) } as Snap;
    // a save from a smaller island (32 tiles) is set in the middle of this one: tile arrays shift by `o`,
    // world positions (objects) stay as they were, and the new rim around it is flat meadow
    const hLen = unb64(d.land.h).length, sz = Math.round(Math.sqrt(hLen)), o = (N - sz) / 2;
    if (sz * sz !== hLen || sz > N || !Number.isInteger(o)) return null;
    for (const k of LAND) {
      if (k === 'bridgeKind' && d.v < 3) { land.bridgeKind = new Uint8Array(N * N); continue; }
      if (k === 'land' && typeof d.land.land !== 'string') { land.land = new Uint8Array(N * N).fill(1); continue; }
      if ((k === 'bund' || k === 'canal' || k === 'ground' || k === 'plant') && typeof d.land[k] !== 'string') { land[k] = new Uint8Array(N * N); continue; } // (saves from before the rice bunds, canals, rock and planting: meadow under everything, nothing planted)
      const bytes = unb64(d.land[k]);
      if (bytes.length !== sz * sz) return null;
      const out = k === 'h' || k === 'hint' ? new Int8Array(N * N).fill(k === 'hint' ? -1 : 0) : new Uint8Array(N * N).fill(k === 'land' ? 1 : 0), src = k === 'h' || k === 'hint' ? new Int8Array(bytes.buffer) : bytes;
      for (let z = 0; z < sz; z++) out.set(src.subarray(z * sz, (z + 1) * sz), (z + o) * N + o);
      land[k] = out as never;
    }
    for (let i = 0; i < land.bridge.length; i++) if (!land.bridge[i] || land.bridgeKind[i] !== 1) land.bridgeKind[i] = 0;
    if (d.v === 1) migrateBridges(land.bridge, land.land, land.h, land.surf);
    land.hill = new Float32Array(HN * HN);
    if (typeof d.land.hill === 'string') {
      const bytes = unb64(d.land.hill), mh = sz * K + 1, oh = o * K;
      if (bytes.length === mh * mh * 2) {
        const q = new Int16Array(bytes.buffer);
        for (let z = 0; z < mh; z++) for (let x = 0; x < mh; x++) land.hill[(z + oh) * HN + x + oh] = q[z * mh + x] / HILL_Q;
      }
    } // older saves have no hills: flat
    const objects: Rec[] = [];
    // a grown tree's height and spread follow when the player set them (0: as it grows); then a house's blocks
    (d.objects as [ItemId, number, number, number, number, number?, number?, number[]?][]).forEach(([item, x, z, rot, seed, h, sp, b], i) => {
      if (!(item in ITEMS && [x, z, rot, seed].every(Number.isFinite))) return;
      const rec: Rec = { id: i + 1, item, x, z, rot: rot & 3, seed };
      if (Number.isFinite(h) && h! > 0) rec.h = h;
      if (Number.isFinite(sp) && sp! > 0) rec.s = sp;
      if (Array.isArray(b) && b.length && b.length % 5 === 0 && b.every(Number.isFinite)) rec.b = b;
      objects.push(rec);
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



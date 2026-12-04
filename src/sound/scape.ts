import { clamp } from './dsp';

/**
 * What's heard from a place: rules only (no playing), so the game can hand it its own land and things later.
 * The ear is at the middle of the screen; the closer the view, the more of what's near and the less of the rest.
 */
export type SeasonName = 'spring' | 'summer' | 'autumn' | 'winter';
export type Hour = 'dawn' | 'day' | 'dusk' | 'night';
export type Sky = 'clear' | 'rain' | 'snow' | 'wind';
export type Kind = 'forest' | 'bamboo' | 'brook' | 'fall' | 'pond' | 'paddy' | 'village' | 'shrine' | 'roof' | 'mill' | 'wheel' | 'shishi' | 'tsukubai' | 'fire';
export interface Source { kind: Kind; x: number; z: number; /** How far it reaches from its middle (tiles). */ r: number; /** How much of it there is (0 … 1 plenty; 1 unless said). */ k?: number; /** The share of a wood that keeps its leaves in winter (0.2 unless said). */ ever?: number;
  /** Seconds until a shishi-odoshi tips next (as its model moves). */ tips?: () => number;
  /** A shrine's: are its doors open, do chimes hang (in summer), and how big its festival is (0–3). */ open?: boolean; chimes?: boolean; feast?: number }
export interface When { season: SeasonName; hour: Hour; sky: Sky; /** The time on the clock (0..24), when that's known. */ clock?: number; /** How hard a gust blows somewhere on a windy day (0..1), when that's known. */ gust?: (x: number, z: number) => number }
/** Where the ear is, which way is right on screen, and the zoom (1 far … 4 close). */
export interface Ear { x: number; z: number; rightX: number; rightZ: number; zoom: number }
export interface Level { gain: number; pan: number; dull: number }

/** How near a source is: 1 in it, falling away; its side on screen; and how much the distance dulls it. */
export function hear(e: Ear, s: Source): Level {
  const dx = s.x - e.x, dz = s.z - e.z, d = Math.hypot(dx, dz), past = Math.max(0, d - s.r), reach = 10 / e.zoom ** 0.35;
  const gain = 1 / (1 + (past / (reach * 0.5)) ** 2) * clamp(1 - past / (reach * 2.6), 0, 1);
  // (inside a wide place, it's all round you)
  const side = (dx * e.rightX + dz * e.rightZ) / Math.max(s.r * 1.2, reach);
  return { gain: gain * (s.k ?? 1), pan: clamp(side, -1, 1) * 0.75, dull: clamp(past / (reach * 2.4), 0, 0.8) };
}
/** Single things want a close view; places carry further. */
const THING: Partial<Record<Kind, true>> = { shishi: true, tsukubai: true, fire: true, mill: true, wheel: true };
const closeness = (z: number) => clamp((z - 1) / 2.2, 0, 1);
/** How much of a place's or a thing's sound the zoom lets through. */
export const nearness = (e: Ear, kind: Kind | 'air') => (THING[kind as Kind] ? 0.18 + 0.82 * closeness(e.zoom) : 0.5 + 0.5 * closeness(e.zoom));

/** Every loop's level at the ear. */
export function loops(e: Ear, sources: readonly Source[], w: When): Map<string, Level> {
  const out = new Map<string, Level>(), many = new Map<string, { most: number; sum: number; pan: number; dull: number }>(), near = closeness(e.zoom);
  const put = (id: string, l: Level, k: number) => {
    const g = l.gain * k; if (g < 0.004) return;
    // several of a kind make one sound: as loud as the nearest (louder for being many), from where most of it is
    const o = many.get(id) ?? many.set(id, { most: 0, sum: 0, pan: 0, dull: 0 }).get(id)!, e = g * g;
    o.most = Math.max(o.most, g); o.sum += e; o.pan += l.pan * e; o.dull += l.dull * e;
  };
  const dark = w.hour === 'night', dim = dark || w.hour === 'dusk', still = w.sky === 'snow' ? 0.45 : 1, bare = (s: Source) => (w.season === 'winter' ? 0.3 + 0.7 * (s.ever ?? 0.2) : 1);
  const blown = (x: number, z: number) => (w.sky !== 'wind' ? 1 : w.gust ? 1.1 + 1.6 * w.gust(x, z) : 1.9);
  const all = (gain: number): Level => ({ gain, pan: 0, dull: 0 });
  const frogs = (l: Level, k: number) => { if ((w.season === 'summer' || w.season === 'spring') && dim) put('frogs', l, k * (w.season === 'spring' ? 0.6 : 1) * (w.sky === 'rain' ? 1.2 : 1)); };
  let within = 0, trees = 0;
  for (const s of sources) {
    const l = hear(e, s), k = nearness(e, s.kind);
    if (s.kind === 'forest' || s.kind === 'village') within = Math.max(within, l.gain);
    if (s.kind === 'forest') trees = Math.max(trees, l.gain);
    switch (s.kind) {
      case 'forest':
        put('forest', l, k * bare(s) * still * blown(s.x, s.z));
        if (w.season === 'summer' && w.hour === 'day' && w.sky !== 'rain') put('minmin', l, k * 0.85);
        break;
      case 'bamboo': put('bamboo', l, k * still * blown(s.x, s.z)); break;
      case 'brook': put('brook', l, k * (w.sky === 'rain' ? 1.2 : 1) * (w.season === 'winter' ? 0.7 : 1)); break;
      case 'fall': put('fall', l, k); break;
      case 'pond': put('pond', l, k * (w.season === 'winter' ? 0.4 : 1)); if (w.sky === 'rain') put('rainWater', l, k); frogs(l, k * 0.7); break;
      case 'paddy':
        if (w.season !== 'winter') put('paddy', l, k * (w.season === 'autumn' ? 0.3 : 1));
        if (w.sky === 'rain' && w.season !== 'winter') put('rainWater', l, k * 0.8);
        frogs(l, k);
        break;
      case 'village': if (!dim && w.sky !== 'rain') put('villageDay', l, k * (w.sky === 'snow' ? 0.5 : w.sky === 'wind' ? 0.7 : 1)); if (w.sky === 'rain') put('rainRoof', l, k); break;
      case 'roof': if (w.sky === 'rain') put('rainRoof', l, k); break;
      case 'shrine': put('shrineHush', l, k); break;
      case 'mill': if (w.season !== 'winter') put('mill', l, k * (dark ? 0.5 : 1)); break;
      case 'wheel': if (w.season !== 'winter') put('wheel', l, k * (dark ? 0.6 : 1)); break;
      case 'tsukubai': put('suikin', l, k); break;
      case 'fire': if (w.sky !== 'rain') put('fireLoop', l, k); break;
      case 'shishi': break;
    }
  }
  // the air everywhere
  put('breeze', all(1), (w.sky === 'wind' ? 0.3 + 0.2 * blown(e.x, e.z) : 0.85 - 0.35 * within) * still * (1.1 - 0.4 * near));
  if (w.sky === 'wind') put('gale', all(1), (0.9 - 0.25 * near) * (w.gust ? 0.65 + 0.6 * w.gust(e.x, e.z) : 1));
  if (w.sky === 'rain') put('rainLeaves', all(1), 0.65 + 0.3 * trees);
  if (w.sky === 'snow') put('snow', all(1), 1);
  if (dark && w.sky !== 'rain') { if (w.season === 'autumn') { put('suzumushi', all(1), 0.7 * (1 - 0.4 * within)); put('koorogi', all(1), 0.55); } if (w.season === 'summer') put('koorogi', all(1), 0.6); }
  // (many a little apart add up, but never to much more than one that's all round you)
  for (const [id, o] of many) { const g = o.most * (1.8 - 0.8 * o.most * o.most / o.sum); out.set(id, { gain: g / (1 + (g / 1.3) ** 4) ** 0.25, pan: o.pan / o.sum, dull: o.dull / o.sum }); }
  return out;
}

/** The time, season and weather as the game has them: an hour of 24, and how much of each weather there is (0..1). */
export interface Now { hour: number; season: SeasonName; rain: number; snow: number; gale: number; gust?: (x: number, z: number) => number }
/** When each part of the day is at its fullest from and to; between, one turns into the next. */
const DAY: readonly [Hour, number, number][] = [['night', -4, 4.2], ['dawn', 5.2, 7], ['day', 8, 16.5], ['dusk', 17.5, 19], ['night', 20, 28.2]];
function parts(hour: number): [Hour, number][] {
  for (let i = 0; i < DAY.length; i++) {
    const [h, a, b] = DAY[i], next = DAY[i + 1];
    if (hour >= a && hour <= b) return [[h, 1]];
    if (next && hour > b && hour < next[1]) { const k = (hour - b) / (next[1] - b); return [[h, 1 - k], [next[0], k]]; }
  }
  return [['night', 1]];
}
/** The part of the day and the weather it mostly is. */
export function mostly(n: Now): When {
  const p = parts(n.hour), top = Math.max(n.rain, n.snow, n.gale);
  return { season: n.season, hour: p.reduce((a, b) => (b[1] > a[1] ? b : a))[0], sky: top < 0.5 ? 'clear' : top === n.rain ? 'rain' : top === n.snow ? 'snow' : 'wind', clock: n.hour, gust: n.gust };
}
/** Every loop's level at the ear, one part of the day and one weather turning gradually into the next. */
export function around(e: Ear, sources: readonly Source[], n: Now): Map<string, Level> {
  const wet = n.rain + n.snow + n.gale, over = Math.max(1, wet), skies: [Sky, number][] = [['rain', n.rain / over], ['snow', n.snow / over], ['wind', n.gale / over], ['clear', Math.max(0, 1 - wet)]];
  const out = new Map<string, Level>();
  for (const [hour, a] of parts(n.hour)) for (const [sky, b] of skies) {
    const k = a * b; if (k < 0.001) continue;
    for (const [id, l] of loops(e, sources, { season: n.season, hour, sky, gust: n.gust })) {
      const g = l.gain * k, o = out.get(id) ?? out.set(id, { gain: 0, pan: 0, dull: 0 }).get(id)!;
      o.gain += g; o.pan += l.pan * g; o.dull += l.dull * g;
    }
  }
  for (const o of out.values()) { o.pan /= o.gain; o.dull /= o.gain; }
  return out;
}

/** Sounds that come now and then: what, from where (a kind of place, or anywhere), and how often (seconds between). */
export interface Call {
  id: string; from: Kind | 'air'; every: [number, number]; gain?: number; when(w: When): boolean;
  /** Only from places like this. */ of?(s: Source): boolean;
  /** It comes a little after its time begins (it's rare, or its time is short). */ soon?: true;
  /** It comes the oftener the harder a gust blows there. */ gusty?: true;
}
export const CALLS: readonly Call[] = [
  { id: 'sparrow', from: 'village', every: [5, 13], when: (w) => (w.hour === 'day' || w.hour === 'dawn') && w.sky !== 'rain' },
  { id: 'uguisu', from: 'forest', every: [9, 22], when: (w) => w.season === 'spring' && (w.hour === 'dawn' || w.hour === 'day') && w.sky === 'clear' },
  { id: 'kite', from: 'air', every: [25, 60], when: (w) => w.hour === 'day' && (w.sky === 'clear' || w.sky === 'wind') },
  { id: 'crow', from: 'air', every: [16, 40], when: (w) => w.hour === 'dusk' && w.sky !== 'rain' },
  { id: 'higurashi', from: 'forest', every: [6, 13], when: (w) => w.season === 'summer' && (w.hour === 'dusk' || w.hour === 'dawn') && w.sky !== 'rain' },
  { id: 'owl', from: 'forest', every: [18, 45], when: (w) => w.hour === 'night' && w.sky !== 'rain' },
  { id: 'nightWatch', from: 'village', every: [22, 50], soon: true, when: (w) => w.hour === 'night', of: (s) => (s.k ?? 1) > 0.55 },
  { id: 'suzu', from: 'shrine', every: [16, 38], when: (w) => w.hour !== 'night', of: (s) => s.open ?? true },
  { id: 'kagura', from: 'shrine', every: [40, 80], soon: true, when: (w) => w.season === 'autumn' && w.hour === 'day', of: (s) => (s.open ?? true) && (s.feast ?? 1) >= 1 },
  { id: 'furin', from: 'shrine', every: [3, 9], gusty: true, when: (w) => w.season === 'summer' && w.sky !== 'rain', of: (s) => s.chimes ?? true },
  { id: 'bonsho', from: 'air', every: [45, 90], gain: 0.8, soon: true, when: (w) => w.hour === 'dusk' },
  { id: 'taiko', from: 'air', every: [30, 60], gain: 0.5, soon: true, when: (w) => w.season === 'summer' && w.hour === 'night' && w.sky === 'clear' && (w.clock ?? 21) > 12 && (w.clock ?? 21) < 23 },
  // (autumn's festival, at a shrine with houses round it)
  { id: 'taiko', from: 'shrine', every: [30, 60], gain: 0.9, soon: true, when: (w) => w.season === 'autumn' && (w.hour === 'dusk' || (w.hour === 'night' && (w.clock ?? 0) > 12 && (w.clock ?? 0) < 22)) && w.sky !== 'rain', of: (s) => (s.feast ?? 0) >= 1 },
  // (seven seconds, as the model tips)
  { id: 'shishi', from: 'shishi', every: [7, 7], when: (w) => w.season !== 'winter' },
];
/** Where one comes from this time: any place of its kind within hearing, the nearer the likelier. */
export function callLevel(e: Ear, sources: readonly Source[], c: Call, rnd: () => number = Math.random): (Level & { at?: Source }) | null {
  if (c.from === 'air') return { gain: 0.8, pan: (rnd() - 0.5) * 1.2, dull: 0.25 };
  const near = sources.filter((s) => s.kind === c.from && (!c.of || c.of(s))).map((s) => ({ ...hear(e, s), at: s })).filter((l) => l.gain >= 0.02), all = near.reduce((a, l) => a + l.gain ** 2, 0);
  if (!near.length) return null;
  let u = rnd() * all; const at = near.find((l) => (u -= l.gain ** 2) <= 0) ?? near[near.length - 1];
  return { ...at, gain: at.gain * nearness(e, c.from) };
}

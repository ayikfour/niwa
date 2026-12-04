import type { SoundEngine } from './engine';
import { SONG_LIST } from './list';
import { SONGS, Stream } from './stream';

/** What the island is like now: the music suits it. `hour` 0..24; `pace` the hours that go by in a second. */
export interface Mood { hour: number; season: 'spring' | 'summer' | 'autumn' | 'winter'; sky: 'clear' | 'rain' | 'snow' | 'wind'; pace?: number }

interface Place { /** How well it suits the hour: [hour, how well] points round the clock, with straight lines between. */ hours: [number, number][]; /** …and times how much for a season or a sky it's more or less at home in (1 if not said). */ season?: Partial<Record<Mood['season'], number>>; sky?: Partial<Record<Mood['sky'], number>> }
/**
 * Where each song belongs. The four of the day (First light, Planting song, Homeward, Moon well) tell its hours; the
 * others come between them, and to the front when it's their weather: Veranda to sit out the rain, Drifting for the
 * snow and a wet night, Terraces for the harvest, Lantern road for the festival months' evenings.
 */
const PLACES: Record<string, Place> = {
  firstLight: { hours: [[0, 0.06], [3.5, 0.12], [5.5, 0.9], [7, 1], [9, 0.95], [11, 0.5], [13, 0.2], [18, 0.06]], season: { spring: 1.3, summer: 1.05, autumn: 0.9, winter: 0.9 }, sky: { rain: 0.35, snow: 0.4, wind: 1.1 } },
  plantingSong: { hours: [[0, 0.02], [6, 0.1], [8, 0.55], [10, 1], [14, 1], [16, 0.5], [18, 0.12], [20, 0.02]], season: { spring: 1.15, summer: 1.3, autumn: 0.95, winter: 0.35 }, sky: { rain: 0.4, snow: 0.15, wind: 1.1 } },
  homeward: { hours: [[0, 0.1], [5, 0.04], [11, 0.12], [14, 0.5], [16, 0.95], [18.5, 1], [20, 0.75], [22, 0.45]], season: { spring: 0.95, summer: 0.9, autumn: 1.35, winter: 1.05 }, sky: { rain: 0.8, snow: 0.55, wind: 1.15 } },
  moonWell: { hours: [[0, 1], [3.5, 0.95], [5.5, 0.3], [8, 0.04], [16, 0.03], [19, 0.4], [21, 1]], season: { summer: 1.05, autumn: 1.25, winter: 0.95 }, sky: { rain: 0.5, snow: 0.55, wind: 0.85 } },
  veranda: { hours: [[0, 0.1], [5, 0.2], [8, 0.4], [12, 0.45], [15, 0.5], [18, 0.4], [21, 0.15]], season: { spring: 1.15, winter: 1.1 }, sky: { rain: 2.4, snow: 1.05, wind: 0.8 } },
  terraces: { hours: [[0, 0.03], [7, 0.1], [10, 0.4], [13, 0.5], [16, 0.5], [18, 0.2], [20, 0.04]], season: { summer: 1.1, autumn: 1.7, winter: 0.5 }, sky: { rain: 0.35, snow: 0.2, wind: 1.3 } },
  lanterns: { hours: [[0, 0.2], [4, 0.04], [9, 0.05], [15, 0.1], [18, 0.5], [21, 0.55], [23, 0.35]], season: { spring: 0.9, summer: 1.9, autumn: 1.3, winter: 0.6 }, sky: { rain: 0.5, snow: 0.5 } },
  drifting: { hours: [[0, 0.5], [4, 0.5], [7, 0.13], [12, 0.1], [17, 0.15], [20, 0.3], [22, 0.45]], season: { winter: 1.2 }, sky: { rain: 2.2, snow: 5 } },
};
export function suits(id: string, m: Mood): number {
  const { hours: p, season, sky } = PLACES[id] ?? { hours: [[0, 0.5]] }, h = ((m.hour % 24) + 24) % 24;
  let k = p.length - 1; while (k > 0 && p[k][0] > h) k--;
  const [a, va] = p[k], [b, vb] = p[k + 1] ?? [24 + p[0][0], p[0][1]], v = b > a ? va + (vb - va) * (h - a) / (b - a) : va;
  return v * (season?.[m.season] ?? 1) * (sky?.[m.sky] ?? 1);
}
/** …next to the song that suits best (0..1). */
export const fits = (id: string, m: Mood) => suits(id, m) / Math.max(...SONGS.map((s) => suits(s.id, m)));
/** The next song: one that suits, never the last again, and not often the one before it. */
export function choose(m: Mood, played: readonly string[], random: () => number = Math.random): string {
  const w = SONGS.map((s) => suits(s.id, m) ** 2 * (s.id === played.at(-1) ? 0 : s.id === played.at(-2) ? 0.45 : 1));
  let x = random() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0 && w[i] > 0) return SONGS[i].id; }
  return SONGS[w.indexOf(Math.max(...w))].id;
}
/** Whether the island was changed in these `secs` (its sky, its season, or the clock put forward or back), rather than time going by. */
export const turned = (a: Mood, b: Mood, secs: number) => a.sky !== b.sky || a.season !== b.season || Math.abs(((b.hour - a.hour - (b.pace ?? 0) * secs + 36) % 24) - 12) > 0.15;

/** Seconds a song's last bar and the next one's first go together: the last chord rings on into it. */
const LAP = 1.6;
/** How long before a song's end the next is made ready (seconds). */
const AHEAD = 30;
/** A song is chosen for the middle of itself, about this far on (seconds). */
const MIDDLE = 75;
/** When the island changes: how long it must stay so (seconds), and how ill a song must then suit it (0..1) to make way. */
const SETTLE = 1.5;
export const ILL = 0.5;
/** Crossing from one song to another: the new one begins on a bar of the old at least this far on (on its next beat, when it's asked for), and the old one's gone this long after. */
const CROSS = 2, TAIL = 2.6;

/** What the music's doing, for the interface. `id`: what's playing, or coming in (`coming`). */
export interface Playing { id: string | null; coming: boolean; paused: boolean; at: number; of: number }

/**
 * The island's music: a song that suits the hour, season and sky, then straight on to another; or the one the player
 * picked, over and over, whatever the island does. Songs play out (the day turning doesn't cut one off), but when the
 * weather, season or clock is changed and what's playing no longer suits, the next comes in as it goes off into the
 * distance, on one of its bars. They wait with everything else while the sound's asleep. They're streamed, the next
 * one's beginning fetched before it's needed (the first song's before there's anything to play it on).
 */
export function createMusic(mood: () => Mood, picked: string | null = null) {
  const played: string[] = [];
  let engine: SoundEngine | null = null, begun = false, now: Stream | null = null, going: Stream[] = [], due: Stream | null = null, wait = 0, silent = false, paused = false;
  let was: Mood | null = null, wasAt = 0, turnedAt = -1, /** On to what's due, as soon as it can be (and only if the island's still as it was, when it's for that). */ change: 'mood' | 'asked' | null = null;
  if (picked && !SONGS.some((s) => s.id === picked)) picked = null;
  const soon = (): Mood => { const m = mood(); return { ...m, hour: m.hour + (m.pace ?? 0) * MIDDLE }; };
  const drop = () => { due?.end(); due = null; };
  const prepare = (id = picked ?? choose(soon(), played), told?: (k: number) => void) => {
    drop(); going = going.filter((o) => o.playing);
    const d = due = new Stream(SONGS.find((s) => s.id === id)!, told);
    return d.loaded.catch((e) => { console.warn('No music:', e); if (due === d) { drop(); wait = (engine?.ctx.currentTime ?? 0) + 8; played.push(d.song.id); } });
  };
  const start = (d: Stream, delay: number, swell = 0) => {
    if (now) { const p = now; going.push(p); if (p.left < LAP + 1) setTimeout(() => p.end(), 8000); } // (its last chord rings on)
    now = d; due = null; change = null;
    played.push(d.song.id); if (played.length > 4) played.shift();
    d.start(engine!, delay, swell).catch((e) => { console.warn('No music:', e); if (now === d) now = null; });
    wait = engine!.ctx.currentTime + delay + 2;
  };
  const cut = (fade: number) => { for (const o of going) o.end(fade); going = []; now?.end(fade); };
  const music = {
    /** Make the first song's beginning ready. */
    prepare: (told?: (k: number) => void) => (due ? Promise.resolve() : prepare(undefined, told)),
    attach(e: SoundEngine) { engine = e; },
    /** From now on there's music. */
    begin(delay = 0.1) { begun = true; if (engine) wait = engine.ctx.currentTime + delay; },
    /** Every quarter second or so. */
    update() {
      const e = engine; if (!e || !begun || e.ctx.state !== 'running') return;
      if (e.faderOf('music') <= 0) { if (!silent) { silent = true; cut(0.8); now = change = null; drop(); } return; }
      silent = false;
      const m = mood(), t = e.ctx.currentTime;
      if (was && turned(was, m, t - wasAt)) turnedAt = t;
      was = m; wasAt = t;
      if (paused) return;
      if (turnedAt >= 0 && t > turnedAt + SETTLE) {
        turnedAt = -1;
        if (!picked && change !== 'asked') {
          if (due && fits(due.song.id, m) < ILL) drop(); // (chosen for how it was)
          change = now?.playing && fits(now.song.id, m) < ILL ? 'mood' : null;
        }
      }
      if (now && !now.playing && t > wait) { now.end(); now = null; } // (it's over, or it never got going)
      const left = now ? now.playing ? now.left : Infinity : 0;
      if (change && now?.playing && left > CROSS + TAIL + 2) {
        // (the new one's beginning is here before the old one goes)
        if (!due) void prepare();
        if (due?.ready) { const p = now, at = change === 'asked' ? p.onAfter(0.6, 1) : p.onAfter(CROSS); p.leave(at + TAIL); start(due, at, TAIL); }
        return;
      }
      if (!due && left < AHEAD && t >= wait) void prepare();
      if (due?.ready && left < LAP + 0.6 && (now || t >= wait)) start(due, Math.max(0.1, left - (now ? LAP : 0)));
    },
    /** The song the player picked (null: what suits the island). */
    get picked() { return picked; },
    /** Play this one until told otherwise; or (null) go by the island again. */
    pick(id: string | null) {
      picked = id;
      if (!id) { if (change === 'asked') { change = null; drop(); } turnedAt = 0; return; }
      music.resume();
      if (now?.playing && now.song.id === id) { change = null; if (due && due.song.id !== id) drop(); return; }
      if (due?.song.id !== id) void prepare(id);
      change = 'asked';
    },
    /** On to another. */
    next() {
      if (picked) { const k = SONG_LIST.findIndex((s) => s.id === picked); music.pick(SONG_LIST[(k + 1) % SONG_LIST.length].id); return; }
      music.resume();
      if (!due) void prepare();
      change = 'asked';
    },
    pause() { if (paused) return; paused = true; for (const o of going) o.end(0.5); going = []; now?.stop(0.5); },
    resume() {
      if (!paused) return; paused = false;
      if (now && engine) { wait = engine.ctx.currentTime + 3; void now.start(engine, 0.1, 0.6).catch(() => {}); }
    },
    get playing(): Playing {
      const p = now, coming = !!due && (!!change || !p), s = p ? 60 / p.song.tempo : 0;
      return { id: silent ? null : coming ? due!.song.id : p?.song.id ?? null, coming, paused, at: p && !coming ? p.beat * s : 0, of: p && !coming ? p.beats * s : 0 };
    },
    get song() { return now?.playing ? now.song.id : null; },
    get beat() { return now?.beat ?? 0; },
    /** Semitones the song playing (or about to) is moved by: touches with a pitch go with it. */
    get key() { return now?.song.key ?? due?.song.key ?? 0; },
    /** What's going on, in a line (for the performance stats). */
    get info() {
      const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`, p = now, next = due ? ` · next ${due.song.label}${due.ready ? '' : '…'}` : '';
      if (!engine || !begun) return `waiting for a click${next}`;
      if (engine.ctx.state !== 'running') return 'asleep'; if (silent) return 'off'; if (paused) return 'paused';
      if (!p?.playing) return `starting${next}`;
      const bar = Math.floor(p.beat / p.song.meter + 0.001), part = [...p.song.sections].reverse().find((q) => q.bar <= bar), s = 60 / p.song.tempo;
      return `${p.song.label}${picked === p.song.id ? ' (picked)' : ''} ${mmss(p.beat * s)} / ${mmss(p.beats * s)} · bar ${Math.min(p.song.bars, bar + 1)}/${p.song.bars} ${part?.name ?? ''}${going.filter((o) => o.playing).map((o) => ` · leaving ${o.song.label}`).join('')}${next}`;
    },
  };
  return music;
}

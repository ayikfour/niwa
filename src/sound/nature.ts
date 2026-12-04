import type { Loop } from './engine';
import { CALLS, around, callLevel, hear, mostly, nearness, type Ear, type Now, type Source } from './scape';

/** What's around the view: where it's heard from, the land's places, the hour and the weather. */
export interface View extends Now { ear: Ear; /** Nothing new starts (a film's being made). */ held: boolean; land(): Source[] }
export interface Player {
  loop(id: string): Loop;
  /** `delay`: in so many seconds; `late`: how late it may still come. */
  hit(id: string, o: { gain: number; pan: number; dull: number; delay?: number; late?: number }): void;
  /** It'll be wanted soon. */
  make(id: string): void;
  muffle(v: number): void;
  drop(id: string): void;
  /** Is this sound wanted now (what's on a fader that's all the way down isn't)? */
  has(id: string): boolean;
}
/** Seconds between readings of the land; that a loop stays after it's last heard, and is kept ready after that; to come in by. */
const READ = 2.5, STAY = 6, KEEP = 30, RISE = 5;
/** Too quiet to start for, and (below this) to go on for. */
const HEARD = 0.02, GONE = 0.008;
/** Two calls are never closer together than this (seconds). */
const APART = 1.1;
/** How long ahead a call's made ready and a tipping tube's knock is set (seconds), and how long the takes are kept. */
const AHEAD = 8, SET = 0.6, TAKES = 100;

/**
 * Nature in the game: loops that follow the view, and calls now and then. Seconds come from outside, as does all else.
 * `film`: for a short film (full from its first frame, the land read more often, and something to hear call soon).
 */
export function createNature(p: Player, view: () => View, rnd: () => number = Math.random, film = false) {
  const on = new Map<string, { loop: Loop; seen: number; was: [number, number, number] }>(), spare = new Map<string, number>(), kept = new Map<string, number>(), calls = CALLS.filter((c) => c.id !== 'shishi').map((c) => ({ c, due: 0, was: false }));
  let sources: Source[] = [], read = -Infinity, began = -Infinity, at = 0, ticked = 0, going = false, called = -Infinity, snow = -1, doused: number[] = [], tipped = new Map<string, number>();
  let top: [string, number][] = [];
  const wait = (c: (typeof CALLS)[number], first = false) => (first ? (film ? 0.3 + rnd() * c.every[0] * 0.5 : 2 + rnd() * c.every[1] * 0.6) : c.every[0] + rnd() * (c.every[1] - c.every[0]));
  /** A sound that comes now and then is wanted, or soon will be: it's made, and kept a while. */
  const keep = (id: string, now: number) => { if (!kept.has(id)) p.make(id); kept.set(id, now); };
  /** The tubes tipping next: each is heard as it's seen to move. */
  const tips = (v: View, now: number, up: number) => {
    for (const s of sources) {
      if (!s.tips) continue;
      const l = hear(v.ear, s), g = l.gain * nearness(v.ear, 'shishi'); if (g < 0.02 || !p.has('shishi')) continue;
      keep('shishi', now);
      const inn = s.tips(), key = `${s.x},${s.z}`, at = now + inn;
      if (inn > SET || Math.abs(at - (tipped.get(key) ?? -9)) < 1) continue;
      tipped.set(key, at); p.hit('shishi', { gain: g * up, pan: l.pan, dull: l.dull, delay: inn, late: 0.05 });
    }
  };
  return {
    get going() { return going; },
    /** Now and then (a few times a second). */
    update(now: number) {
      const v = view(); at = now;
      if (!going) { going = true; began = now; for (const k of calls) k.due = now + wait(k.c, true); }
      const since = Math.min(1, now - ticked); ticked = now;
      if (v.held) return;
      if (now - read >= (film ? 0.4 : READ)) { read = now; sources = v.land(); }
      const up = film ? 1 : Math.min(1, Math.max(0.05, (now - began) / RISE));
      tips(v, now, up);
      if (v.rain > 0.02 && sources.some((s) => s.kind === 'fire' && hear(v.ear, s).gain > 0.1)) keep('hiss', now);
      const want = around(v.ear, sources, v);
      for (const [id, l] of want) {
        if (!p.has(id)) continue;
        let o = on.get(id);
        if (!o) { if (l.gain < HEARD) continue; spare.delete(id); on.set(id, o = { loop: p.loop(id), seen: now, was: [-1, 0, 0] }); }
        if (l.gain >= GONE) o.seen = now;
        const g = l.gain < GONE ? 0 : l.gain * up, w = o.was;
        if (Math.abs(g - w[0]) > 0.004 || Math.abs(l.pan - w[1]) > 0.01 || Math.abs(l.dull - w[2]) > 0.01 || (g === 0 && w[0] !== 0)) { o.was = [g, l.pan, l.dull]; o.loop.set(g, l.pan, l.dull, 0.9); }
      }
      for (const [id, o] of on) {
        if (!want.has(id) && o.was[0] !== 0) { o.was[0] = 0; o.loop.set(0, o.was[1], o.was[2], 0.9); }
        if (now - o.seen > STAY) { o.loop.stop(0.6); on.delete(id); spare.set(id, now); }
      }
      for (const [id, since] of spare) if (now - since > KEEP) { p.drop(id); spare.delete(id); }
      const s = v.snow * 0.5; if (Math.abs(s - snow) > 0.02) p.muffle(snow = s);
      top = [...on].map(([id, o]): [string, number] => [id, o.was[0]]).filter((x) => x[1] > 0.02).sort((a, b) => b[1] - a[1]);
      const when = mostly(v);
      for (const k of calls) {
        const { c } = k, is = p.has(c.id) && c.when(when);
        if (is && !k.was && c.soon) k.due = Math.min(k.due, now + 3 + rnd() * 7);
        k.was = is;
        const blown = is && c.gusty && v.gale > 0.05 ? v.gale * Math.max(0, ...sources.filter((s) => s.kind === c.from && hear(v.ear, s).gain > 0.05).map((s) => v.gust?.(s.x, s.z) ?? 0.5)) : 0;
        k.due -= since * 5 * blown;
        if (is && k.due - now < AHEAD && (c.from === 'air' || sources.some((s) => s.kind === c.from && hear(v.ear, s).gain >= 0.03 && (!c.of || c.of(s))))) keep(c.id, now);
        if (now < k.due) continue;
        if (now - called < APART) { k.due = now + APART; continue; }
        k.due = now + wait(c);
        if (!is) continue;
        const l = callLevel(v.ear, sources, c, rnd); if (!l || l.gain < 0.03) continue;
        called = now; p.hit(c.id, { gain: l.gain * (c.gain ?? 1) * up * (c.gusty ? 0.7 + 0.5 * blown : 1), pan: l.pan, dull: l.dull });
      }
      for (const [id, last] of kept) if (now - last > TAKES) { p.drop(id); kept.delete(id); }
    },
    /** A fire there's put out by the rain. */
    douse(x: number, z: number) {
      if (!going) return;
      const v = view(); if (v.held || !p.has('hiss')) return;
      // (a few at once are enough: not a whole row of torches)
      doused = doused.filter((t) => at - t < 2); if (doused.length >= 4) return;
      const l = hear(v.ear, { kind: 'fire', x, z, r: 0.5 }), g = l.gain * nearness(v.ear, 'fire'); if (g < 0.03) return;
      keep('hiss', at); p.hit('hiss', { gain: g, pan: l.pan, dull: l.dull, delay: doused.length * 0.25 + rnd() * 0.3, late: 1.5 }); doused.push(at);
    },
    /** Off: everything's let go (it comes in again gently). */
    stop() { if (!going) return; going = false; for (const [id, o] of on) { o.loop.stop(0.5); spare.set(id, at); } on.clear(); for (const id of kept.keys()) kept.set(id, at - TAKES * 0.7); top = []; read = -Infinity; },
    /** Is this sound in use, or kept ready? */
    uses(id: string) { return on.has(id) || spare.has(id) || kept.has(id); },
    /** What's heard, loudest first. */
    get heard(): readonly [string, number][] { return top; },
    get sources(): readonly Source[] { return sources; },
  };
}
export type Nature = ReturnType<typeof createNature>;

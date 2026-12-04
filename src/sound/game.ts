import { onFeel } from '../ui/feel';
import type { Mood, Playing, createMusic } from './bgm';
import { createHands } from './hands';
import type { FilmClip, FilmEar } from './score';
import type { Nature, View } from './nature';
import { keepSound, readSound, volume } from './settings';
import { BUSES } from './mix';
import type { Bus, Loop, SoundEngine } from './engine';
import type { Renders } from './renders';

/** Touch sounds in the order they're made ready: the interface's first, as they'll be wanted first. */
const FIRST = ['tick', 'open', 'close', 'tool', 'pick', 'step', 'deny', 'undo', 'season'];

/** Touches that play a note or a chord of it: they go with the music's key. */
const IN_KEY = new Set(['open', 'close', 'step', 'season']);

/**
 * The game's sound. Its code and the worker that makes the sounds load once the island is up and idle; it starts
 * with the player's first click or key, as browsers require. Until then, and while it's off, nothing is heard.
 */
export function createGameSound(mood: () => Mood, o: { /** The music waits to be begun (the entrance does). */ wait: boolean; /** How much of what's needed to begin has been made (0..1). */ progress?: (k: number) => void; /** What's around the view. */ view: () => View }) {
  const set = readSound();
  let lib: typeof import('./engine') | null = null, renders: Renders | null = null, engine: SoundEngine | null = null, music: ReturnType<typeof createMusic> | null = null, filmLib: typeof import('./film') | null = null, keepTimer = 0, letGo = 0, nature: Nature | null = null;
  const hands = createHands({
    // (a sound still being made when it's wanted is let go: late is worse than quiet)
    hit: (id, o) => { if (engine && set.master) void engine.hit(id, { ...o, rate: (o.rate ?? 1) * (IN_KEY.has(id) ? 2 ** ((music?.key ?? 0) / 12) : 1), late: id === 'season' ? 1 : 0.12 }); },
    loop: (id): Loop | null => (engine && set.master ? engine.loop(id) : null),
  });
  onFeel((w, at) => hands.ui(w, at));

  let sleep = 0;
  /** Off or out of sight: faded out, then put to sleep (it costs nothing). */
  const quiet = () => {
    const e = engine; if (!e) return;
    const off = !set.master || document.hidden;
    clearTimeout(sleep); e.volume(off ? 0 : set.master);
    if (off) sleep = window.setTimeout(() => void e.ctx.suspend(), 700); else e.wake();
  };
  const loaded = new Promise<void>((go) => { if ('requestIdleCallback' in window) requestIdleCallback(() => go(), { timeout: 600 }); else setTimeout(go, 300); }).then(async () => {
    const [e, b, r, t, n, f] = await Promise.all([import('./engine'), import('./bgm'), import('./renders'), import('./touch'), import('./nature'), import('./film')]);
    lib = e; filmLib = f; renders = new r.Renders(); music = b.createMusic(mood, set.song ?? null);
    const { SOUNDS, TUNING } = await import('./tuning');
    nature = n.createNature({
      loop: (id) => engine!.loop(id, undefined, 1.5), hit: (id, w) => void engine!.hit(id, { late: 2, ...w, /* (what's set ahead is set so it's heard then) */ delay: Math.max(0, (w.delay ?? 0) - (engine!.ctx.outputLatency || 0)) }),
      make: (id) => { for (let k = 0; k < SOUNDS[id].takes; k++) void renders!.sound(id, k, TUNING.sounds[id] ?? {}, r.SOON); },
      muffle: (v) => { engine!.muffle('nature', v); engine!.muffle('village', v); }, drop: (id) => engine!.drop(id), has: (id) => volume(set, e.BUS_OF[SOUNDS[id].group]) > 0,
    }, o.view);
    if (!o.wait) music.begin();
    void renders.room();
    const make = (id: string, when: number) => Array.from({ length: t.TOUCH[id].takes }, (_, k) => renders!.sound(id, k, TUNING.sounds[id] ?? {}, when));
    // (how far it's got: the touches as three parts, the song as one)
    let a = 0; const part = [0, 0], told = () => o.progress?.((3 * part[0] + part[1]) / 4);
    const touches = FIRST.flatMap((id) => make(id, r.NOW)); for (const p of touches) void p.then(() => { part[0] = ++a / touches.length; told(); });
    const first = Promise.all(touches);
    // (then the first song's beginning, and the rest of the touches after that)
    const song = set.master && volume(set, 'music') ? music.prepare((k) => { part[1] = k; told(); }) : Promise.resolve();
    for (const id of Object.keys(t.TOUCH)) if (!FIRST.includes(id)) make(id, r.SOON);
    await Promise.all([first, song]);
  });
  loaded.catch((err) => console.warn('No sound:', err));

  /** What's around the view, once through the entrance, while it can be heard. */
  const around = () => {
    if (!nature || !engine) return;
    if (o.wait || !set.master || document.hidden || !(volume(set, 'nature') || volume(set, 'village'))) nature.stop(); else if (engine.ctx.state === 'running') nature.update(engine.ctx.currentTime);
  };
  /** On a click or key: the sound may start (or start again). */
  const wake = () => {
    if (!lib || !renders || !music) return;
    if (!engine) {
      engine = new lib.SoundEngine(renders);
      for (const b of lib.BUSES) engine.fader(b, volume(set, b));
      quiet();
      const m = music; m.attach(engine); if (!o.wait) m.begin(0.2);
      setInterval(() => { m.update(); around(); }, 250);
    }
    if (set.master) engine.wake();
  };
  for (const ev of ['pointerdown', 'pointerup', 'keydown']) addEventListener(ev, wake, { capture: true, passive: true });
  document.addEventListener('visibilitychange', quiet);

  // any button of the interface ticks, unless what it does has a sound of its own
  document.addEventListener('click', (e) => {
    const b = (e.target as Element).closest?.('button');
    if (b && !b.disabled && b.closest('.dock-bar, .panel, .menu, .pick, .corner, .tray, .print')) hands.ui('tick');
  }, true);

  const keep = () => { clearTimeout(keepTimer); keepTimer = window.setTimeout(() => keepSound(set), 300); };
  const heard = new Set<() => void>();
  return {
    hands,
    get master() { return set.master; },
    /** 0 is off. */
    setMaster(v: number) {
      if (v === set.master) return;
      const was = set.master; set.master = v;
      keep(); if (!was || !v) quiet(); else engine?.volume(v);
      heard.forEach((f) => f());
    },
    /** The master was let go at `set.master`: where unmuting goes back to (not to somewhere on the way down, nor to next to nothing). */
    masterSet() { if (set.master >= 0.05) set.last = set.master; keep(); },
    /** Off, or back to where it was. */
    toggle() { if (set.master) this.masterSet(); this.setMaster(set.master ? 0 : set.last); },
    volume: (b: Bus) => volume(set, b),
    setVolume(b: Bus, v: number) { set.vol[b] = v; keep(); engine?.fader(b, v); },
    /** A taste of one fader's sounds, to set it by (the master's: the loudest of them). */
    async taste(of: Bus | 'master') {
      const e = engine; if (!e || !set.master) return;
      if (music?.song && (of === 'music' || of === 'master')) return; // (it's playing: they hear it)
      const b = of === 'master' ? [...lib!.BUSES].sort((x, y) => volume(set, y) - volume(set, x))[0] : of;
      if (b === 'touch') void e.hit('small');
      else if (b === 'nature') void e.hit('uguisu');
      else if (b === 'village') void e.hit('furin');
      else for (const [k, midi] of [62, 69, 74].entries()) { const buf = await e.note('koto', { midi, v: 0.5 }), s = e.ctx.createBufferSource(), g = e.ctx.createGain(); s.buffer = buf; g.gain.value = 0.5; s.connect(g).connect(e.input('music')); s.start(e.ctx.currentTime + k * 0.16); s.onended = () => g.disconnect(); }
    },
    onChange(f: () => void) { heard.add(f); },
    get music() { return music; },
    /** Play a song until told otherwise (null: what suits the island). */
    pick(id: string | null) { set.song = id ?? undefined; keep(); music?.pick(id); heard.forEach((f) => f()); },
    /** On to another song (one that suits, or the next in the list after the one picked). */
    next() { music?.next(); if (set.song) { set.song = music?.picked ?? set.song; keep(); } heard.forEach((f) => f()); },
    get picked() { return set.song ?? null; },
    get playing(): Playing & { off: boolean } { const p = music?.playing ?? { id: null, coming: true, paused: false, at: 0, of: 0 }; return { ...p, off: !set.master || !volume(set, 'music') }; },
    hold(on: boolean) { if (on) music?.pause(); else music?.resume(); heard.forEach((f) => f()); },
    /** Through the entrance: a sweep of strings, and the music comes in under it. */
    enter() { o.wait = false; wake(); hands.welcome(); music?.begin(0.9); },
    /** What the music's doing, in a line. */
    get info() { return !set.master ? 'muted' : music?.info ?? 'loading'; },
    /** Writes down what a film of the island would hear (null: the sound isn't here yet). */
    ear(): FilmEar | null { return filmLib?.createFilmEar(o.view, mood()) ?? null; },
    /** The song that goes with clips. */
    songOf(clips: readonly FilmClip[]) { const m = clips.find((c) => c.score)?.score?.mood; return m && filmLib ? filmLib.songFor(m, set.song ?? null, music?.song ?? null) : null; },
    /** The sound of clips, one after another, as the faders are (one that's all the way down is as it was tuned); null when they've none. */
    async film(clips: readonly FilmClip[], song: string | null): Promise<AudioBuffer | null> {
      await loaded;
      const r = renders, f = filmLib; if (!r || !f || !clips.some((c) => c.score)) return null;
      const { TUNING, SOUNDS } = await import('./tuning'), faders = Object.fromEntries(BUSES.map((b) => [b, volume(set, b) || TUNING.faders[b]])) as Record<Bus, number>;
      clearTimeout(letGo);
      try { return await f.mixFilm(clips, { song, faders }, r); } finally {
        // (what only the film needed is let go, once it's had time to be made again with another song)
        const used = new Set(clips.flatMap((c) => c.score?.lines.flatMap((l) => ('id' in l ? [l.id] : [])) ?? []));
        letGo = window.setTimeout(() => { for (const id of used) if (!nature?.uses(id) && BUSES.indexOf(lib!.BUS_OF[SOUNDS[id].group]) < BUSES.indexOf('touch')) r.drop(id); }, 45000);
      }
    },
    /** A film's own sound is being heard: the island's steps aside. */
    aside(on: boolean) { engine?.aside(on); },
    /** The rain puts a fire out there. */
    douse(x: number, z: number) { nature?.douse(x, z); },
    /** What of nature is heard, in a line. */
    get natureInfo() { return nature?.heard.map(([id, g]) => `${id} ${Math.round(g * 100)}`).join(' · ') || 'quiet'; },
    get nature() { return nature; },
    get engine() { return engine; },
    loaded,
  };
}
export type GameSound = ReturnType<typeof createGameSound>;

import { ITEMS } from '../objects/catalog';
import type { Vector2, Vector3 } from 'three';
import type { ThumbId } from '../render/thumbs';
import type { History } from '../tools/history';
import { WORLD_TOOLS, type Tools, type ToolId } from '../tools/tools';
import type { SeasonName } from '../world/seasons';
import type { Clock } from '../world/sky';
import type { WeatherKind } from '../world/weather';
import type { GameSound } from '../sound/game';
import type { Score } from '../sound/score';
import { SONG_LIST } from '../sound/list';
import { clampShotZoom, develop, FORMATS, postcardName, SHOT_ZOOMS, shotOf, SIZES, sized, type Format, type Shot } from '../render/postcard';
import { createBuildView } from './buildView';
import { createCaptureView } from './captureView';
import { createPick } from './pick';
import { canFilm, FPS, FREE_MAX, LENGTHS, Reel, secs } from '../render/film';
import type { ThenPoint } from '../world/thenNow';
import { createLensView } from './lensView';
import { keepLens, type Lens } from '../render/lens';
import { createCursorHint } from './cursorHint';
import { act, createDock, DIVIDER, done, type PillSpec } from './dock';
import { feel } from './feel';
import { ICON } from './icons';
import { createKeysView } from './keysView';
import { createMore } from './more';
import { BARS, createMusicView, songName } from './musicView';
import { createPanel } from './panel';
import { createVolume } from './soundView';
import { createSceneView, SEASON_DOT, type SceneHandlers } from './sceneView';
import { hasSize, placesOne, sizeWord, toolLabel, useText } from './usage';
import { SEASONS } from '../world/seasons';

export interface ShellDeps {
  tools: Tools;
  history: History;
  clock: Clock;
  scene: SceneHandlers;
  /** Render these build thumbnails (the build view is showing them). */
  thumbs(canvases: Map<ThumbId, HTMLCanvasElement>): void;
  cancelThumbs(): void;
  /** Clear the island back to meadow (one undo step). */
  reset(): void;
  /** Where a point in the world shows on screen (client pixels). */
  toScreen(p: Vector3): Vector2;
  /** The postcard camera's viewfinder. */
  capture: {
    /** Frame `shot` (the island stops taking edits), change it (its shape, or its zoom: `lens`), or put the viewfinder away. */
    open(shot: Shot): void;
    set(shot: Shot): void;
    /** The island's own zoom (screen pixels per art pixel), which the viewfinder opens at. */
    islandZoom(): number;
    close(): void;
    /** Finish closing at once (before anything else is done to the island). */
    settle(): void;
    /** Where the shot shows on screen (client pixels): now, or (`rest`) once it's still; and whether it's on its way there. */
    readonly moving: boolean;
    rect(rest?: boolean): { x: number; y: number; w: number; h: number };
    /** The shot's art pixels as the next frame draws them (rows bottom-up, RGBA). */
    shoot(): Promise<Uint8Array>;
    /** Keep `px` more room below the shot (a moment's clip tray). */
    room(px: number): void;
    /**
     * Filming a moment: `begin` stops the live loop, each `step` renders the next frame exactly 1/60 s on and
     * returns its shot, `end` carries the live loop on from there. `ready`: the view isn't mid-turn.
     */
    film: { begin(): void; step(): Uint8Array; /** What was heard in it. */ end(): Score | null; readonly ready: boolean };
    /**
     * Then & now: the points the island can be shown at (null: nothing to compare yet), show it at one (the real
     * island held aside) or put the real one back, and a script growing "then" into now over a clip's frames.
     */
    then: {
      /** Is there anything to look back on (cheap to ask, unlike `points`)? */
      any(): Promise<boolean>;
      points(): Promise<ThenPoint[] | null>;
      /** (`soft`: the picture fades into it, rather than changing with the slider.) */
      show(k: number, soft: boolean): void;
      restore(): void;
      script(frames: number): (frame: number) => void;
    };
  };
  /** How the postcard is finished (the viewfinder applies it while it's up). */
  lens: Lens;
  sound: GameSound;
}

/** The room the clips take between the shot and the dock (client pixels). */
const TRAY_ROOM = 68;
/** A point in the island's history, as it's written: 2 Dec, 14:05. */
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
/** The viewfinder's format and the rest are kept for next time (its zoom starts at the island's each time). */
const CAP_KEY = 'niwa:postcard';
function readCap(): { ratio: number; tall: boolean; size: number; zoom: number; moment: boolean; len: number; free: boolean; then: boolean; at: number; sound: 'music' | 'island' } {
  try {
    const v = JSON.parse(localStorage.getItem(CAP_KEY) ?? '{}');
    return {
      ratio: v.ratio >= 0 && v.ratio < FORMATS.length ? v.ratio : 0, tall: v.tall === true, size: v.size >= 0 && v.size < SIZES.length ? v.size as number : 0, zoom: clampShotZoom(v.zoom),
      moment: v.moment === true, len: v.len >= 0 && v.len < LENGTHS.length ? v.len as number : 1, free: v.free === true,
      then: v.then === true, at: Number.isInteger(v.at) && v.at >= 0 ? v.at as number : 0,
      sound: v.sound === 'island' || v.sound === 'none' ? 'island' : 'music',
    };
  } catch { return { ratio: 0, tall: false, size: 0, zoom: 2, moment: false, len: 1, free: false, then: false, at: 0, sound: 'music' }; }
}

const isLand = (t: ToolId) => WORLD_TOOLS.some((w) => w.id === t);
type HouseSize = { h: number; w: number; d: number; storeys: readonly [number, number]; frontage: readonly [number, number]; depth: readonly [number, number]; word?: string };
/** A selected house's size sliders: storeys, frontage, depth, leaving out any the item fixes (a kura's frontage). */
const houseSliders = (s: HouseSize) => ([['h', 'Storeys', s.storeys, s.h], ['w', s.word ?? 'Frontage', s.frontage, s.w], ['d', 'Depth', s.depth, s.d]] as const)
  .filter(([, , range]) => range[0] !== range[1]);

/**
 * The interface around the island, on smoke glass. Along the bottom, the dock's floating pills (what · how · do);
 * above it, one panel for Build, the scene and the shortcuts; More in the bottom-right corner; and a one-line hint
 * by the cursor. Nothing sits at the top of the screen.
 */
export function createShell(d: ShellDeps) {
  const { tools, history, clock } = d;
  const hint = createCursorHint(tools.el, d.toScreen);
  const panel = createPanel();
  const build = createBuildView({
    pick: (t) => { panel.close(); build.shown(false); tools.setTool(t === tools.tool ? null : t); },
    thumbs: d.thumbs, cancelThumbs: d.cancelThumbs, brush: () => tools.brush,
  });
  const sceneView = createSceneView(clock, d.scene);
  let lensTimer = 0;
  const lensView = createLensView(d.lens, () => { clearTimeout(lensTimer); lensTimer = window.setTimeout(() => keepLens(d.lens), 300); });
  const keys = createKeysView();
  const musicView = createMusicView(d.sound);
  let season: SeasonName = 'spring';
  /** The item in hand when Erase was switched on from it (Erase off goes back to it). */
  let before: ToolId = null;

  const views = {
    build: { label: 'Build', el: build.el, shown: (on: boolean) => build.shown(on) },
    scene: { label: 'Time, weather and season', el: sceneView.el, shown: (on: boolean) => { if (on) sceneView.shown(); } },
    music: { label: 'Music', el: musicView.el, shown: (on: boolean) => { if (on) musicView.shown(); } },
    lens: { label: 'Lens', el: lensView.el, shown: (on: boolean) => { if (on) lensView.shown(); } },
    keys: { label: 'Keyboard shortcuts', el: keys.el, shown: (on: boolean) => { if (!on) keys.clear(); } },
  };
  type View = keyof typeof views;
  const openView = (v: View) => {
    const was = panel.view as View | null;
    if (was === v) return;
    more.close(); volume.close();
    if (was) views[was].shown(false);
    panel.open(v, views[v].label, views[v].el);
    views[v].shown(true);
    dock.setOpen(v === 'keys' ? null : v);
  };
  const closePanel = () => {
    const was = panel.view as View | null;
    if (!panel.close()) return false;
    if (was) views[was].shown(false);
    dock.setOpen(null);
    return true;
  };
  const toggleView = (v: View) => (panel.view === v ? closePanel() : openView(v));

  // ---------- the postcard camera ----------
  /**
   * The viewfinder's shape and which way up, zoom, whether it takes videos, of what kind (a moment, or a lapse: the
   * island growing from how it was, `then`, at point `at`) and length (or `free`, a
   * moment only: until it's stopped). Null: it's away.
   */
  let cap: ReturnType<typeof readCap> | null = null, shooting = false, keepTimer = 0;
  /** The moment's clips so far (kept while the page is open, the viewfinder in or out), and the one being filmed. */
  let reel: Reel | null = null, filming: { cancel: boolean; stop: boolean; free: boolean } | null = null;
  const capView = createCaptureView(() => openCapture(), {
    play: (id) => void showFilm(reel!.clips.filter((c) => c.id === id)),
    remove: (id) => { reel?.remove(id); if (reel && !reel.clips.length) { reel.close(); reel = null; } showClips(); dock.render(specs(), fill); },
    move: (id, to) => { reel?.move(id, to); capView.tray(reel); },
    sound: (b, keyed) => chooseSound(b, keyed),
    showing: (on) => d.sound.aside(on),
  });
  /** Show clips (one, or the whole reel) as a video on the print. */
  const showFilm = async (clips: Reel['clips']) => {
    if (!reel || !clips.length) return;
    const f = reel.format, frames = clips.reduce((n, c) => n + c.frames, 0); // (at its size)
    const kind = clips.every((c) => c.lapse) ? 'Lapse' : clips.some((c) => c.lapse) ? 'Video' : 'Moment';
    if (making) return;
    making = true; document.body.classList.add('making'); // (the first time, some of its sounds are still to be made)
    try {
      const heard = clips.map((c) => ({ seconds: c.frames / FPS, score: c.score })), suits = d.sound.songOf(heard);
      shown = { clips: [...clips], heard, sound: cap?.sound === 'island' || !suits ? 'island' : suits };
      const file = await reel.compile(clips, await soundOf(shown));
      if (cap) capView.print(file, postcardName(f, 'mp4'), f.out, { kind, label: `${FPS} fps · ${secs(frames)}`, sound: soundName(shown.sound) });
    } catch (e) { console.error('Video:', e); } finally { making = false; document.body.classList.remove('making'); }
  };
  /** The video on the print: its clips, what's heard in them, and its music (a song's id), or the island alone. */
  let shown: { clips: Reel['clips']; heard: { seconds: number; score: Score | null }[]; sound: string } | null = null, making = false;
  const soundName = (s: string) => (s === 'island' ? 'No music' : songName(s));
  const soundOf = async (s: NonNullable<typeof shown>) => {
    if (!s.heard.some((h) => h.score)) return null;
    try { return await d.sound.film(s.heard, s.sound === 'island' ? null : s.sound); } catch (e) { console.warn('No sound for the video:', e); return null; }
  };
  const chooseSound = (b: HTMLElement, keyed: boolean) => {
    const s = shown; if (!s || making || !reel) return;
    const ids = [...SONG_LIST.map((x) => x.id), 'island'];
    pick.open(b, 'Music', ids.map((id) => ({ label: soundName(id), note: SONG_LIST.find((x) => x.id === id)?.about ?? 'Just the island’s own sounds' })), ids.indexOf(s.sound), async (i) => {
      if (ids[i] === s.sound || !reel || !cap) return;
      s.sound = ids[i]; cap.sound = i < SONG_LIST.length ? 'music' : 'island'; keepCap();
      making = true; capView.sounded(null, soundName(s.sound));
      try { const file = await reel.compile(s.clips, await soundOf(s)); if (shown === s) capView.sounded(file, soundName(s.sound)); } catch (e) { console.error('Video:', e); } finally { making = false; }
    }, keyed);
  };
  /** The clips, when there are any (and videos are being taken), above the dock, with room for them below the shot. */
  const showClips = () => {
    const on = !!(cap?.moment && reel?.clips.length);
    capView.tray(on ? reel : null); d.capture.room(on ? TRAY_ROOM : 0); layout();
  };
  const formatNow = () => FORMATS[cap!.ratio][cap!.tall ? 1 : 0];
  /** The format at the chosen size: what the file is. */
  const outNow = () => sized(formatNow(), SIZES[cap!.size].k);
  const shotNow = () => shotOf(formatNow(), cap!.zoom, SIZES[cap!.size].k);
  /** The shape and size as the reel has them (its clips all share them). */
  const matchReel = () => {
    if (!cap || !reel) return;
    const r = reel.format;
    cap.ratio = FORMATS.findIndex((f) => f.some((x) => x.label === r.label)); cap.tall = FORMATS[cap.ratio][1].label === r.label;
    cap.size = Math.max(0, SIZES.findIndex((s) => s.k === r.out[0] / formatNow().out[0]));
  };
  /** Which formats a video can be made at, at 4K (asked of the browser's encoder once). */
  let film4k: Map<string, boolean> | null = null;
  const ask4k = async () => {
    if (film4k) return;
    film4k = new Map();
    for (const pair of FORMATS) for (const f of pair) { const b = sized(f, 2); film4k.set(f.label, await canFilm(b)); }
  };
  const can4k = () => !cap?.moment || film4k?.get(formatNow().label) !== false;
  const pick = createPick();
  const keepCap = () => { clearTimeout(keepTimer); keepTimer = window.setTimeout(() => { try { localStorage.setItem(CAP_KEY, JSON.stringify(cap ?? readCap())); } catch { /* not kept */ } }, 400); };
  let moved = false;
  const layout = () => {
    if (!cap) return;
    moved = d.capture.moving;
    const f = formatNow(), r = d.capture.rect(), then = thenShown();
    // the how-to beside the label, when the frame is wide enough to hold both (and while "then" shows, when it is)
    const o = outNow().out;
    capView.frame(r, `<b>${f.label}</b><span>${o[0]} × ${o[1]}</span><span>${f.use}</span>`
      + (then ? `<span class="then">Then · ${when(then.t)}</span>` : '')
      + (d.capture.rect(true).w >= 720 ? '<em>Drag to frame · click to focus · wheel to zoom</em>' : ''));
  };

  // ---------- lapses ----------
  /** The points "then" can be (null: nothing to look back on yet; undefined: not asked since the viewfinder opened). */
  let points: ThenPoint[] | null | undefined;
  /** The point showing as "then" (null: the real island shows). */
  const thenShown = () => (cap?.moment && cap.then && points ? points[Math.min(cap.at, points.length - 1)] : null);
  /** Show the island as it should be: "then" for a lapse, else the real one. */
  const showIsland = (soft = true) => {
    const p = thenShown();
    if (p) d.capture.then.show(p.k, soft); else d.capture.then.restore();
    layout();
  };
  /** …on the next frame (the interface answers first, and the slider may pass many points in one). */
  let showQueued = 0;
  const showSoon = () => { showQueued ||= requestAnimationFrame(() => { showQueued = 0; if (cap) showIsland(false); }); };
  /** The viewfinder opened: ask the edit log what "then" can be, and show the island accordingly. */
  const askPoints = async () => {
    const ps = await d.capture.then.points();
    if (!cap) return;
    points = ps; dock.render(specs(), fill);
    if (cap.moment && cap.then) showIsland();
  };
  const setKind = (then: boolean) => {
    if (!cap || filming || cap.then === then) return;
    cap.then = then; keepCap(); dock.render(specs(), fill);
    // (the menu and the dock answer first: the log is read, and the island changes, right after)
    if (then) setTimeout(() => { if (cap?.then) void askPoints(); }, 60); else showIsland();
  };
  /** Another shape, or the same one turned (not while the reel has clips: they all share one). */
  const setFormat = (ratio: number, tall: boolean) => {
    if (!cap || formatLocked()) return;
    cap.ratio = ratio; cap.tall = tall;
    if (!can4k()) cap.size = 0;
    keepCap(); d.capture.set(shotNow()); layout(); dock.render(specs(), fill);
  };
  /** The file's size: as made for posting, or 4K (the same picture, every block twice as wide). */
  const setSize = (i: number) => {
    if (!cap || formatLocked() || cap.size === i) return;
    cap.size = i; keepCap();
    d.capture.set(shotNow()); layout(); dock.render(specs(), fill);
  };
  const formatLocked = () => !!(cap?.moment && reel);
  /** Closer or further, in the island's steps: each art pixel `z` export pixels (each clip on a reel may differ). */
  const setZoom = (z: number) => {
    z = clampShotZoom(z);
    if (!cap || filming || cap.zoom === z) return;
    cap.zoom = z; keepCap();
    d.capture.set(shotNow()); layout(); dock.render(specs(), fill);
  };
  function openCapture() {
    if (cap) return;
    closePanel(); more.close(); volume.close();
    cap = readCap(); cap.then = false; // (always on the island as it is: a lapse is chosen each time)
    cap.zoom = clampShotZoom(d.capture.islandZoom()); // (as close as the island was: nothing jumps)
    if (cap.moment) matchReel();
    feel('open');
    void ask4k();
    d.capture.open(shotNow());
    capView.show(true); showClips(); sync();
    void d.capture.then.any().then((any) => { if (cap && points === undefined && !any) points = null; });
  }
  const setMoment = (on: boolean) => {
    if (!cap || cap.moment === on || filming) return;
    cap.moment = on; keepCap();
    if (on && reel) { matchReel(); d.capture.set(shotNow()); }
    showClips(); dock.render(specs(), fill);
    if (on && cap.then && points === undefined) void askPoints(); else showIsland();
  };
  /** Film a clip of the chosen length onto the reel. */
  const film = async () => {
    if (!cap || filming || !d.capture.film.ready || (lapsing() && !points)) return;
    if (!can4k()) { cap.size = 0; keepCap(); d.capture.set(shotNow()); }
    reel ??= new Reel(outNow());
    const shot = shotNow();
    const free = cap.free && !thenShown();
    feel('shutter');
    filming = { cancel: false, stop: false, free }; closePanel(); pick.close();
    document.body.classList.add('filming'); dock.render(specs(), fill);
    const job = filming, frames = (free ? FREE_MAX : LENGTHS[cap.len]) * FPS;
    // a lapse: the island grows from "then" into now as the clip runs
    const grow = thenShown() ? d.capture.then.script(frames) : null;
    let n = 0;
    const step = () => { grow?.(n++); return d.capture.film.step(); };
    d.capture.film.begin(); layout();
    let clip: Reel['clips'][number] | null = null;
    try {
      clip = await reel.record(shot, frames, step, (done) => capView.progress(done / frames, done / FPS), () => job.cancel, { lapse: !!grow, free: free ? () => job.stop : undefined });
    } catch (e) { console.error(e); } finally {
      const heard = d.capture.film.end(); if (clip) clip.score = heard;
      if (grow) showIsland(); // back to "then", ready for another take
      filming = null; document.body.classList.remove('filming');
      if (reel && !reel.clips.length) { reel.close(); reel = null; }
      showClips(); dock.render(specs(), fill);
    }
  };
  const closeCapture = () => {
    if (!cap) return false;
    cap = null; closePanel(); pick.close(); points = undefined;
    cancelAnimationFrame(showQueued); showQueued = 0;
    feel('close');
    showClips(); d.capture.close(); capView.show(false); sync();
    return true;
  };
  const shoot = async () => {
    if (!cap || shooting) return;
    shooting = true; closePanel();
    const f = outNow(), shot = shotNow();
    capView.flash(); feel('shutter');
    try {
      const png = await develop(await d.capture.shoot(), shot, f);
      if (cap) capView.print(png, postcardName(f), f.out);
    } finally { shooting = false; }
  };
  addEventListener('resize', layout);
  // click the shot (a press that doesn't drag) to choose what's sharp
  let press: { x: number; y: number; t: number } | null = null;
  tools.el.addEventListener('pointerdown', (e) => { press = cap && e.button === 0 ? { x: e.clientX, y: e.clientY, t: performance.now() } : null; });
  tools.el.addEventListener('pointerup', (e) => {
    if (!cap || !press || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4 || performance.now() - press.t > 500) return;
    const r = d.capture.rect(), fx = (e.clientX - r.x - r.w / 2) / (r.w / 2), fy = -(e.clientY - r.y - r.h / 2) / (r.h / 2);
    if (Math.abs(fx) > 1 || Math.abs(fy) > 1) return;
    d.lens.focusX = fx; d.lens.focusY = fy; keepLens(d.lens);
    capView.focusAt(e.clientX, e.clientY);
  });

  const more = createMore({
    shortcuts: () => openView('keys'),
    hints: (on) => hint.setEnabled(on),
    reset: () => d.reset(),
    opened: () => { closePanel(); volume.close(); },
  }, hint.enabled);

  const volume = createVolume(d.sound, () => { closePanel(); more.close(); });

  // ---------- the dock ----------
  const thumbHtml = (id: string | null) => `<span class="th">${id ? `<canvas width="40" height="40" data-thumb="${id}"></canvas>` : ''}</span>`;
  const deselect = () => { tools.selected = null; tools.selectedBridge = null; tools.onChange?.(); };
  const dock = createDock((a, b) => {
    const keyed = b.matches(':focus-visible');
    if (!cap) d.capture.settle();
    if (a === 'fmt' || a === 'kind' || a === 'len') closePanel();
    if (a === 'fmt' && cap && !formatLocked()) {
      const way = cap.tall ? 1 : 0;
      pick.open(b, 'Format', FORMATS.map((f) => ({ mark: shape(f[way]), label: f[way].label, note: f[way].use })), cap.ratio, (i) => setFormat(i, !!cap?.tall), keyed,
        { label: 'Size', on: cap.size, pick: setSize, items: SIZES.map((s, i) => ({ label: s.label,
          title: i ? (can4k() ? 'Twice as wide and tall: the same picture, every pixel block twice as big' : 'This browser can’t make a 4K video of this shape') : 'As made for posting',
          disabled: i > 0 && !can4k() })) });
    }
    else if (a === 'turn') { if (cap) setFormat(cap.ratio, !cap.tall); }
    else if (a.startsWith('zoom-')) setZoom(Number(a.slice(5)));
    else if (a === 'film-stop') { if (filming) filming.stop = true; }
    else if (a === 'shoot') void (cap?.moment ? film() : shoot());
    else if (a === 'photo') setMoment(false);
    else if (a === 'kind' && cap) {
      if (!cap.moment) { setMoment(true); return; }
      pick.open(b, 'Kind of video', [
        { label: 'Moment', note: 'The island as it is' },
        { label: 'Lapse', note: points === null ? 'Nothing to look back on yet' : 'Grow it from how it was', disabled: points === null },
      ], lapsing() ? 1 : 0, (i) => setKind(i === 1), keyed);
    }
    else if (a === 'compile') { if (reel) void showFilm(reel.clips); }
    else if (a === 'len' && cap && !filming) {
      const lapse = lapsing();
      pick.open(b, 'Clip length', [...LENGTHS.map((n) => ({ label: `${n} s` })), ...(lapse ? [] : [{ label: 'Free', note: 'Until you stop it, up to a minute' }])],
        cap.free && !lapse ? LENGTHS.length : cap.len, (i) => {
          if (!cap) return;
          cap.free = i === LENGTHS.length; if (!cap.free) cap.len = i;
          keepCap(); dock.render(specs(), fill);
        }, keyed);
    }
    else if (a === 'film-cancel') { if (filming) filming.cancel = true; }
    else if (a === 'capture-done') closeCapture();
    else if (a === 'build') toggleView('build');
    else if (a === 'scene') toggleView('scene');
    else if (a === 'music') toggleView('music');
    else if (a === 'lens') toggleView('lens');
    else if (a === 'undo') { history.undo(); tools.validateSelection(); }
    else if (a === 'redo') { history.redo(); tools.validateSelection(); }
    else if (a === 'erase') {
      closePanel();
      if (tools.tool === 'delete') { const back = before; before = null; tools.setTool(back); }
      else { before = tools.tool; tools.setTool('delete'); }
    } else if (a === 'done') { before = null; tools.setTool(null); }
    else if (a === 'deselect') deselect();
    else if (a === 'rotate') tools.rotateSelected();
    else if (a === 'delete') tools.deleteSelected();
  });

  /** A format's shape, drawn small. */
  const shape = (f: Format) => { const [w, h] = f.out, m = Math.max(w, h); return `<i class="ar" style="width:${Math.round(15 * w / m)}px;height:${Math.round(15 * h / m)}px"></i>`; };
  /** The video being taken is a lapse (there's something to look back on). */
  const lapsing = () => !!(cap?.moment && cap.then && points !== null);
  const sceneBtn = `<button class="fill sc" data-act="scene" aria-label="Time, weather and season"><i class="dot"></i><b></b><span class="t"></span></button>`;

  /** The song on the dock's music pill (it reshapes when another comes in). */
  let song = songName(d.sound.playing.id), still = '';
  const specs = (): PillSpec[] => {
    if (cap) {
      const f = formatNow(), locked = formatLocked(), square = f.out[0] === f.out[1], lapse = lapsing();
      const why = 'Every clip on the reel has one format and size (remove the clips to change them)';
      const out: PillSpec[] = [
        { key: 'how-0', kind: 'acts', html: `<button class="sel" data-act="fmt" aria-haspopup="menu" aria-expanded="false" aria-label="Format, now ${f.label}" title="${locked ? why : `${f.use} · ${outNow().out[0]} × ${outNow().out[1]}`}"${locked ? ' disabled' : ''}>${shape(f)}${f.label}${ICON.chevron}</button>`
          + act('turn', cap.tall ? 'Turn to landscape' : 'Turn to portrait', ICON.turn, locked || square ? ' disabled' : '') },
        { key: 'how-1', kind: 'acts', html: `<div class="seg zoom" role="group" aria-label="Zoom">${SHOT_ZOOMS.map((z) =>
          `<button aria-pressed="${cap!.zoom === z}" data-act="zoom-${z}" title="Zoom ${z}× · each art pixel ${z} × ${z} pixels in the file"${filming ? ' disabled' : ''}>${z}×</button>`).join('')}</div>` },
        { key: 'how-2', kind: 'btn', html: sceneBtn },
        { key: 'how-3', kind: 'btn', html: `<button class="fill lens" data-act="lens" aria-label="Lens: focus and light">${ICON.lens}<span>Lens</span></button>` },
      ];
      // a lapse: how far back it starts
      if (lapse && points?.length === 1 && !filming) out.push({ key: 'how-4', kind: 'info', html: `<span class="from">From <b>${when(points[0].t)}</b></span>` });
      else if (lapse && points && !filming) out.push({ key: 'how-4', kind: 'slider', slider: { id: `then-${points.length}-${points[0].t}`, options: {
        label: 'From', min: 0, max: points.length - 1, step: 1, value: Math.min(cap.at, points.length - 1), width: 196,
        format: (i) => when(points?.[i]?.t ?? 0),
        onInput: (i) => { if (!cap) return; cap.at = i; keepCap(); showSoon(); },
        onCommit: (i) => { if (!cap) return; cap.at = i; keepCap(); showSoon(); },
      } } });
      const take = cap.moment ? 'Film a clip' : 'Take the postcard';
      out.push({ key: 'do', kind: 'acts', html: filming
        ? (filming.free ? `<button class="shoot busy stop" data-act="film-stop" aria-label="Stop filming · Space" title="Stop · Space"></button><span class="rec-t">0:00</span>`
          : `<button class="shoot busy" aria-label="Filming" disabled></button>`) + `<button class="done" data-act="film-cancel">Cancel <kbd>Esc</kbd></button>`
        : `<div class="seg"><button aria-pressed="${!cap.moment}" data-act="photo" title="A still postcard">Photo</button>`
          + `<button class="sel" aria-pressed="${cap.moment}" data-act="kind" aria-haspopup="menu" aria-expanded="false" title="${cap.moment ? 'Moment or lapse' : `A short video, ${FPS} frames a second`}">${cap.then && points !== null ? 'Lapse' : 'Moment'}${ICON.chevron}</button></div>`
          + (cap.moment ? `<button class="sel len" data-act="len" aria-haspopup="menu" aria-expanded="false" title="Clip length">${cap.free && !lapse ? 'Free' : `${LENGTHS[cap.len]} s`}${ICON.chevron}</button>` : '')
          + `<button class="shoot${cap.moment ? ' rec' : ''}" data-act="shoot" aria-label="${take} · Space" title="${take} · Space"></button>`
          + DIVIDER
          + (cap.moment && reel?.clips.length ? `<button class="done make" data-act="compile" title="Join the clips into one video">${ICON.film}<span>Make video</span><i>${secs(Math.round(reel.seconds * FPS))}</i></button>` : '')
          + `<button class="done" data-act="capture-done" title="Close the camera · Esc">Close</button>` });
      return out;
    }
    const t = tools.tool, sel = tools.selection;
    if (t) {
      const erasing = t === 'delete';
      const what: PillSpec = erasing
        ? { key: 'what', kind: 'info', html: `<div class="tool"><span class="th er">${ICON.erase}</span><span class="nm"><b>Erase</b><span class="use"></span></span></div>` }
        : { key: 'what', kind: 'btn', html: `<button class="fill tool" data-act="build" aria-label="Change item, now ${toolLabel(t)}">${thumbHtml(t)}<span class="nm"><b>${toolLabel(t)}</b><span class="use"></span></span></button>` };
      const out = [what];
      if (hasSize(t)) out.push({ key: 'how-0', kind: 'slider', slider: { id: 'brush', options: {
        label: sizeWord(t), min: 1, max: 4, value: tools.brush + 1, width: 184,
        onInput: (v) => { tools.brush = v - 1; tools.onChange?.(); },
      } } });
      const eraseBtn = !erasing || before ? act('erase', 'Erase · X', ICON.erase, erasing ? ' aria-pressed="true"' : '') : '';
      out.push({ key: 'do', kind: 'acts', html: eraseBtn + act('undo', 'Undo · ⌘Z', ICON.undo) + act('redo', 'Redo · ⇧⌘Z', ICON.redo) + DIVIDER + done('done', ICON.check) });
      return out;
    }
    if (sel) {
      const r = tools.selected, thumb = sel.kind === 'bridge' ? (sel.label.startsWith('Stone') ? 'stoneBridge' : 'bridge') : sel.item;
      const sub = sel.kind === 'house' || sel.kind === 'tree' ? 'Drag the handles, or use the sliders' : `Drag to move${sel.rotates ? ' · <kbd>R</kbd> rotate' : ''}`;
      const out: PillSpec[] = [{ key: 'what', kind: 'info', html: `<div class="tool">${thumbHtml(thumb)}<span class="nm"><b>${sel.label}</b><span>${sub}</span></span></div>` }];
      if (sel.kind === 'house' && r) {
        const s = tools.houseSize()!;
        const slide = (i: number, kind: 'h' | 'w' | 'd', label: string, range: readonly [number, number], v: number): PillSpec => ({
          key: `how-${i}`, kind: 'slider', slider: { id: `house-${r.id}-${kind}`, options: {
            label, min: range[0], max: range[1], value: v, width: 172,
            onInput: (n) => { tools.resizeHouse(kind, n); },
            onCommit: (n) => { tools.resizeHouse(kind, n, true); },
          } } });
        houseSliders(s).forEach(([kind, label, range, v], i) => out.push(slide(i, kind, label, range, v)));
      }
      if (sel.kind === 'tree' && r) {
        const pct = (x: number | undefined) => Math.round((x ?? 1) * 100);
        const slide = (i: number, k: 'h' | 's', label: string, max: number, v: number): PillSpec => ({
          key: `how-${i}`, kind: 'slider', slider: { id: `tree-${r.id}-${k}`, options: {
            label, min: 60, max, step: 10, value: v, width: 172, format: (n) => `${n}%`,
            onInput: (n) => tools.reshapeTree({ [k]: n / 100 }),
            onCommit: (n) => tools.reshapeTree({ [k]: n / 100 }, true),
          } } });
        out.push(slide(0, 'h', 'Height', 180, pct(r.h)), slide(1, 's', 'Spread', 160, pct(r.s)));
      }
      out.push({ key: 'do', kind: 'acts', html: (sel.rotates ? act('rotate', 'Rotate · R', ICON.rotate) : '') + act('delete', 'Erase · X', ICON.erase) + DIVIDER + done('deselect', ICON.check) });
      return out;
    }
    return [
      { key: 'what', kind: 'btn', html: `<button class="fill build" data-act="build"><span class="chip">${ICON.plus}</span>Build</button>` },
      { key: 'how-0', kind: 'btn', html: sceneBtn },
      { key: 'how-1', kind: 'btn', html: `<button class="fill mu" data-act="music" aria-label="Music">${BARS}<b>${song}</b></button>` },
      { key: 'do', kind: 'acts', html: act('erase', 'Erase · X', ICON.erase) + DIVIDER + act('undo', 'Undo · ⌘Z', ICON.undo) + act('redo', 'Redo · ⇧⌘Z', ICON.redo) },
    ];
  };

  /** The live parts of the pills: the clock, the hint line, thumbnails, buttons' states, slider values. */
  const fill = () => {
    const sc = dock.el.querySelector<HTMLElement>('.pill:not(.leaving) .sc');
    if (sc) {
      sc.style.setProperty('--sd', SEASON_DOT[season]);
      sc.querySelector('b')!.textContent = SEASONS[season].label;
      const t = sc.querySelector<HTMLElement>('.t')!;
      t.textContent = clock.label;
      sc.classList.toggle('paused', !clock.playing);
      sc.title = `Day ${clock.day}${clock.playing ? '' : ' · paused'}`;
    }
    const mu = dock.el.querySelector<HTMLElement>('.pill:not(.leaving) .mu');
    if (mu) { const p = d.sound.playing; mu.classList.toggle('still', p.off || p.paused || p.coming); mu.classList.toggle('off', p.off); mu.title = p.off ? 'Music, volume off' : p.paused ? 'Music, paused' : d.sound.picked ? 'Music, your pick' : 'Music, following the island'; }
    const use = dock.pill('what')?.querySelector('.use');
    if (use) { const html = useText(tools.tool, tools.brush); if (use.innerHTML !== html) use.innerHTML = html; }
    // the item's thumbnail: copied from Build's when it has one, else rendered for the dock alone
    dock.el.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((c) => {
      if (c.dataset.ready === '1') return;
      const id = c.dataset.thumb as ThumbId, src = build.thumb(id);
      if (src?.dataset.ready === '1') {
        const g = c.getContext('2d')!; g.imageSmoothingEnabled = false; g.clearRect(0, 0, 40, 40); g.drawImage(src, 0, 0); c.dataset.ready = '1';
      } else if (!c.dataset.asked && panel.view !== 'build') { c.dataset.asked = '1'; d.thumbs(new Map([[id, c]])); }
    });
    dock.el.querySelectorAll<HTMLButtonElement>('[data-act="undo"]').forEach((b) => { b.disabled = !history.canUndo; });
    dock.el.querySelectorAll<HTMLButtonElement>('[data-act="redo"]').forEach((b) => { b.disabled = !history.canRedo; });
    // sliders follow changes made elsewhere ([ ], handles, undo)
    const brushSl = tools.tool && hasSize(tools.tool) ? dock.slider('how-0') : null;
    if (brushSl) { brushSl.setLabel(sizeWord(tools.tool)); if (brushSl.get() !== tools.brush + 1) brushSl.set(tools.brush + 1); }
    const sel = tools.selection, r = tools.selected;
    if (sel?.kind === 'house') {
      const s = tools.houseSize();
      if (s) houseSliders(s).forEach(([, , , v], i) => { const sl = dock.slider(`how-${i}`); if (sl && sl.get() !== v) sl.set(v); });
    }
    if (sel?.kind === 'tree' && r) {
      [r.h, r.s].forEach((v, i) => { const sl = dock.slider(`how-${i}`), n = Math.round((v ?? 1) * 100); if (sl && sl.get() !== n) sl.set(n); });
    }
  };

  /** The tools, the selection or the history changed. */
  const sync = () => {
    if (tools.tool !== 'delete') before = null;
    build.setTool(tools.tool);
    dock.render(specs(), fill);
    dock.setOpen(panel.view === 'build' || panel.view === 'scene' || panel.view === 'music' || panel.view === 'lens' ? panel.view : null);
  };

  // ---------- the hint by the cursor ----------
  const tip = () => document.querySelector<HTMLElement>('.cursor-tip');
  const hintHtml = () => {
    if (!tip()?.hidden) return ''; // a warning from the tools is showing instead
    const t = tools.tool, h = tools.hovered;
    const name = h ? ITEMS[h.item].label : tools.hoveredBridge ? 'Bridge' : '';
    if (t === 'delete') return name ? `<span>Erase</span><b>${name}</b>` : '<span>Click or drag to erase</span>';
    if (t) {
      const blocks = !isLand(t) && name && (ITEMS[t as keyof typeof ITEMS].grid || tools.brush === 0);
      return blocks ? `<i class="warn"></i><span>${name} is in the way</span>` : `<span>${useText(t, tools.brush, false)}</span>`;
    }
    if (!name) return '';
    const isSel = (h && tools.selected?.id === h.id) || (tools.hoveredBridge && !!tools.selectedBridge);
    return `<b>${name}</b><span>${isSel ? 'drag to move' : 'click to select'}</span>`;
  };

  // a press anywhere else puts the panel or the volumes away (a press on the island only closes it; it doesn't also act there)
  addEventListener('pointerdown', (e) => {
    const n = e.target as Node;
    if (volume.open && !volume.contains(n)) { volume.close(); if (n === tools.el) { e.stopPropagation(); e.preventDefault(); } return; }
    if (!panel.view) return;
    if (panel.contains(n) || dock.el.contains(n) || capView.button.contains(n)) return;
    closePanel();
    if (n === tools.el) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  let lastLabel = '';
  return {
    hint,
    sync,
    /** The island changed (a placement, or undo/redo): a single object just placed gets the seal. */
    changed() { if (placesOne(tools.tool, tools.brush)) hint.placed(tools.pointerGround); },
    /** Every frame (cheap: the DOM changes only when the minute does). */
    update() {
      hint.set(hintHtml()); hint.track();
      if (cap && (d.capture.moving || moved)) layout(); // the viewfinder's edge keeps with its picture
      const p = d.sound.playing, name = songName(p.id), s = `${p.off} ${p.paused} ${p.coming} ${d.sound.picked}`;
      if (name !== song) { song = name; sync(); } else if (s !== still) fill();
      still = s;
      if (panel.view === 'music') musicView.sync();
      if (clock.label !== lastLabel) { lastLabel = clock.label; fill(); if (panel.view === 'scene') sceneView.sync(); }
    },
    /** Keys for the interface; returns true when the key was used. */
    key(e: KeyboardEvent) {
      const k = e.key.toLowerCase();
      if (panel.view === 'keys' && k !== 'escape' && e.key !== '?') { e.preventDefault(); keys.keydown(e); return true; }
      if (filming) {
        if (k === 'escape') filming.cancel = true; else if (e.key === ' ' && filming.free && !e.repeat) filming.stop = true;
        e.preventDefault(); return true; // nothing else while filming
      }
      if (pick.isOpen && k !== 'escape') return true; // its own keys (Enter and Space pick, Tab moves)
      if (k === 'escape') return pick.close() || more.close() || volume.close() || closePanel() || capView.closePrint() || closeCapture();
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (e.key === '?') { toggleView('keys'); return true; }
      if (k === 'm' && !e.repeat && capView.toggleHeard()) return true;
      if (k === 'm' && !e.repeat) { d.sound.toggle(); feel('tick'); return true; }
      if (k === 'c') { if (cap) closeCapture(); else openCapture(); return true; }
      if (cap) {
        // the viewfinder: Space takes the postcard; the camera's keys (pan, turn, + −) and P still work
        if (e.key === ' ') { e.preventDefault(); if (!capView.printing) void (cap.moment ? film() : shoot()); return true; }
        return k === 'b';
      }
      if (k === 'b') { toggleView('build'); return true; }
      if (panel.view === 'build' && /^[1-9]$/.test(k)) return build.pick(+k);
      if (k === 'x' && tools.tool !== 'delete') before = tools.tool;
      return false;
    },
    keyup(e: KeyboardEvent) { if (panel.view === 'keys') keys.keyup(e); },
    togglePlay() { feel('tick'); clock.playing = !clock.playing; sceneView.sync(); fill(); d.scene.changed(); },
    /** The build thumbnails need redrawing (the season or the look changed). */
    /** Draw the Build menu's thumbnails ahead, while it's closed. */
    warmThumbs() { build.warm(); },
    invalidateThumbs() { build.invalidate(); dock.el.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((c) => { c.dataset.ready = ''; c.dataset.asked = ''; }); fill(); },
    /** The panel or menu is open (Escape closes it before anything else). */
    get busy() { return !!panel.view || more.open || volume.open; },
    /** The viewfinder is framing a shot. */
    get capturing() { return cap !== null; },
    /** The wheel, a pinch or + − asked the shot one step closer (1) or further (-1). */
    shotStep(dir: 1 | -1) { if (cap) setZoom(cap.zoom + dir); },
    setSeason(s: SeasonName) { season = s; sceneView.setSeason(s); dock.render(specs(), fill); },
    setLetChange(on: boolean) { sceneView.setLetChange(on); },
    setWeather(k: WeatherKind) { sceneView.setWeather(k); },
    setAutoWeather(on: boolean) { sceneView.setAutoWeather(on); },
    syncClock() { sceneView.sync(); fill(); },
  };
}

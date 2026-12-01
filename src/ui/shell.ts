import { ITEMS } from '../objects/catalog';
import type { Vector2, Vector3 } from 'three';
import type { ThumbId } from '../render/thumbs';
import type { History } from '../tools/history';
import { WORLD_TOOLS, type Tools, type ToolId } from '../tools/tools';
import type { SeasonName } from '../world/seasons';
import type { Clock } from '../world/sky';
import type { WeatherKind } from '../world/weather';
import { develop, FORMATS, postcardName, shotOf, type Shot } from '../render/postcard';
import { SHOT_ZOOM } from '../render/camera';
import { createBuildView } from './buildView';
import { createCaptureView } from './captureView';
import { FPS, LENGTHS, Reel } from '../render/film';
import type { ThenPoint } from '../world/thenNow';
import { createSlider } from './slider';
import { createLensView } from './lensView';
import { keepLens, type Lens } from '../render/lens';
import { createCursorHint } from './cursorHint';
import { act, createDock, DIVIDER, done, type PillSpec } from './dock';
import { ICON } from './icons';
import { createKeysView } from './keysView';
import { createMore } from './more';
import { createPanel } from './panel';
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
    /** Frame `shot` at `zoom` (the island stops taking edits), change it, or put the viewfinder away. */
    open(shot: Shot, zoom: number): void;
    set(shot: Shot): void;
    /** Glide the shot's zoom to `z` (a share of the game's own pixel density). */
    zoom(z: number): void;
    close(): void;
    /** Where the shot shows on screen (client pixels). */
    rect(): { x: number; y: number; w: number; h: number };
    /** The shot's art pixels as the next frame draws them (rows bottom-up, RGBA). */
    shoot(): Promise<Uint8Array>;
    /** Keep `px` more room below the shot (a moment's clip tray). */
    room(px: number): void;
    /**
     * Filming a moment: `begin` stops the live loop, each `step` renders the next frame exactly 1/60 s on and
     * returns its shot, `end` carries the live loop on from there. `ready`: the view isn't mid-turn.
     */
    film: { begin(): void; step(): Uint8Array; end(): void; readonly ready: boolean };
    /**
     * Then & now: the points the island can be shown at (null: nothing to compare yet), show it at one (the real
     * island held aside) or put the real one back, and a script growing "then" into now over a clip's frames.
     */
    then: {
      points(): Promise<ThenPoint[] | null>;
      show(k: number): void;
      restore(): void;
      script(frames: number): (frame: number) => void;
    };
  };
  /** How the postcard is finished (the viewfinder applies it while it's up). */
  lens: Lens;
}

/** The room a moment's clip tray takes below the shot (client pixels). */
const TRAY_ROOM = 96;
/** A point in the island's history, as it's written: 2 Dec, 14:05. */
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** The viewfinder's format and zoom are kept for next time. */
const CAP_KEY = 'niwa:postcard';
const clampZoom = (z: unknown) => (typeof z === 'number' && Number.isFinite(z) ? Math.max(SHOT_ZOOM[0], Math.min(SHOT_ZOOM[1], z)) : 1);
function readCap() {
  try {
    const v = JSON.parse(localStorage.getItem(CAP_KEY) ?? '{}');
    return {
      fmt: v.fmt >= 0 && v.fmt < FORMATS.length ? v.fmt as number : 0, zoom: clampZoom(v.zoom),
      moment: v.moment === true, len: v.len >= 0 && v.len < LENGTHS.length ? v.len as number : 1,
      then: v.then === true, at: Number.isInteger(v.at) && v.at >= 0 ? v.at as number : 0,
    };
  } catch { return { fmt: 0, zoom: 1, moment: false, len: 1, then: false, at: 0 }; }
}

const isLand = (t: ToolId) => WORLD_TOOLS.some((w) => w.id === t);
type HouseSize = { h: number; w: number; d: number; storeys: readonly [number, number]; frontage: readonly [number, number]; depth: readonly [number, number] };
/** A selected house's size sliders: storeys, frontage, depth, leaving out any the item fixes (a kura's frontage). */
const houseSliders = (s: HouseSize) => ([['h', 'Storeys', s.storeys, s.h], ['w', 'Frontage', s.frontage, s.w], ['d', 'Depth', s.depth, s.d]] as const)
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
  let season: SeasonName = 'spring';
  /** The item in hand when Erase was switched on from it (Erase off goes back to it). */
  let before: ToolId = null;

  const views = {
    build: { label: 'Build', el: build.el, shown: (on: boolean) => build.shown(on) },
    scene: { label: 'Time, weather and season', el: sceneView.el, shown: (on: boolean) => { if (on) sceneView.shown(); } },
    lens: { label: 'Lens', el: lensView.el, shown: (on: boolean) => { if (on) lensView.shown(); } },
    keys: { label: 'Keyboard shortcuts', el: keys.el, shown: (on: boolean) => { if (!on) keys.clear(); } },
  };
  type View = keyof typeof views;
  const openView = (v: View) => {
    const was = panel.view as View | null;
    if (was === v) return;
    more.close();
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
  /** The viewfinder's format, zoom, whether it takes moments (videos) and their length (null: it's away). */
  let cap: ReturnType<typeof readCap> | null = null, shooting = false, keepTimer = 0;
  /** The moment's clips so far (kept while the page is open, the viewfinder in or out), and the one being filmed. */
  let reel: Reel | null = null, filming: { cancel: boolean } | null = null;
  const capView = createCaptureView(() => openCapture(), {
    play: (id) => void showFilm(reel!.clips.filter((c) => c.id === id)),
    remove: (id) => { reel?.remove(id); if (reel && !reel.clips.length) { reel.close(); reel = null; } capView.tray(reel); dock.render(specs(), fill); },
    compile: () => void showFilm(reel!.clips),
  });
  /** Show clips (one, or the whole reel) as a video on the print. */
  const showFilm = async (clips: Reel['clips']) => {
    if (!reel || !clips.length) return;
    const f = reel.format, secs = clips.reduce((n, c) => n + c.frames, 0) / FPS;
    capView.print(await reel.compile(clips), postcardName(f, 'mp4'), f.out, { video: true, label: `${FPS} fps · ${Math.round(secs)} s` });
  };
  /** Moment mode keeps room below the shot for the clip tray (so the frame doesn't jump when the first clip lands). */
  const roomFor = () => d.capture.room(cap?.moment ? TRAY_ROOM : 0);
  const shotNow = () => shotOf(FORMATS[cap!.fmt]);
  const keepCap = () => { clearTimeout(keepTimer); keepTimer = window.setTimeout(() => { try { localStorage.setItem(CAP_KEY, JSON.stringify(cap ?? readCap())); } catch { /* not kept */ } }, 400); };
  const layout = () => {
    if (!cap) return;
    const f = FORMATS[cap.fmt], r = d.capture.rect(), then = thenShown();
    // the how-to beside the label, when the frame is wide enough to hold both (and while "then" shows, when it is)
    capView.frame(r, `<b>${f.label}</b><span>${f.out[0]} × ${f.out[1]}</span><span>${f.use}</span>`
      + (then ? `<span class="then">Then · ${when(then.t)}</span>` : '')
      + (r.w >= 720 ? '<em>Drag to frame · click to focus · wheel to zoom</em>' : ''));
  };

  // ---------- Then & now ----------
  /** The points "then" can be (null: nothing to compare yet; undefined: not asked since the moment bar opened). */
  let points: ThenPoint[] | null | undefined;
  /** The point showing as "then" (null: the real island shows). */
  const thenShown = () => (cap?.moment && cap.then && points ? points[Math.min(cap.at, points.length - 1)] : null);
  /** Show the island as it should be: "then" for a Then & now moment, else the real one. */
  const showIsland = () => {
    const p = thenShown();
    if (p) d.capture.then.show(p.k); else d.capture.then.restore();
    layout();
  };
  /** The kind of moment, and for Then & now when "then" is: on the left of the moment bar. */
  const renderKind = () => {
    const el = capView.kindEl;
    if (!cap?.moment) { el.replaceChildren(); return; }
    const none = points === null, then = !!(cap.then && points);
    el.innerHTML = seg('kind', 'Kind of moment', [
      { html: 'Now', title: 'The island as it is' },
      { html: 'Then & now', title: none ? 'Nothing to compare yet: the island hasn’t changed since its history began' : 'Grow the island from how it was into how it is' },
    ], then ? 1 : 0, 'kind').replace('data-act="kind:1"', `data-act="kind:1"${none ? ' disabled' : ''}`);
    if (!then) return;
    const ps = points!, at = Math.min(cap.at, ps.length - 1);
    if (ps.length === 1) { el.insertAdjacentHTML('beforeend', `<span class="then-one">Then <b>${when(ps[0].t)}</b></span>`); return; }
    const sl = createSlider({
      label: 'Then', min: 0, max: ps.length - 1, step: 1, value: at, width: 260, format: (i) => when(ps[i].t),
      onCommit: (i) => { if (!cap) return; cap.at = i; keepCap(); showIsland(); },
    });
    el.append(sl.el);
  };
  capView.kindEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-act^="kind:"]');
    if (!b || b.disabled || !cap || filming) return;
    const then = b.dataset.act === 'kind:1';
    if (then === cap.then) return;
    cap.then = then; keepCap(); renderKind(); showIsland();
  });
  /** The moment bar opened: ask the edit log what "then" can be, and show the island accordingly. */
  const openBar = async () => {
    points = undefined; renderKind();
    const ps = await d.capture.then.points();
    if (!cap?.moment) return;
    points = ps; renderKind(); showIsland();
  };
  const setFormat = (fmt: number) => {
    if (!cap || cap.fmt === fmt || (cap.moment && reel)) return; // a reel's clips all share one format
    cap.fmt = fmt; keepCap();
    d.capture.set(shotNow()); layout(); dock.render(specs(), fill);
  };
  function openCapture() {
    if (cap) return;
    closePanel(); more.close();
    cap = readCap();
    if (reel) cap.fmt = FORMATS.indexOf(reel.format);
    d.capture.open(shotNow(), cap.zoom); roomFor();
    capView.show(true); capView.bar(cap.moment); capView.tray(reel); layout(); sync();
    if (cap.moment) void openBar();
  }
  const setMoment = (on: boolean) => {
    if (!cap || cap.moment === on || filming) return;
    cap.moment = on; keepCap();
    if (on && reel && FORMATS[cap.fmt] !== reel.format) { cap.fmt = FORMATS.indexOf(reel.format); d.capture.set(shotNow()); }
    roomFor(); capView.bar(on); capView.tray(reel); layout(); dock.render(specs(), fill);
    if (on) void openBar(); else { renderKind(); showIsland(); }
  };
  /** Film a clip of the chosen length onto the reel. */
  const film = async () => {
    if (!cap || filming || !d.capture.film.ready) return;
    const f = FORMATS[cap.fmt];
    reel ??= new Reel(f, shotNow());
    filming = { cancel: false }; closePanel();
    document.body.classList.add('filming'); dock.render(specs(), fill);
    const job = filming, frames = LENGTHS[cap.len] * FPS;
    // Then & now: the island grows from "then" into now as the clip runs
    const grow = thenShown() ? d.capture.then.script(frames) : null;
    let n = 0;
    const step = () => { grow?.(n++); return d.capture.film.step(); };
    d.capture.film.begin();
    try {
      await reel.record(frames, step, (p) => capView.progress(p), () => job.cancel);
    } catch (e) { console.error(e); } finally {
      d.capture.film.end();
      if (grow) showIsland(); // back to "then", ready for another take
      filming = null; document.body.classList.remove('filming'); capView.progress(null);
      if (reel && !reel.clips.length) { reel.close(); reel = null; }
      capView.tray(reel); dock.render(specs(), fill);
    }
  };
  const closeCapture = () => {
    if (!cap) return false;
    cap = null; closePanel(); points = undefined;
    d.capture.then.restore(); renderKind();
    d.capture.room(0); d.capture.close(); capView.show(false); capView.bar(false); capView.tray(null); sync();
    return true;
  };
  const shoot = async () => {
    if (!cap || shooting) return;
    shooting = true; closePanel();
    const f = FORMATS[cap.fmt], shot = shotNow();
    capView.flash();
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
    opened: () => closePanel(),
  }, hint.enabled);

  // ---------- the dock ----------
  const thumbHtml = (id: string | null) => `<span class="th">${id ? `<canvas width="40" height="40" data-thumb="${id}"></canvas>` : ''}</span>`;
  const deselect = () => { tools.selected = null; tools.selectedBridge = null; tools.onChange?.(); };
  const dock = createDock((a, b) => {
    if (a.startsWith('fmt:')) setFormat(+a.slice(4));
    else if (a === 'shoot') void (cap?.moment ? film() : shoot());
    else if (a === 'mode:0' || a === 'mode:1') setMoment(a === 'mode:1');
    else if (a === 'len' && cap && !filming) { cap.len = (cap.len + 1) % LENGTHS.length; keepCap(); dock.render(specs(), fill); }
    else if (a === 'film-cancel') { if (filming) filming.cancel = true; }
    else if (a === 'capture-done') closeCapture();
    else if (a === 'build') toggleView('build');
    else if (a === 'scene') toggleView('scene');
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
    void b;
  });

  /** A row of choices in a pill (one is on). */
  const seg = (name: string, label: string, items: { html: string; title?: string }[], on: number, act: string) =>
    `<div class="seg ${name}" role="radiogroup" aria-label="${label}">${items.map((it, i) =>
      `<button role="radio" aria-checked="${i === on}" data-act="${act}:${i}"${it.title ? ` title="${it.title}"` : ''}>${it.html}</button>`).join('')}</div>`;
  /** A format's shape, drawn small. */
  const ratio = (w: number, h: number) => { const m = Math.max(w, h); return `<i class="ar" style="width:${Math.round(14 * w / m)}px;height:${Math.round(14 * h / m)}px"></i>`; };
  const sceneBtn = `<button class="fill sc" data-act="scene" aria-label="Time, weather and season"><i class="dot"></i><b></b><span class="t"></span></button>`;

  const specs = (): PillSpec[] => {
    if (cap) {
      return [
        { key: 'how-0', kind: 'acts', html: seg('fmt', 'Format', FORMATS.map((f) => ({ html: `${ratio(f.out[0], f.out[1])}${f.label}`,
          title: cap!.moment && reel ? 'Every clip on the reel has one format (remove the clips to change it)' : `${f.use} · ${f.out[0]} × ${f.out[1]}` })), cap.fmt, 'fmt')
          .replace('class="seg fmt"', `class="seg fmt${cap.moment && reel ? ' locked' : ''}"`) },
        { key: 'how-1', kind: 'slider', slider: { id: 'shot-zoom', options: {
          label: 'Zoom', min: Math.round(SHOT_ZOOM[0] * 100), max: Math.round(SHOT_ZOOM[1] * 100), step: 1, value: Math.round(cap.zoom * 100), width: 172,
          format: (n) => `${n}%`, onInput: (n) => d.capture.zoom(n / 100),
        } } },
        { key: 'how-2', kind: 'btn', html: sceneBtn },
        { key: 'how-3', kind: 'btn', html: `<button class="fill lens" data-act="lens" aria-label="Lens: focus and light">${ICON.lens}Lens</button>` },
        { key: 'do', kind: 'acts', html: filming
          ? `<button class="shoot busy" aria-label="Filming" disabled></button><button class="done" data-act="film-cancel">Cancel <kbd>Esc</kbd></button>`
          : seg('mode', 'Photo or moment', [{ html: 'Photo', title: 'A still postcard' }, { html: 'Moment', title: `A short video, ${FPS} frames a second` }], cap.moment ? 1 : 0, 'mode')
            + (cap.moment ? `<button class="len" data-act="len" title="Clip length (click to change)">${LENGTHS[cap.len]} s</button>` : '')
            + `<button class="shoot${cap.moment ? ' rec' : ''}" data-act="shoot" aria-label="${cap.moment ? 'Film a clip' : 'Take the postcard'} · Space" title="${cap.moment ? 'Film a clip' : 'Take the postcard'} · Space"></button>`
            + DIVIDER + done('capture-done', ICON.check) },
      ];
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
    dock.setOpen(panel.view === 'build' || panel.view === 'scene' || panel.view === 'lens' ? panel.view : null);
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

  // a press anywhere else puts the panel away (a press on the island only closes it; it doesn't also act there)
  addEventListener('pointerdown', (e) => {
    if (!panel.view) return;
    const n = e.target as Node;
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
      if (clock.label !== lastLabel) { lastLabel = clock.label; fill(); if (panel.view === 'scene') sceneView.sync(); }
    },
    /** Keys for the interface; returns true when the key was used. */
    key(e: KeyboardEvent) {
      const k = e.key.toLowerCase();
      if (panel.view === 'keys' && k !== 'escape' && e.key !== '?') { e.preventDefault(); keys.keydown(e); return true; }
      if (filming) { if (k === 'escape') filming.cancel = true; e.preventDefault(); return true; } // nothing else while filming
      if (k === 'escape') return more.close() || closePanel() || capView.closePrint() || closeCapture();
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (e.key === '?') { toggleView('keys'); return true; }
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
    togglePlay() { clock.playing = !clock.playing; sceneView.sync(); fill(); d.scene.changed(); },
    /** The build thumbnails need redrawing (the season or the look changed). */
    invalidateThumbs() { build.invalidate(); dock.el.querySelectorAll<HTMLCanvasElement>('canvas[data-thumb]').forEach((c) => { c.dataset.ready = ''; c.dataset.asked = ''; }); fill(); },
    /** The panel or menu is open (Escape closes it before anything else). */
    get busy() { return !!panel.view || more.open; },
    /** The viewfinder is framing a shot. */
    get capturing() { return cap !== null; },
    /** The shot's zoom was set (the wheel, a pinch, + −, or the slider): the slider follows, and it's kept. */
    shotZoomed(z: number) {
      if (!cap) return;
      cap.zoom = z; keepCap();
      const sl = dock.slider('how-1'), n = Math.round(z * 100);
      if (sl && Math.abs(sl.get() - n) >= 1) sl.set(n);
    },
    setSeason(s: SeasonName) { season = s; sceneView.setSeason(s); dock.render(specs(), fill); },
    setLetChange(on: boolean) { sceneView.setLetChange(on); },
    setWeather(k: WeatherKind) { sceneView.setWeather(k); },
    setAutoWeather(on: boolean) { sceneView.setAutoWeather(on); },
    syncClock() { sceneView.sync(); fill(); },
  };
}

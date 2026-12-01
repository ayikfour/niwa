import { ITEMS } from '../objects/catalog';
import type { Vector2, Vector3 } from 'three';
import type { ThumbId } from '../render/thumbs';
import type { History } from '../tools/history';
import { WORLD_TOOLS, type Tools, type ToolId } from '../tools/tools';
import type { SeasonName } from '../world/seasons';
import type { Clock } from '../world/sky';
import type { WeatherKind } from '../world/weather';
import { createBuildView } from './buildView';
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
  const keys = createKeysView();
  let season: SeasonName = 'spring';
  /** The item in hand when Erase was switched on from it (Erase off goes back to it). */
  let before: ToolId = null;

  const views = {
    build: { label: 'Build', el: build.el, shown: (on: boolean) => build.shown(on) },
    scene: { label: 'Time, weather and season', el: sceneView.el, shown: (on: boolean) => { if (on) sceneView.shown(); } },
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
    if (a === 'build') toggleView('build');
    else if (a === 'scene') toggleView('scene');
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

  const specs = (): PillSpec[] => {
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
      { key: 'how-0', kind: 'btn', html: `<button class="fill sc" data-act="scene" aria-label="Time, weather and season"><i class="dot"></i><b></b><span class="t"></span></button>` },
      { key: 'do', kind: 'acts', html: act('erase', 'Erase · X', ICON.erase) + DIVIDER + act('undo', 'Undo · ⌘Z', ICON.undo) + act('redo', 'Redo · ⇧⌘Z', ICON.redo) },
    ];
  };

  /** The live parts of the pills: the clock, the hint line, thumbnails, buttons' states, slider values. */
  const fill = () => {
    const sc = dock.pill('how-0')?.querySelector<HTMLElement>('.sc');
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
    dock.setOpen(panel.view === 'build' || panel.view === 'scene' ? panel.view : null);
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
    if (panel.contains(n) || dock.el.contains(n)) return;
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
      if (k === 'escape') return more.close() || closePanel();
      if (e.metaKey || e.ctrlKey || e.altKey) return false;
      if (e.key === '?') { toggleView('keys'); return true; }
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
    setSeason(s: SeasonName) { season = s; sceneView.setSeason(s); dock.render(specs(), fill); },
    setLetChange(on: boolean) { sceneView.setLetChange(on); },
    setWeather(k: WeatherKind) { sceneView.setWeather(k); },
    setAutoWeather(on: boolean) { sceneView.setAutoWeather(on); },
    syncClock() { sceneView.sync(); fill(); },
  };
}

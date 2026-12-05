import { ITEM_IDS, ITEMS, type ItemId } from '../objects/catalog';
import { THUMB, type ThumbId } from '../render/thumbs';
import { WORLD_TOOLS, type ToolId } from '../tools/tools';
import { useText } from './usage';

const CATEGORIES = ['Paths', 'Terrain', 'Nature', 'Houses', 'Decor', 'Lights'] as const;
type Cat = typeof CATEGORIES[number];
/** The plants offered so far: the trees grown to suit their place, and the leafy bush (the older models stay out of the menu). */
const NATURE: readonly ItemId[] = ['oak', 'maple', 'bush'];
type Entry = { id: Exclude<ToolId, null | 'delete'>; label: string; cat: Cat };

export interface BuildViewHandlers {
  pick(t: ToolId): void;
  /** The view showed a category whose thumbnails are missing or stale: render them into these canvases. */
  thumbs(canvases: Map<ThumbId, HTMLCanvasElement>): void;
  cancelThumbs(): void;
  /** The brush size now, for the hover line. */
  brush(): number;
}

/**
 * The Build view: the categories as tabs, then the category's items in a four-column grid that starts at the left
 * and keeps two rows' height on every tab (so the panel never jumps), each item the game's own thumbnail. A line at
 * the bottom says what the hovered item does, or how many items the tab has and their number keys.
 */
export function createBuildView(h: BuildViewHandlers) {
  const entries: Entry[] = [
    ...WORLD_TOOLS.filter((w) => w.category !== 'Nature').map((w) => ({ id: w.id, label: w.label, cat: w.category as Cat })),
    // the trees, then the fields and the canals that water them
    ...NATURE.map((id) => ({ id, label: ITEMS[id].label, cat: 'Nature' as Cat })),
    ...WORLD_TOOLS.filter((w) => w.category === 'Nature').map((w) => ({ id: w.id, label: w.label, cat: 'Nature' as Cat })),
    // one procedural house, refined until it's right (earlier designs and sizes stay loadable but out of the menu)
    { id: 'townhouse' as const, label: ITEMS.townhouse.label, cat: 'Houses' as Cat },
    { id: 'kura' as const, label: ITEMS.kura.label, cat: 'Houses' as Cat },
    { id: 'mill' as const, label: ITEMS.mill.label, cat: 'Houses' as Cat },
    { id: 'jinja' as const, label: ITEMS.jinja.label, cat: 'Houses' as Cat },
    { id: 'toriiGate' as const, label: ITEMS.toriiGate.label, cat: 'Houses' as Cat },
    // garden decorations (water features, field things), and the lamps on a tab of their own; the other object
    // categories stay out of the menu
    ...ITEM_IDS.filter((id) => ITEMS[id].category === 'Decor').map((id) => ({ id, label: ITEMS[id].label, cat: (ITEMS[id].light ? 'Lights' : 'Decor') as Cat })),
  ];
  const el = document.createElement('div'); el.className = 'v-build';
  el.innerHTML = `<div class="sgm tabs" role="tablist" aria-label="Categories"><i class="hl"></i></div><div class="grid" role="group"></div><div class="bfoot"><span class="txt"></span></div>`;
  const tabs = el.querySelector<HTMLElement>('.tabs')!, grid = el.querySelector<HTMLElement>('.grid')!, foot = el.querySelector<HTMLElement>('.bfoot')!;

  const canvases = new Map<Cat, Map<ThumbId, HTMLCanvasElement>>(CATEGORIES.map((c) => [c, new Map()]));
  const items = new Map<Cat, HTMLButtonElement[]>(CATEGORIES.map((c) => [c, []]));
  const byTool = new Map<ToolId, HTMLButtonElement>();
  for (const e of entries) {
    const c = document.createElement('canvas'); c.width = c.height = THUMB;
    canvases.get(e.cat)!.set(e.id, c);
    const b = document.createElement('button');
    b.className = 'item'; b.dataset.tool = e.id; b.dataset.label = e.label;
    b.innerHTML = `<span class="k"></span>`;
    const n = document.createElement('span'); n.className = 'n'; n.textContent = e.label;
    b.append(c, n);
    b.addEventListener('click', () => h.pick(e.id));
    b.addEventListener('pointerenter', () => setFoot(e));
    b.addEventListener('focus', () => setFoot(e));
    items.get(e.cat)!.push(b); byTool.set(e.id, b);
  }
  const tabBtns = new Map<Cat, HTMLButtonElement>();
  for (const c of CATEGORIES) {
    const b = document.createElement('button');
    b.setAttribute('role', 'tab'); b.textContent = c;
    b.addEventListener('click', () => show(c));
    tabBtns.set(c, b); tabs.append(b);
  }
  grid.addEventListener('pointerleave', () => setFoot(null));

  let cat: Cat = 'Paths', visible = false;
  const stale = new Set<Cat>(CATEGORIES);
  const footDefault = () => {
    const n = items.get(cat)!.length;
    return `${n} ${n === 1 ? 'item' : 'items'} · press <kbd>1</kbd>${n > 1 ? `–<kbd>${Math.min(n, 9)}</kbd>` : ''} to pick`;
  };
  let footHtml = '';
  const setFoot = (e: Entry | null) => {
    const html = e ? `<b>${e.label}</b> · ${useText(e.id, h.brush())}` : footDefault();
    if (html === footHtml) return;
    footHtml = html;
    const t = document.createElement('span'); t.className = 'txt'; t.innerHTML = html;
    foot.replaceChildren(t);
  };
  const slideTab = (instant: boolean) => {
    const hl = tabs.querySelector<HTMLElement>('.hl')!, b = tabBtns.get(cat)!;
    if (instant || !hl.dataset.on) hl.style.transition = 'none';
    hl.style.width = `${b.offsetWidth}px`; hl.style.height = `${b.offsetHeight}px`;
    hl.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    hl.style.opacity = '1';
    if (hl.style.transition === 'none') { void hl.offsetWidth; hl.style.transition = ''; }
    hl.dataset.on = '1';
  };
  /** Ask for every tab's missing or stale thumbnails, this tab's first (switching tabs then finds them drawn). */
  const drawAll = () => {
    const missing = new Map<ThumbId, HTMLCanvasElement>();
    for (const c of [cat, ...CATEGORIES.filter((k) => k !== cat)]) {
      const all = canvases.get(c)!;
      if (stale.delete(c)) all.forEach((x) => { x.dataset.ready = ''; });
      for (const [id, x] of all) if (x.dataset.ready !== '1') missing.set(id, x);
    }
    if (missing.size) h.thumbs(missing);
  };
  const drawCurrent = () => { if (visible) drawAll(); };
  const show = (c: Cat, instant = false) => {
    if (c !== cat) h.cancelThumbs();
    const changed = c !== cat || !grid.children.length;
    cat = c;
    tabBtns.forEach((b, k) => b.setAttribute('aria-selected', String(k === c)));
    if (changed) {
      items.get(c)!.forEach((b, i) => {
        b.querySelector('.k')!.textContent = String(i + 1);
        b.setAttribute('aria-label', `${b.dataset.label} (${i + 1})`);
      });
      grid.replaceChildren(...items.get(c)!);
      grid.scrollTop = 0;
      if (!instant) { grid.classList.remove('in'); void grid.offsetWidth; grid.classList.add('in'); }
    }
    slideTab(instant);
    footHtml = ''; setFoot(null);
    drawCurrent();
  };
  show(cat, true);

  return {
    el,
    /** The view went on or off screen (what's still being drawn for it carries on: see warm). */
    shown(on: boolean) {
      visible = on;
      if (on) { requestAnimationFrame(() => slideTab(true)); footHtml = ''; setFoot(null); drawCurrent(); }
    },
    /** Have every thumbnail drawn while the view is away (idle time after a load or a new season), so it opens full. */
    warm() { if (!visible) drawAll(); },
    /** Thumbnails need redrawing (the season or the look changed): now if showing, else when it next shows. */
    invalidate() { CATEGORIES.forEach((c) => stale.add(c)); drawCurrent(); },
    /** The thumbnail canvas for a tool (drawn once its category has been shown). */
    thumb(id: ThumbId) { for (const m of canvases.values()) { const c = m.get(id); if (c) return c; } return undefined; },
    /** Number keys pick the n-th item of the open tab. */
    pick(n: number) {
      const b = items.get(cat)![n - 1];
      if (!b) return false;
      b.click(); return true;
    },
    /** The active tool: its item is marked, and the tab follows it (e.g. after picking with a key). */
    setTool(t: ToolId) {
      byTool.forEach((b, id) => b.classList.toggle('on', id === t));
      const e = entries.find((x) => x.id === t);
      if (e && e.cat !== cat) show(e.cat, true);
    },
  };
}

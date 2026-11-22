import { ITEM_IDS, ITEMS, type ItemId } from '../objects/catalog';
import { THUMB, type ThumbId } from '../render/thumbs';
import { WORLD_TOOLS, type ToolId } from '../tools/tools';

export interface BuildHandlers {
  select(t: ToolId): void;
  undo(): void;
  redo(): void;
  reset(): void;
  /** The menu opened and its thumbnails are missing or stale: render them into these canvases. */
  thumbs(canvases: Map<ThumbId, HTMLCanvasElement>): void;
  cancelThumbs(): void;
}

const CATEGORIES = ['Paths', 'Water & land', 'Nature', 'Houses', 'Decor'] as const;
/** The plants offered so far: only the trees grown to suit their place (the older models stay out of the menu). */
const NATURE: readonly ItemId[] = ['oak'];
type Cat = typeof CATEGORIES[number];

const svg = (d: string) => `<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  build: svg('<path d="M3 9.5 10 4l7 5.5"/><path d="M5 8v8h10V8"/><path d="M8.5 16v-4h3v4"/>'),
  select: svg('<path d="M5 3.5 15 9l-4.4 1.2L8.4 14.6z"/>'),
  erase: svg('<path d="m8 16-4-4 7.5-7.5 4 4L10 14"/><path d="M8 16h8"/><path d="m7 9 4 4"/>'),
  undo: svg('<path d="M7.5 5 4 8.5 7.5 12"/><path d="M4 8.5h7.5a4 4 0 0 1 0 8H9"/>'),
  redo: svg('<path d="M12.5 5 16 8.5 12.5 12"/><path d="M16 8.5H8.5a4 4 0 0 0 0 8H11"/>'),
  reset: svg('<path d="M4 10a6 6 0 1 0 1.8-4.3"/><path d="M4 4v3.5h3.5"/>'),
};

/**
 * The build menu: a dock (Build, Select, Delete, Undo, Redo, Reset) at the bottom left, and a glassy panel
 * above it with categories down the side and item tiles showing thumbnails rendered by the game itself.
 * The active tool's hint sits at the bottom centre.
 */
export function createBuildMenu(h: BuildHandlers) {
  const dock = document.createElement('div');
  dock.className = 'dock glass';
  const panel = document.createElement('div');
  panel.className = 'build glass';
  panel.hidden = true;
  const hint = document.createElement('div');
  hint.className = 'tool-hint chip';
  document.body.append(panel, dock, hint);

  const btn = (html: string, title: string, on: () => void, cls = '') => {
    const b = document.createElement('button');
    b.innerHTML = html; b.title = title; b.className = cls; b.setAttribute('aria-label', title.split(' (')[0]);
    b.addEventListener('click', on);
    return b;
  };

  // ---------- dock ----------
  const build = btn(`${ICON.build}<span>Build</span>`, 'Build (B)', () => setOpen(panel.hidden), 'primary');
  const select = btn(ICON.select, 'Select & move (Esc)', () => h.select(null));
  const erase = btn(ICON.erase, 'Delete (X) · or right-click anything', () => h.select('delete'));
  const undo = btn(ICON.undo, 'Undo (⌘Z)', h.undo), redo = btn(ICON.redo, 'Redo (⇧⌘Z)', h.redo);
  const sep = () => { const s = document.createElement('span'); s.className = 'sep'; return s; };
  // Reset asks first: the button turns into "Reset island? Yes / No".
  const reset = btn(ICON.reset, 'Reset island: clear everything back to flat, empty meadow (undoable)', () => confirmMode(true), 'quiet');
  const ask = document.createElement('span'); ask.className = 'ask';
  ask.append('Reset island?', btn('Yes, reset', 'Yes, reset', () => { confirmMode(false); h.reset(); }, 'danger'), btn('No', 'No', () => confirmMode(false)));
  const confirmMode = (on: boolean) => { reset.hidden = on; ask.hidden = !on; };
  confirmMode(false);
  dock.append(build, sep(), select, erase, sep(), undo, redo, sep(), reset, ask);

  // ---------- panel ----------
  const side = document.createElement('div'); side.className = 'cats';
  const grid = document.createElement('div'); grid.className = 'items';
  panel.append(side, grid);
  const entries: { id: Exclude<ToolId, null | 'delete'>; label: string; cat: Cat }[] = [
    ...WORLD_TOOLS.map((w) => ({ id: w.id, label: w.label, cat: w.category as Cat })),
    ...NATURE.map((id) => ({ id, label: ITEMS[id].label, cat: 'Nature' as Cat })),
    // one procedural house, refined until it's right (earlier designs and sizes stay loadable but out of the menu)
    { id: 'townhouse' as const, label: ITEMS.townhouse.label, cat: 'Houses' as Cat },
    // garden decorations (stone lantern, water features); the other object categories stay out of the menu
    ...ITEM_IDS.filter((id) => ITEMS[id].category === 'Decor').map((id) => ({ id, label: ITEMS[id].label, cat: 'Decor' as Cat })),
  ];
  const canvases = new Map<Cat, Map<ThumbId, HTMLCanvasElement>>(CATEGORIES.map(c => [c, new Map()]));
  const tiles = new Map<ToolId, HTMLButtonElement>();
  const catBtns = new Map<Cat, HTMLButtonElement>(), catGrids = new Map<Cat, HTMLElement>();
  for (const cat of CATEGORIES) {
    const b = btn(cat, cat, () => showCat(cat));
    catBtns.set(cat, b); side.append(b);
    const g = document.createElement('div'); g.className = 'grid'; g.hidden = true;
    catGrids.set(cat, g); grid.append(g);
  }
  for (const e of entries) {
    const c = document.createElement('canvas'); c.width = c.height = THUMB;
    canvases.get(e.cat)!.set(e.id, c);
    const n = catGrids.get(e.cat)!.children.length + 1;
    const t = btn('', `${e.label} (${n})`, () => h.select(e.id), 'tile');
    const l = document.createElement('span'); l.textContent = e.label;
    t.append(c, l);
    tiles.set(e.id, t); catGrids.get(e.cat)!.append(t);
  }

  let cat: Cat = 'Paths';
  const stale = new Set<Cat>(CATEGORIES);
  const drawCurrent = () => {
    if (panel.hidden) return;
    const all = canvases.get(cat)!;
    if (stale.delete(cat)) all.forEach(c => { c.dataset.ready = ''; });
    const missing = new Map([...all].filter(([, c]) => c.dataset.ready !== '1'));
    if (missing.size) h.thumbs(missing);
  };
  const showCat = (c: Cat) => {
    if (c !== cat) h.cancelThumbs();
    cat = c;
    catBtns.forEach((b, k) => b.classList.toggle('on', k === c));
    catGrids.forEach((g, k) => { g.hidden = k !== c; });
    drawCurrent();
  };
  showCat(cat);
  const setOpen = (open: boolean) => {
    panel.hidden = !open; build.classList.toggle('on', open);
    if (open) drawCurrent();
    else h.cancelThumbs();
  };

  return {
    get open() { return !panel.hidden; },
    setOpen,
    /** Thumbnails need redrawing (the season changed): now if the menu is open, else when it next opens. */
    invalidate() { CATEGORIES.forEach(c => stale.add(c)); drawCurrent(); },
    /** Number keys pick the n-th item of the open category. */
    pick(n: number) {
      if (panel.hidden) return false;
      const t = catGrids.get(cat)!.children[n - 1] as HTMLButtonElement | undefined;
      t?.click(); return !!t;
    },
    update(tool: ToolId, rot: number, brush: number, brushRadius: number, canUndo: boolean, canRedo: boolean, selected: string | null, selectedItem: ItemId | null = null) {
      tiles.forEach((b, id) => b.classList.toggle('on', id === tool));
      select.classList.toggle('on', tool === null); erase.classList.toggle('on', tool === 'delete');
      undo.disabled = !canUndo; redo.disabled = !canRedo;
      // the open category follows the tool (e.g. after picking with a key)
      const e = entries.find((x) => x.id === tool);
      if (e && e.cat !== cat) showCat(e.cat);
      let text = '';
      const item = selectedItem ? ITEMS[selectedItem] : null;
      // a grown tree has handles for its height and spread (and, being round, doesn't turn)
      if (tool === null && selected && item?.adapts && !item.sized) text = `${selected} · Drag: move · Handles: height and spread · Delete: remove · Esc: deselect`;
      else if (tool === null && selected && item?.sized) text = `${selected} · Drag: move · R: rotate · Handles: storeys, frontage and depth (on the block clicked) · Put a house over it: they join · Delete: remove · Esc: deselect`;
      else if (tool === null && selected) text = `${selected} · Drag: move${item && !item.rotates ? '' : ' · R: rotate'} · Delete: remove · Esc: deselect`;
      else if (tool === 'delete') text = `Delete (brush ${brush + 1}/4) · Click or drag to erase · [ ]: brush size · Esc: done`;
      else if (tool && !(tool in ITEMS)) {
        const w = WORLD_TOOLS.find((x) => x.id === tool)!;
        text = `${w.label}${tool === 'water' ? ` (width ${brush + 1})` : ''} · ${w.hint} · Esc: done`;
      } else if (tool) {
        const def = ITEMS[tool as keyof typeof ITEMS], parts = [`${def.label}`];
        if (def.grid) parts.push('Click: place', `R: rotate (${rot * 90}°)`);
        if (def.varies) parts.push('V: another design');
        else parts.push(brush === 0 ? 'Click or drag: place' : `Drag: paint (brush ${brushRadius})`, '[ ]: brush size');
        if (def.rotates && !def.grid) parts.push(`R: rotate (${rot * 90}°)`);
        parts.push('Esc: done');
        text = parts.join(' · ');
      }
      hint.textContent = text; hint.hidden = !text;
    },
  };
}

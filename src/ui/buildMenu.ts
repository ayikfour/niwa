import { ITEM_IDS, ITEMS, type ItemId } from '../objects/catalog';
import { THUMB, type ThumbId } from '../render/thumbs';
import { WORLD_TOOLS, type ToolId } from '../tools/tools';
import type { createCursorHint } from './cursorHint';
import { ENSO, hanko, replay } from './icons';
import { landBadge, sprite, TOOL } from './pixel';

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
type Cat = typeof CATEGORIES[number];
/** Each category's kanji, shown with its English name under it. */
const KANJI: Record<Cat, string> = { Paths: '道', 'Water & land': '水', Nature: '木', Houses: '家', Decor: '飾' };
/** The plants offered so far: only the trees grown to suit their place (the older models stay out of the menu). */
const NATURE: readonly ItemId[] = ['oak'];
/** Cards in one hand; a bigger category leaves the rest in a deck to draw from. */
const PER_HAND = 7;
/** Degrees between neighbouring cards, and the widest the whole fan may open. */
const STEP = 9, SPREAD = 48;

type Entry = { id: Exclude<ToolId, null | 'delete'>; label: string; cat: Cat };

/**
 * The tools along the bottom (Build, Select, Erase, Undo, Redo, Reset): pixel garden objects with their names,
 * on one brushstroke, the active tool sitting on a vermilion seal. And the build
 * menu: a category dealt as a fanned hand of paper cards rising from the Build button, the cards showing
 * thumbnails rendered by the game itself. A category with more than seven items keeps the rest in a deck beside
 * the hand (click it, or scroll over the cards, to draw the next hand). Picking a card stamps it and puts the
 * hand away; the active tool's hint then rides beside the cursor.
 */
export function createBuildMenu(h: BuildHandlers, hint: ReturnType<typeof createCursorHint>) {
  const veil = document.createElement('div'); veil.className = 'build-veil';
  const dock = document.createElement('div'); dock.className = 'dock sw';
  const hand = document.createElement('div'); hand.className = 'hand';
  const cats = document.createElement('div'); cats.className = 'cats sw'; cats.setAttribute('role', 'tablist'); cats.setAttribute('aria-label', 'Categories');
  const deck = document.createElement('button'); deck.className = 'deck'; deck.setAttribute('aria-label', 'Draw the next hand');
  deck.innerHTML = '<span class="back"></span><span class="back"></span><span class="back"><span class="seal">庭</span></span><span class="label"></span>';
  document.body.append(veil, hand, deck, cats, dock);
  const menuParts = [hand, deck, cats];

  const btn = (html: string, label: string, on: () => void, cls = '') => {
    const b = document.createElement('button');
    b.innerHTML = html; b.className = cls; b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => { on(); if (e.detail > 0) b.blur(); });
    return b;
  };
  const tool = (name: keyof typeof TOOL, label: string, key: string, on: () => void) => {
    const b = btn(`<span class="ic"></span><span class="lb">${label}</span>`, label, on);
    b.querySelector('.ic')!.append(sprite(TOOL[name]));
    b.title = `${label} (${key})`;
    return b;
  };

  // ---------- dock ----------
  const build = tool('build', 'Build', 'B', () => setOpen(!open));
  const select = tool('select', 'Select', 'Esc', () => h.select(null));
  const erase = tool('erase', 'Erase', 'X or right-click', () => h.select('delete'));
  const undo = tool('undo', 'Undo', '⌘Z', () => { replay(undo, 'nudge', 360); h.undo(); });
  const redo = tool('redo', 'Redo', '⇧⌘Z', () => { replay(redo, 'nudge', 360); h.redo(); });
  const gap = () => { const s = document.createElement('span'); s.className = 'gap'; return s; };
  // Reset asks first, in place: the button turns into "Reset island? Yes, reset / No".
  const reset = tool('reset', 'Reset', 'clears the island back to meadow, undoable', () => confirmMode(true));
  reset.classList.add('quiet');
  const ask = document.createElement('span'); ask.className = 'ask';
  ask.append('Reset island?', btn('Yes, reset', 'Yes, reset', () => { confirmMode(false); h.reset(); }, 'danger'), btn('No', 'No', () => confirmMode(false)));
  const confirmMode = (on: boolean) => { reset.hidden = on; ask.hidden = !on; };
  confirmMode(false);
  dock.append(build, select, erase, gap(), undo, redo, gap(), reset, ask);

  // ---------- cards ----------
  const entries: Entry[] = [
    ...WORLD_TOOLS.map((w) => ({ id: w.id, label: w.label, cat: w.category as Cat })),
    ...NATURE.map((id) => ({ id, label: ITEMS[id].label, cat: 'Nature' as Cat })),
    // one procedural house, refined until it's right (earlier designs and sizes stay loadable but out of the menu)
    { id: 'townhouse' as const, label: ITEMS.townhouse.label, cat: 'Houses' as Cat },
    // garden decorations (stone lantern, water features); the other object categories stay out of the menu
    ...ITEM_IDS.filter((id) => ITEMS[id].category === 'Decor').map((id) => ({ id, label: ITEMS[id].label, cat: 'Decor' as Cat })),
  ];
  const canvases = new Map<Cat, Map<ThumbId, HTMLCanvasElement>>(CATEGORIES.map((c) => [c, new Map()]));
  const cards = new Map<Cat, HTMLButtonElement[]>(CATEGORIES.map((c) => [c, []]));
  const byTool = new Map<ToolId, HTMLButtonElement>();
  for (const e of entries) {
    const list = cards.get(e.cat)!;
    const c = document.createElement('canvas'); c.width = c.height = THUMB;
    canvases.get(e.cat)!.set(e.id, c);
    const b = btn('', e.label, () => pickCard(e), 'card');
    b.dataset.tool = e.id;
    const l = document.createElement('span'); l.className = 'lbl'; l.textContent = e.label;
    b.append(c, l);
    const badge = landBadge(e.id);
    if (badge) { const s = document.createElement('span'); s.className = 'badge'; s.append(badge); b.append(s); }
    b.insertAdjacentHTML('beforeend', `<span class="k">${KANJI[e.cat]}</span><span class="num"></span><span class="seal">${hanko()}</span>`);
    list.push(b); byTool.set(e.id, b);
  }
  const catBtns = new Map<Cat, HTMLButtonElement>();
  for (const c of CATEGORIES) {
    const b = btn(`<span class="kj">${ENSO}${KANJI[c]}</span><span class="en">${c}</span>`, c, () => showCat(c, true));
    b.setAttribute('role', 'tab');
    catBtns.set(c, b); cats.append(b);
  }

  let open = false, cat: Cat = 'Paths', page = 0, closeTimer = 0, lastTool: ToolId = null;
  const pages = () => Math.ceil(cards.get(cat)!.length / PER_HAND);
  const inHand = () => cards.get(cat)!.slice(page * PER_HAND, page * PER_HAND + PER_HAND);

  const stale = new Set<Cat>(CATEGORIES);
  const drawCurrent = () => {
    if (!open) return;
    const all = canvases.get(cat)!;
    if (stale.delete(cat)) all.forEach((c) => { c.dataset.ready = ''; });
    const missing = new Map([...all].filter(([, c]) => c.dataset.ready !== '1'));
    if (missing.size) h.thumbs(missing);
  };

  /** Lay the current page of the category out as a fan and deal it. */
  const deal = (animate: boolean) => {
    const put = () => {
      const now = inHand(), n = now.length, step = Math.min(STEP, SPREAD / Math.max(1, n - 1));
      now.forEach((b, i) => {
        b.style.setProperty('--i', String(i));
        b.style.setProperty('--a', `${(i - (n - 1) / 2) * step}deg`);
        b.querySelector('.num')!.textContent = String(i + 1);
        b.title = `${b.getAttribute('aria-label')} (${i + 1})`;
      });
      hand.classList.remove('dealt', 'out');
      hand.replaceChildren(...now);
      const total = cards.get(cat)!.length, left = total - (page + 1) * PER_HAND;
      deck.classList.toggle('has', total > PER_HAND);
      deck.querySelector('.label')!.innerHTML = `<b>${left > 0 ? `${left} more` : 'Back to first'}</b>hand ${page + 1} of ${pages()}`;
      void hand.offsetWidth;
      requestAnimationFrame(() => hand.classList.add('dealt'));
    };
    if (animate && open && hand.children.length && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      hand.classList.add('out'); setTimeout(put, 220);
    } else put();
  };
  const showCat = (c: Cat, animate = false) => {
    if (c !== cat) { h.cancelThumbs(); page = 0; }
    const changed = c !== cat;
    cat = c;
    catBtns.forEach((b, k) => { b.classList.toggle('on', k === c); b.setAttribute('aria-selected', String(k === c)); });
    if (changed || !hand.children.length) deal(animate);
    drawCurrent();
  };
  const nextPage = (dir: number) => { if (pages() < 2) return; page = (page + dir + pages()) % pages(); deal(true); };
  deck.addEventListener('click', () => nextPage(1));
  let wheelLock = 0;
  hand.addEventListener('wheel', (e) => {
    if (!open || pages() < 2) return;
    e.preventDefault();
    const now = performance.now(); if (now < wheelLock) return;
    wheelLock = now + 450;
    nextPage(e.deltaY > 0 || e.deltaX > 0 ? 1 : -1);
  }, { passive: false });

  const pickCard = (e: Entry) => {
    clearTimeout(closeTimer);
    h.select(e.id);
    // the seal stamps the card, then the hand goes away so the island is clear to place on
    closeTimer = window.setTimeout(() => setOpen(false), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 480);
  };
  const setOpen = (next: boolean) => {
    clearTimeout(closeTimer);
    if (next === open) return;
    open = next;
    document.body.classList.toggle('build-open', open);
    if (open) { deal(false); drawCurrent(); } else h.cancelThumbs();
    build.classList.toggle('on', open || build.classList.contains('active'));
    select.classList.toggle('on', !open && lastTool === null);
  };
  showCat(cat);
  // a press anywhere else puts the hand away
  addEventListener('pointerdown', (e) => {
    if (!open) return;
    const t = e.target as Node;
    if (dock.contains(t) || menuParts.some((p) => p.contains(t))) return;
    setOpen(false);
  });

  return {
    get open() { return open; },
    setOpen,
    /** Thumbnails need redrawing (the season changed): now if the menu is open, else when it next opens. */
    invalidate() { CATEGORIES.forEach((c) => stale.add(c)); drawCurrent(); },
    /** Number keys pick the n-th card of the hand. */
    pick(n: number) {
      if (!open) return false;
      const b = inHand()[n - 1];
      b?.click(); return !!b;
    },
    update(tool: ToolId, rot: number, brush: number, brushRadius: number, canUndo: boolean, canRedo: boolean, selected: string | null, selectedItem: ItemId | null = null) {
      byTool.forEach((b, id) => b.classList.toggle('on', id === tool));
      const building = tool !== null && tool !== 'delete';
      build.classList.toggle('active', building);
      build.classList.toggle('on', open || building);
      lastTool = tool;
      select.classList.toggle('on', tool === null && !open); erase.classList.toggle('on', tool === 'delete');
      undo.disabled = !canUndo; redo.disabled = !canRedo;
      // the open category follows the tool (e.g. after picking with a key)
      const e = entries.find((x) => x.id === tool);
      if (e && e.cat !== cat) showCat(e.cat);

      const item = selectedItem ? ITEMS[selectedItem] : null;
      if (tool === null && selected) {
        const parts = ['Drag: move'];
        // a grown tree has handles for its height and spread (and, being round, doesn't turn)
        if (item?.adapts && !item.sized) parts.push('Handles: height and spread');
        else if (item?.sized) parts.push('R: rotate', 'Handles: storeys, frontage, depth');
        else if (!item || item.rotates) parts.push('R: rotate');
        parts.push('Delete: remove', 'Esc: deselect');
        hint.set('select', selected, parts);
      } else if (tool === 'delete') {
        hint.set('delete', 'Delete', ['Click or drag to erase', `[ ]: brush ${brush + 1}/4`, 'Esc: done']);
      } else if (tool && !(tool in ITEMS)) {
        const w = WORLD_TOOLS.find((x) => x.id === tool)!;
        hint.set(tool, `${w.label}${tool === 'water' ? ` (width ${brush + 1})` : ''}`, [...w.hint.split(' · '), 'Esc: done']);
      } else if (tool) {
        const def = ITEMS[tool as keyof typeof ITEMS], parts: string[] = [];
        if (def.grid) parts.push('Click: place', `R: rotate ${rot * 90}°`);
        if (def.varies) parts.push('V: another design');
        else parts.push(brush === 0 ? 'Click or drag: place' : `Drag: paint (brush ${brushRadius})`, '[ ]: brush size');
        if (def.rotates && !def.grid) parts.push(`R: rotate ${rot * 90}°`);
        parts.push('B: another', 'Esc: done');
        hint.set(tool, def.label, parts);
      } else hint.set('', '', []);
    },
  };
}

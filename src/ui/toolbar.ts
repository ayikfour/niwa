import { ITEM_IDS, ITEMS } from '../objects/catalog';
import { WORLD_TOOLS, type ToolId } from '../tools/tools';

export interface ToolbarHandlers {
  select(t: ToolId): void;
  undo(): void;
  redo(): void;
  reset(): void;
}

/**
 * Temporary bottom toolbar for milestone 2 (the glassy Build menu with thumbnails replaces it in milestone 5).
 */
export function createToolbar(h: ToolbarHandlers) {
  const bar = document.createElement('div');
  bar.className = 'toolbar glass';
  const hint = document.createElement('div');
  hint.className = 'tool-hint';
  document.body.append(hint, bar);

  const btn = (label: string, title: string, on: () => void, cls = '') => {
    const b = document.createElement('button');
    b.textContent = label; b.title = title; b.className = cls;
    b.addEventListener('click', on);
    return b;
  };
  const group = (name: string) => {
    const g = document.createElement('div'); g.className = 'group';
    const l = document.createElement('span'); l.className = 'label'; l.textContent = name;
    g.append(l); bar.append(g); return g;
  };

  const toolBtns = new Map<ToolId, HTMLButtonElement>();
  const groups = new Map<string, HTMLElement>();
  for (const name of ['Hand', 'Nature', 'Buildings', 'Paths', 'Water & land', 'Decor']) groups.set(name, group(name));
  const hand = btn('Select', 'Select & move (Esc)', () => h.select(null));
  toolBtns.set(null, hand);
  groups.get('Hand')!.append(hand);
  const tools: { id: ToolId; label: string; category: string }[] = [
    ...ITEM_IDS.map((id) => ({ id, label: ITEMS[id].label, category: ITEMS[id].category as string })),
    ...WORLD_TOOLS,
  ];
  for (const t of tools) {
    const b = btn(t.label, t.label, () => h.select(t.id));
    toolBtns.set(t.id, b); groups.get(t.category)!.append(b);
  }
  const edit = group('Edit');
  const del = btn('Delete', 'Delete (X) · or right-click anything', () => h.select('delete'));
  toolBtns.set('delete', del);
  const undo = btn('Undo', 'Undo (⌘Z)', h.undo), redo = btn('Redo', 'Redo (⇧⌘Z)', h.redo);
  edit.append(del, undo, redo);

  // Reset asks first: the button turns into "Reset island? Yes / No".
  const resetWrap = document.createElement('div'); resetWrap.className = 'group';
  const reset = btn('Reset island', 'Start over from the starter scene', () => confirmMode(true), 'quiet');
  const ask = document.createElement('span'); ask.className = 'ask';
  ask.append('Reset island?', btn('Yes, reset', '', () => { confirmMode(false); h.reset(); }, 'danger'), btn('No', '', () => confirmMode(false)));
  const confirmMode = (on: boolean) => { reset.hidden = on; ask.hidden = !on; };
  confirmMode(false);
  resetWrap.append(reset, ask); bar.append(resetWrap);

  return {
    update(tool: ToolId, rot: number, brush: number, brushRadius: number, canUndo: boolean, canRedo: boolean, selected: string | null) {
      toolBtns.forEach((b, id) => b.classList.toggle('on', id === tool));
      undo.disabled = !canUndo; redo.disabled = !canRedo;
      let text = '';
      if (tool === null && selected) text = `${selected} · Drag: move · R: rotate · Delete: remove · Esc: deselect`;
      else if (tool === 'delete') text = 'Click or drag over things to remove them · Esc: done';
      else if (tool && !(tool in ITEMS)) {
        const w = WORLD_TOOLS.find((x) => x.id === tool)!;
        text = `${w.label}${tool === 'water' ? ` (width ${brush + 1})` : ''} · ${w.hint} · Esc: done`;
      } else if (tool) {
        const def = ITEMS[tool as keyof typeof ITEMS], parts = [`${def.label}`];
        if (def.grid) parts.push('Click: place', `R: rotate (${rot * 90}°)`);
        else parts.push(brush === 0 ? 'Click or drag: place' : `Drag: paint (brush ${brushRadius})`, '[ ]: brush size');
        if (def.rotates && !def.grid) parts.push(`R: rotate (${rot * 90}°)`);
        parts.push('Esc: done');
        text = parts.join(' · ');
      }
      hint.textContent = text; hint.hidden = !text;
    },
  };
}

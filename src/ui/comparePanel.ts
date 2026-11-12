import { STYLE, type CalmLayers, type StyleMode } from '../render/style';

export interface CompareHandlers { snapshots(): void }

const LAYER_LABELS: [keyof CalmLayers, string][] = [
  ['grading', 'Grading'], ['palette', 'Palette'], ['ground', 'Ground'], ['edges', 'Edges'],
];
const MODEL_LABELS: [keyof CalmLayers, string][] = [
  ['trees', 'Puff trees'], ['bigTrees', 'Bigger'], ['rocks', 'Rocks'], ['ao', 'AO'], ['shadows', 'Shadows'],
];

/**
 * Calm-look prototype controls (bottom left): Current / Calm / Split, the calm layers, and the snapshot grid.
 * B flips between Current and Calm; V turns the split on and off. The split line is draggable.
 */
export function createComparePanel(h: CompareHandlers) {
  const el = document.createElement('div');
  el.className = 'compare glass';
  el.innerHTML = `
    <span class="modes"></span>
    <span class="sep"></span>
    <span class="layers"><span class="label">Colour</span></span>
    <span class="sep"></span>
    <span class="layers models"><span class="label">Models</span></span>
    <span class="sep"></span>
    <button class="snap" title="Save A/B snapshots: 3 views × 4 seasons × day, dusk, night">Snapshots</button>`;
  document.body.append(el);

  const line = document.createElement('div');
  line.className = 'split-line';
  line.innerHTML = '<span class="tag left">Current</span><span class="grip"></span><span class="tag right">Calm</span>';
  document.body.append(line);

  const modeBtns = new Map<StyleMode, HTMLButtonElement>();
  for (const [m, label, key] of [['current', 'Current', 'B'], ['calm', 'Calm', 'B'], ['split', 'Split', 'V']] as const) {
    const b = document.createElement('button');
    b.textContent = label; b.title = `${label} (${key})`;
    b.addEventListener('click', () => setMode(m));
    modeBtns.set(m, b); el.querySelector('.modes')!.append(b);
  }
  for (const [k, label, where] of [...LAYER_LABELS.map((x) => [...x, '.layers'] as const), ...MODEL_LABELS.map((x) => [...x, '.models'] as const)]) {
    const l = document.createElement('label');
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const box = l.querySelector('input')!;
    box.checked = STYLE.layers[k];
    box.addEventListener('change', () => { STYLE.layers[k] = box.checked; });
    el.querySelector(where)!.append(l);
  }
  const snap = el.querySelector<HTMLButtonElement>('.snap')!;
  snap.addEventListener('click', () => h.snapshots());

  // drag the split line
  line.addEventListener('pointerdown', (e) => {
    e.stopPropagation(); line.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => { STYLE.split = Math.min(0.95, Math.max(0.05, ev.clientX / innerWidth)); sync(); };
    const up = () => { line.removeEventListener('pointermove', move); line.removeEventListener('pointerup', up); };
    line.addEventListener('pointermove', move); line.addEventListener('pointerup', up);
  });

  function setMode(m: StyleMode) { STYLE.mode = m; sync(); }
  function sync() {
    for (const [m, b] of modeBtns) b.classList.toggle('on', m === STYLE.mode);
    line.hidden = STYLE.mode !== 'split';
    line.style.left = `${STYLE.split * 100}%`;
  }
  sync();

  return {
    key(k: string) {
      if (k === 'b') { setMode(STYLE.mode === 'calm' ? 'current' : 'calm'); return true; }
      if (k === 'v') { setMode(STYLE.mode === 'split' ? 'calm' : 'split'); return true; }
      return false;
    },
    busy(on: boolean, label = 'Snapshots') { snap.disabled = on; snap.textContent = label; },
  };
}

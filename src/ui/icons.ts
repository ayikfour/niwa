import {
  ChevronDown, CircleQuestionMark, CloudRain, createElement, Eraser, House, MousePointer2, Pause, Play, Redo2,
  RefreshCw, RotateCcw, Snowflake, Sun, Undo2, type IconNode,
} from 'lucide';

/** The interface icons (Lucide, imported one by one so the bundle carries only these). */
const ICONS = {
  build: House, select: MousePointer2, erase: Eraser, undo: Undo2, redo: Redo2, reset: RotateCcw,
  help: CircleQuestionMark, chevron: ChevronDown, auto: RefreshCw, play: Play, pause: Pause,
  clear: Sun, rain: CloudRain, snow: Snowflake,
} satisfies Record<string, IconNode>;
export type IconName = keyof typeof ICONS;

/** An icon as markup, for building the interface with template strings. */
export function icon(name: IconName, size = 24): string {
  const el = createElement(ICONS[name], { width: size, height: size, 'stroke-width': 1.75, 'aria-hidden': 'true' });
  return el.outerHTML;
}

/**
 * The ensō: a single brushstroke circle drawn around whatever is chosen (it draws itself in when its parent
 * gets `.on`). The roughening filter is added to the page once.
 */
export const ENSO = '<svg class="enso" viewBox="0 0 60 60" aria-hidden="true"><path pathLength="1" d="M27 7C13 9 5 21 7 34c2 13 15 21 28 19 13-2 21-14 18-28C51 14 41 6 30 6.5"/><path pathLength="1" d="M31 5.5C46 7 55 18 53.5 31"/></svg>';
let filterAdded = false;
export function addBrushFilter() {
  if (filterAdded) return;
  filterAdded = true;
  document.body.insertAdjacentHTML('beforeend',
    '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="brush-rough"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="4"/><feDisplacementMap in="SourceGraphic" scale="2.4"/></filter></svg>');
}

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Replay a one-shot CSS animation class on an element. */
export function replay(el: Element, cls: string, ms = 600) {
  if (reduced()) return;
  el.classList.remove(cls); void (el as HTMLElement).offsetWidth; el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), ms);
}
/** A small burst of particles from the middle of an element (petals, sparks, drops, flakes). */
export function burst(host: HTMLElement, kind: 'petal' | 'ray' | 'drop' | 'flake', color?: string) {
  if (reduced()) return;
  for (let i = 0; i < 9; i++) {
    const p = document.createElement('i');
    p.className = `fx ${kind}`;
    if (color) p.style.setProperty('--c', color);
    const falls = kind === 'drop' || kind === 'flake';
    const a = falls ? Math.PI / 2 + (Math.random() - 0.5) * 1.2 : (Math.PI * 2 * i) / 9, r = 24 + Math.random() * 18;
    p.style.setProperty('--dx', `${Math.cos(a) * r}px`); p.style.setProperty('--dy', `${Math.sin(a) * r}px`);
    p.style.animationDelay = `${Math.random() * 120}ms`;
    host.append(p);
    setTimeout(() => p.remove(), 1100);
  }
}

import type { PillSpec } from '../../src/ui/dock';
import { ICON } from '../../src/ui/icons';
import { noted, notes, type Verdict } from './store';

/** Small shared pieces of the desk, made of the game's interface. */
export const el = <T extends HTMLElement = HTMLElement>(html: string) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild as T; };
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const STOP = '<svg class="stop" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>';
/** The dock's play button: the seal, which turns to stop while something plays. */
export const playButton = (label: string) => `<button class="go" data-act="play" aria-label="${esc(label)}" title="Play or stop (Space)">${ICON.play}${STOP}</button>`;
export const VERDICTS = [['keep', 'Keep', '#8fb07a'], ['rework', 'Rework', '#d9a758'], ['drop', 'Drop', '#d9705c']] as const;

/** One of the desk's three views: what fills the stage, the panel of settings beside it, and its pills in the dock. */
export interface View {
  stage: HTMLElement[]; side: HTMLElement;
  pills(): PillSpec[];
  /** Put the dock's pills in step with what's going on. */
  sync(): void;
  act(a: string, button: HTMLElement): void;
  draw(): void; toggle(): void; stop(): void; show(): void;
  /** Bring one of its sounds or songs up. */
  open(id: string): void;
}
/** What a view asks of the desk. */
export interface Desk { redock(): void; dock(selector: string): HTMLElement | null }

/** A segmented control with the interface's sliding pill. `again` is for pressing the one that's on. */
export function sgm<T extends string>(opts: readonly (readonly [T, string, string?])[], value: T | '', label: string, on: (v: T) => void, again?: () => void) {
  const d = el(`<div class="sgm" role="radiogroup" aria-label="${label}"><i class="hl"></i>${opts.map(([v, t, dot]) => `<button type="button" role="radio" data-v="${v}">${dot ? `<i class="dot" style="--sd:${dot}"></i>` : ''}${t}</button>`).join('')}</div>`);
  const hl = d.querySelector<HTMLElement>('.hl')!, btns = [...d.querySelectorAll<HTMLElement>('button')];
  let now: T | '' = value;
  const place = (instant: boolean) => {
    const b = btns.find((x) => x.dataset.v === now);
    if (!b || !b.offsetWidth) { hl.style.opacity = '0'; delete hl.dataset.on; return; }
    const jump = instant || !hl.dataset.on;
    if (jump) hl.style.transition = 'none';
    hl.style.width = `${b.offsetWidth}px`; hl.style.height = `${b.offsetHeight}px`; hl.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    if (jump) { void hl.offsetWidth; hl.style.transition = ''; }
    hl.style.opacity = '1'; hl.dataset.on = '1';
  };
  const mark = (instant: boolean) => { btns.forEach((b) => b.setAttribute('aria-checked', String(b.dataset.v === now))); place(instant); };
  d.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (!b) return;
    const v = b.dataset.v as T; if (v === now) { again?.(); return; }
    now = v; mark(false); on(v);
  });
  new ResizeObserver(() => place(true)).observe(d);
  mark(true);
  return Object.assign(d, { pick(v: T | '') { if (v !== now) { now = v; mark(false); } } });
}

/** Keep, Rework or Drop, with a line for why. `id()` is what's being judged now. */
export function verdict(id: () => string) {
  const d = el('<div class="verdict"><textarea rows="2" aria-label="Note" placeholder="What’s wrong, or what you want"></textarea></div>'), input = d.querySelector('textarea')!;
  const set = (v: Verdict['v']) => noted(() => { (notes.verdicts[id()] ??= {}).v = v; });
  const choice = sgm(VERDICTS, '', 'Verdict', set, () => { choice.pick(''); set(undefined); });
  d.prepend(choice);
  const show = () => { const n = notes.verdicts[id()] ?? {}; choice.pick(n.v ?? ''); if (document.activeElement !== input || input.dataset.id !== id()) input.value = n.note ?? ''; input.dataset.id = id(); };
  input.addEventListener('input', () => noted(() => { (notes.verdicts[id()] ??= {}).note = input.value || undefined; }));
  return { el: d, show };
}
export function panelHead() {
  const d = el('<div class="sh"><b></b><span></span></div>'), b = d.querySelector('b')!, s = d.querySelector('span')!;
  return { el: d, set(title: string, text: string) { b.textContent = title; s.textContent = text; } };
}
/** A named group of settings. */
export function group(name: string, ...ks: HTMLElement[]) { const g = el(`<section class="grp"><h3>${name}</h3><div class="set"></div></section>`); g.querySelector('.set')!.append(...ks); return g; }
export const fit = (c: HTMLCanvasElement) => { const d = devicePixelRatio, w = c.clientWidth, h = c.clientHeight; if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); } const g = c.getContext('2d')!; g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h }; };
export const typing = (e: Event) => e.target instanceof HTMLTextAreaElement || (e.target instanceof HTMLInputElement && e.target.type === 'text');

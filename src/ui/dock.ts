import { createSlider, type Slider, type SliderOptions } from './slider';

/**
 * One floating pill of the dock. `key` is its role ('what', 'how-0', 'how-1', … , 'do'): a pill keeps its key from
 * one state to the next, so it reshapes in place instead of being swapped out. `html` is its content (a pill that
 * does one thing holds a single `.fill` button that fills it); `slider` makes the pill a floating slider instead.
 */
export interface PillSpec {
  key: string;
  kind: 'btn' | 'info' | 'acts' | 'slider';
  html?: string;
  /** Changes when the slider has to be built afresh (another tool, another object). */
  slider?: { id: string; options: Omit<SliderOptions, 'host'> };
}

const REDUCE = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** How long a pill takes to reshape (matches the CSS). */
const MORPH_MS = 470;

/**
 * The dock: floating glass pills along the bottom, grouped by job. What you're working with (Build, or the item in
 * hand, or the thing selected), how it's set (the scene, or sliders), and what you can do (erase, undo, Done…).
 * Each render reconciles the pills by key: a pill that stays reshapes from its old width to its new one, a new one
 * grows in, and one that isn't needed any more shrinks away while the others close the gap.
 */
export function createDock(onAct: (act: string, button: HTMLElement) => void, label = 'Garden tools') {
  const bar = document.createElement('div');
  bar.className = 'dock-bar'; bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', label);
  document.body.append(bar);
  const pills = new Map<string, HTMLElement>(), sliders = new Map<string, Slider>(), seen = new Map<HTMLElement, string>();
  let ready = false, clearTimer = 0;

  bar.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!b || !bar.contains(b)) return;
    if (e.detail > 0) b.blur();
    onAct(b.dataset.act!, b);
  });

  const render = (specs: PillSpec[], fill?: () => void) => {
    const keys = new Set(specs.map((s) => s.key));
    const w0 = new Map([...bar.children].map((p) => [p as HTMLElement, (p as HTMLElement).offsetWidth]));
    let prev: HTMLElement | null = null;
    for (const s of specs) {
      let p = pills.get(s.key);
      if (!p) {
        p = document.createElement('div'); p.dataset.key = s.key; pills.set(s.key, p); w0.set(p, 0);
        if (prev) prev.after(p); else bar.prepend(p);
        if (ready && !REDUCE()) { const el = p; el.classList.add('enter'); setTimeout(() => el.classList.remove('enter'), MORPH_MS); }
      }
      clearTimeout(Number(p.dataset.t ?? 0));
      p.className = `pill ${s.kind}${p.classList.contains('enter') ? ' enter' : ''}`;
      const sig = s.slider ? `slider:${s.slider.id}` : s.html ?? '';
      if (seen.get(p) !== sig) {
        seen.set(p, sig);
        const face = document.createElement('div'); face.className = 'face';
        if (s.slider) {
          const sl = createSlider({ ...s.slider.options, host: p });
          sliders.set(s.key, sl); face.append(sl.el);
        } else { sliders.delete(s.key); face.innerHTML = s.html ?? ''; }
        p.replaceChildren(face);
      }
      prev = p;
    }
    for (const [key, p] of [...pills]) if (!keys.has(key)) {
      p.classList.add('leaving'); pills.delete(key); sliders.delete(key); seen.delete(p);
      p.dataset.t = String(setTimeout(() => p.remove(), MORPH_MS));
    }
    // fill in live text (the clock, hints) before measuring, so each pill lands at its full width
    fill?.();
    const all = [...bar.children] as HTMLElement[];
    all.forEach((p) => { p.style.width = ''; });
    const w1 = new Map(all.map((p) => [p, p.offsetWidth]));
    if (ready && !REDUCE()) {
      all.forEach((p) => { p.style.width = `${w0.get(p) ?? 0}px`; });
      void bar.offsetWidth;
      all.forEach((p) => { p.style.width = `${w1.get(p)}px`; });
      clearTimeout(clearTimer);
      clearTimer = window.setTimeout(() => all.forEach((p) => { p.style.width = ''; }), MORPH_MS);
    }
    ready = true;
  };

  return {
    el: bar,
    render,
    pill: (key: string) => pills.get(key) ?? null,
    slider: (key: string) => sliders.get(key) ?? null,
    /** Light the pill whose button opened the panel that's showing (null: none). */
    setOpen(act: string | null) {
      pills.forEach((p) => {
        const b = p.querySelector<HTMLElement>('.fill[data-act]');
        const on = !!act && b?.dataset.act === act;
        p.classList.toggle('on', on);
        b?.setAttribute('aria-expanded', String(on));
      });
    },
  };
}

/** A round icon button inside an actions pill. */
export const act = (a: string, label: string, icon: string, extra = '') =>
  `<button class="ib" data-act="${a}" aria-label="${label}" title="${label}"${extra}>${icon}</button>`;
export const DIVIDER = '<span class="vr"></span>';
export const done = (a: string, icon: string) => `<button class="done" data-act="${a}">${icon}Done <kbd>Esc</kbd></button>`;

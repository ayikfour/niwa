import { feel } from './feel';

/**
 * A stepped slider after DialKit's: the label and the value sit inside the track, which fills from the left. Ticks
 * for each step and a thin handle show on hover. Pulled past either end it stretches a little (the whole floating
 * pill it sits in, when it has one), and on release it springs to the nearest step.
 */
export interface SliderOptions {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  /** Width in pixels (the pill it fills, for the floating version). */
  width: number;
  /** The value as shown, e.g. a percentage. */
  format?: (v: number) => string;
  /** The floating pill this slider is: it stretches as a whole past either end. */
  host?: HTMLElement;
  /** Each step the value passes while dragging (and on a click or key). */
  onInput?: (v: number) => void;
  /** Once, when a drag, click or key press lands on a new value. */
  onCommit?: (v: number, from: number) => void;
}

export interface Slider { el: HTMLElement; set(v: number, instant?: boolean): void; setLabel(t: string): void; get(): number }

/** How far past an end the pointer goes before the pill stretches, how far it can go, and the most it stretches. */
const DEAD_ZONE = 32, RANGE = 200, MAX_STRETCH = 8;

export function createSlider(o: SliderOptions): Slider {
  const { min, max, width } = o, step = o.step ?? 1, fmt = o.format ?? String;
  const el = document.createElement('div');
  el.className = 'dk'; el.tabIndex = 0; el.setAttribute('role', 'slider');
  el.setAttribute('aria-valuemin', String(min)); el.setAttribute('aria-valuemax', String(max));
  el.style.setProperty('--w', `${width}px`);
  const n = Math.round((max - min) / step);
  const marks = n <= 10 ? Array.from({ length: n - 1 }, (_, i) => `<i class="dk-mark" style="left:${((i + 1) / n) * 100}%"></i>`).join('')
    : Array.from({ length: 9 }, (_, i) => `<i class="dk-mark" style="left:${(i + 1) * 10}%"></i>`).join('');
  el.innerHTML = `<div class="dk-band"><div class="dk-fill"></div>${marks}<div class="dk-handle"></div><span class="dk-l"></span><span class="dk-v"></span></div>`;
  const band = el.firstElementChild as HTMLElement, fill = band.querySelector<HTMLElement>('.dk-fill')!, handle = band.querySelector<HTMLElement>('.dk-handle')!;
  const lab = band.querySelector<HTMLElement>('.dk-l')!, val = band.querySelector<HTMLElement>('.dk-v')!;
  let v = o.value;
  const clamp = (x: number) => Math.max(min, Math.min(max, Math.round((x - min) / step) * step + min));
  // (a slider with many steps ticks at each twentieth of its way)
  const tickOf = (x: number) => Math.round((x - min) / (max - min) * Math.min(n, 20));
  let felt = tickOf(v);
  const moved = () => { const t = tickOf(v); if (t !== felt) { felt = t; feel('step', (v - min) / (max - min)); } o.onInput?.(v); };
  const pctOf = (x: number) => ((x - min) / (max - min)) * 100;

  const show = (pct: number) => {
    fill.style.width = `${pct}%`;
    handle.style.left = `clamp(18px, calc(${pct}% - 9px), calc(100% - 21px))`;
    val.textContent = fmt(v);
    el.setAttribute('aria-valuenow', String(v)); el.setAttribute('aria-valuetext', fmt(v));
    // the handle fades where it would cross the label or the value
    const lt = ((24 + lab.offsetWidth + 8) / width) * 100, rt = ((width - 24 - val.offsetWidth - 8) / width) * 100;
    el.classList.toggle('dodge', pct < lt || pct > rt);
  };
  const set = (nv: number, instant = false) => {
    v = clamp(nv); felt = tickOf(v);
    if (instant) { fill.style.transition = handle.style.transition = 'none'; }
    show(pctOf(v));
    if (instant) { void fill.offsetWidth; fill.style.transition = handle.style.transition = ''; }
  };
  const setLabel = (t: string) => { lab.textContent = t; el.setAttribute('aria-label', t); };

  let drag: { x0: number; r: DOMRect; moved: boolean; v0: number } | null = null;
  const valueAt = (x: number, r: DOMRect) => clamp(min + Math.max(0, Math.min(1, (x - r.left) / r.width)) * (max - min));
  const stretch = (st: number, left: boolean) => {
    const host = o.host;
    if (host) {
      host.style.transition = st ? 'transform 0s' : '';
      host.style.transformOrigin = left ? 'right center' : 'left center';
      host.style.transform = st ? `scaleX(${1 + st / width})` : '';
    } else { band.style.left = left ? `${-st}px` : '0px'; band.style.width = `calc(100% + ${st}px)`; }
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    drag = { x0: e.clientX, r: el.getBoundingClientRect(), moved: false, v0: v };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.moved && Math.abs(e.clientX - drag.x0) > 3) { drag.moved = true; el.classList.add('drag'); }
    if (!drag.moved) return;
    const r = drag.r, raw = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), nv = clamp(min + raw * (max - min));
    if (nv !== v) { v = nv; moved(); }
    show(raw * 100); // the fill follows the pointer; it springs to the step on release
    const past = e.clientX < r.left ? r.left - e.clientX : e.clientX > r.right ? e.clientX - r.right : 0;
    stretch(MAX_STRETCH * Math.sqrt(Math.min(Math.max(0, past - DEAD_ZONE) / RANGE, 1)), e.clientX < r.left);
  });
  const end = (e: PointerEvent) => {
    const d = drag;
    if (!d) return;
    drag = null;
    if (!d.moved) { const nv = valueAt(e.clientX, d.r); if (nv !== v) { v = nv; moved(); } }
    el.classList.remove('drag'); stretch(0, false);
    show(pctOf(v));
    if (v !== d.v0) o.onCommit?.(v, d.v0);
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? step : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -step : 0;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const v0 = v, f0 = felt; set(v + d); felt = f0;
    if (v !== v0) { moved(); o.onCommit?.(v, v0); }
  });
  setLabel(o.label);
  requestAnimationFrame(() => set(v, true));
  return { el, set, setLabel, get: () => v };
}

import { createSlider } from '../../src/ui/slider';

/**
 * One value to tune, on the interface's own slider, with a mark where it was as written. Its value lights up once it's
 * moved; a double-click (or Home, or Backspace) puts it back.
 */
export interface TuneOptions {
  label: string; min: number; max: number; step: number; value: number;
  /** As written. */
  plain: number;
  format(v: number): string;
  /** Spread evenly in ratio rather than in steps (frequencies). */
  log?: boolean;
  on(v: number): void;
}
export const WIDTH = 300;
/** A slider spread in ratio has this many stops. */
const STOPS = 120;

export function createTune(o: TuneOptions): HTMLElement {
  const lo = o.log ? 0 : o.min, hi = o.log ? STOPS : o.max, step = o.log ? 1 : o.step;
  const pos = (v: number) => (o.log ? STOPS * Math.log(v / o.min) / Math.log(o.max / o.min) : v);
  const stop = (u: number) => Math.round((Math.max(lo, Math.min(hi, u)) - lo) / step);
  // (the stop nearest the written value is the written value, so a drag can always find it again)
  const val = (u: number) => (stop(u) === stop(pos(o.plain)) ? o.plain : o.log ? (u >= hi ? o.max : +(o.min * (o.max / o.min) ** (u / STOPS)).toPrecision(3)) : +u.toFixed(4) + 0);
  let v = o.value;
  const s = createSlider({
    label: o.label, min: lo, max: hi, step, value: pos(v), width: WIDTH,
    format: (u) => o.format(stop(u) === stop(pos(v)) ? v : val(u)),
    onInput: (u) => { v = val(u); mark(); o.on(v); },
  });
  const tick = document.createElement('i'); tick.className = 'was'; tick.style.left = `${(pos(o.plain) - lo) / (hi - lo) * 100}%`;
  s.el.firstElementChild!.append(tick);
  const mark = () => s.el.classList.toggle('moved', v !== o.plain);
  const back = () => { if (v === o.plain) return; v = o.plain; s.set(pos(v)); mark(); o.on(v); };
  s.el.title = 'Double-click for the original';
  s.el.addEventListener('dblclick', back);
  s.el.addEventListener('keydown', (e) => { if (e.key === 'Home' || e.key === 'Backspace') { e.preventDefault(); back(); } });
  mark();
  return s.el;
}
export const FMT = {
  dB: (v: number) => `${v > 0 ? '+' : ''}${+v.toFixed(1)} dB`, pct: (v: number) => `${Math.round(v * 100)}%`, x: (v: number) => `${+v.toFixed(2)}×`,
  hz: (v: number) => (v >= 19000 || v <= 21 ? 'Off' : v >= 1000 ? `${(v / 1000).toFixed(2)} kHz` : `${Math.round(v)} Hz`),
  st: (v: number) => `${v > 0 ? '+' : ''}${+v.toFixed(1)} st`, ms: (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`),
  pan: (v: number) => (Math.abs(v) < 0.01 ? 'Middle' : `${Math.round(Math.abs(v) * 100)} ${v < 0 ? 'left' : 'right'}`),
};

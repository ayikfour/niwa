import { DEFAULT_LENS, type Lens } from '../render/lens';
import { createSlider, type Slider } from './slider';

/**
 * The Lens view: how the postcard is finished. Focus first (band or spot, how blurred, how much is sharp; where is
 * set by clicking the shot), then the air and light (mist, rays, glow, vignette).
 * Every change shows in the viewfinder at once; none of it touches how the game looks.
 */
export function createLensView(lens: Lens, changed: () => void) {
  const el = document.createElement('div'); el.className = 'v-rows v-lens';
  el.innerHTML = `
    <div class="row"><span class="lb">Focus</span><div class="sgm" role="radiogroup" aria-label="Focus shape" data-k="spot"><i class="hl"></i>
      <button role="radio" data-v="band" title="A sharp band across the shot, like a tilt-shift lens">Band</button><button role="radio" data-v="spot" title="A round sharp spot">Spot</button></div></div>
    <div class="row sub"><span>Click the shot to choose what’s sharp</span></div>
    <div class="lgrid" data-g="focus"></div>
    <hr><div class="lgrid" data-g="air"></div>
    <div class="lfoot"><button class="lreset">Reset lens</button></div>`;

  const pct = (n: number) => `${n}%`;
  const sliders = new Map<keyof Lens, { sl: Slider; k: number }>();
  /** A slider for a lens value shown as a percentage (`k`: lens units per percent). */
  const add = (group: string, key: keyof Lens, label: string, max: number, k: number, width: number, min = 0) => {
    const sl = createSlider({
      label, min, max, step: 1, value: Math.round((lens[key] as number) / k), width, format: pct,
      onInput: (v) => { (lens as unknown as Record<string, number>)[key] = v * k; changed(); },
    });
    el.querySelector(`[data-g="${group}"]`)!.append(sl.el);
    sliders.set(key, { sl, k });
  };
  const half = 256;
  add('focus', 'blur', 'Blur', 100, 0.01, half);
  add('focus', 'focusSize', 'Sharp area', 100, 0.01, half, 10);
  add('air', 'mist', 'Mist', 100, 0.01, half);
  add('air', 'rays', 'Light rays', 300, 0.01, half);
  add('air', 'glow', 'Lantern glow', 250, 0.01, half);
  add('air', 'vignette', 'Vignette', 100, 0.01, half);

  // while a slider is held, the panel all but fades away so the shot it's changing shows through
  el.addEventListener('pointerdown', (e) => {
    if (!(e.target as HTMLElement).closest('.dk')) return;
    const panel = el.closest<HTMLElement>('.panel');
    panel?.classList.add('peek');
    addEventListener('pointerup', () => panel?.classList.remove('peek'), { once: true });
  });

  const groups = [...el.querySelectorAll<HTMLElement>('.sgm')];
  for (const g of groups) g.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!b) return;
    lens.spot = b.dataset.v === 'spot';
    sync(); changed();
  });
  el.querySelector('.lreset')!.addEventListener('click', () => { Object.assign(lens, DEFAULT_LENS); sync(); changed(); });

  const slide = (g: HTMLElement, instant: boolean) => {
    const hl = g.querySelector<HTMLElement>('.hl')!, b = g.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!b) { hl.style.opacity = '0'; return; }
    const jump = instant || !hl.dataset.on;
    if (jump) hl.style.transition = 'none';
    hl.style.width = `${b.offsetWidth}px`; hl.style.height = `${b.offsetHeight}px`;
    hl.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    if (jump) { void hl.offsetWidth; hl.style.transition = ''; }
    hl.style.opacity = '1'; hl.dataset.on = '1';
  };
  const sync = (instant = false) => {
    for (const g of groups) {
      g.querySelectorAll<HTMLElement>('button').forEach((b) => {
        b.setAttribute('aria-checked', String((b.dataset.v === 'spot') === lens.spot));
      });
      slide(g, instant);
    }
    sliders.forEach(({ sl, k }, key) => sl.set(Math.round((lens[key] as number) / k), instant));
  };

  return {
    el,
    /** The view came into the panel (it measures its highlights once it's laid out). */
    shown() { requestAnimationFrame(() => sync(true)); },
  };
}

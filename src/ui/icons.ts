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

let seq = 0;
/**
 * A carved hanko: a square seal with 置 cut out in relief. Every press differs: ink skips in small speckles,
 * the edge wobbles, and the ink thins toward one side as if pressed unevenly.
 */
export function hanko(): string {
  const id = `hanko${seq++}`, seed = Math.floor(Math.random() * 999), a = Math.round(Math.random() * 360);
  return `<svg viewBox="0 0 60 60" aria-hidden="true"><defs>`
    + `<filter id="${id}" x="-15%" y="-15%" width="130%" height="130%"><feTurbulence type="fractalNoise" baseFrequency="1.2" numOctaves="2" seed="${seed}" result="t"/><feColorMatrix in="t" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 -11 8.4" result="holes"/><feComposite in="SourceGraphic" in2="holes" operator="in" result="sp"/><feTurbulence type="fractalNoise" baseFrequency=".07" numOctaves="2" seed="${seed + 3}" result="w"/><feDisplacementMap in="sp" in2="w" scale="3.2"/></filter>`
    + `<linearGradient id="${id}g" gradientTransform="rotate(${a} .5 .5)"><stop offset="0" stop-color="#c43f28" stop-opacity=".98"/><stop offset="1" stop-color="#b8361f" stop-opacity=".88"/></linearGradient>`
    + `<mask id="${id}m"><rect width="60" height="60" fill="#fff"/><rect x="9" y="9" width="42" height="42" rx="3" fill="none" stroke="#000" stroke-width="1.6"/><text x="30" y="40.5" text-anchor="middle" font-family="Shippori Mincho, serif" font-weight="800" font-size="29" fill="#000">置</text></mask>`
    + `</defs><g filter="url(#${id})"><rect x="4" y="4" width="52" height="52" rx="5" fill="url(#${id}g)" mask="url(#${id}m)"/></g></svg>`;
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

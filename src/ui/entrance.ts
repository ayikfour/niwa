/**
 * The way in. A brush draws a ring as the island and its first song are made ready, and a line under it says how far
 * along that is; then the island shows through,
 * softly, behind "Enter Niwa". Entering needs a click or a key, which is also what a browser wants before any sound:
 * so the music begins exactly as the veil lifts.
 * (Its markup and how it looks are in index.html, so it's there, whole, before any of this has loaded.)
 */
const LIFT_MS = 1900;
/** How far along it is when the game's code is in, when the island's drawn, and (with the sounds) all of it: the ring only ever goes forward. */
const CODE = 0.35, DRAWN = 0.6;
export function createEntrance(o: { /** The island's drawn. */ drawn: Promise<unknown>; /** The sound's ready (or won't be). */ ready: Promise<unknown>; /** Be told how much of it's ready. */ progress(told: (k: number) => void): void; enter(): void }) {
  const el = document.getElementById('entrance')!, btn = el.querySelector<HTMLButtonElement>('button')!, ring = el.querySelector<SVGElement>('.ink')!;
  const say = el.querySelector<HTMLElement>('p span')!, pct = el.querySelector<HTMLElement>('p b')!;
  let at = 0;
  const draw = (k: number, doing: string) => { if (k <= at) return; at = k; el.classList.add('told'); ring.style.setProperty('--k', k.toFixed(3)); pct.textContent = `${Math.round(k * 100)}%`; say.textContent = doing; };
  let drawn = false, made = 0;
  const along = () => (drawn ? draw(DRAWN + (1 - DRAWN) * made, 'Tuning the strings') : draw(CODE, 'Shaping the island'));
  o.progress((k) => { made = Math.max(made, Math.min(0.99, k)); if (drawn) along(); });
  along();
  document.body.classList.add('outside');
  let open = false, gone = false;
  const enter = () => {
    if (!open || gone) return;
    gone = true; removeEventListener('keydown', key, true);
    o.enter();
    el.classList.add('lift'); document.body.classList.add('arriving'); document.body.classList.remove('outside');
    setTimeout(() => { el.remove(); document.body.classList.remove('arriving'); }, LIFT_MS);
  };
  // the game's keys wait outside too
  const key = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return;
    e.stopImmediatePropagation();
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (!e.repeat) enter(); }
  };
  addEventListener('keydown', key, true);
  btn.addEventListener('click', enter);
  void o.drawn.then(() => { drawn = true; along(); });
  // (however slow the sound is, nobody's kept waiting long for it)
  void o.drawn.then(() => Promise.race([o.ready.catch(() => {}), new Promise((r) => setTimeout(r, 5000))])).then(() => {
    draw(1, 'Ready');
    setTimeout(() => { open = true; btn.disabled = false; el.classList.add('open'); el.removeAttribute('aria-busy'); }, 420);
  });
}
/** No entrance this time (a study, or ?enter=0). */
export const removeEntrance = () => document.getElementById('entrance')?.remove();

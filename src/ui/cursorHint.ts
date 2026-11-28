import { hanko } from './icons';

/** Placements with one tool before its keys fold away (they come back when the cursor rests). */
const LEARN_AFTER = 3;
const IDLE_MS = 1200;
const STORE = 'niwa:learned';

/** One part of a hint: "R: rotate" shows R as a key; anything without a colon is plain text. */
const part = (p: string) => {
  const i = p.indexOf(': ');
  return i < 0 ? `<span>${p}</span>` : `<span><kbd>${p.slice(0, i)}</kbd>${p.slice(i + 2)}</span>`;
};

/**
 * The hint for the active tool rides beside the cursor while it is over the island, instead of sitting at the
 * bottom of the screen. After a few uses of a tool its keys fold away to just the name, and they come back
 * whenever the cursor rests. A placement leaves a carved 置 hanko pressed on the ground for a moment.
 */
export function createCursorHint(canvas: HTMLElement) {
  const el = document.createElement('div');
  el.className = 'cursor-hint sw';
  el.innerHTML = '<b></b><span class="keys"></span>';
  el.hidden = true;
  document.body.append(el);
  const name = el.querySelector('b')!, keys = el.querySelector<HTMLElement>('.keys')!;

  let learned: Record<string, number> = {};
  try { learned = JSON.parse(localStorage.getItem(STORE) ?? '{}'); } catch { /* storage unavailable */ }
  let key = '', text = false, over = false, idle: number | undefined;
  let pointer: { x: number; y: number } | null = null, lastUp = -1e9;

  const show = () => { el.hidden = !(text && over && pointer); };
  canvas.addEventListener('pointermove', (e) => {
    pointer = { x: e.clientX, y: e.clientY }; over = true;
    // beside the cursor, flipping to its left near the right edge of the screen
    const w = el.offsetWidth, x = e.clientX + 22 + w > innerWidth - 8 ? e.clientX - 22 - w : e.clientX + 22;
    el.style.transform = `translate(${x}px, ${e.clientY - 36}px)`;
    el.classList.remove('idle'); clearTimeout(idle);
    idle = window.setTimeout(() => el.classList.add('idle'), IDLE_MS);
    show();
  });
  canvas.addEventListener('pointerleave', () => { over = false; show(); });
  // a press or release on the island just now (placements happen on either, depending on the tool)
  canvas.addEventListener('pointerdown', () => { lastUp = performance.now(); });
  canvas.addEventListener('pointerup', () => { lastUp = performance.now(); });

  return {
    /** The active tool's hint: a key to count its uses by, its name, and parts like "R: rotate". Empty hides it. */
    set(k: string, label: string, parts: string[]) {
      key = k; text = !!label;
      name.textContent = label;
      keys.innerHTML = parts.map(part).join('');
      el.classList.toggle('learned', (learned[k] ?? 0) >= LEARN_AFTER);
      show();
    },
    /** The active tool was just used (call on each history change); `seal` stamps the ground where it happened. */
    placed(stamp = true) {
      if (!key || !pointer || performance.now() - lastUp > 400) return; // undo, redo and keys aren't placements
      learned[key] = (learned[key] ?? 0) + 1;
      try { localStorage.setItem(STORE, JSON.stringify(learned)); } catch { /* ignore */ }
      el.classList.toggle('learned', learned[key] >= LEARN_AFTER);
      if (!stamp || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const seal = document.createElement('span');
      seal.className = 'ground-seal'; seal.innerHTML = hanko();
      seal.style.setProperty('--r', `${(Math.random() - 0.5) * 18}deg`);
      seal.style.left = `${pointer.x}px`; seal.style.top = `${pointer.y}px`;
      document.body.append(seal);
      setTimeout(() => seal.remove(), 1600);
    },
  };
}

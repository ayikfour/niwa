import type { Vector2, Vector3 } from 'three';
import { hanko } from './icons';

const STORE = 'niwa:hints';

/**
 * The hint by the cursor: one short line on glass while the cursor is over the island. What you're over and what a
 * press does there ("Stone lantern · click to select", "Drag to plant a grove"). The keys live in the dock, not
 * here. It can be switched off (More), and the choice is remembered. Placing a single object leaves a carved 置
 * hanko pressed on the ground for a moment; it's pinned to that spot in the world, so it stays put as the view pans.
 */
export function createCursorHint(canvas: HTMLElement, toScreen: (p: Vector3) => Vector2) {
  const el = document.createElement('div');
  el.className = 'tag glass';
  document.body.append(el);

  let on = true;
  try { on = localStorage.getItem(STORE) !== '0'; } catch { /* storage unavailable */ }
  let html = '', over = false, pointer: { x: number; y: number } | null = null, lastUp = -1e9;
  const seals: { el: HTMLElement; at: Vector3 }[] = [];
  const pin = (s: { el: HTMLElement; at: Vector3 }) => {
    const q = toScreen(s.at);
    s.el.style.left = `${q.x}px`; s.el.style.top = `${q.y}px`;
  };

  const place = () => {
    if (!pointer) return;
    // beside the cursor, flipping to its left near the right edge of the screen
    const w = el.offsetWidth, x = pointer.x + 18 + w > innerWidth - 8 ? pointer.x - 18 - w : pointer.x + 18;
    el.style.transform = `translate(${x}px, ${pointer.y + 22}px)`;
  };
  const show = () => { el.classList.toggle('show', on && over && !!pointer && !!html); };
  canvas.addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; over = true; place(); show(); });
  canvas.addEventListener('pointerleave', () => { over = false; show(); });
  // a press or release on the island just now (placements happen on either, depending on the tool)
  canvas.addEventListener('pointerdown', () => { lastUp = performance.now(); });
  canvas.addEventListener('pointerup', () => { lastUp = performance.now(); });

  return {
    get enabled() { return on; },
    /** Switch the hint on or off (remembered). */
    setEnabled(v: boolean) {
      on = v; show();
      try { localStorage.setItem(STORE, v ? '1' : '0'); } catch { /* ignore */ }
    },
    /** The line to show (HTML; empty hides it). */
    set(next: string) {
      if (next !== html) { html = next; el.innerHTML = next; place(); }
      show();
    },
    /** A single object was just placed at `at` (a point on the ground): press the seal there. */
    placed(at: Vector3 | null) {
      if (!at || !pointer || performance.now() - lastUp > 400) return; // undo, redo and keys aren't placements
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const el = document.createElement('span');
      el.className = 'ground-seal'; el.innerHTML = hanko();
      el.style.setProperty('--r', `${(Math.random() - 0.5) * 18}deg`);
      const s = { el, at: at.clone() };
      seals.push(s); pin(s);
      document.body.append(el);
      setTimeout(() => { el.remove(); seals.splice(seals.indexOf(s), 1); }, 1600);
    },
    /** Every frame: keep the seals on their spots as the view moves. */
    track() { seals.forEach(pin); },
  };
}

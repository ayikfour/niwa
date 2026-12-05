import { feel } from './feel';
import { ICON } from './icons';

export interface MoreHandlers {
  shortcuts(): void;
  hints(on: boolean): void;
  /** See through what's in the way while building (render/see.ts). */
  seeThrough(on: boolean): void;
  reset(): void;
  /** The menu opened (anything else open should close). */
  opened(): void;
}

/**
 * More: its own round glass button in the bottom-right corner, with a small menu above it: the keyboard shortcuts,
 * the switches for the hint by the cursor and for seeing through what's in the way while building, and Reset
 * island, which asks first in place.
 */
export function createMore(h: MoreHandlers, hintsOn: boolean, seeOn: boolean) {
  const btn = document.createElement('button');
  btn.className = 'corner glass'; btn.innerHTML = ICON.more;
  btn.setAttribute('aria-label', 'More'); btn.setAttribute('aria-expanded', 'false'); btn.title = 'More';
  const menu = document.createElement('div');
  menu.className = 'menu glass'; menu.setAttribute('role', 'menu'); menu.setAttribute('aria-label', 'More');
  document.body.append(menu, btn);
  let open = false, hints = hintsOn, see = seeOn;

  const render = (confirm: boolean, animate: boolean) => {
    menu.innerHTML = confirm
      ? `<div class="confirm in"><p>Clear the whole island back to meadow? Undo can bring it back.</p><div><button data-a="keep">Keep it</button><button class="go" data-a="clear">Reset island</button></div></div>`
      : `<div class="${animate ? 'in' : ''}"><button class="r" role="menuitem" data-a="keys">${ICON.keys}Keyboard shortcuts<kbd>?</kbd></button>`
        + `<button class="r" role="menuitemcheckbox" aria-checked="${hints}" data-a="hints">${ICON.hint}Hints by the cursor<span class="toggle" aria-hidden="true" aria-checked="${hints}"></span></button>`
        + `<button class="r" role="menuitemcheckbox" aria-checked="${see}" data-a="see">${ICON.see}See through<span class="toggle" aria-hidden="true" aria-checked="${see}"></span></button>`
        + `<hr><button class="r red" role="menuitem" data-a="reset">${ICON.reset}Reset island…</button></div>`;
  };
  const setOpen = (on: boolean) => {
    if (on === open) return;
    open = on;
    if (on) { render(false, false); h.opened(); }
    menu.classList.toggle('open', on); feel(on ? 'open' : 'close'); btn.setAttribute('aria-expanded', String(on));
  };
  btn.addEventListener('click', (e) => { setOpen(!open); if (e.detail) btn.blur(); });
  menu.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'keys') { setOpen(false); h.shortcuts(); }
    if (a === 'hints') { hints = !hints; h.hints(hints); render(false, false); }
    if (a === 'see') { see = !see; h.seeThrough(see); render(false, false); }
    if (a === 'reset') render(true, true);
    if (a === 'keep') render(false, true);
    if (a === 'clear') { setOpen(false); h.reset(); }
  });
  addEventListener('pointerdown', (e) => { if (open && !menu.contains(e.target as Node) && !btn.contains(e.target as Node)) setOpen(false); });

  return {
    get open() { return open; },
    setOpen,
    /** Esc closes the menu first. */
    close() { if (!open) return false; setOpen(false); return true; },
  };
}

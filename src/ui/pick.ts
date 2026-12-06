import { feel } from './feel';
import { ICON } from './icons';

/** One choice in a drop-down: its mark (a small icon or shape), its name, a line on what it's for, and why it can't be had. */
export interface PickItem { mark?: string; label: string; note?: string; disabled?: boolean }
/** A second, smaller choice along the menu's foot (a format's size): it's made in place, the menu staying open. */
export interface PickFoot { label: string; items: { label: string; title?: string; disabled?: boolean }[]; on: number; pick: (i: number) => void }

/**
 * The dock's drop-down: a small glass menu that opens above the button it belongs to (below, when there's no room above), with
 * the choice that's on checked. Arrows move through it, Enter picks, Escape or a press anywhere else puts it away.
 */
export function createPick() {
  const el = document.createElement('div');
  el.className = 'pick glass'; el.setAttribute('role', 'menu');
  document.body.append(el);
  let onPick: ((i: number) => void) | null = null, from = '', anchor: HTMLElement | null = null, foot: PickFoot | null = null;

  const close = (refocus = false) => {
    if (!onPick) return false;
    onPick = null; foot = null; el.classList.remove('open'); feel('close');
    if (anchor?.isConnected) { anchor.setAttribute('aria-expanded', 'false'); if (refocus) anchor.focus({ preventScroll: true }); }
    anchor = null;
    return true;
  };
  el.addEventListener('click', (e) => {
    const f = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-f]');
    if (f && foot && !f.disabled) {
      const i = +f.dataset.f!;
      if (i !== foot.on) { foot.on = i; feel('tick'); el.querySelectorAll<HTMLButtonElement>('[data-f]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.f! === i))); foot.pick(i); }
      return;
    }
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-i]'), pick = onPick;
    if (!b || b.disabled || !pick) return;
    close(); pick(+b.dataset.i!);
  });
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    const rows = [...el.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')], at = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[(at + d + rows.length) % rows.length]?.focus();
  });
  addEventListener('pointerdown', (e) => {
    const n = e.target as Node;
    if (onPick && !el.contains(n) && !anchor?.contains(n)) close();
  }, true);
  addEventListener('resize', () => close());

  return {
    /** Open above `button` with these choices (`on` checked); a second press on the same button puts it away. */
    open(button: HTMLElement, label: string, items: PickItem[], on: number, pick: (i: number) => void, keyboard = false, withFoot: PickFoot | null = null) {
      const id = button.dataset.act ?? '';
      if (onPick && from === id) { close(); return; }
      close();
      el.setAttribute('aria-label', label);
      el.innerHTML = items.map((it, i) => `<button class="r" role="menuitemradio" aria-checked="${i === on}" data-i="${i}"${it.disabled ? ' disabled' : ''}>`
        + (it.mark !== undefined ? `<span class="mk">${it.mark}</span>` : '')
        + `<span class="tx"><b>${it.label}</b>${it.note ? `<span>${it.note}</span>` : ''}</span><span class="ck">${i === on ? ICON.check : ''}</span></button>`).join('')
        + (withFoot ? `<div class="ft" role="group" aria-label="${withFoot.label}"><span>${withFoot.label}</span><div class="seg">${withFoot.items.map((it, i) =>
          `<button aria-pressed="${i === withFoot.on}" data-f="${i}"${it.title ? ` title="${it.title}"` : ''}${it.disabled ? ' disabled' : ''}>${it.label}</button>`).join('')}</div></div>` : '');
      foot = withFoot;
      const r = button.getBoundingClientRect(), w = el.offsetWidth;
      el.style.left = `${Math.round(Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2)))}px`;
      const above = r.top - 16 - el.offsetHeight >= 12;
      el.style.bottom = above ? `${Math.round(innerHeight - r.top + 16)}px` : '';
      el.style.top = above ? '' : `${Math.round(r.bottom + 8)}px`;
      el.style.transformOrigin = `${Math.round(r.left + r.width / 2 - parseFloat(el.style.left))}px ${above ? 100 : 0}%`;
      onPick = pick; from = id; anchor = button;
      button.setAttribute('aria-expanded', 'true');
      void el.offsetWidth; el.classList.add('open'); feel('open');
      if (keyboard) (el.querySelector<HTMLButtonElement>('[aria-checked="true"]:not(:disabled)') ?? el.querySelector<HTMLButtonElement>('button:not(:disabled)'))?.focus({ preventScroll: true });
    },
    close: () => close(true),
    get isOpen() { return onPick !== null; },
  };
}

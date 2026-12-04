import { feel } from './feel';

/**
 * The one glass panel that rises centred above the dock. Build, the scene and the shortcuts are views of it:
 * opening a view while another shows reshapes the same panel (growing or shrinking from its bottom edge) and fades
 * the new content in, instead of swapping one popup for another. It opens slower than it closes.
 */
export function createPanel() {
  const el = document.createElement('div');
  el.className = 'panel glass'; el.setAttribute('role', 'dialog');
  const inner = document.createElement('div'); inner.className = 'pc';
  el.append(inner);
  document.body.append(el);
  let view: string | null = null;

  const fit = (instant: boolean) => {
    const w = inner.offsetWidth, h = inner.offsetHeight;
    if (instant) el.style.transitionProperty = 'opacity, transform, visibility';
    el.style.width = `${w}px`; el.style.height = `${h}px`;
    if (instant) { void el.offsetWidth; el.style.transitionProperty = ''; }
  };

  return {
    el,
    get view() { return view; },
    /** Show `content` as view `name` (its label for assistive tech). */
    open(name: string, label: string, content: HTMLElement) {
      const was = view !== null;
      view = name;
      inner.replaceChildren(content);
      inner.classList.remove('in');
      if (was) { void inner.offsetWidth; inner.classList.add('in'); }
      fit(!was);
      el.setAttribute('aria-label', label);
      el.classList.add('open');
      feel('open');
    },
    /** The content changed size (it remeasures and reshapes). */
    refit() { if (view) fit(false); },
    close() { if (view === null) return false; view = null; el.classList.remove('open'); feel('close'); return true; },
    contains: (n: Node) => el.contains(n),
  };
}

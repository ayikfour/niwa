const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

/** The interface's line icons (one weight, one size). */
export const ICON = {
  plus: line('<path d="M12 5.5v13M5.5 12h13"/>'),
  undo: line('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
  redo: line('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
  more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>',
  erase: line('<path d="m7 21-3.6-3.6a2 2 0 0 1 0-2.8L13.6 4.4a2 2 0 0 1 2.8 0l3.2 3.2a2 2 0 0 1 0 2.8L9 21"/><path d="M21 21H7"/><path d="m8.5 9.5 6 6"/>'),
  keys: line('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>'),
  reset: line('<path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1L3.5 8.5"/><path d="M3.5 3.5v5h5"/>'),
  hint: line('<path d="M5 4l5.5 15 2.2-6.3L19 10.5z"/>'),
  see: line('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8" stroke-dasharray="2 1.6"/>'),
  play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.8v12.4c0 .8.9 1.3 1.6.8l9.4-6.2a1 1 0 0 0 0-1.6L9.6 5c-.7-.5-1.6 0-1.6.8z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="4" height="14" rx="1.2"/><rect x="13.5" y="5" width="4" height="14" rx="1.2"/></svg>',
  next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 6v12c0 .8.9 1.3 1.6.8l8.4-6a1 1 0 0 0 0-1.6l-8.4-6C5.9 4.7 5 5.2 5 6z"/><rect x="17" y="5" width="2.6" height="14" rx="1.2"/></svg>',
  check: line('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  rotate: line('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4v5h-5"/>'),
  camera: line('<path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.6l1.4-2h5l1.4 2h1.6A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z"/><circle cx="12" cy="12.5" r="3.6"/>'),
  lens: line('<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5 15 9M20.3 10.2 14.1 12.3M16.9 19 13 14.4M8.1 19.6 10.2 13.4M3.6 11.3l6.2 1.9M7.2 5.4 10.4 10.4"/>'),
  film: line('<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M7.5 5v14M16.5 5v14M3.5 9.5h4M3.5 14.5h4M16.5 9.5h4M16.5 14.5h4"/>'),
  download: line('<path d="M12 4v11"/><path d="m7 10.5 5 5 5-5"/><path d="M5 20h14"/>'),
  copy: line('<rect x="8.5" y="8.5" width="11" height="11" rx="2.5"/><path d="M15.5 8.5V6.5A2 2 0 0 0 13.5 4.5h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2"/>'),
  turn: line('<rect x="3.5" y="11" width="17" height="9.5" rx="2" opacity=".45"/><rect x="3.5" y="3.5" width="9.5" height="17" rx="2"/><path d="M16 3.5a4.5 4.5 0 0 1 4.5 4.5"/><path d="m18.6 6.4 1.9 1.9 1.9-1.9" transform="translate(-.2 .2)"/>'),
  sound: line('<path d="M4 9.8v4.4h3l4.5 3.8V6L7 9.8z"/><path d="M15 9.2a4 4 0 0 1 0 5.6M17.8 6.6a7.7 7.7 0 0 1 0 10.8"/>'),
  mute: line('<path d="M4 9.8v4.4h3l4.5 3.8V6L7 9.8z"/><path d="m15.5 9.5 5 5M20.5 9.5l-5 5"/>'),
  note: line('<path d="M9 17.5V6l10-2v11.5"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="16.5" cy="15.5" r="2.5"/>'),
  chevron: line('<path d="m7 10 5 5 5-5"/>'),
  close: line('<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>'),
  dice: line('<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M9 9h.01M15 15h.01M15 9h.01M9 15h.01"/>'),
} as const;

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

/** [the keys a row answers to, its keycaps (| separates them), what it does] */
type Row = [string, string, string];
const GROUPS: [string, Row[]][] = [
  ['Build', [
    ['b', 'B', 'Open Build'], ['digit', '1–9', 'Pick an item'], ['r', 'R', 'Rotate'], ['[ ]', '[ ]', 'Brush size or width'],
    ['v', 'V', 'Another design'], ['alt', '⌥', 'Reach behind a rise'], ['x', 'X|Right-click', 'Erase'], ['escape', 'Esc', 'Close, then Done'],
  ]],
  ['Camera', [
    ['drag', 'Drag', 'Pan, or move a thing'], ['w a s d', 'W|A|S|D', 'Pan'], ['wheel', 'Wheel|Pinch', 'Zoom'], ['+ - =', '+|−', 'Zoom in and out'], ['q e', 'Q|E', 'Turn the view 90°'], ['c', 'C', 'Postcard camera'],
  ]],
  ['Garden', [
    ['undo', '⌘|Z', 'Undo'], ['redo', '⇧|⌘|Z', 'Redo'], ['delete backspace', 'Delete', 'Erase the selection'], ['p', 'P', 'Pause or play time'], ['m', 'M', 'Mute'], ['?', '?', 'This sheet'],
    // developer tools: only in development builds
    ...(import.meta.env.DEV ? [['`', '`', 'Performance stats'], ['t', 'T', 'Tuning panels']] as Row[] : []),
  ]],
];
const WORDS = /^(Drag|Wheel|Pinch|Right-click)$/;

/** The key a press stands for in the sheet's rows. */
function token(e: KeyboardEvent) {
  const k = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (/^[1-9]$/.test(k)) return 'digit';
  return k;
}

/**
 * The keyboard shortcuts sheet: three groups (Build, Camera, Garden) with real keycaps. While it's open, pressing
 * a key lights up its row instead of doing the action, so you can find a key by pressing it.
 */
export function createKeysView() {
  const el = document.createElement('div'); el.className = 'v-keys';
  el.innerHTML = `<div class="kh"><h4>Keyboard shortcuts</h4><span>Press a key to find it</span></div>
    <div class="kcols">${GROUPS.map(([g, rows]) => `<div class="kcol"><h5>${g}</h5>${rows.map(([id, caps, d]) =>
      `<div class="krow" data-keys="${id}"><span class="caps">${caps.split('|').map((c) => `<span class="cap${WORDS.test(c) ? ' w' : ''}">${c}</span>`).join('')}</span><span class="d">${d}</span></div>`).join('')}</div>`).join('')}</div>
    <div class="kfoot"><span>Shortcuts work whenever this sheet is closed.</span><span><span class="cap">Esc</span> closes</span></div>`;
  const rows = [...el.querySelectorAll<HTMLElement>('.krow')];
  const light = (e: KeyboardEvent, on: boolean) => {
    const t = token(e);
    for (const r of rows) {
      const ids = r.dataset.keys!.split(' ');
      if (ids.includes(t) || (r.dataset.keys === '[ ]' && (t === '[' || t === ']'))) r.classList.toggle('on', on);
    }
  };
  return {
    el,
    /** A key went down while the sheet shows: light its row (and keep the key from acting). */
    keydown(e: KeyboardEvent) { light(e, true); },
    keyup(e: KeyboardEvent) { light(e, false); },
    clear() { rows.forEach((r) => r.classList.remove('on')); },
  };
}

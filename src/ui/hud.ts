const CONTROLS: [string, string][] = [
  ['B', 'Build menu · 1–9 picks an item'],
  ['Drag', 'Pan, or move the thing under the cursor'],
  ['Scroll', 'Pan'],
  ['Pinch / wheel, + −', 'Zoom'],
  ['Q / E', 'Turn the view 90°'],
  ['W A S D', 'Pan'],
  ['R', 'Rotate before placing, or the selected thing'],
  ['[ ]', 'Brush size (including Delete) / water width'],
  ['Right-click, X', 'Delete'],
  ['⌘Z / ⇧⌘Z', 'Undo / redo'],
  ['Esc', 'Done / deselect'],
  ['P', 'Pause or play time'],
  // developer tools: only in development builds
  ...(import.meta.env.DEV ? [['`', 'Performance stats'], ['T', 'Tuning panels (look, nature, world, buildings)']] as [string, string][] : []),
];

/**
 * Top-left title chip (with fps and performance stats when they're on) and the "?" controls card
 * at the bottom right.
 */
export function createHud() {
  const el = document.createElement('div');
  el.className = 'hud';
  el.innerHTML = `
    <div class="title chip"><h1>Niwa</h1><span class="sub"></span></div>
    <div class="perf chip" hidden><p class="fps"></p><pre class="stats"></pre></div>`;
  document.body.appendChild(el);
  const sub = el.querySelector('.sub')!, perf = el.querySelector<HTMLElement>('.perf')!;
  const fps = el.querySelector('.fps')!, stats = el.querySelector<HTMLElement>('.stats')!;

  const help = document.createElement('div');
  help.className = 'help';
  help.innerHTML = `
    <div class="card glass" hidden role="dialog" aria-label="Controls">
      <h2>Controls</h2>
      <dl>${CONTROLS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>
    <button class="q glass" title="Controls (?)" aria-label="Controls" aria-expanded="false">?</button>`;
  document.body.appendChild(help);
  const card = help.querySelector<HTMLElement>('.card')!, q = help.querySelector<HTMLButtonElement>('.q')!;
  const setHelp = (open: boolean) => { card.hidden = !open; q.classList.toggle('on', open); q.setAttribute('aria-expanded', String(open)); };
  q.addEventListener('click', () => setHelp(card.hidden));
  addEventListener('pointerdown', (e) => { if (!help.contains(e.target as Node)) setHelp(false); });

  let showStats = false;
  try { showStats = import.meta.env.DEV && localStorage.getItem('niwa:stats') === '1'; } catch { /* storage unavailable */ }
  perf.hidden = !showStats;

  return {
    setInfo(text: string) { sub.textContent = text; },
    setStats(fpsValue: number, lines: string[]) {
      if (!showStats) return;
      fps.textContent = `${fpsValue} fps`;
      stats.textContent = lines.join('\n');
    },
    toggleStats() {
      if (!import.meta.env.DEV) return;
      showStats = !showStats; perf.hidden = !showStats;
      try { localStorage.setItem('niwa:stats', showStats ? '1' : '0'); } catch { /* ignore */ }
    },
    toggleHelp() { setHelp(card.hidden); },
    /** Esc closes the controls card first. */
    closeHelp() { if (card.hidden) return false; setHelp(false); return true; },
  };
}

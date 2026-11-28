import { sprite, TOOL } from './pixel';

const CONTROLS: [string, string][] = [
  ['B', 'Build: deal the cards · 1–7 picks one'],
  ['Drag', 'Pan, or move the thing under the cursor'],
  ['Scroll', 'Pan · over the cards: next hand'],
  ['Pinch / wheel, + −', 'Zoom'],
  ['Q / E', 'Turn the view 90°'],
  ['W A S D', 'Pan'],
  ['R', 'Rotate before placing, or the selected thing'],
  ['[ ]', 'Brush size (including Delete) / water width'],
  ['Right-click, X', 'Delete'],
  ['⌘Z / ⇧⌘Z', 'Undo / redo'],
  ['Esc', 'Done / deselect / close'],
  ['P', 'Pause or play time'],
  // developer tools: only in development builds
  ...(import.meta.env.DEV ? [['`', 'Performance stats'], ['T', 'Tuning panels (look, nature, world, buildings)']] as [string, string][] : []),
];

/**
 * The Keys button at the bottom right (a pixel scroll on a brushstroke) with its list of keys over a soft corner shade, and the
 * performance stats at the bottom left when they're on (development builds).
 */
export function createHud() {
  const perf = document.createElement('div');
  perf.className = 'perf';
  perf.innerHTML = '<p class="fps"></p><pre class="stats"></pre>';
  document.body.appendChild(perf);
  const fps = perf.querySelector('.fps')!, stats = perf.querySelector<HTMLElement>('.stats')!;

  const help = document.createElement('div');
  help.className = 'help';
  help.innerHTML = `
    <div class="corner-shade"></div>
    <div class="card" role="dialog" aria-label="Keys">
      <h2>Keys</h2>
      <dl>${CONTROLS.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
    </div>
    <button class="q hd sw" title="Keys (?)" aria-label="Keys" aria-expanded="false"><span class="lb">Keys</span></button>`;
  document.body.appendChild(help);
  const q = help.querySelector<HTMLButtonElement>('.q')!;
  q.prepend(sprite(TOOL.keys));
  let open = false;
  const setHelp = (on: boolean) => { open = on; help.classList.toggle('open', on); q.setAttribute('aria-expanded', String(on)); };
  q.addEventListener('click', () => setHelp(!open));
  addEventListener('pointerdown', (e) => { if (open && !help.contains(e.target as Node)) setHelp(false); });

  let showStats = false;
  try { showStats = import.meta.env.DEV && localStorage.getItem('niwa:stats') === '1'; } catch { /* storage unavailable */ }
  perf.hidden = !showStats;

  return {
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
    toggleHelp() { setHelp(!open); },
    /** Esc closes the keys list first. */
    closeHelp() { if (!open) return false; setHelp(false); return true; },
  };
}

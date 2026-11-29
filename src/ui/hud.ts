/** The performance stats at the bottom left when they're on (development builds; ` toggles them). */
export function createHud() {
  const perf = document.createElement('div');
  perf.className = 'perf';
  perf.innerHTML = '<p class="fps"></p><pre class="stats"></pre>';
  document.body.appendChild(perf);
  const fps = perf.querySelector('.fps')!, stats = perf.querySelector<HTMLElement>('.stats')!;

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
  };
}

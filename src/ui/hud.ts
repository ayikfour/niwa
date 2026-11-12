/** Top-left title, live view info (season · tilt · zoom), controls hint, fps and performance stats. */
export function createHud() {
  const el = document.createElement('div');
  el.className = 'hud';
  el.innerHTML = `
    <h1>Niwa</h1>
    <p class="sub"></p>
    <p class="hint">Drag: pan or move things · Q / E: rotate 90° · Scroll: pan · Pinch / wheel: zoom · Right-click: delete · P: pause time · \`: stats</p>
    <p class="fps"></p>
    <pre class="stats"></pre>`;
  document.body.appendChild(el);
  const sub = el.querySelector('.sub')!, fps = el.querySelector('.fps')!, stats = el.querySelector<HTMLElement>('.stats')!;
  const info = { season: 'Spring', tilt: 30, zoom: 3 };
  let showStats = true;
  try { showStats = localStorage.getItem('niwa:stats') !== '0'; } catch { /* storage unavailable */ }
  stats.hidden = !showStats;

  return {
    setInfo(p: Partial<typeof info>) {
      Object.assign(info, p);
      sub.textContent = `${info.season} · tilt ${info.tilt}° · zoom ${info.zoom}×`;
    },
    setStats(fpsValue: number, lines: string[]) {
      fps.textContent = `${fpsValue} fps`;
      if (showStats) stats.textContent = lines.join('\n');
    },
    toggleStats() {
      showStats = !showStats; stats.hidden = !showStats;
      try { localStorage.setItem('niwa:stats', showStats ? '1' : '0'); } catch { /* ignore */ }
    },
  };
}

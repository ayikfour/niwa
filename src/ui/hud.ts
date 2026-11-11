/** Top-left title, live view info (season · tilt · zoom), controls hint and fps. */
export function createHud() {
  const el = document.createElement('div');
  el.className = 'hud';
  el.innerHTML = `
    <h1>Niwa</h1>
    <p class="sub"></p>
    <p class="hint">Drag: pan or move things · Q / E: rotate 90° · Scroll: pan · Pinch / wheel: zoom · Right-click: delete<br><span class="fps"></span></p>`;
  document.body.appendChild(el);
  const sub = el.querySelector('.sub')!, fps = el.querySelector('.fps')!;
  const info = { season: 'Spring', tilt: 30, zoom: 3 };
  let frames = 0, t0 = performance.now();

  return {
    setInfo(p: Partial<typeof info>) {
      Object.assign(info, p);
      sub.textContent = `${info.season} · tilt ${info.tilt}° · zoom ${info.zoom}×`;
    },
    tick(now: number) {
      frames++;
      if (now - t0 > 500) { fps.textContent = `${Math.round(frames * 1000 / (now - t0))} fps`; frames = 0; t0 = now; }
    },
  };
}

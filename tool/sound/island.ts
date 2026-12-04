import type { Loop } from '../../src/sound/engine';
import { CALLS, callLevel, loops, type Ear, type Source, type When } from '../../src/sound/scape';
import { SOUNDS } from '../../src/sound/tuning';
import { SEASON_DOT } from '../../src/ui/sceneView';
import { el, fit, panelHead, playButton, sgm, type Desk, type View } from './parts';
import { createSlider } from '../../src/ui/slider';
import { engine, soundTweak } from './store';
import { WIDTH } from './tune';

/** A small island to move an ear about on: the sounds as they're tuned, in their places. */
const SOURCES: (Source & { label: string; color: string })[] = [
  { kind: 'forest', x: -13, z: -11, r: 7.5, label: 'Forest', color: '#3f5f45' }, { kind: 'forest', x: -5, z: -15, r: 4.5, label: '', color: '#3f5f45' },
  { kind: 'bamboo', x: -17, z: 3, r: 3.6, label: 'Bamboo', color: '#5c7a4b' },
  { kind: 'village', x: 9, z: -7, r: 5.5, label: 'Village', color: '#7a5a45' }, { kind: 'paddy', x: 11, z: 9, r: 5.5, label: 'Paddies', color: '#6b7f45' },
  { kind: 'shrine', x: -9, z: 1.5, r: 3, label: 'Shrine', color: '#9c4a35' }, { kind: 'pond', x: -7, z: 14, r: 3.4, label: 'Pond', color: '#3d6470' },
  ...[[0, -14], [0.4, -10], [0, -6], [-0.5, -2], [0, 2], [1, 6], [0.5, 10], [-1, 14], [-2, 18]].map(([x, z]) => ({ kind: 'brook' as const, x, z, r: 1.4, label: '', color: '#3d6470' })),
  { kind: 'fall', x: 0, z: -17, r: 1.2, label: 'Waterfall', color: '#6f9aa6' },
  { kind: 'mill', x: 3, z: 3.5, r: 1.2, label: 'Mill', color: '#c9b48a' }, { kind: 'wheel', x: 5, z: 8, r: 0.6, label: 'Waterwheel', color: '#c9b48a' }, { kind: 'shishi', x: -13, z: 11, r: 0.6, label: 'Shishi-odoshi', color: '#c9b48a' },
  { kind: 'tsukubai', x: -5, z: 6, r: 0.6, label: 'Tsukubai', color: '#c9b48a' }, { kind: 'fire', x: 14, z: -14, r: 0.8, label: 'Bonfire', color: '#d98a4a' },
];
export function islandView(desk: Desk): View & { listen(now: number): void } {
  const stage = el('<div class="walk"><canvas tabindex="0" aria-label="Map of a small island. Arrow keys move the ear."></canvas></div>');
  const ear: Ear = { x: -9, z: -2, rightX: Math.SQRT1_2, rightZ: -Math.SQRT1_2, zoom: 2.4 }, when: When = { season: 'summer', hour: 'day', sky: 'clear' };
  const map = stage.querySelector('canvas')!, side = el('<aside class="side glass"><div class="rows"></div></aside>'), rows = side.querySelector('.rows')!, title = panelHead();
  let live = false, dragging = false, shown = '';
  const running = new Map<string, { loop: Loop; tweak: string }>(), due = new Map<string, number>(), recent = new Map<string, number>();
  const heard = el('<ul class="heard" aria-label="What you hear"></ul>');
  const resetCalls = () => { const now = performance.now(); for (const c of CALLS) due.set(c.id, now + 800 + Math.random() * Math.min(9000, c.every[0] * 700)); };
  title.set('Island', 'Drag the ring to where the camera looks. Scroll to come closer. Music keeps playing.'); side.prepend(title.el);
  const row = (name: string, d: HTMLElement) => { const r = el(`<section class="grp"><h3>${name}</h3></section>`); r.append(d); return r; };
  const zoom = createSlider({ label: 'Zoom', min: 1, max: 4, step: 0.05, value: ear.zoom, width: WIDTH, format: (v) => `${v.toFixed(1)}×`, onInput: (v) => { ear.zoom = v; } });
  rows.append(
    row('Time', sgm([['dawn', 'Dawn'], ['day', 'Day'], ['dusk', 'Dusk'], ['night', 'Night']] as const, when.hour, 'Time', (v) => { when.hour = v; resetCalls(); })),
    row('Weather', sgm([['clear', 'Clear'], ['wind', 'Windy'], ['rain', 'Rain'], ['snow', 'Snow']] as const, when.sky, 'Weather', (v) => { when.sky = v; resetCalls(); })),
    row('Season', sgm([['spring', 'Spring', SEASON_DOT.spring], ['summer', 'Summer', SEASON_DOT.summer], ['autumn', 'Autumn', SEASON_DOT.autumn], ['winter', 'Winter', SEASON_DOT.winter]] as const, when.season, 'Season', (v) => { when.season = v; resetCalls(); if (live) void engine.hit('season'); })),
    row('Camera', zoom.el), row('What you hear', heard));
  resetCalls();
  const sync = () => { const p = desk.dock('.go[data-act=play]'); if (!p) return; p.classList.toggle('on', live); p.setAttribute('aria-label', live ? 'Stop listening' : 'Listen to the island'); };
  const setLive = (on: boolean) => {
    live = on; sync();
    if (!on) { running.forEach((l) => l.loop.stop(0.8)); running.clear(); for (const b of ['nature', 'village'] as const) engine.muffle(b, 0); } else { engine.wake(); resetCalls(); }
  };
  const SCALE = () => Math.min(map.clientWidth / 60, map.clientHeight / 31);
  const toS = (x: number, z: number) => { const s = SCALE(); return [map.clientWidth / 2 + (x - z) * s * 0.72, map.clientHeight / 2 + (x + z) * s * 0.36] as const; };
  const fromS = (px: number, py: number) => { const s = SCALE(), a = (px - map.clientWidth / 2) / (s * 0.72), b = (py - map.clientHeight / 2) / (s * 0.36); return [(a + b) / 2, (b - a) / 2] as const; };
  const within = (v: number) => Math.max(-19, Math.min(19, v));
  const place = (e: PointerEvent) => { const r = map.getBoundingClientRect(), [x, z] = fromS(e.clientX - r.left, e.clientY - r.top); ear.x = within(x); ear.z = within(z); };
  map.addEventListener('pointerdown', (e) => { dragging = true; map.setPointerCapture(e.pointerId); place(e); if (!live) setLive(true); });
  map.addEventListener('pointermove', (e) => { if (dragging) place(e); });
  for (const ev of ['pointerup', 'pointercancel'] as const) map.addEventListener(ev, () => { dragging = false; });
  map.addEventListener('wheel', (e) => { e.preventDefault(); ear.zoom = Math.max(1, Math.min(4, ear.zoom * Math.exp(-e.deltaY * 0.002))); zoom.set(ear.zoom, true); }, { passive: false });
  map.addEventListener('keydown', (e) => { const d = ({ ArrowLeft: [-1, 1], ArrowRight: [1, -1], ArrowUp: [-1, -1], ArrowDown: [1, 1] } as Record<string, number[]>)[e.key]; if (d) { e.preventDefault(); ear.x = within(ear.x + d[0] * 0.6); ear.z = within(ear.z + d[1] * 0.6); } });

  function draw() {
    const { g, w, h } = fit(map); if (!w) return;
    const s = SCALE(), poly = (p: (readonly [number, number])[]) => { g.beginPath(); p.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); }, spot = (x: number, z: number, r: number) => { const [px, py] = toS(x, z); g.beginPath(); g.ellipse(px, py, r * s * 1.02, r * s * 0.51, 0, 0, 7); };
    poly([toS(-20, -20), toS(20, -20), toS(20, 20), toS(-20, 20)]); g.fillStyle = when.season === 'winter' ? '#59615c' : when.season === 'autumn' ? '#545338' : '#465a3c'; g.fill();
    for (const q of SOURCES) { spot(q.x, q.z, Math.max(q.r, 0.8)); g.fillStyle = q.color; g.fill(); }
    if (when.hour === 'night' || when.hour === 'dusk') { g.fillStyle = when.hour === 'night' ? 'rgba(14,20,44,.45)' : 'rgba(80,36,30,.22)'; g.fillRect(0, 0, w, h); }
    g.font = '500 12.5px "Zen Kaku Gothic New", system-ui'; g.textAlign = 'center';
    for (const q of SOURCES) if (q.label) { const [px, py] = toS(q.x, q.z), y = q.r > 2 ? py + 4 : py - 10; g.fillStyle = 'rgba(10,14,12,.6)'; g.fillText(q.label, px + 0.8, y + 1); g.fillStyle = '#f5f3ee'; g.fillText(q.label, px, y); }
    g.textAlign = 'left';
    spot(ear.x, ear.z, 10 / ear.zoom ** 0.35); g.fillStyle = 'rgba(245,243,238,.07)'; g.fill(); g.strokeStyle = 'rgba(245,243,238,.35)'; g.lineWidth = 1; g.stroke();
    const [ex, ey] = toS(ear.x, ear.z); g.beginPath(); g.arc(ex, ey, 11, 0.5, 6.1); g.strokeStyle = live ? '#c43f28' : '#f5f3ee'; g.lineWidth = 3.5; g.lineCap = 'round'; g.stroke();
  }
  /** Every frame, whichever view is open. */
  function listen(now: number) {
    if (!live) { if (shown) { heard.innerHTML = ''; shown = ''; } return; }
    const want = loops(ear, SOURCES, when);
    for (const [id, l] of want) {
      const tw = JSON.stringify(soundTweak(id)); let r = running.get(id);
      if (r && r.tweak !== tw) { r.loop.stop(0.6); r = undefined; }
      if (!r) running.set(id, r = { loop: engine.loop(id), tweak: tw });
      r.loop.set(l.gain, l.pan, l.dull, 0.5);
    }
    for (const [id, r] of running) if (!want.has(id)) { r.loop.stop(1.2); running.delete(id); }
    const snow = when.sky === 'snow' ? 0.75 : 0; engine.muffle('nature', snow * 0.7); engine.muffle('village', snow);
    for (const c of CALLS) {
      if (now < due.get(c.id)!) continue;
      due.set(c.id, now + 1000 * (c.every[0] + Math.random() * (c.every[1] - c.every[0])) * (c.id === 'furin' && when.sky === 'wind' ? 0.4 : 1));
      if (!c.when(when) || document.hidden) continue;
      const l = callLevel(ear, SOURCES, c); if (!l) continue;
      void engine.hit(c.id, { gain: l.gain * (c.gain ?? 1), pan: l.pan, dull: l.dull }); recent.set(c.id, now);
    }
    const rows = [...want].filter(([, l]) => l.gain > 0.03).sort((a, b) => b[1].gain - a[1].gain).slice(0, 8).map(([id, l]) => `<li><span>${SOUNDS[id].label}</span><i style="--v:${Math.min(1, l.gain).toFixed(2)}"></i></li>`);
    for (const [id, at] of recent) if (now - at < 2600) rows.push(`<li class="call"><span>${SOUNDS[id].label}</span></li>`); else recent.delete(id);
    const html = rows.join(''); if (html !== shown) { heard.innerHTML = html; shown = html; }
  }
  return {
    stage: [stage], side, draw, listen, sync, toggle: () => setLive(!live), stop: () => setLive(false), show() {}, open() {},
    pills: () => [{ key: 'how-0', kind: 'acts', html: `${playButton('Listen to the island')}<span class="at"><b>Listen</b></span>` }],
    act(a) { if (a === 'play') setLive(!live); },
  };
}

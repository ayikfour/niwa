import type { Clock } from '../world/sky';
import { SEASON_ORDER, SEASONS, type SeasonName } from '../world/seasons';
import { WEATHER_LABEL, WEATHER_ORDER, type WeatherKind } from '../world/weather';
import { ICON } from './icons';

export interface SceneHandlers {
  season(s: SeasonName): void;
  letChange(on: boolean): void;
  /** Resting on a season shows it on the island for a moment; null goes back to the chosen one. */
  previewSeason(s: SeasonName | null): void;
  weather(k: WeatherKind): void;
  autoWeather(on: boolean): void;
  previewWeather(k: WeatherKind | null): void;
  /** Anything the player changed here (saved with the island). */
  changed(): void;
}

/** Each season's colour, as a small dot beside its name. */
export const SEASON_DOT: Record<SeasonName, string> = { spring: '#f0a9bd', summer: '#8cc067', autumn: '#e0703f', winter: '#b7cde6' };
/** How long the cursor rests on an option before the island previews it (a quick sweep changes nothing). */
const PREVIEW_MS = 140;

const period = (h: number) => (h < 4.5 || h >= 20 ? 'Night' : h < 7 ? 'Dawn' : h < 11 ? 'Morning' : h < 14 ? 'Noon' : h < 17 ? 'Afternoon' : 'Dusk');

/**
 * The scene view: time, weather and season as three rows. The time is a rail coloured like the sky across the day
 * (drag it, or press play and the speed); weather and season are segmented controls with every option in view,
 * weather's first being Auto. Resting on an option previews it on the island, which is the only picture needed.
 */
export function createSceneView(clock: Clock, h: SceneHandlers) {
  let season: SeasonName = 'spring', letChange = false, weather: WeatherKind = 'clear', autoWeather = false;
  const el = document.createElement('div'); el.className = 'v-rows';
  el.innerHTML = `
    <div class="row"><span class="lb">Time</span><span class="rd"><b></b><span></span></span>
      <button class="round speed" aria-label="Time speed"></button><button class="round play"></button></div>
    <div class="rail" role="slider" tabindex="0" aria-label="Time of day" aria-valuemin="0" aria-valuemax="24"><span class="bar"></span><span class="knob"></span></div>
    <div class="marks" aria-hidden="true"><span style="left:25%">Dawn</span><span style="left:50%">Noon</span><span style="left:76%">Dusk</span></div>
    <hr><div class="row"><span class="lb">Weather</span><div class="sgm" role="radiogroup" aria-label="Weather" data-k="weather"><i class="hl"></i>
      <button role="radio" data-v="auto" title="Comes and goes on its own">Auto</button>${WEATHER_ORDER.map((k) => `<button role="radio" data-v="${k}">${WEATHER_LABEL[k]}</button>`).join('')}</div></div>
    <hr><div class="row"><span class="lb">Season</span><div class="sgm" role="radiogroup" aria-label="Season" data-k="season"><i class="hl"></i>
      ${SEASON_ORDER.map((s) => `<button role="radio" data-v="${s}"><i class="dot" style="--sd:${SEASON_DOT[s]}"></i>${SEASONS[s].label}</button>`).join('')}</div></div>
    <div class="row sub"><span>Change every 3 days</span><button class="toggle" role="switch" aria-label="Change the season every 3 days"></button></div>`;
  const read = el.querySelector('.rd')!, time = read.querySelector('b')!, per = read.querySelector('span')!;
  const play = el.querySelector<HTMLButtonElement>('.play')!, speed = el.querySelector<HTMLButtonElement>('.speed')!;
  const rail = el.querySelector<HTMLElement>('.rail')!, knob = el.querySelector<HTMLElement>('.knob')!, toggle = el.querySelector<HTMLButtonElement>('.toggle')!;
  const groups = [...el.querySelectorAll<HTMLElement>('.sgm')];

  play.addEventListener('click', (e) => { clock.playing = !clock.playing; sync(); h.changed(); if (e.detail) play.blur(); });
  speed.addEventListener('click', (e) => { clock.speed = clock.speed === 1 ? 4 : 1; sync(); h.changed(); if (e.detail) speed.blur(); });
  toggle.addEventListener('click', () => { letChange = !letChange; h.letChange(letChange); syncChoices(); h.changed(); });

  // the rail: drag the knob through the day
  let dragging = false;
  const hourAt = (e: PointerEvent) => { const r = rail.getBoundingClientRect(); return Math.max(0, Math.min(23.95, ((e.clientX - r.left) / r.width) * 24)); };
  rail.addEventListener('pointerdown', (e) => { dragging = true; rail.classList.add('drag'); rail.setPointerCapture(e.pointerId); clock.hour = hourAt(e); sync(); });
  rail.addEventListener('pointermove', (e) => { if (dragging) { clock.hour = hourAt(e); sync(); } });
  const stop = () => { if (dragging) { dragging = false; rail.classList.remove('drag'); h.changed(); } };
  rail.addEventListener('pointerup', stop); rail.addEventListener('pointercancel', stop);
  rail.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); e.stopPropagation(); clock.hour = (clock.hour + (e.key === 'ArrowRight' ? 0.5 : 23.5)) % 24; sync(); h.changed();
  });

  // the segmented controls: click to choose; rest on one to preview it
  let dwell = 0;
  for (const g of groups) {
    const kind = g.dataset.k as 'weather' | 'season';
    g.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!b) return;
      clearTimeout(dwell);
      const v = b.dataset.v!;
      if (kind === 'weather') {
        if (v === 'auto') { autoWeather = true; h.autoWeather(true); }
        else { autoWeather = false; h.autoWeather(false); h.previewWeather(null); h.weather(v as WeatherKind); weather = v as WeatherKind; }
      } else { h.previewSeason(null); h.season(v as SeasonName); season = v as SeasonName; }
      syncChoices(); h.changed();
    });
    g.addEventListener('pointerover', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button'); if (!b || b.dataset.v === 'auto') return;
      clearTimeout(dwell);
      dwell = window.setTimeout(() => (kind === 'weather' ? h.previewWeather(b.dataset.v as WeatherKind) : h.previewSeason(b.dataset.v as SeasonName)), PREVIEW_MS);
    });
    g.addEventListener('pointerleave', () => { clearTimeout(dwell); if (kind === 'weather') h.previewWeather(null); else h.previewSeason(null); });
  }

  const slide = (g: HTMLElement, instant: boolean) => {
    const hl = g.querySelector<HTMLElement>('.hl')!, b = g.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!b) { hl.style.opacity = '0'; return; }
    const jump = instant || !hl.dataset.on;
    if (jump) hl.style.transition = 'none';
    hl.style.width = `${b.offsetWidth}px`; hl.style.height = `${b.offsetHeight}px`;
    hl.style.transform = `translate(${b.offsetLeft}px, ${b.offsetTop}px)`;
    if (jump) { void hl.offsetWidth; hl.style.transition = ''; }
    hl.style.opacity = '1'; hl.dataset.on = '1';
  };
  const syncChoices = (instant = false) => {
    for (const g of groups) {
      g.querySelectorAll<HTMLElement>('button').forEach((b) => {
        const v = b.dataset.v;
        const on = g.dataset.k === 'weather' ? (autoWeather ? v === 'auto' : v === weather) : v === season;
        b.setAttribute('aria-checked', String(on));
      });
      slide(g, instant);
    }
    toggle.setAttribute('aria-checked', String(letChange));
  };

  let lastHour = -1;
  const sync = () => {
    const hr = clock.hour;
    time.textContent = clock.label;
    per.textContent = `${period(hr)} · Day ${clock.day}`;
    const pct = (hr / 24) * 100, jump = Math.abs(hr - lastHour) > 12;
    if (jump) knob.style.transition = 'none';
    knob.style.left = `${pct}%`;
    if (jump) { void knob.offsetWidth; knob.style.transition = ''; }
    lastHour = hr;
    rail.setAttribute('aria-valuenow', hr.toFixed(1)); rail.setAttribute('aria-valuetext', `${clock.label}, ${period(hr)}`);
    play.innerHTML = clock.playing ? ICON.pause : ICON.play;
    play.title = clock.playing ? 'Pause time (P)' : 'Play time (P)';
    play.setAttribute('aria-label', clock.playing ? 'Pause time' : 'Play time');
    speed.textContent = `${clock.speed}×`;
    speed.classList.toggle('on', clock.speed === 4);
  };
  sync(); syncChoices(true);

  return {
    el,
    /** The view came on screen: put the sliding pills under the chosen options without animating. */
    shown() { requestAnimationFrame(() => syncChoices(true)); sync(); },
    sync,
    setSeason(s: SeasonName) { season = s; syncChoices(); },
    setLetChange(on: boolean) { letChange = on; syncChoices(); },
    setWeather(k: WeatherKind) { weather = k; syncChoices(); },
    setAutoWeather(on: boolean) { autoWeather = on; syncChoices(); },
    get season() { return season; },
  };
}

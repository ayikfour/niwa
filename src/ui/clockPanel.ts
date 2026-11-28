import type { Clock } from '../world/sky';
import { SEASON_ORDER, SEASONS, type SeasonName } from '../world/seasons';
import { WEATHER_LABEL, WEATHER_ORDER, type WeatherKind } from '../world/weather';
import { burst, ENSO, icon, replay } from './icons';

export interface ClockHandlers {
  season(s: SeasonName): void;
  letChange(on: boolean): void;
  /** Hovering a season shows it on the island for a moment; null goes back to the chosen one. */
  previewSeason(s: SeasonName | null): void;
  /** Anything the player changed here (saved with the island). */
  changed(): void;
  weather(k: WeatherKind): void;
  autoWeather(on: boolean): void;
  previewWeather(k: WeatherKind | null): void;
}

const SEASON_KANJI: Record<SeasonName, string> = { spring: '春', summer: '夏', autumn: '秋', winter: '冬' };
const SEASON_PETAL: Record<SeasonName, string> = { spring: '#f2b3c3', summer: '#9fd36a', autumn: '#f0954a', winter: '#e9f0ff' };
const WEATHER_KANJI: Record<WeatherKind, string> = { clear: '晴', rain: '雨', snow: '雪' };
const WEATHER_FX = { clear: 'ray', rain: 'drop', snow: 'flake' } as const;
/** How long the cursor rests on a row before the island previews it (a quick sweep down the list changes nothing). */
const PREVIEW_MS = 140;

interface Row { id: string; mark: string; name: string; fx: Parameters<typeof burst>[1]; color?: string }

/**
 * A glyph in a top corner that grows a short vertical list when pressed: hover a row to preview it on the island,
 * click to keep it (the brush circle draws round it and the list folds back). The last row turns on the automatic
 * change. While open, a soft shade grows out of the screen corner behind it.
 */
function createCorner(o: {
  side: 'left' | 'right'; title: string; label: string; rows: Row[]; auto: { name: string; sub: string };
  preview(id: string | null): void; choose(id: string): void; setAuto(on: boolean): void; opened(): void;
}) {
  const el = document.createElement('div');
  el.className = `corner ${o.side}`;
  el.innerHTML = `
    <div class="corner-shade"></div>
    <button class="corner-head" aria-label="${o.label}" aria-expanded="false"><span class="glyph"></span><span class="txt"><strong>${o.title}</strong><small><span class="sub"></span>${icon('chevron', 14)}</small></span></button>
    <div class="corner-list" role="menu" aria-label="${o.label}"></div>`;
  document.body.append(el);
  const head = el.querySelector<HTMLButtonElement>('.corner-head')!, glyph = el.querySelector<HTMLElement>('.glyph')!;
  const sub = el.querySelector<HTMLElement>('.sub')!, list = el.querySelector<HTMLElement>('.corner-list')!;
  const n = o.rows.length + 1;
  const rows = new Map<string, HTMLButtonElement>();
  o.rows.forEach((r, i) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitemradio'); b.style.setProperty('--i', String(i)); b.style.setProperty('--n', String(n));
    b.innerHTML = `<span class="mk">${ENSO}${r.mark}</span><span class="nm">${r.name}</span>`;
    b.addEventListener('pointerenter', () => { clearTimeout(dwell); dwell = window.setTimeout(() => o.preview(r.id), PREVIEW_MS); });
    b.addEventListener('click', () => {
      clearTimeout(dwell);
      o.choose(r.id);
      burst(b.querySelector('.mk')!, r.fx, r.color);
      fold();
    });
    rows.set(r.id, b); list.append(b);
  });
  list.insertAdjacentHTML('beforeend', '<span class="rule"></span>');
  const auto = document.createElement('button');
  auto.className = 'auto'; auto.setAttribute('role', 'menuitemcheckbox');
  auto.style.setProperty('--i', String(n - 1)); auto.style.setProperty('--n', String(n));
  auto.innerHTML = `<span class="mk">${ENSO}${icon('auto', 22)}</span><span class="nm">${o.auto.name}</span><span class="sub">${o.auto.sub}</span>`;
  auto.addEventListener('click', () => o.setAuto(!auto.classList.contains('on')));
  list.append(auto);

  let isOpen = false, dwell = 0, foldTimer = 0;
  list.addEventListener('pointerleave', () => { clearTimeout(dwell); o.preview(null); });
  const setOpen = (on: boolean) => {
    clearTimeout(foldTimer);
    if (on === isOpen) return;
    isOpen = on;
    el.classList.toggle('open', on); head.setAttribute('aria-expanded', String(on));
    if (on) o.opened();
    else { clearTimeout(dwell); o.preview(null); }
  };
  const fold = () => { clearTimeout(foldTimer); foldTimer = window.setTimeout(() => setOpen(false), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 420); };
  head.addEventListener('click', () => setOpen(!isOpen));
  addEventListener('pointerdown', (e) => { if (isOpen && !el.contains(e.target as Node)) setOpen(false); });

  let lastGlyph = '';
  return {
    get open() { return isOpen; },
    setOpen,
    set(id: string, glyphText: string, subText: string, autoOn: boolean) {
      rows.forEach((b, k) => { b.classList.toggle('on', !autoOn && k === id); b.setAttribute('aria-checked', String(k === id)); });
      auto.classList.toggle('on', autoOn); auto.setAttribute('aria-checked', String(autoOn));
      sub.textContent = subText;
      if (glyphText !== lastGlyph) { lastGlyph = glyphText; glyph.textContent = glyphText; replay(glyph, 'swap', 400); }
    },
  };
}

/**
 * The sky controls, all ink on the scene: the season glyph (top left) and the weather glyph (top right), each
 * growing a list when pressed, and the sun crossing a dotted arc (top centre) that scrubs the time of day, with
 * play / pause and 1× / 4× under it.
 */
export function createClockPanel(clock: Clock, h: ClockHandlers) {
  let season: SeasonName = 'spring', letChange = false, weather: WeatherKind = 'clear', autoWeather = false;

  const seasonCorner = createCorner({
    side: 'left', title: 'NIWA', label: 'Season',
    rows: SEASON_ORDER.map((s) => ({ id: s, mark: SEASON_KANJI[s], name: SEASONS[s].label, fx: 'petal', color: SEASON_PETAL[s] })),
    auto: { name: 'Cycle', sub: 'every 3 days' },
    preview: (id) => h.previewSeason(id as SeasonName | null),
    choose: (id) => { h.season(id as SeasonName); h.letChange(false); letChange = false; syncSeason(); h.changed(); },
    setAuto: (on) => { h.letChange(on); letChange = on; syncSeason(); h.changed(); },
    opened: () => weatherCorner.setOpen(false),
  });
  const weatherCorner = createCorner({
    side: 'right', title: 'WEATHER', label: 'Weather',
    rows: WEATHER_ORDER.map((k) => ({ id: k, mark: icon(k, 22), name: WEATHER_LABEL[k], fx: WEATHER_FX[k] })),
    auto: { name: 'Auto', sub: 'comes and goes' },
    preview: (id) => h.previewWeather(id as WeatherKind | null),
    choose: (id) => { h.autoWeather(false); autoWeather = false; h.weather(id as WeatherKind); h.changed(); },
    setAuto: (on) => { h.autoWeather(on); autoWeather = on; syncWeather(); h.changed(); },
    opened: () => seasonCorner.setOpen(false),
  });
  const syncSeason = () => seasonCorner.set(season, SEASON_KANJI[season], `${SEASONS[season].label}${letChange ? ', cycling' : ''} · Day ${clock.day}`, letChange);
  const syncWeather = () => weatherCorner.set(weather, WEATHER_KANJI[weather], `${WEATHER_LABEL[weather]}${autoWeather ? ', auto' : ''}`, autoWeather);

  // ---------- the sun's arc ----------
  const el = document.createElement('div');
  el.className = 'sun-arc';
  el.innerHTML = `
    <svg viewBox="0 0 420 70" width="420" height="70" aria-hidden="true"><path class="under" d="M10 60 Q210 -18 410 60"/><path class="arc" d="M10 60 Q210 -18 410 60"/><circle class="orb-halo" r="11"/><circle class="orb" r="6"/></svg>
    <input type="range" min="0" max="24" step="0.05" aria-label="Time of day">
    <div class="time-row"><button class="play"></button><span class="time"></span><button class="speed" aria-label="Time speed"></button></div>`;
  document.body.append(el);
  const $ = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const path = $<SVGPathElement>('.arc'), orb = $<SVGCircleElement>('.orb'), halo = $<SVGCircleElement>('.orb-halo');
  const scrub = $<HTMLInputElement>('input'), play = $<HTMLButtonElement>('.play'), speed = $<HTMLButtonElement>('.speed'), time = $('.time');
  play.addEventListener('click', () => { clock.playing = !clock.playing; sync(); h.changed(); });
  speed.addEventListener('click', () => { clock.speed = clock.speed === 1 ? 4 : 1; sync(); h.changed(); });
  scrub.addEventListener('input', () => { clock.hour = +scrub.value % 24; sync(); });
  scrub.addEventListener('change', () => h.changed());
  const len = path.getTotalLength();

  let lastLabel = '', lastDay = -1;
  const sync = () => {
    play.innerHTML = icon(clock.playing ? 'pause' : 'play', 14);
    play.title = clock.playing ? 'Pause time (P)' : 'Play time (P)';
    play.setAttribute('aria-label', clock.playing ? 'Pause time' : 'Play time');
    speed.textContent = `${clock.speed}×`;
    speed.classList.toggle('on', clock.speed === 4);
    lastLabel = clock.label; time.textContent = clock.label;
    // the sun crosses the arc by day (5:30–19:30), the moon by night
    const night = clock.hour < 5.5 || clock.hour >= 19.5;
    const t = night ? ((clock.hour + 24 - 19.5) % 24) / 10 : (clock.hour - 5.5) / 14;
    const p = path.getPointAtLength(Math.max(0, Math.min(1, t)) * len);
    orb.setAttribute('cx', String(p.x)); orb.setAttribute('cy', String(p.y));
    halo.setAttribute('cx', String(p.x)); halo.setAttribute('cy', String(p.y));
    el.classList.toggle('night', night);
    if (document.activeElement !== scrub) scrub.value = String(clock.hour);
    if (clock.day !== lastDay) { lastDay = clock.day; syncSeason(); }
  };
  sync();

  return {
    /** Call every frame (cheap: only touches the DOM when the minute changes). */
    update() { if (clock.label !== lastLabel) sync(); },
    setSeason(s: SeasonName) { season = s; syncSeason(); },
    setLetChange(on: boolean) { letChange = on; syncSeason(); },
    setWeather(k: WeatherKind) { weather = k; syncWeather(); },
    setAutoWeather(on: boolean) { autoWeather = on; syncWeather(); },
    togglePlay() { clock.playing = !clock.playing; sync(); h.changed(); },
    /** Esc folds an open list first. */
    close() {
      if (!seasonCorner.open && !weatherCorner.open) return false;
      seasonCorner.setOpen(false); weatherCorner.setOpen(false); return true;
    },
    sync,
  };
}

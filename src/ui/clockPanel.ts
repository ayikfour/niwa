import type { Clock } from '../world/sky';
import { SEASON_ORDER, SEASONS, type SeasonName } from '../world/seasons';
import { WEATHER_LABEL, WEATHER_ORDER, type WeatherKind } from '../world/weather';
import { burst, ENSO, replay } from './icons';
import { bozu, MOON, PAUSE, PLAY, sprite, SUN, TOOL, weatherIcon } from './pixel';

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
const WEATHER_FX = { clear: 'ray', rain: 'drop', snow: 'flake' } as const;
/** How long the cursor rests on a row before the island previews it (a quick sweep down the list changes nothing). */
const PREVIEW_MS = 140;
/** The incense's hour signs: midnight, dawn, noon, dusk, midnight. */
const SIGNS: [string, number][] = [['子', 0], ['卯', 6], ['午', 12], ['酉', 18], ['子', 24]];

interface Row { id: string; mark: string | Node; name: string; fx: Parameters<typeof burst>[1]; color?: string }

/**
 * A header in a top corner: a glyph with a title line and a subtitle line, sitting on a brushstroke. Pressed, it
 * grows a short vertical list: hover a row to preview it on the island, click to keep it (the brush circle draws
 * round it and the list folds back). The last row turns on the automatic change.
 */
function createCorner(o: {
  side: 'left' | 'right'; label: string; rows: Row[]; auto: { name: string; sub: string };
  preview(id: string | null): void; choose(id: string): void; setAuto(on: boolean): void; opened(): void;
}) {
  const el = document.createElement('div');
  el.className = `corner ${o.side}`;
  el.innerHTML = `
    <div class="corner-shade"></div>
    <button class="corner-head hd sw" aria-label="${o.label}" aria-expanded="false"><span class="glyph"></span><span class="txt"><strong></strong><small></small></span></button>
    <div class="corner-list sw" role="menu" aria-label="${o.label}"></div>`;
  document.body.append(el);
  const head = el.querySelector<HTMLButtonElement>('.corner-head')!, glyph = el.querySelector<HTMLElement>('.glyph')!;
  const title = el.querySelector('strong')!, sub = el.querySelector('small')!, list = el.querySelector<HTMLElement>('.corner-list')!;
  const n = o.rows.length + 1;
  const rows = new Map<string, HTMLButtonElement>();
  const mk = (content: string | Node) => {
    const m = document.createElement('span'); m.className = 'mk'; m.innerHTML = ENSO;
    if (typeof content === 'string') m.append(content); else m.append(content);
    return m;
  };
  o.rows.forEach((r, i) => {
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitemradio'); b.style.setProperty('--i', String(i)); b.style.setProperty('--n', String(n));
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = r.name;
    b.append(mk(r.mark), nm);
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
  auto.append(mk(sprite(TOOL.auto)));
  auto.insertAdjacentHTML('beforeend', `<span class="nm">${o.auto.name}</span><span class="sub">${o.auto.sub}</span>`);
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
  head.addEventListener('click', (e) => { setOpen(!isOpen); if (e.detail > 0) head.blur(); });
  addEventListener('pointerdown', (e) => { if (isOpen && !el.contains(e.target as Node)) setOpen(false); });

  let lastGlyph = '';
  return {
    get open() { return isOpen; },
    setOpen,
    /** The chosen row, the glyph (text, or a sprite keyed by `key`), the two lines, and whether auto is on. */
    set(id: string, key: string, glyphContent: string | (() => Node), titleText: string, subText: string, autoOn: boolean) {
      rows.forEach((b, k) => { b.classList.toggle('on', !autoOn && k === id); b.setAttribute('aria-checked', String(k === id)); });
      auto.classList.toggle('on', autoOn); auto.setAttribute('aria-checked', String(autoOn));
      title.textContent = titleText;
      sub.textContent = subText || ' '; // keeps the subtitle line, so all three headers stay aligned
      if (key !== lastGlyph) {
        lastGlyph = key;
        if (typeof glyphContent === 'string') glyph.textContent = glyphContent; else glyph.replaceChildren(glyphContent());
        replay(glyph, 'swap', 400);
      }
    },
    setSub(text: string) { sub.textContent = text || ' '; },
  };
}

/** 0 by day … 1 at night, easing through dawn and dusk. */
const nightAmount = (h: number) => Math.max(0, Math.min(1, (Math.min(Math.abs(h - 12.8), 12) - 5.6) / 1.6));
/** 1 right at dawn or dusk, fading to 0 an hour and a half either side. */
const twilight = (h: number) => Math.max(0, 1 - Math.min(Math.abs(h - 6.2), Math.abs(h - 18.6)) / 1.4);
const SMOKE_DAY = [232, 230, 222, 0.62], SMOKE_TWILIGHT = [255, 196, 160, 0.78], SMOKE_NIGHT = [214, 226, 255, 0.9];
const mix = (a: number[], b: number[], u: number) => a.map((v, i) => v + (b[i] - v) * u);

/**
 * The sky controls, all on brushstrokes across the top: the season (left) and the weather (right), each a header
 * that grows a list when pressed, and between them the incense clock. Its ember burns along the stick through
 * the day (drag it to change the time); the smoke takes the colour of the light, the ember glows and sparks after
 * dark, and the hour sign nearest the ember turns into the sun or the moon.
 */
export function createClockPanel(clock: Clock, h: ClockHandlers) {
  let season: SeasonName = 'spring', letChange = false, weather: WeatherKind = 'clear', autoWeather = false;

  const seasonCorner = createCorner({
    side: 'left', label: 'Season',
    rows: SEASON_ORDER.map((s) => ({ id: s, mark: SEASON_KANJI[s], name: SEASONS[s].label, fx: 'petal', color: SEASON_PETAL[s] })),
    auto: { name: 'Cycle', sub: 'every 3 days' },
    preview: (id) => h.previewSeason(id as SeasonName | null),
    choose: (id) => { h.season(id as SeasonName); h.letChange(false); letChange = false; syncSeason(); h.changed(); },
    setAuto: (on) => { h.letChange(on); letChange = on; syncSeason(); h.changed(); },
    opened: () => weatherCorner.setOpen(false),
  });
  const weatherCorner = createCorner({
    side: 'right', label: 'Weather',
    rows: WEATHER_ORDER.map((k) => ({ id: k, mark: weatherIcon(k), name: WEATHER_LABEL[k], fx: WEATHER_FX[k] })),
    auto: { name: 'Auto', sub: 'comes and goes' },
    preview: (id) => h.previewWeather(id as WeatherKind | null),
    choose: (id) => { h.autoWeather(false); autoWeather = false; h.weather(id as WeatherKind); h.changed(); },
    setAuto: (on) => { h.autoWeather(on); autoWeather = on; syncWeather(); h.changed(); },
    opened: () => seasonCorner.setOpen(false),
  });
  const daySub = () => `Day ${clock.day} · ${clock.label}`;
  const syncSeason = () => seasonCorner.set(season, season, SEASON_KANJI[season], `${SEASONS[season].label}${letChange ? ', cycling' : ''}`, daySub(), letChange);
  const syncWeather = () => weatherCorner.set(weather, weather, () => bozu(weather), WEATHER_LABEL[weather], autoWeather ? 'Auto' : 'Auto off', autoWeather);

  // ---------- the incense clock ----------
  const el = document.createElement('div');
  el.className = 'incense hd sw';
  el.innerHTML = `
    <div class="track" role="slider" tabindex="0" aria-label="Time of day" aria-valuemin="0" aria-valuemax="24">
      <div class="pool x"></div>
      <svg class="smoke x" viewBox="0 0 30 34" aria-hidden="true"><path d="M15 34c-6-6 6-9 0-15s6-9 0-15"/><path d="M15 34c5-5-5-8 1-13s-5-8 0-13"/></svg>
      <div class="stick"></div><div class="ember x"></div><div class="sparks x"><i></i><i></i><i></i></div>
      <div class="marks">${SIGNS.map(([k, hh]) => `<span class="m" data-k="${k}" style="left:${(hh / 24) * 100}%">${k}</span>`).join('')}</div>
    </div>
    <span class="ctl"><button class="play"></button><button class="speed" aria-label="Time speed"></button></span>`;
  document.body.append(el);
  const track = el.querySelector<HTMLElement>('.track')!, marks = [...el.querySelectorAll<HTMLElement>('.m')];
  const play = el.querySelector<HTMLButtonElement>('.play')!, speed = el.querySelector<HTMLButtonElement>('.speed')!;
  play.addEventListener('click', (e) => { clock.playing = !clock.playing; sync(); h.changed(); if (e.detail > 0) play.blur(); });
  speed.addEventListener('click', (e) => { clock.speed = clock.speed === 1 ? 4 : 1; sync(); h.changed(); if (e.detail > 0) speed.blur(); });
  // drag the ember along the stick to change the time
  let dragging = false;
  const hourAt = (e: PointerEvent) => {
    const r = track.getBoundingClientRect(), inset = 6;
    return Math.max(0, Math.min(23.95, (e.clientX - r.left - inset) / (r.width - inset * 2) * 24));
  };
  track.addEventListener('pointerdown', (e) => { dragging = true; track.setPointerCapture(e.pointerId); clock.hour = hourAt(e); sync(); });
  track.addEventListener('pointermove', (e) => { if (dragging) { clock.hour = hourAt(e); sync(); } });
  track.addEventListener('pointerup', () => { if (dragging) { dragging = false; h.changed(); } });
  track.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault(); clock.hour = (clock.hour + (e.key === 'ArrowRight' ? 0.5 : 23.5)) % 24; sync(); h.changed();
  });

  let lastLabel = '', lastDay = -1, lastSign = '';
  const sync = () => {
    play.replaceChildren(sprite(clock.playing ? PAUSE : PLAY));
    play.title = clock.playing ? 'Pause time (P)' : 'Play time (P)';
    play.setAttribute('aria-label', clock.playing ? 'Pause time' : 'Play time');
    speed.textContent = `${clock.speed}×`;
    speed.classList.toggle('on', clock.speed === 4);
    lastLabel = clock.label;
    const hr = clock.hour, n = nightAmount(hr), tw = twilight(hr);
    el.style.setProperty('--f', String(hr / 24));
    el.style.setProperty('--n', n.toFixed(3));
    const smoke = mix(mix(SMOKE_DAY, SMOKE_NIGHT, n), SMOKE_TWILIGHT, tw * (1 - n * 0.5));
    el.style.setProperty('--smoke', `rgba(${smoke.slice(0, 3).map(Math.round).join(',')},${smoke[3].toFixed(2)})`);
    el.classList.toggle('dark', n > 0.5);
    track.setAttribute('aria-valuenow', hr.toFixed(1)); track.setAttribute('aria-valuetext', clock.label);
    // the hour sign within three hours of the ember becomes the sun (by day) or the moon (after dark)
    const day = hr >= 5.5 && hr < 19.5, warm = day && tw > 0.25;
    const idx = SIGNS.findIndex(([, hh]) => Math.abs(hh - hr) <= 3 && !(hh === 0 && hr > 21) && !(hh === 24 && hr < 3));
    const key = `${idx}:${day}:${warm}`;
    if (key !== lastSign) {
      lastSign = key;
      marks.forEach((m, i) => {
        m.classList.remove('sun', 'moon', 'warm');
        if (i === idx) {
          m.replaceChildren(sprite(day ? SUN : MOON));
          m.classList.add(day ? 'sun' : 'moon'); m.classList.toggle('warm', warm);
          m.setAttribute('aria-label', day ? 'Sun' : 'Moon');
          replay(m, 'pop', 400);
        } else if (m.textContent !== m.dataset.k) { m.textContent = m.dataset.k!; m.removeAttribute('aria-label'); }
      });
    }
    seasonCorner.setSub(daySub());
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

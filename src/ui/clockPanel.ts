import type { Clock } from '../world/sky';
import { SEASON_ORDER, SEASONS, type SeasonName } from '../world/seasons';

export interface ClockHandlers {
  season(s: SeasonName): void;
  letChange(on: boolean): void;
  /** Anything the player changed here (saved with the island). */
  changed(): void;
}

const svg = (d: string, size = 16) => `<svg viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  sun: svg('<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>', 20),
  moon: svg('<path d="M15.5 12.5A6.5 6.5 0 0 1 7.5 4.5a6.5 6.5 0 1 0 8 8z"/>', 20),
  play: svg('<path d="M6.5 4.5v11l9-5.5z" fill="currentColor"/>'),
  pause: svg('<path d="M6.5 4.5v11M13.5 4.5v11" stroke-width="2.4"/>'),
  spring: svg('<circle cx="10" cy="10" r="2"/><path d="M10 8a2.6 2.6 0 1 1 2-3.4M12 10a2.6 2.6 0 1 1 3.4 2M10 12a2.6 2.6 0 1 1-2 3.4M8 10a2.6 2.6 0 1 1-3.4-2"/>'),
  summer: svg('<circle cx="10" cy="10" r="3.2"/><path d="M10 3v1.6M10 15.4V17M3 10h1.6M15.4 10H17M5 5l1.1 1.1M13.9 13.9 15 15M5 15l1.1-1.1M13.9 6.1 15 5"/>'),
  autumn: svg('<path d="M4.5 15.5C4 9 8 4.5 15.5 4.5 15.5 12 11 16 4.5 15.5z"/><path d="M4.5 15.5 11 9"/>'),
  winter: svg('<path d="M10 3v14M4 6.5l12 7M4 13.5l12-7M8 4l2 2 2-2M8 16l2-2 2 2"/>'),
};

/** CSS gradient for the scrubber: the sky's colour through the day (night, dawn, day, dusk, night). */
const DAY_TRACK = 'linear-gradient(90deg, #1d2440 0%, #1d2440 18%, #c98f86 26%, #9cc3c9 34%, #a9cdc8 66%, #e0a463 76%, #3b3354 82%, #1d2440 100%)';

/**
 * The sky & season card (top right): the time with a sun or moon, play / pause, 1× / 4× speed, a scrubber
 * coloured like the day, the four seasons, and "let it change" (the season moves on by itself every 3 days).
 */
export function createClockPanel(clock: Clock, h: ClockHandlers) {
  const el = document.createElement('div');
  el.className = 'sky glass';
  el.innerHTML = `
    <div class="row top">
      <span class="orb"></span>
      <span class="time"></span>
      <span class="day"></span>
      <span class="grow"></span>
      <button class="speed" title="Time speed"></button>
      <button class="play"></button>
    </div>
    <input class="scrub" type="range" min="0" max="24" step="0.05" aria-label="Time of day">
    <div class="seasons" role="radiogroup" aria-label="Season"></div>
    <label class="auto" title="Move to the next season every 3 days"><span>Let the seasons change</span><input type="checkbox" role="switch"><i></i></label>`;
  document.body.append(el);
  const $ = <T extends Element>(s: string) => el.querySelector<T>(s)!;
  const play = $<HTMLButtonElement>('.play'), time = $('.time'), day = $('.day'), orb = $('.orb');
  const scrub = $<HTMLInputElement>('.scrub'), speed = $<HTMLButtonElement>('.speed');
  const auto = $<HTMLInputElement>('.auto input'), seasons = $('.seasons');
  scrub.style.setProperty('--track', DAY_TRACK);

  const btns = new Map<SeasonName, HTMLButtonElement>();
  for (const s of SEASON_ORDER) {
    const b = document.createElement('button');
    b.innerHTML = `${ICON[s]}<span>${SEASONS[s].label}</span>`;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => h.season(s));
    btns.set(s, b); seasons.append(b);
  }
  play.addEventListener('click', () => { clock.playing = !clock.playing; sync(); h.changed(); });
  speed.addEventListener('click', () => { clock.speed = clock.speed === 1 ? 4 : 1; sync(); h.changed(); });
  scrub.addEventListener('input', () => { clock.hour = +scrub.value % 24; sync(); });
  scrub.addEventListener('change', () => h.changed());
  auto.addEventListener('change', () => { h.letChange(auto.checked); h.changed(); });

  let lastLabel = '', lastDay = 0, lastSun: boolean | null = null;
  const sync = () => {
    play.innerHTML = clock.playing ? ICON.pause : ICON.play;
    play.title = clock.playing ? 'Pause time (P)' : 'Play time (P)';
    play.setAttribute('aria-label', clock.playing ? 'Pause time' : 'Play time');
    speed.textContent = `${clock.speed}×`;
    speed.classList.toggle('on', clock.speed === 4);
    if (clock.label !== lastLabel) { lastLabel = clock.label; time.textContent = clock.label; }
    const isSun = clock.hour >= 5.5 && clock.hour < 19.5;
    if (isSun !== lastSun) { lastSun = isSun; orb.innerHTML = isSun ? ICON.sun : ICON.moon; orb.classList.toggle('moon', !isSun); }
    if (document.activeElement !== scrub) scrub.value = String(clock.hour);
    if (clock.day !== lastDay) { lastDay = clock.day; day.textContent = `Day ${clock.day}`; }
  };
  sync();

  return {
    /** Call every frame (cheap: only touches the DOM when the minute changes). */
    update() { if (clock.label !== lastLabel) sync(); },
    setSeason(s: SeasonName) { btns.forEach((b, k) => { b.classList.toggle('on', k === s); b.setAttribute('aria-checked', String(k === s)); }); },
    setLetChange(on: boolean) { auto.checked = on; },
    togglePlay() { clock.playing = !clock.playing; sync(); h.changed(); },
    sync,
  };
}

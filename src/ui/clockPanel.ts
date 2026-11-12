import type { Clock } from '../world/sky';
import { SEASON_ORDER, SEASONS, type SeasonName } from '../world/seasons';

export interface ClockHandlers {
  season(s: SeasonName): void;
  letChange(on: boolean): void;
}

/**
 * Time & season bar (top centre): play/pause, the time with a scrubber, 1× / 4× speed, the season,
 * and "let it change" (the season moves on by itself every few days). Milestone 5 restyles it.
 */
export function createClockPanel(clock: Clock, h: ClockHandlers) {
  const el = document.createElement('div');
  el.className = 'clock glass';
  el.innerHTML = `
    <button class="play" title="Play / pause time (P)"></button>
    <span class="time"></span>
    <input class="scrub" type="range" min="0" max="24" step="0.05" aria-label="Time of day">
    <button class="speed" title="Time speed"></button>
    <span class="sep"></span>
    <span class="seasons"></span>
    <label class="auto" title="Move to the next season every 3 days"><input type="checkbox"> Let it change</label>
    <span class="day"></span>`;
  document.body.append(el);
  const play = el.querySelector<HTMLButtonElement>('.play')!, time = el.querySelector('.time')!, day = el.querySelector('.day')!;
  const scrub = el.querySelector<HTMLInputElement>('.scrub')!, speed = el.querySelector<HTMLButtonElement>('.speed')!;
  const auto = el.querySelector<HTMLInputElement>('.auto input')!, seasons = el.querySelector('.seasons')!;

  const btns = new Map<SeasonName, HTMLButtonElement>();
  for (const s of SEASON_ORDER) {
    const b = document.createElement('button');
    b.textContent = SEASONS[s].label;
    b.addEventListener('click', () => h.season(s));
    btns.set(s, b); seasons.append(b);
  }
  play.addEventListener('click', () => { clock.playing = !clock.playing; sync(); });
  speed.addEventListener('click', () => { clock.speed = clock.speed === 1 ? 4 : 1; sync(); });
  scrub.addEventListener('input', () => { clock.hour = +scrub.value % 24; sync(); });
  auto.addEventListener('change', () => h.letChange(auto.checked));

  let lastLabel = '';
  const sync = () => {
    play.textContent = clock.playing ? 'Pause' : 'Play';
    speed.textContent = `${clock.speed}×`;
    if (clock.label !== lastLabel) { lastLabel = clock.label; time.textContent = clock.label; }
    if (document.activeElement !== scrub) scrub.value = String(clock.hour);
    day.textContent = `Day ${clock.day}`;
  };
  sync();

  return {
    /** Call every frame (cheap: only touches the DOM when the minute changes). */
    update() { if (clock.label !== lastLabel) sync(); },
    setSeason(s: SeasonName) { btns.forEach((b, k) => b.classList.toggle('on', k === s)); },
    setLetChange(on: boolean) { auto.checked = on; },
    togglePlay() { clock.playing = !clock.playing; sync(); },
  };
}

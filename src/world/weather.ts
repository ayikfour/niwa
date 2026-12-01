import { TUNE } from '../tune';
import type { SeasonName } from './seasons';

export type WeatherKind = 'clear' | 'rain' | 'snow';
export const WEATHER_ORDER: WeatherKind[] = ['clear', 'rain', 'snow'];
export const WEATHER_LABEL: Record<WeatherKind, string> = { clear: 'Clear', rain: 'Rain', snow: 'Snow' };

/** Which way the wind blows over the ground (x, z): flames lean along it, as the smoke and steam do. */
export const WIND_DIR: readonly [number, number] = [0.94, -0.34];

/** Chance that a spell of weather turns to rain or snow (by season), checked every few in-game hours. */
const WET: Record<SeasonName, number> = { spring: 0.4, summer: 0.25, autumn: 0.45, winter: 0.45 };

/**
 * The weather: clear, rain or snowfall, fading in and out over a few seconds, and the wind that goes with it.
 * With "let the weather change" on, it moves on by itself every few in-game hours (rain in the warm seasons,
 * snow in winter).
 */
export class Weather {
  kind: WeatherKind = 'clear';
  auto = true;
  /** 0..1 how much rain / snow is falling right now (fades toward the chosen kind). */
  rain = 0; snow = 0;
  /** Wind strength: a gentle breeze, gusting, stronger in rain. Drives sway and drift. */
  wind = 0.6;
  private t = 0;
  /** In-game hours until the weather may change by itself. */
  private next = 4;

  set(kind: WeatherKind) { this.kind = kind; this.next = 3 + Math.random() * 4; }

  /** `hours` = in-game hours passed this frame. Returns true when the weather changed by itself. */
  update(dt: number, hours: number, season: SeasonName) {
    this.t += dt;
    let changed = false;
    if (this.auto && hours > 0) {
      this.next -= hours;
      if (this.next <= 0) {
        const wet = this.kind === 'clear' ? Math.random() < WET[season] : Math.random() < 0.35; // spells of rain don't last
        const kind: WeatherKind = wet ? (season === 'winter' ? 'snow' : 'rain') : 'clear';
        changed = kind !== this.kind;
        this.set(kind);
      }
    }
    // fade toward the chosen kind (about 4 s in, a little slower out)
    const ease = (v: number, on: boolean) => Math.max(0, Math.min(1, v + (on ? dt / 4 : -dt / 5)));
    this.rain = ease(this.rain, this.kind === 'rain');
    this.snow = ease(this.snow, this.kind === 'snow');
    const gust = 0.5 + 0.5 * Math.sin(this.t * 0.31) * Math.sin(this.t * 0.17 + 1.3);
    const W = TUNE.wind;
    this.wind = Math.max(0, 0.675 + (gust - 0.5) * 0.45 * W.gusts + this.rain * 0.7 + this.snow * 0.2) * W.strength;
    return changed;
  }

  /** How overcast the sky is (0 clear … 1 full rain). */
  get overcast() { return Math.max(this.rain, this.snow * 0.7); }
}

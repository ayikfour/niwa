import { TUNE } from '../tune';
import type { SeasonName } from './seasons';

export type WeatherKind = 'clear' | 'rain' | 'snow' | 'wind';
export const WEATHER_ORDER: WeatherKind[] = ['clear', 'rain', 'snow', 'wind'];
export const WEATHER_LABEL: Record<WeatherKind, string> = { clear: 'Clear', rain: 'Rain', snow: 'Snow', wind: 'Windy' };

/** Which way the wind blows over the ground (x, z): flames lean along it, as the smoke and steam do. */
export const WIND_DIR: readonly [number, number] = [0.94, -0.34];

/** Chance that a spell of weather turns to rain or snow (by season), checked every few in-game hours. */
const WET: Record<SeasonName, number> = { spring: 0.4, summer: 0.25, autumn: 0.45, winter: 0.45 };
/** Chance that a clear spell turns windy instead (by season): blustery springs and autumns. */
const WINDY: Record<SeasonName, number> = { spring: 0.2, summer: 0.1, autumn: 0.25, winter: 0.15 };

/**
 * How hard a gust is blowing at a point (0..1): broad bands that roll across the island downwind, wavering along
 * their length, so one gust reaches the grass, the trees and the falling leaves in turn. `run` is the weather's
 * gust clock (`Weather.run`, the uWindRun uniform); the shaders compute the same bands (GUST_GLSL).
 */
export function gustAt(x: number, z: number, run: number) {
  const along = x * WIND_DIR[0] + z * WIND_DIR[1], across = -x * WIND_DIR[1] + z * WIND_DIR[0];
  const a = 0.5 + 0.5 * Math.sin(along * 0.21 - run + 1.6 * Math.sin(across * 0.13 + run * 0.07));
  const b = 0.5 + 0.5 * Math.sin(along * 0.083 - run * 0.43 + 2.1);
  return a * a * a * (0.35 + 0.65 * b);
}
/** gustAt in GLSL (needs the uWindDir and uWindRun uniforms). */
export const GUST_GLSL = `
float gustAt(vec2 p) {
  float along = dot(p, uWindDir), across = dot(p, vec2(-uWindDir.y, uWindDir.x));
  float a = 0.5 + 0.5 * sin(along * 0.21 - uWindRun + 1.6 * sin(across * 0.13 + uWindRun * 0.07));
  float b = 0.5 + 0.5 * sin(along * 0.083 - uWindRun * 0.43 + 2.1);
  return a * a * a * (0.35 + 0.65 * b);
}`;

/**
 * The weather: clear, rain, snowfall or a windy day, fading in and out over a few seconds, and the wind that goes
 * with it. With "let the weather change" on, it moves on by itself every few in-game hours (rain in the warm
 * seasons, snow in winter, windy spells most of all in spring and autumn).
 */
export class Weather {
  kind: WeatherKind = 'clear';
  auto = true;
  /** 0..1 how much rain / snow is falling right now (fades toward the chosen kind). */
  rain = 0; snow = 0;
  /** 0..1 how windy the day is (fades toward the chosen kind like rain): trees bend, leaves are torn off. */
  gale = 0;
  /** Wind strength: a gentle breeze, gusting, stronger in rain, far stronger on a windy day. Drives sway and drift. */
  wind = 0.6;
  /** The gust clock: runs faster the harder it blows, so the gust bands (gustAt) roll in quicker without jumping. */
  run = 0;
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
        // spells of rain or wind don't last: they mostly clear again
        const r = Math.random(), wet: WeatherKind = season === 'winter' ? 'snow' : 'rain';
        const kind: WeatherKind = this.kind === 'clear'
          ? r < WET[season] ? wet : r < WET[season] + WINDY[season] ? 'wind' : 'clear'
          : r < 0.35 ? (this.kind === 'wind' ? 'wind' : wet) : 'clear';
        changed = kind !== this.kind;
        this.set(kind);
      }
    }
    // fade toward the chosen kind (about 4 s in, a little slower out)
    const ease = (v: number, on: boolean) => Math.max(0, Math.min(1, v + (on ? dt / 4 : -dt / 5)));
    this.rain = ease(this.rain, this.kind === 'rain');
    this.snow = ease(this.snow, this.kind === 'snow');
    this.gale = ease(this.gale, this.kind === 'wind');
    const gust = 0.5 + 0.5 * Math.sin(this.t * 0.31) * Math.sin(this.t * 0.17 + 1.3);
    const W = TUNE.wind;
    // a windy day blows harder and more unevenly: a quicker flurry rides on the slow rise and fall
    const flurry = Math.sin(this.t * 0.9) * Math.sin(this.t * 0.53 + 0.7);
    this.wind = Math.max(0, 0.675 + (gust - 0.5) * 0.45 * W.gusts * (1 + this.gale) + this.rain * 0.7 + this.snow * 0.2
      + this.gale * (1.5 + 0.35 * flurry * W.gusts)) * W.strength;
    this.run += Math.max(0, dt) * (0.55 + 0.45 * this.wind);
    return changed;
  }

  /** How overcast the sky is (0 clear … 1 full rain). A windy day is bright, with a little racing cloud. */
  get overcast() { return Math.max(this.rain, this.snow * 0.7, this.gale * 0.15); }
}

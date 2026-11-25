import * as THREE from 'three';
import type { Look } from '../render/post';
import { DAY_LIGHTING, MIDDAY_LIGHTING, NIGHT_LIGHTING, type LightingStyle } from '../render/lighting';

/** Real seconds per in-game hour at 1× (one day = 24 real minutes). */
const HOUR_SECONDS = 60;

/** The running 24-hour clock. */
export class Clock {
  hour = 9;
  day = 1;
  playing = true;
  speed: 1 | 4 = 1;
  /** Called when a new day starts. */
  onNewDay?: (day: number) => void;

  update(dt: number) {
    if (!this.playing) return;
    this.hour += dt * this.speed / HOUR_SECONDS;
    while (this.hour >= 24) { this.hour -= 24; this.day++; this.onNewDay?.(this.day); }
  }

  get label() {
    // Decimal slider hours such as 18.2 can otherwise truncate 11.999999 minutes to 11.
    const minute = Math.floor(this.hour * 60 + 1e-7) % (24 * 60);
    const h = Math.floor(minute / 60), m = minute % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

/** Clock anchors preserve the familiar dawn/dusk timing and the approved afternoon and night looks. */
const KEYS: { hour: number; night: number; highlight?: string; shadow?: string }[] = [
  { hour: 0, night: 1 }, { hour: 4.6, night: 1 },
  { hour: 6.2, night: 0.3, highlight: '#ffe0c0', shadow: '#9c95cf' },
  { hour: 8, night: 0 }, { hour: DAY_LIGHTING.referenceHour, night: 0 },
  { hour: 18.2, night: 0.55, highlight: '#ffd08f', shadow: '#9c95c8' },
  { hour: 19.8, night: 1 }, { hour: 24, night: 1 },
];
export interface Sky extends Omit<LightingStyle, 'referenceHour'> { night: number }

/** Reusable frame state. Neither sampling nor the renderer mutates the authored endpoints. */
export function createSky(): Sky {
  return {
    look: { ...DAY_LIGHTING.look }, tint: [...DAY_LIGHTING.tint], night: 0,
    skyColor: [...DAY_LIGHTING.skyColor], groundColor: [...DAY_LIGHTING.groundColor], fogColor: [...DAY_LIGHTING.fogColor],
    groundHaze: DAY_LIGHTING.groundHaze, leaf: DAY_LIGHTING.leaf,
    lampGain: DAY_LIGHTING.lampGain, lampShape: DAY_LIGHTING.lampShape, lampColor: [...DAY_LIGHTING.lampColor],
    bloom: 0,
  };
}
const smooth = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (a: string, b: string, t: number) => '#' + ca.set(a).lerp(cb.set(b), t).getHexString();
const LOOK_KEYS = Object.keys(DAY_LIGHTING.look) as (keyof Look)[];
const MIDDAY_KEYS = Object.keys(MIDDAY_LIGHTING.look) as (keyof typeof MIDDAY_LIGHTING.look)[];
const NUMBERS = ['groundHaze', 'leaf', 'lampGain', 'lampShape', 'bloom'] as const;
const COLOURS = ['tint', 'skyColor', 'groundColor', 'fogColor', 'lampColor'] as const;
const progress = (h: number) => THREE.MathUtils.clamp((h - 6) / 12, 0, 1);
const DAY_PROGRESS = progress(DAY_LIGHTING.referenceHour);
const MOON_PROGRESS = progress((NIGHT_LIGHTING.referenceHour + 12) % 24);

/** Sample a continuous day/night cycle, then apply weather. All effects follow the same clock blend. */
export function skyAt(base: Look, hour: number, out: Sky, overcast = 0): Sky {
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 9;
  let i = 0;
  while (i < KEYS.length - 2 && h >= KEYS[i + 1].hour) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = smooth((h - a.hour) / (b.hour - a.hour));
  const night = out.night = lerp(a.night, b.night, t);
  const look = out.look, moon = NIGHT_LIGHTING.look;
  for (const key of LOOK_KEYS) {
    const dayValue = base[key], nightValue = moon[key];
    // Flags such as shadows and palette lock stay under the developer panel's control at every hour.
    (look as unknown as Record<string, unknown>)[key] = typeof dayValue === 'number' && typeof nightValue === 'number'
      ? lerp(dayValue, nightValue, night)
      : typeof dayValue === 'string' && typeof nightValue === 'string' ? mixHex(dayValue, nightValue, night) : dayValue;
  }
  const twilight = (key: 'highlightColor' | 'shadowColor', anchor: 'highlight' | 'shadow') =>
    mixHex(a[anchor] ?? mixHex(base[key], moon[key], a.night), b[anchor] ?? mixHex(base[key], moon[key], b.night), t);
  look.highlightColor = twilight('highlightColor', 'highlight');
  look.shadowColor = twilight('shadowColor', 'shadow');

  // Match both approved light directions at their reference hours; noon has shorter shadows.
  // Blend the moving sun and moon through twilight rather than switching at a hard time boundary.
  const sunK = progress(h), moonK = progress((h + 12) % 24);
  const sunElevation = Math.max(17, base.sunElevation * Math.sin(Math.PI * sunK) / Math.sin(Math.PI * DAY_PROGRESS));
  const moonElevation = Math.max(17, moon.sunElevation * Math.sin(Math.PI * moonK) / Math.sin(Math.PI * MOON_PROGRESS));
  look.sunElevation = Math.min(89, lerp(sunElevation, moonElevation, night));
  const sunAzimuth = base.sunAzimuth + (sunK - DAY_PROGRESS) * 100;
  const moonAzimuth = moon.sunAzimuth + (moonK - MOON_PROGRESS) * 100;
  const turn = ((moonAzimuth - sunAzimuth + 540) % 360) - 180;
  look.sunAzimuth = ((sunAzimuth + turn * night) % 360 + 360) % 360;

  for (const key of NUMBERS) out[key] = lerp(DAY_LIGHTING[key], NIGHT_LIGHTING[key], night);
  for (const key of COLOURS) for (let c = 0; c < 3; c++) out[key][c] = lerp(DAY_LIGHTING[key][c], NIGHT_LIGHTING[key][c], night);

  // Neutral high sun from 11:00–13:00, easing in after dawn and out by the approved 16:36 frame.
  // Keep the light bands, shadow contrast, and seasonal/material colours intact.
  const midday = smooth(THREE.MathUtils.clamp((h - 8) / 3, 0, 1))
    * (1 - smooth(THREE.MathUtils.clamp((h - 13) / (DAY_LIGHTING.referenceHour - 13), 0, 1)));
  for (const key of MIDDAY_KEYS) {
    const value = look[key], target = MIDDAY_LIGHTING.look[key];
    (look as unknown as Record<string, unknown>)[key] = typeof value === 'number' && typeof target === 'number'
      ? lerp(value, target, midday)
      : typeof value === 'string' && typeof target === 'string' ? mixHex(value, target, midday) : value;
  }
  for (let c = 0; c < 3; c++) out.tint[c] = lerp(out.tint[c], MIDDAY_LIGHTING.tint[c], midday);

  const oc = THREE.MathUtils.clamp(overcast, 0, 1);
  look.sunIntensity *= 1 - 0.55 * oc; look.ambient += 0.22 * oc;
  look.shafts *= 1 - oc; look.clouds *= 1 - oc;
  look.highlightBoost = 1 + (look.highlightBoost - 1) * (1 - oc);
  look.saturation *= 1 - 0.14 * oc;
  out.tint[0] *= 1 - 0.16 * oc; out.tint[1] *= 1 - 0.12 * oc; out.tint[2] *= 1 - 0.05 * oc;
  out.leaf *= 1 - oc;
  return out;
}

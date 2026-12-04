import * as THREE from 'three';
import { freshLook, type Look, type LightPeriod, type PeriodLook, type CelestialLight } from '../render/look';

/** Real seconds per in-game hour at 1× (one day = 24 real minutes). */
export const HOUR_SECONDS = 60;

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
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

/** Day uses Sun & shadows; the other periods are editable profiles. */
const KEYS: { h: number; period: LightPeriod | null; night: number }[] = [
  { h: 0, period: 'night', night: 1 }, { h: 4.6, period: 'night', night: 1 },
  { h: 6.2, period: 'dawn', night: 0.3 }, { h: 8, period: null, night: 0 },
  { h: 16.4, period: null, night: 0 }, { h: 18.2, period: 'dusk', night: 0.55 },
  { h: 19.8, period: 'night', night: 1 }, { h: 24, period: 'night', night: 1 },
];
export const PERIOD_HOURS = { dawn: 6.2, day: 12, dusk: 18.2, night: 0 } as const;

const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (a: string, b: string, t: number) => '#' + ca.set(a).lerp(cb.set(b), t).getHexString();
const smooth = (t: number) => t * t * (3 - 2 * t);

export interface Sky { look: Look; moon: CelestialLight; tint: THREE.Vector3; night: number }
export function createSky(): Sky {
  return { look: freshLook(), moon: { intensity: 0, color: '#ffffff', azimuth: 120, elevation: 0 }, tint: new THREE.Vector3(1, 1, 1), night: 0 };
}

/**
 * The look at a time of day: the tuned look is the daytime light; dawn, dusk and night blend in
 * around it. Sunlight fades out through dusk; a separately tuned moon fades in, following
 * its own direction and elevation. The two never teleport one shared light across the sky.
 */
export function skyAt(base: Look, hour: number, out: Sky): Sky {
  const look = out.look;
  Object.assign(look, base);
  out.moon.intensity = 0;
  if (base.lightingMode === 'manual') {
    out.tint.set(1, 1, 1); out.night = base.manualNight;
    return out;
  }
  hour = ((hour % 24) + 24) % 24;
  let i = 0;
  while (i < KEYS.length - 2 && hour >= KEYS[i + 1].h) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = smooth(Math.min(1, Math.max(0, (hour - a.h) / (b.h - a.h))));
  const pa = a.period ? base.timeOfDay[a.period] : null, pb = b.period ? base.timeOfDay[b.period] : null;
  const num = (key: keyof Look, pk: keyof PeriodLook = key as keyof PeriodLook) => {
    const av = (pa?.[pk] ?? base[key]) as number, bv = (pb?.[pk] ?? base[key]) as number;
    return av + (bv - av) * t;
  };
  const col = (key: keyof Look, pk: keyof PeriodLook = key as keyof PeriodLook) =>
    mixHex((pa?.[pk] ?? base[key]) as string, (pb?.[pk] ?? base[key]) as string, t);
  // Night's intensity belongs to the moon, not to the sun. The existing keyframe blend
  // gives a continuous handoff through dusk/dawn while allowing both lights to coexist.
  const sunA = a.period === 'night' ? 0 : pa?.lightIntensity ?? base.sunIntensity;
  const sunB = b.period === 'night' ? 0 : pb?.lightIntensity ?? base.sunIntensity;
  look.sunIntensity = sunA + (sunB - sunA) * t;
  const sunColorA = a.period === 'night' ? base.timeOfDay.dawn.lightColor : pa?.lightColor ?? base.sunColor;
  const sunColorB = b.period === 'night' ? base.timeOfDay.dusk.lightColor : pb?.lightColor ?? base.sunColor;
  look.sunColor = mixHex(sunColorA, sunColorB, t);
  look.ambient = num('ambient'); look.skyColor = col('skyColor'); look.groundColor = col('groundColor');
  look.shafts = num('shafts'); look.highlightBoost = num('highlightBoost');
  look.shadowColor = col('shadowColor'); look.highlightColor = col('highlightColor');
  look.background = col('background'); look.hazeColor = col('hazeColor');

  // Keep the incumbent daytime arc, including its readable low-sun angle during twilight.
  const k = (Math.min(18, Math.max(6, hour)) - 6) / 12;
  look.sunElevation = Math.max(17, base.sunElevation * Math.sin(Math.PI * k));
  look.sunAzimuth = base.sunAzimuth + (k - 0.5) * 100;

  const nightA = a.period === 'night' ? 1 : 0, nightB = b.period === 'night' ? 1 : 0;
  const moonShare = nightA + (nightB - nightA) * t;
  const moonHour = hour < 12 ? hour + 24 : hour;
  const mk = THREE.MathUtils.clamp((moonHour - 18) / 12, 0, 1), moon = base.timeOfDay.night;
  out.moon.azimuth = moon.moonAzimuth + (mk - 0.5) * 80;
  out.moon.elevation = moon.moonElevation * Math.sin(Math.PI * mk);
  out.moon.color = moon.lightColor;
  const horizon = THREE.MathUtils.smoothstep(out.moon.elevation, 0, 5);
  out.moon.intensity = moon.lightIntensity * moonShare * horizon;

  const tintA = pa ? srgbTint(pa.sceneTint, pa.tintBrightness) : [1, 1, 1];
  const tintB = pb ? srgbTint(pb.sceneTint, pb.tintBrightness) : [1, 1, 1];
  out.tint.set(tintA[0] + (tintB[0] - tintA[0]) * t, tintA[1] + (tintB[1] - tintA[1]) * t, tintA[2] + (tintB[2] - tintA[2]) * t);
  out.night = a.night + (b.night - a.night) * t;
  return out;
}

function srgbTint(hex: string, brightness: number) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) / 255 * brightness, ((n >> 8) & 255) / 255 * brightness, (n & 255) / 255 * brightness];
}

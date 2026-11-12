import * as THREE from 'three';
import type { Look } from '../render/post';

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
    const h = Math.floor(this.hour), m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
}

/** One moment of the day's light. `null` fields use the tuned (daytime) look. */
interface Key {
  h: number;
  /** Multiplies every lit surface (how dark and blue the night is). */
  tint: [number, number, number];
  shadowColor: string | null; highlightColor: string | null; highlightBoost: number | null;
  sunIntensity: number | null; ambient: number | null; shafts: number | null; background: string | null;
  /** 0 = full day, 1 = full night: windows, lamps and fireflies follow it. */
  night: number;
}
const DAY: Omit<Key, 'h'> = { tint: [1, 1, 1], shadowColor: null, highlightColor: null, highlightBoost: null, sunIntensity: null, ambient: null, shafts: null, background: null, night: 0 };
const NIGHT: Omit<Key, 'h'> = { tint: [0.34, 0.4, 0.66], shadowColor: '#6d7bb5', highlightColor: '#c9d6ff', highlightBoost: 1.1, sunIntensity: 0.9, ambient: 0.35, shafts: 0, background: '#06080e', night: 1 };
const DAWN: Omit<Key, 'h'> = { tint: [0.96, 0.88, 0.9], shadowColor: '#9c95cf', highlightColor: '#ffe0c0', highlightBoost: 1.2, sunIntensity: 1.0, ambient: 0.42, shafts: 0.45, background: '#1a1a24', night: 0.3 };
const DUSK: Omit<Key, 'h'> = { tint: [1.03, 0.9, 0.76], shadowColor: '#9c95c8', highlightColor: '#ffd08f', highlightBoost: 1.32, sunIntensity: 1.45, ambient: 0.34, shafts: 0.5, background: '#1e1716', night: 0.55 };
const KEYS: Key[] = [
  { h: 0, ...NIGHT }, { h: 4.6, ...NIGHT }, { h: 6.2, ...DAWN }, { h: 8, ...DAY },
  { h: 16.4, ...DAY }, { h: 18.2, ...DUSK }, { h: 19.8, ...NIGHT }, { h: 24, ...NIGHT },
];

const ca = new THREE.Color(), cb = new THREE.Color();
const mixHex = (a: string, b: string, t: number) => '#' + ca.set(a).lerp(cb.set(b), t).getHexString();
const smooth = (t: number) => t * t * (3 - 2 * t);

export interface Sky { look: Look; tint: THREE.Vector3; night: number }

/**
 * The look at a time of day: the tuned look is the daytime light; dawn, dusk and night blend in
 * around it. The sun rises in the east-ish, peaks at the tuned elevation at noon and sets; at night
 * a dimmer, bluer moon takes the same path twelve hours later.
 */
export function skyAt(base: Look, hour: number, out: Sky): Sky {
  let i = 0;
  while (i < KEYS.length - 2 && hour >= KEYS[i + 1].h) i++;
  const a = KEYS[i], b = KEYS[i + 1], t = smooth(Math.min(1, Math.max(0, (hour - a.h) / (b.h - a.h))));
  const num = (k: 'sunIntensity' | 'ambient' | 'shafts' | 'highlightBoost') => (a[k] ?? base[k]) + ((b[k] ?? base[k]) - (a[k] ?? base[k])) * t;
  const col = (k: 'shadowColor' | 'highlightColor' | 'background') => mixHex(a[k] ?? base[k], b[k] ?? base[k], t);

  const look = out.look;
  Object.assign(look, base);
  look.sunIntensity = num('sunIntensity'); look.ambient = num('ambient'); look.shafts = num('shafts'); look.highlightBoost = num('highlightBoost');
  look.shadowColor = col('shadowColor'); look.highlightColor = col('highlightColor'); look.background = col('background');

  // the sun by day, the moon by night (same arc, half a day later)
  const isSun = hour >= 5.3 && hour < 19.3, h = isSun ? hour : (hour + 12) % 24;
  const k = (Math.min(18, Math.max(6, h)) - 6) / 12, peak = isSun ? base.sunElevation : Math.min(50, base.sunElevation);
  // kept fairly high and swinging only ±50° around the tuned azimuth, so the faces the camera sees
  // stay lit at dawn and dusk instead of dropping into shadow
  look.sunElevation = Math.max(17, peak * Math.sin(Math.PI * k));
  look.sunAzimuth = base.sunAzimuth + (k - 0.5) * 100;

  out.tint.set(a.tint[0] + (b.tint[0] - a.tint[0]) * t, a.tint[1] + (b.tint[1] - a.tint[1]) * t, a.tint[2] + (b.tint[2] - a.tint[2]) * t);
  out.night = a.night + (b.night - a.night) * t;
  return out;
}

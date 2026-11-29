import { TUNE } from '../tune';

/**
 * The settle every edit effect moves by: an under-damped spring, normalised so it starts at 0 and is within 2% of
 * rest at the end of the effect. Damping comes from TUNE.fx (0.75 overshoots by about 2.8%, 0.52 by about 15%).
 */
const F = TUNE.fx;
const zeta = () => Math.min(0.99, Math.max(0.3, F.damping));
/** Step response 0 → 1 over a normalised time u (0..1), settling at 1. */
export function settle(u: number) {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const z = zeta(), zd = Math.sqrt(1 - z * z), w = 4 / z, e = Math.exp(-z * w * u);
  return 1 - e * (Math.cos(w * zd * u) + (z / zd) * Math.sin(w * zd * u));
}
/** Impulse response, peaking at 1: a single soft squash that eases back with a faint rebound. */
export function pulse(u: number) {
  if (u <= 0 || u >= 1) return 0;
  const z = zeta(), zd = Math.sqrt(1 - z * z), w = 4 / z, peak = Math.atan(zd / z) / (w * zd);
  const f = (t: number) => Math.exp(-z * w * t) * Math.sin(w * zd * t);
  return f(u) / f(peak);
}

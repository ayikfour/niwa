import { DIRS, type World } from './world';

export type PathClearance = (x: number, z: number, radius: number) => boolean;
export interface ArchFootprint { x: number; z: number; direction: number; length: number; width: number }
export interface SpanArch extends ArchFootprint {
  top: number; grade: number; opening: number; ring: number; steps: number;
}

/** The same polygonal curve is used by fitting, validation, and both material meshes. */
export function archDrop(t: number, steps: number) {
  const q = Math.max(0, Math.min(1, t)) * steps, a = Math.min(steps - 1, Math.floor(q)), f = q - a;
  const at = (i: number) => Math.sqrt(Math.max(0, 1 - (2 * i / steps - 1) ** 2));
  return 1 - (at(a) * (1 - f) + at(a + 1) * f);
}
export const archUpper = (a: SpanArch, u: number) => a.top + a.grade * u - a.opening * archDrop(u / a.length + 0.5, a.steps);
export const archSoffit = (a: SpanArch, u: number) => archUpper(a, u) - a.ring;

/** The actual lower ribbon triggers an underpass, including curves reaching from a nearby tile. */
export function spanHasRoad(W: World, span: ArchFootprint, pathAt: PathClearance) {
  const [ax, az] = DIRS[span.direction], nu = Math.ceil(span.length / 0.15), nv = Math.ceil(span.width / 0.15);
  for (let i = 1; i < nu; i++) for (let j = 0; j <= nv; j++) {
    const u = (i / nu - 0.5) * span.length, v = (j / nv - 0.5) * span.width;
    const x = span.x + ax * u + az * v, z = span.z + az * u + ax * v, [tx, tz] = W.tileAt(x, z);
    if (W.hasLand(tx, tz) && W.bridge[W.idx(tx, tz)] && pathAt(x, z, 0.04)) return true;
  }
  return false;
}

/** Fit one complete arch, retaining a readable rise while protecting the entire road ribbon.
 * Arch ends may bury into their banks. Ground outside the road does not flatten the whole arch.
 */
export function fitSpanArch(W: World, frame: Omit<SpanArch, 'opening' | 'steps'> & {roof?: [number,number][]}, pathAt: PathClearance) {
  const steps = Math.min(96, Math.max(24, Math.ceil(frame.length * 8)));
  const desired = Math.min(2.8, frame.length * 0.28);
  let minimum = Math.min(0.3, frame.length * 0.12);
  for (const [u,y] of frame.roof ?? []) {
    const drop = 1-Math.sqrt(Math.max(0,1-(2*u/frame.length)**2));
    if(drop>1e-6)minimum=Math.max(minimum,(frame.top+frame.grade*u-y)/drop);
  }
  let opening = desired;
  const [ax, az] = DIRS[frame.direction], nu = Math.ceil(frame.length / 0.08), nv = Math.ceil(frame.width / 0.1);
  // Include the masonry validator's stations too: a finer but differently aligned
  // grid can miss the raised ground at the edge of a bank-side road.
  const checks = Math.ceil(frame.length / 0.1);
  const stations = new Set([...Array.from({length:nu+1},(_,i)=>i/nu),...Array.from({length:checks+1},(_,i)=>i/checks)]);
  for (const t of stations) for (let j = 0; j <= nv; j++) {
    const u = (t - 0.5) * frame.length, v = (j / nv - 0.5) * frame.width;
    const x = frame.x + ax * u + az * v, z = frame.z + az * u + ax * v, [tx, tz] = W.tileAt(x, z);
    if (!W.hasLand(tx, tz) || !W.bridge[W.idx(tx, tz)] || !pathAt(x, z, 0)) continue;
    const room = frame.top + frame.grade * u - frame.ring - W.visibleSurface(tx, tz, x, z) - 0.49;
    const drop = archDrop(t, steps);
    if (room < 0) return null;
    if (drop > 1e-6) opening = Math.min(opening, room / drop);
  }
  return opening < minimum ? null : { ...frame, opening, steps };
}

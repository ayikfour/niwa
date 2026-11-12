import { HALF } from '../world/world';

/** A tile entered by a stroke, with the axis of the step onto it (1 = along x, 2 = along z). */
export interface Step { x: number; z: number; axis: 1 | 2 }

/** Feel of locked strokes (paths, fences); tunable from the panel. */
export const STROKE = {
  /** Straight steps in a row before the stroke locks onto that line. */
  lockAfter: 3,
  /** Sideways distance (tiles) the cursor must leave a locked line by before the stroke turns. */
  turn: 1.25,
};
/** With Shift: distance (tiles) moved before the forced-straight direction is decided. */
const DECIDE = 0.9;

/**
 * Turns a drag into a 4-connected run of tiles that follows the cursor's actual trail.
 * - The trail is sampled finely, so fast drags don't skip tiles and nothing jumps ahead.
 * - Cutting a corner picks the in-between tile by which edge the cursor crossed.
 * - With `lock`, the stroke starts free and earns a lock: after STROKE.lockAfter straight steps it
 *   holds that row/column, ignoring wobble, until the cursor goes clearly off the line — then it
 *   turns with a clean L and is free again. `straight` (Shift) locks at once and never turns.
 */
export class GridStroke {
  private cur: [number, number] | null = null;
  private last = { u: 0, v: 0 };
  private axis: 'x' | 'z' | null = null;
  private line = 0;
  /** Current run of consecutive steps along one axis. */
  private runAxis = 0; private run = 0;

  constructor(private lock: boolean) {}

  get tile() { return this.cur; }

  /** Feed a cursor point (world units). Returns the tiles entered, in order. */
  feed(wx: number, wz: number, straight = false): Step[] {
    let u = wx + HALF, v = wz + HALF;
    const out: Step[] = [];
    if (!this.cur) {
      this.cur = [Math.floor(u), Math.floor(v)];
      this.last = { u, v };
      out.push({ x: this.cur[0], z: this.cur[1], axis: 1 });
      return out;
    }
    if (this.lock) {
      const p = this.project(u, v, straight, out);
      if (!p) return out;
      [u, v] = p;
    }
    this.walk(u, v, out);
    if (this.lock && !this.axis && this.run >= STROKE.lockAfter) {
      this.axis = this.runAxis === 1 ? 'x' : 'z';
      this.line = this.axis === 'x' ? this.cur![1] : this.cur![0];
    }
    return out;
  }

  /** Snap the cursor onto the locked row/column (if any); turn and unlock when it goes clearly off. */
  private project(u: number, v: number, straight: boolean, out: Step[]): [number, number] | null {
    if (!this.axis) {
      if (!straight) return [u, v]; // free until a straight run earns the lock
      const [cx, cz] = this.cur!, du = u - (cx + 0.5), dv = v - (cz + 0.5);
      if (Math.max(Math.abs(du), Math.abs(dv)) < DECIDE) return null;
      this.axis = Math.abs(du) >= Math.abs(dv) ? 'x' : 'z';
      this.line = this.axis === 'x' ? cz : cx;
    }
    const tol = straight ? Infinity : STROKE.turn;
    if (this.axis === 'x') {
      if (Math.abs(v - (this.line + 0.5)) <= tol) return [u, this.line + 0.5];
      this.walk(Math.floor(u) + 0.5, this.line + 0.5, out); // finish the run to the turning column
    } else {
      if (Math.abs(u - (this.line + 0.5)) <= tol) return [this.line + 0.5, v];
      this.walk(this.line + 0.5, Math.floor(v) + 0.5, out);
    }
    this.axis = null; this.run = 0;
    return [u, v];
  }

  /** Walk the trail from the last point to (u, v) in small samples, emitting each tile entered. */
  private walk(u: number, v: number, out: Step[]) {
    const { u: u0, v: v0 } = this.last, n = Math.max(1, Math.ceil(Math.hypot(u - u0, v - v0) / 0.2));
    for (let i = 1; i <= n; i++) {
      const su = u0 + (u - u0) * i / n, sv = v0 + (v - v0) * i / n, tx = Math.floor(su), tz = Math.floor(sv);
      for (let g = 0; g < 8; g++) {
        const [cx, cz] = this.cur!;
        const dx = tx - cx, dz = tz - cz;
        if (!dx && !dz) break;
        // step along the axis the sample has pushed furthest past the current tile
        const alongX = dx !== 0 && (dz === 0 || Math.abs(su - (cx + 0.5)) >= Math.abs(sv - (cz + 0.5)));
        this.cur = alongX ? [cx + Math.sign(dx), cz] : [cx, cz + Math.sign(dz)];
        const axis = alongX ? 1 : 2;
        this.run = axis === this.runAxis ? this.run + 1 : 1; this.runAxis = axis;
        out.push({ x: this.cur[0], z: this.cur[1], axis });
      }
    }
    this.last = { u, v };
  }
}

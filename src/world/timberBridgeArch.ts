import * as THREE from 'three';
import { archUpper, archSoffit, fitSpanArch, type ArchFootprint, type PathClearance, type SpanArch } from './bridgeArch';
import { DIRS, type World } from './world';

type Point = { x: number; y: number; z: number };
type Segment = [Point, Point];
export interface TimberArchSeat { x: number; z: number; direction: number; length: number; width: number; base: number; top: number; wet: boolean }
export interface TimberArch extends SpanArch { ribs: number[]; struts: Segment[]; ties: Segment[]; seats: TimberArchSeat[] }

/** Paired/parallel timber ribs carry a whole straight span, with no posts on the lower road. */
export function timberBridgeArch(W: World, frame: ArchFootprint, ribs: number[], deckBottom: (u: number) => number, pathAt: PathClearance): { arch?: TimberArch; problem?: string } {
  const half = frame.length / 2, grade = (deckBottom(half) - deckBottom(-half)) / frame.length;
  let top = Infinity;
  for (let i = 0; i <= Math.ceil(frame.length * 4); i++) {
    const u = (i / Math.ceil(frame.length * 4) - 0.5) * frame.length;
    top = Math.min(top, deckBottom(u) - grade * u - 0.07);
  }
  const arch = fitSpanArch(W, { ...frame, top, grade, ring: Math.min(0.22, 0.16 + frame.length * 0.004) }, pathAt);
  if (!arch) return { problem: 'the road needs more headroom beneath the timber arch; raise the banks or move the crossing' };
  const [ax, az] = DIRS[frame.direction];
  const point = (u: number, v: number, y: number): Point => ({ x: frame.x + ax * u + az * v, y, z: frame.z + az * u + ax * v });
  const seats: TimberArchSeat[] = [], struts: Segment[] = [], ties: Segment[] = [];
  for (const end of [-1, 1]) {
    const u = end * half, p = point(u + end * 0.2, 0, 0), length = 0.4, width = frame.width + 0.16;
    const seatTop = archUpper(arch, u) + 0.07;
    let base = archSoffit(arch, u) - 0.1, wet = false;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= Math.ceil(width / 0.1); j++) {
      const q = point(u + end * 0.2 + (i / 4 - 0.5) * length, (j / Math.ceil(width / 0.1) - 0.5) * width, 0);
      const [tx, tz] = W.tileAt(q.x, q.z);
      if (!W.hasLand(tx, tz) || !W.onDrawnLand(q.x, q.z)) return { problem: 'the timber arch needs solid ground beneath both end seats' };
      const surface = W.waterAt(q.x, q.z), inWater = Number.isFinite(surface) && W.wetAt(q.x, q.z) > 0.3;
      const ground = inWater ? W.heightAt(q.x, q.z) : W.groundAt(q.x, q.z);
      if (W.pinned[W.idx(tx, tz)] || W.hasFence(tx, tz) || (seatTop > ground + 0.02 && pathAt(q.x, q.z, 0.06)))
        return { problem: 'a timber arch end seat would block a path, fence or building' };
      base = Math.min(base, ground - 0.08); wet ||= inWater;
    }
    seats.push({ x: p.x, z: p.z, direction: frame.direction, length, width, base, top: seatTop, wet });
  }
  const count = Math.max(2, Math.ceil(frame.length / 0.5));
  for (let i = 1; i < count; i++) {
    const u = (i / count - 0.5) * frame.length, y = archUpper(arch, u);
    for (const rib of ribs) if (deckBottom(u) - y > 0.025) struts.push([point(u, rib, y), point(u, rib, deckBottom(u))]);
    ties.push([point(u, ribs[0], y + 0.025), point(u, ribs.at(-1)!, y + 0.025)]);
  }
  return { arch: { ...arch, ribs, struts, ties, seats } };
}

/** Two laminated bands distinguish the timber arch from solid masonry spandrels. */
export function timberArchGeometry(arch: TimberArch, rib: number, layer: number) {
  const shape = new THREE.Shape(), depth = arch.ring / 2 - 0.004, offset = layer * (arch.ring / 2 + 0.004);
  for (let i = 0; i <= arch.steps; i++) {
    const u = (i / arch.steps - 0.5) * arch.length, y = archUpper(arch, u) - offset;
    if (!i) shape.moveTo(u, y); else shape.lineTo(u, y);
  }
  for (let i = arch.steps; i >= 0; i--) {
    const u = (i / arch.steps - 0.5) * arch.length;
    shape.lineTo(u, archUpper(arch, u) - offset - depth);
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false, steps: 1 });
  geometry.translate(0, 0, (arch.direction === 0 ? rib : -rib) - 0.06);
  if (arch.direction !== 0) geometry.rotateY(-Math.PI / 2);
  geometry.translate(arch.x, 0, arch.z);
  return geometry;
}

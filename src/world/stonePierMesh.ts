import * as THREE from 'three';
import { DIRS } from './world';
import type { StonePier } from './stoneBridge';

/** Water contacts can describe a masonry perimeter; timber keeps its existing point wake. */
export interface WaterContact { x: number; z: number; outline?: { x: number; z: number }[] }

/** Battered masonry, with cutwaters across the deck. All rings fit inside the validated footing. */
export function stonePierOutline(p: StonePier, y: number) {
  const [ax, az] = DIRS[p.direction];
  const t = THREE.MathUtils.clamp((y - p.base) / (p.top - p.base), 0, 1);
  const batter = Math.min(p.footing, 0.12) * (1 - t);
  const l = (p.length + batter) / 2, w = (p.width + batter) / 2;
  const shoulder = p.wet && p.water !== undefined ? THREE.MathUtils.lerp(0.65, 0.96,
    THREE.MathUtils.clamp((y - p.water - 0.08) / 0.25, 0, 1)) : 0.96;
  return [[-l, -w * shoulder], [0, -w], [l, -w * shoulder], [l, w * shoulder], [0, w], [-l, w * shoulder]]
    .map(([u, v]) => ({ x: p.x + ax * u + az * v, z: p.z + az * u + ax * v }));
}

/** Closed, flat-shaded masonry section; the same rings define the actual water contact. */
export function stonePierGeometry(p: StonePier, base = p.base, top = p.top) {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  const ring = (y: number) => stonePierOutline(p, y).map(q => new THREE.Vector3(q.x, y, q.z));
  const levels = [base, ...(p.water === undefined ? [] : [p.water + 0.08, p.water + 0.33]).filter(y => y > base && y < top), top];
  const face = (points: THREE.Vector3[], tex: number[][]) => {
    const start = positions.length / 3;
    points.forEach((q, i) => { positions.push(q.x, q.y, q.z); uv.push(...tex[i]); });
    for (let i = 1; i < points.length - 1; i++) {
      if (DIRS[p.direction][0]) indices.push(start, start + i, start + i + 1);
      else indices.push(start, start + i + 1, start + i);
    }
  };
  for (let k = 1; k < levels.length; k++) {
    const lower = ring(levels[k - 1]), upper = ring(levels[k]); let around = 0;
    for (let i = 0; i < lower.length; i++) {
      const j = (i + 1) % lower.length, length = lower[i].distanceTo(lower[j]);
      face([lower[i], upper[i], upper[j], lower[j]], [[around / 2, levels[k - 1] / 2], [around / 2, levels[k] / 2],
        [(around + length) / 2, levels[k] / 2], [(around + length) / 2, levels[k - 1] / 2]]);
      around += length;
    }
  }
  for (const [y, reverse] of [[base, false], [top, true]] as const) {
    const points = ring(y); if (reverse) points.reverse();
    face(points, points.map(q => [q.x / 2, q.z / 2]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(indices); g.computeVertexNormals();
  return g;
}

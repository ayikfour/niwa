import * as THREE from 'three';
import { STONE_THICKNESS } from './bridges';
import { slabRing, type StoneSlab } from './stoneBridge';
import { DIRS } from './world';

/** Closed bevelled slab with a single planar walking surface and world-sized stone UVs. */
export function stoneSlabGeometry(slab: StoneSlab) {
  const [dx, dz] = DIRS[slab.direction], outer = slabRing(slab), inner = slabRing(slab, Math.min(0.018, slab.length * 0.15));
  const positions: number[] = [], uv: number[] = [];
  const point = ([u, v]: number[], down: number) => [slab.x + dx * u + dz * v, slab.top + u * slab.rise / slab.length - down, slab.z + dz * u + dx * v];
  const triangle = (a: number[], b: number[], c: number[]) => {
    // Local (u,v) changes handedness with the span axis. Keep all faces wound outwards.
    for (const p of dx ? [a, c, b] : [a, b, c]) { positions.push(...p); uv.push(p[0] * 2 + p[1], p[2] * 2 + p[1]); }
  };
  for (let i = 0; i < outer.length; i++) {
    const j = (i + 1) % outer.length;
    const a = point(inner[i], 0), b = point(inner[j], 0), c = point(outer[i], 0.028), d = point(outer[j], 0.028);
    const e = point(outer[i], STONE_THICKNESS), f = point(outer[j], STONE_THICKNESS);
    triangle(point([0, 0], 0), a, b);
    triangle(a, c, d); triangle(a, d, b);
    triangle(c, e, f); triangle(c, f, d);
    triangle(point([0, 0], STONE_THICKNESS), f, e);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { hash3 } from '../render/shared';

/**
 * Angular stones, as in a stylised boulder sheet: a rough box with some of its corners and edges cut off at
 * random, so it has a handful of flat planes at different angles. Each plane takes its own shade (a pale top, a
 * darker underside, sides a little lighter or darker than each other, darker toward the foot), so under the toon
 * light the stone reads as a solid with distinct planes even in shade, and neighbouring stones read apart. Moss
 * may lie on its top and run a little way down its upper sides.
 *
 * Shared by the stones half buried along a rock's edge, the rubble off it and the blocks of a rock face.
 */
export interface StoneSpec {
  /** Where its foot's centre stands (before burying), and its half width (along), full height and half depth (across). */
  x: number; y: number; z: number; w: number; h: number; d: number;
  /** Turn about the vertical (radians), and lean (radians) toward its local +z (its front). */
  turn: number; lean?: number;
  /** A hash seed (0..1 or any number). */
  seed: number;
  /** Its stone colour. */
  tone: THREE.Color;
  /** How much of its height is sunk below y (0..1). */
  bury?: number;
  /** How much of it is cut away at the corners (0..1, default 0.5): more makes a rounder, more broken stone. */
  cut?: number;
  /** How narrow its top is (0..1 of the foot, default 0.85). */
  taper?: number;
  /** Moss on its top (0..1: the share of its top planes, and how far down it runs). */
  moss?: number;
  /** The moss colour. */
  mossTone?: THREE.Color;
  /** A cut across its top front edge (0..1 of its height): a sloped plane facing out and up. */
  brow?: number;
}

/** Weathered grey stone (sRGB): a warmer and a cooler plate, a pale and a dark one (the rock top's paint and the stones). */
export const ROCK_TONES = [[158, 154, 143], [146, 145, 137], [170, 165, 152], [136, 135, 128]];
const MOSS = new THREE.Color('#6f8a38');
const tmp = new THREE.Color();

/** One angular stone: non-indexed, flat normals, a colour per plane, with uvs (as the other scree pieces). */
export function angularStone(s: StoneSpec): THREE.BufferGeometry {
  const q = (k: number, salt: number) => hash3(k, salt, 7, s.seed * 9973 + 0.5);
  const cut = s.cut ?? 0.5, taper = s.taper ?? 0.85, h = s.h;
  // the box's corners: foot at 0, top at h, the top a little narrower; each corner may be cut off, replaced by
  // points part way along its three edges (different amounts, so the cut planes lean every way)
  const pts: THREE.Vector3[] = [];
  const corner = (cx: number, cy: number, cz: number) => {
    const sc = cy > 0 ? taper * (0.9 + 0.2 * q(cx + 3 * cz, 11)) : 1;
    return new THREE.Vector3(cx * s.w * sc * (0.9 + 0.2 * q(cx * 5 + cz + cy * 9, 12)), cy > 0 ? h * (0.85 + 0.15 * q(cx + 7 * cz, 13)) : 0,
      cz * s.d * sc * (0.9 + 0.2 * q(cx * 3 + cz * 7 + cy, 14)));
  };
  let k = 0;
  for (const cy of [0, 1]) for (const cx of [-1, 1]) for (const cz of [-1, 1]) {
    k++;
    const p = corner(cx, cy, cz);
    const front = cz > 0 && cy > 0 && (s.brow ?? 0) > 0;
    if (!front && q(k, 20) > cut) { pts.push(p); continue; }
    // cut: toward each neighbouring corner along x, y and z
    const fx = front ? 0.15 + 0.2 * q(k, 21) : 0.12 + 0.35 * q(k, 21) * (0.5 + cut);
    const fy = front ? (s.brow ?? 0) * (0.7 + 0.3 * q(k, 22)) : 0.1 + 0.4 * q(k, 22) * (0.5 + cut);
    const fz = front ? 0.35 + 0.35 * q(k, 23) : 0.12 + 0.35 * q(k, 23) * (0.5 + cut);
    const nx = corner(-cx, cy, cz), ny = corner(cx, cy ? 0 : 1, cz), nz = corner(cx, cy, -cz);
    pts.push(p.clone().lerp(nx, fx / 2), p.clone().lerp(ny, fy), p.clone().lerp(nz, fz / 2));
  }
  // and now and then a ridge or a bump on a side, so not every stone is a cut box
  if (q(1, 30) < 0.5) {
    const side = q(1, 31) < 0.5 ? -1 : 1;
    pts.push(new THREE.Vector3(side * s.w * (1.02 + 0.1 * q(1, 32)), h * (0.35 + 0.35 * q(1, 33)), (q(1, 34) - 0.5) * s.d));
  }
  const hull = new ConvexHull().setFromPoints(pts);
  // place it: lean, turn, sink, move
  const m = new THREE.Matrix4().makeTranslation(s.x, s.y - (s.bury ?? 0) * h, s.z)
    .multiply(new THREE.Matrix4().makeRotationY(s.turn)).multiply(new THREE.Matrix4().makeRotationX(s.lean ?? 0));
  const nm = new THREE.Matrix3().getNormalMatrix(m);
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const mossTone = s.mossTone ?? MOSS, moss = s.moss ?? 0;
  for (const face of hull.faces) {
    const vs: THREE.Vector3[] = [];
    let edge = face.edge;
    do { vs.push(edge.head().point.clone().applyMatrix4(m)); edge = edge.next; } while (edge !== face.edge);
    const n = face.normal.clone().applyMatrix3(nm).normalize();
    // one shade per plane (coplanar triangles share it): keyed by its local normal
    const fn = face.normal, plane = Math.round(fn.x * 4) * 81 + Math.round(fn.y * 4) * 9 + Math.round(fn.z * 4);
    const cy = vs.reduce((a, v) => a + v.y, 0) / vs.length - (s.y - (s.bury ?? 0) * h);
    const up = n.y;
    tmp.copy(s.tone);
    if (up > 0.6) tmp.multiplyScalar(1.14 + 0.08 * hash3(plane, 1, 0, s.seed * 131));
    else if (up < -0.2) tmp.multiplyScalar(0.62);
    else if (up > 0.25) tmp.multiplyScalar(1.02 + 0.08 * hash3(plane, 2, 0, s.seed * 131)); // a brow, half lit
    else tmp.multiplyScalar((0.72 + 0.38 * hash3(plane, 2, 0, s.seed * 131)) * (0.78 + 0.22 * Math.min(1, cy / (h * 0.8))));
    // moss on the top planes, and down the sides' upper part
    if (moss > 0 && (up > 0.45 ? hash3(plane, 3, 0, s.seed * 131) < moss + 0.25 : up > -0.2 && cy > h * (1 - 0.45 * moss) && hash3(plane, 4, 0, s.seed * 131) < moss * 0.8))
      tmp.lerp(mossTone, up > 0.45 ? 0.85 : 0.6);
    for (const v of vs) { pos.push(v.x, v.y, v.z); nor.push(n.x, n.y, n.z); col.push(tmp.r, tmp.g, tmp.b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}


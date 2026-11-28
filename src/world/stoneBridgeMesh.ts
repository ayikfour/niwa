import * as THREE from 'three';
import { STONE_THICKNESS, STONE_ARCH_RING } from './bridges';
import { slabRing, type StoneSlab, type StoneArch } from './stoneBridge';
import { DIRS } from './world';
import type { StoneBlock } from './stoneBridgeDetails';

/** Closed bevelled slab with a single planar walking surface and world-sized stone UVs. */
export function stoneSlabGeometry(slab: StoneSlab, thickness = STONE_THICKNESS) {
  const [dx, dz] = DIRS[slab.direction], outer = slabRing(slab), inner = slabRing(slab, slab.seamless ? 0 : Math.min(0.018, slab.length * 0.15, slab.width * 0.15, thickness / 4));
  const positions: number[] = [], uv: number[] = [];
  const point = ([u, v]: number[], down: number) => [slab.x + dx * u + dz * v, slab.top + u * slab.rise / slab.length - down, slab.z + dz * u + dx * v];
  const triangle = (a: number[], b: number[], c: number[]) => {
    // Local (u,v) changes handedness with the span axis. Keep all faces wound outwards.
    for (const p of dx ? [a, c, b] : [a, b, c]) { positions.push(...p); uv.push(p[0] * 2 + p[1], p[2] * 2 + p[1]); }
  };
  for (let i = 0; i < outer.length; i++) {
    const j = (i + 1) % outer.length;
    const a = point(inner[i], 0), b = point(inner[j], 0), c = point(outer[i], Math.min(0.028, thickness / 4)), d = point(outer[j], Math.min(0.028, thickness / 4));
    const e = point(outer[i], thickness), f = point(outer[j], thickness);
    triangle(point([0, 0], 0), a, b);
    triangle(a, c, d); triangle(a, d, b);
    triangle(c, e, f); triangle(c, f, d);
    triangle(point([0, 0], thickness), f, e);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/** Closed masonry above an elliptical opening, including its full-width curved soffit. */
export function stoneArchGeometry(arch: StoneArch) {
  const mesh = new MasonryMesh(arch), n = arch.steps ?? 16, r = arch.length / 2, w = arch.width / 2;
  const inner = (u: number) => arch.top + arch.grade * u - (arch.ring ?? STONE_ARCH_RING) - arch.opening + arch.opening * Math.sqrt(Math.max(0, 1 - (u / r) ** 2));
  const upper = (u: number) => {
    if (!arch.roof) return arch.top + arch.grade * u + 0.004;
    const i = Math.max(1, arch.roof.findIndex(p => p[0] >= u - 1e-6)), a = arch.roof[i - 1], b = arch.roof[i];
    return a[1] + (b[1] - a[1]) * THREE.MathUtils.clamp((u - a[0]) / (b[0] - a[0]), 0, 1) + 0.004;
  };
  const cuts = [...new Set([...Array.from({length: n + 1}, (_, i) => -r + arch.length * i / n), ...(arch.roof?.map(p => p[0]) ?? [])])].sort((a,b) => a-b);
  for (let i = 1; i < cuts.length; i++) {
    const a = cuts[i - 1], b = cuts[i];
    mesh.quad([a, upper(a), -w], [b, upper(b), -w], [b, upper(b), w], [a, upper(a), w], [0, 1, 0]);
    mesh.quad([a, inner(a), -w], [a, inner(a), w], [b, inner(b), w], [b, inner(b), -w], [0, -1, 0]);
    for (const side of [-1, 1]) mesh.quad([a, upper(a), side * w], [a, inner(a), side * w], [b, inner(b), side * w], [b, upper(b), side * w], [0, 0, side]);
  }
  for (const u of [-r, r]) mesh.quad([u, upper(u), -w], [u, inner(u), -w], [u, inner(u), w], [u, upper(u), w], [Math.sign(u), 0, 0]);
  return mesh.geometry();
}

export const ARCH_STONES = 9;
/** Radiating, individually jointed voussoirs on both faces; the centre stone reads as a keystone. */
export function stoneArchRingGeometry(arch: StoneArch, index: number) {
  const ringWidth = arch.ring ?? STONE_ARCH_RING, count = arch.stones ?? ARCH_STONES;
  const mesh = new MasonryMesh(arch), r = arch.length / 2, spring = arch.top - ringWidth - arch.opening;
  const joint = Math.min(0.006, Math.PI / count * 0.06);
  const a = Math.PI * index / count + joint, b = Math.PI * (index + 1) / count - joint;
  const point = (angle: number, outer: boolean) => {
    const u = -(r + (outer ? ringWidth : 0)) * Math.cos(angle);
    return [u, spring + (arch.opening + (outer ? ringWidth : 0)) * Math.sin(angle) + arch.grade * u];
  };
  const ring = [point(a, false), point(a, true), point(b, true), point(b, false)];
  for (const side of [-1, 1]) {
    const back = side * (arch.width / 2 - 0.008), front = side * (arch.width / 2 + 0.038);
    const at = (i: number, v: number) => [...ring[i], v];
    mesh.quad(at(0, front), at(1, front), at(2, front), at(3, front), [0, 0, side]);
    mesh.quad(at(0, back), at(3, back), at(2, back), at(1, back), [0, 0, -side]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4, du = ring[j][0] - ring[i][0], dy = ring[j][1] - ring[i][1];
      mesh.quad(at(i, back), at(j, back), at(j, front), at(i, front), [-dy, du, 0]);
    }
  }
  return mesh.geometry();
}


/** Solid masonry parapet with horizontal courses on either world axis and on graded decks. */
export function stoneParapetGeometry(block: StoneBlock) {
  const mesh = new MasonryMesh(block, 0.5, 1, block.grade), l = block.length / 2, w = block.width / 2;
  const low = (u: number) => block.y + block.grade * u - block.height / 2;
  const high = (u: number) => low(u) + block.height;
  for (const side of [-1, 1]) {
    mesh.quad([-l,low(-l),side*w],[l,low(l),side*w],[l,high(l),side*w],[-l,high(-l),side*w],[0,0,side]);
    mesh.quad([side*l,low(side*l),-w],[side*l,low(side*l),w],[side*l,high(side*l),w],[side*l,high(side*l),-w],[side,0,0]);
  }
  mesh.quad([-l,high(-l),-w],[l,high(l),-w],[l,high(l),w],[-l,high(-l),w],[0,1,0]);
  mesh.quad([-l,low(-l),-w],[-l,low(-l),w],[l,low(l),w],[l,low(l),-w],[0,-1,0]);
  return mesh.geometry();
}

/** Broad weathered coping stones: a low faceted crown, closed at both ends. */
export function stoneCopingGeometry(block: StoneBlock) {
  const mesh = new MasonryMesh(block), l = block.length / 2, w = block.width / 2, h = block.height;
  const section = [[-w,0],[-w,h*0.38],[-w*0.65,h*0.82],[-w*0.25,h],[w*0.25,h],[w*0.65,h*0.82],[w,h*0.38],[w,0]];
  const at = (u: number, i: number) => [u,block.y - h/2 + block.grade*u + section[i][1],section[i][0]];
  for(let i=0;i<section.length;i++) {
    const j=(i+1)%section.length;
    mesh.quad(at(-l,i),at(l,i),at(l,j),at(-l,j),[0,i===section.length-1?-1:1,(section[i][0]+section[j][0])/w]);
  }
  for(const end of [-1,1])for(let i=1;i<section.length-1;i++)mesh.tri(at(end*l,0),at(end*l,i),at(end*l,i+1),[end,0,0]);
  return mesh.geometry();
}


/** Local along/height/across coordinates keep winding and coursed UVs consistent on both axes. */
class MasonryMesh {
  private positions: number[] = [];
  private uv: number[] = [];
  constructor(private arch: Pick<StoneArch, 'x' | 'z' | 'direction'>, private uScale = 2, private vScale = 2, private grade = 0) {}
  private point(p: number[]) {
    const [dx, dz] = DIRS[this.arch.direction];
    return [this.arch.x + dx * p[0] + dz * p[2], p[1], this.arch.z + dz * p[0] + dx * p[2]];
  }
  tri(a: number[], b: number[], c: number[], normal: number[]) {
    const [dx, dz] = DIRS[this.arch.direction], n = [dx * normal[0] + dz * normal[2], normal[1], dz * normal[0] + dx * normal[2]];
    const aa = this.point(a), bb = this.point(b), cc = this.point(c), u = bb.map((v, i) => v - aa[i]), v = cc.map((x, i) => x - aa[i]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of cross.reduce((sum, x, i) => sum + x * n[i], 0) < 0 ? [a, c, b] : [a, b, c]) {
      this.positions.push(...this.point(p)); this.uv.push(p[0] * this.uScale, (p[1] - this.grade * p[0]) * this.vScale + p[2] * 0.1);
    }
  }
  quad(a: number[], b: number[], c: number[], d: number[], normal: number[]) {
    this.tri(a, b, c, normal); this.tri(a, c, d, normal);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.computeVertexNormals(); return g;
  }
}

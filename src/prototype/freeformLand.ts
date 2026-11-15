import * as THREE from 'three';
import { toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { SEASONS } from '../world/seasons';

const SEGMENTS = 160;
const RINGS = 40;
const EDGE_DEPTH = -3.1;
const smooth = (a: number, b: number, v: number) => {
  const t = THREE.MathUtils.clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** A continuous, asymmetric island. Its polar rings are mesh samples, not editable cells. */
export class FreeformLand {
  readonly group = new THREE.Group();
  readonly top: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private house = { x: 4.2, z: -5.3, angle: 0.28 };
  private readonly coords: [number, number][] = [];

  constructor() {
    const positions: number[] = [], colors: number[] = [], indices: number[] = [];
    const ground = new THREE.Color(SEASONS.spring.ground);
    this.coords.push([0, 0]); positions.push(0, this.heightAt(0, 0), 0);
    colors.push(ground.r, ground.g, ground.b);
    for (let ring = 1; ring <= RINGS; ring++) {
      const r = ring / RINGS;
      for (let i = 0; i < SEGMENTS; i++) {
        const a = i * Math.PI * 2 / SEGMENTS;
        const edge = this.edge(a);
        const x = Math.cos(a) * 13.4 * edge * r;
        const z = Math.sin(a) * 11.2 * edge * r;
        const tone = 0.96 + 0.045 * Math.sin(x * 0.63 + z * 0.29) + 0.028 * Math.sin(z * 1.13 - x * 0.56);
        this.coords.push([x, z]); positions.push(x, this.heightAt(x, z), z);
        colors.push(ground.r * tone, ground.g * tone, ground.b * tone);
      }
    }
    for (let i = 0; i < SEGMENTS; i++) indices.push(0, 1 + (i + 1) % SEGMENTS, 1 + i);
    for (let ring = 1; ring < RINGS; ring++) for (let i = 0; i < SEGMENTS; i++) {
      const a = 1 + (ring - 1) * SEGMENTS + i;
      const b = 1 + (ring - 1) * SEGMENTS + (i + 1) % SEGMENTS;
      const c = a + SEGMENTS, d = b + SEGMENTS;
      indices.push(a, b, c, b, d, c);
    }
    const topGeo = new THREE.BufferGeometry();
    topGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    topGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    topGeo.setIndex(indices); topGeo.computeVertexNormals();
    this.top = new THREE.Mesh(topGeo, toonMat({ vertexColors: true, ground: true, form: 0.38, side: THREE.DoubleSide }));
    this.top.receiveShadow = true; this.top.castShadow = true;
    this.group.add(this.top, this.makeCliff());
  }

  private edge(a: number) {
    return 1 + 0.10 * Math.sin(a * 3 + 0.4) + 0.055 * Math.cos(a * 5 - 1.1)
      + 0.035 * Math.sin(a * 9 + 0.7) - 0.045 * Math.exp(-(((a - 2.2) / 0.26) ** 2));
  }

  inside(x: number, z: number, margin = 0) {
    const a = Math.atan2(z / 11.2, x / 13.4);
    return Math.hypot(x / 13.4, z / 11.2) < this.edge(a) - margin;
  }

  private rawHeight(x: number, z: number) {
    const mound = (cx: number, cz: number, sx: number, sz: number, h: number) =>
      h * Math.exp(-(((x - cx) / sx) ** 2 + ((z - cz) / sz) ** 2) * 1.25);
    return 0.18 + mound(-6.2, -5.1, 5.6, 4.8, 1.28) + mound(-4.7, 5.1, 4.6, 3.9, 0.54)
      + mound(7.0, 3.7, 4.0, 5.2, 0.75) - mound(-1.4, 0.6, 5.5, 4.3, 0.29)
      + 0.10 * Math.sin(x * 0.55 + z * 0.32) * Math.sin(z * 0.47 - x * 0.15);
  }

  heightAt(x: number, z: number) {
    const { x: hx, z: hz, angle } = this.house;
    const dx = x - hx, dz = z - hz, c = Math.cos(angle), s = Math.sin(angle);
    const lx = c * dx - s * dz, lz = s * dx + c * dz;
    const outside = Math.hypot(Math.max(Math.abs(lx) - 1.72, 0), Math.max(Math.abs(lz) - 1.56, 0));
    const pad = this.rawHeight(hx, hz) + 0.045;
    return THREE.MathUtils.lerp(pad, this.rawHeight(x, z), smooth(0.12, 1.15, outside));
  }

  setHouse(x: number, z: number, angle: number) {
    this.house = { x, z, angle };
    const p = this.top.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this.coords.length; i++) p.setY(i, this.heightAt(...this.coords[i]));
    p.needsUpdate = true;
    this.top.geometry.computeVertexNormals();
    this.top.geometry.computeBoundingSphere();
  }

  private makeCliff() {
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = i * Math.PI * 2 / SEGMENTS;
      const x = Math.cos(a) * 13.4 * this.edge(a), z = Math.sin(a) * 11.2 * this.edge(a);
      const top = this.heightAt(x, z), bottom = EDGE_DEPTH - 0.22 * Math.sin(a * 11) - 0.17 * Math.cos(a * 17);
      positions.push(x, top, z, x * 0.82, bottom, z * 0.82);
      uv.push(i / 13, 1, i / 13, 0);
      if (i < SEGMENTS) { const k = i * 2; indices.push(k, k + 2, k + 1, k + 2, k + 3, k + 1); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices); geo.computeVertexNormals();
    const cliff = new THREE.Mesh(geo, toonMat({ map: TEX.cliff, side: THREE.DoubleSide }));
    cliff.castShadow = true; cliff.receiveShadow = true;
    return cliff;
  }
}

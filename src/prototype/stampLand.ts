import * as THREE from 'three';
import { toonMat } from '../render/shared';
import { TEX } from '../render/textures';
import { SEASONS } from '../world/seasons';

export type StampKind = 'land' | 'mound' | 'terrace' | 'clearing' | 'pond' | 'grove';
export interface Stamp {
  id: number;
  kind: StampKind;
  x: number;
  z: number;
  rx: number;
  rz: number;
  angle: number;
  scale: number;
  height: number;
  name: string;
  locked?: boolean;
}

const SEGMENTS = 160, RINGS = 42;
const smooth = (a: number, b: number, v: number) => {
  const t = THREE.MathUtils.clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const minSmooth = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};

/** Authored ellipses produce the silhouette, relief, material patches, and pond. */
export class StampLand {
  readonly group = new THREE.Group();
  top!: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly grass = new THREE.Color(SEASONS.spring.ground);
  private readonly clearing = new THREE.Color('#a4a978');
  private readonly terrace = new THREE.Color('#7e9b63');
  private readonly grove = new THREE.Color('#5e8054');
  private readonly shore = new THREE.Color('#a1a17b');
  private readonly bed = new THREE.Color('#677f6c');
  private readonly topMat = toonMat({ vertexColors: true, ground: true, form: 0.38, side: THREE.DoubleSide });
  private readonly cliffMat = toonMat({ map: TEX.cliff, side: THREE.DoubleSide });
  private readonly waterMat = toonMat({ color: '#5faaa7', side: THREE.DoubleSide });

  constructor(readonly stamps: Stamp[]) { this.build(); }

  private coords(s: Stamp, x: number, z: number): [number, number] {
    const dx = x - s.x, dz = z - s.z, c = Math.cos(s.angle), sn = Math.sin(s.angle);
    return [(c * dx - sn * dz) / (s.rx * s.scale), (sn * dx + c * dz) / (s.rz * s.scale)];
  }

  radius(s: Stamp, x: number, z: number) {
    const [u, v] = this.coords(s, x, z);
    return Math.hypot(u, v);
  }

  private landDistance(x: number, z: number) {
    let d = Infinity;
    for (const s of this.stamps) if (s.kind === 'land') d = d === Infinity ? this.radius(s, x, z) - 1 : minSmooth(d, this.radius(s, x, z) - 1, 0.19);
    return d;
  }

  inside(x: number, z: number, margin = 0) { return this.landDistance(x, z) < -margin; }

  private edge(a: number) {
    let lo = 0, hi = 20;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) * 0.5;
      if (this.inside(Math.cos(a) * mid, Math.sin(a) * mid)) lo = mid;
      else hi = mid;
    }
    return lo;
  }

  heightAt(x: number, z: number, withoutPond = false) {
    let h = 0.16 + 0.045 * Math.sin(x * 0.45 + z * 0.38) * Math.sin(z * 0.62);
    for (const s of this.stamps) {
      if (s.kind !== 'mound') continue;
      const r = this.radius(s, x, z);
      h += s.height * (1 - smooth(0.17, 1.08, r)) ** 1.35;
    }
    for (const s of this.stamps) {
      const r = this.radius(s, x, z);
      if (s.kind === 'terrace') h = THREE.MathUtils.lerp(h, Math.max(h, s.height), 1 - smooth(0.60, 1.17, r));
      if (s.kind === 'clearing') h = THREE.MathUtils.lerp(h, 0.19, (1 - smooth(0.62, 1.1, r)) * 0.9);
      if (s.kind === 'pond' && !withoutPond) h -= s.height * (1 - smooth(0.62, 1.06, r));
    }
    return h;
  }

  private colorAt(x: number, z: number) {
    const tone = 0.95 + 0.055 * Math.sin(x * 0.77 + z * 0.38) + 0.025 * Math.cos(z * 1.1 - x * 0.48);
    const c = this.grass.clone().multiplyScalar(tone);
    for (const s of this.stamps) {
      const r = this.radius(s, x, z);
      if (s.kind === 'clearing') c.lerp(this.clearing, (1 - smooth(0.65, 1.14, r)) * 0.72);
      if (s.kind === 'terrace') c.lerp(this.terrace, (1 - smooth(0.67, 1.15, r)) * 0.35);
      if (s.kind === 'grove') c.lerp(this.grove, (1 - smooth(0.45, 1.1, r)) * 0.20);
      if (s.kind === 'pond') {
        c.lerp(this.shore, (smooth(0.68, 0.86, r) - smooth(1.0, 1.17, r)) * 0.85);
        c.lerp(this.bed, (1 - smooth(0.54, 0.85, r)) * 0.42);
      }
    }
    return c;
  }

  build() {
    this.group.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.group.clear();
    const positions: number[] = [], colors: number[] = [], indices: number[] = [];
    const edges = Array.from({ length: SEGMENTS }, (_, i) => this.edge(i * Math.PI * 2 / SEGMENTS));
    const center = this.colorAt(0, 0);
    positions.push(0, this.heightAt(0, 0), 0); colors.push(center.r, center.g, center.b);
    for (let ring = 1; ring <= RINGS; ring++) for (let i = 0; i < SEGMENTS; i++) {
      const a = i * Math.PI * 2 / SEGMENTS, r = edges[i] * ring / RINGS;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const c = this.colorAt(x, z);
      positions.push(x, this.heightAt(x, z), z); colors.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < SEGMENTS; i++) indices.push(0, 1 + (i + 1) % SEGMENTS, 1 + i);
    for (let ring = 1; ring < RINGS; ring++) for (let i = 0; i < SEGMENTS; i++) {
      const a = 1 + (ring - 1) * SEGMENTS + i, b = 1 + (ring - 1) * SEGMENTS + (i + 1) % SEGMENTS;
      const c = a + SEGMENTS, d = b + SEGMENTS;
      indices.push(a, b, c, b, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices); geo.computeVertexNormals();
    this.top = new THREE.Mesh(geo, this.topMat);
    this.top.receiveShadow = true; this.top.castShadow = true;
    this.group.add(this.top, this.makeCliff());
    for (const s of this.stamps) if (s.kind === 'pond') this.group.add(this.makePond(s));
  }

  private makeCliff() {
    const positions: number[] = [], uv: number[] = [], indices: number[] = [];
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = i * Math.PI * 2 / SEGMENTS, r = this.edge(a), x = Math.cos(a) * r, z = Math.sin(a) * r;
      const bottom = -2.9 - 0.22 * Math.sin(a * 13) - 0.15 * Math.cos(a * 19);
      positions.push(x, this.heightAt(x, z), z, x * 0.82, bottom, z * 0.82);
      uv.push(i / 13, 1, i / 13, 0);
      if (i < SEGMENTS) { const k = i * 2; indices.push(k, k + 2, k + 1, k + 2, k + 3, k + 1); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(indices); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, this.cliffMat);
    mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  }

  private makePond(s: Stamp) {
    const positions: number[] = [], indices: number[] = [];
    const y = this.heightAt(s.x, s.z, true) - 0.09;
    positions.push(s.x, y, s.z);
    const c = Math.cos(s.angle), sn = Math.sin(s.angle);
    for (let i = 0; i < 80; i++) {
      const a = i * Math.PI * 2 / 80, u = Math.cos(a) * s.rx * s.scale * 0.86, v = Math.sin(a) * s.rz * s.scale * 0.86;
      positions.push(s.x + c * u + sn * v, y, s.z - sn * u + c * v);
      indices.push(0, 1 + (i + 1) % 80, 1 + i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices); geo.computeVertexNormals();
    return new THREE.Mesh(geo, this.waterMat);
  }
}

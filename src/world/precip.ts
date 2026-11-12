import * as THREE from 'three';
import { NOISE, U } from '../render/shared';

const RAIN = 900, SNOW = 700;
/** Half-size of the box of air (around the view's centre) the drops and flakes fall through. */
const HX = 24, TOP = 14, BOTTOM = -4;

/** Rain: short 1-art-pixel streaks, slanted by the wind; a share of them shows depending on how hard it rains. */
const rainMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uAmount: { value: 0 } },
  vertexShader: `attribute float aSeed; varying float vSeed;
    void main(){ vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `uniform vec3 uTint; uniform float uAmount; varying float vSeed;
    void main(){ if (vSeed > uAmount) discard; gl_FragColor = vec4(vec3(0.42, 0.5, 0.6) * uTint, 1.0); } /* linear: a pale blue-grey once graded */`,
  transparent: true, depthWrite: false,
});

/** Snowflakes: soft 1–2 art-pixel dots drifting down. */
const snowMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uAmount: { value: 0 }, uPx: { value: 1 } },
  vertexShader: `attribute float aSeed; uniform float uPx; varying float vSeed;
    void main(){ vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = (aSeed > 0.6 ? 2.0 : 1.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; uniform float uAmount; varying float vSeed;
    void main(){ if (vSeed > uAmount) discard; gl_FragColor = vec4(vec3(0.93, 0.95, 0.97) * max(uTint, vec3(0.55)), 1.0); }`,
  // drawn after the opaque pass (no depth write): opaque ground drawn later would cover them otherwise
  transparent: true, depthWrite: false,
});

/** Falling rain and snow in a box of air that follows the view. */
export class Precip {
  readonly group = new THREE.Group();
  private rain: THREE.LineSegments;
  private snow: THREE.Points;
  private drops = new Float32Array(RAIN * 3);
  private flakes = new Float32Array(SNOW * 4); // x, y, z, wobble phase
  private t = 0;

  constructor() {
    const rnd = (a: number, b: number) => a + Math.random() * (b - a);
    for (let i = 0; i < RAIN; i++) this.drops.set([rnd(-HX, HX), rnd(BOTTOM, TOP), rnd(-HX, HX)], i * 3);
    for (let i = 0; i < SNOW; i++) this.flakes.set([rnd(-HX, HX), rnd(BOTTOM, TOP), rnd(-HX, HX), rnd(0, 6.3)], i * 4);
    // seeds spread evenly, so "amount" shows a steady share of drops
    const seeds = (n: number, per: number) => new Float32Array(n * per).map((_, k) => ((Math.floor(k / per) * 0.618) % 1));
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(RAIN * 6), 3));
    rg.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds(RAIN, 2), 1));
    this.rain = new THREE.LineSegments(rg, rainMat);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SNOW * 3), 3));
    sg.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds(SNOW, 1), 1));
    this.snow = new THREE.Points(sg, snowMat);
    this.rain.frustumCulled = this.snow.frustumCulled = false;
    this.group.add(this.rain, this.snow);
  }

  /** `center`: the view's centre on the ground; rain / snow 0..1; wind 0..~2; px = render pixels per art pixel. */
  update(dt: number, center: THREE.Vector3, rain: number, snow: number, wind: number, px: number) {
    this.t += dt;
    rainMat.uniforms.uAmount.value = rain; snowMat.uniforms.uAmount.value = snow; snowMat.uniforms.uPx.value = px;
    // keep everything within the box around the view (wrapping, so nothing pops in a clump)
    const wrap = (v: number, c: number) => c + ((((v - c + HX) % (2 * HX)) + 2 * HX) % (2 * HX)) - HX;

    this.rain.visible = rain > 0.01;
    if (this.rain.visible) {
      const vx = 2.5 * wind, vy = -15, vz = 1.0 * wind, len = 0.035, p = this.rain.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < RAIN; i++) {
        const d = this.drops, k = i * 3;
        d[k] += vx * dt; d[k + 1] += vy * dt; d[k + 2] += vz * dt;
        if (d[k + 1] < BOTTOM) d[k + 1] += TOP - BOTTOM;
        const x = wrap(d[k], center.x), z = wrap(d[k + 2], center.z), y = d[k + 1];
        p.setXYZ(i * 2, x, y, z); p.setXYZ(i * 2 + 1, x - vx * len, y - vy * len, z - vz * len);
      }
      p.needsUpdate = true;
    }

    this.snow.visible = snow > 0.01;
    if (this.snow.visible) {
      const p = this.snow.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < SNOW; i++) {
        const f = this.flakes, k = i * 4, ph = f[k + 3];
        f[k] += (0.7 * wind + Math.sin(this.t * 0.9 + ph) * 0.35) * dt;
        f[k + 1] -= (0.9 + (ph % 1) * 0.6) * dt;
        f[k + 2] += (0.25 * wind + Math.cos(this.t * 0.7 + ph * 1.7) * 0.3) * dt;
        if (f[k + 1] < BOTTOM) f[k + 1] += TOP - BOTTOM;
        p.setXYZ(i, wrap(f[k], center.x), f[k + 1], wrap(f[k + 2], center.z));
      }
      p.needsUpdate = true;
    }
  }
}

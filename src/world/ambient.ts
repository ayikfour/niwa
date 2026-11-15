import { TUNE } from '../tune';
import * as THREE from 'three';
import { NOISE, U } from '../render/shared';
import { Surface, World, HALF, N } from './world';

const PUFFS = 22, MAX_CHIMNEYS = 12, FLIES = 44;

/** Soft round puffs, dithered out as they rise; tinted by the time of day like everything else. */
const smokeMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute float aLife; uniform float uPx; varying float vLife;
    void main(){ vLife = aLife; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (3.0 + aLife * 7.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying float vLife;
    void main(){
      vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard;
      float a = (1.0 - vLife) * 0.8 * smoothstep(0.0, 0.08, vLife);
      if (bayer4(gl_FragCoord.xy) > a) discard;
      vec3 c = mix(vec3(0.86, 0.85, 0.82), vec3(0.62, 0.62, 0.64), vLife);
      gl_FragColor = vec4(c * uTint, 1.0);
    }`,
  // drawn after the opaque pass: they don't write depth, so opaque ground drawn later would cover them
  transparent: true, depthWrite: false,
});

/** Fireflies glow on their own: not tinted, a bright core blinking slowly. */
const flyMat = new THREE.ShaderMaterial({
  uniforms: { uPx: { value: 1 } },
  vertexShader: `attribute float aGlow; uniform float uPx; varying float vGlow;
    void main(){ vGlow = aGlow; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = 2.0 * uPx; }`,
  fragmentShader: `${NOISE} varying float vGlow;
    void main(){ if (vGlow < 0.02 || bayer4(gl_FragCoord.xy) > vGlow) discard; gl_FragColor = vec4(1.0, 1.0, 0.62, 1.0); }`,
  // drawn after the opaque pass: they don't write depth, so opaque ground drawn later would cover them
  transparent: true, depthWrite: false,
});

/** Chimney smoke and fireflies. */
export class Ambient {
  readonly group = new THREE.Group();
  private smoke: THREE.Points;
  private puffs = Array.from({ length: PUFFS * MAX_CHIMNEYS }, (_, i) => ({ life: (i % PUFFS) / PUFFS, dx: Math.random() - 0.5, dz: Math.random() - 0.5, w: Math.random() }));
  private flies: THREE.Points;
  private anchors: { x: number; y: number; z: number; ph: number; sp: number }[] = [];
  private t = 0;

  constructor(private world: World) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(PUFFS * MAX_CHIMNEYS * 3), 3));
    sg.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(PUFFS * MAX_CHIMNEYS), 1));
    this.smoke = new THREE.Points(sg, smokeMat);
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(FLIES * 3), 3));
    fg.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(FLIES), 1));
    this.flies = new THREE.Points(fg, flyMat);
    this.smoke.frustumCulled = this.flies.frustumCulled = false;
    this.group.add(this.smoke, this.flies);
    this.placeFlies();
  }

  /** Fireflies hover over grass, preferring tiles near water. Call after the land changes. */
  placeFlies() {
    const W = this.world, spots: [number, number, number][] = [];
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      if (!W.hasLand(x, z) || W.surface(x, z) !== Surface.Grass) continue;
      let wet = 0;
      for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) if (W.isWater(x + dx, z + dz)) wet = 1;
      spots.push([x, z, wet ? 4 : 1]);
    }
    const total = spots.reduce((s, p) => s + p[2], 0);
    this.anchors = [];
    for (let i = 0; i < FLIES && total; i++) {
      let r = Math.random() * total, k = 0;
      while (r > spots[k][2]) r -= spots[k++][2];
      const [x, z] = spots[k];
      const ax = x - HALF + Math.random(), az = z - HALF + Math.random();
      this.anchors.push({ x: ax, y: W.heightAt(ax, az) + 0.25 + Math.random() * 0.6, z: az, ph: Math.random() * 100, sp: 0.6 + Math.random() * 0.8 });
    }
  }

  /** `night` 0..1, `flies` 0..1 for the season, `px` = render pixels per art pixel, `wind` bends the smoke. */
  update(dt: number, chimneys: THREE.Vector3[], night: number, flies: number, px: number, wind = 0.6) {
    this.t += dt;
    smokeMat.uniforms.uPx.value = flyMat.uniforms.uPx.value = px;

    // smoke: each chimney owns PUFFS particles that rise, drift downwind and widen
    const sp = this.smoke.geometry.attributes.position as THREE.BufferAttribute, sl = this.smoke.geometry.attributes.aLife as THREE.BufferAttribute;
    const nc = Math.min(chimneys.length, MAX_CHIMNEYS);
    for (let c = 0; c < nc; c++) for (let k = 0; k < PUFFS; k++) {
      const i = c * PUFFS + k, p = this.puffs[i], o = chimneys[c];
      p.life += dt / 6.5;
      if (p.life >= 1) { p.life -= 1; p.w = Math.random(); p.dx = Math.random() - 0.5; p.dz = Math.random() - 0.5; }
      // rises fast at first, then slows and spreads as the wind takes it
      const l = p.life, up = 1 - (1 - l) * (1 - l), sway = Math.sin(this.t * 0.9 + p.w * 6) * 0.15 * l;
      const lean = 0.4 + wind * 1.1; // a stronger wind bends the plume over and keeps it lower
      if (p.w >= TUNE.buildings.smoke) { sp.setXYZ(i, 0, -999, 0); sl.setX(i, 1); continue; } // thinned out by the tuning panel
      sp.setXYZ(i, o.x + l * l * 1.1 * lean + p.dx * l * 0.7 + sway, o.y + up * 1.9 / Math.sqrt(lean), o.z - l * 0.4 * lean + p.dz * l * 0.7 + sway * 0.5);
      sl.setX(i, l);
    }
    this.smoke.geometry.setDrawRange(0, nc * PUFFS);
    sp.needsUpdate = sl.needsUpdate = true;

    // fireflies: drift around their anchor, blink slowly, only after dark
    const amount = night * flies;
    this.flies.visible = amount > 0.02;
    if (!this.flies.visible) return;
    const fp = this.flies.geometry.attributes.position as THREE.BufferAttribute, fgl = this.flies.geometry.attributes.aGlow as THREE.BufferAttribute;
    this.anchors.forEach((a, i) => {
      const t = this.t * a.sp + a.ph;
      fp.setXYZ(i, a.x + Math.sin(t * 0.37) * 0.5 + Math.sin(t * 1.3) * 0.1, a.y + Math.sin(t * 0.8) * 0.18, a.z + Math.cos(t * 0.29) * 0.5);
      const blink = Math.max(0, Math.sin(t * 1.1)) ** 3;
      fgl.setX(i, blink * (i / FLIES < amount ? 1 : 0));
    });
    this.flies.geometry.setDrawRange(0, this.anchors.length);
    fp.needsUpdate = fgl.needsUpdate = true;
  }
}

import { TUNE } from '../tune';
import * as THREE from 'three';
import { NOISE, U } from '../render/shared';
import { Surface, World, HALF, N } from './world';
import { gustAt, WIND_DIR } from './weather';

const [WX, WZ] = WIND_DIR;

const PUFFS = 22, MAX_CHIMNEYS = 12, FLIES = 44;
/** A signal fire's smoke: a denser, taller column than a chimney's, counted apart from them. */
const SIGNAL_PUFFS = 48, MAX_SIGNALS = 8;
const STEAM_PUFFS = 16, MAX_STEAM = 12;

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

/** Signal smoke: broad dark billows, lit orange at the foot by their fire, paling as they climb. */
const signalMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 }, uAmount: { value: 0 } },
  vertexShader: `attribute float aLife; uniform float uPx; varying float vLife;
    void main(){ vLife = aLife; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (4.0 + aLife * 13.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; uniform float uAmount; varying float vLife;
    void main(){
      vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard;
      float a = (1.0 - vLife * vLife) * 0.85 * smoothstep(0.0, 0.05, vLife) * uAmount;
      if (bayer4(gl_FragCoord.xy) >= a) discard;
      // (it must still show against the night: the tint dims it only so far)
      vec3 c = mix(vec3(0.36, 0.34, 0.34), vec3(0.66, 0.66, 0.69), vLife) * max(uTint, vec3(0.62));
      c = mix(vec3(0.95, 0.5, 0.2), c, smoothstep(0.02, 0.22, vLife));
      gl_FragColor = vec4(c, 1.0);
    }`,
  transparent: true, depthWrite: false,
});

/** Steam off a fire the rain is putting out: small pale puffs, gone in a moment. */
const steamMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute float aLife; attribute float aAmount; uniform float uPx; varying float vLife; varying float vAmount;
    void main(){ vLife = aLife; vAmount = aAmount; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (3.0 + aLife * 6.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying float vLife; varying float vAmount;
    void main(){
      vec2 d = gl_PointCoord - 0.5; if (dot(d, d) > 0.25) discard;
      float a = (1.0 - vLife) * 0.9 * smoothstep(0.0, 0.1, vLife) * vAmount;
      if (bayer4(gl_FragCoord.xy) >= a) discard;
      gl_FragColor = vec4(vec3(0.88, 0.9, 0.93) * max(uTint, vec3(0.65)), 1.0);
    }`,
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

/** Chimney smoke, signal fires' smoke, the steam off doused fires, and fireflies. */
export class Ambient {
  readonly group = new THREE.Group();
  private smoke: THREE.Points;
  private puffs = Array.from({ length: PUFFS * MAX_CHIMNEYS }, (_, i) => ({ life: (i % PUFFS) / PUFFS, dx: Math.random() - 0.5, dz: Math.random() - 0.5, w: Math.random() }));
  private flies: THREE.Points;
  private signal: THREE.Points;
  private billows = Array.from({ length: SIGNAL_PUFFS * MAX_SIGNALS }, (_, i) => ({ life: (i % SIGNAL_PUFFS) / SIGNAL_PUFFS, dx: Math.random() - 0.5, dz: Math.random() - 0.5, w: Math.random(), fed: true }));
  private steam: THREE.Points;
  private wisps = Array.from({ length: STEAM_PUFFS * MAX_STEAM }, (_, i) => ({ life: (i % STEAM_PUFFS) / STEAM_PUFFS, dx: Math.random() - 0.5, dz: Math.random() - 0.5 }));
  private anchors: { x: number; y: number; z: number; ph: number; sp: number }[] = [];
  private t = 0;
  /** How windy a day it is (0..1) and the gust clock (see Weather), set each frame before update. */
  private gale = 0; private run = 0;
  setWind(gale: number, run: number) { this.gale = gale; this.run = run; }
  /** How hard it blows at a source on a windy day: 0 on a still one, up to about 1 in the heart of a gust. */
  private gusting(x: number, z: number) { return this.gale * gustAt(x, z, this.run); }

  constructor(private world: World) {
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(PUFFS * MAX_CHIMNEYS * 3), 3));
    sg.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(PUFFS * MAX_CHIMNEYS), 1));
    this.smoke = new THREE.Points(sg, smokeMat);
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(FLIES * 3), 3));
    fg.setAttribute('aGlow', new THREE.Float32BufferAttribute(new Float32Array(FLIES), 1));
    this.flies = new THREE.Points(fg, flyMat);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SIGNAL_PUFFS * MAX_SIGNALS * 3), 3));
    bg.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(SIGNAL_PUFFS * MAX_SIGNALS), 1));
    this.signal = new THREE.Points(bg, signalMat);
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(STEAM_PUFFS * MAX_STEAM * 3), 3));
    for (const name of ['aLife', 'aAmount']) wg.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(STEAM_PUFFS * MAX_STEAM), 1));
    this.steam = new THREE.Points(wg, steamMat);
    this.smoke.frustumCulled = this.flies.frustumCulled = this.signal.frustumCulled = this.steam.frustumCulled = false;
    this.group.add(this.smoke, this.flies, this.signal, this.steam);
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

  /** Steam off doused fires (w: how thickly), only where there was a flame to put out: after dusk. */
  private updateSteam(dt: number, from: THREE.Vector4[], night: number, px: number, wind: number) {
    const lit = THREE.MathUtils.smoothstep(night, 0.2, 0.75), n = Math.min(from.length, MAX_STEAM);
    this.steam.visible = n > 0 && lit > 0.02;
    if (!this.steam.visible) return;
    steamMat.uniforms.uPx.value = px;
    const g = this.steam.geometry.attributes, at = g.position as THREE.BufferAttribute, age = g.aLife as THREE.BufferAttribute, thick = g.aAmount as THREE.BufferAttribute;
    for (let c = 0; c < n; c++) for (let k = 0; k < STEAM_PUFFS; k++) {
      const i = c * STEAM_PUFFS + k, p = this.wisps[i], o = from[c];
      p.life += Math.max(0, dt) / 1.6 * (1 + this.gale * 0.6);
      if (p.life >= 1) { p.life %= 1; p.dx = Math.random() - 0.5; p.dz = Math.random() - 0.5; }
      const l = p.life, push = l * l * 0.32 * wind * (1 + 0.8 * this.gusting(o.x, o.z));
      at.setXYZ(i, o.x + p.dx * (0.15 + l * 0.5) + WX * push, o.y + l * 0.85 / (1 + this.gale * 0.6), o.z + p.dz * (0.15 + l * 0.5) + WZ * push);
      age.setX(i, l); thick.setX(i, o.w * lit);
    }
    this.steam.geometry.setDrawRange(0, n * STEAM_PUFFS);
    at.needsUpdate = age.needsUpdate = thick.needsUpdate = true;
  }

  /** Signal smoke rises while the fires burn (they catch with the dusk): each fire owns SIGNAL_PUFFS billows. */
  private updateSignals(dt: number, fires: THREE.Vector3[], feed: number[], night: number, px: number, wind: number) {
    const lit = THREE.MathUtils.smoothstep(night, 0.2, 0.75), n = Math.min(fires.length, MAX_SIGNALS);
    this.signal.visible = n > 0 && lit > 0.02;
    if (!this.signal.visible) return;
    signalMat.uniforms.uPx.value = px; signalMat.uniforms.uAmount.value = lit;
    const at = this.signal.geometry.attributes.position as THREE.BufferAttribute, age = this.signal.geometry.attributes.aLife as THREE.BufferAttribute;
    for (let c = 0; c < n; c++) for (let k = 0; k < SIGNAL_PUFFS; k++) {
      const i = c * SIGNAL_PUFFS + k, p = this.billows[i], o = fires[c];
      p.life += Math.max(0, dt) / 8 * (1 + this.gale * 0.5); // (never backward: a billow below 0 wouldn't be seen again for as long)
      // (each billow rises off the fire as it was then: a doused one sends up no more, and the last drift away)
      if (p.life >= 1) { p.life -= 1; p.w = Math.random(); p.dx = Math.random() - 0.5; p.dz = Math.random() - 0.5; p.fed = Math.random() < (feed[c] ?? 1); }
      // a column that climbs steadily, rolling a little, and only leans over as the wind rises
      // (on a windy day each gust shears the column over further, and tears it wider)
      const l = p.life, lean = (0.2 + wind * 0.8) * (1 + 0.6 * this.gusting(o.x, o.z)), roll = Math.sin(this.t * 0.7 + p.w * 6 + l * 5) * 0.14 * l;
      const spread = (0.12 + l * 0.55) * (1 + this.gale * 0.6), along = l * l * 1.27 * lean;
      at.setXYZ(i, o.x + WX * along + p.dx * spread + roll, o.y + l * (4 - l * 0.8) / (0.8 + lean * 0.35),
        o.z + WZ * along + p.dz * spread + roll * 0.5);
      age.setX(i, p.fed ? l : 1); // (at the end of its life a billow isn't drawn)
    }
    this.signal.geometry.setDrawRange(0, n * SIGNAL_PUFFS);
    at.needsUpdate = age.needsUpdate = true;
  }

  /** `night` 0..1, `flies` 0..1 for the season, `px` = render pixels per art pixel, `wind` bends the smoke. */
  update(dt: number, chimneys: THREE.Vector3[], night: number, flies: number, px: number, wind = 0.6, signals: THREE.Vector3[] = [], feed: number[] = [], steam: THREE.Vector4[] = []) {
    this.t += dt;
    this.updateSignals(dt, signals, feed, night, px, wind);
    this.updateSteam(dt, steam, night, px, wind);
    smokeMat.uniforms.uPx.value = flyMat.uniforms.uPx.value = px;

    // smoke: each chimney owns PUFFS particles that rise, drift downwind and widen
    const sp = this.smoke.geometry.attributes.position as THREE.BufferAttribute, sl = this.smoke.geometry.attributes.aLife as THREE.BufferAttribute;
    const nc = Math.min(chimneys.length, MAX_CHIMNEYS);
    for (let c = 0; c < nc; c++) for (let k = 0; k < PUFFS; k++) {
      const i = c * PUFFS + k, p = this.puffs[i], o = chimneys[c];
      p.life += dt / 6.5 * (1 + this.gale * 0.7); // (torn away sooner in a gale)
      if (p.life >= 1) { p.life -= 1; p.w = Math.random(); p.dx = Math.random() - 0.5; p.dz = Math.random() - 0.5; }
      // rises fast at first, then slows and spreads as the wind takes it
      const l = p.life, up = 1 - (1 - l) * (1 - l), sway = Math.sin(this.t * 0.9 + p.w * 6) * 0.15 * l;
      // a stronger wind bends the plume over and keeps it lower; on a windy day each gust flattens it further
      const lean = (0.4 + wind * 1.1) * (1 + 0.5 * this.gusting(o.x, o.z)), along = l * l * 1.17 * lean, spread = l * 0.7 * (1 + this.gale * 0.8);
      if (p.w >= TUNE.buildings.smoke) { sp.setXYZ(i, 0, -999, 0); sl.setX(i, 1); continue; } // thinned out by the tuning panel
      sp.setXYZ(i, o.x + WX * along + p.dx * spread + sway, o.y + up * 1.9 / Math.sqrt(lean), o.z + WZ * along + p.dz * spread + sway * 0.5);
      sl.setX(i, l);
    }
    this.smoke.geometry.setDrawRange(0, nc * PUFFS);
    sp.needsUpdate = sl.needsUpdate = true;

    // fireflies: drift around their anchor, blink slowly, only after dark
    const amount = night * flies * (1 - 0.8 * this.gale); // (few come out on a windy night)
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

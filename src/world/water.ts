import * as THREE from 'three';
import { NOISE, toonMat, U } from '../render/shared';
import { DEPTH, DIRS, HALF, N, World } from './world';

const SUB = 4;
/** How far from a bank the water reaches its deepest colour. */
const SHORE = 0.5;
const STILL = [0.14, 0.06];

/**
 * Waterfall sheets: columns of falling streaks, foam lip at the top; rim falls dissolve into the void.
 * Neighbouring falls over the same edge join into one sheet; only its free ends get a dark lip.
 */
const fallMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { uTime: U.uTime, uPPU: U.uPPU, uDeep: U.uWaterDeep, uMid: U.uWaterMid, uLight: U.uWaterShallow, uFoam: U.uFoamColor, uIce: U.uIce, uTint: U.uTint },
  vertexShader: `attribute float aAlong; attribute float aTop; attribute vec2 aEdge; attribute float aRim;
    varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim;
    void main(){ vAlong = aAlong; vTop = aTop; vEdge = aEdge; vRim = aRim;
      vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
  fragmentShader: `${NOISE} varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim;
    uniform float uTime; uniform float uPPU; uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uLight; uniform vec3 uFoam; uniform float uIce; uniform vec3 uTint;
    void main(){
      float col = floor(vAlong * uPPU);
      float sp = 2.4 + hash2(vec2(col, 1.0)) * 1.4;
      float seg = hash2(vec2(col, floor((vW.y + uTime * sp) * uPPU / 3.0)));
      vec3 c = seg > 0.72 ? uLight : (seg < 0.22 ? uDeep : uMid);
      if (min(vEdge.x, vEdge.y) < 1.5 / uPPU) c = uDeep; // dark lip only at a sheet's free ends
      if (vW.y > vTop - 2.0 / uPPU) c = uFoam;
      c = mix(c, vec3(0.5, 0.7, 0.76), uIce * 0.2); // falls keep running in winter, a little colder
      float a = vRim > 0.5 ? smoothstep(vTop - 3.6, vTop - 2.2, vW.y) : 1.0;
      if (bayer4(gl_FragCoord.xy) > a) discard;
      gl_FragColor = vec4(c * uTint, 1.0);
    }`,
});

/** Spray particles at the foot of every waterfall. */
const sprayMat = new THREE.ShaderMaterial({
  uniforms: { uColor: U.uFoamColor, uTint: U.uTint },
  vertexShader: 'attribute float aLife; varying float vLife; void main(){ vLife = aLife; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = mix(2.0, 4.0, aLife); }',
  fragmentShader: `${NOISE} uniform vec3 uColor; uniform vec3 uTint; varying float vLife; void main(){ float a = (1.0 - vLife) * 0.9; if (bayer4(gl_FragCoord.xy) > a) discard; gl_FragColor = vec4(uColor * uTint, 1.0); }`,
});

interface Fall { x: number; z: number; d: number; dx: number; dz: number; top: number; bottom: number; rim: boolean; a0: number; a1: number }
/** How far a sheet hangs past the tile edge; free ends stop short of the tile corner by INSET. */
const OUT = 0.03, INSET = 0.06;

/** Water surfaces, and waterfalls wherever water pours over a drop or the island edge. */
export class Water {
  readonly group = new THREE.Group();
  private readonly mat = toonMat({ water: true });
  private falls: Fall[] = [];
  private spray: { pts: THREE.Points; state: { l: number; f: number; u: number; s: number }[] } | null = null;

  constructor(private world: World) { this.build(); }

  build() {
    this.group.traverse((o) => { if ((o as THREE.Mesh).geometry) (o as THREE.Mesh).geometry.dispose(); });
    this.group.clear();
    this.spray = null;
    const surf = this.buildSurface();
    if (surf) this.group.add(surf);
    const falls = this.buildFalls();
    if (falls) this.group.add(falls);
  }

  private buildSurface() {
    const W = this.world, pos: number[] = [], shore: number[] = [], flow: number[] = [], idx: number[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.isWater(tx, tz)) continue;
      const y = W.waterY(tx, tz), f = W.flowOf(tx, tz), fv = f >= 0 ? DIRS[f] : STILL;
      // A side is open when water continues there (or the river pours off the island).
      const open = (dx: number, dz: number) => {
        const nx = tx + dx, nz = tz + dz;
        return W.isWater(nx, nz) || W.spills(tx, tz, DIRS.findIndex(([a, b]) => a === dx && b === dz));
      };
      const oxp = open(1, 0), oxn = open(-1, 0), ozp = open(0, 1), ozn = open(0, -1);
      const base = pos.length / 3;
      for (let j = 0; j <= SUB; j++) for (let i = 0; i <= SUB; i++) {
        const u = i / SUB, v = j / SUB;
        let d = 9;
        if (!oxp) d = Math.min(d, 1 - u); if (!oxn) d = Math.min(d, u);
        if (!ozp) d = Math.min(d, 1 - v); if (!ozn) d = Math.min(d, v);
        // inner corners: both sides open but the diagonal is land
        for (const [cx, cz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          if (open(cx, 0) && open(0, cz) && !W.isWater(tx + cx, tz + cz) && W.inBounds(tx + cx, tz + cz))
            d = Math.min(d, Math.hypot(cx > 0 ? 1 - u : u, cz > 0 ? 1 - v : v));
        }
        pos.push(tx - HALF + u, y, tz - HALF + v);
        shore.push(1 - Math.min(1, d / SHORE));
        flow.push(fv[0], fv[1]);
      }
      for (let j = 0; j < SUB; j++) for (let i = 0; i < SUB; i++) {
        const a = base + j * (SUB + 1) + i, b = a + 1, c = a + SUB + 1, e = c + 1;
        idx.push(a, c, b, b, c, e);
      }
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.mat);
    m.receiveShadow = true;
    return m;
  }

  private buildFalls() {
    const W = this.world;
    this.falls = [];
    // every face water pours over, grouped by the line it hangs on and its height
    const groups = new Map<string, Fall[]>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) for (let d = 0; d < 4; d++) {
      if (!W.spills(tx, tz, d)) continue;
      const [dx, dz] = DIRS[d], nx = tx + dx, nz = tz + dz, top = W.waterY(tx, tz), rim = !W.inBounds(nx, nz);
      const bottom = rim ? -DEPTH - 2.6 : W.isWater(nx, nz) ? W.waterY(nx, nz) - 0.04 : W.topY(nx, nz);
      const f: Fall = { x: tx, z: tz, d, dx, dz, top, bottom, rim, a0: 0, a1: 1 };
      const key = `${d}:${dx ? tx : tz}:${top}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
    }
    const pos: number[] = [], along: number[] = [], tops: number[] = [], edge: number[] = [], rim: number[] = [], idx: number[] = [];
    for (const list of groups.values()) {
      const at = (f: Fall) => (f.dx ? f.z : f.x);
      list.sort((a, b) => at(a) - at(b));
      // split into runs of consecutive tiles; each run is one continuous sheet
      for (let s = 0; s < list.length;) {
        let e = s;
        while (e + 1 < list.length && at(list[e + 1]) === at(list[e]) + 1) e++;
        const first = list[s], last = list[e], back = first.dx ? 3 : 1, fwd = first.dx ? 2 : 0; // DIRS: -z, +z / -x, +x
        // an outside corner (the end tile also pours sideways) meets the other sheet; a free end stops short
        const c0 = W.spills(first.x, first.z, back), c1 = W.spills(last.x, last.z, fwd);
        const lo = at(first) - HALF + (c0 ? -OUT : INSET), hi = at(last) - HALF + 1 + (c1 ? OUT : -INSET);
        for (let k = s; k <= e; k++) {
          const fl = list[k], t0 = k === s ? lo : at(fl) - HALF, t1 = k === e ? hi : at(fl) - HALF + 1;
          fl.a0 = t0; fl.a1 = t1;
          this.falls.push(fl);
          // the sheet hangs just past the tile edge the water pours over
          const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * (0.5 + OUT);
          const b = pos.length / 3;
          for (const [t, y] of [[t0, fl.top], [t1, fl.top], [t0, fl.bottom], [t1, fl.bottom]]) {
            if (fl.dx) pos.push(line, y, t); else pos.push(t, y, line);
            along.push(t); tops.push(fl.top); rim.push(fl.rim ? 1 : 0);
            edge.push(c0 ? 99 : t - lo, c1 ? 99 : hi - t);
          }
          idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
        }
        s = e + 1;
      }
    }
    if (!this.falls.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 1));
    g.setAttribute('aTop', new THREE.Float32BufferAttribute(tops, 1));
    g.setAttribute('aEdge', new THREE.Float32BufferAttribute(edge, 2));
    g.setAttribute('aRim', new THREE.Float32BufferAttribute(rim, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, fallMat);
    m.frustumCulled = false;

    // spray: a few particles per fall
    const n = this.falls.length * 10, sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    sg.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(n), 1));
    const pts = new THREE.Points(sg, sprayMat);
    pts.frustumCulled = false;
    this.spray = { pts, state: Array.from({ length: n }, (_, i) => ({ l: Math.random(), f: Math.floor(i / 10), u: Math.random() - 0.5, s: Math.random() })) };
    this.group.add(pts);
    return m;
  }

  update(dt: number) {
    if (!this.spray) return;
    const pos = this.spray.pts.geometry.attributes.position as THREE.BufferAttribute, life = this.spray.pts.geometry.attributes.aLife as THREE.BufferAttribute;
    this.spray.state.forEach((p, i) => {
      const fl = this.falls[p.f];
      p.l += dt * (0.5 + (i % 5) * 0.08);
      if (p.l >= 1) { p.l = 0; p.u = Math.random() - 0.5; p.s = Math.random(); }
      const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * 0.55, mid = (fl.a0 + fl.a1) / 2, span = fl.a1 - fl.a0;
      const cx = fl.dx ? line : mid, cz = fl.dx ? mid : line, px = fl.dz !== 0 ? span : 0, pz = fl.dx !== 0 ? span : 0;
      // rim falls: mist drifting down and out; step falls: splash puffing up and out at the foot
      const y = fl.rim ? fl.top - p.l * 3.2 : fl.bottom + p.l * 0.35;
      const out = (fl.rim ? 0.08 + p.l * 0.35 : 0.05 + p.l * 0.3) + p.s * 0.1;
      pos.setXYZ(i, cx + px * p.u * 0.8 + fl.dx * out, y, cz + pz * p.u * 0.8 + fl.dz * out);
      life.setX(i, p.l);
    });
    pos.needsUpdate = life.needsUpdate = true;
  }
}

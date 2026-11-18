import * as THREE from 'three';
import { NOISE, toonMat, U } from '../render/shared';
import type { TileRect } from './regions';
import { DEPTH, DIRS, GN, HALF, K2, N, World } from './world';


/**
 * Waterfall sheets: columns of falling streaks, foam lip at the top; rim falls dissolve into the void.
 * Neighbouring falls over the same edge join into one sheet; only its free ends get a dark lip.
 */
const fallMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { uTime: U.uTime, uPPU: U.uPPU, uDeep: U.uWaterDeep, uMid: U.uWaterMid, uLight: U.uWaterShallow, uFoam: U.uFoamColor, uIce: U.uIce, uTint: U.uTint },
  vertexShader: `attribute float aAlong; attribute float aTop; attribute vec2 aEdge; attribute float aRim; attribute float aStyle; attribute float aHeight;
    varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim; varying float vStyle; varying float vHeight;
    void main(){ vAlong = aAlong; vTop = aTop; vEdge = aEdge; vRim = aRim; vStyle = aStyle; vHeight = aHeight;
      vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0); }`,
  fragmentShader: `${NOISE} varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim; varying float vStyle; varying float vHeight;
    uniform float uTime; uniform float uPPU; uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uLight; uniform vec3 uFoam; uniform float uIce; uniform vec3 uTint;
    void main(){
      float col = floor(vAlong * uPPU), below = vTop - vW.y, fallen = clamp(below / max(vHeight, 0.3), 0.0, 1.0);
      float sp = 1.1 + hash2(vec2(col, 1.0)) * 0.6, run = (vW.y + uTime * sp) * uPPU;
      // Ito-ochi (narrow falls): separate threads of water with the wet rock between them.
      // Nuno-ochi (wide falls): an unbroken veil over the lip that parts into ribbons as it falls.
      float strand = vStyle > 0.5 ? floor(col / 2.0) : floor(col / 3.0), sh = hash2(vec2(strand, 7.0));
      bool water = vStyle > 0.5 ? sh > 0.38 : below < 0.12 || fallen < 0.2 + sh * 1.1;
      // the falling water breaks up a little as it goes, in gaps that run down with it
      if (below > 0.1 && hash2(vec2(strand, floor(run / 7.0))) < 0.05 + 0.35 * fallen) water = false;
      if (!water) discard;
      float seg = hash2(vec2(col, floor(run / 3.0)));
      vec3 c = seg > 0.72 ? uLight : (seg < 0.22 ? uDeep : uMid);
      if (below < 4.0 / uPPU) c = uLight;                       // the smooth, glassy curve over the lip
      if (min(vEdge.x, vEdge.y) < 1.5 / uPPU) c = uDeep;       // dark lip only at a sheet's free ends
      if (below < 1.0 / uPPU) c = uFoam;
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
const SURFACE_CHUNK = 12, SURFACE_COLS = Math.ceil(N / SURFACE_CHUNK);

/** Water surfaces, and waterfalls wherever water pours over a drop or the island edge. */
export class Water {
  readonly group = new THREE.Group();
  private readonly mat = toonMat({ water: true });
  private readonly surfaces = new Map<number, THREE.Mesh>();
  private fallMesh: THREE.Mesh | null = null;
  private falls: Fall[] = [];
  private spray: { pts: THREE.Points; state: { l: number; f: number; u: number; s: number }[] } | null = null;

  constructor(private world: World) { this.build(); }

  build(areas?: readonly TileRect[]) {
    const chunks = new Set<number>();
    // Falls are few and cheap to rebuild, and an edit anywhere near water can start or end one.
    const rebuildFalls = true;
    areas ??= [[0, 0, N - 1, N - 1]];
    for (const [x0, z0, x1, z1] of areas) {
      for (let z = Math.floor(z0 / SURFACE_CHUNK); z <= Math.floor(z1 / SURFACE_CHUNK); z++) {
        for (let x = Math.floor(x0 / SURFACE_CHUNK); x <= Math.floor(x1 / SURFACE_CHUNK); x++) {
          chunks.add(z * SURFACE_COLS + x);
        }
      }
    }
    for (const chunk of chunks) {
      const old = this.surfaces.get(chunk);
      if (old) { this.group.remove(old); old.geometry.dispose(); this.surfaces.delete(chunk); }
      const x = (chunk % SURFACE_COLS) * SURFACE_CHUNK, z = Math.floor(chunk / SURFACE_COLS) * SURFACE_CHUNK;
      const mesh = this.buildSurface([x, z, Math.min(x + SURFACE_CHUNK, N) - 1, Math.min(z + SURFACE_CHUNK, N) - 1]);
      if (mesh) { this.surfaces.set(chunk, mesh); this.group.add(mesh); }
    }
    if (rebuildFalls) {
      if (this.fallMesh) { this.group.remove(this.fallMesh); this.fallMesh.geometry.dispose(); }
      if (this.spray) { this.group.remove(this.spray.pts); this.spray.pts.geometry.dispose(); this.spray = null; }
      this.fallMesh = this.buildFalls();
      if (this.fallMesh) this.group.add(this.fallMesh);
    }
  }

  /**
   * The water surface: a grid over every tile the water reaches, at the solved surface height (flat ponds,
   * sloping streams, steep falls). It reaches a little past the shore; the ground hides what lies above it, so
   * the shoreline is wherever water meets land. Depth (to the carved bed) drives shallow and foam colours.
   */
  private buildSurface([x0, z0, x1, z1]: TileRect) {
    const W = this.world, pos: number[] = [], shore: number[] = [], depth: number[] = [], flow: number[] = [], steep: number[] = [], foot: number[] = [], idx: number[] = [];
    const S = W.ws, G = W.G, M = W.wmask;
    /** Surface steepness at a sample (rise per unit), 0 where undefined. */
    const steepAt = (gx: number, gz: number) => {
      const nx = Math.min(GN - 1, gx + 1), px = Math.max(0, gx - 1), nz = Math.min(GN - 1, gz + 1), pz = Math.max(0, gz - 1);
      const sx = S[gz * GN + nx] - S[gz * GN + px], sz = S[nz * GN + gx] - S[pz * GN + gx];
      return Number.isNaN(sx + sz) ? 0 : Math.hypot(sx, sz) * K2 / 2;
    };
    for (let tz = z0; tz <= z1; tz++) for (let tx = x0; tx <= x1; tx++) {
      let any = false;
      for (let j = 0; j <= K2 && !any; j += 2) for (let i = 0; i <= K2; i += 2) if (M[(tz * K2 + j) * GN + tx * K2 + i] > 0.02 && !Number.isNaN(S[(tz * K2 + j) * GN + tx * K2 + i])) { any = true; break; }
      if (!any || !W.hasLand(tx, tz)) continue;
      const map: number[] = [];
      for (let j = 0; j <= K2; j++) for (let i = 0; i <= K2; i++) {
        const gx = tx * K2 + i, gz = tz * K2 + j, si = gz * GN + gx, y = S[si];
        if (Number.isNaN(y)) { map.push(-1); continue; }
        map.push(pos.length / 3);
        const [x, z] = W.edgePoint(gx / K2 - HALF, gz / K2 - HALF);
        pos.push(x, y, z);
        shore.push(1 - Math.min(1, Math.max(0, (y - G[si]) / 0.3)));
        depth.push(Math.max(0, y - G[si]));
        flow.push(W.wfx[si], W.wfz[si]);
        const st = steepAt(gx, gz);
        steep.push(st);
        // the foot of a fall: calm water within a few samples below a steep stretch froths
        let f = 0;
        if (st < 0.6) for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) {
          const qx = gx + dx, qz = gz + dz;
          if (qx < 0 || qz < 0 || qx >= GN || qz >= GN || Number.isNaN(S[qz * GN + qx]) || S[qz * GN + qx] < y + 0.3) continue;
          if (steepAt(qx, qz) > 0.6) f = Math.max(f, 1 - Math.hypot(dx, dz) / 4);
        }
        foot.push(f);
      }
      for (let j = 0; j < K2; j++) for (let i = 0; i < K2; i++) {
        const a = map[j * (K2 + 1) + i], b = map[j * (K2 + 1) + i + 1], c = map[(j + 1) * (K2 + 1) + i], d = map[(j + 1) * (K2 + 1) + i + 1];
        if (a < 0 || b < 0 || c < 0 || d < 0) continue;
        idx.push(a, c, b, b, c, d);
      }
    }
    if (!idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    g.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1));
    g.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
    g.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
    g.setAttribute('aSteep', new THREE.Float32BufferAttribute(steep, 1));
    g.setAttribute('aFoot', new THREE.Float32BufferAttribute(foot, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, this.mat);
    m.receiveShadow = true;
    return m;
  }

  private buildFalls() {
    const W = this.world;
    this.falls = [];
    // Every face water pours over, grouped by the line it hangs on. The water level is sampled
    // along the whole lip below; splitting on a tile's centre height opens seams between falls.
    const groups = new Map<string, Fall[]>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) for (let d = 0; d < 4; d++) {
      // Falls off the island's rim, and drops into lower water within it; each hangs a sheet over the edge.
      const rim = W.spills(tx, tz, d);
      if (!rim && !W.dropsInto(tx, tz, d)) continue;
      const [dx, dz] = DIRS[d];
      const ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5, inset = rim ? 0.02 : 0.14, wy = W.waterAt(ex - dx * inset, ez - dz * inset);
      const top = Math.round((Number.isNaN(wy) ? W.heightAt(ex - dx * 0.05, ez - dz * 0.05) : wy) * 64) / 64; // rounded: neighbours share a sheet
      const below = W.waterAt(ex + dx * 0.2, ez + dz * 0.2);
      const bottom = rim ? -DEPTH - 2.6 : Number.isNaN(below) ? W.heightAt(ex + dx * 0.2, ez + dz * 0.2) : below;
      if (!rim && top - bottom < 0.15) continue;
      const f: Fall = { x: tx, z: tz, d, dx, dz, top, bottom, rim, a0: 0, a1: 1 };
      const key = `${d}:${dx ? tx : tz}:${rim ? 1 : 0}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
    }
    const pos: number[] = [], along: number[] = [], tops: number[] = [], edge: number[] = [], rim: number[] = [], style: number[] = [], height: number[] = [], idx: number[] = [];
    const pours = (x: number, z: number, d: number, isRim: boolean) => isRim ? W.spills(x, z, d) : W.dropsInto(x, z, d);
    for (const list of groups.values()) {
      const at = (f: Fall) => (f.dx ? f.z : f.x);
      list.sort((a, b) => at(a) - at(b));
      // split into runs of consecutive tiles; each run is one continuous sheet
      for (let s = 0; s < list.length;) {
        let e = s;
        while (e + 1 < list.length && at(list[e + 1]) === at(list[e]) + 1) e++;
        const first = list[s], last = list[e], back = first.dx ? 3 : 1, fwd = first.dx ? 2 : 0; // DIRS: -z, +z / -x, +x
        // an outside corner (the end tile also pours sideways) meets the other sheet; a free end stops short
        const c0 = pours(first.x, first.z, back, first.rim), c1 = pours(last.x, last.z, fwd, first.rim);
        // a fall one tile wide drops in threads, a wider one as a veil
        const threads = e === s ? 1 : 0;
        const lo = at(first) - HALF + (c0 ? -OUT : INSET), hi = at(last) - HALF + 1 + (c1 ? OUT : -INSET);
        for (let k = s; k <= e; k++) {
          const fl = list[k], t0 = k === s ? lo : at(fl) - HALF, t1 = k === e ? hi : at(fl) - HALF + 1;
          fl.a0 = t0; fl.a1 = t1;
          this.falls.push(fl);
          // the sheet hangs just past the tile edge the water pours over
          const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * 0.5;
          const b = pos.length / 3;
          for (let j = 0; j <= K2; j++) {
            const t = t0 + (t1 - t0) * j / K2;
            const [ex, ez] = W.edgePoint(fl.dx ? line : t, fl.dx ? t : line);
            const inset = fl.rim ? 0.02 : 0.14;
            const waterY = W.waterAt((fl.dx ? line : t) - fl.dx * inset, (fl.dx ? t : line) - fl.dz * inset);
            const topAt = (Number.isFinite(waterY) ? waterY : fl.top) + 0.025, h = topAt - fl.bottom;
            // Bring the falling curtain in front of the face as it descends: off the rim it bows well out; inside
            // the island it arcs over the lip and falls just clear of the step. Its first row still meets the
            // water surface at the actual, varying lip height.
            const rows = fl.rim ? [[topAt, OUT], [topAt - 0.38, 0.27], [fl.bottom, 0.55]]
              : [[topAt, OUT], [topAt - Math.min(0.1, h * 0.25), OUT + 0.07], [topAt - h * 0.5, OUT + 0.12], [fl.bottom - 0.04, OUT + 0.15]];
            for (const [y, out] of rows) {
              pos.push(ex + fl.dx * out, y, ez + fl.dz * out);
              along.push(t); tops.push(topAt); rim.push(fl.rim ? 1 : 0); style.push(threads); height.push(fl.rim ? 3.6 : h);
              edge.push(c0 ? 99 : t - lo, c1 ? 99 : hi - t);
            }
          }
          const R = fl.rim ? 3 : 4;
          for (let j = 0; j < K2; j++) {
            const a = b + j * R;
            for (let band = 0; band < R - 1; band++) {
              const q = a + band;
              idx.push(q, q + 1, q + R, q + R, q + 1, q + R + 1);
            }
          }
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
    g.setAttribute('aStyle', new THREE.Float32BufferAttribute(style, 1));
    g.setAttribute('aHeight', new THREE.Float32BufferAttribute(height, 1));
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

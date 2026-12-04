import * as THREE from 'three';
import { MAX_RINGS, NOISE, U, hash3, toonMat } from '../render/shared';
import { TUNE } from '../tune';
import type { WaterContact } from './stonePierMesh';
import type { Mirrored } from './reflectMap';
import type { Season } from './seasons';
import { WIND_DIR } from './weather';
import { DIRS, GN, HALF, K2, N, type World } from './world';

const MAX_FLOAT = 420, MAX_KOI = 16;
/** Vertices per pad (nine wedges, one left out for the notch), per lotus flower (6 + 5 petals of two
 * triangles, a 4-sided seed head) and per iris clump (6 leaves, 2 eight-sided flowers). */
const PAD_VERTS = 27, LOTUS_VERTS = 78, IRIS_VERTS = 66;

/**
 * Petals and leaves floating on the water: 2-px sakura petals (gathered into rafts, hanaikada) and 3-px maple
 * leaves that turn slowly as they drift. `aInfo.x` is the kind, `aInfo.y` the shape frame plus how much shows.
 */
const floatMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute vec3 aCol; attribute vec2 aInfo; uniform float uPx; varying vec3 vCol; varying vec2 vInfo;
    void main(){ vCol = aCol; vInfo = aInfo; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = (aInfo.x > 0.5 ? 3.0 : 2.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying vec3 vCol; varying vec2 vInfo;
    void main(){
      float a = fract(vInfo.y);
      if (a < 0.02 || bayer4(gl_FragCoord.xy) > a) discard;
      int f = int(vInfo.y), mask;
      vec3 c = vCol;
      if (vInfo.x > 0.5) {
        ivec2 p = ivec2(floor(gl_PointCoord * 3.0));
        int masks[4] = int[4](186, 378, 189, 443); // plus, and three turns of a five-pointed leaf
        mask = masks[f]; if (((mask >> (p.x + p.y * 3)) & 1) == 0) discard;
        if (p == ivec2(1)) c *= 0.82; // the darker heart of the leaf
      } else {
        ivec2 p = ivec2(floor(gl_PointCoord * 2.0));
        int masks[4] = int[4](3, 5, 9, 1);
        mask = masks[f]; if (((mask >> (p.x + p.y * 2)) & 1) == 0) discard;
      }
      gl_FragColor = vec4(c * uTint, 1.0);
    }`,
  transparent: true, depthWrite: false,
});

/** Koi just under the surface: a flat fish whose tail sways, patterned per fish, seen through the water. */
const koiMat = new THREE.ShaderMaterial({
  uniforms: { uTime: U.uTime, uTint: U.uTint, uWater: U.uWaterMid },
  vertexShader: `attribute vec2 aLoc; attribute vec3 aKoi; uniform float uTime; varying vec2 vLoc; varying vec3 vKoi;
    void main(){ vLoc = aLoc; vKoi = aKoi; vec3 p = position;
      float tail = clamp(-aLoc.x, 0.0, 1.0);
      p.z += sin(uTime * (5.0 + 4.0 * aKoi.z) + aKoi.y * 6.283) * 0.03 * tail * tail;
      gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(p, 1.0); }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; uniform vec3 uWater; varying vec2 vLoc; varying vec3 vKoi;
    void main(){
      vec3 white = vec3(0.86, 0.84, 0.8), red = vec3(0.78, 0.16, 0.06), black = vec3(0.05, 0.05, 0.06);
      float n = vnoise(vLoc * vec2(2.6, 1.4) + vKoi.y * 17.0), m = vnoise(vLoc * vec2(3.4, 1.8) + vKoi.y * 5.0 + 3.0);
      int v = int(vKoi.x);
      vec3 c = white;
      if (v == 0) c = n > 0.5 ? red : white;                                    // kohaku: red on white
      else if (v == 1) c = m > 0.68 ? black : (n > 0.52 ? red : white);         // sanke: with black flecks
      else if (v == 2) c = vec3(0.86, 0.6, 0.18);                               // ogon: gold
      else if (v == 3) c = vec3(0.85, 0.34, 0.07);                              // orange
      else c = vLoc.y > 0.1 || vLoc.y < -0.1 ? vec3(0.62, 0.22, 0.08) : vec3(0.32, 0.4, 0.48); // asagi: blue back, red sides
      if (vLoc.x < -0.55) c = mix(c, white, 0.35);                              // pale, half-clear tail
      c = mix(c, uWater, 0.38);                                                 // seen through the water
      gl_FragColor = vec4(c * uTint, 1.0);
    }`,
});

/** The wake around a post standing in running water: a pillow of foam upstream, a dashed V trailing downstream. */
const wakeMat = new THREE.ShaderMaterial({
  uniforms: { uTime: U.uTime, uPPU: U.uPPU, uTint: U.uTint, uFoam: U.uFoamColor, uLight: U.uWaterShallow, uIce: U.uIce },
  vertexShader: `attribute vec2 aLoc; attribute float aSpeed; attribute float aRadius; varying vec2 vLoc; varying float vSpeed; varying float vRadius;
    void main(){ vLoc = aLoc; vSpeed = aSpeed; vRadius = aRadius; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `${NOISE} uniform float uTime; uniform float uPPU; uniform vec3 uTint; uniform vec3 uFoam; uniform vec3 uLight;
    varying vec2 vLoc; varying float vSpeed; varying float vRadius;
    void main(){
      vec2 l = (floor(vLoc * uPPU) + 0.5) / uPPU;
      float a = l.x, c = abs(l.y), r = vRadius, d = length(l), px = 1.0 / uPPU;
      vec3 col = vec3(-1.0);
      if (vSpeed < 0.0) {
        float wave = 0.025 + fract(uTime * 0.15 + hash2(vec2(floor(a * 3.0), 8.0))) * 0.09;
        if (l.y < 0.008 || abs(l.y - wave) > px * 0.65 || hash2(floor(vec2(a * 9.0, uTime * 0.35))) < 0.45) discard;
        gl_FragColor = vec4((uLight * 1.05 + 0.015) * uTint, 1.0); return;
      }
      if (a < 0.03 && d > r - px && d < r + 0.035) col = uFoam;                       // the pillow upstream
      float edge = r * 0.85 + a * 0.3;
      if (a > 0.0 && abs(c - edge) < px * (0.8 + a * 1.5) &&
          hash2(vec2(sign(l.y), floor((a - uTime * vSpeed) * uPPU / 3.0))) > 0.25 + a * 0.75) col = uLight * 1.2 + 0.04; // the V
      if (a > 0.02 && a < 0.4 && c < r && hash2(floor((l - vec2(uTime * vSpeed, 0.0)) * uPPU / 2.0)) > 0.82 + a * 0.4) col = uFoam; // eddies
      if (col.x < 0.0) discard;
      gl_FragColor = vec4(col * uTint, 1.0);
    }`,
  side: THREE.DoubleSide,
});

interface Floater { x: number; z: number; life: number; max: number; kind: number; frame: number; ph: number; stuck: number }
interface Koi { x: number; z: number; h: number; speed: number; tx: number; tz: number; wait: number; ph: number; variant: number }

const PETALS = ['#f4c6d2', '#e9a2b6', '#fbe2e9', '#df8ca5'].map((c) => new THREE.Color(c));
const LEAVES = ['#c4402a', '#d8622c', '#e39b38', '#a8302a', '#cf7a2e'].map((c) => new THREE.Color(c));

/**
 * Seasonal life on the water: petal rafts and drifting maple leaves carried by the current, lily pads with lotus
 * flowers on still water, irises along calm banks, koi in the ponds (rising now and then in a ring), rings from
 * rain, and wakes around bridge posts in running water. The season sets how much of each shows.
 */
export class WaterLife {
  readonly group = new THREE.Group();
  private S: Season | null = null;
  private t = 0;
  /** Water samples to put things on: world x, z, and flags (1 still, 2 deep enough for koi). */
  private spots: Float32Array = new Float32Array(0);
  private spotFlags: Uint8Array = new Uint8Array(0);
  private koiSpots: number[] = [];
  private nearTrees: number[][] = [[], []];
  private floaters: Floater[] = [];
  private raft = { x: 0, z: 0, left: 0 };
  private readonly floatPts: THREE.Points;
  private koi: Koi[] = [];
  private readonly koiMesh: THREE.InstancedMesh;
  private ringNext = 0;
  private pads: THREE.Mesh | null = null; private lotus: THREE.Mesh | null = null; private iris: THREE.Mesh | null = null; private pebbles: THREE.Mesh | null = null;
  private padCount = 0; private lotusRanks: number[] = []; private irisCount = 0;
  private wakes: THREE.Mesh | null = null;
  private readonly padMat = toonMat({ vertexColors: true });
  private readonly flowerMat = toonMat({ vertexColors: true, side: THREE.DoubleSide });
  private readonly pebbleMat = toonMat({ vertexColors: true, flat: true });

  constructor(private world: World) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(MAX_FLOAT * 3), 3));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(new Float32Array(MAX_FLOAT * 3), 3));
    g.setAttribute('aInfo', new THREE.Float32BufferAttribute(new Float32Array(MAX_FLOAT * 2), 2));
    this.floatPts = new THREE.Points(g, floatMat);
    this.floatPts.frustumCulled = false;
    this.koiMesh = new THREE.InstancedMesh(koiGeometry(), koiMat, MAX_KOI);
    this.koiMesh.frustumCulled = false;
    this.koiMesh.count = 0;
    this.koiMesh.geometry.setAttribute('aKoi', new THREE.InstancedBufferAttribute(new Float32Array(MAX_KOI * 3), 3));
    this.group.add(this.floatPts, this.koiMesh);
  }

  private wet(x: number, z: number) {
    const W = this.world;
    return W.wetAt(x, z) > 0.6 && Number.isFinite(W.waterAt(x, z));
  }
  private flowAt(x: number, z: number): [number, number] { const W = this.world; return [W.field(W.wfx, x, z), W.field(W.wfz, x, z)]; }
  /** Still, open water deep enough for koi to turn in. */
  private koiOk(x: number, z: number) {
    const W = this.world, y = W.waterAt(x, z);
    if (!Number.isFinite(y) || W.wetAt(x, z) < 0.9 || y - W.field(W.G, x, z) < 0.1) return false;
    const [fx, fz] = this.flowAt(x, z);
    return Math.hypot(fx, fz) < 0.35;
  }

  /** Re-read the water after it changed (and the trees petals and leaves fall from). */
  /** What the last build read (see sameAsBuilt). */
  private built = '';
  /**
   * Has nothing the spots, koi, plants and pebbles are worked out from changed since the last build? They read the
   * water, which is worked out from the land (its tiles), and the tiles about it, the trees by it and the tuning. Most
   * edits leave all of that as it was (a lantern, a house away from the water), and the build took tens of milliseconds.
   */
  private sameAsBuilt(trees: readonly Mirrored[]) {
    const W = this.world, box = W.waterBox;
    let h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    const mix = (a: ArrayLike<number>, from = 0, to = a.length) => {
      for (let i = from; i < to; i++) { h1 = Math.imul(h1 ^ a[i], 0x01000193); h2 = (Math.imul(h2, 31) + a[i]) | 0; }
    };
    for (const a of [W.h, W.land, W.surf, W.flow, W.bridge, W.bridgeKind, W.hint, W.canal, W.bund, new Uint32Array(W.hill.buffer, W.hill.byteOffset, W.hill.length)]) mix(a);
    // a building pins the ground under it, and pebbles keep off it: only where pebbles may lie (by the water)
    if (box) {
      const tx0 = Math.max(0, Math.floor(box[0] / K2) - 2), tx1 = Math.min(N - 1, Math.ceil(box[2] / K2) + 1);
      for (let tz = Math.max(0, Math.floor(box[1] / K2) - 2); tz <= Math.min(N - 1, Math.ceil(box[3] / K2) + 1); tz++) mix(W.pinned, tz * N + tx0, tz * N + tx1 + 1);
    }
    // (a tree counts only if what falls from it could reach the water)
    const near = box ? trees.filter((t) => t.x + t.r + 1 >= box[0] / K2 - HALF && t.x - t.r - 1 <= box[2] / K2 - HALF && t.z + t.r + 1 >= box[1] / K2 - HALF && t.z - t.r - 1 <= box[3] / K2 - HALF) : [];
    const key = `${h1 >>> 0}:${h2 >>> 0}|${box?.join(',')}|${near.map((t) => `${t.x},${t.z},${t.r},${t.kind}`).join(';')}|${JSON.stringify(TUNE.water)}`;
    if (key === this.built) return true;
    this.built = key;
    return false;
  }

  build(trees: readonly Mirrored[]) {
    if (this.sameAsBuilt(trees)) return;
    const W = this.world, S = W.ws, M = W.wmask, G = W.G;
    const spots: number[] = [], flags: number[] = [];
    this.koiSpots = [];
    for (let gz = 1; gz < GN - 1; gz += 2) for (let gx = 1; gx < GN - 1; gx += 2) {
      const i = gz * GN + gx, y = S[i];
      if (!(M[i] > 0.85) || Number.isNaN(y)) continue;
      // skip the steep faces under falls
      if (Math.abs(S[i + 1] - S[i - 1]) > 0.04 || Math.abs(S[i + GN] - S[i - GN]) > 0.04) continue;
      const still = Math.hypot(W.wfx[i], W.wfz[i]) < 0.25, deep = still && y - G[i] > 0.12 && M[i] > 0.95;
      if (deep) this.koiSpots.push(spots.length / 2);
      spots.push(gx / K2 - HALF, gz / K2 - HALF); flags.push((still ? 1 : 0) | (deep ? 2 : 0));
    }
    this.spots = Float32Array.from(spots); this.spotFlags = Uint8Array.from(flags);
    // spots below a sakura (petals) or a maple (leaves): what falls from a tree lands near it
    this.nearTrees = [[], []];
    for (let k = 0; k < flags.length; k++) {
      const x = spots[k * 2], z = spots[k * 2 + 1];
      for (const t of trees) {
        if ((t.kind !== 0 && t.kind !== 2) || Math.hypot(t.x - x, t.z - z) > t.r + 0.9) continue;
        this.nearTrees[t.kind === 0 ? 0 : 1].push(k);
        break;
      }
    }
    if (!this.floaters.length) this.floaters = Array.from({ length: MAX_FLOAT }, () => ({ x: 0, z: 0, life: 0, max: 0, kind: 0, frame: 0, ph: 0, stuck: 0 }));
    for (const f of this.floaters) if (!this.wet(f.x, f.z)) f.life = f.max; // respawn what the edit left dry
    this.placeKoi();
    this.buildPlants();
  }

  /** Bridge posts standing in the water, for the wakes. */
  setPosts(posts: readonly WaterContact[]) {
    const W = this.world;
    if (this.wakes) { this.group.remove(this.wakes); this.wakes.geometry.dispose(); this.wakes = null; }
    const pos: number[] = [], loc: number[] = [], speed: number[] = [], radius: number[] = [], idx: number[] = [];
    const seen = new Set<string>();
    for (const p of posts) {
      const key = `${p.x.toFixed(2)},${p.z.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const wet = (x: number, z: number) => Number.isFinite(W.waterAt(x, z)) && W.wetAt(x, z) > 0.3;
      const sample = p.outline?.find(q => wet(q.x, q.z)) ?? p, y = W.waterAt(sample.x, sample.z);
      if (!wet(sample.x, sample.z)) continue;
      const [fx, fz] = this.flowAt(sample.x, sample.z), fl = Math.hypot(fx, fz);
      if (p.outline) {
        // Short contact arcs hug the actual cutwater perimeter, including partially wet bank seats.
        // In still water these are restrained ripples; in a current the ordinary wake follows below.
        for (let i = 0; i < p.outline.length; i++) {
          const a = p.outline[i], c = p.outline[(i + 1) % p.outline.length];
          const ex = c.x - a.x, ez = c.z - a.z, length = Math.hypot(ex, ez), nx = ez / length, nz = -ex / length;
          const cx = (a.x + c.x) / 2, cz = (a.z + c.z) / 2;
          const outward = (cx - p.x) * nx + (cz - p.z) * nz > 0 ? 1 : -1;
          const count = Math.max(1, Math.ceil(length / 0.12));
          for (let k = 0; k < count; k++) {
            const from = length * k / count, to = length * (k + 1) / count, uMid = (from + to) / 2;
            if (!wet(a.x + ex * uMid / length + nx * outward * 0.06, a.z + ez * uMid / length + nz * outward * 0.06)) continue;
            const b = pos.length / 3;
            for (const [u, v] of [[from, 0.005], [to, 0.005], [from, 0.14], [to, 0.14]]) {
              pos.push(a.x + ex * u / length + nx * outward * v, y + 0.004, a.z + ez * u / length + nz * outward * v);
              loc.push(u, v); speed.push(-1); radius.push(0);
            }
            idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
          }
        }
      }
      if (fl < 0.2) continue;
      const ax = fx / fl, az = fz / fl;
      const outline = p.outline, r = outline ? Math.max(...outline.map(q => Math.abs(-(q.x - p.x) * az + (q.z - p.z) * ax))) + 0.025 : 0.085;
      const downstream = outline ? Math.max(...outline.map(q => (q.x - p.x) * ax + (q.z - p.z) * az)) : 0;
      const b = pos.length / 3, width = r + 0.37;
      for (const [a, c] of [[-0.2, -width], [0.95, -width], [-0.2, width], [0.95, width]]) {
        pos.push(p.x + ax * (a + downstream) - az * c, y + 0.004, p.z + az * (a + downstream) + ax * c);
        loc.push(a, c); speed.push(0.25 + fl * 0.5); radius.push(r);
      }
      idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
    }
    if (!idx.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aLoc', new THREE.Float32BufferAttribute(loc, 2));
    g.setAttribute('aSpeed', new THREE.Float32BufferAttribute(speed, 1));
    g.setAttribute('aRadius', new THREE.Float32BufferAttribute(radius, 1));
    g.setIndex(idx);
    this.wakes = new THREE.Mesh(g, wakeMat);
    this.wakes.frustumCulled = false;
    this.group.add(this.wakes);
  }

  setSeason(S: Season) {
    this.S = S;
    this.padMat.color.set(S.pad);
    this.showPlants();
  }

  /** A ring spreading from a point on the water (`size`: its final radius). */
  ring(x: number, z: number, size: number) {
    U.uRings.value[this.ringNext++ % MAX_RINGS].set(x, z, U.uTime.value, size);
  }

  // ---------- pads, lotus and irises ----------
  private buildPlants() {
    const W = this.world;
    for (const m of [this.pads, this.lotus, this.iris, this.pebbles]) if (m) { this.group.remove(m); m.geometry.dispose(); }
    this.pads = this.lotus = this.iris = this.pebbles = null;
    this.pebbles = this.buildPebbles();
    const padOk = (x: number, z: number) => {
      const y = W.waterAt(x, z);
      if (!Number.isFinite(y) || W.wetAt(x, z) < 0.95) return false;
      const d = y - W.field(W.G, x, z), [fx, fz] = this.flowAt(x, z);
      return d > 0.06 && Math.hypot(fx, fz) < 0.2;
    };
    // Lily pads gather in loose clusters on still water, clear of bridges.
    const pads: { x: number; z: number; r: number; rot: number; y: number; rank: number; tone: number; lotus: boolean }[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.isWater(tx, tz) || W.bridge[W.idx(tx, tz)] || hash3(tx, tz, 0, 901) > 0.5) continue;
      const r = (salt: number) => hash3(tx, tz, salt, 902);
      const cx = tx - HALF + 0.2 + 0.6 * r(1), cz = tz - HALF + 0.2 + 0.6 * r(2), n = 2 + Math.floor(r(3) * 5);
      for (let k = 0; k < n; k++) {
        const a = r(10 + k) * Math.PI * 2, dist = k === 0 ? 0 : 0.12 + 0.25 * r(20 + k), rad = 0.075 + 0.075 * r(30 + k);
        const x = cx + Math.cos(a) * dist, z = cz + Math.sin(a) * dist;
        if (!padOk(x, z) || ![0, 1, 2, 3].every((q) => padOk(x + Math.cos(q * 1.57) * rad, z + Math.sin(q * 1.57) * rad))) continue;
        if (pads.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + rad + 0.01)) continue;
        pads.push({ x, z, r: rad, rot: r(40 + k) * Math.PI * 2, y: W.waterAt(x, z) + 0.006, rank: r(50 + k), tone: 0.88 + 0.22 * r(60 + k), lotus: r(70 + k) < 0.3 && rad > 0.1 });
      }
    }
    pads.sort((a, b) => a.rank - b.rank);
    this.padCount = pads.length;
    if (pads.length) {
      const pos: number[] = [], col: number[] = [], nrm: number[] = [], SEG = 10;
      for (const p of pads) for (let s = 1; s < SEG; s++) { // segment 0 is the notch
        const a0 = p.rot + s / SEG * Math.PI * 2, a1 = p.rot + (s + 1) / SEG * Math.PI * 2;
        pos.push(p.x, p.y, p.z, p.x + Math.cos(a1) * p.r, p.y, p.z + Math.sin(a1) * p.r, p.x + Math.cos(a0) * p.r, p.y, p.z + Math.sin(a0) * p.r);
        const c = p.tone, e = p.tone * 0.86;
        col.push(c * 1.05, c * 1.05, c * 1.05, e, e, e, e, e, e);
        nrm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
      }
      this.pads = plantMesh(pos, col, nrm, this.padMat);
    }
    // Lotus flowers stand on some of the larger pads: two rings of pink petals around a yellow seed head.
    const lp: number[] = [], lc: number[] = [], ln: number[] = [];
    this.lotusRanks = [];
    const pink = new THREE.Color('#e7899f'), tip = new THREE.Color('#fbe6ec'), seed = new THREE.Color('#e8c75a');
    pads.forEach((p, rank) => {
      if (!p.lotus) return;
      this.lotusRanks.push(rank);
      const cx = p.x + Math.cos(p.rot + 2.5) * p.r * 0.3, cz = p.z + Math.sin(p.rot + 2.5) * p.r * 0.3, y = p.y + 0.01;
      for (const [count, reach, rise, turn] of [[6, 0.05, 0.035, 0], [5, 0.032, 0.055, 0.6]] as const) {
        for (let k = 0; k < count; k++) {
          const a = p.rot + turn + k / count * Math.PI * 2, w = Math.PI / count * 0.75;
          tri(lp, lc, ln, [cx, y, cz], [cx + Math.cos(a - w) * reach * 0.55, y + rise * 0.45, cz + Math.sin(a - w) * reach * 0.55], [cx + Math.cos(a) * reach, y + rise, cz + Math.sin(a) * reach], pink, pink, tip);
          tri(lp, lc, ln, [cx, y, cz], [cx + Math.cos(a) * reach, y + rise, cz + Math.sin(a) * reach], [cx + Math.cos(a + w) * reach * 0.55, y + rise * 0.45, cz + Math.sin(a + w) * reach * 0.55], pink, tip, pink);
        }
      }
      for (let k = 0; k < 4; k++) {
        const a = k / 4 * Math.PI * 2, b = (k + 1) / 4 * Math.PI * 2, ry = y + 0.03;
        tri(lp, lc, ln, [cx, ry + 0.006, cz], [cx + Math.cos(b) * 0.014, ry, cz + Math.sin(b) * 0.014], [cx + Math.cos(a) * 0.014, ry, cz + Math.sin(a) * 0.014], seed, seed, seed);
      }
    });
    if (lp.length) this.lotus = plantMesh(lp, lc, ln, this.flowerMat);
    // Irises along calm, low banks: a fan of sword leaves, one or two violet flowers held above them.
    const ip: number[] = [], ic: number[] = [], inr: number[] = [];
    const clumps: { x: number; z: number; rank: number; k: number }[] = [];
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) {
      if (!W.hasLand(tx, tz) || W.isWater(tx, tz) || W.isPath(tx, tz) || W.pinned[W.idx(tx, tz)] || W.bridge[W.idx(tx, tz)]) continue;
      DIRS.forEach(([dx, dz], d) => {
        const nx = tx + dx, nz = tz + dz;
        if (!W.isWater(nx, nz) || hash3(tx, tz, d, 911) > 0.4) return;
        const along = (hash3(tx, tz, d, 912) - 0.5) * 0.7, ex = tx - HALF + 0.5 + dx * 0.42 + Math.abs(dz) * along, ez = tz - HALF + 0.5 + dz * 0.42 + Math.abs(dx) * along;
        const wy = W.waterAt(ex + dx * 0.2, ez + dz * 0.2), [fx, fz] = this.flowAt(ex + dx * 0.2, ez + dz * 0.2);
        if (!Number.isFinite(wy) || Math.hypot(fx, fz) > 0.35 || W.groundAt(ex, ez) - wy > 0.22 || W.wetAt(ex, ez) > 0.7) return;
        clumps.push({ x: ex, z: ez, rank: hash3(tx, tz, d, 913), k: tx * 4 + tz * 197 + d });
      });
    }
    clumps.sort((a, b) => a.rank - b.rank);
    this.irisCount = clumps.length;
    const leaf = new THREE.Color('#4d7b3c'), leafTip = new THREE.Color('#79a356');
    const violet = [new THREE.Color('#5848a8'), new THREE.Color('#40378e'), new THREE.Color('#7a5fc0'), new THREE.Color('#e6e3f0')];
    for (const c of clumps) {
      const r = (salt: number) => hash3(c.k, salt, 0, 914), base = W.groundAt(c.x, c.z) - 0.01;
      const tops: [number, number, number][] = [];
      for (let b = 0; b < 6; b++) {
        const a = r(b) * Math.PI * 2, o = 0.015 + 0.04 * r(b + 10), h = 0.12 + 0.11 * r(b + 20), lean = 0.025 + 0.03 * r(b + 30);
        const bx = c.x + Math.cos(a) * o, bz = c.z + Math.sin(a) * o, px = -Math.sin(a) * 0.012, pz = Math.cos(a) * 0.012;
        const top: [number, number, number] = [bx + Math.cos(a) * lean, base + h, bz + Math.sin(a) * lean];
        tri(ip, ic, inr, [bx - px, base, bz - pz], [bx + px, base, bz + pz], top, leaf, leaf, leafTip, [0, 1, 0]);
        tops.push(top);
      }
      tops.sort((a, b) => b[1] - a[1]);
      const tint = violet[r(40) < 0.12 ? 3 : Math.floor(r(41) * 3)];
      for (let f = 0; f < 2; f++) {
        const [x, y, z] = tops[f], s = 0.026;
        const pts: [number, number, number][] = [[x + s, y, z], [x - s, y, z], [x, y + s * 0.9, z], [x, y - s * 0.7, z], [x, y, z + s], [x, y, z - s]];
        for (const [i, j, k] of [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3]]) tri(ip, ic, inr, pts[i], pts[j], pts[k], tint, tint, tint);
      }
    }
    if (ip.length) this.iris = plantMesh(ip, ic, inr, this.flowerMat);
    for (const m of [this.pads, this.lotus, this.iris, this.pebbles]) if (m) this.group.add(m);
    this.showPlants();
  }

  /**
   * Suhama: rounded pebbles laid along calm, gently sloping shores, as on the pebble beaches of stroll-garden
   * ponds; thickest at the waterline, thinning up the bank and down into the shallows.
   */
  private buildPebbles() {
    const W = this.world, S = W.ws, M = W.wmask, amount = Math.max(0, TUNE.water.pebbles);
    if (!amount) return null;
    const pos: number[] = [], col: number[] = [], nrm: number[] = [];
    const tones = ['#c9c5b8', '#a8a59c', '#8d8b85', '#d9d4c5', '#b4aa98', '#77787a'].map((c) => new THREE.Color(c));
    const ico = new THREE.IcosahedronGeometry(1, 0).toNonIndexed(), ip = ico.attributes.position, tmp = new THREE.Vector3(), n = new THREE.Vector3();
    const box = W.waterBox;
    if (!box || box[2] < box[0]) return null;
    for (let gz = Math.max(2, box[1] - 4); gz <= Math.min(GN - 3, box[3] + 4); gz++) for (let gx = Math.max(2, box[0] - 4); gx <= Math.min(GN - 3, box[2] + 4); gx++) {
      const i = gz * GN + gx, m = M[i];
      if (m < 0.18 || m > 0.85) continue;
      const tx = Math.min(N - 1, Math.floor(gx / K2)), tz = Math.min(N - 1, Math.floor(gz / K2)), t = W.idx(tx, tz);
      if (!W.hasLand(tx, tz) || W.isPath(tx, tz) || W.pinned[t] || W.bridge[t]) continue;
      // the water beside it: calm, and the bank rising gently out of it
      let level = NaN, flow = 0;
      for (let r = 1; r <= 3 && Number.isNaN(level); r++) for (const [dx, dz] of DIRS) {
        const j = (gz + dz * r) * GN + gx + dx * r;
        if (!Number.isNaN(S[j]) && M[j] > m) { level = S[j]; flow = Math.hypot(W.wfx[j], W.wfz[j]); break; }
      }
      if (Number.isNaN(level)) continue;
      const x0 = gx / K2 - HALF, z0 = gz / K2 - HALF, bank = W.bankKind(x0, z0);
      // a rocky bank: a few rough boulders at the waterline instead of pebbles
      if (bank.rock > 0.5) {
        if (hash3(gx, gz, 0, 950) > 0.05 * amount) continue;
        const r = (salt: number) => hash3(gx, gz, 1, 950 + salt), size = 0.07 + 0.07 * r(1);
        const x = x0 + (r(2) - 0.5) / K2, z = z0 + (r(3) - 0.5) / K2, y = Math.max(level - size * 0.3, W.groundAt(x, z) - size * 0.4);
        const c = tones[5 - Math.floor(r(4) * 2)], turn = r(5) * Math.PI, cs = Math.cos(turn), sn = Math.sin(turn);
        for (let v = 0; v < ip.count; v++) {
          tmp.fromBufferAttribute(ip, v);
          const lx = tmp.x * size * 1.2, lz = tmp.z * size;
          pos.push(x + lx * cs - lz * sn, y + tmp.y * size * 0.75, z + lx * sn + lz * cs);
          col.push(c.r * 0.85, c.g * 0.85, c.b * 0.85);
          n.copy(tmp).normalize(); nrm.push(n.x, n.y, n.z);
        }
        continue;
      }
      if (bank.mud > 0.5 || flow > 0.35 || W.G[i] - level > 0.16) continue; // mud has reeds, not pebbles
      if (W.slopeAt(x0, z0) > 0.7) continue;
      // densest along the waterline itself
      const near = 1 - Math.abs(m - 0.5) / 0.35;
      for (let k = 0; k < 2; k++) {
        const r = (salt: number) => hash3(gx, gz, k, 930 + salt);
        if (r(0) > amount * (0.2 + 0.45 * near)) continue;
        const x = x0 + (r(1) - 0.5) / K2, z = z0 + (r(2) - 0.5) / K2, size = 0.036 + 0.04 * r(3) * r(3), flat = 0.4 + 0.2 * r(4);
        const y = W.groundAt(x, z) + size * flat * 0.3, c = tones[Math.floor(r(5) * tones.length)], tone = 0.92 + 0.16 * r(6);
        const turn = r(7) * Math.PI, cs = Math.cos(turn), sn = Math.sin(turn), sx = size * (1 + 0.35 * r(8));
        for (let v = 0; v < ip.count; v++) {
          tmp.fromBufferAttribute(ip, v);
          const lx = tmp.x * sx, lz = tmp.z * size;
          pos.push(x + lx * cs - lz * sn, y + tmp.y * size * flat, z + lx * sn + lz * cs);
          col.push(c.r * tone, c.g * tone, c.b * tone);
          n.copy(tmp).normalize(); nrm.push(n.x, n.y, n.z);
        }
      }
    }
    ico.dispose();
    return pos.length ? plantMesh(pos, col, nrm, this.pebbleMat) : null;
  }

  /** How many pads, lotus flowers and irises show: each list is in random order, so the season trims its tail. */
  private showPlants() {
    const S = this.S;
    if (!S) return;
    const shown = Math.round(S.pads * this.padCount);
    if (this.pads) this.pads.geometry.setDrawRange(0, shown * PAD_VERTS);
    if (this.lotus) {
      let k = 0;
      while (k < this.lotusRanks.length && this.lotusRanks[k] < shown) k++;
      this.lotus.geometry.setDrawRange(0, Math.round(k * S.lotus) * LOTUS_VERTS);
    }
    if (this.iris) this.iris.geometry.setDrawRange(0, Math.round(S.iris * this.irisCount) * IRIS_VERTS);
  }

  // ---------- koi ----------
  private placeKoi() {
    const k = this.koiSpots.length, want = Math.min(MAX_KOI, Math.round(k / 40));
    // keep the fish that are still in good water; add or drop the rest
    this.koi = this.koi.filter((f) => this.koiOk(f.x, f.z)).slice(0, want);
    const attr = this.koiMesh.geometry.getAttribute('aKoi') as THREE.InstancedBufferAttribute;
    while (this.koi.length < want) {
      const s = this.koiSpots[Math.floor(Math.random() * k)], x = this.spots[s * 2], z = this.spots[s * 2 + 1];
      const v = Math.random();
      this.koi.push({ x, z, h: Math.random() * 6.283, speed: 0.1, tx: x, tz: z, wait: 0, ph: Math.random(), variant: v < 0.35 ? 0 : v < 0.55 ? 1 : v < 0.7 ? 2 : v < 0.88 ? 3 : 4 });
    }
    this.koi.forEach((f, i) => attr.setXYZ(i, f.variant, f.ph, 0.5));
    attr.needsUpdate = true;
  }

  private koiTarget(f: Koi) {
    for (let tries = 0; tries < 8; tries++) {
      const a = Math.random() * 6.283, d = 0.4 + Math.random() * 1.4, x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
      let ok = true;
      for (let s = 1; s <= 6 && ok; s++) ok = this.koiOk(f.x + (x - f.x) * s / 6, f.z + (z - f.z) * s / 6);
      if (ok) { f.tx = x; f.tz = z; return; }
    }
    f.tx = f.x; f.tz = f.z; f.wait = 1 + Math.random() * 2;
  }

  // ---------- each frame ----------
  /** `wind` drifts what floats on still water; `px` = render pixels per art pixel. */
  update(dt: number, wind: number, rain: number, px: number) {
    this.t += dt;
    U.uRain.value = rain * (1 - U.uIce.value);
    floatMat.uniforms.uPx.value = px;
    const S = this.S, W = this.world;
    if (!S || !this.spots.length) { this.floatPts.visible = false; this.koiMesh.count = 0; return; }

    // petals and leaves
    const amount = Math.max(S.petals, S.momiji), wantKind = S.petals >= S.momiji ? 0 : 1;
    const area = this.spots.length / 2 / 16; // tiles of open water
    const active = Math.min(MAX_FLOAT, Math.round(amount * Math.min(MAX_FLOAT, area * (wantKind ? 1.6 : 7))));
    this.floatPts.visible = active > 0;
    const pos = this.floatPts.geometry.attributes.position as THREE.BufferAttribute;
    const col = this.floatPts.geometry.attributes.aCol as THREE.BufferAttribute, info = this.floatPts.geometry.attributes.aInfo as THREE.BufferAttribute;
    // the wind pushes them across still water toward the lee shore (slowly veering a little, so the rafts shift)
    const veer = Math.sin(this.t * 0.013) * 0.35, ca = Math.cos(veer), sa = Math.sin(veer);
    const bx = (WIND_DIR[0] * ca - WIND_DIR[1] * sa) * 0.03 * wind, bz = (WIND_DIR[0] * sa + WIND_DIR[1] * ca) * 0.03 * wind;
    for (let i = 0; i < active; i++) {
      const f = this.floaters[i];
      f.life += dt;
      if (f.life >= f.max) this.spawnFloater(f, i, wantKind);
      const [fx, fz] = this.flowAt(f.x, f.z), fl = Math.hypot(fx, fz), still = Math.max(0, 1 - fl * 3);
      const wander = 0.03 * still;
      const vx = fx * 0.55 + (bx + Math.sin(this.t * 0.31 + f.ph * 6.283) * wander) * still;
      const vz = fz * 0.55 + (bz + Math.cos(this.t * 0.27 + f.ph * 5.1) * wander) * still;
      let nx = f.x + vx * dt, nz = f.z + vz * dt;
      if (!this.wet(nx, nz)) {
        if (this.wet(nx, f.z)) nz = f.z; else if (this.wet(f.x, nz)) nx = f.x; else { nx = f.x; nz = f.z; }
        // pressed against the brink by running water: it goes over the island's edge
        if (fl > 0.3) { f.stuck += dt; if (f.stuck > 0.8 && f.max - f.life > 0.6) f.life = f.max - 0.6; }
      } else f.stuck = 0;
      f.x = nx; f.z = nz;
      if (f.kind === 1 && fl > 0.2) f.frame = Math.floor(this.t * 0.5 + f.ph * 4) % 4;
      const fade = Math.min(1, f.life / 1.5, (f.max - f.life) / 0.6);
      const y = W.waterAt(f.x, f.z);
      pos.setXYZ(i, f.x, Number.isFinite(y) ? y + 0.005 : -999, f.z);
      info.setXY(i, f.kind, f.frame + Math.max(0, Math.min(0.999, fade)) * (U.uIce.value > 0.5 ? 0 : 1));
      const c = (f.kind ? LEAVES : PETALS)[Math.floor(f.ph * 97) % (f.kind ? LEAVES.length : PETALS.length)];
      col.setXYZ(i, c.r, c.g, c.b);
    }
    this.floatPts.geometry.setDrawRange(0, active);
    pos.needsUpdate = col.needsUpdate = info.needsUpdate = true;

    // koi: glide toward a chosen spot, turning gently; pause; now and then rise to the surface in a ring
    const shownKoi = Math.round(S.koi * this.koi.length);
    this.koiMesh.count = shownKoi;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (let i = 0; i < shownKoi; i++) {
      const f = this.koi[i];
      if (f.wait > 0) { f.wait -= dt; f.speed = Math.max(0.02, f.speed - dt * 0.1); }
      else {
        const dx = f.tx - f.x, dz = f.tz - f.z, dist = Math.hypot(dx, dz);
        if (dist < 0.15) { if (Math.random() < 0.4) f.wait = 0.8 + Math.random() * 2.5; this.koiTarget(f); }
        else {
          let turn = Math.atan2(dz, dx) - f.h;
          turn = Math.atan2(Math.sin(turn), Math.cos(turn));
          f.h += Math.max(-1.4 * dt, Math.min(1.4 * dt, turn));
          f.speed += ((Math.abs(turn) > 1 ? 0.06 : 0.16 + 0.06 * Math.sin(this.t * 0.7 + f.ph * 9)) - f.speed) * Math.min(1, dt * 1.5);
        }
      }
      const nx = f.x + Math.cos(f.h) * f.speed * dt, nz = f.z + Math.sin(f.h) * f.speed * dt;
      if (this.koiOk(nx + Math.cos(f.h) * 0.14, nz + Math.sin(f.h) * 0.14)) { f.x = nx; f.z = nz; } else { f.h += dt * 2.5; this.koiTarget(f); }
      if (Math.random() < dt * 0.025) this.ring(f.x + Math.cos(f.h) * 0.12, f.z + Math.sin(f.h) * 0.12, 0.2 + Math.random() * 0.08);
      const y = W.waterAt(f.x, f.z);
      q.setFromAxisAngle(up, -f.h);
      m.compose(p.set(f.x, (Number.isFinite(y) ? y : 0) + 0.002, f.z), q, one);
      this.koiMesh.setMatrixAt(i, m);
    }
    this.koiMesh.instanceMatrix.needsUpdate = true;
  }

  private spawnFloater(f: Floater, i: number, kind: number) {
    const n = this.spots.length / 2;
    f.kind = kind; f.life = 0; f.stuck = 0; f.ph = Math.random();
    f.max = kind ? 25 + Math.random() * 25 : 30 + Math.random() * 40;
    f.frame = Math.floor(Math.random() * 4);
    // petals land in rafts: several in a row start from one spot, then a new raft begins
    if (kind === 0 && this.raft.left > 0) {
      this.raft.left--;
      f.x = this.raft.x + (Math.random() - 0.5) * 0.16; f.z = this.raft.z + (Math.random() - 0.5) * 0.16;
      if (!this.wet(f.x, f.z)) { f.x = this.raft.x; f.z = this.raft.z; }
      return;
    }
    const near = this.nearTrees[kind];
    let s = near.length && Math.random() < 0.65 ? near[Math.floor(Math.random() * near.length)] : Math.floor(Math.random() * n);
    // they gather where the water is calm
    if (!(this.spotFlags[s] & 1) && Math.random() < 0.5) s = Math.floor(Math.random() * n);
    f.x = this.spots[s * 2] + (Math.random() - 0.5) * 0.2; f.z = this.spots[s * 2 + 1] + (Math.random() - 0.5) * 0.2;
    if (!this.wet(f.x, f.z)) { f.x = this.spots[s * 2]; f.z = this.spots[s * 2 + 1]; }
    if (kind === 0) this.raft = { x: f.x, z: f.z, left: 4 + Math.floor(Math.random() * 9) };
    // a leaf settling on calm water sends out a small ring (not at the start, when they all appear at once)
    else if (this.t > 2 && (this.spotFlags[s] & 1) && i % 3 === 0) this.ring(f.x, f.z, 0.1);
  }
}

/** A koi seen from above, nose along +x: a tapering body and a forked tail. `aLoc.x` runs 1 (nose) to −1 (tail). */
function koiGeometry() {
  const L = 0.15;
  const outline: [number, number][] = [[1, 0], [0.75, 0.22], [0.3, 0.3], [-0.2, 0.2], [-0.55, 0.08], [-1, 0.28], [-0.85, 0], [-1, -0.28], [-0.55, -0.08], [-0.2, -0.2], [0.3, -0.3], [0.75, -0.22]];
  const pos: number[] = [], loc: number[] = [];
  const c: [number, number] = [0.1, 0];
  for (let k = 0; k < outline.length; k++) {
    const a = outline[k], b = outline[(k + 1) % outline.length];
    for (const [x, y] of [c, b, a]) { pos.push(x * L, 0, y * L); loc.push(x, y); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aLoc', new THREE.Float32BufferAttribute(loc, 2));
  return g;
}

type V3 = [number, number, number];
/** One triangle with its colours; the normal is the face's (or the one given, e.g. straight up for leaves). */
function tri(pos: number[], col: number[], nrm: number[], a: V3, b: V3, c: V3, ca: THREE.Color, cb: THREE.Color, cc: THREE.Color, n?: V3) {
  pos.push(...a, ...b, ...c);
  col.push(ca.r, ca.g, ca.b, cb.r, cb.g, cb.b, cc.r, cc.g, cc.b);
  if (!n) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; } // light them as if from above, whichever way they wind
    const l = Math.hypot(nx, ny, nz) || 1;
    n = [nx / l, ny / l, nz / l];
  }
  nrm.push(...n, ...n, ...n);
}

function plantMesh(pos: number[], col: number[], nrm: number[], mat: THREE.Material) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  const m = new THREE.Mesh(g, mat);
  m.receiveShadow = true;
  return m;
}

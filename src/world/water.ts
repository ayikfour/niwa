import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NOISE, hash3, toonMat, U } from '../render/shared';
import type { TileRect } from './regions';
import { DEPTH, DIRS, GN, HALF, K2, N, World } from './world';


/**
 * Waterfall sheets: columns of falling streaks, foam lip at the top; rim falls dissolve into the void.
 * Neighbouring falls over the same edge join into one sheet; only its free ends get a dark lip.
 */
const fallMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { uTime: U.uTime, uPPU: U.uPPU, uDeep: U.uWaterDeep, uMid: U.uWaterMid, uLight: U.uWaterShallow, uFoam: U.uFoamColor, uIce: U.uIce, uTint: U.uTint,
    uSettleMap: U.uSettleMap, uSettleOn: U.uSettleOn, uSettleSpan: U.uSettleSpan },
  vertexShader: `uniform sampler2D uSettleMap; uniform float uSettleOn; uniform vec2 uSettleSpan; attribute float aAlong; attribute float aTop; attribute vec2 aEdge; attribute float aRim; attribute float aStyle; attribute float aHeight; attribute float aLayer; attribute float aDensity; attribute vec2 aGap;
    varying vec2 vGap; varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim; varying float vStyle; varying float vHeight; varying float vLayer; varying float vDensity;
    void main(){ vAlong = aAlong; vTop = aTop; vEdge = aEdge; vRim = aRim; vStyle = aStyle; vHeight = aHeight; vLayer = aLayer; vDensity = aDensity; vGap = aGap;
      vW = (modelMatrix * vec4(position, 1.0)).xyz;
      // rides land rising into place (as the water surface does; see toonMat's settle), drawn moved while its
      // pattern keeps to where it will stand
      vec3 at = vW; if (uSettleOn > 0.5) at.y += min(texture2D(uSettleMap, (vW.xz + uSettleSpan.x) / uSettleSpan.y).r, 0.0);
      gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0); }`,
  fragmentShader: `${NOISE} varying vec3 vW; varying float vAlong; varying float vTop; varying vec2 vEdge; varying float vRim; varying float vStyle; varying float vHeight; varying float vLayer; varying float vDensity; varying vec2 vGap;
    uniform float uTime; uniform float uPPU; uniform vec3 uDeep; uniform vec3 uMid; uniform vec3 uLight; uniform vec3 uFoam; uniform float uIce; uniform vec3 uTint;
    void main(){
      // vStyle: 2 or more a stepped fall coming down in that many steps. vDensity: how much water this part of
      // the lip carries, from separate threads with the wet rock between (ito-ochi) to an unbroken veil (nuno-ochi).
      // a rock in the fall: no water from its top to its foot (it closes again below), a splash on a low rock's top
      if (vW.y < vGap.x && vW.y > vGap.y) discard;
      bool onRock = vGap.x > -1e3 && vW.y >= vGap.x && vW.y < vGap.x + 2.5 / uPPU;
      // surges: now and then the water swells, and the swell runs down the curtain
      float surge = pow(0.5 + 0.5 * sin(uTime * 0.9 - (vTop - vW.y) * 1.6 + vAlong * 0.8 + 2.0 * sin(uTime * 0.11 + vAlong * 0.3)), 8.0);
      float dens = min(1.0, vDensity + 0.3 * surge);
      bool threads = dens < 0.45;
      float steps = vStyle > 1.5 ? vStyle : 1.0, stepH = max(vHeight, 0.3) / steps;
      float col = floor(vAlong * uPPU), drop = vTop - vW.y, below = drop - floor(max(drop, 0.0) / stepH) * stepH;
      float fallen = clamp(below / stepH, 0.0, 1.0);
      float sp = 1.1 + hash2(vec2(col, 1.0)) * 0.6, run = (vW.y + uTime * sp) * uPPU;
      // Ito-ochi (narrow falls): separate threads of water with the wet rock between them.
      // Nuno-ochi (wide falls): an unbroken veil over the lip that parts into ribbons as it falls.
      // Tsutai-ochi (stepped): the veil comes down in steps, gathering again on each ledge before the next.
      // the sheet behind is denser and darker, its strands not lined up with the front ones: the fall has depth
      bool back = vLayer < 0.5;
      float strand = threads ? floor(col / 2.0) : floor(col / 3.0), sh = hash2(vec2(strand, back ? 19.0 : 7.0));
      // the thinner the water, the more strands are dry, the rock showing between them
      float dry = clamp(0.66 - dens, 0.0, 0.62) * (back ? 0.65 : 1.0);
      bool water = sh >= dry && (threads || below < 0.12 || fallen < (back ? 0.55 : 0.2) + (sh - dry) * 1.1 + (dens - 0.45) * 0.6);
      // the falling water breaks up a little as it goes, in gaps that run down with it (more where it's thin)
      if (below > 0.1 && hash2(vec2(strand + (back ? 31.0 : 0.0), floor(run / 7.0))) < (back ? 0.02 + 0.15 * fallen : 0.05 + 0.35 * fallen) * (1.4 - 0.6 * dens)) water = false;
      if (!water) discard;
      float seg = hash2(vec2(col, floor(run / 3.0)));
      vec3 c = seg > 0.72 ? uLight : (seg < 0.22 ? uDeep : uMid);
      if (back) c = seg > 0.8 ? uMid : uDeep;
      // broad lit swells across the front, where the water bulges as it falls
      else if (vnoise(vec2(vAlong * 2.2 + 1.7, 4.0)) > 0.62 - 0.12 * dens && seg > 0.35) c = mix(c, uLight, 0.3 + 0.35 * dens); // heavy water swells and catches the light
      if (below < 4.0 / uPPU) c = uLight;                       // the smooth, glassy curve over the lip (each lip)
      if (min(vEdge.x, vEdge.y) < 1.5 / uPPU) c = uDeep;       // dark lip only at a sheet's free ends
      if (!back && surge > 0.4) c = mix(c, uLight, 0.4 * surge); // a surge passing, brighter and fuller
      if (below < (1.0 + 2.0 * surge) / uPPU || onRock) c = uFoam;
      // white water where it lands: on each ledge of a stepped fall, and in the pool at the foot of the others
      if (vRim < 0.5 && stepH - below < 2.5 / uPPU) c = uFoam;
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

/** Mist rising from below a fall off the rim: big soft puffs, dithered thin, that swell and fade as they climb. */
const mistMat = new THREE.ShaderMaterial({
  uniforms: { uTint: U.uTint, uPx: { value: 1 } },
  vertexShader: `attribute float aLife; uniform float uPx; varying float vLife;
    void main(){ vLife = aLife; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_PointSize = (9.0 + aLife * 16.0) * uPx; }`,
  fragmentShader: `${NOISE} uniform vec3 uTint; varying float vLife;
    void main(){
      vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0;
      float a = 0.42 * sin(3.1416 * vLife) * (1.0 - r);
      if (r > 1.0 || bayer4(gl_FragCoord.xy) > a) discard;
      gl_FragColor = vec4(vec3(0.84, 0.88, 0.92) * uTint, 1.0);
    }`,
  transparent: true, depthWrite: false,
});

/** How strongly a rainbow shows in the mist under falls off the rim (set each frame from the sun; 0 = none). */
export const RAINBOW = { value: 0 };
/** A rainbow: a pixel arc of six two-pixel bands, dithered faint, facing the camera, fading toward its feet. */
const rainbowMat = new THREE.ShaderMaterial({
  uniforms: { uRainbow: RAINBOW, uPPU: U.uPPU },
  vertexShader: `attribute vec2 aCorner; attribute float aRadius; varying vec2 vLocal; varying float vR;
    void main(){
      vec3 camR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), camU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      vLocal = aCorner; vR = aRadius;
      gl_Position = projectionMatrix * viewMatrix * vec4(position + camR * aCorner.x + camU * aCorner.y, 1.0);
    }`,
  fragmentShader: `${NOISE} uniform float uRainbow; uniform float uPPU; varying vec2 vLocal; varying float vR;
    void main(){
      vec2 p = (floor(vLocal * uPPU) + 0.5) / uPPU;
      float band = (length(p) - vR) * uPPU / 2.0; // two art pixels per colour
      if (uRainbow < 0.01 || p.y < 0.0 || band < 0.0 || band >= 6.0) discard;
      vec3 cols[6] = vec3[6](vec3(0.82, 0.3, 0.24), vec3(0.9, 0.58, 0.26), vec3(0.92, 0.86, 0.42), vec3(0.45, 0.76, 0.45), vec3(0.4, 0.55, 0.86), vec3(0.58, 0.44, 0.78));
      float a = uRainbow * 0.55 * smoothstep(0.0, 0.45, p.y / vR);
      if (bayer4(gl_FragCoord.xy) > a) discard;
      gl_FragColor = vec4(cols[int(band)], 1.0);
    }`,
  transparent: true, depthWrite: false,
});

/** A surge (0..1) arriving at the lip of a fall at `along` (the water swells now and then, a little differently
 * along each fall); the shader carries the same swell down the curtain. */
const surgeAt = (t: number, along: number, drop = 0) =>
  Math.pow(0.5 + 0.5 * Math.sin(t * 0.9 - drop * 1.6 + along * 0.8 + 2 * Math.sin(t * 0.11 + along * 0.3)), 8);

interface Fall { x: number; z: number; d: number; dx: number; dz: number; top: number; bottom: number; rim: boolean; a0: number; a1: number; steps: number; brink: number }
/** How far a sheet hangs past the tile edge; free ends stop short of the tile corner by INSET. */
const OUT = 0.03, INSET = 0.06;
/**
 * Where a fall within the island actually breaks, as an offset (along the flow) from the tile edge at (x, z):
 * the land's edge wander moves the brink up to about half a tile either way. It's where the water surface
 * drops most, near the edge; 0 if there's no clear drop there.
 */
export function brinkOffset(W: World, x: number, z: number, dx: number, dz: number) {
  let best = 0.05, at = 0;
  for (let s = -0.6; s <= 0.6; s += 1 / 32) {
    const a = W.waterAt(x + dx * s, z + dz * s), b = W.waterAt(x + dx * (s + 1 / 16), z + dz * (s + 1 / 16));
    if (a - b > best) { best = a - b; at = s + 1 / 32; }
  }
  return at;
}
/** The rock buttresses splitting falls: wet dark stone, mossy where water doesn't run over the top. */
const ROCK_MAT = toonMat({ vertexColors: true, flat: true, side: THREE.DoubleSide, settle: 'rising' });
const ROCK_WET = new THREE.Color('#3d4443'), ROCK_FACE = new THREE.Color('#545b58'), ROCK_MOSS = new THREE.Color('#506b3c');

/** A rock in a fall: `t` its centre along the edge, `w` its half-width; `depth` how far below the lip it juts out
 * of the face (0 = at the lip itself) and `len` how far down it reaches (99 = all the way). */
interface Rock { t: number; w: number; depth: number; len: number }

/**
 * Rocks breaking up a long fall: tiles along its edge (by their place on the edge line, so lengthening a fall
 * doesn't shuffle them) that pass a hash, clear of both ends and of each other. Off the rim most jut out of the
 * face at different heights down it: the curtain is whole above, splashes on the rock and parts around it, and
 * stays split for a way below it before it closes again; now and then one sits at the lip, splitting the fall
 * from the top. Within the island a fall is short, so its rocks run from the lip to the pool. Falls under three tiles
 * wide stay whole.
 */
function splitRocks(f: Fall, width: number, lo: number, hi: number) {
  const out: Rock[] = [];
  if (width < 3) return out;
  const line = f.dx ? f.x : f.z, salt = f.rim ? 811 : 812;
  let last = -Infinity;
  for (let i = Math.ceil(lo + HALF); i < hi + HALF; i++) {
    const r = (k: number) => hash3(line, i, f.d * 8 + k, salt);
    const t = i - HALF + 0.25 + 0.5 * r(1), w = (f.rim ? 0.15 : 0.11) + 0.1 * r(2);
    if (r(0) > (f.rim ? 0.55 : 0.42) || t - lo < 1.1 || hi - t < 1.1 || t - last < (f.rim ? 1.5 : 2)) continue;
    if (!f.rim) out.push({ t, w, depth: 0, len: 99 });
    // off the rim most rocks stand out of the face at some height down it, so each fall splits at its own height;
    // now and then one sits at the lip itself
    else if (r(3) < 0.22) out.push({ t, w, depth: 0, len: r(4) < 0.5 ? 99 : 1.4 + 1.6 * r(5) });
    // (within the part of the fall that shows before it dissolves into the clouds)
    else out.push({ t, w: w * 1.5, depth: 0.2 + 1.3 * r(5), len: 0.45 + 0.4 * r(4) });
    last = t;
  }
  return out;
}

/** Where a rock is: on the (warped) lip line, its top and bottom heights, how far it juts out, and the slice of
 * the curtain it cuts out (from `gapTop` down to `gapBottom`). */
function rockSpan(W: World, fl: Fall, r: Rock) {
  const q = (k: number) => hash3(Math.round(r.t * 64), fl.d, k, 813);
  const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * 0.5;
  let nx = fl.dx ? line : r.t, nz = fl.dx ? r.t : line;
  if (!fl.rim) { const o = brinkOffset(W, nx, nz, fl.dx, fl.dz); nx += fl.dx * o; nz += fl.dz * o; }
  const [ex, ez] = W.edgePoint(nx, nz), wy = W.waterAt(nx - fl.dx * 0.1, nz - fl.dz * 0.1), lip = Number.isFinite(wy) ? wy : fl.top;
  const atLip = r.depth === 0;
  const top = atLip ? lip + 0.06 + 0.07 * q(1) : lip - r.depth;
  const bottom = !fl.rim ? fl.bottom - 0.25 : r.len >= 99 ? -DEPTH - 1.4 : top - r.len;
  // a rock lower down must stand out past the curtain arcing over it
  const reach = (fl.rim ? 0.3 : 0.2) + 0.1 * q(3) + (atLip ? 0 : 0.32 * Math.sqrt(r.depth));
  // below a rock the parted water stays apart for a while, closing in a V (longest behind its middle)
  const tail = fl.rim && r.len < 99 ? 0.5 + 0.6 * q(5) : 0;
  return { q, ex, ez, top, bottom, atLip, reach, tail, gapTop: atLip ? lip + 1 : top + 0.01, gapBottom: bottom + 0.03 };
}

/** A rock buttress in a fall: at the lip it sits a little proud of the water and reaches back upstream into the
 * stream (which parts around it); lower down it juts out of the face. It narrows as it goes down, and one that
 * ends partway tucks back into the cliff. */
function buttress(fl: Fall, r: Rock, sp: ReturnType<typeof rockSpan>) {
  const { q, ex, ez, top, bottom, reach } = sp, h = top - bottom;
  const ax = fl.dx ? 0 : 1, az = fl.dx ? 1 : 0, w = r.w, back = 0.28 + 0.1 * q(2);
  // the footprint (along the edge, out over the fall), corners jittered, in order around its middle
  const shape = ([[-w, -back], [w * 0.9, -back * 0.85], [w * 1.05, reach * 0.4], [w * 0.7, reach], [-w * 0.55, reach * 0.95], [-w * 1.05, reach * 0.35]] as [number, number][])
    .map(([u, v], k) => [u * (0.9 + 0.2 * q(10 + k)), v * (0.9 + 0.2 * q(20 + k))] as [number, number]);
  const ring = (y: number, scale: number, shift: number) => shape.map(([u, v]) => [ex + ax * u * scale + fl.dx * (v * scale + shift), y, ez + az * u * scale + fl.dz * (v * scale + shift)]);
  const ends = r.len < 99 && fl.rim; // ends in mid-face: its foot tucks back into the cliff
  const rings = [ring(top, 0.78, 0), ring(top - 0.06, 1, 0), ring(top - h * 0.3, 0.96, 0.05), ring(top - h * 0.7, 0.8, ends ? -reach * 0.2 : 0.03), ring(bottom, 0.45, ends ? -reach * 0.7 : 0)];
  const pos: number[] = [], col: number[] = [], c = new THREE.Color();
  const tri = (a: number[], b: number[], d: number[], up: boolean, depth: number) => {
    pos.push(...a, ...b, ...d);
    if (up) c.copy(ROCK_WET).lerp(ROCK_MOSS, 0.55 + 0.3 * q(40));
    else c.copy(ROCK_FACE).lerp(ROCK_WET, Math.min(1, 0.35 + depth)); // darker and wetter further down
    for (let k = 0; k < 3; k++) col.push(c.r, c.g, c.b);
  };
  const n = shape.length, mid = [ex + fl.dx * (reach - back) * 0.3, top + 0.02, ez + fl.dz * (reach - back) * 0.3];
  for (let k = 0; k < n; k++) tri(mid, rings[0][k], rings[0][(k + 1) % n], true, 0);
  for (let rr = 0; rr < rings.length - 1; rr++) for (let k = 0; k < n; k++) {
    const a = rings[rr][k], b = rings[rr][(k + 1) % n], a2 = rings[rr + 1][k], b2 = rings[rr + 1][(k + 1) % n];
    const up = rr === 0, depth = rr / (rings.length - 1);
    tri(a, a2, b, up, depth); tri(b, a2, b2, up, depth);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * How uneven the lip is at a point along it, from -1 (a high, worn place the water runs thin over) to 1 (a low
 * notch it gathers into, a chute): smooth value noise along the edge, a little under half a tile per bump.
 */
function lipShape(f: Fall, t: number) {
  const line = f.dx ? f.x : f.z, u = t * 2.3, i = Math.floor(u), k = u - i, w = k * k * (3 - 2 * k);
  const v = (j: number) => hash3(line, j, f.d, f.rim ? 831 : 832);
  const n = v(i) * (1 - w) + v(i + 1) * w;
  return Math.max(-1, Math.min(1, (n - 0.5) * 2.6));
}

/** Stones sitting on the lip of a wide fall, the water parting around them: about one every two or three tiles,
 * clear of the fall's ends and of the rock buttresses. `t` is the stone's place along the edge, `r` its radius. */
function lipStones(f: Fall, lo: number, hi: number, rocks: readonly { t: number; w: number }[]) {
  const out: { t: number; r: number }[] = [], line = f.dx ? f.x : f.z;
  for (let i = Math.ceil(lo + HALF); i < hi + HALF; i++) {
    const q = (k: number) => hash3(line, i, f.d * 8 + k, f.rim ? 841 : 842);
    const t = i - HALF + 0.15 + 0.7 * q(1), r = 0.06 + 0.05 * q(2);
    if (q(0) > 0.38 || t - lo < 0.4 || hi - t < 0.4 || rocks.some((rk) => Math.abs(rk.t - t) < rk.w + 0.4)) continue;
    if (out.length && t - out[out.length - 1].t < 0.9) continue;
    out.push({ t, r });
  }
  return out;
}

/** A rounded stone on the lip, wet below and mossy on top, standing a little out of the water pouring past it. */
function lipStone(W: World, fl: Fall, st: { t: number; r: number }) {
  const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * 0.5;
  let nx = fl.dx ? line : st.t, nz = fl.dx ? st.t : line;
  if (!fl.rim) { const o = brinkOffset(W, nx, nz, fl.dx, fl.dz); nx += fl.dx * o; nz += fl.dz * o; }
  const [ex, ez] = W.edgePoint(nx, nz), wy = W.waterAt(nx - fl.dx * 0.1, nz - fl.dz * 0.1), top = Number.isFinite(wy) ? wy : fl.top;
  const q = (k: number) => hash3(Math.round(st.t * 64), fl.d, k, 843);
  const g = new THREE.IcosahedronGeometry(1, 0).toNonIndexed();
  g.deleteAttribute('uv');
  g.scale(st.r * (1 + 0.3 * q(1)), st.r * (0.6 + 0.2 * q(2)), st.r * (1.1 + 0.3 * q(3)));
  g.rotateY(q(4) * Math.PI);
  g.translate(ex - fl.dx * 0.02, top + st.r * 0.2, ez - fl.dz * 0.02);
  const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let v = 0; v < p.count; v += 3) {
    const up = (p.getY(v) + p.getY(v + 1) + p.getY(v + 2)) / 3 > top + st.r * 0.25;
    c.copy(ROCK_WET).lerp(up ? ROCK_MOSS : ROCK_FACE, up ? 0.6 : 0.3);
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (v + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Where the curtain is at each row, as a share of the drop: close together over the lip, wider apart below. */
const CURTAIN = [0, 0.03, 0.09, 0.19, 0.34, 0.55, 0.78, 1];
/**
 * A plain fall's curtain, top to bottom: water leaving a lip falls along an arc, its distance out growing with
 * the square root of how far it has dropped (further for the long falls off the rim, and for heavier water,
 * `push`, which comes over with more speed). Layer 0 is the denser sheet behind, a little under half as far
 * out; layer 1 the water in front.
 */
function curtainRows(top: number, bottom: number, rim: boolean, layer: number, push = 1) {
  const H = rim ? 3.6 : top - bottom, reach = (rim ? 0.3 : 0.2) * push, share = layer ? 1 : 0.45;
  return CURTAIN.map((f, r): [number, number] => [
    r === CURTAIN.length - 1 ? (rim ? bottom : bottom - 0.04) : top - f * H,
    OUT + reach * Math.sqrt(f * H) * share,
  ]);
}
/** A stepped fall (tsutai-ochi): how far each lower lip stands out from the one above, over its rock ledge. */
export const STEP_OUT = 0.2;
/** The curtain of a stepped fall, top to bottom: over each lip, down onto the ledge below, across it to the next. */
export function steppedRows(top: number, bottom: number, n: number) {
  const stepH = (top - bottom) / n, rows: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    const y = top - k * stepH, o = OUT + k * STEP_OUT;
    rows.push([y, o], [y - Math.min(0.06, stepH * 0.25), o + 0.06], k < n - 1 ? [y - stepH + 0.02, o + 0.1] : [bottom - 0.04, o + 0.13]);
  }
  return rows;
}
/** Water surface chunks (tiles a side): small enough that an edit redraws little, large enough to keep draws few. */
const SURFACE_CHUNK = 6, SURFACE_COLS = Math.ceil(N / SURFACE_CHUNK);

/** Water surfaces, and waterfalls wherever water pours over a drop or the island edge. */
export class Water {
  readonly group = new THREE.Group();
  private readonly mat = toonMat({ water: true, settle: 'rising' });
  private readonly surfaces = new Map<number, THREE.Mesh>();
  private fallMesh: THREE.Mesh | null = null;
  private falls: Fall[] = [];
  private spray: { pts: THREE.Points; state: { l: number; f: number; u: number; s: number }[] } | null = null;
  /** Where water lands on a rock low on a fall's face (it splashes up there). */
  private splashes: { x: number; y: number; z: number; ax: number; az: number; dx: number; dz: number; w: number }[] = [];
  /** Splash off low rocks, and mist rising below falls off the rim: particles moved each frame. */
  private bursts: { pts: THREE.Points; state: { l: number; u: number; s: number; k: number }[] } | null = null;
  private mist: { pts: THREE.Points; state: { l: number; u: number; s: number; k: number }[]; at: { x: number; y: number; z: number; ax: number; az: number; dx: number; dz: number; w: number }[] } | null = null;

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
      if (this.fallMesh) { this.group.remove(this.fallMesh); this.fallMesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); }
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
    // the splashes and mist belong to the falls being replaced (their points go with the old mesh): with no falls
    // left, the early return below would keep them pointing into the emptied lists, and the next frame would throw
    this.splashes = []; this.bursts = null; this.mist = null;
    // Every face water pours over, grouped by the line it hangs on. The water level is sampled
    // along the whole lip below; splitting on a tile's centre height opens seams between falls.
    const groups = new Map<string, Fall[]>();
    for (let tz = 0; tz < N; tz++) for (let tx = 0; tx < N; tx++) for (let d = 0; d < 4; d++) {
      // Falls off the island's rim, and drops into lower water within it; each hangs a sheet over the edge.
      const rim = W.spills(tx, tz, d);
      if (!rim && !W.dropsInto(tx, tz, d)) continue;
      const [dx, dz] = DIRS[d];
      let ex = tx - HALF + 0.5 + dx * 0.5, ez = tz - HALF + 0.5 + dz * 0.5;
      // a fall within the island is measured at its actual brink (the edge wander moves it off the tile edge)
      if (!rim) { const o = brinkOffset(W, ex, ez, dx, dz); ex += dx * o; ez += dz * o; }
      const inset = rim ? 0.02 : 0.1, wy = W.waterAt(ex - dx * inset, ez - dz * inset);
      const top = Math.round((Number.isNaN(wy) ? W.heightAt(ex - dx * 0.05, ez - dz * 0.05) : wy) * 64) / 64; // rounded: neighbours share a sheet
      const below = W.waterAt(ex + dx * 0.2, ez + dz * 0.2);
      const bottom = rim ? -DEPTH - 2.6 : Number.isNaN(below) ? W.heightAt(ex + dx * 0.2, ez + dz * 0.2) : below;
      if (!rim && top - bottom < 0.15) continue;
      const f: Fall = { x: tx, z: tz, d, dx, dz, top, bottom, rim, a0: 0, a1: 1, steps: rim ? 0 : W.fallSteps(tx, tz, d), brink: (ex - (tx - HALF + 0.5 + dx * 0.5)) * dx + (ez - (tz - HALF + 0.5 + dz * 0.5)) * dz };
      const key = `${d}:${dx ? tx : tz}:${rim ? 1 : 0}`;
      (groups.get(key) ?? groups.set(key, []).get(key)!).push(f);
    }
    const pos: number[] = [], along: number[] = [], tops: number[] = [], edge: number[] = [], rim: number[] = [], style: number[] = [], density: number[] = [], height: number[] = [], layerA: number[] = [], gap: number[] = [], idx: number[] = [];
    this.splashes = [];
    const rimRuns: { x: number; y: number; z: number; ax: number; az: number; dx: number; dz: number; w: number }[] = [];
    const rockParts: THREE.BufferGeometry[] = [];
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
        const lo = at(first) - HALF + (c0 ? -OUT : INSET), hi = at(last) - HALF + 1 + (c1 ? OUT : -INSET);
        const tileFall = (t: number) => list[Math.max(s, Math.min(e, s + Math.floor(t + HALF) - at(first)))];
        for (let k = s; k <= e; k++) {
          const fl = list[k];
          fl.a0 = Math.max(lo, at(fl) - HALF); fl.a1 = Math.min(hi, at(fl) - HALF + 1);
          this.falls.push(fl);
        }
        // A long fall is split by rock buttresses jutting from the lip, a few tiles apart at irregular spacing,
        // into falls of different widths (fixed per edge, so they never move between edits).
        const rocks = splitRocks(first, e - s + 1, lo, hi);
        const stones = first.steps > 1 || e === s ? [] : lipStones(first, lo, hi, rocks);
        // the rocks cut slices out of one continuous curtain (from each rock's top to its foot, where the water closes again)
        const spans = rocks.map((r) => rockSpan(W, tileFall(r.t), r));
        const segs: [number, number][] = [[lo, hi]];
        // Each column of the lip: where it hangs, its water level, and how much water arrives there (the current
        // heading over the edge just above it); the curtain is a heavy veil where the flow is strongest and thins
        // to separate threads where little arrives, toward the banks and beside the rocks.
        const column = (t: number) => {
          const fl = tileFall(t), line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * 0.5;
          let nx = fl.dx ? line : t, nz = fl.dx ? t : line;
          if (!fl.rim) { const o = brinkOffset(W, nx, nz, fl.dx, fl.dz); nx += fl.dx * o; nz += fl.dz * o; }
          const [ex, ez] = W.edgePoint(nx, nz);
          const inset = fl.rim ? 0.02 : 0.1, waterY = W.waterAt(nx - fl.dx * inset, nz - fl.dz * inset);
          const top = (Number.isFinite(waterY) ? waterY : fl.top) + 0.025;
          const ux = nx - fl.dx * 0.35, uz = nz - fl.dz * 0.35;
          const push = Math.max(0, W.field(W.wfx, ux, uz) * fl.dx + W.field(W.wfz, ux, uz) * fl.dz);
          return { t, fl, nx, nz, ex, ez, top, h: top - fl.bottom, push: Number.isFinite(push) ? push : 0, density: 0, lip: lipShape(fl, t) };
        };
        const segCols = segs.map(([a, b]) => {
          // columns every eighth of a tile, plus a pair at each rock edge (one outside, one in), so a slice is cut cleanly
          const ts: { t: number; rock: number }[] = [{ t: a, rock: -1 }];
          const inRock = (t: number) => rocks.findIndex((r) => Math.abs(t - r.t) < r.w);
          for (let g = Math.floor(a * K2) + 1; g / K2 < b - 0.02; g++) {
            const t = g / K2;
            if (t > a + 0.02 && !rocks.some((r) => Math.abs(Math.abs(t - r.t) - r.w) < 0.02)) ts.push({ t, rock: inRock(t) });
          }
          rocks.forEach((r, k) => ts.push({ t: r.t - r.w - 1e-4, rock: -1 }, { t: r.t - r.w, rock: k }, { t: r.t + r.w, rock: k }, { t: r.t + r.w + 1e-4, rock: -1 }));
          ts.push({ t: b, rock: -1 });
          ts.sort((p, q) => p.t - q.t);
          return ts.map(({ t, rock }) => ({ ...column(t), rock }));
        });
        const strongest = Math.max(...segCols.flat().map((c) => c.push));
        segCols.forEach((cols, si) => {
          const [a, b] = segs[si], freeA = si > 0 || !c0, freeB = si < segs.length - 1 || !c1;
          for (const c of cols) {
            let d = strongest > 0.05 ? 0.3 + 0.7 * c.push / strongest : 0.65;
            const toEnd = Math.min(freeA ? c.t - a : 9, freeB ? b - c.t : 9);
            d *= 0.5 + 0.5 * Math.min(1, toEnd / 0.45); // thinning toward a free end
            // the lip isn't level: water gathers into chutes at its low places and runs thin over its high ones
            d *= c.lip > 0 ? 1 + 0.55 * c.lip : 1 + 0.5 * c.lip;
            // it thins beside a rock at the lip, which takes the place of the water
            for (const r of rocks) if (r.depth === 0) { const gap = Math.abs(c.t - r.t) - r.w; if (gap < 0.3) d *= 0.45 + 0.55 * Math.max(0, gap / 0.3); }
            // and it parts around the stones sitting on the lip
            for (const st of stones) { const gap = Math.abs(c.t - st.t); if (gap < st.r + 0.16) d *= 0.15 + 0.85 * Math.max(0, (gap - st.r * 0.6) / (st.r * 0.4 + 0.16)); }
            c.density = Math.min(1, e === s ? Math.min(d, 0.4) : d); // a fall one tile wide drops in threads (ito-ochi)
          }
          // even out the column to column noise
          const raw = cols.map((c) => c.density);
          cols.forEach((c, j) => { c.density = (raw[Math.max(0, j - 1)] + 2 * raw[j] + raw[Math.min(raw.length - 1, j + 1)]) / 4; });
          const mid = cols[cols.length >> 1].fl, steps = mid.steps, ax = mid.dx ? 0 : 1, az = mid.dx ? 1 : 0;
          // Two layers give the water body: a darker, denser sheet behind and the bright, broken water in front.
          // They leave the lip together and part as they fall, the front one arcing furthest out, as water thrown
          // off a lip does. A stepped fall has its rock ledges behind instead.
          const layers = steps > 1 ? [1] : [0, 1], base = [0, 0], last = cols.length - 1;
          let R = 0;
          for (const layer of layers) {
            const bse = base[layer] = pos.length / 3;
            cols.forEach((c, j) => {
              const rows = steps > 1 ? steppedRows(c.top, c.fl.bottom, steps) : curtainRows(c.top, c.fl.bottom, c.fl.rim, layer, 0.8 + 0.4 * c.density);
              R = rows.length;
              rows.forEach(([y, out], r) => {
                // a falling sheet narrows a little at its free ends as it drops
                const f = r / (rows.length - 1), neck = (j === 0 && freeA ? 1 : j === last && freeB ? -1 : 0) * f * (c.fl.rim ? 0.1 : 0.05);
                pos.push(c.ex + c.fl.dx * out + ax * neck, y, c.ez + c.fl.dz * out + az * neck);
                along.push(c.t); tops.push(c.top); rim.push(c.fl.rim ? 1 : 0); style.push(steps > 1 ? steps : 0);
                density.push(c.density); height.push(c.fl.rim ? 3.6 : c.h); layerA.push(layer);
                if (c.rock >= 0) {
                  const sp = spans[c.rock], rk = rocks[c.rock], v = Math.max(0, 1 - Math.abs(c.t - rk.t) / rk.w);
                  gap.push(sp.gapTop, sp.gapBottom - sp.tail * v);
                } else gap.push(-1e4, -1e4);
                edge.push(freeA ? c.t - a : 99, freeB ? b - c.t : 99);
              });
            });
            for (let j = 0; j < last; j++) for (let band = 0; band < R - 1; band++) {
              const q = bse + j * R + band;
              idx.push(q, q + 1, q + R, q + R, q + 1, q + R + 1);
            }
          }
          // a full veil's free ends are closed between its two layers, so it reads as a body of water
          if (layers.length === 2) for (const j of [freeA ? 0 : -1, freeB ? last : -1]) {
            if (j < 0 || cols[j].density < 0.5) continue;
            for (let band = 0; band < R - 1; band++) {
              const p0 = base[0] + j * R + band, q0 = base[1] + j * R + band;
              idx.push(p0, q0, p0 + 1, p0 + 1, q0, q0 + 1);
            }
          }
        });
        if (first.rim) {
          // the run's middle at the lip, for its mist and (on a wide fall) a rainbow
          const mid = column((lo + hi) / 2);
          rimRuns.push({ x: mid.ex, y: mid.top, z: mid.ez, ax: first.dx ? 0 : 1, az: first.dx ? 1 : 0, dx: first.dx, dz: first.dz, w: (hi - lo) / 2 });
        }
        rocks.forEach((r, k) => {
          const fl = tileFall(r.t), sp = spans[k];
          rockParts.push(buttress(fl, r, sp));
          // water landing on a rock lower down the face splashes up off its top
          if (!sp.atLip) this.splashes.push({ x: sp.ex + fl.dx * sp.reach * 0.4, y: sp.top, z: sp.ez + fl.dz * sp.reach * 0.4, ax: fl.dx ? 0 : 1, az: fl.dx ? 1 : 0, dx: fl.dx, dz: fl.dz, w: r.w });
        });
        for (const st of stones) rockParts.push(lipStone(W, tileFall(st.t), st));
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
    g.setAttribute('aLayer', new THREE.Float32BufferAttribute(layerA, 1));
    g.setAttribute('aDensity', new THREE.Float32BufferAttribute(density, 1));
    g.setAttribute('aGap', new THREE.Float32BufferAttribute(gap, 2));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, fallMat);
    m.frustumCulled = false;
    if (rockParts.length) {
      const rocks = new THREE.Mesh(mergeGeometries(rockParts)!, ROCK_MAT);
      rocks.castShadow = rocks.receiveShadow = true;
      m.add(rocks);
      rockParts.forEach((p) => p.dispose());
    }

    // splash off low rocks, mist below falls off the rim, and a rainbow in front of the wider ones
    const points = (count: number, mat: THREE.Material) => {
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
      pg.setAttribute('aLife', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
      const pts = new THREE.Points(pg, mat); pts.frustumCulled = false; m.add(pts);
      return pts;
    };
    const seedState = (count: number, per: number) => Array.from({ length: count }, (_, i) => ({ l: Math.random(), u: Math.random() - 0.5, s: Math.random(), k: Math.floor(i / per) }));
    this.bursts = this.splashes.length ? { pts: points(this.splashes.length * 8, sprayMat), state: seedState(this.splashes.length * 8, 8) } : null;
    this.mist = null;
    if (rimRuns.length) {
      // one emitter per tile of rim fall, so a wide fall gets a wide plume
      const at: typeof rimRuns = [];
      for (const r of rimRuns) for (let o = -r.w + 0.5; o <= r.w - 0.3; o += 1) at.push({ ...r, x: r.x + r.ax * o, z: r.z + r.az * o, w: 0.5 });
      this.mist = { pts: points(at.length * 7, mistMat), state: seedState(at.length * 7, 7), at };
      const rp: number[] = [], rc: number[] = [], rr: number[] = [], ri: number[] = [];
      for (const r of rimRuns) {
        if (r.w < 0.9) continue;
        const R = Math.min(1.8, 0.45 * r.w * 2 * 0.5 + 0.55), b = rp.length / 3;
        for (const [cx, cy] of [[-R - 0.3, 0], [R + 0.3, 0], [-R - 0.3, R + 0.3], [R + 0.3, R + 0.3]]) {
          // far enough out that the arc, turned to face the camera across the diagonal view, stays in front of the curtain
          const out = 0.7 + R * 0.8;
          rp.push(r.x + r.dx * out, r.y - 2.7, r.z + r.dz * out); rc.push(cx, cy); rr.push(R);
        }
        ri.push(b, b + 1, b + 2, b + 2, b + 1, b + 3);
      }
      if (ri.length) {
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3));
        rg.setAttribute('aCorner', new THREE.Float32BufferAttribute(rc, 2));
        rg.setAttribute('aRadius', new THREE.Float32BufferAttribute(rr, 1));
        rg.setIndex(ri);
        const bow = new THREE.Mesh(rg, rainbowMat); bow.frustumCulled = false; bow.renderOrder = 2; m.add(bow);
      }
    }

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

  /** `px`: render pixels per art pixel (for the point sizes). */
  update(dt: number, px = 1) {
    const t = U.uTime.value;
    mistMat.uniforms.uPx.value = px;
    if (this.spray) {
      const pos = this.spray.pts.geometry.attributes.position as THREE.BufferAttribute, life = this.spray.pts.geometry.attributes.aLife as THREE.BufferAttribute;
      this.spray.state.forEach((p, i) => {
        const fl = this.falls[p.f], mid = (fl.a0 + fl.a1) / 2, span = fl.a1 - fl.a0;
        // a surge reaching the foot throws the spray higher and faster
        const surge = surgeAt(t, mid, fl.rim ? 1.5 : fl.top - fl.bottom);
        p.l += dt * (0.5 + (i % 5) * 0.08) * (1 + 0.8 * surge);
        if (p.l >= 1) { p.l = 0; p.u = Math.random() - 0.5; p.s = Math.random(); }
        const line = (fl.dx ? fl.x : fl.z) - HALF + 0.5 + (fl.dx || fl.dz) * (0.55 + fl.brink);
        const cx = fl.dx ? line : mid, cz = fl.dx ? mid : line, px2 = fl.dz !== 0 ? span : 0, pz = fl.dx !== 0 ? span : 0;
        // rim falls: mist drifting down and out; step falls: splash puffing up and out at the foot
        const y = fl.rim ? fl.top - p.l * 3.2 : fl.bottom + p.l * 0.35 * (1 + 0.6 * surge);
        const out = (fl.rim ? 0.08 + p.l * 0.35 : 0.05 + p.l * 0.3 + Math.max(0, fl.steps - 1) * STEP_OUT) + p.s * 0.1;
        pos.setXYZ(i, cx + px2 * p.u * 0.8 + fl.dx * out, y, cz + pz * p.u * 0.8 + fl.dz * out);
        life.setX(i, p.l);
      });
      pos.needsUpdate = life.needsUpdate = true;
    }
    // water landing on a low rock bursts up and out off its top
    if (this.bursts) {
      const pos = this.bursts.pts.geometry.attributes.position as THREE.BufferAttribute, life = this.bursts.pts.geometry.attributes.aLife as THREE.BufferAttribute;
      this.bursts.state.forEach((p, i) => {
        const sp = this.splashes[p.k];
        p.l += dt * (1.1 + p.s * 0.6);
        if (p.l >= 1) { p.l = 0; p.u = Math.random() - 0.5; p.s = Math.random(); }
        const up = Math.sin(p.l * Math.PI) * (0.12 + 0.1 * p.s), out = 0.04 + p.l * (0.12 + 0.1 * p.s);
        pos.setXYZ(i, sp.x + sp.ax * p.u * sp.w * 2 + sp.dx * out, sp.y + up, sp.z + sp.az * p.u * sp.w * 2 + sp.dz * out);
        life.setX(i, p.l);
      });
      pos.needsUpdate = life.needsUpdate = true;
    }
    // mist rising slowly from far below a fall off the rim, swelling as it climbs and drifting out
    if (this.mist) {
      const pos = this.mist.pts.geometry.attributes.position as THREE.BufferAttribute, life = this.mist.pts.geometry.attributes.aLife as THREE.BufferAttribute;
      this.mist.state.forEach((p, i) => {
        const a = this.mist!.at[p.k];
        p.l += dt / (6 + 3 * p.s);
        if (p.l >= 1) { p.l = 0; p.u = Math.random() - 0.5; p.s = Math.random(); }
        const y = a.y - 3.9 + p.l * (1.6 + 0.6 * p.s), out = 0.35 + p.l * 0.6 + p.s * 0.25, side = p.u * 1.1 + Math.sin(t * 0.3 + p.s * 6) * 0.08;
        pos.setXYZ(i, a.x + a.ax * side + a.dx * out, y, a.z + a.az * side + a.dz * out);
        life.setX(i, p.l);
      });
      pos.needsUpdate = life.needsUpdate = true;
    }
  }
}

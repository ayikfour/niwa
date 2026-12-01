import * as THREE from 'three';
import { boxGeo, colMat } from '../render/textures';
import { U } from '../render/shared';
import { gustAt, WIND_DIR } from '../world/weather';
import { lanternPaper, type Model, type Rng } from './build';
import { mergeStatic } from './mergeStatic';

/**
 * Lamps of the garden and the camp, beside the stone lantern (build.ts): an andon (a paper lamp in a wooden frame,
 * for a doorway or a street) and a kagaribi (an iron basket of burning wood on three legs, lit for gates and war camps).
 * A chōchin hangs from its own pole for a house front or a roadside, a tsuji-andon lights a street corner from the
 * top of a post, a taimatsu is a pine torch on a stake, a takibi a wood fire on the open ground, and floating
 * lanterns ride the water of a pond or stream. Three large ones take a whole tile: a jōyatō (the roadside lamp that
 * burned all night), an Akiba lantern in its little shelter (a village's prayer against fire) and a noroshi (a stone
 * beacon whose fire and smoke carried signals from hill to hill). What each throws at night is set in the catalog
 * (ItemDef.light).
 *
 * Sized against the town house, whose door stands about 0.62 world units: a little larger than life, so they still
 * read at the island's pixel scale, with no part much thinner than a pixel. Most small ones are modelled about twice
 * that size and scaled down at the end; the rest are modelled as they stand.
 */

const UP = new THREE.Vector3(0, 1, 0);

function put(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
  // (all unindexed, so a still lamp's parts merge into one mesh per material)
  const mesh = new THREE.Mesh(geo.index ? geo.toNonIndexed() : geo, mat);
  mesh.position.set(x, y, z); g.add(mesh); return mesh;
}
const box = (g: THREE.Object3D, w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number) =>
  put(g, boxGeo(w, h, d), mat, x, y, z);
/** A round bar from one point to another. */
function bar(g: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, r: number, mat: THREE.Material) {
  const v = to.clone().sub(from);
  const m = put(g, new THREE.CylinderGeometry(r, r, v.length(), 5), mat, (from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  m.quaternion.setFromUnitVectors(UP, v.normalize()); return m;
}
function finish(root: THREE.Group, light: THREE.Vector3, scale: number, animate?: Model['animate']): Model {
  root.scale.setScalar(scale);
  // (flames are light, not stuff: they cast no shadow and take none)
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = !o.userData.flame; });
  return { root, recolor: () => {}, lights: [light], animate };
}

/** Andon: a paper box on four wooden legs, ribbed across the middle, with a handle to carry it by. */
export function andon(_rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#54392a'), dark = colMat('#382a21');
  for (const x of [-0.15, 0.15]) for (const z of [-0.15, 0.15]) box(root, 0.065, 0.66, 0.065, wood, x, 0.33, z);
  box(root, 0.37, 0.07, 0.37, dark, 0, 0.14, 0);
  box(root, 0.28, 0.43, 0.28, lanternPaper, 0, 0.39, 0);
  box(root, 0.295, 0.035, 0.295, wood, 0, 0.39, 0);
  // the top: an open frame the heat rises through
  for (const s of [-1, 1]) {
    box(root, 0.36, 0.06, 0.065, dark, 0, 0.63, s * 0.15);
    box(root, 0.065, 0.06, 0.36, dark, s * 0.15, 0.63, 0);
    box(root, 0.06, 0.2, 0.06, wood, s * 0.15, 0.74, 0);
  }
  box(root, 0.37, 0.065, 0.07, dark, 0, 0.84, 0);
  return finish(mergeStatic(root), new THREE.Vector3(0, 0.4, 0), 0.55);
}

// the fire's own colours, unlit: it shines the same whatever falls on it. Deeper than a flame looks: at night
// the halo round it adds amber on top, and paler ones washed out to cream.
const FLAME = (color: string) => new THREE.MeshBasicMaterial({ color });
const CORE = FLAME('#ffc43a'), MID = FLAME('#ee6a14'), TIP = FLAME('#c22f0c'), EMBER = FLAME('#a83210');

/**
 * A flame tongue: a rounded teardrop turned on a lathe, its foot at the origin, `h` tall and `r` across at its
 * widest (a third of the way up), drawn to a point. Kept with its rest shape, so each frame can sweep it.
 */
function tongueGeo(r: number, h: number) {
  const profile = [[0, 0], [0.55, 0.04], [0.9, 0.13], [1, 0.26], [0.86, 0.42], [0.56, 0.62], [0.26, 0.82], [0, 1]];
  return new THREE.LatheGeometry(profile.map(([a, b]) => new THREE.Vector2(a * r, b * h)), 6);
}

/**
 * An open fire standing `size` times its own measure, its ember bed at `y`: a bright heart low down, a body of
 * flame over it, thinner tongues round it and sparks rising off. Unlit by day; it catches with the dusk, over the
 * same stretch as the paper lamps light. The function returned runs it each frame. The wind (U.uSway) sweeps the
 * flames over from their feet, which stay in the embers: each tongue curves away downwind, more toward its tip,
 * and is pressed lower, the thinner ones whipping furthest; it shakes them harder and carries the sparks off. As
 * rain puts it out (`burn` falling) it sinks and gutters.
 */
function fire(root: THREE.Group, y: number, size: number, rng: Rng) {
  const hearth = new THREE.Group(); hearth.position.y = y; hearth.scale.setScalar(size); root.add(hearth);
  put(hearth, new THREE.CylinderGeometry(0.15, 0.13, 0.08, 7), EMBER, 0, 0, 0).userData.flame = true;
  const flame = new THREE.Group(); flame.position.y = 0.06; hearth.add(flame);
  const tongues: { pos: THREE.BufferAttribute; rest: Float32Array; h: number; whip: number }[] = [];
  const tongue = (mat: THREE.Material, r: number, h: number, x: number, y: number, z: number, whip: number) => {
    const m = put(flame, tongueGeo(r, h), mat, x, y, z);
    m.userData.flame = true; m.frustumCulled = false; // (it bends out past its resting bounds)
    const pos = m.geometry.attributes.position as THREE.BufferAttribute;
    tongues.push({ pos, rest: Float32Array.from(pos.array as Float32Array), h, whip });
  };
  const heart = put(flame, new THREE.OctahedronGeometry(1), CORE, 0, 0.07, 0);
  heart.scale.set(0.17, 0.1, 0.17); heart.userData.flame = true;
  tongue(MID, 0.13, 0.46, 0, 0.02, 0, 1);
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + rng();
    tongue(k ? TIP : MID, 0.065, 0.24 + rng() * 0.1, Math.cos(a) * 0.1, 0.02, Math.sin(a) * 0.1, 1.25 + rng() * 0.3);
  }
  // sparks, parked in the flame until the first frame lifts them (they count toward its bounds, e.g. for thumbnails)
  const sparks = Array.from({ length: 5 }, () => {
    const m = box(hearth, 0.05, 0.065, 0.05, CORE, 0, 0.28, 0);
    m.userData.flame = true; return m;
  });
  const ph = rng() * 20;
  return (t: number, burn = 1) => {
    const dusk = THREE.MathUtils.smoothstep(U.uNight.value, 0.2, 0.75), lit = dusk * burn;
    const grow = (0.5 + 0.7 * dusk) * (0.3 + 0.7 * burn), gutter = (1 - burn) * 0.35 * Math.sin(t * 31 + ph * 3);
    hearth.visible = lit > 0.02;
    if (!hearth.visible) return;
    // the wind in the fire's own frame (it may be turned), and how rough it makes the burning (about 1 in a breeze)
    const wind = U.uSway.value, a = root.rotation.y;
    const wx = WIND_DIR[0] * Math.cos(a) - WIND_DIR[1] * Math.sin(a), wz = WIND_DIR[0] * Math.sin(a) + WIND_DIR[1] * Math.cos(a);
    // (on a windy day the flame never settles at its full sweep: it thrashes)
    const rough = 0.4 + Math.min(wind, 1.6), thrash = 1 - U.uGale.value * (0.15 + 0.15 * Math.sin(t * 6.3 + ph) * Math.sin(t * 9.7 + ph * 3));
    const sweep = Math.min(1, wind * (0.42 + 0.15 * Math.sin(t * 2.7 + ph) * Math.sin(t * 1.9 + ph * 2))) * thrash;
    flame.scale.set(grow, grow * (1 + rough * 0.05 * Math.sin(t * 11 + ph) + gutter), grow);
    heart.position.set(wx * sweep * 0.04, 0.07, wz * sweep * 0.04);
    tongues.forEach((T, i) => {
      // each tongue licks up and down, wavers across the wind, and is swept over: its foot stays put while the
      // rest curves away (the offset grows with the square of the height), pressed lower the harder it blows
      const lick = 1 + 0.22 * rough * Math.sin(t * (7 + i * 2.3) + ph + i * 2.1);
      const s = Math.min(1.15, sweep * T.whip * (1 + 0.12 * Math.sin(t * 5.1 + i * 1.9 + ph)));
      const wob = 0.05 * rough * Math.sin(t * (4.7 + i * 1.3) + ph + i * 1.7);
      const P = T.pos.array as Float32Array, R = T.rest;
      for (let v = 0; v < R.length; v += 3) {
        const u = R[v + 1] / T.h, uu = u * u, out = s * T.h * 1.15 * uu, side = wob * T.h * uu;
        P[v] = R[v] + wx * out - wz * side;
        P[v + 1] = R[v + 1] * lick * (1 - 0.4 * s * u);
        P[v + 2] = R[v + 2] + wz * out + wx * side;
      }
      T.pos.needsUpdate = true;
    });
    sparks.forEach((m, i) => {
      const k = (t * (0.55 + i * 0.07) + i / sparks.length + ph) % 1, blown = k * wind * 0.75;
      m.visible = lit > 0.5 && k < 0.75;
      m.position.set(Math.sin(i * 7.3 + ph) * 0.1 + Math.sin(t * 3 + i * 2) * 0.12 * k + wx * blown, 0.33 + k * (0.75 - 0.18 * Math.min(1.5, wind)),
        Math.cos(i * 4.1 + ph) * 0.1 + Math.cos(t * 2.4 + i) * 0.1 * k + wz * blown);
    });
  };
}

/** Kagaribi: three iron legs crossed under an open basket, logs laid in it and a fire above (unlit by day). */
export function kagaribi(rng: Rng): Model {
  const root = new THREE.Group(), frame = new THREE.Group(), iron = colMat('#3b3533'), band = colMat('#5a4c47'), wood = colMat('#5a3d28');
  // the legs cross below the basket and carry it on their upper ends
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + 0.5, c = Math.cos(a), s = Math.sin(a);
    bar(frame, new THREE.Vector3(c * 0.31, 0, s * 0.31), new THREE.Vector3(-c * 0.12, 0.86, -s * 0.12), 0.042, iron);
  }
  put(frame, new THREE.CylinderGeometry(0.075, 0.075, 0.06, 6), band, 0, 0.62, 0);
  // the basket: a floor, upright straps flaring outward, and a hoop round the lip
  put(frame, new THREE.CylinderGeometry(0.15, 0.12, 0.05, 8), iron, 0, 0.84, 0);
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    bar(frame, new THREE.Vector3(c * 0.13, 0.84, s * 0.13), new THREE.Vector3(c * 0.23, 1.06, s * 0.23), 0.03, iron);
  }
  put(frame, new THREE.TorusGeometry(0.23, 0.034, 4, 12), band, 0, 1.06, 0).rotation.x = Math.PI / 2;
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI + rng() * 0.4, tilt = 0.1 + rng() * 0.12;
    bar(frame, new THREE.Vector3(Math.cos(a) * 0.22, 0.99 + tilt, Math.sin(a) * 0.22), new THREE.Vector3(-Math.cos(a) * 0.18, 0.96, -Math.sin(a) * 0.18), 0.036, wood);
  }
  root.add(mergeStatic(frame));
  return finish(root, new THREE.Vector3(0, 1.2, 0), 0.55, fire(root, 0.92, 1, rng));
}

/**
 * Chōchin post: a paper lantern, capped in black lacquer and marked in ink, swinging high up from the arm of a pole
 * that stands as tall as a one-storey house, braced between two short boards at its foot.
 */
export function chochin(rng: Rng): Model {
  const root = new THREE.Group(), post = new THREE.Group(), hung = new THREE.Group();
  const wood = colMat('#54392a'), dark = colMat('#382a21'), lacquer = colMat('#2c2624'), stone = colMat('#8f9084');
  box(post, 0.26, 0.08, 0.26, stone, 0, 0.04, 0);
  box(post, 0.08, 1.66, 0.08, wood, 0, 0.83, 0);
  for (const s of [-1, 1]) box(post, 0.055, 0.42, 0.07, dark, 0, 0.25, s * 0.068);
  box(post, 0.14, 0.045, 0.14, dark, 0, 1.678, 0);
  box(post, 0.43, 0.06, 0.06, dark, 0.17, 1.56, 0);
  bar(post, new THREE.Vector3(0, 1.29, 0), new THREE.Vector3(0.2, 1.54, 0), 0.027, wood);
  // everything below the arm hangs from one point, so it can swing
  bar(hung, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, -0.1, 0), 0.016, lacquer);
  put(hung, new THREE.CylinderGeometry(0.085, 0.085, 0.05, 8), lacquer, 0, -0.11, 0);
  const belly = [[0.075, -0.19], [0.13, -0.145], [0.155, -0.065], [0.155, 0.065], [0.13, 0.145], [0.075, 0.19]];
  put(hung, new THREE.LatheGeometry(belly.map(([r, y]) => new THREE.Vector2(r, y)), 8), lanternPaper, 0, -0.31, 0);
  put(hung, new THREE.CylinderGeometry(0.085, 0.085, 0.05, 8), lacquer, 0, -0.51, 0);
  box(hung, 0.05, 0.15, 0.02, lacquer, 0, -0.31, 0.152);
  const swing = mergeStatic(hung); swing.position.set(0.34, 1.55, 0);
  root.add(mergeStatic(post), swing);
  const ph = rng() * 20;
  return finish(root, new THREE.Vector3(0.34, 1.24, 0), 1, (t) => {
    const wind = 0.4 + Math.min(U.uSway.value, 1.4);
    // on a windy day it's blown out downwind as each gust comes through, jerking on its cord, and falls back between
    const gale = U.uGale.value, a = root.rotation.y, e = root.matrixWorld.elements;
    const g = gale > 0 ? gale * gustAt(e[12], e[14], U.uWindRun.value) : 0;
    const lean = gale * 0.08 + g * (0.32 + 0.08 * Math.sin(t * 3.7 + ph));
    const wx = WIND_DIR[0] * Math.cos(a) - WIND_DIR[1] * Math.sin(a), wz = WIND_DIR[0] * Math.sin(a) + WIND_DIR[1] * Math.cos(a);
    swing.rotation.x = Math.sin(t * 1.6 + ph) * 0.07 * wind - wz * lean;
    swing.rotation.z = Math.sin(t * 1.15 + ph * 2) * 0.045 * wind + wx * lean;
  });
}

/** Tsuji-andon: a framed paper lamp under a little gabled roof, up on a post braced at its foot. */
export function tsujiAndon(_rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#6b4a30'), dark = colMat('#3f2d22'), roof = colMat('#47514f'), stone = colMat('#8f9084');
  box(root, 0.2, 0.07, 0.2, stone, 0, 0.035, 0);
  // two boards crossed at the foot hold it upright
  box(root, 0.36, 0.055, 0.065, dark, 0, 0.095, 0);
  box(root, 0.065, 0.055, 0.36, dark, 0, 0.095, 0);
  box(root, 0.075, 0.74, 0.075, wood, 0, 0.44, 0);
  box(root, 0.28, 0.045, 0.28, dark, 0, 0.82, 0);
  box(root, 0.22, 0.25, 0.22, lanternPaper, 0, 0.965, 0);
  for (const x of [-0.115, 0.115]) for (const z of [-0.115, 0.115]) box(root, 0.035, 0.26, 0.035, wood, x, 0.965, z);
  box(root, 0.025, 0.25, 0.245, wood, 0, 0.965, 0);
  box(root, 0.28, 0.035, 0.28, dark, 0, 1.105, 0);
  // the roof: two boards leaning together under a ridge pole
  for (const s of [-1, 1]) box(root, 0.25, 0.035, 0.4, roof, s * 0.1, 1.17, 0).rotation.z = -s * 0.55;
  box(root, 0.14, 0.07, 0.2, dark, 0, 1.15, 0);
  box(root, 0.055, 0.045, 0.43, dark, 0, 1.245, 0);
  return finish(mergeStatic(root), new THREE.Vector3(0, 0.97, 0), 1);
}

/** Takibi: split wood leant together inside a ring of stones; by day a cold hearth, burning from dusk. */
export function takibi(rng: Rng): Model {
  const root = new THREE.Group(), hearth = new THREE.Group();
  const stone = colMat('#a3a396'), dull = colMat('#7f8177'), wood = colMat('#6b4a30'), pale = colMat('#a07c50'), ash = colMat('#4a433d');
  put(hearth, new THREE.CylinderGeometry(0.24, 0.25, 0.025, 9), ash, 0, 0.012, 0);
  for (let k = 0; k < 9; k++) {
    const a = k / 9 * Math.PI * 2 + rng() * 0.2;
    box(hearth, 0.12 + rng() * 0.03, 0.075 + rng() * 0.03, 0.095, k % 3 ? stone : dull, Math.cos(a) * 0.27, 0.04, Math.sin(a) * 0.27).rotation.y = Math.PI / 2 - a;
  }
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2 + rng() * 0.5, c = Math.cos(a), s = Math.sin(a);
    bar(hearth, new THREE.Vector3(c * 0.21, 0.04, s * 0.21), new THREE.Vector3(-c * 0.035, 0.3 + rng() * 0.08, -s * 0.035), 0.032, k % 2 ? pale : wood);
  }
  root.add(mergeStatic(hearth));
  return finish(root, new THREE.Vector3(0, 0.42, 0), 1, fire(root, 0.09, 0.95, rng));
}

/** Taimatsu: split pine bound round the head of a tall stake, wedged upright with stones; it burns from dusk. */
export function taimatsu(rng: Rng): Model {
  const root = new THREE.Group(), torch = new THREE.Group();
  const wood = colMat('#6b4a30'), pine = colMat('#96693c'), charred = colMat('#4a3323'), rope = colMat('#cbb183'), stone = colMat('#8f9084');
  for (let k = 0; k < 3; k++) {
    const a = k / 3 * Math.PI * 2 + rng();
    box(torch, 0.17, 0.11, 0.14, stone, Math.cos(a) * 0.11, 0.05, Math.sin(a) * 0.11).rotation.y = -a;
  }
  bar(torch, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 1.72, 0), 0.058, wood);
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    bar(torch, new THREE.Vector3(c * 0.055, 1.57, s * 0.055), new THREE.Vector3(c * 0.155, 2.0 + rng() * 0.09, s * 0.155), 0.055, k % 2 ? pine : charred);
  }
  put(torch, new THREE.CylinderGeometry(0.13, 0.125, 0.065, 7), rope, 0, 1.68, 0);
  put(torch, new THREE.CylinderGeometry(0.175, 0.17, 0.065, 7), rope, 0, 1.87, 0);
  root.add(mergeStatic(torch));
  return finish(root, new THREE.Vector3(0, 2.28, 0), 0.55, fire(root, 2.03, 0.82, rng));
}

/**
 * Tōrō nagashi: three small paper lanterns on wooden floats, set on the water together, their origin a little above
 * the water line. They stay about where they were put and throw one light between them, which goes with them. On
 * still water they drift and turn, further in a wind; on running water they're drawn downstream and swing back, bob
 * faster and lean with it (`userData.fitFlow` tells them the current there, in the model's own frame).
 */
export function floatLanterns(rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#96693c'), dark = colMat('#382a21');
  const first = rng() * Math.PI * 2;
  const boats = Array.from({ length: 3 }, (_, k) => {
    const boat = new THREE.Group();
    box(boat, 0.23, 0.04, 0.23, wood, 0, -0.008, 0);
    box(boat, 0.13, 0.14, 0.13, lanternPaper, 0, 0.075, 0);
    for (const x of [-0.067, 0.067]) for (const z of [-0.067, 0.067]) box(boat, 0.024, 0.155, 0.024, dark, x, 0.08, z);
    const g = mergeStatic(boat), a = first + k / 3 * Math.PI * 2 + (rng() - 0.5) * 0.7, r = 0.17 + rng() * 0.08;
    const at = { x: Math.cos(a) * r, z: Math.sin(a) * r, yaw: rng() * Math.PI, ph: rng() * 20 };
    g.position.set(at.x, 0, at.z); g.rotation.y = at.yaw; root.add(g);
    return { g, ...at };
  });
  let flowX = 0, flowZ = 0;
  root.userData.fitFlow = (x: number, z: number) => { flowX = x; flowZ = z; };
  const light = new THREE.Vector3(0, 0.13, 0), axis = new THREE.Vector3(), lean = new THREE.Quaternion(), turn = new THREE.Quaternion();
  const ease = (k: number) => k * k * (3 - 2 * k);
  return finish(root, light, 1, (t) => {
    const speed = Math.hypot(flowX, flowZ), run = THREE.MathUtils.smoothstep(speed, 0.04, 0.32); // (a broad river runs about 0.25)
    const dx = speed > 0.01 ? flowX / speed : 1, dz = speed > 0.01 ? flowZ / speed : 0;
    // (still water freezes over in the cold, and holds them; running water stays open)
    const free = 1 - U.uIce.value * (1 - run), drift = (0.04 + 0.04 * U.uSway.value) * (1 - 0.6 * run) * free;
    light.set(0, 0.13, 0);
    for (const { g, x, z, yaw, ph } of boats) {
      // drawn slowly downstream, then swinging back more quickly
      const k = (t * (0.3 + 0.2 * run) + ph) % 1, pull = ((k < 0.7 ? ease(k / 0.7) : 1 - ease((k - 0.7) / 0.3)) - 0.45) * 0.26 * run;
      const across = Math.sin(t * 2.1 + ph * 2) * 0.05 * run;
      g.position.set(x + Math.sin(t * 0.45 + ph) * drift + dx * pull - dz * across,
        Math.sin(t * (1.8 + 2.4 * run) + ph) * (0.012 + 0.02 * run) * free,
        z + Math.cos(t * 0.33 + ph * 1.7) * drift + dz * pull + dx * across);
      const tilt = (run * (0.16 + 0.1 * Math.sin(t * 3.4 + ph)) + 0.06 * Math.sin(t * 1.2 + ph) * (1 - run)) * free;
      lean.setFromAxisAngle(axis.set(dz, 0, -dx), tilt);
      turn.setFromAxisAngle(UP, yaw + (Math.sin(t * 0.19 + ph) * 0.5 + Math.sin(t * 0.9 + ph) * 0.4 * run) * free);
      g.quaternion.copy(lean).multiply(turn);
      light.x += g.position.x / boats.length; light.z += g.position.z / boats.length;
    }
  });
}

/** A square slab or tapered block, `top` and `bottom` its widths. */
function block(g: THREE.Object3D, top: number, bottom: number, h: number, mat: THREE.Material, y: number) {
  const geo = new THREE.CylinderGeometry(top * Math.SQRT1_2, bottom * Math.SQRT1_2, h, 4).rotateY(Math.PI / 4);
  return put(g, geo, mat, 0, y, 0);
}

/** Jōyatō: two stone steps, a tapered pedestal with its inscription, and a wood-framed lamp house under a broad roof. */
export function joyato(_rng: Rng): Model {
  // (plain pale stone: the textured kind turned a mass this size nearly black against the meadow)
  const root = new THREE.Group(), stone = colMat('#b4b3a4'), base = colMat('#94968a');
  const wood = colMat('#4a3526'), roof = colMat('#47514f'), cap = colMat('#333b3a'), ink = colMat('#34362f');
  box(root, 0.84, 0.14, 0.84, base, 0, 0.07, 0);
  box(root, 0.62, 0.14, 0.62, stone, 0, 0.21, 0);
  block(root, 0.28, 0.4, 0.5, stone, 0.53);
  // the inscription cut down its front face, leaning with the taper
  const cut = box(root, 0.09, 0.32, 0.03, ink, 0, 0.53, 0.17);
  cut.rotation.x = -Math.atan(0.06 / 0.5);
  box(root, 0.5, 0.08, 0.5, base, 0, 0.82, 0);
  // the lamp house: paper in a frame of posts, a sill, a lintel and a bar down the middle of each face
  box(root, 0.32, 0.32, 0.32, lanternPaper, 0, 1.02, 0);
  for (const x of [-0.165, 0.165]) for (const z of [-0.165, 0.165]) box(root, 0.055, 0.33, 0.055, wood, x, 1.02, z);
  for (const y of [0.875, 1.175]) box(root, 0.39, 0.035, 0.39, wood, 0, y, 0);
  box(root, 0.035, 0.32, 0.345, wood, 0, 1.02, 0);
  box(root, 0.345, 0.32, 0.035, wood, 0, 1.02, 0);
  // the roof: a dark eave, a shallow pyramid and a jewel on top
  box(root, 0.68, 0.05, 0.68, cap, 0, 1.215, 0);
  block(root, 0.14, 0.62, 0.2, roof, 1.34);
  box(root, 0.17, 0.06, 0.17, cap, 0, 1.47, 0);
  put(root, new THREE.OctahedronGeometry(0.085), roof, 0, 1.555, 0);
  return finish(mergeStatic(root), new THREE.Vector3(0, 1.02, 0), 1);
}

/**
 * Akiba lantern: a paper lamp on a stone foot, housed in a little wooden shelter open to the front, slatted at the
 * sides, under a tiled gable roof; villages kept one burning against fire.
 */
export function akiba(_rng: Rng): Model {
  const root = new THREE.Group(), stone = colMat('#b4b3a4'), base = colMat('#94968a');
  const wood = colMat('#6b4a30'), dark = colMat('#3f2d22'), roof = colMat('#47514f'), cap = colMat('#333b3a');
  box(root, 0.82, 0.13, 0.74, base, 0, 0.065, 0);
  box(root, 0.7, 0.08, 0.62, stone, 0, 0.17, 0);
  for (const x of [-0.28, 0.28]) for (const z of [-0.23, 0.23]) box(root, 0.07, 0.74, 0.07, wood, x, 0.58, z);
  box(root, 0.52, 0.68, 0.035, dark, 0, 0.56, -0.23);
  for (const x of [-0.28, 0.28]) {
    box(root, 0.035, 0.22, 0.43, dark, x, 0.32, 0);
    for (const z of [-0.08, 0.08]) box(root, 0.03, 0.5, 0.035, wood, x, 0.68, z);
    // the gable's boards, narrowing up under the roof
    for (const [y, d] of [[1.0, 0.44], [1.08, 0.3], [1.16, 0.16]]) box(root, 0.04, 0.085, d, wood, x, y, 0);
  }
  for (const z of [-0.23, 0.23]) box(root, 0.64, 0.07, 0.07, dark, 0, 0.945, z);
  box(root, 0.52, 0.045, 0.045, wood, 0, 0.31, 0.23);
  // the lamp inside
  box(root, 0.18, 0.18, 0.18, stone, 0, 0.3, 0);
  box(root, 0.24, 0.27, 0.24, lanternPaper, 0, 0.525, 0);
  for (const x of [-0.125, 0.125]) for (const z of [-0.125, 0.125]) box(root, 0.035, 0.28, 0.035, dark, x, 0.525, z);
  box(root, 0.31, 0.045, 0.31, dark, 0, 0.69, 0);
  // the roof: two tiled slopes ribbed down their length, under a heavy ridge
  for (const s of [-1, 1]) {
    const slope = new THREE.Group(); slope.position.set(0, 1.2, s * 0.21); slope.rotation.x = s * 0.6; root.add(slope);
    box(slope, 0.84, 0.045, 0.52, roof, 0, 0, 0);
    for (let k = -3; k <= 3; k++) box(slope, 0.032, 0.025, 0.52, cap, k * 0.128, 0.032, 0);
  }
  box(root, 0.9, 0.085, 0.1, cap, 0, 1.37, 0);
  for (const x of [-0.45, 0.45]) box(root, 0.06, 0.12, 0.12, cap, x, 1.39, 0);
  return finish(mergeStatic(root), new THREE.Vector3(0, 0.55, 0.12), 1);
}

/** Noroshi: a stepped stone beacon with a kerb round its hearth, timber stacked over a tall fire, and its smoke. */
export function noroshi(rng: Rng): Model {
  const root = new THREE.Group(), mound = new THREE.Group();
  const stone = colMat('#b4b3a4'), dark = colMat('#8f9084'), wood = colMat('#6b4a30'), pale = colMat('#a07c50');
  block(mound, 0.74, 0.88, 0.26, dark, 0.13);
  block(mound, 0.6, 0.7, 0.24, stone, 0.38);
  for (const s of [-1, 1]) {
    box(mound, 0.62, 0.08, 0.11, dark, 0, 0.54, s * 0.255);
    box(mound, 0.11, 0.08, 0.4, dark, s * 0.255, 0.54, 0);
  }
  // a few stones standing proud of each face, so the mound reads as piled up
  for (let face = 0; face < 4; face++) {
    const a = face * Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
    for (const [along, y, out] of [[-0.2, 0.09, 0.425], [0.17, 0.18, 0.41], [-0.05, 0.37, 0.32], [0.2, 0.44, 0.31]]) {
      const u = along + (rng() - 0.5) * 0.08;
      box(mound, 0.14, 0.08, 0.06, rng() < 0.5 ? stone : dark, c * u + s * out, y, -s * u + c * out).rotation.y = a;
    }
  }
  // split logs leaning in over the hearth, and a spare stack on the step below
  for (let k = 0; k < 5; k++) {
    const a = k / 5 * Math.PI * 2 + rng() * 0.4, c = Math.cos(a), s = Math.sin(a);
    bar(mound, new THREE.Vector3(c * 0.23, 0.53, s * 0.23), new THREE.Vector3(c * 0.04, 0.82 + rng() * 0.08, s * 0.04), 0.028, wood);
  }
  for (const [y, x] of [[0.045, -0.09], [0.045, 0], [0.045, 0.09], [0.12, -0.045], [0.12, 0.045]]) {
    bar(mound, new THREE.Vector3(x, y, 0.4), new THREE.Vector3(x, y, 0.54), 0.042, pale);
  }
  root.add(mergeStatic(mound));
  const model = finish(root, new THREE.Vector3(0, 1.0, 0), 1, fire(root, 0.56, 1.05, rng));
  model.plume = new THREE.Vector3(0, 1.15, 0);
  return model;
}

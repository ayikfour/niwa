import * as THREE from 'three';
import { colMat } from '../render/textures';
import type { Model, Rng, ThingVoice } from './build';
import { pourMesh } from '../world/paddySpill';

/**
 * Things of the rice fields. A kakashi (scarecrow): a post with a crossbar for arms, an old kimono hung on it, a
 * straw skirt, a cloth face drawn in ink and a woven sedge hat; its sleeves stir in the wind.
 */

function put(g: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); g.add(m); return m;
}

/** Faded kimono colours: indigo, persimmon, moss, ash. */
const CLOTHS = ['#3f5578', '#9a4b36', '#5f6e47', '#56545e'];

export function scarecrow(rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#6b5437'), straw = colMat('#c2a463'), strawDark = colMat('#9a7f4a');
  const cloth = colMat(CLOTHS[Math.floor(rng() * CLOTHS.length)]), face = colMat('#e4dcc8'), ink = colMat('#2b2824'), hat = colMat('#b4955a');
  const lean = (rng() - 0.5) * 0.12;
  const body = new THREE.Group(); body.rotation.z = lean; root.add(body);
  // the post, and the crossbar that carries the arms
  put(body, new THREE.CylinderGeometry(0.03, 0.036, 1.18, 6), wood, 0, 0.59, 0);
  put(body, new THREE.BoxGeometry(0.82, 0.04, 0.04), wood, 0, 0.86, 0);
  // the kimono: a body narrowing to the shoulders, a dark sash, and a straw skirt below
  put(body, new THREE.CylinderGeometry(0.11, 0.16, 0.36, 6), cloth, 0, 0.7, 0);
  put(body, new THREE.CylinderGeometry(0.135, 0.14, 0.05, 6), ink, 0, 0.6, 0);
  put(body, new THREE.CylinderGeometry(0.12, 0.21, 0.24, 7), straw, 0, 0.42, 0);
  put(body, new THREE.CylinderGeometry(0.205, 0.215, 0.03, 7), strawDark, 0, 0.31, 0);
  // the sleeves hang from the crossbar and stir in the wind (pivoting at the shoulder)
  const sleeves: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const pivot = new THREE.Group(); pivot.position.set(side * 0.26, 0.86, 0); body.add(pivot);
    put(pivot, new THREE.BoxGeometry(0.28, 0.2, 0.1), cloth, side * 0.04, -0.1, 0);
    put(pivot, new THREE.BoxGeometry(0.05, 0.05, 0.05), straw, side * 0.19, -0.02, 0); // straw poking out of the cuff
    sleeves.push(pivot);
  }
  // a round cloth face with an ink face drawn on, and the sedge hat over it
  put(body, new THREE.SphereGeometry(0.09, 7, 5), face, 0, 0.99, 0);
  for (const side of [-1, 1]) put(body, new THREE.BoxGeometry(0.022, 0.012, 0.01), ink, side * 0.032, 1.005, 0.085);
  put(body, new THREE.BoxGeometry(0.04, 0.01, 0.01), ink, 0, 0.958, 0.084);
  put(body, new THREE.ConeGeometry(0.21, 0.1, 10), hat, 0, 1.1, 0);
  put(body, new THREE.CylinderGeometry(0.212, 0.212, 0.012, 10), strawDark, 0, 1.05, 0);
  root.scale.setScalar(0.78);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
  const phase = rng() * 6.283;
  return {
    root, recolor: () => {}, lights: [],
    animate: (t) => {
      sleeves.forEach((s, i) => { s.rotation.x = Math.sin(t * 1.4 + phase + i * 0.7) * 0.18 + Math.sin(t * 3.1 + phase) * 0.05; });
      body.rotation.z = lean + Math.sin(t * 0.9 + phase) * 0.015;
    },
  };
}

/**
 * A mizuguruma for irrigation: an undershot wheel about two storeys' worth of ground floor across, standing in the
 * river beside the bank and turned by the current. Ladles on its bank-side face fill as they pass through the water
 * and spill at the top into a wooden trough (toi), which runs back over the bank on braced trestles and pours out at
 * its end (into a canal there, or the ground). Water sheets off the paddles as they rise, drips fall back, foam
 * churns where the paddles cut the surface and where the trough's water lands. It turns as fast as the current runs
 * (barely, on still water), with a small surge each time a paddle bites; when the water freezes it slows to a stop,
 * the trough runs dry and icicles hang from it.
 *
 * Local +z is the water; the root stands on the bank. Where the water lies (and which way and how fast it runs) is
 * only known once placed: `fitWater` rebuilds the wheel's frame to suit (see Objects.place).
 */
/** The wheel's centre, this far out from the middle of its bank tile; its rim reaches this far along the bank either way. */
export const WHEEL_OFF = 0.78, WHEEL_REACH = 0.7;
const WHEEL_R = 0.8, TIP = 0.92, LADLE_R = 0.74, PADDLES = 16, LADLES = 8;
const UP = new THREE.Vector3(0, 1, 0);
/** Wrap an angle into [-π, π). */
const wrap = (a: number) => a - Math.floor((a + Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };

export function irrigationWheel(rng: Rng): Model {
  const root = new THREE.Group(), wood = colMat('#a5835a'), rim = colMat('#b48f60'), dark = colMat('#6b5437'), wet = colMat('#4f4233'), ladleMat = colMat('#c9b072');
  const water = colMat('#6fa7a8'), sheet = colMat('#cfe9e7'), foam = colMat('#f3fbfa'), ice = colMat('#cfe0e4');
  const rig = new THREE.Group(); root.add(rig);
  const box = (g: THREE.Object3D, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number) => put(g, new THREE.BoxGeometry(sx, sy, sz), mat, x, y, z);
  /** A beam (or a stream of water) of square section `w` from a to b. */
  const beam = (g: THREE.Object3D, mat: THREE.Material, w: number, a: THREE.Vector3, b: THREE.Vector3) => {
    const m = put(g, new THREE.BoxGeometry(w, 1, w), mat, 0, 0, 0);
    stretch(m, a, b); return m;
  };
  const stretch = (m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) => {
    const v = b.clone().sub(a), l = v.length();
    m.position.copy(a).add(b).multiplyScalar(0.5); m.scale.set(1, Math.max(1e-3, l), 1);
    if (l > 1e-6) m.quaternion.setFromUnitVectors(UP, v.divideScalar(l));
  };
  const pool = (n: number, make: () => THREE.Mesh) => { const out: THREE.Mesh[] = []; for (let i = 0; i < n; i++) { const m = make(); m.visible = false; out.push(m); } return out; };
  const WZ = WHEEL_OFF, LAND = -0.69; // (where the pour lands: past the spout, bowed out)
  // what the frame was built for, and the moving parts
  let at = NaN, low = 0, cy = 0, hw = 0, hb = 0, z0 = 0, z1 = -0.5;
  let wheel = new THREE.Group(), troughWater: THREE.Mesh, troughIce: THREE.Mesh, outfall: THREE.Mesh, icicles = new THREE.Group(), spray: THREE.Mesh[] = [];
  let pours: THREE.Mesh[] = [], strands: THREE.Mesh[] = [], drops: THREE.Mesh[] = [], churn: THREE.Mesh[] = [], splash: THREE.Mesh[] = [], rings: THREE.Mesh[] = [], dashes: THREE.Mesh[] = [];
  const make = (dy: number) => {
    // the paddles dip a hand's depth into the water
    low = dy; cy = dy + TIP - 0.22; hw = cy + LADLE_R - 0.24; hb = hw - 0.1; z0 = WZ - 0.18; z1 = -0.5;
    const frame = new THREE.Group(); rig.add(frame);
    wheel = new THREE.Group(); wheel.position.set(0, cy, WZ); frame.add(wheel);
    for (const z of [-0.13, 0.13]) {
      put(wheel, new THREE.TorusGeometry(WHEEL_R, 0.042, 4, 32), rim, 0, 0, z);
      put(wheel, new THREE.TorusGeometry(WHEEL_R * 0.52, 0.024, 4, 20), wood, 0, 0, z);
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        box(wheel, dark, 0.04, WHEEL_R, 0.04, Math.sin(a) * WHEEL_R / 2, Math.cos(a) * WHEEL_R / 2, z).rotation.z = -a;
      }
    }
    // paddles all round, standing out past the rims, ladles on the bank side between them
    for (let i = 0; i < PADDLES; i++) {
      const a = i * 2 * Math.PI / PADDLES, r = (WHEEL_R + TIP) / 2 + 0.02;
      box(wheel, wood, 0.025, TIP - WHEEL_R + 0.1, 0.3, Math.sin(a) * r, Math.cos(a) * r, 0).rotation.z = -a;
    }
    for (let i = 0; i < LADLES; i++) {
      const b = (i + 0.5) * 2 * Math.PI / LADLES, l = put(wheel, new THREE.CylinderGeometry(0.05, 0.042, 0.17, 6), ladleMat, Math.sin(b) * LADLE_R, Math.cos(b) * LADLE_R, -0.21);
      l.rotation.z = -b + Math.PI / 2 + 0.35; // (tipped a little, so it holds its water until past the top)
    }
    put(wheel, new THREE.CylinderGeometry(0.1, 0.1, 0.34, 10), dark, 0, 0, 0).rotation.x = Math.PI / 2;
    // the axle on two posts set in the bed, either side of the wheel, braced
    put(frame, new THREE.CylinderGeometry(0.035, 0.035, 0.76, 6), dark, 0, cy, WZ).rotation.x = Math.PI / 2;
    for (const z of [WZ - 0.34, WZ + 0.32]) {
      const foot = dy - 0.5, h = cy + 0.06 - foot;
      box(frame, wet, 0.08, h, 0.08, 0, foot + h / 2, z);
      box(frame, dark, 0.16, 0.08, 0.12, 0, cy + 0.06, z);
      for (const sx of [-1, 1]) beam(frame, dark, 0.04, new THREE.Vector3(sx * 0.32, foot, z), new THREE.Vector3(0, cy - 0.12, z));
    }
    // the trough: from under the ladles' path at the top, back over the bank, falling a little, on two A-frame trestles
    const len = z0 - z1, troughY = (z: number) => hb + (hw - hb) * (z - z1) / len;
    const trough = new THREE.Group(); trough.position.set(0, (hw + hb) / 2, (z0 + z1) / 2); trough.rotation.x = -Math.atan2(hw - hb, len); frame.add(trough);
    box(trough, wood, 0.22, 0.022, len, 0, 0, 0);
    for (const x of [-0.1, 0.1]) box(trough, wood, 0.022, 0.08, len, x, 0.03, 0);
    troughWater = box(trough, water, 0.17, 0.012, len, 0, 0.032, 0);
    troughIce = box(trough, ice, 0.17, 0.014, len, 0, 0.032, 0); troughIce.visible = false;
    dashes = pool(5, () => box(trough, sheet, 0.07, 0.006, 0.09, 0, 0.042, 0));
    // a spout board past the end, tipped down, that the water spills off
    const spout = box(trough, wood, 0.15, 0.02, 0.1, 0, -0.004, -len / 2 - 0.045); spout.rotation.x = 0.25;
    for (const z of [0.12, -0.34]) {
      const y = troughY(z) - 0.02;
      for (const sx of [-1, 1]) beam(frame, wood, 0.05, new THREE.Vector3(sx * 0.2, 0, z), new THREE.Vector3(sx * 0.06, y, z));
      box(frame, dark, 0.2, 0.035, 0.05, 0, y - 0.03, z);
      box(frame, dark, 0.3, 0.03, 0.04, 0, y * 0.4, z);
    }
    beam(frame, dark, 0.03, new THREE.Vector3(-0.12, troughY(0.12) * 0.4, 0.12), new THREE.Vector3(-0.09, troughY(-0.34) - 0.06, -0.34)); // a brace between them
    // icicles under the trough's end and along it, for the frozen months
    icicles = new THREE.Group(); icicles.visible = false; frame.add(icicles);
    for (let i = 0; i < 7; i++) {
      const z = z1 + 0.02 + i * (len - 0.1) / 7 + (i ? 0 : -0.02), h = i ? 0.05 + 0.05 * hash(i, 3) : 0.18;
      const c = put(icicles, new THREE.ConeGeometry(0.014 + (i ? 0 : 0.01), h, 4), ice, (hash(i, 5) - 0.5) * 0.1, troughY(z) - 0.02 - h / 2, z);
      c.rotation.x = Math.PI;
    }
    frame.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = o.receiveShadow = true; });
    // the water: the column pouring out of the trough's end, the spills from the ladles, sheets off the paddles, drips,
    // foam churning about the wheel's foot and where the column lands, rings spreading from it
    const fx = new THREE.Group(); rig.add(fx);
    // the pour off the spout: a little waterfall, bowing out as it falls
    outfall = pourMesh(0.14, hb - 0.02, 0.0, 0.1); outfall.position.set(0, 0, z1 - 0.09); fx.add(outfall);
    pours = pool(2, () => beam(fx, sheet, 0.045, new THREE.Vector3(), new THREE.Vector3(0, 0.1, 0)));
    strands = pool(9, () => box(fx, sheet, 0.034, 1, 0.034, 0, 0, 0));
    drops = pool(10, () => box(fx, foam, 0.032, 0.045, 0.032, 0, 0, 0));
    // (the foam stands a little proud of the water, so the waves don't swallow it)
    churn = pool(26, () => box(fx, foam, 1, 0.02, 1, 0, low + 0.035, 0));
    splash = pool(14, () => box(fx, foam, 1, 0.02, 1, 0, 0.022, 0));
    rings = pool(2, () => { const m = put(fx, new THREE.RingGeometry(0.74, 1, 18), sheet, 0, 0.02, LAND); m.rotation.x = -Math.PI / 2; return m; });
    spray = pool(16, () => box(fx, foam, 0.036, 0.036, 0.036, 0, 0, 0));
    at = dy;
  };
  make(-0.15);
  let spin = 1, pace = 0.9, frozen = false, run = 1, ang = rng() * 6.283, last = NaN;
  /** `dy`: the water's surface below (or above) the bank the root stands on; `dir`: which way the current turns the
   * wheel; `speed`: how fast the current runs there. */
  root.userData.fitWater = (dy: number, dir: number, speed = 0.5) => {
    spin = dir; pace = 0.12 + 1.1 * Math.min(1, speed);
    if (Math.abs(dy - at) < 0.01) return;
    rig.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose(); });
    rig.clear();
    make(dy);
  };
  const v1 = new THREE.Vector3(), v2 = new THREE.Vector3();
  const animate = (t: number) => {
    const dt = Number.isFinite(last) ? Math.max(0, Math.min(0.1, t - last)) : 0;
    last = t;
    // frozen: it slows to a stop over a few seconds (and starts again the same way)
    run += ((frozen ? 0 : 1) - run) * Math.min(1, dt * 0.9);
    if (run < 0.002) run = 0;
    // a small surge each time a paddle bites into the water
    const step = 2 * Math.PI / PADDLES, bite = ((ang % step) + step) % step / step;
    ang += spin * pace * (0.82 + 0.4 * Math.exp(-6 * bite)) * run * dt;
    wheel.rotation.z = ang;
    const flowing = run > 0.25, k = Math.min(1, (run - 0.25) / 0.5);
    troughWater.visible = !frozen || run > 0.05; troughIce.visible = !troughWater.visible;
    icicles.visible = frozen && run < 0.05;
    outfall.visible = flowing;
    if (flowing) outfall.scale.x = 0.6 + 0.4 * k;
    // the ladles spill just past the top, into the trough
    let used = 0;
    for (let i = 0; i < LADLES && used < pours.length; i++) {
      const e = wrap((i + 0.5) * 2 * Math.PI / LADLES - ang), u = spin * e;
      if (!flowing || u > 0.05 || u < -0.5) continue;
      const s = Math.sin((0.05 - u) / 0.55 * Math.PI) * k;
      v1.set(Math.sin(e) * LADLE_R, cy + Math.cos(e) * LADLE_R - 0.03, WZ - 0.21);
      v2.set(v1.x * 0.25, hw + 0.03, WZ - 0.2);
      const m = pours[used++];
      m.visible = true; stretch(m, v1, v2); m.scale.x = m.scale.z = 0.5 + 0.7 * s;
    }
    for (let i = used; i < pours.length; i++) pours[i].visible = false;
    // sheets of water streaming off the paddles as they rise out of the river, in broken strands
    const exit = Math.PI - Math.acos(Math.min(1, (cy - low) / TIP));
    let sn = 0;
    for (let j = 0; j < PADDLES && sn < strands.length; j++) {
      const e = wrap(j * step - ang), u = spin * e;
      if (!flowing || u > exit || u < exit - 0.8) continue;
      const fade = (u - (exit - 0.8)) / 0.8, tx = Math.sin(e) * TIP, ty = cy + Math.cos(e) * TIP;
      for (const z of [-0.1, 0, 0.1]) {
        if (sn >= strands.length) break;
        const m = strands[sn++], cut = hash(j * 7 + z * 50, Math.floor(t * 9));
        m.visible = cut > 0.2;
        v1.set(tx, ty, WZ + z); v2.set(tx, ty - (ty - low) * (0.4 + 0.6 * fade) * (0.6 + 0.4 * cut) * k, WZ + z);
        stretch(m, v1, v2);
      }
    }
    for (let i = sn; i < strands.length; i++) strands[i].visible = false;
    // drips falling back off the rising side
    drops.forEach((d, i) => {
      const per = 0.55 + 0.25 * hash(i, 1), c = Math.floor(t / per + hash(i, 2)), p = t / per + hash(i, 2) - c;
      const u = 1.1 + 1.2 * hash(i, c), r = 0.55 + 0.37 * hash(c, i), e = spin * u;
      const x = Math.sin(e) * r, y0 = cy + Math.cos(e) * r;
      d.visible = flowing && y0 > low;
      d.position.set(x, y0 - (y0 - low) * p * p, WZ + (hash(i * 3, c) - 0.5) * 0.24);
    });
    // foam churning where the paddles cut in and out, and under the wheel
    const reach = Math.sqrt(Math.max(0, TIP * TIP - (cy - low) * (cy - low))), tick = Math.floor(t * 8);
    churn.forEach((m, i) => {
      const h1 = hash(i, tick), h2 = hash(tick, i * 1.7), side = i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : -1;
      m.visible = flowing && h1 > 0.1;
      const w = (0.06 + 0.09 * h2) * k;
      m.scale.set(w, 1, w * 1.3);
      m.position.set(side * reach + (h1 - 0.5) * (side ? 0.26 : 0.7) + spin * 0.06 * side, low + 0.035, WZ + (h2 - 0.5) * 0.4);
    });
    // where the trough's water lands: foam, and rings spreading
    const tock = Math.floor(t * 10);
    splash.forEach((m, i) => {
      const h1 = hash(i + 40, tock), h2 = hash(tock, i + 9);
      m.visible = flowing && h1 > 0.12;
      const w = (0.05 + 0.07 * h2) * k;
      m.scale.set(w, 1, w);
      m.position.set((h1 - 0.5) * 0.24, 0.022, LAND + (h2 - 0.5) * 0.22);
    });
    rings.forEach((m, i) => {
      const p = (t / 1.1 + i / rings.length) % 1;
      m.visible = flowing && p < 0.8;
      m.scale.setScalar((0.05 + 0.24 * p) * (0.4 + 0.6 * k));
    });
    // spray: flung up where the paddles slap the water (both sides) and where the pour lands, each drop on its own arc
    spray.forEach((m, i) => {
      const atWheel = i < 10, per = 0.4 + 0.2 * hash(i, 11), c = Math.floor(t / per + hash(i, 12)), p = t / per + hash(i, 12) - c;
      const a = hash(i, c) * 6.283, r = 0.05 + 0.13 * hash(c, i + 3), up = 0.08 + 0.12 * hash(i + 5, c);
      const side = i % 2 ? 1 : -1, ox = atWheel ? side * reach : 0, oy = atWheel ? low + 0.03 : 0.02, oz = atWheel ? WZ : LAND;
      m.visible = flowing && hash(c, i + 7) > 0.2;
      m.position.set(ox + Math.cos(a) * r * p, oy + up * 4 * p * (1 - p) * k, oz + Math.sin(a) * r * p);
    });
    // light on the water sliding down the trough
    const len = z0 - z1;
    dashes.forEach((m, i) => {
      const p = (t * 0.45 / len + i / dashes.length) % 1;
      m.visible = flowing;
      m.position.z = len / 2 - p * len;
    });
  };
  root.userData.voice = { brisk: () => Math.min(1, pace) * run, at: new THREE.Vector3(0, 0, WZ) } satisfies ThingVoice;
  return {
    root, lights: [], animate,
    recolor: (s) => { frozen = s.ice > 0.5; },
  };
}

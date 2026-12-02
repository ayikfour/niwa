import * as THREE from 'three';
import { colMat } from '../../render/textures';
import { pourMesh } from '../../world/paddySpill';
import { U } from '../../render/shared';
import { mergeStatic } from '../mergeStatic';
import { axleOver, FLUME_FALL, WHEEL } from './mill';
import { STILL } from './site';

/**
 * A mill's waterwheel, in its side's frame (world units: x along the bank, y from the floor base, z out from the
 * lot's edge): the wheel on its axle between the wall and two posts set in the bed, the flume that feeds it if there
 * is one, and its water (sheets off the rising paddles, drips, foam where they cut in and out, spray).
 *
 * It turns as fast as the current runs along it, with a surge as each paddle bites; still water hardly turns it;
 * rain drives it harder; ice slows it to a stop and hangs it with icicles.
 */

// weathered timber, paler than the house's: rims and buckets bleached, spokes darker, the parts in the water darkest
const RIM = colMat('#c2a67e'), RIM_D = colMat('#b0946c'), WOOD = colMat('#a3835c'), DARK = colMat('#5d4c3c'), PEG = colMat('#4a3c30'), WET = colMat('#4a3d2f'), MOSSY = colMat('#5d6b3c');
const PIER = colMat('#8f8b80'), TILE = colMat('#4b4f51'), INSIDE = colMat('#3a3028');
const SHEET = colMat('#cfe9e7'), FOAM = colMat('#f3fbfa'), CHANNEL = colMat('#6fa7a8'), ICE = colMat('#cfe0e4');
const hash = (a: number, b: number) => { const v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); };
const wrap = (a: number) => a - Math.floor((a + Math.PI) / (2 * Math.PI)) * 2 * Math.PI;
const box = (g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m;
};
function beam(g: THREE.Object3D, w: number, a: [number, number, number], b: [number, number, number], mat: THREE.Material) {
  const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), v = vb.clone().sub(va), l = v.length();
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, l, w), mat);
  m.position.copy(va).add(vb).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), v.divideScalar(l)); g.add(m);
}

/** Upright boxes in one mesh, set anew each frame (the water's strands, drops and foam: one draw for them all). */
class Boxes {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;
  private used = 0;
  private static readonly UNIT = new THREE.BoxGeometry(1, 1, 1);
  constructor(private readonly most: number, mat: THREE.Material) {
    const u = Boxes.UNIT, n = u.attributes.position.count, ix = u.index!, g = new THREE.BufferGeometry();
    const nrm: number[] = [], idx: number[] = [];
    for (let k = 0; k < most; k++) {
      nrm.push(...(u.attributes.normal.array as Float32Array));
      for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + k * n);
    }
    this.pos = new THREE.BufferAttribute(new Float32Array(most * n * 3), 3);
    g.setAttribute('position', this.pos); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(most * n * 2), 2));
    g.setIndex(idx); g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false; this.mesh.raycast = () => {};
  }
  begin() { this.used = 0; }
  add(x: number, y: number, z: number, w: number, h: number, d: number) {
    if (this.used >= this.most) return;
    const u = Boxes.UNIT.attributes.position, o = this.used++ * u.count;
    for (let i = 0; i < u.count; i++) this.pos.setXYZ(o + i, x + u.getX(i) * w, y + u.getY(i) * h, z + u.getZ(i) * d);
  }
  end() { this.mesh.geometry.setDrawRange(0, this.used * 36); this.mesh.visible = this.used > 0; this.pos.needsUpdate = true; }
}

export interface WheelRig {
  group: THREE.Group;
  /** Its water as it is now: how fast it runs along the bank there (signed). */
  flow: number;
  /** Each frame; `frozen`: the water is ice. */
  update(t: number, dt: number, frozen: boolean): void;
  /** How briskly it turns (0 still … 1). */
  readonly brisk: number;
}

/**
 * `x`, `dy`: its middle along the bank and its water's surface; `wall`: how far in (negative) the mill's wall stands
 * from the lot's edge; `feed`: the flume bringing water to it; `dry`: on dry ground (idle); `damp`: moss on it.
 */
export function buildWheel(o: { x: number; dy: number; wall: number; feed: { x0: number; y: number; up: 1 | -1 } | null; dry: boolean; damp: number; seed: number }): WheelRig {
  const { x, dy, wall, feed, dry, seed } = o, { r, tip, half, out, paddles } = { ...WHEEL, paddles: 20 };
  const group = new THREE.Group(), cy = dy + axleOver, still = new THREE.Group(), turn = new THREE.Group();
  group.position.x = x;

  // ---------- the wheel ----------
  // two broad rims of boards set round edge to edge, pegged where they meet
  const SEG = 16, w = 0.17, rm = r - w / 2;
  for (const z of [-half, half]) for (let i = 0; i < SEG; i++) {
    const a = i * 2 * Math.PI / SEG, b = box(turn, 2 * Math.PI * r / SEG * 1.01, w, 0.05, Math.sin(a) * rm, Math.cos(a) * rm, z, i % 2 ? RIM : RIM_D);
    b.rotation.z = -a;
    const pa = a + Math.PI / SEG;
    for (const q of [-0.045, 0.045]) box(turn, 0.035, 0.035, 0.035, Math.sin(pa) * (rm + q), Math.cos(pa) * (rm + q), z + Math.sign(z) * 0.035, PEG);
  }
  // the buckets between them, and the sole boards behind
  for (let i = 0; i < paddles; i++) {
    const a = i * 2 * Math.PI / paddles, mid = (r - w + tip) / 2;
    box(turn, 0.035, tip - r + w, half * 2 - 0.03, Math.sin(a) * mid, Math.cos(a) * mid, 0, o.damp > 0.6 && i % 4 === 1 ? MOSSY : WOOD).rotation.z = -a;
    const am = a + Math.PI / paddles;
    box(turn, 2 * Math.PI * (r - w) / paddles + 0.02, 0.025, half * 2 - 0.04, Math.sin(am) * (r - w), Math.cos(am) * (r - w), 0, i % 2 ? INSIDE : DARK).rotation.z = -am;
  }
  // spokes: on each face four pairs of boards running right across either side of the axle, over and under each other
  for (const z of [-half, half]) for (let i = 0; i < 4; i++) for (const e of [-1, 1]) {
    const a = i * Math.PI / 4 + 0.2, off = e * 0.1;
    const b = box(turn, 0.055, 2 * r - 0.06, 0.04, Math.cos(a) * off, -Math.sin(a) * off, z + Math.sign(z) * (i % 2 ? 0.035 : 0.005), i % 2 ? WOOD : DARK);
    b.rotation.z = -a;
  }
  for (const s of [-1, 1]) box(turn, 0.24, 0.24, 0.06, 0, 0, s * (half + 0.07), DARK);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, half * 2 + 0.2, 12), DARK); hub.rotation.x = Math.PI / 2; turn.add(hub);
  mergeStatic(turn);
  const wheel = new THREE.Group(); wheel.add(turn); wheel.position.set(0, cy, out); group.add(wheel);

  // ---------- what it stands in: the axle into the wall, and out to a little roofed box on a pier ----------
  const far = out + half + 0.21, len = far - wall;
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, len, 8), DARK); axle.rotation.x = Math.PI / 2; axle.position.set(0, cy, (wall + far) / 2); still.add(axle);
  const foot = dry ? -0.1 : dy - 0.55, sill = cy - 0.13;
  box(still, 0.24, sill - foot, 0.22, 0, (sill + foot) / 2, far, PIER);
  box(still, 0.3, 0.05, 0.26, 0, sill, far, DARK);
  box(still, 0.26, 0.24, 0.2, 0, sill + 0.14, far, WOOD);
  for (const e of [-1, 1]) {
    box(still, 0.03, 0.24, 0.22, e * 0.12, sill + 0.14, far, DARK);
    const roof = box(still, 0.27, 0.035, 0.32, e * 0.105, sill + 0.335, far, TILE); roof.rotation.z = -e * 0.5;
  }
  box(still, 0.06, 0.05, 0.33, 0, sill + 0.4, far, TILE);
  // ---------- the flume ----------
  let pour: THREE.Mesh | null = null, pourAt = { x: 0, y: 0 }, flumeLen = 0, flumeA = 0;
  const channel = new THREE.Group(), channelIce = new THREE.Group();
  if (feed) {
    // it ends over the wheel's near side: as high as the water allows, at most a little over its top
    const y1 = Math.min(feed.y - FLUME_FALL, cy + tip + 0.14), rel = y1 - 0.14 - cy;
    const px = rel >= tip ? 0.32 : rel <= 0 ? tip + 0.05 : Math.max(0.32, Math.sqrt(tip * tip - rel * rel) + 0.04);
    const x1 = feed.up * px, x0 = feed.x0 - x + feed.up * 0.3, y0 = feed.y + 0.01;
    flumeLen = Math.abs(x0 - x1); flumeA = Math.atan2(y0 - y1, x0 - x1);
    const f = new THREE.Group(); f.position.set((x0 + x1) / 2, (y0 + y1) / 2, out); f.rotation.z = flumeA; still.add(f);
    const L = Math.hypot(x0 - x1, y0 - y1);
    box(f, L, 0.04, 0.34, 0, -0.05, 0, WOOD);
    for (const z of [-0.16, 0.16]) box(f, L, 0.16, 0.035, 0, 0.0, z, RIM);
    for (let k = 0; k <= Math.floor(L / 0.5); k++) box(f, 0.05, 0.06, 0.4, -L / 2 + 0.04 + k * 0.5, 0.09, 0, DARK);
    for (const [g, mat] of [[channel, CHANNEL], [channelIce, ICE]] as const) {
      const c = new THREE.Group(); c.position.copy(f.position); c.rotation.copy(f.rotation); g.add(c);
      box(c, L, 0.02, 0.29, 0, 0.01, 0, mat);
    }
    // trestles under it, down into the water
    const n = Math.max(1, Math.floor(L / 0.95));
    for (let k = 0; k < n; k++) {
      const tx = x1 + (x0 - x1) * (k + 0.5) / n, ty = y1 + (y0 - y1) * (k + 0.5) / n - 0.08;
      if (Math.abs(tx) < tip + 0.06 && ty < cy + tip) continue; // (clear of the wheel)
      for (const z of [-0.2, 0.2]) beam(still, 0.06, [tx, dy - 0.5, out + z * 1.3], [tx, ty, out + z * 0.7], WET);
      box(still, 0.06, 0.06, 0.44, tx, ty - 0.02, out, DARK);
    }
    pourAt = { x: x1, y: y1 };
    const land = Math.max(dy, cy + (px < tip ? Math.sqrt(tip * tip - px * px) : -0.25));
    pour = pourMesh(0.26, y1 - 0.02, Math.min(land, y1 - 0.12), 0.12);
    pour.position.set(x1, 0, out); pour.rotation.y = feed.up > 0 ? Math.PI / 2 : -Math.PI / 2; pour.raycast = () => {};
  }
  mergeStatic(still); group.add(still);
  mergeStatic(channel); mergeStatic(channelIce); group.add(channel, channelIce);
  if (pour) group.add(pour);
  // icicles, for the frozen months: off the rim, the paddles and the flume
  const icicles = new THREE.Group();
  const icicle = (ix: number, iy: number, iz: number, h: number) => {
    const c = new THREE.Mesh(new THREE.ConeGeometry(0.035, h, 4), ICE); c.rotation.x = Math.PI; c.position.set(ix, iy - h / 2, iz); icicles.add(c);
  };
  if (!dry) {
    for (let i = 0; i < 22; i++) {
      const a = (i / 22 - 0.5) * 2.5, side = i % 2 ? 1 : -1, rr = r - 0.12;
      icicle(Math.sin(a * 1.0) * rr, cy + Math.cos(a) * rr - 0.08, out + side * (half + 0.03), 0.16 + 0.26 * hash(i, seed));
    }
    for (let i = 0; i < 5; i++) icicle((i - 2) * 0.13, cy - 0.1, out + (i % 2 ? 0.1 : -0.1), 0.14 + 0.2 * hash(i, seed + 3));
    if (feed) for (let i = 0; i < flumeLen / 0.16; i++) icicle(pourAt.x + feed.up * i * 0.16, pourAt.y - 0.06, out + (i % 2 ? 0.16 : -0.16), 0.1 + 0.28 * hash(i, seed + 9));
  }
  if (icicles.children.length) mergeStatic(icicles);
  icicles.visible = false; group.add(icicles);

  // ---------- the water ----------
  const sheet = new Boxes(26, SHEET), foam = new Boxes(64, FOAM);
  const fx = new THREE.Group(); fx.position.z = out; fx.add(sheet.mesh, foam.mesh); group.add(fx);
  let run = 1, ang = hash(seed, 1) * 6.283, pace = 0, shown = -1;
  const rig: WheelRig = {
    group, flow: 0,
    get brisk() { return pace * run; },
    update(t, dt, frozen) {
      const speed = Math.abs(rig.flow), spin = feed ? -feed.up : rig.flow < 0 ? -1 : 1;
      // frozen: it slows to a stop over a few seconds (and starts again the same way)
      run += ((frozen || dry ? 0 : 1) - run) * Math.min(1, dt * 0.9);
      if (run < 0.002 || dry) run = 0;
      // (still water only rocks it round; a flume's fall drives it whatever the river does; rain swells both)
      const want = dry ? 0 : Math.max(speed < STILL ? 0.05 : 0.18 + 0.75 * Math.min(1, speed), feed ? 0.85 : 0) * (1 + 0.4 * U.uRain.value);
      pace += (want - pace) * Math.min(1, dt * 1.2);
      const step = 2 * Math.PI / paddles, bite = ((ang % step) + step) % step / step;
      ang += spin * pace * (0.85 + 0.35 * Math.exp(-6 * bite)) * run * dt;
      wheel.rotation.z = ang;
      const flowing = run > 0.25, k = Math.min(1, (run - 0.25) / 0.5) * Math.min(1, pace * 1.6);
      const solid = frozen && run < 0.05;
      icicles.visible = solid;
      channel.visible = !!feed && !solid; channelIce.visible = !!feed && solid;
      if (pour) pour.visible = flowing;
      if (!flowing || k < 0.12) { if (shown !== 0) { sheet.begin(); sheet.end(); foam.begin(); foam.end(); shown = 0; } return; }
      shown = 1;
      sheet.begin(); foam.begin();
      // sheets of water streaming off the paddles as they rise out of the river, in broken strands
      const exit = Math.PI - Math.acos(Math.min(1, axleOver / tip));
      for (let j = 0; j < paddles; j++) {
        const e = wrap(j * step - ang), u = spin * e;
        if (u > exit || u < exit - 1.0) continue;
        const fade = (u - (exit - 1.0)) / 1.0, tx = Math.sin(e) * tip, ty = cy + Math.cos(e) * tip;
        for (const z of [-0.13, -0.04, 0.05, 0.14]) {
          const cut = hash(j * 7 + z * 50, Math.floor(t * 9));
          if (cut < 0.25) continue;
          const h = (ty - dy) * (0.35 + 0.65 * fade) * (0.6 + 0.4 * cut) * k;
          if (h > 0.02) sheet.add(tx, ty - h / 2, z, 0.045, h, 0.045);
        }
      }
      // drips falling back off the rising side
      for (let i = 0; i < 10; i++) {
        const per = 0.55 + 0.25 * hash(i, 1), c = Math.floor(t / per + hash(i, 2)), p = t / per + hash(i, 2) - c;
        const e = spin * (1.0 + 1.3 * hash(i, c)), rr = 0.55 + 0.38 * hash(c, i), y0 = cy + Math.cos(e) * rr;
        if (y0 > dy) foam.add(Math.sin(e) * rr, y0 - (y0 - dy) * p * p, (hash(i * 3, c) - 0.5) * 0.32, 0.04, 0.055, 0.04);
      }
      // foam churning where the paddles cut in and out, trailing away downstream, and spray off them
      const reach = Math.sqrt(Math.max(0, tip * tip - axleOver * axleOver)), tick = Math.floor(t * 8);
      for (let i = 0; i < 30; i++) {
        const h1 = hash(i + seed, tick), h2 = hash(tick, i * 1.7);
        if (h1 < 0.12) continue;
        const at = i % 4, w = (0.07 + 0.1 * h2) * k;
        const fx0 = at === 0 ? (h1 - 0.5) * 1.0 : at === 1 ? -spin * reach + (h1 - 0.5) * 0.3 : at === 2 ? spin * (reach + 0.05) + (h1 - 0.5) * 0.3 : spin * (reach + 0.2 + 0.7 * h2);
        foam.add(fx0, dy + 0.035, (h2 - 0.5) * 0.5, w, 0.02, w * 1.3);
      }
      for (let i = 0; i < 12; i++) {
        const per = 0.4 + 0.2 * hash(i, 11), c = Math.floor(t / per + hash(i, 12)), p = t / per + hash(i, 12) - c;
        if (hash(c, i + 7) < 0.25) continue;
        const a = hash(i, c) * 6.283, rr = 0.06 + 0.16 * hash(c, i + 3), up = (0.09 + 0.14 * hash(i + 5, c)) * k;
        const fall = feed && i % 3 === 0, ox = fall ? pourAt.x : (i % 2 ? 1 : -1) * reach, oy = fall ? Math.max(dy, pourAt.y - 0.35) : dy + 0.03;
        foam.add(ox + Math.cos(a) * rr * p, oy + up * 4 * p * (1 - p), Math.sin(a) * rr * p, 0.042, 0.042, 0.042);
      }
      sheet.end(); foam.end();
    },
  };
  return rig;
}

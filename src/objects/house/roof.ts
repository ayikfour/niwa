import * as THREE from 'three';
import { boxGeo, colMat, texMat } from '../../render/textures';
import type { Roof, RoofMat } from './plan';

/**
 * Roofs over a rectangle, built in a frame where the ridge runs along X: gable (kirizuma), hipped (yosemune,
 * a pyramid when square) and hip-and-gable (irimoya). Every face is a grid draped over one height rule, so
 * faces meet exactly along the hips; the slope sags a little toward the eaves (sori) and kawara/shingle eave
 * corners turn up.
 */

export interface RoofMats { top: THREE.Material; edge: THREE.Material; ridge: THREE.Material; gable: THREE.Material; slat: THREE.Material }
export function roofMats(mat: RoofMat, tone: string, timber: string, gable: string): RoofMats {
  const tex = mat === 'kawara' ? 'tile' : mat;
  // (tile: the row of eave-tile ends catches the light, a crisp pale line along the roof's edge)
  const edge = mat === 'thatch' ? texMat('thatch', shade(tone, 0.8)) : mat === 'kawara' ? colMat('#9a9d9e') : colMat(shade(tone, 0.7));
  const ridge = mat === 'thatch' ? colMat('#4f4232') : mat === 'kawara' ? colMat('#4b4f51') : colMat('#4b3d32');
  return { top: texMat(tex, tone), edge, ridge, gable: colMat(gable), slat: colMat(timber) };
}
export function shade(hex: string, k: number) {
  return '#' + new THREE.Color(hex).multiplyScalar(k).getHexString();
}

const MORTAR = colMat('#d8d3c6');
const box = (g: THREE.Object3D, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat); m.position.set(x, y, z); g.add(m); return m;
};
const Z = new THREE.Vector3(0, 0, 1);
/** A box beam from a to b (its long axis along the line). */
export function beam(g: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, mat: THREE.Material) {
  const d = b.clone().sub(a), len = d.length();
  if (len < 1e-4) return;
  const m = new THREE.Mesh(boxGeo(w, h, len), mat);
  m.position.copy(a).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(Z, d.normalize());
  g.add(m);
}

/** A grid stretched over four plan corners (eave edge c0→c1, top edge c2→c3), its height from `y`. Faces up. */
export function patch(g: THREE.Object3D, c: [number, number][], y: (x: number, z: number) => number, nu: number, nv: number, mat: THREE.Material) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  const along = Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]);
  const p = (u: number, v: number): [number, number] => {
    const bx = c[0][0] + (c[1][0] - c[0][0]) * u, bz = c[0][1] + (c[1][1] - c[0][1]) * u;
    const tx = c[3][0] + (c[2][0] - c[3][0]) * u, tz = c[3][1] + (c[2][1] - c[3][1]) * u;
    return [bx + (tx - bx) * v, bz + (tz - bz) * v];
  };
  // distance up the slope (for the texture), accumulated along the middle line
  let run = 0, prev: THREE.Vector3 | null = null;
  const vs: number[] = [];
  for (let j = 0; j <= nv; j++) {
    const [x, z] = p(0.5, j / nv), q = new THREE.Vector3(x, y(x, z), z);
    if (prev) run += q.distanceTo(prev);
    vs.push(run); prev = q;
  }
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const [x, z] = p(i / nu, j / nv);
    pos.push(x, y(x, z), z);
    uv.push((i / nu - 0.5) * along / 2, vs[j] / 2);
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * (nu + 1) + i, b = a + 1, d = a + nu + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  // face it upward whichever way round the corners came
  const v0 = new THREE.Vector3().fromArray(pos, idx[0] * 3), v1 = new THREE.Vector3().fromArray(pos, idx[1] * 3), v2 = new THREE.Vector3().fromArray(pos, idx[2] * 3);
  if (v1.sub(v0).cross(v2.sub(v0)).y < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, mat));
}

/** A hanging strip under an edge (the eave's thickness): points along the top edge, dropped by `drop`. Faces `out`. */
export function fascia(g: THREE.Object3D, pts: THREE.Vector3[], drop: number, mat: THREE.Material, out: THREE.Vector3) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  let s = 0;
  pts.forEach((p, i) => {
    if (i) s += p.distanceTo(pts[i - 1]);
    pos.push(p.x, p.y, p.z, p.x, p.y - drop, p.z);
    uv.push(s / 2, 0, s / 2, drop / 2);
  });
  for (let i = 0; i < pts.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const a = new THREE.Vector3().fromArray(pos, 0), b = new THREE.Vector3().fromArray(pos, 3), c = new THREE.Vector3().fromArray(pos, 6);
  if (b.sub(a).cross(c.sub(a)).dot(out) < 0) for (let k = 0; k < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];
  geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, mat));
}

/** A vertical gable infill in the plane x = at: from `bottom(z)` up to `top(z)` for z in [-hz, hz]. Faces +X when side > 0. */
function gableWall(g: THREE.Object3D, at: number, hz: number, bottom: (z: number) => number, top: (z: number) => number, mat: THREE.Material, side: number) {
  const n = 12, pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) {
    const z = -hz + 2 * hz * i / n, b = bottom(z), t = Math.max(b, top(z));
    pos.push(at, b, z, at, t, z);
    uv.push(z / 2, b / 2, z / 2, t / 2);
  }
  for (let i = 0; i < n; i++) {
    const a = i * 2;
    // (a → a+1 runs up, a → a+2 along +z: up × along faces +X)
    if (side > 0) idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    else idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  g.add(new THREE.Mesh(geo, mat));
}

export interface RoofOut {
  /** Ridge height and half length (in the roof frame), and where smoke comes out. */
  ridgeY: number;
  smoke: THREE.Vector3;
}

/**
 * The main roof in its own frame (ridge along X), over a body of half sizes (bx, bz) whose walls stop at `plate`.
 */
export function mainRoof(g: THREE.Object3D, roof: Roof, bx: number, bz: number, plate: number, m: RoofMats): RoofOut {
  const ax = bx + roof.eave, az = bz + roof.eave, R = az, s = roof.slope;
  const ye = plate - s * roof.eave;
  const hb = Math.min(az, roof.hip * az);
  let gx = Math.max(0, ax - hb);
  const form = roof.form === 'irimoya' && gx < 0.3 ? 'yosemune' : roof.form;
  if (form === 'yosemune') gx = Math.max(0, ax - az);
  const hip = form === 'yosemune' ? az : form === 'irimoya' ? hb : 0;
  // a gable roof's ends: how far it reaches each way (short at a party wall)
  const vL = form === 'kirizuma' ? bx + (roof.verges?.[0] ?? roof.eave) : ax, vR = form === 'kirizuma' ? bx + (roof.verges?.[1] ?? roof.eave) : ax;
  const short = [vL < bx + 0.1, vR < bx + 0.1];
  // and its eaves front (+z) and back: short where a wing joins the part it serves
  const zOf = (sz: number) => (form === 'kirizuma' ? bz + (roof.eaves?.[sz > 0 ? 0 : 1] ?? roof.eave) : az);
  const H = (r: number, x: number, z: number) => {
    const t = Math.min(1, Math.max(0, r / R));
    const corner = Math.pow(Math.max(Math.abs(x) / (x < 0 ? vL : vR), Math.abs(z) / az), 6);
    return ye + s * R * (t - roof.sori * t * (1 - t)) + roof.lift * corner * (1 - t) * (1 - t);
  };
  const front = (x: number, z: number) => H(az - Math.abs(z), x, z);
  const end = (x: number, z: number) => H(ax - Math.abs(x), x, z);
  const nu = Math.max(6, Math.round(ax * 4)), nv = 8;
  const ridgeY = ye + s * R;
  const verge = form === 'irimoya' ? 0.07 : 0;

  for (const sz of [-1, 1]) {
    // the long slopes: hipped part below the break, then up to the ridge
    if (hip > 0) patch(g, [[-ax, sz * az], [ax, sz * az], [gx, sz * (az - hip)], [-gx, sz * (az - hip)]], front, nu, 4, m.top);
    if (hip < az) {
      const x0 = form === 'kirizuma' ? -vL : -(gx + verge), x1 = form === 'kirizuma' ? vR : gx + verge;
      const ze = hip > 0 ? az - hip : zOf(sz);
      patch(g, [[x0, sz * ze], [x1, sz * ze], [x1, 0], [x0, 0]], front, nu, nv, m.top);
    }
    // eave edge thickness
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= nu * 2; i++) { const x = -vL + (vL + vR) * i / (nu * 2); pts.push(new THREE.Vector3(x, front(x, sz * zOf(sz)), sz * zOf(sz))); }
    fascia(g, pts, roof.thick, m.edge, new THREE.Vector3(0, 0, sz));
  }
  for (const sx of [-1, 1]) {
    if (hip > 0) {
      patch(g, [[sx * ax, -az], [sx * ax, az], [sx * gx, az - hip], [sx * gx, -(az - hip)]], end, Math.max(4, Math.round(az * 4)), 4, m.top);
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 16; i++) { const z = -az + 2 * az * i / 16; pts.push(new THREE.Vector3(sx * ax, end(sx * ax, z), z)); }
      fascia(g, pts, roof.thick, m.edge, new THREE.Vector3(sx, 0, 0));
    }
    if (form === 'kirizuma') {
      // verge thickness, and the gable end wall at the body's end
      const pts: THREE.Vector3[] = [];
      const vx = sx * (sx < 0 ? vL : vR);
      for (let i = 0; i <= 16; i++) { const z = -zOf(-1) + (zOf(-1) + zOf(1)) * i / 16; pts.push(new THREE.Vector3(vx, front(vx, z), z)); }
      fascia(g, pts, roof.thick, m.edge, new THREE.Vector3(sx, 0, 0));
      gableWall(g, sx * bx, bz, () => plate - 0.02, (z) => front(sx * bx, z) - roof.thick * 0.6, m.gable, sx);
      // the exposed beams across the gable
      const tie = plate + (ridgeY - plate) * 0.42;
      box(g, 0.05, 0.07, 2 * Math.max(0.1, bz - (tie - plate) / s), sx * (bx + 0.02), tie, 0, m.slat);
      box(g, 0.05, ridgeY - plate - 0.05, 0.07, sx * (bx + 0.02), (plate + ridgeY) / 2 - 0.05, 0, m.slat);
    }
    if (form === 'irimoya') {
      // the small gable above the hip, set back a little, with a lattice of slats (or a smoke vent under thatch)
      const at = sx * (gx - 0.03), hz = az - hip, yb = H(hip, sx * gx, 0);
      gableWall(g, at, hz, () => yb - 0.02, (z) => front(sx * gx, z) - roof.thick * 0.5, m.gable, sx);
      if (roof.mat !== 'thatch' && roof.slats !== false) for (let k = -3; k <= 3; k++) {
        const z = k * hz / 4, top = front(sx * gx, z) - roof.thick * 0.5;
        if (top - yb > 0.06) box(g, 0.03, top - yb, 0.03, at + sx * 0.02, (top + yb) / 2, z, m.slat);
      }
      box(g, 0.05, 0.07, 2 * hz, at + sx * 0.03, yb + 0.03, 0, m.slat);
    }
  }

  // ---------- ridge and hips ----------
  const rw = roof.mat === 'thatch' ? 0.34 : roof.mat === 'kawara' ? 0.2 : 0.12, rh = roof.mat === 'thatch' ? 0.2 : roof.mat === 'kawara' ? 0.16 : 0.1;
  const rx = form === 'kirizuma' ? ax + 0.02 : gx + verge;
  // (a gable roof's ridge runs end to end, which may be short of the eaves at a party wall)
  const [r0, r1] = form === 'kirizuma' ? [-vL - (short[0] ? 0 : 0.02), vR + (short[1] ? 0 : 0.02)] : [-rx, rx], rc = (r0 + r1) / 2;
  if (rx > 0.08) {
    box(g, r1 - r0, rh, rw, rc, ridgeY + rh / 2 - 0.04, 0, m.ridge);
    // the white mortar line (menudo) where the ridge tiles sit on the roof
    if (roof.mat === 'kawara') box(g, r1 - r0, 0.035, rw + 0.06, rc, ridgeY - 0.045, 0, MORTAR);
    if (roof.mat === 'kawara') for (const [x, k] of [[r0, 0], [r1, 1]]) if (!short[k]) box(g, 0.14, rh + 0.12, rw + 0.06, x, ridgeY + rh / 2 + 0.02, 0, m.ridge); // oni-gawara
    if (roof.mat === 'thatch') {
      // the saddle pieces (umanori) that hold the ridge cap down
      const n = Math.max(2, Math.round(2 * rx / 0.32));
      for (let i = 0; i < n; i++) box(g, 0.07, 0.08, rw + 0.2, -rx + (i + 0.5) * 2 * rx / n, ridgeY + rh + 0.0, 0, m.slat);
    }
  } else {
    // a pyramid: a small finial at the apex (a low cap under thatch)
    if (roof.mat === 'thatch') box(g, rw * 0.8, rh * 0.7, rw * 0.8, 0, ridgeY + rh * 0.1, 0, m.ridge);
    else box(g, rw * 0.6, rh * 1.1, rw * 0.6, 0, ridgeY + rh * 0.35, 0, m.ridge);
  }
  if (hip > 0 && roof.mat !== 'thatch') for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 5; i++) {
      const t = i / 5, x = sx * (ax + (gx - ax) * t), z = sz * (az - hip * t);
      pts.push(new THREE.Vector3(x, front(x, z) + 0.03, z));
    }
    for (let i = 0; i < 5; i++) beam(g, pts[i], pts[i + 1], roof.mat === 'kawara' ? 0.1 : 0.06, roof.mat === 'kawara' ? 0.08 : 0.05, m.ridge);
  }
  const smoke = form === 'irimoya' ? new THREE.Vector3(gx - 0.1, ridgeY - 0.15, 0)
    : new THREE.Vector3(rx > 0.3 ? rx * 0.6 : 0, ridgeY + rh, 0);
  return { ridgeY, smoke };
}

/** A pent roof (hisashi) in a side's frame: from the wall (z = 0) at height y out to z = out, along x0..x1. */
export function skirtRoof(g: THREE.Object3D, x0: number, x1: number, out: number, y: number, slope: number, thick: number, m: RoofMats) {
  const Y = (_x: number, z: number) => y - slope * z;
  patch(g, [[x0, out], [x1, out], [x1, -0.03], [x0, -0.03]], Y, Math.max(2, Math.round((x1 - x0) * 3)), 2, m.top);
  const pts = [new THREE.Vector3(x0, Y(0, out), out), new THREE.Vector3(x1, Y(0, out), out)];
  fascia(g, pts, thick, m.edge, new THREE.Vector3(0, 0, 1));
  for (const [x, sx] of [[x0, -1], [x1, 1]] as const)
    fascia(g, [new THREE.Vector3(x, Y(0, -0.03), -0.03), new THREE.Vector3(x, Y(0, out), out)], thick, m.edge, new THREE.Vector3(sx, 0, 0));
  // the flashing where it meets the wall
  box(g, x1 - x0, 0.05, 0.06, (x0 + x1) / 2, y + 0.01, 0.0, m.ridge);
}

/**
 * The roof of a courtyard house, in its own frame: one ring over the rooms round an open court, hipped at the
 * outer corners, valleys at the inner ones, its ridge running round over the middle of the rooms. `bx, bz`: the
 * body's half sizes, `cx, cz`: the court's (the rooms as deep each way, so the hips and valleys meet true).
 */
export function courtRoof(g: THREE.Object3D, roof: Roof, bx: number, bz: number, cx: number, cz: number, plate: number, m: RoofMats) {
  const s = roof.slope, e = roof.eave, ei = Math.min(0.28, e);
  const ax = bx + e, az = bz + e, ix = cx - ei, iz = cz - ei, rx = (bx + cx) / 2, rz = (bz + cz) / 2;
  const ye = plate - s * e, ridge = ye + s * (ax - rx);
  // outside the ridge ring: rising from the outer eaves; inside it: falling to the court's eaves
  const outer = (x: number, z: number) => ye + s * Math.min(ax - Math.abs(x), az - Math.abs(z));
  const inner = (x: number, z: number) => ridge - s * Math.max(0, Math.min(rx - Math.abs(x), rz - Math.abs(z)));
  const nu = Math.max(6, Math.round(ax * 4));
  for (const sz of [-1, 1]) {
    patch(g, [[-ax, sz * az], [ax, sz * az], [rx, sz * rz], [-rx, sz * rz]], outer, nu, 4, m.top);
    patch(g, [[-ix, sz * iz], [ix, sz * iz], [rx, sz * rz], [-rx, sz * rz]], inner, nu, 3, m.top);
  }
  for (const sx of [-1, 1]) {
    patch(g, [[sx * ax, -az], [sx * ax, az], [sx * rx, rz], [sx * rx, -rz]], outer, Math.max(4, Math.round(az * 4)), 4, m.top);
    patch(g, [[sx * ix, -iz], [sx * ix, iz], [sx * rx, rz], [sx * rx, -rz]], inner, Math.max(4, Math.round(az * 4)), 3, m.top);
  }
  // eave edges, out and round the court
  const edge = (x0: number, z0: number, x1: number, z1: number, h: (x: number, z: number) => number, out: THREE.Vector3) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 12; i++) { const x = x0 + (x1 - x0) * i / 12, z = z0 + (z1 - z0) * i / 12; pts.push(new THREE.Vector3(x, h(x, z), z)); }
    fascia(g, pts, roof.thick, m.edge, out);
  };
  for (const k of [-1, 1]) {
    edge(-ax, k * az, ax, k * az, outer, new THREE.Vector3(0, 0, k)); edge(k * ax, -az, k * ax, az, outer, new THREE.Vector3(k, 0, 0));
    edge(-ix, k * iz, ix, k * iz, inner, new THREE.Vector3(0, 0, -k)); edge(k * ix, -iz, k * ix, iz, inner, new THREE.Vector3(-k, 0, 0));
  }
  // the ridge running round, its mortar line, and the hips at the outer corners
  const rw = 0.18, rh = 0.14;
  for (const k of [-1, 1]) {
    box(g, 2 * rx + rw, rh, rw, 0, ridge + rh / 2 - 0.04, k * rz, m.ridge);
    box(g, rw, rh, 2 * rz, k * rx, ridge + rh / 2 - 0.04, 0, m.ridge);
    if (roof.mat === 'kawara') {
      box(g, 2 * rx + rw + 0.06, 0.035, rw + 0.06, 0, ridge - 0.045, k * rz, MORTAR);
      box(g, rw + 0.06, 0.035, 2 * rz, k * rx, ridge - 0.045, 0, MORTAR);
    }
  }
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    beam(g, new THREE.Vector3(sx * ax, ye + 0.03, sz * az), new THREE.Vector3(sx * rx, ridge + 0.03, sz * rz), 0.1, 0.08, m.ridge);
    box(g, 0.16, rh + 0.1, 0.16, sx * rx, ridge + rh / 2, sz * rz, m.ridge);
  }
  return { ridgeY: ridge };
}

/**
 * A karahafu: the cusped gable of an entrance porch, its roof rising from the eaves either side in a bell curve
 * (hollow low, swelling high) to a rounded ridge, the curve's board bold across the front. In its own frame:
 * the gable faces +z, from the wall (z = 0) out to z = len, `w` wide at the eaves, the eaves at `y`.
 */
export function karahafuRoof(g: THREE.Object3D, w: number, len: number, y: number, rise: number, thick: number, m: RoofMats, board: THREE.Material) {
  const half = w / 2, H = (x: number) => {
    const u = Math.min(1, Math.abs(x) / half);
    return y + rise * (1 + Math.cos(Math.PI * u)) / 2 + 0.05 * Math.pow(u, 8);
  };
  const h = (x: number) => H(x);
  for (const sx of [-1, 1]) patch(g, [[sx * half, 0], [sx * half, len], [0, len], [0, 0]], (x) => h(x), 2, 10, m.top);
  // the bold curved board across the front, and its thinner echo behind
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) { const x = -half + w * i / 24; pts.push(new THREE.Vector3(x, H(x), len)); }
  fascia(g, pts, thick * 1.8, board, new THREE.Vector3(0, 0, 1));
  fascia(g, pts.map((p) => p.clone().setZ(len - 0.02)), thick * 1.8, board, new THREE.Vector3(0, 0, -1));
  // the rounded ridge along it
  box(g, 0.16, 0.1, len + 0.04, 0, H(0) + 0.04, len / 2, m.ridge);
  box(g, 0.2, 0.18, 0.12, 0, H(0) + 0.06, len, m.ridge);
  return H;
}

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { NOISE, PPU, U } from '../render/shared';
import { colMat } from '../render/textures';
import { BUND, canalSide, fieldShape, type PaddyPhase, type PaddyPlan } from './paddy';
import { DIRS, HALF, N, World } from './world';

/**
 * Water spilling from one rice terrace to the next: where a plot's notch (mizuguchi) lets it out, a thin trickle
 * slides down the face of the stone wall below, a few pixels wide, in broken strands sliding down, glassy over the lip and
 * white where it lands.
 */
/** The trickle's material: its heights in the world (a wall's trickle), or in its own model's space (`local`). */
function spillShader(local: boolean) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: U.uTime, uPPU: U.uPPU, uMid: U.uWaterMid, uLight: U.uWaterShallow, uFoam: U.uFoamColor, uTint: U.uTint },
    vertexShader: `attribute float aAcross; attribute float aTop; attribute float aBottom; varying float vAcross; varying float vTop; varying float vBottom; varying vec3 vW;
      void main(){ vAcross = aAcross; vTop = aTop; vBottom = aBottom; vec4 w = modelMatrix * vec4(position, 1.0); vW = ${local ? 'position' : 'w.xyz'}; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `${NOISE} varying float vAcross; varying float vTop; varying float vBottom; varying vec3 vW;
      uniform float uTime; uniform float uPPU; uniform vec3 uMid; uniform vec3 uLight; uniform vec3 uFoam; uniform vec3 uTint;
      void main(){
        // a strand per art pixel across, each sliding down at its own pace and broken now and then
        float col = floor(vAcross * uPPU), run = (vW.y + uTime * (0.9 + 0.5 * hash2(vec2(col, 1.0)))) * uPPU;
        float seg = hash2(vec2(col, floor(run / 3.0)));
        float drop = vTop - vW.y, left = vW.y - vBottom;
        if (seg < 0.16 && drop > 2.0 / uPPU && left > 2.0 / uPPU) discard;
        vec3 c = seg > 0.72 ? uLight : seg < 0.36 ? uMid : mix(uMid, uLight, 0.5);
        if (drop < 2.0 / uPPU) c = uLight;      // the glassy curve over the lip
        if (left < 3.0 / uPPU) c = uFoam;       // white where it lands
        gl_FragColor = vec4(c * uTint, 1.0);
      }`,
  });
}
const spillMat = spillShader(false), pourMat = spillShader(true);

/**
 * A pour of water falling from a spout, in a model's own space: from (0, top, 0) down to `bottom`, bowing out along
 * -z by `bow` as it falls, `width` across (x), with a narrower sheet across it so it has body from every side. Broken
 * strands sliding down, glassy at the lip, white where it lands, like the terraces' trickles.
 */
export function pourMesh(width: number, top: number, bottom: number, bow: number) {
  const pos: number[] = [], across: number[] = [], tops: number[] = [], bottoms: number[] = [], idx: number[] = [], rows = 8;
  const sheet = (w: number, alongX: boolean, offset: number) => {
    const b = pos.length / 3;
    for (let k = 0; k <= rows; k++) {
      const d = k / rows, y = top - (top - bottom) * d, z = -bow * Math.sqrt(d);
      for (const side of [-1, 1]) {
        pos.push(alongX ? side * w / 2 : 0, y, z + (alongX ? 0 : side * w / 2));
        across.push(offset + (side + 1) / 2 * w); tops.push(top); bottoms.push(bottom);
      }
      if (k) { const v = b + k * 2; idx.push(v - 2, v - 1, v, v - 1, v + 1, v); }
    }
  };
  sheet(width, true, 0); sheet(width * 0.55, false, width + 0.3);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aAcross', new THREE.Float32BufferAttribute(across, 1));
  g.setAttribute('aTop', new THREE.Float32BufferAttribute(tops, 1));
  g.setAttribute('aBottom', new THREE.Float32BufferAttribute(bottoms, 1));
  g.setIndex(idx);
  const m = new THREE.Mesh(g, pourMat);
  m.frustumCulled = false;
  return m;
}

/** How far the trickle stands out from the wall's face (clear of its stones), and how wide it is. */
const OUT = 0.11, WIDTH = 0.12;

/** The trickles under every notch in the plan, as one mesh (null when there are none). */
export function spillMesh(W: World, plan: PaddyPlan) { return trickleMesh(W, plan.spills); }

/** Where water pours over a step: off tile `t`'s side `d` (DIRS), `at` along that edge (0 to 1), `width` wide. */
export interface Pour { t: number; d: number; at: number; width?: number }

/** Trickles down the faces of the steps below these edges, as one mesh (null when there are none). */
export function trickleMesh(W: World, pours: readonly Pour[]) {
  // (an edge with no step below it has nothing to pour down)
  const parts: THREE.BufferGeometry[] = [];
  for (const { t, d, at, width = WIDTH } of pours) {
    const tx = t % N, tz = (t / N) | 0, [dx, dz] = DIRS[d], ax = Math.abs(dz), az = Math.abs(dx);
    const top = W.topY(tx, tz), bottom = W.topY(tx + dx, tz + dz);
    if (top - bottom < 0.1) continue;
    const ex = tx - HALF + 0.5 + dx * 0.5 + ax * (at - 0.5), ez = tz - HALF + 0.5 + dz * 0.5 + az * (at - 0.5);
    // the wall's face at height y: walk in from the low side until the ground rises to it
    const face = (y: number): [number, number] => {
      let px = ex + dx * 0.6, pz = ez + dz * 0.6;
      for (let step = 0.6; step >= -0.45; step -= 1 / 32) {
        const fx = ex + dx * step, fz = ez + dz * step;
        if (W.groundAt(fx, fz) >= y) break;
        px = fx; pz = fz;
      }
      return [px, pz];
    };
    // it slides down the face of the wall, which leans back as it rises (each course set back a touch)
    const rows = 8, pos: number[] = [], across: number[] = [], tops: number[] = [], bottoms: number[] = [], idx: number[] = [];
    for (let k = 0; k <= rows; k++) {
      const y = top + 0.01 - (top + 0.01 - bottom) * (k / rows), [fx, fz] = face(Math.max(bottom + 0.03, Math.min(y, top - 0.02)));
      for (const side of [-1, 1]) {
        pos.push(fx + dx * OUT + ax * side * width / 2, y, fz + dz * OUT + az * side * width / 2);
        across.push((side + 1) / 2 * width); tops.push(top + 0.01); bottoms.push(bottom);
      }
      if (k) { const v = k * 2; idx.push(v - 2, v - 1, v, v - 1, v + 1, v); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aAcross', new THREE.Float32BufferAttribute(across, 1));
    g.setAttribute('aTop', new THREE.Float32BufferAttribute(tops, 1));
    g.setAttribute('aBottom', new THREE.Float32BufferAttribute(bottoms, 1));
    g.setIndex(idx);
    parts.push(g);
  }
  if (!parts.length) return null;
  const mesh = new THREE.Mesh(mergeGeometries(parts), spillMat);
  parts.forEach((g) => g.dispose());
  mesh.frustumCulled = false;
  return mesh;
}

/**
 * The intake gates (suimon): over each field's intake channel, mid-bank, a little timber sluice: two posts either side
 * of the channel, a beam across their tops, and the board between them, drawn up while the fields are flooded
 * (spring and summer) and let down to shut the water out once they're drained.
 */
export function gateGroup(W: World, plan: PaddyPlan, phase: PaddyPhase) {
  const group = new THREE.Group(), timber: THREE.BufferGeometry[] = [], boards: THREE.BufferGeometry[] = [];
  const S = PPU / 16, open = phase <= 1;
  for (const [key, at] of plan.intake) {
    const t = key >> 2, d = key & 3, tx = t % N, tz = (t / N) | 0, [dx, dz] = DIRS[d], ax = Math.abs(dz), az = Math.abs(dx);
    // where along the edge, and how far in: the middle of the bank (it begins where the field's ground levels out)
    const ex = dx ? (dx < 0 ? 0 : PPU) : at * PPU, ez = dz ? (dz < 0 ? 0 : PPU) : at * PPU;
    const inset = -fieldShape(W, plan, tx, tz, PPU).from(d, ex, ez), bank = canalSide(W, tx, tz, tx + dx, tz + dz) ? BUND.outer : BUND.bank;
    const inward = (inset + bank * S / 2) / PPU;
    const x = tx - HALF + ex / PPU - dx * inward, z = tz - HALF + ez / PPU - dz * inward, y = W.heightAt(x, z);
    const box = (list: THREE.BufferGeometry[], w: number, h: number, depth: number, along: number, up: number) => {
      // w runs along the edge, depth across it (along the channel)
      const g = new THREE.BoxGeometry(ax ? w : depth, h, ax ? depth : w);
      g.translate(x + ax * along, y + up, z + az * along); list.push(g);
    };
    for (const side of [-1, 1]) box(timber, 0.05, 0.34, 0.05, side * 0.11, 0.16);
    box(timber, 0.3, 0.04, 0.05, 0, 0.33);
    box(boards, 0.18, 0.17, 0.03, 0, open ? 0.23 : 0.085);
  }
  for (const [list, color] of [[timber, '#5e4a33'], [boards, '#8a6c47']] as const) {
    if (!list.length) continue;
    const mesh = new THREE.Mesh(mergeGeometries(list), colMat(color));
    list.forEach((g) => g.dispose());
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return group;
}

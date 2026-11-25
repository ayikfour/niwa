import * as THREE from 'three';
import { colMat } from '../../render/textures';
import type { Rng } from '../build';
import { makeRng } from '../../render/shared';
import { box, shojiPaper, STONE, STONE_D, type Mats } from './houseMesh';
import { PROP_SCALE, type Prop } from './props';

/** Draws the things about a townhouse (chosen in props.ts). */

/** Red paper lanterns: deep red by day, glowing at night (main.ts lerps it with the hour). */
export const chochinRed = new THREE.MeshBasicMaterial({ color: '#b5352b' });
const BLACK = colMat('#1f1b18'), BAMBOO = colMat('#b49a64'), BAMBOO_D = colMat('#8a7448'), GUARD = colMat('#8a7350');
const SIGN = colMat('#3a2a20'), SIGN_FACE = colMat('#e2d6b4'), POT = colMat('#9a5a3c'), POT_B = colMat('#3c5a7a');
const LEAF = colMat('#4f6b3a'), LEAF_L = colMat('#6c8a46'), BUCKET = colMat('#b8342b'), METAL = colMat('#3a3c40');
const LOG_END = colMat('#c49a68'), LOG = colMat('#6b4f36'), BARREL = colMat('#7a5a3e'), HOOP = colMat('#2e2a26');
const BLOOMS = ['#e889a8', '#d84a4a', '#f0d25a', '#f2eee4', '#9b7fd0'].map((c) => colMat(c));
const CLOTH = ['#f2eee4', '#3e5f8a', '#e2a7b5', '#d9c27a'].map((c) => colMat(c));
const SOIL = colMat('#49372c'), RED_RIB = colMat('#873328');

/** Draws a prop into its side's group `g` (the frame's origin at the middle of the wall, on the ground); returns its lights (frame space). */
export function drawProp(g: THREE.Object3D, p: Prop, L: { floor: number; head: number; plate: number }, m: Mats, frameRoof: number): THREE.Vector3[] {
  const rng = makeRng(p.seed);
  // the things on the ground are drawn larger than life, and out past the pent roof's shadow: true to size they
  // would be a few dark pixels at the foot of the wall
  const big = PROP_SCALE[p.kind];
  if (big) {
    const [S, z] = big, s = new THREE.Group();
    s.position.set(p.x, 0, z); s.scale.setScalar(S); g.add(s);
    return drawSized(s, { ...p, x: 0, w: p.w / S }, L, m, rng, frameRoof).map((v) => v.multiplyScalar(S).add(s.position));
  }
  return drawSized(g, p, L, m, rng, frameRoof);
}

function drawSized(g: THREE.Object3D, p: Prop, L: { floor: number; head: number; plate: number }, m: Mats, rng: Rng, frameRoof: number): THREE.Vector3[] {
  const lights: THREE.Vector3[] = [], f = L.floor;
  switch (p.kind) {
    case 'chochin': {
      // a round paper lantern on a bracket out of the wall, beside the door (two when `w`: either side)
      // (larger than life too, hung out to the pent roof's edge)
      const paper = p.tone === 'paper' ? shojiPaper : chochinRed, y = L.head - 0.1, z = p.z ?? 0.3;
      for (const x of p.w ? [p.x, p.x - p.w] : [p.x]) {
        box(g, 0.035, 0.035, z, x, y + 0.27, z / 2, m.timber);
        box(g, 0.015, 0.08, 0.015, x, y + 0.22, z, BLACK);
        box(g, 0.17, 0.06, 0.17, x, y + 0.17, z, BLACK);
        box(g, 0.24, 0.26, 0.24, x, y, z, paper);
        box(g, 0.2, 0.32, 0.2, x, y, z, paper);
        // Broad ribs read as a paper lantern even at the island's small pixel scale.
        for (const dy of [-0.12, -0.06, 0.02, 0.1]) box(g, 0.246, 0.012, 0.246, x, y + dy, z, p.tone === 'paper' ? BAMBOO_D : RED_RIB);
        box(g, 0.17, 0.06, 0.17, x, y - 0.18, z, BLACK);
        lights.push(new THREE.Vector3(x, y, z + 0.1));
      }
      break;
    }
    case 'kanban': {
      if (p.n === 0) {
        // At the pent roof's outer edge, clear of the balcony rails and laundry behind it.
        const y = frameRoof, w = p.w;
        for (const s of [-1, 1]) box(g, 0.05, 0.3, 0.05, p.x + s * (w / 2 - 0.1), y + 0.15, 0.4, m.timber);
        box(g, w, 0.3, 0.05, p.x, y + 0.38, 0.42, SIGN);
        box(g, w - 0.1, 0.2, 0.02, p.x, y + 0.38, 0.45, SIGN_FACE);
        for (let k = 0; k < 3; k++) box(g, 0.07, 0.12, 0.01, p.x - w / 4 + k * w / 4, y + 0.38, 0.465, SIGN);
        box(g, w - 0.14, 0.018, 0.012, p.x, y + 0.3, 0.466, SIGN);
      } else {
        // a one-storey shop: a tall board hung by the door
        box(g, 0.2, 0.62, 0.04, p.x, L.head - 0.32, 0.12, SIGN);
        box(g, 0.13, 0.52, 0.01, p.x, L.head - 0.32, 0.145, SIGN_FACE);
        box(g, 0.03, 0.03, 0.12, p.x, L.head + 0.02, 0.06, m.timber);
        for (let k = 0; k < 3; k++) {
          const mark = box(g, 0.065, 0.065, 0.012, p.x, L.head - 0.15 - k * 0.16, 0.156, SIGN);
          mark.rotation.z = p.seed % 2 ? Math.PI / 4 : 0;
        }
      }
      break;
    }
    case 'bench': {
      // a fold-down bench (battari shōgi) against the shop front
      box(g, p.w, 0.04, 0.24, p.x, f + 0.22, 0.16, m.deck);
      box(g, p.w, 0.015, 0.018, p.x, f + 0.246, 0.16, m.timber);
      for (const s of [-1, 1]) box(g, 0.04, f + 0.2, 0.04, p.x + s * (p.w / 2 - 0.06), (f + 0.2) / 2, 0.24, m.timber);
      break;
    }
    case 'pots': {
      // A small collection: herbs, a clipped bush and flowers, with one household flower colour.
      const n = p.n ?? 3;
      for (let k = 0; k < n; k++) {
        const item = makeRng(p.seed ^ Math.imul(k + 1, 0x9e3779b9));
        const x = p.x - p.w / 2 + (k + 0.5) * p.w / n, s = 0.09 + item() * 0.03, h = 0.12 + item() * 0.16;
        box(g, s, s * 0.9, s, x, s * 0.45, 0.14, item() < 0.3 ? POT_B : POT);
        box(g, s * 1.16, 0.025, s * 1.16, x, s * 0.86, 0.14, POT);
        box(g, s * 0.85, 0.012, s * 0.85, x, s * 0.96, 0.14, SOIL);
        const base = s * 0.95, form = Math.floor(item() * 3), leaf = item() < 0.5 ? LEAF : LEAF_L;
        if (form === 0) {
          box(g, 0.024, h, 0.024, x, base + h / 2, 0.14, LEAF);
          for (const side of [-1, 1]) for (let j = 0; j < 2; j++) {
            const sprig = box(g, 0.08, 0.035, 0.06, x + side * 0.035, base + h * (0.35 + j * 0.4), 0.14, leaf);
            sprig.rotation.z = side * 0.35;
          }
        } else if (form === 1) {
          box(g, s * 1.3, h * 0.65, s * 1.3, x, base + h * 0.4, 0.14, leaf);
          box(g, s * 0.85, h * 0.45, s, x - 0.015, base + h * 0.8, 0.14, LEAF_L);
        } else {
          box(g, 0.025, h, 0.025, x, base + h / 2, 0.14, LEAF);
          box(g, 0.11, 0.035, 0.065, x, base + h * 0.4, 0.14, leaf);
          const bloom = BLOOMS[p.seed % BLOOMS.length];
          box(g, s * 1.15, 0.05, s * 0.7, x, base + h, 0.14, bloom);
          box(g, s * 0.65, 0.055, s * 1.1, x, base + h, 0.14, bloom);
          box(g, 0.035, 0.018, 0.035, x, base + h + 0.03, 0.14, BAMBOO);
        }
      }
      break;
    }
    case 'bicycle': {
      // a bicycle leaning on the wall: two wheels (rings of short bars), a frame in its colour, a basket in front
      const frame = colMat(p.tone ?? '#2a2d33'), r = 0.17, y = r + 0.025, z = 0.12;
      for (const s of [-1, 1]) {
        const cx = p.x + s * 0.27;
        for (let k = 0; k < 10; k++) {
          const a = k / 10 * Math.PI * 2, bar = box(g, 0.11, 0.025, 0.025, cx + Math.cos(a) * r, y + Math.sin(a) * r, z, BLACK);
          bar.rotation.z = a + Math.PI / 2;
        }
      }
      const bar = (x0: number, y0: number, x1: number, y1: number) => {
        const b = box(g, Math.hypot(x1 - x0, y1 - y0), 0.03, 0.03, (x0 + x1) / 2, (y0 + y1) / 2, z, frame);
        b.rotation.z = Math.atan2(y1 - y0, x1 - x0);
      };
      const back = p.x - 0.27, frontX = p.x + 0.27, pedal = p.x - 0.03;
      bar(back, y, pedal, y); bar(pedal, y, p.x + 0.2, y + 0.24); bar(back, y, p.x - 0.1, y + 0.26); bar(p.x - 0.1, y + 0.26, pedal, y);
      bar(p.x + 0.2, y + 0.24, frontX, y); bar(p.x - 0.1, y + 0.26, p.x + 0.2, y + 0.24);
      box(g, 0.1, 0.03, 0.05, p.x - 0.11, y + 0.3, z, BLACK); // saddle
      box(g, 0.03, 0.03, 0.16, p.x + 0.2, y + 0.3, z, METAL); // handlebar
      box(g, 0.13, 0.09, 0.12, p.x + 0.29, y + 0.27, z, METAL); // basket
      break;
    }
    case 'inuyarai': {
      // a guard of bamboo slats bent out from the wall's foot and back up to it
      const n = Math.max(4, Math.round(p.w / 0.07));
      for (let k = 0; k <= n; k++) {
        const x = p.x - p.w / 2 + p.w * k / n;
        const segs: [number, number][] = [[0.02, 0.26], [0.26, 0.32], [0.52, 0.24], [0.72, 0.06]];
        let [py, pz] = [0, 0.04];
        for (const [y, zz] of segs) {
          const s = box(g, 0.02, Math.hypot(y - py, zz - pz), 0.02, x, (py + y) / 2, (pz + zz) / 2, GUARD);
          s.rotation.x = Math.atan2(zz - pz, y - py);
          [py, pz] = [y, zz];
        }
      }
      for (const [y, zz] of [[0.26, 0.32], [0.52, 0.24]]) box(g, p.w, 0.03, 0.03, p.x, y, zz + 0.01, GUARD);
      break;
    }
    case 'buckets': {
      // red fire buckets stacked three, two, one on a little stand
      box(g, 0.32, 0.08, 0.16, p.x, 0.04, 0.12, m.timber);
      [[3, 0.08], [2, 0.18], [1, 0.28]].forEach(([k, y]) => {
        for (let i = 0; i < k; i++) box(g, 0.085, 0.09, 0.085, p.x + (i - (k - 1) / 2) * 0.095, y + 0.045, 0.12, BUCKET);
      });
      break;
    }
    case 'sudare': {
      // Some rolled up, some half lowered: the seed keeps the chosen height when resized.
      const top = L.head - 0.02, h = (L.head - L.floor) * [0.22, 0.4, 0.6][p.seed % 3];
      box(g, p.w, h, 0.015, p.x, top - h / 2, 0.06, BAMBOO);
      for (let k = 1; k < 6; k++) box(g, p.w, 0.012, 0.018, p.x, top - h * k / 6, 0.062, BAMBOO_D);
      box(g, p.w + 0.04, 0.03, 0.03, p.x, top, 0.06, BAMBOO_D);
      box(g, p.w + 0.02, 0.045, 0.05, p.x, top - h, 0.075, BAMBOO_D);
      for (const side of [-1, 1]) box(g, 0.01, h, 0.012, p.x + side * p.w * 0.3, top - h / 2, 0.08, SIGN);
      break;
    }
    case 'laundry': {
      // a pole along the balcony with washing hung over it
      const y = f + 0.78, n = p.n ?? 3;
      box(g, p.w + 0.1, 0.025, 0.025, p.x, y, 0.3, BAMBOO_D);
      for (const side of [-1, 1]) box(g, 0.025, 0.3, 0.025, p.x + side * (p.w / 2 - 0.03), y - 0.15, 0.3, BAMBOO_D);
      for (let k = 0; k < n; k++) {
        const item = makeRng(p.seed ^ Math.imul(k + 1, 0x9e3779b9));
        const w = 0.16 + item() * 0.12, x = p.x - p.w / 2 + (k + 0.5) * p.w / n;
        const h = 0.18 + item() * 0.1, cloth = k % 3 === 0 && p.tone ? colMat(p.tone) : CLOTH[Math.floor(item() * CLOTH.length)];
        if (item() < 0.5) {
          box(g, w * 0.65, h, 0.012, x, y - h / 2 - 0.02, 0.3, cloth);
          box(g, w, h * 0.35, 0.014, x, y - 0.065, 0.3, cloth);
        } else box(g, w, h, 0.012, x, y - h / 2 - 0.02, 0.3, cloth);
        for (const side of [-1, 1]) box(g, 0.018, 0.035, 0.022, x + side * w * 0.23, y - 0.005, 0.3, m.timber);
      }
      break;
    }
    case 'firewood': {
      // split logs stacked against the wall, their ends out
      const w = Math.min(0.62, p.w - 0.06), h = 0.42;
      box(g, w, h, 0.18, p.x, h / 2, 0.1, LOG);
      for (let y = 0.05; y < h; y += 0.08) for (let x = -w / 2 + 0.05; x < w / 2 - 0.02; x += 0.085)
        box(g, 0.065, 0.06, 0.01, p.x + x + (rng() - 0.5) * 0.02, y, 0.195, LOG_END);
      box(g, w + 0.06, 0.03, 0.22, p.x, h + 0.02, 0.11, m.timber);
      break;
    }
    case 'barrel': {
      // a wooden rain barrel at the foot of the wall
      box(g, 0.2, 0.3, 0.2, p.x, 0.15, 0.13, BARREL);
      box(g, 0.24, 0.26, 0.16, p.x, 0.15, 0.13, BARREL);
      for (const y of [0.06, 0.24]) box(g, 0.25, 0.025, 0.25, p.x, y, 0.13, HOOP);
      box(g, 0.21, 0.025, 0.21, p.x, 0.312, 0.13, LOG_END);
      for (const dx of [-0.065, 0, 0.065]) box(g, 0.008, 0.25, 0.012, p.x + dx, 0.15, 0.217, LOG);
      break;
    }
    case 'toro': {
      // a small stone lantern by the veranda
      const z = 0.2;
      box(g, 0.22, 0.06, 0.22, p.x, 0.03, z, STONE_D);
      box(g, 0.08, 0.34, 0.08, p.x, 0.23, z, STONE);
      box(g, 0.24, 0.05, 0.24, p.x, 0.42, z, STONE_D);
      box(g, 0.14, 0.13, 0.14, p.x, 0.51, z, shojiPaper);
      box(g, 0.3, 0.06, 0.3, p.x, 0.6, z, STONE_D);
      box(g, 0.16, 0.06, 0.16, p.x, 0.66, z, STONE);
      lights.push(new THREE.Vector3(p.x, 0.51, z));
      break;
    }
  }
  return lights;
}

import * as THREE from 'three';
import { hash3, sstep, toonMat } from '../render/shared';
import type { Season } from '../world/seasons';
import type { Model, Rng } from './build';
import { growTree, type Habit, type Shape, type Site } from './grown';

/**
 * Japanese maple (momiji), grown like the sakura but with its own habit:
 * - Lower and wider: a sinuous trunk that forks low into more scaffold limbs, which lean well out and level off
 *   into a broad, flat-topped dome.
 * - Branches and twigs held nearly flat, spaced closer, so the leaves lie in thin horizontal layers with sky
 *   between them (the lace of a maple, against the sakura's clouds).
 * - It reaches further out over water than a sakura, as garden maples hang over ponds.
 * - Smooth grey bark with faint long streaks; red young twigs.
 *
 * The crown is three tones, shared out by where each spray sits (and a little by chance and by tree). In autumn
 * the outside and top turn first (crimson), the middle is the season's orange-red, the inside and underneath
 * stay amber. In spring the outer leaves come out bronze-red before they green. In summer it's a lighter,
 * yellower green than the sakura's, sunlit on its tiers' tops and deep inside, so it shows two greens where a
 * sakura shows one. Bare in winter.
 */
const leafMat = () => toonMat({ vertexColors: true, clumps: true, shadowHue: 0.5 });
const EARLY = leafMat(), MID = leafMat(), LATE = leafMat();

const BARK = new THREE.Color('#8e7c6c'), BARK_LIGHT = new THREE.Color('#ab9d8f'), TWIG = new THREE.Color('#94523f');
const CRIMSON = new THREE.Color('#b0302e'), AMBER = new THREE.Color('#d5903c'), BRONZE = new THREE.Color('#a86c48'), SUNLIT = new THREE.Color('#a3b968'), DEEP = new THREE.Color('#557a3f');
const base = new THREE.Color();

export const MAPLE: Habit = {
  gene: (rng) => ({
    height: 1.55 + rng() * 0.5,
    spread: 1.05 + rng() * 0.35,
    bole: 0.18 + rng() * 0.32,
    scaffolds: rng() < 0.3 ? 3 : rng() < 0.75 ? 4 : 5,
    splay: 0.95 + rng() * 0.3,
    wander: 0.22 + rng() * 0.18,
    droop: 0.02 + rng() * 0.08,
    twist: rng() * Math.PI * 2,
    flat: 0.62 + rng() * 0.22,
    age: rng(),
  }),
  step: [0.1, 0.11, 0.09, 0.075, 0.07],
  spacing: [0, 0.17, 0.13, 0.1, 0],
  start: [0, 0.18, 0.06, 0.04, 0],
  ratio: [0, 0.62, 0.52, 0.45, 0],
  splay: [0, 1.0, 0.95, 0.85, 0],
  shoot: [1, 1, 0.9, 0.6],
  wander: [0.6, 1.1, 0.8, 0.6, 0.5],
  // the scaffolds rise only a little way before levelling off
  arch: (t) => t < 0.25 ? 0.03 : -0.05 * (t - 0.25),
  // branches and twigs held almost flat: thin layers
  tilt: [0.16, 0.4], level: [0.4, 0.04],
  aim: [0.6, 0.3, -0.15, 0.35],
  crownMid: 0.55,
  stature: 1.6, clear: [0.35, 0.8],
  leader: [0.4, 0.7, 0.45],
  water: [0.3, 0.38],
  spray: { cell: 0.28, r: [0.07, 0.038, 0.21], bare: 0.5, sx: [1.2, 0.2], sy: [0.5, 0.1], tier: [0.3, 0.55] },
  bark: barkColour,
  crown: [EARLY, MID, LATE],
  tone(up, out, seed, twist) {
    // some trees turn early all over, some late
    const v = 0.55 * up + 0.45 * out + (hash3(seed, 0, 0, 91) - 0.5) * 0.5 + 0.25 * Math.sin(twist * 3.7);
    return v > 0.62 ? 0 : v < 0.36 ? 2 : 1;
  },
  recolor(s: Season) {
    base.set(s.maple);
    const autumn = s.momiji, spring = s.petals, summer = Math.max(0, 1 - autumn - spring);
    MID.color.copy(base);
    EARLY.color.copy(base).lerp(CRIMSON, 0.85 * autumn).lerp(BRONZE, 0.4 * spring).lerp(SUNLIT, 0.5 * summer);
    LATE.color.copy(base).lerp(AMBER, 0.75 * autumn).lerp(DEEP, 0.45 * summer);
  },
};

export function maple(rng: Rng, site?: Site, shape?: Shape): Model {
  return growTree(MAPLE, rng, site, shape);
}

/** Maple bark: smooth warm grey (a cool grey read green in the grass's bounce light) with faint long streaks up the trunk and limbs, red young twigs; darker underneath. */
function barkColour(c: THREE.Color, p: THREE.Vector3, n: THREE.Vector3, order: number, along: number, seed: number) {
  if (order >= 3) c.copy(TWIG);
  else c.copy(BARK).lerp(TWIG, order === 2 ? 0.6 * along : 0);
  if (order <= 1) {
    const streak = hash3(Math.floor(Math.atan2(n.z, n.x) * 2.2 + seed), Math.floor(p.y * 2.5), 0, 43);
    if (streak > 0.7) c.lerp(BARK_LIGHT, 0.5);
  }
  c.multiplyScalar(0.82 + 0.25 * sstep(-0.6, 0.6, n.y));
}

import * as THREE from 'three';
import { hash3, sstep, toonMat } from '../render/shared';
import type { Season } from '../world/seasons';
import type { Model, Rng } from './build';
import { growTree, type Habit, type Shape, type Site } from './grown';

/**
 * Sakura: a short trunk splitting low into a few scaffold limbs that rise, then arch outward into an umbrella;
 * branches and twigs held in layered sprays, drooping toward their tips; dark bark banded with pale lenticels.
 * Pink in spring (with the season's blossom flecks), green in summer, bronze in autumn, bare in winter.
 */
const bloomMat = toonMat({ vertexColors: true, clumps: true, accent: true, shadowHue: 0.5 });
// Light enough that the side turned from the sun (the toon shade takes it to about a third) stays a dark warm
// brown, not charcoal
const BARK = new THREE.Color('#8c6c60'), BARK_LIGHT = new THREE.Color('#b3a096'), TWIG = new THREE.Color('#8e5e56');

export const SAKURA: Habit = {
  gene: (rng) => ({
    height: 1.95 + rng() * 0.6,
    spread: 1.3 + rng() * 0.4,
    bole: 0.35 + rng() * 0.55,
    scaffolds: rng() < 0.2 ? 2 : rng() < 0.75 ? 3 : 4,
    splay: 0.72 + rng() * 0.3,
    wander: 0.16 + rng() * 0.2,
    droop: 0.06 + rng() * 0.22,
    twist: rng() * Math.PI * 2,
    flat: 0.8 + rng() * 0.35,
    age: rng(),
  }),
  step: [0.11, 0.12, 0.1, 0.085, 0.09],
  spacing: [0, 0.2, 0.16, 0.12, 0],
  start: [0, 0.22, 0.08, 0.05, 0],
  ratio: [0, 0.6, 0.5, 0.45, 0],
  splay: [0, 0.95, 0.85, 0.75, 0],
  shoot: [1, 1, 0.9, 0.62],
  wander: [0.45, 1, 0.8, 0.6, 0.5],
  // the scaffolds rise, then arch outward into the umbrella
  arch: (t) => t < 0.4 ? 0.04 : -0.07 * (t - 0.4),
  tilt: [0.3, 0.5], level: [0.55, 0.08],
  aim: [0.55, 0.25, 0.05, 0.35],
  crownMid: 0.58,
  stature: 1.4, clear: [0.3, 0.6],
  leader: [0.6, 0.8, 0.5],
  water: [0.22, 0.25],
  spray: { cell: 0.3, r: [0.09, 0.048, 0.3], bare: 0.55, sx: [1.15, 0.2], sy: [0.62, 0.15] },
  bark: barkColour,
  crown: [bloomMat],
  recolor: (s: Season) => { bloomMat.color.set(s.oak); },
};

export function sakura(rng: Rng, site?: Site, shape?: Shape): Model {
  return growTree(SAKURA, rng, site, shape);
}

/**
 * Sakura bark: dark grey-brown with pale horizontal bands of lenticels across the trunk and old limbs, redder
 * young twigs; darker underneath (no moss: speckled green on the foot read as grass overlapping the trunk). The bands are dashes broken
 * around the trunk (whole rings read as stripes painted on).
 */
function barkColour(c: THREE.Color, p: THREE.Vector3, n: THREE.Vector3, order: number, along: number, seed: number) {
  if (order >= 3) c.copy(TWIG);
  else c.copy(BARK).lerp(TWIG, order === 2 ? 0.5 * along : 0);
  if (order <= 2) {
    // short dashes, not rings: each band is broken up around the limb
    const band = hash3(Math.floor(p.y * 9 + seed), Math.floor(Math.atan2(n.z, n.x) * 1.6 + seed), 0, 41);
    if (band > 0.84) c.lerp(BARK_LIGHT, 0.7);
  }
  c.multiplyScalar(0.82 + 0.25 * sstep(-0.6, 0.6, n.y));
}

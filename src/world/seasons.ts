import * as THREE from 'three';

export type SeasonName = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASON_ORDER: SeasonName[] = ['spring', 'summer', 'autumn', 'winter'];

export interface Season {
  label: string;
  oak: string; pine: string; maple: string; bush: string; ground: string; bank: string;
  /** Accent leaf colour and the share of leaves that use it (blossom, autumn reds, snow). */
  accent: [string, number];
  flowers: boolean;
  ice: number;
  /** How much snow settles on up-facing surfaces (0..1). */
  snow: number;
  /** How many fireflies come out at night (0..1). */
  fireflies: number;
  /**
   * Life on the water (each 0..1): sakura petal rafts, floating maple leaves, lily pads (and their colour),
   * lotus flowers, irises along the banks, koi in the ponds.
   */
  petals: number; momiji: number; pads: number; pad: string; lotus: number; iris: number; koi: number;
}

// Colours carried over from the Pixzels shading lab.
export const SEASONS: Record<SeasonName, Season> = {
  spring: { label: 'Spring', oak: '#d9adb8', accent: ['#f1d9d8', 0.32], pine: '#416b53', maple: '#8ca65c', bush: '#6f8d53', ground: '#72925b', bank: '#96927b', flowers: true, ice: 0, snow: 0, fireflies: 0.6, petals: 1, momiji: 0, pads: 0.35, pad: '#6f9c50', lotus: 0, iris: 0.35, koi: 1 },
  summer: { label: 'Summer', oak: '#638d58', accent: ['#a2b96b', 0.14], pine: '#355e4d', maple: '#638b4c', bush: '#5e8351', ground: '#688b55', bank: '#8d8c75', flowers: true, ice: 0, snow: 0, fireflies: 1, petals: 0, momiji: 0, pads: 1, pad: '#4f8a45', lotus: 1, iris: 1, koi: 1 },
  autumn: { label: 'Autumn', oak: '#b7844d', accent: ['#d19b59', 0.18], pine: '#3c654f', maple: '#c45d35', bush: '#8d8350', ground: '#8f9159', bank: '#8b8571', flowers: false, ice: 0, snow: 0, fireflies: 0.3, petals: 0, momiji: 1, pads: 0.55, pad: '#9c8c47', lotus: 0, iris: 0, koi: 0.8 },
  winter: { label: 'Winter', oak: '#8b857a', accent: ['#b6a99d', 0], pine: '#355e4d', maple: '#8b857a', bush: '#526b51', ground: '#688b55', bank: '#cdd5d9', flowers: false, ice: 1, snow: 1, fireflies: 0, petals: 0, momiji: 0, pads: 0, pad: '#6b6a4a', lotus: 0, iris: 0, koi: 0 },
};

const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a: string, b: string, t: number) => '#' + ca.set(a).lerp(cb.set(b), t).getHexString();

/** A season part-way between two others (for the crossfade). Flowers switch at the midpoint. */
export function blendSeason(a: Season, b: Season, t: number): Season {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    label: b.label,
    oak: mix(a.oak, b.oak, t), pine: mix(a.pine, b.pine, t), maple: mix(a.maple, b.maple, t), bush: mix(a.bush, b.bush, t),
    ground: mix(a.ground, b.ground, t), bank: mix(a.bank, b.bank, t),
    accent: [mix(a.accent[0], b.accent[0], t), a.accent[1] + (b.accent[1] - a.accent[1]) * t],
    flowers: t < 0.5 ? a.flowers : b.flowers,
    ice: a.ice + (b.ice - a.ice) * t, snow: a.snow + (b.snow - a.snow) * t, fireflies: a.fireflies + (b.fireflies - a.fireflies) * t,
    petals: a.petals + (b.petals - a.petals) * t, momiji: a.momiji + (b.momiji - a.momiji) * t, pads: a.pads + (b.pads - a.pads) * t,
    pad: mix(a.pad, b.pad, t), lotus: a.lotus + (b.lotus - a.lotus) * t, iris: a.iris + (b.iris - a.iris) * t, koi: a.koi + (b.koi - a.koi) * t,
  };
}

import * as THREE from 'three';

export type SeasonName = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASON_ORDER: SeasonName[] = ['spring', 'summer', 'autumn', 'winter'];

export interface Season {
  label: string;
  oak: string; pine: string; bush: string; ground: string; bank: string;
  /** Accent leaf colour and the share of leaves that use it (blossom, autumn reds, snow). */
  accent: [string, number];
  flowers: boolean;
  ice: number;
  /** How much snow settles on up-facing surfaces (0..1). */
  snow: number;
  /** How many fireflies come out at night (0..1). */
  fireflies: number;
}

// Colours carried over from the Pixzels shading lab.
export const SEASONS: Record<SeasonName, Season> = {
  spring: { label: 'Spring', oak: '#89b34d', accent: ['#e3b4bf', 0.045], pine: '#4e8a58', bush: '#7aa747', ground: '#7aa648', bank: '#a8986c', flowers: true, ice: 0, snow: 0, fireflies: 0.6 },
  summer: { label: 'Summer', oak: '#5e9a3c', accent: ['#79ad4c', 0.25], pine: '#3e7a4b', bush: '#5a9140', ground: '#6c9a3e', bank: '#a39566', flowers: true, ice: 0, snow: 0, fireflies: 1 },
  autumn: { label: 'Autumn', oak: '#d48d3c', accent: ['#c0532f', 0.4], pine: '#4b7651', bush: '#b9693a', ground: '#a79f50', bank: '#9c8a5e', flowers: false, ice: 0, snow: 0, fireflies: 0.3 },
  winter: { label: 'Winter', oak: '#dde5ec', accent: ['#c3ccd6', 0.35], pine: '#46705a', bush: '#d3dce3', ground: '#e8edf1', bank: '#d5dade', flowers: false, ice: 1, snow: 1, fireflies: 0 },
};

const ca = new THREE.Color(), cb = new THREE.Color();
const mix = (a: string, b: string, t: number) => '#' + ca.set(a).lerp(cb.set(b), t).getHexString();

/** A season part-way between two others (for the crossfade). Flowers switch at the midpoint. */
export function blendSeason(a: Season, b: Season, t: number): Season {
  if (t <= 0) return a;
  if (t >= 1) return b;
  return {
    label: b.label,
    oak: mix(a.oak, b.oak, t), pine: mix(a.pine, b.pine, t), bush: mix(a.bush, b.bush, t),
    ground: mix(a.ground, b.ground, t), bank: mix(a.bank, b.bank, t),
    accent: [mix(a.accent[0], b.accent[0], t), a.accent[1] + (b.accent[1] - a.accent[1]) * t],
    flowers: t < 0.5 ? a.flowers : b.flowers,
    ice: a.ice + (b.ice - a.ice) * t, snow: a.snow + (b.snow - a.snow) * t, fireflies: a.fireflies + (b.fireflies - a.fireflies) * t,
  };
}

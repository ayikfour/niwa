export type SeasonName = 'spring' | 'summer' | 'autumn' | 'winter';

export interface Season {
  label: string;
  oak: string; pine: string; bush: string; ground: string; bank: string;
  /** Accent leaf colour and the share of leaves that use it (blossom, autumn reds, snow). */
  accent: [string, number];
  flowers: boolean;
  ice: number;
}

// Colours carried over from the Pixzels shading lab.
export const SEASONS: Record<SeasonName, Season> = {
  spring: { label: 'Spring', oak: '#89b34d', accent: ['#e3b4bf', 0.045], pine: '#4e8a58', bush: '#7aa747', ground: '#7aa648', bank: '#a8986c', flowers: true, ice: 0 },
  summer: { label: 'Summer', oak: '#5e9a3c', accent: ['#79ad4c', 0.25], pine: '#3e7a4b', bush: '#5a9140', ground: '#6c9a3e', bank: '#a39566', flowers: true, ice: 0 },
  autumn: { label: 'Autumn', oak: '#d48d3c', accent: ['#c0532f', 0.4], pine: '#4b7651', bush: '#b9693a', ground: '#a79f50', bank: '#9c8a5e', flowers: false, ice: 0 },
  winter: { label: 'Winter', oak: '#dde5ec', accent: ['#c3ccd6', 0.35], pine: '#46705a', bush: '#d3dce3', ground: '#e8edf1', bank: '#d5dade', flowers: false, ice: 1 },
};

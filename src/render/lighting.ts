import type { Look } from './post';

export type LightRGB = [number, number, number];
/** A complete authored lighting endpoint, with colours in the renderer's working spaces. */
export interface LightingStyle {
  referenceHour: number;
  look: Look;
  tint: LightRGB;
  /** Linear RGB, used by the hemisphere light. */
  skyColor: LightRGB;
  groundColor: LightRGB;
  /** Display RGB, used after the scene's gamma conversion. */
  fogColor: LightRGB;
  groundHaze: number;
  leaf: number;
  lampGain: number;
  lampShape: number;
  lampColor: LightRGB;
  bloom: number;
}

// Approved Sun & shadow at 100%, captured at 16:36 before integration.
export const DAY_LIGHTING: LightingStyle = {
  "referenceHour": 16.6,
  "look": {
    "sunAzimuth": 132,
    "sunElevation": 26,
    "sunIntensity": 1.6,
    "ambient": 0.28,
    "shadows": true,
    "shadowSoftness": 7,
    "shadowBand": 0.78,
    "halfBand": 1.12,
    "highlightBand": 1.48,
    "halfMix": 0.48,
    "shadowColor": "#7f96b0",
    "highlightColor": "#ffdda1",
    "highlightBoost": 1.36,
    "dither": 0.12,
    "edges": true,
    "edgeThreshold": 0.35,
    "rim": 0,
    "rimColor": "#ffffe6",
    "outline": 0.66,
    "outlineColor": "#6f7590",
    "topOutline": 0.38,
    "shafts": 0.2,
    "shaftAngle": 62,
    "shaftWidth": 26,
    "shaftSpeed": 0.25,
    "clouds": 0.14,
    "cloudScale": 0.12,
    "cloudSpeed": 0.35,
    "exposure": 0.98,
    "saturation": 0.98,
    "contrast": 1.08,
    "gain": "#fffbea",
    "lift": "#06090a",
    "posterize": 0,
    "background": "#20282e",
    "waterDeep": "#2f6f7a",
    "waterMid": "#3f8f93",
    "waterShallow": "#74b6aa",
    "foamColor": "#e3efe9",
    "shoreBand1": 0.45,
    "shoreBand2": 0.8,
    "foam": 0.6,
    "ripples": 0.05,
    "flowSpeed": 0.5,
    "tone": 0.26,
    "toneShadow": "#7b9ba7",
    "toneHigh": "#f7d59c",
    "palette": true,
    "paletteDither": 0.26
  },
  "tint": [
    1.0258765432098762,
    0.9678004115226334,
    0.8523762002743481
  ],
  "skyColor": [
    0.7379104087672317,
    0.8148465722120952,
    0.8962693533719567
  ],
  "groundColor": [
    0.4793201830913402,
    0.3231432091022285,
    0.158960835050774
  ],
  "fogColor": [
    0.6156911355944021,
    0.6823571674450604,
    0.7411800562531033
  ],
  "groundHaze": 0.06,
  "leaf": 0.3139643347050753,
  "lampGain": 1,
  "lampShape": 1,
  "lampColor": [
    1,
    0.6399999999999999,
    0.26
  ],
  "bloom": 0
};

/** High sun uses neutral whites instead of stacking the afternoon's amber filters. */
export const MIDDAY_LIGHTING = {
  look: {
    highlightColor: '#fff9ed',
    gain: '#ffffff',
    tone: 0.14,
    toneHigh: '#eeeee8',
  } satisfies Partial<Look>,
  tint: [1, 1, 1] as LightRGB,
};

// Approved Lantern evening at 30%, captured at 21:00.
// These are the resulting values, independent of the new daytime baseline.
export const NIGHT_LIGHTING: LightingStyle = {
  "referenceHour": 21,
  "look": {
    "sunAzimuth": 104.3,
    "sunElevation": 36.74873734152916,
    "sunIntensity": 0.852,
    "ambient": 0.359,
    "shadows": true,
    "shadowSoftness": 22.6,
    "shadowBand": 0.714,
    "halfBand": 1.1,
    "highlightBand": 1.6,
    "halfMix": 0.5650000000000001,
    "shadowColor": "#7988bb",
    "highlightColor": "#c7d7fb",
    "highlightBoost": 1.118,
    "dither": 0.184,
    "edges": true,
    "edgeThreshold": 0.35,
    "rim": 0,
    "rimColor": "#ffffe6",
    "outline": 0.668,
    "outlineColor": "#737c97",
    "topOutline": 0.486,
    "shafts": 0,
    "shaftAngle": 62,
    "shaftWidth": 26,
    "shaftSpeed": 0.25,
    "clouds": 0.23399999999999999,
    "cloudScale": 0.12,
    "cloudSpeed": 0.35,
    "exposure": 0.946,
    "saturation": 0.888,
    "contrast": 1.022,
    "gain": "#fffbea",
    "lift": "#06090a",
    "posterize": 0,
    "background": "#070b13",
    "waterDeep": "#2d6372",
    "waterMid": "#40838c",
    "waterShallow": "#72aca6",
    "foamColor": "#e3efe9",
    "shoreBand1": 0.45,
    "shoreBand2": 0.8,
    "foam": 0.6,
    "ripples": 0.05,
    "flowSpeed": 0.5,
    "tone": 0.214,
    "toneShadow": "#648da0",
    "toneHigh": "#eedbb7",
    "palette": true,
    "paletteDither": 0.34600000000000003
  },
  "tint": [
    0.31,
    0.373,
    0.609
  ],
  "skyColor": [
    0.8732741321264372,
    0.9038627408879627,
    0.9540619694519518
  ],
  "groundColor": [
    0.24827164066909924,
    0.27094931569036523,
    0.24024369820507355
  ],
  "fogColor": [
    0.2870649733055484,
    0.3509865568873227,
    0.4458882806851471
  ],
  "groundHaze": 0.042,
  "leaf": 0,
  "lampGain": 1.165,
  "lampShape": 0.3,
  "lampColor": [
    1,
    0.6819999999999999,
    0.32999999999999996
  ],
  "bloom": 0.126
};

/** The retained evening bloom: warm sources, broad soft falloff, measured in art pixels. */
export const NIGHT_BLOOM = { radius: 12, threshold: 0.38, warmOnly: 1 } as const;

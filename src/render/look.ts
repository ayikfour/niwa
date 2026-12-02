import { PALETTE, type PaletteFamily } from './paletteData';

export type LightPeriod = 'dawn' | 'dusk' | 'night';
export interface PeriodLook {
  lightIntensity: number; lightColor: string; ambient: number; skyColor: string; groundColor: string;
  shadowColor: string; highlightColor: string; highlightBoost: number; shafts: number;
  background: string; hazeColor: string; sceneTint: string; tintBrightness: number;
}
export interface MoonLook extends PeriodLook { moonAzimuth: number; moonElevation: number }
export interface TimeProfiles { dawn: PeriodLook; dusk: PeriodLook; night: MoonLook }
/** One resolved directional source, separate from the saved artistic look. */
export interface CelestialLight { intensity: number; color: string; azimuth: number; elevation: number }
export interface FamilyAdjustment { hue: number; saturation: number; lightness: number }

/** The Day / Manual look, with separate profiles for the rest of the clock. */
export interface Look {
  lightingMode: 'followTime' | 'manual'; manualNight: number;
  sunAzimuth: number; sunElevation: number; sunIntensity: number; sunColor: string;
  ambient: number; skyColor: string; groundColor: string; groundBounce: number;
  shadows: boolean; shadowSoftness: number; shadowStrength: number; contactShadow: number;
  lanternWarmth: number; lanternBrightness: number; windowWarmth: number; windowBrightness: number;
  /** Lamp pools: how fast the light falls off from its hot core, and how far it turns what it touches its own colour. */
  lampFalloff: number; lampHue: number;
  /** How much surfaces turned away from a lamp stay dark (0: lit all round). */
  lampFacing: number;
  /** Glow in the air around lanterns and windows at night: its strength, and its reach in world units. */
  halo: number; haloSize: number;
  timeOfDay: TimeProfiles;
  shadowBand: number; halfBand: number; highlightBand: number; halfMix: number;
  shadowColor: string; highlightColor: string; highlightBoost: number; dither: number;
  ditherPattern: 'ordered4' | 'ordered2' | 'noise'; ditherSize: number;
  edges: boolean; edgeThreshold: number; rim: number; rimColor: string; outline: number; outlineColor: string; topOutline: number;
  shafts: number; shaftAngle: number; shaftWidth: number; shaftSpeed: number;
  clouds: number; cloudScale: number; cloudSpeed: number;
  hazeColor: string; hazeDensity: number; hazeHeight: number; hazeDistance: number;
  exposure: number; saturation: number; contrast: number; temperature: number; tint: number; vibrance: number;
  shadowsAdjustment: number; midtonesAdjustment: number; highlightsAdjustment: number; blackPoint: number; whitePoint: number;
  gain: string; lift: string; posterize: number; background: string;
  waterDeep: string; waterMid: string; waterShallow: string; foamColor: string;
  shoreBand1: number; shoreBand2: number; foam: number; ripples: number; flowSpeed: number;
  tone: number; toneShadow: string; toneHigh: string; toneMid: string; toneMidStrength: number; toneBalance: number;
  palette: boolean; paletteDither: number; paletteColors: string[];
  /** Lens: tilt-shift blur (screen px) around a focus oval or band, and a vignette. */
  tiltShift: number; focusX: number; focusY: number; focusSize: number; focusSoftness: number; focusRoundness: number;
  vignette: number; vignetteColor: string; vignetteDesaturate: number;
  familyAdjustments: Record<PaletteFamily, FamilyAdjustment>;
}

export const DEFAULT_PERIODS: TimeProfiles = {
  dawn: {
    // a pale peach morning rising out of the green night: misty green-grey haze, green-slate shadows
    lightIntensity: 1.05, lightColor: '#ffe9cf', ambient: 0.4, skyColor: '#ffffff', groundColor: '#8a8f7a',
    shadowColor: '#7e8c96', highlightColor: '#ffe6c4', highlightBoost: 1.2, shafts: 0.45,
    background: '#151717', hazeColor: '#7d8584', sceneTint: '#eee2d2', tintBrightness: 0.98,
  },
  dusk: {
    // golden low sun, with shadows, haze and sky already leaning to the night's green so the hand-off is smooth
    lightIntensity: 1.4, lightColor: '#ffe2b8', ambient: 0.36, skyColor: '#ffffff', groundColor: '#8a8f7a',
    shadowColor: '#7d8a92', highlightColor: '#ffd89c', highlightBoost: 1.3, shafts: 0.5,
    background: '#141615', hazeColor: '#6e7575', sceneTint: '#f4dfc4', tintBrightness: 1,
  },
  night: {
    // a dark night with a near-neutral tint: it reads green where the grass is green, while earth stays brown,
    // stone grey and water blue (a green tint turned every material mossy; a blue one, everything blue)
    lightIntensity: 1.25, lightColor: '#ffffff', moonAzimuth: 120, moonElevation: 51,
    ambient: 0.41, skyColor: '#e6f2e8', groundColor: '#8a8f7a',
    shadowColor: '#687886', highlightColor: '#dfe3e8', highlightBoost: 1.17, shafts: 0,
    background: '#0b0d0e', hazeColor: '#4f5659', sceneTint: '#7c7e87', tintBrightness: 1.32,
  },
};

// New adjustments are neutral so existing islands retain the calm look.
export const DEFAULT_LOOK: Look = {
  lightingMode: 'followTime', manualNight: 0,
  sunAzimuth: 120, sunElevation: 55, sunIntensity: 1.25, sunColor: '#ffffff',
  ambient: 0.42, skyColor: '#ffffff', groundColor: '#8a8f7a', groundBounce: 1,
  shadows: true, shadowSoftness: 22, shadowStrength: 1, contactShadow: 1,
  lanternWarmth: -0.21, lanternBrightness: 0.89, windowWarmth: -0.11, windowBrightness: 0.71, lampFalloff: 3.3, lampHue: 0.43, lampFacing: 0.46, halo: 1.21, haloSize: 1.95,
  timeOfDay: structuredClone(DEFAULT_PERIODS),
  shadowBand: 0.72, halfBand: 1.10, highlightBand: 1.60, halfMix: 0.55,
  shadowColor: '#8ea3c6', highlightColor: '#fff3cc', highlightBoost: 1.18, dither: 0.22,
  ditherPattern: 'ordered4', ditherSize: 1,
  edges: true, edgeThreshold: 0.35, rim: 0, rimColor: '#ffffe6', outline: 0.8, outlineColor: '#6f7590', topOutline: 0.6,
  shafts: 0.15, shaftAngle: 62, shaftWidth: 26, shaftSpeed: 0.25,
  clouds: 0.3, cloudScale: 0.12, cloudSpeed: 0.09,
  hazeColor: '#aab9c6', hazeDensity: 0, hazeHeight: 2, hazeDistance: 12,
  exposure: 0.87, saturation: 0.89, contrast: 1.13, temperature: 0, tint: 0, vibrance: -0.04,
  shadowsAdjustment: 0, midtonesAdjustment: 0, highlightsAdjustment: 0, blackPoint: 0, whitePoint: 1,
  gain: '#fffbea', lift: '#06090a', posterize: 0, background: '#15191a',
  waterDeep: '#2f6f7a', waterMid: '#3f8f93', waterShallow: '#74b6aa', foamColor: '#e3efe9',
  shoreBand1: 0.45, shoreBand2: 0.8, foam: 0.6, ripples: 0.05, flowSpeed: 0.5,
  tone: 0.25, toneShadow: '#5f8f99', toneHigh: '#efe3c2', toneMid: '#ffffff', toneMidStrength: 0, toneBalance: 0,
  palette: true, paletteDither: 0.4, paletteColors: [...PALETTE],
  tiltShift: 2.5, focusX: -0.05, focusY: -0.05, focusSize: 0.51, focusSoftness: 0.65, focusRoundness: 1,
  vignette: 0.27, vignetteColor: '#56617a', vignetteDesaturate: 0.2,
  familyAdjustments: Object.fromEntries(['foliage', 'water', 'earth', 'stone', 'blossom'].map(k => [k, { hue: 0, saturation: 0, lightness: 0 }])) as Look['familyAdjustments'],
};

/** The lens settings: they shape the island view only, never the build menu's thumbnails. */
export const LENS_KEYS: ReadonlySet<string> = new Set(['tiltShift', 'focusX', 'focusY', 'focusSize', 'focusSoftness', 'focusRoundness', 'vignette', 'vignetteColor', 'vignetteDesaturate']);

/** A new mutable look; nested palette colours and time profiles never alias the defaults. */
export const freshLook = (): Look => structuredClone(DEFAULT_LOOK);

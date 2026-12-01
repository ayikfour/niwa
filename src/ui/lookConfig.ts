import type { DialConfig } from 'dialkit/vanilla';
import { DEFAULT_LOOK, DEFAULT_PERIODS, type Look } from '../render/look';
import { PALETTE_RAMPS } from '../render/paletteData';
import { STROKE } from '../tools/gridStroke';

export type Tuning = Look & { tilt: number; zoom: number; lockAfter: number; turnTolerance: number; rotateTime: number; smoothRotation: boolean };
export const DEFAULT_TUNING: Tuning = { ...DEFAULT_LOOK, tilt: 30, zoom: 2, lockAfter: STROKE.lockAfter, turnTolerance: STROKE.turn, rotateTime: 0.35, smoothRotation: false };
const L = DEFAULT_LOOK;
const act = (label: string) => ({ type: 'action' as const, label });
const col = (v: string) => ({ type: 'color' as const, default: v });
const reset = (label = 'Reset section') => act(label);
const customPaths = new Map<string, string>();
customPaths.set('timeOfDay.nightEffects', 'manualNight');
customPaths.set('timeOfDay.night.moonIntensity', 'timeOfDay.night.lightIntensity');
customPaths.set('timeOfDay.night.moonColor', 'timeOfDay.night.lightColor');

const periods = Object.fromEntries(Object.entries(DEFAULT_PERIODS).map(([period, p]) => [period, {
  _collapsed: true,
  preview: act(`Preview ${period}`),
  [period === 'night' ? 'moonIntensity' : 'lightIntensity']: [p.lightIntensity, 0, 2.5, 0.01],
  [period === 'night' ? 'moonColor' : 'lightColor']: col(p.lightColor),
  ...(period === 'night' ? {
    moonAzimuth: [DEFAULT_PERIODS.night.moonAzimuth, 0, 360, 1],
    moonElevation: [DEFAULT_PERIODS.night.moonElevation, 5, 89, 1],
  } : {}),
  ambient: [p.ambient, 0, 1.5, 0.01], skyColor: col(p.skyColor), groundColor: col(p.groundColor),
  sceneTint: col(p.sceneTint), tintBrightness: [p.tintBrightness, 0, 1.5, 0.01],
  shadowColor: col(p.shadowColor), highlightColor: col(p.highlightColor), highlightBoost: [p.highlightBoost, 1, 1.6, 0.01],
  shafts: [p.shafts, 0, 1, 0.01], background: col(p.background), hazeColor: col(p.hazeColor), reset: reset(`Reset ${period}`),
}]));
const ramps = Object.fromEntries(PALETTE_RAMPS.map(r => {
  const stops = Object.fromEntries(Array.from({ length: r.count }, (_, i) => {
    const key = `colour${i + 1}`;
    customPaths.set(`palette.advanced.ramps.${r.key}.${key}`, `paletteColors.${r.start + i}`);
    return [key, col(L.paletteColors[r.start + i])];
  }));
  return [r.key, { _collapsed: true, ...stops, reset: reset('Reset ramp') }];
}));
const families = Object.fromEntries(Object.keys(L.familyAdjustments).map(f => [f, {
  _collapsed: true, hue: [0, -60, 60, 1], saturation: [0, -0.5, 0.5, 0.01], lightness: [0, -0.3, 0.3, 0.01], reset: reset('Reset colour family'),
}]));

export const LOOK_CONFIG: DialConfig = {
  comparison: {
    compare: act('Hold to compare'), capture: act('Use current look as reference'),
  },
  presets: {
    _collapsed: true,
    name: { type: 'text', default: 'My look', placeholder: 'Name this look' }, save: act('Save named look'),
    default: act('Default light'), morning: act('Morning'), noon: act('Noon'), goldenHour: act('Golden hour'), overcast: act('Overcast'),
    calm: act('Calm palette'), warm: act('Warm palette'), vivid: act('Vivid palette'),
  },
  sunAndShadows: {
    lightingMode: { type: 'select', default: L.lightingMode, options: [{ value: 'followTime', label: 'Follow time' }, { value: 'manual', label: 'Manual' }] },
    sunAzimuth: [L.sunAzimuth, 0, 360, 1], sunElevation: [L.sunElevation, 5, 89, 1],
    sunIntensity: [L.sunIntensity, 0, 2.5, 0.01], sunColor: col(L.sunColor),
    ambient: [L.ambient, 0, 1.5, 0.01], skyColor: col(L.skyColor), groundColor: col(L.groundColor), groundBounce: [L.groundBounce, 0, 2, 0.01],
    shadows: L.shadows, shadowStrength: [L.shadowStrength, 0, 1, 0.01], shadowSoftness: [L.shadowSoftness, 1, 40, 1],
    contactShadow: [L.contactShadow, 0, 2, 0.01], reset: reset('Reset sun & shadows'),
  },
  timeOfDay: {
    _collapsed: true,
    day: { preview: act('Preview day · edit Sun & shadows'), reset: act('Reset daytime light') },
    ...periods, nightEffects: [L.manualNight, 0, 1, 0.01], reset: reset('Reset time profiles'),
  },
  lanternsAndWindows: {
    _collapsed: true,
    lanternWarmth: [L.lanternWarmth, -1, 1, 0.01], lanternBrightness: [L.lanternBrightness, 0, 3, 0.01],
    windowWarmth: [L.windowWarmth, -1, 1, 0.01], windowBrightness: [L.windowBrightness, 0, 3, 0.01],
    lampFalloff: [L.lampFalloff, 1, 4, 0.05], lampHue: [L.lampHue, 0, 1, 0.01], lampFacing: [L.lampFacing, 0, 1, 0.01], halo: [L.halo, 0, 2, 0.01], haloSize: [L.haloSize, 0.3, 3, 0.05], reset: reset('Reset lanterns & windows'),
  },
  colourGrading: {
    _collapsed: true,
    exposure: [L.exposure, 0.5, 1.6, 0.01], temperature: [L.temperature, -1, 1, 0.01], tint: [L.tint, -1, 1, 0.01],
    saturation: [L.saturation, 0, 1.6, 0.01], vibrance: [L.vibrance, -1, 1, 0.01], contrast: [L.contrast, 0.6, 1.5, 0.01],
    advanced: {
      _collapsed: true,
      tonalRanges: {
        _collapsed: true, shadowsAdjustment: [0, -1, 1, 0.01], midtonesAdjustment: [0, -1, 1, 0.01], highlightsAdjustment: [0, -1, 1, 0.01],
        blackPoint: [0, -0.2, 0.2, 0.005], whitePoint: [1, 0.6, 1.4, 0.005], reset: reset('Reset tonal ranges'),
      },
      splitToning: {
        _collapsed: true, tone: [L.tone, 0, 1, 0.01], toneShadow: col(L.toneShadow), toneHigh: col(L.toneHigh),
        toneBalance: [0, -1, 1, 0.01], toneMid: col(L.toneMid), toneMidStrength: [0, 0, 1, 0.01], reset: reset('Reset split toning'),
      },
      gain: col(L.gain), lift: col(L.lift), posterize: [L.posterize, 0, 32, 1], background: col(L.background), reset: reset('Reset advanced grading'),
    },
    reset: reset('Reset colour grading'),
  },
  palette: {
    _collapsed: true, palette: L.palette, paletteDither: [L.paletteDither, 0, 1, 0.01],
    ditherPattern: { type: 'select', default: L.ditherPattern, options: [{ value: 'ordered4', label: 'Ordered 4 × 4' }, { value: 'ordered2', label: 'Ordered 2 × 2' }, { value: 'noise', label: 'Static noise' }] },
    ditherSize: [1, 1, 4, 1],
    advanced: { _collapsed: true, familyAdjustments: { _collapsed: true, ...families, reset: reset('Reset colour families') }, ramps: { _collapsed: true, ...ramps, reset: reset('Reset all ramps') } },
    reset: reset('Reset palette & dithering'),
  },
  lightBands: {
    _collapsed: true,
    shadowBand: [L.shadowBand, 0.2, 1.5, 0.01], halfBand: [L.halfBand, 0.4, 2, 0.01], highlightBand: [L.highlightBand, 0.8, 3, 0.01],
    halfMix: [L.halfMix, 0, 1, 0.01], shadowColor: col(L.shadowColor), highlightColor: col(L.highlightColor),
    highlightBoost: [L.highlightBoost, 1, 1.6, 0.01], dither: [L.dither, 0, 0.5, 0.01], reset: reset('Reset light bands'),
  },
  atmosphere: {
    _collapsed: true,
    hazeColor: col(L.hazeColor), hazeDensity: [L.hazeDensity, 0, 1, 0.01], hazeHeight: [L.hazeHeight, -4, 10, 0.1], hazeDistance: [L.hazeDistance, 0, 100, 1],
    shafts: [L.shafts, 0, 1, 0.01], shaftAngle: [L.shaftAngle, 0, 180, 1], shaftWidth: [L.shaftWidth, 6, 80, 1], shaftSpeed: [L.shaftSpeed, 0, 1, 0.01],
    clouds: [L.clouds, 0, 1, 0.01], cloudScale: [L.cloudScale, 0.03, 0.5, 0.01], cloudSpeed: [L.cloudSpeed, 0, 2, 0.01], reset: reset('Reset atmosphere'),
  },
  water: {
    _collapsed: true,
    waterDeep: col(L.waterDeep), waterMid: col(L.waterMid), waterShallow: col(L.waterShallow), foamColor: col(L.foamColor),
    shoreBand1: [L.shoreBand1, 0, 1, 0.01], shoreBand2: [L.shoreBand2, 0, 1, 0.01], foam: [L.foam, 0, 1, 0.01],
    ripples: [L.ripples, 0, 0.3, 0.005], flowSpeed: [L.flowSpeed, 0, 2, 0.01], reset: reset('Reset water'),
  },
  edges: {
    _collapsed: true, edges: L.edges, edgeThreshold: [L.edgeThreshold, 0.05, 2, 0.01], rim: [L.rim, 0, 0.6, 0.01], rimColor: col(L.rimColor),
    outline: [L.outline, 0, 1, 0.01], topOutline: [L.topOutline, 0, 1, 0.01], outlineColor: col(L.outlineColor), reset: reset('Reset edges'),
  },
  lens: {
    _collapsed: true, tiltShift: [L.tiltShift, 0, 12, 0.1], focusX: [L.focusX, -0.8, 0.8, 0.01], focusY: [L.focusY, -0.8, 0.8, 0.01],
    focusSize: [L.focusSize, 0, 1.2, 0.01], focusSoftness: [L.focusSoftness, 0.05, 1.5, 0.01], focusRoundness: [L.focusRoundness, 0, 1, 0.01],
    vignette: [L.vignette, 0, 1, 0.01], vignetteColor: col(L.vignetteColor), vignetteDesaturate: [L.vignetteDesaturate, 0, 1, 0.01], reset: reset('Reset lens'),
  },
  camera: { _collapsed: true, tilt: [30, 20, 60, 1], zoom: [2, 1, 4, 1], rotateTime: [0.35, 0.15, 1, 0.01], smoothRotation: false, reset: reset('Reset camera') },
  drawing: { _collapsed: true, lockAfter: [STROKE.lockAfter, 1, 8, 1], turnTolerance: [STROKE.turn, 0.5, 3, 0.05], reset: reset('Reset drawing') },
  resetLook: act('Reset look to defaults'), resetAll: act('Reset all panels to defaults'),
};

type Binding = { panel: string; model: string; config: unknown };
export const LOOK_BINDINGS: Binding[] = [];
const at = (obj: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined, obj);
function put(obj: object, path: string, value: unknown) {
  const keys = path.split('.'); let dest = obj as Record<string, unknown>;
  for (const k of keys.slice(0, -1)) dest = (dest[k] ??= {}) as Record<string, unknown>;
  dest[keys[keys.length - 1]] = value;
}
function bind(config: DialConfig, prefix = '') {
  for (const [key, value] of Object.entries(config)) {
    if (key.startsWith('_')) continue;
    const panel = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object' && !Array.isArray(value) && !('type' in value)) { bind(value as DialConfig, panel); continue; }
    let model = key;
    if (panel.startsWith('timeOfDay.') && panel.split('.').length === 3) model = panel;
    const family = panel.match(/familyAdjustments\.([^.]+)\.([^.]+)$/);
    if (family) model = `familyAdjustments.${family[1]}.${family[2]}`;
    model = customPaths.get(panel) ?? model;
    if (at(DEFAULT_TUNING, model) !== undefined) LOOK_BINDINGS.push({ panel, model, config: value });
  }
}
bind(LOOK_CONFIG);

/** Read only render/camera/drawing values; actions and preset names never leak into the renderer. */
export function readTuning(values: object): Tuning {
  const out = structuredClone(DEFAULT_TUNING);
  for (const b of LOOK_BINDINGS) {
    const v = at(values, b.panel), d = at(DEFAULT_TUNING, b.model), c = b.config;
    if (typeof v !== typeof d) continue;
    if (typeof v === 'number' && Array.isArray(c) && Number.isFinite(v)) put(out, b.model, Math.max(c[1], Math.min(c[2], v)));
    else if (typeof v === 'boolean') put(out, b.model, v);
    else if (typeof v === 'string' && c && typeof c === 'object') {
      const spec = c as { type: string; options?: (string | { value: string })[] };
      if ((spec.type === 'color' && /^#[\da-f]{6}$/i.test(v)) || (spec.type === 'select' && spec.options?.some(o => (typeof o === 'string' ? o : o.value) === v))) put(out, b.model, v);
    }
  }
  return out;
}

/** Apply a look, or reset a folder, without touching unrelated controls. */
export function panelPatch(values: Partial<Tuning>, section = ''): Record<string, unknown> {
  const out = {};
  for (const b of LOOK_BINDINGS) {
    if (section && !b.panel.startsWith(`${section}.`)) continue;
    const v = at(values, b.model);
    if (v !== undefined) put(out, b.panel, structuredClone(v));
  }
  return out;
}

/** Move former flat grading controls into their new folders, including every saved version. */
/** The dawn, dusk and night profiles' former defaults: a saved panel still holding one of these takes the new default. */
const PERIODS_BEFORE: [string, (number | string)[]][] = [
  ['timeOfDay.dawn.lightIntensity', [1]], ['timeOfDay.dawn.lightColor', ['#ffffff']], ['timeOfDay.dawn.ambient', [0.42]],
  ['timeOfDay.dawn.shadowColor', ['#9c95cf']], ['timeOfDay.dawn.highlightColor', ['#ffe0c0']], ['timeOfDay.dawn.background', ['#1a1a24', '#151916']],
  ['timeOfDay.dawn.hazeColor', ['#8c9aad', '#7a8a84']], ['timeOfDay.dawn.sceneTint', ['#f5e0e6']], ['timeOfDay.dawn.tintBrightness', [1]],
  ['timeOfDay.dusk.lightIntensity', [1.45]], ['timeOfDay.dusk.lightColor', ['#ffffff']], ['timeOfDay.dusk.ambient', [0.34]],
  ['timeOfDay.dusk.shadowColor', ['#9c95c8']], ['timeOfDay.dusk.highlightColor', ['#ffd08f']], ['timeOfDay.dusk.highlightBoost', [1.32]],
  ['timeOfDay.dusk.background', ['#1e1716', '#141713']], ['timeOfDay.dusk.hazeColor', ['#727c93', '#6b7a73']], ['timeOfDay.dusk.sceneTint', ['#ffdfbc']],
  ['timeOfDay.dusk.tintBrightness', [1.03]],
  ['timeOfDay.night.moonIntensity', [1.24, 0.85]], ['timeOfDay.night.ambient', [0.35, 0.24]],
  ['timeOfDay.night.sceneTint', ['#5766a8', '#46567f', '#6c8076']], ['timeOfDay.night.tintBrightness', [1, 0.85]],
  ['timeOfDay.night.shadowColor', ['#6d7bb5', '#5d6aa0']], ['timeOfDay.night.highlightColor', ['#c9d6ff', '#d8e2cf']],
  ['timeOfDay.night.background', ['#06080e', '#0a0e0d']], ['timeOfDay.night.hazeColor', ['#455269', '#4a5856']],
];

export function migrateLookState(state: Record<string, unknown>, updateMoonDefault = false, updatePeriodDefaults = false, updateCloudSpeed = false) {
  const moves = new Map<string, string>();
  for (const name of ['gain', 'lift', 'posterize', 'background', 'tone', 'toneShadow', 'toneHigh', 'palette', 'paletteDither']) {
    const target = LOOK_BINDINGS.find(b => b.model === name);
    if (target) moves.set(`colourGrading.${name}`, target.panel);
  }
  const migrate = (v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const values = v as Record<string, unknown>;
    for (const [old, path] of moves) if (old in values && old !== path) { values[path] ??= values[old]; delete values[old]; }
    // Only the former code default changes. Custom moon intensity, colour, and all other
    // tuning survive. The caller guards this migration so a future explicit 0.9 stays 0.9.
    if (updateMoonDefault && typeof values['timeOfDay.night.moonIntensity'] === 'number' && Math.abs(values['timeOfDay.night.moonIntensity'] - 0.9) < 1e-6) {
      values['timeOfDay.night.moonIntensity'] = DEFAULT_PERIODS.night.lightIntensity;
    }
    // The slower cloud shadows (0.35 drifted about three tiles a second): only the former default moves.
    if (updateCloudSpeed && typeof values['atmosphere.cloudSpeed'] === 'number' && Math.abs(values['atmosphere.cloudSpeed'] - 0.35) < 1e-6) {
      values['atmosphere.cloudSpeed'] = DEFAULT_TUNING.cloudSpeed;
    }
    // The retuned dawn, dusk and night: only values still at a former default move; tuned ones stay.
    if (updatePeriodDefaults) for (const [path, olds] of PERIODS_BEFORE) {
      const v = values[path], b = LOOK_BINDINGS.find(x => x.panel === path);
      const same = olds.some(old => typeof v === 'number' && typeof old === 'number' ? Math.abs(v - old) < 1e-6 : typeof v === 'string' && v.toLowerCase() === old);
      if (same && b) values[path] = at(DEFAULT_TUNING, b.model);
    }
  };
  migrate(state.values); migrate(state.baseValues);
  if (Array.isArray(state.presets)) for (const p of state.presets) if (p && typeof p === 'object') migrate(p.values);
  return state;
}

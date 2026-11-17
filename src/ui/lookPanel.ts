import { createDialKit, createDialRoot } from 'dialkit/vanilla';
import 'dialkit/vanilla/styles.css';
import { DEFAULT_LOOK, type Look } from '../render/post';
import { STROKE } from '../tools/gridStroke';

/** Everything the tuning panel controls, flattened. */
export type Tuning = Look & { tilt: number; zoom: number; lockAfter: number; turnTolerance: number; rotateTime: number; smoothRotation: boolean };

const L = DEFAULT_LOOK;
const act = (label: string) => ({ type: 'action' as const, label });
const col = (v: string) => ({ type: 'color' as const, default: v });

// Folder layout mirrors the Pixzels shading lab panel. Grass, trees, wind, land and buildings: worldPanel.ts.
const CONFIG = {
  resetAll: act('Reset all panels to defaults'),
  presets: {
    default: act('Default light'), morning: act('Morning'), noon: act('Noon'), goldenHour: act('Golden hour'), overcast: act('Overcast'),
    calm: act('Calm palette'), warm: act('Warm palette'), vivid: act('Vivid palette'),
  },
  sunAndShadows: {
    sunAzimuth: [L.sunAzimuth, 0, 360, 1], sunElevation: [L.sunElevation, 5, 89, 1],
    sunIntensity: [L.sunIntensity, 0, 2.5, 0.01], ambient: [L.ambient, 0, 1.5, 0.01], shadows: L.shadows,
    shadowSoftness: [L.shadowSoftness, 1, 40, 1],
  },
  lightBands: {
    _collapsed: true,
    shadowBand: [L.shadowBand, 0.2, 1.5, 0.01], halfBand: [L.halfBand, 0.4, 2, 0.01], highlightBand: [L.highlightBand, 0.8, 3, 0.01],
    halfMix: [L.halfMix, 0, 1, 0.01], shadowColor: col(L.shadowColor), highlightColor: col(L.highlightColor),
    highlightBoost: [L.highlightBoost, 1, 1.6, 0.01], dither: [L.dither, 0, 0.5, 0.01],
  },
  edges: {
    _collapsed: true,
    edges: L.edges, edgeThreshold: [L.edgeThreshold, 0.05, 2, 0.01], rim: [L.rim, 0, 0.6, 0.01], rimColor: col(L.rimColor),
    outline: [L.outline, 0, 1, 0.01], topOutline: [L.topOutline, 0, 1, 0.01], outlineColor: col(L.outlineColor),
  },
  atmosphere: {
    _collapsed: true,
    shafts: [L.shafts, 0, 1, 0.01], shaftAngle: [L.shaftAngle, 0, 180, 1], shaftWidth: [L.shaftWidth, 6, 80, 1], shaftSpeed: [L.shaftSpeed, 0, 1, 0.01],
    clouds: [L.clouds, 0, 1, 0.01], cloudScale: [L.cloudScale, 0.03, 0.5, 0.01], cloudSpeed: [L.cloudSpeed, 0, 2, 0.01],
  },
  water: {
    _collapsed: true,
    waterDeep: col(L.waterDeep), waterMid: col(L.waterMid), waterShallow: col(L.waterShallow), foamColor: col(L.foamColor),
    shoreBand1: [L.shoreBand1, 0, 1, 0.01], shoreBand2: [L.shoreBand2, 0, 1, 0.01], foam: [L.foam, 0, 1, 0.01],
    ripples: [L.ripples, 0, 0.3, 0.005], flowSpeed: [L.flowSpeed, 0, 2, 0.01],
  },
  colourGrading: {
    _collapsed: true,
    exposure: [L.exposure, 0.5, 1.6, 0.01], saturation: [L.saturation, 0, 1.6, 0.01], contrast: [L.contrast, 0.6, 1.5, 0.01],
    gain: col(L.gain), lift: col(L.lift), posterize: [L.posterize, 0, 32, 1], background: col(L.background),
    tone: [L.tone, 0, 1, 0.01], toneShadow: col(L.toneShadow), toneHigh: col(L.toneHigh),
    palette: L.palette, paletteDither: [L.paletteDither, 0, 1, 0.01],
  },
  camera: { _collapsed: true, tilt: [30, 20, 60, 1], zoom: [2, 1, 4, 1], rotateTime: [0.35, 0.15, 1, 0.01], smoothRotation: false },
  drawing: { _collapsed: true, lockAfter: [STROKE.lockAfter, 1, 8, 1], turnTolerance: [STROKE.turn, 0.5, 3, 0.05] },
};

// Light & palette presets carried over from the lab.
const LIGHT: Record<string, Partial<Look>> = {
  default: {},
  morning: { sunAzimuth: 80, sunElevation: 25, sunIntensity: 1.15, ambient: 0.45, shadows: true, shadowColor: '#9fb0dc', highlightColor: '#ffefcf', highlightBoost: 1.2, shafts: 0.4 },
  noon: { sunAzimuth: 150, sunElevation: 72, sunIntensity: 1.3, ambient: 0.4, shadows: true, shadowColor: '#a7b3cf', highlightColor: '#fffdf0', highlightBoost: 1.18, shafts: 0.15 },
  goldenHour: { sunAzimuth: 250, sunElevation: 18, sunIntensity: 1.45, ambient: 0.34, shadows: true, shadowColor: '#9c95c8', highlightColor: '#ffd79a', highlightBoost: 1.32, shafts: 0.5 },
  overcast: { sunAzimuth: 120, sunElevation: 55, sunIntensity: 0.45, ambient: 0.78, shadows: false, shadowColor: '#b3bccc', highlightColor: '#ffffff', highlightBoost: 1.06, shafts: 0, clouds: 0 },
};
const PALETTE: Record<string, Partial<Look>> = {
  calm: { exposure: DEFAULT_LOOK.exposure, saturation: DEFAULT_LOOK.saturation, contrast: DEFAULT_LOOK.contrast, lift: DEFAULT_LOOK.lift, gain: DEFAULT_LOOK.gain, tone: DEFAULT_LOOK.tone, background: DEFAULT_LOOK.background },
  warm: { saturation: 0.92, contrast: 1.0, lift: '#0a0803', gain: '#ffffdb', tone: 0.35, background: '#19180f' },
  vivid: { saturation: 1.08, contrast: 1.06, lift: '#000000', gain: '#ffffff', tone: 0.15, background: '#121618' },
};

/** Which folder each flat key lives in, so flat patches can be written back as nested updates. */
const isFolder = (c: unknown) => !!c && typeof c === 'object' && !Array.isArray(c) && !('type' in (c as object));
const FOLDER_OF: Record<string, string> = {};
for (const [folder, body] of Object.entries(CONFIG)) {
  if (isFolder(body)) for (const k of Object.keys(body)) if (!k.startsWith('_')) FOLDER_OF[k] = folder;
}
function flatten(v: Record<string, unknown>) {
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    if (isFolder((CONFIG as Record<string, unknown>)[k]) && x && typeof x === 'object') Object.assign(out, x);
    else out[k] = x;
  }
  return out;
}
function nest(flat: Record<string, unknown>) {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [k, v] of Object.entries(flat)) { const f = FOLDER_OF[k]; if (f) (out[f] ||= {})[k] = v; }
  return out;
}

/** `onResetAll` resets the other panels too (Nature, World, Buildings) when the reset button is pressed. */
export function createLookPanel(onChange: (t: Tuning) => void, onResetAll: () => void = () => {}) {
  // a developer tool: hidden until T is pressed (the visibility is remembered)
  const host = document.createElement('div');
  host.className = 'tuning';
  document.body.append(host);
  let shown = false;
  try { shown = localStorage.getItem('niwa:tuning') === '1'; } catch { /* storage unavailable */ }
  const show = (on: boolean) => {
    shown = on; host.hidden = !on; document.body.classList.toggle('tuning-open', on);
    try { localStorage.setItem('niwa:tuning', on ? '1' : '0'); } catch { /* ignore */ }
  };
  show(shown);
  createDialRoot({ target: host, position: 'top-right', theme: 'dark' });
  const kit = createDialKit('Look', CONFIG as never, {
    id: 'niwa-look-2', // new id: values saved for the old look would otherwise override the calm defaults
    persist: true,
    onAction: (path: string) => {
      const key = path.split('.').pop()!;
      if (key === 'resetAll') {
        if (confirm('Reset every tuning panel (Look, Nature, World, Buildings) to its defaults? Saved versions are kept.')) { kit.resetValues(); onResetAll(); }
      } else if (LIGHT[key]) {
        const keep = flatten(kit.getValues() as Record<string, unknown>);
        // a light preset starts from the defaults, but keeps grading and camera as they are
        const patch: Record<string, unknown> = { ...DEFAULT_LOOK, ...LIGHT[key] };
        for (const k of ['exposure', 'saturation', 'contrast', 'gain', 'lift', 'posterize', 'background', 'tone', 'toneShadow', 'toneHigh', 'palette', 'paletteDither']) patch[k] = keep[k];
        kit.setValues(nest(patch) as never);
      } else if (PALETTE[key]) kit.setValues(nest(PALETTE[key]) as never);
    },
  } as never);
  kit.subscribe((v) => onChange(flatten(v as Record<string, unknown>) as unknown as Tuning));
  return {
    toggle() { show(!shown); },
    /** Keep the panel in sync when the camera zoom changes from the wheel or keyboard. */
    setZoom(z: number) { if ((flatten(kit.getValues() as Record<string, unknown>).zoom as number) !== z) kit.setValue('camera.zoom', z); },
  };
}

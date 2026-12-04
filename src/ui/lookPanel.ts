import { createDialKit, createDialRoot, DialStore } from 'dialkit/vanilla';
import 'dialkit/vanilla/styles.css';
import { DEFAULT_LOOK, type Look } from '../render/look';
import { DEFAULT_TUNING, LOOK_CONFIG, migrateLookState, panelPatch, readTuning, type Tuning } from './lookConfig';
export type { Tuning } from './lookConfig';

// Light & palette presets carried over from the lab.
const LIGHT: Record<string, Partial<Look>> = {
  default: {},
  morning: { sunAzimuth: 80, sunElevation: 25, sunIntensity: 1.15, ambient: 0.45, shadows: true, shadowColor: '#9fb0dc', highlightColor: '#ffefcf', highlightBoost: 1.2, shafts: 0.4 },
  noon: { sunAzimuth: 150, sunElevation: 72, sunIntensity: 1.3, ambient: 0.4, shadows: true, shadowColor: '#a7b3cf', highlightColor: '#fffdf0', highlightBoost: 1.18, shafts: 0.15 },
  goldenHour: { sunAzimuth: 250, sunElevation: 18, sunIntensity: 1.45, ambient: 0.34, shadows: true, shadowColor: '#9c95c8', highlightColor: '#ffd79a', highlightBoost: 1.32, shafts: 0.5 },
  overcast: { sunAzimuth: 120, sunElevation: 55, sunIntensity: 0.45, ambient: 0.78, shadows: false, shadowColor: '#b3bccc', highlightColor: '#ffffff', highlightBoost: 1.06, shafts: 0, clouds: 0 },
};
const GRADING: Record<string, Partial<Look>> = {
  calm: { exposure: DEFAULT_LOOK.exposure, saturation: DEFAULT_LOOK.saturation, contrast: DEFAULT_LOOK.contrast, lift: DEFAULT_LOOK.lift, gain: DEFAULT_LOOK.gain, tone: DEFAULT_LOOK.tone, background: DEFAULT_LOOK.background },
  warm: { saturation: 0.92, contrast: 1.0, lift: '#0a0803', gain: '#ffffdb', tone: 0.35, background: '#19180f' },
  vivid: { saturation: 1.08, contrast: 1.06, lift: '#000000', gain: '#ffffff', tone: 0.15, background: '#121618' },
};

/** The live Look panel. DialKit versions persist named looks along with their palette ramps. */
export function createLookPanel(
  onChange: (t: Tuning) => void,
  onResetAll: () => void = () => {},
  onCompare: (reference: Look | null) => void = () => {},
  onPreviewPeriod: (period: 'dawn' | 'day' | 'dusk' | 'night') => void = () => {},
) {
  try {
    const key = 'dialkit:niwa-look-2', raw = localStorage.getItem(key), moonMigration = `${key}:moon-v1`, nightMigration = `${key}:periods-v6`, cloudMigration = `${key}:clouds-v1`;
    if (raw) localStorage.setItem(key, JSON.stringify(migrateLookState(JSON.parse(raw), localStorage.getItem(moonMigration) !== '1', localStorage.getItem(nightMigration) !== '1', localStorage.getItem(cloudMigration) !== '1')));
    localStorage.setItem(moonMigration, '1'); localStorage.setItem(nightMigration, '1'); localStorage.setItem(cloudMigration, '1');
  } catch { /* Tuning still works if browser storage is unavailable. */ }
  const host = document.createElement('div'); host.className = 'tuning'; document.body.append(host);
  function addHints() {
    const hints: Record<string, string> = {
      Comparison: 'Compare against the look loaded when you opened this page, or capture a new reference.',
      'Time Of Day': 'Day uses Sun & shadows. Preview pauses the clock. Use Night effects in Manual mode.',
      Palette: 'Colour families and ramps recolour the locked palette. Enable Palette to see those edits.',
    };
    for (const folder of host.querySelectorAll<HTMLElement>('.dialkit-folder')) {
      const title = folder.querySelector(':scope > .dialkit-folder-header .dialkit-folder-title')?.textContent?.trim() ?? '';
      const body = folder.querySelector<HTMLElement>(':scope > .dialkit-folder-content > .dialkit-folder-inner');
      if (!hints[title] || !body || body.querySelector(':scope > .look-hint')) continue;
      const hint = document.createElement('p'); hint.className = 'look-hint'; hint.textContent = hints[title]; body.prepend(hint);
    }
    for (const button of host.querySelectorAll('button')) if (button.textContent?.trim() === 'Hold to compare') {
      button.title = 'Hold with the pointer, Space or Enter to show the reference look';
      if (!button.hasAttribute('aria-pressed')) button.setAttribute('aria-pressed', 'false');
    }
  }
  let reference: Look | null = null, comparing = false, compareButton: HTMLButtonElement | null = null;
  let shown = false;
  try { shown = localStorage.getItem('niwa:tuning') === '1'; } catch { /* storage unavailable */ }
  const finishCompare = () => {
    if (!comparing) return;
    comparing = false;
    compareButton?.setAttribute('aria-pressed', 'false'); compareButton = null;
    document.body.classList.remove('look-comparing'); onCompare(null);
  };
  let root: unknown = null;
  const show = (on: boolean) => {
    if (!on) finishCompare();
    // (the panels are thousands of elements and hundreds of megabytes: made the first time they're shown)
    if (on && !root) { root = createDialRoot({ target: host, position: 'top-right', theme: 'dark' }); requestAnimationFrame(addHints); }
    shown = on; host.hidden = !on; document.body.classList.toggle('tuning-open', on);
    try { localStorage.setItem('niwa:tuning', on ? '1' : '0'); } catch { /* ignore */ }
  };
  show(shown);
  const kit = createDialKit('Look', LOOK_CONFIG, {
    id: 'niwa-look-2', persist: true,
    onAction: (path: string) => {
      if (path === 'comparison.capture') { finishCompare(); reference = structuredClone(readTuning(kit.getValues())); }
      else if (path === 'presets.save') {
        const values = kit.getValues() as Record<string, unknown>, presets = values.presets as Record<string, unknown>;
        DialStore.savePreset(kit.id, String(presets.name ?? '').trim() || 'My look');
      } else if (path === 'resetAll') {
        if (confirm('Reset every tuning panel (Look, Nature, World, Buildings) to its defaults? Saved versions are kept.')) { finishCompare(); kit.resetValues(); onResetAll(); }
      } else if (path === 'resetLook') {
        finishCompare(); kit.setValues(panelPatch(DEFAULT_LOOK) as never);
      } else if (path.endsWith('.preview')) {
        const period = path.split('.')[1] as 'dawn' | 'day' | 'dusk' | 'night';
        kit.setValue('sunAndShadows.lightingMode', 'followTime'); onPreviewPeriod(period);
      } else if (path === 'timeOfDay.day.reset') {
        const patch = {
          ...panelPatch(DEFAULT_TUNING, 'sunAndShadows'), ...panelPatch(DEFAULT_TUNING, 'lightBands'),
          atmosphere: { shafts: DEFAULT_LOOK.shafts, hazeColor: DEFAULT_LOOK.hazeColor },
          colourGrading: { advanced: { background: DEFAULT_LOOK.background } },
        };
        kit.setValues(patch as never);
      } else if (path.endsWith('.reset')) {
        kit.setValues(panelPatch(DEFAULT_TUNING, path.slice(0, -6)) as never);
      } else if (path.startsWith('presets.')) {
        const key = path.split('.')[1];
        if (LIGHT[key]) {
          const light = { ...structuredClone(DEFAULT_LOOK), ...LIGHT[key], lightingMode: 'manual' as const };
          kit.setValues({ ...panelPatch(light, 'sunAndShadows'), ...panelPatch(light, 'lightBands'), ...panelPatch(light, 'atmosphere') } as never);
        } else if (key === 'calm') {
          kit.setValues({ ...panelPatch(DEFAULT_TUNING, 'colourGrading'), ...panelPatch(DEFAULT_TUNING, 'palette') } as never);
        } else if (GRADING[key]) kit.setValues(panelPatch(GRADING[key]) as never);
      }
    },
  });
  kit.subscribe((v) => {
    const tuning = readTuning(v);
    reference ??= structuredClone(tuning);
    onChange(tuning);
    requestAnimationFrame(addHints);
  });

  // A momentary comparison never writes into DialKit or a saved version. Always release even if
  // the pointer leaves the panel, the window loses focus, or the panel closes during the hold.
  const beginCompare = (target: EventTarget | null) => {
    const button = target instanceof Element ? target.closest('button') : null;
    if (!(button instanceof HTMLButtonElement) || button.textContent?.trim() !== 'Hold to compare' || !reference) return false;
    if (!comparing) {
      comparing = true; compareButton = button; button.setAttribute('aria-pressed', 'true');
      document.body.classList.add('look-comparing'); onCompare(reference);
    }
    return true;
  };
  host.addEventListener('pointerdown', e => { if (e.button === 0 && beginCompare(e.target)) e.preventDefault(); }, true);
  window.addEventListener('pointerup', finishCompare, true); window.addEventListener('pointercancel', finishCompare, true);
  host.addEventListener('keydown', e => {
    if ((e.key === ' ' || e.key === 'Enter') && beginCompare(e.target)) { e.preventDefault(); e.stopPropagation(); }
  }, true);
  window.addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') finishCompare(); }, true);
  window.addEventListener('blur', finishCompare);
  document.addEventListener('visibilitychange', () => { if (document.hidden) finishCompare(); });

  return {
    kit,
    toggle() { show(!shown); },
    setZoom(z: number) { if (readTuning(kit.getValues()).zoom !== z) kit.setValue('camera.zoom', z); },
  };
}

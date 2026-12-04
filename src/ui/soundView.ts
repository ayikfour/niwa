import type { GameSound } from '../sound/game';
import type { Bus } from '../sound/engine';
import { feel } from './feel';
import { ICON } from './icons';
import { createSlider } from './slider';

const FADERS: [Bus | 'master', string][] = [['master', 'Master'], ['music', 'Music'], ['nature', 'Nature'], ['village', 'Village'], ['touch', 'Touch']];
const WIDTH = 208;

/**
 * Volume: a round button in the corner (its speaker crossed out while the master is down), with the faders above it,
 * each a pill of its own: the master, then each kind of sound. Letting go of one plays a little of it.
 */
export function createVolume(sound: GameSound, opened: () => void) {
  const btn = document.createElement('button');
  btn.className = 'corner snd glass'; btn.setAttribute('aria-expanded', 'false');
  const stack = document.createElement('div');
  stack.className = 'vols'; stack.setAttribute('role', 'group'); stack.setAttribute('aria-label', 'Volume');
  const pct = (b: Bus | 'master') => Math.round(100 * (b === 'master' ? sound.master : sound.volume(b)));
  const sliders = FADERS.map(([b, label], i) => {
    const pill = document.createElement('div');
    pill.className = 'pill slider'; pill.style.setProperty('--i', String(FADERS.length - 1 - i)); // (from the button up)
    const s = createSlider({
      label, min: 0, max: 100, step: 1, value: pct(b), width: WIDTH, host: pill, format: (v) => (v ? `${v}%` : 'Off'),
      onInput: (v) => (b === 'master' ? sound.setMaster(v / 100) : sound.setVolume(b, v / 100)), onCommit: () => { if (b === 'master') sound.masterSet(); void sound.taste(b); },
    });
    pill.append(s.el); stack.append(pill);
    return { b, s };
  });
  document.body.append(btn, stack);
  let open = false;
  const sync = () => {
    const off = !sound.master;
    btn.innerHTML = off ? ICON.mute : ICON.sound; btn.title = off ? 'Volume, muted · M to unmute' : 'Volume · M to mute'; btn.setAttribute('aria-label', off ? 'Volume, muted' : 'Volume');
    stack.classList.toggle('off', off);
    const m = sliders[0].s; if (m.get() !== pct('master')) m.set(pct('master'));
  };
  const setOpen = (on: boolean) => {
    if (on === open) return;
    open = on;
    if (on) { opened(); sliders.forEach(({ b, s }) => s.set(pct(b), true)); }
    stack.classList.toggle('open', on); feel(on ? 'open' : 'close'); btn.setAttribute('aria-expanded', String(on));
  };
  btn.addEventListener('click', (e) => { setOpen(!open); if (e.detail) btn.blur(); });
  sound.onChange(sync); sync();
  return {
    get open() { return open; },
    contains: (n: Node) => stack.contains(n) || btn.contains(n),
    close() { if (!open) return false; setOpen(false); return true; },
  };
}

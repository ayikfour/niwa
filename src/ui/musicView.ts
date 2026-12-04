import type { GameSound } from '../sound/game';
import { SONG_LIST } from '../sound/list';
import { ICON } from './icons';

/** The three bars of a song playing (they stand still while it doesn't). */
export const BARS = '<i class="eq" aria-hidden="true"><i></i><i></i><i></i></i>';
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
/** The song that's playing or coming in, by name. */
export const songName = (id: string | null) => SONG_LIST.find((s) => s.id === id)?.label ?? 'Music';

/**
 * The music view: what's playing with pause and next, whether the island chooses (by its hour, season and weather),
 * and every song to choose from. A song chosen here plays until another is, whatever the island does, until it's left
 * to the island again.
 */
export function createMusicView(sound: GameSound) {
  const el = document.createElement('div'); el.className = 'v-rows v-music';
  el.innerHTML = `
    <div class="row"><span class="now">${BARS}<b></b></span><span class="rd"><span></span></span>
      <button class="round hold"></button><button class="round next" aria-label="Next song" title="Next song">${ICON.next}</button></div>
    <div class="through" aria-hidden="true"><i></i></div>
    <hr><div class="row"><span class="two"><b class="lb">Follow the island</b><span></span></span><button class="toggle" role="switch" aria-label="Follow the island"></button></div>
    <hr><div class="songs" role="radiogroup" aria-label="Songs">${SONG_LIST.map((s) => `<button role="radio" data-id="${s.id}"><span class="mk">${BARS}</span><span class="tx"><b>${s.label}</b><span>${s.about}</span></span></button>`).join('')}</div>`;
  const name = el.querySelector('.now b')!, time = el.querySelector('.rd span')!, hold = el.querySelector<HTMLButtonElement>('.hold')!, next = el.querySelector<HTMLButtonElement>('.next')!;
  const bar = el.querySelector<HTMLElement>('.through i')!, how = el.querySelector('.two span')!, follow = el.querySelector<HTMLButtonElement>('.toggle')!, songs = [...el.querySelectorAll<HTMLButtonElement>('.songs button')];
  hold.addEventListener('click', (e) => { sound.hold(!sound.playing.paused); if (e.detail) hold.blur(); });
  next.addEventListener('click', (e) => { sound.next(); if (e.detail) next.blur(); });
  follow.addEventListener('click', () => sound.pick(sound.picked ? null : sound.playing.id ?? SONG_LIST[0].id));
  for (const b of songs) b.addEventListener('click', () => sound.pick(b.dataset.id!));
  let was = '';
  /** Follow what's playing (cheap: the parts change only when what they say does). */
  const sync = () => {
    const p = sound.playing, sig = [p.id, p.coming, p.paused, p.off, sound.picked, Math.floor(p.at), p.of].join();
    if (sig === was) return; was = sig;
    const still = p.paused || p.off || p.coming;
    el.classList.toggle('still', still); el.classList.toggle('off', p.off);
    name.textContent = songName(p.id);
    time.textContent = p.off ? 'Volume off' : p.coming ? 'Coming in' : p.of ? `${mmss(p.at)} / ${mmss(p.of)}` : '';
    bar.style.transform = `scaleX(${p.of ? Math.min(1, p.at / p.of).toFixed(4) : 0})`;
    hold.innerHTML = p.paused ? ICON.play : ICON.pause; hold.title = p.paused ? 'Play' : 'Pause'; hold.setAttribute('aria-label', p.paused ? 'Play the music' : 'Pause the music');
    hold.disabled = next.disabled = p.off;
    follow.setAttribute('aria-checked', String(!sound.picked));
    how.textContent = sound.picked ? `${songName(sound.picked)} plays on, whatever the weather` : 'Songs go with the hour, season and weather';
    for (const b of songs) { b.setAttribute('aria-checked', String(b.dataset.id === p.id)); b.classList.toggle('kept', b.dataset.id === sound.picked); }
  };
  sound.onChange(() => { was = ''; sync(); });
  return { el, sync, shown() { was = ''; sync(); } };
}

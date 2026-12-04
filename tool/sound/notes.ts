import { SONGS } from '../../src/sound/songs';
import { SOUNDS } from '../../src/sound/tuning';
import { ICON } from '../../src/ui/icons';
import { el, esc, VERDICTS } from './parts';
import { noted, notes, tuning } from './store';

/** The notes panel: every verdict and note so far, and Copy notes, which puts them on the clipboard as text. */
const songOf = (id: string) => (id.startsWith('song:') ? SONGS.find((s) => s.id === id.slice(5)) : undefined);
const name = (id: string) => (songOf(id) ? `${songOf(id)!.label} (song)` : SOUNDS[id]?.label ?? id);
const judged = () => Object.entries(notes.verdicts).filter(([, n]) => n.v || n.note);
const values = (o: object) => Object.entries(o).map(([k, v]) => `${k} ${v}`).join(', ');

export function notesText(): string {
  const out = ['Sound desk notes'], part = (title: string, lines: string[]) => { if (lines.length) out.push('', title, ...lines.map((l) => `- ${l}`)); };
  const said = (v?: string) => judged().filter(([, n]) => n.v === v).map(([id, n]) => `${name(id)} [${id}]${n.note ? `: ${n.note.trim().replace(/\s*\n\s*/g, ' / ')}` : ''}`);
  part('Rework', said('rework')); part('Drop', said('drop')); part('Keep', said('keep')); part('Notes', said(undefined));
  part('Tuned by hand (already saved in src/sound/tuning.json)', [
    ...Object.entries(tuning.sounds).filter(([, t]) => Object.keys(t).length).map(([id, t]) => `${name(id)} [${id}]: ${values(t)}`),
    ...Object.entries(tuning.songs).flatMap(([id, t]) => {
      const { tracks = {}, ...own } = t, song = SONGS.find((s) => s.id === id);
      return [...(Object.keys(own).length ? [`${song?.label ?? id}: ${values(own)}`] : []),
        ...Object.entries(tracks).filter(([, k]) => Object.keys(k).length).map(([k, v]) => `${song?.label ?? id}, ${song?.tracks.find((x) => x.id === k)?.label ?? k}: ${values(v)}`)];
    })]);
  part('Mixer', [Object.entries(tuning.faders).map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')]);
  if (notes.overall.trim()) out.push('', 'Overall', notes.overall.trim());
  return out.join('\n') + '\n';
}
/** On the clipboard; where the page may not write there, by copying a selection. */
async function put(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* (the older way, below) */ }
  const t = document.createElement('textarea'); t.value = text; t.style.cssText = 'position:fixed;opacity:0'; document.body.append(t); t.select();
  const ok = document.execCommand('copy'); t.remove();
  return ok;
}
export function notesPanel(go: (id: string) => void, close: () => void) {
  const root = el(`<div class="v-notes"><div class="nh"><b>Notes</b><span></span></div><div class="nl"></div><textarea rows="3" aria-label="Overall" placeholder="Overall: anything about the sound as a whole"></textarea>
    <div class="nf"><button type="button" class="pb ghost">Close</button><button type="button" class="pb seal">${ICON.copy}<span>Copy notes</span></button></div></div>`);
  const list = root.querySelector<HTMLElement>('.nl')!, count = root.querySelector('.nh span')!, all = root.querySelector('textarea')!, copy = root.querySelector<HTMLElement>('.seal')!, word = copy.querySelector('span')!;
  list.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (b) go(b.dataset.id!); });
  all.addEventListener('input', () => noted(() => { notes.overall = all.value; }));
  root.querySelector('.ghost')!.addEventListener('click', close);
  let back = 0;
  copy.addEventListener('click', async () => {
    const ok = await put(notesText());
    word.textContent = ok ? 'Copied' : "Couldn't copy"; clearTimeout(back); back = window.setTimeout(() => { word.textContent = 'Copy notes'; }, 1800);
  });
  return {
    el: root,
    show() {
      const order = ['rework', 'drop', 'keep', undefined], kind = (v?: string) => VERDICTS.find(([k]) => k === v) ?? ['', 'Note', 'rgba(255, 255, 255, .4)'];
      const rows = order.flatMap((v) => judged().filter(([, n]) => n.v === v).map(([id, n]) => ({ id, n, label: kind(v)[1], dot: kind(v)[2] })));
      count.textContent = rows.length ? `${rows.length} of ${Object.keys(SOUNDS).length + SONGS.length} judged` : '';
      list.innerHTML = rows.map(({ id, n, label, dot }) => `<button type="button" class="nr" data-id="${esc(id)}"><i class="dot" style="--sd:${dot}"></i><span class="nt"><b>${esc(name(id))}</b>${n.note ? `<span>${esc(n.note)}</span>` : ''}</span><em>${label}</em></button>`).join('')
        || '<p class="none">Nothing judged yet. Keep, Rework or Drop a sound or a song, or write a note on it.</p>';
      all.value = notes.overall;
    },
  };
}

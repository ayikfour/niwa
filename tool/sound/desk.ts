import '../../src/ui/ui.css';
import './desk.css';
import { BUSES, type Bus } from '../../src/sound/engine';
import { act as ib, createDock, DIVIDER } from '../../src/ui/dock';
import { ICON } from '../../src/ui/icons';
import { createPanel } from '../../src/ui/panel';
import { createPick } from '../../src/ui/pick';
import { createSlider } from '../../src/ui/slider';
import { effectsView } from './effects';
import { islandView } from './island';
import { musicView } from './music';
import { notesPanel } from './notes';
import { el, typing, type Desk, type View } from './parts';
import { asWritten, canRedo, canUndo, engine, onChange, onStatus, redo, setFader, setWritten, songTweak, soundTweak, tuning, undo } from './store';

/** The sound desk: the music, the effects and a small island to hear them on, tuned by ear and saved into the project. */
const MODES = [['music', 'Music'], ['effects', 'Effects'], ['island', 'Island']] as const;
type ViewId = typeof MODES[number][0];
const root = document.getElementById('desk')!, menu = createPick(), panel = createPanel();
const desk: Desk = { redock: () => dockNow(), dock: (q) => dock.el.querySelector<HTMLElement>(`.pill:not(.leaving) ${q}`) };

// ---------- the dock ----------
const dock = createDock((a, b) => {
  if (a.startsWith('mode:')) return go(a.slice(5) as ViewId);
  if (a === 'undo') return undo();
  if (a === 'redo') return redo();
  if (a === 'written') { setWritten(!asWritten()); return; }
  if (a === 'mixer' || a === 'notes') return show(panel.view === a ? null : a);
  views[open].act(a, b);
}, 'Sound desk');
const island = islandView(desk), views: Record<ViewId, View> = { music: musicView(desk, menu), effects: effectsView(desk), island };
let open: ViewId = location.hash.slice(1) in views ? location.hash.slice(1) as ViewId : 'music';
const pressed = (q: string, on: boolean) => desk.dock(q)?.setAttribute('aria-pressed', String(on));
function sync() {
  for (const [m] of MODES) pressed(`[data-act="mode:${m}"]`, m === open);
  pressed('[data-act=written]', asWritten());
  for (const [a, ok] of [['undo', canUndo()], ['redo', canRedo()]] as const) { const b = desk.dock(`[data-act=${a}]`) as HTMLButtonElement | null; if (b) b.disabled = !ok; }
  for (const a of ['mixer', 'notes']) { pressed(`[data-act=${a}]`, panel.view === a); desk.dock(`[data-act=${a}]`)?.setAttribute('aria-expanded', String(panel.view === a)); }
  views[open].sync();
}
function dockNow() {
  dock.render([
    { key: 'what', kind: 'acts', html: `<span class="seg" role="group" aria-label="Desk">${MODES.map(([m, t]) => `<button data-act="mode:${m}">${t}</button>`).join('')}</span>` },
    ...views[open].pills(),
    { key: 'hear', kind: 'acts', html: `<span class="seg"><button data-act="written" title="Hear it as it was before tuning">Original</button><button data-act="mixer">Mixer</button></span>` },
    { key: 'do', kind: 'acts', html: `${ib('undo', 'Undo · ⌘Z', ICON.undo)}${ib('redo', 'Redo · ⇧⌘Z', ICON.redo)}${DIVIDER}<span class="seg"><button data-act="notes">Notes</button></span>` },
  ], sync);
}

// ---------- the panel above it ----------
const mixer = el('<div class="v-mixer"></div>');
for (const b of BUSES) { mixer.append(createSlider({ label: b[0].toUpperCase() + b.slice(1), min: 0, max: 1, step: 0.01, value: tuning.faders[b], width: 250, format: (v) => `${Math.round(v * 100)}%`, onInput: (v) => setFader(b as Bus, v) }).el); engine.fader(b, tuning.faders[b]); }
const notesView = notesPanel((id) => { show(null); const song = id.startsWith('song:'); go(song ? 'music' : 'effects'); views[song ? 'music' : 'effects'].open(song ? id.slice(5) : id); }, () => show(null));
function show(v: 'mixer' | 'notes' | null) {
  if (!v) panel.close();
  else if (v === 'mixer') panel.open('mixer', 'Mixer', mixer);
  else { notesView.show(); panel.open('notes', 'Notes', notesView.el); }
  sync();
}
addEventListener('pointerdown', (e) => { const n = e.target as Node; if (panel.view && !panel.contains(n) && !dock.el.contains(n)) show(null); }, true);

// ---------- the views ----------
for (const v of Object.values(views)) root.append(...v.stage, v.side);
const state = el('<p class="state" role="status"></p>'); root.append(state);
onStatus((s) => { state.textContent = s === 'Saved' ? 'Saved in the project' : s === 'Saving' ? 'Saving…' : `${s}: is the dev server running?`; state.classList.toggle('bad', s.startsWith("Couldn't")); });
function go(v: ViewId) {
  if (v !== open && v !== 'island' && open !== 'island') views[open].stop();
  open = v; history.replaceState(null, '', `#${v}`); menu.close(); show(null);
  for (const [k, x] of Object.entries(views)) for (const p of [...x.stage, x.side]) p.hidden = k !== v;
  dockNow(); views[v].show();
}
onChange(sync); onChange(() => document.body.classList.toggle('written', asWritten()));

for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => engine.wake(), { capture: true });
engine.mute(false);
document.addEventListener('visibilitychange', () => engine.mute(document.hidden));
addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !typing(e)) { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); if (e.shiftKey) redo(); else undo(); }
  if (e.key === 'Escape' && !menu.close()) show(null);
  if (e.key === ' ' && !typing(e) && !(e.target as HTMLElement).closest('button')) { e.preventDefault(); if (!e.repeat) views[open].toggle(); }
});
go(open);
function frame(now: number) { views[open].draw(); island.listen(now); requestAnimationFrame(frame); }
requestAnimationFrame(frame);
if (import.meta.env.DEV) Object.assign(window, { desk: { engine, views, tuning, soundTweak, songTweak } });

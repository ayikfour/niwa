import { VOICES, type Voice } from '../../src/sound/instruments';
import { Player, settings } from '../../src/sound/player';
import { SONGS } from '../../src/sound/songs';
import type { TrackTweak } from '../../src/sound/tuning';
import { ICON } from '../../src/ui/icons';
import { createPick } from '../../src/ui/pick';
import { el, fit, group, panelHead, playButton, verdict, type Desk, type View } from './parts';
import { asWritten, change, engine, onChange, setSong, setTrack, songTweak, tuning } from './store';
import { createTune, FMT } from './tune';

/** The music: a song's tracks over its bars, and beside them the song's and the chosen track's settings. */
const COLORS: Record<string, string> = { koto: '#e0b06a', piano: '#8fb58a', strings: '#7fa3c7', bass: '#6f8fb0', second: '#d08a6f', pulse: '#b79fce', flute: '#a9d3b8', low: '#7fbfae', kokyu: '#d9879a', shamisen: '#e0946a', harp: '#c9b27c', high: '#9db8dc', drum: '#b08a78' };
const HEAD = 40, FOOT = 44, NAMES = 'C C# D D# E F F# G G# A A# B'.split(' ');
const line = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const START = line('<path d="M6 6v12M18 6.5v11l-8.5-5.5z"/>'), LOOP = line('<path d="M17 3.5 20 6.5l-3 3"/><path d="M20 6.5H8A4.5 4.5 0 0 0 4 11v1M7 20.5l-3-3 3-3"/><path d="M4 17.5h12a4.5 4.5 0 0 0 4-4.5v-1"/>');

export function musicView(desk: Desk, menu: ReturnType<typeof createPick>): View {
  let song = SONGS[0], sel = song.tracks[0].id, pxBar = 0, scroll = 0, loopOn = false;
  let player = new Player(engine, song, songTweak(song.id));
  const stage = el('<div class="roll glass"><div class="heads"></div><canvas tabindex="0" aria-label="The song’s tracks over its bars. Click to play from a bar."></canvas></div>');
  const heads = stage.querySelector<HTMLElement>('.heads')!, cv = stage.querySelector('canvas')!;
  const side = el('<aside class="side glass"><div class="rows"></div></aside>'), rows = side.querySelector<HTMLElement>('.rows')!, head = panelHead(), judge = verdict(() => `song:${song.id}`);
  side.prepend(head.el); side.append(judge.el);
  const meters = new Map<string, HTMLElement>();

  function choose(id: string) {
    const was = player.playing; player.stop(); song = SONGS.find((s) => s.id === id)!; player = new Player(engine, song, songTweak(id)); player.onEnd = sync;
    if (!song.tracks.some((t) => t.id === sel)) sel = song.tracks[0].id;
    scroll = 0; pxBar = 0; loopOn = false; build(); desk.redock(); if (was) void player.start(0).then(sync);
  }
  player.onEnd = sync;
  function sync() {
    const p = desk.dock('.go[data-act=play]'); if (!p) return;
    p.classList.toggle('on', player.playing); p.setAttribute('aria-label', player.playing ? 'Stop the song' : 'Play the song');
    desk.dock('[data-act=loop]')?.setAttribute('aria-pressed', String(loopOn));
  }
  const toggle = async () => { if (player.playing) player.stop(); else { engine.wake(); await player.start(); } sync(); };
  const sectionAt = (beat: number) => song.sections.find((s) => beat < (s.bar + s.bars) * song.meter) ?? song.sections.at(-1)!;
  const setLoop = () => { const s = sectionAt(player.beat + 0.01); player.loop = loopOn ? [s.bar, s.bar + s.bars] : null; };

  // ---------- the tracks' heads ----------
  function buildHeads() {
    heads.innerHTML = ''; meters.clear();
    for (const t of song.tracks) {
      const k = tuning.songs[song.id]?.tracks?.[t.id] ?? {}, v = settings(song, t, songTweak(song.id)).voice;
      const h = el(`<div class="track${t.id === sel ? ' on' : ''}" data-t="${t.id}"><button type="button" class="tk" aria-pressed="${t.id === sel}"><i class="dot" style="--sd:${COLORS[t.id]}"></i><span><b>${t.label}</b><small>${VOICES[v].label}</small></span></button><div class="lvl"><i></i></div><button type="button" class="round" data-k="mute" aria-pressed="${!!k.mute}" aria-label="Mute ${t.label}" title="Mute">M</button><button type="button" class="round" data-k="solo" aria-pressed="${!!k.solo}" aria-label="Solo ${t.label}" title="Solo">S</button></div>`);
      meters.set(t.id, h.querySelector<HTMLElement>('.lvl i')!);
      h.addEventListener('click', (e) => {
        const b = (e.target as HTMLElement).closest<HTMLElement>('.round');
        if (b) { const kk = b.dataset.k as 'mute' | 'solo'; setTrack(song.id, t.id, kk, b.getAttribute('aria-pressed') === 'true' ? undefined : true); return; }
        pickTrack(t.id);
      });
      heads.append(h);
    }
  }
  function pickTrack(id: string) {
    sel = id; heads.querySelectorAll<HTMLElement>('.track').forEach((x) => { x.classList.toggle('on', x.dataset.t === sel); x.querySelector('.tk')!.setAttribute('aria-pressed', String(x.dataset.t === sel)); });
    buildSide();
  }
  // ---------- the settings ----------
  function buildSide() {
    const t = song.tracks.find((x) => x.id === sel)!, s = settings(song, t, tuning.songs[song.id] ?? {}), V = VOICES[s.voice], own = tuning.songs[song.id] ?? {}, at = rows.scrollTop;
    const K = (k: 'gain' | 'pan' | 'room' | 'velocity' | 'attack' | 'release' | 'octave' | 'bright' | 'lowCut' | 'loose', label: string, min: number, max: number, step: number, plain: number, format: (v: number) => string, log?: boolean) =>
      createTune({ label, min, max, step, value: s[k], plain, format, log, on: (v) => setTrack(song.id, t.id, k, v === plain ? undefined : v) });
    const voice = el<HTMLButtonElement>(`<button type="button" class="choose" data-act="voice" aria-haspopup="menu"><span>Instrument</span><b>${VOICES[s.voice].label}</b>${ICON.chevron}</button>`), all = Object.keys(VOICES) as Voice[];
    voice.classList.toggle('moved', s.voice !== t.voice);
    voice.addEventListener('click', (e) => menu.open(voice, 'Instrument', all.map((v) => ({ label: VOICES[v].label, note: v === t.voice ? 'As written' : undefined })), all.indexOf(s.voice), (i) => {
      // (another instrument starts from its own attack and release)
      const v = all[i]; change(`${song.id}.${t.id}.voice`, () => { const k: TrackTweak = ((tuning.songs[song.id] ??= {}).tracks ??= {})[t.id] ??= {}; if (v === t.voice) delete k.voice; else k.voice = v; delete k.attack; delete k.release; }); buildSide();
    }, e.detail === 0));
    const foot = el('<div class="resets"><button type="button" class="lreset">Reset track</button><button type="button" class="lreset">Reset song</button></div>'), [rt, rs] = foot.querySelectorAll('button');
    rt.addEventListener('click', () => { change('reset', () => { delete tuning.songs[song.id]?.tracks?.[t.id]; }); build(); });
    rs.addEventListener('click', () => { change('reset', () => { delete tuning.songs[song.id]; }); build(); });
    rows.replaceChildren(
      group('Song', createTune({ label: 'Tempo', min: 48, max: 120, step: 1, value: own.tempo ?? song.tempo, plain: song.tempo, format: (v) => `${v} bpm`, on: (v) => setSong(song.id, 'tempo', v, song.tempo) }),
        createTune({ label: 'Key', min: -6, max: 6, step: 1, value: own.key ?? 0, plain: 0, format: (v) => NAMES[((song.home ?? 2) + v + 12) % 12] + ' major', on: (v) => setSong(song.id, 'key', v, 0) })),
      group(t.label, voice, K('gain', 'Level', -40, 8, 0.5, t.gain, FMT.dB), K('velocity', 'Touch', 0.3, 1.6, 0.05, 1, FMT.pct), K('octave', 'Octave', -2, 2, 1, 0, (v) => (v > 0 ? `+${v}` : String(v))), K('loose', 'Looseness', 0, 0.06, 0.002, 0.012, (v) => FMT.ms(v * 1000))),
      group('Shape', K('attack', 'Attack', 0, 2, 0.01, V.attack, (v) => FMT.ms(v * 1000)), K('release', 'Release', 0.03, 4, 0.01, V.release, (v) => FMT.ms(v * 1000))),
      group('Tone', K('bright', 'Brightness', 300, 20000, 1, 20000, FMT.hz, true), K('lowCut', 'Low cut', 20, 1000, 1, 20, FMT.hz, true)),
      group('Place', K('pan', 'Side', -1, 1, 0.05, t.pan, FMT.pan), K('room', 'Room', 0, 1, 0.05, t.room, FMT.pct)), foot);
    rows.scrollTop = at; resets();
  }
  function resets() { const own = tuning.songs[song.id] ?? {}, [rt, rs] = rows.querySelectorAll<HTMLButtonElement>('.resets button'); rt.disabled = !Object.keys(own.tracks?.[sel] ?? {}).length; rs.disabled = !Object.keys(own).length; }
  function build() { head.set(song.label, song.draft ? `${song.about} Not in the game yet.` : song.about); judge.show(); buildHeads(); buildSide(); sync(); }
  onChange((why) => {
    if (why === 'notes') return;
    player.tune = songTweak(song.id); player.refresh(); buildHeads(); resets();
    if (why === 'ab') rows.classList.toggle('off', asWritten());
    // (undone: show the values that came back, unless a slider is being moved)
    if (!side.contains(document.activeElement)) buildSide();
  });

  // ---------- the roll ----------
  const barAt = (px: number) => (px + scroll) / pxBar;
  let drag = false;
  const seekTo = (e: PointerEvent) => { const r = cv.getBoundingClientRect(), bar = Math.max(0, Math.min(song.bars - 0.01, barAt(e.clientX - r.left))); player.seek(Math.floor(bar) * song.meter); if (loopOn) setLoop(); };
  cv.addEventListener('pointerdown', (e) => { drag = true; cv.setPointerCapture(e.pointerId); if (!player.playing) seekTo(e); });
  cv.addEventListener('pointermove', (e) => { if (drag && !player.playing) seekTo(e); });
  cv.addEventListener('pointerup', (e) => { if (drag && player.playing) seekTo(e); drag = false; });
  cv.addEventListener('keydown', (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); player.seek(Math.max(0, (Math.floor(player.beat / song.meter + 0.001) + d) * song.meter)); } });
  cv.addEventListener('wheel', (e) => {
    e.preventDefault(); const w = cv.clientWidth, x = e.clientX - cv.getBoundingClientRect().left;
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) scroll += e.deltaX || e.deltaY;
    else { const b = barAt(x); pxBar = Math.max(w / song.bars, Math.min(160, pxBar * Math.exp(-e.deltaY * 0.003))); scroll = b * pxBar - x; }
    scroll = Math.max(0, Math.min(song.bars * pxBar - w, scroll));
  }, { passive: false });
  function draw() {
    const { g, w, h } = fit(cv); if (!w) return;
    pxBar = Math.max(pxBar, w / song.bars);
    const beat = player.beat, n = song.tracks.length, rowH = (h - HEAD - FOOT) / n, X = (b: number) => b / song.meter * pxBar - scroll;
    if (player.playing && pxBar > w / song.bars + 0.5) { const x = X(beat); if (x > w * 0.8 || x < 0) scroll = Math.max(0, Math.min(song.bars * pxBar - w, scroll + x - w * 0.2)); }
    g.font = '500 12px "Zen Kaku Gothic New", system-ui'; g.textBaseline = 'middle';
    const every = pxBar > 34 ? 1 : pxBar > 16 ? 4 : 8;
    for (let b = 0; b <= song.bars; b++) { const x = X(b * song.meter); if (x < -1 || x > w) continue; const s = song.sections.some((q) => q.bar === b); g.fillStyle = s ? 'rgba(255,255,255,.2)' : 'rgba(255,255,255,.05)'; g.fillRect(Math.round(x), s ? 0 : HEAD - 8, 1, h); if (b % every === 0 && b < song.bars) { g.fillStyle = 'rgba(245,243,238,.6)'; g.fillText(String(b + 1), x + 5, HEAD / 2); } if (pxBar > 40 && b < song.bars) { g.fillStyle = 'rgba(245,243,238,.6)'; g.fillText(song.chords[b], x + 5, h - 11); } }
    for (const s of song.sections) { const x = X(s.bar * song.meter); g.fillStyle = '#f5f3ee'; g.fillText(s.name, Math.max(x + 5, 5), h - (pxBar > 40 ? 28 : 20)); }
    if (loopOn && player.loop) { const [a, b] = player.loop; g.fillStyle = 'rgba(196,63,40,.16)'; g.fillRect(X(a * song.meter), 0, (b - a) * pxBar, h); }
    song.tracks.forEach((t, i) => {
      const y = HEAD + i * rowH, lo = Math.min(...t.notes.map((q) => q.midi)) - 2, hi = Math.max(...t.notes.map((q) => q.midi)) + 2, s = settings(song, t, songTweak(song.id)), nh = Math.max(2, Math.min(5, (rowH - 14) / (hi - lo)));
      g.fillStyle = t.id === sel ? 'rgba(255,255,255,.045)' : 'transparent'; g.fillRect(0, y, w, rowH); g.fillStyle = 'rgba(255,255,255,.07)'; g.fillRect(0, Math.round(y), w, 1);
      for (const q of t.notes) {
        const x = X(q.at), nw = Math.max(2, q.len / song.meter * pxBar - 1); if (x + nw < 0 || x > w) continue;
        const on = player.playing && beat >= q.at && beat < q.at + q.len; g.globalAlpha = s.silent ? 0.18 : on ? 1 : 0.45 + 0.5 * q.v; g.fillStyle = on && !s.silent ? '#fff6e6' : COLORS[t.id];
        g.fillRect(x, y + 7 + (rowH - 14 - nh) * (1 - (q.midi - lo) / (hi - lo)), nw, nh);
      }
      g.globalAlpha = 1;
    });
    const px = X(beat); g.fillStyle = '#c43f28'; g.fillRect(Math.round(px) - 1, 0, 2, h); g.beginPath(); g.moveTo(px - 6, 0); g.lineTo(px + 6, 0); g.lineTo(px, 8); g.fill();
    const spb = 60 / player.tempo, mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const at = desk.dock('.at b'), t = desk.dock('.at span');
    if (at && t) { at.textContent = `Bar ${Math.min(song.bars, Math.floor(beat / song.meter + 0.001) + 1)}`; t.textContent = `${mmss(beat * spb)} / ${mmss(player.beats * spb)}`; }
    for (const [id, m] of meters) m.style.transform = `scaleX(${player.playing ? Math.min(1, Math.max(0, 1 + 20 * Math.log10(player.level(id) + 1e-5) / 48)) : 0})`;
  }
  build();
  return {
    stage: [stage], side, draw, sync, toggle: () => void toggle(),
    pills: () => [
      { key: 'how-0', kind: 'acts', html: `<button class="ib" data-act="start" aria-label="Back to the start" title="Back to the start">${START}</button>${playButton('Play the song')}<button class="ib" data-act="loop" aria-pressed="false" aria-label="Repeat this section" title="Repeat this section">${LOOP}</button><span class="at"><b>Bar 1</b><span></span></span>` },
      { key: 'how-1', kind: 'btn', html: `<button class="fill song" data-act="song" aria-haspopup="menu" aria-label="Song: ${song.label}"><b>${song.label}</b>${ICON.chevron}</button>` },
    ],
    act(a, b) {
      if (a === 'play') void toggle();
      if (a === 'start') player.seek(0);
      if (a === 'loop') { loopOn = !loopOn; setLoop(); sync(); }
      if (a === 'song') menu.open(b, 'Song', SONGS.map((s) => ({ label: s.draft ? `${s.label} · new` : s.label, note: s.about })), SONGS.indexOf(song), (i) => choose(SONGS[i].id));
    },
    stop() { if (player.playing) { player.stop(); sync(); } },
    show() { build(); },
    open(id) { if (id !== song.id) choose(id); },
  };
}

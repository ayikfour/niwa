import { SR, biquad, type Layer } from '../../src/sound/dsp';
import type { Loop } from '../../src/sound/engine';
import type { Rendered } from '../../src/sound/renders';
import { PLAIN, SOUNDS, type Tweak } from '../../src/sound/tuning';
import { el, fit, group, panelHead, playButton, sgm, verdict, VERDICTS, type Desk, type View } from './parts';
import { asWritten, change, engine, notes, onChange, setSound, soundTweak, tuning } from './store';
import { createTune, FMT } from './tune';

/** The effects: every sound in a list, the chosen one's shape and spectrum, and its settings. */
const LAYER: Record<Layer, string> = { body: 'Struck', grain: 'Grains', drop: 'Drops', air: 'Air', voice: 'Tone' };
const DOT = Object.fromEntries(VERDICTS.map(([v, , c]) => [v, c]));
export function effectsView(desk: Desk): View {
  const ids = Object.keys(SOUNDS);
  let sel = ids.find((id) => SOUNDS[id].reworked) ?? ids[0], filter: 'all' | 'again' | 'rework' | 'tuned' = 'all', loop: Loop | null = null, auto = true, shown: Rendered | null = null, take = 0, spectrum: number[] = [], level = '', run = 0, started = 0, secs = 1;
  const list = el('<div class="list glass"><div class="items"></div></div>'), items = list.querySelector<HTMLElement>('.items')!;
  list.prepend(sgm([['all', 'All'], ['again', 'Reworked'], ['rework', 'To fix'], ['tuned', 'Tuned']] as const, filter, 'Show', (v) => { filter = v; buildList(); }));
  const groups = [...new Set(ids.map((id) => SOUNDS[id].group))];
  const passes = (id: string) => filter === 'all' || (filter === 'again' ? !!SOUNDS[id].reworked : filter === 'rework' ? ['rework', 'drop'].includes(notes.verdicts[id]?.v ?? '') : !!tuning.sounds[id]);
  function buildList() {
    const at = items.scrollTop; items.innerHTML = ''; let g = '';
    for (const id of ids.filter(passes).sort((a, b) => groups.indexOf(SOUNDS[a].group) - groups.indexOf(SOUNDS[b].group))) {
      const s = SOUNDS[id], v = notes.verdicts[id]?.v; if (s.group !== g) { g = s.group; items.append(el(`<h3>${g}</h3>`)); }
      items.append(el(`<button type="button" class="snd" data-id="${id}" aria-pressed="${id === sel}"><span>${s.label}</span>${tuning.sounds[id] ? '<em class="t">Tuned</em>' : s.reworked && !v ? '<em>Reworked</em>' : ''}<i class="dot" style="--sd:${v ? DOT[v] : 'transparent'}"></i></button>`));
    }
    if (!items.children.length) items.append(el('<p class="none">Nothing here yet.</p>'));
    items.scrollTop = at;
  }
  items.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (b) pick(b.dataset.id!, true); });
  items.addEventListener('keydown', (e) => { const d = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const all = [...items.querySelectorAll<HTMLElement>('.snd')], i = all.findIndex((x) => x.dataset.id === sel), n = all[i + d]; if (n) { pick(n.dataset.id!, true); items.querySelector<HTMLElement>(`[data-id="${sel}"]`)!.focus(); } });

  const stage = el('<div class="scope glass"><canvas aria-hidden="true"></canvas><canvas aria-hidden="true"></canvas><p></p></div>'), [wave, spec] = stage.querySelectorAll('canvas');
  const side = el('<aside class="side glass"><div class="rows"></div></aside>'), rows = side.querySelector<HTMLElement>('.rows')!, head = panelHead(), judge = verdict(() => sel);
  side.prepend(head.el); side.append(judge.el);

  function sync() {
    const p = desk.dock('.go[data-act=play]'); if (!p) return;
    p.classList.toggle('on', !!loop); p.setAttribute('aria-label', `${loop ? 'Stop' : 'Play'} ${SOUNDS[sel].label}`);
    for (const b of desk.dock('.takes')?.children ?? []) b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.act === `take:${take}`));
    desk.dock('[data-act=auto]')?.setAttribute('aria-pressed', String(auto));
  }
  function stop(fade = 0.25) { loop?.stop(fade); loop = null; sync(); }
  async function play() {
    engine.wake(); const s = SOUNDS[sel];
    if (s.loop) { if (loop) return stop(); loop = engine.loop(sel, soundTweak(sel)); loop.set(1, 0, 0, 0.1); started = performance.now(); sync(); return; }
    const hit = await engine.hit(sel, { take: s.takes > 1 ? take : 0, tweak: soundTweak(sel) }); if (!hit) return; started = performance.now(); secs = hit.seconds;
  }

  /** Render it as tuned now, show it, and play it again if it's wanted. */
  async function again(sound: boolean) {
    const mine = ++run, id = sel, got = await engine.sound(id, take, soundTweak(id));
    if (mine !== run || id !== sel) return;
    const fresh = shown !== got; shown = got; if (fresh) measure();
    rows.querySelectorAll<HTMLElement>('[data-layer]').forEach((k) => { k.hidden = !got.layers.includes(k.dataset.layer as Layer); });
    rows.querySelectorAll<HTMLElement>('[data-when=grains]').forEach((k) => { k.hidden = !got.layers.some((l) => l === 'grain' || l === 'drop'); });
    rows.querySelectorAll<HTMLElement>('[data-when=rings]').forEach((k) => { k.hidden = !got.layers.some((l) => l !== 'air' && l !== 'voice'); });
    rows.querySelectorAll<HTMLElement>('.grp').forEach((g) => { g.hidden = ![...g.querySelectorAll<HTMLElement>('.dk')].some((k) => !k.hidden); });
    if (!sound) return;
    if (SOUNDS[id].loop && loop) { const old = loop; loop = engine.loop(id, soundTweak(id)); loop.set(1, 0, 0, 0.2); old.stop(0.25); } else void play();
  }
  let wait = 0;
  const soon = () => { clearTimeout(wait); wait = window.setTimeout(() => void again(auto || !!loop), 160); };

  function measure() {
    const x = shown!.buf.getChannelData(0), N = 4096, bands = 72, sums = new Array(bands).fill(0), step = Math.max(N, Math.floor((x.length - N) / 24));
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let o = 0; o + N <= Math.max(x.length, N); o += step) {
      for (let i = 0; i < N; i++) { re[i] = (x[o + i] ?? 0) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im);
      for (let b = 0; b < bands; b++) { const lo = 40 * 400 ** (b / bands), hi = 40 * 400 ** ((b + 1) / bands), a = Math.max(1, Math.floor(lo * N / SR)), z = Math.max(a, Math.floor(hi * N / SR)); let e = 0; for (let k = a; k <= z && k < N / 2; k++) e += re[k] * re[k] + im[k] * im[k]; sums[b] += e / (z - a + 1) * (hi - lo); }
    }
    const top = Math.max(...sums) || 1; spectrum = sums.map((v) => Math.max(0, 1 + 10 * Math.log10(v / top + 1e-9) / 54));
    let p = 0, e = 0; for (const v of x) { p = Math.max(p, Math.abs(v)); e += v * v; }
    const low = x.slice(); biquad(low, 'low', 150); biquad(low, 'low', 150); let le = 0; for (const v of low) le += v * v;
    const share = le / (e || 1);
    level = `Peak ${(20 * Math.log10(p + 1e-9)).toFixed(1)} dB · loudness ${(10 * Math.log10(e / x.length + 1e-12)).toFixed(1)} dB · ${shown!.buf.duration.toFixed(1)} s${share > 0.4 ? ` · ${Math.round(share * 100)}% is under 150 Hz, which laptop speakers barely play` : ''}`;
    stage.querySelector('p')!.textContent = level;
  }
  function draw() {
    if (!shown) return;
    const a = fit(wave), x = shown.buf.getChannelData(0), n = Math.floor(a.w / 3), st = Math.max(1, Math.floor(x.length / n)), dur = shown.buf.duration, t = (performance.now() - started) / 1000, pos = loop ? (t % dur) / dur : t < secs && started ? t / dur : -1; let top = 0.02;
    const v = Array.from({ length: n }, (_, i) => { let m = 0; for (let k = i * st; k < (i + 1) * st; k += Math.max(1, st >> 6)) m = Math.max(m, Math.abs(x[k] ?? 0)); top = Math.max(top, m); return m; });
    v.forEach((m, i) => { const h = Math.max(1.5, (m / top) ** 0.7 * (a.h - 16)); a.g.fillStyle = !loop && pos >= 0 && i / n < pos ? '#e0b06a' : 'rgba(245,243,238,.5)'; a.g.fillRect(i * 3, a.h / 2 - h / 2, 2, h); });
    const b = fit(spec), bw = b.w / spectrum.length; b.g.font = '500 12px "Zen Kaku Gothic New", system-ui';
    const X = (f: number) => Math.log(f / 40) / Math.log(400) * b.w;
    b.g.fillStyle = 'rgba(0,0,0,.28)'; b.g.fillRect(0, 0, X(150), b.h);
    for (const [f, l] of [[100, '100 Hz'], [300, '300'], [1000, '1 kHz'], [3000, '3'], [10000, '10']] as const) { b.g.fillStyle = 'rgba(255,255,255,.07)'; b.g.fillRect(X(f), 0, 1, b.h); b.g.fillStyle = 'rgba(245,243,238,.6)'; b.g.fillText(l, X(f) + 4, b.h - 6); }
    spectrum.forEach((m, i) => { const h = m * (b.h - 30); b.g.fillStyle = '#8fb58a'; b.g.fillRect(i * bw, b.h - 20 - h, Math.max(1, bw - 1.5), h); });
  }
  function build() {
    const s = SOUNDS[sel], k = { ...PLAIN, ...(tuning.sounds[sel] ?? {}) }, at = rows.scrollTop;
    head.set(s.label, s.when + (s.hard ? ' · may need a recording' : ''));
    const K = (p: keyof Tweak, label: string, min: number, max: number, step: number, format: (v: number) => string, o: { log?: boolean; layer?: Layer; when?: string } = {}) => { const d = createTune({ label, min, max, step, value: k[p], plain: PLAIN[p], format, log: o.log, on: (v) => setSound(sel, p, v, PLAIN[p]) }); if (o.layer) d.dataset.layer = o.layer; if (o.when) d.dataset.when = o.when; return d; };
    const foot = el('<div class="resets"><button type="button" class="lreset">Reset sound</button></div>');
    foot.querySelector('button')!.addEventListener('click', () => { const id = sel; change('reset', () => { delete tuning.sounds[id]; }); build(); void again(false); });
    rows.replaceChildren(
      group('Level', K('level', 'Level', -24, 18, 0.5, FMT.dB), K('vary', 'Variation', 0, 4, 0.1, FMT.pct)),
      group('Pitch and tone', K('pitch', 'Pitch', -24, 24, 0.5, FMT.st), K('bright', 'Brightness', 300, 20000, 1, FMT.hz, { log: true }), K('lowCut', 'Low cut', 20, 2000, 1, FMT.hz, { log: true })),
      group('Shape', ...(s.loop ? [] : [K('attack', 'Attack', 0, 200, 1, FMT.ms), K('tail', 'Length', 0.1, 1, 0.02, FMT.pct)]), K('ring', 'Ring', 0.2, 3, 0.05, FMT.x, { when: 'rings' }), K('density', 'Amount', 0.1, 2, 0.05, FMT.x, { when: 'grains' })),
      group('What it’s made of', ...(Object.keys(LAYER) as Layer[]).map((l) => K(l, LAYER[l], -40, 12, 0.5, (v) => (v <= -40 ? 'Off' : FMT.dB(v)), { layer: l }))),
      group('Space', K('width', 'Width', 0, 2, 0.05, FMT.pct), K('room', 'Room', 0, 1, 0.05, FMT.pct)), foot);
    rows.scrollTop = at; resets(); judge.show();
  }
  const resets = () => { const b = rows.querySelector<HTMLButtonElement>('.resets button'); if (b) b.disabled = !tuning.sounds[sel]; };
  function pick(id: string, sound: boolean) {
    stop(); sel = id; take = 0; started = 0; rows.scrollTop = 0; items.querySelectorAll<HTMLElement>('.snd').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.id === id)));
    build(); desk.redock(); void again(sound);
  }
  onChange((why) => {
    if (why === 'notes') { const d = items.querySelector<HTMLElement>(`[data-id="${sel}"] .dot`), v = notes.verdicts[sel]?.v; if (d) d.style.setProperty('--sd', v ? DOT[v] : 'transparent'); return; }
    resets(); rows.classList.toggle('off', asWritten());
    if (side.hidden) return;
    buildList();
    if (!side.contains(document.activeElement)) build();
    soon();
  });
  buildList(); build();
  return {
    stage: [list, stage], side, draw, sync, toggle: () => void play(), stop: () => stop(),
    pills: () => [{ key: 'how-0', kind: 'acts', html: playButton(`Play ${SOUNDS[sel].label}`)
      + (SOUNDS[sel].takes > 1 ? `<span class="seg takes" role="group" aria-label="Take">${Array.from({ length: SOUNDS[sel].takes }, (_, i) => `<button data-act="take:${i}" aria-label="Take ${i + 1}">${i + 1}</button>`).join('')}</span>` : '')
      + '<span class="seg"><button data-act="auto" aria-pressed="true" title="Play it again whenever a setting moves">Play on change</button></span>' }],
    act(a) {
      if (a === 'play') void play();
      if (a === 'auto') { auto = !auto; sync(); }
      if (a.startsWith('take:')) { take = +a.slice(5); sync(); void again(true); }
    },
    show() { buildList(); build(); void again(false); },
    open(id) { filter = 'all'; buildList(); pick(id, false); items.querySelector(`[data-id="${id}"]`)?.scrollIntoView({ block: 'center' }); },
  };
}
function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len; for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) { const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2, x = re[q] * c - im[q] * s, y = re[q] * s + im[q] * c; re[q] = re[p] - x; im[q] = im[p] - y; re[p] += x; im[p] += y; } }
}

import { ICON } from './icons';
import { secs, type Reel } from '../render/film';

/** What the clip tray asks for: play one clip, take it off the reel, or move it to another place in the order. */
export interface TrayHandlers {
  /** A video's music is to be chosen (the button that asked). */
  sound(b: HTMLElement, keyed: boolean): void;
  /** A video is being shown (the island's own sound makes way for it), or no longer is. */
  showing(on: boolean): void;
  play(id: number): void; remove(id: number): void; move(id: number, to: number): void;
}

const REDUCE = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The print's room: around it, its paper mount, between it and its actions, and the actions' column beside it (px). */
const PRINT_MARGIN = 56, PRINT_MOUNT = 14, PRINT_GAP = 22, PRINT_SIDE = 188;

/**
 * The postcard camera's own parts of the interface: its round glass button beside More, the viewfinder's frame
 * (corner marks around the shot and a label above it; the island beyond the shot isn't drawn at all), the shutter's
 * flash, the print (the developed postcard, or a moment's video, with Copy and Download), and a moment's clip tray.
 */
export function createCaptureView(onOpen: () => void, trayH: TrayHandlers) {
  const btn = document.createElement('button');
  btn.className = 'corner cam glass'; btn.innerHTML = ICON.camera;
  btn.setAttribute('aria-label', 'Postcard camera · C'); btn.title = 'Postcard camera · C';
  btn.addEventListener('click', (e) => { if (e.detail) btn.blur(); onOpen(); });

  const vf = document.createElement('div');
  vf.className = 'vf'; vf.setAttribute('aria-hidden', 'true');
  vf.innerHTML = '<i class="c tl"></i><i class="c tr"></i><i class="c bl"></i><i class="c br"></i><div class="vl"></div>';
  const label = vf.querySelector<HTMLElement>('.vl')!;

  const flashEl = document.createElement('div');
  flashEl.className = 'flash';
  const focusEl = document.createElement('div');
  focusEl.className = 'focus-mark'; focusEl.setAttribute('aria-hidden', 'true');
  document.body.append(focusEl);

  const print = document.createElement('div');
  print.className = 'print'; print.setAttribute('role', 'dialog'); print.setAttribute('aria-label', 'Your postcard');
  // the clips so far, in a row above the dock: each a still of its first frame (click to play it, drag or ← →
  // to move it, × to take it off)
  const trayEl = document.createElement('div');
  trayEl.className = 'tray'; trayEl.setAttribute('role', 'group'); trayEl.setAttribute('aria-label', 'Clips');
  trayEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t]'); if (!b || dragged) return;
    const id = Number(b.dataset.id);
    if (b.dataset.t === 'play') trayH.play(id);
    if (b.dataset.t === 'remove') trayH.remove(id);
  });
  // dragging a clip: it follows the pointer, the others make way, and it drops into the gap
  let dragged = false, drag: { el: HTMLElement; id: number; x0: number; from: number; to: number; all: HTMLElement[]; mid: number[]; pitch: number } | null = null;
  trayEl.addEventListener('dragstart', (e) => e.preventDefault());
  trayEl.addEventListener('pointerdown', (e) => {
    dragged = false;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.clip'), all = [...trayEl.querySelectorAll<HTMLElement>('.clip')];
    if (!el || e.button !== 0 || all.length < 2 || (e.target as HTMLElement).closest('.cx')) return;
    const r = all.map((c) => c.getBoundingClientRect());
    drag = { el, id: Number(el.dataset.id), x0: e.clientX, from: all.indexOf(el), to: all.indexOf(el), all, mid: r.map((b) => b.left + b.width / 2), pitch: r[1].left - r[0].left };
  });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    if (!dragged) { if (Math.abs(dx) < 5) return; dragged = true; trayEl.classList.add('sorting'); drag.el.classList.add('held'); }
    const at = drag.mid[drag.from] + dx;
    drag.to = drag.mid.reduce((best, m, i) => (Math.abs(m - at) < Math.abs(drag!.mid[best] - at) ? i : best), drag.from);
    drag.all.forEach((c, i) => {
      const { from, to, pitch } = drag!;
      c.style.transform = i === from ? `translateX(${dx}px)` : `translateX(${i > from && i <= to ? -pitch : i < from && i >= to ? pitch : 0}px)`;
    });
  });
  const drop = (e: PointerEvent) => {
    const g = drag; if (!g) return;
    drag = null;
    trayEl.classList.remove('sorting'); g.el.classList.remove('held');
    if (!dragged) return;
    setTimeout(() => { dragged = false; }, 0); // (the click that ends a drag plays nothing)
    const at = e.type === 'pointerup' ? g.to : g.from, left = g.el.getBoundingClientRect().left;
    g.all.forEach((c) => { c.style.transition = 'none'; c.style.transform = ''; });
    if (at !== g.from) trayH.move(g.id, at);
    else { void trayEl.offsetWidth; g.all.forEach((c) => { c.style.transition = ''; }); }
    // it settles into its place from where it was let go
    const now = trayEl.querySelector<HTMLElement>(`.clip[data-id="${g.id}"]`);
    if (now && !REDUCE()) now.animate([{ transform: `translateX(${left - now.getBoundingClientRect().left}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
  };
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);
  trayEl.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0, el = (e.target as HTMLElement).closest<HTMLElement>('.clip');
    if (!d || !el) return;
    e.preventDefault(); e.stopPropagation();
    const id = Number(el.dataset.id), all = [...trayEl.querySelectorAll('.clip')], to = all.indexOf(el) + d;
    if (to < 0 || to >= all.length) return;
    trayH.move(id, to);
    trayEl.querySelector<HTMLElement>(`.clip[data-id="${id}"] .cl`)?.focus({ preventScroll: true });
  });
  document.body.append(vf, flashEl, trayEl, print, btn);

  let url = '', blob: Blob | null = null, name = '', copyTimer = 0, size: [number, number] = [1, 1];
  /**
   * The print has the screen to itself: the postcard as large as fits with room all round, its actions in a row
   * beneath it, or in a column beside it when that lets the picture be larger (a tall card on a wide screen).
   */
  const fit = () => {
    const img = print.querySelector<HTMLElement>('.pf img, .pf video');
    if (!img) return;
    const [W, H] = size, room = 2 * (PRINT_MARGIN + PRINT_MOUNT);
    const below = Math.min((innerWidth - room) / W, (innerHeight - room - PRINT_GAP - 44) / H, 1);
    const beside = Math.min((innerWidth - room - PRINT_GAP - PRINT_SIDE) / W, (innerHeight - room) / H, 1);
    const side = beside > below * 1.08, s = side ? beside : below;
    print.classList.toggle('side', side);
    img.style.width = `${Math.round(W * s)}px`; img.style.height = `${Math.round(H * s)}px`;
  };
  addEventListener('resize', fit);
  /** Play the video with its sound (a browser that won't yet plays it without). */
  const playFilm = (muted = false) => {
    const v = print.querySelector('video'); if (!v) return;
    v.muted = muted; trayH.showing(true);
    void v.play().catch(() => { v.muted = true; void v.play().catch(() => {}); });
  };
  const weigh = (b: Blob) => { const kb = b.size / 1024; return kb > 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`; };
  const closePrint = () => {
    if (!print.classList.contains('open')) return false;
    print.classList.remove('open'); document.body.classList.remove('printing');
    print.querySelector('video')?.pause(); trayH.showing(false);
    const old = url;
    setTimeout(() => { if (old) URL.revokeObjectURL(old); if (url === old) { print.replaceChildren(); url = ''; blob = null; } }, 300);
    return true;
  };
  print.addEventListener('click', async (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
    if (a === 'sound') trayH.sound((e.target as HTMLElement).closest<HTMLElement>('[data-a]')!, !e.detail);
    if (a === 'back') closePrint();
    if (a === 'download' && blob) {
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click();
    }
    if (a === 'copy' && blob) {
      const b = print.querySelector<HTMLElement>('[data-a="copy"]')!, txt = b.querySelector('span')!;
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        txt.textContent = 'Copied';
      } catch {
        txt.textContent = 'Couldn’t copy';
      }
      clearTimeout(copyTimer); copyTimer = window.setTimeout(() => { txt.textContent = 'Copy'; }, 1800);
    }
  });

  return {
    button: btn,
    /** The viewfinder is up (the rest of the interface makes way for it). */
    show(on: boolean) {
      document.body.classList.toggle('capturing', on);
      if (!on) closePrint();
    },
    /** Where the shot is on screen (client pixels) and what it's labelled. */
    frame(r: { x: number; y: number; w: number; h: number }, html: string) {
      Object.assign(vf.style, { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` });
      if (label.innerHTML !== html) label.innerHTML = html;
    },
    /** The shot was clicked to focus there: a ring that tightens and fades. */
    focusAt(x: number, y: number) {
      Object.assign(focusEl.style, { left: `${x}px`, top: `${y}px` });
      focusEl.classList.remove('go'); void focusEl.offsetWidth; focusEl.classList.add('go');
    },
    /** The shutter: a brief white flash over the shot. */
    flash() {
      if (REDUCE()) return;
      flashEl.classList.remove('go'); void flashEl.offsetWidth; flashEl.classList.add('go');
    },
    /** Show the developed postcard, or a moment's video (`video`, with what to say about it). */
    print(file: Blob, fileName: string, out: readonly [number, number], film?: { kind: string; label: string; sound: string }) {
      if (url) URL.revokeObjectURL(url);
      blob = file; name = fileName; url = URL.createObjectURL(file); size = [out[0], out[1]];
      const mb = weigh(file);
      print.innerHTML = `<div class="pcard"><div class="pf">${film
        ? `<video src="${url}" loop muted playsinline aria-label="Your video of the island"></video>`
        : `<img src="${url}" alt="Your postcard of the island">`}</div>`
        + `<div class="pa"><span class="pn"><b>${film ? film.kind : 'Postcard'}</b><span>${out[0]} × ${out[1]} · ${film ? `${film.label} · ` : ''}<i class="mb">${mb}</i></span></span>`
        + `<button class="pb ghost" data-a="back" title="Back to the viewfinder · Esc">${ICON.close}<span>${film ? 'Back' : 'Retake'}</span></button>`
        + (film ? `<button class="pb snd" data-a="sound" data-act="film-sound" aria-haspopup="menu" aria-expanded="false" aria-label="Music, now ${film.sound}" title="The video’s music">${ICON.note}<span>${film.sound}</span>${ICON.chevron}</button>` : '')
        + (film ? '' : `<button class="pb" data-a="copy">${ICON.copy}<span>Copy</span></button>`)
        + `<button class="pb go" data-a="download">${ICON.download}<span>Download</span></button></div></div>`;
      fit();
      print.classList.add('open'); document.body.classList.add('printing');
      if (film) playFilm();
      print.querySelector<HTMLElement>('[data-a="download"]')!.focus({ preventScroll: true });
    },
    /** The video's sound is being made anew, or is done: `file` with that sound takes its place, where it had got to. */
    sounded(file: Blob | null, sound: string) {
      const b = print.querySelector<HTMLButtonElement>('[data-a="sound"]'), v = print.querySelector('video');
      if (!b || !v || !print.classList.contains('open')) return;
      b.disabled = !file; b.classList.toggle('busy', !file);
      b.setAttribute('aria-label', `Music, now ${sound}`); b.querySelector('span')!.textContent = sound;
      if (!file) return;
      const at = v.currentTime, old = url;
      blob = file; url = URL.createObjectURL(file);
      v.addEventListener('loadedmetadata', () => { v.currentTime = at % Math.max(0.1, v.duration); }, { once: true });
      v.src = url; URL.revokeObjectURL(old); playFilm();
      print.querySelector('.mb')!.textContent = weigh(file);
    },
    /** Hear the video, or don't (while it's being looked at). */
    toggleHeard() { const v = print.querySelector('video'); if (!v || !print.classList.contains('open')) return false; playFilm(!v.muted); return true; },
    closePrint,
    get printing() { return print.classList.contains('open'); },
    /** Filming: how far along (0 … 1), shown as a ring round the shutter, and the time so far, where it's counted. */
    progress(p: number, seconds: number) {
      document.querySelector<HTMLElement>('.shoot.busy')?.style.setProperty('--p', String(p));
      const t = document.querySelector<HTMLElement>('.rec-t'), s = Math.floor(seconds), text = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (t && t.textContent !== text) t.textContent = text;
    },
    /** The clips above the dock are this reel's (null, or none: nothing there). */
    tray(reel: Reel | null) {
      const on = !!reel?.clips.length;
      trayEl.classList.toggle('open', on);
      if (!on) return; // (they stay as it fades)
      const [W, H] = reel!.format.out, h = 56, w = Math.round(h * W / H);
      trayEl.innerHTML = reel!.clips.map((c, i) => `<div class="clip" data-id="${c.id}" style="width:${w}px;height:${h}px">`
        + `<button class="cl" data-t="play" data-id="${c.id}" aria-label="Clip ${i + 1}: play, or ← → to move" title="Click to play · drag to move"><img src="${c.poster}" alt=""><span>${secs(c.frames)}</span></button>`
        + `<button class="cx" data-t="remove" data-id="${c.id}" aria-label="Remove clip ${i + 1}" title="Remove clip ${i + 1}">${ICON.close}</button></div>`).join('');
    },
  };
}

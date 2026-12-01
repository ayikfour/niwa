import { ICON } from './icons';
import { FPS, type Reel } from '../render/film';

/** What the clip tray asks for: play one clip, take it off the reel, or make the whole reel into one video. */
export interface TrayHandlers { play(id: number): void; remove(id: number): void; compile(): void }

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
  // the moment bar, a glass strip above the dock: on the left what kind of moment (and, for Then & now, when "then"
  // is), on the right the clips so far, each a still of its first frame (click to play it, × to take it off), then
  // the reel's length and Make video
  const trayEl = document.createElement('div');
  trayEl.className = 'tray glass'; trayEl.setAttribute('role', 'group'); trayEl.setAttribute('aria-label', 'Moment');
  const kindEl = document.createElement('div'); kindEl.className = 'mk';
  const clipsEl = document.createElement('div'); clipsEl.className = 'clips';
  trayEl.append(kindEl, clipsEl);
  clipsEl.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-t]'); if (!b) return;
    const id = Number(b.dataset.id);
    if (b.dataset.t === 'play') trayH.play(id);
    if (b.dataset.t === 'remove') trayH.remove(id);
    if (b.dataset.t === 'compile') trayH.compile();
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
  const closePrint = () => {
    if (!print.classList.contains('open')) return false;
    print.classList.remove('open'); document.body.classList.remove('printing');
    const old = url;
    setTimeout(() => { if (old) URL.revokeObjectURL(old); if (url === old) { print.replaceChildren(); url = ''; blob = null; } }, 300);
    return true;
  };
  print.addEventListener('click', async (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-a]')?.dataset.a;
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
    print(file: Blob, fileName: string, out: readonly [number, number], film?: { video: true; label: string }) {
      if (url) URL.revokeObjectURL(url);
      blob = file; name = fileName; url = URL.createObjectURL(file); size = [out[0], out[1]];
      const kb = file.size / 1024, mb = kb > 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
      print.innerHTML = `<div class="pcard"><div class="pf">${film
        ? `<video src="${url}" autoplay loop muted playsinline aria-label="Your moment of the island"></video>`
        : `<img src="${url}" alt="Your postcard of the island">`}</div>`
        + `<div class="pa"><span class="pn"><b>${film ? 'Moment' : 'Postcard'}</b><span>${out[0]} × ${out[1]} · ${film ? `${film.label} · ` : ''}${mb}</span></span>`
        + `<button class="pb ghost" data-a="back" title="Back to the viewfinder · Esc">${ICON.close}<span>${film ? 'Back' : 'Retake'}</span></button>`
        + (film ? '' : `<button class="pb" data-a="copy">${ICON.copy}<span>Copy</span></button>`)
        + `<button class="pb go" data-a="download">${ICON.download}<span>Download</span></button></div></div>`;
      fit();
      print.classList.add('open'); document.body.classList.add('printing');
      print.querySelector<HTMLElement>('[data-a="download"]')!.focus({ preventScroll: true });
    },
    closePrint,
    get printing() { return print.classList.contains('open'); },
    /** Filming: how far along (0 … 1), shown as a ring round the shutter; null when done. */
    progress(p: number | null) {
      const b = document.querySelector<HTMLElement>('.shoot.busy');
      if (b) b.style.setProperty('--p', String(p ?? 0));
    },
    /** The moment bar shows (in Moment mode). */
    bar(on: boolean) { trayEl.classList.toggle('open', on); },
    /** Where the moment's kind and "then" go (the shell fills it). */
    kindEl,
    /** The bar's clips are this reel's (none: an empty strip). */
    tray(reel: Reel | null) {
      const on = !!reel?.clips.length;
      clipsEl.classList.toggle('on', on);
      if (!on) { clipsEl.replaceChildren(); return; }
      const [W, H] = reel!.format.out, h = 52, w = Math.round(h * W / H), secs = reel!.seconds;
      clipsEl.innerHTML = `<span class="vr"></span>` + reel!.clips.map((c, i) => `<div class="clip" style="width:${w}px;height:${h}px">`
        + `<button class="cl" data-t="play" data-id="${c.id}" aria-label="Play clip ${i + 1}" title="Play clip ${i + 1}"><img src="${c.poster}" alt=""><span>${Math.round(c.frames / FPS)} s</span></button>`
        + `<button class="cx" data-t="remove" data-id="${c.id}" aria-label="Remove clip ${i + 1}" title="Remove clip ${i + 1}">${ICON.close}</button></div>`).join('')
        + `<span class="vr"></span><button class="pb go" data-t="compile">${ICON.film}<span>Make video · ${Math.round(secs)} s</span></button>`;
    },
  };
}

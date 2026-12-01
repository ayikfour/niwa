import { ICON } from './icons';

const REDUCE = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The print's room: around it, its paper mount, between it and its actions, and the actions' column beside it (px). */
const PRINT_MARGIN = 56, PRINT_MOUNT = 14, PRINT_GAP = 22, PRINT_SIDE = 188;

/**
 * The postcard camera's own parts of the interface: its round glass button beside More, the viewfinder's frame
 * (corner marks around the shot and a label above it; the island beyond the shot isn't drawn at all), the shutter's
 * flash, and the print: the developed postcard on a card, with Copy and Download.
 */
export function createCaptureView(onOpen: () => void) {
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
  document.body.append(vf, flashEl, print, btn);

  let url = '', blob: Blob | null = null, name = '', copyTimer = 0, size: [number, number] = [1, 1];
  /**
   * The print has the screen to itself: the postcard as large as fits with room all round, its actions in a row
   * beneath it, or in a column beside it when that lets the picture be larger (a tall card on a wide screen).
   */
  const fit = () => {
    const img = print.querySelector<HTMLImageElement>('img');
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
    /** Show the developed postcard. */
    print(png: Blob, fileName: string, out: readonly [number, number]) {
      if (url) URL.revokeObjectURL(url);
      blob = png; name = fileName; url = URL.createObjectURL(png); size = [out[0], out[1]];
      const kb = png.size / 1024, mb = kb > 1000 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.round(kb)} KB`;
      print.innerHTML = `<div class="pcard"><div class="pf"><img src="${url}" alt="Your postcard of the island"></div>`
        + `<div class="pa"><span class="pn"><b>Postcard</b><span>${out[0]} × ${out[1]} · ${mb}</span></span>`
        + `<button class="pb ghost" data-a="back" title="Back to the viewfinder · Esc">${ICON.close}<span>Retake</span></button>`
        + `<button class="pb" data-a="copy">${ICON.copy}<span>Copy</span></button>`
        + `<button class="pb go" data-a="download">${ICON.download}<span>Download</span></button></div></div>`;
      fit();
      print.classList.add('open'); document.body.classList.add('printing');
      print.querySelector<HTMLElement>('[data-a="download"]')!.focus({ preventScroll: true });
    },
    closePrint,
    get printing() { return print.classList.contains('open'); },
  };
}

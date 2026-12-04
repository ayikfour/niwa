import * as THREE from 'three';
import { Thumbs, THUMB, type ThumbId } from './thumbs';
import type { Look } from './post';
import type { Season } from '../world/seasons';
import { PPU } from './shared';

/** A drawn thumbnail: to show, and its pixels as drawn (kept: read back from a canvas, part-clear ones come out changed). */
type Paint = { type: 'paint'; generation: number; id: ThumbId; bitmap: ImageBitmap; px: Uint8ClampedArray };
type Failure = { type: 'error'; message: string };

/** How long the worker stays once every thumbnail asked for is drawn (ms). It holds its own three.js, WebGL context and
 * item models, a hundred megabytes or so, and the drawn thumbnails keep on their canvases without it. */
const STAY = 4000;

/**
 * Drawn thumbnails are kept between visits (IndexedDB), so the menu fills at once and the worker is seldom needed:
 * by the game's build (the worker's file name carries a hash of its code), then by the look, the season and the tilt.
 * Not in development, where the code changes under the same name.
 */
const KEEP = import.meta.env.PROD && typeof indexedDB !== 'undefined';
const BUILD = new URL('./thumbWorker.ts', import.meta.url).pathname;
const STORE = 'px';
let opened: Promise<IDBDatabase | null> | null = null;
function store() {
  return opened ??= new Promise<IDBDatabase | null>((done) => {
    try {
      const req = indexedDB.open('niwa-thumbs', 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onerror = () => done(null);
      req.onsuccess = () => {
        const db = req.result;
        done(db);
        // what an older build drew is let go
        const cursor = db.transaction(STORE, 'readwrite').objectStore(STORE).openKeyCursor();
        cursor.onsuccess = () => { const c = cursor.result; if (!c) return; if (!String(c.key).startsWith(BUILD + '|')) (c.source as IDBObjectStore).delete(c.key); c.continue(); };
      };
    } catch { done(null); }
  });
}
/** The thumbnails kept under these keys (missing ones left out). */
async function recall(keys: string[]) {
  const db = await store(), out = new Map<string, Uint8ClampedArray>();
  if (!db) return out;
  return new Promise<Map<string, Uint8ClampedArray>>((done) => {
    try {
      const tx = db.transaction(STORE, 'readonly'), os = tx.objectStore(STORE);
      for (const k of keys) { const r = os.get(k); r.onsuccess = () => { if (r.result instanceof Uint8ClampedArray) out.set(k, r.result); }; }
      tx.oncomplete = tx.onerror = tx.onabort = () => done(out);
    } catch { done(out); }
  });
}
function keep(key: string, px: Uint8ClampedArray) {
  void store().then((db) => { try { db?.transaction(STORE, 'readwrite').objectStore(STORE).put(px, key); } catch { /* full or closed: drawn again next time */ } });
}
/** A short name for what a thumbnail depends on besides its item. */
function lookKey(look: Look, season: Season, elev: number) {
  const s = JSON.stringify([look, season, elev]);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  return `${(h1 >>> 0).toString(36)}${(h2 >>> 0).toString(36)}`;
}

/** Keep thumbnail model generation and WebGL rendering off the scene's main thread when supported. */
export class ThumbClient {
  private worker: Worker | null = null;
  private fallback: Thumbs | null = null;
  private generation = 0;
  private canvases = new Map<ThumbId, HTMLCanvasElement>();
  private request: { look: Look; season: Season; elev: number } | null = null;
  /** The thumbnails asked for and not drawn yet; once none are left the worker is let go (after `STAY`). */
  private waiting = new Set<ThumbId>();
  private retire = 0;

  constructor(private renderer: THREE.WebGLRenderer) {
    if (PPU !== 32 || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') this.useFallback();
  }

  /** The worker, started again if it was let go. */
  private hire() {
    if (this.worker || this.fallback) return;
    try {
      this.worker = new Worker(new URL('./thumbWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (event: MessageEvent<Paint | Failure>) => {
        const result = event.data;
        if (result.type === 'error') { this.useFallback(); return; }
        const canvas = result.generation === this.generation ? this.canvases.get(result.id) : null;
        if (canvas) {
          const ctx = canvas.getContext('2d')!;
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(result.bitmap, 0, 0);
          canvas.dataset.ready = '1';
          if (KEEP) keep(`${this.prefix}|${result.id}`, result.px);
        }
        result.bitmap.close();
        if (result.generation === this.generation && this.waiting.delete(result.id) && !this.waiting.size) this.idle();
      };
      this.worker.onerror = () => this.useFallback();
    } catch { this.useFallback(); }
  }

  /** Nothing's waiting to be drawn: let the worker go if nothing is asked for in a while. */
  private idle() {
    clearTimeout(this.retire);
    this.retire = window.setTimeout(() => { if (!this.waiting.size) { this.worker?.terminate(); this.worker = null; } }, STAY);
  }

  /** The keys the thumbnails asked for now are kept under (see KEEP), less their item. */
  private prefix = '';

  render(look: Look, season: Season, elev: number, out: Map<ThumbId, HTMLCanvasElement>) {
    const generation = ++this.generation;
    this.canvases = out;
    this.request = { look: { ...look }, season, elev };
    this.prefix = `${BUILD}|${lookKey(look, season, elev)}`;
    if (!KEEP) { this.draw(out); return; }
    // what was drawn before shows at once; only the rest is drawn
    const prefix = this.prefix;
    void recall([...out.keys()].map((id) => `${prefix}|${id}`)).then((kept) => {
      if (generation !== this.generation) return;
      const rest = new Map<ThumbId, HTMLCanvasElement>();
      for (const [id, canvas] of out) {
        const px = kept.get(`${prefix}|${id}`);
        if (!px || px.length !== THUMB * THUMB * 4) { rest.set(id, canvas); continue; }
        canvas.getContext('2d')!.putImageData(new ImageData(px, THUMB, THUMB), 0, 0);
        canvas.dataset.ready = '1';
      }
      if (rest.size) this.draw(rest);
    });
  }

  /** Have these drawn (by the worker, else on this thread). */
  private draw(out: Map<ThumbId, HTMLCanvasElement>) {
    const { look, season, elev } = this.request!;
    this.hire();
    if (this.worker) {
      clearTimeout(this.retire);
      this.waiting = new Set(out.keys());
      this.worker.postMessage({ type: 'render', generation: this.generation, look, season, elev, ids: [...out.keys()] });
    } else this.fallback?.render(look, season, elev, out);
  }

  cancel() {
    this.generation++;
    this.canvases.clear();
    this.waiting.clear();
    if (this.worker) { this.worker.postMessage({ type: 'cancel', generation: this.generation }); this.idle(); }
    else this.fallback?.cancel();
  }

  tick() { this.fallback?.tick(); }

  private useFallback() {
    clearTimeout(this.retire); this.waiting.clear();
    this.worker?.terminate(); this.worker = null;
    this.fallback ??= new Thumbs(this.renderer);
    if (this.request && this.canvases.size) this.fallback.render(this.request.look, this.request.season, this.request.elev, this.canvases);
  }
}

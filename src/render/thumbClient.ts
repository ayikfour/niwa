import * as THREE from 'three';
import { Thumbs, type ThumbId } from './thumbs';
import type { Look } from './post';
import type { Season } from '../world/seasons';
import { PPU } from './shared';

type Paint = { type: 'paint'; generation: number; id: ThumbId; bitmap: ImageBitmap };
type Failure = { type: 'error'; message: string };

/** Keep thumbnail model generation and WebGL rendering off the scene's main thread when supported. */
export class ThumbClient {
  private worker: Worker | null = null;
  private fallback: Thumbs | null = null;
  private generation = 0;
  private canvases = new Map<ThumbId, HTMLCanvasElement>();
  private request: { look: Look; season: Season; elev: number } | null = null;

  constructor(private renderer: THREE.WebGLRenderer) {
    if (PPU !== 32 || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') { this.useFallback(); return; }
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
        }
        result.bitmap.close();
      };
      this.worker.onerror = () => this.useFallback();
    } catch { this.useFallback(); }
  }

  render(look: Look, season: Season, elev: number, out: Map<ThumbId, HTMLCanvasElement>) {
    this.generation++;
    this.canvases = out;
    this.request = { look: { ...look }, season, elev };
    if (this.worker) this.worker.postMessage({ type: 'render', generation: this.generation, ...this.request, ids: [...out.keys()] });
    else this.fallback?.render(look, season, elev, out);
  }

  cancel() {
    this.generation++;
    this.canvases.clear();
    if (this.worker) this.worker.postMessage({ type: 'cancel', generation: this.generation });
    else this.fallback?.cancel();
  }

  tick() { this.fallback?.tick(); }

  private useFallback() {
    this.worker?.terminate(); this.worker = null;
    this.fallback ??= new Thumbs(this.renderer);
    if (this.request && this.canvases.size) this.fallback.render(this.request.look, this.request.season, this.request.elev, this.canvases);
  }
}

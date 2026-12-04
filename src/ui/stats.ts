import type * as THREE from 'three';

/** GPU time per frame via EXT_disjoint_timer_query_webgl2 (Chrome desktop); null where unsupported. */
class GpuTimer {
  private ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private pending: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  last: number | null = null;

  constructor(private gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  }
  get supported() { return !!this.ext; }
  begin() {
    if (!this.ext || this.active || this.pending.length > 4) return;
    this.active = this.gl.createQuery();
    if (this.active) this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
  }
  end() {
    if (!this.ext) return;
    if (this.active) {
      this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
      this.pending.push(this.active); this.active = null;
    }
    // collect finished queries (results arrive a frame or two later). This runs even on frames that skipped
    // a query because too many were waiting: collecting only after a query of our own froze the readout for good.
    const gl = this.gl, disjoint = gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift()!;
      if (!disjoint) this.last = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(q);
    }
  }
}

export interface SceneCounts { objects: number; grass: number; water: number; artW: number; artH: number }

/**
 * Per-frame performance numbers, summarised twice a second for the HUD:
 * frame time (avg / worst), CPU time split into update and render submission, GPU time where the
 * browser exposes it, JS heap (Chrome only), renderer workload and scene counts.
 * A true CPU % isn't available to web pages, so CPU ms per frame stands in for it.
 */
export class Stats {
  readonly gpu: GpuTimer;
  private acc = { n: 0, frame: 0, worst: 0, update: 0, thumb: 0, scene: 0, post: 0, gpu: 0, gpuN: 0 };
  private t0 = performance.now();
  private recent: { time: number; frame: number }[] = [];

  constructor(private renderer: THREE.WebGLRenderer) {
    renderer.info.autoReset = false; // count every pass of a frame: shadows, scene, post
    this.gpu = new GpuTimer(renderer.getContext() as WebGL2RenderingContext);
  }

  /** Call at the start of the render passes. */
  beginRender() { this.renderer.info.reset(); this.gpu.begin(); }
  endRender() { this.gpu.end(); }

  /** Record one frame; returns summary lines every 500 ms, otherwise null. */
  frame(now: number, frameMs: number, updateMs: number, thumbMs: number, sceneMs: number, postMs: number, counts: SceneCounts, music: string, nature: string): { fps: number; lines: string[] } | null {
    const a = this.acc;
    a.n++; a.frame += frameMs; a.worst = Math.max(a.worst, frameMs);
    a.update += updateMs; a.thumb += thumbMs; a.scene += sceneMs; a.post += postMs;
    this.recent.push({ time: now, frame: frameMs });
    while (this.recent.length && this.recent[0].time < now - 5000) this.recent.shift();
    if (this.gpu.last !== null) { a.gpu += this.gpu.last; a.gpuN++; }
    if (now - this.t0 < 500) return null;
    const fps = Math.round(a.n * 1000 / (now - this.t0)), f = (v: number) => v.toFixed(1);
    const info = this.renderer.info, mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const k = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${v}`);
    const dpr = this.renderer.getPixelRatio();
    const sorted = this.recent.map(s => s.frame).sort((x, y) => x - y);
    const pct = (p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)] ?? 0;
    const lines = [
      `frame ${f(a.frame / a.n)} ms avg · ${f(pct(0.95))} p95 · ${f(pct(0.99))} p99 · ${f(sorted.at(-1) ?? 0)} peak 5s`,
      `cpu ${f(a.update / a.n)} update · ${f(a.thumb / a.n)} thumbs · ${f(a.scene / a.n)} scene · ${f(a.post / a.n)} post`,
      `gpu ${a.gpuN ? f(a.gpu / a.gpuN) + ' ms' : this.gpu.supported ? '…' : 'n/a'} main context`,
      `heap ${mem ? `${Math.round(mem.usedJSHeapSize / 1048576)} / ${Math.round(mem.jsHeapSizeLimit / 1048576)} MB` : 'n/a (Chrome only)'}`,
      `draw calls ${info.render.calls} · triangles ${k(info.render.triangles)}`,
      `geometries ${info.memory.geometries} · textures ${info.memory.textures} · shaders ${info.programs?.length ?? 0}`,
      `objects ${counts.objects} · grass ${k(counts.grass)} · water ${counts.water} tiles`,
      `art ${counts.artW}×${counts.artH} px → screen ${innerWidth}×${innerHeight} @${dpr}x`,
      `music ${music}`,
      `nature ${nature}`,
    ];
    this.acc = { n: 0, frame: 0, worst: 0, update: 0, thumb: 0, scene: 0, post: 0, gpu: 0, gpuN: 0 };
    this.t0 = now;
    return { fps, lines };
  }
}

import { createPrinter, type Format, type Shot } from './postcard';

/**
 * Moments: short videos of the island, recorded as clips onto a reel and compiled into one MP4.
 *
 * Clips are rendered offline (the game is stepped frame by frame at exactly FPS, so nothing is dropped), each frame
 * printed like a postcard (scaled up pixel for pixel, the seal in its corner) and encoded straight away. Every clip
 * on a reel goes through the same encoder session, each starting on a keyframe, so compiling is only joining their
 * encoded frames end to end into one file: no re-encoding, near instant, in any order.
 */
export const FPS = 60;
/** Clip lengths to choose from (seconds). */
export const LENGTHS = [3, 5, 10] as const;
/** H.264 High at level 4.2: 1080p at 60 frames a second, either way up. */
const CODEC = 'avc1.64002a';
/** Bits a second: high, so the pixels come through the platforms' own recompression. */
const BITRATE = 20_000_000;

interface Packet { data: Uint8Array; key: boolean; /** Seconds from the clip's start. */ t: number }
export interface Clip {
  id: number;
  frames: number;
  packets: Packet[];
  /** A small picture of its first frame (a data URL). */
  poster: string;
}

/** Renders one frame of the shot and returns its art pixels (rows bottom-up, RGBA); see main's `renderFrames`. */
export type Step = () => Uint8Array;

export class Reel {
  readonly clips: Clip[] = [];
  private encoder: VideoEncoder | null = null;
  private config: VideoDecoderConfig | null = null;
  private out: Packet[] = [];
  private clock = 0; // the encoder's own running time (µs), across clips
  private start = 0;
  private nextId = 1;
  private printer: Awaited<ReturnType<typeof createPrinter>> | null = null;

  constructor(readonly format: Format, readonly shot: Shot) {}

  get seconds() { return this.clips.reduce((s, c) => s + c.frames, 0) / FPS; }

  private async open() {
    if (this.encoder) return this.encoder;
    this.printer = await createPrinter(this.format, this.shot);
    const [width, height] = this.format.out;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
        this.out.push({ data, key: chunk.type === 'key', t: (chunk.timestamp - this.start) / 1e6 });
        if (meta?.decoderConfig) this.config = meta.decoderConfig;
      },
      error: (e) => { console.error('Moment encoder:', e); },
    });
    enc.configure({ codec: CODEC, width, height, bitrate: BITRATE, framerate: FPS, latencyMode: 'quality', avc: { format: 'avc' } });
    this.encoder = enc;
    return enc;
  }

  /**
   * Record a clip of `frames` frames, each rendered by `step`. `progress` hears 0 … 1; `cancelled` is asked every
   * frame (a cancelled clip is dropped). Resolves with the clip, or null when cancelled.
   */
  async record(frames: number, step: Step, progress: (p: number) => void, cancelled: () => boolean): Promise<Clip | null> {
    const enc = await this.open(), printer = this.printer!;
    this.out = []; this.start = this.clock;
    let poster = '';
    for (let i = 0; i < frames; i++) {
      if (cancelled()) break;
      const canvas = printer.print(step());
      if (i === 0) poster = thumb(canvas);
      const frame = new VideoFrame(canvas, { timestamp: this.clock, duration: 1e6 / FPS });
      enc.encode(frame, { keyFrame: i === 0 }); // every clip opens on a keyframe, so clips can be joined in any order
      frame.close();
      this.clock += 1e6 / FPS;
      // let the encoder keep up, and the page show the progress
      while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
      if (i % 6 === 5) { progress((i + 1) / frames); await new Promise((r) => setTimeout(r, 0)); }
    }
    await enc.flush();
    if (cancelled()) { this.out = []; return null; }
    progress(1);
    const clip: Clip = { id: this.nextId++, frames, packets: this.out, poster };
    this.out = [];
    this.clips.push(clip);
    return clip;
  }

  remove(id: number) { const i = this.clips.findIndex((c) => c.id === id); if (i >= 0) this.clips.splice(i, 1); }

  /** The clips (all of them, or those given) joined into one MP4. */
  async compile(clips: Clip[] = this.clips): Promise<Blob> {
    if (!clips.length || !this.config) throw new Error('Nothing recorded yet');
    const { Output, Mp4OutputFormat, BufferTarget, EncodedVideoPacketSource, EncodedPacket } = await import('mediabunny');
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const source = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(source, { frameRate: FPS });
    await output.start();
    let at = 0, first = true;
    for (const c of clips) {
      for (const p of c.packets) {
        await source.add(new EncodedPacket(p.data, p.key ? 'key' : 'delta', at + p.t, 1 / FPS), first ? { decoderConfig: this.config } : undefined);
        first = false;
      }
      at += c.frames / FPS;
    }
    await output.finalize();
    return new Blob([target.buffer!], { type: 'video/mp4' });
  }

  close() { if (this.encoder && this.encoder.state !== 'closed') this.encoder.close(); this.encoder = null; }
}

/** A small poster for the clip tray (the frame's first look, 160 pixels on its long side). */
function thumb(src: HTMLCanvasElement) {
  const k = 160 / Math.max(src.width, src.height), c = document.createElement('canvas');
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

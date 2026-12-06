import type { Score } from '../sound/score';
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
/** Clip lengths to choose from (seconds), and the most a free one runs to. */
export const LENGTHS = [3, 5, 10] as const;
export const FREE_MAX = 60;
/** H.264 High at level 4.2: 1080p at 60 frames a second, either way up; level 5.2 for 4K. */
const CODEC = 'avc1.64002a', CODEC_4K = 'avc1.640034';
/** Bits a second: high, so the pixels come through the platforms' own recompression (more for 4K's four times the pixels). */
const BITRATE = 20_000_000, BITRATE_4K = 50_000_000;
/** The encoder settings for a video of this size. */
const videoConfig = (width: number, height: number): VideoEncoderConfig => {
  const big = width * height > 1920 * 1088;
  return { codec: big ? CODEC_4K : CODEC, width, height, bitrate: big ? BITRATE_4K : BITRATE, framerate: FPS, latencyMode: 'quality', avc: { format: 'avc' } };
};
/** This browser can make a video this big. */
export async function canFilm(format: Format) {
  if (typeof VideoEncoder === 'undefined') return false;
  try { return (await VideoEncoder.isConfigSupported(videoConfig(...format.out))).supported === true; } catch { return false; }
}
/** …and for its sound. */
const AUDIO = 192_000;

interface Packet { data: Uint8Array; key: boolean; /** Seconds from the clip's start. */ t: number }
export interface Clip {
  id: number;
  frames: number;
  packets: Packet[];
  /** It grows the island from how it was. */
  lapse: boolean;
  /** What's heard in it (null: nothing was). */
  score: Score | null;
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
  /** A printer for each zoom the clips were taken at (each clip may be closer or further), all pressing one seal. */
  private printers = new Map<number, Promise<Awaited<ReturnType<typeof createPrinter>>>>();
  private readonly seal = Math.floor(Math.random() * 1e9);

  constructor(readonly format: Format) {}
  private printerFor(shot: Shot) {
    let p = this.printers.get(shot.print);
    if (!p) this.printers.set(shot.print, p = createPrinter(this.format, shot, this.seal));
    return p;
  }

  get seconds() { return this.clips.reduce((s, c) => s + c.frames, 0) / FPS; }

  private async open() {
    if (this.encoder) return this.encoder;
    const [width, height] = this.format.out;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
        this.out.push({ data, key: chunk.type === 'key', t: (chunk.timestamp - this.start) / 1e6 });
        if (meta?.decoderConfig) this.config = meta.decoderConfig;
      },
      error: (e) => { console.error('Moment encoder:', e); },
    });
    enc.configure(videoConfig(width, height));
    this.encoder = enc;
    return enc;
  }

  /**
   * Record a clip of `frames` frames of `shot`, each rendered by `step`. `progress` hears how many are done; `cancelled` is
   * asked every frame (a cancelled clip is dropped). A `free` clip runs no faster than life, until `free` says it's
   * over (or `frames` are done). Resolves with the clip, or null when cancelled.
   */
  async record(shot: Shot, frames: number, step: Step, progress: (done: number) => void, cancelled: () => boolean, o: { lapse?: boolean; free?: () => boolean } = {}): Promise<Clip | null> {
    const enc = await this.open(), printer = await this.printerFor(shot);
    this.out = []; this.start = this.clock;
    const began = performance.now();
    let poster = '', done = 0;
    for (let i = 0; i < frames; i++) {
      if (cancelled() || (done && o.free?.())) break;
      const canvas = printer.print(step());
      if (i === 0) poster = thumb(canvas);
      const frame = new VideoFrame(canvas, { timestamp: this.clock, duration: 1e6 / FPS });
      enc.encode(frame, { keyFrame: i === 0 }); // every clip opens on a keyframe, so clips can be joined in any order
      frame.close();
      this.clock += 1e6 / FPS; done++;
      // let the encoder keep up, and the page show the progress
      while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
      const wait = o.free ? began + done * 1000 / FPS - performance.now() : 0;
      if (wait > 4 || i % 6 === 5) { progress(done); await new Promise((r) => setTimeout(r, Math.max(0, wait))); }
    }
    await enc.flush();
    if (cancelled()) { this.out = []; return null; }
    progress(done);
    const clip: Clip = { id: this.nextId++, frames: done, lapse: !!o.lapse, packets: this.out, score: null, poster };
    this.out = [];
    this.clips.push(clip);
    return clip;
  }

  /** Put a clip at another place in the order. */
  move(id: number, to: number) {
    const i = this.clips.findIndex((c) => c.id === id);
    if (i >= 0) this.clips.splice(Math.max(0, Math.min(this.clips.length - 1, to)), 0, ...this.clips.splice(i, 1));
  }
  remove(id: number) { const i = this.clips.findIndex((c) => c.id === id); if (i >= 0) this.clips.splice(i, 1); }

  /** The clips (all of them, or those given) joined into one MP4, with this sound. */
  async compile(clips: Clip[] = this.clips, sound: AudioBuffer | null = null): Promise<Blob> {
    if (!clips.length || !this.config) throw new Error('Nothing recorded yet');
    const { Output, Mp4OutputFormat, BufferTarget, EncodedVideoPacketSource, EncodedPacket, AudioBufferSource, canEncodeAudio } = await import('mediabunny');
    const target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
    const source = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(source, { frameRate: FPS });
    // (AAC plays everywhere; Opus only where there's none to make it with)
    const at44 = { numberOfChannels: 2, sampleRate: sound?.sampleRate ?? 44100, bitrate: AUDIO }, codec = !sound ? null : await canEncodeAudio('aac', at44) ? 'aac' as const : await canEncodeAudio('opus', { ...at44, sampleRate: 48000 }) ? 'opus' as const : null;
    const audio = codec && new AudioBufferSource({ codec, bitrate: AUDIO });
    if (audio) output.addAudioTrack(audio);
    await output.start();
    const heard = audio && audio.add(sound!).then(() => audio.close());
    let at = 0, first = true;
    for (const c of clips) {
      for (const p of c.packets) {
        await source.add(new EncodedPacket(p.data, p.key ? 'key' : 'delta', at + p.t, 1 / FPS), first ? { decoderConfig: this.config } : undefined);
        first = false;
      }
      at += c.frames / FPS;
    }
    source.close(); await heard;
    await output.finalize();
    return new Blob([target.buffer!], { type: 'video/mp4' });
  }

  close() { if (this.encoder && this.encoder.state !== 'closed') this.encoder.close(); this.encoder = null; }
}

/** A length in seconds, as it's written: 5, 4.3, 12. */
export const secs = (frames: number) => { const s = frames / FPS; return `${s < 9.95 ? +s.toFixed(1) : Math.round(s)} s`; };

/** A small poster for the clip tray (the frame's first look, 160 pixels on its long side). */
function thumb(src: HTMLCanvasElement) {
  const k = 160 / Math.max(src.width, src.height), c = document.createElement('canvas');
  c.width = Math.round(src.width * k); c.height = Math.round(src.height * k);
  const g = c.getContext('2d')!;
  g.imageSmoothingEnabled = true; g.drawImage(src, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

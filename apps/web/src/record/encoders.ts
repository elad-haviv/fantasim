/**
 * Where finished frames go: a video file or a GIF. Every encoder takes whole frames one at a time, each with its place
 * in the clip, so the file's timing comes from the frame count and never from how long a frame took to draw.
 */
import type { RecordFormat } from './names';
import type { FromGif, ToGif } from './gif.worker';

export interface FrameSink {
  /** Take frame `index` from the canvas. Resolves when the encoder is ready for the next one. */
  add(canvas: HTMLCanvasElement, index: number): Promise<void>;
  /** Close the file. */
  finish(): Promise<Blob>;
  /** Stop and throw everything away. Safe to call at any time, more than once. */
  abort(): void;
  /** Bytes made so far, where the encoder can tell. */
  bytes(): number;
}

export interface VideoSpec {
  width: number;
  height: number;
  fps: number;
  frames: number;
}

/** How a format can be made in this browser. */
export type Route =
  /** Frame by frame, exactly timed. */
  | { how: 'webcodecs'; codec: string; label: string }
  /** The browser's own recorder, fed a frame at a time. Its timing is close, not exact. */
  | { how: 'mediarecorder'; mime: string; label: string }
  | { how: 'gif' }
  | { how: 'none'; why: string };

export type Support = Record<RecordFormat, Route>;

/** Bits a second for a video of this size: generous, because a map is all fine lines and lettering. */
export function videoBitrate(width: number, height: number, fps: number): number {
  return Math.round(Math.min(60e6, Math.max(1.5e6, width * height * Math.min(fps, 60) * 0.11)));
}

/** What the finished file is likely to weigh, in bytes. A guide, not a promise: a still camera compresses far better than a moving one. */
export function estimateBytes(format: RecordFormat, s: VideoSpec, moving: boolean): number {
  const seconds = s.frames / s.fps;
  // Measured on the atlas style: a moving camera spends about the bit rate asked for, a still one a little less.
  if (format !== 'gif') return (videoBitrate(s.width, s.height, s.fps) / 8) * seconds * (moving ? 1 : 0.8);
  // A GIF frame that moves is a whole new picture; with the camera still only the pixels that changed are kept.
  return s.width * s.height * (0.25 + (s.frames - 1) * (moving ? 0.25 : 0.005));
}

const VP9 = (w: number, h: number, fps: number) => {
  // The level only has to be high enough for the picture: 4.1 covers 1080p at 60, 5.1 covers 4K.
  const level = w * h * fps <= 1920 * 1088 * 60 && Math.max(w, h) <= 2048 ? '41' : '51';
  return `vp09.00.${level}.08`;
};
const H264 = (w: number, h: number, fps: number) => {
  const level = w * h * fps <= 1920 * 1088 * 60 && Math.max(w, h) <= 2048 ? '2a' : '34';
  return [`avc1.6400${level}`, `avc1.4d00${level}`, `avc1.4200${level}`];
};

async function firstSupported(codecs: string[], s: VideoSpec): Promise<string | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return null;
  for (const codec of codecs) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec, width: s.width, height: s.height, bitrate: videoBitrate(s.width, s.height, s.fps), framerate: s.fps });
      if (r.supported) return codec;
    } catch {
      // An encoder that does not know the codec string may throw instead of saying no.
    }
  }
  return null;
}

function recorderMime(kinds: string[]): string | null {
  if (typeof MediaRecorder === 'undefined' || !('captureStream' in HTMLCanvasElement.prototype)) return null;
  return kinds.find((k) => MediaRecorder.isTypeSupported(k)) ?? null;
}

/** For trying the fallback in a browser that has the exact encoder: `?recorder=mediarecorder` in the address. */
const forceRecorder = () => typeof location !== 'undefined' && /[?&]recorder=mediarecorder\b/.test(location.search);

/** What this browser can make, for a frame of this size and rate. */
export async function probeSupport(s: VideoSpec): Promise<Support> {
  const exact = !forceRecorder();
  const vp = exact ? await firstSupported([VP9(s.width, s.height, s.fps), 'vp8'], s) : null;
  const avc = exact ? await firstSupported(H264(s.width, s.height, s.fps), s) : null;
  const webmRec = recorderMime(['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']);
  const mp4Rec = recorderMime(['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1.42E01E', 'video/mp4;codecs=avc1', 'video/mp4']);
  return {
    webm: vp
      ? { how: 'webcodecs', codec: vp, label: vp.startsWith('vp09') ? 'VP9' : 'VP8' }
      : webmRec
        ? { how: 'mediarecorder', mime: webmRec, label: 'the browser’s recorder' }
        : { how: 'none', why: 'This browser cannot encode WebM video.' },
    mp4: avc
      ? { how: 'webcodecs', codec: avc, label: 'H.264' }
      : mp4Rec
        ? { how: 'mediarecorder', mime: mp4Rec, label: 'the browser’s recorder' }
        : { how: 'none', why: 'This browser cannot encode MP4 (H.264) video. WebM or GIF will work.' },
    gif: { how: 'gif' },
  };
}

/** Let the page breathe. Not a timer, which a tab in the background would stretch to a second. */
export function breathe(): Promise<void> {
  return new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => {
      ch.port1.close();
      resolve();
    };
    ch.port2.postMessage(0);
  });
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** WebCodecs into a WebM or MP4 file, through a muxer loaded only when a recording is made. */
async function webCodecsSink(format: 'webm' | 'mp4', codec: string, s: VideoSpec): Promise<FrameSink> {
  let failed: Error | null = null;
  let made = 0;
  let closed = false;
  const frameUs = 1e6 / s.fps;
  let addChunk: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => void;
  let finalize: () => ArrayBuffer;
  if (format === 'webm') {
    const { Muxer, ArrayBufferTarget } = await import('webm-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: codec.startsWith('vp09') ? 'V_VP9' : 'V_VP8', width: s.width, height: s.height, frameRate: s.fps } });
    addChunk = (c, m) => muxer.addVideoChunk(c, m);
    finalize = () => (muxer.finalize(), target.buffer);
  } else {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({ target, video: { codec: 'avc', width: s.width, height: s.height, frameRate: s.fps }, fastStart: 'in-memory' });
    addChunk = (c, m) => muxer.addVideoChunk(c, m);
    finalize = () => (muxer.finalize(), target.buffer);
  }
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      try {
        made += chunk.byteLength;
        addChunk(chunk, meta ?? undefined);
      } catch (err) {
        failed = err instanceof Error ? err : new Error(String(err));
      }
    },
    error: (err) => (failed = err),
  });
  encoder.configure({
    codec,
    width: s.width,
    height: s.height,
    bitrate: videoBitrate(s.width, s.height, s.fps),
    framerate: s.fps,
    latencyMode: 'quality',
    ...(format === 'mp4' ? { avc: { format: 'avc' as const } } : {}),
  });
  const keyEvery = Math.max(1, Math.round(s.fps * 2));
  return {
    async add(canvas, index) {
      if (failed) throw failed;
      const frame = new VideoFrame(canvas, { timestamp: Math.round(index * frameUs), duration: Math.round(frameUs), alpha: 'discard' });
      try {
        encoder.encode(frame, { keyFrame: index % keyEvery === 0 });
      } finally {
        frame.close();
      }
      // Never run far ahead of the encoder: frames waiting to be encoded are whole pictures in memory.
      while (encoder.encodeQueueSize > 3 && !failed && !closed) await wait(2);
      await breathe();
      if (failed) throw failed;
    },
    async finish() {
      await encoder.flush();
      if (failed) throw failed;
      encoder.close();
      closed = true;
      return new Blob([finalize()], { type: format === 'webm' ? 'video/webm' : 'video/mp4' });
    },
    abort() {
      if (closed) return;
      closed = true;
      try {
        encoder.close();
      } catch {
        // already closed by an error
      }
    },
    bytes: () => made,
  };
}

/** The recording came out empty, or the browser's recorder cannot make this kind of file. Nothing was saved. */
export class EmptyRecording extends Error {
  constructor(readonly format: 'webm' | 'mp4', why = 'gave back an empty file') {
    super(`This browser’s recorder ${why} for ${format === 'webm' ? 'WebM' : 'MP4'}, so nothing was saved.`);
  }
}

/**
 * How the browser's recorder is fed. `paced`: it is paused while a frame is drawn and let run for one frame's length
 * after each, so the clip's length comes out close to right. `running`: it is never paused (some browsers give nothing
 * back from a recorder that is paused and resumed), so the clip also holds the time the frames took to draw.
 */
type Pacing = 'paced' | 'running';

/** A recorder on a canvas of its own, with every piece of the file it hands back kept in order. */
function canvasRecorder(mime: string, width: number, height: number, bitrate: number, fps: number) {
  // The recorder films its own canvas, so the frame handed over can be any canvas. The film canvas is kept in memory,
  // not on the graphics card, and sits in the page (too small and faint to see): a browser may film neither a canvas
  // that is nowhere in the page nor one it would have to read back from the card.
  const film = document.createElement('canvas');
  film.width = width;
  film.height = height;
  film.setAttribute('aria-hidden', 'true');
  film.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;z-index:-1';
  document.body.appendChild(film);
  const ctx = film.getContext('2d', { willReadFrequently: true })!;
  // The canvas is filmed at a fixed rate, and each frame is held on it for one frame's length. (A stream of rate 0 fed
  // frame by frame with requestFrame gives an empty file in Chrome and Edge on Windows; a fixed rate works there.)
  const stream = (film as HTMLCanvasElement & { captureStream(fps?: number): MediaStream }).captureStream(fps);
  const track = stream.getVideoTracks()[0];
  const parts: Blob[] = [];
  let made = 0;
  let failed: Error | null = null;
  let over = false;
  let started = false;
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate });
  rec.ondataavailable = (e) => {
    if (!e.data || !e.data.size) return;
    parts.push(e.data);
    made += e.data.size;
  };
  rec.onerror = () => (failed = new Error('The browser’s recorder stopped.'));
  const tidy = () => {
    over = true;
    track.stop();
    film.remove();
  };
  return {
    /** Put a frame on the film and let the recorder see it for `ms`, at least one frame's length of the stream. */
    async frame(source: CanvasImageSource, ms: number, pacing: Pacing) {
      if (failed) throw failed;
      if (!started) {
        // Pieces are asked for as the clip goes, so the file does not have to arrive all at once at the end.
        rec.start(250);
        started = true;
      } else if (rec.state === 'paused') rec.resume();
      // Drawn once the recorder runs: the stream takes a frame when the canvas changes, and one taken while the
      // recorder is paused is lost.
      ctx.drawImage(source, 0, 0, width, height);
      await wait(ms);
      if (pacing === 'paced' && rec.state === 'recording') rec.pause();
    },
    /** Stop, wait for the last piece, and give the file. It may be empty: the caller checks. */
    finish() {
      return new Promise<Blob>((resolve, reject) => {
        if (failed) return reject(failed);
        const done = () => {
          clearTimeout(timer);
          tidy();
          resolve(new Blob(parts, { type: mime.split(';')[0] }));
        };
        // A recorder that never says it has stopped must not leave the recording hanging.
        const timer = setTimeout(done, 8000);
        rec.onstop = done;
        if (!started || rec.state === 'inactive') return done();
        try {
          if (rec.state === 'paused') rec.resume();
          // The last frames are still with the recorder: ask for them, then stop, which sends one more piece.
          rec.requestData();
          rec.stop();
        } catch (err) {
          clearTimeout(timer);
          tidy();
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    },
    abort() {
      if (over) return;
      rec.onstop = null;
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        // already stopped
      }
      tidy();
    },
    bytes: () => made,
  };
}

/** A few small frames through the recorder, to see whether it gives anything back when fed this way. */
async function trial(mime: string, pacing: Pacing): Promise<boolean> {
  let r: ReturnType<typeof canvasRecorder> | null = null;
  try {
    r = canvasRecorder(mime, 96, 64, 400_000, 20);
    const card = document.createElement('canvas');
    card.width = 96;
    card.height = 64;
    const c = card.getContext('2d')!;
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 ? '#d8c98c' : '#2c5a86';
      c.fillRect(0, 0, 96, 64);
      c.fillStyle = '#1b1612';
      c.fillRect(i * 16, 20, 24, 24);
      await r.frame(card, 50, pacing);
      // The gap a real frame leaves while it is drawn.
      if (pacing === 'paced') await wait(20);
    }
    return (await r.finish()).size > 0;
  } catch {
    r?.abort();
    return false;
  }
}

const pacings = new Map<string, Promise<Pacing | null>>();
/** The way of feeding the browser's recorder that gives a file here, found once for each kind of file; null when none does. */
export function recorderPacing(mime: string): Promise<Pacing | null> {
  let p = pacings.get(mime);
  if (!p) {
    p = (async () => ((await trial(mime, 'paced')) ? 'paced' : (await trial(mime, 'running')) ? 'running' : null))();
    pacings.set(mime, p);
  }
  return p;
}

/**
 * The browser's own recorder on a canvas stream. It keeps real time, so the clip's length is close to right, not
 * exact. The file is checked before it is handed over: an empty one is an error, never a finished recording.
 */
async function mediaRecorderSink(format: 'webm' | 'mp4', mime: string, s: VideoSpec): Promise<FrameSink> {
  const pacing = await recorderPacing(mime);
  if (!pacing) throw new EmptyRecording(format, 'cannot make a file');
  const r = canvasRecorder(mime, s.width, s.height, videoBitrate(s.width, s.height, s.fps), s.fps);
  const frameMs = 1000 / s.fps;
  return {
    add: (canvas) => r.frame(canvas, frameMs, pacing),
    async finish() {
      const blob = await r.finish();
      if (!blob.size) throw new EmptyRecording(format);
      return blob;
    },
    abort: () => r.abort(),
    bytes: () => r.bytes(),
  };
}

export interface GifOptions {
  /** RGBA gathered from frames across the clip, for one palette shared by every frame; null for a palette per frame. */
  samples: Uint8Array | null;
  dither: boolean;
  /** Hundredths of a second for each frame. */
  delays: number[];
}

/** GIF, made in a worker. */
function gifSink(s: VideoSpec, o: GifOptions): FrameSink {
  const worker = new Worker(new URL('./gif.worker.ts', import.meta.url), { type: 'module' });
  let made = 0;
  let dead = false;
  let failed: Error | null = null;
  let next: { resolve: (m: FromGif) => void; reject: (e: Error) => void } | null = null;
  const fail = (e: Error) => {
    failed = e;
    next?.reject(e);
    next = null;
  };
  worker.onmessage = (e: MessageEvent<FromGif>) => {
    const m = e.data;
    if (m.type === 'error') return fail(new Error(m.message));
    if (m.type === 'ack') made = m.bytes;
    next?.resolve(m);
    next = null;
  };
  worker.onerror = (e) => fail(new Error(e.message || 'The GIF encoder stopped.'));
  const send = (m: ToGif, transfer: Transferable[] = []) => worker.postMessage(m, transfer);
  const answer = () =>
    new Promise<FromGif>((resolve, reject) => {
      if (failed) return reject(failed);
      next = { resolve, reject };
    });
  send({ type: 'start', width: s.width, height: s.height, dither: o.dither, samples: o.samples });
  return {
    async add(canvas, index) {
      if (failed) throw failed;
      const rgba = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, s.width, s.height).data;
      const got = answer();
      send({ type: 'frame', rgba: rgba.buffer as ArrayBuffer, delay: o.delays[index] ?? 4 }, [rgba.buffer as ArrayBuffer]);
      await got;
    },
    async finish() {
      const got = answer();
      send({ type: 'finish' });
      const m = await got;
      worker.terminate();
      dead = true;
      if (m.type !== 'done') throw new Error('The GIF encoder gave no file.');
      return new Blob([m.file], { type: 'image/gif' });
    },
    abort() {
      if (dead) return;
      dead = true;
      worker.terminate();
    },
    bytes: () => made,
  };
}

/** Open the encoder for a route. */
export async function openSink(format: RecordFormat, route: Route, s: VideoSpec, gif: GifOptions | null): Promise<FrameSink> {
  if (route.how === 'gif') return gifSink(s, gif ?? { samples: null, dither: false, delays: [] });
  if (format === 'gif' || route.how === 'none') throw new Error(route.how === 'none' ? route.why : 'That format cannot be made here.');
  if (route.how === 'webcodecs') return webCodecsSink(format, route.codec, s);
  return mediaRecorderSink(format, route.mime, s);
}

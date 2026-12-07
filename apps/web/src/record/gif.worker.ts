/// GIF frames are quantised and packed here, off the main thread, so the page stays live while a clip is made.
import { GifWriter } from './gifWriter';

export type ToGif =
  /** `samples` is RGBA from frames across the clip: with it, one palette serves every frame; without, each frame gets its own. */
  | { type: 'start'; width: number; height: number; dither: boolean; samples: Uint8Array | null }
  /** `delay` is in hundredths of a second. */
  | { type: 'frame'; rgba: ArrayBuffer; delay: number }
  | { type: 'finish' };
export type FromGif = { type: 'ack'; bytes: number } | { type: 'done'; file: ArrayBuffer } | { type: 'error'; message: string };

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ToGif>) => void) | null; postMessage(msg: FromGif, transfer?: Transferable[]): void };

let writer: GifWriter | null = null;

ctx.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'start') {
      writer = new GifWriter(m.width, m.height, m.dither, m.samples);
    } else if (m.type === 'frame') {
      if (!writer) throw new Error('The GIF was not begun.');
      ctx.postMessage({ type: 'ack', bytes: writer.frame(new Uint8ClampedArray(m.rgba), m.delay) });
    } else if (m.type === 'finish') {
      if (!writer) throw new Error('The GIF was not begun.');
      const bytes = writer.finish();
      writer = null;
      ctx.postMessage({ type: 'done', file: bytes.buffer as ArrayBuffer }, [bytes.buffer as ArrayBuffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

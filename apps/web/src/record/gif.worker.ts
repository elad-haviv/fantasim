/// GIF frames are quantised and packed here, off the main thread, so the page stays live while a clip is made.
import { GIFEncoder, quantize, type GifStream } from 'gifenc';
import { CLEAR, MAX_COLOURS, PaletteMap, fullPalette, indexFrame } from './gifFrames';

export type ToGif =
  /** `samples` is RGBA from frames across the clip: with it, one palette serves every frame; without, each frame gets its own. */
  | { type: 'start'; width: number; height: number; dither: boolean; samples: Uint8Array | null }
  /** `delay` is in hundredths of a second. */
  | { type: 'frame'; rgba: ArrayBuffer; delay: number }
  | { type: 'finish' };
export type FromGif = { type: 'ack'; bytes: number } | { type: 'done'; file: ArrayBuffer } | { type: 'error'; message: string };

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ToGif>) => void) | null; postMessage(msg: FromGif, transfer?: Transferable[]): void };

let gif: GifStream | null = null;
let width = 0, height = 0, dither = false;
let shared: PaletteMap | null = null;
let prev: Uint8ClampedArray | null = null;
let index = new Uint8Array(0);
let first = true;

ctx.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'start') {
      gif = GIFEncoder({ initialCapacity: 1 << 20 });
      ({ width, height, dither } = m);
      shared = m.samples ? new PaletteMap(quantize(m.samples, MAX_COLOURS)) : null;
      prev = null;
      index = new Uint8Array(width * height);
      first = true;
    } else if (m.type === 'frame') {
      if (!gif) throw new Error('The GIF was not begun.');
      const rgba = new Uint8ClampedArray(m.rgba);
      const map = shared ?? new PaletteMap(quantize(rgba, MAX_COLOURS));
      indexFrame(rgba, width, height, map, dither, prev, index);
      gif.writeFrame(index, width, height, {
        // One palette for the file when it is shared; a frame with its own palette carries it.
        palette: shared && !first ? undefined : fullPalette(map.colours),
        transparent: !first,
        transparentIndex: CLEAR,
        delay: m.delay * 10,
        repeat: 0,
        dispose: 1,
      });
      first = false;
      prev = rgba;
      ctx.postMessage({ type: 'ack', bytes: gif.bytesView().length });
    } else if (m.type === 'finish') {
      if (!gif) throw new Error('The GIF was not begun.');
      gif.finish();
      const bytes = gif.bytes();
      gif = null;
      prev = null;
      ctx.postMessage({ type: 'done', file: bytes.buffer as ArrayBuffer }, [bytes.buffer as ArrayBuffer]);
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};

/**
 * A GIF file, written a frame at a time. The file depends on nothing but the frames handed over, in the order they
 * come: no clock, no random numbers, and nothing kept from one file to the next. The same frames give the same bytes.
 * It runs in the GIF worker, and in tests.
 */
import { GIFEncoder, quantize, type GifStream } from 'gifenc';
import { CLEAR, MAX_COLOURS, PaletteMap, fullPalette, indexFrame } from './gifFrames';

export class GifWriter {
  private gif: GifStream = GIFEncoder({ initialCapacity: 1 << 20 });
  private shared: PaletteMap | null;
  private prev: Uint8ClampedArray | Uint8Array | null = null;
  private index: Uint8Array;
  private first = true;

  /** `samples` is RGBA from frames across the clip: with it, one palette serves every frame; without, each frame gets its own. */
  constructor(private width: number, private height: number, private dither: boolean, samples: Uint8Array | null) {
    this.shared = samples ? new PaletteMap(quantize(samples, MAX_COLOURS)) : null;
    this.index = new Uint8Array(width * height);
  }

  /** Add a frame of RGBA pixels, shown for `delay` hundredths of a second. Gives back the bytes written so far. */
  frame(rgba: Uint8ClampedArray | Uint8Array, delay: number): number {
    const map = this.shared ?? new PaletteMap(quantize(rgba, MAX_COLOURS));
    indexFrame(rgba, this.width, this.height, map, this.dither, this.prev, this.index);
    this.gif.writeFrame(this.index, this.width, this.height, {
      // One palette for the file when it is shared; a frame with its own palette carries it.
      palette: this.shared && !this.first ? undefined : fullPalette(map.colours),
      transparent: !this.first,
      transparentIndex: CLEAR,
      delay: delay * 10,
      repeat: 0,
      dispose: 1,
    });
    this.first = false;
    this.prev = rgba;
    return this.gif.bytesView().length;
  }

  /** Close the file and give its bytes. */
  finish(): Uint8Array {
    this.gif.finish();
    return this.gif.bytes();
  }
}

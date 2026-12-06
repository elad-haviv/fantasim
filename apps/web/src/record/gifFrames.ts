/**
 * Turning true-colour frames into GIF frames: at most 256 colours, with an optional dither pattern, and only the
 * pixels that changed since the frame before. Pure number work on arrays, so it runs in a worker and in tests.
 */

/** The palette slot kept for "the same as the frame before". Colours use slots 0 to 254. */
export const CLEAR = 255;
export const MAX_COLOURS = 255;

/** An 8 by 8 ordered-dither pattern, -0.5 to just under 0.5. The same pixel always gets the same nudge, so a still picture does not shimmer between frames. */
export const BAYER = (() => {
  const m = new Float32Array(64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      // The usual recursive pattern: the lowest bit of the position decides the coarsest step of the threshold.
      let v = 0;
      for (let bit = 0; bit < 3; bit++) {
        const xb = (x >> bit) & 1, yb = (y >> bit) & 1;
        v |= (((xb ^ yb) << 1) | yb) << ((2 - bit) * 2);
      }
      m[y * 8 + x] = (v + 0.5) / 64 - 0.5;
    }
  return m;
})();

/** Finds the nearest palette colour, remembering the answer for each of 32,768 coarse colours. */
export class PaletteMap {
  readonly colours: number[][];
  private flat: Int32Array;
  private seen = new Int16Array(32768).fill(-1);
  /** How far apart neighbouring palette colours are, roughly: the strength the dither pattern is given. */
  readonly spread: number;

  constructor(colours: number[][]) {
    this.colours = colours.slice(0, MAX_COLOURS);
    const n = this.colours.length;
    this.flat = new Int32Array(n * 3);
    this.colours.forEach((c, i) => this.flat.set([c[0], c[1], c[2]], i * 3));
    // 256 colours spread evenly over the colour cube would be about 40 apart; a palette fitted to a map sits far
    // closer where the map's colours are, so the pattern is kept faint: enough to break up bands in the sea and the paper.
    this.spread = Math.min(40, Math.max(6, (255 / Math.cbrt(Math.max(n, 2))) * 0.3));
  }

  nearest(r: number, g: number, b: number): number {
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    const hit = this.seen[key];
    if (hit >= 0) return hit;
    // The middle of the coarse colour stands for all of it.
    const cr = (r & 0xf8) | 4, cg = (g & 0xf8) | 4, cb = (b & 0xf8) | 4;
    const f = this.flat;
    let best = 0, bestD = Infinity;
    for (let i = 0, p = 0; p < f.length; i++, p += 3) {
      const dr = f[p] - cr, dg = f[p + 1] - cg, db = f[p + 2] - cb;
      const d = dr * dr * 2 + dg * dg * 4 + db * db * 3;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    this.seen[key] = best;
    return best;
  }
}

/**
 * One frame as palette slots. Where `prev` (the frame before, as RGBA) has the very same pixel, the slot is `CLEAR`:
 * the GIF keeps what is already there, which is most of the picture when the camera holds still.
 * Returns how many pixels were kept.
 */
export function indexFrame(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, map: PaletteMap, dither: boolean, prev: Uint8ClampedArray | Uint8Array | null, out: Uint8Array): number {
  let kept = 0;
  const s = map.spread;
  for (let y = 0, i = 0, p = 0; y < height; y++) {
    const row = (y & 7) * 8;
    for (let x = 0; x < width; x++, i++, p += 4) {
      const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
      if (prev && prev[p] === r && prev[p + 1] === g && prev[p + 2] === b) {
        out[i] = CLEAR;
        kept++;
        continue;
      }
      if (dither) {
        const t = BAYER[row + (x & 7)] * s;
        const dr = r + t, dg = g + t, db = b + t;
        out[i] = map.nearest(dr < 0 ? 0 : dr > 255 ? 255 : dr | 0, dg < 0 ? 0 : dg > 255 ? 255 : dg | 0, db < 0 ? 0 : db > 255 ? 255 : db | 0);
      } else out[i] = map.nearest(r, g, b);
    }
  }
  return kept;
}

/** Every `step`th pixel of a frame, as RGBA, for working out a palette from several frames at once. */
export function samplePixels(rgba: Uint8ClampedArray | Uint8Array, want: number): Uint8Array {
  const total = rgba.length >> 2;
  // An odd stride, so the samples do not all fall in the same columns.
  const step = Math.max(1, Math.floor(total / Math.max(1, want))) | 1;
  const n = Math.ceil(total / step);
  const out = new Uint8Array(n * 4);
  for (let i = 0, o = 0; i < total; i += step, o += 4) {
    const p = i * 4;
    out[o] = rgba[p];
    out[o + 1] = rgba[p + 1];
    out[o + 2] = rgba[p + 2];
    out[o + 3] = 255;
  }
  return out;
}

/** A palette as the GIF needs it: 256 slots, the last one the "same as before" slot. */
export function fullPalette(colours: number[][]): number[][] {
  const out = colours.slice(0, MAX_COLOURS).map((c) => [c[0], c[1], c[2]]);
  while (out.length < 256) out.push([0, 0, 0]);
  return out;
}

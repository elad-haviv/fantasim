/** The frame sizes a recording can be made at, and how the ink is scaled so text reads the same at every size. */

export type SizePreset = '720p' | '1080p' | 'square' | 'screen';

export const SIZE_CHOICES: { value: SizePreset; label: string }[] = [
  { value: '720p', label: '720p (1280 × 720)' },
  { value: '1080p', label: '1080p (1920 × 1080)' },
  { value: 'square', label: 'Square (1080 × 1080)' },
  { value: 'screen', label: 'As on screen' },
];

export interface FrameSize {
  /** The frame in pixels. Both are even: video encoders need that. */
  width: number;
  height: number;
  /**
   * The frame as the map's drawing code sees it: lines and text are drawn at `scale` times their size on a canvas
   * `cssWidth` by `cssHeight`, so a 1080p frame is the 720p picture drawn finer, not the same picture with smaller text.
   */
  cssWidth: number;
  cssHeight: number;
  scale: number;
}

/** The map on screen: its size in CSS pixels and how many device pixels each is drawn with. */
export interface ScreenSize {
  width: number;
  height: number;
  dpr: number;
}

/** The short side of the frame the drawing code is given. Text is sized for a map about this tall. */
const BASE_SHORT = 720;
/** No frame is larger than this on either side, whatever the screen. */
export const MAX_SIDE = 3840;
const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

function sized(width: number, height: number, scale: number): FrameSize {
  const w = even(width), h = even(height);
  return { width: w, height: h, cssWidth: w / scale, cssHeight: h / scale, scale };
}

/** The frame for a preset. "As on screen" takes the map's size and sharpness as they are; with no map on screen it is 720p. */
export function frameSize(preset: SizePreset, screen: ScreenSize | null): FrameSize {
  if (preset === '1080p') return sized(1920, 1080, 1080 / BASE_SHORT);
  if (preset === 'square') return sized(1080, 1080, 1080 / BASE_SHORT);
  if (preset === 'screen' && screen && screen.width >= 16 && screen.height >= 16) {
    const dpr = Math.min(Math.max(screen.dpr || 1, 1), 2);
    const fit = Math.min(1, MAX_SIDE / (screen.width * dpr), MAX_SIDE / (screen.height * dpr));
    return sized(screen.width * dpr * fit, screen.height * dpr * fit, dpr * fit);
  }
  return sized(1280, 720, 1);
}

/** The same picture with fewer pixels: `factor` is at most 1. The drawing code sees the same canvas, drawn coarser. */
export function shrink(size: FrameSize, factor: number): FrameSize {
  const f = Math.min(1, Math.max(0.05, factor));
  if (f === 1) return size;
  const w = even(size.width * f);
  const scale = (size.scale * w) / size.width;
  const h = even(size.cssHeight * scale);
  return { width: w, height: h, cssWidth: size.cssWidth, cssHeight: h / scale, scale };
}

/** GIF: every frame is a whole picture in at most 256 colours, so long clips grow quickly. */
export const GIF_MAX_FPS = 30;
/** Frames times pixels a GIF may have before it is made smaller. About 430 frames of 960 by 540. */
export const GIF_PIXEL_BUDGET = 225_000_000;
/** With the camera held still a GIF keeps only the pixels that change from frame to frame, so it may be this many times longer. */
export const GIF_STILL_BONUS = 8;
/** A GIF is never made narrower than this to fit; a clip that still does not fit is refused. */
export const GIF_MIN_WIDTH = 320;

export interface GifFit {
  size: FrameSize;
  /** True when the frame was made smaller than asked to keep the file in bounds. */
  reduced: boolean;
  /** False when the clip is too long for a GIF even at the smallest size. */
  ok: boolean;
}

/** The size a GIF of this many frames is made at: as asked when that fits the budget, smaller when it does not. */
export function gifFit(size: FrameSize, frames: number, budget = GIF_PIXEL_BUDGET): GifFit {
  const total = size.width * size.height * Math.max(1, frames);
  if (total <= budget) return { size, reduced: false, ok: true };
  const factor = Math.sqrt(budget / total);
  const least = Math.min(1, GIF_MIN_WIDTH / size.width);
  if (factor < least) return { size: shrink(size, least), reduced: true, ok: false };
  return { size: shrink(size, factor), reduced: true, ok: true };
}

/**
 * The hundredths of a second each frame of a GIF is shown for. GIF counts in hundredths, so 24 or 30 frames a second
 * come out as a mix of two delays that keeps the clip's length right.
 */
export function gifDelays(frames: number, fps: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < frames; i++) out.push(Math.max(2, Math.round(((i + 1) * 100) / fps) - Math.round((i * 100) / fps)));
  return out;
}

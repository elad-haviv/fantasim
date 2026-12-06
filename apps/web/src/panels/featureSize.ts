/**
 * "Feature size" on the screen runs the natural way: further right is bigger. The layer itself keeps `scale`, which
 * is how many times the pattern repeats (the reverse), so files and heights are what they always were. The slider
 * moves in doublings, so small and large features each get their share of its length.
 */
const SCALE_MIN = 0.3, SCALE_MAX = 16;
export const SIZE_MIN = -Math.log2(SCALE_MAX), SIZE_MAX = Math.round(-Math.log2(SCALE_MIN) * 100) / 100;
export const sizeOfScale = (scale: number) => Math.max(SIZE_MIN, Math.min(SIZE_MAX, -Math.log2(scale)));
/** Kept to a thousandth: finer than one step of the slider anywhere on it, so every step lands on a new value. */
export const scaleOfSize = (size: number) => Math.max(SCALE_MIN, Math.min(SCALE_MAX, Math.round(2 ** -size * 1000) / 1000));
export const SIZE_STEP = 0.01;
/** The size shown beside the slider: 1 is a pattern about as wide as the planet's radius. */
export const sizeText = (scale: number) => {
  const size = 1 / scale;
  return size >= 1 ? String(Math.round(size * 10) / 10) : String(Math.round(size * 100) / 100);
};

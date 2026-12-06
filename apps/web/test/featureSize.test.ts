import { describe, expect, it } from 'vitest';
import { SIZE_MAX, SIZE_MIN, SIZE_STEP, scaleOfSize, sizeOfScale, sizeText } from '../src/panels/featureSize';

/** What the browser does with a slider's value: it is held to the nearest step up from the minimum. */
const snap = (v: number) => SIZE_MIN + Math.round((v - SIZE_MIN) / SIZE_STEP) * SIZE_STEP;

describe('feature size slider', () => {
  it('runs the natural way: further right is a smaller scale, which is bigger features', () => {
    expect(scaleOfSize(SIZE_MIN)).toBe(16);
    expect(scaleOfSize(SIZE_MAX)).toBe(0.3);
    expect(scaleOfSize(1)).toBeLessThan(scaleOfSize(0));
    expect(sizeText(0.5)).toBe('2');
    expect(sizeText(4)).toBe('0.25');
  });

  it('moves on every step of the arrow keys, from one end to the other, and back', () => {
    let scale = 16;
    let steps = 0;
    while (scale > 0.3 && steps < 1000) {
      const next = scaleOfSize(snap(sizeOfScale(scale)) + SIZE_STEP);
      expect(next).toBeLessThan(scale);
      scale = next;
      steps++;
    }
    expect(scale).toBe(0.3);
    while (scale < 16 && steps < 2000) {
      const next = scaleOfSize(snap(sizeOfScale(scale)) - SIZE_STEP);
      expect(next).toBeGreaterThan(scale);
      scale = next;
      steps++;
    }
    expect(scale).toBe(16);
  });

  it('leaves a stored scale as it is until the slider is moved', () => {
    for (const scale of [0.3, 1.25, 3, 6.5, 16]) expect(2 ** -sizeOfScale(scale)).toBeCloseTo(scale, 6);
  });
});

import { describe, expect, it } from 'vitest';
import { addAnnotation, angleBetween, emptyAnnotations, lonLatToXYZ, type LonLat } from '@fantasim/core';
import { rotatePoints, setPoints } from '../src/marks/move';

describe('moving a whole shape', () => {
  const pts: LonLat[] = [[10, 20], [40, 35], [25, -10], [-5, 5]];

  it('carries the grabbed place to the cursor and keeps every distance', () => {
    const from = lonLatToXYZ(20, 15), to = lonLatToXYZ(95, 62);
    const out = rotatePoints([...pts, [20, 15]], from, to);
    expect(out[4][0]).toBeCloseTo(95, 8);
    expect(out[4][1]).toBeCloseTo(62, 8);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) expect(angleBetween(out[i], out[j])).toBeCloseTo(angleBetween(pts[i], pts[j]), 8);
  });
  it('leaves the points alone when nothing moved', () => {
    const v = lonLatToXYZ(3, 4);
    expect(rotatePoints(pts, v, v)).toBe(pts);
  });
  it('sets the corners of a path and nothing else', () => {
    const made = addAnnotation(emptyAnnotations(), { kind: 'path', points: pts.slice(0, 3) });
    const moved = setPoints(made.annotations, made.id!, [[1, 2], [3, 4], [5, 6]]);
    const item = moved.items[0];
    expect(item.kind === 'path' && item.points).toEqual([[1, 2], [3, 4], [5, 6]]);
    expect(setPoints(made.annotations, made.id!, [[1, 2]])).toBe(made.annotations);
    const pin = addAnnotation(emptyAnnotations(), { kind: 'marker', lon: 0, lat: 0 });
    expect(setPoints(pin.annotations, pin.id!, [[1, 2]])).toBe(pin.annotations);
  });
});

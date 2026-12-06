import { describe, expect, it } from 'vitest';
import { makeFrame, panView, project, unproject, zoomView, MAX_ZOOM, type View } from '../src/view';

const views: View[] = [
  { lon: 0, lat: 0, zoom: 1, proj: 'flat' },
  { lon: 1.2, lat: 0.5, zoom: 3, proj: 'flat' },
  { lon: -2.8, lat: -0.9, zoom: 1, proj: 'globe' },
  { lon: 0.3, lat: 1.2, zoom: 8, proj: 'globe' },
];

describe('projections', () => {
  it('unproject undoes project', () => {
    for (const v of views) {
      const F = makeFrame(v, 1200, 800, { l: 300, r: 0, t: 50, b: 30 });
      for (let i = 0; i < 300; i++) {
        const lon = v.lon + (((i * 0.37) % 1) - 0.5) * (0.9 / v.zoom) * 2;
        const lat = Math.max(-1.5, Math.min(1.5, v.lat + (((i * 0.61) % 1) - 0.5) * (0.9 / v.zoom)));
        const s = project(F, lon, lat);
        if (!s) continue;
        const back = unproject(F, s[0], s[1]);
        expect(back).not.toBeNull();
        const dl = Math.atan2(Math.sin(back![0] - lon), Math.cos(back![0] - lon));
        expect(Math.abs(dl) * Math.cos(lat)).toBeLessThan(1e-6);
        expect(back![1]).toBeCloseTo(lat, 6);
      }
    }
  });
  it('puts the view centre at the middle of the padded viewport', () => {
    const F = makeFrame(views[1], 1200, 800, { l: 300, r: 0, t: 50, b: 30 });
    const s = project(F, views[1].lon, views[1].lat)!;
    expect(s[0]).toBeCloseTo(750, 6);
    expect(s[1]).toBeCloseTo(410, 6);
  });
  it('hides the far side of the globe and the outside of the map', () => {
    const F = makeFrame(views[2], 1000, 800);
    expect(project(F, views[2].lon + Math.PI, -views[2].lat)).toBeNull();
    expect(unproject(F, 2, 2)).toBeNull();
  });
  it('pans and zooms within limits', () => {
    const F = makeFrame(views[0], 1000, 800);
    const p = panView(views[0], F, 100000, -100000);
    expect(Math.abs(p.lat)).toBeLessThanOrEqual(Math.PI / 2);
    expect(Math.abs(p.lon)).toBeLessThanOrEqual(Math.PI);
    expect(zoomView(views[0], 1e9).zoom).toBe(MAX_ZOOM);
  });
});

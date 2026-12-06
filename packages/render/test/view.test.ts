import { describe, expect, it } from 'vitest';
import {
  makeFrame, nextProjection, panView, project, projectLocal, projectXYZ, toLocal, unproject, zoomView, MAX_ZOOM, PROJECTIONS, type View,
} from '../src/view';

const views: View[] = [
  { lon: 0, lat: 0, zoom: 1, proj: 'flat' },
  { lon: 1.2, lat: 0.5, zoom: 3, proj: 'flat' },
  { lon: -2.8, lat: -0.9, zoom: 1, proj: 'globe' },
  { lon: 0.3, lat: 1.2, zoom: 8, proj: 'globe' },
  { lon: 0, lat: 0, zoom: 1, proj: 'mollweide' },
  { lon: 2.1, lat: -0.7, zoom: 4, proj: 'mollweide' },
  { lon: 0, lat: 0, zoom: 1, proj: 'equalearth' },
  { lon: -1.4, lat: 0.9, zoom: 5, proj: 'equalearth' },
  { lon: 0, lat: 0, zoom: 1, proj: 'azimuthal' },
  { lon: 2.9, lat: -1.1, zoom: 3, proj: 'azimuthal' },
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
  it('round-trips the whole planet in every whole-world projection', () => {
    for (const proj of ['flat', 'mollweide', 'equalearth', 'azimuthal'] as const) {
      const v: View = { lon: 0.7, lat: -0.4, zoom: 1, proj };
      const F = makeFrame(v, 1400, 900);
      let seen = 0;
      for (let i = 0; i < 40; i++)
        for (let j = 1; j < 20; j++) {
          const lon = -3.1 + (i / 39) * 6.2, lat = -1.5 + (j / 20) * 3;
          const s = project(F, lon, lat);
          if (!s) continue;
          const back = unproject(F, s[0], s[1]);
          if (!back) continue; // a point on the very rim can land a hair outside
          seen++;
          // Compare as an angle on the sphere, so the seam and the poles need no special care.
          const d = Math.acos(Math.min(1, Math.sin(lat) * Math.sin(back[1]) + Math.cos(lat) * Math.cos(back[1]) * Math.cos(back[0] - lon)));
          expect(d).toBeLessThan(2e-5);
          expect(s[0]).toBeGreaterThanOrEqual(0);
          expect(s[0]).toBeLessThanOrEqual(1400);
          expect(s[1]).toBeGreaterThanOrEqual(0);
          expect(s[1]).toBeLessThanOrEqual(900);
        }
      expect(seen).toBeGreaterThan(700);
    }
  });
  it('rejects points outside each map outline', () => {
    for (const proj of ['mollweide', 'equalearth', 'azimuthal'] as const) {
      const F = makeFrame({ lon: 0, lat: 0, zoom: 1, proj }, 1000, 800);
      expect(unproject(F, 3, 3)).toBeNull(); // a corner of the viewport
      expect(unproject(F, 500, 400)).not.toBeNull();
    }
    // The corners of Mollweide's bounding box are outside the oval.
    const F = makeFrame({ lon: 0, lat: 0, zoom: 1, proj: 'mollweide' }, 1000, 800);
    expect(unproject(F, F.cx + 2.7 * F.k, F.cy - 1.2 * F.k)).toBeNull();
    expect(unproject(F, F.cx + 2.7 * F.k, F.cy)).not.toBeNull();
  });
  it('keeps Mollweide equal-area', () => {
    // Equal steps of sin(latitude) hold equal areas, so the oval's area up to y must grow in step with it.
    const F = makeFrame({ lon: 0, lat: 0, zoom: 1, proj: 'mollweide' }, 1000, 800);
    for (const lat of [0.2, 0.6, 1.0, 1.4]) {
      const y = (F.cy - project(F, 0, lat)![1]) / F.k / Math.SQRT2; // sin(theta)
      const th = Math.asin(y);
      expect((2 * th + Math.sin(2 * th)) / Math.PI).toBeCloseTo(Math.sin(lat), 9);
    }
  });
  it('keeps the disc equal-area', () => {
    // Lambert azimuthal: a point at angle c from the centre sits at radius 2 sin(c/2).
    const v: View = { lon: 0.4, lat: 0.3, zoom: 1, proj: 'azimuthal' };
    const F = makeFrame(v, 1000, 800);
    for (const c of [0.3, 1.2, 2.5, 3.1]) {
      const s = project(F, v.lon, v.lat + c)!; // due north of the centre, over the pole if need be
      expect(Math.hypot(s[0] - F.cx, s[1] - F.cy) / F.k).toBeCloseTo(2 * Math.sin(c / 2), 9);
    }
  });
  it('cycles through every projection', () => {
    let p = PROJECTIONS[0].value;
    const seen = new Set([p]);
    for (let i = 1; i < PROJECTIONS.length; i++) seen.add((p = nextProjection(p)));
    expect(seen.size).toBe(PROJECTIONS.length);
    expect(nextProjection(p)).toBe(PROJECTIONS[0].value);
    expect(new Set(PROJECTIONS.map((x) => x.id)).size).toBe(PROJECTIONS.length);
  });
  it('pans and zooms within limits', () => {
    const F = makeFrame(views[0], 1000, 800);
    const p = panView(views[0], F, 100000, -100000);
    expect(Math.abs(p.lat)).toBeLessThanOrEqual(Math.PI / 2);
    expect(Math.abs(p.lon)).toBeLessThanOrEqual(Math.PI);
    expect(zoomView(views[0], 1e9).zoom).toBe(MAX_ZOOM);
  });
});

describe('the view\u2019s own longitude and latitude', () => {
  it('projectLocal of toLocal is projectXYZ on the maps with edges', () => {
    for (const v of views) {
      if (v.proj === 'globe' || v.proj === 'azimuthal') continue;
      const F = makeFrame(v, 1200, 800);
      for (let i = 0; i < 200; i++) {
        const lon = ((i * 0.37) % 1) * 2 * Math.PI - Math.PI, lat = (((i * 0.61) % 1) - 0.5) * 3;
        const p: [number, number, number] = [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
        const local = toLocal(F, ...p);
        const a = projectXYZ(F, ...p)!, b = projectLocal(F, local[0], local[1]);
        expect(b[0]).toBeCloseTo(a[0], 9);
        expect(b[1]).toBeCloseTo(a[1], 9);
      }
    }
  });
  it('puts the view centre at 0, 0 and a full turn one map width away', () => {
    for (const proj of ['flat', 'mollweide', 'equalearth'] as const) {
      const v: View = { lon: 0.7, lat: -0.4, zoom: 2, proj };
      const F = makeFrame(v, 1000, 700);
      const c = toLocal(F, Math.cos(v.lat) * Math.cos(v.lon), Math.cos(v.lat) * Math.sin(v.lon), Math.sin(v.lat));
      expect(c[0]).toBeCloseTo(0, 9);
      expect(c[1]).toBeCloseTo(0, 9);
      const left = projectLocal(F, -Math.PI, 0.3), right = projectLocal(F, Math.PI, 0.3), beyond = projectLocal(F, 3 * Math.PI, 0.3);
      expect(beyond[0] - right[0]).toBeCloseTo(right[0] - left[0], 6);
      expect(beyond[1]).toBeCloseTo(right[1], 9);
    }
  });
});

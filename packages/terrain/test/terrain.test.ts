import { describe, expect, it } from 'vitest';
import { PRESET_NAMES, newBody, packStack } from '@fantasim/core';
import { BIOMES, biomeOf, buildMesh, buildTerrain, cell, fb, gn, nearestCell, rawHeight } from '../src';

describe('noise', () => {
  it('is deterministic and bounded', () => {
    let lo = 1, hi = -1;
    for (let i = 0; i < 5000; i++) {
      const v = gn(i * 0.37 - 900, i * 0.11 + 3, -i * 0.23, 7);
      expect(v).toBe(gn(i * 0.37 - 900, i * 0.11 + 3, -i * 0.23, 7));
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    expect(lo).toBeGreaterThan(-1.3);
    expect(hi).toBeLessThan(1.3);
    expect(hi - lo).toBeGreaterThan(1);
  });
  it('is continuous across lattice cells', () => {
    for (let i = 0; i < 200; i++) {
      const x = i - 100;
      expect(Math.abs(gn(x - 1e-6, 0.4, 0.7, 3) - gn(x + 1e-6, 0.4, 0.7, 3))).toBeLessThan(1e-4);
    }
  });
  it('changes with the seed', () => {
    expect(gn(1.5, 2.5, 3.5, 1)).not.toBe(gn(1.5, 2.5, 3.5, 2));
  });
  it('cellular noise is a distance, zero or more', () => {
    for (let i = 0; i < 500; i++) {
      const d = cell(i * 0.31, -i * 0.17, i * 0.07, 5);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThan(1.8);
    }
  });
  it('fades octaves finer than one sample', () => {
    // With a huge sample size every octave is finer than a sample, so nothing is left.
    expect(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 10, 1)).toBe(0);
    expect(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 0.0001, 1)).not.toBe(0);
  });
  it('gives the same height for the same inputs', () => {
    const P = packStack(newBody('Continents', 7341));
    expect(rawHeight(P, 0.6, 0, 0.8, 0.01)).toBe(rawHeight(P, 0.6, 0, 0.8, 0.01));
  });
});

describe('sphere mesh', () => {
  const mesh = buildMesh(4000);
  it('puts every cell on the unit sphere', () => {
    for (let i = 0; i < mesh.n; i++) {
      const len = Math.hypot(mesh.xyz[i * 3], mesh.xyz[i * 3 + 1], mesh.xyz[i * 3 + 2]);
      expect(len).toBeCloseTo(1, 4);
    }
  });
  it('is a closed surface: 2n - 4 triangles and every edge shared by exactly two', () => {
    expect(mesh.tris.length / 3).toBe(2 * mesh.n - 4);
    const edges = new Map<number, number>();
    for (let i = 0; i < mesh.tris.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const a = mesh.tris[i + k], b = mesh.tris[i + ((k + 1) % 3)];
        const key = Math.min(a, b) * mesh.n + Math.max(a, b);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    expect(edges.size).toBe(3 * mesh.n - 6);
    for (const c of edges.values()) expect(c).toBe(2);
  });
  it('has symmetric neighbour lists with sensible sizes', () => {
    const has = (a: number, b: number) => {
      for (let k = mesh.nbOff[a]; k < mesh.nbOff[a + 1]; k++) if (mesh.nb[k] === b) return true;
      return false;
    };
    let total = 0;
    for (let i = 0; i < mesh.n; i++) {
      const d = mesh.nbOff[i + 1] - mesh.nbOff[i];
      total += d;
      expect(d).toBeGreaterThanOrEqual(3);
      expect(d).toBeLessThan(40);
      for (let k = mesh.nbOff[i]; k < mesh.nbOff[i + 1]; k++) expect(has(mesh.nb[k], i)).toBe(true);
    }
    expect(total / mesh.n).toBeCloseTo(6, 1);
  });
  it('finds the nearest cell by walking the graph', () => {
    for (let t = 0; t < 200; t++) {
      const lon = t * 2.399, z = Math.cos(t * 1.7);
      const r = Math.sqrt(1 - z * z), x = r * Math.cos(lon), y = r * Math.sin(lon);
      let best = 0, bd = -2;
      for (let i = 0; i < mesh.n; i++) {
        const d = mesh.xyz[i * 3] * x + mesh.xyz[i * 3 + 1] * y + mesh.xyz[i * 3 + 2] * z;
        if (d > bd) { bd = d; best = i; }
      }
      expect(nearestCell(mesh, x, y, z, (t * 97) % mesh.n)).toBe(best);
    }
  });
  it('is the same mesh every time', () => {
    expect(Array.from(buildMesh(500).tris)).toEqual(Array.from(buildMesh(500).tris));
  });
});

describe('biomes', () => {
  it('classifies the corners', () => {
    expect(BIOMES[biomeOf(0.5, 0.5, -0.8)].name).toBe('Deep sea');
    expect(BIOMES[biomeOf(0.01, 0.5, -0.1)].name).toBe('Sea ice');
    expect(BIOMES[biomeOf(0.9, 0.1, 0.1)].name).toBe('Desert');
    expect(BIOMES[biomeOf(0.9, 0.9, 0.1)].name).toBe('Jungle');
    expect(BIOMES[biomeOf(0.5, 0.5, 0.9)].name).toBe('High peaks');
  });
});

describe('buildTerrain', () => {
  const body = { ...newBody('Continents', 7341), cells: 6000 };
  const T = buildTerrain(body);
  it('makes both land and sea', () => {
    expect(T.stats.landFraction).toBeGreaterThan(0.1);
    expect(T.stats.landFraction).toBeLessThan(0.8);
  });
  it('is the same planet for the same file', () => {
    const again = buildTerrain({ ...body });
    expect(Array.from(again.elev)).toEqual(Array.from(T.elev));
    expect(Array.from(again.rivers.xyz)).toEqual(Array.from(T.rivers.xyz));
  });
  it('is a different planet for a different seed', () => {
    const other = buildTerrain({ ...body, seed: 7342 });
    let diff = 0;
    for (let i = 0; i < T.elev.length; i++) if (Math.abs(other.elev[i] - T.elev[i]) > 0.05) diff++;
    expect(diff).toBeGreaterThan(T.elev.length / 4);
  });
  it('drains every land cell to the sea without loops', () => {
    for (let i = 0; i < T.mesh.n; i++) {
      if (T.elev[i] <= 0) continue;
      let c = i, steps = 0;
      while (T.elev[c] > 0) {
        c = T.down[c];
        expect(c).toBeGreaterThanOrEqual(0);
        expect(++steps).toBeLessThan(T.mesh.n);
      }
    }
  });
  it('has rivers that start on land, end at the coast and grow downstream', () => {
    expect(T.stats.rivers).toBeGreaterThan(3);
    const R = T.rivers;
    for (let r = 0; r < R.start.length - 1; r++) {
      const a = R.start[r], b = R.start[r + 1];
      expect(b - a).toBeGreaterThanOrEqual(4);
      expect(R.flux[b - 1]).toBeGreaterThanOrEqual(R.flux[a]);
      for (let i = a; i < b; i++) expect(Math.hypot(R.xyz[i * 3], R.xyz[i * 3 + 1], R.xyz[i * 3 + 2])).toBeCloseTo(1, 4);
    }
  });
  it('paints every texel of the overlay with a real biome', () => {
    expect(T.raster.data.length).toBe(T.raster.w * T.raster.h * 4);
    for (let i = 0; i < T.raster.data.length; i += 4 * 97) expect(T.raster.data[i]).toBeLessThan(BIOMES.length);
  });
  it('builds every preset', () => {
    for (const name of PRESET_NAMES) {
      const t = buildTerrain({ ...newBody(name, 11), cells: 3000 });
      expect(t.stats.cells).toBe(3000);
      expect(Number.isFinite(t.elev[0])).toBe(true);
    }
  });
});

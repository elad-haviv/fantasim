import { describe, expect, it } from 'vitest';
import {
  BLEND_MODES, DISTORT_REACH, GENERATOR_VERSION, MASKS, NOISE_TYPES, PICTURE_PATTERN, PRESET_NAMES, canMaskBy, currentBody, maskRefusal, greyToUrl, makeLayer, newBody, packStack, parseWorld, withSky as setSky,
  type Layer,
} from '@fantasim/core';
import golden from './golden-terrain-2.json';
import {
  BIOMES, biomeOf, blendHeight, buildMesh, buildTerrain, cell, elevation, fb, gn, imageValue, layerValue, maskValue, moisture, nearestCell, rawHeight, temperature,
} from '../src';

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
  it('fades octaves finer than one sample, but never a pattern\'s first octave', () => {
    // Fine grain (kind 0): with a huge sample size every octave is finer than a sample, so nothing is left.
    expect(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 10, 0)).toBe(0);
    expect(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 0.0001, 0)).not.toBe(0);
    // A layer's pattern (kinds 1 to 4) keeps its first octave however coarse the samples: what is left is that octave alone.
    for (const kind of [1, 2, 3, 4]) {
      const coarse = fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 10, kind);
      expect(coarse).not.toBe(0);
      expect(coarse).toBeCloseTo(fb(0.3, 0.4, 0.5, 1, 0.5, 2, 1, 0.0001, kind) / (1 + 0.5 + 0.25 + 0.125 + 0.0625 + 0.03125), 12);
    }
    // Fine samples: all six octaves are there, and fine grain is plain FBM.
    expect(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 0.0001, 0)).toBe(fb(0.3, 0.4, 0.5, 6, 0.5, 2, 1, 0.0001, 1));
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

/** The points the golden heights were taken at. */
const goldenPoint = (t: number): [number, number, number] => {
  const lon = t * 2.399, z = Math.cos(t * 1.7 + 0.3);
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(lon), r * Math.sin(lon), z];
};
const pt = (lonDeg: number, latDeg: number): [number, number, number] => {
  const lon = (lonDeg * Math.PI) / 180, lat = (latDeg * Math.PI) / 180;
  return [Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat)];
};
const bodyOf = (stack: Layer[]) => ({ ...newBody('Continents', 7341), stack });
/** Height from the stack alone, without the fine grain rawHeight adds on top of every planet. */
const PX = 100; // a sample so coarse that every noise octave, and the grain, fades to nothing
const flat = (v: number, over: Partial<Layer> = {}) => makeLayer({ type: 'solid', blend: 'replace', op: 1, offset: v * 2 - 2, ...over });

describe('the generator version', () => {
  it('gives exactly the heights recorded for it, on any machine', () => {
    // golden-terrain-2.json holds heights of every preset as generator terrain-2 makes them. They come from the CPU
    // alone, so they do not depend on the graphics card. A change that moves them needs a new GENERATOR_VERSION and
    // a new golden file under that name.
    expect(golden.generator).toBe(GENERATOR_VERSION);
    expect(Object.keys(golden.heights)).toEqual(PRESET_NAMES);
    for (const [name, heights] of Object.entries(golden.heights)) {
      const P = packStack(newBody(name, 7341));
      heights.forEach((h, t) => expect(rawHeight(P, ...goldenPoint(t), 0.01)).toBe(h));
    }
  });
});

describe('fixes that came with generator terrain-2', () => {
  const landShare = (body: ReturnType<typeof newBody>) => buildTerrain(body).stats.landFraction;
  const one = (over: Partial<Layer>, cells = 10000) =>
    ({ ...newBody('Continents', 7341), sea: 0.51, cells, stack: [makeLayer({ op: 1, warp: 0, ...over })] });
  it('finds land at a large feature size on a small mesh, as the map does', () => {
    // Feature size 15 on 10,000 cells used to fade every octave away and leave 0% land.
    const coarse = landShare(one({ type: 'fbm', scale: 15 }, 10000));
    const fine = landShare(one({ type: 'fbm', scale: 15 }, 80000));
    expect(coarse).toBeGreaterThan(0.35);
    expect(coarse).toBeLessThan(0.6);
    expect(Math.abs(coarse - fine)).toBeLessThan(0.05);
  });
  it('gives every fractal pattern a picture at thumbnail size', () => {
    // A thumbnail is 64 samples round the world. The pattern must still vary there, not sit at mid grey.
    for (const type of ['fbm', 'ridged', 'billow', 'turbulence'] as const) {
      const P = packStack(one({ type, scale: 9 }));
      let lo = 1, hi = -1;
      for (let t = 0; t < 200; t++) {
        const v = layerValue(P, 0, ...goldenPoint(t), (2 * Math.PI) / 64);
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      expect(hi - lo).toBeGreaterThan(0.3);
    }
  });
  it('makes a planet with no layers, or none switched on, a smooth ball under the sea', () => {
    const none = { ...newBody('Continents', 7341), stack: [] as Layer[] };
    const muted = { ...newBody('Continents', 7341), stack: newBody('Continents', 7341).stack.map((l) => ({ ...l, mute: true })) };
    const colourOnly = { ...newBody('Continents', 7341), stack: [makeLayer({ role: 'colour' }), makeLayer({ role: 'distort', op: 0.5 })] };
    for (const body of [none, muted, colourOnly]) {
      const P = packStack(body);
      // Fine samples, where the grain is at its strongest.
      for (let t = 0; t < 50; t++) expect(rawHeight(P, ...goldenPoint(t), 0.0005)).toBe(0.5);
      expect(landShare({ ...body, cells: 3000 })).toBe(0);
    }
  });
  it('adds the fine grain only where a layer has shaped the land', () => {
    const P = packStack(bodyOf([makeLayer({ type: 'solid', op: 0.5, mask: 'north' })]));
    expect(rawHeight(P, ...pt(10, -60), 0.0005)).toBe(0.5); // masked out: untouched
    const h = rawHeight(P, ...pt(10, 60), 0.0005);
    expect(h).not.toBe(0.75);
    expect(h).toBeCloseTo(0.75, 1);
  });
  it('shows a soloed inland layer everywhere, since there is no land under it to be inland of', () => {
    const body = newBody('Continents', 7341);
    expect(body.stack[1].mask).toBe('inland');
    const solo = { ...body, cells: 5000, stack: body.stack.map((l, i) => ({ ...l, solo: i === 1 })) };
    const P = packStack(solo);
    expect(P.c[4 + 1]).toBe(0); // packed as no mask
    expect(maskValue(P, 1, ...pt(0, 0), 0.5, 0.01)).toBe(1);
    expect(landShare(solo)).toBeGreaterThan(0.2);
    // Not soloed, it is still an inland mask.
    expect(packStack(body).c[4 + 1]).toBe(MASKS.indexOf('inland'));
  });
  it('centres billow and turbulence: a single layer gives about as much land as FBM', () => {
    for (const type of ['fbm', 'billow', 'turbulence'] as const) {
      const share = landShare(one({ type, scale: 3 }, 20000));
      expect(share).toBeGreaterThan(0.38);
      expect(share).toBeLessThan(0.52);
    }
  });
  it('keeps elevation finite when the sea level is 1', () => {
    const P = packStack({ ...newBody('Continents', 7341), sea: 1, curve: 4 });
    for (const h of [0, 0.5, 0.999, 1, 1.0001, 1.5, 3]) {
      const e = elevation(P, h);
      expect(Number.isFinite(e)).toBe(true);
      expect(e).toBeGreaterThanOrEqual(-1);
      expect(e).toBeLessThanOrEqual(1);
    }
    expect(elevation(P, 1)).toBe(0);
    // The height itself never passes 1, grain included, so at sea level 1 nothing is land however finely it is sampled.
    const full = packStack({ ...newBody('Continents', 7341), sea: 1, stack: [makeLayer({ type: 'fbm', op: 1, scale: 64, oct: 10, offset: 1, contrast: 4 })] });
    let top = 0;
    for (let t = 0; t < 300; t++) top = Math.max(top, rawHeight(full, ...goldenPoint(t), 0.0005));
    expect(top).toBe(1);
    // An ordinary sea level is untouched by the guard.
    const Q = packStack({ ...newBody('Continents', 7341), sea: 0.5, curve: 1 });
    expect(elevation(Q, 0.75)).toBeCloseTo(0.5, 12);
  });
});

describe('layers from before the wider toolkit', () => {
  it('pack to the same numbers from an old file', () => {
    const P = packStack(currentBody(parseWorld(golden.file)));
    // The lists are longer now (more layers fit), but the old layers sit in the same places with the same values.
    expect(Array.from(P.a.slice(0, golden.a.length))).toEqual(golden.a);
    expect(Array.from(P.b.slice(0, golden.b.length))).toEqual(golden.b);
    expect(Array.from(P.c.slice(0, golden.c.length))).toEqual(golden.c);
    for (let i = 0; i < P.n; i++) expect(Array.from(P.d.slice(i * 4, i * 4 + 4))).toEqual([0, 0, 4, 0]);
    expect(P.colours).toBe(0);
    expect(P.images).toEqual([]);
  });
  it('keep their places in the lists the generator reads by number', () => {
    expect(NOISE_TYPES.slice(0, 8)).toEqual(['perlin', 'fbm', 'ridged', 'billow', 'turbulence', 'cellular', 'gradient', 'solid']);
    expect(BLEND_MODES.slice(0, 7)).toEqual(['add', 'subtract', 'multiply', 'max', 'min', 'screen', 'overlay']);
    expect(MASKS.slice(0, 6)).toEqual(['none', 'equator', 'poles', 'inland', 'north', 'south']);
  });
});

describe('blend modes', () => {
  const B = (name: (typeof BLEND_MODES)[number]) => BLEND_MODES.indexOf(name);
  it('does nothing at zero strength, whatever the blend', () => {
    for (let b = 0; b < BLEND_MODES.length; b++) expect(blendHeight(b, 0.37, 0.6, 0)).toBeCloseTo(0.37, 12);
  });
  it('works out each blend at full strength', () => {
    const h = 0.6, v = 0.4, u = 0.7; // u is v moved to 0..1
    expect(blendHeight(B('add'), h, v, 1)).toBeCloseTo(0.8);
    expect(blendHeight(B('subtract'), h, v, 1)).toBeCloseTo(0.25);
    expect(blendHeight(B('multiply'), h, v, 1)).toBeCloseTo(0.42);
    expect(blendHeight(B('max'), h, v, 1)).toBeCloseTo(0.7);
    expect(blendHeight(B('min'), h, v, 1)).toBeCloseTo(0.6);
    expect(blendHeight(B('screen'), h, v, 1)).toBeCloseTo(0.88);
    expect(blendHeight(B('overlay'), h, v, 1)).toBeCloseTo(1 - 2 * 0.4 * 0.3);
    expect(blendHeight(B('overlay'), 0.3, v, 1)).toBeCloseTo(2 * 0.3 * u);
    expect(blendHeight(B('replace'), h, v, 1)).toBeCloseTo(0.7);
    expect(blendHeight(B('replace'), h, v, 0.5)).toBeCloseTo(0.65); // the average
    expect(blendHeight(B('difference'), h, v, 1)).toBeCloseTo(0.1);
    expect(blendHeight(B('exclusion'), h, v, 1)).toBeCloseTo(0.6 + 0.7 - 2 * 0.42);
    expect(blendHeight(B('hardlight'), h, v, 1)).toBeCloseTo(1 - 2 * 0.4 * 0.3);
    expect(blendHeight(B('hardlight'), h, -0.4, 1)).toBeCloseTo(2 * 0.6 * 0.3);
    expect(blendHeight(B('softlight'), h, v, 1)).toBeCloseTo((1 - 1.4) * 0.36 + 1.4 * 0.6);
    expect(blendHeight(B('softlight'), h, 0, 1)).toBeCloseTo(h); // mid grey leaves the land alone
    expect(blendHeight(B('divide'), 0.3, v, 1)).toBeCloseTo(0.3 / 0.7);
    expect(blendHeight(B('divide'), h, -1, 1)).toBe(1); // never past the top
  });
  it('reaches the height through the stack for every blend', () => {
    for (const blend of BLEND_MODES) {
      const P = packStack(bodyOf([flat(0.6), makeLayer({ type: 'solid', blend, op: 0.8, offset: -0.6 })]));
      expect(rawHeight(P, ...pt(10, 20), PX)).toBeCloseTo(blendHeight(BLEND_MODES.indexOf(blend), 0.6, 0.4, 0.8), 6);
    }
  });
});

describe('gradients', () => {
  it('round a point: highest at the centre, lowest at the edge of its reach and beyond', () => {
    const P = packStack(bodyOf([makeLayer({ type: 'radial', gLon: 40, gLat: 30, gRadius: 50 })]));
    expect(layerValue(P, 0, ...pt(40, 30), PX)).toBeCloseTo(1, 5);
    expect(layerValue(P, 0, ...pt(40, 55), PX)).toBeCloseTo(0, 5); // half way: 25 of 50 degrees
    expect(layerValue(P, 0, ...pt(40, 80), PX)).toBeCloseTo(-1, 5);
    expect(layerValue(P, 0, ...pt(-140, -30), PX)).toBe(-1);
    // It is round: the same value at the same distance in any direction.
    expect(layerValue(P, 0, ...pt(40, 10), PX)).toBeCloseTo(layerValue(P, 0, ...pt(40, 50), PX), 5);
    let last = 2;
    for (let d = 0; d <= 50; d += 5) {
      const v = layerValue(P, 0, ...pt(40, 30 + d), PX);
      expect(v).toBeLessThan(last);
      last = v;
    }
  });
  it('across the world: 1 at the chosen point, -1 on the far side, 0 a quarter turn away', () => {
    const P = packStack(bodyOf([makeLayer({ type: 'linear', gLon: -60, gLat: 20 })]));
    expect(layerValue(P, 0, ...pt(-60, 20), PX)).toBeCloseTo(1, 5);
    expect(layerValue(P, 0, ...pt(120, -20), PX)).toBeCloseTo(-1, 5);
    expect(layerValue(P, 0, ...pt(30, 0), PX)).toBeCloseTo(0, 5);
  });
  it('take contrast and offset like any pattern', () => {
    const P = packStack(bodyOf([makeLayer({ type: 'linear', gLon: 0, gLat: 90, contrast: 2, offset: 0.25 })]));
    expect(layerValue(P, 0, ...pt(0, 0), PX)).toBeCloseTo(0.5, 5);
    expect(layerValue(P, 0, ...pt(0, 90), PX)).toBe(1);
  });
  it('still has the equator-to-poles gradient and the flat value', () => {
    const P = packStack(bodyOf([makeLayer({ type: 'gradient' }), makeLayer({ type: 'solid' })]));
    expect(layerValue(P, 0, ...pt(0, 0), PX)).toBeCloseTo(1);
    expect(layerValue(P, 0, ...pt(0, 30), PX)).toBeCloseTo(0);
    expect(layerValue(P, 1, ...pt(7, 7), PX)).toBe(1);
  });
});

describe('masks', () => {
  const at = pt(25, 40);
  it('by another layer: bright lets the layer through, dark keeps it out, even when that layer is switched off', () => {
    const maskLayer = makeLayer({ type: 'linear', gLon: 0, gLat: 90, mute: true });
    const P = packStack(bodyOf([maskLayer, flat(0.5), makeLayer({ type: 'solid', op: 0.4, mask: 'layer', maskLayer: 0 })]));
    const north = pt(0, 90), south = pt(0, -90), equator = pt(50, 0);
    expect(maskValue(P, 2, ...north, 0.5, PX)).toBeCloseTo(1);
    expect(maskValue(P, 2, ...south, 0.5, PX)).toBeCloseTo(0);
    expect(maskValue(P, 2, ...equator, 0.5, PX)).toBeCloseTo(0.5);
    expect(rawHeight(P, ...north, PX)).toBeCloseTo(0.7);
    expect(rawHeight(P, ...equator, PX)).toBeCloseTo(0.6);
    expect(rawHeight(P, ...south, PX)).toBeCloseTo(0.5);
  });
  it('turned round: the layer acts where the mask kept it out', () => {
    for (const mask of MASKS) {
      if (mask === 'none') continue;
      const stack = (maskInv: boolean) => [makeLayer({ type: 'radial', mute: true }), makeLayer({ type: 'solid', mask, maskLayer: mask === 'layer' ? 0 : -1, maskInv })];
      const a = maskValue(packStack(bodyOf(stack(false))), 1, ...at, 0.55, PX);
      const b = maskValue(packStack(bodyOf(stack(true))), 1, ...at, 0.55, PX);
      expect(a + b).toBeCloseTo(1, 6);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
    }
  });
  it('leaves an unmasked layer whole, turned round or not', () => {
    const P = packStack(bodyOf([makeLayer({ maskInv: true })]));
    expect(maskValue(P, 0, ...at, 0.5, PX)).toBe(1);
  });
});

describe('distorters', () => {
  // A step from low to high across the equator, sharp enough to see where it has been moved to.
  const step = makeLayer({ type: 'linear', gLon: 0, gLat: 90, blend: 'replace', op: 1, contrast: 4 });
  const push = (over: Partial<Layer> = {}) => makeLayer({ role: 'distort', type: 'solid', op: 0.5, ...over });
  const here = pt(30, 5);
  /** Where a flat distorter of the given strength sends `here`: every axis pushed by the same amount. */
  const pushed = (op: number): [number, number, number] => {
    const q = here.map((v) => v + op * DISTORT_REACH);
    const len = Math.hypot(...q);
    return [q[0] / len, q[1] / len, q[2] / len];
  };
  const stepAt = (p: [number, number, number]) => rawHeight(packStack(bodyOf([step])), ...p, PX);

  it('adds no height itself', () => {
    expect(rawHeight(packStack(bodyOf([push()])), ...here, PX)).toBe(0.5);
  });
  it('moves the place the layers after it are read at', () => {
    expect(rawHeight(packStack(bodyOf([push(), step])), ...here, PX)).toBeCloseTo(stepAt(pushed(0.5)), 10);
    expect(stepAt(pushed(0.5))).not.toBeCloseTo(stepAt(here), 2);
  });
  it('does not bend the layers before it', () => {
    expect(rawHeight(packStack(bodyOf([step, push()])), ...here, PX)).toBe(stepAt(here));
  });
  it('does nothing when switched off or at zero strength', () => {
    expect(rawHeight(packStack(bodyOf([push({ mute: true }), step])), ...here, PX)).toBe(stepAt(here));
    expect(rawHeight(packStack(bodyOf([push({ op: 0 }), step])), ...here, PX)).toBe(stepAt(here));
  });
  it('can bend only the next layer', () => {
    // Taken away rather than added: the step is already at the top, and a height never passes 1.
    const add = makeLayer({ type: 'linear', gLon: 0, gLat: 90, blend: 'subtract', op: 0.2 });
    const one = (p: [number, number, number]) => rawHeight(packStack(bodyOf([add])), ...p, PX) - 0.5;
    const next = rawHeight(packStack(bodyOf([push({ reach: 'next' }), step, add])), ...here, PX);
    expect(next).toBeCloseTo(stepAt(pushed(0.5)) + one(here), 10);
    const all = rawHeight(packStack(bodyOf([push({ reach: 'all' }), step, add])), ...here, PX);
    expect(all).toBeCloseTo(stepAt(pushed(0.5)) + one(pushed(0.5)), 10);
  });
  it('is held back by its mask', () => {
    // The southern-half mask is 0 well north of the equator, so the distorter does nothing there.
    const north = pt(30, 40);
    const P = packStack(bodyOf([push({ mask: 'south' }), step]));
    expect(rawHeight(P, ...north, PX)).toBe(rawHeight(packStack(bodyOf([step])), ...north, PX));
  });
  it('bends with a noise pattern, and keeps the planet the same for the same file', () => {
    const stack = [makeLayer({ role: 'distort', type: 'fbm', op: 0.6, scale: 2 }), makeLayer({ type: 'ridged', op: 0.8 })];
    const bent = packStack(bodyOf(stack)), plain = packStack(bodyOf([stack[1]]));
    let moved = 0;
    for (let t = 0; t < 50; t++) {
      const p = goldenPoint(t);
      const h = rawHeight(bent, ...p, 0.01);
      expect(h).toBe(rawHeight(bent, ...p, 0.01));
      expect(Number.isFinite(h)).toBe(true);
      if (Math.abs(h - rawHeight(plain, ...p, 0.01)) > 0.01) moved++;
    }
    expect(moved).toBeGreaterThan(25);
  });
});

describe('height images', () => {
  // 4 wide, 2 high. Top row (north): 0, 80, 160, 240. Bottom row (south): 255, 255, 255, 255.
  const data = Uint8Array.from([0, 80, 160, 240, 255, 255, 255, 255]);
  const image = { kind: 'height' as const, w: 4, h: 2, url: greyToUrl(data) };
  const P = packStack(bodyOf([makeLayer({ type: 'image', blend: 'replace', op: 1, image })]));
  const img = P.images[0] as Parameters<typeof imageValue>[0];
  // Texel centres: longitudes -135, -45, 45, 135; latitudes 45 (top row) and -45.
  it('reads a texel centre exactly', () => {
    expect(imageValue(img, ...pt(-135, 45))).toBeCloseTo(0, 6);
    expect(imageValue(img, ...pt(-45, 45))).toBeCloseTo(80 / 255, 6);
    expect(imageValue(img, ...pt(45, 45))).toBeCloseTo(160 / 255, 6);
    expect(imageValue(img, ...pt(135, -45))).toBeCloseTo(1, 6);
  });
  it('blends between texels', () => {
    expect(imageValue(img, ...pt(0, 45))).toBeCloseTo(120 / 255, 6);
    expect(imageValue(img, ...pt(-45, 0))).toBeCloseTo((80 + 255) / 2 / 255, 6);
  });
  it('wraps round from east to west and stops at the poles', () => {
    // Half way between the last column (240) and the first (0), on the far side of the world.
    expect(imageValue(img, ...pt(179.999, 45))).toBeCloseTo(120 / 255, 3);
    expect(imageValue(img, ...pt(-179.999, 45))).toBeCloseTo(120 / 255, 3);
    expect(imageValue(img, ...pt(-135, 89.9))).toBeCloseTo(0, 6);
    expect(imageValue(img, ...pt(10, -89.9))).toBeCloseTo(1, 6);
  });
  it('sets the height of the land: black is low, white is high', () => {
    expect(layerValue(P, 0, ...pt(-135, 45), PX)).toBeCloseTo(-1, 6);
    expect(rawHeight(P, ...pt(-135, 45), PX)).toBeCloseTo(0, 6);
    expect(rawHeight(P, ...pt(45, 45), PX)).toBeCloseTo(160 / 255, 6);
    expect(rawHeight(P, ...pt(45, -45), PX)).toBeCloseTo(1, 6);
  });
  it('is flat when the picture is missing', () => {
    const none = packStack(bodyOf([makeLayer({ type: 'image', blend: 'replace', op: 1 })]));
    expect(layerValue(none, 0, ...pt(3, 4), PX)).toBe(0);
    expect(rawHeight(none, ...pt(3, 4), PX)).toBe(0.5);
  });
  it('reaches the cells the worker builds, through a file', () => {
    // North half black, south half white: with the sea at half height, land is the southern half.
    const half = Uint8Array.from({ length: 16 * 8 }, (_, i) => (i < 64 ? 0 : 255));
    const body = { ...bodyOf([makeLayer({ type: 'image', blend: 'replace', op: 1, image: { kind: 'height', w: 16, h: 8, url: greyToUrl(half) } })]), cells: 3000 };
    const world = { format: 'fantasim', formatVersion: 1, systems: [{ bodies: [body] }] };
    const T = buildTerrain(currentBody(parseWorld(JSON.stringify(world))));
    let wrong = 0;
    for (let i = 0; i < T.mesh.n; i++) {
      const z = T.mesh.xyz[i * 3 + 2];
      if (Math.abs(z) > 0.3 && T.elev[i] > 0 !== z < 0) wrong++;
    }
    expect(wrong).toBe(0);
    expect(T.stats.landFraction).toBeGreaterThan(0.4);
    expect(T.stats.landFraction).toBeLessThan(0.6);
  });
});

describe('colour layers', () => {
  it('never change the height', () => {
    const base = newBody('Continents', 7341);
    const withColour = { ...base, stack: [makeLayer({ role: 'colour', colourBy: 'pattern', op: 1 }), ...base.stack, makeLayer({ role: 'colour', op: 1 })] };
    const A = packStack(base), B = packStack(withColour);
    for (let t = 0; t < 12; t++) expect(rawHeight(B, ...goldenPoint(t), 0.01)).toBe(rawHeight(A, ...goldenPoint(t), 0.01));
  });
});

describe('the sky and the climate', () => {
  const base = newBody('Continents', 7341);
  const withSky = (patch: Partial<typeof base.sky>) => packStack(setSky(base, patch));
  const pts = Array.from({ length: 400 }, (_, t) => goldenPoint(t));
  const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

  it('an Earth-like day, year and tilt leave the climate exactly as it was before they were read', () => {
    const P = withSky({});
    expect([P.flat, P.bands, P.dry, P.swing, P.harsh, P.pre]).toEqual([0, 6, 0, 0, 0, 0]);
    const cl = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
    for (const [x, y, z] of pts) {
      for (const e of [-0.4, 0, 0.1, 0.7]) {
        // The formulas of generator terrain-2, as they stood.
        const t = cl(1.03 - Math.pow(Math.abs(z), 1.3) * (1.3 - P.tilt * 0.45) - Math.max(e, 0) * 0.55 + P.temp + gn(x * 3 + 9, y * 3 + 9, z * 3 + 9, 91) * 0.07, 0, 1);
        expect(temperature(P, x, y, z, e)).toBe(t);
        const n = fb(x * 2.3 + 5, y * 2.3 + 5, z * 2.3 + 5, 5, 0.5, 2, ((P.seed | 0) + 77) >>> 0, 2.3 * 0.01, 1) * 1.6 * 0.5 + 0.5;
        const band = 0.5 + 0.4 * Math.cos(Math.asin(cl(z, -1, 1)) * 6);
        expect(moisture(P, x, y, z, 0.01, e)).toBe(cl(n + (band - n) * 0.4 + P.wet, 0, 1));
      }
    }
  });
  it('a tilt past 60 degrees keeps changing the climate: the poles warm and the equator cools, step by step to 90', () => {
    const pole = pt(10, 88), equator = pt(10, 0);
    let lastPole = -1, lastEq = 2;
    for (const tiltDeg of [60, 65, 70, 75, 80, 85, 90]) {
      // The body's tilt input stops at 60 degrees; the sky carries the rest.
      const P = withSky({ tiltDeg });
      const tp = temperature(P, ...pole, -0.2), te = temperature(P, ...equator, -0.2);
      expect(tp).toBeGreaterThan(lastPole);
      expect(te).toBeLessThan(lastEq);
      lastPole = tp;
      lastEq = te;
    }
    // At 90 degrees the poles are the warm end.
    expect(lastPole).toBeGreaterThan(lastEq);
    // Up to 60 degrees nothing is added.
    expect(withSky({ tiltDeg: 60 }).flat).toBe(0);
  });
  it('a long day dries the high inland and cools the land; a short day makes more, narrower belts of rain', () => {
    const still = withSky({}), slow = withSky({ dayHours: 5000 }), fast = withSky({ dayHours: 4 });
    const inland = pts.map((p) => moisture(slow, ...p, 0.01, 0.5) - moisture(slow, ...p, 0.01, 0));
    expect(Math.max(...inland)).toBeLessThanOrEqual(0);
    expect(mean(inland)).toBeLessThan(-0.05);
    expect(mean(pts.map((p) => temperature(slow, ...p, 0.2)))).toBeLessThan(mean(pts.map((p) => temperature(still, ...p, 0.2))));
    expect(fast.bands).toBeGreaterThan(still.bands);
    expect(slow.bands).toBeLessThan(still.bands);
    expect(pts.some((p) => moisture(fast, ...p, 0.01, 0.1) !== moisture(still, ...p, 0.01, 0.1))).toBe(true);
  });
  it('a long year is harder on the land away from the equator, more so the steeper the tilt, and not at all with no tilt', () => {
    const north = pt(40, 50);
    const t = (patch: Partial<typeof base.sky>) => temperature(withSky(patch), ...north, 0.05);
    expect(t({ yearDays: 5000 })).toBeLessThan(t({}));
    expect(t({ yearDays: 40 })).toBeGreaterThan(t({}));
    expect(t({ tiltDeg: 0, yearDays: 5000 })).toBe(t({ tiltDeg: 0 }));
    expect(t({ tiltDeg: 45 }) - t({ tiltDeg: 45, yearDays: 5000 })).toBeGreaterThan(t({}) - t({ yearDays: 5000 }));
    // The equator has no seasons to deepen.
    expect(temperature(withSky({ yearDays: 5000 }), ...pt(40, 0), 0.3)).toBe(temperature(withSky({}), ...pt(40, 0), 0.3));
  });
  it('builds a different planet for another day or year, and the same one for the same sky', () => {
    const small = { ...base, cells: 4000 };
    const biomes = (patch: Partial<typeof base.sky>) => Array.from(buildTerrain(setSky(small, patch)).biome).join('');
    const now = biomes({});
    expect(biomes({})).toBe(now);
    expect(biomes({ dayHours: 5000 })).not.toBe(now);
    expect(biomes({ yearDays: 5000 })).not.toBe(now);
    expect(biomes({ tiltDeg: 90 })).not.toBe(biomes({ tiltDeg: 60 }));
  });
});

describe('what a mask by another layer may read', () => {
  const noise = makeLayer({ name: 'Noise' });
  const colourOf = (over: Partial<Layer>) => makeLayer({ role: 'colour', ...over });
  const picture = { kind: 'colour' as const, w: 2, h: 1, url: 'data:image/png;base64,AAAA' };
  it('offers layers with a value of their own and never a plain colour', () => {
    const stack = [
      noise,
      makeLayer({ role: 'distort' }),
      colourOf({ colourBy: 'pattern' }),
      colourOf({ colourBy: 'solid' }),
      colourOf({ colourBy: 'height' }),
      colourOf({ colourBy: 'temperature' }),
      colourOf({ colourBy: 'image', image: picture }),
      colourOf({ colourBy: 'image', image: null }),
      colourOf({ colourBy: 'solid' }),
    ];
    const offered = (i: number) => stack.map((_, j) => canMaskBy(stack, i, j));
    // A layer that shapes the land: other shaping layers and distorters, and a colour layer's pattern.
    expect(offered(0)).toEqual([false, true, true, false, false, false, false, false, false]);
    // A colour layer may also read the brightness of a colour picture.
    expect(offered(8)).toEqual([true, true, true, false, false, false, true, false, false]);
    expect(canMaskBy(stack, 0, -1)).toBe(false);
    expect(canMaskBy(stack, 0, 99)).toBe(false);
    expect(maskRefusal(stack, 0, 3)).toMatch(/one colour/);
    expect(maskRefusal(stack, 0, 6)).toMatch(/colour layers only/);
    expect(maskRefusal(stack, 0, 1)).toBe('');
  });
  it('a mask that points at a layer with nothing to read acts as Everywhere, in the pack and when a file is opened', () => {
    const stack = [colourOf({ colourBy: 'solid', mute: true }), flat(0.5), makeLayer({ type: 'solid', op: 0.4, mask: 'layer', maskLayer: 0 })];
    const P = packStack(bodyOf(stack));
    expect(P.c[2 * 4 + 1]).toBe(0);
    for (let t = 0; t < 20; t++) expect(rawHeight(P, ...goldenPoint(t), PX)).toBeCloseTo(0.7);
    const world = parseWorld(JSON.stringify({ format: 'fantasim', formatVersion: 1, systems: [{ bodies: [{ stack }] }] }));
    expect(currentBody(world).stack[2].mask).toBe('none');
    expect(currentBody(world).stack[2].maskLayer).toBe(-1);
  });
  it('packs a colour picture as its brightness, with no contrast or offset of the unused pattern', () => {
    const P = packStack(bodyOf([colourOf({ colourBy: 'image', image: picture, type: 'ridged', contrast: 3, offset: 0.5 }), colourOf({ colourBy: 'solid', mask: 'layer', maskLayer: 0 })]));
    expect(P.a[0]).toBe(PICTURE_PATTERN);
    expect([P.c[2], P.c[3]]).toEqual([1, 0]);
    expect(P.c[4 + 1]).toBe(MASKS.indexOf('layer'));
    expect(P.d[4 + 1]).toBe(0);
  });
});

describe('solo and inland-only on distorters', () => {
  it('a distorter cannot be soloed: the land stays', () => {
    const body = newBody('Twisted lands', 7341);
    const at = body.stack.findIndex((l) => l.role === 'distort');
    expect(at).toBeGreaterThanOrEqual(0);
    const soloed = { ...body, stack: body.stack.map((l, i) => (i === at ? { ...l, solo: true } : l)) };
    const P = packStack(soloed), Q = packStack(body);
    expect(Array.from(P.a)).toEqual(Array.from(Q.a));
    const world = parseWorld(JSON.stringify({ format: 'fantasim', formatVersion: 1, systems: [{ bodies: [soloed] }] }));
    expect(currentBody(world).stack[at].solo).toBe(false);
  });
  it('an inland-only distorter reads the land without it: it bends the land and leaves the open sea alone', () => {
    const land = makeLayer({ type: 'linear', gLon: 0, gLat: 90, blend: 'replace', op: 1 }); // north high, south low
    const bend = makeLayer({ role: 'distort', type: 'solid', op: 1, mask: 'inland' });
    const body = { ...bodyOf([bend, land]), sea: 0.5 };
    const plain = packStack({ ...body, stack: [land] }), P = packStack(body);
    expect(P.pre).toBe(1);
    expect(plain.pre).toBe(0);
    // Deep in the southern sea nothing moves; well inland the land is read from somewhere else.
    expect(rawHeight(P, ...pt(20, -50), PX)).toBe(rawHeight(plain, ...pt(20, -50), PX));
    expect(rawHeight(P, ...pt(20, 40), PX)).not.toBe(rawHeight(plain, ...pt(20, 40), PX));
    // Switched off, it costs nothing.
    expect(packStack({ ...body, stack: [{ ...bend, mute: true }, land] }).pre).toBe(0);
  });
});

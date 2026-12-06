import { describe, expect, it } from 'vitest';
import { buildMesh, packCellId, rasterizeIds, unpackCellId, nearestCell } from '@fantasim/terrain';
import type { Fields, YearView } from '@fantasim/sim';
import { DATA_W, cellData, dataHeight, ownerColour, popShade, rampAt, RAMPS } from '../src/history/cellData';

describe('cell ids in three bytes', () => {
  it('reads back what was written, past 65,535 too', () => {
    const buf = new Uint8Array(8);
    for (const id of [0, 1, 255, 256, 65535, 65536, 79999, 16777215]) {
      packCellId(id, buf, 4);
      expect(unpackCellId(buf, 4)).toBe(id);
      expect(buf[7]).toBe(255);
    }
    expect(Array.from(buf.subarray(0, 4))).toEqual([0, 0, 0, 0]);
  });
  it('the id raster names the nearest cell under each texel', () => {
    const mesh = buildMesh(400);
    const w = 64, h = 32;
    const ids = rasterizeIds(mesh, w, h);
    expect(ids.length).toBe(w * h * 4);
    const seen = new Set<number>();
    for (let y = 0; y < h; y += 3)
      for (let x = 0; x < w; x += 5) {
        const lat = Math.PI / 2 - ((y + 0.5) / h) * Math.PI, lon = ((x + 0.5) / w) * 2 * Math.PI - Math.PI;
        const id = unpackCellId(ids, (y * w + x) * 4);
        expect(id).toBe(nearestCell(mesh, Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat), 0));
        seen.add(id);
      }
    expect(seen.size).toBeGreaterThan(40);
  });
});

/** Six cells in a row: 0 and 5 sea, 1 to 4 land. Each is a neighbour of the one before and after. */
function world() {
  const n = 6;
  const nbOff = new Uint32Array(n + 1), nb: number[] = [];
  for (let c = 0; c < n; c++) {
    if (c > 0) nb.push(c - 1);
    if (c < n - 1) nb.push(c + 1);
    nbOff[c + 1] = nb.length;
  }
  const fields = {
    land: Uint8Array.from([0, 1, 1, 1, 1, 0]),
    food: Float32Array.from([0, 0.5, 1, 0, 0.01, 0]),
    fish: Float32Array.from([1, 0.5, 0, 0, 0, 0.3]),
  } as unknown as Fields;
  const view = {
    states: [{ idx: 0, hue: 0.1 }, { idx: 300, hue: 0.6 }],
    cultures: [], faiths: [],
    cells: {
      state: Uint16Array.from([0, 1, 1, 301, 0, 0]),
      density: Float32Array.from([0, 0, 40, 9000, 0.4, 0]),
    },
  } as unknown as YearView;
  return { view, fields, nbOff, nb: Uint32Array.from(nb) };
}
const texel = (d: Uint8Array, c: number) => Array.from(d.subarray(c * 4, c * 4 + 4));

describe('cell data for the overlays', () => {
  it('is one texel a cell, in rows of 256', () => {
    expect(dataHeight(1)).toBe(1);
    expect(dataHeight(256)).toBe(1);
    expect(dataHeight(257)).toBe(2);
    expect(dataHeight(40000)).toBe(157);
    expect(cellData('states', world()).length).toBe(DATA_W * 4);
  });
  it('gives each owner its colour and a tag, and nothing to land no one holds', () => {
    const d = cellData('states', world());
    const a = ownerColour(0.1), b = ownerColour(0.6);
    expect(texel(d, 1)).toEqual([...a, 1]);
    expect(texel(d, 2)).toEqual([...a, 1]);
    // The 301st state: the tag wraps round but never to 0, which means "no one".
    expect(texel(d, 3)).toEqual([...b, 1 + (300 % 255)]);
    expect(texel(d, 4)).toEqual([0, 0, 0, 0]);
  });
  it('lets a land overlay reach over the sea cell beside it, so the fill meets the drawn coast', () => {
    const d = cellData('states', world());
    expect(texel(d, 0)).toEqual(texel(d, 1));
    // Cell 5 is sea beside land that no one holds.
    expect(texel(d, 5)).toEqual([0, 0, 0, 0]);
  });
  it('shades people by tens and leaves empty land clear', () => {
    const d = cellData('population', world());
    expect(d[1 * 4 + 3]).toBe(0);
    expect(d[4 * 4 + 3]).toBe(0); // less than one person
    expect(d[2 * 4 + 3]).toBeGreaterThan(0);
    expect(d[3 * 4 + 3]).toBeGreaterThan(d[2 * 4 + 3]);
    expect(texel(d, 3).slice(0, 3)).toEqual(rampAt(RAMPS.population, popShade(9000)));
    expect(popShade(0)).toBe(0);
    expect(popShade(30000)).toBeCloseTo(1);
  });
  it('keeps a land measure off the sea and lets fishing cover it', () => {
    const food = cellData('food', world());
    expect(food[2 * 4 + 3]).toBe(255);
    expect(food[3 * 4 + 3]).toBe(0);
    expect(food[4 * 4 + 3]).toBe(0); // too little to show
    expect(texel(food, 0)).toEqual(texel(food, 1)); // sea beside farmland takes its colour, for the coast
    const fish = cellData('fish', world());
    expect(fish[0 * 4 + 3]).toBe(255);
    expect(fish[5 * 4 + 3]).toBeGreaterThan(0);
    expect(fish[2 * 4 + 3]).toBe(0);
  });
  it('reuses a buffer of the right size and clears it first', () => {
    const w = world();
    const buf = cellData('states', w);
    const again = cellData('food', w, buf);
    expect(again).toBe(buf);
    expect(texel(again, 3)).toEqual([0, 0, 0, 0]);
  });
});

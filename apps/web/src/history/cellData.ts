/**
 * What the map's history overlays show, worked out per cell on the CPU and handed to the GPU as one small texture:
 * one texel for each cell, found through the terrain's cell-id raster. Scrubbing the time bar re-sends only this.
 *
 * A texel is a colour and, in alpha, either how strongly it covers the map (the measured overlays) or a tag for
 * who owns the cell (states, cultures, faiths), so the shader can ink a border where two neighbouring tags differ.
 */
import type { Fields, YearView } from '@fantasim/sim';

export const HISTORY_OVERLAYS = ['states', 'cultures', 'faiths', 'population', 'life', 'food', 'timber', 'ore', 'fish'] as const;
export type HistoryOverlay = (typeof HISTORY_OVERLAYS)[number];
export const isHistoryOverlay = (v: string): v is HistoryOverlay => (HISTORY_OVERLAYS as readonly string[]).includes(v);

/** How the shader lays the texture over the map. */
export type CellMode = 'territory' | 'land' | 'all';

export const OVERLAY_INFO: Record<HistoryOverlay, { label: string; mode: CellMode; title: string }> = {
  states: { label: 'States', mode: 'territory', title: 'States' },
  cultures: { label: 'Cultures', mode: 'territory', title: 'Cultures' },
  faiths: { label: 'Faiths', mode: 'territory', title: 'Faiths' },
  population: { label: 'Population', mode: 'land', title: 'People' },
  life: { label: 'Wild life', mode: 'land', title: 'Wild life' },
  food: { label: 'Farmland', mode: 'land', title: 'Farmland' },
  timber: { label: 'Timber', mode: 'land', title: 'Timber' },
  ore: { label: 'Ore', mode: 'land', title: 'Ore' },
  fish: { label: 'Fishing', mode: 'all', title: 'Fishing' },
};

/** The data texture is this many texels wide; a cell's texel is at (id % width, floor(id / width)). */
export const DATA_W = 256;
export const dataHeight = (cells: number) => Math.max(1, Math.ceil(cells / DATA_W));

export type RGB = [number, number, number];

function hsl(h: number, s: number, l: number): RGB {
  const k = (n: number) => (n + h * 12) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/**
 * The colour of a state, culture or faith, from its stable `hue`. Hues alone run out when twenty realms share a
 * map, so the same number also picks one of three depths of colour: still the same colour after a rerun.
 */
export function ownerColour(hue: number): RGB {
  const h = ((hue % 1) + 1) % 1;
  const depth = Math.floor((((h * 7.31) % 1) + 1) % 1 * 3);
  return hsl(h, [0.52, 0.62, 0.44][depth], [0.47, 0.36, 0.58][depth]);
}

export const css = (c: RGB) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;

/** Colour ramps for the measured overlays, from little to much. They are tuned to read on parchment. */
export const RAMPS: Record<Exclude<HistoryOverlay, 'states' | 'cultures' | 'faiths'>, RGB[]> = {
  population: [[250, 226, 150], [236, 158, 72], [190, 62, 44], [96, 20, 50]],
  life: [[226, 226, 170], [140, 186, 104], [52, 130, 70], [16, 78, 56]],
  food: [[244, 232, 170], [222, 190, 84], [176, 130, 34], [112, 74, 20]],
  timber: [[214, 226, 176], [128, 172, 108], [56, 116, 74], [22, 70, 52]],
  ore: [[224, 214, 226], [170, 140, 186], [112, 78, 146], [60, 36, 96]],
  fish: [[196, 232, 226], [98, 190, 196], [36, 132, 166], [18, 72, 122]],
};

export function rampAt(stops: RGB[], t: number): RGB {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const a = stops[i], b = stops[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f)];
}

/** People in a cell on the population ramp: each step of ten times as many is the same step of colour. */
export const POP_TOP = 30000;
export const popShade = (people: number) => Math.log10(1 + Math.max(0, people)) / Math.log10(1 + POP_TOP);

export interface CellDataInput {
  view: YearView;
  fields: Fields;
  /** The mesh's neighbour lists. */
  nbOff: Uint32Array;
  nb: Uint32Array;
}

/**
 * One RGBA texel per cell for an overlay, in a buffer of `DATA_W` by `dataHeight(cells)` texels.
 *
 * Alpha 0 is a cell the overlay leaves alone. For states, cultures and faiths alpha is a tag from 1 to 255 for the
 * owner; for the measured overlays it is how strongly the colour covers the map.
 *
 * The drawn coast is finer than the cells, so a strip of drawn land can lie on a cell that counts as sea. Overlays
 * that keep to the land give such a sea cell the texel of a land cell beside it, and the fill reaches the coast as
 * drawn; the shader never paints them on the sea itself.
 */
export function cellData(kind: HistoryOverlay, input: CellDataInput, out?: Uint8Array): Uint8Array {
  const { view, fields } = input;
  const n = fields.land.length;
  const size = DATA_W * dataHeight(n) * 4;
  const data = out && out.length === size ? out.fill(0) : new Uint8Array(size);
  const mode = OVERLAY_INFO[kind].mode;
  if (mode === 'territory') {
    const ids = kind === 'states' ? view.cells.state : kind === 'cultures' ? view.cells.culture : view.cells.faith;
    const list = kind === 'states' ? view.states : kind === 'cultures' ? view.cultures : view.faiths;
    const colours = new Map<number, RGB>();
    for (const e of list) colours.set(e.idx, ownerColour(e.hue));
    for (let c = 0; c < n; c++) {
      const v = ids[c];
      if (!v) continue;
      const col = colours.get(v - 1);
      if (!col) continue;
      const o = c * 4;
      data[o] = col[0];
      data[o + 1] = col[1];
      data[o + 2] = col[2];
      data[o + 3] = 1 + ((v - 1) % 255);
    }
  } else {
    const ramp = RAMPS[kind as keyof typeof RAMPS];
    const values = kind === 'population' ? view.cells.density : kind === 'life' ? view.cells.life : fields[kind as 'food' | 'timber' | 'ore' | 'fish'];
    const people = kind === 'population';
    for (let c = 0; c < n; c++) {
      if (mode === 'land' && !fields.land[c]) continue;
      const raw = values[c];
      const t = people ? (raw >= 1 ? popShade(raw) : 0) : raw;
      if (!(t > 0.02)) continue;
      const col = rampAt(ramp, t);
      const o = c * 4;
      data[o] = col[0];
      data[o + 1] = col[1];
      data[o + 2] = col[2];
      // Faint where there is little, solid where there is much.
      data[o + 3] = Math.round(255 * Math.min(1, 0.45 + 0.75 * t));
    }
  }
  if (mode !== 'all') {
    const { nbOff, nb } = input;
    for (let c = 0; c < n; c++) {
      if (fields.land[c] || data[c * 4 + 3]) continue;
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
        const b = nb[k];
        if (!fields.land[b] || !data[b * 4 + 3]) continue;
        data.copyWithin(c * 4, b * 4, b * 4 + 4);
        break;
      }
    }
  }
  return data;
}

import { packStack, type Body } from '@fantasim/core';
import { biomeOf } from './biomes';
import { buildMesh, nearestCell, type SphereMesh } from './mesh';
import { elevation, moisture, rawHeight, temperature } from './noise';
import { buildRivers, type Rivers } from './rivers';

export interface CellRaster {
  w: number;
  h: number;
  /** RGBA per texel of an equirectangular map: biome id, elevation (0..255 for -1..1), unused, 255. */
  data: Uint8Array;
  /**
   * Which cell each texel of a finer equirectangular map belongs to: `iw` by `ih` texels, RGBA, the cell's number in
   * red, green and blue (low byte first; see `packCellId`). Anything known per cell can be drawn through it.
   */
  iw: number;
  ih: number;
  ids: Uint8Array;
}

/** Write a cell's number into three bytes, low byte first, with 255 after them. Room for 16 million cells. */
export function packCellId(id: number, out: Uint8Array, at: number): void {
  out[at] = id & 255;
  out[at + 1] = (id >> 8) & 255;
  out[at + 2] = (id >> 16) & 255;
  out[at + 3] = 255;
}

/** The cell's number read back from the bytes `packCellId` wrote. */
export function unpackCellId(data: Uint8Array, at: number): number {
  return data[at] | (data[at + 1] << 8) | (data[at + 2] << 16);
}

export interface TerrainStats {
  cells: number;
  landCells: number;
  landFraction: number;
  rivers: number;
  /** Count of cells per biome id. */
  biomeCounts: number[];
  ms: number;
}

export interface Terrain {
  mesh: SphereMesh;
  /** Per cell: elevation -1..1 (0 is the shore), temperature 0..1, moisture 0..1, biome id. */
  elev: Float32Array;
  temp: Float32Array;
  moist: Float32Array;
  biome: Uint8Array;
  flux: Float32Array;
  down: Int32Array;
  rivers: Rivers;
  raster: CellRaster;
  stats: TerrainStats;
}

const meshCache = new Map<number, SphereMesh>();
/** The mesh depends only on the cell count, so it is built once and reused across rerolls. */
export function meshFor(n: number): SphereMesh {
  let m = meshCache.get(n);
  if (!m) {
    m = buildMesh(n);
    meshCache.clear();
    meshCache.set(n, m);
  }
  return m;
}

export const ID_RASTER_W = 2048;
export const ID_RASTER_H = 1024;

/** The cell under each texel of an equirectangular grid, packed with `packCellId`. */
export function rasterizeIds(mesh: SphereMesh, w = ID_RASTER_W, h = ID_RASTER_H): Uint8Array {
  const ids = new Uint8Array(w * h * 4);
  let rowStart = 0;
  for (let y = 0; y < h; y++) {
    const lat = Math.PI / 2 - ((y + 0.5) / h) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    let c = rowStart;
    for (let x = 0; x < w; x++) {
      const lon = ((x + 0.5) / w) * 2 * Math.PI - Math.PI;
      c = nearestCell(mesh, cl * Math.cos(lon), cl * Math.sin(lon), sl, c);
      if (x === 0) rowStart = c;
      packCellId(c, ids, (y * w + x) * 4);
    }
  }
  return ids;
}

const idCache = new Map<SphereMesh, Uint8Array>();
/** The id raster depends only on the mesh, so it is worked out once for each mesh and copied from then on. */
function idsFor(mesh: SphereMesh): Uint8Array {
  let ids = idCache.get(mesh);
  if (!ids) {
    ids = rasterizeIds(mesh);
    idCache.clear();
    idCache.set(mesh, ids);
  }
  return ids.slice();
}

/** Paint the cells onto an equirectangular grid, for the GPU to show as an overlay. */
export function rasterize(mesh: SphereMesh, biome: Uint8Array, elev: Float32Array, w = 1024, h = 512): CellRaster {
  const data = new Uint8Array(w * h * 4);
  let rowStart = 0;
  for (let y = 0; y < h; y++) {
    const lat = Math.PI / 2 - ((y + 0.5) / h) * Math.PI;
    const cl = Math.cos(lat), sl = Math.sin(lat);
    let c = rowStart;
    for (let x = 0; x < w; x++) {
      const lon = ((x + 0.5) / w) * 2 * Math.PI - Math.PI;
      c = nearestCell(mesh, cl * Math.cos(lon), cl * Math.sin(lon), sl, c);
      if (x === 0) rowStart = c;
      const o = (y * w + x) * 4;
      data[o] = biome[c];
      data[o + 1] = Math.round((elev[c] * 0.5 + 0.5) * 255);
      data[o + 3] = 255;
    }
  }
  return { w, h, data, iw: ID_RASTER_W, ih: ID_RASTER_H, ids: idsFor(mesh) };
}

/** The real planet: every cell's height, climate, biome and drainage, computed from the world file's inputs. */
export function buildTerrain(body: Body): Terrain {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const mesh = meshFor(body.cells);
  const P = packStack(body);
  const { n, xyz, spacing } = mesh;
  const elev = new Float32Array(n), temp = new Float32Array(n), moist = new Float32Array(n);
  const biome = new Uint8Array(n);
  const biomeCounts = new Array<number>(16).fill(0);
  let land = 0;
  for (let i = 0; i < n; i++) {
    const x = xyz[i * 3], y = xyz[i * 3 + 1], z = xyz[i * 3 + 2];
    const e = elevation(P, rawHeight(P, x, y, z, spacing));
    const t = temperature(P, x, y, z, e);
    const m = moisture(P, x, y, z, spacing, e);
    elev[i] = e;
    temp[i] = t;
    moist[i] = m;
    const b = biomeOf(t, m, e);
    biome[i] = b;
    biomeCounts[b]++;
    if (e > 0) land++;
  }
  // A river ends where the map draws the coast: the first place between its last land cell and the sea cell where
  // the height drops under the sea, found on the height function itself with samples far finer than a cell (as the
  // map sees it when zoomed in), not half way between two cell centres.
  const fine = spacing / 16;
  const shore = (a: number, b: number): number => {
    const at = (t: number) => {
      const x = xyz[a * 3] + (xyz[b * 3] - xyz[a * 3]) * t, y = xyz[a * 3 + 1] + (xyz[b * 3 + 1] - xyz[a * 3 + 1]) * t;
      const z = xyz[a * 3 + 2] + (xyz[b * 3 + 2] - xyz[a * 3 + 2]) * t;
      const len = Math.hypot(x, y, z) || 1;
      return rawHeight(P, x / len, y / len, z / len, fine) - P.sea;
    };
    const STEPS = 8;
    let lo = 0, hi = 1;
    for (let k = 0; k <= STEPS; k++) {
      if (at(k / STEPS) <= 0) {
        hi = k / STEPS;
        break;
      }
      lo = k / STEPS;
    }
    if (hi === 0) return 0; // seen this finely, the cell's own centre is already under water
    if (lo === 1) return 1;
    for (let k = 0; k < 6; k++) {
      const mid = (lo + hi) / 2;
      if (at(mid) <= 0) hi = mid;
      else lo = mid;
    }
    return (lo + hi) / 2;
  };
  const { down, flux, rivers } = buildRivers(mesh, elev, moist, temp, shore);
  const raster = rasterize(mesh, biome, elev);
  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return {
    mesh, elev, temp, moist, biome, flux, down, rivers, raster,
    stats: { cells: n, landCells: land, landFraction: land / n, rivers: rivers.start.length - 1, biomeCounts, ms: Math.round(t1 - t0) },
  };
}

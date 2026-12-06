/**
 * What the land offers, worked out once from the terrain: where people can live, farmland,
 * timber, ore, fishing, wild life, and the land's own landmarks (the highest peak, the
 * greatest river mouth, volcanoes, the widest desert and forest, the seas).
 */
import { keyed } from '@fantasim/core';
import type { Fields, LandmarkKind, SimTerrain } from './types';

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Wild life by biome id (see BIOMES in @fantasim/terrain), before moisture is counted. */
const BIOME_LIFE = [0.25, 0.55, 0.1, 0.03, 0.2, 0.5, 0.35, 0.75, 0.55, 0.3, 1, 0.65, 0.1, 0.3, 0.05];
const BIOME_TIMBER = [0, 0, 0, 0, 0.03, 0.7, 0.08, 1, 0.25, 0.08, 0.9, 0.2, 0.02, 0.3, 0];

export interface NaturalSpec {
  kind: LandmarkKind;
  cell: number;
  /** For a sea: true when it is wide enough to be called an ocean. */
  big: boolean;
}

export interface Land {
  fields: Fields;
  naturals: NaturalSpec[];
  /** Per sea cell, the position in `naturals` of its sea plus one; 0 for none. */
  seaOf: Uint16Array;
}

/** Longitude and latitude of a cell's centre, in degrees. */
export function cellLonLat(T: SimTerrain, c: number): [number, number] {
  const x = T.mesh.xyz[c * 3], y = T.mesh.xyz[c * 3 + 1], z = T.mesh.xyz[c * 3 + 2];
  const d = 180 / Math.PI;
  return [Math.round(Math.atan2(y, x) * d * 1000) / 1000, Math.round(Math.asin(Math.max(-1, Math.min(1, z))) * d * 1000) / 1000];
}

/** The angle between two cells' centres, in radians. */
export function cellAngle(T: SimTerrain, a: number, b: number): number {
  const p = T.mesh.xyz;
  const dot = p[a * 3] * p[b * 3] + p[a * 3 + 1] * p[b * 3 + 1] + p[a * 3 + 2] * p[b * 3 + 2];
  return Math.acos(Math.max(-1, Math.min(1, dot)));
}

export function buildLand(T: SimTerrain, seed: number): Land {
  const { n, nbOff, nb } = T.mesh;
  const { elev, temp, moist, biome, flux } = T;
  const thr = T.rivers.threshold;
  const land = new Uint8Array(n), coast = new Uint8Array(n), river = new Uint8Array(n);
  const hab = new Float32Array(n), food = new Float32Array(n), timber = new Float32Array(n), ore = new Float32Array(n);
  const fish = new Float32Array(n), life = new Float32Array(n), capacity = new Float32Array(n);

  for (let c = 0; c < n; c++) {
    if (elev[c] > 0) land[c] = 1;
  }
  for (let c = 0; c < n; c++) {
    if (!land[c]) continue;
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) if (!land[nb[k]]) coast[c] = 1;
    if (flux[c] > thr) river[c] = 1;
  }
  // Ore lies in patches: each cell's own keyed number, averaged with its neighbours', then cut high.
  const grain = new Float32Array(n);
  for (let c = 0; c < n; c++) grain[c] = keyed(seed, 'ore', c);
  for (let c = 0; c < n; c++) {
    const e = elev[c], t = temp[c], m = moist[c], b = biome[c];
    life[c] = clamp01((BIOME_LIFE[b] ?? 0.2) * (0.75 + 0.5 * m));
    if (!land[c]) {
      fish[c] = t < 0.07 ? 0.1 : e > -0.35 ? 0.7 : 0.3;
      continue;
    }
    const warm = Math.exp(-(((t - 0.58) / 0.26) ** 2));
    const wet = smooth(0.1, 0.5, m) * (1 - 0.3 * smooth(0.82, 1, m));
    const flat = 1 - smooth(0.28, 0.7, e);
    const water = river[c] ? 0.85 : flux[c] > thr / 3 ? 0.45 : 0;
    const f = clamp01(warm * flat * Math.max(wet, water) + (river[c] ? 0.12 * warm : 0));
    food[c] = f;
    fish[c] = coast[c] ? 0.5 : river[c] ? 0.3 : 0;
    timber[c] = clamp01((BIOME_TIMBER[b] ?? 0) * (0.6 + 0.5 * m));
    let g = grain[c], cnt = 1;
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
      g += grain[nb[k]];
      cnt++;
    }
    ore[c] = clamp01(smooth(0.2, 0.6, e) * 0.55 + (g / cnt - 0.5) * 2.4);
    const frozen = b === 3 || b === 14 ? 0 : t < 0.14 ? 0.15 : 1;
    hab[c] = clamp01((0.8 * f + 0.12 * coast[c] + 0.08 * river[c]) * frozen);
  }
  for (let c = 0; c < n; c++) {
    if (!land[c] || hab[c] <= 0) continue;
    let sum = 0, cnt = 0;
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
      const o = nb[k];
      if (land[o]) sum += food[o];
      cnt++;
    }
    const site = clamp01(0.45 * food[c] + 0.55 * (cnt ? sum / cnt : 0) + 0.1 * fish[c] + 0.04 * ore[c] + 0.03 * timber[c]);
    capacity[c] = 300 + 14000 * Math.pow(site, 1.4);
  }

  const naturals: NaturalSpec[] = [];
  // The highest peak and the greatest river mouth.
  let peak = -1, mouth = -1;
  for (let c = 0; c < n; c++) {
    if (!land[c]) continue;
    if (peak < 0 || elev[c] > elev[peak]) peak = c;
    if (coast[c] && river[c] && (mouth < 0 || flux[c] > flux[mouth])) mouth = c;
  }
  if (peak >= 0) naturals.push({ kind: 'peak', cell: peak, big: true });
  if (mouth >= 0) naturals.push({ kind: 'river-mouth', cell: mouth, big: true });

  // Volcanoes: a few high cells, well apart, chosen by the history's seed.
  const high: number[] = [];
  for (let c = 0; c < n; c++) if (elev[c] > 0.6 && c !== peak) high.push(c);
  if (high.length < 3) for (let c = 0; c < n; c++) if (elev[c] > 0.42 && elev[c] <= 0.6 && c !== peak) high.push(c);
  high.sort((a, b) => keyed(seed, 'volcano', b) - keyed(seed, 'volcano', a) || a - b);
  const volc: number[] = [];
  for (const c of high) {
    if (volc.length >= 5) break;
    if (volc.every((v) => cellAngle(T, v, c) > 0.35)) volc.push(c);
  }
  for (const c of volc) naturals.push({ kind: 'volcano', cell: c, big: false });

  // The widest desert and the widest forest.
  const comp = new Int32Array(n).fill(-1);
  const widest = (inKind: (b: number) => boolean): number[] => {
    comp.fill(-1);
    let best: number[] = [];
    for (let s = 0; s < n; s++) {
      if (comp[s] >= 0 || !inKind(biome[s])) continue;
      const cells = [s];
      comp[s] = s;
      for (let q = 0; q < cells.length; q++) {
        const c = cells[q];
        for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
          const o = nb[k];
          if (comp[o] < 0 && inKind(biome[o])) {
            comp[o] = s;
            cells.push(o);
          }
        }
      }
      if (cells.length > best.length) best = cells;
    }
    return best;
  };
  const middle = (cells: number[]): number => {
    let x = 0, y = 0, z = 0;
    for (const c of cells) {
      x += T.mesh.xyz[c * 3];
      y += T.mesh.xyz[c * 3 + 1];
      z += T.mesh.xyz[c * 3 + 2];
    }
    let best = cells[0], bd = -Infinity;
    for (const c of cells) {
      const d = T.mesh.xyz[c * 3] * x + T.mesh.xyz[c * 3 + 1] * y + T.mesh.xyz[c * 3 + 2] * z;
      if (d > bd) {
        bd = d;
        best = c;
      }
    }
    return best;
  };
  const minWild = Math.max(6, Math.floor(n / 1500));
  const desert = widest((b) => b === 12);
  if (desert.length >= minWild) naturals.push({ kind: 'desert', cell: middle(desert), big: false });
  const forest = widest((b) => b === 7 || b === 10 || b === 5);
  if (forest.length >= minWild) naturals.push({ kind: 'forest', cell: middle(forest), big: false });

  // Seas. Each body of water big enough gets one name for every ninth of the planet it covers;
  // the named waters start as far from each other as they can and share the water out between them.
  const seaOf = new Uint16Array(n);
  const depth = new Int32Array(n).fill(-1);
  {
    const q: number[] = [];
    for (let c = 0; c < n; c++) {
      if (land[c]) continue;
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++)
        if (land[nb[k]]) {
          depth[c] = 0;
          q.push(c);
          break;
        }
    }
    for (let i = 0; i < q.length; i++) {
      const c = q[i];
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
        const o = nb[k];
        if (!land[o] && depth[o] < 0) {
          depth[o] = depth[c] + 1;
          q.push(o);
        }
      }
    }
  }
  comp.fill(-1);
  const dist = new Int32Array(n);
  const owner = new Int32Array(n).fill(-1);
  const minSea = Math.max(8, Math.floor(n / 800));
  for (let s = 0; s < n; s++) {
    if (land[s] || comp[s] >= 0) continue;
    const cells = [s];
    comp[s] = s;
    for (let q = 0; q < cells.length; q++) {
      const c = cells[q];
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
        const o = nb[k];
        if (!land[o] && comp[o] < 0) {
          comp[o] = s;
          cells.push(o);
        }
      }
    }
    if (cells.length < minSea) continue;
    const want = Math.max(1, Math.min(9, Math.round(cells.length / (n / 9))));
    const seeds: number[] = [];
    let first = cells[0];
    for (const c of cells) if (depth[c] > depth[first] || (depth[c] === depth[first] && c < first)) first = c;
    seeds.push(first);
    const spread = () => {
      for (const c of cells) {
        dist[c] = -1;
        owner[c] = -1;
      }
      const q: number[] = [];
      seeds.forEach((c, i) => {
        dist[c] = 0;
        owner[c] = i;
        q.push(c);
      });
      for (let i = 0; i < q.length; i++) {
        const c = q[i];
        for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
          const o = nb[k];
          if (!land[o] && dist[o] < 0) {
            dist[o] = dist[c] + 1;
            owner[o] = owner[c];
            q.push(o);
          }
        }
      }
    };
    while (seeds.length < want) {
      spread();
      let far = cells[0];
      for (const c of cells) if (dist[c] > dist[far] || (dist[c] === dist[far] && c < far)) far = c;
      seeds.push(far);
    }
    spread();
    // Each sea's label sits on its most open water.
    const label = seeds.slice();
    const size = seeds.map(() => 0);
    for (const c of cells) {
      const i = owner[c];
      size[i]++;
      if (depth[c] > depth[label[i]] || (depth[c] === depth[label[i]] && c < label[i])) label[i] = c;
    }
    const base = naturals.length;
    seeds.forEach((_, i) => naturals.push({ kind: 'sea', cell: label[i], big: size[i] >= n / 12 }));
    for (const c of cells) seaOf[c] = base + owner[c] + 1;
  }

  return {
    fields: { land, coast, river, hab, food, timber, ore, fish, life, capacity, sea: new Uint16Array(n) },
    naturals,
    seaOf,
  };
}

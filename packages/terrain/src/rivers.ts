/**
 * Rivers on the cell graph. A priority flood from the sea gives every land
 * cell a way downhill (filling pits as it goes), rain is passed down those
 * paths, and wherever enough has gathered there is a river.
 */
import type { SphereMesh } from './mesh';

class Heap {
  private k: number[] = [];
  private v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const K = this.k, V = this.v;
    let i = K.length;
    K.push(key);
    V.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (K[p] <= key) break;
      K[i] = K[p];
      V[i] = V[p];
      i = p;
    }
    K[i] = key;
    V[i] = val;
  }
  pop(): number {
    const K = this.k, V = this.v;
    const top = V[0];
    const key = K.pop()!, val = V.pop()!;
    const n = K.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= key) break;
        K[i] = K[c];
        V[i] = V[c];
        i = c;
      }
      K[i] = key;
      V[i] = val;
    }
    return top;
  }
}

export interface Rivers {
  /** River r uses points start[r] .. start[r + 1]. */
  start: Uint32Array;
  /** Points on the unit sphere, 3 numbers each, from source to mouth. */
  xyz: Float32Array;
  /** Flow at each point, in cells' worth of rain. */
  flux: Float32Array;
  /** The flow at which a stream counts as a river. */
  threshold: number;
}

export interface Drainage {
  /** The cell each land cell drains to, or -1 for sea cells. */
  down: Int32Array;
  flux: Float32Array;
  rivers: Rivers;
}

/**
 * `shore`, when given, says where the coast lies between a land cell and the sea cell it drains to: 0 at the land
 * cell's centre, 1 at the sea cell's. Without it a river's mouth is put half way.
 */
export function buildRivers(
  mesh: SphereMesh, elev: Float32Array, moist: Float32Array, temp: Float32Array,
  shore?: (land: number, sea: number) => number,
): Drainage {
  const { n, nbOff, nb, xyz } = mesh;
  const down = new Int32Array(n).fill(-1);
  const seen = new Uint8Array(n);
  const fill = new Float32Array(n);
  const order: number[] = [];
  const heap = new Heap();
  for (let i = 0; i < n; i++) {
    if (elev[i] > 0) continue;
    seen[i] = 1;
    fill[i] = elev[i];
    for (let k = nbOff[i]; k < nbOff[i + 1]; k++)
      if (elev[nb[k]] > 0) {
        heap.push(elev[i], i);
        break;
      }
  }
  while (heap.size) {
    const c = heap.pop();
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
      const o = nb[k];
      if (seen[o]) continue;
      seen[o] = 1;
      down[o] = c;
      fill[o] = Math.max(elev[o], fill[c] + 1e-5);
      heap.push(fill[o], o);
      order.push(o);
    }
  }
  // Rain: wetter cells give more, frozen cells give little. Passed downstream from the far end back to the sea.
  const flux = new Float32Array(n);
  for (let k = order.length - 1; k >= 0; k--) {
    const c = order[k];
    flux[c] += moist[c] * (temp[c] > 0.12 ? 1 : 0.25);
    const d = down[c];
    if (d >= 0 && elev[d] > 0) flux[d] += flux[c];
  }
  // The same share of the planet's surface makes a river at any cell count, but never less than a few cells.
  const threshold = Math.max((6 * n) / 83000, 3);
  const isRiver = (i: number) => elev[i] > 0 && flux[i] > threshold;
  const feeders = new Uint8Array(n);
  for (const c of order)
    if (isRiver(c)) {
      const d = down[c];
      if (d >= 0 && isRiver(d)) feeders[d]++;
    }
  const starts: number[] = [0];
  const pts: number[] = [];
  const fl: number[] = [];
  const traced = new Uint8Array(n);
  const path: number[] = [];
  for (const head of order) {
    if (!isRiver(head) || feeders[head]) continue;
    path.length = 0;
    let c = head;
    let mouth = -1;
    for (;;) {
      path.push(c);
      if (traced[c]) break; // joined a river already drawn
      traced[c] = 1;
      const d = down[c];
      if (d < 0) break;
      if (elev[d] <= 0) {
        mouth = d;
        break;
      }
      c = d;
    }
    if (path.length < 2 && mouth < 0) continue;
    // Raw points: cell centres, ending on the way to the sea cell, where the coast is, so the mouth sits on it.
    const raw: number[] = [];
    const rf: number[] = [];
    for (const p of path) {
      raw.push(xyz[p * 3], xyz[p * 3 + 1], xyz[p * 3 + 2]);
      rf.push(flux[p]);
    }
    if (mouth >= 0) {
      const l = path[path.length - 1];
      const t = shore ? Math.min(1, Math.max(0, shore(l, mouth))) : 0.5;
      raw.push(
        xyz[l * 3] + (xyz[mouth * 3] - xyz[l * 3]) * t,
        xyz[l * 3 + 1] + (xyz[mouth * 3 + 1] - xyz[l * 3 + 1]) * t,
        xyz[l * 3 + 2] + (xyz[mouth * 3 + 2] - xyz[l * 3 + 2]) * t,
      );
      rf.push(flux[l]);
    }
    const count = rf.length;
    if (count < 3) continue;
    // Two passes of corner cutting take the zigzag out of cell-to-cell steps.
    let cur = raw, cf = rf;
    for (let pass = 0; pass < 2; pass++) {
      const m = cf.length;
      const nx: number[] = [cur[0], cur[1], cur[2]];
      const nf: number[] = [cf[0]];
      for (let i = 0; i < m - 1; i++) {
        const a = i * 3, b = a + 3;
        nx.push(cur[a] * 0.75 + cur[b] * 0.25, cur[a + 1] * 0.75 + cur[b + 1] * 0.25, cur[a + 2] * 0.75 + cur[b + 2] * 0.25);
        nf.push(cf[i]);
        nx.push(cur[a] * 0.25 + cur[b] * 0.75, cur[a + 1] * 0.25 + cur[b + 1] * 0.75, cur[a + 2] * 0.25 + cur[b + 2] * 0.75);
        nf.push(Math.max(cf[i], cf[i + 1]));
      }
      const e = (m - 1) * 3;
      nx.push(cur[e], cur[e + 1], cur[e + 2]);
      nf.push(cf[m - 1]);
      cur = nx;
      cf = nf;
    }
    for (let i = 0; i < cf.length; i++) {
      const x = cur[i * 3], y = cur[i * 3 + 1], z = cur[i * 3 + 2];
      const len = Math.hypot(x, y, z) || 1;
      pts.push(x / len, y / len, z / len);
      fl.push(cf[i]);
    }
    starts.push(fl.length);
  }
  return {
    down,
    flux,
    rivers: { start: Uint32Array.from(starts), xyz: Float32Array.from(pts), flux: Float32Array.from(fl), threshold },
  };
}

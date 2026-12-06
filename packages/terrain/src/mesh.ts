/**
 * The planet's cell mesh: points spread evenly over a sphere and joined into
 * triangles (a spherical Delaunay triangulation). Each point is one cell; its
 * neighbours are the points it shares a triangle edge with.
 *
 * Method: a jittered Fibonacci spiral, projected stereographically from the
 * south pole onto a plane, triangulated there, then closed with a fan of
 * triangles around a cell placed exactly on the south pole.
 */
import Delaunator from 'delaunator';
import { keyed } from '@fantasim/core';

export interface SphereMesh {
  /** Number of cells. */
  n: number;
  /** Cell centres on the unit sphere, 3 numbers per cell. z points north. */
  xyz: Float32Array;
  /** Triangles, 3 cell ids each. */
  tris: Uint32Array;
  /** Neighbours of cell i are nb[nbOff[i] .. nbOff[i + 1]]. */
  nbOff: Uint32Array;
  nb: Uint32Array;
  /** Typical angle between neighbouring cells, in radians. */
  spacing: number;
}

export function buildMesh(n: number): SphereMesh {
  if (n < 16) throw new Error('A mesh needs at least 16 cells.');
  const m = n - 1; // the last cell is the south pole itself
  const xyz = new Float32Array(n * 3);
  const flat = new Float64Array(m * 2);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const spacing = Math.sqrt((4 * Math.PI) / n);
  const jit = spacing * 0.3;
  for (let i = 0; i < m; i++) {
    const z0 = 1 - (2 * i + 1) / m;
    const r0 = Math.sqrt(1 - z0 * z0);
    const lon = i * golden;
    // Jitter so the spiral does not show through, then put the point back on the sphere.
    let x = r0 * Math.cos(lon) + (keyed('mesh-x', i) - 0.5) * jit;
    let y = r0 * Math.sin(lon) + (keyed('mesh-y', i) - 0.5) * jit;
    let z = z0 + (keyed('mesh-z', i) - 0.5) * jit;
    const len = Math.hypot(x, y, z);
    x /= len;
    y /= len;
    z /= len;
    if (z < -0.9999) z = -0.9999; // keep clear of the projection pole
    xyz[i * 3] = x;
    xyz[i * 3 + 1] = y;
    xyz[i * 3 + 2] = z;
    flat[i * 2] = x / (1 + z);
    flat[i * 2 + 1] = y / (1 + z);
  }
  xyz[m * 3] = 0;
  xyz[m * 3 + 1] = 0;
  xyz[m * 3 + 2] = -1;

  const d = new Delaunator(flat);
  const hull = d.hull;
  const tris = new Uint32Array(d.triangles.length + hull.length * 3);
  tris.set(d.triangles);
  let t = d.triangles.length;
  for (let j = 0; j < hull.length; j++) {
    tris[t++] = hull[j];
    tris[t++] = m;
    tris[t++] = hull[(j + 1) % hull.length];
  }

  // Neighbour lists: gather both directions of every triangle edge, then sort and dedupe per cell.
  const deg = new Uint32Array(n + 1);
  for (let i = 0; i < tris.length; i++) deg[tris[i]] += 2;
  const off = new Uint32Array(n + 1);
  for (let i = 0; i < n; i++) off[i + 1] = off[i] + deg[i];
  const raw = new Uint32Array(off[n]);
  const fill = off.slice(0, n);
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    raw[fill[a]++] = b; raw[fill[a]++] = c;
    raw[fill[b]++] = a; raw[fill[b]++] = c;
    raw[fill[c]++] = a; raw[fill[c]++] = b;
  }
  const nbOff = new Uint32Array(n + 1);
  const nb = new Uint32Array(raw.length / 2);
  let w = 0;
  for (let i = 0; i < n; i++) {
    const seg = raw.subarray(off[i], off[i + 1]).sort();
    nbOff[i] = w;
    for (let k = 0; k < seg.length; k++) if (k === 0 || seg[k] !== seg[k - 1]) nb[w++] = seg[k];
  }
  nbOff[n] = w;
  return { n, xyz, tris, nbOff, nb: nb.slice(0, w), spacing };
}

/**
 * The cell whose centre is nearest to a point on the sphere. Walks downhill
 * over the neighbour graph from `start`; on a Delaunay mesh that always ends
 * at the true nearest cell.
 */
export function nearestCell(mesh: SphereMesh, x: number, y: number, z: number, start = 0): number {
  const { xyz, nbOff, nb } = mesh;
  let c = start;
  let best = xyz[c * 3] * x + xyz[c * 3 + 1] * y + xyz[c * 3 + 2] * z;
  for (;;) {
    let next = -1;
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
      const o = nb[k];
      const dot = xyz[o * 3] * x + xyz[o * 3 + 1] * y + xyz[o * 3 + 2] * z;
      if (dot > best) {
        best = dot;
        next = o;
      }
    }
    if (next < 0) return c;
    c = next;
  }
}

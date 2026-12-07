import { MASKS, type PackedStack } from '@fantasim/core';

const LAYER_MASK = MASKS.indexOf('layer');

/**
 * A short text that changes exactly when the cells would: everything `rawHeight` and the climate read, and nothing
 * else. Colour layers never change the height, so their colours, opacity, blend and mask are left out, and so is a
 * layer that is switched off. A layer that only lends its pattern to another layer's mask is kept as that pattern.
 * Layers keep their places, because a distorter that bends "only the next layer" counts places.
 */
export function terrainKey(P: PackedStack, cells: number): string {
  const n = P.n;
  const shapes = (i: number) => (P.d[i * 4] | 0) !== 2 && P.a[i * 4 + 2] > 0;
  const lends = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!shapes(i) || (P.c[i * 4 + 1] | 0) !== LAYER_MASK) continue;
    const j = P.d[i * 4 + 1] | 0;
    if (j >= 0 && j < n) lends[j] = 1;
  }
  const four = (a: Float32Array, i: number) => [a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]];
  /** What `layerValue` reads of layer i. */
  const pattern = (i: number) => {
    const slot = P.d[i * 4 + 3] | 0;
    return [P.a[i * 4], P.a[i * 4 + 3], ...four(P.b, i), P.c[i * 4], P.c[i * 4 + 2], P.c[i * 4 + 3], ...four(P.e, i), slot ? (P.images[slot - 1]?.key ?? '') : ''];
  };
  const layers: unknown[] = [];
  for (let i = 0; i < n; i++) {
    if (shapes(i)) {
      // role, blend, opacity, mask, the layer the mask reads, and the flags the height uses (1 and 2; 4 is hill shading on a colour).
      layers.push([P.d[i * 4] | 0, P.a[i * 4 + 1], P.a[i * 4 + 2], P.c[i * 4 + 1], P.d[i * 4 + 1], (P.d[i * 4 + 2] | 0) & 3, pattern(i)]);
    } else layers.push(lends[i] ? pattern(i) : 0);
  }
  return JSON.stringify([cells, P.seed, P.sea, P.curve, P.temp, P.wet, P.tilt, P.flat, P.bands, P.dry, P.swing, P.harsh, P.pre, layers]);
}

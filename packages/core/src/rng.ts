/**
 * Keyed randomness. Every draw names what it is about ("river", cell id, ...),
 * so a change in one corner of the world does not reshuffle the rest.
 */

/** 32-bit string hash (FNV-1a with an avalanche finish). */
export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

/** A number in [0, 1) that depends only on the keys. */
export function keyed(...keys: (string | number)[]): number {
  return hashString(keys.join('|')) / 4294967296;
}

/** An integer in [0, n) that depends only on the keys. */
export function keyedInt(n: number, ...keys: (string | number)[]): number {
  return Math.floor(keyed(...keys) * n);
}

/**
 * Integer lattice hash. The fragment shader in @fantasim/render computes the
 * same function with uint arithmetic, which is what keeps the worker's cells
 * and the GPU preview in agreement.
 */
export function hash3(x: number, y: number, z: number, seed: number): number {
  let h =
    Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ Math.imul(seed, 0x9e3779b9);
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return h >>> 0;
}

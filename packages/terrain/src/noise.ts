/**
 * The noise stack on the CPU. This is a line-for-line port of the fragment
 * shader in @fantasim/render (same hash, same octaves, same blends), so the
 * cells the worker computes agree with the live GPU preview. The GPU works in
 * 32-bit floats, so the two match closely but not bit for bit: the cells are
 * the truth, the shader is the preview.
 */
import { DISTORT_REACH, PackedImage, hash3, type PackedStack } from '@fantasim/core';

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

function gd(ix: number, iy: number, iz: number, fx: number, fy: number, fz: number, s: number): number {
  const h = hash3(ix, iy, iz, s);
  return (
    (((h & 1023) / 1023) * 2 - 1) * fx +
    ((((h >>> 10) & 1023) / 1023) * 2 - 1) * fy +
    ((((h >>> 20) & 1023) / 1023) * 2 - 1) * fz
  );
}

/** Gradient (Perlin-style) noise, roughly in -1..1. */
export function gn(x: number, y: number, z: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
  const a = mix(gd(ix, iy, iz, fx, fy, fz, s), gd(ix + 1, iy, iz, fx - 1, fy, fz, s), ux);
  const b = mix(gd(ix, iy + 1, iz, fx, fy - 1, fz, s), gd(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz, s), ux);
  const c = mix(gd(ix, iy, iz + 1, fx, fy, fz - 1, s), gd(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1, s), ux);
  const d = mix(gd(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1, s), gd(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1, s), ux);
  return 1.25 * mix(mix(a, b, uy), mix(c, d, uy), uz);
}

/** Cellular (Worley) noise: distance to the nearest feature point. */
export function cell(x: number, y: number, z: number, s: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  let d = 9;
  for (let cx = -1; cx <= 1; cx++)
    for (let cy = -1; cy <= 1; cy++)
      for (let cz = -1; cz <= 1; cz++) {
        const h = hash3(ix + cx, iy + cy, iz + cz, s);
        const rx = cx + (h & 1023) / 1023 - fx;
        const ry = cy + ((h >>> 10) & 1023) / 1023 - fy;
        const rz = cz + ((h >>> 20) & 1023) / 1023 - fz;
        const r = rx * rx + ry * ry + rz * rz;
        if (r < d) d = r;
      }
  return Math.sqrt(d);
}

/**
 * Fractal sum. `fpx` is the size of one sample (a pixel or a cell) in noise
 * units: octaves finer than a sample fade out, which is what lets detail grow
 * as you zoom without shimmering. The first octave of a layer's pattern never
 * fades: it is the pattern's main shape, and without it a coarse mesh or a small
 * thumbnail would see nothing at all where the map shows land.
 * kind: 1 FBM, 2 ridged, 3 billow, 4 turbulence, and 0 is fine grain (FBM whose
 * first octave fades like the rest, so it vanishes when the samples are coarse).
 * Billow and turbulence are centred so that, like FBM, about half of the pattern is above zero.
 */
export function fb(
  x: number, y: number, z: number,
  oct: number, gain: number, lac: number, s: number, fpx: number, kind: number,
): number {
  let a = 1, f = 1, sum = 0, nrm = 0;
  for (let k = 0; k < 10; k++) {
    if (k >= oct) break;
    const w = k === 0 && kind > 0 ? a : a * (1 - smoothstep(0.22, 0.5, f * fpx));
    if (w > 0.0005) {
      const o = k * 3.7;
      let n = gn(x * f + o, y * f + o, z * f + o, (s + k) >>> 0);
      if (kind === 2) {
        // A slightly rounded crest; a true |n| leaves knife edges that show as seams when zoomed in.
        n = 1 - Math.sqrt(n * n + 0.0009) * 1.6;
        n = n * n * 2 - 1;
      } else if (kind === 3) n = Math.sqrt(n * n + 0.01) * 2.2 - 0.47;
      else if (kind === 4) n = Math.sqrt(Math.abs(n)) * 2 - 0.81;
      sum += n * w;
    }
    nrm += a;
    a *= gain;
    f *= lac;
  }
  return sum / Math.max(nrm, 0.001);
}

/**
 * A height image read at a point on the sphere, 0..1. The picture is equirectangular with north in
 * the first row; it is read with the same two-by-two blend the GPU uses, wrapping round east to west.
 */
export function imageValue(img: PackedImage, x: number, y: number, z: number): number {
  const fx = (Math.atan2(y, x) / (2 * Math.PI) + 0.5) * img.w - 0.5;
  const fy = (0.5 - Math.asin(clamp(z, -1, 1)) / Math.PI) * img.h - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const xa = ((x0 % img.w) + img.w) % img.w, xb = (xa + 1) % img.w;
  const ya = clamp(y0, 0, img.h - 1), yb = clamp(y0 + 1, 0, img.h - 1);
  const d = img.data;
  const top = mix(d[ya * img.w + xa], d[ya * img.w + xb], tx);
  const bot = mix(d[yb * img.w + xa], d[yb * img.w + xb], tx);
  return mix(top, bot, ty) / 255;
}

/** One layer's value at a point on the unit sphere, in -1..1. */
export function layerValue(P: PackedStack, i: number, x: number, y: number, z: number, px: number): number {
  const t = P.a[i * 4] | 0;
  let v: number;
  if (t <= 5) {
    const sc = P.a[i * 4 + 3];
    const lseed = P.c[i * 4];
    const s = (Math.imul(lseed | 0, 131) + (P.seed | 0)) >>> 0;
    let qx = x * sc, qy = y * sc + lseed * 3.1, qz = z * sc;
    const w = P.b[i * 4 + 3];
    if (w > 0) {
      const wx = gn(qx * 0.8 + 11.3, qy * 0.8 + 11.3, qz * 0.8 + 11.3, (s + 7) >>> 0);
      const wy = gn(qx * 0.8 + 37.1, qy * 0.8 + 37.1, qz * 0.8 + 37.1, (s + 8) >>> 0);
      const wz = gn(qx * 0.8 + 71.7, qy * 0.8 + 71.7, qz * 0.8 + 71.7, (s + 9) >>> 0);
      qx += w * 0.6 * wx;
      qy += w * 0.6 * wy;
      qz += w * 0.6 * wz;
    }
    if (t === 0) v = gn(qx, qy, qz, s) * 1.3;
    else if (t <= 4) v = fb(qx, qy, qz, P.b[i * 4] | 0, P.b[i * 4 + 1], P.b[i * 4 + 2], s, sc * px, t) * 1.7;
    else v = cell(qx, qy, qz, s) * 2.2 - 1;
  } else if (t === 6) v = 1 - 2 * Math.abs(z);
  else if (t === 7) v = 1;
  else if (t === 8) {
    // Round a point: 1 at the centre, falling smoothly to -1 at the edge of its reach and beyond.
    const dx = x - P.e[i * 4], dy = y - P.e[i * 4 + 1], dz = z - P.e[i * 4 + 2];
    const ang = 2 * Math.asin(Math.min(1, 0.5 * Math.sqrt(dx * dx + dy * dy + dz * dz)));
    v = 1 - 2 * smoothstep(0, 1, ang / Math.max(P.e[i * 4 + 3], 0.01));
  } else if (t === 9) {
    // Across the world: 1 at the chosen point, -1 on the far side.
    v = x * P.e[i * 4] + y * P.e[i * 4 + 1] + z * P.e[i * 4 + 2];
  } else {
    // A height image: black is -1, white is 1. A layer whose picture is missing is flat. A colour picture's
    // brightness (PICTURE_PATTERN) is never read here: it masks colour layers only, which the cells do not hold.
    const img = P.images[(P.d[i * 4 + 3] | 0) - 1];
    v = img instanceof PackedImage ? imageValue(img, x, y, z) * 2 - 1 : 0;
  }
  return clamp((v + P.c[i * 4 + 3]) * P.c[i * 4 + 2], -1, 1);
}

/** How much of layer `i` gets through its mask at a point, 0..1. `h` is the height so far. */
export function maskValue(P: PackedStack, i: number, x: number, y: number, z: number, h: number, px: number): number {
  const m = P.c[i * 4 + 1] | 0;
  if (m === 0) return 1;
  let k: number;
  if (m === 1) k = 1 - Math.abs(z);
  else if (m === 2) k = smoothstep(0.3, 0.8, Math.abs(z));
  else if (m === 3) k = smoothstep(P.sea - 0.01, P.sea + 0.12, h);
  else if (m === 4) k = smoothstep(-0.15, 0.15, z);
  else if (m === 5) k = 1 - smoothstep(-0.15, 0.15, z);
  // Another layer's pattern, read at the same place: bright lets this layer through.
  else k = layerValue(P, P.d[i * 4 + 1] | 0, x, y, z, px) * 0.5 + 0.5;
  return (P.d[i * 4 + 2] | 0) & 1 ? 1 - k : k;
}

/** One blend of a layer's value `v` (-1..1) into the height so far, at strength `op`. */
export function blendHeight(b: number, h: number, v: number, op: number): number {
  const u = v * 0.5 + 0.5;
  if (b === 0) return h + v * 0.5 * op;
  if (b === 1) return h - u * 0.5 * op;
  if (b === 2) return mix(h, h * u, op);
  if (b === 3) return mix(h, Math.max(h, u), op);
  if (b === 4) return mix(h, Math.min(h, u), op);
  if (b === 5) return mix(h, 1 - (1 - h) * (1 - u), op);
  if (b === 6) return mix(h, h < 0.5 ? 2 * h * u : 1 - 2 * (1 - h) * (1 - u), op);
  if (b === 7) return mix(h, u, op);
  if (b === 8) return mix(h, Math.abs(h - u), op);
  if (b === 9) return mix(h, h + u - 2 * h * u, op);
  if (b === 10) return mix(h, u < 0.5 ? 2 * h * u : 1 - 2 * (1 - h) * (1 - u), op);
  if (b === 11) return mix(h, (1 - 2 * u) * h * h + 2 * u * h, op);
  return mix(h, clamp(h / Math.max(u, 0.05), 0, 1), op);
}

/** How far a distorter at full strength moves a point, as a fraction of the planet's radius. The shader has the same number. */
const BEND = DISTORT_REACH;

/**
 * Raw height (about 0..1) from the whole stack. (x, y, z) is on the unit sphere, z points north.
 * A distorter with the mask "Inland only" reads the finished land, which it also changes. So the height is first
 * worked out without those distorters, and that is the land their masks read, here and when they bend the colours.
 */
export function rawHeight(P: PackedStack, x: number, y: number, z: number, px: number): number {
  return P.pre ? walk(P, x, y, z, px, false, walk(P, x, y, z, px, true, 0)) : walk(P, x, y, z, px, false, 0);
}
function walk(P: PackedStack, x: number, y: number, z: number, px: number, pre: boolean, hb: number): number {
  let h = 0.5;
  // Distorters move the place the later layers are read at. (qx, qy, qz) is that place for every layer
  // from here on; (ox, oy, oz) is one more push that only the very next layer gets.
  let qx = x, qy = y, qz = z;
  let ox = 0, oy = 0, oz = 0, once = false;
  // The most any shaping layer got through here. With none (no layers, all muted, or all masked out) the
  // planet is a smooth ball: the fine grain below is only added to land that some layer has shaped.
  let shaped = 0;
  for (let i = 0; i < P.n; i++) {
    let rx = qx, ry = qy, rz = qz;
    if (once) {
      rx += ox; ry += oy; rz += oz;
      const len = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
      rx /= len; ry /= len; rz /= len;
      once = false;
    }
    const role = P.d[i * 4] | 0;
    if (role === 2) continue; // colour layers do not change the height
    let op = P.a[i * 4 + 2];
    if (op <= 0) continue;
    if (pre && role === 1 && (P.c[i * 4 + 1] | 0) === 3) continue;
    op *= maskValue(P, i, rx, ry, rz, role === 1 ? hb : h, px);
    if (role === 1) {
      // Three readings of the pattern, with the axes swapped round, make a push in three directions.
      const k = op * BEND;
      const dx = k * layerValue(P, i, rx, ry, rz, px);
      const dy = k * layerValue(P, i, ry, rz, rx, px);
      const dz = k * layerValue(P, i, rz, rx, ry, px);
      if ((P.d[i * 4 + 2] | 0) & 2) {
        ox = dx; oy = dy; oz = dz;
        once = true;
      } else {
        qx += dx; qy += dy; qz += dz;
        const len = Math.sqrt(qx * qx + qy * qy + qz * qz) || 1;
        qx /= len; qy /= len; qz /= len;
      }
      continue;
    }
    h = blendHeight(P.a[i * 4 + 1] | 0, h, layerValue(P, i, rx, ry, rz, px), op);
    if (op > shaped) shaped = op;
  }
  if (shaped > 0) h += Math.min(1, shaped * 10) * 0.022 * fb(x * 40 + 3, y * 40 + 3, z * 40 + 3, 9, 0.55, 2, ((P.seed | 0) + 501) >>> 0, 40 * px, 0);
  // Never above 1, so that a sea level of 1 covers everything, grain and all, on the map as in the cells.
  return Math.min(h, 1);
}

/** Elevation relative to the sea: -1 (deepest) .. 0 (shore) .. 1 (highest). */
export function elevation(P: PackedStack, h: number): number {
  const c = h - P.sea;
  return c > 0 ? Math.pow(clamp(c / Math.max(1 - P.sea, 0.02), 0, 1), P.curve) : c / Math.max(P.sea, 0.05);
}

/** Temperature, 0 (frozen) .. 1 (hot). */
export function temperature(P: PackedStack, x: number, y: number, z: number, e: number): number {
  return clamp(
    1.03 - Math.pow(Math.abs(z), 1.3) * (1.3 - P.tilt * 0.45 - P.flat) - Math.max(e, 0) * 0.55 + P.temp +
      gn(x * 3 + 9, y * 3 + 9, z * 3 + 9, 91) * 0.07 -
      // Long seasons and long days are hard on the land, and far less so on the sea, which holds its warmth.
      (P.harsh * smoothstep(0.25, 0.85, Math.abs(z)) + P.swing) * mix(0.35, 1, smoothstep(-0.05, 0.15, e)),
    0, 1,
  );
}

/** Moisture, 0 (arid) .. 1 (soaked). `e` is the elevation: with long days the high inland is drier. */
export function moisture(P: PackedStack, x: number, y: number, z: number, px: number, e: number): number {
  const n = fb(x * 2.3 + 5, y * 2.3 + 5, z * 2.3 + 5, 5, 0.5, 2, ((P.seed | 0) + 77) >>> 0, 2.3 * px, 1) * 1.6 * 0.5 + 0.5;
  const lat = Math.asin(clamp(z, -1, 1));
  const band = 0.5 + 0.4 * Math.cos(lat * P.bands);
  return clamp(mix(n, band, 0.4) + P.wet - P.dry * smoothstep(0, 0.3, e), 0, 1);
}

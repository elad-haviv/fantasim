/**
 * Map views. A flat map is a projection of the sphere centred anywhere, and
 * the globe is one more projection, so all of them share this maths. The
 * fragment shader does the same inverse projection per pixel.
 */

export type Projection = 'globe' | 'flat';

export interface View {
  /** Centre of the view, radians. */
  lon: number;
  lat: number;
  /** 1 fits the whole map in the viewport. */
  zoom: number;
  proj: Projection;
}

export interface Pad {
  l: number;
  r: number;
  t: number;
  b: number;
}

/** A view resolved against a viewport: rotation basis, screen centre and pixels per radian. */
export interface Frame {
  proj: Projection;
  /** East, north and forward unit vectors at the view centre. */
  e: [number, number, number];
  n: [number, number, number];
  f: [number, number, number];
  cx: number;
  cy: number;
  k: number;
  w: number;
  h: number;
}

const PI = Math.PI;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const EXTENT: Record<Projection, [number, number]> = { flat: [PI, PI / 2], globe: [1, 1] };
export const MIN_ZOOM = 0.5;
/** Past this the 32-bit maths on the GPU starts to show. Closer views belong to region maps (a later milestone). */
export const MAX_ZOOM = 64;

export function makeFrame(v: View, w: number, h: number, pad: Pad = { l: 0, r: 0, t: 0, b: 0 }): Frame {
  const cl = Math.cos(v.lon), sl = Math.sin(v.lon), cp = Math.cos(v.lat), sp = Math.sin(v.lat);
  const ex = EXTENT[v.proj];
  const iw = Math.max(w - pad.l - pad.r, 50), ih = Math.max(h - pad.t - pad.b, 50);
  return {
    proj: v.proj,
    f: [cp * cl, cp * sl, sp],
    e: [-sl, cl, 0],
    n: [-sp * cl, -sp * sl, cp],
    cx: pad.l + iw / 2,
    cy: pad.t + ih / 2,
    k: Math.min((iw * 0.95) / (2 * ex[0]), (ih * 0.92) / (2 * ex[1])) * v.zoom,
    w,
    h,
  };
}

/** Sphere point (unit vector, z north) to screen pixels, or null when it is hidden. */
export function projectXYZ(F: Frame, x: number, y: number, z: number): [number, number] | null {
  const a = x * F.e[0] + y * F.e[1];
  const b = x * F.n[0] + y * F.n[1] + z * F.n[2];
  const c = x * F.f[0] + y * F.f[1] + z * F.f[2];
  if (F.proj === 'globe') {
    if (c < 0.02) return null;
    return [F.cx + a * F.k, F.cy - b * F.k];
  }
  return [F.cx + Math.atan2(a, c) * F.k, F.cy - Math.asin(clamp(b, -1, 1)) * F.k];
}

export function project(F: Frame, lon: number, lat: number): [number, number] | null {
  const cp = Math.cos(lat);
  return projectXYZ(F, cp * Math.cos(lon), cp * Math.sin(lon), Math.sin(lat));
}

/** Screen pixels to a point on the sphere (unit vector), or null off the map. */
export function unprojectXYZ(F: Frame, sx: number, sy: number): [number, number, number] | null {
  const x = (sx - F.cx) / F.k, y = -(sy - F.cy) / F.k;
  let q: [number, number, number];
  if (F.proj === 'globe') {
    const r = x * x + y * y;
    if (r > 1) return null;
    q = [x, y, Math.sqrt(1 - r)];
  } else {
    if (Math.abs(x) > PI || Math.abs(y) > PI / 2) return null;
    q = [Math.cos(y) * Math.sin(x), Math.sin(y), Math.cos(y) * Math.cos(x)];
  }
  return [
    F.e[0] * q[0] + F.n[0] * q[1] + F.f[0] * q[2],
    F.e[1] * q[0] + F.n[1] * q[1] + F.f[1] * q[2],
    F.e[2] * q[0] + F.n[2] * q[1] + F.f[2] * q[2],
  ];
}

/** Screen pixels to [longitude, latitude] in radians, or null off the map. */
export function unproject(F: Frame, sx: number, sy: number): [number, number] | null {
  const p = unprojectXYZ(F, sx, sy);
  return p ? [Math.atan2(p[1], p[0]), Math.asin(clamp(p[2], -1, 1))] : null;
}

/** Move the view by a drag of (dx, dy) pixels. */
export function panView(v: View, F: Frame, dx: number, dy: number): View {
  const lat = clamp(v.lat + dy / F.k, -PI / 2, PI / 2);
  // Near the poles a sideways drag covers more longitude, as it does on a real globe.
  const lon = v.lon - dx / F.k / Math.max(Math.cos(lat), 0.2);
  return { ...v, lat, lon: ((((lon + PI) % (2 * PI)) + 2 * PI) % (2 * PI)) - PI };
}

export function zoomView(v: View, factor: number): View {
  return { ...v, zoom: clamp(v.zoom * factor, MIN_ZOOM, MAX_ZOOM) };
}

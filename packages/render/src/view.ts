/**
 * Map views. A flat map is a projection of the sphere centred anywhere, and
 * the globe is one more projection, so all of them share this maths. The
 * fragment shader does the same inverse projection per pixel.
 */

export type Projection = 'globe' | 'flat' | 'mollweide' | 'equalearth' | 'azimuthal';

/**
 * Every projection, in the order the app cycles through them. `id` is the number the shader knows it by.
 * - globe: orthographic, one hemisphere as seen from far away.
 * - flat: equirectangular, a plain grid of longitude and latitude.
 * - mollweide: an equal-area oval.
 * - equalearth: equal-area with a flat top and bottom, gentler on shapes than Mollweide.
 * - azimuthal: Lambert azimuthal equal-area, the whole planet in a disc around the view centre.
 */
export const PROJECTIONS: { value: Projection; label: string; id: number }[] = [
  { value: 'globe', label: 'Globe', id: 1 },
  { value: 'flat', label: 'Flat map', id: 0 },
  { value: 'mollweide', label: 'Oval (Mollweide)', id: 2 },
  { value: 'equalearth', label: 'Equal Earth', id: 3 },
  { value: 'azimuthal', label: 'Disc (equal area)', id: 4 },
];

/** The projection after this one, wrapping round. */
export function nextProjection(p: Projection): Projection {
  const i = PROJECTIONS.findIndex((x) => x.value === p);
  return PROJECTIONS[(i + 1) % PROJECTIONS.length].value;
}

export interface View {
  /** Centre of the view, radians. */
  lon: number;
  lat: number;
  /** 1 fits the whole map in the viewport. */
  zoom: number;
  proj: Projection;
}

/** A flat map whose centre is off the equator is drawn tilted: north is not straight up. The globe is never "tilted". */
export function isTilted(v: View): boolean {
  return v.proj !== 'globe' && Math.abs(v.lat) > 1e-6;
}

/** The same view with north straight up: centred on the equator, at the same longitude and zoom. */
export function northUp(v: View): View {
  return { ...v, lat: 0 };
}

/**
 * Change the map's shape. Leaving the globe for a flat map sets the map upright (the globe is usually tipped a
 * little towards the viewer, which on a flat map would put the pole inside the picture); the longitude stays.
 * Between two flat maps, and back to the globe, the centre is kept as it is.
 */
export function withProjection(v: View, proj: Projection): View {
  return v.proj === 'globe' && proj !== 'globe' ? northUp({ ...v, proj }) : { ...v, proj };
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
const SQRT2 = Math.SQRT2;

// Equal Earth (Savric, Patterson and Jenny, 2018). The same numbers are in the shader.
const EE_A1 = 1.340264, EE_A2 = -0.081106, EE_A3 = 0.000893, EE_A4 = 0.003796, EE_M = Math.sqrt(3) / 2;
const eeY = (t: number) => {
  const t2 = t * t, t6 = t2 * t2 * t2;
  return t * (EE_A1 + EE_A2 * t2 + t6 * (EE_A3 + EE_A4 * t2));
};
/** dy/dtheta, which is also the divisor in x. */
const eeD = (t: number) => {
  const t2 = t * t, t6 = t2 * t2 * t2;
  return EE_A1 + 3 * EE_A2 * t2 + t6 * (7 * EE_A3 + 9 * EE_A4 * t2);
};
const EE_YMAX = eeY(PI / 3);

/** Half width and half height of the whole map, in the projection's own units. */
const EXTENT: Record<Projection, [number, number]> = {
  flat: [PI, PI / 2],
  globe: [1, 1],
  mollweide: [2 * SQRT2, SQRT2],
  equalearth: [PI / (EE_M * EE_A1), EE_YMAX],
  azimuthal: [2, 2],
};

/** Mollweide's auxiliary angle for a latitude: solves 2t + sin 2t = pi sin(lat). */
function mollweideTheta(lat: number): number {
  if (Math.abs(lat) > PI / 2 - 1e-7) return lat < 0 ? -PI / 2 : PI / 2;
  const target = PI * Math.sin(lat);
  let t = lat;
  for (let i = 0; i < 60; i++) {
    const d = (2 * t + Math.sin(2 * t) - target) / (2 + 2 * Math.cos(2 * t));
    t -= d;
    if (Math.abs(d) < 1e-12) break;
  }
  return clamp(t, -PI / 2, PI / 2);
}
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
  if (F.proj === 'azimuthal') {
    if (c < -1 + 1e-9) return null; // the far point is the whole rim
    const r = Math.sqrt(2 / (1 + c));
    return [F.cx + a * r * F.k, F.cy - b * r * F.k];
  }
  // The rest work from longitude and latitude in the view's own frame.
  return projectLocal(F, Math.atan2(a, c), Math.asin(clamp(b, -1, 1)));
}

/**
 * A sphere point (unit vector) as longitude and latitude in the view's own frame, in radians: the view centre is
 * 0, 0 and the left and right edges of a flat or oval map are at longitude -pi and pi.
 */
export function toLocal(F: Frame, x: number, y: number, z: number): [number, number] {
  const a = x * F.e[0] + y * F.e[1];
  const b = x * F.n[0] + y * F.n[1] + z * F.n[2];
  const c = x * F.f[0] + y * F.f[1] + z * F.f[2];
  return [Math.atan2(a, c), Math.asin(clamp(b, -1, 1))];
}

/**
 * Longitude and latitude in the view's own frame to screen pixels, for the maps with a left and a right edge (flat,
 * Mollweide and Equal Earth). The longitude may run past -pi or pi: the point then lands beside the map, which lets a
 * shape that crosses the edge be drawn unbroken, once on each side, and clipped to the map.
 */
export function projectLocal(F: Frame, lon: number, lat: number): [number, number] {
  let mx = lon, my = lat;
  if (F.proj === 'mollweide') {
    const t = mollweideTheta(lat);
    mx = ((2 * SQRT2) / PI) * lon * Math.cos(t);
    my = SQRT2 * Math.sin(t);
  } else if (F.proj === 'equalearth') {
    const t = Math.asin(EE_M * Math.sin(lat));
    mx = (lon * Math.cos(t)) / (EE_M * eeD(t));
    my = eeY(t);
  }
  return [F.cx + mx * F.k, F.cy - my * F.k];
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
  } else if (F.proj === 'azimuthal') {
    const r2 = x * x + y * y;
    if (r2 > 4) return null;
    const s = Math.sqrt(1 - r2 / 4);
    q = [x * s, y * s, 1 - r2 / 2];
  } else {
    let lon = x, lat = y;
    if (F.proj === 'mollweide') {
      const sy = y / SQRT2;
      if (Math.abs(sy) > 1) return null;
      const t = Math.asin(sy);
      lat = Math.asin(clamp((2 * t + Math.sin(2 * t)) / PI, -1, 1));
      lon = (PI * x) / (2 * SQRT2 * Math.max(Math.cos(t), 1e-9));
    } else if (F.proj === 'equalearth') {
      if (Math.abs(y) > EE_YMAX) return null;
      let t = y;
      for (let i = 0; i < 12; i++) {
        const d = (eeY(t) - y) / eeD(t);
        t -= d;
        if (Math.abs(d) < 1e-13) break;
      }
      lat = Math.asin(clamp(Math.sin(t) / EE_M, -1, 1));
      lon = (EE_M * x * eeD(t)) / Math.max(Math.cos(t), 1e-9);
    }
    if (Math.abs(lon) > PI || Math.abs(lat) > PI / 2) return null;
    q = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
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

/**
 * Where the camera is on each frame of a recording. The projection never changes inside a clip; the centre and the
 * zoom may. Everything here is a function of how far through the clip the frame is, so frames never depend on timing.
 */
import { MAX_ZOOM, MIN_ZOOM, type View } from '@fantasim/render';

/** A camera position that can be saved and come back to: centre in radians and zoom. It fits any map shape. */
export interface CameraKey {
  lon: number;
  lat: number;
  zoom: number;
}

export type Easing = 'smooth' | 'linear';

export type CameraPlan =
  /** As the map is now, held still. */
  | { kind: 'still' }
  /** The planet turns under the camera through this many degrees over the clip. Negative turns the other way. */
  | { kind: 'spin'; degrees: number }
  /** From one saved position to another. */
  | { kind: 'path'; start: CameraKey; end: CameraKey; easing: Easing };

const PI = Math.PI, TAU = 2 * Math.PI;
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** A longitude brought into -pi (included) to pi (not included). */
export function wrapLon(lon: number): number {
  return ((((lon + PI) % TAU) + TAU) % TAU) - PI;
}

/** The turn from one longitude to another the short way round: between -pi and pi, positive eastwards. */
export function lonDelta(from: number, to: number): number {
  const d = wrapLon(to - from);
  // Exactly half way round could go either way: east, so the answer does not flip with rounding.
  return d === -PI ? PI : d;
}

/** Slow at both ends, quick in the middle (smoothstep). 0 gives 0 and 1 gives 1. */
export function ease(t: number, easing: Easing = 'smooth'): number {
  const x = clamp(t, 0, 1);
  return easing === 'linear' ? x : x * x * (3 - 2 * x);
}

/**
 * Between two saved positions, `t` of the way (0 to 1, before easing): the short way round in longitude, straight in
 * latitude, and the zoom by equal ratios, so going from 1 to 4 passes 2 half way and the land grows at a steady pace.
 */
export function betweenKeys(a: CameraKey, b: CameraKey, t: number, easing: Easing = 'smooth'): CameraKey {
  const e = ease(t, easing);
  const za = clamp(a.zoom, MIN_ZOOM, MAX_ZOOM), zb = clamp(b.zoom, MIN_ZOOM, MAX_ZOOM);
  return {
    lon: wrapLon(a.lon + lonDelta(a.lon, b.lon) * e),
    lat: clamp(a.lat + (b.lat - a.lat) * e, -PI / 2, PI / 2),
    zoom: e <= 0 ? za : e >= 1 ? zb : Math.exp(Math.log(za) + (Math.log(zb) - Math.log(za)) * e),
  };
}

/** The view of the frame that is `t` of the way through the clip (0 to 1). `base` is the map as it was when the recording began. */
export function cameraAt(plan: CameraPlan, base: View, t: number): View {
  const x = clamp(t, 0, 1);
  if (plan.kind === 'spin') return { ...base, lon: wrapLon(base.lon + (plan.degrees * PI) / 180 * x) };
  if (plan.kind === 'path') return { ...betweenKeys(plan.start, plan.end, x, plan.easing), proj: base.proj };
  return base;
}

/** True when two frames' views are the same picture. */
export function sameView(a: View, b: View): boolean {
  return a.proj === b.proj && a.lon === b.lon && a.lat === b.lat && a.zoom === b.zoom;
}

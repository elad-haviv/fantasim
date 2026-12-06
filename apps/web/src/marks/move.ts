/** Moving a whole path or zone over the sphere. */
import { lonLatToXYZ, updateAnnotation, xyzToLonLat, type Annotations, type LonLat, type Vec3 } from '@fantasim/core';

/**
 * Turn the points the shortest way that carries `from` to `to` (unit vectors): one rotation of the sphere about the
 * axis square to both. Every point moves by the same rotation, so lengths and angles of the shape are kept.
 */
export function rotatePoints(points: LonLat[], from: Vec3, to: Vec3): LonLat[] {
  const ax: Vec3 = [from[1] * to[2] - from[2] * to[1], from[2] * to[0] - from[0] * to[2], from[0] * to[1] - from[1] * to[0]];
  const sin = Math.hypot(ax[0], ax[1], ax[2]);
  const cos = from[0] * to[0] + from[1] * to[1] + from[2] * to[2];
  // No turn at all, or the far side of the planet, where the shortest way is not defined.
  if (sin < 1e-12) return points;
  const k: Vec3 = [ax[0] / sin, ax[1] / sin, ax[2] / sin];
  return points.map((p) => {
    const v = lonLatToXYZ(p[0], p[1]);
    // Rodrigues' rotation of v about k.
    const d = k[0] * v[0] + k[1] * v[1] + k[2] * v[2];
    const c: Vec3 = [k[1] * v[2] - k[2] * v[1], k[2] * v[0] - k[0] * v[2], k[0] * v[1] - k[1] * v[0]];
    return xyzToLonLat([
      v[0] * cos + c[0] * sin + k[0] * d * (1 - cos),
      v[1] * cos + c[1] * sin + k[1] * d * (1 - cos),
      v[2] * cos + c[2] * sin + k[2] * d * (1 - cos),
    ]);
  });
}

/** Put a path or zone's corners somewhere else, all at once. Other kinds of mark are left alone. */
export function setPoints(a: Annotations, id: string, points: LonLat[]): Annotations {
  const item = a.items.find((x) => x.id === id);
  if (!item || (item.kind !== 'path' && item.kind !== 'zone') || points.length !== item.points.length) return a;
  return updateAnnotation(a, id, { points });
}

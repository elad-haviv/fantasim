/** Node glyphs as SVG path data in unit size (about radius 1), shared by the canvas and the legend. */
import type { Shape } from './model';

const poly = (pts: [number, number][]): string => 'M' + pts.map(([x, y]) => `${x.toFixed(3)},${y.toFixed(3)}`).join('L') + 'Z';
const around = (n: number, r: number, turn = -Math.PI / 2, inner?: number): [number, number][] => {
  const pts: [number, number][] = [];
  const steps = inner ? n * 2 : n;
  for (let i = 0; i < steps; i++) {
    const a = turn + (i * Math.PI * 2) / steps;
    const rr = inner && i % 2 ? inner : r;
    pts.push([Math.cos(a) * rr, Math.sin(a) * rr]);
  }
  return pts;
};
const circle = (r: number) => `M${r},0A${r},${r} 0 1,1 ${-r},0A${r},${r} 0 1,1 ${r},0Z`;

export const SHAPE_PATH: Record<Shape, string> = {
  circle: circle(1),
  square: 'M-0.86,-0.86H0.86V0.86H-0.86Z',
  triangle: poly([[0, -1.15], [1.05, 0.78], [-1.05, 0.78]]),
  diamond: poly([[0, -1.2], [1.1, 0], [0, 1.2], [-1.1, 0]]),
  ring: circle(1) + circle(0.48),
  hexagon: poly(around(6, 1.05, 0)),
  cross: poly([[-0.35, -1], [0.35, -1], [0.35, -0.35], [1, -0.35], [1, 0.35], [0.35, 0.35], [0.35, 1], [-0.35, 1], [-0.35, 0.35], [-1, 0.35], [-1, -0.35], [-0.35, -0.35]]),
  down: poly([[0, 1.15], [1.05, -0.78], [-1.05, -0.78]]),
  star: poly(around(5, 1.25, -Math.PI / 2, 0.55)),
  planet: circle(0.8) + 'M-1.3,0.12H1.3V-0.12H-1.3Z',
  pin: 'M0,1.25L-0.82,0.1A0.85,0.85 0 1,1 0.82,0.1Z',
  page: 'M-0.8,-1H0.35L0.8,-0.55V1H-0.8Z',
};

/** Shapes with a hole, drawn with the even-odd rule. */
export const EVEN_ODD: Partial<Record<Shape, true>> = { ring: true };

const cache = new Map<Shape, Path2D>();
export function shapePath(s: Shape): Path2D {
  let p = cache.get(s);
  if (!p) cache.set(s, (p = new Path2D(SHAPE_PATH[s])));
  return p;
}

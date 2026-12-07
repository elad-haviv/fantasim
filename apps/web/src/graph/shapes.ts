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

/** Unit outlines as point lists (circles as null), for adding many nodes to one canvas path. */
const POINTS: Record<Shape, [number, number][][] | null> = (() => {
  const parse = (d: string): [number, number][][] => {
    if (d.includes('A')) return [];
    return d.split('M').filter(Boolean).map((sub) => {
      const pts: [number, number][] = [];
      let cx = 0, cy = 0;
      for (const m of sub.replace(/Z/g, '').matchAll(/([HVL]?)(-?[\d.]+)(?:,(-?[\d.]+))?/g)) {
        if (m[1] === 'H') cx = +m[2];
        else if (m[1] === 'V') cy = +m[2];
        else { cx = +m[2]; cy = +m[3]; }
        pts.push([cx, cy]);
      }
      return pts;
    });
  };
  const out = {} as Record<Shape, [number, number][][] | null>;
  for (const s of Object.keys(SHAPE_PATH) as Shape[]) out[s] = SHAPE_PATH[s].includes('A') ? null : parse(SHAPE_PATH[s]);
  // The pin: a point below a round head, sampled.
  const pin: [number, number][] = [[0, 1.25]];
  for (let i = 0; i <= 12; i++) { const a = Math.PI * (0.82 + (1.36 * i) / 12); pin.push([Math.cos(a) * 0.85, -0.45 + Math.sin(a) * 0.85]); }
  out.pin = [pin];
  out.planet = null;
  return out;
})();

/** Add a node's outline at (x, y) with radius r to the current path. */
export function traceShape(ctx: CanvasRenderingContext2D, s: Shape, x: number, y: number, r: number): void {
  if (s === 'circle' || s === 'ring' || s === 'planet') {
    const rr = s === 'planet' ? r * 0.8 : r;
    ctx.moveTo(x + rr, y);
    ctx.arc(x, y, rr, 0, Math.PI * 2);
    if (s === 'ring') { ctx.moveTo(x + r * 0.48, y); ctx.arc(x, y, r * 0.48, 0, Math.PI * 2); }
    if (s === 'planet') ctx.rect(x - r * 1.3, y - r * 0.12, r * 2.6, r * 0.24);
    return;
  }
  for (const poly of POINTS[s] ?? []) {
    poly.forEach(([px, py], i) => (i ? ctx.lineTo(x + px * r, y + py * r) : ctx.moveTo(x + px * r, y + py * r)));
    ctx.closePath();
  }
}

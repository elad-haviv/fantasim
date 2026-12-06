/**
 * Drawing your marks on the 2D canvas that lies over the map, and finding the mark under the cursor.
 *
 * Lines follow great circles, so they are cut into short steps on the sphere first and each step is projected.
 * - Globe: steps on the far side are not drawn; a zone that runs over the horizon is filled up to the horizon.
 * - Disc: the whole planet is on show; a zone round the far point is filled from its outline out to the rim.
 * - Flat, oval and Equal Earth maps have a left and a right edge. A shape is laid out unbroken in the view's own
 *   longitude (which may run past the edge), drawn once on each side and clipped to the map, so nothing is drawn
 *   across the map when a shape wraps round. A zone round a pole is closed along the top or bottom edge.
 */
import {
  annotationCentre, greatCircleLine, interpolate, lonLatToXYZ,
  type Annotation, type LonLat, type Vec3,
} from '@fantasim/core';
import { projectLocal, projectXYZ, toLocal, type Frame, type MapStyle } from '@fantasim/render';
import { ICONS } from './icons';

export type Tool = 'select' | 'marker' | 'path' | 'zone' | 'label';
/** A path or zone still being drawn. */
export interface Draft {
  kind: 'path' | 'zone';
  points: LonLat[];
}

/** A corner of the selected path or zone on screen, or the spot between two corners where a new one can be pulled out. */
export interface Handle {
  /** For a corner, its index. For a spot between corners, the index the new corner would get. */
  index: number;
  x: number;
  y: number;
  between: boolean;
}

type Hit =
  | { id: string; kind: 'marker'; x: number; y: number; r: number }
  | { id: string; kind: 'label'; x0: number; y0: number; x1: number; y1: number }
  | { id: string; kind: 'path'; stroke: Path2D; width: number }
  | { id: string; kind: 'zone'; stroke: Path2D; fill: Path2D | null; rule: CanvasFillRule };

/** What was drawn last, for finding the mark under the cursor. */
export interface Scene {
  hits: Hit[];
  handles: Handle[];
  /** Where the first corner of the shape being drawn is on screen: clicking it closes a zone. */
  draftStart: [number, number] | null;
}
export const EMPTY_SCENE: Scene = { hits: [], handles: [], draftStart: null };

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";
const PAPER = '#f7f0df';
const INK = '#2b2118';
const FOCUS = '#1f5fa8';
const TAU = Math.PI * 2;
const HALF = Math.PI / 2;
const wrap = (d: number) => d - TAU * Math.round(d / TAU);

/** How much marks grow as the map is zoomed: a little, so they neither swamp a small map nor vanish on a close one. */
export const markScale = (zoom: number) => Math.min(1.9, Math.max(0.8, 1 + 0.15 * Math.log2(Math.max(zoom, 0.01))));
/** No text on the map is smaller than this, in pixels. */
const MIN_TEXT = 12.5;

const lines = new WeakMap<Annotation, Vec3[]>();
function lineOf(item: Annotation & { points: LonLat[] }): Vec3[] {
  let line = lines.get(item);
  if (!line) lines.set(item, (line = greatCircleLine(item.points, item.kind === 'zone', 1)));
  return line;
}

interface Shape {
  stroke: Path2D;
  fill: Path2D | null;
  rule: CanvasFillRule;
  /** False when all of it is on the far side of the globe. */
  seen: boolean;
}

const edged = (F: Frame) => F.proj !== 'globe' && F.proj !== 'azimuthal';

/** The outline of a flat or oval map, to clip to. */
function mapOutline(F: Frame): Path2D {
  const p = new Path2D();
  const N = 48;
  for (let i = 0; i <= N; i++) {
    const s = projectLocal(F, Math.PI, -HALF + (Math.PI * i) / N);
    if (i) p.lineTo(s[0], s[1]);
    else p.moveTo(s[0], s[1]);
  }
  for (let i = N; i >= 0; i--) {
    const s = projectLocal(F, -Math.PI, -HALF + (Math.PI * i) / N);
    p.lineTo(s[0], s[1]);
  }
  p.closePath();
  return p;
}

/** Whether a closed line goes round the axis `f` (so `f` and the point opposite are on different sides of it). */
function windsRound(F: Frame, line: Vec3[], axis: 'f' | 'n'): boolean {
  let sum = 0, prev = 0;
  for (let i = 0; i < line.length; i++) {
    const v = line[i];
    const a = v[0] * F.e[0] + v[1] * F.e[1];
    const b = v[0] * F.n[0] + v[1] * F.n[1] + v[2] * F.n[2];
    const c = v[0] * F.f[0] + v[1] * F.f[1] + v[2] * F.f[2];
    const ang = axis === 'f' ? Math.atan2(b, a) : Math.atan2(a, c);
    if (i) sum += wrap(ang - prev);
    prev = ang;
  }
  return Math.abs(sum) > Math.PI;
}

/** The side of a zone its corners lean to: positive when the middle of the line is on the same side as `axis`. */
function leansTo(line: Vec3[], axis: readonly number[]): number {
  let d = 0;
  for (const v of line) d += v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2];
  return d;
}

/** A line on the sphere as paths on screen: one to stroke and, for a closed line, one to fill. */
function buildShape(F: Frame, line: Vec3[], closed: boolean): Shape {
  const stroke = new Path2D();
  let fill: Path2D | null = closed ? new Path2D() : null;
  let rule: CanvasFillRule = 'nonzero';
  let seen = false;
  const n = line.length;
  if (F.proj === 'globe') {
    let pen = false;
    for (let i = 0; i < n; i++) {
      const v = line[i];
      const a = v[0] * F.e[0] + v[1] * F.e[1];
      const b = v[0] * F.n[0] + v[1] * F.n[1] + v[2] * F.n[2];
      const c = v[0] * F.f[0] + v[1] * F.f[1] + v[2] * F.f[2];
      let x: number, y: number;
      if (c >= 0) {
        x = F.cx + a * F.k;
        y = F.cy - b * F.k;
        if (pen) stroke.lineTo(x, y);
        else stroke.moveTo(x, y);
        pen = seen = true;
      } else {
        // A point on the far side is slid out to the horizon, so the fill follows the rim of the globe.
        const r = Math.hypot(a, b) || 1;
        x = F.cx + (a / r) * F.k;
        y = F.cy - (b / r) * F.k;
        pen = false;
      }
      if (fill) {
        if (i) fill.lineTo(x, y);
        else fill.moveTo(x, y);
      }
    }
    if (!seen) fill = null;
    fill?.closePath();
  } else if (F.proj === 'azimuthal') {
    let pen = false, px = 0, py = 0;
    for (let i = 0; i < n; i++) {
      const v = line[i];
      const s = projectXYZ(F, v[0], v[1], v[2]);
      if (!s) {
        pen = false;
        continue;
      }
      // Next to the far point a short step can cross the whole disc: that is a jump, not a line.
      if (pen && Math.hypot(s[0] - px, s[1] - py) < F.k * 1.5) stroke.lineTo(s[0], s[1]);
      else stroke.moveTo(s[0], s[1]);
      if (fill) {
        if (seen) fill.lineTo(s[0], s[1]);
        else fill.moveTo(s[0], s[1]);
      }
      pen = seen = true;
      px = s[0];
      py = s[1];
    }
    if (fill) {
      fill.closePath();
      if (windsRound(F, line, 'f') && leansTo(line, F.f) < 0) {
        // The far point is inside the zone, and the far point is the whole rim: fill between the outline and the rim.
        fill.moveTo(F.cx + 2 * F.k, F.cy);
        fill.arc(F.cx, F.cy, 2 * F.k, 0, TAU);
        rule = 'evenodd';
      }
    }
  } else {
    const lon = new Float64Array(n), lat = new Float64Array(n);
    let min = Infinity, max = -Infinity, raw = 0;
    for (let i = 0; i < n; i++) {
      const l = toLocal(F, line[i][0], line[i][1], line[i][2]);
      lon[i] = i ? lon[i - 1] + wrap(l[0] - raw) : l[0];
      raw = l[0];
      lat[i] = l[1];
      if (lon[i] < min) min = lon[i];
      if (lon[i] > max) max = lon[i];
    }
    // A closed line that ends a full turn from where it began goes round a pole.
    const turn = closed && n > 1 && Math.abs(lon[n - 1] - lon[0]) > Math.PI;
    const pole = turn ? (leansTo(line, F.n) >= 0 ? HALF : -HALF) : 0;
    for (let k = -1; k <= 1; k++) {
      const off = k * TAU;
      if (max + off < -Math.PI || min + off > Math.PI) continue;
      for (let i = 0; i < n; i++) {
        const s = projectLocal(F, lon[i] + off, lat[i]);
        if (i) stroke.lineTo(s[0], s[1]);
        else stroke.moveTo(s[0], s[1]);
        if (fill) {
          if (i) fill.lineTo(s[0], s[1]);
          else fill.moveTo(s[0], s[1]);
        }
      }
      if (fill) {
        if (turn) {
          const a = projectLocal(F, lon[n - 1] + off, pole), b = projectLocal(F, lon[0] + off, pole);
          fill.lineTo(a[0], a[1]);
          fill.lineTo(b[0], b[1]);
        }
        fill.closePath();
      }
    }
    seen = n > 0;
  }
  return { stroke, fill, rule, seen };
}

function place(F: Frame, p: LonLat): [number, number] | null {
  const v = lonLatToXYZ(p[0], p[1]);
  return projectXYZ(F, v[0], v[1], v[2]);
}

/** Where a name goes, or null where it should not be written: on the disc map the far side is stretched along the rim, and names pile up there. */
function nameSpot(F: Frame, v: Vec3): [number, number] | null {
  if (F.proj === 'azimuthal' && v[0] * F.f[0] + v[1] * F.f[1] + v[2] * F.f[2] < -0.8) return null;
  return projectXYZ(F, v[0], v[1], v[2]);
}

const iconPaths = new Map<string, Path2D>();
function iconPath(d: string): Path2D {
  let p = iconPaths.get(d);
  if (!p) iconPaths.set(d, (p = new Path2D(d)));
  return p;
}

function haloText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, colour: string, px: number, halo: number) {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = PAPER;
  ctx.globalAlpha = 0.92;
  ctx.lineWidth = Math.max(3, px * halo);
  ctx.strokeText(text, x, y);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y);
}

const spacing = (ctx: CanvasRenderingContext2D, value: string) => {
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
};

export interface MarksInput {
  /** The marks to draw: those in groups that are shown. */
  items: Annotation[];
  selected: string | null;
  /** The chosen corner of the selected path or zone. */
  vertex: number | null;
  draft: Draft | null;
  /** Where the cursor is on the planet, for the line from the last corner of a shape being drawn. */
  cursor: LonLat | null;
  zoom: number;
  style: MapStyle;
}

/** Draw every mark, then the selection and the shape being drawn. Returns what is needed to find a mark by position. */
export function drawMarks(ctx: CanvasRenderingContext2D, F: Frame, input: MarksInput): Scene {
  const scene: Scene = { hits: [], handles: [], draftStart: null };
  const { items, selected } = input;
  if (!items.length && !input.draft) return scene;
  const zs = markScale(input.zoom);
  const sat = input.style === 'satellite';
  const clip = edged(F) ? mapOutline(F) : null;
  const clipped = (draw: () => void) => {
    if (!clip) return draw();
    ctx.save();
    ctx.clip(clip);
    draw();
    ctx.restore();
  };
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const names: { text: string; x: number; y: number; colour: string }[] = [];
  let chosen: { item: Annotation; shape: Shape } | null = null;

  // Zones first, then paths over them, then markers and labels on top.
  for (const item of items) {
    if (item.kind !== 'zone') continue;
    const shape = buildShape(F, lineOf(item), true);
    if (!shape.seen) continue;
    clipped(() => {
      if (shape.fill && item.fill > 0) {
        ctx.globalAlpha = item.fill;
        ctx.fillStyle = item.colour;
        ctx.fill(shape.fill, shape.rule);
        ctx.globalAlpha = 1;
      }
      ctx.setLineDash([]);
      if (sat) {
        ctx.strokeStyle = 'rgba(247, 240, 223, 0.75)';
        ctx.lineWidth = 1.6 * zs + 2;
        ctx.stroke(shape.stroke);
      }
      ctx.strokeStyle = item.colour;
      ctx.lineWidth = 1.6 * zs;
      ctx.stroke(shape.stroke);
    });
    scene.hits.push({ id: item.id, kind: 'zone', stroke: shape.stroke, fill: item.fill > 0.02 ? shape.fill : null, rule: shape.rule });
    if (item.id === selected) chosen = { item, shape };
    const mid = annotationCentre(item);
    const c = nameSpot(F, lonLatToXYZ(mid[0], mid[1]));
    if (c && item.name.trim()) names.push({ text: item.name.trim(), x: c[0], y: c[1], colour: item.colour });
  }
  for (const item of items) {
    if (item.kind !== 'path') continue;
    const line = lineOf(item);
    const shape = buildShape(F, line, false);
    if (!shape.seen) continue;
    const w = item.width * zs;
    clipped(() => {
      // A pale edge under the line keeps a dark road readable over dark land and sea.
      ctx.setLineDash([]);
      ctx.strokeStyle = sat ? 'rgba(247, 240, 223, 0.8)' : 'rgba(247, 240, 223, 0.55)';
      ctx.lineWidth = w + (sat ? 2.6 : 2);
      ctx.stroke(shape.stroke);
      ctx.setLineDash(item.style === 'dashed' ? [w * 2.6 + 2, w * 2.2 + 2] : []);
      ctx.strokeStyle = item.colour;
      ctx.lineWidth = w;
      ctx.stroke(shape.stroke);
      ctx.setLineDash([]);
    });
    scene.hits.push({ id: item.id, kind: 'path', stroke: shape.stroke, width: w });
    if (item.id === selected) chosen = { item, shape };
    if (item.name.trim()) {
      const m = line[Math.floor(line.length / 2)];
      const s = nameSpot(F, m);
      if (s) names.push({ text: item.name.trim(), x: s[0], y: s[1] - w / 2 - 10, colour: item.colour });
    }
  }

  // The selected path or zone glows, under the markers.
  if (chosen) {
    const { shape } = chosen;
    clipped(() => {
      ctx.strokeStyle = 'rgba(31, 95, 168, 0.4)';
      ctx.lineWidth = 9;
      ctx.stroke(shape.stroke);
    });
  }

  // Names of zones and paths, in the italic an atlas uses for regions.
  const namePx = Math.max(MIN_TEXT, 13.5 * zs);
  ctx.font = `italic ${namePx}px ${SERIF}`;
  // Over the satellite picture a coloured name sinks into the land, so names there are in plain ink on a wider edge.
  const nameHalo = sat ? 0.36 : 0.26;
  for (const n of names) haloText(ctx, n.text, n.x, n.y, sat ? INK : n.colour, namePx, nameHalo);

  for (const item of items) {
    if (item.kind !== 'marker') continue;
    const s = place(F, [item.lon, item.lat]);
    if (!s) continue;
    const icon = ICONS[item.icon];
    const size = 22 * zs;
    const u = size / 24;
    // The middle of the icon on screen: a pin stands on its place, the others sit on it.
    const mx = s[0] + (12 - icon.anchor[0]) * u, my = s[1] + (12 - icon.anchor[1]) * u;
    if (item.id === selected) {
      ctx.beginPath();
      ctx.arc(mx, my, size * 0.86, 0, TAU);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fill();
      ctx.strokeStyle = FOCUS;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    ctx.save();
    ctx.translate(mx - 12 * u, my - 12 * u);
    ctx.scale(u, u);
    const path = iconPath(icon.d);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = PAPER;
    ctx.lineWidth = (sat ? 4.2 : 3.4) / u;
    ctx.stroke(path);
    ctx.fillStyle = item.colour;
    ctx.fill(path, 'evenodd');
    ctx.restore();
    scene.hits.push({ id: item.id, kind: 'marker', x: mx, y: my, r: Math.max(13, size * 0.7) });
    if (item.name.trim()) {
      ctx.font = `${namePx}px ${SERIF}`;
      haloText(ctx, item.name.trim(), s[0], my + size / 2 + namePx * 0.72, sat ? INK : item.colour, namePx, nameHalo);
    }
  }

  for (const item of items) {
    if (item.kind !== 'label') continue;
    const s = place(F, [item.lon, item.lat]);
    if (!s) continue;
    const px = Math.max(MIN_TEXT, item.size * zs);
    const caps = item.style === 'caps';
    const text = (item.text.trim() || 'Label');
    ctx.font = `${item.style === 'italic' ? 'italic ' : ''}${item.style === 'bold' ? '700 ' : caps ? '600 ' : ''}${px}px ${SERIF}`;
    spacing(ctx, caps ? `${(px * 0.16).toFixed(2)}px` : '0px');
    const shown = caps ? text.toUpperCase() : text;
    haloText(ctx, shown, s[0], s[1], item.colour, px, 0.22);
    const w = ctx.measureText(shown).width / 2 + 6, h = px * 0.62 + 4;
    spacing(ctx, '0px');
    scene.hits.push({ id: item.id, kind: 'label', x0: s[0] - w, y0: s[1] - h, x1: s[0] + w, y1: s[1] + h });
    if (item.id === selected) {
      ctx.strokeStyle = FOCUS;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(s[0] - w, s[1] - h, 2 * w, 2 * h);
      ctx.setLineDash([]);
    }
  }

  // Corners of the selected path or zone, and the spots between them.
  if (chosen && (chosen.item.kind === 'path' || chosen.item.kind === 'zone')) {
    const pts = chosen.item.points;
    const closed = chosen.item.kind === 'zone';
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      if (j === 0 && !closed) break;
      const s = place(F, interpolate(pts[i], pts[j], 0.5));
      if (s) scene.handles.push({ index: i + 1, x: s[0], y: s[1], between: true });
    }
    for (let i = 0; i < pts.length; i++) {
      const s = place(F, pts[i]);
      if (s) scene.handles.push({ index: i, x: s[0], y: s[1], between: false });
    }
    for (const h of scene.handles) {
      const on = !h.between && h.index === input.vertex;
      ctx.beginPath();
      ctx.arc(h.x, h.y, h.between ? 3.5 : on ? 6.5 : 5.5, 0, TAU);
      ctx.fillStyle = on ? FOCUS : h.between ? 'rgba(255, 255, 255, 0.75)' : '#fff';
      ctx.fill();
      ctx.strokeStyle = on ? '#fff' : FOCUS;
      ctx.lineWidth = h.between ? 1.2 : 2;
      ctx.stroke();
    }
  }

  // The shape being drawn: its corners so far and a line to the cursor.
  const draft = input.draft;
  if (draft) {
    const pts = input.cursor ? [...draft.points, input.cursor] : draft.points;
    const zone = draft.kind === 'zone' && pts.length >= 3;
    const shape = buildShape(F, greatCircleLine(pts, zone, 1), zone);
    clipped(() => {
      if (shape.fill) {
        ctx.fillStyle = 'rgba(31, 95, 168, 0.16)';
        ctx.fill(shape.fill, shape.rule);
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 4;
      ctx.stroke(shape.stroke);
      ctx.strokeStyle = FOCUS;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.stroke(shape.stroke);
      ctx.setLineDash([]);
    });
    draft.points.forEach((p, i) => {
      const s = place(F, p);
      if (!s) return;
      if (i === 0) scene.draftStart = s;
      ctx.beginPath();
      ctx.arc(s[0], s[1], i === 0 ? 6 : 4.5, 0, TAU);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.strokeStyle = FOCUS;
      ctx.lineWidth = 2;
      ctx.stroke();
    });
  }
  return scene;
}

export type Found =
  | { what: 'corner'; index: number }
  | { what: 'between'; index: number }
  | { what: 'item'; id: string; kind: Annotation['kind'] }
  | null;

/**
 * What is under a point of the map (in CSS pixels), topmost first: a corner of the selected shape, then markers and
 * labels, then paths, then zones. `ctx` is only used to ask whether a point is on a path.
 */
export function findAt(ctx: CanvasRenderingContext2D, scene: Scene, x: number, y: number): Found {
  // A corner wins over the spot between corners when both are in reach.
  for (const between of [false, true]) {
    let best: Handle | null = null, bestD = between ? 8 : 11;
    for (const h of scene.handles) {
      const d = Math.hypot(h.x - x, h.y - y);
      if (h.between === between && d <= bestD) {
        best = h;
        bestD = d;
      }
    }
    if (best) return { what: between ? 'between' : 'corner', index: best.index };
  }
  const hits = scene.hits;
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i];
    if (h.kind === 'marker' && Math.hypot(h.x - x, h.y - y) <= h.r) return { what: 'item', id: h.id, kind: 'marker' };
    if (h.kind === 'label' && x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1) return { what: 'item', id: h.id, kind: 'label' };
  }
  // isPointInStroke and isPointInPath take the point in canvas pixels and the path through the current transform.
  const t = ctx.getTransform();
  const cx = x * t.a + t.e, cy = y * t.d + t.f;
  ctx.save();
  ctx.setLineDash([]);
  let found: Found = null;
  for (let i = hits.length - 1; i >= 0 && !found; i--) {
    const h = hits[i];
    if (h.kind !== 'path') continue;
    ctx.lineWidth = Math.max(12, h.width + 8);
    if (ctx.isPointInStroke(h.stroke, cx, cy)) found = { what: 'item', id: h.id, kind: 'path' };
  }
  ctx.lineWidth = 10;
  for (let i = hits.length - 1; i >= 0 && !found; i--) {
    const h = hits[i];
    if (h.kind === 'zone' && ctx.isPointInStroke(h.stroke, cx, cy)) found = { what: 'item', id: h.id, kind: 'zone' };
  }
  for (let i = hits.length - 1; i >= 0 && !found; i--) {
    const h = hits[i];
    if (h.kind === 'zone' && h.fill && ctx.isPointInPath(h.fill, cx, cy, h.rule)) found = { what: 'item', id: h.id, kind: 'zone' };
  }
  ctx.restore();
  return found;
}

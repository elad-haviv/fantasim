/**
 * The year's settlements, capitals, landmarks and routes, drawn on the 2D canvas over the map.
 *
 * Everything has a weight (a capital outweighs a city, a city a village). The heaviest are drawn first and a lighter
 * one that would sit on top of a heavier one is left out, so the map thins itself out as you zoom away and fills in
 * as you zoom in. Names are placed the same way, a little more sparingly.
 */
import { greatCircleLine, lonLatToXYZ, type Vec3 } from '@fantasim/core';
import { projectXYZ, unprojectXYZ, type Frame, type MapStyle } from '@fantasim/render';
import type { LandmarkKind, Rank, YearView } from '@fantasim/sim';

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";

export interface HistoryHit {
  id: string;
  /** The symbol's place and reach, and its name's box when the name is drawn. */
  x: number;
  y: number;
  r: number;
  box: [number, number, number, number] | null;
}
export interface HistoryScene {
  hits: HistoryHit[];
}
export const EMPTY_HISTORY_SCENE: HistoryScene = { hits: [] };

/** The thing under a point of the map, if any. The last drawn wins, as it lies on top. */
export function historyAt(scene: HistoryScene, x: number, y: number): string | null {
  let best: string | null = null, bestD = Infinity;
  for (const h of scene.hits) {
    const d = Math.hypot(h.x - x, h.y - y);
    if (d <= h.r + 5 && d < bestD) {
      best = h.id;
      bestD = d;
    }
  }
  if (best) return best;
  for (const h of scene.hits) if (h.box && x >= h.box[0] && x <= h.box[2] && y >= h.box[1] && y <= h.box[3]) return h.id;
  return null;
}

const RANK_INDEX: Record<Rank, number> = { camp: 0, village: 1, town: 2, city: 3, 'great city': 4 };
const LANDMARK_WEIGHT: Record<LandmarkKind, number> = {
  sea: 36, wonder: 37, 'holy-site': 34, volcano: 31, peak: 31, desert: 30, forest: 30, 'river-mouth': 21, battlefield: 23, ruin: 24,
};
/** Landmarks that are a stretch of the world and not a spot: a name alone, in italics. */
const AREA: Partial<Record<LandmarkKind, true>> = { sea: true, desert: true, forest: true };

interface Item {
  id: string;
  name: string;
  v: Vec3;
  weight: number;
  /** -1 for a landmark. */
  rank: number;
  capital: boolean;
  landmark: LandmarkKind | null;
}
interface Prepared {
  items: Item[];
  routes: { kind: 'road' | 'sea'; line: Vec3[] }[];
}
const prepared = new WeakMap<YearView, Prepared>();
/** Names begin in lower case where they open with "the", for use inside a sentence. On the map they stand alone. */
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Positions on the sphere and weights, worked out once for a year. */
function prepare(view: YearView): Prepared {
  let p = prepared.get(view);
  if (p) return p;
  const items: Item[] = [];
  for (const s of view.settlements) {
    items.push({
      id: s.id, name: cap(s.name), v: lonLatToXYZ(s.lon, s.lat), rank: RANK_INDEX[s.rank], capital: s.capital, landmark: null,
      weight: Math.log10(s.pop + 1) * 10 + (s.capital ? 14 : 0),
    });
  }
  for (const l of view.landmarks) {
    items.push({ id: l.id, name: cap(l.name), v: lonLatToXYZ(l.lon, l.lat), rank: -1, capital: false, landmark: l.kind, weight: LANDMARK_WEIGHT[l.kind] });
  }
  items.sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
  const routes = view.routes.map((r) => ({ kind: r.kind, line: greatCircleLine([r.from, r.to], false, 2) }));
  p = { items, routes };
  prepared.set(view, p);
  return p;
}

interface Inks {
  ink: string;
  paper: string;
  capital: string;
  road: string;
  lane: string;
  sea: string;
  wild: string;
  fire: string;
}
const INKS: Record<MapStyle, Inks> = {
  atlas: {
    ink: '#2b2118', paper: '#f7f0df', capital: '#8a2f1c', road: 'rgba(104, 62, 30, 0.62)', lane: 'rgba(44, 82, 112, 0.6)',
    sea: '#34566e', wild: '#4c4a2a', fire: '#a8321f',
  },
  satellite: {
    ink: '#fdf8ea', paper: '#0b1220', capital: '#ffcf70', road: 'rgba(255, 226, 170, 0.85)', lane: 'rgba(170, 220, 255, 0.75)',
    sea: '#cfe6f7', wild: '#e9efc9', fire: '#ffb089',
  },
};

function symbol(ctx: CanvasRenderingContext2D, it: Item, x: number, y: number, k: Inks, big: boolean): number {
  ctx.lineWidth = 1.4;
  ctx.setLineDash([]);
  if (it.landmark) {
    const s = big ? 6.5 : 5;
    ctx.strokeStyle = k.paper;
    ctx.fillStyle = it.landmark === 'volcano' ? k.fire : k.ink;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    switch (it.landmark) {
      case 'peak':
      case 'volcano':
        ctx.moveTo(x - s, y + s * 0.7);
        ctx.lineTo(x, y - s);
        ctx.lineTo(x + s, y + s * 0.7);
        ctx.closePath();
        break;
      case 'wonder':
        ctx.moveTo(x, y - s);
        ctx.lineTo(x + s, y);
        ctx.lineTo(x, y + s);
        ctx.lineTo(x - s, y);
        ctx.closePath();
        break;
      case 'holy-site':
        for (let i = 0; i < 8; i++) {
          const a = (i * Math.PI) / 4 - Math.PI / 2, r = i % 2 ? s * 0.4 : s * 1.15;
          ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
        }
        ctx.closePath();
        break;
      case 'ruin':
        for (const [dx, dy] of [[-s * 0.7, s * 0.5], [s * 0.7, s * 0.5], [0, -s * 0.6]]) {
          ctx.moveTo(x + dx + 1.7, y + dy);
          ctx.arc(x + dx, y + dy, 1.7, 0, Math.PI * 2);
        }
        break;
      case 'battlefield': {
        // Two crossed strokes.
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(x - s * 0.8, y - s * 0.8);
        ctx.lineTo(x + s * 0.8, y + s * 0.8);
        ctx.moveTo(x + s * 0.8, y - s * 0.8);
        ctx.lineTo(x - s * 0.8, y + s * 0.8);
        ctx.stroke();
        ctx.strokeStyle = k.ink;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        return s;
      }
      default:
        ctx.arc(x, y, s * 0.5, 0, Math.PI * 2);
    }
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fill();
    return s;
  }
  const r = [1.8, 2.6, 3.6, 4.8, 6.2][it.rank] + (big ? 1 : 0);
  ctx.beginPath();
  ctx.arc(x, y, r + (it.capital ? 2.6 : 0), 0, Math.PI * 2);
  ctx.fillStyle = k.paper;
  ctx.strokeStyle = k.paper;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.fill();
  if (it.capital) {
    // A capital: a ring round a solid dot, in red ink.
    ctx.strokeStyle = k.capital;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(x, y, r + 2.2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = k.capital;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(1.8, r - 0.6), 0, Math.PI * 2);
    ctx.fill();
    return r + 2.6;
  }
  ctx.strokeStyle = k.ink;
  ctx.fillStyle = k.ink;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (it.rank <= 0) ctx.fill();
  else {
    ctx.stroke();
    // Towns and up have a solid heart; a village is an open ring.
    if (it.rank >= 2) {
      ctx.beginPath();
      ctx.arc(x, y, r - 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return r;
}

function fontOf(it: Item, emphasise: boolean): { font: string; px: number } {
  if (it.landmark) {
    const px = it.landmark === 'sea' ? 15 : 13.5;
    return { font: `italic ${emphasise ? '600 ' : ''}${px}px ${SERIF}`, px };
  }
  const px = [12.5, 13, 14, 15.5, 17.5][it.rank] + (it.capital ? 1 : 0);
  return { font: `${it.rank >= 3 || it.capital || emphasise ? '600 ' : ''}${px}px ${SERIF}`, px };
}

export interface HistoryDrawOptions {
  zoom: number;
  style: MapStyle;
  selected: string | null;
  hover: string | null;
  routes: boolean;
  /** Names are left out while the map is being moved quickly: placing them is the costly part. */
  names: boolean;
  /** Parts of the picture that something else covers (the tool strip), as left, top, right, bottom: no name is written there. */
  keepOut?: [number, number, number, number][];
}

/** Draw the year. Gives back what was drawn and where, for finding the thing under the cursor. */
export function drawHistory(ctx: CanvasRenderingContext2D, F: Frame, view: YearView, o: HistoryDrawOptions): HistoryScene {
  const { items, routes } = prepare(view);
  const k = INKS[o.style];
  const hits: HistoryHit[] = [];
  const disc = F.proj === 'azimuthal';
  const spot = (v: Vec3) => (disc && v[0] * F.f[0] + v[1] * F.f[1] + v[2] * F.f[2] < -0.8 ? null : projectXYZ(F, v[0], v[1], v[2]));
  const jump = Math.max(40, Math.min(Math.max(F.w, F.h) * 0.25, F.k * 0.6));

  if (o.routes && routes.length) {
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const kind of ['sea', 'road'] as const) {
      ctx.beginPath();
      for (const r of routes) {
        if (r.kind !== kind) continue;
        let px = 0, py = 0, has = false;
        for (const v of r.line) {
          const s = spot(v);
          if (!s) {
            has = false;
            continue;
          }
          if (has && Math.abs(s[0] - px) + Math.abs(s[1] - py) < jump) ctx.lineTo(s[0], s[1]);
          else ctx.moveTo(s[0], s[1]);
          px = s[0];
          py = s[1];
          has = true;
        }
      }
      ctx.strokeStyle = kind === 'road' ? k.road : k.lane;
      ctx.lineWidth = kind === 'road' ? 1.25 : 1.2;
      ctx.setLineDash(kind === 'road' ? [5, 3.5] : [1.5, 4.5]);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // The heaviest first. A cell of a coarse grid remembers what already sits there.
  const GRID = 18;
  const cols = Math.ceil(F.w / GRID) + 2, rows = Math.ceil(F.h / GRID) + 2;
  const taken = new Uint8Array(cols * rows);
  const boxes: [number, number, number, number][] = [];
  const maxNames = o.zoom < 1.4 ? 26 : o.zoom < 3 ? 44 : 90;
  let names = 0;
  const free = (b: [number, number, number, number]) => {
    for (const q of boxes) if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return false;
    return true;
  };
  // A name stays on the planet: every part of its box lies inside the map's outline (the globe's limb, the curved
  // sides of Mollweide and Equal Earth), with a little room to spare, and clear of what covers the map.
  const onMap = (x: number, y: number) => unprojectXYZ(F, x, y) !== null;
  const inside = (b: [number, number, number, number]) => {
    const l = b[0] - 3, r = b[2] + 3, t = b[1] - 2, bt = b[3] + 2, mx = (l + r) / 2;
    if (!(onMap(l, t) && onMap(r, t) && onMap(l, bt) && onMap(r, bt) && onMap(mx, t) && onMap(mx, bt))) return false;
    for (const q of o.keepOut ?? []) if (b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]) return false;
    return true;
  };
  ctx.textBaseline = 'middle';
  const late: { it: Item; x: number; y: number }[] = [];
  const place = (it: Item, x: number, y: number, force: boolean) => {
    const area = it.landmark !== null && AREA[it.landmark] === true;
    const emphasise = force;
    let r = 0;
    if (!area) r = symbol(ctx, it, x, y, k, force);
    let box: [number, number, number, number] | null = null;
    if (force || (o.names && names < maxNames)) {
      const { font, px } = fontOf(it, emphasise);
      ctx.font = font;
      const w = ctx.measureText(it.name).width;
      // To the right of the symbol; to the left when that is taken; an area's name sits on its middle.
      // The symbol keeps a box of its own (six pixels each way), so the name starts clear of it.
      const g = Math.max(r, 5) + 5;
      // An area whose middle is near the edge of the map has its name moved in, sideways first, until it fits.
      const tries: [number, number][] = area
        ? [[x - w / 2, y], [x - w * 0.25, y], [x - w * 0.75, y], [x, y], [x - w, y], [x - w / 2, y - px * 1.6], [x - w / 2, y + px * 1.6]]
        : [[x + g, y], [x - g - w, y], [x - w / 2, y - g - px * 0.45], [x - w / 2, y + g + px * 0.45]];
      const boxOf = (tx: number, ty: number): [number, number, number, number] => [tx - 3, ty - px * 0.62, tx + w + 3, ty + px * 0.62];
      // The selected thing, and the one under the cursor, are named whatever is in the way: where the name fits on the map if anywhere.
      const forced = force ? (tries.find(([tx, ty]) => inside(boxOf(tx, ty))) ?? tries[0]) : null;
      for (const [tx, ty] of forced ? [forced] : tries) {
        const b = boxOf(tx, ty);
        if (!force && (!free(b) || b[0] < 2 || b[2] > F.w - 2 || !inside(b))) continue;
        if (force) {
          // Over whatever is already written there, on a plate of its own.
          ctx.fillStyle = k.paper;
          ctx.globalAlpha = 0.94;
          ctx.beginPath();
          ctx.roundRect(b[0] - 2, b[1] - 1, b[2] - b[0] + 4, b[3] - b[1] + 2, 4);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        ctx.lineJoin = 'round';
        ctx.strokeStyle = k.paper;
        ctx.globalAlpha = o.style === 'satellite' ? 0.8 : 0.9;
        ctx.lineWidth = Math.max(3, px * 0.24);
        ctx.strokeText(it.name, tx, ty);
        ctx.globalAlpha = 1;
        ctx.fillStyle = it.landmark === 'sea' ? k.sea : it.landmark === 'forest' || it.landmark === 'desert' ? k.wild : it.capital ? k.capital : k.ink;
        ctx.fillText(it.name, tx, ty);
        boxes.push(b);
        box = b;
        if (!force) names++;
        break;
      }
    }
    if (!area || box) hits.push({ id: it.id, x, y, r: area ? 0 : r, box });
  };

  for (const it of items) {
    const s = spot(it.v);
    if (!s) continue;
    const [x, y] = s;
    if (x < -20 || x > F.w + 20 || y < -20 || y > F.h + 20) continue;
    if (it.id === o.selected || it.id === o.hover) {
      late.push({ it, x, y });
      continue;
    }
    const area = it.landmark !== null && AREA[it.landmark] === true;
    if (!area) {
      // A symbol needs its own cell of the grid, and the lightest need clear neighbours too.
      const cx = Math.floor(x / GRID) + 1, cy = Math.floor(y / GRID) + 1;
      if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
      const at = cy * cols + cx;
      if (taken[at]) continue;
      // Nor may it sit on a name already written.
      const own: [number, number, number, number] = [x - 6, y - 6, x + 6, y + 6];
      if (!free(own)) continue;
      taken[at] = 1;
      boxes.push(own);
    }
    place(it, x, y, false);
  }
  // The thing under the cursor and the selected thing are always drawn, on top, with their names.
  for (const { it, x, y } of late) {
    if (it.id === o.selected) {
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.strokeStyle = k.paper;
      ctx.lineWidth = 4.5;
      ctx.setLineDash([]);
      ctx.stroke();
      ctx.strokeStyle = k.capital;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    place(it, x, y, true);
  }
  return { hits };
}

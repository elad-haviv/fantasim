/** What is burned into a frame over the map: the year, a title, and a legend for the overlay. */
import type { MapStyle } from '@fantasim/render';
import type { YearView } from '@fantasim/sim';
import { OVERLAY_INFO, POP_TOP, RAMPS, css, ownerColour, type HistoryOverlay, type RGB } from '../history/cellData';

export type Legend =
  | { kind: 'owners'; title: string; rows: { colour: string; name: string }[]; more: number }
  | { kind: 'ramp'; title: string; stops: string[]; low: string; high: string };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ENDS: Record<Exclude<HistoryOverlay, 'states' | 'cultures' | 'faiths'>, [string, string]> = {
  population: ['A few', `${POP_TOP.toLocaleString('en')} in a cell`],
  life: ['Sparse', 'Teeming'],
  food: ['Poor soil', 'Rich farmland'],
  timber: ['Little', 'Deep forest'],
  ore: ['Little', 'Rich seams'],
  fish: ['Thin waters', 'Rich waters'],
};
export const LEGEND_ROWS = 6;

/** The legend of a history overlay in one year. The largest owners by people come first. */
export function legendOf(overlay: HistoryOverlay, view: YearView): Legend {
  const info = OVERLAY_INFO[overlay];
  if (overlay === 'states' || overlay === 'cultures' || overlay === 'faiths') {
    const list = (overlay === 'states' ? view.states : overlay === 'cultures' ? view.cultures : view.faiths).slice().sort((a, b) => b.pop - a.pop || (a.id < b.id ? -1 : 1));
    return {
      kind: 'owners',
      title: info.title,
      rows: list.slice(0, LEGEND_ROWS).map((e) => ({ colour: css(ownerColour(e.hue)), name: cap(e.name) })),
      more: Math.max(0, list.length - LEGEND_ROWS),
    };
  }
  const [low, high] = ENDS[overlay];
  return { kind: 'ramp', title: info.title, stops: (RAMPS[overlay] as RGB[]).map(css), low, high };
}

export interface Caption {
  /** Null leaves the year out. */
  year: number | null;
  title: string;
  legend: Legend | null;
  style: MapStyle;
}

const SERIF = "'Iowan Old Style', 'Palatino Linotype', Palatino, 'Book Antiqua', Georgia, serif";
const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const INKS: Record<MapStyle, { ink: string; soft: string; card: string; edge: string }> = {
  atlas: { ink: '#2b2118', soft: '#5a4d3c', card: 'rgba(255, 253, 247, 0.9)', edge: 'rgba(120, 100, 70, 0.55)' },
  satellite: { ink: '#f4f1e8', soft: '#c3c8d2', card: 'rgba(10, 14, 24, 0.72)', edge: 'rgba(200, 210, 230, 0.35)' },
};

function card(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, k: (typeof INKS)[MapStyle]) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 7);
  ctx.fillStyle = k.card;
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = k.edge;
  ctx.stroke();
}

/** Cut a line of text to a width, with an ellipsis. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length > 1 && ctx.measureText(chars.join('') + '…').width > max) chars.pop();
  return chars.join('').trimEnd() + '…';
}

/** Draw the caption over a frame `w` by `h`. The year sits bottom left, the title top left, the legend bottom right. */
export function drawCaption(ctx: CanvasRenderingContext2D, w: number, h: number, c: Caption): void {
  const k = INKS[c.style];
  const m = Math.round(Math.min(w, h) * 0.03) + 6;
  ctx.save();
  ctx.setLineDash([]);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';

  const title = c.title.trim();
  if (title) {
    ctx.font = `600 26px ${SERIF}`;
    const text = fit(ctx, title, w - m * 2 - 28);
    const tw = ctx.measureText(text).width;
    card(ctx, m, m, tw + 28, 44, k);
    ctx.fillStyle = k.ink;
    ctx.fillText(text, m + 14, m + 31);
  }

  if (c.year !== null) {
    // Figures of one width, so the caption does not twitch as the years pass.
    ctx.font = `600 30px ${SERIF}`;
    const digits = String(Math.abs(c.year)).length + (c.year < 0 ? 1 : 0);
    let digitW = 0;
    for (let d = 0; d < 10; d++) digitW = Math.max(digitW, ctx.measureText(String(d)).width);
    ctx.font = `15px ${SANS}`;
    const labelW = ctx.measureText('YEAR').width + 4;
    const bw = 16 + labelW + 10 + digitW * Math.max(digits, 3) + 16;
    card(ctx, m, h - m - 48, bw, 48, k);
    ctx.fillStyle = k.soft;
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '1px';
    ctx.fillText('YEAR', m + 16, h - m - 17);
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
    ctx.font = `600 30px ${SERIF}`;
    ctx.fillStyle = k.ink;
    // Right-aligned, digit by digit, each in its own cell.
    const text = String(c.year);
    let x = m + bw - 16;
    ctx.textAlign = 'center';
    for (let i = text.length - 1; i >= 0; i--) {
      x -= digitW;
      ctx.fillText(text[i], x + digitW / 2, h - m - 14);
    }
    ctx.textAlign = 'left';
  }

  const L = c.legend;
  if (L) {
    const lw = 220;
    const rows = L.kind === 'owners' ? Math.max(L.rows.length, 1) + (L.more ? 1 : 0) : 0;
    const lh = L.kind === 'owners' ? 38 + rows * 22 + 8 : 84;
    const x = w - m - lw, y = h - m - lh;
    card(ctx, x, y, lw, lh, k);
    ctx.font = `600 16px ${SERIF}`;
    ctx.fillStyle = k.ink;
    ctx.fillText(fit(ctx, L.title, lw - 24), x + 12, y + 24);
    ctx.font = `13.5px ${SANS}`;
    if (L.kind === 'owners') {
      let ry = y + 38;
      if (!L.rows.length) {
        ctx.fillStyle = k.soft;
        ctx.fillText('None yet', x + 12, ry + 15);
      }
      for (const r of L.rows) {
        ctx.fillStyle = r.colour;
        ctx.fillRect(x + 12, ry + 4, 16, 12);
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
        ctx.strokeRect(x + 12.5, ry + 4.5, 15, 11);
        ctx.fillStyle = k.ink;
        ctx.fillText(fit(ctx, r.name, lw - 52), x + 36, ry + 15);
        ry += 22;
      }
      if (L.more) {
        ctx.fillStyle = k.soft;
        ctx.fillText(`and ${L.more} smaller`, x + 12, ry + 15);
      }
    } else {
      const g = ctx.createLinearGradient(x + 12, 0, x + lw - 12, 0);
      L.stops.forEach((s, i) => g.addColorStop(L.stops.length > 1 ? i / (L.stops.length - 1) : 0, s));
      ctx.fillStyle = g;
      ctx.fillRect(x + 12, y + 36, lw - 24, 14);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.3)';
      ctx.strokeRect(x + 12.5, y + 36.5, lw - 25, 13);
      ctx.fillStyle = k.soft;
      ctx.fillText(L.low, x + 12, y + 70);
      ctx.textAlign = 'right';
      ctx.fillText(L.high, x + lw - 12, y + 70);
    }
  }
  ctx.restore();
}

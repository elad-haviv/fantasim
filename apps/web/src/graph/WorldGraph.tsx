/**
 * The world graph: every entry as a node and every link and relation as a line, laid out live
 * with a force layout and drawn on a canvas, with pan and zoom.
 *
 * Props
 * - `index`     The encyclopaedia index for the year in view. Only entries that exist in
 *               `index.year` (from/to) and links that hold then (since/until) are shown, so the
 *               graph follows the time bar. Pass a new index when the year changes; nodes that
 *               are still there keep their place.
 * - `selected`  Id of the selected entry, or null. It is ringed and its neighbours are lit.
 * - `onSelect`  Called with an id when a node is clicked (or chosen in the search), and with null
 *               when empty space is clicked or Escape is pressed.
 * - `onOpen`    Called when the selected node is clicked again, double-clicked, or Enter is pressed.
 * - `focus`     Optional. Shows the local graph of this entry only: it and its neighbours.
 * - `depth`     For the local graph: 1 (neighbours) or 2 (their neighbours too). Default 1.
 * - `colourBy`  'kind' (default), 'folder', 'tag', 'culture' or 'state'. Culture and state are read
 *               from an entry's relation to a culture or state entry (or a `culture`/`state` field).
 * - `onColourBy` Optional. If given, the toolbar shows a picker for the colouring.
 * - `compact`   Optional. A smaller toolbar and legend, for a tab inside an entry.
 *
 * The legend is also a filter: click a group to hide or show it. Hover a node to light it and its
 * neighbours; the names of big, hovered and selected nodes are written beside them.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { LoreIndex } from '../lore/types';
import { LayoutClient } from './layoutClient';
import { COLOUR_BY, KIND_SHAPE, OTHER, buildModel, searchEntries, type ColourBy, type Group, type Shape } from './model';
import { EVEN_ODD, SHAPE_PATH, traceShape } from './shapes';
import './graph.css';

export interface WorldGraphProps {
  index: LoreIndex;
  selected: string | null;
  onSelect(id: string | null): void;
  onOpen(id: string): void;
  focus?: string | null;
  depth?: 1 | 2;
  colourBy?: ColourBy;
  onColourBy?(by: ColourBy): void;
  compact?: boolean;
  style?: CSSProperties;
}

const LEGEND_MAX = 12;
const PAPER = '#faf6ec';
const LABEL_FONT = '13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const BIG_LABEL_FONT = '600 14px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

interface View { k: number; tx: number; ty: number; }

export function WorldGraph(props: WorldGraphProps) {
  const { index, selected, onSelect, onOpen, focus = null, depth = 1, colourBy = 'kind', onColourBy, compact = false } = props;
  const model = useMemo(() => buildModel(index, colourBy, { focus, depth }), [index, colourBy, focus, depth]);
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layout = useRef<LayoutClient>(null as unknown as LayoutClient);
  if (!layout.current) layout.current = new LayoutClient();
  useEffect(() => {
    if (!layout.current) layout.current = new LayoutClient();
    const L = layout.current;
    L.onUpdate = () => { dirty.current = true; };
    return () => {
      L.dispose();
      layout.current = null as unknown as LayoutClient;
    };
  }, []);
  const view = useRef<View>({ k: 1, tx: 0, ty: 0 });
  const size = useRef({ w: 300, h: 200, dpr: 1 });
  const touched = useRef(false); // the user has panned or zoomed: stop fitting automatically
  const dirty = useRef(true);
  const hover = useRef(-1);
  const drag = useRef<{ node: number; sx: number; sy: number; moved: boolean; tx: number; ty: number } | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [hoverName, setHoverName] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);

  // A new colouring starts with nothing hidden.
  useEffect(() => setHidden(new Set()), [colourBy]);

  // The legend: the biggest groups, the rest folded into "Other".
  const legend = useMemo(() => {
    const top = model.groups.slice(0, LEGEND_MAX);
    const rest = model.groups.slice(LEGEND_MAX);
    const out: (Group & { keys: string[] })[] = top.map((g) => ({ ...g, keys: [g.key] }));
    if (rest.length) out.push({ key: '(other)', label: `${rest.length} more`, colour: OTHER, shape: null, count: rest.reduce((s, g) => s + g.count, 0), keys: rest.map((g) => g.key) });
    return out;
  }, [model]);
  const colourOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const g of model.groups) m.set(g.key, g.colour);
    return m;
  }, [model]);
  const hiddenKeys = useMemo(() => {
    const s = new Set<string>();
    for (const l of legend) if (hidden.has(l.key)) for (const k of l.keys) s.add(k);
    return s;
  }, [legend, hidden]);

  const visible = useCallback((i: number) => !hiddenKeys.has(model.group[i]), [hiddenKeys, model]);

  // Feed the layout when the graph changes.
  useEffect(() => {
    if (!layout.current) layout.current = new LayoutClient();
    layout.current.onUpdate = () => { dirty.current = true; };
    layout.current.setGraph(model.nodes.map((n) => n.id), model.edges.map((e) => ({ a: e.a, b: e.b })), 0.12, focus ? 60 : 34);
    hover.current = -1;
    dirty.current = true;
  }, [model, focus]);
  useEffect(() => { dirty.current = true; }, [hiddenKeys, selected]);

  const fit = useCallback((animate = false) => {
    const L = layout.current;
    const b = L.bounds(visible);
    if (!b) return;
    const { w, h } = size.current;
    const pad = 40;
    const k = Math.min(4, Math.max(0.05, Math.min((w - pad * 2) / Math.max(1, b.x1 - b.x0), (h - pad * 2) / Math.max(1, b.y1 - b.y0))));
    const target = { k, tx: w / 2 - ((b.x0 + b.x1) / 2) * k, ty: h / 2 - ((b.y0 + b.y1) / 2) * k };
    if (!animate) view.current = target;
    else animateTo(target);
    dirty.current = true;
  }, [visible]);

  const anim = useRef<{ from: View; to: View; t0: number } | null>(null);
  const animateTo = (to: View) => {
    anim.current = { from: { ...view.current }, to, t0: performance.now() };
  };

  const centreOn = useCallback((id: string) => {
    const i = layout.current.index(id);
    if (i < 0) return;
    const { w, h } = size.current;
    const k = Math.max(view.current.k, 1.2);
    touched.current = true;
    animateTo({ k, tx: w / 2 - layout.current.x[i] * k, ty: h / 2 - layout.current.y[i] * k });
  }, []);

  // Size the canvas to its box.
  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      size.current = { w: r.width, h: r.height, dpr };
      const c = canvas.current;
      if (!c) return;
      c.width = Math.round(r.width * dpr);
      c.height = Math.round(r.height * dpr);
      if (!touched.current) fit();
      dirty.current = true;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  // The frame loop: run the layout a little, then draw if anything changed.
  const drawRef = useRef<() => void>(() => {});
  useEffect(() => {
    let raf = 0;
    let wasSettling = false;
    let frames = 0;
    const frame = () => {
      const L = layout.current;
      if (L) L.step(8);
      if (L && !L.settled) {
        frames++;
        // Keep the picture framed while the first layout unfolds.
        if (!touched.current && frames % 6 === 0) { fit(); dirty.current = true; }
      }
      if (anim.current) {
        const a = anim.current;
        const t = Math.min(1, (performance.now() - a.t0) / 320);
        const e = t * (2 - t);
        view.current = { k: a.from.k + (a.to.k - a.from.k) * e, tx: a.from.tx + (a.to.tx - a.from.tx) * e, ty: a.from.ty + (a.to.ty - a.from.ty) * e };
        if (t >= 1) anim.current = null;
        dirty.current = true;
      }
      if (dirty.current) {
        dirty.current = false;
        drawRef.current();
      }
      const s = !!L && !L.settled;
      if (s !== wasSettling) { wasSettling = s; setSettling(s); }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [fit]);

  drawRef.current = () => {
    const c = canvas.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    const { w, h, dpr } = size.current;
    const { k, tx, ty } = view.current;
    const L = layout.current;
    const { nodes, edges, adj, group, ended } = model;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = PAPER;
    ctx.fillRect(0, 0, w, h);
    const sx = (i: number) => L.x[i] * k + tx, sy = (i: number) => L.y[i] * k + ty;
    const sel = selected ? L.index(selected) : -1;
    const hv = hover.current;
    const lit = new Set<number>();
    const anchor = hv >= 0 ? hv : sel;
    if (anchor >= 0 && anchor < nodes.length) {
      lit.add(anchor);
      for (const m of adj[anchor] ?? []) lit.add(m);
    }
    const dim = lit.size > 0;
    const vis = new Uint8Array(nodes.length);
    for (let i = 0; i < nodes.length; i++) vis[i] = visible(i) ? 1 : 0;
    const radius = (i: number) => Math.min(18, (3.2 + Math.sqrt(adj[i].length) * 1.5) * Math.sqrt(Math.max(0.35, Math.min(k, 2.2))));

    // Lines: relations in a soft brown, links you wrote in blue and dashed.
    ctx.lineWidth = 1;
    for (const pass of [0, 1] as const) {
      for (const kind of ['relation', 'wikilink'] as const) {
        ctx.beginPath();
        let any = false;
        for (const e of edges) {
          if (e.kind !== kind || !vis[e.a] || !vis[e.b] || Number.isNaN(L.x[e.a] + L.x[e.b])) continue;
          const on = lit.has(e.a) && lit.has(e.b) && (e.a === anchor || e.b === anchor);
          if ((pass === 1) !== on) continue;
          ctx.moveTo(sx(e.a), sy(e.a));
          ctx.lineTo(sx(e.b), sy(e.b));
          any = true;
        }
        if (!any) continue;
        const blue = kind === 'wikilink';
        ctx.setLineDash(blue ? [5, 4] : []);
        ctx.strokeStyle = pass === 1 ? (blue ? '#1f5fa8' : '#7a3b22') : blue ? 'rgba(31,95,168,0.55)' : 'rgba(150,128,92,0.38)';
        ctx.globalAlpha = pass === 0 && dim ? 0.35 : 1;
        ctx.lineWidth = pass === 1 ? 1.8 : 1;
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;

    // Nodes, batched by colour and shape: one path each, dimmed ones first.
    for (let pass = 0; pass < 2; pass++) {
      const batches = new Map<string, number[]>();
      for (let i = 0; i < nodes.length; i++) {
        if (!vis[i] || Number.isNaN(L.x[i]) || (pass === 1) !== lit.has(i)) continue;
        const x = sx(i), y = sy(i), r = radius(i);
        if (x < -r || y < -r || x > w + r || y > h + r) continue;
        const key = (colourOf.get(group[i]) ?? OTHER) + '|' + (KIND_SHAPE[nodes[i].kind] ?? 'circle') + '|' + (ended[i] ? 1 : 0);
        (batches.get(key) ?? batches.set(key, []).get(key)!).push(i);
      }
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 1.2;
      for (const [key, list] of batches) {
        const [colour, shape, gone] = key.split('|') as [string, Shape, string];
        // An entry that has ended (only a local graph keeps them) is drawn faded.
        ctx.globalAlpha = (pass === 0 && dim ? 0.22 : 1) * (gone === '1' ? 0.4 : 1);
        ctx.beginPath();
        for (const i of list) traceShape(ctx, shape, sx(i), sy(i), radius(i));
        ctx.fillStyle = colour;
        ctx.fill(EVEN_ODD[shape] ? 'evenodd' : 'nonzero');
        if (list.length < 3000) ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (sel >= 0 && vis[sel] && !Number.isNaN(L.x[sel])) {
      ctx.beginPath();
      ctx.arc(sx(sel), sy(sel), radius(sel) + 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#1f5fa8';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Labels: lit nodes first, then the biggest, with no two overlapping.
    const order: number[] = [];
    if (sel >= 0 && vis[sel]) order.push(sel);
    if (hv >= 0 && hv !== sel && vis[hv]) order.push(hv);
    for (const i of lit) if (i !== sel && i !== hv && vis[i]) order.push(i);
    const rest: number[] = [];
    for (let i = 0; i < nodes.length; i++) if (vis[i] && !lit.has(i)) rest.push(i);
    rest.sort((a, b) => adj[b].length - adj[a].length);
    const placed: [number, number, number, number][] = [];
    const room = (x0: number, y0: number, x1: number, y1: number) => placed.every(([a, b, c, d]) => x1 < a || x0 > c || y1 < b || y0 > d);
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    const label = (i: number, strong: boolean) => {
      const x = sx(i), y = sy(i), r = radius(i);
      if (Number.isNaN(x)) return false;
      if (x < -50 || y < -20 || x > w + 50 || y > h + 20) return false;
      ctx.font = strong ? BIG_LABEL_FONT : LABEL_FONT;
      const text = nodes[i].title.length > 34 ? nodes[i].title.slice(0, 32) + '…' : nodes[i].title;
      const tw = ctx.measureText(text).width;
      const lx = x + r + 5, ly = y;
      const box: [number, number, number, number] = [lx - 2, ly - 9, lx + tw + 2, ly + 9];
      if (!strong && !room(...box)) return false;
      placed.push(box);
      ctx.globalAlpha = dim && !lit.has(i) ? 0.35 : 1;
      ctx.strokeStyle = PAPER;
      ctx.lineWidth = 4;
      ctx.strokeText(text, lx, ly);
      ctx.fillStyle = ended[i] ? '#6f675b' : '#2b2118';
      ctx.fillText(text, lx, ly);
      return true;
    };
    for (const i of order) label(i, i === sel || i === hv);
    // Big nodes get names; zoomed in, smaller ones do too. Stop after a few hundred.
    const minDeg = k > 2.2 ? 0 : k > 1.3 ? 2 : k > 0.7 ? 5 : 10;
    let n = 0;
    for (const i of rest) {
      if (adj[i].length < minDeg || n > 260) break;
      if (label(i, false)) n++;
    }
    ctx.globalAlpha = 1;
  };

  // ---- pointer ----

  const toWorld = (ev: { clientX: number; clientY: number }) => {
    const r = canvas.current!.getBoundingClientRect();
    const { k, tx, ty } = view.current;
    return { x: (ev.clientX - r.left - tx) / k, y: (ev.clientY - r.top - ty) / k, px: ev.clientX - r.left, py: ev.clientY - r.top };
  };
  const pick = (ev: { clientX: number; clientY: number }) => {
    const p = toWorld(ev);
    return layout.current.nearest(p.x, p.y, 14 / view.current.k, visible);
  };

  const onPointerDown = (ev: React.PointerEvent) => {
    if (ev.button !== 0) return;
    (ev.target as Element).setPointerCapture(ev.pointerId);
    const i = pick(ev);
    drag.current = { node: i, sx: ev.clientX, sy: ev.clientY, moved: false, tx: view.current.tx, ty: view.current.ty };
  };
  const onPointerMove = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (d) {
      const dx = ev.clientX - d.sx, dy = ev.clientY - d.sy;
      if (!d.moved && dx * dx + dy * dy < 16) return;
      d.moved = true;
      if (d.node >= 0) {
        const p = toWorld(ev);
        layout.current.drag(d.node, p.x, p.y);
      } else {
        touched.current = true;
        view.current = { ...view.current, tx: d.tx + dx, ty: d.ty + dy };
      }
      dirty.current = true;
      return;
    }
    const i = pick(ev);
    if (i !== hover.current) {
      hover.current = i;
      setHoverName(i >= 0 ? model.nodes[i].title : null);
      dirty.current = true;
    }
  };
  const onPointerUp = (ev: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.node >= 0 && d.moved) layout.current.release(d.node);
    if (d.moved) return;
    if (d.node < 0) { onSelect(null); return; }
    const id = model.nodes[d.node].id;
    if (id === selected) onOpen(id);
    else onSelect(id);
    void ev;
  };
  const onDoubleClick = (ev: React.MouseEvent) => {
    const i = pick(ev);
    if (i >= 0) onOpen(model.nodes[i].id);
  };

  // Wheel zoom has to be a non-passive listener to stop the page scrolling.
  useEffect(() => {
    const c = canvas.current!;
    const wheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = c.getBoundingClientRect();
      zoomAt(ev.clientX - r.left, ev.clientY - r.top, Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0015)));
    };
    c.addEventListener('wheel', wheel, { passive: false });
    return () => c.removeEventListener('wheel', wheel);
  }, []);
  const zoomAt = (px: number, py: number, f: number) => {
    const v = view.current;
    const k = Math.min(8, Math.max(0.03, v.k * f));
    const g = k / v.k;
    view.current = { k, tx: px - (px - v.tx) * g, ty: py - (py - v.ty) * g };
    touched.current = true;
    dirty.current = true;
  };

  const onKeyDown = (ev: React.KeyboardEvent) => {
    if (ev.key === 'Enter' && selected) onOpen(selected);
    else if (ev.key === 'Escape') onSelect(null);
    else if (ev.key === '+' || ev.key === '=') zoomAt(size.current.w / 2, size.current.h / 2, 1.25);
    else if (ev.key === '-') zoomAt(size.current.w / 2, size.current.h / 2, 0.8);
    else return;
    ev.preventDefault();
  };

  const results = useMemo(() => searchEntries(model.nodes, query), [model, query]);
  const choose = (id: string) => {
    setQuery('');
    onSelect(id);
    centreOn(id);
  };

  const toggle = (key: string) => setHidden((h) => {
    const n = new Set(h);
    if (n.has(key)) n.delete(key); else n.add(key);
    return n;
  });
  const shown = model.nodes.length - model.group.filter((g) => hiddenKeys.has(g)).length;

  return (
    <div className={'wg' + (compact ? ' wg-compact' : '')} style={props.style}>
      <div className="wg-bar">
        <div className="wg-search">
          <input
            type="text" value={query} placeholder="Find an entry" aria-label="Find an entry by name"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) choose(results[0].id);
              if (e.key === 'Escape') setQuery('');
            }}
          />
          {results.length > 0 && (
            <ul className="wg-results" role="listbox" aria-label="Matching entries">
              {results.map((e) => (
                <li key={e.id}>
                  <button type="button" onClick={() => choose(e.id)}>
                    <Glyph shape={KIND_SHAPE[e.kind]} colour={colourOf.get(model.group[model.nodes.indexOf(e)]) ?? OTHER} />
                    <span>{e.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        {onColourBy && (
          <label className="wg-colour">
            <span>Colour by</span>
            <select value={colourBy} onChange={(e) => onColourBy(e.target.value as ColourBy)}>
              {COLOUR_BY.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </label>
        )}
        <span className="wg-spacer" />
        <button type="button" onClick={() => { touched.current = false; fit(true); }} title="Show the whole graph">Fit</button>
        <button type="button" className="round" aria-label="Zoom out" onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 0.8)}>−</button>
        <button type="button" className="round" aria-label="Zoom in" onClick={() => zoomAt(size.current.w / 2, size.current.h / 2, 1.25)}>+</button>
      </div>
      <div className="wg-body">
        <div className="wg-canvas" ref={wrap}>
          <canvas
            ref={canvas} tabIndex={0}
            role="img"
            aria-label={`Graph of ${shown} entries and ${model.edges.length} links in the year ${index.year}${selected ? `. Selected: ${index.entries.get(selected)?.title ?? ''}` : ''}`}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerLeave={() => { if (hover.current >= 0) { hover.current = -1; setHoverName(null); dirty.current = true; } }}
            onDoubleClick={onDoubleClick} onKeyDown={onKeyDown}
            style={{ cursor: hoverName ? 'pointer' : 'grab' }}
          />
          <p className="wg-status" aria-live="polite">
            {hoverName ?? (model.nodes.length === 0 ? 'Nothing to show in this year.' : `${shown} entries, ${model.edges.length} links${settling ? ', settling…' : ''}`)}
          </p>
        </div>
        <aside className="wg-legend" aria-label="Legend. Click a group to hide or show it.">
          <h3>{COLOUR_BY.find((c) => c.id === colourBy)?.label}</h3>
          <ul>
            {legend.map((g) => (
              <li key={g.key}>
                <button type="button" aria-pressed={!hidden.has(g.key)} className={hidden.has(g.key) ? 'off' : ''} onClick={() => toggle(g.key)} title={hidden.has(g.key) ? 'Show' : 'Hide'}>
                  <Glyph shape={g.shape ?? 'circle'} colour={g.colour} />
                  <span className="wg-legend-label">{g.label}</span>
                  <span className="wg-count">{g.count}</span>
                </button>
              </li>
            ))}
          </ul>
          {hidden.size > 0 && <button type="button" className="wg-showall" onClick={() => setHidden(new Set())}>Show all</button>}
          <p className="wg-key"><span><span className="wg-line" /> relation</span><span><span className="wg-line wg-dash" /> link in text</span></p>
          {model.ended.some(Boolean) && <p className="wg-key"><span><span className="wg-faded" aria-hidden="true" /> faded: ended by {index.year}</span></p>}
        </aside>
      </div>
    </div>
  );
}

/** A legend glyph: the node's shape in its colour. */
export function Glyph({ shape, colour }: { shape: keyof typeof SHAPE_PATH; colour: string }) {
  return (
    <svg className="wg-glyph" viewBox="-1.5 -1.5 3 3" width="16" height="16" aria-hidden="true">
      <path d={SHAPE_PATH[shape]} fill={colour} fillRule={EVEN_ODD[shape] ? 'evenodd' : 'nonzero'} />
    </svg>
  );
}

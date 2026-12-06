import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { History } from '@fantasim/sim';
import { eventPartsOf, CATEGORY, categoryOf, idsOf, rowForYear, type Row } from './model';

/** A name in a sentence: opens the entry. It wraps like the words round it. */
export function Name({ id, children, onOpen, followed }: { id: string; children: ReactNode; onOpen: (id: string) => void; followed?: boolean }) {
  return (
    <span
      className={followed ? 'nv-name followed' : 'nv-name'}
      role="link"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(id);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(id);
        }
      }}
    >
      {children}
    </span>
  );
}

/** A sentence in pieces, with its names as links. */
export function Sentence({ parts, onOpen, followed }: { parts: { text: string; id?: string }[]; onOpen: (id: string) => void; followed?: ReadonlySet<string> }) {
  return (
    <>
      {parts.map((p, k) =>
        p.id ? (
          <Name key={k} id={p.id} onOpen={onOpen} followed={followed?.has(p.id)}>
            {p.text}
          </Name>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

const HEAD_H = { century: 78, decade: 50, year: 50 } as const;
const OVERSCAN = 600;
/** Where the reading line sits below the top of the list, in pixels. */
const READ = 6;

let ruler: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, font: string): number {
  if (ruler === undefined) ruler = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!ruler) return text.length * 8;
  if (ruler.font !== font) ruler.font = font;
  return ruler.measureText(text).width;
}

interface Layout {
  key: string;
  /** Height of each row; guessed from the length of its sentence until the row has been drawn and measured. */
  h: number[];
  /** Top of each row, and of the end, kept up to `valid` rows. */
  top: number[];
  valid: number;
}

export interface ChronicleProps {
  history: History;
  rows: Row[];
  /** Changes when the rows are a different list (a filter, the zoom), not when the list only grew. */
  rowsKey: string;
  year: number;
  /** Scrolling moves the year. Off when the future is hidden: then the list ends at the year and follows it. */
  scrollSetsYear: boolean;
  onYear: (y: number) => void;
  onOpen: (id: string) => void;
  onShowOnMap: (cell: number, id?: string) => void;
  followed: ReadonlySet<string>;
  showYear: boolean;
  /** Font size of a sentence in pixels: row heights are guessed from it. */
  fontPx: number;
  footer: ReactNode;
  empty: ReactNode;
}

/**
 * The annal: a long list of headings and sentences of which only what is on screen is in the
 * page. The year at the top of the list is the current year: scrolling reports it, and a year
 * set from outside scrolls to it.
 */
export function Chronicle(p: ChronicleProps) {
  const { history: h, rows, rowsKey, year, scrollSetsYear, onYear, fontPx } = p;
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [scroll, setScroll] = useState(0);
  const [, bump] = useState(0);
  const layout = useRef<Layout>({ key: '', h: [], top: [0], valid: 0 });
  /** The scroll position we set ourselves, so the scroll event it causes is not taken for the reader's. */
  const expected = useRef<number | null>(null);
  /** The year last reported from a scroll: when it comes back as the prop, there is nothing to do. */
  const told = useRef<number | null>(null);
  const lastYear = useRef<number | null>(null);
  const lastKey = useRef('');

  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  // The sentence column: the list's width less its padding and the tag column (see narrative.css).
  const textW = Math.max(120, Math.min(size.w - 44 - 104 - (p.showYear ? 56 : 0), 760));
  const lineH = Math.round(fontPx * 1.62);
  const font = `${fontPx}px "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif`;
  const key = `${rowsKey}|${Math.round(textW)}|${fontPx}`;

  const L = layout.current;
  if (L.key !== key) {
    L.key = key;
    L.h = [];
    L.top = [0];
    L.valid = 0;
  }
  if (L.h.length > rows.length) {
    L.h.length = rows.length;
    L.valid = Math.min(L.valid, rows.length);
  }
  for (let i = L.h.length; i < rows.length; i++) {
    const r = rows[i];
    if (r.t === 'head') L.h.push(HEAD_H[r.level]);
    else {
      const ev = h.events[r.i];
      const w = textWidth(ev.text.replace(/\[\[[^\]]+\]\]/g, 'Xxxxxxxxxx'), font);
      L.h.push(Math.max(1, Math.ceil((w * 1.04) / textW)) * lineH + 14);
    }
  }
  const tops = (upTo: number): void => {
    for (let i = L.valid; i < upTo; i++) L.top[i + 1] = L.top[i] + L.h[i];
    if (upTo > L.valid) L.valid = upTo;
  };
  tops(rows.length);
  const total = L.top[rows.length] ?? 0;

  const rowAt = useCallback(
    (y: number): number => {
      let lo = 0, hi = rows.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (L.top[mid] <= y) lo = mid;
        else hi = mid - 1;
      }
      return Math.max(0, lo);
    },
    [rows, L],
  );

  const scrollTo = useCallback((y: number) => {
    const el = box.current;
    if (!el) return;
    const max = Math.max(0, el.scrollHeight - el.clientHeight);
    const v = Math.max(0, Math.min(max, Math.round(y)));
    if (Math.abs(el.scrollTop - v) < 1) return;
    expected.current = v;
    el.scrollTop = v;
    setScroll(v);
  }, []);

  // A year from outside, or a new list: bring the year to the reading line (or, with the future hidden, show the end).
  useLayoutEffect(() => {
    if (!size.h) return;
    const sameList = lastKey.current === key;
    const sameYear = lastYear.current === year;
    lastKey.current = key;
    lastYear.current = year;
    if (sameList && sameYear) return;
    if (!scrollSetsYear) {
      scrollTo(total);
      return;
    }
    if (sameList && told.current === year) return;
    told.current = year;
    if (!rows.length) return;
    scrollTo(L.top[rowForYear(rows, year)] - READ);
  });

  const onScroll = () => {
    const el = box.current!;
    const top = el.scrollTop;
    const ours = expected.current !== null && Math.abs(top - expected.current) < 2;
    expected.current = null;
    setScroll(top);
    if (ours || !scrollSetsYear || !rows.length) return;
    const y = rows[rowAt(top + READ + 1)].year;
    if (y !== told.current) {
      told.current = y;
      lastYear.current = y;
      onYear(y);
    }
  };

  const first = rowAt(Math.max(0, scroll - OVERSCAN));
  const last = Math.min(rows.length - 1, rowAt(scroll + size.h + OVERSCAN));

  // Measure what was drawn. Where a guess was wrong, move everything below; if the row is above the reading line, hold the line still.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !rows.length) return;
    const anchor = rowAt(el.scrollTop + READ + 1);
    let shift = 0, from = -1;
    for (const node of el.querySelectorAll<HTMLElement>('[data-row]')) {
      const i = Number(node.dataset.row);
      const hgt = node.offsetHeight;
      if (i >= L.h.length || Math.abs(hgt - L.h[i]) < 0.5) continue;
      if (i < anchor) shift += hgt - L.h[i];
      L.h[i] = hgt;
      if (from < 0 || i < from) from = i;
    }
    if (from < 0) return;
    L.valid = Math.min(L.valid, from);
    tops(rows.length);
    if (shift) scrollTo(el.scrollTop + shift);
    bump((n) => n + 1);
  });

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const el = box.current!;
    if (e.key === 'Home') el.scrollTop = 0;
    else if (e.key === 'End') el.scrollTop = el.scrollHeight;
    else return;
    e.preventDefault();
  };

  const body = useMemo(() => {
    const out: ReactNode[] = [];
    if (!rows.length) return out;
    for (let i = first; i <= last; i++) {
      const r = rows[i];
      const style = { top: L.top[i] };
      if (r.t === 'head') {
        out.push(
          <div key={`h${r.level}${r.year}`} data-row={i} className={`nv-head ${r.level}`} style={style}>
            <button type="button" className="nv-head-btn" onClick={() => onYear(r.year)} title={`Go to year ${r.year}`}>
              {r.label}
            </button>
            {r.level !== 'year' && <span className="nv-head-count">{r.count === 1 ? '1 entry' : `${r.count.toLocaleString('en-US')} entries`}</span>}
          </div>,
        );
        continue;
      }
      const ev = h.events[r.i];
      const cat = CATEGORY[categoryOf(ev.kind)];
      // A followed house lights up whatever names one of its people.
      const mine = p.followed.size > 0 && idsOf(ev).some((id) => p.followed.has(id) || (h.index[id]?.kind === 'person' && p.followed.has(h.people[h.index[id].idx].family)));
      out.push(
        <div
          key={ev.id}
          data-row={i}
          className={`nv-ev${ev.importance >= 60 ? ' major' : ''}${mine ? ' mine' : ''}`}
          style={{ ...style, ['--c' as string]: cat.color }}
        >
          {p.showYear && (
            <button type="button" className="nv-ev-year" onClick={() => onYear(ev.year)} title={`Go to year ${ev.year}`}>
              {ev.year}
            </button>
          )}
          <span className="nv-tag">
            <i aria-hidden="true" />
            {cat.one}
          </span>
          <p>
            <Sentence parts={eventPartsOf(h, ev)} onOpen={p.onOpen} followed={p.followed} />
            {ev.first && <span className="nv-first">A first</span>}
            {ev.cell >= 0 && (
              <button type="button" className="nv-where" onClick={() => p.onShowOnMap(ev.cell, ev.ids[0])} title="Show where this happened on the map">
                Show on map
              </button>
            )}
          </p>
        </div>,
      );
    }
    return out;
    // `scroll` and the layout version are in `first`/`last` and the tops; the history's length is in `rows`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, first, last, L.top[first], L.top[last], p.followed, p.showYear, h, p.onOpen, p.onShowOnMap, onYear, h.renames]);

  return (
    <div className={p.showYear ? 'nv-chron zoomed' : 'nv-chron'} ref={box} onScroll={onScroll} tabIndex={0} onKeyDown={keys} aria-label="The chronicle. Scrolling moves through the years.">
      {rows.length === 0 ? (
        <div className="nv-chron-empty">{p.empty}</div>
      ) : (
        <div className="nv-chron-inner" style={{ height: total + (scrollSetsYear ? Math.max(0, size.h - 120) : 0) + 96 }}>
          {body}
          <div className="nv-chron-foot" style={{ top: total }}>
            {p.footer}
          </div>
        </div>
      )}
    </div>
  );
}

import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { History } from '@fantasim/sim';
import { densityBins, yearTicks } from './model';

export interface SpineProps {
  history: History;
  /** The events the chronicle lists now (positions in `history.events`): their density is drawn. */
  picked: readonly number[];
  year: number;
  onYear: (y: number) => void;
  /** Hide what lies after the current year. */
  upTo: number | null;
  /** A span of years to mark: the life of the entity in focus. */
  span: { from: number; to: number | null } | null;
}

const PAD = 14;

/** The whole run as a vertical strip: century ticks, how thick with events each stretch is, and the current year. Click or drag to jump. */
export function Spine({ history: h, picked, year, onYear, upTo, span }: SpineProps) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 76, h: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const from = h.startYear, to = Math.max(h.startYear + 1, h.year);
  const inner = Math.max(10, size.h - 2 * PAD);
  const yOf = (yr: number) => PAD + ((yr - from) / (to - from)) * inner;
  const yearAt = (py: number) => Math.round(Math.max(from, Math.min(to, from + ((py - PAD) / inner) * (to - from))));

  const n = Math.max(1, Math.floor(inner / 4));
  const bins = useMemo(() => densityBins(h.events, picked, from, upTo ?? to, Math.max(1, Math.round((n * ((upTo ?? to) - from + 1)) / (to - from + 1)))), [h.events, picked, from, to, upTo, n]);
  const max = Math.max(1, ...bins);
  const ticks = yearTicks(from, to, Math.max(2, Math.floor(inner / 46)));
  const barW = size.w - 40;

  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.type !== 'pointerdown' && !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
    const y = yearAt(e.clientY - e.currentTarget.getBoundingClientRect().top);
    if (y !== year) onYear(y);
  };
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1;
    let y = year;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') y += step;
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') y -= step;
    else if (e.key === 'PageDown') y += 100;
    else if (e.key === 'PageUp') y -= 100;
    else if (e.key === 'Home') y = from;
    else if (e.key === 'End') y = to;
    else return;
    e.preventDefault();
    onYear(Math.max(from, Math.min(to, y)));
  };
  const cy = yOf(Math.max(from, Math.min(to, year)));

  return (
    <div
      className="nv-spine"
      ref={box}
      role="slider"
      tabIndex={0}
      aria-label="Year"
      aria-orientation="vertical"
      aria-valuemin={from}
      aria-valuemax={to}
      aria-valuenow={year}
      title="The whole run. Click or drag to jump to a year."
      onPointerDown={drag}
      onPointerMove={drag}
      onKeyDown={keys}
    >
      {size.h > 0 && (
        <svg width={size.w} height={size.h} aria-hidden="true">
          {span && (
            <rect className="nv-spine-span" x={size.w - 7} width={4} rx={2} y={yOf(Math.max(from, span.from))} height={Math.max(3, yOf(Math.min(to, span.to ?? to)) - yOf(Math.max(from, span.from)))} />
          )}
          {bins.map((c, i) =>
            c ? <rect key={i} className="nv-spine-bar" x={size.w - 10 - Math.max(2, (c / max) * barW)} y={PAD + (i * (yOf(Math.min(to, upTo ?? to)) - PAD)) / bins.length} width={Math.max(2, (c / max) * barW)} height={3} /> : null,
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line className="nv-spine-tick" x1={0} x2={size.w} y1={yOf(t)} y2={yOf(t)} />
              <text className="nv-spine-label" x={5} y={yOf(t) + (yOf(t) < PAD + 14 ? 14 : -4)}>
                {t}
              </text>
            </g>
          ))}
          <line className="nv-spine-now" x1={0} x2={size.w} y1={cy} y2={cy} />
          <circle className="nv-spine-knob" cx={size.w - 8} cy={cy} r={5} />
        </svg>
      )}
    </div>
  );
}

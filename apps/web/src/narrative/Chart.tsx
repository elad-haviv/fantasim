import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { History } from '@fantasim/sim';
import { niceMax, short, whole, yearTicks } from './model';

/** One accent per series; the three pass the colour-blind and contrast checks against the paper. */
const SERIES = [
  { key: 'pop', label: 'People', color: '#a8522c' },
  { key: 'settlements', label: 'Settlements', color: '#2779a7' },
  { key: 'states', label: 'States', color: '#4f8a2e' },
] as const;

const M = { l: 44, r: 12, t: 6, b: 4 };
const PLOT_H = 74;

export interface ChartProps {
  history: History;
  year: number;
  onYear: (y: number) => void;
  /** Hide what lies after this year. */
  upTo: number | null;
}

/**
 * People, settlements and states over the run: three small charts over one axis of years (their
 * scales differ a thousandfold, so they do not share a y axis). The current year is marked;
 * hover reads a year, click jumps to it.
 */
export function StatsChart({ history: h, year, onYear, upTo }: ChartProps) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(300);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const from = h.startYear, to = Math.max(from + 1, h.year);
  const end = Math.max(from, Math.min(to, upTo ?? to));
  const pw = Math.max(40, w - M.l - M.r);
  const xOf = (y: number) => M.l + ((y - from) / (to - from)) * pw;
  const yearAt = (px: number) => Math.round(Math.max(from, Math.min(end, from + ((px - M.l) / pw) * (to - from))));
  const now = Math.max(from, Math.min(end, year));
  const at = hover ?? now;
  const ticks = yearTicks(from, to, Math.max(2, Math.floor(pw / 64)));

  const move = (e: PointerEvent<HTMLDivElement>) => setHover(yearAt(e.clientX - e.currentTarget.getBoundingClientRect().left));

  return (
    <div
      className="nv-chart"
      ref={box}
      onPointerMove={move}
      onPointerLeave={() => setHover(null)}
      onClick={(e) => onYear(yearAt(e.clientX - e.currentTarget.getBoundingClientRect().left))}
      title="Click to jump to a year"
    >
      {SERIES.map((s) => {
        const data = h.stats[s.key];
        const count = Math.min(data.length, end - from + 1);
        let max = 0;
        for (let i = 0; i < count; i++) if (data[i] > max) max = data[i];
        const top = niceMax(max);
        const yOf = (v: number) => M.t + PLOT_H - (v / top) * PLOT_H;
        // One point per pixel at most: a 10,000 year run need not draw 10,000 segments.
        const step = Math.max(1, Math.floor(count / pw));
        let d = '';
        for (let i = 0; i < count; i += step) d += `${d ? 'L' : 'M'}${xOf(from + i).toFixed(1)} ${yOf(data[i]).toFixed(1)}`;
        if (count > 1 && (count - 1) % step) d += `L${xOf(from + count - 1).toFixed(1)} ${yOf(data[count - 1]).toFixed(1)}`;
        const v = data[Math.min(count - 1, Math.max(0, at - from))] ?? 0;
        return (
          <figure key={s.key} className="nv-chart-one">
            <figcaption>
              <i style={{ background: s.color }} aria-hidden="true" />
              <b>{s.label}</b>
              <span>
                {whole(v)} in year {at}
              </span>
            </figcaption>
            <svg width={w} height={M.t + PLOT_H + M.b} role="img" aria-label={`${s.label} from year ${from} to ${end}: ${whole(v)} in year ${at}, at most ${whole(max)}.`}>
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line className="nv-chart-grid" x1={M.l} x2={M.l + pw} y1={yOf(top * f)} y2={yOf(top * f)} />
                  <text className="nv-chart-tick" x={M.l - 6} y={yOf(top * f) + 4} textAnchor="end">
                    {short(top * f)}
                  </text>
                </g>
              ))}
              {d && <path d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
              <line className="nv-chart-now" x1={xOf(now)} x2={xOf(now)} y1={M.t} y2={M.t + PLOT_H} />
              {hover !== null && hover !== now && <line className="nv-chart-hover" x1={xOf(hover)} x2={xOf(hover)} y1={M.t} y2={M.t + PLOT_H} />}
              <circle cx={xOf(at)} cy={yOf(v)} r={4} fill={s.color} stroke="var(--paper-2)" strokeWidth={2} />
            </svg>
          </figure>
        );
      })}
      <svg className="nv-chart-axis" width={w} height={26} aria-hidden="true">
        {ticks.map((t) => (
          <text key={t} className="nv-chart-tick" x={xOf(t)} y={14} textAnchor={xOf(t) > w - 24 ? 'end' : 'middle'}>
            {t}
          </text>
        ))}
      </svg>
      <p className="nv-chart-note">
        <span className="nv-chart-key" aria-hidden="true" /> Year {now}, where you are reading. Years run along the bottom.
      </p>
    </div>
  );
}

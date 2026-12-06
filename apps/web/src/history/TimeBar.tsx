import { useEffect, useMemo, useRef, useState } from 'react';
import { eventText, type History, type SimEvent } from '@fantasim/sim';
import { SPEEDS, STEPS, useHistory } from './useHistory';

/** The events big enough for a tick on the bar, and what kind of tick each gets. */
const TICK_KIND: Partial<Record<SimEvent['kind'], 'rise' | 'war' | 'fall'>> = {
  'state-founded': 'rise',
  'state-breakaway': 'rise',
  'state-union': 'rise',
  'war-declared': 'war',
  'state-conquered': 'fall',
  'state-collapsed': 'fall',
  'state-ended': 'fall',
};
const MAX_TICKS = 160;

export interface Tick {
  year: number;
  kind: 'rise' | 'war' | 'fall';
  event: SimEvent;
}

/** The big events of a history, in order of year. When there are very many, the most important are kept. */
export function ticksOf(history: History, max = MAX_TICKS): Tick[] {
  let out: Tick[] = [];
  for (const event of history.events) {
    const kind = TICK_KIND[event.kind];
    if (kind) out.push({ year: event.year, kind, event });
  }
  if (out.length > max) {
    // The most important stay. Among equals the choice is scattered over the years, not the first that come.
    const order = out.map((_, i) => i).sort((a, b) => out[b].event.importance - out[a].event.importance || (Math.imul(a + 1, 0x9e3779b1) >>> 0) - (Math.imul(b + 1, 0x9e3779b1) >>> 0));
    const keep = new Set(order.slice(0, max));
    out = out.filter((_, i) => keep.has(i));
  }
  return out;
}

const n = (v: number) => Math.round(v).toLocaleString('en');

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d={d} fill="currentColor" />
    </svg>
  );
}
const PLAY = 'M4 2.5v11l9-5.5z';
const PAUSE = 'M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z';
const BACK = 'M3 2.5h2v11H3zM14 2.5v11L6 8z';
const FORTH = 'M11 2.5h2v11h-2zM2 2.5v11L10 8z';

/** "Go to year": a small box over the year readout. */
function GoToYear({ from, to, year, onGo, onClose }: { from: number; to: number; year: number; onGo: (y: number) => void; onClose: () => void }) {
  const [text, setText] = useState(String(year));
  const box = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.select();
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [onClose]);
  const value = Number(text);
  const ok = text.trim() !== '' && Number.isFinite(value);
  return (
    <form
      ref={box}
      className="goto"
      role="dialog"
      aria-label="Go to year"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ok) return;
        onGo(value);
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <label htmlFor="goto-year">Go to year</label>
      <div>
        <input ref={input} id="goto-year" type="text" inputMode="numeric" value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="primary" disabled={!ok}>
          Go
        </button>
      </div>
      <p>
        From {from} to {to}.
      </p>
    </form>
  );
}

/**
 * The time bar: one for the whole app, along the bottom in every workspace. A scrubber over the years run so far
 * with ticks for the big events, play and step controls, the year readout, and the buttons that run the history.
 */
export function TimeBar({ onRecord, recordOpen = false, locked = false }: { onRecord?: () => void; recordOpen?: boolean; locked?: boolean } = {}) {
  const H = useHistory();
  const { span, history, year, status, running, progress } = H;
  const track = useRef<HTMLDivElement>(null);
  const [going, setGoing] = useState(false);
  const [more, setMore] = useState(250);
  const [tip, setTip] = useState<{ x: number; year: number; text: string | null } | null>(null);
  const ticks = useMemo(() => (history ? ticksOf(history) : []), [history]);
  const yearButton = useRef<HTMLButtonElement>(null);
  const recordButton = onRecord && (
    <button type="button" className={'tb-record' + (recordOpen ? ' on' : '')} onClick={onRecord} aria-pressed={recordOpen} title="Record an animation of the years as a video or a GIF (Shift R)">
      <i aria-hidden="true" />
      Record
    </button>
  );

  if (!span) {
    return (
      <div className="timebar idle" role="region" aria-label="Time bar" inert={locked}>
        {status === 'stale' ? (
          <span className="timebar-note stale">The land has changed since the history was run, so it is out of date.</span>
        ) : (
          <span className="timebar-note">No history yet. Running it settles the planet and plays the years forward.</span>
        )}
        <button type="button" className="primary" disabled={!H.canRun} onClick={H.run} title={H.canRun ? 'Work out the history of this planet' : 'The planet’s cells are still being built'}>
          {status === 'stale' ? 'Run again' : 'Run history'}
        </button>
        {recordButton}
      </div>
    );
  }

  const { from, done, to } = span;
  const width = Math.max(1, to - from);
  const at = (y: number) => ((y - from) / width) * 100;
  const yearAt = (clientX: number) => {
    const r = track.current!.getBoundingClientRect();
    return from + ((clientX - r.left) / Math.max(1, r.width)) * width;
  };
  const near = (y: number): Tick | null => {
    let best: Tick | null = null;
    const reach = Math.max(1, width / 120);
    for (const t of ticks) if (Math.abs(t.year - y) <= reach && (!best || Math.abs(t.year - y) < Math.abs(best.year - y))) best = t;
    return best;
  };
  const disabled = done <= from;

  return (
    <div className="timebar" role="region" aria-label="Time bar" inert={locked}>
      {status === 'stale' && (
        <div className="timebar-stale" role="status">
          <span>The history settings have changed since this history was run, so it is out of date.</span>
          <button type="button" className="primary" disabled={!H.canRun} onClick={H.run}>
            Run again
          </button>
        </div>
      )}
      <div className="timebar-row">
        <div className="timebar-play">
          <button type="button" className="tb" disabled={disabled} onClick={() => H.stepBy(-1)} title={`Back ${H.step} ${H.step === 1 ? 'year' : 'years'} (,)`} aria-label="Step back">
            <Icon d={BACK} />
          </button>
          <button
            type="button"
            className={'tb play' + (H.playing ? ' on' : '')}
            disabled={disabled}
            onClick={() => H.setPlaying(!H.playing)}
            title={H.playing ? 'Pause (Space)' : 'Play the years forward (Space)'}
            aria-label={H.playing ? 'Pause' : 'Play'}
          >
            <Icon d={H.playing ? PAUSE : PLAY} />
          </button>
          <button type="button" className="tb" disabled={disabled} onClick={() => H.stepBy(1)} title={`Forward ${H.step} ${H.step === 1 ? 'year' : 'years'} (.)`} aria-label="Step forward">
            <Icon d={FORTH} />
          </button>
        </div>
        <label className="tb-pick" title="How many years one step goes">
          <span>Step</span>
          <select value={H.step} onChange={(e) => (H.setStep(Number(e.target.value)), e.target.blur())}>
            {STEPS.map((s) => (
              <option key={s} value={s}>
                {s} {s === 1 ? 'year' : 'years'}
              </option>
            ))}
          </select>
        </label>
        <label className="tb-pick" title="How many years pass in a second while playing">
          <span>Speed</span>
          <select value={H.speed} onChange={(e) => (H.setSpeed(Number(e.target.value)), e.target.blur())}>
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s} a second
              </option>
            ))}
          </select>
        </label>

        <span className="tb-end">{from}</span>
        <div
          ref={track}
          className="scrub"
          role="slider"
          tabIndex={0}
          aria-label="Year"
          aria-valuemin={from}
          aria-valuemax={done}
          aria-valuenow={year}
          aria-valuetext={`Year ${year}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            H.setPlaying(false);
            H.setYear(yearAt(e.clientX));
          }}
          onPointerMove={(e) => {
            const y = Math.round(Math.max(from, Math.min(to, yearAt(e.clientX))));
            if (e.currentTarget.hasPointerCapture(e.pointerId)) H.setYear(y);
            const t = history ? near(y) : null;
            const r = track.current!.getBoundingClientRect();
            setTip({ x: e.clientX - r.left, year: t ? t.year : y, text: t && history ? eventText(history, t.event) : y > done ? 'Not run yet' : null });
          }}
          onPointerLeave={() => setTip(null)}
          onKeyDown={(e) => {
            const k = e.key;
            const d = k === 'ArrowLeft' || k === 'ArrowDown' ? -1 : k === 'ArrowRight' || k === 'ArrowUp' ? 1 : k === 'PageDown' ? -H.step : k === 'PageUp' ? H.step : 0;
            if (!d) return;
            e.preventDefault();
            e.stopPropagation();
            H.setPlaying(false);
            H.setYear(year + d);
          }}
        >
          <div className="scrub-track">
            <div className="scrub-done" style={{ width: `${at(done)}%` }} />
            {to > done && <div className={'scrub-todo' + (running ? ' busy' : '')} style={{ left: `${at(done)}%` }} title="Not run yet" />}
            {ticks.map((t, i) => (
              <i key={i} className={'scrub-tick ' + t.kind} style={{ left: `${at(t.year)}%` }} />
            ))}
          </div>
          {!disabled && <div className="scrub-thumb" style={{ left: `${at(Math.min(year, done))}%` }} />}
          {tip && (
            <div className="scrub-tip" style={{ left: `clamp(110px, ${tip.x}px, calc(100% - 110px))` }}>
              <b>Year {tip.year}</b>
              {tip.text && <span>{tip.text}</span>}
            </div>
          )}
        </div>
        <span className="tb-end">{to}</span>

        <div className="tb-year">
          <button ref={yearButton} type="button" className="year" onClick={() => setGoing(!going)} title="Go to a year" aria-haspopup="dialog" aria-expanded={going}>
            <span>Year</span>
            <b>{year}</b>
          </button>
          {going && (
            <GoToYear
              from={from}
              to={done}
              year={year}
              onGo={(y) => (H.setPlaying(false), H.setYear(y))}
              onClose={() => {
                setGoing(false);
                yearButton.current?.focus();
              }}
            />
          )}
        </div>

        {running && progress ? (
          <span className="tb-run busy" role="status">
            Running: year {progress.year} of {progress.to}
            {progress.settlements > 0 && <em> · {n(progress.settlements)} settlements</em>}
          </span>
        ) : to > done && status === 'ready' ? (
          <button type="button" className="tb-more" onClick={H.runOn} title={`The settings ask for a history up to year ${to}`}>
            Run on to {to}
          </button>
        ) : status === 'ready' ? (
          <span className="tb-more-box">
            <button type="button" className="tb-more" onClick={() => H.runMore(more)} title="Carry the history on from where it stands">
              Run another
            </button>
            <select aria-label="How many more years to run" value={more} onChange={(e) => (setMore(Number(e.target.value)), e.target.blur())}>
              {[50, 100, 250, 500, 1000].map((v) => (
                <option key={v} value={v}>
                  {v} years
                </option>
              ))}
            </select>
          </span>
        ) : null}
        {recordButton}
      </div>
    </div>
  );
}

import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { nameOf, viewAt, type History, type YearView } from '@fantasim/sim';
import type { Terrain } from '@fantasim/terrain';
import { StatsChart } from './Chart';
import { Chronicle, Name, Sentence } from './Chronicle';
import { Drawer } from './Drawer';
import { Spine } from './Spine';
import {
  eventPartsOf, CAST_MODES, CATEGORIES, EventIndex, KIND_LABEL, ZOOMS, buildRows, castAt, categoryOf, cellOf, describe, filterEvents, kindOf, lifespan, short, whatChanged, whole,
  type CastMode, type CategoryId, type Change, type Zoom,
} from './model';
import './narrative.css';

export interface NarrativeProps {
  /** The engine's history: a plain-data copy on the main thread. It may still be growing; `history.year` is how far it has run. Null before any run. */
  history: History | null;
  terrain: Terrain | null;
  /** The shared current year, and how to move it. */
  year: number;
  onYear: (y: number) => void;
  onShowOnMap: (target: { cell?: number; entityId?: string }) => void;
  /** The history is still being run. */
  running: boolean;
  /** The history on show is out of date: the land, or the history settings, changed after it was run. */
  stale?: 'land' | 'settings' | null;
  /** Run the history again from the start, or null when it cannot be run just now. */
  onRun?: (() => void) | null;
  /** Open an entry in the Lore workspace. */
  onOpenInLore?: (id: string) => void;
  /** The selection shared with the Map and Lore: what is open in the drawer, and how to change it. */
  selected?: string | null;
  onSelect?: (id: string) => void;
}

interface Prefs {
  size: 0 | 1 | 2;
  sideW: number;
  sideOpen: boolean;
  zoom: Zoom;
  noSpoilers: boolean;
  cast: CastMode;
}
const PREFS_KEY = 'fantasim.narrative.v1';
const DEFAULT_PREFS: Prefs = { size: 0, sideW: 340, sideOpen: true, zoom: 'years', noSpoilers: false, cast: 'rulers' };
const SCALES = [1, 1.12, 1.26] as const;
const SIZE_NAMES = ['Small', 'Medium', 'Large'] as const;
const SIDE_MIN = 280, SIDE_MAX = 620;

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows may refuse: the choice then lasts for the visit.
  }
}

const ZOOM_LABEL: Record<Zoom, string> = { years: 'Years', decades: 'Decades', centuries: 'Centuries' };
const ZOOM_HELP: Record<Zoom, string> = {
  years: 'Every entry, under a heading for each year',
  decades: 'Notable entries, under a heading for each decade',
  centuries: 'Only the entries that belong in a summary, under a heading for each century',
};
const CAST_CAP = 60;
const hueColor = (hue: number) => `hsl(${Math.round(hue * 360)} 48% 40%)`;

/** The Narrative workspace: the chronicle as a scrolling annal, with the cast, followed threads, what changed and the numbers over time beside it. */
export function Narrative({ history, year, onYear, onShowOnMap, running, stale = null, onRun = null, onOpenInLore, selected = null, onSelect }: NarrativeProps) {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    const p = loadJson(PREFS_KEY, DEFAULT_PREFS);
    return { ...p, size: ([0, 1, 2] as const).includes(p.size) ? p.size : 0, zoom: ZOOMS.includes(p.zoom) ? p.zoom : 'years', cast: CAST_MODES.includes(p.cast) ? p.cast : 'rulers', sideW: Math.max(SIDE_MIN, Math.min(SIDE_MAX, Number(p.sideW) || 340)) };
  });
  const set = useCallback((patch: Partial<Prefs>) => setPrefs((p) => {
    const next = { ...p, ...patch };
    saveJson(PREFS_KEY, next);
    return next;
  }), []);

  if (!history || (history.events.length === 0 && !running)) {
    return (
      <div className="nv nv-none" style={{ ['--nv-fs' as string]: SCALES[prefs.size] }}>
        <div className="nv-none-card">
          <h2>No history yet</h2>
          <p>Run history from the Map workspace. The chronicle of this world will be written here as the years pass, and you can read it, follow its people and places, and see what changed.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="nv-wrap">
      {stale && (
        <div className="nv-stale" role="status">
          <span>
            {stale === 'land' ? 'The land has changed since this history was run' : 'The history settings have changed since this history was run'}, so it is out of date. This is the
            history as it was run.
          </span>
          <button type="button" className="primary" disabled={!onRun} onClick={() => onRun?.()} title={onRun ? 'Work out the history again, from the land and the settings as they are now' : 'The planet’s cells are still being built'}>
            Run again
          </button>
        </div>
      )}
      <Loaded history={history} year={year} onYear={onYear} onShowOnMap={onShowOnMap} running={running} prefs={prefs} set={set} onOpenInLore={onOpenInLore} selected={selected} onSelect={onSelect} />
    </div>
  );
}

interface LoadedProps extends Omit<NarrativeProps, 'history' | 'terrain'> {
  history: History;
  prefs: Prefs;
  set: (patch: Partial<Prefs>) => void;
}

function Loaded({ history: h, year: yearIn, onYear, onShowOnMap, running, prefs, set, onOpenInLore, selected, onSelect }: LoadedProps) {
  const year = Math.round(Math.max(h.startYear, Math.min(h.year, yearIn)));
  const followKey = `fantasim.narrative.follows:${h.settings.seed}:${h.cells}`;
  const [follows, setFollows] = useState<string[]>(() => loadJson<{ ids: string[] }>(followKey, { ids: [] }).ids.filter((id) => typeof id === 'string'));
  const [cats, setCats] = useState<ReadonlySet<CategoryId>>(new Set());
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  /** The open entry last, the ones it was reached through before it. */
  const [trail, setTrail] = useState<string[]>(() => (selected && h.index[selected] ? [selected] : []));
  const open = trail.length ? trail[trail.length - 1] : null;
  const root = useRef<HTMLDivElement>(null);

  const index = useMemo(() => new EventIndex(h), [h]);
  index.sync();
  const count = h.events.length;
  const upTo = prefs.noSpoilers ? year : null;

  const followed = useMemo(() => new Set(follows.filter((id) => h.index[id])), [follows, h, count]);
  const picked = useMemo(
    () => filterEvents(index, { cats, query, focus: focus && h.index[focus] ? focus : null, upTo, zoom: prefs.zoom }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, count, cats, query, focus, upTo, prefs.zoom, h.renames],
  );
  const rows = useMemo(() => buildRows(h.events, picked, prefs.zoom), [h.events, picked, prefs.zoom]);
  const rowsKey = `${[...cats].sort().join(',')}|${query}|${focus}|${prefs.zoom}|${prefs.noSpoilers ? 1 : 0}`;
  // The view of the year feeds the cast, the threads and the drawer. It may lag a quick scroll by a frame or two; the chronicle never waits for it.
  const slowYear = useDeferredValue(year);
  const view = useMemo(() => viewAt(h, slowYear), [h, slowYear, h.year < slowYear ? h.year : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const cast = useMemo(() => castAt(view, prefs.cast), [view, prefs.cast]);
  const catCounts = useMemo(() => {
    const out: Partial<Record<CategoryId, number>> = {};
    for (const e of h.events) {
      if (upTo !== null && e.year > upTo) break;
      const c = categoryOf(e.kind);
      out[c] = (out[c] ?? 0) + 1;
    }
    return out;
  }, [h.events, count, upTo]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFollow = useCallback((id: string) => setFollows((f) => {
    const next = f.includes(id) ? f.filter((x) => x !== id) : [...f, id];
    saveJson(followKey, { ids: next });
    return next;
  }), [followKey]);
  const openEntry = useCallback((id: string) => setTrail((t) => (t[t.length - 1] === id ? t : [...t.filter((x) => x !== id), id].slice(-12))), []);
  // One selection across the workspaces: a pick on the Map or in Lore opens here, and what opens here is picked there.
  const seen = useRef(selected);
  useEffect(() => {
    // Only a new pick: a closed drawer stays closed while the history grows.
    if (selected === seen.current) return;
    seen.current = selected;
    if (selected && h.index[selected]) openEntry(selected);
  }, [selected, h, openEntry]);
  const told = useRef(onSelect);
  told.current = onSelect;
  useEffect(() => {
    if (open && open !== selected) told.current?.(open);
    // Only a change here is told: a change there has already been taken up above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const showOnMap = useCallback((cell: number, id?: string) => onShowOnMap({ cell, entityId: id }), [onShowOnMap]);
  const showEntity = useCallback((id: string) => {
    const cell = cellOf(h, id, year);
    onShowOnMap(cell >= 0 ? { cell, entityId: id } : { entityId: id });
  }, [h, year, onShowOnMap]);
  const enterFocus = useCallback((id: string) => {
    setFocus(id);
    setTrail([]);
  }, []);

  // Esc steps back one thing at a time: the entry, then focus. F focuses the open entry; ] folds the side column.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (e.ctrlKey || e.metaKey || e.altKey || !root.current || root.current.offsetParent === null) return;
      if (e.key === 'Escape') {
        if (typing && query) setQuery('');
        else if (open) setTrail([]);
        else if (focus) setFocus(null);
        else return;
        e.preventDefault();
      } else if (typing) return;
      else if ((e.key === 'f' || e.key === 'F') && open) {
        enterFocus(open);
        e.preventDefault();
      } else if (e.key === ']') set({ sideOpen: !prefs.sideOpen });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, focus, query, prefs.sideOpen, set, enterFocus]);

  // Step to the listed year before or after this one.
  const step = (dir: 1 | -1) => {
    const ev = h.events;
    if (dir > 0) {
      const next = (upTo !== null ? filterEvents(index, { cats, query, focus, zoom: prefs.zoom }) : picked).find((i) => ev[i].year > year);
      onYear(next !== undefined ? ev[next].year : Math.min(h.year, year + 1));
    } else {
      let prev: number | undefined;
      for (const i of picked) {
        if (ev[i].year >= year) break;
        prev = i;
      }
      onYear(prev !== undefined ? ev[prev].year : Math.max(h.startYear, year - 1));
    }
  };

  const resize = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
    else if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const right = root.current!.getBoundingClientRect().right;
    set({ sideW: Math.round(Math.max(SIDE_MIN, Math.min(SIDE_MAX, right - e.clientX))) });
  };

  const focusName = focus ? nameOf(h, focus, year) : '';
  const filtered = cats.size > 0 || query.trim() !== '';
  const scale = SCALES[prefs.size];

  return (
    <div className={`nv${prefs.sideOpen ? '' : ' side-shut'}`} ref={root} style={{ ['--nv-fs' as string]: scale, ['--nv-side' as string]: `${prefs.sideW}px` }}>
      <header className="nv-bar">
        <div className="nv-bar-row">
          <div className="nv-title">
            <span className="nv-label">The chronicle</span>
            <div className="nv-yearline">
              <button type="button" className="round" onClick={() => step(-1)} disabled={year <= h.startYear} title="The listed year before this one" aria-label="Earlier">
                ‹
              </button>
              <h2 aria-live="polite">Year {year}</h2>
              <button type="button" className="round" onClick={() => step(1)} disabled={year >= h.year} title="The next listed year" aria-label="Later">
                ›
              </button>
            </div>
          </div>
          {running && (
            <span className="nv-running" role="status">
              <i aria-hidden="true" /> Still being written: year {h.year} so far
            </span>
          )}
          <span className="nv-grow" />
          <input
            type="text"
            className="nv-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search the chronicle"
            aria-label="Search the chronicle"
          />
          <div className="seg" role="group" aria-label="How closely to read">
            {ZOOMS.map((z) => (
              <button key={z} type="button" className={prefs.zoom === z ? 'on' : ''} aria-pressed={prefs.zoom === z} onClick={() => set({ zoom: z })} title={ZOOM_HELP[z]}>
                {ZOOM_LABEL[z]}
              </button>
            ))}
          </div>
          <label className="nv-check" title="Hide every entry after the current year, here and in the side column">
            <input type="checkbox" checked={prefs.noSpoilers} onChange={(e) => set({ noSpoilers: e.target.checked })} />
            No future spoilers
          </label>
          <div className="seg nv-sizes" role="group" aria-label="Text size">
            {SIZE_NAMES.map((n, k) => (
              <button key={n} type="button" className={prefs.size === k ? 'on' : ''} aria-pressed={prefs.size === k} onClick={() => set({ size: k as 0 | 1 | 2 })} title={`${n} text`} aria-label={`${n} text`}>
                <span style={{ fontSize: 13 + k * 3.5 }}>A</span>
              </button>
            ))}
          </div>
          <button type="button" className={prefs.sideOpen ? 'nv-toggle on' : 'nv-toggle'} onClick={() => set({ sideOpen: !prefs.sideOpen })} aria-pressed={prefs.sideOpen} title="Show or fold the side column (])">
            Side
          </button>
        </div>
        <div className="nv-bar-row nv-kinds" role="group" aria-label="Kinds of entry to list">
          <button type="button" className={`nv-chip${cats.size === 0 ? ' on' : ''}`} aria-pressed={cats.size === 0} onClick={() => setCats(new Set())}>
            Everything
          </button>
          {CATEGORIES.filter((c) => catCounts[c.id]).map((c) => (
            <button
              key={c.id}
              type="button"
              className={`nv-chip${cats.has(c.id) ? ' on' : ''}`}
              aria-pressed={cats.has(c.id)}
              style={{ ['--c' as string]: c.color }}
              onClick={() => setCats((s) => {
                const next = new Set(s);
                if (next.has(c.id)) next.delete(c.id);
                else next.add(c.id);
                return next;
              })}
            >
              <i aria-hidden="true" />
              {c.label}
              <small>{short(catCounts[c.id] ?? 0)}</small>
            </button>
          ))}
        </div>
      </header>

      <div className="nv-body">
        <Spine history={h} picked={picked} year={year} onYear={onYear} upTo={upTo} span={focus ? lifespan(h, focus) : null} />

        <main className="nv-main">
          {focus ? (
            <div className="nv-focusbar">
              <button type="button" className="primary" onClick={() => setFocus(null)} title="Back to the whole chronicle (Esc)">
                ‹ Leave focus
              </button>
              <p>
                Only the history of <Name id={focus} onOpen={openEntry}>{focusName}</Name>
                <span className="nv-count">{picked.length === 1 ? '1 entry' : `${picked.length.toLocaleString('en-US')} entries`}</span>
              </p>
            </div>
          ) : (
            <div className="nv-cast" aria-label={`${prefs.cast === 'rulers' ? 'Rulers' : 'Notable people'} living in year ${year}. Click one to open their entry.`}>
              <div className="nv-cast-head">
                <span className="nv-label">
                  {prefs.cast === 'rulers' ? 'On the thrones' : 'Living and notable'}
                  <br />
                  in year {year}
                </span>
                <div className="seg" role="group" aria-label="Who to show">
                  <button type="button" className={prefs.cast === 'rulers' ? 'on' : ''} aria-pressed={prefs.cast === 'rulers'} onClick={() => set({ cast: 'rulers' })} title="Only those who sit on a throne">
                    Rulers
                  </button>
                  <button type="button" className={prefs.cast === 'notable' ? 'on' : ''} aria-pressed={prefs.cast === 'notable'} onClick={() => set({ cast: 'notable' })} title="Everyone the chronicle tracks by name: rulers, heirs, generals, leaders of camps, preachers, their families">
                    Everyone notable
                  </button>
                </div>
              </div>
              {cast.length === 0 && (
                <span className="nv-cast-none">{prefs.cast === 'rulers' ? (view.people.length ? `No one rules yet. ${view.people.length} notable ${view.people.length === 1 ? 'person lives' : 'people live'}: see Everyone notable.` : 'No one rules yet.') : 'No one is known by name yet.'}</span>
              )}
              {cast.slice(0, CAST_CAP).map((c) => {
                const place = c.stateName || c.homeName;
                const line = c.role === 'ruler' ? `${c.title}, ${c.years === 0 ? 'crowned this year' : `${c.years} ${c.years === 1 ? 'year' : 'years'} on the throne`}` : `${c.title}, aged ${c.age}`;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`nv-cm${followed.has(c.id) ? ' on' : ''}${followed.has(c.house) ? ' kin' : ''}${open === c.id ? ' open' : ''}`}
                    onClick={() => openEntry(c.id)}
                    title={`${c.name}: ${line}${place ? `, ${place}` : ''}. ${followed.has(c.id) ? 'Followed. ' : ''}Click to open the entry, with the family tree.`}
                    style={{ ['--c' as string]: hueColor(c.hue) }}
                  >
                    <i aria-hidden="true">{c.name.charAt(0)}</i>
                    <span>
                      <b>{c.name}</b>
                      <small>{place ? place.charAt(0).toUpperCase() + place.slice(1) : 'No fixed home'}</small>
                      <small>{line}</small>
                    </span>
                  </button>
                );
              })}
              {cast.length > CAST_CAP && <span className="nv-cast-none">and {cast.length - CAST_CAP} more</span>}
            </div>
          )}
          <Chronicle
            history={h}
            rows={rows}
            rowsKey={rowsKey}
            year={year}
            scrollSetsYear={!prefs.noSpoilers}
            onYear={onYear}
            onOpen={openEntry}
            onShowOnMap={showOnMap}
            followed={followed}
            showYear={prefs.zoom !== 'years'}
            fontPx={17.5 * scale}
            footer={
              prefs.noSpoilers && year < h.year ? (
                <div className="nv-end">
                  <p>The story so far ends in year {year}. What comes after is hidden.</p>
                  <button type="button" className="primary" onClick={() => step(1)}>
                    Read on
                  </button>
                </div>
              ) : running ? (
                <p className="nv-end-note">The history is still being written. More will appear here.</p>
              ) : (
                <p className="nv-end-note">Here the chronicle ends, in year {h.year}.</p>
              )
            }
            empty={
              focus ? (
                <p>
                  The chronicle has no entries for {focusName}
                  {filtered ? ' with these filters' : prefs.noSpoilers ? ` up to year ${year}` : ''}. Try the Years reading, or leave focus.
                </p>
              ) : filtered ? (
                <div>
                  <p>No entry matches{query.trim() ? ` "${query.trim()}"` : ''}{cats.size ? ' in the kinds you picked' : ''}.</p>
                  <button type="button" onClick={() => { setQuery(''); setCats(new Set()); }}>
                    Clear the filters
                  </button>
                </div>
              ) : running ? (
                <p>The first years are being written.</p>
              ) : (
                <p>Nothing has happened yet by year {year}.</p>
              )
            }
          />
        </main>

        {prefs.sideOpen && (
          <>
            <div
              className="nv-resize"
              role="separator"
              aria-orientation="vertical"
              aria-label="Width of the side column"
              aria-valuenow={prefs.sideW}
              aria-valuemin={SIDE_MIN}
              aria-valuemax={SIDE_MAX}
              tabIndex={0}
              title="Drag to resize the side column"
              onPointerDown={resize}
              onPointerMove={resize}
              onKeyDown={(e) => {
                if (e.key === 'ArrowLeft') set({ sideW: Math.min(SIDE_MAX, prefs.sideW + 20) });
                else if (e.key === 'ArrowRight') set({ sideW: Math.max(SIDE_MIN, prefs.sideW - 20) });
              }}
            />
            <aside className="nv-side" aria-label="Threads, what changed and numbers over time">
              <section>
                <header>
                  <h3>Following</h3>
                  <span className="nv-count">{followed.size || ''}</span>
                </header>
                {followed.size === 0 ? (
                  <p className="nv-hint">Nothing yet. Open a person above the chronicle, or any name in it, and choose Follow to pin its thread here. Follow a house to keep its whole line in view.</p>
                ) : (
                  <ul className="nv-threads">
                    {[...followed].map((id) => {
                      const mine = index.of(id);
                      let latest = -1;
                      for (const i of mine) {
                        if (h.events[i].year > year) break;
                        latest = i;
                      }
                      const span = lifespan(h, id);
                      const gone = span && span.to !== null && span.to <= year;
                      const notYet = span && span.from > year;
                      return (
                        <li key={id} className={focus === id ? 'on' : ''}>
                          <div className="nv-thread-head">
                            <button type="button" className="nv-thread-name" onClick={() => openEntry(id)} title="Open the entry">
                              {nameOf(h, id, year)}
                            </button>
                            <span className="nv-thread-kind">{notYet ? 'Not yet' : gone ? `Ended ${span.to}` : describe(h, id, view, upTo) || KIND_LABEL[kindOf(h, id)!]}</span>
                          </div>
                          {latest >= 0 ? (
                            <p className="nv-thread-last">
                              <button type="button" className="nv-y" onClick={() => onYear(h.events[latest].year)} title={`Go to year ${h.events[latest].year}`}>
                                {h.events[latest].year}
                              </button>{' '}
                              <Sentence parts={eventPartsOf(h, h.events[latest])} onOpen={openEntry} />
                            </p>
                          ) : (
                            <p className="nv-thread-last quiet">Not in the chronicle by year {year}.</p>
                          )}
                          <div className="nv-thread-actions">
                            <button type="button" onClick={() => (focus === id ? setFocus(null) : enterFocus(id))} aria-pressed={focus === id}>
                              {focus === id ? 'Leave focus' : 'Focus'}
                            </button>
                            <button type="button" onClick={() => toggleFollow(id)}>
                              Unfollow
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              <WhatChanged history={h} year={slowYear} upTo={upTo === null ? null : slowYear} grown={h.year} onOpen={openEntry} onYear={onYear} />
              <Discoveries view={view} history={h} onOpen={openEntry} onYear={onYear} />
              <section>
                <header>
                  <h3>Over time</h3>
                </header>
                <StatsChart history={h} year={year} onYear={onYear} upTo={upTo} />
              </section>
            </aside>
          </>
        )}

        {open && h.index[open] && (
          <Drawer
            history={h}
            id={open}
            view={view}
            index={index}
            upTo={upTo}
            followed={followed}
            back={trail.length > 1 ? trail[trail.length - 2] : null}
            onBack={() => setTrail((t) => t.slice(0, -1))}
            onOpen={openEntry}
            onClose={() => setTrail([])}
            onFollow={toggleFollow}
            onFocus={enterFocus}
            onShowOnMap={showEntity}
            onYear={onYear}
            canShowOnMap={cellOf(h, open, year) >= 0}
            onOpenInLore={onOpenInLore}
          />
        )}
      </div>
    </div>
  );
}

const LIST_CAP = 10;

/** `grown` is how far the history has run: the history object itself may be the same one, grown in place. */
const WhatChanged = memo(function WhatChanged({ history: h, year, upTo, onOpen, onYear }: { history: History; year: number; upTo: number | null; grown: number; onOpen: (id: string) => void; onYear: (y: number) => void }) {
  /** Null follows the reading: "to" is the current year, "from" a century before it. */
  const [fromIn, setFrom] = useState<number | null>(null);
  const [toIn, setTo] = useState<number | null>(null);
  const cap = upTo ?? h.year;
  const clamp = (y: number) => Math.round(Math.max(h.startYear, Math.min(cap, y)));
  const to = clamp(toIn ?? year);
  const from = clamp(fromIn ?? Math.max(h.startYear, to - 100));
  const change: Change = useMemo(() => whatChanged(h, viewAt(h, from), viewAt(h, to)), [h, from, to, h.year < Math.max(from, to) ? h.year : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = change.to;

  const names = (label: string, ids: string[]) =>
    ids.length > 0 && (
      <div className="nv-ch-row">
        <dt>
          {label} <span className="nv-count">{ids.length}</span>
        </dt>
        <dd>
          {ids.slice(0, LIST_CAP).map((id, k) => (
            <span key={id}>
              {k > 0 && ', '}
              <Name id={id} onOpen={onOpen}>{nameOf(h, id, at)}</Name>
            </span>
          ))}
          {ids.length > LIST_CAP && <span className="nv-quiet"> and {ids.length - LIST_CAP} more</span>}
        </dd>
      </div>
    );
  const delta = (label: string, [a, b]: [number, number]) => (
    <div className="nv-ch-num">
      <dt>{label}</dt>
      <dd>
        <b>{whole(b)}</b>
        <span>
          from {whole(a)} ({b - a >= 0 ? '+' : '−'}
          {whole(Math.abs(b - a))})
        </span>
      </dd>
    </div>
  );
  const nothing = change.from === change.to;

  return (
    <section>
      <header>
        <h3>What changed</h3>
      </header>
      <div className="nv-ch-pick">
        <label>
          <span>From year</span>
          <input type="number" value={from} min={h.startYear} max={cap} onChange={(e) => setFrom(e.target.value === '' ? null : Number(e.target.value))} />
        </label>
        <label>
          <span>To year</span>
          <input type="number" value={to} min={h.startYear} max={cap} onChange={(e) => setTo(e.target.value === '' ? null : Number(e.target.value))} />
        </label>
        <button type="button" onClick={() => { setFrom(null); setTo(null); }} disabled={fromIn === null && toIn === null} title="Compare the hundred years up to the year you are reading, and follow it as you read">
          Last 100
        </button>
      </div>
      {nothing ? (
        <p className="nv-hint">Pick two different years to compare.</p>
      ) : (
        <>
          <p className="nv-ch-span">
            Between year{' '}
            <button type="button" className="nv-y" onClick={() => onYear(change.from)}>{change.from}</button> and year{' '}
            <button type="button" className="nv-y" onClick={() => onYear(change.to)}>{change.to}</button>, {change.to - change.from} years:
          </p>
          <dl className="nv-ch-nums">
            {delta('People', change.pop)}
            {delta('Settlements', change.settlements)}
            {delta('States', change.states)}
          </dl>
          <dl className="nv-ch-lists">
            {names('States born', change.statesBorn)}
            {names('States fallen', change.statesFallen)}
            {names('Settlements founded', change.settlementsFounded)}
            {names('Settlements lost', change.settlementsLost)}
            {names('Wars begun', change.warsBegun)}
            {names('Wars ended', change.warsEnded)}
            {names('New peoples', change.peoplesNew)}
            {names('New faiths', change.faithsNew)}
            {names('Discoveries', change.discoveries)}
            {names('Notable deaths', change.deaths)}
            {change.accessions > 0 && (
              <div className="nv-ch-row">
                <dt>
                  Rulers <span className="nv-count">{change.accessions} came to a throne</span>
                </dt>
                <dd>
                  {change.rulers.length === 0 && <span className="nv-quiet">No state that stood in both years has a new ruler.</span>}
                  {change.rulers.slice(0, 6).map((r) => (
                    <span key={r.state} className="nv-ch-throne">
                      <Name id={r.state} onOpen={onOpen}>{nameOf(h, r.state, at)}</Name>:{' '}
                      {r.was ? <Name id={r.was} onOpen={onOpen}>{nameOf(h, r.was)}</Name> : 'no one'} then{' '}
                      {r.now ? <Name id={r.now} onOpen={onOpen}>{nameOf(h, r.now)}</Name> : 'no one'}
                      {r.reigns > 1 && <span className="nv-quiet"> ({r.reigns} reigns began)</span>}
                    </span>
                  ))}
                  {change.rulers.length > 6 && <span className="nv-quiet">and {change.rulers.length - 6} more thrones changed hands</span>}
                </dd>
              </div>
            )}
          </dl>
          {change.highlights.length > 0 && (
            <>
              <h4>What mattered most</h4>
              <ol className="nv-story wide">
                {change.highlights.map((i) => (
                  <li key={h.events[i].id}>
                    <button type="button" className="nv-y" onClick={() => onYear(h.events[i].year)} title={`Go to year ${h.events[i].year}`}>
                      {h.events[i].year}
                    </button>
                    <span>
                      <Sentence parts={eventPartsOf(h, h.events[i])} onOpen={onOpen} />
                    </span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
});

/** The ladder of discoveries in the year being read: what is known, in how many settlements, who found it and when. */
const Discoveries = memo(function Discoveries({ view, history: h, onOpen, onYear }: { view: YearView; history: History; onOpen: (id: string) => void; onYear: (y: number) => void }) {
  const found = view.discoveries.filter((d) => d.year !== null);
  const unknown = view.discoveries.filter((d) => d.year === null);
  const total = view.settlements.length;
  return (
    <section>
      <header>
        <h3>Discoveries</h3>
        <span className="nv-count">
          {found.length} of {view.discoveries.length} by year {view.year}
        </span>
      </header>
      {found.length === 0 ? (
        <p className="nv-hint">Nothing has been worked out yet. People gather, hunt and move with the seasons.</p>
      ) : (
        <ul className="nv-disc">
          {found.map((d) => (
            <li key={d.id} className={d.known === 0 ? 'lost' : ''}>
              <div className="nv-disc-top">
                <button type="button" className="nv-thread-name" onClick={() => onOpen(d.id)} title="Open the entry: where it is known, who found it">
                  {d.name.charAt(0).toUpperCase() + d.name.slice(1)}
                </button>
                <span className="nv-disc-n">{d.known === 0 ? 'lost: known nowhere' : `known in ${d.known} of ${total}`}</span>
              </div>
              <span className="nv-known-bar" aria-hidden="true">
                <i style={{ width: `${total ? (100 * d.known) / total : 0}%` }} />
              </span>
              <p>
                <button type="button" className="nv-y" onClick={() => onYear(d.year!)} title={`Go to year ${d.year}`}>
                  {d.year}
                </button>
                {d.by && (
                  <>
                    {' '}by <Name id={d.by} onOpen={onOpen}>{nameOf(h, d.by, Math.max(view.year, d.year!))}</Name>
                  </>
                )}
                {d.at && (
                  <>
                    {' '}at <Name id={d.at} onOpen={onOpen}>{nameOf(h, d.at, d.year!)}</Name>
                  </>
                )}
              </p>
            </li>
          ))}
        </ul>
      )}
      {unknown.length > 0 && found.length > 0 && (
        <p className="nv-hint">
          Not yet known to anyone: {unknown.map((d) => d.name).join(', ')}.
        </p>
      )}
    </section>
  );
});

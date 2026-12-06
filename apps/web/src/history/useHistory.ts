/**
 * The history of the planet on screen, as the whole app sees it: one history, one current year, one selection.
 *
 * `useHistoryEngine` is called once, by the app, and owns the worker. Everything else reads the same state with
 * `useHistory()`, through `HistoryContext`.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { cleanSim, simOf, withSim, type Body, type SimSettings } from '@fantasim/core';
import type { Fields, History, YearView } from '@fantasim/sim';
import type { Terrain } from '@fantasim/terrain';
import { HistoryClient } from './historyClient';
import type { Progress } from './protocol';

/** A place to show on the map: a cell of the terrain, or a position in degrees (as the simulator gives them). */
export type MapTarget = number | { lon: number; lat: number };

export const SPEEDS = [1, 5, 10, 25, 50, 100] as const;
export const STEPS = [1, 5, 10, 25, 100] as const;

export interface HistoryApi {
  /**
   * The whole history so far: a copy of the engine's, held on this thread and replaced when a run ends or is run
   * further. Null before the first run has ended, and while the history on hand is for land that has since changed.
   */
  history: History | null;
  /** What the land offers, cell by cell (farmland, timber, ore, fishing). There from the moment a run begins. */
  fields: Fields | null;
  /** A run is under way. `progress` says how far it has got. */
  running: boolean;
  progress: Progress | null;
  /** The current year, the same in every workspace. */
  year: number;
  /** Go to a year. It is brought into the years simulated so far. */
  setYear: (year: number) => void;
  /** The world in the current year. It follows `year` a moment later; null when there is no history to show. */
  view: YearView | null;
  /**
   * The world in any year, straight from the engine, without moving the year on show. Each call is answered with the
   * year it asked for. Rejects when there is no history for the cells on show.
   */
  viewAt: (year: number) => Promise<YearView>;
  /** The planet's cells, when they are built and are the ones the history ran on. */
  terrain: Terrain | null;
  /** Show a place on the map and switch to the Map workspace. `zoom` is the least zoom to arrive at. */
  focusOnMap: (target: MapTarget, options?: { zoom?: number; stay?: boolean }) => void;

  /** `none`: not run yet. `stale`: the land or the history settings changed after the run. */
  status: 'none' | 'running' | 'ready' | 'stale';
  /** For `stale`: what changed. A history for other land is not shown at all; one for other settings still is. */
  staleWhy: 'land' | 'settings' | null;
  /** The years on the time bar: the start, the last year simulated, and the year the settings ask for. */
  span: { from: number; done: number; to: number } | null;
  /** False while the planet's cells are still being built. */
  canRun: boolean;
  /** Run the history from the start, with the settings as they are now. */
  run: () => void;
  /** Run on from where the history stands. */
  runMore: (years: number) => void;
  /** Run on to the year the settings ask for. */
  runOn: () => void;

  playing: boolean;
  setPlaying: (on: boolean) => void;
  /** Years a second while playing. */
  speed: number;
  setSpeed: (v: number) => void;
  /** Years to a step of the step buttons. */
  step: number;
  setStep: (v: number) => void;
  stepBy: (dir: -1 | 1) => void;

  /** The one selected entity, by id, in every workspace. */
  selected: string | null;
  select: (id: string | null) => void;
}

const NOOP = () => undefined;
export const NO_HISTORY: HistoryApi = {
  history: null, fields: null, running: false, progress: null, year: 0, setYear: NOOP, view: null, viewAt: () => Promise.reject(new Error('There is no history to read.')), terrain: null, focusOnMap: NOOP,
  status: 'none', staleWhy: null, span: null, canRun: false, run: NOOP, runMore: NOOP, runOn: NOOP,
  playing: false, setPlaying: NOOP, speed: 10, setSpeed: NOOP, step: 10, setStep: NOOP, stepBy: NOOP,
  selected: null, select: NOOP,
};

export const HistoryContext = createContext<HistoryApi>(NO_HISTORY);
/** The history, the current year and the selection. Use it anywhere under the app. */
export const useHistory = (): HistoryApi => useContext(HistoryContext);

/** What a history depends on besides the land: every setting but how far to run, which only makes it longer. */
export function simKey(sim: SimSettings): string {
  return JSON.stringify({ ...sim, runTo: 0 });
}

interface Job {
  /** The planet, the land and the settings it was started for. */
  planet: string;
  terrainKey: string;
  simKey: string;
  from: number;
}

export interface EngineInput {
  body: Body;
  /** Which planet this is; another world, body or seed is another planet. */
  planet: string;
  terrainKey: string;
  /** The cells for exactly `terrainKey`, or null while they are being built. */
  terrain: Terrain | null;
  changeBody: (body: Body, tag?: string) => void;
  say: (text: string, bad?: boolean) => void;
  /** Move the map: a position in radians and the least zoom, and whether to stay in the workspace on show. */
  focus: (lon: number, lat: number, zoom: number | undefined, stay: boolean) => void;
  speed: number;
  step: number;
  onPrefs: (patch: { speed?: number; step?: number }) => void;
}

export function useHistoryEngine(input: EngineInput): HistoryApi {
  const { body, planet, terrainKey, terrain } = input;
  const sim = useMemo(() => cleanSim(simOf(body), body.seed), [body]);
  const key = useMemo(() => simKey(sim), [sim]);
  const now = useRef(input);
  now.current = input;

  const [job, setJob] = useState<Job | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [fields, setFields] = useState<Fields | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [running, setRunning] = useState(false);
  const [view, setView] = useState<YearView | null>(null);
  const [year, setYearState] = useState(0);
  const [playing, setPlayingState] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  /** While the first run goes, the year follows it, until the user picks a year of their own. */
  const follow = useRef(false);
  const client = useRef<HistoryClient | null>(null);
  const turnTo = useRef<(target: MapTarget, options?: { zoom?: number; stay?: boolean }) => void>(NOOP);

  useEffect(() => {
    const c = new HistoryClient({
      onBegun: (f) => setFields(f),
      onProgress: (p) => {
        setProgress(p);
        if (follow.current) setYearState(p.year);
      },
      onHistory: (h) => {
        setHistory(h);
        setRunning(false);
        setProgress(null);
        if (follow.current) setYearState(h.year);
        // A fresh run turns the map to where the story began, so the first thing seen is not an empty ocean.
        if (follow.current && h.settlements[0]) turnTo.current(h.settlements[0].cell, { stay: true });
        follow.current = false;
      },
      onView: (v) => setView(v),
      onError: (message) => {
        setRunning(false);
        setProgress(null);
        now.current.say('The history could not be run: ' + message, true);
      },
    });
    client.current = c;
    return () => c.dispose();
  }, []);

  const forget = useCallback(() => {
    client.current?.drop();
    follow.current = false;
    setJob(null);
    setHistory(null);
    setFields(null);
    setProgress(null);
    setRunning(false);
    setView(null);
    setPlayingState(false);
    setSelected(null);
  }, []);
  // Another planet altogether: its history is not this one's.
  useEffect(() => {
    if (job && job.planet !== planet) forget();
  }, [job, planet, forget]);

  const onLand = job !== null && job.planet === planet && job.terrainKey === terrainKey;
  const staleWhy = !job || job.planet !== planet ? null : job.terrainKey !== terrainKey ? 'land' : job.simKey !== key ? 'settings' : null;
  const done = history ? history.year : progress ? progress.year : job ? job.from : 0;
  const span = useMemo(
    () => (job && onLand ? { from: job.from, done, to: Math.max(done, sim.runTo, progress?.to ?? 0) } : null),
    [job, onLand, done, sim.runTo, progress?.to],
  );
  const spanNow = useRef(span);
  spanNow.current = span;

  const run = useCallback(() => {
    const { terrain: T, planet: of, terrainKey: tk, body: b } = now.current;
    if (!T || !client.current) return;
    const s = cleanSim(simOf(b), b.seed);
    follow.current = true;
    setJob({ planet: of, terrainKey: tk, simKey: simKey(s), from: s.startYear });
    setHistory(null);
    setFields(null);
    setView(null);
    setProgress({ year: s.startYear, from: s.startYear, to: Math.max(s.runTo, s.startYear), pop: 0, settlements: 0, states: 0 });
    setRunning(true);
    setPlayingState(false);
    setSelected(null);
    setYearState(s.startYear);
    const { mesh, elev, temp, moist, biome, flux, down, rivers } = T;
    client.current.start({ mesh, elev, temp, moist, biome, flux, down, rivers }, s, `${of}|${tk}|${simKey(s)}`);
  }, []);

  const historyNow = useRef(history);
  historyNow.current = history;
  const runTo = useCallback((to: number) => {
    const h = historyNow.current;
    if (!h || !client.current || to <= h.year) return;
    setProgress({ year: h.year, from: h.startYear, to, pop: 0, settlements: 0, states: 0 });
    setRunning(true);
    client.current.more(to);
  }, []);
  const runMore = useCallback(
    (years: number) => {
      const h = historyNow.current;
      if (!h) return;
      const { body: b, changeBody } = now.current;
      const to = h.year + Math.max(1, Math.round(years));
      // How far to run is a setting of the world file, so the same world opens to the same length of history.
      changeBody(withSim(b, { ...cleanSim(simOf(b), b.seed), runTo: to }), 'sim-runTo');
      runTo(to);
    },
    [runTo],
  );
  const runOn = useCallback(() => {
    const b = now.current.body;
    runTo(cleanSim(simOf(b), b.seed).runTo);
  }, [runTo]);

  const setYear = useCallback((y: number) => {
    const s = spanNow.current;
    if (!s || !Number.isFinite(y)) return;
    follow.current = false;
    setYearState(Math.round(Math.max(s.from, Math.min(s.done, y))));
  }, []);
  // The view follows the year. The client keeps only the newest year asked for.
  useEffect(() => {
    if (job && onLand) client.current?.view(year);
  }, [year, job, onLand, history]);

  const setPlaying = useCallback((on: boolean) => {
    const s = spanNow.current;
    if (on && !s) return;
    if (on) follow.current = false;
    // Play from the end starts over from the beginning.
    if (on && s) setYearState((y) => (y >= s.done ? s.from : y));
    setPlayingState(on);
  }, []);
  useEffect(() => {
    if (!playing) return;
    let raf = 0, last = performance.now(), carry = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      carry += ((t - last) / 1000) * now.current.speed;
      last = t;
      const whole = Math.floor(carry);
      if (whole < 1) return;
      carry -= whole;
      const s = spanNow.current;
      if (!s) return setPlayingState(false);
      setYearState((y) => {
        const next = Math.min(s.done, y + whole);
        if (next >= s.done) setPlayingState(false);
        return next;
      });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const viewAt = useCallback((y: number) => client.current?.viewAt(y) ?? Promise.reject(new Error('There is no history to read.')), []);
  const yearNow = useRef(year);
  yearNow.current = year;
  const stepBy = useCallback(
    (dir: -1 | 1) => {
      setPlayingState(false);
      setYear(yearNow.current + dir * now.current.step);
    },
    [setYear],
  );

  const focusOnMap = useCallback((target: MapTarget, options?: { zoom?: number; stay?: boolean }) => {
    const { terrain: T, focus } = now.current;
    const stay = options?.stay ?? false;
    if (typeof target === 'number') {
      if (!T || target < 0 || target >= T.mesh.n) return;
      const x = T.mesh.xyz[target * 3], y = T.mesh.xyz[target * 3 + 1], z = T.mesh.xyz[target * 3 + 2];
      focus(Math.atan2(y, x), Math.asin(Math.max(-1, Math.min(1, z))), options?.zoom, stay);
    } else focus((target.lon * Math.PI) / 180, (target.lat * Math.PI) / 180, options?.zoom, stay);
  }, []);

  turnTo.current = focusOnMap;

  const shown = onLand && terrain !== null;
  const { onPrefs, speed, step } = input;
  const setSpeed = useCallback((v: number) => now.current.onPrefs({ speed: v }), []);
  const setStep = useCallback((v: number) => now.current.onPrefs({ step: v }), []);
  void onPrefs;
  return useMemo<HistoryApi>(
    () => ({
      history: shown ? history : null,
      fields: shown && fields && fields.land.length === terrain!.mesh.n ? fields : null,
      running,
      progress,
      year,
      setYear,
      view: shown && view && view.cells.state.length === terrain!.mesh.n ? view : null,
      viewAt,
      terrain,
      focusOnMap,
      status: !job ? 'none' : staleWhy ? 'stale' : running ? 'running' : 'ready',
      staleWhy,
      span,
      canRun: terrain !== null,
      run,
      runMore,
      runOn,
      playing,
      setPlaying,
      speed,
      setSpeed,
      step,
      setStep,
      stepBy,
      selected,
      select: setSelected,
    }),
    [shown, history, fields, running, progress, year, setYear, view, viewAt, terrain, focusOnMap, job, staleWhy, span, run, runMore, runOn, playing, setPlaying, speed, setSpeed, step, setStep, stepBy, selected],
  );
}

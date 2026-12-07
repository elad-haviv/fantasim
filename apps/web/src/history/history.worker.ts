/// The history runs here, off the main thread: the page stays smooth while centuries pass, and a year can be asked
/// for at any moment, during a run too.
import { createHistory, runToAsync, setRenames, viewAt, viewTransferables, type History, type SimTerrain } from '@fantasim/sim';
import type { FromWorker, ToWorker } from './protocol';

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
  postMessage(msg: FromWorker, transfer?: Transferable[]): void;
};

/** The job in hand. Anything that belongs to another job is out of date. */
let job = 0;
let terrain: SimTerrain | null = null;
let history: History | null = null;
/** The year the run is heading for; "run further" moves it on. */
let target = 0;
/** The job whose run loop is going, or 0. */
let looping = 0;

async function run(mine: number) {
  if (looping === mine) return; // the loop that is going will see the new target
  looping = mine;
  const h = history, T = terrain;
  try {
    if (!h || !T) return;
    while (mine === job && h.year < target) {
      await runToAsync(h, T, target, {
        chunk: 10,
        onProgress: (now) => {
          if (mine !== job) return false; // a newer start arrived: stop this run
          const s = now.stats, last = s.pop.length - 1;
          ctx.postMessage({
            type: 'progress', job: mine,
            progress: { year: now.year, from: now.startYear, to: target, pop: s.pop[last] ?? 0, settlements: s.settlements[last] ?? 0, states: s.states[last] ?? 0 },
          });
        },
      });
    }
    // The history stays here; the page gets a copy to read from.
    if (mine === job) ctx.postMessage({ type: 'done', job: mine, history: h });
  } catch (err) {
    if (mine === job) ctx.postMessage({ type: 'error', job: mine, message: err instanceof Error ? err.message : String(err) });
  } finally {
    if (looping === mine) looping = 0;
  }
}

ctx.onmessage = (e) => {
  const m = e.data;
  try {
    if (m.type === 'start') {
      job = m.job;
      terrain = m.terrain;
      history = createHistory(m.terrain, m.settings);
      target = Math.max(history.startYear, m.settings.runTo);
      ctx.postMessage({ type: 'begun', job: m.job, fields: history.fields });
      void run(m.job);
    } else if (m.type === 'adopt') {
      job = m.job;
      terrain = m.terrain;
      history = m.history;
      target = history.year;
    } else if (m.type === 'drop') {
      if (m.job >= job) {
        job = m.job;
        terrain = null;
        history = null;
      }
    } else if (m.job !== job || !history) {
      return; // for a history that is no longer here
    } else if (m.type === 'more') {
      target = Math.max(target, m.year);
      void run(m.job);
    } else if (m.type === 'renames') {
      setRenames(history, m.authored);
    } else if (m.type === 'view') {
      const view = viewAt(history, m.year);
      ctx.postMessage({ type: 'view', job: m.job, req: m.req, view }, viewTransferables(view));
    }
  } catch (err) {
    ctx.postMessage({ type: 'error', job: m.job, message: err instanceof Error ? err.message : String(err) });
  }
};

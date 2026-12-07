import type { Authored, SimSettings } from '@fantasim/core';
import type { Fields, History, SimTerrain, YearView } from '@fantasim/sim';
import type { HistoryWorker, Progress } from './protocol';

export interface HistoryListener {
  /** A new history has begun: the land's own fields, which the overlays need from the first year on. */
  onBegun?: (fields: Fields, key: string) => void;
  /** A run is under way and has got this far. */
  onProgress: (progress: Progress, key: string) => void;
  /** A run has ended, or been run further: the whole history so far. */
  onHistory: (history: History, key: string) => void;
  /** The newest year asked for. */
  onView: (view: YearView, key: string) => void;
  onError: (message: string, key: string) => void;
}

const realWorker = (): HistoryWorker => new Worker(new URL('./history.worker.ts', import.meta.url), { type: 'module' });

/**
 * Talks to the history worker.
 *
 * - One history at a time. `start` begins a new one and everything still on its way from an older one is thrown
 *   away, so one planet's history is never handed over as another's. `key` says what a history was started for and
 *   comes back with everything that belongs to it.
 * - Years are asked for one at a time. While one is being worked out, newer requests replace each other: only the
 *   newest year matters when the time bar is dragged, so a scrub never queues up a backlog.
 */
export class HistoryClient {
  private worker: HistoryWorker;
  private job = 0;
  private key = '';
  /** True from `start` until the worker is told to forget the history. */
  private live = false;
  private nextReq = 1;
  /** The view request the worker is on, and the year wanted after it. */
  private asked: number | null = null;
  private wanted: number | null = null;
  /** Years asked for with `viewAt`, by request: each one is answered, whatever else is asked meanwhile. */
  private waiting = new Map<number, { resolve: (view: YearView) => void; reject: (err: Error) => void }>();

  constructor(private on: HistoryListener, make: () => HistoryWorker = realWorker) {
    this.worker = make();
    this.worker.onmessage = (e) => {
      const m = e.data;
      // Anything from a job that is not the one in hand is out of date.
      if (!this.live || m.job !== this.job) return;
      if (m.type === 'begun') this.on.onBegun?.(m.fields, this.key);
      else if (m.type === 'progress') this.on.onProgress(m.progress, this.key);
      else if (m.type === 'done') this.on.onHistory(m.history, this.key);
      else if (m.type === 'error') {
        this.giveUp(m.message);
        this.on.onError(m.message, this.key);
      } else if (m.type === 'view') {
        const one = this.waiting.get(m.req);
        if (one) {
          this.waiting.delete(m.req);
          return one.resolve(m.view);
        }
        if (m.req !== this.asked) return;
        this.asked = null;
        const next = this.wanted;
        this.wanted = null;
        // While this year was worked out the bar moved on: ask for where it is now, and still show this one, so the
        // map keeps moving under a long drag.
        if (next !== null && next !== m.view.year) this.ask(next);
        this.on.onView(m.view, this.key);
      }
    };
    this.worker.onerror = (e) => {
      if (!this.live) return;
      this.asked = this.wanted = null;
      this.giveUp(e.message || 'The history worker stopped.');
      this.on.onError(e.message || 'The history worker stopped.', this.key);
    };
  }

  /** Begin a new history. Whatever was running is dropped. */
  start(terrain: SimTerrain, settings: SimSettings, key: string) {
    this.giveUp('The history was run again.');
    this.job++;
    this.key = key;
    this.live = true;
    this.asked = this.wanted = null;
    this.worker.postMessage({ type: 'start', job: this.job, terrain, settings });
  }

  /**
   * Take up a finished history that was run earlier, for a planet the user has come back to. The worker gets a copy
   * and answers for it as if it had just run it. Whatever was in hand is dropped.
   */
  adopt(terrain: SimTerrain, history: History, key: string) {
    this.giveUp('Another history was opened.');
    this.job++;
    this.key = key;
    this.live = true;
    this.asked = this.wanted = null;
    this.worker.postMessage({ type: 'adopt', job: this.job, terrain, history });
  }

  /** The locked names changed: the worker's history takes them at once. */
  renames(authored: Authored[]) {
    if (this.live) this.worker.postMessage({ type: 'renames', job: this.job, authored });
  }

  /** Run the history in hand on to a later year. */
  more(year: number) {
    if (this.live) this.worker.postMessage({ type: 'more', job: this.job, year });
  }

  /** Ask for one year. Only the newest year asked for is sure to be answered. */
  view(year: number) {
    if (!this.live) return;
    if (this.asked !== null) this.wanted = year;
    else this.ask(year);
  }

  /**
   * One year, as a promise: every call is answered with exactly the year it asked for, in the order asked. For work
   * that must not show a stale year, such as recording frame by frame. It does not move the year on show (`onView` is
   * not called). Rejects when there is no history, or when the history is dropped or run again before the answer.
   */
  viewAt(year: number): Promise<YearView> {
    if (!this.live) return Promise.reject(new Error('There is no history to read.'));
    return new Promise((resolve, reject) => {
      const req = this.nextReq++;
      this.waiting.set(req, { resolve, reject });
      this.worker.postMessage({ type: 'view', job: this.job, req, year });
    });
  }

  private giveUp(why: string) {
    const all = [...this.waiting.values()];
    this.waiting.clear();
    for (const w of all) w.reject(new Error(why));
  }

  private ask(year: number) {
    this.asked = this.nextReq++;
    this.worker.postMessage({ type: 'view', job: this.job, req: this.asked, year });
  }

  /** Forget the history in hand: nothing more is heard of it. */
  drop() {
    if (!this.live) return;
    this.live = false;
    this.job++;
    this.asked = this.wanted = null;
    this.giveUp('The history was dropped.');
    this.worker.postMessage({ type: 'drop', job: this.job });
  }

  dispose() {
    this.live = false;
    this.giveUp('The history was dropped.');
    this.worker.terminate();
  }
}

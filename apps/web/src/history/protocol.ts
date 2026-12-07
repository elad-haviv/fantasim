/** What the app and the history worker say to each other. Every message carries the job it belongs to. */
import type { Authored, SimSettings } from '@fantasim/core';
import type { Fields, History, SimTerrain, YearView } from '@fantasim/sim';

/** How far a run has got. Cheap enough to send many times a second. */
export interface Progress {
  /** The last year simulated so far. */
  year: number;
  /** The year the history starts in, and the year this run is heading for. */
  from: number;
  to: number;
  pop: number;
  settlements: number;
  states: number;
}

export type ToWorker =
  /** A new history from scratch: a new planet, or any change to its land or its history settings. */
  | { type: 'start'; job: number; terrain: SimTerrain; settings: SimSettings }
  /** Run the history in hand on to a later year. */
  | { type: 'more'; job: number; year: number }
  /** The world as it stood in one year. */
  | { type: 'view'; job: number; req: number; year: number }
  /** Take up a finished history that was run before (for a planet the user has come back to), as if it had just been run here. */
  | { type: 'adopt'; job: number; terrain: SimTerrain; history: History }
  /** The locked names changed. Names never steer the simulation, so nothing is run again. */
  | { type: 'renames'; job: number; authored: Authored[] }
  /** Stop and forget the history in hand. */
  | { type: 'drop'; job: number };

export type FromWorker =
  /** A history has begun: what the land offers, cell by cell, which never changes over the years. */
  | { type: 'begun'; job: number; fields: Fields }
  | { type: 'progress'; job: number; progress: Progress }
  /** A run has ended: the whole history so far, as a copy. */
  | { type: 'done'; job: number; history: History }
  | { type: 'view'; job: number; req: number; view: YearView }
  | { type: 'error'; job: number; message: string };

/** The part of a Worker the client uses, so a test can stand in for the real one. */
export interface HistoryWorker {
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(msg: ToWorker): void;
  terminate(): void;
}

import type { Body } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';

/** `key` is the key the request was made with, so a result can be matched to what was asked for. */
type Listener = (terrain: Terrain | null, key: string, error?: string) => void;

/** The part of a Worker the client uses, so a test can stand in for the real one. */
export interface TerrainWorker {
  onmessage: ((e: MessageEvent<{ id: number; terrain?: Terrain; error?: string }>) => void) | null;
  onerror: ((e: ErrorEvent) => void) | null;
  postMessage(msg: { id: number; body: Body }): void;
  terminate(): void;
}

const realWorker = (): TerrainWorker => new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });

/**
 * Talks to the terrain worker. Only one build runs at a time; while it runs,
 * newer requests replace each other, so dragging a slider never queues up a
 * backlog of stale planets.
 *
 * Only the newest request ever reports: a build that finishes after something
 * newer was asked for is thrown away, so one planet's cells are never handed
 * over as another's.
 */
export class TerrainClient {
  private worker: TerrainWorker;
  private queued: { body: Body; key: string } | null = null;
  /** The build the worker is on now. */
  private running: { id: number; key: string } | null = null;
  private nextId = 1;

  constructor(private onResult: Listener, private onBusy: (busy: boolean) => void, make: () => TerrainWorker = realWorker) {
    this.worker = make();
    this.worker.onmessage = (e) => {
      const ran = this.running;
      // An answer to anything but the build in hand is not one this client is waiting for.
      if (!ran || e.data.id !== ran.id) return;
      this.running = null;
      const next = this.queued;
      if (next) {
        // Something newer was asked for while this was building: the result is already out of date.
        this.queued = null;
        this.send(next.body, next.key);
        return;
      }
      if (e.data.terrain) this.onResult(e.data.terrain, ran.key);
      else this.onResult(null, ran.key, e.data.error ?? 'The planet could not be built.');
      this.onBusy(false);
    };
    this.worker.onerror = (e) => {
      const key = (this.queued ?? this.running)?.key ?? '';
      this.running = null;
      this.queued = null;
      this.onBusy(false);
      this.onResult(null, key, e.message || 'The terrain worker stopped.');
    };
  }

  /** Ask for a body's cells. `key` comes back with the result. */
  request(body: Body, key: string) {
    if (this.running) this.queued = { body, key };
    else this.send(body, key);
  }

  private send(body: Body, key: string) {
    const id = this.nextId++;
    this.running = { id, key };
    this.onBusy(true);
    this.worker.postMessage({ id, body });
  }

  dispose() {
    this.worker.terminate();
  }
}

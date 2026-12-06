import type { Body } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';

type Listener = (terrain: Terrain | null, error?: string) => void;

/**
 * Talks to the terrain worker. Only one build runs at a time; while it runs,
 * newer requests replace each other, so dragging a slider never queues up a
 * backlog of stale planets.
 */
export class TerrainClient {
  private worker: Worker;
  private busy = false;
  private queued: Body | null = null;
  private nextId = 1;

  constructor(private onResult: Listener, private onBusy: (busy: boolean) => void) {
    this.worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<{ id: number; terrain?: Terrain; error?: string }>) => {
      this.busy = false;
      if (e.data.terrain) this.onResult(e.data.terrain);
      else this.onResult(null, e.data.error ?? 'The planet could not be built.');
      if (this.queued) {
        const b = this.queued;
        this.queued = null;
        this.send(b);
      } else this.onBusy(false);
    };
    this.worker.onerror = (e) => {
      this.busy = false;
      this.onBusy(false);
      this.onResult(null, e.message || 'The terrain worker stopped.');
    };
  }

  request(body: Body) {
    if (this.busy) this.queued = body;
    else this.send(body);
  }

  private send(body: Body) {
    this.busy = true;
    this.onBusy(true);
    this.worker.postMessage({ id: this.nextId++, body });
  }

  dispose() {
    this.worker.terminate();
  }
}

/**
 * Finished histories of the planets the user has left, kept in memory so that coming back to a planet brings its
 * history back instead of "No history yet". Only the last few are kept: a history is large.
 */
export class Shelf<T> {
  private kept = new Map<string, T>();

  constructor(private cap = 4) {}

  /** Keep one planet's history. The planet kept longest ago makes room when the shelf is full. */
  put(planet: string, item: T): void {
    this.kept.delete(planet);
    this.kept.set(planet, item);
    while (this.kept.size > this.cap) this.kept.delete(this.kept.keys().next().value as string);
  }

  /** Take a planet's history off the shelf, or null if none is kept. */
  take(planet: string): T | null {
    const item = this.kept.get(planet) ?? null;
    this.kept.delete(planet);
    return item;
  }

  get size(): number {
    return this.kept.size;
  }
}

export interface JobKey {
  /** The planet, the land and the settings a history was started for. */
  planet: string;
  terrainKey: string;
  simKey: string;
}

/**
 * Why the history on hand is out of date, or null when it is not (or there is none for this planet).
 * `asked` is the year the settings ask the history to run to and `done` the year it has reached: a history that
 * runs past what the settings ask for (after undoing "Run another") no longer matches them.
 */
export function staleReason(job: JobKey | null, now: JobKey, asked: number, done: number | null): 'land' | 'settings' | null {
  if (!job || job.planet !== now.planet) return null;
  if (job.terrainKey !== now.terrainKey) return 'land';
  if (job.simKey !== now.simKey) return 'settings';
  return done !== null && asked < done ? 'settings' : null;
}

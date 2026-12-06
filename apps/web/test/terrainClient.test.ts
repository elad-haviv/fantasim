import { describe, expect, it } from 'vitest';
import { currentBody, newWorld, type Body } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';
import { TerrainClient, type TerrainWorker } from '../src/terrainClient';

/** A worker that answers only when the test says so. */
function rig() {
  const posted: { id: number; body: Body }[] = [];
  const worker: TerrainWorker = { onmessage: null, onerror: null, postMessage: (m) => posted.push(m), terminate: () => undefined };
  const results: { terrain: Terrain | null; key: string; error?: string }[] = [];
  const busy: boolean[] = [];
  const client = new TerrainClient((terrain, key, error) => results.push({ terrain, key, error }), (b) => busy.push(b), () => worker);
  const terrainOf = (name: string) => ({ name }) as unknown as Terrain;
  const answer = (id: number, name: string) => worker.onmessage!({ data: { id, terrain: terrainOf(name) } } as MessageEvent);
  return { posted, results, busy, client, answer, worker };
}
const body = (seed: number) => ({ ...currentBody(newWorld('Continents', seed)), seed });

describe('terrain client', () => {
  it('hands over a result with the key it was asked for', () => {
    const r = rig();
    r.client.request(body(1), 'a');
    expect(r.posted.map((p) => p.id)).toEqual([1]);
    r.answer(1, 'A');
    expect(r.results).toEqual([{ terrain: { name: 'A' }, key: 'a', error: undefined }]);
    expect(r.busy).toEqual([true, false]);
  });
  it('drops a result that is not for the newest request', () => {
    const r = rig();
    r.client.request(body(1), 'heavy old world');
    r.client.request(body(2), 'skipped');
    r.client.request(body(3), 'light new world');
    // One build at a time: the newer ones wait, and only the last of them is kept.
    expect(r.posted.length).toBe(1);
    r.answer(1, 'OLD');
    expect(r.results).toEqual([]);
    expect(r.posted.map((p) => p.body.seed)).toEqual([1, 3]);
    expect(r.busy[r.busy.length - 1]).toBe(true);
    r.answer(2, 'NEW');
    expect(r.results).toEqual([{ terrain: { name: 'NEW' }, key: 'light new world', error: undefined }]);
    expect(r.busy[r.busy.length - 1]).toBe(false);
  });
  it('ignores an answer it is not waiting for', () => {
    const r = rig();
    r.client.request(body(1), 'a');
    r.answer(7, 'STRAY');
    expect(r.results).toEqual([]);
    r.answer(1, 'A');
    r.answer(1, 'A AGAIN');
    expect(r.results.length).toBe(1);
  });
  it('reports a failed build against its key', () => {
    const r = rig();
    r.client.request(body(1), 'a');
    r.worker.onmessage!({ data: { id: 1, error: 'boom' } } as MessageEvent);
    expect(r.results).toEqual([{ terrain: null, key: 'a', error: 'boom' }]);
  });
});

import { describe, expect, it } from 'vitest';
import { defaultSim } from '@fantasim/core';
import type { History, SimTerrain, YearView } from '@fantasim/sim';
import { HistoryClient } from '../src/history/historyClient';
import type { FromWorker, HistoryWorker, Progress, ToWorker } from '../src/history/protocol';

/** A worker that answers only when the test says so. */
function rig() {
  const posted: ToWorker[] = [];
  const worker: HistoryWorker = { onmessage: null, onerror: null, postMessage: (m) => posted.push(m), terminate: () => undefined };
  const got: string[] = [];
  const client = new HistoryClient(
    {
      onBegun: (_, key) => got.push(`begun ${key}`),
      onProgress: (p, key) => got.push(`progress ${p.year} ${key}`),
      onHistory: (h, key) => got.push(`history ${h.year} ${key}`),
      onView: (v, key) => got.push(`view ${v.year} ${key}`),
      onError: (m, key) => got.push(`error ${m} ${key}`),
    },
    () => worker,
  );
  const say = (m: FromWorker) => worker.onmessage!({ data: m } as MessageEvent<FromWorker>);
  const terrain = {} as SimTerrain;
  const progress = (year: number): Progress => ({ year, from: 0, to: 500, pop: 0, settlements: 0, states: 0 });
  const view = (year: number) => ({ year }) as YearView;
  const history = (year: number) => ({ year }) as History;
  const views = () => posted.filter((m) => m.type === 'view') as Extract<ToWorker, { type: 'view' }>[];
  return { posted, got, client, say, terrain, progress, view, history, views };
}
const sim = defaultSim(1);

describe('history client', () => {
  it('hands over progress, the history and a view with the key they were started for', () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'a');
    expect(r.posted).toMatchObject([{ type: 'start', job: 1 }]);
    r.say({ type: 'progress', job: 1, progress: r.progress(100) });
    r.say({ type: 'done', job: 1, history: r.history(500) });
    r.client.view(250);
    r.say({ type: 'view', job: 1, req: r.views()[0].req, view: r.view(250) });
    expect(r.got).toEqual(['progress 100 a', 'history 500 a', 'view 250 a']);
  });

  it('drops everything that belongs to an older start', () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'old land');
    r.client.view(40);
    const old = r.views()[0];
    r.client.start(r.terrain, sim, 'new land');
    // The old run was still going: its progress, its answer to a view and its end all arrive late.
    r.say({ type: 'progress', job: 1, progress: r.progress(300) });
    r.say({ type: 'view', job: 1, req: old.req, view: r.view(40) });
    r.say({ type: 'done', job: 1, history: r.history(500) });
    r.say({ type: 'error', job: 1, message: 'boom' });
    expect(r.got).toEqual([]);
    r.say({ type: 'done', job: 2, history: r.history(500) });
    expect(r.got).toEqual(['history 500 new land']);
  });

  it('asks for one year at a time and then only for the newest', () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'a');
    r.client.view(10);
    r.client.view(11);
    r.client.view(12);
    r.client.view(90);
    expect(r.views().map((v) => v.year)).toEqual([10]);
    r.say({ type: 'view', job: 1, req: r.views()[0].req, view: r.view(10) });
    // Years 11 and 12 were never asked for: the bar had moved on.
    expect(r.views().map((v) => v.year)).toEqual([10, 90]);
    r.say({ type: 'view', job: 1, req: r.views()[1].req, view: r.view(90) });
    expect(r.views()).toHaveLength(2);
    expect(r.got).toEqual(['view 10 a', 'view 90 a']);
  });

  it('does not ask twice for the year it has just been given', () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'a');
    r.client.view(10);
    r.client.view(10);
    r.say({ type: 'view', job: 1, req: r.views()[0].req, view: r.view(10) });
    expect(r.views()).toHaveLength(1);
  });

  it('a new start clears a view that was waiting, so the next year is asked for at once', () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'a');
    r.client.view(10);
    r.client.view(20);
    r.client.start(r.terrain, sim, 'b');
    r.client.view(0);
    expect(r.views().map((v) => [v.job, v.year])).toEqual([[1, 10], [2, 0]]);
  });

  it('runs further on the job in hand, and says nothing once the history is dropped', () => {
    const r = rig();
    r.client.more(900); // nothing started yet
    expect(r.posted).toEqual([]);
    r.client.start(r.terrain, sim, 'a');
    r.client.more(900);
    expect(r.posted[1]).toEqual({ type: 'more', job: 1, year: 900 });
    r.client.drop();
    expect(r.posted[2]).toMatchObject({ type: 'drop' });
    r.say({ type: 'done', job: 1, history: r.history(900) });
    r.client.view(5);
    r.client.more(1200);
    expect(r.got).toEqual([]);
    expect(r.posted).toHaveLength(3);
  });

  it('answers every year asked for with viewAt, without moving the year on show', async () => {
    const r = rig();
    r.client.start(r.terrain, sim, 'a');
    r.client.view(10);
    const a = r.client.viewAt(20), b = r.client.viewAt(30);
    const [shown, first, second] = r.views();
    expect([shown.year, first.year, second.year]).toEqual([10, 20, 30]);
    r.say({ type: 'view', job: 1, req: second.req, view: r.view(30) });
    r.say({ type: 'view', job: 1, req: first.req, view: r.view(20) });
    expect((await a).year).toBe(20);
    expect((await b).year).toBe(30);
    expect(r.got).toEqual([]);
    r.say({ type: 'view', job: 1, req: shown.req, view: r.view(10) });
    expect(r.got).toEqual(['view 10 a']);
  });

  it('rejects viewAt when there is no history or it goes away', async () => {
    const r = rig();
    await expect(r.client.viewAt(5)).rejects.toThrow();
    r.client.start(r.terrain, sim, 'a');
    const lost = r.client.viewAt(5);
    r.client.drop();
    await expect(lost).rejects.toThrow();
    r.client.start(r.terrain, sim, 'b');
    const again = r.client.viewAt(6);
    r.client.start(r.terrain, sim, 'c');
    await expect(again).rejects.toThrow();
  });
});

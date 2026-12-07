import { describe, expect, it } from 'vitest';
import { cleanSim, newBody } from '@fantasim/core';
import { createHistory, runTo, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { fakeIndex } from '../src/graph/fake';
import { ForceLayout } from '../src/graph/layout';
import { buildModel, existsIn, searchEntries } from '../src/graph/model';

const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const h: History = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 500 })), terrain, 500);
const late = fakeIndex(h, 500), early = fakeIndex(h, 150);

describe('graph model', () => {
  it('shows only entries and links of the year in view', () => {
    const m = buildModel(late, 'kind');
    for (const n of m.nodes) expect(existsIn(n, 500)).toBe(true);
    const dead = [...late.entries.values()].filter((e) => !existsIn(e, 500));
    expect(dead.length).toBeGreaterThan(0);
    expect(m.nodes.length).toBe(late.entries.size - dead.length);
    for (const e of m.edges) expect(e.a).not.toBe(e.b);
    expect(new Set(m.edges.map((e) => `${Math.min(e.a, e.b)}:${Math.max(e.a, e.b)}`)).size).toBe(m.edges.length);
    expect(buildModel(early, 'kind').nodes.length).toBeLessThan(m.nodes.length);
  });

  it('makes a local graph one or two steps out', () => {
    const state = [...late.entries.values()].find((e) => e.kind === 'state' && existsIn(e, 500))!;
    const one = buildModel(late, 'kind', { focus: state.id, depth: 1 });
    const two = buildModel(late, 'kind', { focus: state.id, depth: 2 });
    expect(one.nodes.some((n) => n.id === state.id)).toBe(true);
    expect(one.nodes.length).toBeGreaterThan(1);
    expect(two.nodes.length).toBeGreaterThan(one.nodes.length);
    const at = one.nodes.findIndex((n) => n.id === state.id);
    // At depth one, every other node is a neighbour of the focus.
    expect(one.adj[at].length).toBe(one.nodes.length - 1);
  });

  it('groups by culture and state through relations, with a legend that adds up', () => {
    for (const by of ['kind', 'folder', 'tag', 'culture', 'state'] as const) {
      const m = buildModel(late, by);
      expect(m.groups.reduce((s, g) => s + g.count, 0)).toBe(m.nodes.length);
      for (const g of m.groups) expect(g.colour).toMatch(/^#[0-9a-f]{6}$/);
    }
    const byCulture = buildModel(late, 'culture');
    const town = byCulture.nodes.findIndex((n) => n.kind === 'settlement');
    expect(late.entries.get(byCulture.group[town])?.kind).toBe('culture');
  });

  it('finds entries by name, best match first', () => {
    const m = buildModel(late, 'kind');
    const t = m.nodes.find((n) => n.kind === 'settlement')!;
    expect(searchEntries(m.nodes, t.title)[0].id).toBe(t.id);
    expect(searchEntries(m.nodes, t.title.slice(0, 3).toLowerCase()).length).toBeGreaterThan(0);
    expect(searchEntries(m.nodes, '   ')).toEqual([]);
  });
});

describe('graph layout', () => {
  it('settles, keeps linked nodes closer than unlinked ones, and keeps positions when the year changes', () => {
    const m = buildModel(late, 'kind');
    const L = new ForceLayout();
    L.setGraph(m.nodes.map((n) => n.id), m.edges);
    for (let i = 0; i < 400 && !L.settled; i++) L.tick();
    expect(L.settled).toBe(true);
    for (let i = 0; i < L.ids.length; i++) expect(Number.isFinite(L.x[i]) && Number.isFinite(L.y[i])).toBe(true);
    const d = (a: number, b: number) => Math.hypot(L.x[a] - L.x[b], L.y[a] - L.y[b]);
    const linked = m.edges.slice(0, 200).reduce((s, e) => s + d(e.a, e.b), 0) / Math.min(200, m.edges.length);
    let random = 0;
    for (let i = 0; i < 200; i++) random += d((i * 7919) % L.ids.length, (i * 104729 + 13) % L.ids.length);
    expect(linked).toBeLessThan(random / 200);
    // Same graph again: nothing jumps.
    const before = new Map(L.ids.map((id, i) => [id, [L.x[i], L.y[i]]]));
    const m2 = buildModel(fakeIndex(h, 480), 'kind');
    L.setGraph(m2.nodes.map((n) => n.id), m2.edges, 0.12);
    let kept = 0;
    for (let i = 0; i < L.ids.length; i++) {
      const b = before.get(L.ids[i]);
      if (b) { kept++; expect(L.x[i]).toBe(b[0]); expect(L.y[i]).toBe(b[1]); }
    }
    expect(kept).toBeGreaterThan(L.ids.length / 2);
  });
});

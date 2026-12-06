import { describe, expect, it } from 'vitest';
import { cleanSim, newBody } from '@fantasim/core';
import { createHistory, eventText, runTo, viewAt, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import {
  CATEGORIES, EventIndex, ZOOM_FLOOR, buildRows, castAt, categoryOf, cellOf, densityBins, describe as describeEntity, entityFacts, entityTimeline,
  filterEvents, idsOf, lifespan, niceMax, partsOf, rowForYear, rulersOf, short, whatChanged, yearTicks,
} from '../src/narrative/model';

// The same small planet the simulator's own tests use: quick to build, and busy enough by year 600.
const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const h: History = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 600 })), terrain, 600);
const index = new EventIndex(h).sync();
const all = filterEvents(index, {});

describe('kinds of event', () => {
  it('gives every event the engine writes a category', () => {
    const known = new Set<string>(CATEGORIES.map((c) => c.id));
    for (const e of h.events) expect(known.has(categoryOf(e.kind))).toBe(true);
  });
});

describe('filters', () => {
  it('lets everything through with no filter, in order', () => {
    expect(all.length).toBe(h.events.length);
    expect(all.every((i, k) => i === k)).toBe(true);
  });
  it('filters by kind', () => {
    const wars = filterEvents(index, { cats: new Set(['wars']) });
    expect(wars.length).toBeGreaterThan(0);
    expect(wars.length).toBeLessThan(all.length);
    for (const i of wars) expect(categoryOf(h.events[i].kind)).toBe('wars');
    const two = filterEvents(index, { cats: new Set(['wars', 'rulers']) });
    expect(two.length).toBe(wars.length + filterEvents(index, { cats: new Set(['rulers']) }).length);
  });
  it('searches the sentences as they read, whatever the case, every word', () => {
    const got = filterEvents(index, { query: 'FOUNDED settlers' });
    expect(got.length).toBeGreaterThan(0);
    for (const i of got) {
      const t = eventText(h, h.events[i]).toLowerCase();
      expect(t.includes('founded') && t.includes('settlers')).toBe(true);
    }
    expect(filterEvents(index, { query: 'zzzz no such words' })).toEqual([]);
  });
  it('hides the future', () => {
    const got = filterEvents(index, { upTo: 200 });
    expect(got.length).toBe(viewAt(h, 200).eventCount);
    expect(Math.max(...got.map((i) => h.events[i].year))).toBeLessThanOrEqual(200);
  });
  it('focuses on one entity', () => {
    const st = h.states[0];
    const got = filterEvents(index, { focus: st.id });
    expect(got.length).toBeGreaterThan(0);
    for (const i of got) expect(idsOf(h.events[i])).toContain(st.id);
    expect(got.length).toBe(h.events.filter((e) => idsOf(e).includes(st.id)).length);
    expect(filterEvents(index, { focus: st.id, upTo: st.founded }).every((i) => h.events[i].year <= st.founded)).toBe(true);
  });
  it('keeps only the weightier events when zoomed out, and always the firsts', () => {
    const dec = filterEvents(index, { zoom: 'decades' }), cen = filterEvents(index, { zoom: 'centuries' });
    expect(cen.length).toBeLessThan(dec.length);
    expect(dec.length).toBeLessThan(all.length);
    for (const i of cen) expect(h.events[i].importance >= ZOOM_FLOOR.centuries || !!h.events[i].first).toBe(true);
    for (const e of h.events) if (e.first) expect(cen.map((i) => h.events[i].id)).toContain(e.id);
  });
  it('takes in events added after it was made', () => {
    const g = createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 600 }));
    const ix = new EventIndex(g);
    runTo(g, terrain, 100);
    const n = filterEvents(ix.sync(), {}).length;
    runTo(g, terrain, 300);
    expect(filterEvents(ix.sync(), {}).length).toBe(g.events.length);
    expect(g.events.length).toBeGreaterThan(n);
    expect(ix.of(g.settlements[0].id).length).toBe(g.events.filter((e) => idsOf(e).includes(g.settlements[0].id)).length);
  });
});

describe('grouping', () => {
  it('heads every year, under a heading for its century', () => {
    const rows = buildRows(h.events, all, 'years');
    expect(rows.filter((r) => r.t === 'event').length).toBe(all.length);
    expect(rows[0]).toMatchObject({ t: 'head', level: 'century', year: 0, label: 'Years 0 to 99' });
    expect(rows[1]).toMatchObject({ t: 'head', level: 'year', year: h.events[0].year });
    const years = new Set(h.events.map((e) => e.year));
    expect(rows.filter((r) => r.t === 'head' && r.level === 'year').length).toBe(years.size);
    const centuries = rows.filter((r) => r.t === 'head' && r.level === 'century');
    expect(centuries.length).toBe(new Set(h.events.map((e) => Math.floor(e.year / 100))).size);
    expect(centuries.reduce((a, r) => a + (r.t === 'head' ? r.count : 0), 0)).toBe(all.length);
    // In order of year throughout, so a year can be found by halving.
    for (let i = 1; i < rows.length; i++) expect(rows[i].year).toBeGreaterThanOrEqual(rows[i - 1].year);
  });
  it('heads decades or centuries when zoomed out', () => {
    const dec = buildRows(h.events, all, 'decades');
    expect(dec.some((r) => r.t === 'head' && r.level === 'year')).toBe(false);
    const d = dec.find((r) => r.t === 'head' && r.level === 'decade')!;
    expect(d.year % 10).toBe(0);
    for (let i = 1; i < dec.length; i++) expect(dec[i].year).toBeGreaterThanOrEqual(dec[i - 1].year);
    const cen = buildRows(h.events, all, 'centuries');
    expect(cen.every((r) => r.t === 'event' || r.level === 'century')).toBe(true);
  });
  it('heads years before year 0 by the century they fall in', () => {
    const fake = [{ year: -150 }, { year: -1 }, { year: 0 }] as never;
    const rows = buildRows(fake, [0, 1, 2], 'centuries');
    expect(rows.filter((r) => r.t === 'head').map((r) => r.year)).toEqual([-200, -100, 0]);
  });
  it('finds the row to read a year from', () => {
    const rows = buildRows(h.events, all, 'years');
    const y = h.events[Math.floor(h.events.length / 2)].year;
    const at = rowForYear(rows, y);
    expect(rows[at].year).toBeLessThanOrEqual(y);
    const head = rows.slice(at, at + 2).find((r) => r.t === 'head' && r.level === 'year')!;
    expect(head.year).toBe(y);
    // A year with no events reads from the latest year before it.
    const years = new Set(h.events.map((e) => e.year));
    let gap = 1;
    while (years.has(gap) || !years.has(gap - 1)) gap++;
    const g = rowForYear(rows, gap);
    expect(rows[g].t).toBe('head');
    expect(rows[g + 1].year === gap - 1 || rows[g].year === gap - 1).toBe(true);
    expect(rowForYear(rows, -50)).toBe(0);
    expect(rows[rowForYear(rows, 99999)].year).toBe(h.events[h.events.length - 1].year);
    expect(rowForYear([], 10)).toBe(0);
  });
  it('counts events along the spine', () => {
    const bins = densityBins(h.events, all, 0, 600, 60);
    expect(bins.length).toBe(60);
    expect(bins.reduce((a, b) => a + b, 0)).toBe(all.length);
    expect(densityBins(h.events, all, 0, 100, 10).reduce((a, b) => a + b, 0)).toBe(viewAt(h, 100).eventCount);
  });
});

describe('sentences', () => {
  it('reads like the engine, with names as links', () => {
    for (const e of h.events.slice(0, 300)) {
      const parts = partsOf(h, e.text, e.year);
      expect(parts.map((p) => p.text).join('')).toBe(eventText(h, e));
      for (const p of parts) if (p.id) expect(h.index[p.id]).toBeTruthy();
    }
  });
});

describe('entities', () => {
  const state = h.states.find((s) => s.ended !== null && h.rulers.filter((r) => r.state === s.id).length > 1) ?? h.states[0];
  it('tells a state from its founding to its end, in order', () => {
    const t = entityTimeline(h, state.id);
    expect(t[0]).toMatchObject({ year: state.founded, tone: 'begin' });
    for (let i = 1; i < t.length; i++) expect(t[i].year).toBeGreaterThanOrEqual(t[i - 1].year);
    if (state.ended !== null) expect(t[t.length - 1]).toMatchObject({ year: state.ended, tone: 'end' });
    const rulers = rulersOf(h, state.id);
    expect(t.filter((m) => m.tone === 'ruler').length).toBe(rulers.length);
    for (let i = 1; i < rulers.length; i++) expect(rulers[i].from).toBeGreaterThanOrEqual(rulers[i - 1].from);
    const wars = h.wars.filter((w) => w.attacker === state.id || w.defender === state.id);
    expect(t.filter((m) => m.tone === 'war').length).toBe(wars.length + wars.filter((w) => w.end !== null).length);
    // Every name in a line resolves.
    for (const m of t) for (const p of partsOf(h, m.text, m.year)) expect(p.text.includes('[[')).toBe(false);
  });
  it('tells a settlement: founded, whose it was, how it ended', () => {
    const s = h.settlements.find((x) => x.ended !== null && x.stateT.length > 2) ?? h.settlements.find((x) => x.ended !== null)!;
    const t = entityTimeline(h, s.id);
    expect(t[0].year).toBe(s.founded);
    expect(t[t.length - 1]).toMatchObject({ year: s.ended, tone: 'end' });
    expect(lifespan(h, s.id)).toEqual({ from: s.founded, to: s.ended });
  });
  it('has a timeline and facts for every kind of entity', () => {
    const view = viewAt(h, 400);
    for (const id of [h.settlements[0].id, h.states[0].id, h.cultures[0].id, h.faiths[0]?.id, h.rulers[0].id, h.wars[0]?.id, h.landmarks[0].id]) {
      if (!id) continue;
      expect(entityTimeline(h, id).length).toBeGreaterThan(0);
      expect(entityFacts(h, id, view).facts.length).toBeGreaterThan(0);
      expect(describeEntity(h, id, view)).not.toBe('');
    }
    expect(entityTimeline(h, 'nope')).toEqual([]);
    expect(entityFacts(h, 'nope', view).facts).toEqual([]);
  });
  it('gives the facts of the year asked for', () => {
    const view = viewAt(h, 400);
    const sv = view.states[0];
    const f = entityFacts(h, sv.id, view);
    expect(f.alive).toBe(true);
    expect(f.facts.find((x) => x.label === 'Rank')!.value).toBe(sv.tier);
    expect(f.facts.find((x) => x.label === 'Ruler')!.id).toBe(sv.ruler!.id);
    expect(f.facts.find((x) => x.label === 'Capital')!.id).toBe(sv.capital);
    const early = entityFacts(h, sv.id, viewAt(h, h.states.find((s) => s.id === sv.id)!.founded - 1));
    expect(early.alive).toBe(false);
    expect(early.status).toContain('Not yet founded');
    const town = view.settlements.find((s) => s.capital)!;
    expect(entityFacts(h, town.id, view).facts.find((x) => x.label === 'Rank')!.value).toContain('a capital');
    expect(cellOf(h, sv.id, 400)).toBe(view.settlements.find((s) => s.id === sv.capital)!.cell);
    expect(cellOf(h, sv.ruler!.id, 400)).toBe(cellOf(h, sv.id, 400));
  });
});

describe('the cast', () => {
  it('lists each living ruler once, with years on the throne', () => {
    const view = viewAt(h, 400);
    const cast = castAt(view);
    expect(cast.length).toBe(view.states.filter((s) => s.ruler).length);
    expect(cast.length).toBeGreaterThan(0);
    for (const c of cast) {
      const r = h.rulers[h.index[c.id].idx];
      expect(r.state).toBe(c.state);
      expect(c.years).toBe(400 - r.from);
      expect(r.from <= 400 && (r.to === null || r.to >= 400)).toBe(true);
    }
    for (let i = 1; i < cast.length; i++) expect(cast[i].pop).toBeLessThanOrEqual(cast[i - 1].pop);
    expect(castAt(viewAt(h, 0))).toEqual([]);
  });
});

describe('what changed', () => {
  const a = viewAt(h, 200), b = viewAt(h, 500);
  const c = whatChanged(h, a, b);
  it('counts people, settlements and states at both ends', () => {
    expect(c.from).toBe(200);
    expect(c.to).toBe(500);
    expect(c.pop).toEqual([a.totals.pop, b.totals.pop]);
    expect(c.settlements).toEqual([a.totals.settlements, b.totals.settlements]);
    expect(c.states).toEqual([a.totals.states, b.totals.states]);
  });
  it('balances births and falls against the counts', () => {
    expect(c.states[0] + c.statesBorn.length - c.statesFallen.length).toBe(c.states[1]);
    expect(c.settlements[0] + c.settlementsFounded.length - c.settlementsLost.length).toBe(c.settlements[1]);
    expect(c.statesBorn.length).toBeGreaterThan(0);
  });
  it('names the thrones that changed hands', () => {
    for (const r of c.rulers) {
      expect(a.states.find((s) => s.id === r.state)?.ruler?.id ?? null).toBe(r.was);
      expect(b.states.find((s) => s.id === r.state)?.ruler?.id ?? null).toBe(r.now);
      expect(r.was).not.toBe(r.now);
    }
    expect(c.accessions).toBe(h.rulers.filter((r) => r.from > 200 && r.from <= 500).length);
    expect(c.warsBegun.length).toBe(h.wars.filter((w) => w.start > 200 && w.start <= 500).length);
  });
  it('picks the events that mattered most, in order', () => {
    expect(c.highlights.length).toBe(6);
    for (const i of c.highlights) expect(h.events[i].year > 200 && h.events[i].year <= 500).toBe(true);
    for (let k = 1; k < c.highlights.length; k++) expect(c.highlights[k]).toBeGreaterThan(c.highlights[k - 1]);
    const least = Math.min(...c.highlights.map((i) => h.events[i].importance));
    const between = h.events.filter((e) => e.year > 200 && e.year <= 500);
    expect(between.filter((e) => e.importance > least).length).toBeLessThan(6);
  });
  it('takes the years in either order, and finds nothing between a year and itself', () => {
    expect(whatChanged(h, b, a)).toEqual(c);
    const same = whatChanged(h, a, a);
    expect(same.statesBorn.length + same.settlementsFounded.length + same.accessions + same.highlights.length).toBe(0);
  });
});

describe('numbers and axes', () => {
  it('shortens counts', () => {
    expect([0, 950, 1200, 34000, 1_250_000, 34_000_000, 2.5].map(short)).toEqual(['0', '950', '1.2k', '34k', '1.3M', '34M', '2.5']);
  });
  it('tops an axis with a round number', () => {
    expect([0, 1, 3, 7, 87, 246805].map(niceMax)).toEqual([1, 1, 5, 10, 100, 500000]);
  });
  it('ticks round years', () => {
    expect(yearTicks(0, 800, 4)).toEqual([0, 200, 400, 600, 800]);
    expect(yearTicks(-120, 130, 5)).toEqual([-100, -50, 0, 50, 100]);
  });
});

import { describe, expect, it } from 'vitest';
import { SIMULATOR_VERSION, cleanSim, newBody, type Authored, type SimSettings } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';
import {
  EVENT_KINDS, POP_STEP, cellAngle, cellLonLat, createHistory, entityOf, eventParts, eventText, eventsUpTo, hashEvents, hashHistory,
  hashView, makeSound, nameOf, personName, placeName, popAt, runTo, runToAsync, setRenames, viewAt, viewTransferables,
  type History, type Timeline,
} from '../src';

// A small planet keeps the tests quick: about 1,200 land cells.
const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const settings = (over: Partial<SimSettings> = {}): SimSettings => cleanSim({ seed: 11, peoples: 3, runTo: 400, ...over });
const run = (over: Partial<SimSettings> = {}, to?: number): History => {
  const s = settings(over);
  return runTo(createHistory(terrain, s), terrain, to ?? s.runTo);
};

const base = run();
const long = run({}, 600);

const TOKEN = /\[\[([^\]]+)\]\]/g;

describe('replay', () => {
  it('gives the same history for the same inputs, byte for byte', () => {
    const again = run({}, 600);
    expect(JSON.stringify(again.events)).toBe(JSON.stringify(long.events));
    expect(hashHistory(again)).toBe(hashHistory(long));
    for (const y of [0, 55, 300, 600]) expect(hashView(viewAt(again, y))).toBe(hashView(viewAt(long, y)));
  });

  it('gives the same history run to 600 at once, or to 300 and then on to 600', () => {
    const h = createHistory(terrain, settings());
    runTo(h, terrain, 300);
    expect(h.year).toBe(300);
    const at300 = hashView(viewAt(h, 300));
    runTo(h, terrain, 600);
    expect(JSON.stringify(h.events)).toBe(JSON.stringify(long.events));
    expect(hashHistory(h)).toBe(hashHistory(long));
    expect(hashView(viewAt(h, 600))).toBe(hashView(viewAt(long, 600)));
    // The world at 300 looks the same whether or not the run has gone on since.
    expect(hashView(viewAt(long, 300))).toBe(at300);
  });

  it('does not depend on the chunk size, and reports progress', async () => {
    const h = createHistory(terrain, settings());
    const seen: number[] = [];
    runTo(h, terrain, 600, { chunk: 7, onProgress: (p) => void seen.push(p.year) });
    expect(hashHistory(h)).toBe(hashHistory(long));
    expect(seen[0]).toBe(7);
    expect(seen[seen.length - 1]).toBe(600);
    expect(seen.length).toBeGreaterThan(80);

    const g = createHistory(terrain, settings());
    let calls = 0;
    await runToAsync(g, terrain, 600, { chunk: 150, onProgress: () => void calls++ });
    expect(calls).toBe(4);
    expect(hashHistory(g)).toBe(hashHistory(long));
  });

  it('can be stopped from the progress callback and carried on later', () => {
    const h = createHistory(terrain, settings());
    runTo(h, terrain, 600, { chunk: 50, onProgress: (p) => p.year < 200 });
    expect(h.year).toBe(200);
    runTo(h, terrain, 600);
    expect(hashHistory(h)).toBe(hashHistory(long));
  });

  it('gives a different history for a different seed', () => {
    const other = run({ seed: 12 });
    expect(hashEvents(other)).not.toBe(hashEvents(base));
    expect(other.settlements.map((s) => s.id).join()).not.toBe(base.settlements.map((s) => s.id).join());
  });

  it('records the simulator version and survives a structured clone', () => {
    expect(base.version).toBe(SIMULATOR_VERSION);
    const copy = structuredClone(base);
    expect(hashHistory(copy)).toBe(hashHistory(base));
    expect(hashView(viewAt(copy, 250))).toBe(hashView(viewAt(base, 250)));
    // A clone can run on, like the original.
    runTo(copy, terrain, 600);
    expect(hashHistory(copy)).toBe(hashHistory(long));
  });
});

describe('what a history holds', () => {
  it('makes history happen', () => {
    const v = viewAt(long, 600);
    expect(v.totals.settlements).toBeGreaterThan(40);
    expect(v.totals.states).toBeGreaterThan(2);
    expect(long.wars.length).toBeGreaterThan(3);
    expect(long.faiths.length).toBeGreaterThan(0);
    expect(long.rulers.length).toBeGreaterThan(long.states.length);
    expect(long.landmarks.some((l) => l.kind === 'sea')).toBe(true);
    expect(long.landmarks.some((l) => l.kind === 'peak')).toBe(true);
    expect(long.landmarks.some((l) => l.kind === 'holy-site')).toBe(true);
    expect(long.firsts.state).toBeDefined();
    expect(long.firsts.war).toBeDefined();
    // No one realm owns the world.
    const biggest = Math.max(...v.states.map((s) => s.settlements));
    expect(biggest).toBeLessThan(v.totals.settlements * 0.8);
  });

  it('has no orphaned ids', () => {
    const h = long;
    const known = (id: string | null) => id === null || h.index[id] !== undefined;
    for (const [id, ref] of Object.entries(h.index)) expect(entityOf(h, id)?.id, id).toBe(id), expect(ref.idx).toBeGreaterThanOrEqual(0);
    const all = [...h.settlements, ...h.states, ...h.cultures, ...h.faiths, ...h.rulers, ...h.wars, ...h.landmarks];
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    expect(Object.keys(h.index).length).toBe(all.length);
    for (const ev of h.events) {
      expect(EVENT_KINDS).toContain(ev.kind);
      for (const id of ev.ids) expect(known(id), `${ev.id} names ${id}`).toBe(true);
      for (const m of ev.text.matchAll(TOKEN)) expect(known(m[1]), `${ev.id} writes ${m[1]}`).toBe(true);
      expect(eventText(h, ev)).not.toContain('[[');
      expect(ev.importance).toBeGreaterThanOrEqual(0);
      expect(ev.importance).toBeLessThanOrEqual(100);
    }
    expect(new Set(h.events.map((e) => e.id)).size).toBe(h.events.length);
    for (let i = 1; i < h.events.length; i++) expect(h.events[i].year).toBeGreaterThanOrEqual(h.events[i - 1].year);
    const inRange = (t: Timeline, size: number) => {
      for (let i = 0; i < t.length; i += 2) {
        expect(t[i + 1]).toBeGreaterThanOrEqual(-1);
        expect(t[i + 1]).toBeLessThan(size);
        if (i) expect(t[i]).toBeGreaterThan(t[i - 2]);
      }
    };
    for (const s of h.settlements) {
      expect(known(s.parent) && known(s.refounds)).toBe(true);
      inRange(s.stateT, h.states.length);
      inRange(s.cultureT, h.cultures.length);
      inRange(s.faithT, h.faiths.length);
    }
    for (const s of h.states) {
      expect(known(s.parent) && known(s.heir)).toBe(true);
      inRange(s.capitalT, h.settlements.length);
      inRange(s.rulerT, h.rulers.length);
      if (s.ended === null) expect(s.members.length).toBeGreaterThan(0);
    }
    for (const c of h.cultures) expect(known(c.parent)).toBe(true);
    for (const f of h.faiths) expect(known(f.parent) && known(f.holySite)).toBe(true);
    for (const r of h.rulers) expect(h.index[r.state]?.kind).toBe('state');
    for (const w of h.wars) {
      expect(h.index[w.attacker]?.kind).toBe('state');
      expect(h.index[w.defender]?.kind).toBe('state');
      for (const id of w.taken) expect(h.index[id]?.kind).toBe('settlement');
    }
    for (const l of h.landmarks) {
      expect(known(l.about)).toBe(true);
      expect(nameOf(h, l.id)).not.toContain('[[');
    }
    for (const y of [0, 100, 333, 600]) {
      const v = viewAt(h, y);
      for (const s of v.settlements) expect(known(s.id) && known(s.culture) && known(s.faith) && known(s.state)).toBe(true);
      for (const s of v.states) {
        expect(known(s.id) && known(s.capital) && known(s.culture) && known(s.faith)).toBe(true);
        expect(s.ruler, `${s.id} has a ruler in ${y}`).not.toBeNull();
        expect(h.index[s.ruler!.id]?.kind).toBe('ruler');
        expect(s.capital, `${s.id} has a capital in ${y}`).not.toBeNull();
        expect(s.settlements).toBeGreaterThan(0);
        for (const id of s.atWar) expect(v.states.some((o) => o.id === id)).toBe(true);
      }
      for (const r of v.routes) expect(v.settlements.some((s) => s.id === r.a) && v.settlements.some((s) => s.id === r.b)).toBe(true);
    }
  });

  it('keeps populations sensible', () => {
    const h = long;
    for (const s of h.settlements) {
      for (const p of s.popT) {
        expect(Number.isFinite(p)).toBe(true);
        expect(p).toBeGreaterThanOrEqual(0);
        expect(p).toBeLessThan(400000);
      }
      expect(s.pop).toBeGreaterThanOrEqual(0);
      expect(popAt(h, s, s.founded - 1)).toBe(0);
      if (s.ended !== null) expect(popAt(h, s, s.ended)).toBe(0);
      // One sample at the founding, then one for every later multiple of POP_STEP it lived through.
      const last = s.ended ?? h.year;
      expect(s.popT.length).toBeGreaterThanOrEqual(Math.floor(last / POP_STEP) - Math.floor(s.founded / POP_STEP));
    }
    for (const p of h.stats.pop) expect(p).toBeGreaterThanOrEqual(0);
    expect(h.stats.pop.length).toBe(h.year - h.startYear + 1);
    for (const y of [0, 5, 123, 400, 600]) {
      const v = viewAt(h, y);
      let sum = 0;
      for (let c = 0; c < h.cells; c++) {
        const d = v.cells.density[c], l = v.cells.life[c];
        expect(d >= 0 && Number.isFinite(d)).toBe(true);
        expect(l >= 0 && l <= 1).toBe(true);
        sum += d;
        expect(v.cells.state[c]).toBeLessThanOrEqual(h.states.length);
        expect(v.cells.culture[c]).toBeLessThanOrEqual(h.cultures.length);
        expect(v.cells.faith[c]).toBeLessThanOrEqual(h.faiths.length);
        if (v.cells.settlement[c]) expect(h.fields.land[c]).toBe(1);
      }
      // Everyone lives somewhere: the density layer adds up to the people counted.
      const counted = v.settlements.reduce((a, s) => a + s.pop, 0);
      expect(Math.abs(sum - counted)).toBeLessThan(counted * 0.01 + v.settlements.length);
      expect(v.totals.pop).toBeGreaterThanOrEqual(0);
      for (const s of v.settlements) expect(v.cells.settlement[s.cell]).toBe(s.idx + 1);
    }
    // The yearly count and the view agree at the end of the run. Not to the last person: a town's five-yearly sample
    // is taken before the year's wars and disasters, the yearly count after them, so a war in year 600 (there is one
    // on this planet since generator terrain-2) leaves the view up to a couple of percent above the count.
    expect(Math.abs(viewAt(h, 600).totals.pop - h.stats.pop[600])).toBeLessThan(h.stats.pop[600] * 0.02 + 100);
  });

  it('shows each year as it was', () => {
    const h = long;
    const early = viewAt(h, 20), late = viewAt(h, 600);
    expect(early.settlements.length).toBeLessThan(late.settlements.length);
    expect(early.eventCount).toBe(eventsUpTo(h, 20));
    expect(h.events.slice(0, early.eventCount).every((e) => e.year <= 20)).toBe(true);
    expect(h.events[early.eventCount].year).toBeGreaterThan(20);
    for (const s of late.settlements) expect(h.settlements[s.idx].founded).toBeLessThanOrEqual(600);
    for (const s of early.settlements) expect(h.settlements[s.idx].founded).toBeLessThanOrEqual(20);
    for (const l of early.landmarks) expect(l.from).toBeLessThanOrEqual(20);
    // Years outside the run are brought into it.
    expect(viewAt(h, -50).year).toBe(0);
    expect(viewAt(h, 9999).year).toBe(600);
    const buffers = viewTransferables(late);
    expect(buffers.length).toBe(6);
    expect(new Set(buffers).size).toBe(6);
  });

  it('is quick to scrub', () => {
    const t0 = performance.now();
    for (let y = 0; y <= 600; y += 6) viewAt(long, y);
    expect((performance.now() - t0) / 101).toBeLessThan(50);
  });
});

describe('identity', () => {
  it('builds every id from where and when the thing began', () => {
    for (const s of long.settlements) expect(s.id).toBe(`s:${s.cell}:${s.founded}`);
    for (const st of long.states) {
      const capital = long.settlements[st.capitalT[1]];
      expect(st.id).toBe(`st:${capital.cell}:${st.founded}`);
    }
    for (const r of long.rulers) expect(r.id).toBe(`r:${r.state}:${r.from}`);
    for (const w of long.wars) expect(w.id).toBe(`w:${w.attacker}:${w.start}`);
    for (const c of long.cultures) expect(c.id).toBe(`c:${c.cell}:${c.founded}`);
    for (const f of long.faiths) expect(f.id).toBe(`f:${f.cell}:${f.founded}`);
  });

  it('keeps a state through renames and moves, and ends it when it is conquered', () => {
    const renamed = long.states.filter((s) => s.names.length > 1);
    expect(renamed.length).toBeGreaterThan(0);
    for (const s of renamed) expect(nameOf(long, s.id, s.names[1].year - 1)).not.toBe(nameOf(long, s.id, s.names[1].year));
    const conquered = long.states.filter((s) => s.endCause === 'conquered');
    expect(conquered.length).toBeGreaterThan(0);
    for (const s of conquered) {
      expect(s.heir).not.toBeNull();
      expect(long.index[s.heir!].kind).toBe('state');
      // The winner was there before and is the same state after.
      expect(long.states[long.index[s.heir!].idx].founded).toBeLessThanOrEqual(s.ended!);
    }
    for (const s of long.states.filter((x) => x.parent)) expect(long.index[s.parent!].kind).toBe('state');
  });

  it('survives an earlier edit: a pinned town in year 60 leaves far-off ids alone', () => {
    // A free site three or four cells from the first people's home.
    const home = base.settlements[0];
    const taken = new Set(base.settlements.map((s) => s.cell));
    let site = -1;
    for (let c = 0; c < terrain.mesh.n && site < 0; c++) {
      const d = cellAngle(terrain, c, home.cell) / terrain.mesh.spacing;
      if (base.fields.land[c] && base.fields.hab[c] > 0.2 && d > 2.5 && d < 4 && !taken.has(c)) site = c;
    }
    expect(site).toBeGreaterThanOrEqual(0);
    const [lon, lat] = cellLonLat(terrain, site);
    const pin: Authored = { id: 'pin-1', kind: 'settlement', year: 60, lon, lat, name: 'Pinhold' };
    const edited = run({ authored: [pin] });

    expect(edited.pins).toEqual([{ id: 'pin-1', kind: 'settlement', status: 'honoured', reason: '', entity: `s:${site}:60` }]);
    expect(hashEvents(edited)).not.toBe(hashEvents(base));
    // History before the edit is untouched.
    expect(hashEvents(edited, 59)).toBe(hashEvents(base, 59));

    const ids = new Set(edited.settlements.map((s) => s.id));
    const far = base.settlements.filter((s) => cellAngle(terrain, s.cell, site) > 1);
    const farSoon = far.filter((s) => s.founded <= 200);
    expect(far.length).toBeGreaterThan(20);
    expect(farSoon.length).toBeGreaterThan(8);
    // For a century and a half nothing far away notices; by the end of the run a little has leaked through.
    expect(farSoon.filter((s) => ids.has(s.id)).length).toBe(farSoon.length);
    expect(far.filter((s) => ids.has(s.id)).length).toBeGreaterThanOrEqual(far.length * 0.85);
    // The same towns sit at other positions in the lists now: ids do not come from the order of making.
    const moved = base.settlements.filter((s) => edited.index[s.id] && edited.index[s.id].idx !== s.idx);
    expect(moved.length).toBeGreaterThan(5);
    // And they kept their names along with their ids.
    for (const s of farSoon) expect(nameOf(edited, s.id)).toBe(nameOf(base, s.id));
    const stateIds = new Set(edited.states.map((s) => s.id));
    const earlyStates = base.states.filter((s) => s.founded <= 160);
    expect(earlyStates.filter((s) => stateIds.has(s.id)).length).toBeGreaterThanOrEqual(earlyStates.length - 1);
  });
});

describe('pins and locks', () => {
  const landCell = (() => {
    const taken = new Set(base.settlements.map((s) => s.cell));
    for (let c = 0; c < terrain.mesh.n; c++) if (base.fields.land[c] && base.fields.hab[c] > 0.3 && !taken.has(c)) return c;
    return -1;
  })();
  const seaCell = base.fields.land.findIndex((v, c) => v === 0 && terrain.elev[c] < -0.3);

  it('honours a pinned settlement from its year on, and never abandons it', () => {
    const [lon, lat] = cellLonLat(terrain, landCell);
    const h = run({ authored: [{ id: 'a', kind: 'settlement', year: 90, lon, lat, name: 'Highgate' }] });
    expect(h.pins[0]).toMatchObject({ id: 'a', status: 'honoured', entity: `s:${landCell}:90` });
    expect(viewAt(h, 89).settlements.some((s) => s.cell === landCell)).toBe(false);
    for (const y of [90, 91, 200, 400]) {
      const s = viewAt(h, y).settlements.find((v) => v.cell === landCell);
      expect(s?.name).toBe('Highgate');
      expect(s!.pop).toBeGreaterThan(0);
    }
    const ev = h.events.find((e) => e.authored === 'a')!;
    expect(ev.year).toBe(90);
    expect(eventText(h, ev)).toContain('Highgate');
  });

  it('reports a pin it cannot honour and carries on', () => {
    const [lon, lat] = cellLonLat(terrain, seaCell);
    const [lon2, lat2] = cellLonLat(terrain, landCell);
    const h = run({
      authored: [
        { id: 'wet', kind: 'settlement', year: 50, lon, lat, name: 'Atlantis' },
        { id: 'later', kind: 'settlement', year: 5000, lon: lon2, lat: lat2, name: 'Tomorrow' },
        { id: 'ghost', kind: 'protect', state: 'st:1:1', until: 300 },
      ],
    });
    expect(h.year).toBe(400);
    expect(h.pins.find((p) => p.id === 'wet')).toMatchObject({ status: 'broken', reason: 'The site is under the sea.', entity: null });
    expect(h.pins.find((p) => p.id === 'later')).toMatchObject({ status: 'pending' });
    expect(h.pins.find((p) => p.id === 'ghost')).toMatchObject({ status: 'broken' });
    // A pin on the sea changes nothing else.
    expect(hashEvents(h)).toBe(hashEvents(base));
  });

  it('reports a starting place in the sea and puts the people somewhere else', () => {
    const [lon, lat] = cellLonLat(terrain, seaCell);
    const h = run({ starts: [{ id: 'mer', name: 'Merrow', lon, lat, growth: 1, climate: 0.5, seafaring: 1 }] });
    expect(h.pins.find((p) => p.id === 'mer')).toMatchObject({ kind: 'people', status: 'broken' });
    expect(h.cultures.length).toBeGreaterThanOrEqual(3);
    expect(nameOf(h, h.cultures[0].id)).toBe('Merrow');
  });

  it('starts a people where it is told to', () => {
    const [lon, lat] = cellLonLat(terrain, landCell);
    const h = run({ peoples: 1, starts: [{ id: 'p', name: 'Firstfolk', lon, lat, growth: 1.5, climate: 0.5, seafaring: 0.2 }] }, 50);
    expect(h.pins).toEqual([]);
    expect(h.settlements[0].cell).toBe(landCell);
    expect(h.cultures[0].id).toBe(`c:${landCell}:0`);
    expect(eventText(h, h.events[0])).toContain('Firstfolk');
  });

  it('keeps a protected state from being conquered', () => {
    const victim = base.states.find((s) => s.endCause === 'conquered' && s.ended! - s.founded > 20);
    expect(victim).toBeDefined();
    const h = run({ authored: [{ id: 'shield', kind: 'protect', state: victim!.id, until: 400 }] });
    const st = entityOf(h, victim!.id) as History['states'][number];
    expect(st).not.toBeNull();
    expect(st.endCause).not.toBe('conquered');
    expect(h.pins[0]).toMatchObject({ id: 'shield', kind: 'protect', status: 'honoured', entity: victim!.id });
  });

  it('applies a rename everywhere, with or without a rerun', () => {
    const town = base.settlements[0], state = base.states[0];
    const locks: Authored[] = [
      { id: 'r1', kind: 'rename', target: town.id, name: 'Brightwater' },
      { id: 'r2', kind: 'rename', target: state.id, name: 'the Sunlit Realm' },
    ];
    const old = nameOf(base, town.id);
    const h = run({ authored: locks });
    // Names never steer the simulation: the same things happen.
    expect(hashEvents(h)).toBe(hashEvents(base));
    expect(nameOf(h, town.id)).toBe('Brightwater');
    expect(nameOf(h, town.id, 0)).toBe('Brightwater');
    expect(viewAt(h, 300).settlements.find((s) => s.id === town.id)?.name).toBe('Brightwater');
    const about = h.events.filter((e) => e.text.includes(`[[${town.id}]]`));
    expect(about.length).toBeGreaterThan(0);
    for (const e of about) {
      expect(eventText(h, e)).toContain('Brightwater');
      expect(eventText(h, e).split(/[^\p{L}]+/u)).not.toContain(old);
      expect(eventParts(h, e).some((p) => p.id === town.id && p.text === 'Brightwater')).toBe(true);
    }
    const stateEvents = h.events.filter((e) => e.text.includes(`[[${state.id}]]`));
    expect(stateEvents.length).toBeGreaterThan(0);
    for (const e of stateEvents) expect(eventText(h, e).toLowerCase()).toContain('the sunlit realm');

    const live = structuredClone(base);
    setRenames(live, locks);
    for (const e of about) expect(eventText(live, e)).toBe(eventText(h, e));
    expect(hashView(viewAt(live, 300))).toBe(hashView(viewAt(h, 300)));
  });

  it('writes an authored note into the chronicle', () => {
    const h = run({ authored: [{ id: 'n1', kind: 'note', year: 120, lon: 10, lat: 20, text: 'A comet was seen for forty nights.' }] });
    const ev = h.events.find((e) => e.kind === 'authored')!;
    expect(ev).toMatchObject({ year: 120, authored: 'n1', importance: 60 });
    expect(eventText(h, ev)).toBe('A comet was seen for forty nights.');
    expect(ev.cell).toBeGreaterThanOrEqual(0);
    expect(h.events.filter((e) => e.kind !== 'authored').length).toBe(base.events.length);
  });

  it('with no peoples nothing happens but what is pinned', () => {
    const [lon, lat] = cellLonLat(terrain, landCell);
    const empty = run({ peoples: 0 }, 100);
    expect(empty.settlements.length).toBe(0);
    expect(empty.events.length).toBe(0);
    expect(viewAt(empty, 100).totals.pop).toBe(0);
    const built = run({ peoples: 0, authored: [{ id: 'only', kind: 'settlement', year: 10, lon, lat, name: 'Solitude' }] }, 100);
    expect(built.settlements.length).toBeGreaterThanOrEqual(1);
    expect(nameOf(built, built.settlements[0].id)).toBe('Solitude');
    expect(built.cultures.length).toBe(1);
  });

  it('obeys the rule switches', () => {
    const quiet = run({ rules: { wars: false, faiths: false, disasters: false, trade: false, drift: false, breakaways: false } });
    expect(quiet.wars.length).toBe(0);
    expect(quiet.faiths.length).toBe(0);
    expect(quiet.routes.length).toBe(0);
    expect(quiet.events.some((e) => ['plague', 'famine', 'eruption', 'state-breakaway', 'state-collapsed', 'culture-split'].includes(e.kind))).toBe(false);
    expect(quiet.settlements.length).toBeGreaterThan(20);
  });
});

describe('names', () => {
  it('are the same for the same key and differ between cultures', () => {
    const a = makeSound('11|c:100:0'), b = makeSound('11|c:900:0');
    expect(makeSound('11|c:100:0')).toEqual(a);
    expect(placeName(a, 'x')).toBe(placeName(a, 'x'));
    expect(personName(a, 'x')).toBe(personName(a, 'x'));
    const namesA = Array.from({ length: 40 }, (_, i) => placeName(a, 'k' + i));
    const namesB = Array.from({ length: 40 }, (_, i) => placeName(b, 'k' + i));
    expect(new Set(namesA).size).toBeGreaterThan(20);
    expect(namesA.filter((n) => namesB.includes(n)).length).toBeLessThan(4);
    for (const n of [...namesA, ...namesB]) expect(n).toMatch(/^\p{Lu}\p{Ll}+$/u);
  });

  it('are stable across runs and unique among living settlements', () => {
    const again = run();
    for (const s of base.settlements) expect(nameOf(again, s.id)).toBe(nameOf(base, s.id));
    for (const r of base.rulers) expect(nameOf(again, r.id)).toBe(r.name);
    const v = viewAt(base, 400);
    expect(new Set(v.states.map((s) => s.name)).size).toBe(v.states.length);
  });

  it('give every culture, faith, state, ruler and landmark a name', () => {
    for (const id of Object.keys(long.index)) {
      const name = nameOf(long, id);
      expect(name.length, id).toBeGreaterThan(1);
      expect(name).not.toBe(id);
    }
  });
});

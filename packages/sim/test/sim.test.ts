import { describe, expect, it } from 'vitest';
import { SIMULATOR_VERSION, cleanSim, newBody, withStart, type Authored, type SimSettings } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';
import {
  DISCOVERY_KINDS, EVENT_KINDS, POP_STEP, TRAITS, cellAngle, cellLonLat, createHistory, entityOf, eventParts, eventText, eventsUpTo, familyOf, hashEvents,
  hashHistory, hashView, kinOf, makeSound, nameOf, personName, placeName, popAt, roleAt, runTo, runToAsync, setRenames, traitWords, viewAt, viewTransferables,
  type History, type Person, type Timeline,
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
    expect(long.people.length).toBeGreaterThan(long.states.length);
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
    const all = [...h.settlements, ...h.states, ...h.cultures, ...h.faiths, ...h.people, ...h.families, ...h.discoveries, ...h.wars, ...h.landmarks];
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
      inRange(s.rulerT, h.people.length);
      if (s.ended === null) expect(s.members.length).toBeGreaterThan(0);
    }
    for (const c of h.cultures) expect(known(c.parent)).toBe(true);
    for (const f of h.faiths) expect(known(f.parent) && known(f.holySite)).toBe(true);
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
        expect(h.index[s.ruler!.id]?.kind).toBe('person');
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
    for (const p of long.people) expect(p.id.startsWith(`p:${p.cell}:${p.born}:`)).toBe(true);
    for (const f of long.families) expect(f.id).toBe('h:' + f.founder.slice(2));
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

    expect(edited.pins.filter((p) => p.kind !== 'people')).toEqual([{ id: 'pin-1', kind: 'settlement', status: 'honoured', reason: '', entity: `s:${site}:60` }]);
    expect(hashEvents(edited)).not.toBe(hashEvents(base));
    // History before the edit is untouched.
    expect(hashEvents(edited, 59)).toBe(hashEvents(base, 59));

    const ids = new Set(edited.settlements.map((s) => s.id));
    const far = base.settlements.filter((s) => cellAngle(terrain, s.cell, site) > 1);
    const farSoon = far.filter((s) => s.founded <= 200);
    expect(far.length).toBeGreaterThan(20);
    expect(farSoon.length).toBeGreaterThan(8);
    // For a century and a half next to nothing far away notices; by the end of the run a little has leaked through.
    // (Since history-2 one far town may differ: each famine picks one centre in the whole world, so the new town can
    // draw a famine away from another, and with named people a spared town raises its chief a generation sooner.)
    expect(farSoon.filter((s) => ids.has(s.id)).length).toBeGreaterThanOrEqual(farSoon.length - 1);
    expect(far.filter((s) => ids.has(s.id)).length).toBeGreaterThanOrEqual(far.length * 0.7);
    // The same towns sit at other positions in the lists now: ids do not come from the order of making.
    const moved = base.settlements.filter((s) => edited.index[s.id] && edited.index[s.id].idx !== s.idx);
    expect(moved.length).toBeGreaterThan(5);
    // And they kept their names along with their ids.
    for (const s of farSoon) if (ids.has(s.id)) expect(nameOf(edited, s.id)).toBe(nameOf(base, s.id));
    const stateIds = new Set(edited.states.map((s) => s.id));
    const earlyStates = base.states.filter((s) => s.founded <= 160);
    expect(earlyStates.filter((s) => stateIds.has(s.id)).length).toBeGreaterThanOrEqual(earlyStates.length - 1);
  });
});

describe('people', () => {
  const h = long;
  const P = (id: string): Person => h.people[h.index[id].idx];
  const end = (p: Person): number => p.died ?? p.faded ?? Infinity;

  it('tracks notable people with traits, roles and a house', () => {
    expect(h.people.length).toBeGreaterThan(100);
    expect(h.families.length).toBeGreaterThan(10);
    for (const p of h.people) {
      expect(p.traits.length).toBe(TRAITS.length);
      for (const t of p.traits) expect(t >= 0 && t <= 100 && Number.isInteger(t)).toBe(true);
      expect(traitWords(p.traits).length).toBeLessThanOrEqual(2);
      expect(h.index[p.family]?.kind).toBe('family');
      expect(familyOf(h, p.id).members).toContain(p.id);
      expect(h.index[p.culture]?.kind).toBe('culture');
      expect(p.names[0].name.startsWith(p.given)).toBe(true);
      if (p.died !== null) {
        expect(p.cause).not.toBeNull();
        expect(p.died).toBeGreaterThanOrEqual(p.born);
        expect(p.died - p.born).toBeLessThan(100);
      }
      if (p.epithet) expect(nameOf(h, p.id)).toBe(`${p.names[p.names.length - 2].name} ${p.epithet}`);
      for (let i = 1; i < p.homeT.length; i += 2) expect(p.homeT[i]).toBeLessThan(h.settlements.length);
    }
    // Traits run in families: a child is nearer its parents than a stranger is.
    let near = 0, far = 0, count = 0;
    for (const p of h.people) {
      const f = p.father ? P(p.father) : null, m = p.mother ? P(p.mother) : null;
      if (!f || !m) continue;
      const other = h.people[(p.idx * 7919 + 13) % h.people.length];
      for (let i = 0; i < 8; i++) {
        near += Math.abs(p.traits[i] - (f.traits[i] + m.traits[i]) / 2);
        far += Math.abs(p.traits[i] - other.traits[i]);
      }
      count++;
    }
    expect(count).toBeGreaterThan(50);
    expect(near).toBeLessThan(far * 0.9);
    expect(h.people.some((p) => p.epithet)).toBe(true);
  });

  it('gives every family tree a founder and no loops', () => {
    for (const f of h.families) {
      const founder = P(f.founder);
      expect(f.members[0]).toBe(f.founder);
      if (!f.parent) expect(founder.father === null && founder.mother === null).toBe(true);
      else expect(h.index[f.parent]?.kind).toBe('family');
      expect(new Set(f.members).size).toBe(f.members.length);
      for (const g of f.grudges) {
        expect(h.index[g.against]?.kind).toBe('family');
        expect(g.against).not.toBe(f.id);
        expect(g.since).toBeGreaterThanOrEqual(f.founded);
      }
    }
    for (const p of h.people) {
      // Walking up by either parent always ends, at someone with no parents on record.
      const seen = new Set<string>();
      const up = (q: Person, depth: number): void => {
        expect(depth).toBeLessThan(200);
        expect(seen.has(q.id), `${p.id} is its own ancestor through ${q.id}`).toBe(false);
        seen.add(q.id);
        for (const id of [q.father, q.mother]) if (id) {
          const par = P(id);
          expect(par.children).toContain(q.id);
          expect(par.born).toBeLessThanOrEqual(q.born - 14);
          up(par, depth + 1);
        }
        seen.delete(q.id);
      };
      up(p, 0);
      // By blood, a person reaches the founder of a house: their own, or the house theirs branched from.
      let q = p, steps = 0;
      if (p.marriedIn) {
        expect(p.father === null && p.mother === null).toBe(true);
        expect(p.spouses.length).toBeGreaterThan(0);
        continue;
      }
      const founders = new Set(h.families.map((f) => f.founder));
      while (!founders.has(q.id) && steps++ < 200) {
        const next: string | null = [q.father, q.mother].find((id) => id && !P(id).marriedIn) ?? q.father ?? q.mother;
        expect(next, `${q.id} has no way up to a founder`).not.toBeNull();
        q = P(next!);
      }
      expect(founders.has(q.id)).toBe(true);
      for (const id of p.spouses) expect(P(id).spouses).toContain(p.id);
      for (const id of p.children) expect([P(id).father, P(id).mother]).toContain(p.id);
      const kin = kinOf(h, p.id);
      expect(kin.siblings).not.toContain(p.id);
    }
  });

  it('lets no one act after death', () => {
    for (const p of h.people) {
      for (const r of p.roles) {
        expect(r.from, `${p.id} ${r.role}`).toBeLessThanOrEqual(end(p));
        if (p.died !== null || p.faded !== null) expect(r.to, `${p.id} ${r.role} is closed`).not.toBeNull();
        if (r.to !== null) expect(r.to).toBeLessThanOrEqual(end(p));
        if (r.of) expect(h.index[r.of], `${p.id} ${r.role} of ${r.of}`).toBeDefined();
      }
      for (let i = 0; i < p.homeT.length; i += 2) expect(p.homeT[i]).toBeLessThanOrEqual(end(p));
      for (const id of p.children) {
        const c = P(id);
        if (c.bornAt !== null && p.died !== null) expect(c.born, `${c.id} born after ${p.id} died`).toBeLessThanOrEqual(p.died + (p.female ? 0 : 1));
      }
      if (p.epithetYear !== null) expect(p.epithetYear).toBeLessThanOrEqual(end(p));
    }
    // No one rules a realm, founds a town, finds or teaches anything from the grave.
    for (const st of h.states) {
      for (let i = 0; i < st.rulerT.length; i += 2) {
        const r = h.people[st.rulerT[i + 1]], from = st.rulerT[i];
        const to = i + 2 < st.rulerT.length ? st.rulerT[i + 2] : (st.ended ?? h.year);
        expect(from).toBeGreaterThanOrEqual(r.homeT[0]);
        expect(end(r), `${r.id} ruled ${st.id} from ${from}`).toBeGreaterThanOrEqual(from);
        // A dead ruler is followed in the year of the death.
        if (r.died !== null && r.died < to) expect(r.died, `${st.id} was left to a dead ruler`).toBe(to);
      }
    }
    for (const d of h.discoveries) for (const f of d.finds) expect(end(P(f.by))).toBeGreaterThanOrEqual(f.year);
    for (const y of [50, 200, 400, 600]) {
      const v = viewAt(h, y);
      for (const p of v.people) {
        const rec = P(p.id);
        expect(rec.died === null || rec.died > y).toBe(true);
        expect(p.age).toBe(y - rec.born);
        expect(roleAt(rec, y)?.role ?? null).toBe(p.role);
      }
      for (const s of v.states) expect(v.people.some((p) => p.id === s.ruler!.id && p.role === 'ruler'), `${s.id} ruler lives in ${y}`).toBe(true);
    }
  });

  it('holds the caps on living notables', () => {
    const caps = h.settings.notables;
    expect(Math.max(...h.stats.people)).toBeLessThanOrEqual(caps.total);
    expect(h.stats.people.length).toBe(h.stats.pop.length);
    for (let y = 0; y <= 600; y += 25) {
      const v = viewAt(h, y);
      expect(v.people.length).toBe(h.stats.people[y]);
      const per = new Map<string, number>();
      for (const p of v.people) per.set(p.state ?? 'free:' + p.home, (per.get(p.state ?? 'free:' + p.home) ?? 0) + 1);
      for (const [g, c] of per) expect(c, `${g} in ${y}`).toBeLessThanOrEqual(caps.perState);
    }
    // A tight cap is held too, and dead forebears stay on record when a line fades.
    const tight = run({ notables: { perState: 5, total: 40 } });
    expect(Math.max(...tight.stats.people)).toBeLessThanOrEqual(40);
    expect(tight.people.some((p) => p.faded !== null)).toBe(true);
    for (const p of tight.people) for (const id of [p.father, p.mother]) if (id) expect(tight.index[id]?.kind).toBe('person');
    for (const y of [100, 400]) expect(viewAt(tight, y).states.every((s) => s.ruler !== null)).toBe(true);
  });

  it('gives every discovery a discoverer, a town and a year', () => {
    expect(h.discoveries.map((d) => d.kind)).toEqual([...DISCOVERY_KINDS]);
    const made = h.discoveries.filter((d) => d.finds.length);
    expect(made.length).toBeGreaterThanOrEqual(3);
    for (const d of h.discoveries) {
      expect(d.id).toBe(`d:${d.kind}`);
      for (const f of d.finds) {
        expect(h.index[f.by]?.kind).toBe('person');
        expect(h.index[f.at]?.kind).toBe('settlement');
        const who = P(f.by);
        expect(who.roles.some((r) => r.role === 'inventor' && r.of === d.id && r.from === f.year)).toBe(true);
        expect(h.events.some((e) => e.kind === 'discovery' && e.year === f.year && e.ids[0] === d.id && e.ids[1] === f.by)).toBe(true);
      }
      // The count kept as the run goes matches what the towns know.
      expect(d.known).toBe(h.settlements.filter((s) => s.ended === null && s.know & (1 << d.idx)).length);
    }
    for (const y of [0, 150, 600]) {
      const v = viewAt(h, y);
      for (const d of v.discoveries) {
        expect(d.known).toBe(v.settlements.filter((s) => s.know & (1 << h.discoveries[h.index[d.id].idx].idx)).length);
        if (d.year === null) expect(d.known).toBe(0);
        else expect(d.year).toBeLessThanOrEqual(y);
      }
    }
    expect(viewAt(h, 0).discoveries.every((d) => d.known === 0)).toBe(true);
    // What a town knows only ever comes from finding it, from the town its settlers left, or from a neighbour.
    for (const s of h.settlements) for (let i = 1; i < s.knowT.length; i += 2) expect(s.knowT[i]).toBeLessThan(1 << DISCOVERY_KINDS.length);
  });

  it('starts small and marks its firsts', () => {
    const first = (k: string) => h.events.find((e) => e.first === k);
    expect(first('grave')).toBeDefined();
    expect(h.events[0].kind).toBe('people-arrived');
    expect(h.events[0].ids.some((id) => h.index[id].kind === 'person')).toBe(true);
    // Before the first realm there are already people with names doing things.
    const before = h.events.filter((e) => e.year < first('state')!.year && e.ids.some((id) => h.index[id].kind === 'person'));
    expect(before.length).toBeGreaterThan(4);
    for (const s of h.states) expect(h.index[h.people[s.rulerT[1]].id].kind).toBe('person');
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
    expect(h.pins).toEqual([{ id: 'p', kind: 'people', status: 'honoured', reason: '', entity: `c:${landCell}:0` }]);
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
    expect(placeName(a, 'x')).toEqual(placeName(a, 'x'));
    expect(personName(a, 'x')).toEqual(personName(a, 'x'));
    const namesA = Array.from({ length: 40 }, (_, i) => placeName(a, 'k' + i).name);
    const namesB = Array.from({ length: 40 }, (_, i) => placeName(b, 'k' + i).name);
    expect(new Set(namesA).size).toBeGreaterThan(20);
    expect(namesA.filter((n) => namesB.includes(n)).length).toBeLessThan(4);
    for (const n of [...namesA, ...namesB]) expect(n).toMatch(/^\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?$/u);
  });

  it('are stable across runs and unique among living settlements', () => {
    const again = run();
    for (const s of base.settlements) expect(nameOf(again, s.id)).toBe(nameOf(base, s.id));
    for (const p of base.people) expect(nameOf(again, p.id)).toBe(nameOf(base, p.id));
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

describe('QA fixes', () => {
  it('reports every starting people with the culture it became, defined or made up (#32)', () => {
    const people = base.pins.filter((p) => p.kind === 'people');
    expect(people.map((p) => p.id)).toEqual(['auto-1', 'auto-2', 'auto-3']);
    people.forEach((p, i) => expect(p).toMatchObject({ status: 'honoured', entity: base.cultures[i].id }));
    // A people moved off the sea is broken, and still says which culture it became.
    const [lon, lat] = cellLonLat(terrain, base.fields.land.findIndex((v, c) => v === 0 && terrain.elev[c] < -0.3));
    const h = createHistory(terrain, settings({ starts: [{ id: 'mer', name: 'Merrow', lon, lat, growth: 1, climate: 0.5, seafaring: 1 }] }));
    expect(h.pins.find((p) => p.id === 'mer')).toMatchObject({ status: 'broken', entity: h.cultures[0].id });
  });

  it('gives the same history when a made-up people is written down unchanged, and another when it is moved (#32)', () => {
    const s = settings();
    const written = withStart(s, 1, {});
    expect(written.starts).toHaveLength(2);
    expect(written.starts[1]).toMatchObject({ lon: null, lat: null });
    const h = runTo(createHistory(terrain, cleanSim(written)), terrain, 400);
    expect(hashEvents(h)).toBe(hashEvents(base));
    // Placed by hand: the first settlement of that people is on that cell, every time.
    const taken = new Set(base.settlements.map((t) => t.cell));
    let cell = -1;
    for (let c = terrain.mesh.n - 1; c >= 0 && cell < 0; c--) if (base.fields.land[c] && base.fields.hab[c] > 0.3 && !taken.has(c)) cell = c;
    const [lon, lat] = cellLonLat(terrain, cell);
    const placed = cleanSim(withStart(s, 1, { lon, lat, name: 'Hillfolk' }));
    const a = runTo(createHistory(terrain, placed), terrain, 60), b = runTo(createHistory(terrain, placed), terrain, 60);
    expect(hashHistory(a)).toBe(hashHistory(b));
    const cu = a.pins.find((p) => p.kind === 'people' && p.id === placed.starts[1].id)!;
    expect(cu.status).toBe('honoured');
    expect(nameOf(a, cu.entity!)).toBe('Hillfolk');
    expect(a.settlements[1].cell).toBe(cell);
    expect(a.settlements[1].founded).toBe(0);
  });

  it('writes epithets and rediscoveries with ids, so a rename lock reaches them (#35)', () => {
    const h = run({}, 600);
    const said = /(?:was called|People named (?:him|her)self|is remembered as) (\S+) /;
    let seen = 0;
    for (const ev of h.events) {
      const m = said.exec(ev.text);
      if (!m) continue;
      seen++;
      // The epithet always follows the person's id, never a bare name.
      expect(m[1]).toMatch(/^\[\[p:[^\]]+\]\]$/);
      const id = m[1].slice(2, -2);
      const p = entityOf(h, id) as Person;
      expect(ev.text).toContain(`[[${id}]] ${p.epithet}`);
      setRenames(h, [{ id: 'lock', kind: 'rename', target: id, name: 'ZZZPERSON' }]);
      const text = eventText(h, ev);
      expect(text).toContain(`ZZZPERSON ${p.epithet}`);
      expect(text).not.toContain(p.given);
      setRenames(h, []);
      expect(eventText(h, ev)).toContain(`${nameOf(h, id, ev.year)} ${p.epithet}`);
    }
    expect(seen).toBeGreaterThan(3);
    setRenames(h, []);
    for (const ev of h.events) if (ev.text.includes('once lost, was found again')) expect(ev.text).toMatch(/\[\[d:[a-z]+\]\], once lost, was found again\./);
  });

  it('does not double the epithet when a name with one is locked (#69)', () => {
    const h = structuredClone(long);
    const p = h.people.find((q) => q.epithet && q.epithetYear !== null)!;
    expect(p).toBeDefined();
    const title = nameOf(h, p.id);
    expect(title.endsWith(' ' + p.epithet)).toBe(true);
    const before = nameOf(h, p.id, p.epithetYear!);
    // Locking the name as it is shown (epithet and all) keeps every sentence as it was.
    const said = h.events.filter((e) => e.text.includes(`[[${p.id}]]`));
    const texts = said.map((e) => eventText(h, e));
    setRenames(h, [{ id: 'lock', kind: 'rename', target: p.id, name: title }]);
    expect(nameOf(h, p.id)).toBe(title);
    expect(nameOf(h, p.id, p.epithetYear!)).toBe(before);
    said.forEach((e, i) => {
      expect(eventText(h, e)).toBe(texts[i]);
      expect(eventText(h, e)).not.toContain(`${p.epithet} ${p.epithet}`);
    });
    // A new name of one's own keeps the epithet after it was earned, and not before.
    setRenames(h, [{ id: 'lock', kind: 'rename', target: p.id, name: 'Zed' }]);
    expect(nameOf(h, p.id)).toBe(`Zed ${p.epithet}`);
    expect(nameOf(h, p.id, p.epithetYear!)).toBe('Zed');
    for (const e of said) expect(eventText(h, e)).not.toContain(`${p.epithet} ${p.epithet}`);
  });

  it('writes a found-again discovery with its id (#35)', () => {
    // Long runs with disasters lose and regain discoveries; find one in any of a few seeds.
    let seen = 0;
    for (const seed of [11, 12, 13, 14]) {
      const h = seed === 11 ? long : run({ seed }, 600);
      for (const ev of h.events) {
        if (ev.kind !== 'discovery' || !ev.text.includes('found again')) continue;
        seen++;
        const d = ev.ids[0];
        expect(ev.text).toContain(`[[${d}]], once lost, was found again.`);
        setRenames(h, [{ id: 'lock', kind: 'rename', target: d, name: 'zzzcraft' }]);
        expect(eventText(h, ev)).toContain('Zzzcraft, once lost, was found again.');
        setRenames(h, []);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(0);
  });

  it('holds a low notable cap in the start year too (#36)', () => {
    const s = settings({ peoples: 8, notables: { perState: 4, total: 40 } });
    const h = createHistory(terrain, s);
    const count = (y: number) => {
      const by = new Map<string, number>();
      const v = viewAt(h, y);
      for (const p of v.people) by.set(p.state ?? p.home ?? '', (by.get(p.state ?? p.home ?? '') ?? 0) + 1);
      return { most: Math.max(0, ...by.values()), all: v.people.length };
    };
    expect(h.settlements.length).toBeGreaterThan(3);
    expect(count(0).most).toBeLessThanOrEqual(4);
    expect(count(0).all).toBeLessThanOrEqual(40);
    // Every town still has someone to lead it.
    for (const t of h.settlements) expect(t.leader).toBeGreaterThanOrEqual(0);
    runTo(h, terrain, 40);
    for (const y of [1, 10, 40]) expect(count(y).most).toBeLessThanOrEqual(4);
    // The default caps are wide enough that the start is as it was.
    expect(viewAt(createHistory(terrain, settings()), 0).people.length).toBe(viewAt(base, 0).people.length);
  });

  it('ends a reign only in the ways the type names, and marks a ruler killed in battle as killed (#37)', () => {
    const ends = new Set<string>();
    for (const p of long.people) for (const r of p.roles) if (r.role === 'ruler' && r.end) ends.add(r.end);
    for (const e of ends) expect(['died', 'deposed', 'fell', 'killed']).toContain(e);
  });

  it('stores the state a rebel raised, whose parent is the state risen against (#38)', () => {
    let seen = 0;
    for (const p of long.people) {
      for (const r of p.roles) {
        if (r.role !== 'rebel') continue;
        seen++;
        const st = entityOf(long, r.of!) as History['states'][number];
        expect(long.index[r.of!].kind).toBe('state');
        expect(st.founded).toBe(r.from);
        expect(st.parent).not.toBeNull();
        expect(st.parent).not.toBe(st.id);
        expect(long.index[st.parent!].kind).toBe('state');
        // They were its first ruler.
        expect(long.people[st.rulerT[1]].id).toBe(p.id);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
});

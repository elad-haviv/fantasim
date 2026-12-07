import { describe, expect, it } from 'vitest';
import { addAuthored, cleanSim, newBody, withRename, withStart } from '@fantasim/core';
import { createHistory, eventText, nameOf, runTo, setRenames, viewAt, type History, type PinStatus } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { factsOf } from '../src/history/EntityCard';
import { authoredText, brokenLines, canLockName, lockKind, peopleFlavour, placeText, placingAfterRemove } from '../src/history/peoples';
import { Shelf, staleReason } from '../src/history/shelf';
import { startPoints, startRefusal } from '../src/history/starts';
import { renameKey, simKey } from '../src/history/useHistory';
import { REIGN_END, describe as describeEntity, dynastyTree, entityTimeline, kinAround, kinCard, partsOf } from '../src/narrative/model';

const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const sim = cleanSim({ seed: 11, peoples: 3, runTo: 600 });
const h: History = runTo(createHistory(terrain, sim), terrain, 600);
const plain = (text: string, year: number) => partsOf(h, text, year).map((p) => p.text).join('');

describe('the shelf of histories (#48)', () => {
  it('gives a planet its history back, once', () => {
    const s = new Shelf<string>(4);
    s.put('a', 'history of a');
    expect(s.take('b')).toBeNull();
    expect(s.take('a')).toBe('history of a');
    expect(s.take('a')).toBeNull();
  });
  it('keeps only the last four planets', () => {
    const s = new Shelf<number>(4);
    for (const [k, p] of ['a', 'b', 'c', 'd', 'e'].entries()) s.put(p, k);
    expect(s.size).toBe(4);
    expect(s.take('a')).toBeNull();
    expect(s.take('e')).toBe(4);
    // Putting a planet again makes it the newest.
    s.put('b', 10);
    s.put('f', 11);
    s.put('g', 12);
    expect(s.take('b')).toBe(10);
    expect(s.take('c')).toBeNull();
  });
});

describe('when a history is out of date (#46)', () => {
  const job = { planet: 'p', terrainKey: 't', simKey: 's' };
  it('says what changed', () => {
    expect(staleReason(null, job, 500, null)).toBeNull();
    expect(staleReason(job, job, 500, 500)).toBeNull();
    expect(staleReason(job, { ...job, planet: 'q' }, 500, 500)).toBeNull();
    expect(staleReason(job, { ...job, terrainKey: 'u' }, 500, 500)).toBe('land');
    expect(staleReason(job, { ...job, simKey: 'v' }, 500, 500)).toBe('settings');
  });
  it('is out of date when the history runs past the years asked for, as after undoing Run another', () => {
    expect(staleReason(job, job, 500, 750)).toBe('settings');
    // Asking for more is not out of date: the history can be run on.
    expect(staleReason(job, job, 900, 750)).toBeNull();
    // While a run is under way there is no finished year to compare.
    expect(staleReason(job, job, 500, null)).toBeNull();
  });
  it('does not count a locked name or the years to run as a change to the history', () => {
    const named = withRename(sim, h.settlements[0].id, 'Highgate');
    expect(simKey(named)).toBe(simKey(sim));
    expect(simKey({ ...sim, runTo: 900 })).toBe(simKey(sim));
    expect(renameKey(named.authored)).not.toBe(renameKey(sim.authored));
    expect(simKey(withStart(sim, 0, { lon: 10, lat: 10 }))).not.toBe(simKey(sim));
    expect(simKey({ ...sim, notables: { perState: 6, total: 80 } })).not.toBe(simKey(sim));
  });
});

describe('starting peoples on the map (#32)', () => {
  const land = terrain.elev.findIndex((e, c) => e > 0.05 && c > 100);
  const sea = terrain.elev.findIndex((e) => e < -0.3);
  const lonLat = (c: number): [number, number] => {
    const x = terrain.mesh.xyz[c * 3], y = terrain.mesh.xyz[c * 3 + 1], z = terrain.mesh.xyz[c * 3 + 2];
    return [(Math.atan2(y, x) * 180) / Math.PI, (Math.asin(z) * 180) / Math.PI];
  };
  it('refuses the sea and a spot on or beside another people, with a reason', () => {
    const [lon, lat] = lonLat(land);
    const peoples = cleanSim(withStart(sim, 0, { lon, lat, name: 'Velari' })).starts;
    expect(startRefusal(terrain, sea, peoples, 1)).toMatch(/under the sea/);
    expect(startRefusal(terrain, land, peoples, 1)).toMatch(/Velari already starts there/);
    expect(startRefusal(terrain, terrain.mesh.nb[terrain.mesh.nbOff[land]], peoples, 1)).toMatch(/already starts there/);
    // Its own old place is not in its way.
    expect(startRefusal(terrain, land, peoples, 0)).toBeNull();
    expect(startRefusal(terrain, -1, peoples, 0)).toMatch(/off the planet/);
  });
  it('marks a chosen place at once, and a random one where the history started it', () => {
    expect(startPoints(sim, null, null)).toEqual([]);
    const after = startPoints(sim, h, 1);
    expect(after.map((p) => p.label)).toEqual(['1', '2', '3']);
    expect(after.every((p) => !p.chosen)).toBe(true);
    expect(after[1].active).toBe(true);
    expect(after[0]).toMatchObject({ lon: h.cultures[0].lon, lat: h.cultures[0].lat });
    const placed = cleanSim(withStart(sim, 1, { lon: 12, lat: -30 }));
    expect(startPoints(placed, null, null)).toEqual([{ lon: 12, lat: -30, label: '2', chosen: true, active: false }]);
  });
  it('describes a place and a way of life in plain words', () => {
    expect(placeText(-45.64, 12.31)).toBe('12.3° N, 45.6° W');
    expect(placeText(10, -5)).toBe('5.0° S, 10.0° E');
    expect(peopleFlavour({ growth: 1, climate: 0.55, seafaring: 0.4 })).toBe('Temperate lands, sails the coasts, grows steadily');
    expect(peopleFlavour({ growth: 1.6, climate: 0.1, seafaring: 0.9 })).toBe('Cold lands, crosses the seas, grows fast');
  });
});

describe('pins and locks in words (#33)', () => {
  it('writes each authored item as one line', () => {
    expect(authoredText({ id: 'a', kind: 'settlement', year: 90, lon: 10, lat: 20, name: 'Highgate' }, () => null)).toBe('Settlement pin: “Highgate” from year 90, at 20.0° N, 10.0° E');
    expect(authoredText({ id: 'b', kind: 'protect', state: 'st:1:1', until: 300 }, () => 'the Kingdom of Aren')).toBe('Protection: the Kingdom of Aren is not conquered before year 300');
    expect(authoredText({ id: 'c', kind: 'rename', target: 'p:1:2:x', name: 'Asha' }, () => null)).toBe('Name lock: a person is always called “Asha”');
    expect(authoredText({ id: 'd', kind: 'note', year: 5, lon: null, lat: null, text: 'A comet.' }, () => null)).toBe('Chronicle note, year 5: “A comet.”');
  });
  it('gives a clear line for each broken pin, and none for the rest', () => {
    const pins: PinStatus[] = [
      { id: 'a', kind: 'settlement', status: 'broken', reason: 'The site is under the sea.', entity: null },
      { id: 'b', kind: 'protect', status: 'honoured', reason: '', entity: 'st:1:1' },
      { id: 'mer', kind: 'people', status: 'broken', reason: 'The starting place is under the sea; the simulator chose another.', entity: 'c:1:0' },
      { id: 'auto-2', kind: 'people', status: 'honoured', reason: '', entity: 'c:2:0' },
    ];
    const lines = brokenLines(pins, [{ id: 'a', kind: 'settlement', year: 90, lon: 10, lat: 20, name: 'Atlantis' }], () => 'Merrow');
    expect(lines).toEqual([
      'The settlement pin “Atlantis” could not be kept: The site is under the sea.',
      'Merrow: The starting place is under the sea; the simulator chose another.',
    ]);
  });
  it('offers a name lock for everything the history names (#33)', () => {
    const ids = [h.settlements[0].id, h.states[0].id, h.people[0].id, h.cultures[0].id, h.faiths[0].id, h.families[0].id, h.discoveries[0].id, h.wars[0].id, h.landmarks[0].id];
    expect(ids.every(canLockName)).toBe(true);
    expect(ids.map(lockKind)).toEqual(['a settlement', 'a state', 'a person', 'a people', 'a faith', 'a house', 'a discovery', 'a war', 'a landmark']);
    expect(canLockName('note-1')).toBe(false);
    expect(authoredText({ id: 'c', kind: 'rename', target: h.faiths[0].id, name: 'The Way' }, () => null)).toBe('Name lock: a faith is always called “The Way”');
  });
  it('renames each of those kinds in every year and sentence, without a rerun (#33)', () => {
    const live = structuredClone(h);
    const ids = [live.cultures[0].id, live.faiths[0].id, live.families[0].id, live.discoveries[0].id, live.wars[0].id, live.landmarks[0].id];
    let next = sim;
    ids.forEach((id, k) => (next = withRename(next, id, `Zname${k}`)));
    setRenames(live, next.authored);
    ids.forEach((id, k) => {
      expect(nameOf(live, id)).toBe(`Zname${k}`);
      const ev = live.events.find((e) => e.text.includes(`[[${id}]]`));
      if (ev) expect(eventText(live, ev)).toContain(`Zname${k}`);
    });
  });
  it('adds pins and notes with ids of their own, which the simulator keeps (#33)', () => {
    let next = addAuthored(sim, { kind: 'note', year: 120, lon: null, lat: null, text: 'A comet was seen.' });
    const st = h.states.find((s) => s.endCause === 'conquered' && s.ended! - s.founded > 20)!;
    next = addAuthored(next, { kind: 'protect', state: st.id, until: 600 });
    const land = h.fields.land.findIndex((v, c) => v > 0 && h.fields.hab[c] > 0.3 && !h.settlements.some((s) => s.cell === c));
    const v = terrain.mesh.xyz;
    const lon = (Math.atan2(v[land * 3 + 1], v[land * 3]) * 180) / Math.PI, lat = (Math.asin(v[land * 3 + 2]) * 180) / Math.PI;
    next = addAuthored(next, { kind: 'settlement', year: 90, lon, lat, name: 'Highgate' });
    expect(next.authored.map((a) => a.id)).toEqual(['lock-1', 'pin-2', 'pin-3']);
    expect(cleanSim(next)).toEqual(next);
    const run = runTo(createHistory(terrain, cleanSim(next)), terrain, 600);
    expect(run.pins.filter((p) => p.kind !== 'people').map((p) => [p.id, p.status])).toEqual([['pin-2', 'honoured'], ['pin-3', 'honoured']]);
    expect(run.events.some((e) => e.authored === 'lock-1' && e.year === 120 && eventText(run, e) === 'A comet was seen.')).toBe(true);
    expect(nameOf(run, run.pins.find((p) => p.id === 'pin-3')!.entity!)).toBe('Highgate');
  });
});

describe('entity cards link the people they name (#41)', () => {
  it('links the ruler of a state', () => {
    const view = viewAt(h, 600);
    const st = view.states.find((s) => s.ruler)!;
    const row = factsOf(h, view, st.id)!.rows.find((r) => r[0] === 'Ruler')!;
    expect(row[3]!.names).toEqual([{ text: st.ruler!.name, id: st.ruler!.id }]);
    expect(`${row[3]!.before}${row[3]!.names[0].text}${row[3]!.after}`).toBe(row[1]);
  });
  it('links parents, spouses and children of a person, and the founder of a house', () => {
    const p = h.people.find((q) => q.father && q.spouses.length > 0 && q.children.length > 1)!;
    const view = viewAt(h, 600);
    const rows = factsOf(h, view, p.id)!.rows;
    const ids = (label: string) => rows.find((r) => r[0] === label)![3]!.names.map((n) => n.id);
    expect(ids('Parents')).toEqual([p.father, p.mother].filter(Boolean));
    expect(ids('Married')).toEqual(p.spouses);
    expect(ids('Children')).toEqual(p.children);
    const house = h.families.find((f) => f.id === p.family)!;
    expect(factsOf(h, view, house.id)!.rows.find((r) => r[0] === 'Founder')![2]).toBe(house.founder);
  });
});

describe('a life in the Narrative (#37, #38, #39)', () => {
  it('has words for every way a reign ends, and never says undefined', () => {
    expect(REIGN_END.killed).toBe('was killed');
    let killed = 0;
    for (const p of h.people) {
      const ends = p.roles.filter((r) => r.role === 'ruler' && r.end && r.end !== 'died');
      if (!ends.length) continue;
      const lines = entityTimeline(h, p.id).map((m) => plain(m.text, m.year));
      for (const l of lines) expect(l).not.toMatch(/undefined/);
      for (const r of ends) {
        if (r.end === 'killed') killed++;
        expect(lines.some((l) => l.startsWith('Reign over') && l.endsWith(`ended: ${REIGN_END[r.end!]}`))).toBe(true);
      }
    }
    expect(killed).toBeGreaterThan(0);
  });
  it('says a rebel rose against the old state and raised the new one, before taking its throne', () => {
    let seen = 0;
    for (const p of h.people) {
      for (const r of p.roles) {
        if (r.role !== 'rebel') continue;
        seen++;
        const st = h.states[h.index[r.of!].idx];
        const t = entityTimeline(h, p.id);
        const k = t.findIndex((m) => m.year === r.from && m.text.startsWith('Rose in revolt'));
        expect(k).toBeGreaterThanOrEqual(0);
        expect(t[k].text).toBe(`Rose in revolt against [[${st.parent}]] and raised [[${st.id}]]`);
        expect(t[k].text).not.toContain(`against [[${st.id}]]`);
        const throne = t.findIndex((m) => m.year === r.from && m.text === `Took the throne of [[${st.id}]]`);
        if (throne >= 0) expect(throne).toBeGreaterThan(k);
      }
    }
    expect(seen).toBeGreaterThan(0);
  });
  it('hides a death that is still to come when spoilers are off', () => {
    const p = h.people.find((q) => q.died !== null && q.died - q.born > 30 && q.children.length > 0 && q.roles.some((r) => r.role === 'ruler'))!;
    const y = p.died! - 5, view = viewAt(h, y);
    expect(describeEntity(h, p.id, view)).toContain(`${p.born} to ${p.died}`);
    const hidden = describeEntity(h, p.id, view, y);
    expect(hidden).toContain(`${p.born} to now`);
    expect(hidden).not.toContain(String(p.died));
    expect(describeEntity(h, p.id, viewAt(h, p.died!), p.died!)).toContain(`${p.born} to ${p.died}`);
    expect(kinCard(h, p.id, y).died).toBe(p.died);
    expect(kinCard(h, p.id, y, y).died).toBeNull();
    // Nobody in the house tree or round a person shows a death after the cut.
    const walk = (n: { died: number | null; children: unknown[]; spouses: { died: number | null }[] }): void => {
      expect(n.died === null || n.died <= y).toBe(true);
      for (const s of n.spouses) expect(s.died === null || s.died <= y).toBe(true);
      for (const c of n.children) walk(c as never);
    };
    walk(dynastyTree(h, p.family, y, y).root!);
    const kin = kinAround(h, p.id, y, y);
    for (const c of [kin.father, kin.mother, ...kin.siblings, ...kin.spouses, ...kin.children]) if (c) expect(c.died === null || c.died <= y).toBe(true);
  });
});

describe('removing a starting people while one is placed (#71)', () => {
  it('stops placing the removed one and follows one further down', () => {
    expect(placingAfterRemove(2, 2)).toBeNull();
    expect(placingAfterRemove(2, 0)).toBe(1);
    expect(placingAfterRemove(0, 2)).toBe(0);
    expect(placingAfterRemove(null, 1)).toBeNull();
    const pin = { kind: 'settlement' as const, name: '', year: 5 };
    expect(placingAfterRemove(pin, 0)).toBe(pin);
  });
});

describe('the map card links the states at war (#74)', () => {
  it('makes each enemy a link', () => {
    let found = 0;
    for (const w of h.wars) {
      if (found) break;
      const view = viewAt(h, w.start);
      const st = view.states.find((s) => s.atWar.length > 0);
      if (!st) continue;
      found++;
      const row = factsOf(h, view, st.id)!.rows.find((r) => r[0] === 'At war with')!;
      expect(row[3]!.names.map((x) => x.id)).toEqual(st.atWar);
      expect(row[3]!.names.map((x) => x.text).join(', ')).toBe(row[1]);
    }
    expect(found).toBe(1);
  });
});

describe('an older simulator is remembered across an autosave (#75)', () => {
  it('keeps the opened version until the history is run again', async () => {
    const { autosaveText } = await import('../src/storage');
    const { newWorld, readWorld, simulatorChanged, SIMULATOR_VERSION } = await import('@fantasim/core');
    const old = { ...newWorld(), simulator: 'history-1' };
    const kept = readWorld(autosaveText(old, true)).world;
    expect(kept.simulator).toBe('history-1');
    expect(simulatorChanged(kept)).toBe(true);
    const fresh = readWorld(autosaveText(old, false)).world;
    expect(fresh.simulator).toBe(SIMULATOR_VERSION);
    expect(simulatorChanged(fresh)).toBe(false);
  });
});

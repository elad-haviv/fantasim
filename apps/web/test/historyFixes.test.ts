import { describe, expect, it } from 'vitest';
import { cleanSim, newBody, withRename, withStart } from '@fantasim/core';
import { createHistory, runTo, viewAt, type History, type PinStatus } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { factsOf } from '../src/history/EntityCard';
import { authoredText, brokenLines, canLockName, peopleFlavour, placeText } from '../src/history/peoples';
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
  it('offers a name lock for settlements, states and people only', () => {
    expect([h.settlements[0].id, h.states[0].id, h.people[0].id].every(canLockName)).toBe(true);
    expect([h.cultures[0].id, h.families[0].id, h.discoveries[0].id].some(canLockName)).toBe(false);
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

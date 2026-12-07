/** The Lore workspace's fixes from the milestone 3 tester round (issues 82 to 106). */
import { describe, expect, it } from 'vitest';
import { blankRecord, cleanSim, currentBody, loreKey as loreKeyOf, loreOf, newBody, newWorld, simOf, withBody, withLore, withRecord, withRename, withSim } from '@fantasim/core';
import { createHistory, nameOf, runTo, viewAt, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { buildLoreIndex, withLockedTitles } from '../src/lore';
import { parseQuery, relationGroups, search, withEdit, withRenamedLinks } from '../src/lore/model';
import { renameLinks } from '../src/lore/wikilinks';
import { factsOf } from '../src/history/EntityCard';
import { countOf } from '../src/ai/AiPanel';

const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const h: History = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 500 })), terrain, 500);
const world = newWorld();
void currentBody;

describe('chronicle links (#87)', () => {
  it('links exactly the names the event recorded, never a name inside another word', () => {
    const ix = buildLoreIndex(world, h, 500);
    let lines = 0;
    for (const s of h.states.slice(0, 6)) {
      for (const l of ix.chronicle(s.id)) {
        lines++;
        expect(l.parts, l.text).toBeTruthy();
        // The pieces put together are the line, and each linked piece is the whole name of its id in that year.
        expect(l.parts!.map((p) => p.text).join('').toLowerCase()).toBe(l.text.toLowerCase());
        for (const p of l.parts!) if (p.id) expect(p.text.toLowerCase()).toBe(nameOf(h, p.id, l.year).toLowerCase());
      }
    }
    expect(lines).toBeGreaterThan(10);
  });
});

describe('no future spoilers (#88)', () => {
  it('search does not find a thing by a name it only takes later', () => {
    const p = h.people.find((x) => x.epithet && x.epithetYear !== null && x.epithetYear > x.born + 5)!;
    expect(p).toBeTruthy();
    const before = buildLoreIndex(world, h, p.epithetYear! - 1);
    const after = buildLoreIndex(world, h, p.epithetYear!);
    const word = p.epithet!;
    const found = (ix: typeof before) => search(ix, parseQuery(`"${word}"`), false).some((e) => e.id === p.id);
    expect(found(after)).toBe(true);
    expect(found(before)).toBe(false);
    expect(before.entries.get(p.id)!.aliases.some((a) => a.toLowerCase().includes(word.toLowerCase()))).toBe(false);
  });
  it('a link written to a later name still reaches its entry', () => {
    const p = h.people.find((x) => x.epithet && x.epithetYear !== null && x.epithetYear > x.born + 5)!;
    const later = buildLoreIndex(world, h, p.epithetYear!).entries.get(p.id)!.title;
    expect(buildLoreIndex(world, h, p.born).byTitle(later)?.id).toBe(p.id);
  });
  it('the map card shows no death year, war end or house size from after the year in view', () => {
    const p = h.people.find((x) => x.died !== null && x.died - x.born > 20)!;
    const y = p.born + 10;
    const rows = factsOf(h, viewAt(h, y), p.id)!.rows;
    const lived = rows.find((r) => r[0] === 'Lived')!;
    expect(lived[1]).toBe(`Born in year ${p.born}`);
    const w = h.wars.find((x) => x.end !== null && x.end > x.start + 1)!;
    const fought = factsOf(h, viewAt(h, w.start), w.id)!.rows.find((r) => r[0] === 'Fought')!;
    expect(fought[1]).toBe(`From year ${w.start}`);
    const f = h.families.find((x) => x.members.some((m) => h.people[h.index[m].idx].born > x.founded + 30))!;
    const living = factsOf(h, viewAt(h, f.founded), f.id)!.rows.find((r) => r[0] === 'Living')!;
    expect(String(living[1])).not.toContain(`of ${f.members.length} on record`);
  });
});

describe('the AI names count (#98)', () => {
  it('keeps a typed number, and reads an empty box as the default', () => {
    expect(countOf('12')).toBe(12);
    expect(countOf('')).toBe(8);
    expect(countOf('1')).toBe(1);
    expect(countOf('112')).toBe(20);
    expect(countOf('0')).toBe(1);
  });
});

describe('states and peoples in Lore (#82)', () => {
  it('a state has the people and faith of its capital, as fields and as relations', () => {
    const ix = buildLoreIndex(world, h, 500);
    const st = [...ix.entries.values()].find((e) => e.kind === 'state' && e.exists && !e.to && e.fieldLinks?.Capital && e.fieldLinks?.Faith)!;
    expect(st).toBeTruthy();
    expect(st.fieldLinks!.People).toMatch(/^c:/);
    expect(st.fieldLinks!.Faith).toMatch(/^f:/);
    const groups = relationGroups(ix, st.id).map((g) => g.label);
    expect(groups).toContain('People');
    expect(groups).toContain('Faith');
    expect(relationGroups(ix, st.fieldLinks!.People).map((g) => g.label)).toContain('Realms');
  });
  it('a people names its tongue, and the tongue finds the people', () => {
    const ix = buildLoreIndex(world, h, 300);
    const c = [...ix.entries.values()].find((e) => e.kind === 'culture' && e.exists)!;
    expect(String(c.fields.Language)).toBe(`The ${c.title.replace(/^The /, '')} tongue`);
    expect(ix.byTitle(`${c.title} tongue`)?.id).toBe(c.id);
  });
});

describe('emptied records (#103)', () => {
  it('a record emptied of everything you wrote is dropped, unless asked to keep it', () => {
    const base = blankRecord('s:1:0', 'An Mi', 't0', 'b1');
    let lore = withEdit(loreOf(world), 'b1/s:1:0', base, { title: 'An Mi', text: 'A port.' }, 't1', true)!;
    expect(lore.entries['b1/s:1:0'].text).toBe('A port.');
    lore = withEdit(lore, 'b1/s:1:0', base, { text: '' }, 't2', true)!;
    expect(lore.entries['b1/s:1:0']).toBeUndefined();
    const kept = withEdit(loreOf(world), 'b1/s:1:0', base, { text: '' }, 't2', false)!;
    expect(kept.entries['b1/s:1:0']).toBeTruthy();
  });
});

describe('a rename after writing lore (#100)', () => {
  it('the saved name follows the name you give, and a kept entry is listed and linked by it', () => {
    const w0 = newWorld();
    const body = currentBody(w0);
    const town = h.settlements[3];
    const key = loreKeyOf(town.id, body.id);
    let w = withLore(w0, withRecord(loreOf(w0), key, blankRecord(town.id, 'An Mi', 't0', body.id), { title: 'An Mi', text: 'A port.' }, 't1')!);
    w = withLore(w, withRecord(loreOf(w), 'note:n1', blankRecord('note:n1', 'Ports', 't0'), { text: 'See [[Silverport|Port of Silver]].' }, 't1')!);
    const renamed = withSim(body, withRename(cleanSim(simOf(body), body.seed), town.id, 'Silverport'));
    w = withLockedTitles(withBody(w, renamed), renamed);
    expect(loreOf(w).entries[key].title).toBe('Silverport');
    // Opened with no history on hand: listed by the new name, and the link reaches it.
    const ix = buildLoreIndex(w, null, 0);
    expect(ix.entries.get(town.id)!.title).toBe('Silverport');
    expect(ix.byTitle('Silverport')?.id).toBe(town.id);
    expect(ix.backlinks(town.id)).toContain('note:n1');
  });
});

describe('renaming a note keeps its links (#97)', () => {
  it('points [[Old]] and [[Old|shown]] at the new name, and leaves other links alone', () => {
    expect(renameLinks('See [[Silver Spire]], [[silver  spire|the spire]] and [[Spire]].', 'Silver Spire', 'Golden Spire')).toBe(
      'See [[Golden Spire]], [[Golden Spire|the spire]] and [[Spire]].',
    );
    expect(renameLinks('[[note:a|Silver Spire]]', 'Silver Spire', 'Golden Spire')).toBe('[[note:a|Silver Spire]]');
  });
  it('in every article and field, so the link and "Linked from" still reach the note', () => {
    const w0 = newWorld();
    let lore = withRecord(loreOf(w0), 'note:a', blankRecord('note:a', 'Golden Spire', 't0'), { text: 'A tower.' }, 't1')!;
    lore = withRecord(lore, 'note:b', blankRecord('note:b', 'Towns', 't0'), { text: 'See [[Silver Spire]] and [[Silver Spire|the spire]].', fields: { Seat: '[[Silver Spire]]' } }, 't1')!;
    const next = withRenamedLinks(lore, 'Silver Spire', 'Golden Spire');
    expect(next.entries['note:b'].text).toBe('See [[Golden Spire]] and [[Golden Spire|the spire]].');
    expect(next.entries['note:b'].fields.Seat).toBe('[[Golden Spire]]');
    const ix = buildLoreIndex(withLore(w0, next), null, 0);
    expect(ix.backlinks('note:a')).toEqual(['note:b']);
  });
});

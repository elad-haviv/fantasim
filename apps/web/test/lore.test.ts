import { describe, expect, it } from 'vitest';
import { addFolder, addNote, blankRecord, cleanSim, currentBody, emptyLore, loreKey, newBody, newWorld, withBody, withLore, withRecord, withRename, withSim, withAnnotations, addAnnotation, emptyAnnotations, simOf, type WorldFile } from '@fantasim/core';
import { createHistory, nameOf, runTo, setRenames, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { begunBy, buildLoreIndex, completeLink, openLinkAt, parseWikilinks } from '../src/lore';
import { folderTree, parseQuery, relationGroups, search } from '../src/lore/model';

const NOW = '2026-01-01T00:00:00.000Z';
const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
const h: History = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 500 })), terrain, 500);
const world = newWorld();
const bodyId = currentBody(world).id;

/** A world with one note whose article is `text`. */
function withNote(w: WorldFile, title: string, text: string): { world: WorldFile; id: string } {
  const n = addNote(emptyLore(), title, NOW, null, 1)!;
  const lore = withRecord(n.lore, n.id, blankRecord(n.id, title, NOW), { text }, NOW)!;
  return { world: withLore(w, lore), id: n.id };
}

describe('wikilinks', () => {
  it('reads plain and labelled links, and leaves broken ones alone', () => {
    const l = parseWikilinks('See [[Aren]] and [[st:1:2|the old realm]], not [[ ]] or [[a\nb]] or [[open');
    expect(l.map((x) => [x.target, x.shown])).toEqual([['Aren', 'Aren'], ['st:1:2', 'the old realm']]);
    expect('See [[Aren]]'.slice(l[0].start, l[0].end)).toBe('[[Aren]]');
    expect(parseWikilinks('no links here')).toEqual([]);
    expect(parseWikilinks('[[A|]]')[0].shown).toBe('A');
  });
  it('finds the link being typed and completes it', () => {
    expect(openLinkAt('Hello [[Ar', 10)).toEqual({ query: 'Ar', from: 6 });
    expect(openLinkAt('Hello [[Ar]] x', 14)).toBeNull();
    expect(openLinkAt('no link', 3)).toBeNull();
    expect(completeLink('Hi [[Ar]] there', 3, 7, 'Aren')).toEqual({ text: 'Hi [[Aren]] there', caret: 11 });
    expect(completeLink('Hi [[Ar', 3, 7, 'Aren')).toEqual({ text: 'Hi [[Aren]]', caret: 11 });
  });
});

describe('the lore index without a history', () => {
  it('lists the universe and the map marks, and works with no history', () => {
    const body = currentBody(world);
    const marked = withBody(world, withAnnotations(body, addAnnotation(emptyAnnotations(), { kind: 'marker', name: 'Old Tower', lon: 10, lat: 20 }).annotations));
    const ix = buildLoreIndex(marked, null, 0);
    expect(ix.hasHistory).toBe(false);
    expect(ix.entries.get(body.id)?.kind).toBe('planet');
    expect(ix.entries.get(world.systems[0].id)?.kind).toBe('system');
    const mark = [...ix.entries.values()].find((e) => e.kind === 'marker')!;
    expect(mark.title).toBe('Old Tower');
    expect(mark.at).toEqual({ body: body.id, lon: 10, lat: 20 });
    expect(ix.chronicle(body.id)).toEqual([]);
    expect(ix.links.some((l) => l.from === body.id && l.label === 'in system')).toBe(true);
  });
  it('keeps entries you wrote about things of a history that is not on hand', () => {
    const lore = withRecord(emptyLore(), loreKey('p:1:2:x', bodyId), blankRecord('p:1:2:x', 'Asha', NOW, bodyId), { text: 'A queen.' }, NOW)!;
    const ix = buildLoreIndex(withLore(world, lore), null, 0);
    const e = ix.entries.get('p:1:2:x')!;
    expect(e.missing).toBe(true);
    expect(e.kind).toBe('person');
    expect(e.title).toBe('Asha');
    expect(e.body).toBe('A queen.');
  });
});

describe('the lore index with a history', () => {
  const ix = buildLoreIndex(world, h, 500);
  const state = h.states.find((s) => s.ended === null && s.rulerT.length >= 4)!;
  const person = h.people.find((p) => p.father && p.spouses.length && p.born < 400)!;

  it('has an entry for everything in the history', () => {
    for (const list of [h.settlements, h.states, h.cultures, h.faiths, h.people, h.families, h.wars, h.landmarks]) {
      for (const x of list) expect(ix.entries.has(x.id), x.id).toBe(true);
    }
    expect(ix.entries.get(state.id)!.folder).toEqual(['States']);
  });

  it('draws the relations the simulation knows: rulers, capitals, parents, spouses, houses', () => {
    const outs = ix.linksOf!(state.id).out;
    const ruler = outs.find((l) => l.label === 'ruler')!;
    expect(ruler).toBeTruthy();
    expect(h.people[h.index[ruler.to].idx].roles.some((r) => r.role === 'ruler' && r.of === state.id)).toBe(true);
    expect(outs.some((l) => l.label === 'capital')).toBe(true);
    const all = ix.allLinks!;
    expect(all.some((l) => l.from === person.id && l.to === person.father && l.label === 'parent')).toBe(true);
    expect(all.some((l) => l.from === person.id && l.to === person.spouses[0] && l.label === 'spouse')).toBe(true);
    expect(all.some((l) => l.from === person.id && l.to === person.family && l.label === 'house')).toBe(true);
    const war = h.wars[0];
    if (war) expect(all.some((l) => l.from === war.id && l.to === war.attacker && l.label === 'attacker')).toBe(true);
  });

  it('follows the year: titles, fields and relations as they were, and nothing from later', () => {
    // Two different rulers at two years.
    const [y1, , y2] = state.rulerT;
    const a = buildLoreIndex(world, h, y1), b = buildLoreIndex(world, h, y2);
    const ra = a.linksOf!(state.id).out.find((l) => l.label === 'ruler')!, rb = b.linksOf!(state.id).out.find((l) => l.label === 'ruler')!;
    expect(ra.to).not.toBe(rb.to);
    expect(a.entries.get(state.id)!.fieldLinks!.Ruler).toBe(ra.to);
    // A person not yet born is there, but marked, says nothing of their life and has no links.
    const later = h.people.find((p) => p.born > 300)!;
    const early = buildLoreIndex(world, h, later.born - 1);
    const e = early.entries.get(later.id)!;
    expect(e.exists).toBe(false);
    expect(begunBy(e, early.year)).toBe(false);
    expect(e.fields).toEqual({});
    expect(early.links.some((l) => l.from === later.id || l.to === later.id)).toBe(false);
    // A death after the year in view is not given away.
    const dies = h.people.find((p) => p.died !== null && p.died > p.born + 10)!;
    const mid = buildLoreIndex(world, h, dies.born + 5).entries.get(dies.id)!;
    expect(mid.to).toBeNull();
    expect(mid.fields.Died).toBeUndefined();
    // The chronicle stops at the year in view.
    const lines = early.chronicle(state.id);
    expect(lines.every((l) => l.year <= early.year)).toBe(true);
    expect(ix.chronicle(state.id).length).toBeGreaterThanOrEqual(lines.length);
  });

  it('links notes to entries by name, and shows the note as a backlink', () => {
    const town = h.settlements.find((s) => s.ended === null)!;
    const townName = nameOf(h, town.id, 500), personName = nameOf(h, person.id, 500);
    const { world: w, id } = withNote(world, 'The Grey Order', `Founded by [[${personName}]] in [[${townName}|the old town]]. Also [[Nobody At All]].`);
    const ix2 = buildLoreIndex(w, h, 500);
    expect(ix2.entries.get(id)!.kind).toBe('note');
    expect(ix2.backlinks(person.id)).toContain(id);
    expect(ix2.backlinks(ix2.byTitle(townName)!.id)).toContain(id);
    expect(ix2.links.filter((l) => l.from === id && l.kind === 'wikilink').length).toBe(2);
    expect(ix2.byTitle('the grey order')!.id).toBe(id);
  });

  it('keeps a link written to an old name working after a rename, and a link written to an id', () => {
    const old = nameOf(h, state.id, 500);
    const sim = withRename(simOf(currentBody(world)), state.id, 'Elderhold');
    const renamed: History = { ...h, settings: { ...h.settings } };
    setRenames(renamed, sim.authored);
    const w = withBody(world, withSim(currentBody(world), sim));
    const { world: w2, id } = withNote(w, 'Note', `About [[${old}]] and [[${state.id}|it]].`);
    const ix2 = buildLoreIndex(w2, renamed, 500);
    expect(ix2.entries.get(state.id)!.title).toBe('Elderhold');
    expect(ix2.entries.get(state.id)!.aliases.map((a) => a.toLowerCase())).toContain(old.toLowerCase());
    expect(ix2.byTitle(old)!.id).toBe(state.id);
    expect(ix2.backlinks(state.id)).toEqual([id]);
  });

  it('puts your tags, fields, folder and article on an entry of the history, and keeps them through a rerun', () => {
    const key = loreKey(person.id, bodyId);
    let lore = withRecord(emptyLore(), key, blankRecord(person.id, 'x', NOW, bodyId), { tags: ['hero'], fields: { Titles: 'Lord of Ash', Sword: 'Dawnbrand' }, text: 'Brave.' }, NOW)!;
    lore = { ...lore, folders: [{ id: 'f1', name: 'Heroes', parent: null }], entries: { ...lore.entries, [key]: { ...lore.entries[key], folder: 'f1' } } };
    const w = withLore(world, lore);
    // A rerun gives a new history object with the same ids.
    const again = runTo(createHistory(terrain, cleanSim({ seed: 11, peoples: 3, runTo: 500 })), terrain, 500);
    for (const hist of [h, again]) {
      const e = buildLoreIndex(w, hist, 500).entries.get(person.id)!;
      expect(e.tags).toEqual(['hero']);
      expect(e.fields.Sword).toBe('Dawnbrand');
      expect(e.fields.Titles).toBe('Lord of Ash');
      expect(e.fieldLinks!.Titles).toBeUndefined();
      expect(e.folder).toEqual(['Heroes']);
      expect(e.folderId).toBe('f1');
      expect(e.authored).toBe(true);
      expect(e.missing).toBeUndefined();
    }
  });

  it('is quick enough to rebuild on every step of a scrub', () => {
    buildLoreIndex(world, h, 250);
    const t0 = performance.now();
    for (let y = 100; y < 500; y += 40) buildLoreIndex(world, h, y);
    const each = (performance.now() - t0) / 10;
    expect(each).toBeLessThan(60);
  });
});

describe('searching and relations in words', () => {
  const ix = buildLoreIndex(world, h, 500);
  it('reads tag, type, year and field filters', () => {
    expect(parseQuery('grey tag:hero type:person year:300 house:"Grey Hall"')).toEqual({
      words: ['grey'], tags: ['hero'], kinds: ['person'], fields: [{ name: 'house', value: 'grey hall' }], year: 300,
    });
    expect(parseQuery('type:towns').kinds).toEqual(['settlement']);
  });
  it('finds entries by type, field and year', () => {
    const p = h.people.find((x) => x.born > 100 && x.born < 400)!;
    const got = search(ix, parseQuery(`type:person born:${p.born}`), false);
    expect(got.some((e) => e.id === p.id)).toBe(true);
    expect(got.every((e) => e.kind === 'person' && String(e.fields.Born).includes(String(p.born)))).toBe(true);
    const early = search(ix, parseQuery('type:settlement year:50'), false);
    expect(early.every((e) => e.from !== null && e.from <= 50)).toBe(true);
  });
  it('words relations from both ends', () => {
    const state = h.states.find((s) => s.ended === null)!;
    const labels = relationGroups(ix, state.id).map((g) => g.label);
    expect(labels).toContain('Rulers');
    expect(labels).toContain('Settlements');
  });
  it('files entries in folders, with the notes and states first', () => {
    const root = folderTree(ix.entries.values(), { entries: {}, folders: [{ id: 'f', name: 'Mine', parent: null }], images: {} });
    expect(root.folders.find((f) => f.name === 'Mine')?.folderId).toBe('f');
    expect(root.count).toBe(ix.entries.size);
    expect(root.folders.find((f) => f.name === 'Places')!.folders.map((f) => f.name)).toEqual(['Landmarks', 'Settlements']);
  });
  it('shows two folders made with one name as two, each its own (#105)', () => {
    const a = addFolder(emptyLore(), 'SharedName', null, 1)!;
    const b = addFolder(a.lore, 'SharedName', null, 2)!;
    const root = folderTree([], b.lore);
    expect(root.folders.map((f) => [f.name, f.folderId])).toEqual([['SharedName', a.id], ['SharedName 2', b.id]]);
  });
});

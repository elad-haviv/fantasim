import { describe, expect, it } from 'vitest';
import { cleanSim, newBody } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';
import {
  CONCEPT_IDS, createHistory, describeLanguage, driftLanguage, languageOf, makeLanguage, meaningOf, nameOf, peopleName, personName, placeName, runTo,
  wordFor, type History,
} from '../src';

/** Edit distance over the length of the longer word: 0 the same, 1 nothing alike. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length] / Math.max(a.length, b.length, 1);
}
const lexDistance = (a: ReturnType<typeof makeLanguage>, b: ReturnType<typeof makeLanguage>): number =>
  CONCEPT_IDS.reduce((sum, c) => sum + distance(wordFor(a, c)!, wordFor(b, c)!), 0) / CONCEPT_IDS.length;

describe('languages', () => {
  it('are made the same way from the same key', () => {
    expect(makeLanguage('7|c:1:0')).toEqual(makeLanguage('7|c:1:0'));
    expect(driftLanguage(makeLanguage('7|c:1:0'), '7|c:2:90')).toEqual(driftLanguage(makeLanguage('7|c:1:0'), '7|c:2:90'));
    expect(makeLanguage('7|c:1:0')).not.toEqual(makeLanguage('7|c:3:0'));
  });

  it('have a root word for every concept, all different', () => {
    for (let i = 0; i < 30; i++) {
      const lang = makeLanguage(`s${i}|c:${i}:0`);
      const words = CONCEPT_IDS.map((c) => wordFor(lang, c)!);
      for (const w of words) expect(w.length).toBeGreaterThanOrEqual(1);
      expect(new Set(words).size).toBe(words.length);
    }
  });

  it('keep daughters close to their parent and unrelated languages apart', () => {
    let near = 0, far = 0;
    for (let i = 0; i < 20; i++) {
      const a = makeLanguage(`d${i}|c:${i}:0`), b = makeLanguage(`d${i}|c:${i + 500}:0`);
      const child = driftLanguage(a, `d${i}|c:${i}:200`);
      const grandchild = driftLanguage(child, `d${i}|c:${i}:400`);
      near += lexDistance(a, child);
      far += lexDistance(a, b);
      // Even two splits on, most words are still recognisable.
      expect(lexDistance(a, grandchild)).toBeLessThan(lexDistance(a, b));
    }
    expect(near / 20).toBeLessThan(0.35);
    expect(far / 20).toBeGreaterThan(0.6);
  });

  it('give every name a meaning built from its roots', () => {
    const lang = makeLanguage('9|c:4:0');
    for (let i = 0; i < 50; i++) {
      for (const n of [placeName(lang, 'p' + i), personName(lang, `c|f|${i}`, true), peopleName(lang, 'c' + i)]) {
        expect(n.meaning.length).toBeGreaterThan(2);
        expect(n.parts.length).toBeGreaterThan(0);
        for (const p of n.parts) expect(n.meaning).toContain(p.meaning);
      }
    }
  });

  it('describe themselves in plain words', () => {
    const d = describeLanguage(driftLanguage(makeLanguage('5|c:1:0'), '5|c:9:100'));
    expect(d.sound.length).toBeGreaterThan(30);
    expect(d.words.length).toBe(16);
    expect(d.changes.length).toBeGreaterThanOrEqual(2);
    expect(d.consonants.length).toBeGreaterThan(4);
  });
});

describe('names over a long history', () => {
  const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
  const runs: History[] = [21, 22, 23].map((seed) => {
    const s = cleanSim({ seed, peoples: 4, runTo: 500 });
    return runTo(createHistory(terrain, s), terrain, 500);
  });

  it('never number a landmark or put an English word like "the" inside a made name', () => {
    for (const h of runs) {
      for (const l of h.landmarks) expect(nameOf(h, l.id)).not.toMatch(/ \d+$/);
      const made = [...h.settlements, ...h.cultures, ...h.families].map((e) => nameOf(h, e.id));
      for (const n of made) expect(n.split(' ').slice(1).map((w) => w.toLowerCase())).not.toContain('the');
    }
  });

  it('are never empty, never absurdly long, and read as words', () => {
    for (const h of runs) {
      const all = [...h.settlements, ...h.cultures, ...h.families, ...h.people].map((e) => nameOf(h, e.id));
      for (const n of all) {
        expect(n.trim().length, n).toBeGreaterThan(2);
        expect(n.length, n).toBeLessThan(40);
        expect(n, n).not.toMatch(/[^A-Za-z ,'-]/);
        for (const w of n.split(/[ -]/)) if (/^\p{Lu}/u.test(w)) expect(w.length, n).toBeLessThanOrEqual(14);
      }
      for (const p of h.people) {
        expect(p.given.length).toBeGreaterThan(1);
        expect(p.given.length).toBeLessThanOrEqual(12);
      }
    }
  });

  it('carry meanings for places, peoples, houses and people', () => {
    for (const h of runs) {
      const share = (ids: string[]) => ids.filter((id) => meaningOf(h, id, 0) || meaningOf(h, id)).length / Math.max(1, ids.length);
      expect(share(h.settlements.map((s) => s.id))).toBeGreaterThan(0.8);
      expect(share(h.cultures.map((c) => c.id))).toBeGreaterThan(0.7);
      expect(share(h.families.map((f) => f.id))).toBeGreaterThan(0.9);
      expect(share(h.people.slice(0, 200).map((p) => p.id))).toBeGreaterThan(0.9);
      const town = h.settlements.find((s) => meaningOf(h, s.id))!;
      expect(nameOf(h, town.id)).toContain(meaningOf(h, town.id)!.word);
    }
  });

  it('build every two-root given name from both roots, and give every person a meaning', () => {
    const k = (s: string) => s[0].toLowerCase().replace('c', 'k');
    for (const h of runs) {
      const people = h.people.slice(0, 1500);
      for (const p of people) {
        const g = meaningOf(h, p.id);
        expect(g, p.given).not.toBeNull();
        expect(g!.meaning).toBe(g!.parts.map((q) => q.meaning).join(' '));
        if (g!.parts.length === 2) {
          const lang = h.cultures[h.index[g!.culture!].idx].lang;
          const first = lang.headFirst ? g!.parts[1] : g!.parts[0];
          expect(k(p.given), `${p.given} '${g!.meaning}'`).toBe(k(first.word));
        }
      }
    }
  });

  it('keep two-root person names from dropping a root when the ending is long', () => {
    for (let i = 0; i < 12; i++) {
      const lang = makeLanguage(`n${i}|c:${i}:0`);
      for (let j = 0; j < 300; j++) {
        const n = personName(lang, `ai|t|${j}`, j % 2 === 0);
        if (n.parts.length < 2) continue;
        const first = lang.headFirst ? n.parts[1] : n.parts[0];
        expect(n.name[0].toLowerCase().replace('c', 'k'), `${n.name} '${n.meaning}'`).toBe(first.word[0].toLowerCase().replace('c', 'k'));
      }
    }
  });

  it('sound different between unrelated cultures', () => {
    const h = runs[0];
    const firsts = h.cultures.filter((c) => !c.parent);
    expect(firsts.length).toBeGreaterThanOrEqual(2);
    const sets = firsts.map((c) => new Set(h.settlements.filter((s) => h.glosses[s.id]?.culture === c.id).map((s) => nameOf(h, s.id))));
    for (let i = 1; i < sets.length; i++) for (const n of sets[i]) expect(sets[0].has(n)).toBe(false);
  });

  it('describe each language for its entry', () => {
    const h = runs[0];
    for (const c of h.cultures) {
      const l = languageOf(h, c.id)!;
      expect(l.name).toContain(nameOf(h, c.id));
      expect(l.words.length).toBeGreaterThan(5);
      if (c.parent) expect(l.parent).toBe(c.parent);
    }
    expect(languageOf(h, 'nope')).toBeNull();
  });

  it('drop the meaning once a name is locked', () => {
    const h = runs[1];
    const town = h.settlements.find((s) => meaningOf(h, s.id))!;
    h.renames[town.id] = 'Lockton';
    expect(meaningOf(h, town.id)).toBeNull();
    delete h.renames[town.id];
  });
});

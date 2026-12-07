/**
 * Reading generated names back: what a name means, and a summary of a culture's language for its
 * encyclopaedia entry.
 */
import { describeLanguage, personName, type LanguageSummary } from './language';
import type { Gloss, History } from './types';
import { entityOf, nameOf } from './view';

/** The culture a gloss or language belongs to, and its people's name at a year. */
const cultureOf = (h: History, id: string | null) => (id && h.index[id]?.kind === 'culture' ? h.cultures[h.index[id].idx] : null);

/**
 * What an entity's name means, if it is a generated name and still in use in that year (a name you
 * locked, or a later rename, has no generated meaning). Places, peoples, realms named for their own
 * word, faiths and landmarks named with a word of a language, houses and people's given names.
 */
export function meaningOf(h: History, id: string, year = Infinity): Gloss | null {
  if (h.renames[id]) return null;
  const now = nameOf(h, id, year);
  const g = h.glosses[id];
  if (g) return now.includes(g.word) ? g : null;
  const ref = h.index[id];
  if (ref?.kind !== 'person') return null;
  // A given name never changes, so its meaning is worked out once per history.
  let seen = givenCache.get(h);
  if (!seen) givenCache.set(h, (seen = new Map()));
  if (seen.has(id)) return seen.get(id)!;
  const g2 = givenMeaning(h, h.people[ref.idx]);
  seen.set(id, g2);
  return g2;
}

const givenCache = new WeakMap<History, Map<string, Gloss | null>>();

function givenMeaning(h: History, p: History['people'][number]): Gloss | null {
  // Given names come from a pool of 36 per culture and sex; find the slot, in the person's culture or an ancestor's.
  for (let cu = cultureOf(h, p.culture), depth = 0; cu && depth < 8; cu = cultureOf(h, cu.parent), depth++) {
    for (let slot = 0; slot < 36; slot++) {
      const n = personName(cu.lang, `${cu.id}|${p.female ? 'f' : 'm'}|${slot}`, p.female);
      if (n.name === p.given) return { word: n.word, meaning: n.meaning, parts: n.parts, culture: cu.id };
    }
  }
  // A name borrowed from another culture (a grandparent's, from a family that married in): look in every culture.
  let cached = borrowedCache.get(h);
  if (!cached || cached.cultures !== h.cultures.length) {
    const pool = new Map<string, Gloss>();
    for (const cu of h.cultures) for (const sex of ['f', 'm'] as const) for (let slot = 0; slot < 36; slot++) {
      const n = personName(cu.lang, `${cu.id}|${sex}|${slot}`, sex === 'f');
      const k = `${sex}|${n.name}`;
      if (!pool.has(k)) pool.set(k, { word: n.word, meaning: n.meaning, parts: n.parts, culture: cu.id });
    }
    borrowedCache.set(h, (cached = { cultures: h.cultures.length, pool }));
  }
  return cached.pool.get(`${p.female ? 'f' : 'm'}|${p.given}`) ?? null;
}

const borrowedCache = new WeakMap<History, { cultures: number; pool: Map<string, Gloss> }>();

export interface LanguageEntry extends LanguageSummary {
  /** The culture whose language it is. */
  culture: string;
  /** "the Velari tongue". */
  name: string;
  /** The culture whose language it grew from, and those that grew from it. */
  parent: string | null;
  daughters: string[];
  /** Up to `names` names from the history in this language, with what they mean. */
  names: { id: string; name: string; meaning: string }[];
}

/** A culture's language, described for an encyclopaedia entry. Null for an id that is not a culture. */
export function languageOf(h: History, cultureId: string, year = Infinity, names = 12): LanguageEntry | null {
  const cu = cultureOf(h, cultureId);
  if (!cu) return null;
  const own: LanguageEntry['names'] = [];
  for (const [id, g] of Object.entries(h.glosses)) {
    if (own.length >= names) break;
    if (g.culture !== cultureId || id === cultureId) continue;
    const e = entityOf(h, id);
    if (!e || ('founded' in e && typeof e.founded === 'number' && e.founded > year)) continue;
    own.push({ id, name: nameOf(h, id, year), meaning: g.meaning });
  }
  return {
    ...describeLanguage(cu.lang),
    culture: cu.id,
    name: `the ${nameOf(h, cu.id, year)} tongue`,
    parent: cu.parent,
    daughters: h.cultures.filter((c) => c.parent === cu.id && c.founded <= year).map((c) => c.id),
    names: own,
  };
}

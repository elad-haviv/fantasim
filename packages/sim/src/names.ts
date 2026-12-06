/**
 * Simple names, one sound per culture. A culture's sound is a handful of syllable parts and
 * endings picked from one of eight families; a culture that splits off keeps most of its
 * parent's sound and swaps some parts. Every name is keyed by what it names, so it never
 * depends on the order things were made in.
 *
 * This file stands alone on purpose: generated languages replace it in a later milestone.
 */
import { keyed, keyedInt } from '@fantasim/core';
import type { Sound } from './types';

const FAMILIES: Sound[] = [
  { on: ['v', 'l', 'm', 'n', 's', 'th', 'r', 'el', 'y', 'f', ''], vo: ['a', 'e', 'i', 'ae', 'ia', 'o'], co: ['n', 'l', 'r', 's', 'th'], place: ['mar', 'eth', 'iel', 'ana', 'wen', 'lor', 'dil', 'nor'], person: ['a', 'en', 'iel', 'or', 'is', 'wyn'], demonym: 'i' },
  { on: ['k', 'd', 'g', 'r', 'b', 't', 'kh', 'dr', 'gr', 'th', 'br'], vo: ['o', 'u', 'a', 'e'], co: ['k', 'r', 'g', 'm', 'n', 'rk', 'ld'], place: ['dun', 'gar', 'hold', 'rim', 'stag', 'grod', 'bar', 'dum'], person: ['ok', 'ar', 'un', 'a', 'rik', 'da'], demonym: 'ar' },
  { on: ['sh', 't', 'z', 'q', 'h', 'n', 'y', 'kh', 'm', ''], vo: ['a', 'i', 'u', 'aa', 'ai'], co: ['r', 'sh', 'q', 'm', 't', 'n'], place: ['ut', 'ash', 'ir', 'aq', 'una', 'ez', 'abad', 'im'], person: ['i', 'ah', 'un', 'ir', 'at', 'a'], demonym: 'i' },
  { on: ['f', 'p', 'w', 'c', 'h', 's', 'tr', 'gw', 'b', ''], vo: ['e', 'y', 'a', 'o', 'ei', 'ou'], co: ['n', 's', 'd', 'th', 'l'], place: ['ford', 'wick', 'mere', 'by', 'dale', 'combe', 'ton', 'stead'], person: ['e', 'yn', 'ald', 'wen', 'ric', 'a'], demonym: 'en' },
  { on: ['z', 'v', 'b', 'dr', 'st', 'm', 'k', 'r', 'vl', 'n'], vo: ['a', 'o', 'i', 'e', 'u'], co: ['v', 'n', 'sk', 'r', 'l', 'm'], place: ['grad', 'ovo', 'itsa', 'nik', 'ava', 'mir', 'pol', 'sk'], person: ['an', 'ko', 'ila', 'mir', 'slav', 'a'], demonym: 'an' },
  { on: ['k', 'h', 'l', 'm', 'n', 'p', 't', 'w', ''], vo: ['a', 'e', 'i', 'o', 'u', 'ai', 'ao'], co: ['', 'n'], place: ['nui', 'loa', 'hana', 'kai', 'mea', 'roa', 'lani'], person: ['a', 'i', 'o', 'alu', 'ani', 'eo'], demonym: 'a' },
  { on: ['c', 'l', 'm', 'p', 's', 't', 'v', 'qu', 'fl', ''], vo: ['a', 'e', 'i', 'o', 'u', 'au'], co: ['s', 'n', 'r', 'x', 'l'], place: ['ium', 'ona', 'entia', 'polis', 'ara', 'essa', 'anum'], person: ['us', 'a', 'ia', 'ius', 'or', 'ina'], demonym: 'an' },
  { on: ['h', 'sk', 'th', 'b', 'f', 'g', 'st', 'r', 'y', 'sv'], vo: ['a', 'o', 'i', 'ei', 'au', 'y'], co: ['r', 'ld', 'n', 'rn', 'g', 'lf'], place: ['heim', 'vik', 'fjord', 'stad', 'gard', 'holm', 'by'], person: ['i', 'a', 'ar', 'ulf', 'hild', 'ny'], demonym: 'ir' },
];

const VOWELS = 'aeiouy';
const isVowel = (ch: string | undefined) => !!ch && VOWELS.includes(ch);

/** `count` different entries of `pool`, chosen by key. */
function some(pool: string[], count: number, key: string): string[] {
  const order = pool.map((p, i) => ({ p, r: keyed('sound-pick', key, i) })).sort((a, b) => a.r - b.r || (a.p < b.p ? -1 : 1));
  return order.slice(0, Math.min(count, pool.length)).map((o) => o.p);
}

/** A fresh sound for a people, keyed by anything that names them. */
export function makeSound(key: string): Sound {
  const f = FAMILIES[keyedInt(FAMILIES.length, 'sound-family', key)];
  return {
    on: some(f.on, 7, key + '|on'),
    vo: some(f.vo, 4, key + '|vo'),
    co: some(f.co, 4, key + '|co'),
    place: some(f.place, 5, key + '|pl'),
    person: some(f.person, 5, key + '|pe'),
    demonym: f.demonym,
  };
}

/** A parent's sound after some generations apart: most parts kept, some borrowed from another family. */
export function driftSound(parent: Sound, key: string): Sound {
  const g = FAMILIES[keyedInt(FAMILIES.length, 'drift-family', key)];
  const swap = (own: string[], other: string[], part: string): string[] => {
    const out = own.slice();
    const n = Math.max(1, Math.round(own.length / 3));
    for (let i = 0; i < n; i++) {
      const cand = other[keyedInt(other.length, 'drift', key, part, i)];
      if (!out.includes(cand)) out[keyedInt(out.length, 'drift-at', key, part, i)] = cand;
    }
    return out;
  };
  return {
    on: swap(parent.on, g.on, 'on'),
    vo: swap(parent.vo, g.vo, 'vo'),
    co: parent.co.slice(),
    place: swap(parent.place, g.place, 'pl'),
    person: swap(parent.person, g.person, 'pe'),
    demonym: keyed('drift-dem', key) < 0.5 ? parent.demonym : g.demonym,
  };
}

const pick = (list: string[], ...keys: (string | number)[]): string => list[keyedInt(list.length, ...keys)];

/** Join two pieces, putting a consonant between two vowels and dropping a doubled letter. */
function join(a: string, b: string, sound: Sound, key: string): string {
  if (!a || !b) return a + b;
  const last = a[a.length - 1], first = b[0];
  if (isVowel(last) && isVowel(first)) {
    const c = sound.co.filter((x) => x.length === 1);
    return a + (c.length ? pick(c, 'join', key) : 'n') + b;
  }
  if (last === first) return a + b.slice(1);
  if (!isVowel(last) && !isVowel(first) && !isVowel(a[a.length - 2]) && a.length > 1) return a.slice(0, -1) + b;
  return a + b;
}

/** A bare root of one to three syllables. */
export function root(sound: Sound, key: string, syllables: number): string {
  let s = '';
  for (let i = 0; i < syllables; i++) {
    // Only the first syllable may open with a cluster or with nothing, which keeps words easy to say.
    const onsets = i === 0 ? sound.on : sound.on.filter((o) => o.length === 1);
    const on = onsets.length ? pick(onsets, 'on', key, i) : '';
    const vo = pick(sound.vo, 'vo', key, i);
    const closed = i < syllables - 1 && keyed('closed', key, i) < 0.25;
    const syl = on + vo + (closed ? pick(sound.co, 'co', key, i) : '');
    s = i === 0 ? syl : join(s, syl, sound, key + i);
  }
  return s;
}

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** A place name: a root and one of the culture's place endings. */
export function placeName(sound: Sound, key: string): string {
  const syl = keyed('place-syl', key) < 0.3 ? 2 : 1;
  return cap(join(root(sound, 'p' + key, syl), pick(sound.place, 'place-end', key), sound, key));
}

/** A given name. Rulers draw theirs from a small pool per culture, so names recur and earn numbers. */
export function personName(sound: Sound, key: string): string {
  const syl = keyed('person-syl', key) < 0.35 ? 2 : 1;
  return cap(join(root(sound, 'n' + key, syl), pick(sound.person, 'person-end', key), sound, key));
}

/** What a people call themselves: "Velari", "Dornar". */
export function peopleName(sound: Sound, key: string): string {
  let r = root(sound, 'c' + key, 2);
  if (isVowel(r[r.length - 1]) && isVowel(sound.demonym[0])) r = r.slice(0, -1);
  return cap(join(r, sound.demonym, sound, key));
}

/** A realm's own name, for when its capital's name is taken: "Vethia", "Dornmark". */
export function realmName(sound: Sound, key: string): string {
  const end = pick(['ia', 'land', 'mark', 'or', 'ar', 'eth'], 'realm-end', key);
  return cap(join(root(sound, 'r' + key, 2), end, sound, key));
}

const ROMAN = ['', '', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X', ' XI', ' XII'];
/** " II", " III"... and nothing for the first of the name. */
export const regnal = (n: number): string => ROMAN[n] ?? ` ${n}`;

const SYMBOLS = [
  'Sun', 'Moon', 'Flame', 'Deep', 'Storm', 'Mountain', 'River', 'Stars', 'Harvest', 'Ancestors', 'Serpent', 'Raven',
  'Stag', 'Tide', 'Dawn', 'Stone', 'Wind', 'Great Tree', 'Twin Moons', 'Wheel', 'Hearth', 'Night',
];
/** What a faith holds sacred. */
export const faithSymbol = (key: string): string => pick(SYMBOLS, 'faith-symbol', key);

/** A faith's name, round its symbol or round a holy word in the culture's sound. */
export function faithName(sound: Sound, symbol: string, key: string): string {
  const word = cap(root(sound, 'f' + key, 2));
  switch (keyedInt(7, 'faith-form', key)) {
    case 0: return `the Way of ${word}`;
    case 1: return `the Children of the ${symbol}`;
    case 2: return `the Faith of the ${symbol}`;
    case 3: return `the ${symbol} Path`;
    case 4: return `the Covenant of ${word}`;
    case 5: return `the Keepers of the ${symbol}`;
    default: return `the Temple of ${word}`;
  }
}

/** A breakaway faith's name: it keeps the symbol and changes what it claims about it. */
export function schismName(sound: Sound, symbol: string, key: string): string {
  const word = cap(root(sound, 'f' + key, 2));
  switch (keyedInt(6, 'schism-form', key)) {
    case 0: return `the True ${symbol}`;
    case 1: return `the Reformed Way of ${word}`;
    case 2: return `the Hidden ${symbol}`;
    case 3: return `the Old Faith of the ${symbol}`;
    case 4: return `the Witnesses of ${word}`;
    default: return `the Second Covenant of ${word}`;
  }
}

const SEA_WORDS = ['Sundering', 'Pale', 'Jade', 'Storm', 'Silent', 'Amber', 'Grey', 'Shining', 'Winter', 'Sunset', 'Mist', 'Coral'];
export function seaName(sound: Sound, key: string, big: boolean): string {
  const word = cap(root(sound, 's' + key, 2));
  if (big) return keyed('sea-form', key) < 0.5 ? `the ${word} Ocean` : `the ${pick(SEA_WORDS, 'sea-word', key)} Ocean`;
  switch (keyedInt(4, 'sea-form', key)) {
    case 0: return `the ${word} Sea`;
    case 1: return `the Sea of ${word}`;
    case 2: return `the ${pick(SEA_WORDS, 'sea-word', key)} Sea`;
    default: return `the Gulf of ${word}`;
  }
}

export function peakName(sound: Sound, key: string): string {
  const word = cap(root(sound, 'k' + key, 2));
  return keyed('peak-form', key) < 0.7 ? `Mount ${word}` : `the ${word}horn`;
}

export function wildName(sound: Sound, key: string, kind: 'desert' | 'forest' | 'river-mouth'): string {
  const word = cap(root(sound, 'w' + key, 2));
  if (kind === 'desert') return pick([`the ${word} Waste`, `the Sands of ${word}`, `the ${word} Desert`], 'wild-form', key);
  if (kind === 'forest') return pick([`the ${word} Wood`, `the Forest of ${word}`, `the ${word}wold`], 'wild-form', key);
  return `the Mouths of the ${word}`;
}

const WAR_ADJ = ['Red', 'Broken', 'Long', 'Ashen', 'Grey', 'Burned', 'Empty', 'White', 'Drowned', 'Bitter', 'Black', 'Hollow'];
const WAR_NOUN = ['Ford', 'Oath', 'Crowns', 'Roads', 'Winter', 'Fields', 'Banners', 'Granary', 'Bridges', 'Throne', 'Stag', 'Bell', 'Harvest', 'Marches'];
export function warPoeticName(key: string): string {
  return `the War of the ${pick(WAR_ADJ, 'war-adj', key)} ${pick(WAR_NOUN, 'war-noun', key)}`;
}

const PLAGUE_ADJ = ['Grey', 'Red', 'Weeping', 'Salt', 'Black', 'Quiet', 'Burning', 'Pale'];
const PLAGUE_NOUN = ['Death', 'Fever', 'Cough', 'Sleep', 'Pox', 'Sickness'];
export function plagueName(key: string): string {
  return `the ${pick(PLAGUE_ADJ, 'plague-adj', key)} ${pick(PLAGUE_NOUN, 'plague-noun', key)}`;
}

/** Ranks of a realm and of its ruler, by tier. Each culture uses one of three sets. */
const TIER_TITLES = [
  [['Chiefdom', 'Chief', 'Chief'], ['Principality', 'Prince', 'Princess'], ['Kingdom', 'King', 'Queen'], ['Empire', 'Emperor', 'Empress']],
  [['Hold', 'Thane', 'Thane'], ['March', 'Margrave', 'Margravine'], ['Realm', 'High King', 'High Queen'], ['Dominion', 'Overlord', 'Overlady']],
  [['Clanlands', 'Elder', 'Elder'], ['Duchy', 'Duke', 'Duchess'], ['Crown', 'King', 'Queen'], ['Imperium', 'Emperor', 'Empress']],
];
export function tierWords(titleSet: number, tier: number): { realm: string; male: string; female: string } {
  const t = TIER_TITLES[titleSet % TIER_TITLES.length][Math.max(0, Math.min(3, tier))];
  return { realm: t[0], male: t[1], female: t[2] };
}

export function wonderName(key: string, city: string, coastal: boolean, river: boolean, hasFaith: boolean): string {
  const forms = ['the Great Library of', 'the Colossus of', 'the Palace of', 'the Hanging Gardens of', 'the Observatory of', 'the Great Market of'];
  if (coastal) forms.push('the Lighthouse of', 'the Great Harbour of');
  if (river) forms.push('the Hundred Bridges of');
  if (hasFaith) forms.push('the Great Temple of', 'the Golden Shrine of');
  return `${pick(forms, 'wonder-form', key)} ${city}`;
}

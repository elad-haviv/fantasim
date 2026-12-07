/**
 * Names. The words come from each culture's generated language (see `language.ts`), so every
 * town, person, people, realm, house and faith carries a meaning. The English set pieces (wars,
 * plagues, titles, wonders) are here too. Every name is keyed by what it names, so it never
 * depends on the order things were made in.
 */
import { keyed, keyedInt } from '@fantasim/core';
import { cap, holyWord, wildWord, type Language, type Named } from './language';

export {
  cap, describeLanguage, driftLanguage, houseName, makeLanguage, peopleName, personName, placeName, realmName, wordFor,
  type Language, type LanguageSummary, type Named,
} from './language';

/** Old names for the language makers, kept for callers that still use them. */
export { makeLanguage as makeSound, driftLanguage as driftSound } from './language';

const pick = (list: string[], ...keys: (string | number)[]): string => list[keyedInt(list.length, ...keys)];

const ROMAN = ['', '', ' II', ' III', ' IV', ' V', ' VI', ' VII', ' VIII', ' IX', ' X', ' XI', ' XII'];
/** " II", " III"... and nothing for the first of the name. */
export const regnal = (n: number): string => ROMAN[n] ?? ` ${n}`;

const SYMBOLS = [
  'Sun', 'Moon', 'Flame', 'Deep', 'Storm', 'Mountain', 'River', 'Stars', 'Harvest', 'Ancestors', 'Serpent', 'Raven',
  'Stag', 'Tide', 'Dawn', 'Stone', 'Wind', 'Great Tree', 'Twin Moons', 'Wheel', 'Hearth', 'Night',
];
/** What a faith holds sacred. */
export const faithSymbol = (key: string): string => pick(SYMBOLS, 'faith-symbol', key);

/** A faith's name, round its symbol or round a holy word in the culture's language. */
export function faithName(lang: Language, symbol: string, key: string): Named {
  const w = holyWord(lang, 'f' + key);
  const wrap = (name: string): Named => ({ ...w, name });
  switch (keyedInt(7, 'faith-form', key)) {
    case 0: return wrap(`the Way of ${w.word}`);
    case 1: return { ...w, name: `the Children of the ${symbol}`, meaning: '' };
    case 2: return { ...w, name: `the Faith of the ${symbol}`, meaning: '' };
    case 3: return { ...w, name: `the ${symbol} Path`, meaning: '' };
    case 4: return wrap(`the Covenant of ${w.word}`);
    case 5: return { ...w, name: `the Keepers of the ${symbol}`, meaning: '' };
    default: return wrap(`the Temple of ${w.word}`);
  }
}

/** A breakaway faith's name: it keeps the symbol and changes what it claims about it. */
export function schismName(lang: Language, symbol: string, key: string): Named {
  const w = holyWord(lang, 'f' + key);
  const wrap = (name: string): Named => ({ ...w, name });
  switch (keyedInt(6, 'schism-form', key)) {
    case 0: return { ...w, name: `the True ${symbol}`, meaning: '' };
    case 1: return wrap(`the Reformed Way of ${w.word}`);
    case 2: return { ...w, name: `the Hidden ${symbol}`, meaning: '' };
    case 3: return { ...w, name: `the Old Faith of the ${symbol}`, meaning: '' };
    case 4: return wrap(`the Witnesses of ${w.word}`);
    default: return wrap(`the Second Covenant of ${w.word}`);
  }
}

const SEA_WORDS = ['Sundering', 'Pale', 'Jade', 'Storm', 'Silent', 'Amber', 'Grey', 'Shining', 'Winter', 'Sunset', 'Mist', 'Coral'];
const english = (w: Named, name: string): Named => ({ ...w, name, meaning: '' });
export function seaName(lang: Language, key: string, big: boolean): Named {
  const w = wildWord(lang, 's' + key, 'sea');
  const word = w.word;
  if (big) return keyed('sea-form', key) < 0.5 ? { ...w, name: `the ${word} Ocean` } : english(w, `the ${pick(SEA_WORDS, 'sea-word', key)} Ocean`);
  switch (keyedInt(4, 'sea-form', key)) {
    case 0: return { ...w, name: `the ${word} Sea` };
    case 1: return { ...w, name: `the Sea of ${word}` };
    case 2: return english(w, `the ${pick(SEA_WORDS, 'sea-word', key)} Sea`);
    default: return { ...w, name: `the Gulf of ${word}` };
  }
}

export function peakName(lang: Language, key: string): Named {
  const w = wildWord(lang, 'k' + key, 'peak');
  return { ...w, name: keyed('peak-form', key) < 0.7 ? `Mount ${w.word}` : `the ${w.word}horn` };
}

export function wildName(lang: Language, key: string, kind: 'desert' | 'forest' | 'river-mouth'): Named {
  const w = wildWord(lang, 'w' + key, kind === 'river-mouth' ? 'river' : kind);
  const word = w.word;
  if (kind === 'desert') return { ...w, name: pick([`the ${word} Waste`, `the Sands of ${word}`, `the ${word} Desert`], 'wild-form', key) };
  if (kind === 'forest') return { ...w, name: pick([`the ${word} Wood`, `the Forest of ${word}`, `the ${word}wold`], 'wild-form', key) };
  return { ...w, name: `the Mouths of the ${word}` };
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

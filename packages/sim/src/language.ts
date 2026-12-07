/**
 * Generated languages. Each first people gets a language of its own: a sound (which consonants
 * and vowels it uses, how syllables are built, which clusters it allows), a way of spelling those
 * sounds, and a small lexicon of root words with English meanings. Names are built from those
 * roots, so every name means something: "Torvelan" is "old ford".
 *
 * A people that splits off keeps its parent's words and passes them through two or three sound
 * changes of its own (t between vowels becomes d, a final vowel drops, th becomes t...), and
 * coins a few new words. So related peoples sound related, and a root can be traced through them.
 *
 * Every draw is keyed by what it is about (the language's key, the concept, the name's key),
 * never by order, so the same world always speaks the same tongues.
 *
 * Words are kept in a sound spelling with one letter per sound: S is "sh", C is "ch", K is "kh",
 * T is "th", J is "j", N is "ng". The language's spelling rules turn that into the written name.
 */
import { keyed, keyedInt } from '@fantasim/core';

// ---- concepts ----

type Cat = 'place' | 'adj' | 'nature' | 'beast' | 'thing' | 'person' | 'holy' | 'abstract';
interface Concept {
  id: string;
  cat: Cat;
  /** A mass noun takes no article: "land of iron", not "land of the iron". */
  mass?: boolean;
}

const C = (cat: Cat, ids: string, mass = false): Concept[] => ids.split(' ').map((id) => ({ id, cat, mass }));

/** Every root word a language has, with the English it means. */
export const CONCEPTS: Concept[] = [
  ...C('place', 'ford hill mountain river lake sea shore bay island vale field wood marsh spring rock cave gate wall tower bridge hall town home road well meadow heath height mouth harbour fort'),
  ...C('adj', 'old new red white black green grey high low deep long great small holy cold warm bright dark still swift golden fair wild broad far first silent hidden'),
  ...C('nature', 'water stone sun moon star sky wind storm fire ash snow rain dawn night sand oak pine reed rose apple'),
  ...C('nature', 'iron gold silver salt grain', true),
  ...C('beast', 'horse wolf bear eagle raven stag boar hawk fish serpent lion swan'),
  ...C('thing', 'shield spear sword crown hand heart song ring bow hammer ship'),
  ...C('person', 'king lord folk land kin friend mother father child'),
  ...C('holy', 'light flame truth word spirit way god'),
  ...C('abstract', 'peace glory hope joy wisdom', true),
];
const BY_ID: Record<string, Concept> = Object.fromEntries(CONCEPTS.map((c) => [c.id, c]));
const ids = (...cats: Cat[]): string[] => CONCEPTS.filter((c) => cats.includes(c.cat)).map((c) => c.id);

const PLACE_HEADS = ids('place').filter((c) => !['harbour', 'fort', 'mouth'].includes(c)).concat('water', 'stone', 'oak');
const PLACE_MODS = ids('adj', 'beast').concat('iron', 'gold', 'silver', 'salt', 'sun', 'moon', 'star', 'wind', 'ash', 'snow', 'oak', 'pine', 'reed', 'rose', 'apple', 'king', 'stone', 'fire', 'sand', 'raven', 'grain');
const PERSON_HEADS = ids('beast', 'thing').concat('friend', 'light', 'flame', 'star', 'dawn', 'peace', 'glory', 'hope', 'joy', 'wisdom', 'rose', 'oak', 'storm', 'wind', 'song');
const PERSON_MODS = ['bright', 'fair', 'swift', 'great', 'golden', 'wild', 'holy', 'iron', 'gold', 'silver', 'sun', 'moon', 'star', 'storm', 'wolf', 'bear', 'eagle', 'raven', 'first', 'high', 'dawn', 'fire', 'still', 'white', 'red', 'old', 'deep', 'far'];
const PEOPLE_ROOTS = ['hill', 'mountain', 'river', 'lake', 'sea', 'shore', 'island', 'vale', 'field', 'wood', 'marsh', 'rock', 'sun', 'moon', 'star', 'wind', 'snow', 'sand', 'oak', 'horse', 'wolf', 'bear', 'eagle', 'raven', 'stag', 'iron', 'salt', 'red', 'white', 'high', 'free', 'first', 'old', 'grey', 'wild'].filter((c) => BY_ID[c]);
const REALM_ROOTS = ['iron', 'gold', 'silver', 'sun', 'moon', 'star', 'wolf', 'bear', 'eagle', 'stag', 'lion', 'horse', 'river', 'mountain', 'sea', 'oak', 'rose', 'crown', 'king', 'high', 'red', 'white', 'golden', 'green', 'far', 'old', 'great'];
const HOUSE_HEADS = ['shield', 'spear', 'sword', 'crown', 'hand', 'heart', 'ring', 'bow', 'hammer', 'wolf', 'bear', 'stag', 'boar', 'hawk', 'raven', 'eagle', 'lion', 'swan', 'serpent', 'oak', 'stone', 'rose', 'star', 'flame'];
const HOUSE_MODS = ['iron', 'gold', 'silver', 'red', 'white', 'black', 'grey', 'bright', 'high', 'old', 'swift', 'golden', 'still', 'wild', 'great', 'stone', 'fire', 'storm', 'sun', 'moon'];
const HOLY_HEADS = ['light', 'flame', 'truth', 'word', 'spirit', 'way', 'god', 'dawn', 'star', 'sun', 'peace', 'wisdom'];
const HOLY_MODS = ['holy', 'bright', 'first', 'high', 'hidden', 'silent', 'golden', 'white', 'old', 'great', 'still', 'far'];
const WILD: Record<string, { heads: string[]; mods: string[] }> = {
  sea: { heads: ['sea', 'water', 'bay'], mods: ['grey', 'deep', 'still', 'cold', 'warm', 'great', 'wild', 'dark', 'bright', 'far', 'silent', 'green', 'salt', 'storm', 'swan', 'serpent', 'fish'] },
  peak: { heads: ['mountain', 'height', 'rock', 'tower'], mods: ['white', 'grey', 'high', 'cold', 'old', 'great', 'eagle', 'storm', 'snow', 'sky', 'star', 'iron', 'red', 'black', 'silent'] },
  desert: { heads: ['sand', 'field', 'heath'], mods: ['red', 'white', 'golden', 'far', 'still', 'great', 'sun', 'salt', 'silent', 'wild', 'serpent', 'ash'] },
  forest: { heads: ['wood', 'oak', 'pine'], mods: ['dark', 'deep', 'old', 'green', 'wild', 'still', 'hidden', 'black', 'wolf', 'stag', 'bear', 'raven', 'silent', 'great'] },
  river: { heads: ['river', 'water', 'mouth'], mods: ['swift', 'broad', 'long', 'reed', 'cold', 'green', 'deep', 'swan', 'fish', 'silver', 'grey', 'still', 'salt'] },
};

/** Words that must never come out as part of a name. Checked on the written form, spaces removed. */
const BANNED = ['fuck', 'shit', 'cunt', 'nigg', 'nigr', 'fag', 'rape', 'cock', 'dick', 'slut', 'whore', 'twat', 'piss', 'anus', 'penis', 'kike', 'spic', 'chink', 'wank', 'bitch', 'porn', 'jizz', 'tit', 'cum', 'nazi', 'hitler', 'kkk', 'puta', 'kurw', 'merd', 'scheis', 'arse', 'bum', 'poo', 'fart', 'butt', 'dumb', 'gay', 'homo', 'retard', 'sex', 'nob'];

// ---- sounds ----

const VOWEL = 'aeiou';
const isV = (ch: string | undefined): boolean => !!ch && VOWEL.includes(ch);
/** Sounds that may close a syllable before another consonant. */
const SONOR = 'lrnmsNSzT';

interface Family {
  name: string;
  feel: string;
  on: string; // onset consonants, space separated, in sound spelling
  cl: string; // word-initial clusters
  co: string; // codas
  fin: string; // word-final two-consonant codas
  vo: string; // vowels and diphthongs
  coda: number;
  cluster: number;
  bare: number;
  dem: string;
  fem: string;
  masc: string;
  realm: string;
}

const FAMILIES: Family[] = [
  { name: 'flowing', feel: 'soft and flowing', on: 'l m n s T r v f y h', cl: 'Tr', co: 'n l r s T', fin: '', vo: 'a e i o ae ia ai', coda: 0.3, cluster: 0.05, bare: 0.2, dem: 'i', fem: 'iel a e', masc: 'or on ', realm: 'ia' },
  { name: 'hard', feel: 'hard and heavy', on: 'k d g r b t K m n', cl: 'dr gr br kr tr Tr', co: 'k r g m n d l', fin: 'rk ld nd rn rd', vo: 'a o u e', coda: 0.6, cluster: 0.25, bare: 0.05, dem: 'ar', fem: 'a', masc: ' in ur', realm: 'or' },
  { name: 'desert', feel: 'bright and clipped', on: 'S t z k h n y m d K', cl: '', co: 'r S m t n z', fin: '', vo: 'a i u ai', coda: 0.45, cluster: 0, bare: 0.12, dem: 'i', fem: 'a ah', masc: ' im ir', realm: 'an' },
  { name: 'old-island', feel: 'lilting', on: 'f p w k h s t b g d', cl: 'tr gw br pr', co: 'n s d T l', fin: 'nd ld', vo: 'e y a o ei ou', coda: 0.45, cluster: 0.15, bare: 0.1, dem: 'en', fem: 'wen yn a', masc: ' ric ald', realm: 'ed' },
  { name: 'steppe-forest', feel: 'firm and full of hissing sounds', on: 'z v b d m k r s n S C', cl: 'dr st vl zv br sv', co: 'v n r l m S', fin: 'sk st', vo: 'a o i e u', coda: 0.4, cluster: 0.2, bare: 0.05, dem: 'an', fem: 'a ka ila', masc: ' an ko', realm: 'ia' },
  { name: 'islander', feel: 'open and vowel-rich', on: 'k h l m n p t w', cl: '', co: 'n', fin: '', vo: 'a e i o u ai ao', coda: 0.04, cluster: 0, bare: 0.18, dem: 'a', fem: 'ani a', masc: 'o u', realm: 'nui' },
  { name: 'measured', feel: 'measured and clear', on: 'k l m p s t v d n', cl: 'fl pr tr kl', co: 's n r l', fin: 'nt', vo: 'a e i o u au', coda: 0.35, cluster: 0.12, bare: 0.12, dem: 'an', fem: 'a ia ina', masc: 'us ius o', realm: 'ia' },
  { name: 'northern', feel: 'rough and windy', on: 'h s T b f g t r y v', cl: 'sk st sv Tr', co: 'r n g l f', fin: 'ld rn lf rd', vo: 'a o i ei au y', coda: 0.5, cluster: 0.2, bare: 0.08, dem: 'ir', fem: 'a hild dis', masc: 'ar ulf ', realm: 'heim' },
  { name: 'eastern', feel: 'quick and tonal-sounding', on: 'S C z t k l m n h y w', cl: '', co: 'n N', fin: '', vo: 'a i o u ia ao ei', coda: 0.4, cluster: 0, bare: 0.1, dem: 'en', fem: 'mei a', masc: ' an', realm: 'en' },
  { name: 'plains', feel: 'round and rolling', on: 't k b s K y m C d g', cl: '', co: 'r n t k l z', fin: '', vo: 'a u i o e', coda: 0.5, cluster: 0, bare: 0.1, dem: 'ai', fem: 'ai a', masc: ' ek ur', realm: 'stan' },
];
// 'y' in a vowel list is a written vowel; in sound spelling it is "i".
const vowelsOf = (f: Family): string[] => f.vo.split(' ').map((v) => v.replace(/y/g, 'i'));
const list = (s: string): string[] => (s ? s.split(' ') : []);

export interface Spelling {
  S: string; C: string; K: string; J: string; y: string;
  /** Write k as c before a, o, u and consonants. */
  kc: boolean;
  /** Write a final i as y. */
  iy: boolean;
}

export interface Language {
  /** What it was keyed by. */
  key: string;
  /** Sound family it began in (an index into the families). */
  family: number;
  on: string[];
  cl: string[];
  co: string[];
  fin: string[];
  vo: string[];
  coda: number;
  cluster: number;
  bare: number;
  /** Sound changes since the first language of its line, as rule ids, in order. */
  changes: number[];
  spell: Spelling;
  /** Root words by concept id, in sound spelling. */
  lex: Record<string, string>;
  /** Endings: for a people's name, for women's and men's names, for a realm. */
  dem: string;
  fem: string[];
  masc: string[];
  realm: string;
  /** Joins a vowel to a vowel. */
  link: string;
  /** True if the modifier comes after the head ("ford old"). */
  headFirst: boolean;
  /** Share of place and house names written as two words. */
  space: number;
}

/** A name with its meaning. `word` is the part in the language; `name` may wrap it in English. */
export interface Named {
  name: string;
  word: string;
  meaning: string;
  parts: { word: string; meaning: string }[];
}

const pick = <T>(xs: T[], ...k: (string | number)[]): T => xs[keyedInt(xs.length, ...k)];

/** `n` different entries of `pool`, by key; earlier entries are a little likelier. */
function some(pool: string[], n: number, key: string): string[] {
  const order = pool.map((p, i) => ({ p, r: keyed('lang-pick', key, p) * (1 + i * 0.06) }));
  order.sort((a, b) => a.r - b.r || (a.p < b.p ? -1 : 1));
  return order.slice(0, Math.min(n, pool.length)).map((o) => o.p);
}

// ---- spelling ----

/** The written form of a word in sound spelling. */
export function spell(lang: Language, w: string): string {
  const sp = lang.spell;
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const ch = w[i], next = w[i + 1];
    switch (ch) {
      case 'S': out += sp.S; break;
      case 'C': out += sp.C; break;
      case 'K': out += sp.K; break;
      case 'T': out += 'th'; break;
      case 'J': out += sp.J; break;
      case 'N': out += 'ng'; break;
      case 'y': out += sp.y; break;
      case 'k': out += sp.kc && next !== 'e' && next !== 'i' && next !== 'y' ? 'c' : 'k'; break;
      case 'i': out += sp.iy && i === w.length - 1 && i > 0 && !isV(w[i - 1]) && w[i - 1] !== 'y' ? 'y' : 'i'; break;
      default: out += ch;
    }
  }
  return out;
}

/** Words that would read as English inside a name ("Lera The"), so a made word never is one. */
const ENGLISH_SMALL = new Set(['the', 'of', 'and', 'a', 'an', 'to', 'in', 'on', 'at', 'by', 'or', 'is', 'it', 'as', 'be', 'no', 'so', 'he', 'she', 'we', 'me', 'my', 'us', 'up']);

export const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const banned = (written: string): boolean => {
  const w = written.toLowerCase().replace(/[^a-z]/g, '');
  return BANNED.some((b) => w.includes(b));
};

// ---- shape rules ----

const syllables = (w: string): number => (w.match(/[aeiou]+/g) ?? []).length;

/**
 * Make a word follow the language's shape: no doubled letters, no more than two consonants in a
 * row inside a word, only allowed openings and endings, and no vowels piled up.
 */
function tidy(lang: Language, w: string): string {
  // Assimilate n before p and b; collapse doubled letters.
  w = w.replace(/n(?=[pb])/g, 'm').replace(/(.)\1+/g, '$1');
  const diph = new Set(lang.vo.filter((v) => v.length === 2));
  let out = '';
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    const prev = out[out.length - 1];
    if (isV(ch) && isV(prev)) {
      const prev2 = out[out.length - 2];
      if (diph.has(prev + ch) && !isV(prev2)) out += ch;
      else if (isV(prev2)) continue; // three vowels: drop
      else out += lang.link + ch;
      continue;
    }
    out += ch;
  }
  w = out;
  // Consonant runs inside the word: keep at most two, and the first of two must be one that can close a syllable.
  w = w.replace(/[^aeiou]{2,}/g, (run, at: number) => {
    const start = at === 0, end = at + run.length === w.length;
    if (start) {
      if (run.length === 2 && lang.cl.includes(run)) return run;
      return run.length >= 2 && lang.cl.includes(run.slice(-2)) ? run.slice(-2) : run.slice(-1);
    }
    if (end) return run.length === 2 && lang.fin.includes(run) ? run : run[0] === 'h' || run[0] === 'w' || run[0] === 'y' ? run.slice(1, 2) : run[0];
    const last2 = run.slice(-2);
    if (run.length >= 3 && lang.cl.includes(last2) && SONOR.includes(run[0])) return run[0] + last2;
    const a = run[run.length - 2], b = run[run.length - 1];
    if (SONOR.includes(a) && b !== 'h' && !(a === b)) return a + b;
    return b;
  });
  // A word may not end in a sound the language does not close words with.
  const last = w[w.length - 1];
  if (last && !isV(last) && !lang.co.includes(last) && !lang.fin.some((f) => w.endsWith(f))) w = w.slice(0, -1);
  if (w && !isV(w[0]) && w.length > 1 && !isV(w[1])) {
    if (!lang.cl.includes(w.slice(0, 2))) w = w.slice(1);
  }
  return w;
}

// ---- sound changes ----

interface Change {
  says: string;
  run(w: string): string;
}

const between = (re: string, to: string) => (w: string) => w.replace(new RegExp(`(?<=[aeiou])${re}(?=[aeiou])`, 'g'), to);
/** Sound changes a daughter language may go through. Each says, in plain words, what it did. */
export const CHANGES: Change[] = [
  { says: 'p, t and k between vowels became b, d and g', run: (w) => between('p', 'b')(between('t', 'd')(between('k', 'g')(w))) },
  { says: 'a final vowel was lost in longer words', run: (w) => (syllables(w) > 1 && isV(w[w.length - 1]) && !isV(w[w.length - 2]) ? w.slice(0, -1) : w) },
  { says: 'a moved towards e', run: (w) => w.replace(/a(?![iuoe])/g, (m, at: number) => (at % 2 ? 'e' : m)) },
  { says: 'o rose to u', run: (w) => w.replace(/o(?!u)/g, 'u') },
  { says: 'th became t', run: (w) => w.replace(/T/g, 't') },
  { says: 'th became s', run: (w) => w.replace(/T/g, 's') },
  { says: 'k became ch before e and i', run: (w) => w.replace(/k(?=[ei])/g, 'C') },
  { says: 's became sh before i', run: (w) => w.replace(/s(?=i)/g, 'S') },
  { says: 'l became r', run: (w) => w.replace(/l/g, 'r') },
  { says: 'r became l', run: (w) => w.replace(/r/g, 'l') },
  { says: 'a final n became m', run: (w) => w.replace(/n$/, 'm') },
  { says: 'v became b, and w became v', run: (w) => w.replace(/v/g, 'b').replace(/w/g, 'v') },
  { says: 'ai, au and ei became e, o and i', run: (w) => w.replace(/ai/g, 'e').replace(/au/g, 'o').replace(/ei/g, 'i') },
  { says: 'b and d between vowels softened to v and th', run: (w) => between('d', 'T')(between('b', 'v')(w)) },
  { says: 'an opening h fell silent', run: (w) => (w[0] === 'h' && w.length > 2 ? w.slice(1) : w) },
  { says: 'e and i before a final consonant opened to a', run: (w) => w.replace(/[ei](?=[^aeiou]$)/, 'a') },
  { says: 'k became kh after a vowel', run: (w) => w.replace(/(?<=[aeiou])k/g, 'K') },
  { says: 'a final vowel became a', run: (w) => w.replace(/(?<=[^aeiou])[eiou]$/, 'a') },
];

function applyChanges(lang: Language, w: string, changes: number[]): string {
  for (const c of changes) {
    const next = tidy(lang, CHANGES[c].run(w));
    // A change never wipes out a word.
    if (next.length >= 2 && syllables(next) > 0) w = next;
  }
  return w;
}

// ---- making words ----

/** A fresh word of `syl` syllables in the language's own first sound (before any sound change). */
function coinRaw(lang: Language, key: string, syl: number): string {
  let w = '';
  for (let i = 0; i < syl; i++) {
    const r = keyed('coin-on', key, i);
    let on = '';
    if (i === 0 && r < lang.bare) on = '';
    else if (i === 0 && lang.cl.length && r < lang.bare + lang.cluster) on = pick(lang.cl, 'coin-cl', key);
    else on = pick(lang.on, 'coin-c', key, i);
    // Plain vowels are much commoner than diphthongs.
    const plain = lang.vo.filter((v) => v.length === 1);
    const vo = keyed('coin-vd', key, i) < 0.78 && plain.length ? pick(plain, 'coin-v', key, i) : pick(lang.vo, 'coin-v', key, i);
    const last = i === syl - 1;
    const closes = keyed('coin-coda', key, i) < lang.coda * (last ? 1 : 0.6);
    const co = closes ? (last && lang.fin.length && keyed('coin-fin', key) < 0.25 ? pick(lang.fin, 'coin-f', key) : pick(lang.co, 'coin-co', key, i)) : '';
    w += on + vo + co;
  }
  return tidy(lang, w);
}

function coin(lang: Language, key: string, syl: number): string {
  for (let t = 0; t < 8; t++) {
    const k = t ? `${key}~${t}` : key;
    const w = applyChanges(lang, coinRaw(lang, k, syl), lang.changes);
    if (w.length >= 2 && !banned(spell(lang, w))) return w;
  }
  return applyChanges(lang, coinRaw(lang, key, syl), lang.changes);
}

const sylFor = (lang: Language, concept: string): number => (keyed('lex-syl', lang.key, concept) < 0.62 ? 1 : 2);

function spellingFor(f: Family, key: string): Spelling {
  const S = pick(f.name === 'northern' || f.name === 'hard' ? ['sh', 'sch', 'sj'] : ['sh', 'sh', 'sz', 'ch'], 'sp-S', key);
  const K = pick(['kh', 'kh', 'gh', 'ch'], 'sp-K', key);
  const C = S === 'ch' || K === 'ch' ? pick(['tch', 'tsh', 'c'], 'sp-C', key) : pick(['ch', 'ch', 'tch'], 'sp-C', key);
  const J = pick(['j', 'dj', 'j'], 'sp-J', key);
  const y = J === 'j' ? 'y' : pick(['y', 'j'], 'sp-y', key);
  return { S, C, K, J, y, kc: keyed('sp-kc', key) < (f.name === 'measured' ? 0.85 : 0.3), iy: keyed('sp-iy', key) < 0.3 };
}

/** A fresh language, keyed by anything that names its people. */
export function makeLanguage(key: string): Language {
  const fi = keyedInt(FAMILIES.length, 'lang-family', key);
  const f = FAMILIES[fi];
  const lang: Language = {
    key, family: fi,
    on: some(list(f.on), 7 + keyedInt(3, 'lang-non', key), key + '|on'),
    cl: some(list(f.cl), 1 + keyedInt(3, 'lang-ncl', key), key + '|cl'),
    co: some(list(f.co), 3 + keyedInt(3, 'lang-nco', key), key + '|co'),
    fin: some(list(f.fin), 2, key + '|fin'),
    vo: some(vowelsOf(f), 4 + keyedInt(2, 'lang-nvo', key), key + '|vo'),
    coda: f.coda * (0.75 + 0.5 * keyed('lang-coda', key)),
    cluster: f.cluster * (0.5 + keyed('lang-cluster', key)),
    bare: f.bare,
    changes: [],
    spell: spellingFor(f, key),
    lex: {},
    dem: '', fem: [], masc: [], realm: '',
    link: '',
    headFirst: keyed('lang-head', key) < 0.3,
    space: keyed('lang-space', key) < 0.35 ? 0.25 + 0.3 * keyed('lang-space-n', key) : 0,
  };
  // Every language has at least the plain vowels a and i or e, so words never run out of vowels.
  if (!lang.vo.some((v) => v.length === 1)) lang.vo.push('a');
  lang.link = pick(lang.co.filter((c) => 'nlr'.includes(c)).concat(lang.on.filter((c) => 'nlrv'.includes(c))).concat(['n']), 'lang-link', key);
  lang.dem = tidy(lang, f.dem);
  lang.fem = list(f.fem).map((e) => tidy(lang, e.replace(/y/g, 'i')));
  lang.masc = f.masc.split(' ').map((e) => tidy(lang, e));
  lang.realm = tidy(lang, f.realm);
  for (const c of CONCEPTS) lang.lex[c.id] = coin(lang, `${key}|${c.id}`, sylFor(lang, c.id));
  dedupe(lang);
  return lang;
}

/** Two concepts should not share one word. */
function dedupe(lang: Language): void {
  const seen = new Set<string>();
  for (const c of CONCEPTS) {
    let w = lang.lex[c.id];
    for (let t = 1; seen.has(w) && t < 10; t++) w = coin(lang, `${lang.key}|${c.id}|${t}`, sylFor(lang, c.id) + (t > 4 ? 1 : 0));
    lang.lex[c.id] = w;
    seen.add(w);
  }
}

/**
 * A daughter language: the parent's words after two or three sound changes of its own, with about
 * one word in eight replaced by a new coinage, and now and then a spelling habit changed.
 */
export function driftLanguage(parent: Language, key: string): Language {
  const fresh: number[] = [];
  const n = 2 + keyedInt(2, 'drift-n', key);
  for (let i = 0; fresh.length < n && i < 12; i++) {
    const c = keyedInt(CHANGES.length, 'drift-change', key, i);
    if (!fresh.includes(c) && !parent.changes.includes(c)) fresh.push(c);
  }
  const f = FAMILIES[parent.family];
  const lang: Language = {
    ...parent,
    key,
    on: parent.on.slice(), cl: parent.cl.slice(), co: parent.co.slice(), fin: parent.fin.slice(), vo: parent.vo.slice(),
    changes: parent.changes.concat(fresh),
    spell: keyed('drift-spell', key) < 0.35 ? { ...parent.spell, ...pickSpellChange(f, key) } : { ...parent.spell },
    lex: {},
    fem: [], masc: [],
    headFirst: keyed('drift-head', key) < 0.1 ? !parent.headFirst : parent.headFirst,
  };
  // The sound changes may bring sounds that may now end words.
  for (const c of fresh) for (const co of parent.co) {
    const after = CHANGES[c].run('a' + co);
    const last = after[after.length - 1];
    if (!isV(last) && !lang.co.includes(last)) lang.co.push(last);
  }
  const moved = (w: string): string => applyChanges(lang, w, fresh);
  for (const c of CONCEPTS) {
    lang.lex[c.id] = keyed('drift-new', key, c.id) < 0.12 ? coin(lang, `${key}|${c.id}`, sylFor(lang, c.id)) : moved(parent.lex[c.id]);
  }
  const affix = (e: string): string => (e ? tidy(lang, fresh.reduce((w, c) => CHANGES[c].run(w), e)) || e : e);
  lang.dem = affix(parent.dem);
  lang.fem = parent.fem.map(affix);
  lang.masc = parent.masc.map(affix);
  lang.realm = affix(parent.realm);
  dedupe(lang);
  return lang;
}

function pickSpellChange(f: Family, key: string): Partial<Spelling> {
  const s = spellingFor(f, key + '|re');
  switch (keyedInt(4, 'drift-spell-which', key)) {
    case 0: return { S: s.S, C: s.C };
    case 1: return { kc: s.kc };
    case 2: return { iy: s.iy };
    default: return { K: s.K, C: s.C };
  }
}

// ---- names ----

const word = (lang: Language, concept: string): string => lang.lex[concept];

/** First syllable of a word, with the consonant that follows it, for the front of a compound. */
function clip(w: string): string {
  const m = w.match(/^[^aeiou]*[aeiou]+[^aeiou]?/);
  return m ? m[0] : w;
}

function compound(lang: Language, mod: string, head: string): string {
  let a = word(lang, mod), b = word(lang, head);
  if (syllables(a) + syllables(b) > 3) a = clip(a);
  return lang.headFirst ? tidy(lang, b + a) : tidy(lang, a + b);
}

/** The front of both roots, in the language's order: short enough for an ending, and still both words. */
function clipBoth(lang: Language, mod: string, head: string): string {
  const a = clip(word(lang, mod)), b = clip(word(lang, head));
  return tidy(lang, lang.headFirst ? b + a : a + b);
}

/** Written form, capitalised. Two-word names keep each part capitalised: "Tor Velan". */
function written(lang: Language, parts: string[]): string {
  return parts.map((p) => cap(spell(lang, p))).join(' ');
}

const gloss = (c: string): string => c;

function made(name: string, wordForm: string, meaning: string, parts: { word: string; meaning: string }[]): Named {
  return { name, word: wordForm, meaning, parts };
}

/** Try keys until a name is clean and not too long. */
function clean(lang: Language, key: string, make: (k: string, last: boolean) => Named | null): Named {
  let last: Named | null = null;
  for (let t = 0; t < 8; t++) {
    const n = make(t ? `${key}#${t}` : key, t === 7);
    if (!n) continue;
    last = n;
    const words = n.word.split(' ');
    if (!banned(n.word) && words.every((w) => w.length <= 10 && !ENGLISH_SMALL.has(w.toLowerCase())) && n.word.length <= 16 && n.word.replace(/ /g, '').length >= 3) return n;
  }
  return last!;
}

/** A two-root name: modifier and head, as one word or (in some languages) two. */
function twoRoots(lang: Language, key: string, mod: string, head: string, spaced: boolean): Named {
  const meaning = `${gloss(mod)} ${gloss(head)}`;
  const parts = [
    { word: cap(spell(lang, word(lang, mod))), meaning: mod },
    { word: cap(spell(lang, word(lang, head))), meaning: head },
  ];
  if (spaced) {
    const ws = lang.headFirst ? [word(lang, head), word(lang, mod)] : [word(lang, mod), word(lang, head)];
    const w = written(lang, ws);
    return made(w, w, meaning, parts);
  }
  const w = written(lang, [compound(lang, mod, head)]);
  return made(w, w, meaning, parts);
}

/** A place name: "Torvelan", 'old ford'. */
export function placeName(lang: Language, key: string): Named {
  return clean(lang, key, (k) => {
    let head = pick(PLACE_HEADS, 'place-head', k);
    let mod = pick(PLACE_MODS, 'place-mod', k);
    if (mod === head) mod = 'old';
    if (BY_ID[mod].cat === 'place' && BY_ID[head].cat !== 'place') [mod, head] = [head, mod];
    return twoRoots(lang, k, mod, head, keyed('place-space', k) < lang.space);
  });
}

/** A given name, with the language's ending for a woman or a man: "Elwena", 'fair swan'. */
export function personName(lang: Language, key: string, female = key.includes('|f|')): Named {
  return clean(lang, key, (k, lastTry) => {
    const head = pick(PERSON_HEADS, 'person-head', k);
    const ends = female ? lang.fem : lang.masc;
    const end = ends.length ? pick(ends, 'person-end', k) : '';
    let single = keyed('person-single', k) < 0.3;
    let mod = pick(PERSON_MODS, 'person-mod', k);
    if (mod === head) mod = 'bright';
    let w = single ? word(lang, head) : compound(lang, mod, head);
    // Too long with its ending: try another pair of roots rather than drop one and keep its meaning.
    if (!single && syllables(w) + syllables(end) > 3) w = clipBoth(lang, mod, head);
    if (!single && syllables(w) + syllables(end) > 3) {
      if (!lastTry) return null;
      single = true;
      w = word(lang, head);
    }
    // A one-root name keeps the front of its root.
    if (syllables(w) + syllables(end) > 3) w = clip(w);
    w = tidy(lang, w + end);
    const parts = (single ? [head] : [mod, head]).map((c) => ({ word: cap(spell(lang, word(lang, c))), meaning: c }));
    const text = cap(spell(lang, w));
    return made(text, text, single ? head : `${mod} ${head}`, parts);
  });
}

const ofThe = (c: string): string => (BY_ID[c]?.mass || BY_ID[c]?.cat === 'abstract' ? c : `the ${c}`);
const isAdj = (c: string): boolean => BY_ID[c]?.cat === 'adj' || c === 'free';

/** What a people call themselves: "Dornar", 'people of the hills'. */
export function peopleName(lang: Language, key: string): Named {
  return clean(lang, key, (k) => {
    const root = pick(PEOPLE_ROOTS, 'people-root', k);
    let r = word(lang, root);
    if (syllables(r) + syllables(lang.dem) > 3) r = clip(r);
    if (syllables(r) < 2 && keyed('people-folk', k) < 0.5 && syllables(lang.dem) < 2) r = tidy(lang, r + clip(word(lang, 'folk')));
    const w = cap(spell(lang, tidy(lang, r + lang.dem)));
    return made(w, w, isAdj(root) ? `the ${root} people` : `people of ${ofThe(root)}`, [
      { word: cap(spell(lang, word(lang, root))), meaning: root },
    ]);
  });
}

/** A realm's own name, for when its capital's name is taken: 'land of iron'. */
export function realmName(lang: Language, key: string): Named {
  return clean(lang, key, (k) => {
    const root = pick(REALM_ROOTS, 'realm-root', k);
    const own = keyed('realm-own', k) < 0.5;
    let r = word(lang, root);
    const end = own ? clip(word(lang, 'land')) : lang.realm;
    if (syllables(r) + syllables(end) > 3) r = clip(r);
    const w = cap(spell(lang, tidy(lang, r + end)));
    return made(w, w, isAdj(root) ? `the ${root} land` : `land of ${ofThe(root)}`, [
      { word: cap(spell(lang, word(lang, root))), meaning: root },
      ...(own ? [{ word: cap(spell(lang, word(lang, 'land'))), meaning: 'land' }] : []),
    ]);
  });
}

/** A house's name, without "House": "Karnath", 'iron shield'. */
export function houseName(lang: Language, key: string): Named {
  return clean(lang, key, (k) => {
    const head = pick(HOUSE_HEADS, 'house-head', k);
    let mod = pick(HOUSE_MODS, 'house-mod', k);
    if (mod === head) mod = 'iron';
    return twoRoots(lang, k, mod, head, false);
  });
}

/** A holy word for a faith's name: 'holy light'. */
export function holyWord(lang: Language, key: string): Named {
  return clean(lang, key, (k) => {
    const head = pick(HOLY_HEADS, 'holy-head', k);
    if (keyed('holy-single', k) < 0.35) {
      const w = written(lang, [word(lang, head)]);
      return made(w, w, head, [{ word: w, meaning: head }]);
    }
    return twoRoots(lang, k, pick(HOLY_MODS, 'holy-mod', k), head, false);
  });
}

/** A word for a sea, peak, desert, forest or river mouth, in the land's oldest tongue. */
export function wildWord(lang: Language, key: string, kind: 'sea' | 'peak' | 'desert' | 'forest' | 'river'): Named {
  const w = WILD[kind];
  return clean(lang, key, (k) => {
    let mod = pick(w.mods, 'wild-mod', k);
    const head = pick(w.heads, 'wild-head', k);
    if (mod === head) mod = 'old';
    return twoRoots(lang, k, mod, head, false);
  });
}

// ---- describing a language ----

export interface LanguageSummary {
  /** How it sounds, in a sentence or two. */
  sound: string;
  /** Consonants and vowels as written. */
  consonants: string[];
  vowels: string[];
  /** Syllable shape, as C and V: "(C)V(C)". */
  syllable: string;
  /** Spelling habits worth knowing. */
  spelling: string[];
  /** Sound changes since the first tongue of its line, oldest first. */
  changes: string[];
  /** Root words with their meanings. */
  words: { word: string; meaning: string }[];
  /** Endings it uses for peoples, women and men. */
  endings: { people: string; women: string[]; men: string[] };
}

const LETTER: Record<string, (l: Language) => string> = {
  S: (l) => l.spell.S, C: (l) => l.spell.C, K: (l) => l.spell.K, T: () => 'th', J: (l) => l.spell.J, N: () => 'ng', y: (l) => l.spell.y, k: (l) => (l.spell.kc ? 'c' : 'k'),
};
const letter = (l: Language, ch: string): string => (LETTER[ch] ? LETTER[ch](l) : ch);

/** A plain description of a language, for its encyclopaedia entry. */
export function describeLanguage(lang: Language, sample = 16): LanguageSummary {
  const f = FAMILIES[lang.family];
  const counts: Record<string, number> = {};
  const vowels: Record<string, number> = {};
  let closed = 0, total = 0;
  for (const c of CONCEPTS) {
    const w = lang.lex[c.id];
    for (const ch of w) if (!isV(ch)) counts[ch] = (counts[ch] ?? 0) + 1;
    for (const v of w.match(/[aeiou]+/g) ?? []) vowels[v] = (vowels[v] ?? 0) + 1;
    total++;
    if (!isV(w[w.length - 1])) closed++;
  }
  const byUse = (o: Record<string, number>) => Object.keys(o).sort((a, b) => o[b] - o[a] || (a < b ? -1 : 1));
  const consonants = byUse(counts).map((c) => letter(lang, c));
  const vowelList = byUse(vowels).filter((v) => v.length <= 2).slice(0, 8).map((v) => spell(lang, v));
  const open = closed / total < 0.35;
  const common = consonants.slice(0, 4);
  let sound = `${cap(f.feel)}. Most words ${open ? 'end in a vowel' : 'end in a consonant'}`;
  sound += lang.cl.length && lang.cluster > 0.05 ? `, and some begin with clusters like ${lang.cl.slice(0, 2).map((c) => spell(lang, c)).join(' and ')}.` : '.';
  sound += ` Common sounds are ${common.slice(0, -1).join(', ')} and ${common[common.length - 1]}.`;
  sound += lang.headFirst ? ' A describing word comes after the word it describes.' : ' A describing word comes before the word it describes.';
  const spelling: string[] = [];
  if (lang.spell.kc) spelling.push('k is written c before a, o and u');
  if (lang.spell.S !== 'sh') spelling.push(`the sh sound is written ${lang.spell.S}`);
  if (lang.spell.K !== 'kh') spelling.push(`the kh sound is written ${lang.spell.K}`);
  if (lang.spell.J !== 'j') spelling.push(`the j sound is written ${lang.spell.J}`);
  if (lang.spell.y === 'j') spelling.push('the y sound is written j');
  if (lang.spell.iy) spelling.push('a final i is written y');
  if (lang.space > 0) spelling.push('place names are often written as two words');
  const order = CONCEPTS.map((c) => c.id).sort((a, b) => keyed('lang-sample', lang.key, a) - keyed('lang-sample', lang.key, b));
  return {
    sound,
    consonants,
    vowels: vowelList,
    syllable: `${lang.bare > 0.1 ? '(C)' : 'C'}${lang.cluster > 0.05 ? '(C)' : ''}V${lang.coda > 0.2 ? '(C)' : lang.coda > 0.02 ? '(n)' : ''}`,
    spelling,
    changes: lang.changes.map((c) => CHANGES[c].says),
    words: order.slice(0, sample).map((c) => ({ word: spell(lang, lang.lex[c]), meaning: c })),
    endings: { people: spell(lang, lang.dem), women: lang.fem.map((e) => spell(lang, e)).filter(Boolean), men: lang.masc.map((e) => spell(lang, e)).filter(Boolean) },
  };
}

/** The word for a concept, written. Undefined for a concept the language has no root for. */
export function wordFor(lang: Language, concept: string): string | undefined {
  return lang.lex[concept] === undefined ? undefined : spell(lang, lang.lex[concept]);
}

/** Every concept a language has a root for, in a fixed order. */
export const CONCEPT_IDS: readonly string[] = CONCEPTS.map((c) => c.id);

/**
 * A name built from one or two roots the caller chooses (by concept id), with an optional ending:
 * for the AI help, which picks the roots while the language does the sounds. Null if a concept is
 * not in the language.
 */
export function composeName(lang: Language, concepts: string[], ending: 'female' | 'male' | 'people' | 'realm' | null = null): Named | null {
  const cs = concepts.slice(0, 2);
  if (!cs.length || cs.some((c) => lang.lex[c] === undefined)) return null;
  let w = cs.length === 1 ? word(lang, cs[0]) : compound(lang, cs[0], cs[1]);
  const end = ending === 'female' ? lang.fem[0] ?? '' : ending === 'male' ? lang.masc.find(Boolean) ?? '' : ending === 'people' ? lang.dem : ending === 'realm' ? lang.realm : '';
  if (end && syllables(w) + syllables(end) > 3) {
    // Keep the front of both roots, so the name still holds both meanings.
    if (cs.length === 1) w = clip(w);
    else w = clipBoth(lang, cs[0], cs[1]);
  }
  w = tidy(lang, w + end);
  const text = cap(spell(lang, w));
  return made(text, text, cs.join(' '), cs.map((c) => ({ word: cap(spell(lang, word(lang, c))), meaning: c })));
}

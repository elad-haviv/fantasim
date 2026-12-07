/**
 * Notable people and their houses: the records, and the small things done to them (a birth, a
 * wedding, a death, a new role, an epithet, a grudge). What people decide to do is in
 * `engine.ts`; this file never draws from anything but the seed and the ids involved.
 */
import { hash3, hashString, keyed, keyedInt } from '@fantasim/core';
import { L, freshNamed, gloss, keyOf, mark, type Ctx } from './ctx';
import { cap, houseName, personName, regnal } from './names';
import type { DeathCause, Family, Grudge, Person, Role, Settlement, State, Trait } from './types';

/** Positions in `Person.traits`. */
export const COURAGE = 0, CUNNING = 1, AMBITION = 2, PIETY = 3, GREED = 4, MERCY = 5, CURIOSITY = 6, CHARISMA = 7;

export const ageOf = (p: Person, year: number): number => year - p.born;
export const alive = (p: Person): boolean => p.died === null && p.faded === null;
export const personOf = (x: Ctx, id: string | null): Person | null => (id ? x.h.people[x.h.index[id].idx] : null);
export const familyOf = (x: Ctx, p: Person): Family => x.h.families[p.fam];
export const she = (p: Person): string => (p.female ? 'she' : 'he');
export const her = (p: Person): string => (p.female ? 'her' : 'his');
export const herself = (p: Person): string => (p.female ? 'her' : 'him');

// ---- making people ----

function addFamily(x: Ctx, founder: Person, year: number, parent: Family | null, origin: Settlement | null): Family {
  const h = x.h;
  const id = 'h:' + founder.id.slice(2);
  const lang = h.cultures[h.index[founder.culture].idx].lang;
  const named = freshNamed(x, 'h:', (k) => {
    const n = houseName(lang, 'h' + k);
    return { ...n, name: `House ${n.name}` };
  }, x.seed + '|' + id);
  gloss(x, id, named, founder.culture);
  const name = named.name;
  const f: Family = {
    id, idx: h.families.length, names: [{ year, name }], founder: founder.id, founded: year, origin: origin ? origin.id : null,
    parent: parent ? parent.id : null, hue: keyed('hue', id), members: [], grudges: [], ended: null, key: keyOf(x, id), living: 0,
  };
  h.families.push(f);
  h.index[id] = { kind: 'family', idx: f.idx };
  return f;
}

export interface NewPerson {
  /** Where they live (and, unless `bornAt` says otherwise, were born). */
  home: Settlement;
  born: number;
  /** The year they enter the record. */
  now: number;
  /** What the id's tag is hashed from: the parent and the child's number, or what raised them up. */
  origin: string;
  female?: boolean;
  father?: Person | null;
  mother?: Person | null;
  /** The house they belong to. Left out, they found one of their own. */
  family?: Family | null;
  marriedIn?: boolean;
  /** Added to the inborn traits: an inventor is curious, a general brave. */
  lift?: Partial<Record<Trait, number>>;
}

const TRAIT_AT: Record<Trait, number> = { courage: 0, cunning: 1, ambition: 2, piety: 3, greed: 4, mercy: 5, curiosity: 6, charisma: 7 };

/** A new tracked person. Null only if the same origin already made one. */
export function addPerson(x: Ctx, o: NewPerson): Person | null {
  const h = x.h, s = o.home;
  let id = '';
  for (let i = 0; i < 4 && (!id || h.index[id]); i++) {
    id = `p:${s.cell}:${o.born}:${(hashString(`${x.seed}|${o.origin}${i ? '~' + i : ''}`) % 46656).toString(36)}`;
  }
  if (h.index[id]) return null;
  const cu = h.cultures[s.culture];
  const female = o.female ?? keyed(x.seed, 'sex', id) < 0.5;
  const father = o.father ?? null, mother = o.mother ?? null;
  // Half the time a child is named for a grandparent, so names run in houses and earn their numbers.
  let given = '';
  if (father || mother) {
    const line = [father, mother].flatMap((q) => (q ? [personOf(x, q.father), personOf(x, q.mother)] : []));
    const namesake = line.filter((g) => g && g.female === female)[keyedInt(2, x.seed, 'namesake-which', id)] ?? null;
    if (namesake && keyed(x.seed, 'namesake', id) < 0.4) given = namesake.given;
  }
  // No two in one household share a name.
  const taken = new Set<string>();
  for (const q of [father, mother]) if (q) {
    taken.add(q.given);
    for (const c of q.children) taken.add(h.people[h.index[c].idx].given);
  }
  if (taken.has(given)) given = '';
  const slot = keyedInt(36, x.seed, 'given', id);
  for (let k = 0; !given || (taken.has(given) && k < 36); k++) given = personName(cu.lang, `${cu.id}|${female ? 'f' : 'm'}|${(slot + k) % 36}`, female).name;
  const traits: number[] = [];
  const key = keyOf(x, id);
  for (let i = 0; i < 8; i++) {
    const own = 50 + ((hash3(key, i, 901, x.seed) + hash3(key, i, 902, x.seed)) / 4294967296 - 1) * 48;
    const mid = father || mother ? ((father ? father.traits[i] : 50) + (mother ? mother.traits[i] : 50)) / 2 : own;
    traits.push(father || mother ? 50 + 0.6 * (mid - 50) + 0.85 * (own - 50) : own);
  }
  if (o.lift) for (const k of Object.keys(o.lift) as Trait[]) traits[TRAIT_AT[k]] += o.lift[k]!;
  for (let i = 0; i < 8; i++) traits[i] = Math.max(1, Math.min(99, Math.round(traits[i])));
  // One child in ten does not grow up. The rest live to between forty and ninety.
  const u = keyed(x.seed, 'life', id);
  let dies = o.born + 40 + Math.floor(50 * Math.pow(u, 0.9));
  if (o.born === o.now && keyed(x.seed, 'frail', id) < 0.1) dies = o.born + 1 + keyedInt(12, x.seed, 'frail-age', id);
  if (dies <= o.now + 1) dies = o.now + 2 + keyedInt(9, x.seed, 'late', id);
  const p: Person = {
    id, idx: h.people.length, given, names: [{ year: o.born, name: given }], female, born: o.born, bornAt: o.born === o.now ? s.id : null,
    cell: s.cell, died: null, cause: null, faded: null, family: '', marriedIn: !!o.marriedIn,
    father: father ? father.id : null, mother: mother ? mother.id : null, spouses: [], weds: [], children: [],
    culture: cu.id, faith: s.faith >= 0 ? h.faiths[s.faith].id : null, homeT: [o.now, s.idx], traits, roles: [], epithet: null, epithetYear: null,
    key, styled: given, dies, home: s.idx, spouse: -1, fam: -1, rules: -1, leads: -1, line: false,
    want: 2 + keyedInt(3, x.seed, 'want', id), deeds: {},
  };
  h.people.push(p);
  h.index[id] = { kind: 'person', idx: p.idx };
  const fam = o.family ?? addFamily(x, p, o.now, null, s);
  joinFamily(x, p, fam);
  if (father) father.children.push(id);
  if (mother) mother.children.push(id);
  h.live.living.push(p.idx);
  return p;
}

function joinFamily(x: Ctx, p: Person, fam: Family): void {
  p.family = fam.id;
  p.fam = fam.idx;
  fam.members.push(p.id);
  fam.living++;
  fam.ended = null;
}

/** A passed-over heir who goes their own way founds a cadet house: their children are counted in it, their forebears stay where they were. */
export function cadetHouse(x: Ctx, p: Person, year: number, origin: Settlement | null): Family {
  const old = familyOf(x, p);
  if (old.founder === p.id) return old;
  const h = x.h;
  // The founder's own id names the old house only if they founded it, so a cadet house's id cannot clash.
  const fam = addFamily(x, p, year, old, origin);
  const move = (q: Person) => {
    old.living -= alive(q) ? 1 : 0;
    const i = old.members.indexOf(q.id);
    if (i >= 0 && q !== p) old.members.splice(i, 1);
    q.family = fam.id;
    q.fam = fam.idx;
    fam.members.push(q.id);
    fam.living += alive(q) ? 1 : 0;
  };
  // Their spouse and descendants go with them; they themselves stay listed in the old house too, as the link between the two.
  const queue = [p];
  for (let i = 0; i < queue.length; i++) {
    const q = queue[i];
    move(q);
    for (const sid of q.spouses) {
      const sp = h.people[h.index[sid].idx];
      if (sp.marriedIn && sp.fam === old.idx) move(sp);
    }
    for (const cid of q.children) {
      const c = h.people[h.index[cid].idx];
      if (c.fam === old.idx) queue.push(c);
    }
  }
  if (old.living <= 0 && old.ended === null) old.ended = year;
  return fam;
}

// ---- small changes ----

export function setHome(p: Person, s: number, year: number): void {
  if (p.home === s) return;
  p.home = s;
  mark(p.homeT, year, s);
}

export function startRole(p: Person, role: Role, year: number, of: string | null): void {
  for (const r of p.roles) if (r.role === role && r.to === null && r.of === of) return;
  p.roles.push({ role, from: year, to: null, of });
}
export function endRole(p: Person, role: Role, year: number, end?: 'died' | 'deposed' | 'fell' | 'killed'): void {
  for (const r of p.roles) if (r.role === role && r.to === null) {
    r.to = year;
    if (end) r.end = end;
  }
}

function rename(p: Person, year: number): void {
  const name = p.epithet ? `${p.styled} ${p.epithet}` : p.styled;
  const last = p.names[p.names.length - 1];
  if (last.name === name) return;
  if (last.year >= year) last.name = name;
  else p.names.push({ year, name });
}

/** A ruler's name gets its number: the second Asha to rule a realm is Asha II. */
export function crownName(p: Person, st: State, year: number): void {
  const count = (st.regnal[p.given] = (st.regnal[p.given] ?? 0) + 1);
  // Someone who has ruled elsewhere keeps the number they earned there.
  if (p.styled === p.given) p.styled = p.given + regnal(count);
  rename(p, year);
}

const EPITHETS: Record<string, string[]> = {
  revolt: ['Chainbreaker', 'the Liberator', 'the Defiant'],
  sack: ['the Cruel', 'the Butcher', 'the Terrible', 'Townburner'],
  conquest: ['the Conqueror', 'the Hammer', 'the Victorious'],
  empire: ['the Great', 'the Magnificent'],
  defended: ['the Unbroken', 'the Steadfast', 'Ironside'],
  usurper: ['the Usurper', 'the Bold', 'the Upstart'],
  kinslayer: ['Kinslayer', 'the Accursed'],
  restored: ['the Restorer', 'the Returned', 'the Avenger'],
  old: ['the Old', 'the Long-Lived', 'the Ancient'],
  good: ['the Good', 'the Just', 'the Peaceful', 'the Beloved'],
  peace: ['the Peacemaker', 'the Mild'],
  lost: ['the Unready', 'the Luckless', 'the Landless'],
  faith: ['the Pious', 'the Holy', 'the Devout'],
  prophet: ['the Prophet', 'the Seer', 'the Enlightened'],
  law: ['the Lawgiver', 'the Scribe-King'],
  builder: ['the Builder', 'the Magnificent'],
  wise: ['the Wise', 'the Clever', 'the Far-Seeing', 'the Curious', 'the Maker', 'the Patient', 'the Thinker'],
  explorer: ['the Navigator', 'Far-Sailor', 'the Wanderer'],
  founder: ['the Founder', 'the Wanderer', 'the Pathfinder'],
  general: ['the Lion', 'the Shield', 'the Unbeaten'],
  exile: ['the Exile', 'the Landless'],
  child: ['the Child', 'the Young'],
};

/**
 * Give a person an epithet for a kind of deed, if they have none yet. It joins their name from
 * the next year on. Returns a short sentence to end the deed's entry with, or '' if nothing was given.
 */
export function giveEpithet(x: Ctx, p: Person, year: number, deed: keyof typeof EPITHETS, chance = 1): string {
  if (p.epithet || !alive(p) || keyed(x.seed, 'epithet?', p.id, deed) >= chance) return '';
  const pool = EPITHETS[deed];
  const start = keyedInt(pool.length, x.seed, 'epithet', p.id, deed);
  // Not the name a namesake of the same house already bears.
  const borne = new Set<string>();
  for (const id of familyOf(x, p).members) {
    const q = x.h.people[x.h.index[id].idx];
    if (q.epithet && q.given === p.given) borne.add(q.epithet);
  }
  let e = pool[start];
  for (let k = 1; k < pool.length && borne.has(e); k++) e = pool[(start + k) % pool.length];
  if (borne.has(e)) return '';
  if (e === 'the Scribe-King' && p.female) e = 'the Lawgiver';
  p.epithet = e;
  p.epithetYear = year;
  rename(p, year + 1);
  const how = keyedInt(3, x.seed, 'epithet-form', p.id);
  // The name is written as an id, like every other name in the chronicle, so a rename lock reaches this sentence too.
  const who = L(p.id);
  return how === 0 ? ` After that ${she(p)} was called ${who} ${e}.` : how === 1 ? ` People named ${herself(p)} ${who} ${e} for it.` : ` ${cap(she(p))} is remembered as ${who} ${e}.`;
}

export const deed = (p: Person, key: string): number => (p.deeds[key] = (p.deeds[key] ?? 0) + 1);

export function wed(a: Person, b: Person, year: number): void {
  a.spouses.push(b.id);
  b.spouses.push(a.id);
  a.weds.push(year);
  b.weds.push(year);
  a.spouse = b.idx;
  b.spouse = a.idx;
}

/** A husband or wife from among the uncounted: tracked from now on, as one who married into the house. */
export function commonerSpouse(x: Ctx, p: Person, year: number): Person | null {
  const s = x.h.settlements[p.home];
  const a = Math.max(17, Math.min(ageOf(p, year) - 2 + keyedInt(5, x.seed, 'spouse-age', p.id, year), 30));
  const sp = addPerson(x, { home: s, born: year - a, now: year, origin: `spouse|${p.id}|${year}`, female: !p.female, family: familyOf(x, p), marriedIn: true });
  if (sp) wed(p, sp, year);
  return sp;
}

function unlink(x: Ctx, p: Person, year: number): void {
  const h = x.h;
  for (const r of p.roles) if (r.to === null && r.role !== 'ruler') r.to = year;
  if (p.spouse >= 0) {
    h.people[p.spouse].spouse = -1;
    p.spouse = -1;
  }
  if (p.leads >= 0) {
    if (h.settlements[p.leads].leader === p.idx) h.settlements[p.leads].leader = -1;
    p.leads = -1;
  }
  const fam = h.families[p.fam];
  if (--fam.living <= 0 && fam.ended === null) fam.ended = year;
}

/** A death. The ruler's role is closed by whoever handles the succession. */
export function die(x: Ctx, p: Person, year: number, cause: DeathCause): void {
  if (!alive(p)) return;
  p.died = year;
  p.cause = cause;
  unlink(x, p, year);
}

/** The chronicle loses sight of a minor line: the person lives on, uncounted. */
export function fade(x: Ctx, p: Person, year: number): void {
  if (!alive(p) || p.rules >= 0) return;
  p.faded = year;
  unlink(x, p, year);
}

// ---- kin ----

export function childrenOf(x: Ctx, p: Person): Person[] {
  const h = x.h;
  return p.children.map((id) => h.people[h.index[id].idx]).sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1));
}

export function siblingsOf(x: Ctx, p: Person): Person[] {
  const seen = new Set<number>([p.idx]);
  const out: Person[] = [];
  for (const par of [personOf(x, p.father), personOf(x, p.mother)]) {
    if (!par) continue;
    for (const c of childrenOf(x, par)) if (!seen.has(c.idx)) {
      seen.add(c.idx);
      out.push(c);
    }
  }
  return out.sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1));
}

/**
 * Who follows a person, in order: children from the eldest (a dead child's own children stand
 * in for it), then brothers and sisters and theirs. Only the living who rule nowhere else.
 */
export function lineOf(x: Ctx, p: Person): Person[] {
  const out: Person[] = [];
  const seen = new Set<number>([p.idx]);
  const take = (q: Person, depth: number): void => {
    if (seen.has(q.idx)) return;
    seen.add(q.idx);
    if (alive(q)) {
      if (q.rules < 0) out.push(q);
    } else if (depth < 3 && q.died !== null) for (const c of childrenOf(x, q)) take(c, depth + 1);
  };
  for (const c of childrenOf(x, p)) take(c, 0);
  for (const s of siblingsOf(x, p)) take(s, 1);
  return out;
}

/** "son", "granddaughter", "brother", "niece", "husband", or "kinsman" for anything further. */
export function kinWord(x: Ctx, who: Person, of: Person): string {
  const f = who.female;
  if (who.father === of.id || who.mother === of.id) return f ? 'daughter' : 'son';
  if (of.father === who.id || of.mother === who.id) return f ? 'mother' : 'father';
  if (of.spouses.includes(who.id)) return of.died !== null ? (f ? 'widow' : 'widower') : f ? 'wife' : 'husband';
  const shared = (a: Person, b: Person) => (!!a.father && a.father === b.father) || (!!a.mother && a.mother === b.mother);
  if (shared(who, of)) return f ? 'sister' : 'brother';
  for (const par of [personOf(x, who.father), personOf(x, who.mother)]) {
    if (!par) continue;
    if (par.father === of.id || par.mother === of.id) return f ? 'granddaughter' : 'grandson';
    if (shared(par, of)) return f ? 'niece' : 'nephew';
  }
  for (const par of [personOf(x, of.father), personOf(x, of.mother)]) if (par && shared(par, who)) return f ? 'aunt' : 'uncle';
  return f ? 'kinswoman' : 'kinsman';
}

// ---- grudges ----

/** One house's wrong against another, remembered. A second wrong of the same kind renews the first. */
export function addGrudge(x: Ctx, holder: Family, against: Family, year: number, kind: Grudge['kind'], cause: string, seat: string | null, town: string | null): void {
  if (holder.idx === against.idx) return;
  for (const g of holder.grudges) if (g.against === against.id && g.settled === null) return;
  holder.grudges.push({ against: against.id, since: year, kind, cause, seat, town, settled: null });
  if ((kind === 'usurped' || kind === 'conquered') && !x.h.live.claims.includes(holder.idx)) x.h.live.claims.push(holder.idx);
}

/** The standing grudge one house holds against another, or between the two either way. */
export function grudgeBetween(x: Ctx, a: number, b: number): { g: Grudge; holder: Family } | null {
  if (a === b || a < 0 || b < 0) return null;
  const fa = x.h.families[a], fb = x.h.families[b];
  for (const g of fa.grudges) if (g.settled === null && g.against === fb.id) return { g, holder: fa };
  for (const g of fb.grudges) if (g.settled === null && g.against === fa.id) return { g, holder: fb };
  return null;
}

export const house = (x: Ctx, p: Person): string => L(p.family);

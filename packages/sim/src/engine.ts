/**
 * The history engine. One tick is one year, always. Every random draw is keyed by what it is
 * about (the entity's id, the year, the question), never taken from a running sequence, so the
 * same inputs give the same history and a change in one place leaves far-off places alone.
 *
 * Rare decisions use `keyed(seed, 'what', id, year)` with string keys. The few draws made for
 * every settlement every year use `hot`, an integer hash of (the entity's key, the year, the
 * question), where the entity's key is itself the hash of the seed and the entity's id.
 */
import { NOTABLES_DEFAULT, SIMULATOR_VERSION, autoPeople, hash3, keyed, keyedInt, lonLatToXYZ, type Authored, type PeopleDef, type SimSettings } from '@fantasim/core';
import { nearestCell } from '@fantasim/terrain';
import {
  CLAIM_MAX, KEY_EVERY, L, MAX_SETTLEMENTS, P, U32, context, emit, freshName, freshNamed, gloss, hot, keyOf, mark, techAt, where, type Ctx,
} from './ctx';
import { buildLand, cellAngle, cellLonLat } from './fields';
import { KNOWS, armsOf, feedOf, forgetAll, inherit, inventorDied, learnYear, makeDiscoveries } from './knowledge';
import {
  cap, driftLanguage, faithName, faithSymbol, makeLanguage, peakName, peopleName, placeName, plagueName, realmName,
  schismName, seaName, tierWords, warPoeticName, wildName, wonderName,
} from './names';
import {
  AMBITION, CHARISMA, COURAGE, CUNNING, GREED, MERCY, PIETY, addGrudge, addPerson, ageOf, alive, cadetHouse, childrenOf, commonerSpouse,
  crownName, deed, die, endRole, fade, familyOf, giveEpithet, grudgeBetween, her, herself, kinWord, lineOf, personOf, setHome, she, startRole, wed,
} from './people';
import {
  POP_STEP,
  type Culture, type DeathCause, type Faith, type Family, type First, type History, type Landmark, type LandmarkKind, type PeopleTraits,
  type Language, type Person, type PinStatus, type Settlement, type SimTerrain, type State, type Trait, type War,
} from './types';

// ---- making things ----

function addLandmark(x: Ctx, kind: LandmarkKind, cell: number, year: number, name: string, natural: boolean, about: string | null): Landmark | null {
  const h = x.h;
  const id = natural ? `lm:${kind}:${cell}` : `lm:${kind}:${cell}:${year}`;
  if (h.index[id]) return null;
  const [lon, lat] = cellLonLat(x.T, cell);
  const lm: Landmark = { id, idx: h.landmarks.length, kind, names: [{ year, name }], cell, lon, lat, from: year, natural, about };
  h.landmarks.push(lm);
  h.index[id] = { kind: 'landmark', idx: lm.idx };
  return lm;
}

function addCulture(x: Ctx, cell: number, year: number, people: PeopleTraits, parent: Culture | null, given: string): Culture {
  const h = x.h;
  const id = `c:${cell}:${year}`;
  const lang: Language = parent ? driftLanguage(parent.lang, x.seed + '|' + id) : makeLanguage(x.seed + '|' + id);
  let name = given;
  if (!name) {
    const n = freshNamed(x, 'c:', (k) => peopleName(lang, k), x.seed + '|' + id);
    gloss(x, id, n, id);
    name = n.name;
  }
  const [lon, lat] = cellLonLat(x.T, cell);
  const c: Culture = {
    id, idx: h.cultures.length, founded: year, ended: null, names: [{ year, name }], parent: parent ? parent.id : null,
    cell, lon, lat, hue: keyed('hue', id), people: { ...people }, count: 0, pop: 0,
    key: keyOf(x, id), lang, hearth: -1, lastSplit: year, knows: parent ? parent.knows : 0,
  };
  h.cultures.push(c);
  h.index[id] = { kind: 'culture', idx: c.idx };
  return c;
}

function climateFit(people: PeopleTraits, t: number): number {
  const d = (t - people.climate) / 0.22;
  return 0.45 + 0.55 * Math.exp(-d * d);
}

function addSettlement(
  x: Ctx, cell: number, year: number, culture: number, faith: number, pop: number, parent: Settlement | null, given: string, pin: string | null,
): Settlement {
  const h = x.h, live = h.live, { nbOff, nb } = x.T.mesh;
  const id = `s:${cell}:${year}`;
  const cu = h.cultures[culture];
  const old = live.ruin[cell] ? h.settlements[live.ruin[cell] - 1] : null;
  let name = given;
  if (!name && old && old.culture === culture && keyed(x.seed, 'keep-name', id) < 0.6) name = old.names[old.names.length - 1].name;
  const kept = !!name && !given;
  if (!name) {
    const n = freshNamed(x, 's:', (k) => placeName(cu.lang, k), x.seed + '|' + id, ['New', 'Upper', 'Lower', 'Far', 'High', 'Old', 'Great', 'Little']);
    gloss(x, id, n, cu.id);
    name = n.name;
  }
  if (kept && old && x.h.glosses[old.id]) x.h.glosses[id] = x.h.glosses[old.id];
  const [lon, lat] = cellLonLat(x.T, cell);
  const s: Settlement = {
    id, idx: h.settlements.length, cell, lon, lat, founded: year, ended: null, endCause: null, names: [{ year, name }],
    parent: parent ? parent.id : null, refounds: old ? old.id : null, pin,
    stateT: [year, -1], cultureT: [year, culture], faithT: [year, faith], knowT: [], popT: [Math.round(pop)],
    pop, state: -1, culture, faith, know: 0, leader: -1,
    key: keyOf(x, id), k0: h.fields.capacity[cell] * climateFit(cu.people, x.T.temp[cell]), adj: [], routes: 0, conqYear: -1e9,
    rank: 0, peak: pop, wonder: false, retryFound: -1e9,
  };
  h.settlements.push(s);
  h.index[id] = { kind: 'settlement', idx: s.idx };
  live.occ[cell] = s.idx + 1;
  live.near[cell]++;
  for (let k = nbOff[cell]; k < nbOff[cell + 1]; k++) live.near[nb[k]]++;
  live.claim[cell] = s.idx + 1;
  live.patchCells.push(cell);
  live.patchVals.push(s.idx + 1);
  if (parent) {
    s.adj.push(parent.idx);
    parent.adj.push(s.idx);
  }
  if (cu.hearth < 0) cu.hearth = s.idx;
  inherit(x, s, parent, year);
  return s;
}

function setState(x: Ctx, s: Settlement, to: number, year: number): void {
  if (s.state === to) return;
  const states = x.h.states;
  if (s.state >= 0) {
    const m = states[s.state].members;
    const i = m.indexOf(s.idx);
    if (i >= 0) m.splice(i, 1);
  }
  s.state = to;
  if (to >= 0) states[to].members.push(s.idx);
  mark(s.stateT, year, to);
}

function endSettlement(x: Ctx, s: Settlement, year: number, cause: NonNullable<Settlement['endCause']>, importance = 0): void {
  const h = x.h, live = h.live, { nbOff, nb } = x.T.mesh;
  if (s.ended !== null || s.pin) return;
  const stId = s.state >= 0 ? h.states[s.state].id : null;
  s.ended = year;
  s.endCause = cause;
  s.pop = 0;
  setState(x, s, -1, year);
  live.occ[s.cell] = 0;
  live.near[s.cell]--;
  for (let k = nbOff[s.cell]; k < nbOff[s.cell + 1]; k++) live.near[nb[k]]--;
  live.ruin[s.cell] = s.idx + 1;
  forgetAll(x, s, year);
  if (s.leader >= 0) {
    h.people[s.leader].leads = -1;
    endRole(h.people[s.leader], 'leader', year);
    s.leader = -1;
  }
  if (s.routes) for (const r of h.routes) if (r.to === null && (r.a === s.idx || r.b === s.idx)) {
    r.to = year;
    const o = h.settlements[r.a === s.idx ? r.b : r.a];
    o.routes = Math.max(0, o.routes - 1);
  }
  const ids = [s.id];
  if (stId) ids.push(stId);
  let ruined = false;
  if (s.peak >= 1500) {
    const lm = addLandmark(x, 'ruin', s.cell, year, `the Ruins of ${L(s.id)}`, false, s.id);
    if (lm) {
      ids.push(lm.id);
      ruined = true;
    }
  }
  const text =
    cause === 'eruption' ? `${L(s.id)} was buried in ash and never rebuilt.`
    : cause === 'razed' ? `${L(s.id)} was razed to the ground.`
    : cause === 'plague' ? `The sickness emptied ${L(s.id)}. No one came back.`
    : cause === 'famine' ? `Hunger emptied ${L(s.id)}.`
    : `The last families left ${L(s.id)}. It stood empty after that.`;
  emit(x, year, 'settlement-abandoned', ids, s.cell, text, importance || 6 + Math.min(40, Math.log10(s.peak + 1) * 9 - 18), ruined ? 'ruin' : undefined);
}

// ---- people in the engine ----

const ruler = (x: Ctx, st: State): Person => x.h.people[st.ruler];
const titleIn = (st: State, p: Person): string => {
  const w = tierWords(st.titles, st.tier);
  return p.female ? w.female : w.male;
};
/** "Queen [[id]]" for one who rules, the bare name for anyone else. */
const titled = (x: Ctx, p: Person): string => (p.rules >= 0 ? `${titleIn(x.h.states[p.rules], p)} ${L(p.id)}` : L(p.id));
const strength = (st: State): number => st.pop / (1 + st.members.length / 30);
const hi = (p: Person, t: number, v = 65): boolean => p.traits[t] >= v;
const lo = (p: Person, t: number, v = 35): boolean => p.traits[t] <= v;
const stateOf = (x: Ctx, p: Person): number => x.h.settlements[p.home].state;

const room = (x: Ctx): boolean => x.h.live.living.length < x.h.settings.notables.total;

/** How much the story needs someone: the least needed pass out of the record first when a cap is reached. */
function relevance(x: Ctx, p: Person, year: number): number {
  const h = x.h;
  if (p.rules >= 0) return 100;
  const si = h.settlements[p.home].state;
  const st = si >= 0 ? h.states[si] : null;
  let v = 10;
  if (st) {
    if (st.regent === p.idx) v = 95;
    else if (st.heirP === p.idx) v = 85;
    else if (st.general === p.idx) v = 60;
    else if (p.spouse === st.ruler) v = 75;
    else {
      const r = h.people[st.ruler];
      if (p.father === r.id || p.mother === r.id) v = ageOf(p, year) < 16 ? 65 : 50;
      else if ((p.father && p.father === r.father) || (p.mother && p.mother === r.mother)) v = 34;
    }
  }
  if (p.leads >= 0) v = Math.max(v, st ? 45 : 58);
  else if (v < 40) {
    if (p.line) v = 38;
    else if (p.spouse >= 0 && h.people[p.spouse].leads >= 0) v = 30;
    else if (p.roles.length) v = 26;
    const par = personOf(x, p.father) ?? personOf(x, p.mother);
    if (par && alive(par) && par.leads >= 0) v = Math.max(v, 28);
  }
  if (p.epithet) v += 6;
  return v - ageOf(p, year) / 200;
}

/** Make room for someone the story cannot do without, by letting the least needed pass out of the record. */
function forceRoom(x: Ctx, year: number): void {
  const h = x.h, live = h.live, total = h.settings.notables.total;
  if (live.living.length < total) return;
  live.living = live.living.filter((i) => alive(h.people[i]));
  if (live.living.length < total) return;
  let worst: Person | null = null, ws = Infinity;
  for (const i of live.living) {
    const p = h.people[i];
    if (p.rules >= 0) continue;
    const r = relevance(x, p, year);
    if (r < ws || (r === ws && worst && p.id < worst.id)) {
      ws = r;
      worst = p;
    }
  }
  if (!worst) return;
  fade(x, worst, year);
  live.living.splice(live.living.indexOf(worst.idx), 1);
}

/** Someone raised up from among the uncounted: the founder of their own house. */
function newcomer(x: Ctx, s: Settlement, year: number, why: string, lift: Partial<Record<Trait, number>> | undefined, youngest = 24, span = 22): Person {
  forceRoom(x, year);
  const a = youngest + keyedInt(span, x.seed, 'age', why, s.id, year);
  for (let k = 0; ; k++) {
    const p = addPerson(x, { home: s, born: year - a, now: year, origin: `${why}|${s.id}|${year}${k ? '|' + k : ''}`, lift });
    if (p) return p;
  }
}

/** A grown newcomer does not arrive alone: a spouse, and the children already born. */
function household(x: Ctx, p: Person, year: number): void {
  if (ageOf(p, year) < 22 || !room(x) || keyed(x.seed, 'household', p.id) < 0.2) return;
  const sp = commonerSpouse(x, p, year);
  if (!sp) return;
  const mother = p.female ? p : sp, father = p.female ? sp : p;
  const span = Math.min(ageOf(mother, year) - 17, 16);
  const n = Math.min(keyedInt(4, x.seed, 'kids', p.id), Math.floor(span / 3));
  for (let k = 0; k < n && room(x); k++) {
    const ca = 1 + keyedInt(span, x.seed, 'kid-age', p.id, k);
    addPerson(x, { home: x.h.settlements[p.home], born: year - ca, now: year, origin: `child|${mother.id}|${mother.children.length}`, father, mother, family: familyOf(x, p) });
  }
}

/** A person moves, and those who live with them move too: the spouse, and children not yet settled. */
function moveHousehold(x: Ctx, p: Person, to: number, year: number): void {
  const h = x.h, from = p.home;
  if (from === to) return;
  setHome(p, to, year);
  if (p.spouse >= 0) {
    const sp = h.people[p.spouse];
    if (sp.rules < 0 && sp.leads < 0) setHome(sp, to, year);
  }
  for (const c of childrenOf(x, p)) if (alive(c) && c.home === from && c.rules < 0 && c.leads < 0 && (ageOf(c, year) < 17 || c.spouse < 0)) setHome(c, to, year);
}

function lead(x: Ctx, s: Settlement, p: Person, year: number): void {
  if (s.leader >= 0 && s.leader !== p.idx) {
    const old = x.h.people[s.leader];
    old.leads = -1;
    endRole(old, 'leader', year);
  }
  s.leader = p.idx;
  p.leads = s.idx;
  p.line = true;
  startRole(p, 'leader', year, s.id);
}

/** Put someone on a throne. */
function crown(x: Ctx, st: State, p: Person, year: number): void {
  const h = x.h;
  if (p.leads >= 0) {
    h.settlements[p.leads].leader = -1;
    p.leads = -1;
    endRole(p, 'leader', year);
  }
  const seat = h.settlements[st.capital];
  if (seat.leader >= 0) {
    h.people[seat.leader].leads = -1;
    endRole(h.people[seat.leader], 'leader', year);
    seat.leader = -1;
  }
  st.ruler = p.idx;
  st.since = year;
  mark(st.rulerT, year, p.idx);
  p.rules = st.idx;
  p.line = true;
  delete p.deeds.guest;
  moveHousehold(x, p, st.capital, year);
  crownName(p, st, year);
  endRole(p, 'heir', year);
  endRole(p, 'claimant', year);
  endRole(p, 'regent', year);
  startRole(p, 'ruler', year, st.id);
  if (st.heirP === p.idx) st.heirP = -1;
  if (st.general === p.idx) st.general = -1;
  if (st.regent === p.idx) st.regent = -1;
}

function uncrown(x: Ctx, st: State, year: number, end: 'died' | 'deposed' | 'fell' | 'killed'): Person | null {
  if (st.ruler < 0) return null;
  const p = x.h.people[st.ruler];
  if (p.rules === st.idx) {
    p.rules = -1;
    endRole(p, 'ruler', year, end);
  }
  return p;
}

/** A new state with this settlement as its capital, or null if one was already founded there this year. */
function foundState(x: Ctx, capital: Settlement, year: number, parent: State | null, by: Person | null = null): State | null {
  const h = x.h;
  const id = `st:${capital.cell}:${year}`;
  if (h.index[id]) return null;
  const cu = h.cultures[capital.culture];
  const used = h.live.usedNames;
  // A realm is named for its first capital (and follows that town through a rename), unless the name is taken.
  const town = capital.names[capital.names.length - 1].name;
  let root: string;
  if (used['st:' + town]) {
    const n = freshNamed(x, 'st:', (k) => realmName(cu.lang, k), x.seed + '|' + id);
    gloss(x, id, n, cu.id);
    root = n.name;
  } else {
    used['st:' + town] = 1;
    root = L(capital.id);
    if (h.glosses[capital.id]) h.glosses[id] = h.glosses[capital.id];
  }
  const titles = cu.key % 3;
  const st: State = {
    id, idx: h.states.length, founded: year, ended: null, endCause: null, root,
    names: [{ year, name: `the ${tierWords(titles, 0).realm} of ${root}` }], parent: parent ? parent.id : null, heir: null,
    hue: keyed('hue', id), capitalT: [year, capital.idx], rulerT: [], tierT: [year, 0], capital: capital.idx, ruler: -1, tier: 0, members: [], pop: capital.pop,
    key: keyOf(x, id), war: -1, peaceUntil: year + 5, protectedUntil: x.protect[id] ?? -Infinity, unrestUntil: -1e9, regnal: {}, titles, peak: 1,
    regent: -1, general: -1, heirP: -1, since: year, law: false,
  };
  h.states.push(st);
  h.index[id] = { kind: 'state', idx: st.idx };
  setState(x, capital, st.idx, year);
  let r = by && alive(by) && by.rules < 0 ? by : capital.leader >= 0 && alive(h.people[capital.leader]) ? h.people[capital.leader] : null;
  const fresh = !r;
  if (!r) r = newcomer(x, capital, year, 'chief', { charisma: 8, ambition: 6 });
  crown(x, st, r, year);
  if (fresh) household(x, r, year);
  return st;
}

function endState(x: Ctx, st: State, year: number, cause: NonNullable<State['endCause']>, heir: State | null): void {
  if (st.ended !== null) return;
  const h = x.h;
  st.ended = year;
  st.endCause = cause;
  st.heir = heir ? heir.id : null;
  uncrown(x, st, year, 'fell');
  for (const i of [st.regent, st.general, st.heirP]) if (i >= 0) {
    endRole(h.people[i], 'regent', year);
    endRole(h.people[i], 'general', year);
    endRole(h.people[i], 'heir', year);
  }
  st.regent = st.general = st.heirP = -1;
  if (st.war >= 0) finishWar(x, h.wars[st.war], year, true);
}

/** The nearest seat of another living realm: where the driven-out go. */
function refuge(x: Ctx, from: State, not: State | null): Settlement | null {
  const h = x.h, S = h.settlements, here = S[from.capital].cell;
  let best: Settlement | null = null, bd = Infinity;
  for (const st of h.states) {
    if (st.ended !== null || st === from || st === not) continue;
    const c = S[st.capital];
    const d = cellAngle(x.T, c.cell, here);
    if (d < bd) {
      bd = d;
      best = c;
    }
  }
  return best;
}

/** Driven out: they go to another court with their household and keep their claim. Returns where, or null if they vanish from the record. */
function exile(x: Ctx, p: Person, from: State, not: State | null, year: number): Settlement | null {
  const to = refuge(x, from, not);
  if (!to) {
    fade(x, p, year);
    return null;
  }
  moveHousehold(x, p, to.idx, year);
  p.line = true;
  startRole(p, 'claimant', year, from.id);
  return to;
}

// ---- founding daughters ----

/** The grown kin of a town's head (or anyone notable who lives there) with nothing to inherit: the ones who lead settlers out. */
function spare(x: Ctx, s: Settlement, year: number): Person | null {
  const h = x.h;
  const st = s.state >= 0 ? h.states[s.state] : null;
  let best: Person | null = null, bs = -1;
  for (const i of h.live.living) {
    const p = h.people[i];
    if (p.home !== s.idx || !alive(p) || p.rules >= 0 || p.leads >= 0 || p.marriedIn || p.deeds.guest) continue;
    const a = ageOf(p, year);
    if (a < 17 || a > 50 || (st && (st.heirP === i || st.regent === i || st.general === i))) continue;
    const score = keyed(x.seed, 'spare', p.id, year) + p.traits[AMBITION] / 200;
    if (score > bs) {
      bs = score;
      best = p;
    }
  }
  return best;
}

/**
 * Send settlers out from a town to the best free site in reach. `by` leads them if given;
 * otherwise a spare son or daughter of the town's head may. With `quarrel` the new town is
 * founded in anger: it never joins the old one's realm, and the caller tells the story.
 */
function tryFound(x: Ctx, s: Settlement, year: number, by: Person | null = null, quarrel = false): Settlement | null {
  const h = x.h, live = h.live, f = h.fields, sc = x.sc, { nbOff, nb } = x.T.mesh;
  if (h.settlements.length >= MAX_SETTLEMENTS) return null;
  const cu = h.cultures[s.culture];
  // A people that has not learned to sail seldom crosses water, and never far.
  const sailors = (s.know & KNOWS.sailing) !== 0;
  const sail = f.coast[s.cell] === 1 && hot(x, s.key, year, P.SAIL) < (0.08 + 0.5 * cu.people.seafaring) * (sailors ? 1.15 : 0.4);
  const reach = sail ? (sailors ? 5 : 3) + Math.round(cu.people.seafaring * (sailors ? 9 : 5)) : 5;
  const stamp = ++sc.tick, q = sc.queue;
  let head = 0, tail = 0;
  q[tail++] = s.cell;
  sc.stamp[s.cell] = stamp;
  sc.depth[s.cell] = 0;
  sc.via[s.cell] = 0;
  let best = -1, bestScore = 0;
  while (head < tail) {
    const c = q[head++];
    const d = sc.depth[c];
    if (f.land[c] && d >= 2 && f.hab[c] >= 0.12 && live.near[c] === 0) {
      let free = true;
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++) if (live.near[nb[k]] !== 0) {
        free = false;
        break;
      }
      if (free && !h.index[`s:${c}:${year}`]) {
        // Another realm's land is not for the taking.
        const holder = live.claim[c] ? h.settlements[live.claim[c] - 1] : null;
        const foreign = holder !== null && holder.ended === null && holder.state >= 0 && holder.state !== s.state;
        if (!foreign) {
          const score = f.capacity[c] * climateFit(cu.people, x.T.temp[c]) * (0.7 + 0.6 * (hash3(s.key, year, c + 1000, x.seed) / U32)) * (1 - 0.04 * d);
          if (score > bestScore) {
            bestScore = score;
            best = c;
          }
        }
      }
    }
    if (d >= reach) continue;
    // Land first, so a place that can be walked to is not counted as reached by ship.
    for (let pass = 0; pass < (sail ? 2 : 1); pass++) {
      for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
        const o = nb[k];
        if (sc.stamp[o] === stamp) continue;
        const sea = !f.land[o];
        if (sea !== (pass === 1)) continue;
        sc.stamp[o] = stamp;
        sc.depth[o] = d + 1;
        sc.via[o] = sea || sc.via[c] ? 1 : 0;
        q[tail++] = o;
      }
    }
  }
  if (best < 0 || bestScore * x.tech < (quarrel ? 220 : 450)) {
    if (!quarrel) s.retryFound = year + 20;
    return null;
  }
  const size = Math.min(s.pop * 0.3, 90 + 80 * hot(x, s.key, year, P.SITE + 100));
  s.pop -= size;
  const overSea = sc.via[best] === 1;
  const ruinOf = live.ruin[best] ? h.settlements[live.ruin[best] - 1] : null;
  const held = live.claim[best] !== 0 && h.settlements[live.claim[best] - 1].ended === null;
  const d = addSettlement(x, best, year, s.culture, s.faith, size, s, '', null);
  // Inside the realm's borders a new town belongs to the realm; beyond them, half go their own way.
  if (!quarrel && s.state >= 0 && (held || hot(x, d.key, year, P.JOIN) < 0.5)) setState(x, d, s.state, year);
  if (overSea) live.seaLinks.push(s.idx, d.idx);
  // Who led them, if anyone the chronicle knows by name.
  let who = by;
  if (!who && keyed(x.seed, 'led', d.id) < 0.6) who = spare(x, s, year);
  let fresh = false;
  if (!who && overSea && room(x) && (h.firsts.colony === undefined || keyed(x.seed, 'explorer', d.id) < 0.3)) {
    who = newcomer(x, s, year, 'explorer', { courage: 18, curiosity: 18 }, 20, 20);
    fresh = true;
  }
  if (who) {
    moveHousehold(x, who, d.idx, year);
    lead(x, d, who, year);
    startRole(who, overSea ? 'explorer' : 'founder', year, d.id);
    deed(who, 'founded');
  }
  if (quarrel) return d;
  const ids = [d.id, s.id];
  if (s.state >= 0) ids.push(h.states[s.state].id);
  if (who) ids.push(who.id, who.family);
  const chief = who && !fresh ? (s.leader >= 0 ? h.people[s.leader] : s.state >= 0 && h.states[s.state].capital === s.idx ? ruler(x, h.states[s.state]) : null) : null;
  const kin = who && chief && chief !== who ? kinWord(x, who, chief) : '';
  const named = !who ? '' : kin && !kin.startsWith('kins') ? `${L(who.id)}, ${kin} of ${titled(x, chief!)},` : fresh ? `${L(who.id)}, a ${overSea ? 'shipmaster' : 'hunter'} of ${L(s.id)},` : `${L(who.id)} of ${L(who.family)}`;
  if (ruinOf) {
    ids.push(ruinOf.id);
    emit(x, year, 'settlement-resettled', ids, best, who ? `${named} led settlers from ${L(s.id)} and built ${L(d.id)} over the ruins of ${L(ruinOf.id)}.` : `Settlers from ${L(s.id)} built ${L(d.id)} over the ruins of ${L(ruinOf.id)}.`, who ? 18 : 14);
  } else if (overSea) {
    const tail = who ? giveEpithet(x, who, year, 'explorer', 0.4) : '';
    emit(x, year, 'settlement-founded', ids, best, (who ? `${named} crossed the water from ${L(s.id)} with settlers and founded ${L(d.id)}${where(x, best)}.` : `Ships from ${L(s.id)} landed settlers who founded ${L(d.id)}${where(x, best)}.`) + tail, who ? 20 : 12, 'colony');
  } else {
    const tail = who && who.deeds.founded >= 2 ? giveEpithet(x, who, year, 'founder', 0.7) : '';
    emit(x, year, 'settlement-founded', ids, best, (who ? `${named} led settlers out of ${L(s.id)} and founded ${L(d.id)}${where(x, best)}.` : `Settlers from ${L(s.id)} founded ${L(d.id)}${where(x, best)}.`) + tail, who ? 11 : 6, 'settlement');
  }
  return d;
}

// ---- faiths and cultures ----

function setFaith(s: Settlement, faith: number, year: number): void {
  s.faith = faith;
  mark(s.faithT, year, faith);
}
function setCulture(s: Settlement, culture: number, year: number): void {
  s.culture = culture;
  mark(s.cultureT, year, culture);
}

/** Whoever in a town a new teaching gathers round: the most pious notable there, or someone new to the record. */
function prophet(x: Ctx, s: Settlement, year: number): Person | null {
  const h = x.h;
  let best: Person | null = null;
  for (const i of h.live.living) {
    const p = h.people[i];
    if (p.home !== s.idx || !alive(p) || ageOf(p, year) < 18) continue;
    if (!best || p.traits[PIETY] > best.traits[PIETY] || (p.traits[PIETY] === best.traits[PIETY] && p.id < best.id)) best = p;
  }
  if (best && best.traits[PIETY] >= 66) return best;
  return room(x) ? newcomer(x, s, year, 'prophet', { piety: 30, charisma: 12 }, 20, 35) : null;
}

function addFaith(x: Ctx, s: Settlement, year: number, parent: Faith | null): Faith | null {
  const h = x.h;
  const id = `f:${s.cell}:${year}`;
  if (h.index[id]) return null;
  const cu = h.cultures[s.culture];
  const symbol = parent && keyed(x.seed, 'keep-symbol', id) < 0.7 ? parent.symbol : faithSymbol(x.seed + '|' + id);
  const named = freshNamed(x, 'f:', (k) => (parent && keyed('schism-plain', k) < 0.5 ? schismName(cu.lang, symbol, k) : faithName(cu.lang, symbol, k)), x.seed + '|' + id);
  gloss(x, id, named, cu.id);
  const name = named.name;
  const fa: Faith = {
    id, idx: h.faiths.length, founded: year, ended: null, names: [{ year, name }], parent: parent ? parent.id : null,
    cell: s.cell, lon: s.lon, lat: s.lat, hue: keyed('hue', id), holySite: null, count: 0, pop: 0,
    key: keyOf(x, id), symbol, lastSplit: year,
  };
  h.faiths.push(fa);
  h.index[id] = { kind: 'faith', idx: fa.idx };
  const lm = addLandmark(x, 'holy-site', s.cell, year, parent ? `the Shrine of the Parting at ${L(s.id)}` : `the First Shrine at ${L(s.id)}`, false, id);
  if (lm) fa.holySite = lm.id;
  return fa;
}

/** Steps from a start over the settlement graph, counting only settlements that pass the test. */
function hops(x: Ctx, from: number, ok: (s: Settlement) => boolean, limit: number): Map<number, number> {
  const S = x.h.settlements;
  const dist = new Map<number, number>([[from, 0]]);
  const q = [from];
  for (let i = 0; i < q.length; i++) {
    const d = dist.get(q[i])!;
    if (d >= limit) continue;
    for (const o of S[q[i]].adj) {
      if (dist.has(o)) continue;
      const so = S[o];
      if (so.ended !== null || !ok(so)) continue;
      dist.set(o, d + 1);
      q.push(o);
    }
  }
  return dist;
}

function cultureSplits(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements;
  const nC = h.cultures.length;
  for (let ci = 0; ci < nC; ci++) {
    const cu = h.cultures[ci];
    if (cu.ended !== null || cu.count < 14 || year - cu.lastSplit < 250) continue;
    if (keyed(x.seed, 'culture-split', cu.id, year) > 0.08) continue;
    // The hearth is where the people began, or their greatest town if that is lost to them.
    let hearth = cu.hearth >= 0 && S[cu.hearth].ended === null && S[cu.hearth].culture === ci ? cu.hearth : -1;
    if (hearth < 0) {
      for (const s of S) if (s.ended === null && s.culture === ci && (hearth < 0 || s.pop > S[hearth].pop)) hearth = s.idx;
      cu.hearth = hearth;
    }
    if (hearth < 0) continue;
    const near = hops(x, hearth, (s) => s.culture === ci, 99);
    let seedS: Settlement | null = null, bestScore = 0;
    for (const s of S) {
      if (s.ended !== null || s.culture !== ci) continue;
      const d = near.get(s.idx) ?? 99;
      if (d < 5) continue;
      const score = s.pop * (0.5 + keyed(x.seed, 'split-seed', s.id, year)) * (s.state !== S[hearth].state ? 1.5 : 1);
      if (score > bestScore) {
        bestScore = score;
        seedS = s;
      }
    }
    if (!seedS) continue;
    const far = hops(x, seedS.idx, (s) => s.culture === ci, 99);
    const group: Settlement[] = [];
    for (const [idx, d] of far) if (d < (near.get(idx) ?? 99)) group.push(S[idx]);
    if (group.length < 3 || group.length > cu.count * 0.7) continue;
    const nc = addCulture(x, seedS.cell, year, cu.people, cu, '');
    nc.hearth = seedS.idx;
    cu.lastSplit = year;
    for (const s of group) setCulture(s, nc.idx, year);
    emit(
      x, year, 'culture-split', [nc.id, cu.id, seedS.id], seedS.cell,
      `The ${L(cu.id)} round ${L(seedS.id)} had grown apart from their kin in speech and custom. From now on they were the ${L(nc.id)}.`,
      42 + Math.min(25, group.length), 'culture-split',
    );
  }
}

function faithSchisms(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements;
  const nF = h.faiths.length;
  for (let fi = 0; fi < nF; fi++) {
    const fa = h.faiths[fi];
    if (fa.ended !== null || fa.count < 20 || year - fa.lastSplit < 250) continue;
    if (keyed(x.seed, 'schism', fa.id, year) > 0.1) continue;
    let seedS: Settlement | null = null, bestScore = 0;
    for (const s of S) {
      if (s.ended !== null || s.faith !== fi || s.pop < 1500) continue;
      const score = (0.2 + cellAngle(x.T, s.cell, fa.cell)) * (0.5 + keyed(x.seed, 'schism-seed', s.id, year));
      if (score > bestScore) {
        bestScore = score;
        seedS = s;
      }
    }
    if (!seedS || h.index[`f:${seedS.cell}:${year}`]) continue;
    const reach = hops(x, seedS.idx, (s) => s.faith === fi, 4);
    const group: Settlement[] = [];
    for (const idx of reach.keys()) group.push(S[idx]);
    if (seedS.state >= 0) for (const m of h.states[seedS.state].members) if (S[m].faith === fi && !reach.has(m)) group.push(S[m]);
    if (group.length < 3 || group.length > fa.count * 0.6) continue;
    const nf = addFaith(x, seedS, year, fa);
    if (!nf) continue;
    fa.lastSplit = year;
    for (const s of group) setFaith(s, nf.idx, year);
    const ids = [nf.id, fa.id, seedS.id];
    if (nf.holySite) ids.push(nf.holySite);
    const who = prophet(x, seedS, year);
    let text = `The faithful of ${L(seedS.id)} broke with ${L(fa.id)} over doctrine. ${group.length} towns followed them into ${L(nf.id)}.`;
    if (who) {
      startRole(who, 'priest', year, nf.id);
      ids.push(who.id, who.family);
      text = `${who.rules >= 0 ? titled(x, who) : `${L(who.id)}, a preacher of ${L(seedS.id)},`} broke with ${L(fa.id)} over doctrine. ${group.length} towns followed ${herself(who)} into ${L(nf.id)}.`;
      text += giveEpithet(x, who, year, 'prophet', 0.4);
    }
    emit(x, year, 'faith-schism', ids, seedS.cell, text, 44 + Math.min(34, group.length * 0.6), 'schism');
  }
}

// ---- states ----

function retitle(x: Ctx, st: State, year: number, quiet = false): void {
  const n = st.members.length;
  if (n > st.peak) st.peak = n;
  const calc = n >= 22 ? 3 : n >= 7 ? 2 : n >= 3 ? 1 : 0;
  let tier = st.tier;
  if (calc > tier) tier = calc;
  else if (tier >= 2 && n * 2 < (tier === 3 ? 22 : 7)) tier = calc; // a realm far below its rank loses it
  if (tier === st.tier) return;
  const up = tier > st.tier;
  st.tier = tier;
  mark(st.tierT, year, tier);
  const words = tierWords(st.titles, tier);
  const name = `the ${words.realm} of ${st.root}`;
  // A realm that changes rank in the year it is founded was simply founded at that rank.
  if (st.names[st.names.length - 1].year === year) st.names[st.names.length - 1].name = name;
  else st.names.push({ year, name });
  const r = ruler(x, st);
  if (quiet) return;
  const capital = x.h.settlements[st.capital];
  if (up) {
    const tail = tier === 3 ? giveEpithet(x, r, year, 'empire', 0.5) : '';
    emit(
      x, year, 'state-renamed', [st.id, r.id, capital.id, r.family], capital.cell,
      `${L(r.id)} was proclaimed ${words[r.female ? 'female' : 'male'].toLowerCase()} in ${L(capital.id)}. The realm was now ${L(st.id)}.${tail}`,
      tier === 3 ? 50 + Math.min(25, n / 2) : tier === 2 ? 38 : 16, tier === 3 ? 'empire' : tier === 2 ? 'kingdom' : undefined,
    );
  } else {
    emit(x, year, 'state-renamed', [st.id, capital.id], capital.cell, `Much reduced, the realm was now only ${L(st.id)}.`, 30);
  }
}

function moveCapital(x: Ctx, st: State, year: number, why: string): void {
  const S = x.h.settlements;
  let best = -1;
  for (const m of st.members) if (best < 0 || S[m].pop > S[best].pop) best = m;
  if (best < 0 || best === st.capital) return;
  st.capital = best;
  mark(st.capitalT, year, best);
  const r = ruler(x, st);
  if (alive(r) && r.rules === st.idx) moveHousehold(x, r, best, year);
  emit(x, year, 'capital-moved', [st.id, S[best].id], S[best].cell, `${why} the court of ${L(st.id)} moved to ${L(S[best].id)}.`, 28);
}

type BreakCause = 'far' | 'succession' | 'revolt' | 'unrest' | 'restoration';

/**
 * Part of a realm goes its own way under a new ruler: `by` if given, else whoever leads its
 * chief town, else someone new. `tell` writes the entry for causes that have their own story.
 */
function breakaway(
  x: Ctx, st: State, year: number, cause: BreakCause, from: Settlement | null, by: Person | null = null,
  tell: ((ns: State, top: Settlement, towns: string) => string) | null = null,
): State | null {
  const h = x.h, S = h.settlements, T = x.T;
  const capital = S[st.capital];
  let seedS = from;
  if (!seedS) {
    let bestScore = 0;
    for (const m of st.members) {
      const s = S[m];
      if (m === st.capital || s.pop < 500) continue;
      const score = cellAngle(T, s.cell, capital.cell) * (0.6 + 0.8 * keyed(x.seed, 'break-seed', s.id, year));
      if (score > bestScore) {
        bestScore = score;
        seedS = s;
      }
    }
  }
  if (!seedS || seedS.idx === st.capital) return null;
  const pool: { s: Settlement; d: number }[] = [];
  for (const m of st.members) {
    const s = S[m];
    if (m === st.capital) continue;
    if (cause === 'revolt' && s.culture !== seedS.culture) continue;
    const d = cellAngle(T, s.cell, seedS.cell);
    if (d < cellAngle(T, s.cell, capital.cell)) pool.push({ s, d });
  }
  pool.sort((a, b) => a.d - b.d || a.s.cell - b.s.cell);
  const group = pool.slice(0, Math.max(1, Math.floor(st.members.length * 0.45))).map((p) => p.s);
  if (!group.length || (group.length < 2 && cause !== 'revolt' && cause !== 'restoration')) return null;
  let top = group[0];
  for (const s of group) if (s.pop > top.pop) top = s;
  const old = ruler(x, st);
  let who = by;
  if (!who && top.leader >= 0 && alive(h.people[top.leader])) who = h.people[top.leader];
  const local = !!who && !by;
  if (!who && (cause === 'revolt' || cause === 'unrest')) who = newcomer(x, top, year, 'rebel', { courage: 15, charisma: 10 });
  const ns = foundState(x, top, year, st, who);
  if (!ns) return null;
  for (const s of group) {
    setState(x, s, ns.idx, year);
    s.conqYear = -1e9;
  }
  ns.pop = group.reduce((a, s) => a + s.pop, 0);
  ns.peaceUntil = year + 10;
  retitle(x, ns, year, true);
  const r = ruler(x, ns);
  const n = group.length;
  const towns = n === 1 ? 'alone' : `with ${n - 1} other ${n === 2 ? 'town' : 'towns'}`;
  let text: string;
  if (tell) text = tell(ns, top, towns);
  else if (cause === 'revolt') {
    startRole(r, 'rebel', year, ns.id);
    const cruel = lo(old, MERCY, 30);
    text = `${L(top.id)} rose against ${cruel ? `the cruelty of ${titled(x, old)} of ${L(st.id)}` : L(st.id)} and drove out its garrison. ${L(r.id)}${local ? `, of the old ${L(r.family)},` : ''} was raised over ${L(ns.id)}, ${towns}.`;
    text += giveEpithet(x, r, year, 'revolt', cruel ? 0.7 : 0.3);
  } else if (cause === 'succession') text = `Passed over for the throne of ${L(st.id)}, ${L(r.id)} raised a banner at ${L(top.id)} and founded ${L(ns.id)}, ${towns}.`;
  else if (cause === 'unrest') {
    startRole(r, 'rebel', year, ns.id);
    text = `Defeat had broken the hold of ${L(st.id)}. ${L(top.id)} declared for ${L(r.id)} and became the seat of ${L(ns.id)}, ${towns}.`;
  } else text = `The far provinces of ${L(st.id)} would no longer send their grain. ${local ? `${L(r.id)} of ${L(r.family)}` : `Governor ${L(r.id)}`} declared ${L(ns.id)} at ${L(top.id)}, ${towns}.`;
  emit(x, year, 'state-breakaway', [ns.id, st.id, r.id, top.id, r.family], top.cell, text, 34 + Math.min(40, n * 3), 'breakaway');
  return ns;
}

function collapse(x: Ctx, st: State, year: number): boolean {
  const h = x.h, S = h.settlements, T = x.T;
  if (year < st.protectedUntil) return false;
  const want = 3 + keyedInt(3, x.seed, 'collapse-n', st.id, year);
  const byPop = st.members.slice().sort((a, b) => S[b].pop - S[a].pop || a - b);
  const seeds: Settlement[] = [];
  for (const m of byPop) {
    if (seeds.length >= want) break;
    if (seeds.every((o) => cellAngle(T, o.cell, S[m].cell) > 2.5 * T.mesh.spacing) && !h.index[`st:${S[m].cell}:${year}`]) seeds.push(S[m]);
  }
  if (seeds.length < 2) return false;
  const members = st.members.slice();
  const oldCapital = S[st.capital];
  const tier = st.tier;
  const last = ruler(x, st);
  endState(x, st, year, 'collapsed', null);
  const heirs: State[] = [];
  for (const s of seeds) {
    // Whoever ruled the whole keeps the seat, if it is one of the pieces.
    const ns = foundState(x, s, year, st, s === oldCapital && alive(last) ? last : null);
    if (ns) heirs.push(ns);
  }
  for (const m of members) {
    if (!heirs.length) {
      setState(x, S[m], -1, year);
      continue;
    }
    const s = S[m];
    if (s.ended !== null || s.state !== st.idx) continue;
    let best = heirs[0], bd = Infinity;
    for (const ns of heirs) {
      const d = cellAngle(T, s.cell, S[ns.capital].cell);
      if (d < bd) {
        bd = d;
        best = ns;
      }
    }
    setState(x, s, best.idx, year);
    s.conqYear = -1e9;
  }
  if (!heirs.length) return true;
  for (const ns of heirs) {
    ns.pop = ns.members.reduce((a, m) => a + S[m].pop, 0);
    ns.peaceUntil = year + 6;
    retitle(x, ns, year, true);
  }
  const list = heirs.map((s) => L(s.id));
  const names = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
  emit(
    x, year, 'state-collapsed', [st.id, ...heirs.map((s) => s.id), oldCapital.id], oldCapital.cell,
    `${L(st.id)} fell apart. Out of its ${members.length} towns rose ${names}.`, 46 + tier * 2 + Math.min(34, members.length * 0.8), 'collapse',
  );
  return true;
}

// ---- wars ----

function declareWar(x: Ctx, a: State, b: State, year: number, why: string): void {
  const h = x.h, S = h.settlements;
  const id = `w:${a.id}:${year}`;
  if (h.index[id]) return;
  const used = h.live.usedNames;
  let name = keyed(x.seed, 'war-form', id) < 0.4 ? `the ${L(S[a.capital].id)}–${L(S[b.capital].id)} War` : '';
  if (!name || used['w:' + name]) name = freshName(x, 'w:', warPoeticName, x.seed + '|' + id);
  else used['w:' + name] = 1;
  // A name used before comes back numbered: "the War of the Empty Stag 2" reads better as "the Second War of the Empty Stag".
  const again = /^the (.*) (\d+)$/.exec(name);
  if (again) name = `the ${['Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'][Number(again[2]) - 2] ?? 'Last'} ${again[1]}`;
  const w: War = {
    id, idx: h.wars.length, name, attacker: a.id, defender: b.id, start: year, end: null, result: null, taken: [],
    a: a.idx, b: b.idx, until: year + 2 + keyedInt(6, x.seed, 'war-length', id), gainA: 0, gainB: 0, fought: false,
  };
  h.wars.push(w);
  h.index[id] = { kind: 'war', idx: w.idx };
  a.war = b.war = w.idx;
  h.live.activeWars.push(w.idx);
  const ra = ruler(x, a);
  deed(ra, 'wars');
  const ca = commander(x, a, year);
  commander(x, b, year);
  const led = ca !== ra ? ` ${cap(her(ra))} host was led by ${L(ca.id)}.` : '';
  emit(
    x, year, 'war-declared', [w.id, a.id, b.id, ra.id, ra.family], S[b.capital].cell,
    `${titled(x, ra)} of ${L(a.id)} marched on ${L(b.id)} ${why}. So began ${L(w.id)}.${led}`,
    26 + Math.min(40, Math.log10(a.pop + b.pop + 10) * 8 - 24), 'war',
  );
}

/** Who leads a realm's host: its general, a brave ruler in person, or a general found for the purpose. */
function commander(x: Ctx, st: State, year: number): Person {
  const h = x.h;
  const r = ruler(x, st);
  if (st.general >= 0) {
    const g = h.people[st.general];
    if (alive(g) && stateOf(x, g) === st.idx) return g;
    endRole(g, 'general', year);
    st.general = -1;
  }
  const ra = ageOf(r, year);
  if ((hi(r, COURAGE, 58) && ra >= 16 && ra < 62) || st.members.length < 4) return r;
  let best: Person | null = null;
  for (const q of lineOf(x, r)) {
    const a = ageOf(q, year);
    if (a < 18 || a > 58 || stateOf(x, q) !== st.idx || q.traits[COURAGE] < 55) continue;
    if (!best || q.traits[COURAGE] > best.traits[COURAGE]) best = q;
  }
  if (!best && room(x)) best = newcomer(x, h.settlements[st.capital], year, 'general', { courage: 22, cunning: 10 }, 25, 22);
  if (!best) return r;
  st.general = best.idx;
  startRole(best, 'general', year, st.id);
  return best;
}
const leaderOf = (x: Ctx, st: State): Person => (st.general >= 0 && alive(x.h.people[st.general]) ? x.h.people[st.general] : ruler(x, st));

function finishWar(x: Ctx, w: War, year: number, quiet = false, sued: State | null = null): void {
  if (w.end !== null) return;
  const h = x.h;
  const a = h.states[w.a], b = h.states[w.b];
  w.end = year;
  if (!w.result) w.result = w.gainA > w.gainB ? 'attacker' : w.gainB > w.gainA ? 'defender' : 'stalemate';
  a.war = b.war = -1;
  const lull = 8 + keyedInt(12, x.seed, 'peace', w.id);
  a.peaceUntil = b.peaceUntil = year + lull;
  const i = h.live.activeWars.indexOf(w.idx);
  if (i >= 0) h.live.activeWars.splice(i, 1);
  if (w.result !== 'stalemate' && w.result !== 'conquest') {
    const lost = w.result === 'attacker' ? b : a;
    if (Math.abs(w.gainA - w.gainB) >= 2) lost.unrestUntil = year + 12;
  }
  if (quiet || w.result === 'conquest') return;
  const cell = h.settlements[b.capital].cell;
  const net = Math.abs(w.gainA - w.gainB);
  const [win, lose] = w.result === 'attacker' ? [a, b] : [b, a];
  let text =
    w.result === 'stalemate' ? `${L(w.id)} ended with nothing changed but the graves. ${L(a.id)} and ${L(b.id)} made peace.`
    : `${L(w.id)} ended. ${L(lose.id)} gave up ${net} ${net === 1 ? 'town' : 'towns'} to ${L(win.id)}.`;
  const ids = [w.id, a.id, b.id];
  let first: First | undefined;
  if (sued) {
    const rs = ruler(x, sued), other = sued === a ? b : a;
    ids.push(rs.id, rs.family);
    first = 'peace';
    const lost = net ? ` with the ${net === 1 ? 'town' : `${net} towns`} already lost` : '';
    const form = keyedInt(3, x.seed, 'peace-form', w.id);
    text =
      form === 0 ? `${titled(x, rs)} of ${L(sued.id)} had no heart for ${L(w.id)}. ${cap(she(rs))} sent envoys to ${L(other.id)} and bought peace${lost}.`
      : form === 1 ? `${titled(x, rs)} of ${L(sued.id)} would not spend more lives on ${L(w.id)} and sued for peace. ${L(other.id)} kept what it had taken.`
      : `${L(w.id)} ended when ${titled(x, rs)} of ${L(sued.id)} came in person to the camp of ${L(other.id)} and asked for terms${lost ? `: peace${lost}` : ''}.`;
    text += giveEpithet(x, rs, year, 'peace', 0.35);
  } else if (b.ended === null && (w.result === 'defender' || (w.result === 'stalemate' && strength(a) > 1.25 * strength(b)))) {
    // The one who was attacked and did not break.
    const rb = ruler(x, b);
    if (deed(rb, 'held') >= 2 || w.result === 'defender') {
      const tail = giveEpithet(x, rb, year, 'defended', 0.45);
      if (tail) {
        ids.push(rb.id, rb.family);
        text += ` ${titled(x, rb)} had held.${tail}`;
      }
    }
  }
  emit(x, year, 'war-ended', ids, cell, text, w.result === 'stalemate' ? 16 : 24 + Math.min(30, net * 4), first);
}

/** The winner of a year's fighting takes ground from the loser: border towns first, the capital last. */
function campaign(x: Ctx, w: War, win: State, lose: State, year: number, ratio: number): void {
  const h = x.h, S = h.settlements, T = x.T;
  const winCap = S[win.capital];
  let pool = lose.members.filter((m) => S[m].adj.some((o) => S[o].ended === null && S[o].state === win.idx));
  if (!pool.length) pool = lose.members.slice();
  const guarded = year < lose.protectedUntil;
  const outer = pool.filter((m) => m !== lose.capital);
  const rw = ruler(x, win);
  const cw = leaderOf(x, win);
  const cruel = lo(rw, MERCY, 30);
  const gain = (n: number) => {
    if (win.idx === w.a) w.gainA += n;
    else w.gainB += n;
  };
  const take = (s: Settlement) => {
    setState(x, s, win.idx, year);
    s.conqYear = year;
    s.pop *= 0.8 + 0.15 * hot(x, s.key, year, P.WAR_A);
    w.taken.push(s.id);
    if (cruel && s.pop > 400) {
      s.pop *= 0.6;
      sacked.push(s);
    }
  };
  // What a cruel victor does to what was taken, told after the taking.
  const sacked: Settlement[] = [];
  const aftermath = () => {
    for (const s of sacked) {
      const how = keyedInt(4, x.seed, 'sack-text', s.id, year);
      let text =
        how === 0 ? `${titled(x, rw)} gave ${L(s.id)} to the sword and the torch.`
        : how === 1 ? `The soldiers of ${L(win.id)} plundered ${L(s.id)} for three days.`
        : how === 2 ? `${L(s.id)} was sacked on the orders of ${titled(x, rw)}; its granaries burned.`
        : `${titled(x, rw)} had the walls of ${L(s.id)} thrown down and its leading families put to death.`;
      const raze = s.pop < 4000 && !s.pin && keyed(x.seed, 'raze', s.id, year) < 0.3;
      if (deed(rw, 'sacks') >= 2 || raze) text += giveEpithet(x, rw, year, 'sack', 0.6);
      // The family that led the town does not forget.
      if (s.leader >= 0 && alive(h.people[s.leader])) {
        addGrudge(x, familyOf(x, h.people[s.leader]), familyOf(x, rw), year, 'killed', `the sack of ${L(s.id)}`, win.id, s.id);
        if (how === 3) die(x, h.people[s.leader], year, 'killed');
      }
      emit(x, year, 'settlement-sacked', [s.id, win.id, rw.id, w.id, rw.family], s.cell, text, 18 + Math.min(40, Math.log10(s.peak + 1) * 10 - 20));
      if (raze) endSettlement(x, s, year, 'razed');
    }
  };
  const battle = (s: Settlement) => {
    // Only the first clash of a war between realms of some size is remembered as a battlefield.
    if (w.fought || win.members.length + lose.members.length < 16) return;
    w.fought = true;
    const weight = 24 + Math.min(34, Math.log10(win.pop + lose.pop + 10) * 8 - 26);
    const host = cw !== rw ? `${L(cw.id)}, general of ${L(win.id)},` : hi(rw, COURAGE, 58) ? `${titled(x, rw)} led the host of ${L(win.id)} in person and` : `The host of ${L(win.id)}`;
    const tail = cw !== rw && deed(cw, 'wins') >= 2 ? giveEpithet(x, cw, year, 'general', 0.6) : '';
    // Armies meet where armies met before: an old field is fought over again, not marked twice.
    const before = h.live.battlefields[s.cell];
    if (before !== undefined) {
      const old = h.landmarks[before];
      emit(x, year, 'battle', [old.id, win.id, lose.id, w.id, s.id, cw.id], s.cell, `${host} broke the army of ${L(lose.id)} at ${L(old.id)}, where armies had met ${year - old.from} years before.${tail}`, weight + 6);
      return;
    }
    const lm = addLandmark(x, 'battlefield', s.cell, year, `the Field of ${L(s.id)}`, false, w.id);
    if (!lm) return;
    h.live.battlefields[s.cell] = lm.idx;
    emit(x, year, 'battle', [lm.id, win.id, lose.id, w.id, s.id, cw.id], s.cell, `${host} broke the army of ${L(lose.id)} at ${L(lm.id)}.${tail}`, weight);
  };

  if (outer.length && !(lose.members.length <= 3 && ratio > 1.6 && pool.includes(lose.capital) && !guarded)) {
    outer.sort((p, q) => cellAngle(T, S[p].cell, winCap.cell) - cellAngle(T, S[q].cell, winCap.cell) || p - q);
    const n = Math.min(outer.length, 1 + Math.floor(lose.members.length / 10));
    const got = outer.slice(0, n).map((m) => S[m]);
    battle(got[0]);
    got.forEach(take);
    gain(n);
    const list = got.slice(0, 3).map((s) => L(s.id));
    const names = got.length > 3 ? `${list.join(', ')} and ${got.length - 3} more` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
    const big = got.reduce((a, s) => Math.max(a, s.peak), 0);
    emit(x, year, 'settlement-captured', [got[0].id, win.id, lose.id, w.id, ...got.slice(1).map((s) => s.id)], got[0].cell, `${L(win.id)} took ${names} from ${L(lose.id)}.`, (w.taken.length > n ? 2 : 10) + Math.min(w.taken.length > n ? 16 : 30, Math.log10(big + 1) * 9 - 18) + Math.min(10, n * 2));
    aftermath();
    return;
  }
  // Only the capital is left to take.
  if (guarded) return;
  const capital = S[lose.capital];
  battle(capital);
  if (lose.members.length <= 3) {
    const all = lose.members.map((m) => S[m]);
    const tier = lose.tier;
    const rl = ruler(x, lose);
    const was = `${titleIn(lose, rl)} ${L(rl.id)}`;
    all.forEach(take);
    gain(all.length);
    w.result = 'conquest';
    endState(x, lose, year, 'conquered', win);
    finishWar(x, w, year);
    // The last ruler dies with the realm or lives on with a claim; either way the house remembers.
    let fate: string;
    if (!alive(rl)) fate = `${was} was the last to rule it`;
    else if (lo(rw, MERCY, 38) || keyed(x.seed, 'last-stand', lose.id) < 0.25) {
      die(x, rl, year, lo(rw, MERCY, 38) ? 'executed' : 'battle');
      fate = lo(rw, MERCY, 38) ? `${was}, the last to rule it, was put to death` : `${was}, the last to rule it, died on the walls`;
    } else {
      const to = exile(x, rl, lose, win, year);
      fate = to ? `${was}, the last to rule it, fled to ${L(to.id)}` : `${was} was the last to rule it`;
    }
    addGrudge(x, familyOf(x, rl), familyOf(x, rw), year, 'conquered', `the fall of ${L(lose.id)}`, win.id, capital.id);
    const tail = deed(rw, 'conquests') >= 2 ? giveEpithet(x, rw, year, 'conquest', 0.7) : '';
    emit(
      x, year, 'state-conquered', [lose.id, win.id, capital.id, rw.id, rl.id, w.id, rw.family, rl.family], capital.cell,
      `${L(capital.id)} fell${cruel ? ' and was sacked' : ''}. ${L(lose.id)} was no more: ${fate}, and its lands passed to ${L(win.id)}.${tail}`,
      26 + tier * 3 + Math.min(44, lose.peak * 1.1), 'conquest',
    );
    aftermath();
    retitle(x, win, year);
    return;
  }
  take(capital);
  gain(2);
  lose.unrestUntil = year + 15;
  const rl = ruler(x, lose);
  emit(x, year, 'settlement-captured', [capital.id, win.id, lose.id, w.id, rl.id], capital.cell, `${L(win.id)} stormed ${L(capital.id)}, the capital of ${L(lose.id)}.${giveEpithet(x, rl, year, 'lost', 0.3)}`, 44 + Math.min(20, Math.log10(capital.peak + 1) * 5 - 8));
  aftermath();
  moveCapital(x, lose, year, 'Driven from its seat,');
  if (lose.ended === null && alive(rl)) moveHousehold(x, rl, lose.capital, year);
}

function warYear(x: Ctx, w: War, year: number): void {
  const h = x.h, S = h.settlements;
  const a = h.states[w.a], b = h.states[w.b];
  if (a.ended !== null || b.ended !== null) {
    finishWar(x, w, year, true);
    return;
  }
  // A careful or a gentle ruler who is losing asks for terms.
  if (year > w.start) for (const [me, lost] of [[a, w.gainB - w.gainA], [b, w.gainA - w.gainB]] as [State, number][]) {
    const r = ruler(x, me);
    if (lost >= 1 && (lo(r, COURAGE, 38) || hi(r, MERCY, 68)) && hot(x, me.key, year, P.PEACE) < 0.4) {
      finishWar(x, w, year, false, me);
      return;
    }
  }
  const edge = (st: State) => {
    const c = leaderOf(x, st);
    return (0.63 + c.traits[COURAGE] / 250 + c.traits[CUNNING] / 300) * armsOf(S[st.capital].know) * (ageOf(c, year) < 16 ? 0.8 : 1);
  };
  const sa = strength(a) * edge(a) * (0.5 + hot(x, a.key, year, P.WAR_A));
  const sb = strength(b) * edge(b) * (S[b.capital].know & KNOWS.masonry ? 1.25 : 1.15) * (0.5 + hot(x, b.key, year, P.WAR_B));
  const [win, lose] = sa > sb * 1.1 ? [a, b] : sb > sa * 1.25 ? [b, a] : [null, null];
  if (win && lose) {
    const c = leaderOf(x, lose);
    campaign(x, w, win, lose, year, win === a ? sa / sb : sb / sa);
    // Those who lead a beaten host do not always come home.
    if (lose.ended === null && alive(c) && ageOf(c, year) >= 16 && keyed(x.seed, 'fall', w.id, year) < 0.08) {
      const isRuler = c.rules === lose.idx;
      fell(x, c, year, 'battle');
      // A ruler's fall is told with the succession it brings.
      if (isRuler) checkThrone(x, lose, year);
      else {
        lose.general = -1;
        if (lose.members.length >= 5 || c.epithet) emit(x, year, 'person-died', [c.id, lose.id, win.id, w.id, c.family], S[lose.capital].cell, `${L(c.id)}, general of ${L(lose.id)}, fell fighting the host of ${L(win.id)}.`, 14 + Math.min(20, lose.members.length));
      }
    }
  }
  if (w.end === null && year >= w.until) finishWar(x, w, year);
}

function considerWar(x: Ctx, st: State, year: number): void {
  const h = x.h, S = h.settlements;
  const r = ruler(x, st);
  const mine = strength(st) * armsOf(S[st.capital].know);
  const seen = new Set<number>();
  let best: State | null = null, bestScore = 0, bestRatio = 0;
  const capital = S[st.capital];
  for (const m of st.members) {
    for (const o of S[m].adj) {
      const so = S[o];
      if (so.ended !== null || so.state < 0 || so.state === st.idx || seen.has(so.state)) continue;
      seen.add(so.state);
      const t = h.states[so.state];
      if (t.ended !== null || t.war >= 0 || year < t.peaceUntil) continue;
      const ratio = mine / Math.max(1, strength(t) * armsOf(S[t.capital].know));
      const tc = S[t.capital];
      const rt = ruler(x, t);
      // An old wrong between the two houses draws the sword; shared blood or a marriage stays it.
      const feud = grudgeBetween(x, r.fam, rt.fam) ? 1.7 : r.fam === rt.fam || r.spouses.some((id) => personOf(x, id)!.father === rt.id || personOf(x, id)!.mother === rt.id) ? 0.4 : 1;
      const score = Math.min(ratio, 3) * feud * (tc.faith !== capital.faith ? 1.4 : 1) * (tc.culture !== capital.culture ? 1.2 : 1) * (0.6 + 0.8 * keyed(x.seed, 'war-target', st.id, t.id, year));
      if (score > bestScore) {
        bestScore = score;
        best = t;
        bestRatio = ratio;
      }
    }
  }
  if (!best) return;
  if (bestRatio < 0.6 && !hi(r, AMBITION, 68)) return;
  if (bestRatio < 1.15 && lo(r, COURAGE, 38)) return;
  const bc = S[best.capital];
  const feud = grudgeBetween(x, r.fam, ruler(x, best).fam);
  const why =
    feud ? `to avenge ${feud.g.cause}${year - feud.g.since >= 25 ? `, ${year - feud.g.since} years before` : ''}`
    : hi(r, PIETY) && bc.faith !== capital.faith && capital.faith >= 0 ? `to bring it to ${L(h.faiths[capital.faith].id)}`
    : hi(r, AMBITION) ? ['hungry for more land', `to make ${her(r)} name with the sword`, 'claiming its border towns', `because ${she(r)} could`][keyedInt(4, x.seed, 'why', st.id, year)]
    : hi(r, CUNNING) ? 'on a forged claim'
    : hi(r, GREED) ? 'for its granaries and its tolls'
    : lo(r, MERCY) ? 'for plunder'
    : bc.culture !== capital.culture ? 'to settle old grudges between their peoples'
    : 'over the border country';
  declareWar(x, st, best, year, why);
}

function considerUnion(x: Ctx, st: State, year: number): void {
  const h = x.h, S = h.settlements;
  const capital = S[st.capital];
  for (const m of st.members) {
    for (const o of S[m].adj) {
      const so = S[o];
      if (so.ended !== null || so.state < 0 || so.state === st.idx) continue;
      const t = h.states[so.state];
      if (t.ended !== null || t.war >= 0 || t.members.length > 5 || t.pop > st.pop || year < t.protectedUntil) continue;
      const tc = S[t.capital];
      if (tc.culture !== capital.culture || tc.faith !== capital.faith) continue;
      // A union is sealed by a wedding where each house has someone free to wed.
      const r = ruler(x, st), rt = ruler(x, t);
      const free = (head: Person, at: number): Person[] =>
        [head, ...childrenOf(x, head)].filter((p) => alive(p) && p.spouse < 0 && ageOf(p, year) >= 16 && ageOf(p, year) <= 50 && stateOf(x, p) === at);
      let pair: [Person, Person] | null = null;
      if (r.fam !== rt.fam) for (const a of free(r, st.idx)) {
        const b = free(rt, t.idx).find((q) => q.female !== a.female);
        if (b) {
          pair = [a, b];
          break;
        }
      }
      const say = (p: Person, head: Person, of: State): string => (p === head ? `${titled(x, p)} of ${L(of.id)}` : `${L(p.id)}, ${kinWord(x, p, head)} of ${titled(x, head)} of ${L(of.id)},`);
      let text = `By treaty ${L(t.id)} was joined to ${L(st.id)}. ${L(tc.id)} kept its laws but not its crown.`;
      const ids = [t.id, st.id, tc.id];
      if (pair) {
        const [a, b] = pair;
        text = `${say(b, rt, t)} married ${say(a, r, st)}, and by that marriage ${L(t.id)} was joined to ${L(st.id)}. ${L(tc.id)} kept its laws but not its crown.`;
        ids.push(a.id, b.id, a.family, b.family);
        const feud = grudgeBetween(x, a.fam, b.fam);
        if (feud) {
          feud.g.settled = year;
          text += ` The old quarrel between ${L(a.family)} and ${L(b.family)} was laid to rest.`;
        }
        wed(a, b, year);
        if (b.rules < 0) b.deeds.guest = 1;
      }
      const moved = t.members.slice();
      for (const k of moved) setState(x, S[k], st.idx, year);
      endState(x, t, year, 'union', st);
      if (pair && alive(pair[1])) moveHousehold(x, pair[1], pair[0].home, year);
      emit(x, year, 'state-union', ids, tc.cell, text, 34 + Math.min(20, moved.length * 3), 'union');
      return;
    }
  }
}

// ---- thrones ----

const HOW_DIED: Record<DeathCause, string> = {
  age: 'died', sickness: 'died of a fever', battle: 'fell in battle', plague: 'died of the plague', killed: 'was killed', executed: 'was put to death', childbirth: 'died in childbed',
};
const years = (n: number): string => `${n} ${n === 1 ? 'year' : 'years'}`;

/** If the throne stands empty because its holder has died, fill it. */
function checkThrone(x: Ctx, st: State, year: number): void {
  if (st.ended !== null || st.ruler < 0) return;
  const r = x.h.people[st.ruler];
  if (!alive(r)) succession(x, st, year, r);
}

/** Who is next in line, kept up to date so the cast and the caps know. */
function nameHeir(x: Ctx, st: State, year: number): void {
  const h = x.h;
  const line = lineOf(x, ruler(x, st));
  const next = line.find((q) => !q.deeds.guest) ?? null;
  const ni = next ? next.idx : -1;
  if (ni === st.heirP) return;
  if (st.heirP >= 0) endRole(h.people[st.heirP], 'heir', year);
  st.heirP = ni;
  if (next) {
    next.line = true;
    startRole(next, 'heir', year, st.id);
  }
}

function succession(x: Ctx, st: State, year: number, old: Person): void {
  const h = x.h, S = h.settlements;
  const capital = S[st.capital];
  const reign = year - st.since;
  const n = st.members.length;
  const was = `${titleIn(st, old)} ${L(old.id)} of ${L(st.id)}`;
  const after = `${HOW_DIED[old.cause ?? 'age']} ${reign < 1 ? 'within a year of taking the throne' : `after ${years(reign)} on the throne`}`;
  uncrown(x, st, year, old.cause === 'battle' || old.cause === 'killed' || old.cause === 'executed' ? 'killed' : 'died');
  if (st.regent >= 0) {
    endRole(h.people[st.regent], 'regent', year);
    st.regent = -1;
  }
  if (st.heirP >= 0) endRole(h.people[st.heirP], 'heir', year);
  st.heirP = -1;
  const line = lineOf(x, old).filter((q) => !q.deeds.guest);
  const heir = line[0] ?? null;
  if (!heir) {
    dynastyEnd(x, st, year, old, `${was} ${after}`);
    return;
  }
  const young = ageOf(heir, year) < 16;
  const rival = line.slice(1).find((q) => ageOf(q, year) >= 16 && hi(q, AMBITION, 62) && stateOf(x, q) === st.idx) ?? null;
  if (rival && keyed(x.seed, 'dispute', st.id, year) < (young ? 0.5 : 0.28 + (rival.traits[AMBITION] - 62) / 120)) {
    dispute(x, st, year, old, heir, rival, `${was} ${after}`);
    return;
  }
  const kin = kinWord(x, heir, old);
  crown(x, st, heir, year);
  if (young) {
    const a = ageOf(heir, year);
    let regent: Person | null = null;
    for (const id of old.spouses) {
      const sp = personOf(x, id)!;
      if (alive(sp) && stateOf(x, sp) === st.idx) regent = sp;
    }
    regent ??= line.find((q) => q !== heir && ageOf(q, year) >= 20 && stateOf(x, q) === st.idx) ?? null;
    if (!regent && st.general >= 0 && alive(h.people[st.general])) regent = h.people[st.general];
    let text = `${was} ${after}. ${cap(her(old))} ${kin} ${L(heir.id)} was ${a < 1 ? 'not yet a year' : years(a)} old. `;
    const ids = [heir.id, old.id, st.id, heir.family];
    if (regent) {
      st.regent = regent.idx;
      startRole(regent, 'regent', year, st.id);
      ids.push(regent.id);
      const rk = kinWord(x, regent, heir);
      text += `${rk.startsWith('kins') ? `${L(regent.id)}` : `${cap(her(heir))} ${rk} ${L(regent.id)}`} ruled in ${her(heir)} name.`;
    } else text += `The elders of ${L(capital.id)} ruled in ${her(heir)} name.`;
    text += giveEpithet(x, heir, year, 'child', 0.25);
    emit(x, year, 'regency', ids, capital.cell, text, 20 + Math.min(24, n * 1.5), 'regency');
    return;
  }
  // Routine successions in small realms are kept in the line of rulers, not in the chronicle.
  if (n >= 6 || reign >= 30 || old.epithet || (old.cause !== 'age' && old.cause !== null) || h.stats.states[h.stats.states.length - 1] <= 4) {
    emit(
      x, year, 'ruler-succeeded', [heir.id, old.id, st.id, heir.family], capital.cell,
      `${was} ${after}. ${cap(her(old))} ${kin} ${L(heir.id)} followed.`,
      8 + Math.min(26, n * 1.5) + (reign >= 30 ? 6 : 0) + (old.epithet ? 6 : 0),
    );
  }
}

/** Two of the blood both want the throne. One gets it; what becomes of the other is the story. */
function dispute(x: Ctx, st: State, year: number, old: Person, heir: Person, rival: Person, lead: string): void {
  const h = x.h, S = h.settlements;
  const capital = S[st.capital];
  const n = st.members.length;
  const young = ageOf(heir, year) < 16;
  const sh = heir.traits[CHARISMA] + heir.traits[COURAGE] + (young ? -40 : 15) + 40 * keyed(x.seed, 'dispute-a', st.id, year);
  const sr = rival.traits[AMBITION] + rival.traits[CUNNING] + 40 * keyed(x.seed, 'dispute-b', st.id, year);
  const [win, lose] = sr > sh ? [rival, heir] : [heir, rival];
  const hk = kinWord(x, heir, old), rk = kinWord(x, rival, old);
  crown(x, st, win, year);
  let text = `${lead}. ${hk === rk && !young && /(son|daughter|brother|sister|nephew|niece)$/.test(hk) ? `${cap(her(old))} ${hk}s ${L(heir.id)} and ${L(rival.id)}` : `${cap(her(old))} ${hk} ${L(heir.id)}${young ? `, a child of ${ageOf(heir, year)},` : ''} and ${her(old)} ${rk} ${L(rival.id)}`} both claimed the throne. ${sr > sh ? `${L(rival.id)} had the spears` : `The realm held to ${L(heir.id)}`}.`;
  const ids = [win.id, lose.id, old.id, st.id, win.family];
  let first: First = 'dispute';
  if (lo(win, MERCY, 30) && keyed(x.seed, 'kinslay', st.id, year) < 0.7) {
    die(x, lose, year, 'killed');
    text += ` ${L(lose.id)} was put to death.${giveEpithet(x, win, year, 'kinslayer', 0.8)}`;
  } else if (ageOf(lose, year) < 16) text += ` The child was kept at court, and watched.`;
  else {
    // The loser will not kneel: a realm of their own, a town of their own, or exile. Their house parts from the old one.
    const mainHouse = familyOf(x, win);
    const part = (where: Settlement | null) => {
      const fam = cadetHouse(x, lose, year, where);
      addGrudge(x, fam, mainHouse, year, 'passed-over', `the throne of ${L(st.id)} denied to ${L(lose.id)}`, st.id, capital.id);
      ids.push(fam.id);
    };
    if (h.settings.rules.breakaways && n >= 5 && st.war < 0) {
      part(null);
      const ns = breakaway(x, st, year, 'succession', null, lose, (ns2, top, towns) => `${text} ${L(lose.id)} would not kneel: ${she(lose)} raised a banner at ${L(top.id)} and founded ${L(ns2.id)}, ${towns}. So ${L(lose.family)} parted from ${L(mainHouse.id)}.`);
      if (ns) return;
    }
    {
      const d = tryFound(x, capital, year, lose, true);
      if (d) {
        if (lose.fam === mainHouse.idx) part(d);
        first = 'rival-camp';
        ids.push(d.id);
        text += ` ${L(lose.id)} would not kneel. ${cap(she(lose))} left ${L(capital.id)} with those who would follow and founded ${L(d.id)}${where(x, d.cell)}.`;
        emit(x, year, 'heir-departed', ids, d.cell, text, 28 + Math.min(30, n * 2), first);
        return;
      }
      const to = exile(x, lose, st, null, year);
      if (to && lose.fam === mainHouse.idx) part(null);
      text += to ? ` ${L(lose.id)} fled to ${L(to.id)} and did not forget.` : ` ${L(lose.id)} left the realm and was not heard of again.`;
    }
  }
  emit(x, year, 'succession-disputed', ids, capital.cell, text, 26 + Math.min(30, n * 2), first);
}

/** A ruler dies with no one of the blood to follow. Someone else takes the seat, and a new house rules. */
function dynastyEnd(x: Ctx, st: State, year: number, old: Person, lead: string): void {
  const h = x.h, S = h.settlements;
  const capital = S[st.capital];
  const fam = familyOf(x, old);
  let nu: Person | null = null, how = '';
  if (st.general >= 0 && alive(h.people[st.general])) {
    nu = h.people[st.general];
    how = `The host raised its general, ${L(nu.id)}, in ${her(old)} place`;
  }
  if (!nu) {
    let town: Settlement | null = null;
    for (const m of st.members) {
      const s = S[m];
      if (s.leader >= 0 && alive(h.people[s.leader]) && (!town || s.pop > town.pop)) town = s;
    }
    if (town) {
      nu = h.people[town.leader];
      how = `The great families chose ${L(nu.id)} of ${L(nu.family)}, who led ${L(town.id)}`;
    }
  }
  let fresh = false;
  if (!nu) {
    nu = newcomer(x, capital, year, 'chosen', { charisma: 10 });
    fresh = true;
    how = `The elders of ${L(capital.id)} chose ${L(nu.id)}, one of their own`;
  }
  crown(x, st, nu, year);
  if (fresh) household(x, nu, year);
  emit(
    x, year, 'dynasty-ended', [st.id, old.id, nu.id, fam.id, nu.family], capital.cell,
    `${lead} and left no heir of ${her(old)} blood.${fam.living <= 0 && fam.members.length > 2 ? ` ${L(fam.id)} ended with ${herself(old)}.` : ''} ${how}.`,
    24 + Math.min(30, st.members.length * 2), 'dynasty-end',
  );
}

/** Someone takes the throne from a living ruler: an ambitious kinsman, the general, a regent, or a captain no one had heard of. */
function coup(x: Ctx, st: State, year: number, by: Person | null = null): void {
  const h = x.h, S = h.settlements;
  const old = ruler(x, st);
  if (st.since === year || !alive(old)) return;
  const capital = S[st.capital];
  let u = by, how = by ? 'regent' : '';
  if (!u) {
    const kin = lineOf(x, old)
      .filter((q) => ageOf(q, year) >= 18 && hi(q, AMBITION, 60) && stateOf(x, q) === st.idx)
      .sort((a, b) => b.traits[AMBITION] - a.traits[AMBITION] || (a.id < b.id ? -1 : 1))[0] ?? null;
    const gen = st.general >= 0 && alive(h.people[st.general]) && hi(h.people[st.general], AMBITION, 50) ? h.people[st.general] : null;
    const k = keyed(x.seed, 'usurper', st.id, year);
    if (kin && k < 0.45) [u, how] = [kin, 'kin'];
    else if (gen && k < 0.85) [u, how] = [gen, 'general'];
    else [u, how] = [newcomer(x, capital, year, 'usurper', { ambition: 25, courage: 10, cunning: 8 }, 24, 20), 'new'];
  }
  const was = `${titleIn(st, old)} ${L(old.id)} of ${L(st.id)}`;
  const who =
    how === 'kin' ? `${L(u.id)}, ${kinWord(x, u, old)} of the ${titleIn(st, old).toLowerCase()},`
    : how === 'general' ? `${L(u.id)}, general of the realm,`
    : how === 'regent' ? `The regent ${L(u.id)}`
    : `${L(u.id)}, a captain of the guard,`;
  const oldFam = familyOf(x, old), sameHouse = u.fam === old.fam;
  const next = lineOf(x, old).find((q) => q !== u) ?? null;
  uncrown(x, st, year, 'deposed');
  if (st.regent >= 0) {
    endRole(h.people[st.regent], 'regent', year);
    st.regent = -1;
  }
  let fate: string;
  const kill = lo(u, MERCY, how === 'regent' ? 50 : 40);
  if (kill) {
    die(x, old, year, 'killed');
    fate = 'was put to death';
    // The next of the old line gets away, and carries the claim.
    if (!sameHouse && next && alive(next) && ageOf(next, year) >= 10) exile(x, next, st, null, year);
  } else {
    const to = exile(x, old, st, null, year);
    fate = to ? `fled to ${L(to.id)}` : 'was sent into exile';
  }
  crown(x, st, u, year);
  if (how === 'new') household(x, u, year);
  if (!sameHouse) addGrudge(x, oldFam, familyOf(x, u), year, 'usurped', `the taking of ${L(capital.id)} from ${L(old.id)}`, st.id, capital.id);
  let text = `${who} took the hall of ${L(capital.id)} by night. ${was} ${fate}.`;
  text += sameHouse && kill ? giveEpithet(x, u, year, 'kinslayer', 0.7) : giveEpithet(x, u, year, 'usurper', 0.2);
  emit(x, year, 'ruler-coup', [u.id, old.id, st.id, capital.id, u.family, old.family], capital.cell, text, 24 + Math.min(30, st.members.length * 2), 'coup');
}

/** Houses that lost a throne or a realm try, now and then, to take it back. The wrong may be generations old by then. */
function pressClaims(x: Ctx, year: number): void {
  const h = x.h, live = h.live, S = h.settlements;
  for (const fi of live.claims.slice()) {
    const fam = h.families[fi];
    const g = fam.grudges.find((q) => q.settled === null && (q.kind === 'usurped' || q.kind === 'conquered'));
    if (!g || fam.living <= 0 || year - g.since > 120) {
      if (g && fam.living > 0) g.settled = year;
      live.claims.splice(live.claims.indexOf(fi), 1);
      continue;
    }
    if (year - g.since < 6 || keyed(x.seed, 'claim', fam.id, year) >= 0.005) continue;
    let c: Person | null = null;
    for (const id of fam.members) {
      const p = personOf(x, id)!;
      const a = ageOf(p, year);
      if (!alive(p) || p.marriedIn || p.rules >= 0 || p.fam !== fi || a < 18 || a > 60) continue;
      if (!c || p.born < c.born || (p.born === c.born && p.id < c.id)) c = p;
    }
    if (!c) continue;
    let target = h.states[h.index[g.seat!].idx];
    while (target.ended !== null && target.heir) target = h.states[h.index[target.heir].idx];
    const town = g.town ? S[h.index[g.town].idx] : null;
    if (g.kind === 'conquered' && town && town.ended === null && town.state >= 0) target = h.states[town.state];
    if (target.ended !== null || (g.kind === 'conquered' && (!town || town.ended !== null || town.state < 0))) {
      g.settled = year;
      continue;
    }
    const cur = ruler(x, target);
    if (cur.fam === fi || target.since === year) continue;
    const seat = S[target.capital];
    const intro = `${years(year - g.since)} after ${g.cause}, ${L(c.id)} of ${L(fam.id)}`;
    const odds = 0.32 + (c.traits[COURAGE] + c.traits[CUNNING] - 100) / 300 + (lo(cur, CHARISMA, 40) ? 0.12 : 0) + (year < target.unrestUntil ? 0.15 : 0);
    if (keyed(x.seed, 'claim-wins', fam.id, year) >= odds) {
      const text = `${intro} tried to win back what ${her(c)} house had lost. ${titled(x, cur)} of ${L(target.id)} took ${herself(c)} and had ${herself(c)} put to death.`;
      die(x, c, year, 'executed');
      emit(x, year, 'restoration', [c.id, fam.id, target.id, cur.id, cur.family], seat.cell, text, 18 + Math.min(20, target.members.length));
      continue;
    }
    if (g.kind === 'usurped' || town === seat || !town) {
      const was = `${titleIn(target, cur)} ${L(cur.id)}`;
      const curFam = familyOf(x, cur);
      uncrown(x, target, year, 'deposed');
      let fate: string;
      if (lo(c, MERCY, 45)) {
        die(x, cur, year, 'killed');
        fate = 'was put to death';
      } else {
        const to = exile(x, cur, target, null, year);
        fate = to ? `fled to ${L(to.id)}` : 'was driven out';
      }
      crown(x, target, c, year);
      g.settled = year;
      addGrudge(x, curFam, fam, year, 'usurped', `the taking of ${L(seat.id)} from ${L(cur.id)}`, target.id, seat.id);
      emit(
        x, year, 'restoration', [c.id, fam.id, target.id, cur.id, seat.id, cur.family], seat.cell,
        `${intro} came back to ${L(seat.id)} with hired spears and took the throne of ${L(target.id)}. ${was} ${fate}.${giveEpithet(x, c, year, 'restored', 0.7)}`,
        34 + Math.min(30, target.members.length * 2), 'restoration',
      );
    } else if (h.settings.rules.breakaways && target.war < 0) {
      const ns = breakaway(x, target, year, 'restoration', town, c, (ns2, top, towns) => {
        startRole(c!, 'rebel', year, ns2.id);
        return `${intro} raised ${L(top.id)} against ${L(target.id)} and was hailed as ${titleIn(ns2, c!).toLowerCase()} of ${L(ns2.id)}, ${towns}.${giveEpithet(x, c!, year, 'restored', 0.7)}`;
      });
      if (ns) g.settled = year;
    }
  }
}

// ---- lives ----

/** What the chronicle says when someone notable who held no throne dies. Most deaths go unremarked. */
function obituary(x: Ctx, p: Person, year: number, at: Settlement): void {
  const h = x.h;
  const a = ageOf(p, year);
  const done = p.roles.filter((r) => r.role === 'inventor' || r.role === 'explorer' || r.role === 'priest' || r.role === 'founder' || r.role === 'rebel' || r.role === 'general');
  const first = h.firsts.grave === undefined && a >= 14;
  // Remembered: the first grave, anyone with a name earned, and those who found or taught something.
  const made = (r: (typeof done)[number]) => r.role === 'priest' || r.role === 'explorer' || (r.role === 'inventor' && h.discoveries[h.index[r.of!].idx].finds[0].by === p.id);
  if (!first && !p.epithet && !done.some(made)) return;
  const what = (r: (typeof done)[number]): string =>
    r.role === 'inventor' ? (h.discoveries[h.index[r.of!].idx].finds[0].by === p.id ? `who gave the world ${L(r.of!)}` : `who worked out ${L(r.of!)} unaided`) : r.role === 'explorer' ? `who first crossed the water to ${L(r.of!)}` : r.role === 'priest' ? `who first taught ${L(r.of!)}`
    : r.role === 'founder' ? `who founded ${L(r.of!)}` : r.role === 'rebel' ? `who raised ${L(r.of!)}` : `who led the hosts of ${L(r.of!)}`;
  const text = `${L(p.id)}${done.length ? `, ${what(done[0])},` : ` of ${L(p.family)}`} ${HOW_DIED[p.cause ?? 'age']} at ${L(at.id)}, ${a < 1 ? 'an infant' : `${a} years old`}.${first ? ` ${cap(she(p))} was laid in the earth with ${her(p)} tools beside ${herself(p)}.` : ''}`;
  emit(x, year, 'person-died', [p.id, at.id, p.family, ...done.map((r) => r.of!)], at.cell, text, 8 + (p.epithet ? 10 : 0) + Math.min(12, done.length * 6), first ? 'grave' : undefined);
}

/** Someone tracked has died of age or sickness: who follows them, and whether the chronicle says so. */
function passing(x: Ctx, p: Person, year: number, cause: DeathCause): void {
  const h = x.h, S = h.settlements;
  const s = S[p.home];
  const led = p.leads >= 0 ? S[p.leads] : null;
  const since = led ? (p.roles.find((r) => r.role === 'leader' && r.to === null)?.from ?? year) : year;
  die(x, p, year, cause);
  const told = inventorDied(x, p, year);
  if (p.rules >= 0) return; // the realm's own turn sees the empty throne
  if (!led || led.ended !== null) {
    if (!told) obituary(x, p, year, s);
    return;
  }
  // The head of a town: the eldest grown child takes their place, or the town goes without.
  const next = lineOf(x, p).find((q) => ageOf(q, year) >= 14 && q.leads < 0 && !q.deeds.guest && S[q.home].state === led.state) ?? null;
  if (next) {
    moveHousehold(x, next, led.idx, year);
    lead(x, led, next, year);
  }
  const first = h.firsts.grave === undefined;
  const founder = p.roles.some((r) => r.role === 'founder' && r.of === led.id);
  if (told) return;
  if (led.state >= 0 || (!first && !p.epithet && !founder && (year - since < 15 || h.states.length > 0))) {
    obituary(x, p, year, s);
    return;
  }
  const place = led.rank >= 2 ? 'town' : led.rank === 1 ? 'village' : 'camp';
  const text = `${L(p.id)}, who had led ${L(led.id)} for ${years(year - since)}, ${HOW_DIED[cause]}. ${
    next ? `${cap(her(p))} ${kinWord(x, next, p)} ${L(next.id)} led the ${place} after ${herself(p)}.` : `No one of ${her(p)} blood was left to lead, and the ${place} went on without a head.`
  }`;
  const ids = [p.id, led.id, p.family];
  if (next) ids.push(next.id);
  emit(x, year, 'person-died', ids, led.cell, text, h.states.length === 0 ? 18 : 9, first ? 'grave' : undefined);
}

/** A match for someone who must marry: a spare son or daughter of another house, in the same town, a neighbouring one, or a neighbouring court. */
function match(x: Ctx, p: Person, year: number): Person | null {
  const h = x.h, S = h.settlements;
  const home = S[p.home];
  const mine = home.state;
  let near: Set<number> | null = null;
  if (mine >= 0 && (p.rules >= 0 || h.states[mine].heirP === p.idx)) {
    near = new Set();
    for (const m of h.states[mine].members) for (const o of S[m].adj) if (S[o].ended === null && S[o].state >= 0 && S[o].state !== mine) near.add(S[o].state);
    if (h.states[mine].war >= 0) {
      const w = h.wars[h.states[mine].war];
      near.delete(w.a === mine ? w.b : w.a);
    }
  }
  let best: Person | null = null, bs = 0;
  for (const i of h.live.living) {
    const q = h.people[i];
    if (q.female === p.female || q.spouse >= 0 || q.fam === p.fam || !alive(q) || q.rules >= 0 || q.leads >= 0) continue;
    const a = ageOf(q, year);
    if (a < 16 || a > 45 || Math.abs(a - ageOf(p, year)) > 18) continue;
    const qs = S[q.home].state;
    if (qs >= 0 && h.states[qs].heirP === i) continue;
    // A fresh wrong between two houses is not mended by a wedding.
    const g = grudgeBetween(x, p.fam, q.fam);
    if (g && year - g.g.since < 20) continue;
    const close = q.home === p.home || home.adj.includes(q.home) || (near !== null && qs >= 0 && near.has(qs) && h.states[qs].capital === q.home);
    if (!close) continue;
    const score = 0.2 + keyed(x.seed, 'match', p.id, q.id);
    if (score > bs) {
      bs = score;
      best = q;
    }
  }
  return best;
}

function marry(x: Ctx, p: Person, year: number): void {
  const h = x.h, S = h.settlements;
  const q = keyed(x.seed, 'match?', p.id, year) < 0.75 ? match(x, p, year) : null;
  if (!q) {
    if (room(x)) commonerSpouse(x, p, year);
    return;
  }
  const here = S[p.home], there = S[q.home];
  const old = grudgeBetween(x, p.fam, q.fam);
  const feud = old && year - old.g.since >= 20 ? old : null;
  const stP = here.state >= 0 ? h.states[here.state] : null, stQ = there.state >= 0 ? h.states[there.state] : null;
  const headQ = stQ && stQ !== stP ? ruler(x, stQ) : there.leader >= 0 ? h.people[there.leader] : null;
  const kq = headQ && headQ !== q ? kinWord(x, q, headQ) : '';
  wed(p, q, year);
  q.deeds.guest = 1;
  if (p.rules >= 0) startRole(q, 'consort', year, h.states[p.rules].id);
  moveHousehold(x, q, p.home, year);
  // Told when it joins two camps, two courts, or two houses with a score to settle; otherwise it is only in the family tree.
  const courts = !!stP && !!stQ && stP !== stQ && (p.rules >= 0 || stP.heirP === p.idx);
  const camps = !stP && (p.leads >= 0 || here.leader >= 0);
  if (!(courts && p.rules >= 0 && stP!.members.length >= 5) && !(camps && h.states.length < 6) && !feud && h.firsts.wedding !== undefined) return;
  let text: string;
  if (!courts && p.rules >= 0) text = `${titled(x, p)} of ${L(stP!.id)} married ${L(q.id)} of ${L(q.family)}${here === there ? '' : `, from ${L(there.id)}`}.`;
  else if (courts) text = `${titled(x, p)}${p.rules >= 0 ? '' : `, heir`} of ${L(stP!.id)} married ${L(q.id)}${kq && !kq.startsWith('kins') ? `, ${kq} of ${titled(x, headQ!)} of ${L(stQ!.id)}` : ` of ${L(q.family)}, from ${L(there.id)}`}.`;
  else if (here === there) text = `${L(p.id)} of ${L(p.family)} and ${L(q.id)} of ${L(q.family)} were wed at ${L(here.id)}, and two families that had shared one fire became one kin.`;
  else text = `${L(q.id)} of ${L(q.family)} left ${L(there.id)} to marry ${L(p.id)} of ${L(p.family)} at ${L(here.id)}${camps ? ', and the two places counted each other kin from then on' : ''}.`;
  if (feud) {
    feud.g.settled = year;
    text += ` The old quarrel between the two houses, over ${feud.g.cause}, was laid to rest.`;
  }
  emit(x, year, 'wedding', [p.id, q.id, here.id, p.family, q.family], here.cell, text, courts ? 14 + Math.min(20, stP!.members.length) : feud ? 22 : 12, 'wedding');
}

/** A leader is challenged by someone of the same town who thinks they would lead it better. */
function challenge(x: Ctx, s: Settlement, p: Person, year: number): void {
  const h = x.h;
  let q: Person | null = null;
  for (const i of h.live.living) {
    const c = h.people[i];
    if (c.home !== s.idx || c === p || !alive(c) || c.marriedIn || c.father === p.id || c.mother === p.id) continue;
    const a = ageOf(c, year);
    if (a < 18 || a > 55 || c.traits[AMBITION] < 58) continue;
    if (!q || c.traits[AMBITION] > q.traits[AMBITION] || (c.traits[AMBITION] === q.traits[AMBITION] && c.id < q.id)) q = c;
  }
  if (!q) return;
  const st = p.rules >= 0 ? h.states[p.rules] : null;
  const since = st ? st.since : (p.roles.find((r) => r.role === 'leader' && r.to === null)?.from ?? year);
  const sp = p.traits[CHARISMA] + p.traits[COURAGE] + 50 * keyed(x.seed, 'challenge-a', s.id, year);
  const sq = q.traits[AMBITION] + q.traits[COURAGE] + 50 * keyed(x.seed, 'challenge-b', s.id, year) - 12;
  const [win, lose] = sq > sp ? [q, p] : [p, q];
  const place = s.rank >= 2 ? 'in the hall' : 'at the fire';
  let text = `${L(q.id)} of ${L(q.family)} challenged ${st ? `${titleIn(st, p)} ${L(p.id)}` : L(p.id)}, who had led ${L(s.id)} for ${years(year - since)}, ${place}. ${sq > sp ? `The people went with ${L(q.id)}` : `The people stood by ${L(p.id)}`}.`;
  const ids = [q.id, p.id, s.id, q.family, p.family];
  const winHouse = familyOf(x, win);
  if (win === q && st) {
    uncrown(x, st, year, 'deposed');
    crown(x, st, q, year);
  } else if (win === q) lead(x, s, q, year);
  let cell = s.cell;
  if (win === p && lo(p, MERCY, 30)) {
    die(x, lose, year, 'killed');
    text += ` ${L(p.id)} had ${herself(lose)} killed before the next moon.`;
    addGrudge(x, familyOf(x, lose), winHouse, year, 'killed', `the killing of ${L(lose.id)} at ${L(s.id)}`, null, s.id);
  } else {
    const d = tryFound(x, s, year, lose, true);
    if (d) {
      const fam = lose.fam === win.fam ? cadetHouse(x, lose, year, d) : familyOf(x, lose);
      addGrudge(x, fam, winHouse, year, 'challenged', `the casting-out of ${L(lose.id)} from ${L(s.id)}`, null, s.id);
      ids.push(d.id);
      if (fam.id !== ids[3] && fam.id !== ids[4]) ids.push(fam.id);
      cell = d.cell;
      text += ` ${L(lose.id)} left with those who would follow and built ${L(d.id)}${where(x, d.cell)}. The two families did not forgive each other.`;
    } else if (win === q) {
      addGrudge(x, familyOf(x, lose), winHouse, year, 'challenged', `the setting-aside of ${L(lose.id)} at ${L(s.id)}`, null, s.id);
      text += ` ${L(lose.id)} stayed, and ${her(lose)} family did not forgive it.`;
    }
  }
  emit(x, year, 'leader-challenged', ids, cell, text, h.states.length === 0 ? 24 : 14, 'challenge');
}

/** One year in the lives of everyone tracked: deaths, weddings, births, and a challenge now and then. */
function peopleYear(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements, live = h.live, P_ = h.people;
  live.living = live.living.filter((i) => alive(P_[i]));
  const list = live.living.slice();
  for (const i of list) {
    const p = P_[i];
    if (!alive(p)) continue;
    let s = S[p.home];
    if (s.ended !== null) {
      // Their town is gone: a ruler goes to the realm's seat, others to their kin, and the rest pass out of the record.
      const st = p.rules >= 0 ? h.states[p.rules] : null;
      const kin = p.spouse >= 0 ? P_[p.spouse] : personOf(x, p.father) ?? personOf(x, p.mother);
      if (st && S[st.capital].ended === null) setHome(p, st.capital, year);
      else if (kin && alive(kin) && S[kin.home].ended === null) setHome(p, kin.home, year);
      else if (p.rules < 0) {
        fade(x, p, year);
        continue;
      } else continue;
      s = S[p.home];
    }
    const a = year - p.born;
    if (year >= p.dies) {
      passing(x, p, year, a < 14 ? 'sickness' : 'age');
      continue;
    }
    if (a < 16) continue;
    if (p.spouse < 0) {
      if (!p.line && a < 40 && !p.marriedIn) {
        // The eldest child of whoever heads a town or a realm is expected to carry the line on.
        const par = personOf(x, p.father), mar = personOf(x, p.mother);
        const head = par && alive(par) && (par.rules >= 0 || par.leads >= 0) ? par : mar && alive(mar) && (mar.rules >= 0 || mar.leads >= 0) ? mar : null;
        if (head && lineOf(x, head)[0] === p) p.line = true;
      }
      if (p.line && a <= 52 && hot(x, p.key, year, P.JOIN) < 0.22) marry(x, p, year);
    } else if (p.female && a <= 42) {
      const sp = P_[p.spouse];
      const holder = p.line ? p : sp.line ? sp : null;
      if (holder && p.children.length < holder.want && hot(x, p.key, year, P.FOUND) < 0.24 && room(x)) {
        // The child belongs to the house of the parent whose home it is.
        const of = p.marriedIn || p.deeds.guest ? sp : sp.marriedIn || sp.deeds.guest ? p : holder;
        addPerson(x, { home: s, born: year, now: year, origin: `child|${p.id}|${p.children.length}`, father: sp, mother: p, family: familyOf(x, of) });
        if (hot(x, p.key, year, P.LEAVE) < 0.02) passing(x, p, year, 'childbirth');
      }
    }
    const chief = p.rules >= 0 && h.states[p.rules].members.length === 1 && h.states[p.rules].since < year && h.states[p.rules].war < 0;
    if (((p.leads >= 0 && s.state < 0 && s.idx === p.leads) || chief) && hot(x, p.key, year, P.CHALLENGE) < (lo(p, CHARISMA, 40) ? 0.03 : 0.014) * (chief ? 0.6 : 1)) challenge(x, s, p, year);
  }
}

/** Hold the caps: in any one realm (or free town), and in the whole world, the least needed pass out of the record. */
function holdCaps(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements, live = h.live, caps = h.settings.notables;
  const group = (p: Person): number => {
    const s = S[p.home];
    return s.state >= 0 ? s.state : h.states.length + s.idx;
  };
  // Count first; nearly every year nothing is over and that is all there is to do.
  const count = x.heads, at = x.headsAt;
  let n = 0, over = false;
  for (const i of live.living) {
    const p = h.people[i];
    if (!alive(p)) continue;
    n++;
    const g = group(p);
    if (at[g] !== year) {
      at[g] = year;
      count[g] = 0;
    }
    if (++count[g] > caps.perState) over = true;
  }
  if (!over && n <= caps.total) return;
  live.living = live.living.filter((i) => alive(h.people[i]));
  const ranked = live.living.map((i) => ({ p: h.people[i], r: relevance(x, h.people[i], year) })).sort((a, b) => a.r - b.r || (a.p.id < b.p.id ? -1 : 1));
  for (const { p } of ranked) {
    if (p.rules >= 0) continue;
    const g = group(p);
    if (count[g] <= caps.perState && n <= caps.total) continue;
    fade(x, p, year);
    count[g]--;
    n--;
  }
  live.living = live.living.filter((i) => alive(h.people[i]));
}

// ---- disasters ----

function plague(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements, live = h.live;
  let origin: Settlement | null = null, bestScore = 0;
  for (const s of S) {
    if (s.ended !== null || s.pop < 3000) continue;
    const score = hot(x, s.key, year, P.PLAGUE) * Math.log10(s.pop);
    if (score > bestScore) {
      bestScore = score;
      origin = s;
    }
  }
  if (!origin) return;
  live.lastPlague = year;
  const name = plagueName(x.seed + '|' + year);
  const seen = new Set<number>([origin.idx]);
  const q = [origin.idx];
  for (let i = 0; i < q.length && q.length < 600; i++) {
    const a = S[q[i]];
    for (const o of a.adj) {
      if (seen.has(o)) continue;
      const so = S[o];
      if (so.ended !== null) continue;
      seen.add(o);
      const road = live.routeKeys[a.idx < o ? `${a.idx}:${o}` : `${o}:${a.idx}`] !== undefined;
      if (hot(x, so.key, year, P.PLAGUE_HIT) < (road ? 0.85 : 0.5)) q.push(o);
    }
  }
  let dead = 0, emptied = 0;
  for (const idx of q) {
    const s = S[idx];
    const toll = s.pop * (0.18 + 0.3 * hot(x, s.key, year, P.PLAGUE_TOLL)) * (s.know & KNOWS.medicine ? 0.7 : 1);
    dead += toll;
    s.pop -= toll;
    if (s.pop < 60 && !s.pin) {
      endSettlement(x, s, year, 'plague');
      emptied++;
    }
  }
  const thousands = Math.max(1, Math.round(dead / 1000));
  // It does not spare the great.
  const struck = new Set(q);
  const fallen: Person[] = [];
  for (const i of live.living.slice()) {
    const p = h.people[i];
    if (!alive(p) || !struck.has(p.home)) continue;
    const a = ageOf(p, year);
    if (keyed(x.seed, 'plague-dead', p.id, year) >= (S[p.home].know & KNOWS.medicine ? 0.06 : 0.11) * (a < 10 || a > 55 ? 1.6 : 1)) continue;
    fallen.push(p);
  }
  const great = fallen.filter((p) => p.rules >= 0 || p.epithet).slice(0, 3).map((p) => (p.rules >= 0 ? `${titled(x, p)} of ${L(h.states[p.rules].id)}` : L(p.id)));
  const among = great.length ? ` Among the dead ${great.length === 1 ? 'was' : 'were'} ${great.length > 1 ? `${great.slice(0, -1).join(', ')} and ${great[great.length - 1]}` : great[0]}.` : '';
  for (const p of fallen) fell(x, p, year, 'plague');
  emit(
    x, year, 'plague', [origin.id, ...q.slice(1, 6).map((i) => S[i].id), ...fallen.filter((p) => p.rules >= 0 || p.epithet).slice(0, 3).map((p) => p.id)], origin.cell,
    `${cap(name)} broke out in ${L(origin.id)} and travelled the roads. ${q.length} ${q.length === 1 ? 'town' : 'towns'} buried some ${thousands} thousand dead${emptied ? `, and ${emptied} ${emptied === 1 ? 'was' : 'were'} left empty` : ''}.${among}`,
    44 + Math.min(38, q.length / 6), 'plague',
  );
  for (const p of fallen) if (p.rules >= 0) checkThrone(x, h.states[p.rules], year);
}

/** A death by plague or the sword, told by whatever caused it. A town's head is followed quietly by the next of the line. */
function fell(x: Ctx, p: Person, year: number, cause: DeathCause): void {
  const S = x.h.settlements;
  const led = p.leads >= 0 ? S[p.leads] : null;
  die(x, p, year, cause);
  inventorDied(x, p, year);
  if (!led || led.ended !== null) return;
  const next = lineOf(x, p).find((q) => ageOf(q, year) >= 14 && q.leads < 0 && !q.deeds.guest && S[q.home].state === led.state) ?? null;
  if (next) {
    moveHousehold(x, next, led.idx, year);
    lead(x, led, next, year);
  }
}

function famine(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements;
  let centre: Settlement | null = null, bestScore = -1;
  for (const s of S) {
    if (s.ended !== null) continue;
    const score = hot(x, s.key, year, P.FAMINE);
    if (score > bestScore) {
      bestScore = score;
      centre = s;
    }
  }
  if (!centre) return;
  const hit = hops(x, centre.idx, () => true, 3);
  let emptied = 0;
  for (const idx of hit.keys()) {
    const s = S[idx];
    s.pop *= (s.know & KNOWS.pottery ? 0.75 : 0.68) + 0.22 * hot(x, s.key, year, P.FAMINE_TOLL);
    if (s.pop < 60 && !s.pin) {
      endSettlement(x, s, year, 'famine');
      emptied++;
    }
  }
  const st = centre.state >= 0 ? h.states[centre.state] : null;
  const ids = [centre.id];
  if (st) ids.push(st.id);
  emit(
    x, year, 'famine', ids, centre.cell,
    `The rains failed${st ? ` in ${L(st.id)}` : ''}. Famine struck ${L(centre.id)}${hit.size === 2 ? ' and a town near it' : hit.size > 2 ? ` and ${hit.size - 1} towns round it` : ''}${emptied ? `; ${emptied} did not survive` : ''}.`,
    (hit.size < 5 ? 10 : 20) + Math.min(32, hit.size * 1.6), 'famine',
  );
}

function eruption(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements, T = x.T, live = h.live;
  if (!live.volcanoes.length) return;
  const lm = h.landmarks[live.volcanoes[keyedInt(live.volcanoes.length, x.seed, 'erupt-which', year)]];
  const near = 3.5 * T.mesh.spacing;
  const ids = [lm.id];
  let hit = 0, buried: Settlement | null = null;
  for (const s of S) {
    if (s.ended !== null) continue;
    const d = cellAngle(T, s.cell, lm.cell);
    if (d > near) continue;
    hit++;
    s.pop *= 0.35 + 0.35 * hot(x, s.key, year, P.FAMINE_TOLL);
    if (d < 1.6 * T.mesh.spacing && !s.pin && !buried) buried = s;
    if (ids.length < 6) ids.push(s.id);
  }
  if (buried) endSettlement(x, buried, year, 'eruption', 30);
  emit(
    x, year, 'eruption', ids, lm.cell,
    `${L(lm.id)} erupted${hit ? `. Ash fell on ${hit} ${hit === 1 ? 'town' : 'towns'}${buried ? `, and ${L(buried.id)} was buried` : ''}` : ' where no one lived to see it'}.`,
    hit ? 46 + Math.min(34, hit * 4) : 18, hit ? 'eruption' : undefined,
  );
}

// ---- the map of who holds what ----

function flushPatches(x: Ctx, year: number): void {
  const live = x.h.live;
  if (!live.patchCells.length) return;
  x.h.claims.diffs.push({ year, cells: Uint32Array.from(live.patchCells), vals: Uint16Array.from(live.patchVals) });
  live.patchCells = [];
  live.patchVals = [];
}

/**
 * Every settlement holds the land it can reach before a neighbour does. Reach grows with its
 * people and shrinks over hills and mountains. Costs are small whole numbers, so the flood
 * runs level by level with no heap.
 */
function recomputeClaims(x: Ctx, year: number): void {
  const h = x.h, live = h.live, sc = x.sc, { nbOff, nb, n } = x.T.mesh;
  const land = h.fields.land, claim = live.claim, levels = sc.levels;
  flushPatches(x, year);
  sc.prev.set(claim);
  claim.fill(0);
  for (const l of levels) l.length = 0;
  for (const s of h.settlements) {
    if (s.ended !== null) continue;
    sc.budget[s.idx + 1] = Math.min(CLAIM_MAX, 2 + 2.3 * Math.log2(Math.max(s.pop, 100) / 100));
    levels[0].push(s.cell * 65536 + s.idx + 1);
  }
  for (let k = 0; k <= CLAIM_MAX; k++) {
    const level = levels[k];
    for (let i = 0; i < level.length; i++) {
      const src = level[i] % 65536, c = (level[i] - src) / 65536;
      if (claim[c]) continue;
      claim[c] = src;
      const b = sc.budget[src];
      for (let j = nbOff[c]; j < nbOff[c + 1]; j++) {
        const o = nb[j];
        if (!land[o] || claim[o]) continue;
        const cost = k + sc.step[o];
        if (cost <= b) levels[cost].push(o * 65536 + src);
      }
    }
  }
  const cells: number[] = [], vals: number[] = [];
  for (let c = 0; c < n; c++) if (claim[c] !== sc.prev[c]) {
    cells.push(c);
    vals.push(claim[c]);
  }
  const log = h.claims;
  if (cells.length) log.diffs.push({ year, cells: Uint32Array.from(cells), vals: Uint16Array.from(vals) });
  if (!log.keys.length || year - log.keys[log.keys.length - 1].year >= KEY_EVERY) log.keys.push({ year, at: log.diffs.length, data: claim.slice() });
}

/** Settlements are neighbours when their lands touch, or when one was founded from the other across the sea. */
function rebuildNeighbours(x: Ctx): void {
  const h = x.h, S = h.settlements, { nbOff, nb, n } = x.T.mesh, claim = h.live.claim;
  for (const s of S) if (s.ended === null) s.adj = [];
  for (let c = 0; c < n; c++) {
    const a = claim[c];
    if (!a) continue;
    for (let k = nbOff[c]; k < nbOff[c + 1]; k++) {
      const o = nb[k];
      if (o <= c) continue;
      const b = claim[o];
      if (!b || b === a) continue;
      const sa = S[a - 1], sb = S[b - 1];
      if (!sa.adj.includes(b - 1)) {
        sa.adj.push(b - 1);
        sb.adj.push(a - 1);
      }
    }
  }
  const links = h.live.seaLinks;
  for (let i = 0; i < links.length; i += 2) {
    const sa = S[links[i]], sb = S[links[i + 1]];
    if (sa.ended !== null || sb.ended !== null || sa.adj.includes(sb.idx)) continue;
    sa.adj.push(sb.idx);
    sb.adj.push(sa.idx);
  }
}

function openRoutes(x: Ctx, year: number): void {
  const h = x.h, S = h.settlements, live = h.live;
  const sea = new Set<string>();
  for (let i = 0; i < live.seaLinks.length; i += 2) {
    const a = Math.min(live.seaLinks[i], live.seaLinks[i + 1]), b = Math.max(live.seaLinks[i], live.seaLinks[i + 1]);
    sea.add(`${a}:${b}`);
  }
  const nS = S.length;
  for (let i = 0; i < nS; i++) {
    const a = S[i];
    if (a.ended !== null || a.pop < 1500) continue;
    for (const o of a.adj) {
      if (o <= i) continue;
      const b = S[o];
      if (b.ended !== null || b.pop < 1500) continue;
      const key = `${i}:${o}`;
      if (live.routeKeys[key] !== undefined) continue;
      const kind = sea.has(key) ? 'sea' : 'road';
      live.routeKeys[key] = h.routes.length;
      h.routes.push({ a: i, b: o, kind, from: year, to: null });
      a.routes++;
      b.routes++;
      const first: First = kind === 'sea' ? 'sea-lane' : 'road';
      if (h.firsts[first] === undefined || (a.pop >= 10000 && b.pop >= 10000)) {
        emit(
          x, year, 'route-opened', [a.id, b.id], a.cell,
          kind === 'sea' ? `Ships began to sail each season between ${L(a.id)} and ${L(b.id)}.` : `A road was laid between ${L(a.id)} and ${L(b.id)}.`, 14, first,
        );
      }
    }
  }
}

function wonders(x: Ctx, year: number): void {
  const h = x.h, f = h.fields;
  for (const s of h.settlements) {
    if (s.ended !== null || s.wonder || s.pop < 40000) continue;
    if (keyed(x.seed, 'wonder', s.id, year) > 0.04) continue;
    s.wonder = true;
    const name = wonderName(x.seed + '|' + s.id, L(s.id), f.coast[s.cell] === 1, f.river[s.cell] === 1, s.faith >= 0);
    const lm = addLandmark(x, 'wonder', s.cell, year, name, false, s.id);
    if (!lm) continue;
    const st = s.state >= 0 ? h.states[s.state] : null;
    const ids = [lm.id, s.id];
    if (st) ids.push(st.id, ruler(x, st).id, ruler(x, st).family);
    emit(
      x, year, 'wonder-built', ids, s.cell,
      st ? `${titled(x, ruler(x, st))} of ${L(st.id)} raised ${L(lm.id)}. Travellers came from far countries to see it.${giveEpithet(x, ruler(x, st), year, 'builder', 0.6)}` : `The people of ${L(s.id)} raised ${L(lm.id)}.`, 58 + Math.min(12, s.pop / 10000), 'wonder',
    );
  }
}

// ---- authored items ----

function pinSettlement(x: Ctx, a: Extract<Authored, { kind: 'settlement' }>, year: number): void {
  const h = x.h, live = h.live, S = h.settlements, T = x.T;
  const v = lonLatToXYZ(a.lon, a.lat);
  const cell = nearestCell(T.mesh, v[0], v[1], v[2]);
  if (!h.fields.land[cell]) {
    live.pinBroken[a.id] = 'The site is under the sea.';
    return;
  }
  if (live.occ[cell]) {
    // Somebody already lives there: that settlement becomes the pinned one, under the pin's name.
    const s = S[live.occ[cell] - 1];
    s.pin = a.id;
    if (a.name && s.names[s.names.length - 1].name !== a.name) s.names.push({ year, name: a.name });
    live.pinEntity[a.id] = s.id;
    return;
  }
  if (h.index[`s:${cell}:${year}`] || S.length >= MAX_SETTLEMENTS) {
    live.pinBroken[a.id] = 'A settlement on this site was lost in the same year.';
    return;
  }
  let nearest: Settlement | null = null, nd = Infinity;
  for (const s of S) {
    if (s.ended !== null) continue;
    const d = cellAngle(T, s.cell, cell);
    if (d < nd) {
      nd = d;
      nearest = s;
    }
  }
  const holder = live.claim[cell] ? S[live.claim[cell] - 1] : null;
  const host = holder && holder.ended === null ? holder : null;
  const like = host ?? nearest;
  const culture = like ? like.culture : addCulture(x, cell, year, { growth: 1, climate: T.temp[cell], seafaring: 0.4 }, null, '').idx;
  const s = addSettlement(x, cell, year, culture, like ? like.faith : -1, 400, null, a.name, a.id);
  if (host && host.state >= 0) setState(x, s, host.state, year);
  live.pinEntity[a.id] = s.id;
  const ids = [s.id];
  if (s.state >= 0) ids.push(h.states[s.state].id);
  emit(x, year, 'settlement-founded', ids, cell, `${L(s.id)} was founded${where(x, cell)}${s.state >= 0 ? `, in the lands of ${L(h.states[s.state].id)}` : ''}.`, 50, undefined, a.id);
}

function applyAuthored(x: Ctx, year: number, upTo: boolean): void {
  const h = x.h;
  const list: Authored[] = [];
  if (upTo) {
    for (const a of h.settings.authored) if ((a.kind === 'settlement' || a.kind === 'note') && a.year <= year) list.push(a);
  } else {
    for (const i of h.live.byYear[year] ?? []) list.push(h.settings.authored[i]);
  }
  for (const a of list) {
    if (a.kind === 'settlement') pinSettlement(x, a, year);
    else if (a.kind === 'note') {
      let cell = -1;
      if (a.lon !== null && a.lat !== null) {
        const v = lonLatToXYZ(a.lon, a.lat);
        cell = nearestCell(x.T.mesh, v[0], v[1], v[2]);
      }
      emit(x, year, 'authored', [], cell, a.text, 60, undefined, a.id);
    }
  }
}

function pinReport(x: Ctx): PinStatus[] {
  const h = x.h, live = h.live;
  const out: PinStatus[] = [];
  for (const a of h.settings.authored) {
    if (a.kind === 'settlement') {
      const broken = live.pinBroken[a.id], entity = live.pinEntity[a.id] ?? null;
      out.push({
        id: a.id, kind: 'settlement', entity,
        status: broken ? 'broken' : entity ? 'honoured' : 'pending',
        reason: broken ?? (entity ? '' : `Year ${a.year} has not been reached.`),
      });
    } else if (a.kind === 'protect') {
      const ref = h.index[a.state];
      const st = ref && ref.kind === 'state' ? h.states[ref.idx] : null;
      if (!st) {
        const late = h.year >= a.until;
        out.push({ id: a.id, kind: 'protect', entity: null, status: late ? 'broken' : 'pending', reason: late ? 'No state with this id came to be.' : 'No state with this id has come to be yet.' });
      } else if (st.endCause === 'conquered' && st.ended !== null && st.ended < a.until) {
        out.push({ id: a.id, kind: 'protect', entity: st.id, status: 'broken', reason: `It was conquered in ${st.ended}.` });
      } else {
        const gone = st.ended !== null && st.ended < a.until;
        out.push({ id: a.id, kind: 'protect', entity: st.id, status: 'honoured', reason: gone ? `It was never conquered, but it ended in ${st.ended} (${st.endCause}).` : '' });
      }
    }
  }
  // Every starting people, in order: the culture it became, and what went wrong with its starting place if anything did.
  for (let slot = 0; slot < h.settings.peoples; slot++) {
    const id = (h.settings.starts[slot] ?? autoPeople(h.settings.seed, slot)).id;
    const broken = live.pinBroken['people:' + id], entity = live.pinEntity['people:' + id] ?? null;
    if (broken || entity) out.push({ id, kind: 'people', status: broken ? 'broken' : 'honoured', reason: broken ?? '', entity });
  }
  return out;
}

// ---- the start ----

function placePeople(x: Ctx, def: PeopleDef, slot: number, homes: number[]): void {
  const h = x.h, T = x.T, f = h.fields, live = h.live, year = h.startYear;
  const people: PeopleTraits = { growth: def.growth, climate: def.climate, seafaring: def.seafaring };
  let home = -1;
  if (def.lon !== null && def.lat !== null) {
    const v = lonLatToXYZ(def.lon, def.lat);
    const c = nearestCell(T.mesh, v[0], v[1], v[2]);
    if (!f.land[c]) live.pinBroken['people:' + def.id] = 'The starting place is under the sea; the simulator chose another.';
    else if (live.near[c]) live.pinBroken['people:' + def.id] = 'Another people already starts there; the simulator chose another place.';
    else home = c;
  }
  if (home < 0) {
    // Good ground for them, far from the peoples already placed.
    let bestScore = 0;
    for (let c = 0; c < T.mesh.n; c++) {
      if (f.hab[c] < 0.3 || live.near[c]) continue;
      let far = 1;
      for (const o of homes) far = Math.min(far, cellAngle(T, o, c) / 0.9);
      const score = f.capacity[c] * climateFit(people, T.temp[c]) * (0.5 + 0.5 * keyed(x.seed, 'home', slot, c)) * far * far;
      if (score > bestScore) {
        bestScore = score;
        home = c;
      }
    }
  }
  if (home < 0) {
    live.pinBroken['people:' + def.id] = 'There is no land fit to live on.';
    return;
  }
  homes.push(home);
  const cu = addCulture(x, home, year, people, null, def.name);
  live.pinEntity['people:' + def.id] = cu.id;
  const s = addSettlement(x, home, year, cu.idx, -1, 300, null, '', null);
  // Two families at the first fire: the one that led them there, and one that thinks it could have.
  const a = newcomer(x, s, year, 'first', { charisma: 10, courage: 6 }, 28, 14);
  lead(x, s, a, year);
  startRole(a, 'founder', year, s.id);
  household(x, a, year);
  const b = newcomer(x, s, year, 'second', { ambition: 14 }, 24, 14);
  b.line = true;
  household(x, b, year);
  emit(x, year, 'people-arrived', [cu.id, s.id, a.id, a.family], home, `The ${L(cu.id)} came to good ground${where(x, home)} and lit the first fires of ${L(s.id)}. ${L(a.id)} of ${L(a.family)} led them there.`, 62);
}

function pushStats(x: Ctx): void {
  const h = x.h, st = h.stats;
  let pop = 0, towns = 0, states = 0, cultures = 0, faiths = 0;
  for (const s of h.settlements) if (s.ended === null) {
    pop += s.pop;
    towns++;
  }
  for (const s of h.states) if (s.ended === null) states++;
  for (const c of h.cultures) if (c.ended === null) cultures++;
  for (const f of h.faiths) if (f.ended === null) faiths++;
  st.pop.push(Math.round(pop));
  st.settlements.push(towns);
  st.states.push(states);
  st.cultures.push(cultures);
  st.faiths.push(faiths);
  st.wars.push(h.live.activeWars.length);
  let people = 0;
  for (const i of h.live.living) if (alive(h.people[i])) people++;
  st.people.push(people);
}

/**
 * A new history at its start year: the land's fields and landmarks worked out, the starting
 * peoples placed, nothing run yet. `settings` should have been through `cleanSim`.
 */
export function createHistory(T: SimTerrain, settings: SimSettings): History {
  const n = T.mesh.n;
  const land = buildLand(T, settings.seed);
  const own: SimSettings = JSON.parse(JSON.stringify(settings));
  own.notables ??= { ...NOTABLES_DEFAULT };
  const byYear: Record<string, number[]> = {};
  const renames: Record<string, string> = {};
  own.authored.forEach((a, i) => {
    if (a.kind === 'rename') renames[a.target] = a.name;
    else if ((a.kind === 'settlement' || a.kind === 'note') && a.year > own.startYear) (byYear[a.year] ??= []).push(i);
  });
  const h: History = {
    version: SIMULATOR_VERSION, cells: n, settings: own, startYear: own.startYear, year: own.startYear, fields: land.fields,
    settlements: [], states: [], cultures: [], faiths: [], people: [], families: [], discoveries: [], wars: [], landmarks: [], routes: [], events: [], index: {},
    claims: { keys: [], diffs: [] }, stats: { pop: [], settlements: [], states: [], cultures: [], faiths: [], wars: [], people: [] },
    firsts: {}, pins: [], renames, glosses: {},
    live: {
      occ: new Uint16Array(n), near: new Uint8Array(n), ruin: new Uint16Array(n), claim: new Uint16Array(n), patchCells: [], patchVals: [],
      usedNames: {}, eventIds: {}, routeKeys: {}, seaLinks: [], volcanoes: [], lastPlague: -1e9, activeWars: [], byYear, pinEntity: {}, pinBroken: {}, battlefields: {}, living: [], claims: [],
    },
  };
  const x = context(h, T);
  makeDiscoveries(h);
  // The land's own landmarks, named in a tongue older than any people.
  const old = makeLanguage(own.seed + '|land');
  const seaIdx: number[] = [];
  land.naturals.forEach((nat, i) => {
    const key = `${own.seed}|${nat.kind}|${nat.cell}`;
    // Each try takes a new key, so two seas that drew the same name get different ones rather than a number.
    const make = (k: string) =>
      nat.kind === 'sea' ? seaName(old, k, nat.big)
      : nat.kind === 'peak' || nat.kind === 'volcano' ? peakName(old, k)
      : wildName(old, k, nat.kind as 'desert' | 'forest' | 'river-mouth');
    const named = freshNamed(x, 'lm:', make, key);
    const lm = addLandmark(x, nat.kind, nat.cell, own.startYear, named.name, true, null);
    if (lm) gloss(x, lm.id, named, null);
    seaIdx[i] = lm ? lm.idx + 1 : 0;
    if (lm && nat.kind === 'volcano') h.live.volcanoes.push(lm.idx);
  });
  for (let c = 0; c < n; c++) if (land.seaOf[c]) h.fields.sea[c] = seaIdx[land.seaOf[c] - 1];

  const homes: number[] = [];
  for (let slot = 0; slot < own.peoples; slot++) placePeople(x, own.starts[slot] ?? autoPeople(own.seed, slot), slot, homes);
  applyAuthored(x, own.startYear, true);
  // The caps hold in the start year too: a first camp can bring more people by name than a low cap allows.
  holdCaps(x, own.startYear);
  recomputeClaims(x, own.startYear);
  rebuildNeighbours(x);
  pushStats(x);
  h.pins = pinReport(x);
  return h;
}

// ---- one year ----

function tick(x: Ctx): void {
  const h = x.h, S = h.settlements, states = h.states, cultures = h.cultures, faiths = h.faiths, rules = h.settings.rules;
  const y = ++h.year;
  h.live.eventIds = {};
  x.tech = techAt(y - h.startYear);
  applyAuthored(x, y, false);

  // 1. Every settlement: grow or shrink, send out settlers, change faith or culture, join or found a realm.
  const nS = S.length;
  const hasRoom = () => room(x);
  const blk = Math.floor(y / 40), ft = (y - blk * 40) / 40, fs = ft * ft * (3 - 2 * ft);
  for (let i = 0; i < nS; i++) {
    const s = S[i];
    if (s.ended !== null) continue;
    const cu = cultures[s.culture];
    const st = s.state >= 0 ? states[s.state] : null;
    const fa = hot(x, s.key, blk, P.FORTUNE), fb = hot(x, s.key, blk + 1, P.FORTUNE);
    let K = s.k0 * x.tech * (0.65 + 0.7 * (fa + (fb - fa) * fs)) * (1 + 0.06 * Math.min(s.routes, 4)) * feedOf(s.know);
    if (st && st.capital === i) K *= 1.5;
    let pop = s.pop;
    pop += 0.03 * cu.people.growth * pop * (1 - pop / K) + pop * (hot(x, s.key, y, P.NOISE) - 0.5) * 0.02;
    if (pop < 1) pop = 1;
    if (s.pin && pop < 60) pop = 60;
    s.pop = pop;
    if (pop > s.peak) s.peak = pop;

    if (pop < 40 || (pop < 120 && y - s.founded > 25 && hot(x, s.key, y, P.LEAVE) < 0.02)) {
      if (!s.pin) {
        endSettlement(x, s, y, 'abandoned');
        continue;
      }
    }
    const rank = pop >= 50000 ? 4 : pop >= 10000 ? 3 : pop >= 2000 ? 2 : pop >= 300 ? 1 : 0;
    if (rank > s.rank) {
      s.rank = rank;
      if (rank === 2) {
        if (h.firsts.town === undefined) emit(x, y, 'settlement-grew', [s.id], s.cell, `${L(s.id)} had grown into a town of two thousand.`, 20, 'town');
      } else if (rank === 3) emit(x, y, 'settlement-grew', [s.id], s.cell, `${L(s.id)} passed ten thousand souls and was counted a city.`, 34, 'city');
      else if (rank === 4) emit(x, y, 'settlement-grew', [s.id], s.cell, `${L(s.id)} now held fifty thousand people, one of the great cities of the world.`, 58, 'great-city');
    }

    if (pop > 300 && pop > 0.35 * K && y >= s.retryFound && hot(x, s.key, y, P.FOUND) < 0.06 * cu.people.growth) tryFound(x, s, y);

    // One neighbour a year has its say.
    const nAdj = s.adj.length;
    const o = nAdj ? S[s.adj[hash3(s.key, y, P.PICK, x.seed) % nAdj]] : null;
    const other = o && o.ended === null ? o : null;
    learnYear(x, s, other, y, hasRoom);
    if (rules.faiths) {
      if (other && other.faith >= 0 && other.faith !== s.faith) {
        const p = (s.faith < 0 ? 0.06 : 0.004) * (other.state === s.state && s.state >= 0 ? 2 : 1) * (other.pop > pop ? 1.5 : 1);
        if (hot(x, s.key, y, P.FAITH) < p) setFaith(s, other.faith, y);
      } else if (st && st.capital !== i) {
        const cf = S[st.capital].faith;
        if (cf >= 0 && cf !== s.faith && hot(x, s.key, y, P.CAPFAITH) < (hi(ruler(x, st), PIETY) ? 0.02 : 0.006)) setFaith(s, cf, y);
      }
      const u = hot(x, s.key, y, P.NEWFAITH);
      // A pious ruler's seat is where a faith is likeliest to be proclaimed.
      const devout = st !== null && st.capital === i && hi(ruler(x, st), PIETY, 70);
      if ((s.faith < 0 && pop > 2500 && u < (devout ? 0.012 : 0.004) && !s.adj.some((a) => S[a].ended === null && S[a].faith >= 0)) || (pop > 20000 && u < 0.00008)) {
        const nf = addFaith(x, s, y, null);
        if (nf) {
          setFaith(s, nf.idx, y);
          const ids = [nf.id, s.id, cu.id];
          if (nf.holySite) ids.push(nf.holySite);
          const who = prophet(x, s, y);
          let text = `Among the ${L(cu.id)} of ${L(s.id)} a teaching took hold that would outlast them: ${L(nf.id)}.`;
          if (who) {
            startRole(who, 'priest', y, nf.id);
            ids.push(who.id, who.family);
            text = `${who.rules >= 0 ? `${titled(x, who)} of ${L(st!.id)}` : `${L(who.id)} of ${L(s.id)}`} began to teach the ${L(cu.id)} what would outlast ${herself(who)}: ${L(nf.id)}.`;
            text += giveEpithet(x, who, y, who.rules >= 0 ? 'faith' : 'prophet', 0.5);
          }
          emit(x, y, 'faith-founded', ids, s.cell, text, 48, 'faith');
        }
      } else if (st && st.capital === i && s.faith >= 0 && s.faithT[s.faithT.length - 2] === y && s.faithT.length > 2) {
        const r = ruler(x, st);
        emit(
          x, y, 'faith-adopted', [st.id, faiths[s.faith].id, s.id, r.id], s.cell,
          `${titled(x, r)} of ${L(st.id)} turned to ${L(faiths[s.faith].id)}, and the court at ${L(s.id)} with ${herself(r)}.${hi(r, PIETY) ? giveEpithet(x, r, y, 'faith', 0.4) : ''}`,
          30 + Math.min(25, st.members.length * 2),
        );
      }
    }
    if (st && st.capital !== i) {
      const cc = S[st.capital].culture;
      if (cc !== s.culture && hot(x, s.key, y, P.CULTURE) < (pop < 3000 ? 0.003 : 0.001)) setCulture(s, cc, y);
      else if (rules.breakaways && cc !== s.culture && y - s.conqYear > 5 && y - s.conqYear < 80 && st.war < 0 && hot(x, s.key, y, P.REVOLT) < 0.003 * (lo(ruler(x, st), MERCY, 30) ? 3 : hi(ruler(x, st), MERCY, 70) ? 0.5 : 1)) {
        breakaway(x, st, y, 'revolt', s);
      }
    } else if (!st) {
      if (other && other.culture !== s.culture && other.pop > 4 * pop && hot(x, s.key, y, P.CULTURE) < 0.004) setCulture(s, other.culture, y);
      if (other && other.state >= 0 && states[other.state].ended === null) {
        if (pop < 1500 && hot(x, s.key, y, P.JOIN) < (other.culture === s.culture ? 0.012 : 0.004)) {
          const to = states[other.state];
          setState(x, s, to.idx, y);
          emit(x, y, 'settlement-joined', [s.id, to.id], s.cell, `${L(s.id)} came under ${L(to.id)}.`, 7);
        }
      }
      if (s.state < 0 && pop >= 1000 && hot(x, s.key, y, P.RISE) < 0.05) {
        const ns = foundState(x, s, y, null);
        if (ns) {
          const r = ruler(x, ns);
          const title = titleIn(ns, r).toLowerCase();
          const led = r.roles.some((q) => q.role === 'leader' && q.of === s.id);
          emit(
            x, y, 'state-founded', [ns.id, s.id, r.id, r.family], s.cell,
            led ? `${L(r.id)} of ${L(r.family)}, who led ${L(s.id)}, took the name of ${title}. So began ${L(ns.id)}.` : `The elders of ${L(s.id)} raised ${L(r.id)} above them as ${title}. So began ${L(ns.id)}.`, 30, 'state',
          );
        }
      }
    }
    if (y % POP_STEP === 0) s.popT.push(Math.round(s.pop));
  }

  // Tallies for the rest of the year.
  for (const c of cultures) c.count = c.pop = 0;
  for (const f of faiths) f.count = f.pop = 0;
  for (const st of states) st.pop = 0;
  for (let i = 0; i < S.length; i++) {
    const s = S[i];
    if (s.ended !== null) continue;
    const c = cultures[s.culture];
    c.count++;
    c.pop += s.pop;
    if (s.faith >= 0) {
      faiths[s.faith].count++;
      faiths[s.faith].pop += s.pop;
    }
    if (s.state >= 0) states[s.state].pop += s.pop;
  }
  for (const c of cultures) if (c.ended === null && c.count === 0) {
    c.ended = y;
    emit(x, y, 'culture-ended', [c.id], c.cell, `The last who called themselves ${L(c.id)} were gone, or had taken other names.`, 36);
  }
  for (const f of faiths) if (f.ended === null && f.count === 0 && f.founded < y) {
    f.ended = y;
    emit(x, y, 'faith-ended', [f.id], f.cell, `No hearth was left that kept ${L(f.id)}.`, 34);
  }

  // The lives of the people tracked by name, and old claims pressed.
  peopleYear(x, y);
  if (h.live.claims.length) pressClaims(x, y);

  // 2. Every realm: its ruler, its rank, and what it does to its neighbours.
  const nSt = states.length;
  for (let i = 0; i < nSt; i++) {
    const st = states[i];
    if (st.ended !== null) continue;
    if (!st.members.length) {
      endState(x, st, y, 'abandoned', null);
      emit(x, y, 'state-ended', [st.id], S[st.capital].cell, `${L(st.id)} had no hearth left and passed out of the world.`, 30);
      continue;
    }
    if (S[st.capital].state !== i) moveCapital(x, st, y, 'Its old seat lost,');
    checkThrone(x, st, y);
    const r = ruler(x, st);
    if (st.regent >= 0) {
      // A regency ends when the child comes of age, or when the regent decides it should end sooner.
      const g = h.people[st.regent];
      if (!alive(g) || ageOf(r, y) >= 16) {
        endRole(g, 'regent', y);
        st.regent = -1;
      } else if (hi(g, AMBITION, 68) && r.mother !== g.id && r.father !== g.id && hot(x, st.key, y, P.USURP) < 0.04) coup(x, st, y, g);
    }
    if (st.since !== y) {
      const p =
        0.004 * (lo(r, MERCY, 30) ? 2.5 : 1) * (lo(r, CHARISMA, 30) || lo(r, COURAGE, 28) ? 2.5 : 1) * (hi(r, MERCY, 66) && hi(r, CHARISMA, 50) ? 0.3 : 1)
        * (y < st.unrestUntil ? 2 : 1) * (st.law ? 0.8 : 1) * (ageOf(r, y) < 16 ? 1.5 : 1);
      if (hot(x, st.key, y, P.COUP) < p) coup(x, st, y);
    }
    if (st.ended !== null) continue;
    if ((y + i) % 4 === 0 || st.since === y) nameHeir(x, st, y);
    retitle(x, st, y);
    if (st.war >= 0) continue;
    const now = ruler(x, st);
    const n = st.members.length;
    const reign = y - st.since;
    if (reign === 45) giveEpithet(x, now, y, 'old', 0.6);
    else if (reign === 25 && !now.deeds.wars && hi(now, MERCY, 60) && n >= 3) giveEpithet(x, now, y, 'good', 0.4);
    const child = ageOf(now, y) < 16;
    if (!st.law && n >= 3 && !child && S[st.capital].know & KNOWS.writing && (hi(now, MERCY, 58) || hi(now, CUNNING, 62)) && hot(x, st.key, y, P.LAW) < 0.03) {
      st.law = true;
      const firstLaw = h.firsts.law === undefined;
      if (firstLaw || st.tier >= 2) emit(
        x, y, 'law-written', [st.id, now.id, S[st.capital].id, now.family], S[st.capital].cell,
        `${titled(x, now)} of ${L(st.id)} had the customs of the realm written down and set up in the market of ${L(S[st.capital].id)}, so that no judge could bend them.${giveEpithet(x, now, y, 'law', firstLaw ? 0.9 : 0.3)}`,
        22 + Math.min(20, n), 'law',
      );
    }
    if (rules.breakaways) {
      const shaky =
        (lo(now, CHARISMA, 30) ? 2 : 1) * (lo(now, COURAGE, 28) ? 1.5 : 1) * (hi(now, MERCY, 66) ? 0.5 : 1) * (lo(now, MERCY, 30) ? 1.5 : 1) * (y < st.unrestUntil ? 3 : 1)
        * (st.law ? 0.85 : 1) * (child ? 1.5 : 1);
      if (n >= 18 && hot(x, st.key, y, P.COLLAPSE) < 0.0008 * (n / 18) * shaky && collapse(x, st, y)) continue;
      if (n >= 6 && hot(x, st.key, y, P.BREAK) < 0.001 * (n / 6) * shaky) breakaway(x, st, y, y < st.unrestUntil ? 'unrest' : 'far', null);
    }
    if (rules.wars && y >= st.peaceUntil) {
      const p =
        0.02 * (hi(now, AMBITION, 68) ? 2.3 : hi(now, AMBITION, 58) ? 1.5 : lo(now, AMBITION, 32) ? 0.45 : 1) * (lo(now, COURAGE, 30) ? 0.35 : hi(now, COURAGE, 68) ? 1.3 : 1)
        * (lo(now, MERCY, 30) ? 1.3 : 1) * (hi(now, GREED, 70) ? 1.25 : 1) * (child || st.regent >= 0 ? 0.4 : 1);
      if (hot(x, st.key, y, P.WAR) < p) considerWar(x, st, y);
    }
    if (st.war < 0 && hot(x, st.key, y, P.UNION) < 0.003) considerUnion(x, st, y);
  }

  // 3. Wars already under way.
  if (h.live.activeWars.length) for (const wi of h.live.activeWars.slice()) warYear(x, h.wars[wi], y);

  // 4. Disasters.
  if (rules.disasters) {
    const live = h.live;
    const towns = h.stats.settlements[h.stats.settlements.length - 1] ?? 0;
    if (towns >= 30 && y - live.lastPlague > 40 && keyed(x.seed, 'plague?', y) < 0.012) plague(x, y);
    if (towns >= 5 && keyed(x.seed, 'famine?', y) < 0.035) famine(x, y);
    if (keyed(x.seed, 'eruption?', y) < 0.006) eruption(x, y);
  }

  // 5. Every tenth year the map of who holds what is redrawn, and the slow changes are weighed.
  if (y % 10 === 0) {
    recomputeClaims(x, y);
    rebuildNeighbours(x);
    if (rules.trade) openRoutes(x, y);
    if (rules.drift) cultureSplits(x, y);
    if (rules.faiths) faithSchisms(x, y);
    wonders(x, y);
  }
  flushPatches(x, y);
  holdCaps(x, y);
  pushStats(x);
}

// ---- running ----

export interface RunOptions {
  /** Years between calls to `onProgress`. 25 unless set. */
  chunk?: number;
  /** Called after each chunk with the history so far. Return false to stop early. */
  onProgress?: (history: History) => void | boolean;
}

/**
 * Run the history on to `year` (the settings' own `runTo` if left out). It carries on from
 * where the history stands: running to 300 and then to 600 gives exactly what running to 600
 * in one go gives. A year at or before `history.year` does nothing.
 */
export function runTo(history: History, T: SimTerrain, year: number = history.settings.runTo, options: RunOptions = {}): History {
  const x = context(history, T);
  const chunk = Math.max(1, Math.round(options.chunk ?? 25));
  let next = history.year + chunk;
  while (history.year < year) {
    tick(x);
    if (history.year >= next && history.year < year) {
      next = history.year + chunk;
      if (options.onProgress) {
        history.pins = pinReport(x);
        if (options.onProgress(history) === false) break;
      }
    }
  }
  history.pins = pinReport(x);
  if (options.onProgress) options.onProgress(history);
  return history;
}

/**
 * The same as `runTo`, but it gives the thread back between chunks, so a worker can answer
 * messages (a scrub, a cancel) while a long run is under way.
 */
export async function runToAsync(history: History, T: SimTerrain, year: number = history.settings.runTo, options: RunOptions = {}): Promise<History> {
  const chunk = Math.max(1, Math.round(options.chunk ?? 25));
  while (history.year < year) {
    runTo(history, T, Math.min(year, history.year + chunk));
    if (options.onProgress && options.onProgress(history) === false) break;
    if (history.year < year) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  return history;
}

/** Change the locked names without running anything again. Names never steer the simulation. */
export function setRenames(history: History, authored: Authored[]): void {
  const renames: Record<string, string> = {};
  for (const a of authored) if (a.kind === 'rename') renames[a.target] = a.name;
  history.renames = renames;
  history.settings.authored = [...history.settings.authored.filter((a) => a.kind !== 'rename'), ...authored.filter((a) => a.kind === 'rename')];
}

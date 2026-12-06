/**
 * The history engine. One tick is one year, always. Every random draw is keyed by what it is
 * about (the entity's id, the year, the question), never taken from a running sequence, so the
 * same inputs give the same history and a change in one place leaves far-off places alone.
 *
 * Rare decisions use `keyed(seed, 'what', id, year)` with string keys. The few draws made for
 * every settlement every year use `hot`, an integer hash of (the entity's key, the year, the
 * question), where the entity's key is itself the hash of the seed and the entity's id.
 */
import { SIMULATOR_VERSION, hash3, hashString, keyed, keyedInt, lonLatToXYZ, type Authored, type PeopleDef, type SimSettings } from '@fantasim/core';
import { nearestCell } from '@fantasim/terrain';
import { buildLand, cellAngle, cellLonLat } from './fields';
import {
  cap, driftSound, faithName, faithSymbol, makeSound, peakName, peopleName, personName, placeName, plagueName, realmName,
  regnal, schismName, seaName, tierWords, warPoeticName, wildName, wonderName,
} from './names';
import {
  POP_STEP, TRAITS,
  type Culture, type EventKind, type Faith, type First, type History, type Landmark, type LandmarkKind, type PeopleTraits,
  type PinStatus, type Ruler, type Settlement, type SimEvent, type SimTerrain, type Sound, type State, type Timeline, type Trait, type War,
} from './types';

// ---- small helpers ----

const L = (id: string): string => `[[${id}]]`;
const P = {
  FORTUNE: 1, NOISE: 2, FOUND: 3, PICK: 4, FAITH: 5, CULTURE: 6, JOIN: 7, RISE: 8, REVOLT: 9, LEAVE: 10, NEWFAITH: 11,
  COUP: 20, WAR: 21, UNION: 22, BREAK: 23, COLLAPSE: 24, WAR_A: 25, WAR_B: 26, PLAGUE: 30, PLAGUE_HIT: 31, PLAGUE_TOLL: 32,
  FAMINE: 33, FAMINE_TOLL: 34, CAPFAITH: 35, SITE: 36, SAIL: 37,
} as const;
const U32 = 4294967296;
const MAX_SETTLEMENTS = 60000;
const KEY_EVERY = 100;
const CLAIM_MAX = 16;

/** Add a pair to a timeline; a second change in the same year replaces the first. */
function mark(t: Timeline, year: number, value: number): void {
  if (t.length && t[t.length - 2] === year) t[t.length - 1] = value;
  else if (!t.length || t[t.length - 1] !== value) t.push(year, value);
}

const FIRST_TEXT: Record<First, string> = {
  settlement: 'It was the first daughter settlement in the world.',
  town: 'It was the first town.',
  city: 'It was the first city.',
  'great-city': 'No city had ever been so great.',
  colony: 'It was the first settlement founded across the sea.',
  state: 'It was the first realm.',
  kingdom: 'It was the first kingdom.',
  empire: 'It was the first empire.',
  war: 'It was the first war between realms.',
  conquest: 'It was the first realm to fall to another.',
  coup: 'It was the first coup anyone remembered.',
  breakaway: 'No realm had been split before.',
  collapse: 'It was the first great realm to fall apart.',
  union: 'It was the first union of two realms.',
  faith: 'It was the first faith with a name.',
  schism: 'It was the first schism.',
  road: 'It was the first road.',
  'sea-lane': 'It was the first sea lane.',
  plague: 'It was the first great plague.',
  famine: 'It was the first famine the chronicles record.',
  eruption: 'It was the first eruption anyone lived to tell of.',
  wonder: 'It was the first wonder of the world.',
  ruin: 'It was the first town to be left to ruin.',
  'culture-split': 'It was the first time one people became two.',
};

interface Scratch {
  n: number;
  stamp: Uint32Array;
  tick: number;
  depth: Uint8Array;
  via: Uint8Array;
  queue: Int32Array;
  prev: Uint16Array;
  step: Uint8Array;
  levels: number[][];
  budget: Float64Array;
}
const scratchFor = new WeakMap<Float32Array, Scratch>();
function scratch(T: SimTerrain): Scratch {
  let s = scratchFor.get(T.elev);
  if (!s) {
    const n = T.mesh.n;
    const step = new Uint8Array(n);
    for (let c = 0; c < n; c++) step[c] = T.elev[c] > 0.72 ? 6 : T.elev[c] > 0.45 ? 4 : 2;
    s = {
      n, stamp: new Uint32Array(n), tick: 0, depth: new Uint8Array(n), via: new Uint8Array(n), queue: new Int32Array(n),
      prev: new Uint16Array(n), step, levels: Array.from({ length: CLAIM_MAX + 1 }, () => []), budget: new Float64Array(65536),
    };
    scratchFor.set(T.elev, s);
  }
  return s;
}

/** Everything one run needs at hand. */
interface Ctx {
  h: History;
  T: SimTerrain;
  seed: number;
  sc: Scratch;
  protect: Record<string, number>;
  tech: number;
}

function context(h: History, T: SimTerrain): Ctx {
  if (T.mesh.n !== h.cells) throw new Error(`This history was made on ${h.cells} cells; the terrain has ${T.mesh.n}.`);
  const protect: Record<string, number> = {};
  for (const a of h.settings.authored) if (a.kind === 'protect') protect[a.state] = Math.max(protect[a.state] ?? -Infinity, a.until);
  return { h, T, seed: h.settings.seed, sc: scratch(T), protect, tech: 1 };
}

const hot = (x: Ctx, key: number, year: number, purpose: number): number => hash3(key, year, purpose, x.seed) / U32;
const keyOf = (x: Ctx, id: string): number => hashString(x.seed + '|' + id);
/** How much more land feeds as the centuries pass: better ploughs, better ships. */
const techAt = (years: number): number => {
  const t = Math.max(0, years);
  return 0.2 + (2.2 * t * t) / (t * t + 490000);
};

function emit(
  x: Ctx, year: number, kind: EventKind, ids: string[], cell: number, text: string, importance: number, first?: First, authored?: string,
): SimEvent {
  const h = x.h;
  const base = `${year}:${kind}:${ids[0] ?? authored ?? 'world'}`;
  const seen = h.live.eventIds[base] ?? 0;
  h.live.eventIds[base] = seen + 1;
  const ev: SimEvent = { id: seen ? `${base}~${seen + 1}` : base, year, kind, ids, cell, lon: 0, lat: 0, text, importance };
  if (cell >= 0) [ev.lon, ev.lat] = cellLonLat(x.T, cell);
  if (first && h.firsts[first] === undefined) {
    h.firsts[first] = h.events.length;
    ev.first = first;
    ev.text += ' ' + FIRST_TEXT[first];
    ev.importance = Math.max(importance + 20, 55);
  }
  if (authored) ev.authored = authored;
  ev.importance = Math.max(0, Math.min(100, Math.round(ev.importance)));
  h.events.push(ev);
  return ev;
}

function where(x: Ctx, cell: number): string {
  const f = x.h.fields;
  if (f.river[cell] && f.coast[cell]) return ' at a river mouth';
  if (f.river[cell]) return ' at a river crossing';
  if (f.coast[cell]) return ' on the coast';
  if (x.T.elev[cell] > 0.38) return ' in the high valleys';
  const b = x.T.biome[cell];
  if (b === 7 || b === 10 || b === 5) return ' in the forest';
  if (b === 12 || b === 9) return ' by a desert well';
  return '';
}

/** A name nobody else of that kind carries, trying a few keys before giving up and numbering it. */
function freshName(x: Ctx, space: string, make: (key: string) => string, key: string, prefixes?: string[]): string {
  const used = x.h.live.usedNames;
  for (let i = 0; i < 12; i++) {
    const name = make(i ? `${key}~${i}` : key);
    if (name.length > 2 && !used[space + name]) {
      used[space + name] = 1;
      return name;
    }
  }
  const name = make(key);
  if (prefixes) {
    const start = keyedInt(prefixes.length, 'name-prefix', key);
    for (let i = 0; i < prefixes.length; i++) {
      const longer = `${prefixes[(start + i) % prefixes.length]} ${name}`;
      if (!used[space + longer]) {
        used[space + longer] = 1;
        return longer;
      }
    }
  }
  const n = (used[space + name] = (used[space + name] ?? 1) + 1);
  return `${name} ${n}`;
}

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
  const sound: Sound = parent ? driftSound(parent.sound, x.seed + '|' + id) : makeSound(x.seed + '|' + id);
  const name = given || freshName(x, 'c:', (k) => peopleName(sound, k), x.seed + '|' + id);
  const [lon, lat] = cellLonLat(x.T, cell);
  const c: Culture = {
    id, idx: h.cultures.length, founded: year, ended: null, names: [{ year, name }], parent: parent ? parent.id : null,
    cell, lon, lat, hue: keyed('hue', id), people: { ...people }, count: 0, pop: 0,
    key: keyOf(x, id), sound, hearth: -1, lastSplit: year,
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
  if (!name) name = freshName(x, 's:', (k) => placeName(cu.sound, k), x.seed + '|' + id, ['New', 'Upper', 'Lower', 'Far', 'High', 'Old', 'Great', 'Little']);
  const [lon, lat] = cellLonLat(x.T, cell);
  const s: Settlement = {
    id, idx: h.settlements.length, cell, lon, lat, founded: year, ended: null, endCause: null, names: [{ year, name }],
    parent: parent ? parent.id : null, refounds: old ? old.id : null, pin,
    stateT: [year, -1], cultureT: [year, culture], faithT: [year, faith], popT: [Math.round(pop)],
    pop, state: -1, culture, faith,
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

function newRuler(x: Ctx, st: State, year: number, how: Ruler['end']): Ruler {
  const h = x.h;
  if (st.ruler >= 0) {
    const old = h.rulers[st.ruler];
    if (old.to === null) {
      old.to = year;
      old.end = how;
    }
  }
  const id = `r:${st.id}:${year}`;
  const capital = h.settlements[st.capital];
  const cu = h.cultures[capital.culture];
  const female = keyed(x.seed, 'ruler-sex', id) < 0.4;
  const slot = keyedInt(36, x.seed, 'ruler-name', id);
  const given = personName(cu.sound, `${cu.id}|${female ? 'f' : 'm'}|${slot}`);
  const count = (st.regnal[given] = (st.regnal[given] ?? 0) + 1);
  const t1 = TRAITS[keyedInt(TRAITS.length, x.seed, 'trait', id)];
  const traits: Trait[] = [t1];
  if (keyed(x.seed, 'trait-two', id) < 0.45) {
    const t2 = TRAITS[keyedInt(TRAITS.length, x.seed, 'trait2', id)];
    const clash = (a: Trait, b: Trait) => (a === 'ambitious' && b === 'cautious') || (a === 'cruel' && b === 'just') || (a === 'brave' && b === 'weak');
    if (t2 !== t1 && !clash(t1, t2) && !clash(t2, t1)) traits.push(t2);
  }
  const words = tierWords(st.titles, st.tier);
  const r: Ruler = {
    id, idx: h.rulers.length, name: given + regnal(count), title: female ? words.female : words.male, female, state: st.id,
    from: year, to: null, end: null, traits, dies: year + 4 + Math.floor(Math.pow(keyed(x.seed, 'reign', id), 1.3) * 38),
  };
  h.rulers.push(r);
  h.index[id] = { kind: 'ruler', idx: r.idx };
  st.ruler = r.idx;
  mark(st.rulerT, year, r.idx);
  return r;
}

/** A new state with this settlement as its capital, or null if one was already founded there this year. */
function foundState(x: Ctx, capital: Settlement, year: number, parent: State | null): State | null {
  const h = x.h;
  const id = `st:${capital.cell}:${year}`;
  if (h.index[id]) return null;
  const cu = h.cultures[capital.culture];
  const used = h.live.usedNames;
  // A realm is named for its first capital (and follows that town through a rename), unless the name is taken.
  const town = capital.names[capital.names.length - 1].name;
  let root: string;
  if (used['st:' + town]) root = freshName(x, 'st:', (k) => realmName(cu.sound, k), x.seed + '|' + id);
  else {
    used['st:' + town] = 1;
    root = L(capital.id);
  }
  const titles = cu.key % 3;
  const st: State = {
    id, idx: h.states.length, founded: year, ended: null, endCause: null, root,
    names: [{ year, name: `the ${tierWords(titles, 0).realm} of ${root}` }], parent: parent ? parent.id : null, heir: null,
    hue: keyed('hue', id), capitalT: [year, capital.idx], rulerT: [], tierT: [year, 0], capital: capital.idx, ruler: -1, tier: 0, members: [], pop: capital.pop,
    key: keyOf(x, id), war: -1, peaceUntil: year + 5, protectedUntil: x.protect[id] ?? -Infinity, unrestUntil: -1e9, regnal: {}, titles, peak: 1,
  };
  h.states.push(st);
  h.index[id] = { kind: 'state', idx: st.idx };
  setState(x, capital, st.idx, year);
  newRuler(x, st, year, null);
  return st;
}

function endState(x: Ctx, st: State, year: number, cause: NonNullable<State['endCause']>, heir: State | null): void {
  if (st.ended !== null) return;
  const h = x.h;
  st.ended = year;
  st.endCause = cause;
  st.heir = heir ? heir.id : null;
  if (st.ruler >= 0) {
    const r = h.rulers[st.ruler];
    if (r.to === null) {
      r.to = year;
      r.end = 'fell';
    }
  }
  if (st.war >= 0) finishWar(x, h.wars[st.war], year, true);
}

const ruler = (x: Ctx, st: State): Ruler => x.h.rulers[st.ruler];
const has = (r: Ruler, t: Trait): boolean => r.traits.includes(t);
const titled = (r: Ruler): string => `${r.title} ${L(r.id)}`;
const strength = (st: State): number => st.pop / (1 + st.members.length / 30);

// ---- founding daughters ----

function tryFound(x: Ctx, s: Settlement, year: number): void {
  const h = x.h, live = h.live, f = h.fields, sc = x.sc, { nbOff, nb } = x.T.mesh;
  if (h.settlements.length >= MAX_SETTLEMENTS) return;
  const cu = h.cultures[s.culture];
  const sail = f.coast[s.cell] === 1 && hot(x, s.key, year, P.SAIL) < 0.08 + 0.5 * cu.people.seafaring;
  const reach = sail ? 4 + Math.round(cu.people.seafaring * 9) : 5;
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
  if (best < 0 || bestScore * x.tech < 450) {
    s.retryFound = year + 20;
    return;
  }
  const size = Math.min(s.pop * 0.3, 90 + 80 * hot(x, s.key, year, P.SITE + 100));
  s.pop -= size;
  const overSea = sc.via[best] === 1;
  const ruinOf = live.ruin[best] ? h.settlements[live.ruin[best] - 1] : null;
  const held = live.claim[best] !== 0 && h.settlements[live.claim[best] - 1].ended === null;
  const d = addSettlement(x, best, year, s.culture, s.faith, size, s, '', null);
  // Inside the realm's borders a new town belongs to the realm; beyond them, half go their own way.
  if (s.state >= 0 && (held || hot(x, d.key, year, P.JOIN) < 0.5)) setState(x, d, s.state, year);
  if (overSea) live.seaLinks.push(s.idx, d.idx);
  const ids = [d.id, s.id];
  if (s.state >= 0) ids.push(h.states[s.state].id);
  if (ruinOf) {
    ids.push(ruinOf.id);
    emit(x, year, 'settlement-resettled', ids, best, `Settlers from ${L(s.id)} built ${L(d.id)} over the ruins of ${L(ruinOf.id)}.`, 14);
  } else if (overSea) {
    emit(x, year, 'settlement-founded', ids, best, `Ships from ${L(s.id)} landed settlers who founded ${L(d.id)}${where(x, best)}.`, 12, 'colony');
  } else {
    emit(x, year, 'settlement-founded', ids, best, `Settlers from ${L(s.id)} founded ${L(d.id)}${where(x, best)}.`, 6, 'settlement');
  }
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

function addFaith(x: Ctx, s: Settlement, year: number, parent: Faith | null): Faith | null {
  const h = x.h;
  const id = `f:${s.cell}:${year}`;
  if (h.index[id]) return null;
  const cu = h.cultures[s.culture];
  const symbol = parent && keyed(x.seed, 'keep-symbol', id) < 0.7 ? parent.symbol : faithSymbol(x.seed + '|' + id);
  const name = freshName(x, 'f:', (k) => (parent && keyed('schism-plain', k) < 0.5 ? schismName(cu.sound, symbol, k) : faithName(cu.sound, symbol, k)), x.seed + '|' + id);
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
    emit(
      x, year, 'faith-schism', ids, seedS.cell,
      `The faithful of ${L(seedS.id)} broke with ${L(fa.id)} over doctrine. ${group.length} towns followed them into ${L(nf.id)}.`,
      44 + Math.min(34, group.length * 0.6), 'schism',
    );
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
  r.title = r.female ? words.female : words.male;
  if (quiet) return;
  const capital = x.h.settlements[st.capital];
  if (up) {
    emit(
      x, year, 'state-renamed', [st.id, r.id, capital.id], capital.cell,
      `${L(r.id)} was proclaimed ${words[r.female ? 'female' : 'male'].toLowerCase()} in ${L(capital.id)}. The realm was now ${L(st.id)}.`,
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
  emit(x, year, 'capital-moved', [st.id, S[best].id], S[best].cell, `${why} the court of ${L(st.id)} moved to ${L(S[best].id)}.`, 28);
}

function breakaway(x: Ctx, st: State, year: number, cause: 'far' | 'succession' | 'revolt' | 'unrest', from: Settlement | null): boolean {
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
  if (!seedS || seedS.idx === st.capital) return false;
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
  if (!group.length || (group.length < 2 && cause !== 'revolt')) return false;
  let top = group[0];
  for (const s of group) if (s.pop > top.pop) top = s;
  const ns = foundState(x, top, year, st);
  if (!ns) return false;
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
  const text =
    cause === 'revolt' ? `${L(top.id)} rose against ${L(st.id)} and drove out its garrison. ${L(r.id)} was raised over ${L(ns.id)}, ${towns}.`
    : cause === 'succession' ? `Passed over for the throne of ${L(st.id)}, ${L(r.id)} raised a banner at ${L(top.id)} and founded ${L(ns.id)}, ${towns}.`
    : cause === 'unrest' ? `Defeat had broken the hold of ${L(st.id)}. ${L(top.id)} declared for ${L(r.id)} and became the seat of ${L(ns.id)}, ${towns}.`
    : `The far provinces of ${L(st.id)} would no longer send their grain. Governor ${L(r.id)} declared ${L(ns.id)} at ${L(top.id)}, ${towns}.`;
  emit(x, year, 'state-breakaway', [ns.id, st.id, r.id, top.id], top.cell, text, 34 + Math.min(40, n * 3), 'breakaway');
  return true;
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
  endState(x, st, year, 'collapsed', null);
  const heirs: State[] = [];
  for (const s of seeds) {
    const ns = foundState(x, s, year, st);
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
  const w: War = {
    id, idx: h.wars.length, name, attacker: a.id, defender: b.id, start: year, end: null, result: null, taken: [],
    a: a.idx, b: b.idx, until: year + 2 + keyedInt(6, x.seed, 'war-length', id), gainA: 0, gainB: 0, fought: false,
  };
  h.wars.push(w);
  h.index[id] = { kind: 'war', idx: w.idx };
  a.war = b.war = w.idx;
  h.live.activeWars.push(w.idx);
  const ra = ruler(x, a);
  emit(
    x, year, 'war-declared', [w.id, a.id, b.id, ra.id], S[b.capital].cell,
    `${titled(ra)} of ${L(a.id)} marched on ${L(b.id)} ${why}. So began ${L(w.id)}.`,
    26 + Math.min(40, Math.log10(a.pop + b.pop + 10) * 8 - 24), 'war',
  );
}

function finishWar(x: Ctx, w: War, year: number, quiet = false): void {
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
  const text =
    w.result === 'stalemate' ? `${L(w.id)} ended with nothing changed but the graves. ${L(a.id)} and ${L(b.id)} made peace.`
    : `${L(w.id)} ended. ${L(lose.id)} gave up ${net} ${net === 1 ? 'town' : 'towns'} to ${L(win.id)}.`;
  emit(x, year, 'war-ended', [w.id, a.id, b.id], cell, text, w.result === 'stalemate' ? 16 : 24 + Math.min(30, net * 4));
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
  const cruel = has(rw, 'cruel');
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
      const text =
        how === 0 ? `${titled(rw)} gave ${L(s.id)} to the sword and the torch.`
        : how === 1 ? `The soldiers of ${L(win.id)} plundered ${L(s.id)} for three days.`
        : how === 2 ? `${L(s.id)} was sacked on the orders of ${titled(rw)}; its granaries burned.`
        : `${titled(rw)} had the walls of ${L(s.id)} thrown down and its leading families put to death.`;
      emit(x, year, 'settlement-sacked', [s.id, win.id, rw.id, w.id], s.cell, text, 18 + Math.min(40, Math.log10(s.peak + 1) * 10 - 20));
      if (s.pop < 4000 && !s.pin && keyed(x.seed, 'raze', s.id, year) < 0.3) endSettlement(x, s, year, 'razed');
    }
  };
  const battle = (s: Settlement) => {
    // Only the first clash of a war between realms of some size is remembered as a battlefield.
    if (w.fought || win.members.length + lose.members.length < 16) return;
    w.fought = true;
    const weight = 24 + Math.min(34, Math.log10(win.pop + lose.pop + 10) * 8 - 26);
    // Armies meet where armies met before: an old field is fought over again, not marked twice.
    const before = h.live.battlefields[s.cell];
    if (before !== undefined) {
      const old = h.landmarks[before];
      emit(x, year, 'battle', [old.id, win.id, lose.id, w.id, s.id], s.cell, `The host of ${L(win.id)} broke the army of ${L(lose.id)} at ${L(old.id)}, where armies had met ${year - old.from} years before.`, weight + 6);
      return;
    }
    const lm = addLandmark(x, 'battlefield', s.cell, year, `the Field of ${L(s.id)}`, false, w.id);
    if (!lm) return;
    h.live.battlefields[s.cell] = lm.idx;
    emit(x, year, 'battle', [lm.id, win.id, lose.id, w.id, s.id], s.cell, `The host of ${L(win.id)} broke the army of ${L(lose.id)} at ${L(lm.id)}.`, weight);
  };

  if (outer.length && !(lose.members.length <= 3 && ratio > 1.6 && pool.includes(lose.capital) && !guarded)) {
    outer.sort((p, q) => cellAngle(T, S[p].cell, winCap.cell) - cellAngle(T, S[q].cell, winCap.cell) || p - q);
    const n = Math.min(outer.length, 1 + Math.floor(lose.members.length / 10));
    const got = outer.slice(0, n).map((m) => S[m]);
    battle(got[0]);
    got.forEach(take);
    gain(n);
    const list = got.slice(0, 3).map((s) => L(s.id));
    const names = (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]) + (got.length > 3 ? ` and ${got.length - 3} more` : '');
    const big = got.reduce((a, s) => Math.max(a, s.peak), 0);
    emit(x, year, 'settlement-captured', [got[0].id, win.id, lose.id, w.id, ...got.slice(1).map((s) => s.id)], got[0].cell, `${L(win.id)} took ${names} from ${L(lose.id)}.`, 10 + Math.min(30, Math.log10(big + 1) * 9 - 18) + Math.min(10, n * 2));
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
    all.forEach(take);
    gain(all.length);
    w.result = 'conquest';
    endState(x, lose, year, 'conquered', win);
    finishWar(x, w, year);
    emit(
      x, year, 'state-conquered', [lose.id, win.id, capital.id, rw.id, rl.id, w.id], capital.cell,
      `${L(capital.id)} fell${cruel ? ' and was sacked' : ''}. ${L(lose.id)} was no more: ${titled(rl)} was the last to rule it, and its lands passed to ${L(win.id)}.`,
      26 + tier * 3 + Math.min(44, lose.peak * 1.1), 'conquest',
    );
    aftermath();
    retitle(x, win, year);
    return;
  }
  take(capital);
  gain(2);
  lose.unrestUntil = year + 15;
  emit(x, year, 'settlement-captured', [capital.id, win.id, lose.id, w.id], capital.cell, `${L(win.id)} stormed ${L(capital.id)}, the capital of ${L(lose.id)}.`, 44 + Math.min(20, Math.log10(capital.peak + 1) * 5 - 8));
  aftermath();
  moveCapital(x, lose, year, 'Driven from its seat,');
}

function warYear(x: Ctx, w: War, year: number): void {
  const h = x.h;
  const a = h.states[w.a], b = h.states[w.b];
  if (a.ended !== null || b.ended !== null) {
    finishWar(x, w, year, true);
    return;
  }
  const edge = (st: State) => {
    const r = ruler(x, st);
    return (has(r, 'brave') ? 1.25 : 1) * (has(r, 'cunning') ? 1.2 : 1) * (has(r, 'weak') ? 0.75 : 1);
  };
  const sa = strength(a) * edge(a) * (0.5 + hot(x, a.key, year, P.WAR_A));
  const sb = strength(b) * edge(b) * 1.15 * (0.5 + hot(x, b.key, year, P.WAR_B));
  if (sa > sb * 1.1) campaign(x, w, a, b, year, sa / sb);
  else if (sb > sa * 1.25) campaign(x, w, b, a, year, sb / sa);
  if (w.end === null && year >= w.until) finishWar(x, w, year);
}

function considerWar(x: Ctx, st: State, year: number): void {
  const h = x.h, S = h.settlements;
  const r = ruler(x, st);
  const mine = strength(st);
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
      const ratio = mine / Math.max(1, strength(t));
      const tc = S[t.capital];
      const score = Math.min(ratio, 3) * (tc.faith !== capital.faith ? 1.4 : 1) * (tc.culture !== capital.culture ? 1.2 : 1) * (0.6 + 0.8 * keyed(x.seed, 'war-target', st.id, t.id, year));
      if (score > bestScore) {
        bestScore = score;
        best = t;
        bestRatio = ratio;
      }
    }
  }
  if (!best) return;
  if (bestRatio < 0.6 && !has(r, 'ambitious')) return;
  const bc = S[best.capital];
  const why =
    has(r, 'pious') && bc.faith !== capital.faith && capital.faith >= 0 ? `to bring it to ${L(h.faiths[capital.faith].id)}`
    : has(r, 'ambitious') ? 'hungry for more land'
    : has(r, 'cunning') ? 'on a forged claim'
    : has(r, 'cruel') ? 'for plunder'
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
      const moved = t.members.slice();
      for (const k of moved) setState(x, S[k], st.idx, year);
      endState(x, t, year, 'union', st);
      emit(
        x, year, 'state-union', [t.id, st.id, tc.id], tc.cell,
        `By marriage and treaty ${L(t.id)} was joined to ${L(st.id)}. ${L(tc.id)} kept its laws but not its crown.`, 34 + Math.min(20, moved.length * 3), 'union',
      );
      return;
    }
  }
}

function succession(x: Ctx, st: State, year: number): void {
  const h = x.h;
  const old = ruler(x, st);
  const capital = h.settlements[st.capital];
  const reign = year - old.from;
  const r = newRuler(x, st, year, 'died');
  emit(
    x, year, 'ruler-succeeded', [r.id, old.id, st.id], capital.cell,
    `${titled(old)} of ${L(st.id)} died after ${reign} ${reign === 1 ? 'year' : 'years'} on the throne. ${L(r.id)} followed.`,
    8 + Math.min(26, st.members.length * 1.5) + (reign >= 30 ? 6 : 0),
  );
  if (x.h.settings.rules.breakaways && st.members.length >= 5 && st.war < 0 && keyed(x.seed, 'succession-split', st.id, year) < (has(r, 'weak') ? 0.3 : 0.1)) {
    breakaway(x, st, year, 'succession', null);
  }
}

function coup(x: Ctx, st: State, year: number): void {
  const h = x.h;
  const old = ruler(x, st);
  if (old.from === year) return;
  const capital = h.settlements[st.capital];
  const r = newRuler(x, st, year, 'deposed');
  emit(
    x, year, 'ruler-coup', [r.id, old.id, st.id, capital.id], capital.cell,
    `${L(r.id)} took the hall of ${L(capital.id)} by night. ${titled(old)} of ${L(st.id)} was ${has(r, 'cruel') ? 'put to death' : 'sent into exile'}.`,
    24 + Math.min(30, st.members.length * 2), 'coup',
  );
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
    const toll = s.pop * (0.18 + 0.3 * hot(x, s.key, year, P.PLAGUE_TOLL));
    dead += toll;
    s.pop -= toll;
    if (s.pop < 60 && !s.pin) {
      endSettlement(x, s, year, 'plague');
      emptied++;
    }
  }
  const thousands = Math.max(1, Math.round(dead / 1000));
  emit(
    x, year, 'plague', [origin.id, ...q.slice(1, 6).map((i) => S[i].id)], origin.cell,
    `${cap(name)} broke out in ${L(origin.id)} and travelled the roads. ${q.length} ${q.length === 1 ? 'town' : 'towns'} buried some ${thousands} thousand dead${emptied ? `, and ${emptied} ${emptied === 1 ? 'was' : 'were'} left empty` : ''}.`,
    44 + Math.min(38, q.length / 6), 'plague',
  );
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
    s.pop *= 0.68 + 0.22 * hot(x, s.key, year, P.FAMINE_TOLL);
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
    `The rains failed${st ? ` in ${L(st.id)}` : ''}. Famine struck ${L(centre.id)} and ${hit.size - 1} ${hit.size === 2 ? 'town' : 'towns'} round it${emptied ? `; ${emptied} did not survive` : ''}.`,
    20 + Math.min(32, hit.size * 1.6), 'famine',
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
    if (st) ids.push(st.id, ruler(x, st).id);
    emit(
      x, year, 'wonder-built', ids, s.cell,
      st ? `${titled(ruler(x, st))} of ${L(st.id)} raised ${L(lm.id)}. Travellers came from far countries to see it.` : `The people of ${L(s.id)} raised ${L(lm.id)}.`, 58 + Math.min(12, s.pop / 10000), 'wonder',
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
  for (const id of Object.keys(live.pinBroken)) if (id.startsWith('people:')) out.push({ id: id.slice(7), kind: 'people', status: 'broken', reason: live.pinBroken[id], entity: null });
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
  return out;
}

// ---- the start ----

function autoPeople(seed: number, slot: number): PeopleDef {
  return {
    id: `auto-${slot + 1}`, name: '', lon: null, lat: null,
    growth: 0.8 + 0.45 * keyed(seed, 'people-growth', slot),
    climate: 0.32 + 0.5 * keyed(seed, 'people-climate', slot),
    seafaring: keyed(seed, 'people-sea', slot),
  };
}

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
  const s = addSettlement(x, home, year, cu.idx, -1, 300, null, '', null);
  emit(x, year, 'people-arrived', [cu.id, s.id], home, `The ${L(cu.id)} came to good ground${where(x, home)} and lit the first fires of ${L(s.id)}.`, 62);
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
}

/**
 * A new history at its start year: the land's fields and landmarks worked out, the starting
 * peoples placed, nothing run yet. `settings` should have been through `cleanSim`.
 */
export function createHistory(T: SimTerrain, settings: SimSettings): History {
  const n = T.mesh.n;
  const land = buildLand(T, settings.seed);
  const own: SimSettings = JSON.parse(JSON.stringify(settings));
  const byYear: Record<string, number[]> = {};
  const renames: Record<string, string> = {};
  own.authored.forEach((a, i) => {
    if (a.kind === 'rename') renames[a.target] = a.name;
    else if ((a.kind === 'settlement' || a.kind === 'note') && a.year > own.startYear) (byYear[a.year] ??= []).push(i);
  });
  const h: History = {
    version: SIMULATOR_VERSION, cells: n, settings: own, startYear: own.startYear, year: own.startYear, fields: land.fields,
    settlements: [], states: [], cultures: [], faiths: [], rulers: [], wars: [], landmarks: [], routes: [], events: [], index: {},
    claims: { keys: [], diffs: [] }, stats: { pop: [], settlements: [], states: [], cultures: [], faiths: [], wars: [] },
    firsts: {}, pins: [], renames,
    live: {
      occ: new Uint16Array(n), near: new Uint8Array(n), ruin: new Uint16Array(n), claim: new Uint16Array(n), patchCells: [], patchVals: [],
      usedNames: {}, eventIds: {}, routeKeys: {}, seaLinks: [], volcanoes: [], lastPlague: -1e9, activeWars: [], byYear, pinEntity: {}, pinBroken: {}, battlefields: {},
    },
  };
  const x = context(h, T);
  // The land's own landmarks, named in a tongue older than any people.
  const old = makeSound(own.seed + '|land');
  const seaIdx: number[] = [];
  land.naturals.forEach((nat, i) => {
    const key = `${own.seed}|${nat.kind}|${nat.cell}`;
    const name =
      nat.kind === 'sea' ? seaName(old, key, nat.big)
      : nat.kind === 'peak' || nat.kind === 'volcano' ? peakName(old, key)
      : wildName(old, key, nat.kind as 'desert' | 'forest' | 'river-mouth');
    const lm = addLandmark(x, nat.kind, nat.cell, own.startYear, freshName(x, 'lm:', () => name, key), true, null);
    seaIdx[i] = lm ? lm.idx + 1 : 0;
    if (lm && nat.kind === 'volcano') h.live.volcanoes.push(lm.idx);
  });
  for (let c = 0; c < n; c++) if (land.seaOf[c]) h.fields.sea[c] = seaIdx[land.seaOf[c] - 1];

  const homes: number[] = [];
  for (let slot = 0; slot < own.peoples; slot++) placePeople(x, own.starts[slot] ?? autoPeople(own.seed, slot), slot, homes);
  applyAuthored(x, own.startYear, true);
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
  const blk = Math.floor(y / 40), ft = (y - blk * 40) / 40, fs = ft * ft * (3 - 2 * ft);
  for (let i = 0; i < nS; i++) {
    const s = S[i];
    if (s.ended !== null) continue;
    const cu = cultures[s.culture];
    const st = s.state >= 0 ? states[s.state] : null;
    const fa = hot(x, s.key, blk, P.FORTUNE), fb = hot(x, s.key, blk + 1, P.FORTUNE);
    let K = s.k0 * x.tech * (0.65 + 0.7 * (fa + (fb - fa) * fs)) * (1 + 0.06 * Math.min(s.routes, 4));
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
    if (rules.faiths) {
      if (other && other.faith >= 0 && other.faith !== s.faith) {
        const p = (s.faith < 0 ? 0.06 : 0.004) * (other.state === s.state && s.state >= 0 ? 2 : 1) * (other.pop > pop ? 1.5 : 1);
        if (hot(x, s.key, y, P.FAITH) < p) setFaith(s, other.faith, y);
      } else if (st && st.capital !== i) {
        const cf = S[st.capital].faith;
        if (cf >= 0 && cf !== s.faith && hot(x, s.key, y, P.CAPFAITH) < (has(ruler(x, st), 'pious') ? 0.02 : 0.006)) setFaith(s, cf, y);
      }
      const u = hot(x, s.key, y, P.NEWFAITH);
      if ((s.faith < 0 && pop > 2500 && u < 0.004 && !s.adj.some((a) => S[a].ended === null && S[a].faith >= 0)) || (pop > 20000 && u < 0.00008)) {
        const nf = addFaith(x, s, y, null);
        if (nf) {
          setFaith(s, nf.idx, y);
          const ids = [nf.id, s.id, cu.id];
          if (nf.holySite) ids.push(nf.holySite);
          emit(x, y, 'faith-founded', ids, s.cell, `Among the ${L(cu.id)} of ${L(s.id)} a teaching took hold that would outlast them: ${L(nf.id)}.`, 48, 'faith');
        }
      } else if (st && st.capital === i && s.faith >= 0 && s.faithT[s.faithT.length - 2] === y && s.faithT.length > 2) {
        emit(x, y, 'faith-adopted', [st.id, faiths[s.faith].id, s.id], s.cell, `The court of ${L(st.id)} at ${L(s.id)} turned to ${L(faiths[s.faith].id)}.`, 30 + Math.min(25, st.members.length * 2));
      }
    }
    if (st && st.capital !== i) {
      const cc = S[st.capital].culture;
      if (cc !== s.culture && hot(x, s.key, y, P.CULTURE) < (pop < 3000 ? 0.003 : 0.001)) setCulture(s, cc, y);
      else if (rules.breakaways && cc !== s.culture && y - s.conqYear > 5 && y - s.conqYear < 80 && st.war < 0 && hot(x, s.key, y, P.REVOLT) < 0.003) {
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
          emit(x, y, 'state-founded', [ns.id, s.id, r.id], s.cell, `The elders of ${L(s.id)} raised ${L(r.id)} above them as ${r.title.toLowerCase()}. So began ${L(ns.id)}.`, 30, 'state');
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
    const r = ruler(x, st);
    if (y >= r.dies) succession(x, st, y);
    else if (hot(x, st.key, y, P.COUP) < 0.004 * (has(r, 'cruel') ? 2.5 : 1) * (has(r, 'weak') ? 3 : 1) * (has(r, 'just') ? 0.3 : 1) * (y < st.unrestUntil ? 2 : 1)) coup(x, st, y);
    if (st.ended !== null) continue;
    retitle(x, st, y);
    if (st.war >= 0) continue;
    const now = ruler(x, st);
    const n = st.members.length;
    if (rules.breakaways) {
      const shaky = (has(now, 'weak') ? 3 : 1) * (has(now, 'just') ? 0.4 : 1) * (has(now, 'cruel') ? 1.5 : 1) * (y < st.unrestUntil ? 3 : 1);
      if (n >= 18 && hot(x, st.key, y, P.COLLAPSE) < 0.0008 * (n / 18) * shaky && collapse(x, st, y)) continue;
      if (n >= 6 && hot(x, st.key, y, P.BREAK) < 0.001 * (n / 6) * shaky) breakaway(x, st, y, y < st.unrestUntil ? 'unrest' : 'far', null);
    }
    if (rules.wars && y >= st.peaceUntil) {
      const p = 0.02 * (has(now, 'ambitious') ? 2.5 : 1) * (has(now, 'cautious') ? 0.3 : 1) * (has(now, 'brave') ? 1.3 : 1) * (has(now, 'weak') ? 0.5 : 1) * (has(now, 'cruel') ? 1.3 : 1);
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

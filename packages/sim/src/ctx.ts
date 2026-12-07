/**
 * What every part of the engine has at hand: the run's context, keyed draws, the chronicle's
 * `emit`, and a few small helpers. See `engine.ts` for how randomness is keyed.
 */
import { hash3, hashString, keyedInt } from '@fantasim/core';
import { cellLonLat } from './fields';
import type { EventKind, First, History, Named, SimEvent, SimTerrain, Timeline } from './types';

// ---- small helpers ----

export const L = (id: string): string => `[[${id}]]`;
export const P = {
  FORTUNE: 1, NOISE: 2, FOUND: 3, PICK: 4, FAITH: 5, CULTURE: 6, JOIN: 7, RISE: 8, REVOLT: 9, LEAVE: 10, NEWFAITH: 11,
  COUP: 20, WAR: 21, UNION: 22, BREAK: 23, COLLAPSE: 24, WAR_A: 25, WAR_B: 26, PLAGUE: 30, PLAGUE_HIT: 31, PLAGUE_TOLL: 32,
  FAMINE: 33, FAMINE_TOLL: 34, CAPFAITH: 35, SITE: 36, SAIL: 37,
  DISCOVER: 40, LEARN: 41, FORGET: 42, CHALLENGE: 43, LAW: 44, USURP: 45, PEACE: 46,
} as const;
export const U32 = 4294967296;
export const MAX_SETTLEMENTS = 60000;
export const KEY_EVERY = 100;
export const CLAIM_MAX = 16;

/** Add a pair to a timeline; a second change in the same year replaces the first. */
export function mark(t: Timeline, year: number, value: number): void {
  if (t.length && t[t.length - 2] === year) t[t.length - 1] = value;
  else if (!t.length || t[t.length - 1] !== value) t.push(year, value);
}

export const FIRST_TEXT: Record<First, string> = {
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
  grave: 'It was the first grave the chronicles remember.',
  wedding: 'It was the first wedding to join two houses.',
  challenge: 'No leader had been challenged before.',
  'rival-camp': 'It was the first settlement founded out of a quarrel.',
  dispute: 'It was the first inheritance to be fought over.',
  regency: 'It was the first time anyone ruled in the name of a child.',
  'dynasty-end': 'It was the first ruling house to die out.',
  restoration: 'No fallen house had come back before.',
  law: 'It was the first written law.',
  peace: 'It was the first time a ruler had asked for peace.',
  farming: 'No one had sown a field before.',
  pottery: 'It was the first fired clay in the world.',
  herding: 'No one had kept herds before.',
  sailing: 'No one had sailed out of sight of land before.',
  bronze: 'It was the first bronze in the world.',
  writing: 'Nothing had ever been written down before.',
  masonry: 'No one had built in dressed stone before.',
  iron: 'It was the first iron in the world.',
  coinage: 'They were the first coins in the world.',
  medicine: 'It was the first school of healing.',
  'lost-knowledge': 'It was the first knowledge to be lost.',
};

export interface Scratch {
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
export const scratchFor = new WeakMap<Float32Array, Scratch>();
export function scratch(T: SimTerrain): Scratch {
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
export interface Ctx {
  h: History;
  T: SimTerrain;
  seed: number;
  sc: Scratch;
  protect: Record<string, number>;
  tech: number;
  /** Tracked people per realm or free town this year, and the year each count was begun. */
  heads: number[];
  headsAt: number[];
}

export function context(h: History, T: SimTerrain): Ctx {
  if (T.mesh.n !== h.cells) throw new Error(`This history was made on ${h.cells} cells; the terrain has ${T.mesh.n}.`);
  const protect: Record<string, number> = {};
  for (const a of h.settings.authored) if (a.kind === 'protect') protect[a.state] = Math.max(protect[a.state] ?? -Infinity, a.until);
  return { h, T, seed: h.settings.seed, sc: scratch(T), protect, tech: 1, heads: [], headsAt: [] };
}

export const hot = (x: Ctx, key: number, year: number, purpose: number): number => hash3(key, year, purpose, x.seed) / U32;
export const keyOf = (x: Ctx, id: string): number => hashString(x.seed + '|' + id);
/** How much more land feeds as the centuries pass: better ploughs, better ships. */
export const techAt = (years: number): number => {
  const t = Math.max(0, years);
  return 0.2 + (2.2 * t * t) / (t * t + 490000);
};

export function emit(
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

export function where(x: Ctx, cell: number): string {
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
export function freshName(x: Ctx, space: string, make: (key: string) => string, key: string, prefixes?: string[]): string {
  return freshNamed(x, space, (k) => ({ name: make(k), word: '', meaning: '', parts: [] }), key, prefixes).name;
}

/** As `freshName`, for a name that carries a meaning; the meaning is kept when a prefix or number is added. */
export function freshNamed(x: Ctx, space: string, make: (key: string) => Named, key: string, prefixes?: string[]): Named {
  const used = x.h.live.usedNames;
  for (let i = 0; i < 12; i++) {
    const n = make(i ? `${key}~${i}` : key);
    if (n.name.length > 2 && !used[space + n.name]) {
      used[space + n.name] = 1;
      return n;
    }
  }
  const n = make(key);
  if (prefixes) {
    const start = keyedInt(prefixes.length, 'name-prefix', key);
    for (let i = 0; i < prefixes.length; i++) {
      const longer = `${prefixes[(start + i) % prefixes.length]} ${n.name}`;
      if (!used[space + longer]) {
        used[space + longer] = 1;
        return { ...n, name: longer };
      }
    }
  }
  const k = (used[space + n.name] = (used[space + n.name] ?? 1) + 1);
  return { ...n, name: `${n.name} ${k}` };
}

/** Remember what an entity's generated name means. */
export function gloss(x: Ctx, id: string, n: Named, culture: string | null): void {
  if (n.meaning) x.h.glosses[id] = { word: n.word, meaning: n.meaning, parts: n.parts, culture };
}

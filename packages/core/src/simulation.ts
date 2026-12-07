/**
 * The history simulator's inputs. Like everything else in the world file they are inputs only:
 * a seed, the starting peoples, rule switches, how far to run, and the user's own edits (pins
 * and locks). The history itself is recomputed from them by `@fantasim/sim`.
 */
import { keyed } from './rng';

/** Bump when the same inputs would give a different history. Recorded in the world file as `simulator`. */
export const SIMULATOR_VERSION = 'history-3';

/** One starting people. Deliberately small and species-neutral: it says how they live, not what they are. */
export interface PeopleDef {
  /** Stable within one body's list. */
  id: string;
  /** Their own name. Empty means the simulator makes one up. */
  name: string;
  /** Where they start, in degrees. Both null means the simulator picks good ground. */
  lon: number | null;
  lat: number | null;
  /** How fast they grow and spread: 1 is ordinary, 0.5 slow, 2 fast. */
  growth: number;
  /** The temperature they like best, on the terrain's scale: 0 is polar, 0.55 temperate, 1 is the hottest. */
  climate: number;
  /** 0 never leaves the shore, 1 crosses wide seas to settle. */
  seafaring: number;
}

/** Whole mechanics that can be switched off. */
export interface SimRules {
  wars: boolean;
  faiths: boolean;
  disasters: boolean;
  /** Roads and sea lanes between towns. */
  trade: boolean;
  /** Cultures drifting apart and splitting. */
  drift: boolean;
  /** States splitting, breaking away and collapsing. */
  breakaways: boolean;
}

/** Caps on the living people tracked by name: in any one state (or free town), and in the whole world. */
export interface NotableCaps {
  perState: number;
  total: number;
}

/**
 * Something the user authored. Pins are hard: the simulator makes them true, or reports them
 * as broken and carries on. Locks fix a fact (a name, a note in the chronicle) whatever the run does.
 */
export type Authored =
  /** Pin: a settlement exists at this place from this year on. */
  | { id: string; kind: 'settlement'; year: number; lon: number; lat: number; name: string }
  /** Pin: the state with this id is not conquered before the year `until`. */
  | { id: string; kind: 'protect'; state: string; until: number }
  /** Lock: the entity with this id carries this name, in every year. */
  | { id: string; kind: 'rename'; target: string; name: string }
  /** Lock: a line of your own in the chronicle, at a year and (if both are given) a place. */
  | { id: string; kind: 'note'; year: number; lon: number | null; lat: number | null; text: string };

export interface SimSettings {
  /** The history's own seed, separate from the planet's, so the same land can be given another history. */
  seed: number;
  /** The year the peoples arrive. */
  startYear: number;
  /** How far the user has asked the history to run. */
  runTo: number;
  /** How many starting peoples. 0 means nothing happens unless you pin it (pure build mode). */
  peoples: number;
  /** Definitions for the first peoples, in order. Peoples beyond this list are made up from the seed. */
  starts: PeopleDef[];
  rules: SimRules;
  /** How many living people the simulator tracks by name. Everyone else is counted in their town. */
  notables: NotableCaps;
  authored: Authored[];
}

export const SIM_LIMITS = { peoples: 12, authored: 2000, years: 20000, name: 80, note: 400 } as const;
export const NOTABLES_DEFAULT: NotableCaps = { perState: 12, total: 600 };
export const RULES_DEFAULT: SimRules = { wars: true, faiths: true, disasters: true, trade: true, drift: true, breakaways: true };
export const PEOPLE_DEFAULT: Omit<PeopleDef, 'id'> = { name: '', lon: null, lat: null, growth: 1, climate: 0.55, seafaring: 0.4 };

/** The settings a body starts with: three peoples and five hundred years, seeded from the body. */
export function defaultSim(bodySeed = 1): SimSettings {
  return {
    seed: 1 + Math.floor(keyed('sim-seed', bodySeed) * 99998),
    startYear: 0,
    runTo: 500,
    peoples: 3,
    starts: [],
    rules: { ...RULES_DEFAULT },
    notables: { ...NOTABLES_DEFAULT },
    authored: [],
  };
}

const fin = (v: unknown, def: number, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return n < lo ? lo : n > hi ? hi : n;
};
const int = (v: unknown, def: number, lo: number, hi: number): number => Math.round(fin(v, def, lo, hi));
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const lonOf = (v: unknown): number => {
  const n = fin(v, 0, -1e6, 1e6);
  return ((((n + 180) % 360) + 360) % 360) - 180;
};
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function takeId(raw: unknown, prefix: string, seen: Set<string>): string {
  let id = typeof raw === 'string' && raw.length ? raw.slice(0, 80) : '';
  for (let n = seen.size + 1; !id || seen.has(id); n++) id = `${prefix}-${n}`;
  seen.add(id);
  return id;
}

function cleanPeople(raw: unknown, seen: Set<string>): PeopleDef {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const placed = isNum(r.lon) && isNum(r.lat);
  return {
    id: takeId(r.id, 'people', seen),
    name: text(r.name, SIM_LIMITS.name).trim(),
    lon: placed ? lonOf(r.lon) : null,
    lat: placed ? fin(r.lat, 0, -90, 90) : null,
    growth: fin(r.growth, PEOPLE_DEFAULT.growth, 0.5, 2),
    climate: fin(r.climate, PEOPLE_DEFAULT.climate, 0, 1),
    seafaring: fin(r.seafaring, PEOPLE_DEFAULT.seafaring, 0, 1),
  };
}

function cleanAuthored(raw: unknown, seen: Set<string>): Authored | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const Y = SIM_LIMITS.years;
  switch (r.kind) {
    case 'settlement':
      if (!isNum(r.lon) || !isNum(r.lat)) return null;
      return {
        id: takeId(r.id, 'pin', seen), kind: 'settlement', year: int(r.year, 0, -Y, Y),
        lon: lonOf(r.lon), lat: fin(r.lat, 0, -90, 90), name: text(r.name, SIM_LIMITS.name).trim(),
      };
    case 'protect':
      if (typeof r.state !== 'string' || !r.state) return null;
      return { id: takeId(r.id, 'pin', seen), kind: 'protect', state: r.state.slice(0, 80), until: int(r.until, 0, -Y, Y) };
    case 'rename': {
      const name = text(r.name, SIM_LIMITS.name).trim();
      if (typeof r.target !== 'string' || !r.target || !name) return null;
      return { id: takeId(r.id, 'lock', seen), kind: 'rename', target: r.target.slice(0, 80), name };
    }
    case 'note': {
      const note = text(r.text, SIM_LIMITS.note).trim();
      if (!note) return null;
      const placed = isNum(r.lon) && isNum(r.lat);
      return {
        id: takeId(r.id, 'lock', seen), kind: 'note', year: int(r.year, 0, -Y, Y),
        lon: placed ? lonOf(r.lon) : null, lat: placed ? fin(r.lat, 0, -90, 90) : null, text: note,
      };
    }
    default:
      return null;
  }
}

/** Settings from a file or from the outside: unknown fields dropped, numbers clamped, broken edits left out. */
export function cleanSim(raw: unknown, bodySeed = 1): SimSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = defaultSim(bodySeed);
  const Y = SIM_LIMITS.years;
  const peopleIds = new Set<string>();
  const starts = (Array.isArray(r.starts) ? r.starts : []).slice(0, SIM_LIMITS.peoples).map((p) => cleanPeople(p, peopleIds));
  const rules = (r.rules && typeof r.rules === 'object' ? r.rules : {}) as Record<string, unknown>;
  const ids = new Set<string>();
  const authored: Authored[] = [];
  for (const a of Array.isArray(r.authored) ? r.authored : []) {
    if (authored.length >= SIM_LIMITS.authored) break;
    const item = cleanAuthored(a, ids);
    if (item) authored.push(item);
  }
  const startYear = int(r.startYear, d.startYear, -Y, Y);
  const caps = (r.notables && typeof r.notables === 'object' ? r.notables : {}) as Record<string, unknown>;
  return {
    seed: int(r.seed, d.seed, 0, 99999),
    startYear,
    runTo: int(r.runTo, Math.max(d.runTo, startYear), startYear, Y),
    peoples: Math.max(starts.length, int(r.peoples, d.peoples, 0, SIM_LIMITS.peoples)),
    starts,
    rules: {
      wars: rules.wars !== false,
      faiths: rules.faiths !== false,
      disasters: rules.disasters !== false,
      trade: rules.trade !== false,
      drift: rules.drift !== false,
      breakaways: rules.breakaways !== false,
    },
    notables: { perState: int(caps.perState, NOTABLES_DEFAULT.perState, 4, 60), total: int(caps.total, NOTABLES_DEFAULT.total, 40, 5000) }, // see NOTABLE_LIMITS
    authored,
  };
}

/** A body's history settings; a body that has none yet gets the defaults for its seed. */
export function simOf(body: { seed: number; sim?: SimSettings }): SimSettings {
  return body.sim ?? defaultSim(body.seed);
}

/** The body with its history settings replaced. */
export function withSim<B extends { sim?: SimSettings }>(body: B, sim: SimSettings): B {
  return body.sim === sim ? body : { ...body, sim };
}

/** The settings with one authored item added, or replaced when its id is already there. */
export function withAuthored(sim: SimSettings, item: Authored): SimSettings {
  const rest = sim.authored.filter((a) => a.id !== item.id);
  return { ...sim, authored: [...rest, item] };
}

/** An authored item before it has an id. */
export type NewAuthored = Authored extends infer A ? (A extends Authored ? Omit<A, 'id'> : never) : never;

/** The settings with a new pin, lock or note, given an id of its own (`pin-N` for a pin, `lock-N` for a lock or note). */
export function addAuthored(sim: SimSettings, item: NewAuthored): SimSettings {
  const seen = new Set(sim.authored.map((a) => a.id));
  const prefix = item.kind === 'settlement' || item.kind === 'protect' ? 'pin' : 'lock';
  return withAuthored(sim, { ...item, id: takeId('', prefix, seen) } as Authored);
}

/** The settings without the authored item of this id. */
export function withoutAuthored(sim: SimSettings, id: string): SimSettings {
  return { ...sim, authored: sim.authored.filter((a) => a.id !== id) };
}

/**
 * The starting people the simulator makes up for a slot that has no definition: how they live comes from the
 * history seed, and their place and name are left to the simulator.
 */
export function autoPeople(seed: number, slot: number): PeopleDef {
  return {
    id: `auto-${slot + 1}`, name: '', lon: null, lat: null,
    growth: 0.8 + 0.45 * keyed(seed, 'people-growth', slot),
    climate: 0.32 + 0.5 * keyed(seed, 'people-climate', slot),
    seafaring: keyed(seed, 'people-sea', slot),
  };
}

/** Every starting people in order: the defined ones, then the ones the simulator makes up (ids `auto-N`). */
export function startsOf(sim: SimSettings): PeopleDef[] {
  const out: PeopleDef[] = [];
  for (let slot = 0; slot < sim.peoples; slot++) out.push(sim.starts[slot] ?? autoPeople(sim.seed, slot));
  return out;
}

/**
 * The settings with every starting people up to and including `slot` written down as a definition, so one of
 * them can be edited. A people that was made up keeps the same way of life, so nothing else about the history
 * changes by writing it down.
 */
function defined(sim: SimSettings, slot: number): PeopleDef[] {
  const starts = sim.starts.slice();
  const seen = new Set(starts.map((p) => p.id));
  for (let i = starts.length; i <= slot && i < sim.peoples; i++) starts.push({ ...autoPeople(sim.seed, i), id: takeId('', 'people', seen) });
  return starts;
}

/** The settings with one starting people changed (its name, place or way of life). */
export function withStart(sim: SimSettings, slot: number, patch: Partial<Omit<PeopleDef, 'id'>>): SimSettings {
  if (slot < 0 || slot >= sim.peoples) return sim;
  const starts = defined(sim, slot);
  starts[slot] = { ...starts[slot], ...patch };
  return { ...sim, starts };
}

/** The settings with one more starting people, placed by the simulator unless `def` says where. Null when the list is full. */
export function addStart(sim: SimSettings, def: Partial<Omit<PeopleDef, 'id'>> = {}): SimSettings | null {
  if (sim.peoples >= SIM_LIMITS.peoples) return null;
  const grown = { ...sim, peoples: sim.peoples + 1 };
  return Object.keys(def).length ? withStart(grown, grown.peoples - 1, def) : grown;
}

/** The settings without the starting people in this slot. The others keep their definitions. */
export function withoutStart(sim: SimSettings, slot: number): SimSettings {
  if (slot < 0 || slot >= sim.peoples) return sim;
  // The made-up peoples after it would otherwise shift into lower slots and be made up again as other peoples,
  // so every people up to the last is written down first.
  const starts = defined(sim, sim.peoples - 1);
  starts.splice(slot, 1);
  return { ...sim, peoples: sim.peoples - 1, starts };
}

/** The settings with this many starting peoples. Definitions past the new count are dropped. */
export function withPeoples(sim: SimSettings, count: number): SimSettings {
  const peoples = Math.max(0, Math.min(SIM_LIMITS.peoples, Math.round(count)));
  return { ...sim, peoples, starts: sim.starts.slice(0, peoples) };
}

/** The rename lock on an entity, if there is one. */
export function renameOf(sim: SimSettings, target: string): Extract<Authored, { kind: 'rename' }> | null {
  for (const a of sim.authored) if (a.kind === 'rename' && a.target === target) return a;
  return null;
}

/** The settings with an entity's name locked. An empty name takes the lock off. */
export function withRename(sim: SimSettings, target: string, name: string): SimSettings {
  const old = renameOf(sim, target);
  const clean = name.slice(0, SIM_LIMITS.name).trim();
  if (!clean) return old ? withoutAuthored(sim, old.id) : sim;
  if (old) return old.name === clean ? sim : { ...sim, authored: sim.authored.map((a) => (a === old ? { ...old, name: clean } : a)) };
  const seen = new Set(sim.authored.map((a) => a.id));
  return withAuthored(sim, { id: takeId('', 'lock', seen), kind: 'rename', target, name: clean });
}

/** The caps `cleanSim` keeps the notable people within. */
export const NOTABLE_LIMITS = { perState: [4, 60], total: [40, 5000] } as const;

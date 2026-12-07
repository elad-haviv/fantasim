/**
 * The shapes of a simulated history. Everything here is plain data (objects, arrays, typed
 * arrays), so a `History` or a `YearView` can be posted across a worker boundary as it is.
 */
import type { SimSettings } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';
import type { Language } from './language';

export type { Language, Named } from './language';

/** What the simulator reads from a built planet. A whole `Terrain` from `@fantasim/terrain` fits. */
export type SimTerrain = Pick<Terrain, 'mesh' | 'elev' | 'temp' | 'moist' | 'biome' | 'flux' | 'down' | 'rivers'>;

export type EntityKind = 'settlement' | 'state' | 'culture' | 'faith' | 'person' | 'family' | 'war' | 'landmark' | 'discovery';

/** A name and the year it came into use. An entity's `names` list is in order of year. */
export interface NameSpan {
  year: number;
  name: string;
}

/**
 * Timelines are flat lists of pairs: `[year, value, year, value, ...]`, in order of year. The
 * value holds from its year until the next pair. Values are positions in the history's own
 * lists (`history.states[value]`), or -1 for "none".
 */
export type Timeline = number[];

/** Years between population samples kept for each settlement. */
export const POP_STEP = 5;

export interface Settlement {
  /** `s:<cell>:<year founded>`. */
  id: string;
  /** Position in `history.settlements`. Valid inside one history only: never store it, store the id. */
  idx: number;
  cell: number;
  lon: number;
  lat: number;
  founded: number;
  /** The year it was abandoned or destroyed, or null while it stands. */
  ended: number | null;
  endCause: 'abandoned' | 'razed' | 'eruption' | 'plague' | 'famine' | null;
  names: NameSpan[];
  /** Id of the settlement its founders came from. */
  parent: string | null;
  /** Id of the ruined settlement it was built over, if any. */
  refounds: string | null;
  /** Id of the authored pin that made it, if any. A pinned settlement is never abandoned. */
  pin: string | null;
  /** Which state, culture and faith it belonged to over time. */
  stateT: Timeline;
  cultureT: Timeline;
  faithT: Timeline;
  /** What its people knew over time: a mask with one bit per entry of `DISCOVERY_KINDS`. */
  knowT: Timeline;
  /** Population at `founded`, then at every later year that is a multiple of `POP_STEP`. */
  popT: number[];
  /** The values at `history.year` (or at `ended`). */
  pop: number;
  state: number;
  culture: number;
  faith: number;
  /** The discoveries known here now, as a mask. */
  know: number;

  // ---- the engine's working state; nothing a view needs ----
  /** The notable person who leads the town, as a position in `history.people`, or -1. */
  leader: number;
  key: number;
  k0: number;
  adj: number[];
  routes: number;
  conqYear: number;
  rank: number;
  peak: number;
  wonder: boolean;
  retryFound: number;
}

export const STATE_TIERS = ['chiefdom', 'principality', 'kingdom', 'empire'] as const;
export type StateTier = (typeof STATE_TIERS)[number];

export interface State {
  /** `st:<cell of the founding capital>:<year founded>`. */
  id: string;
  idx: number;
  founded: number;
  ended: number | null;
  endCause: 'conquered' | 'collapsed' | 'union' | 'abandoned' | null;
  /** The bare name: its first capital's, written as `[[id]]`, or a name of its own. `names` holds it with its rank ("the Kingdom of Aren"). */
  root: string;
  names: NameSpan[];
  /** Id of the state it broke away from or rose out of. */
  parent: string | null;
  /** Id of the state that took it over, for a conquest or a union. */
  heir: string | null;
  /** A stable colour hint, 0 to 1 round the colour wheel, derived from the id. */
  hue: number;
  /** Capital (a settlement) and ruler (a person) over time. */
  capitalT: Timeline;
  rulerT: Timeline;
  /** Its rank over time: a position in `STATE_TIERS`. */
  tierT: Timeline;
  /** The values at `history.year` (or at `ended`). */
  capital: number;
  ruler: number;
  tier: number;
  /** Settlements it holds now, as positions in `history.settlements`. */
  members: number[];
  pop: number;

  // ---- engine ----
  key: number;
  war: number;
  peaceUntil: number;
  protectedUntil: number;
  unrestUntil: number;
  regnal: Record<string, number>;
  titles: number;
  peak: number;
  /** People, as positions in `history.people`, or -1: who rules for a child, who leads the host, who is next in line. */
  regent: number;
  general: number;
  heirP: number;
  /** The year the present ruler came to the throne, and whether the realm has written law. */
  since: number;
  law: boolean;
}

export interface PeopleTraits {
  growth: number;
  climate: number;
  seafaring: number;
}

/**
 * What a generated name means: the word in its language, the English, the roots it was built from,
 * and the culture whose language it is in (null for the land's oldest tongue).
 */
export interface Gloss {
  word: string;
  meaning: string;
  parts: { word: string; meaning: string }[];
  culture: string | null;
}

export interface Culture {
  /** `c:<cell where it began>:<year>`. */
  id: string;
  idx: number;
  founded: number;
  ended: number | null;
  names: NameSpan[];
  /** Id of the culture it split from. */
  parent: string | null;
  cell: number;
  lon: number;
  lat: number;
  hue: number;
  people: PeopleTraits;
  /** Settlements and people now. */
  count: number;
  pop: number;

  // ---- engine ----
  key: number;
  /** Its language: sounds, spelling and root words. Names of its towns, people and realms come from it. */
  lang: Language;
  hearth: number;
  lastSplit: number;
  /** Discoveries any of its towns has known, as a mask. */
  knows: number;
}

export interface Faith {
  /** `f:<cell where it arose>:<year>`. */
  id: string;
  idx: number;
  founded: number;
  ended: number | null;
  names: NameSpan[];
  /** Id of the faith it broke from. */
  parent: string | null;
  cell: number;
  lon: number;
  lat: number;
  hue: number;
  /** Id of its holy site, a landmark. */
  holySite: string | null;
  count: number;
  pop: number;

  // ---- engine ----
  key: number;
  symbol: string;
  lastSplit: number;
}

/** The eight inborn traits. Each is a number from 0 to 100; 50 is ordinary. */
export const TRAITS = ['courage', 'cunning', 'ambition', 'piety', 'greed', 'mercy', 'curiosity', 'charisma'] as const;
export type Trait = (typeof TRAITS)[number];
/** The word for a low and for a high value of each trait. */
export const TRAIT_WORDS: Record<Trait, [low: string, high: string]> = {
  courage: ['timid', 'brave'], cunning: ['guileless', 'cunning'], ambition: ['content', 'ambitious'], piety: ['worldly', 'pious'],
  greed: ['open-handed', 'greedy'], mercy: ['cruel', 'merciful'], curiosity: ['incurious', 'curious'], charisma: ['charmless', 'well loved'],
};

export const ROLES = [
  'ruler', 'regent', 'heir', 'consort', 'leader', 'general', 'priest', 'founder', 'rebel', 'inventor', 'explorer', 'claimant',
] as const;
export type Role = (typeof ROLES)[number];

/** Something a person was, from a year to a year. */
export interface RoleSpan {
  role: Role;
  from: number;
  /** Null while it lasts. */
  to: number | null;
  /**
   * Id of what the role is about: the state ruled, the town led or founded, the faith taught, the discovery made.
   * For a rebel it is the new state they raised, not the one they rose against: that one is the new state's `parent`.
   */
  of: string | null;
  /** For a reign: how it ended. */
  end?: 'died' | 'deposed' | 'fell' | 'killed';
}

export type DeathCause = 'age' | 'sickness' | 'battle' | 'plague' | 'killed' | 'executed' | 'childbirth';

/**
 * A notable person, tracked by name. Everyone else is counted in their town. Rulers are people;
 * so are their families, the leaders of the first camps, generals, prophets, rebels, inventors
 * and explorers.
 */
export interface Person {
  /** `p:<cell of birth>:<year of birth>:<tag>`, where the tag is a hash of who bore them or what raised them up. */
  id: string;
  idx: number;
  /** The given name alone. */
  given: string;
  /** The name over time: the given name, then with a regnal number from the accession ("Asha II"), then with an epithet from the year after it was earned ("Asha II the Cruel"). */
  names: NameSpan[];
  female: boolean;
  born: number;
  /** Id of the settlement they were born in, and its cell. */
  bornAt: string | null;
  cell: number;
  died: number | null;
  cause: DeathCause | null;
  /** The year the chronicle lost sight of them while they lived: a minor line that is no longer tracked. */
  faded: number | null;
  /** Id of their house. Someone who married in belongs to the house they married into. */
  family: string;
  marriedIn: boolean;
  /** Ids. A founder of a house, and anyone who married in from among the uncounted, has no parents on record. */
  father: string | null;
  mother: string | null;
  spouses: string[];
  /** The year of each marriage, in step with `spouses`. Someone who entered the record already married has the year they entered it. */
  weds: number[];
  children: string[];
  /** Ids of the culture and faith they were born into. */
  culture: string;
  faith: string | null;
  /** Where they lived over time: positions in `history.settlements`. */
  homeT: Timeline;
  /** Eight numbers from 0 to 100, in the order of `TRAITS`. */
  traits: number[];
  roles: RoleSpan[];
  /** "the Cruel", "Chainbreaker": earned by a deed, in `epithetYear`. */
  epithet: string | null;
  epithetYear: number | null;

  // ---- engine ----
  key: number;
  /** The given name with its regnal number. */
  styled: string;
  dies: number;
  home: number;
  /** The living spouse, a position in `people`, or -1. */
  spouse: number;
  fam: number;
  /** The state ruled and the town led, as positions, or -1. */
  rules: number;
  leads: number;
  /** May have children who are tracked: a ruler, a leader, an heir, a claimant. */
  line: boolean;
  /** How many children they hope for. */
  want: number;
  /** Tallies of what they did, by a short key. */
  deeds: Record<string, number>;
}

/** An old wrong one house holds against another. It outlives the people who began it. */
export interface Grudge {
  /** Id of the house it is held against. */
  against: string;
  since: number;
  kind: 'usurped' | 'conquered' | 'killed' | 'passed-over' | 'challenged';
  /** A few words, with names as `[[id]]`: "the taking of the hall of [[s:..]]". */
  cause: string;
  /** Id of the state whose throne or land was lost, and of the town it centres on, if any. */
  seat: string | null;
  town: string | null;
  /** The year it was avenged or laid to rest, or null while it stands. */
  settled: number | null;
}

/** A house: everyone descended from one founder, with those who married in. */
export interface Family {
  /** `h:<the founder's id without its p:>`. */
  id: string;
  idx: number;
  names: NameSpan[];
  /** Id of the founder. */
  founder: string;
  founded: number;
  /** Id of the settlement it began in. */
  origin: string | null;
  /** Id of the house it branched from: a passed-over heir who went their own way founds a cadet house. */
  parent: string | null;
  hue: number;
  /** Ids of everyone who ever belonged to it, in order of joining. */
  members: string[];
  grudges: Grudge[];
  /** The year its last tracked member died or passed out of the record, or null. */
  ended: number | null;

  // ---- engine ----
  key: number;
  living: number;
}

/** The ladder of discoveries, lowest rung first. A settlement's `know` mask has bit `i` set for entry `i`. */
export const DISCOVERY_KINDS = [
  'farming', 'pottery', 'herding', 'sailing', 'bronze', 'writing', 'masonry', 'iron', 'coinage', 'medicine',
] as const;
export type DiscoveryKind = (typeof DISCOVERY_KINDS)[number];

/** One rung of the ladder. All of them are in `history.discoveries` from the start; `finds` is empty until someone makes it. */
export interface Discovery {
  /** `d:<kind>`. */
  id: string;
  idx: number;
  kind: DiscoveryKind;
  names: NameSpan[];
  /** Every time it was worked out afresh: by whom (a person), where (a settlement), when. The first is the discovery; later ones did not know of it. */
  finds: { by: string; at: string; year: number }[];
  /** Years in which the last town that knew it lost it. */
  lost: number[];
  /** How many living settlements know it now. */
  known: number;
}

export interface War {
  /** `w:<attacker's state id>:<year declared>`. */
  id: string;
  idx: number;
  name: string;
  /** Ids of the two states. */
  attacker: string;
  defender: string;
  start: number;
  end: number | null;
  result: 'attacker' | 'defender' | 'stalemate' | 'conquest' | null;
  /** Ids of the settlements that changed hands. */
  taken: string[];

  // ---- engine ----
  a: number;
  b: number;
  until: number;
  gainA: number;
  gainB: number;
  fought: boolean;
}

export const LANDMARK_KINDS = [
  'peak', 'volcano', 'river-mouth', 'sea', 'desert', 'forest', 'battlefield', 'ruin', 'holy-site', 'wonder',
] as const;
export type LandmarkKind = (typeof LANDMARK_KINDS)[number];

export interface Landmark {
  /** `lm:<kind>:<cell>` for the land's own, `lm:<kind>:<cell>:<year>` for what history made. */
  id: string;
  idx: number;
  kind: LandmarkKind;
  names: NameSpan[];
  cell: number;
  lon: number;
  lat: number;
  /** The year it appears. Natural landmarks are there from the start year. */
  from: number;
  natural: boolean;
  /** Id of what it belongs to: the ruined settlement, the faith, the war, the city of a wonder. */
  about: string | null;
}

export interface Route {
  /** The two settlements, as positions in `history.settlements`. */
  a: number;
  b: number;
  kind: 'road' | 'sea';
  from: number;
  to: number | null;
}

export const EVENT_KINDS = [
  'people-arrived',
  'settlement-founded', 'settlement-resettled', 'settlement-grew', 'settlement-abandoned', 'settlement-captured',
  'settlement-sacked', 'settlement-joined',
  'state-founded', 'state-renamed', 'state-union', 'state-conquered', 'state-collapsed', 'state-breakaway', 'state-ended',
  'capital-moved',
  'ruler-succeeded', 'ruler-coup', 'succession-disputed', 'regency', 'dynasty-ended', 'heir-departed', 'restoration',
  'person-died', 'wedding', 'leader-challenged', 'law-written',
  'discovery', 'discovery-spread', 'discovery-lost',
  'war-declared', 'battle', 'war-ended',
  'culture-split', 'culture-ended',
  'faith-founded', 'faith-adopted', 'faith-schism', 'faith-ended',
  'route-opened',
  'plague', 'famine', 'eruption',
  'wonder-built',
  'authored',
] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export const FIRSTS = [
  'settlement', 'town', 'city', 'great-city', 'colony', 'state', 'kingdom', 'empire', 'war', 'conquest', 'coup',
  'breakaway', 'collapse', 'union', 'faith', 'schism', 'road', 'sea-lane', 'plague', 'famine', 'eruption', 'wonder',
  'ruin', 'culture-split',
  'grave', 'wedding', 'challenge', 'rival-camp', 'dispute', 'regency', 'dynasty-end', 'restoration', 'law', 'peace',
  'farming', 'pottery', 'herding', 'sailing', 'bronze', 'writing', 'masonry', 'iron', 'coinage', 'medicine', 'lost-knowledge',
] as const;
export type First = (typeof FIRSTS)[number];

export interface SimEvent {
  /** `<year>:<kind>:<id of the subject>`, with `~2`, `~3` added if that would repeat. */
  id: string;
  year: number;
  kind: EventKind;
  /** Ids of everything involved, the subject first. Every id resolves through `history.index`. */
  ids: string[];
  /** Where it happened: a cell and its position in degrees. -1 and 0, 0 for an event with no place. */
  cell: number;
  lon: number;
  lat: number;
  /**
   * One sentence. Names are written as `[[id]]`, so a rename reaches every sentence and the UI
   * can make them links: turn it into text with `eventText`, or into pieces with `eventParts`.
   */
  text: string;
  /** 0 to 100. Under 20 is everyday, 40 and up is notable, 70 and up belongs in any summary. */
  importance: number;
  /** Set when this was the first of its kind in the world. */
  first?: First;
  /** Id of the authored item behind it, for a pinned settlement or a note. */
  authored?: string;
}

/** Fields worked out once from the terrain. All are per cell; 0 to 1 unless said otherwise. */
export interface Fields {
  land: Uint8Array;
  /** A land cell beside the sea. */
  coast: Uint8Array;
  /** A cell with a river through it. */
  river: Uint8Array;
  /** How well people can live there. */
  hab: Float32Array;
  /** Farmland. */
  food: Float32Array;
  timber: Float32Array;
  ore: Float32Array;
  /** Fishing: sea and shore cells. */
  fish: Float32Array;
  /** Richness of plants and animals before anyone lived there. `YearView.cells.life` is this, worn down by people. */
  life: Float32Array;
  /** People a settlement on this cell could feed at the start of history. */
  capacity: Float32Array;
  /** Which named sea a sea cell belongs to, as a position in `history.landmarks` plus one; 0 for none. */
  sea: Uint16Array;
}

/** Which settlement holds each cell, kept as key frames and the changes between them. */
export interface ClaimLog {
  /** Full copies: per cell, a position in `history.settlements` plus one, or 0. */
  keys: { year: number; at: number; data: Uint16Array }[];
  /** Changes in order of year. `keys[k].at` is how many of them came before that key frame. */
  diffs: { year: number; cells: Uint32Array; vals: Uint16Array }[];
}

/** One number per simulated year, from `startYear` on: `pop[y - startYear]`. */
export interface Stats {
  pop: number[];
  settlements: number[];
  states: number[];
  cultures: number[];
  faiths: number[];
  wars: number[];
  /** Living people tracked by name. */
  people: number[];
}

/**
 * How a pin fared. The starting peoples are reported too, after the authored items, one entry each (kind
 * `people`): `entity` is the culture the people became, and a people whose chosen place could not be used is
 * `broken` with the reason, though the simulator has put it somewhere else.
 */
export interface PinStatus {
  /** Id of the authored item, or of the starting people (`auto-N` for one the simulator made up). */
  id: string;
  kind: 'settlement' | 'protect' | 'people';
  /** `pending`: its year has not been reached. `broken`: it could not be made true; `reason` says why. */
  status: 'honoured' | 'pending' | 'broken';
  reason: string;
  /** Id of the entity that honours it, when there is one. */
  entity: string | null;
}

export interface EntityRef {
  kind: EntityKind;
  idx: number;
}

/**
 * A whole simulated history up to `year`. It grows in place as it runs on. Read it with
 * `viewAt`, `nameOf`, `eventText` and friends; treat the fields marked "engine" as private.
 */
export interface History {
  /** The simulator version that made it. */
  version: string;
  /** Cell count of the terrain it ran on. */
  cells: number;
  settings: SimSettings;
  startYear: number;
  /** The last year simulated. */
  year: number;
  fields: Fields;
  settlements: Settlement[];
  states: State[];
  cultures: Culture[];
  faiths: Faith[];
  /** Everyone ever tracked by name, in order of first being recorded, and their houses. */
  people: Person[];
  families: Family[];
  /** The ladder of discoveries: always all of `DISCOVERY_KINDS`, in that order. */
  discoveries: Discovery[];
  wars: War[];
  landmarks: Landmark[];
  routes: Route[];
  /** The chronicle, in order of year. It only grows. */
  events: SimEvent[];
  /** Every id in the history, and where its record is. */
  index: Record<string, EntityRef>;
  claims: ClaimLog;
  stats: Stats;
  /** For each first that has happened, the position in `events` of the event that was it. */
  firsts: Partial<Record<First, number>>;
  /** How every pin fared, brought up to date at the end of each run. */
  pins: PinStatus[];
  /** Locked names by entity id. Change it with `setRenames`; no rerun is needed. */
  renames: Record<string, string>;
  /** What each generated name means, by entity id. Read with `meaningOf`. */
  glosses: Record<string, Gloss>;
  /** Engine working state. */
  live: Live;
}

export interface Live {
  /** Settlement on each cell (position plus one), settlements within one step, last ruin on the cell. */
  occ: Uint16Array;
  near: Uint8Array;
  ruin: Uint16Array;
  /** The claims as of now. */
  claim: Uint16Array;
  patchCells: number[];
  patchVals: number[];
  usedNames: Record<string, number>;
  eventIds: Record<string, number>;
  routeKeys: Record<string, number>;
  seaLinks: number[];
  volcanoes: number[];
  lastPlague: number;
  activeWars: number[];
  /** Authored items by year, as positions in `settings.authored`. */
  byYear: Record<string, number[]>;
  pinEntity: Record<string, string>;
  pinBroken: Record<string, string>;
  /** Battlefield landmark on a cell, as a position in `landmarks`. */
  battlefields: Record<string, number>;
  /** Living tracked people, as positions in `people`. */
  living: number[];
  /** Houses with a claim to press, as positions in `families`. */
  claims: number[];
}

// ---- what a view of one year holds ----

export const RANKS = ['camp', 'village', 'town', 'city', 'great city'] as const;
export type Rank = (typeof RANKS)[number];

export interface SettlementView {
  id: string;
  idx: number;
  name: string;
  cell: number;
  lon: number;
  lat: number;
  pop: number;
  rank: Rank;
  /** Ids, or null. */
  culture: string | null;
  faith: string | null;
  state: string | null;
  capital: boolean;
  /** The discoveries known here: a mask over `DISCOVERY_KINDS`. */
  know: number;
}

export interface RulerView {
  id: string;
  name: string;
  title: string;
  /** One or two words for the traits that stand out: "ambitious", "cruel". */
  traits: string[];
  from: number;
}

/** A living notable person in one year. */
export interface PersonView {
  id: string;
  idx: number;
  name: string;
  female: boolean;
  age: number;
  /** What they chiefly are this year, or null for kin with no office. */
  role: Role | null;
  /** How to call them: "Queen", "Heir", "General", "Daughter of King Doran". */
  title: string;
  /** Ids. */
  home: string | null;
  state: string | null;
  family: string;
  epithet: string | null;
}

export interface DiscoveryView {
  id: string;
  kind: DiscoveryKind;
  name: string;
  /** The year it was first made, who made it and where (ids); null while nobody has. */
  year: number | null;
  by: string | null;
  at: string | null;
  /** How many settlements know it this year. */
  known: number;
}

export interface StateView {
  id: string;
  idx: number;
  name: string;
  tier: StateTier;
  hue: number;
  /** Id of the capital settlement. */
  capital: string | null;
  ruler: RulerView | null;
  /** Ids of the capital's culture and faith. */
  culture: string | null;
  faith: string | null;
  settlements: number;
  pop: number;
  /** Ids of the states it is at war with. */
  atWar: string[];
}

export interface GroupView {
  id: string;
  idx: number;
  name: string;
  hue: number;
  settlements: number;
  pop: number;
}

export interface LandmarkView {
  id: string;
  idx: number;
  kind: LandmarkKind;
  name: string;
  cell: number;
  lon: number;
  lat: number;
  from: number;
}

export interface RouteView {
  /** Ids of the two settlements, and the line's two ends in degrees. */
  a: string;
  b: string;
  kind: 'road' | 'sea';
  from: [number, number];
  to: [number, number];
}

/**
 * Per-cell layers for one year, ready to upload as textures or to colour cells with. The three
 * id layers hold a position in the matching list of the history plus one (`history.states[v - 1]`),
 * and 0 where there is none; the same position is `idx` in the view's lists.
 */
export interface CellLayers {
  settlement: Uint16Array;
  state: Uint16Array;
  culture: Uint16Array;
  faith: Uint16Array;
  /** People living in the cell. `densityMax` is the largest value, for scaling a colour ramp. */
  density: Float32Array;
  /** Wild life, 0 to 1. */
  life: Float32Array;
}

export interface YearView {
  year: number;
  settlements: SettlementView[];
  states: StateView[];
  cultures: GroupView[];
  faiths: GroupView[];
  landmarks: LandmarkView[];
  routes: RouteView[];
  /** Living notable people, the most prominent first. */
  people: PersonView[];
  /** The ladder of discoveries as it stood. */
  discoveries: DiscoveryView[];
  cells: CellLayers;
  densityMax: number;
  /** `history.events.slice(0, eventCount)` are the events up to and including this year. */
  eventCount: number;
  totals: { pop: number; settlements: number; states: number; cultures: number; faiths: number; wars: number; people: number };
}

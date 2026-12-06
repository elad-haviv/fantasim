/**
 * The shapes of a simulated history. Everything here is plain data (objects, arrays, typed
 * arrays), so a `History` or a `YearView` can be posted across a worker boundary as it is.
 */
import type { SimSettings } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';

/** What the simulator reads from a built planet. A whole `Terrain` from `@fantasim/terrain` fits. */
export type SimTerrain = Pick<Terrain, 'mesh' | 'elev' | 'temp' | 'moist' | 'biome' | 'flux' | 'down' | 'rivers'>;

export type EntityKind = 'settlement' | 'state' | 'culture' | 'faith' | 'ruler' | 'war' | 'landmark';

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
  /** Population at `founded`, then at every later year that is a multiple of `POP_STEP`. */
  popT: number[];
  /** The values at `history.year` (or at `ended`). */
  pop: number;
  state: number;
  culture: number;
  faith: number;

  // ---- the engine's working state; nothing a view needs ----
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
  /** Capital (a settlement) and ruler over time. */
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
}

export interface PeopleTraits {
  growth: number;
  climate: number;
  seafaring: number;
}

/** The sound of a culture's names. Replaced by real languages in a later milestone. */
export interface Sound {
  on: string[];
  vo: string[];
  co: string[];
  place: string[];
  person: string[];
  demonym: string;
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
  sound: Sound;
  hearth: number;
  lastSplit: number;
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

export const TRAITS = ['ambitious', 'cautious', 'pious', 'cruel', 'just', 'cunning', 'brave', 'weak'] as const;
export type Trait = (typeof TRAITS)[number];

export interface Ruler {
  /** `r:<state id>:<year of accession>`. */
  id: string;
  idx: number;
  /** With the regnal number, without the title: "Asha II". */
  name: string;
  /** "King", "Queen", "Chief"...: the highest rank held so far in the reign. A view gives the title as it was in its year. */
  title: string;
  female: boolean;
  /** Id of the state. */
  state: string;
  from: number;
  /** The year the reign ended, or null while it lasts. */
  to: number | null;
  end: 'died' | 'deposed' | 'fell' | null;
  /** One or two. */
  traits: Trait[];

  // ---- engine ----
  dies: number;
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
  'ruler-succeeded', 'ruler-coup',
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
}

export interface PinStatus {
  /** Id of the authored item. */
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
  rulers: Ruler[];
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
}

export interface RulerView {
  id: string;
  name: string;
  title: string;
  traits: Trait[];
  from: number;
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
  cells: CellLayers;
  densityMax: number;
  /** `history.events.slice(0, eventCount)` are the events up to and including this year. */
  eventCount: number;
  totals: { pop: number; settlements: number; states: number; cultures: number; faiths: number; wars: number };
}

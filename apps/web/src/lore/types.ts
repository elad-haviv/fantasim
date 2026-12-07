/**
 * The encyclopaedia's shared shapes (milestone 3). The Lore workspace builds a `LoreIndex`
 * from the world file (authored entries, bodies, marks) and the history (settlements, states,
 * cultures, faiths, people, houses, wars, landmarks, discoveries). The world graph and the AI
 * help read only this index, so they never reach into the simulator or the world file directly.
 */
import type { EntityKind } from '@fantasim/sim';

/** What an entry is about. Simulated things keep the simulator's kind; the rest are world-level. */
export type EntryKind =
  | EntityKind
  | 'system' | 'planet' | 'moon' | 'plane'
  | 'marker' | 'zone' | 'path' | 'label'
  /** An entry you wrote that is about no simulated or mapped thing: a myth, an order, a concept. */
  | 'note';

export interface EntryPlace {
  /** Body id the thing is on. */
  body: string;
  lat: number;
  lon: number;
}

export interface LoreEntry {
  /**
   * Stable id. Simulated things use the simulator's id (`s:…`, `p:…`, `h:…` and so on), bodies
   * and systems use theirs, marks use `mark:<id>`, and authored notes use `note:<id>`.
   */
  id: string;
  kind: EntryKind;
  /** Name at the year in view (renames follow the time bar). */
  title: string;
  /** Other names it has had, for search and wikilink matching. */
  aliases: string[];
  /** Folder path, outermost first, such as ['Veseth', 'States']. Generated entries get a default folder. */
  folder: string[];
  tags: string[];
  /** Metadata fields, such as founded, population, ruler, born, died, house, titles. */
  fields: Record<string, string | number>;
  /** Your article, in Markdown with [[wikilinks]]. Empty when you have written nothing. */
  body: string;
  /** Short generated summary of what the simulation knows (one paragraph, plain text). */
  summary: string;
  /** Years it exists: from its founding or birth to its end; `to` null while it still exists. */
  from: number | null;
  to: number | null;
  /** Where it is, if it has a place (at the year in view). */
  at: EntryPlace | null;
  /** Image ids from the world's picture store (portraits, arms, sketches). */
  images: string[];
  /** True if you wrote or changed anything in it (body, tags, fields, folder, images). */
  authored: boolean;
  /** Key of its record in the world file's lore (`loreKey`), whether or not one exists yet. */
  key?: string;
  /** Id of the folder of yours it is in (`LoreFolder.id`), or null in its default place. */
  folderId?: string | null;
  /** For fields whose value names another entry: the field's name and that entry's id. */
  fieldLinks?: Record<string, string>;
  /** Your own fields only (a subset of `fields`), so they can be told from the simulation's. */
  ownFields?: Record<string, string>;
  /** False when it is not yet in the world in the year in view (it begins later). */
  exists?: boolean;
  /** For an entry you wrote about a thing that the history on hand does not have (not run yet, or run differently). */
  missing?: boolean;
}

/** A line in the world graph. Wikilinks come from article text; relations come from the simulation. */
export interface LoreLink {
  from: string;
  to: string;
  kind: 'wikilink' | 'relation';
  /** For relations: ruler, parent, child, spouse, founder, capital, vassal, ally, enemy, faith, culture, house, member, at, ... */
  label: string;
  /** Years the relation holds (null = open). Wikilinks are timeless. */
  since: number | null;
  until: number | null;
}

/** One line of an entry's Chronicle tab. */
export interface ChronicleLine {
  year: number;
  text: string;
  /** Ids of the entries named in the line. */
  refs: string[];
  /** The line in pieces: plain text, and the names as the event recorded them, each with the id it stands for. */
  parts?: { text: string; id?: string }[];
  /** Where it happened, if it has a place. */
  at?: { lon: number; lat: number } | null;
}

export interface LoreIndex {
  /** The year the index was built for. */
  year: number;
  entries: ReadonlyMap<string, LoreEntry>;
  links: readonly LoreLink[];
  /** Exact or alias match, case folded. */
  byTitle(name: string): LoreEntry | undefined;
  /** Events naming this entry, in order of year, up to the year in view. */
  chronicle(id: string): ChronicleLine[];
  /** Entries whose article links to this one. */
  backlinks(id: string): string[];
  /** Every link, in every year (`links` holds only those that hold in `year`, between entries that exist then). */
  allLinks?: readonly LoreLink[];
  /** Links from and to one entry that hold in `year`. */
  linksOf?(id: string): { out: LoreLink[]; in: LoreLink[] };
  /** Id of the body whose history and marks the index was built from. */
  body?: string;
  /** True when a history was given: without one only bodies, marks and notes are there. */
  hasHistory?: boolean;
}

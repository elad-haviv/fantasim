/**
 * The Lore workspace's reading of the index: the folder tree, search and filters, and relations in words.
 * All pure: no DOM, no React.
 */
import { isBlank, withRecord, withoutRecord, type Lore, type LoreRecord } from '@fantasim/core';
import { KIND_WORD, begunBy } from './index';
import type { EntryKind, LoreEntry, LoreIndex, LoreLink } from './types';
import { fold, renameLinks } from './wikilinks';

// ---- relations in words ----

/** How a link reads from the entry it starts at, by its label. */
const OUT_WORD: Record<string, string> = {
  realm: 'Realm', culture: 'People', faith: 'Faith', 'settled from': 'Settled from', 'built over': 'Built over', capital: 'Capital', ruler: 'Rulers',
  parent: 'Parents', 'passed to': 'Passed to', 'holy site': 'Holy site', spouse: 'Married', house: 'House', 'born at': 'Born at', at: 'Lived at',
  founder: 'Founder', discoverer: 'Found by', 'found at': 'Found at', attacker: 'Attacker', defender: 'Defender', enemy: 'At war with', about: 'Belongs to',
  marks: 'Marks', orbits: 'Orbits', 'in system': 'In star system', portal: 'Portal to', mentions: 'Mentions',
  regent: 'Regent of', heir: 'Heir to', consort: 'Consort of', leader: 'Leader of', general: 'General of', priest: 'Preacher of', rebel: 'Rebel, raised',
  explorer: 'Explorer from', claimant: 'Claimant to',
};
/** How a link reads from the entry it ends at, by its label and the kind of entry it starts from. */
function inWord(l: LoreLink, from: EntryKind | undefined): string {
  switch (l.label) {
    case 'realm': return 'Settlements';
    case 'culture': return from === 'person' ? 'People of this people' : from === 'state' ? 'Realms' : 'Settlements';
    case 'faith': return from === 'person' ? 'Followers' : from === 'state' ? 'Realms' : 'Settlements';
    case 'settled from': return 'Settled';
    case 'built over': return 'Built over by';
    case 'capital': return 'Capital of';
    case 'ruler': return 'Ruled';
    case 'parent': return from === 'person' ? 'Children' : 'Gave rise to';
    case 'passed to': return 'Took over';
    case 'holy site': return 'Holy site of';
    case 'spouse': return 'Married';
    case 'house': return 'Members';
    case 'born at': return 'Born here';
    case 'at': return from === 'family' ? 'Houses begun here' : 'Living here';
    case 'founder': return 'Founded';
    case 'discoverer': return 'Discovered';
    case 'found at': return 'Discovered here';
    case 'attacker': return 'Attacked in';
    case 'defender': return 'Defended in';
    case 'enemy': return 'At war with';
    case 'about': return 'Landmarks';
    case 'marks': return 'Marked on the map by';
    case 'orbits': return 'Moons';
    case 'in system': return 'Planets';
    case 'portal': return 'Portals from';
    case 'mentions': return 'Mentioned in';
    default: return `${l.label.charAt(0).toUpperCase() + l.label.slice(1)}s`;
  }
}

export interface RelationGroup {
  label: string;
  items: { id: string; title: string; since: number | null; until: number | null; later: boolean }[];
}

/** The relations of an entry in the index's year, grouped and in words. Wikilinks are left to the backlinks list. */
export function relationGroups(ix: LoreIndex, id: string): RelationGroup[] {
  const { out, in: inn } = ix.linksOf ? ix.linksOf(id) : { out: ix.links.filter((l) => l.from === id), in: ix.links.filter((l) => l.to === id) };
  const groups = new Map<string, RelationGroup>();
  const add = (label: string, other: string, l: LoreLink) => {
    const e = ix.entries.get(other);
    if (!e) return;
    let g = groups.get(label);
    if (!g) groups.set(label, (g = { label, items: [] }));
    if (g.items.some((x) => x.id === other)) return;
    g.items.push({ id: other, title: e.title, since: l.since, until: l.until, later: !begunBy(e, ix.year) });
  };
  for (const l of out) if (l.kind === 'relation') add(OUT_WORD[l.label] ?? l.label, l.to, l);
  for (const l of inn) if (l.kind === 'relation') add(inWord(l, ix.entries.get(l.from)?.kind), l.from, l);
  const order = (g: RelationGroup) => ORDER.indexOf(g.label) < 0 ? 99 : ORDER.indexOf(g.label);
  return [...groups.values()].sort((a, b) => order(a) - order(b));
}
const ORDER = ['Rulers', 'Ruled', 'Capital', 'Capital of', 'Realm', 'Parents', 'Married', 'Children', 'House', 'Members', 'Founder', 'Founded', 'At war with', 'People', 'Faith'];

// ---- the folder tree ----

export interface FolderNode {
  /** The folder's path joined with '/', unique in the tree. */
  key: string;
  name: string;
  /** For a folder of yours: its id. */
  folderId: string | null;
  folders: FolderNode[];
  entries: LoreEntry[];
  /** Entries in it and in every folder below it. */
  count: number;
}

const TOP_ORDER = ['Notes', 'States', 'Places', 'Peoples', 'Faiths', 'Houses', 'People', 'Wars', 'Discoveries', 'Map marks', 'Universe'];

/** The folders and the entries in them. Your own folders are there even when empty. */
export function folderTree(entries: Iterable<LoreEntry>, lore: Lore): FolderNode {
  const root: FolderNode = { key: '', name: '', folderId: null, folders: [], entries: [], count: 0 };
  const byKey = new Map<string, FolderNode>([['', root]]);
  const node = (path: string[], ids: (string | null)[] = []): FolderNode => {
    let at = root;
    for (let i = 0; i < path.length; i++) {
      const key = path.slice(0, i + 1).join('/');
      let n = byKey.get(key);
      if (!n) {
        n = { key, name: path[i], folderId: ids[i] ?? null, folders: [], entries: [], count: 0 };
        byKey.set(key, n);
        at.folders.push(n);
      } else if (ids[i] && !n.folderId) n.folderId = ids[i];
      at = n;
    }
    return at;
  };
  // Your folders first, with their ids, so an empty one shows too.
  const byId = new Map(lore.folders.map((f) => [f.id, f]));
  const chain = (id: string) => {
    const out: { name: string; id: string }[] = [];
    for (let f = byId.get(id), n = 0; f && n <= lore.folders.length; f = f.parent ? byId.get(f.parent) : undefined, n++) out.unshift({ name: f.name, id: f.id });
    return out;
  };
  for (const f of lore.folders) {
    const c = chain(f.id);
    node(c.map((x) => x.name), c.map((x) => x.id));
  }
  for (const e of entries) {
    const ids = e.folderId ? chain(e.folderId).map((x) => x.id) : [];
    node(e.folder, ids).entries.push(e);
  }
  const finish = (n: FolderNode): number => {
    n.entries.sort((a, b) => a.title.localeCompare(b.title));
    n.folders.sort((a, b) => {
      const ra = TOP_ORDER.indexOf(a.name), rb = TOP_ORDER.indexOf(b.name);
      if (n === root && (ra >= 0 || rb >= 0)) return (ra < 0 ? -1 : ra) - (rb < 0 ? -1 : rb) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    n.count = n.entries.length + n.folders.reduce((s, f) => s + finish(f), 0);
    return n.count;
  };
  finish(root);
  return root;
}

// ---- search ----

export interface Query {
  /** Words to find in the title, other names, tags and field values. */
  words: string[];
  tags: string[];
  kinds: EntryKind[];
  /** Field name (folded) and the text its value must hold. */
  fields: { name: string; value: string }[];
  /** Only entries in the world in this year. */
  year: number | null;
}

const KIND_NAMES: Record<string, EntryKind> = Object.fromEntries(
  (Object.entries(KIND_WORD) as [EntryKind, string][]).flatMap(([k, w]) => [[k, k], [fold(w), k], [fold(w) + 's', k]]),
) as Record<string, EntryKind>;
KIND_NAMES.town = 'settlement';
KIND_NAMES.towns = 'settlement';
KIND_NAMES.house = 'family';
KIND_NAMES.houses = 'family';
KIND_NAMES.culture = 'culture';
KIND_NAMES.peoples = 'culture';
KIND_NAMES.mark = 'marker';

/**
 * A search as typed: plain words, and `tag:x`, `type:person` (or `kind:`), `year:300`, and `<field>:<value>`
 * such as `born:120` or `house:Aren`. Quotes keep words together: `house:"Grey Hall"`.
 */
export function parseQuery(text: string): Query {
  const q: Query = { words: [], tags: [], kinds: [], fields: [], year: null };
  for (const m of text.matchAll(/([^\s:"]+):("([^"]*)"|\S*)|"([^"]*)"|(\S+)/g)) {
    if (m[1] !== undefined) {
      const name = fold(m[1]);
      const value = (m[3] ?? m[2] ?? '').trim();
      if (!value) continue;
      if (name === 'tag' || name === 'tags') q.tags.push(fold(value));
      else if (name === 'type' || name === 'kind' || name === 'is') {
        const k = KIND_NAMES[fold(value)];
        if (k) q.kinds.push(k);
      } else if (name === 'year' && /^-?\d+$/.test(value)) q.year = Number(value);
      else q.fields.push({ name, value: fold(value) });
    } else {
      const w = fold(m[4] ?? m[5] ?? '');
      if (w) q.words.push(w);
    }
  }
  return q;
}

/** True when nothing is asked for. */
export const emptyQuery = (q: Query) => !q.words.length && !q.tags.length && !q.kinds.length && !q.fields.length && q.year === null;

/** Whether an entry answers a search. */
export function matches(e: LoreEntry, q: Query): boolean {
  if (q.kinds.length && !q.kinds.includes(e.kind)) return false;
  if (q.year !== null && (!begunBy(e, q.year) || (e.to !== null && e.to <= q.year))) return false;
  if (q.tags.length) {
    const tags = e.tags.map(fold);
    if (!q.tags.every((t) => tags.some((x) => x === t || x.startsWith(t)))) return false;
  }
  for (const f of q.fields) {
    const hit = Object.entries(e.fields).some(([k, v]) => fold(k) === f.name && fold(String(v)).includes(f.value));
    if (!hit) return false;
  }
  if (q.words.length) {
    const hay = fold([e.title, ...e.aliases, ...e.tags, KIND_WORD[e.kind], ...Object.values(e.fields).map(String)].join(' \u0001 '));
    if (!q.words.every((w) => hay.includes(w))) return false;
  }
  return true;
}

/** Entries answering a search, the best first: a title that starts with the words, then one that holds them. */
export function search(ix: LoreIndex, q: Query, hideLater: boolean, max = 300): LoreEntry[] {
  const out: { e: LoreEntry; score: number }[] = [];
  const first = q.words[0] ?? '';
  for (const e of ix.entries.values()) {
    if (hideLater && !begunBy(e, ix.year)) continue;
    if (!matches(e, q)) continue;
    const t = fold(e.title);
    const score = (first && t.startsWith(first) ? 0 : first && t.includes(first) ? 1 : 2) + (begunBy(e, ix.year) ? 0 : 3);
    out.push({ e, score });
  }
  out.sort((a, b) => a.score - b.score || a.e.title.localeCompare(b.e.title));
  return out.slice(0, max).map((x) => x.e);
}

/** Titles for the [[ autocomplete: entries whose title or other name starts with (then holds) what was typed. */
export function suggest(ix: LoreIndex, typed: string, max = 8): LoreEntry[] {
  const t = fold(typed);
  const out: { e: LoreEntry; score: number }[] = [];
  for (const e of ix.entries.values()) {
    const title = fold(e.title);
    let score = !t ? 2 : title.startsWith(t) ? 0 : title.includes(t) ? 1 : e.aliases.some((a) => fold(a).includes(t)) ? 2 : -1;
    if (score < 0) continue;
    if (!begunBy(e, ix.year)) score += 3;
    out.push({ e, score });
  }
  out.sort((a, b) => a.score - b.score || a.e.title.length - b.e.title.length || a.e.title.localeCompare(b.e.title));
  return out.slice(0, max).map((x) => x.e);
}

/** Every tag in the index, with how many entries carry it, the most used first. */
export function allTags(ix: LoreIndex): { tag: string; count: number }[] {
  const n = new Map<string, { tag: string; count: number }>();
  for (const e of ix.entries.values()) {
    for (const t of e.tags) {
      const k = fold(t);
      const v = n.get(k);
      if (v) v.count++;
      else n.set(k, { tag: t, count: 1 });
    }
  }
  return [...n.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** The years an entry lived, in words, as far as the year in view knows. */
export function yearsText(e: LoreEntry, year: number): string {
  if (e.from === null) return '';
  if (e.from > year) return `Not yet in the world in year ${year}`;
  if (e.kind === 'person') return e.to !== null ? `${e.from} to ${e.to}` : `Born ${e.from}`;
  return e.to !== null ? `${e.from} to ${e.to}` : `Since ${e.from}`;
}

// ---- changes to a record ----

/**
 * The lore with a change to one record. When `dropBlank` is set and the change leaves nothing of yours in it
 * (no text, tags, fields, folder or pictures), the record goes, rather than staying in the file empty.
 * Null when the encyclopaedia is full.
 */
export function withEdit(lore: Lore, key: string, base: LoreRecord, patch: Parameters<typeof withRecord>[3], now: string, dropBlank: boolean): Lore | null {
  const next = withRecord(lore, key, base, patch, now);
  if (next && dropBlank && isBlank(next.entries[key])) return withoutRecord(next, key);
  return next;
}

/** The lore with every [[link]] to one name, in every article and field, pointed at a new name (a note renamed). */
export function withRenamedLinks(lore: Lore, from: string, to: string): Lore {
  if (fold(from) === fold(to)) return lore;
  let entries: Lore['entries'] | null = null;
  for (const [key, r] of Object.entries(lore.entries)) {
    const text = renameLinks(r.text, from, to);
    let fields: Record<string, string> | null = null;
    for (const [name, v] of Object.entries(r.fields)) {
      const nv = renameLinks(v, from, to);
      if (nv !== v) (fields ??= { ...r.fields })[name] = nv;
    }
    if (text === r.text && !fields) continue;
    entries ??= { ...lore.entries };
    entries[key] = { ...r, text, ...(fields ? { fields } : {}) };
  }
  return entries ? { ...lore, entries } : lore;
}

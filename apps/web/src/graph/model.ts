/**
 * What the world graph shows, worked out from a `LoreIndex` without any drawing: which entries
 * and lines exist in the year in view, the local neighbourhood of one entry, and the groups to
 * colour by (with their colours, shapes and counts for the legend).
 */
import type { EntryKind, LoreEntry, LoreIndex, LoreLink } from '../lore/types';

export type ColourBy = 'kind' | 'folder' | 'tag' | 'culture' | 'state';

export const COLOUR_BY: { id: ColourBy; label: string }[] = [
  { id: 'kind', label: 'Type' },
  { id: 'folder', label: 'Folder' },
  { id: 'tag', label: 'Tag' },
  { id: 'culture', label: 'Culture' },
  { id: 'state', label: 'State' },
];

export type Shape = 'circle' | 'square' | 'triangle' | 'diamond' | 'ring' | 'hexagon' | 'cross' | 'down' | 'star' | 'planet' | 'pin' | 'page';

/** One shape per kind of entry, so the type reads without colour. */
export const KIND_SHAPE: Record<EntryKind, Shape> = {
  settlement: 'circle', state: 'square', culture: 'triangle', faith: 'diamond', person: 'ring', family: 'hexagon', war: 'cross',
  landmark: 'down', discovery: 'star', system: 'planet', planet: 'planet', moon: 'planet', plane: 'planet',
  marker: 'pin', zone: 'pin', path: 'pin', label: 'pin', note: 'page',
};

export const KIND_LABEL: Record<EntryKind, string> = {
  settlement: 'Settlements', state: 'States', culture: 'Cultures', faith: 'Faiths', person: 'People', family: 'Houses', war: 'Wars',
  landmark: 'Landmarks', discovery: 'Discoveries', system: 'Star systems', planet: 'Planets', moon: 'Moons', plane: 'Planes',
  marker: 'Markers', zone: 'Zones', path: 'Paths', label: 'Map labels', note: 'Notes',
};

/** Muted inks that read on paper and stay apart from each other (checked against #f3ecdc for contrast). */
export const PALETTE = ['#7a3b22', '#1f5fa8', '#3c7a3a', '#8a5a00', '#6b3f8f', '#0f7470', '#a3355a', '#55606e', '#9a6b2f', '#2f4f8a', '#7a7a1f', '#b0472e'];
export const OTHER = '#9c9486';

const KIND_COLOUR: Partial<Record<EntryKind, string>> = {
  settlement: '#7a3b22', state: '#1f5fa8', culture: '#3c7a3a', faith: '#6b3f8f', person: '#8a5a00', family: '#a3355a', war: '#b0472e',
  landmark: '#0f7470', discovery: '#7a7a1f', note: '#2b2118', system: '#55606e', planet: '#55606e', moon: '#55606e', plane: '#55606e',
  marker: '#2f4f8a', zone: '#2f4f8a', path: '#2f4f8a', label: '#2f4f8a',
};

/** Is the entry there in this year? Undated entries always are. */
export const existsIn = (e: LoreEntry, year: number): boolean => (e.from === null || e.from <= year) && (e.to === null || e.to >= year);
export const linkIn = (l: LoreLink, year: number): boolean => (l.since === null || l.since <= year) && (l.until === null || l.until >= year);

/** Begun by this year (it may have ended since). */
const begun = (e: LoreEntry, year: number): boolean => e.from === null || e.from <= year;

/** Field names that name an entry's state or culture, best first. */
const FIELD_FOR: Record<'culture' | 'state', string[]> = { state: ['Realm', 'Titles', 'Attacker', 'Belongs to'], culture: ['People', 'Culture'] };
/** Field names that name the place an entry belongs to, whose state or culture it then takes. */
const PLACE_FIELDS = ['Home', 'Last home', 'Capital', 'Began at', 'Holy site', 'Found at', 'Belongs to'];

/**
 * The group an entry falls in for a colouring. Culture and state come from the entry itself (a
 * state is its own group), then its fields (Realm, People), then its relations either way (a reign
 * is stored state to ruler), then its place (a person's home, a state's capital).
 */
export function groupOf(index: LoreIndex, e: LoreEntry, by: ColourBy, out: Map<string, string[]>, inc: Map<string, string[]> = new Map()): string {
  switch (by) {
    case 'kind': return e.kind;
    case 'folder': return e.folder[0] ?? '(no folder)';
    case 'tag': return e.tags[0] ?? '(no tag)';
    case 'culture':
    case 'state': {
      const is = (id: string | undefined): id is string => !!id && index.entries.get(id)?.kind === by;
      const direct = (x: LoreEntry): string | null => {
        if (x.kind === by) return x.id;
        const fl = x.fieldLinks ?? {};
        for (const k of FIELD_FOR[by]) if (is(fl[k])) return fl[k];
        for (const to of out.get(x.id) ?? []) if (is(to)) return to;
        for (const from of inc.get(x.id) ?? []) if (is(from)) return from;
        return null;
      };
      const own = direct(e);
      if (own) return own;
      // Through the place it belongs to.
      const fl = e.fieldLinks ?? {};
      const places = [...PLACE_FIELDS.map((k) => fl[k]), ...(out.get(e.id) ?? [])];
      for (const id of places) {
        const pl = id ? index.entries.get(id) : undefined;
        if (pl?.kind !== 'settlement') continue;
        const g = direct(pl);
        if (g) return g;
      }
      const f = e.fields[by] ?? e.fields[FIELD_FOR[by][0]];
      return typeof f === 'string' ? f : `(no ${by})`;
    }
  }
}

export interface Group {
  key: string;
  label: string;
  colour: string;
  shape: Shape | null;
  count: number;
}

export interface GraphModel {
  /** Entries shown, in a stable order (by id). */
  nodes: LoreEntry[];
  /** Lines between shown entries, as positions in `nodes`, deduplicated. */
  edges: { a: number; b: number; kind: LoreLink['kind']; label: string }[];
  /** Neighbours of each node, as positions. */
  adj: number[][];
  /** Group key of each node. */
  group: string[];
  /** True for a node that has ended by the year in view (a local graph keeps them, greyed). */
  ended: boolean[];
  groups: Group[];
}

/**
 * The graph for a year: entries that exist then, and links that hold then. With `focus`, only the
 * entries within `depth` steps of it (the local graph): there the focus and its neighbours are kept
 * even if they have ended (a dead person, a fallen realm, a war that is over), marked in `ended`.
 */
export function buildModel(index: LoreIndex, by: ColourBy, opts: { focus?: string | null; depth?: number; allYears?: boolean } = {}): GraphModel {
  const year = index.year;
  const local = !!opts.focus && index.entries.has(opts.focus);
  const live = (e: LoreEntry) => opts.allYears || (local ? begun(e, year) : existsIn(e, year));
  const links = index.links.filter((l) => (opts.allYears || linkIn(l, year)) && l.from !== l.to);
  const out = new Map<string, string[]>(), inc = new Map<string, string[]>();
  for (const l of links) if (l.kind === 'relation') {
    (out.get(l.from) ?? out.set(l.from, []).get(l.from)!).push(l.to);
    (inc.get(l.to) ?? inc.set(l.to, []).get(l.to)!).push(l.from);
  }
  let keep: Set<string> | null = null;
  if (local && opts.focus) {
    const nb = new Map<string, string[]>();
    for (const l of links) {
      (nb.get(l.from) ?? nb.set(l.from, []).get(l.from)!).push(l.to);
      (nb.get(l.to) ?? nb.set(l.to, []).get(l.to)!).push(l.from);
    }
    keep = new Set([opts.focus]);
    let ring = [opts.focus];
    for (let d = 0; d < (opts.depth ?? 1); d++) {
      const next: string[] = [];
      for (const id of ring) for (const m of nb.get(id) ?? []) if (!keep.has(m) && index.entries.has(m) && live(index.entries.get(m)!)) { keep.add(m); next.push(m); }
      ring = next;
    }
  }
  const nodes = [...index.entries.values()].filter((e) => (!keep || keep.has(e.id)) && (live(e) || e.id === opts.focus)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const at = new Map(nodes.map((e, i) => [e.id, i]));
  const seen = new Set<string>();
  const edges: GraphModel['edges'] = [];
  const adj: number[][] = nodes.map(() => []);
  for (const l of links) {
    const a = at.get(l.from), b = at.get(l.to);
    if (a === undefined || b === undefined) continue;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ a, b, kind: l.kind, label: l.label });
    adj[a].push(b);
    adj[b].push(a);
  }
  const group = nodes.map((e) => groupOf(index, e, by, out, inc));
  const ended = nodes.map((e) => !opts.allYears && !existsIn(e, year));
  const counts = new Map<string, number>();
  for (const g of group) counts.set(g, (counts.get(g) ?? 0) + 1);
  const order = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const groups: Group[] = order.map(([key, count], i) => {
    const entry = index.entries.get(key);
    const none = key.startsWith('(no ');
    const label = by === 'kind' ? KIND_LABEL[key as EntryKind] ?? key : entry ? entry.title : none ? `No ${by}` : key;
    const colour = by === 'kind' ? KIND_COLOUR[key as EntryKind] ?? OTHER : none || i >= PALETTE.length ? OTHER : PALETTE[i];
    return { key, label, colour, shape: by === 'kind' ? KIND_SHAPE[key as EntryKind] ?? 'circle' : null, count };
  });
  return { nodes, edges, adj, group, ended, groups };
}

/** Entries whose title or alias contains the text, best first (starts-with before contains, shorter first). */
export function searchEntries(nodes: LoreEntry[], text: string, max = 8): LoreEntry[] {
  const q = text.trim().toLowerCase();
  if (!q) return [];
  const scored: { e: LoreEntry; s: number }[] = [];
  for (const e of nodes) {
    let s = -1;
    for (const n of [e.title, ...e.aliases]) {
      const l = n.toLowerCase();
      if (l === q) s = Math.max(s, 3);
      else if (l.startsWith(q) || l.includes(' ' + q)) s = Math.max(s, 2);
      else if (l.includes(q)) s = Math.max(s, 1);
    }
    if (s >= 0) scored.push({ e, s });
  }
  scored.sort((a, b) => b.s - a.s || a.e.title.length - b.e.title.length || (a.e.title < b.e.title ? -1 : 1));
  return scored.slice(0, max).map((x) => x.e);
}

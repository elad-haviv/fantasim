/**
 * Choosing what the model reads, and checking what it quotes.
 *
 * Retrieval picks entries from the index that the question names (by title or alias), then those
 * that share its words, then the neighbours of the best ones, until a token budget is used.
 * Each chosen entry is written out as the exact text the model sees; quotes are later checked
 * word for word against that same text.
 */
import type { LoreEntry, LoreIndex } from '../lore/types';

/** About four characters to a token, which is close enough for a budget. */
export const tokensOf = (s: string): number => Math.ceil(s.length / 4);

const STOP = new Set('the and for with that this from what when where which who whom whose were was are is be been have has had not but they their them there then than into onto over under about after before also only very more most such some your you how why its our out all any can did does done each few may might must new old one two own same she he her his him per so too use via'.split(' '));

/** Lower-case words of four or more letters, not common ones. */
export function words(s: string): string[] {
  return (s.toLowerCase().match(/[\p{L}']{4,}/gu) ?? []).filter((w) => !STOP.has(w));
}

/** The text of an entry as the model is given it, and as quotes are checked against. */
export function entryText(index: LoreIndex, e: LoreEntry, chronicleLines = 12): string {
  const parts: string[] = [];
  parts.push(`Title: ${e.title}`);
  if (e.aliases.length) parts.push(`Also called: ${e.aliases.join(', ')}`);
  parts.push(`Type: ${e.kind}`);
  if (e.from !== null || e.to !== null) parts.push(`Years: ${e.from ?? '?'} to ${e.to ?? 'now'}`);
  const fields = Object.entries(e.fields);
  if (fields.length) parts.push('Fields: ' + fields.map(([k, v]) => `${k}: ${v}`).join('; '));
  if (e.tags.length) parts.push(`Tags: ${e.tags.join(', ')}`);
  if (e.summary) parts.push(`Summary: ${e.summary}`);
  if (e.body.trim()) parts.push(`Article:\n${e.body.trim()}`);
  const chron = index.chronicle(e.id);
  if (chron.length) {
    const lines = chron.length > chronicleLines ? chron.slice(-chronicleLines) : chron;
    parts.push('Chronicle:\n' + lines.map((l) => `${l.year}: ${l.text}`).join('\n'));
  }
  return parts.join('\n');
}

export interface Retrieved {
  entries: LoreEntry[];
  /** Entry id to the text the model was given for it. */
  texts: Map<string, string>;
  /** All of it, wrapped for the prompt. */
  context: string;
  tokens: number;
}

/**
 * Entries relevant to `query`, with `must` (such as the entry being edited) always first, within
 * `budget` tokens of context.
 */
export function retrieve(index: LoreIndex, query: string, opts: { must?: string[]; budget?: number; max?: number } = {}): Retrieved {
  const budget = opts.budget ?? 12000, max = opts.max ?? 40;
  const q = query.toLowerCase();
  const qWords = new Set(words(query));
  const score = new Map<string, number>();
  for (const e of index.entries.values()) {
    let s = 0;
    for (const n of [e.title, ...e.aliases]) {
      const l = n.toLowerCase().replace(/^the /, '');
      if (l.length >= 3 && q.includes(l)) s = Math.max(s, 20 + l.length / 4);
    }
    if (qWords.size) {
      let hits = 0;
      const titleWords = new Set(words(e.title + ' ' + e.aliases.join(' ')));
      for (const w of titleWords) if (qWords.has(w)) hits += 3;
      const bag = new Set(words(e.summary + ' ' + e.body + ' ' + e.tags.join(' ') + ' ' + e.folder.join(' ')));
      for (const w of qWords) if (bag.has(w)) hits += 1;
      s += hits;
    }
    if (s > 0) score.set(e.id, s);
  }
  // Neighbours of the strongest matches, and of the entries that must be there, ride along.
  const ranked = [...score.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const seeds = new Set([...(opts.must ?? []), ...ranked.slice(0, 5).filter(([, s]) => s >= 3).map(([id]) => id)]);
  for (const l of index.links) {
    if (seeds.has(l.from) && !seeds.has(l.to)) score.set(l.to, Math.max(score.get(l.to) ?? 0, 1.5));
    if (seeds.has(l.to) && !seeds.has(l.from)) score.set(l.from, Math.max(score.get(l.from) ?? 0, 1.5));
  }
  const order = [...(opts.must ?? []).filter((id) => index.entries.has(id)), ...[...score.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([id]) => id)];
  const entries: LoreEntry[] = [];
  const texts = new Map<string, string>();
  let tokens = 0;
  for (const id of order) {
    if (texts.has(id) || entries.length >= max) continue;
    const e = index.entries.get(id)!;
    const t = entryText(index, e);
    const cost = tokensOf(t) + 12;
    if (tokens + cost > budget && entries.length > 0) continue;
    entries.push(e);
    texts.set(id, t);
    tokens += cost;
  }
  const context = entries.map((e) => `<entry id="${e.id}">\n${texts.get(e.id)}\n</entry>`).join('\n\n');
  return { entries, texts, context, tokens };
}

// ---- quotes ----

/** Same text for comparing: one space for any run of white space, straight quotes, plain dashes. */
export function normalise(s: string): string {
  return s
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True if `quote` appears in `source` word for word (after white space is evened out). Quotes under three words do not count. */
export function quoteFound(quote: string, source: string): boolean {
  const q = normalise(quote).replace(/^["']|["']$/g, '').replace(/\.{3}$/, '').trim();
  if (q.length < 8 || q.split(' ').length < 3) return false;
  return normalise(source).includes(q);
}

export interface Source {
  id: string;
  title: string;
  quote: string;
  /** The quote is in the entry, word for word. */
  verified: boolean;
}

/** Check cited quotes against the texts the model was given (or, failing that, the entry as it stands). */
export function checkSources(index: LoreIndex, texts: Map<string, string>, cited: { entry_id: string; quote: string }[]): Source[] {
  return cited.map((c) => {
    const e = index.entries.get(c.entry_id) ?? index.byTitle(c.entry_id);
    const text = e ? texts.get(e.id) ?? entryText(index, e) : '';
    return { id: e?.id ?? c.entry_id, title: e?.title ?? c.entry_id, quote: c.quote, verified: !!e && quoteFound(c.quote, text) };
  });
}

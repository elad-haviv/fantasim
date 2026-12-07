/**
 * The AI help's tasks: each builds a prompt from the index, asks for a structured reply, and
 * checks it. Every claim about the lore must carry a quote that is found word for word in the
 * entry it names; a claim whose quote is not found is shown as an opinion, never as lore.
 *
 * Tasks: ask the lore, review an entry, rewrite a passage, draft an entry, names, and fields and
 * relations from an article.
 */
import { composeName, describeLanguage, houseName, holyWord, peopleName, personName, placeName, wordFor, CONCEPT_IDS, type Language, type Named } from '@fantasim/sim';
import type { LoreEntry, LoreIndex } from '../lore/types';
import { callClaude, type CallOptions, type CallResult } from './client';
import { checkSources, entryText, normalise, quoteFound, retrieve, type Source } from './retrieve';

/** Key, model and (for tests and the harness) a fetch to use. */
export type Conn = Pick<CallOptions, 'key' | 'model' | 'fetch' | 'signal'>;

export interface Ran<T> {
  result: T;
  call: Pick<CallResult, 'usage' | 'cost' | 'model'> | null;
  /** Titles of the entries the model was given. */
  read: { id: string; title: string }[];
}

const RULES = `You help someone write the encyclopaedia of their own fantasy world. Plain, short sentences. British spelling.
The entries you are given are the only truth about the world. When you state something about the world, cite the entry it comes from by its id and copy a short quote (five to twenty-five words) from that entry exactly as it is written, letter for letter. Never change, shorten inside, or join quotes. If you cannot quote it, it is not lore: mark it as opinion or improvised.`;

const str = { type: 'string' } as const;
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const arr = (items: unknown) => ({ type: 'array', items });
const cites = arr(obj({ entry_id: str, quote: str }));
const read = (r: { entries: LoreEntry[] }) => r.entries.map((e) => ({ id: e.id, title: e.title }));

// ---- ask the lore ----

export type PartStatus = 'quoted' | 'unsupported' | 'opinion' | 'improvised';
export interface AnswerPart {
  text: string;
  /** quoted: lore with at least one quote found. unsupported: offered as lore but no quote was found, so shown as opinion. */
  status: PartStatus;
  sources: Source[];
}

export async function askLore(index: LoreIndex, question: string, c: Conn): Promise<Ran<AnswerPart[]>> {
  const r = retrieve(index, question, { budget: 14000 });
  const res = await callClaude<{ parts: { kind: 'lore' | 'opinion' | 'improvised'; text: string; sources: { entry_id: string; quote: string }[] }[] }>({
    ...c,
    system: `${RULES}
Task: ask. Answer the question from the entries. Split the answer into a few short parts. Each part has a kind:
- lore: something the entries say. Give one or more sources with exact quotes.
- opinion: your own reading, a guess or a link you draw between facts. Sources are optional.
- improvised: an idea the entries do not support, offered for the writer to use or ignore. No sources.
If the entries do not answer the question, say so in one opinion part.`,
    user: `<entries>\n${r.context}\n</entries>\n\nQuestion: ${question}`,
    schema: obj({ parts: arr(obj({ kind: { type: 'string', enum: ['lore', 'opinion', 'improvised'] }, text: str, sources: cites })) }),
    effort: 'medium',
  });
  const parts = (res.json?.parts ?? []).map((p): AnswerPart => {
    const sources = checkSources(index, r.texts, p.sources ?? []);
    const status: PartStatus = p.kind === 'lore' ? (sources.some((s) => s.verified) ? 'quoted' : 'unsupported') : p.kind;
    return { text: p.text, status, sources };
  });
  return { result: parts, call: res, read: read(r) };
}

// ---- review an entry ----

export interface ReviewNote {
  kind: 'contradiction' | 'gap' | 'style';
  text: string;
  /** The passage of the reviewed entry it is about, and whether it was found there. */
  passage: string;
  passageFound: boolean;
  sources: Source[];
  /** A contradiction with no quote found on either side is only an opinion. */
  backed: boolean;
}

export async function reviewEntry(index: LoreIndex, id: string, c: Conn): Promise<Ran<ReviewNote[]>> {
  const e = index.entries.get(id);
  if (!e) throw new Error('That entry is not in the encyclopaedia.');
  const r = retrieve(index, `${e.title} ${e.body} ${e.summary}`, { must: [id], budget: 14000 });
  const res = await callClaude<{ notes: { kind: ReviewNote['kind']; text: string; passage: string; sources: { entry_id: string; quote: string }[] }[] }>({
    ...c,
    system: `${RULES}
Task: review. You are a writing consultant. Read the entry under review (id ${id}) against the other entries and give notes. Never rewrite it.
Kinds of note:
- contradiction: it says something another entry contradicts. Quote both: the passage from the entry under review, and the other entry in sources.
- gap: something a reader would expect to find and does not (a date, a cause, who rules, how it ended). Point to entries that hint at it if you can.
- style: clarity, repetition, tone, length. Quote the passage.
At most eight notes, the most useful first. If it is fine, say so in one style note.`,
    user: `<entries>\n${r.context}\n</entries>\n\nReview the entry with id ${id} ("${e.title}").`,
    schema: obj({ notes: arr(obj({ kind: { type: 'string', enum: ['contradiction', 'gap', 'style'] }, text: str, passage: str, sources: cites })) }),
    effort: 'medium',
  });
  const own = r.texts.get(id) ?? entryText(index, e);
  const notes = (res.json?.notes ?? []).map((n): ReviewNote => {
    const sources = checkSources(index, r.texts, n.sources ?? []);
    const passageFound = !!n.passage && quoteFound(n.passage, own);
    const backed = n.kind === 'contradiction' ? passageFound && sources.some((s) => s.verified && s.id !== id) : true;
    return { kind: n.kind, text: n.text, passage: n.passage, passageFound, sources, backed };
  });
  return { result: notes, call: res, read: read(r) };
}

// ---- rewrite a passage ----

export type RewriteMode = 'tighten' | 'expand' | 'tone' | 'fix';
export const REWRITE_MODES: { id: RewriteMode; label: string; says: string }[] = [
  { id: 'tighten', label: 'Tighten', says: 'Make it shorter and clearer. Keep every fact.' },
  { id: 'expand', label: 'Expand', says: 'Make it fuller and more vivid, using only facts already in it or in the entries.' },
  { id: 'tone', label: 'Change tone', says: 'Rewrite it in the tone asked for. Keep every fact.' },
  { id: 'fix', label: 'Fix', says: 'Fix spelling, grammar and awkward sentences. Change as little as you can.' },
];

export interface Rewrite {
  text: string;
  /** Names in the new text that are in neither the old text nor the entries: possible new facts. */
  newNames: string[];
}

/** Capitalised words that do not start a sentence. */
function names(s: string): Set<string> {
  const out = new Set<string>();
  for (const m of s.matchAll(/(?<![.!?]\s|^|\n)\b(\p{Lu}[\p{L}'-]+)/gu)) out.add(m[1]);
  return out;
}

export async function rewritePassage(index: LoreIndex, passage: string, mode: RewriteMode, c: Conn, opts: { tone?: string; entryId?: string | null; newFacts?: boolean } = {}): Promise<Ran<Rewrite>> {
  const r = retrieve(index, passage, { must: opts.entryId ? [opts.entryId] : [], budget: 5000, max: 10 });
  const how = REWRITE_MODES.find((m) => m.id === mode)!.says + (mode === 'tone' ? ` Tone: ${opts.tone || 'more formal'}.` : '');
  const res = await callClaude({
    ...c,
    system: `You help someone write the encyclopaedia of their own fantasy world. British spelling.
Task: rewrite. ${how}
${opts.newFacts ? 'You may add new details where they help; keep them modest.' : 'Do not add any new fact, name, number or event that is not in the passage or the entries.'}
Keep [[wikilinks]] as they are. Reply with the rewritten passage only: no preface, no quotes around it, no notes.`,
    user: `<entries>\n${r.context}\n</entries>\n\n<passage>\n${passage}\n</passage>`,
    effort: 'low',
  });
  const text = res.text.trim();
  const known = new Set([...names(passage), ...names(r.context)]);
  const newNames = [...names(text)].filter((n) => !known.has(n) && !passage.includes(n) && !r.context.includes(n));
  return { result: { text, newNames }, call: res, read: read(r) };
}

// ---- draft an entry ----

export interface Draft {
  title: string;
  kind: string;
  summary: string;
  /** Markdown with [[wikilinks]]. Always shown and saved as a draft until accepted. */
  body: string;
  draft: true;
  sources: Source[];
  /** What the draft adds that no entry says, as the model listed it. */
  invented: string[];
  /** Wikilinks in the body that name no entry. */
  brokenLinks: string[];
}

export async function draftEntry(index: LoreIndex, input: { notes: string; fromId?: string | null }, c: Conn): Promise<Ran<Draft>> {
  const from = input.fromId ? index.entries.get(input.fromId) : null;
  const r = retrieve(index, `${input.notes} ${from?.title ?? ''}`, { must: from ? [from.id] : [], budget: 12000 });
  const res = await callClaude<{ title: string; kind: string; summary: string; body: string; sources: { entry_id: string; quote: string }[]; invented: string[] }>({
    ...c,
    system: `${RULES}
Task: draft. Write a draft encyclopaedia article${from ? ` about the entry with id ${from.id} ("${from.title}"), from what the entries and its chronicle say` : ' from the writer\'s notes'}.
Write it as an encyclopaedia would: a first paragraph that says what it is, then a few short sections with "## " headings. Link other entries by their exact titles in [[double brackets]].
List the quotes you relied on in sources. List in invented every detail you added that the notes and entries do not give.`,
    user: `<entries>\n${r.context}\n</entries>\n\n<notes>\n${input.notes || '(no notes)'}\n</notes>`,
    schema: obj({ title: str, kind: str, summary: str, body: str, sources: cites, invented: arr(str) }),
    effort: 'medium',
  });
  const j = res.json ?? { title: '', kind: 'note', summary: '', body: '', sources: [], invented: [] };
  const brokenLinks = [...j.body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)].map((m) => m[1]).filter((t) => !index.byTitle(t));
  return {
    result: { title: j.title || from?.title || 'Untitled', kind: j.kind || from?.kind || 'note', summary: j.summary, body: j.body, draft: true, sources: checkSources(index, r.texts, j.sources), invented: j.invented ?? [], brokenLinks: [...new Set(brokenLinks)] },
    call: res,
    read: read(r),
  };
}

// ---- names ----

export type NameKind = 'person-female' | 'person-male' | 'place' | 'ship' | 'book' | 'house' | 'people';
export const NAME_KINDS: { id: NameKind; label: string }[] = [
  { id: 'person-female', label: 'Women' }, { id: 'person-male', label: 'Men' }, { id: 'place', label: 'Places' },
  { id: 'ship', label: 'Ships' }, { id: 'book', label: 'Books' }, { id: 'house', label: 'Houses' }, { id: 'people', label: 'Peoples' },
];

export interface NameIdea {
  name: string;
  meaning: string;
  parts: { word: string; meaning: string }[];
  /** Why the model chose it (empty when made without the model). */
  why: string;
}

const ENDING: Record<NameKind, 'female' | 'male' | 'people' | 'realm' | null> = {
  'person-female': 'female', 'person-male': 'male', place: null, ship: null, book: null, house: null, people: 'people',
};
const wrapName = (kind: NameKind, n: Named): string => (kind === 'ship' ? `the ${n.name}` : kind === 'book' ? `the Book of ${n.name}` : kind === 'house' ? `House ${n.name}` : n.name);

/** Names straight from the language, with no model: keyed by `seed`, so "more" gives new ones. */
export function namesWithoutModel(lang: Language, kind: NameKind, count: number, seed: string): NameIdea[] {
  const out: NameIdea[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < count && i < count * 6; i++) {
    const k = `ai|${seed}|${kind}|${i}`;
    const n = kind === 'person-female' ? personName(lang, k, true) : kind === 'person-male' ? personName(lang, k, false)
      : kind === 'place' ? placeName(lang, k) : kind === 'house' ? houseName(lang, k) : kind === 'book' ? holyWord(lang, k)
      : kind === 'ship' ? houseName(lang, k) : kind === 'people' ? peopleName(lang, k) : placeName(lang, k);
    const name = wrapName(kind, n);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, meaning: n.meaning, parts: n.parts, why: '' });
  }
  return out;
}

/** Names that fit the brief: the model picks roots from the language, the language makes the sounds. */
export async function suggestNames(lang: Language, culture: string, kind: NameKind, count: number, brief: string, c: Conn): Promise<Ran<NameIdea[]>> {
  const d = describeLanguage(lang);
  const lexicon = CONCEPT_IDS.map((id) => `${id}=${wordFor(lang, id)}`).join(', ');
  const res = await callClaude<{ names: { roots: string[]; why: string }[] }>({
    ...c,
    system: `You help name things in a fantasy world. Names are built from the root words of the ${culture} language; you choose the roots, the language makes the sounds.
The language: ${d.sound}
Roots (meaning=word): ${lexicon}
Task: names. Suggest ${count} names for ${NAME_KINDS.find((k) => k.id === kind)!.label.toLowerCase()}. Each name is one or two roots, given by their meaning exactly as listed (the first describes the second). Choose roots whose meanings fit the brief and the thing named. Give a short reason for each.`,
    user: `Brief: ${brief || '(none: choose what fits)'}`,
    schema: obj({ names: arr(obj({ roots: arr(str), why: str })) }),
    effort: 'low',
  });
  const out: NameIdea[] = [];
  const seen = new Set<string>();
  for (const n of res.json?.names ?? []) {
    const named = composeName(lang, (n.roots ?? []).map((r) => r.toLowerCase().trim()), ENDING[kind]);
    if (!named) continue;
    const name = wrapName(kind, named);
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, meaning: named.meaning, parts: named.parts, why: n.why });
  }
  return { result: out, call: res, read: [] };
}

// ---- fields and relations from the text ----

export interface Proposal {
  /** A stable key for accept and reject. */
  key: string;
  what: 'kind' | 'from' | 'to' | 'field' | 'relation';
  name: string;
  value: string;
  /** For a relation: the entry it points to, if one has that title. */
  target: string | null;
  sentence: string;
  /** The sentence is in the article, word for word. */
  found: boolean;
}

export async function proposeFields(index: LoreIndex, id: string, c: Conn, text?: string): Promise<Ran<Proposal[]>> {
  const e = index.entries.get(id);
  const body = text ?? e?.body ?? '';
  if (!body.trim()) throw new Error('This entry has no article text to read yet.');
  const res = await callClaude<{
    kind: { value: string; sentence: string };
    dates: { which: 'from' | 'to'; year: number; sentence: string }[];
    fields: { name: string; value: string; sentence: string }[];
    relations: { label: string; target: string; sentence: string }[];
  }>({
    ...c,
    system: `You read an article from a fantasy world's encyclopaedia and propose structured data for it. British spelling.
Task: fields. Propose: its type (one of settlement, state, culture, faith, person, family, war, landmark, discovery, note); the years it began and ended if the text gives them; fields (short name, short value), such as founded, ruler, population, capital, born, died, title; and relations to other things named in it (label such as ruler, capital, ally, enemy, faith, culture, member, parent, child, spouse, founder, at; target is the other thing's name as written).
Every proposal must give the sentence it comes from, copied exactly from the article. Propose nothing the article does not say. Leave out what you are unsure of.`,
    user: `<article title="${e?.title ?? 'Untitled'}">\n${body}\n</article>`,
    schema: obj({
      kind: obj({ value: str, sentence: str }),
      dates: arr(obj({ which: { type: 'string', enum: ['from', 'to'] }, year: { type: 'integer' }, sentence: str })),
      fields: arr(obj({ name: str, value: str, sentence: str })),
      relations: arr(obj({ label: str, target: str, sentence: str })),
    }),
    effort: 'low',
  });
  const j = res.json;
  const out: Proposal[] = [];
  const found = (s: string) => !!s && quoteFound(s, body);
  if (j?.kind?.value) out.push({ key: 'kind', what: 'kind', name: 'type', value: j.kind.value, target: null, sentence: j.kind.sentence, found: found(j.kind.sentence) });
  for (const d of j?.dates ?? []) out.push({ key: `date:${d.which}`, what: d.which, name: d.which === 'from' ? 'began' : 'ended', value: String(d.year), target: null, sentence: d.sentence, found: found(d.sentence) && body.includes(String(Math.abs(d.year))) });
  (j?.fields ?? []).forEach((f, i) => out.push({ key: `field:${i}:${f.name}`, what: 'field', name: f.name, value: f.value, target: null, sentence: f.sentence, found: found(f.sentence) }));
  (j?.relations ?? []).forEach((rel, i) => {
    const t = index.byTitle(rel.target) ?? index.byTitle(rel.target.replace(/^the /i, ''));
    out.push({ key: `rel:${i}:${rel.label}`, what: 'relation', name: rel.label, value: rel.target, target: t && t.id !== id ? t.id : null, sentence: rel.sentence, found: found(rel.sentence) && normalise(rel.sentence).toLowerCase().includes(normalise(rel.target).toLowerCase().replace(/^the /, '')) });
  });
  return { result: out, call: res, read: e ? [{ id: e.id, title: e.title }] : [] };
}

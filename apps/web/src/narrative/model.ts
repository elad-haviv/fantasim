/**
 * The Narrative workspace's reading of a history: which events to list and under which
 * headings, an entity's own timeline, the cast, and what changed between two years. All pure:
 * no DOM, no React. Everything is derived from a `History` with the engine's readers.
 */
import {
  DISCOVERY_KINDS, TRAITS, TRAIT_WORDS, entityOf, eventText, kinOf, nameOf, roleAt, titleAt, traitWords, valueAt,
  type EntityKind, type EventKind, type Grudge, type History, type Person, type Role, type RoleSpan, type SimEvent, type YearView,
} from '@fantasim/sim';

// ---- kinds of event, as the reader sees them ----

export const CATEGORIES = [
  { id: 'places', label: 'Places', one: 'Place', color: '#4a7a36' },
  { id: 'realms', label: 'Realms', one: 'Realm', color: '#7a3b22' },
  { id: 'rulers', label: 'Rulers', one: 'Ruler', color: '#8c6a12' },
  { id: 'lives', label: 'Lives', one: 'Life', color: '#c4688a' },
  { id: 'wars', label: 'Wars', one: 'War', color: '#b0312a' },
  { id: 'peoples', label: 'Peoples', one: 'People', color: '#22718a' },
  { id: 'faiths', label: 'Faiths', one: 'Faith', color: '#6b4fa0' },
  { id: 'knowledge', label: 'Discoveries', one: 'Discovery', color: '#2b3a67' },
  { id: 'trade', label: 'Roads', one: 'Road', color: '#56606e' },
  { id: 'disasters', label: 'Disasters', one: 'Disaster', color: '#c05316' },
  { id: 'wonders', label: 'Wonders', one: 'Wonder', color: '#a8387a' },
  { id: 'notes', label: 'Your notes', one: 'Note', color: '#1f5fa8' },
] as const;
export type CategoryId = (typeof CATEGORIES)[number]['id'];
export const CATEGORY: Record<CategoryId, (typeof CATEGORIES)[number]> = Object.fromEntries(CATEGORIES.map((c) => [c.id, c])) as never;

const KIND_CATEGORY: Record<EventKind, CategoryId> = {
  'people-arrived': 'peoples',
  'settlement-founded': 'places', 'settlement-resettled': 'places', 'settlement-grew': 'places', 'settlement-abandoned': 'places',
  'settlement-joined': 'places',
  'settlement-captured': 'wars', 'settlement-sacked': 'wars',
  'state-founded': 'realms', 'state-renamed': 'realms', 'state-union': 'realms', 'state-conquered': 'wars', 'state-collapsed': 'realms',
  'state-breakaway': 'realms', 'state-ended': 'realms', 'capital-moved': 'realms',
  'ruler-succeeded': 'rulers', 'ruler-coup': 'rulers', 'succession-disputed': 'rulers', regency: 'rulers', 'dynasty-ended': 'rulers',
  'heir-departed': 'rulers', restoration: 'rulers', 'law-written': 'realms',
  'person-died': 'lives', wedding: 'lives', 'leader-challenged': 'lives',
  discovery: 'knowledge', 'discovery-spread': 'knowledge', 'discovery-lost': 'knowledge',
  'war-declared': 'wars', battle: 'wars', 'war-ended': 'wars',
  'culture-split': 'peoples', 'culture-ended': 'peoples',
  'faith-founded': 'faiths', 'faith-adopted': 'faiths', 'faith-schism': 'faiths', 'faith-ended': 'faiths',
  'route-opened': 'trade',
  plague: 'disasters', famine: 'disasters', eruption: 'disasters',
  'wonder-built': 'wonders',
  authored: 'notes',
};
export function categoryOf(kind: EventKind): CategoryId {
  return KIND_CATEGORY[kind] ?? 'notes';
}

// ---- which events, under which headings ----

export const ZOOMS = ['years', 'decades', 'centuries'] as const;
export type Zoom = (typeof ZOOMS)[number];
/** The least importance an event needs to be listed at each zoom: everything, the notable, what belongs in a summary. */
export const ZOOM_FLOOR: Record<Zoom, number> = { years: 0, decades: 20, centuries: 45 };

export interface Filter {
  /** Categories to list; null or empty lists them all. */
  cats?: ReadonlySet<CategoryId> | null;
  /** Words the sentence must hold, in any order, whatever the case. */
  query?: string;
  /** Only events this entity takes part in. */
  focus?: string | null;
  /** Hide everything after this year ("no future spoilers"). */
  upTo?: number | null;
  zoom?: Zoom;
}

const TOKEN = /\[\[([^\]]+)\]\]/g;

/** Every id an event touches: its `ids`, and any name written in its sentence. */
export function idsOf(ev: SimEvent): string[] {
  if (!ev.text.includes('[[')) return ev.ids;
  const out = ev.ids.slice();
  for (const m of ev.text.matchAll(TOKEN)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/**
 * Sentences and the events of each entity, worked out once and added to as the history grows.
 * Make one per history and call `sync` before reading.
 */
export class EventIndex {
  private texts: (string | undefined)[] = [];
  private byEntity = new Map<string, number[]>();
  private done = 0;
  constructor(readonly h: History) {}
  /** Take in the events added since the last call. */
  sync(): this {
    const ev = this.h.events;
    if (this.done > ev.length) {
      this.done = 0;
      this.texts = [];
      this.byEntity.clear();
    }
    const index = this.h.index, people = this.h.people;
    for (let i = this.done; i < ev.length; i++) {
      // An event that names a person belongs to the thread of their house too. Each id once.
      const all: string[] = [];
      for (const id of idsOf(ev[i])) if (!all.includes(id)) all.push(id);
      for (let k = 0, n = all.length; k < n; k++) {
        const ref = index[all[k]];
        if (!ref || ref.kind !== 'person') continue;
        const fam = people[ref.idx].family;
        if (!all.includes(fam)) all.push(fam);
      }
      for (const id of all) {
        const l = this.byEntity.get(id);
        if (l) l.push(i);
        else this.byEntity.set(id, [i]);
      }
    }
    this.done = ev.length;
    return this;
  }
  /** Forget the sentences, after a rename. */
  renamed(): void {
    this.texts = [];
  }
  /** An event's sentence in lower case, for searching. */
  text(i: number): string {
    return (this.texts[i] ??= eventText(this.h, this.h.events[i]).toLowerCase());
  }
  /** Positions in `history.events` of the events an entity takes part in, in order. A house takes part in whatever names one of its people. */
  of(id: string): number[] {
    return this.byEntity.get(id) ?? [];
  }
}

/** Positions in `history.events` of the events a filter lets through, in order of year. */
export function filterEvents(index: EventIndex, f: Filter): number[] {
  const ev = index.h.events;
  const floor = ZOOM_FLOOR[f.zoom ?? 'years'];
  const cats = f.cats && f.cats.size ? f.cats : null;
  const words = (f.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const upTo = f.upTo ?? Infinity;
  const pool = f.focus ? index.of(f.focus) : null;
  const out: number[] = [];
  const n = pool ? pool.length : ev.length;
  for (let k = 0; k < n; k++) {
    const i = pool ? pool[k] : k;
    const e = ev[i];
    if (e.year > upTo) break;
    if (e.importance < floor && !e.first) continue;
    if (cats && !cats.has(categoryOf(e.kind))) continue;
    if (words.length) {
      const t = index.text(i);
      let ok = true;
      for (const w of words) if (!t.includes(w)) { ok = false; break; }
      if (!ok) continue;
    }
    out.push(i);
  }
  return out;
}

export type Row =
  | { t: 'head'; level: 'century' | 'decade' | 'year'; year: number; label: string; count: number }
  | { t: 'event'; year: number; i: number };

const floorTo = (y: number, step: number) => Math.floor(y / step) * step;

/**
 * The chronicle as a flat list of rows: headings and events, in order of year. Zoomed to years
 * each year with events gets a heading, under a heading for its century; zoomed to decades or
 * centuries the headings are those, and each event carries its own year.
 */
export function buildRows(events: readonly SimEvent[], picked: readonly number[], zoom: Zoom): Row[] {
  const rows: Row[] = [];
  let century: Extract<Row, { t: 'head' }> | null = null, group: Extract<Row, { t: 'head' }> | null = null;
  for (const i of picked) {
    const y = events[i].year;
    const c = floorTo(y, 100);
    if (!century || century.year !== c) {
      century = { t: 'head', level: 'century', year: c, label: `Years ${c} to ${c + 99}`, count: 0 };
      rows.push(century);
      group = null;
    }
    century.count++;
    if (zoom === 'years') {
      if (!group || group.year !== y) rows.push((group = { t: 'head', level: 'year', year: y, label: `Year ${y}`, count: 0 }));
      group.count++;
    } else if (zoom === 'decades') {
      const d = floorTo(y, 10);
      if (!group || group.year !== d) rows.push((group = { t: 'head', level: 'decade', year: d, label: `${d} to ${d + 9}`, count: 0 }));
      group.count++;
    }
    rows.push({ t: 'event', year: y, i });
  }
  return rows;
}

/** The row to put at the reading line for a year: the first row of the latest year that is not after it. */
export function rowForYear(rows: readonly Row[], year: number): number {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].year <= year) lo = mid + 1;
    else hi = mid;
  }
  let i = Math.max(0, lo - 1);
  while (i > 0 && rows[i - 1].year === rows[i].year) i--;
  // A century heading directly above belongs with it.
  if (i > 0 && rows[i - 1].t === 'head' && rows[i].t === 'head') i--;
  return i;
}

/** How many of the picked events fall in each of `n` equal spans of years from `from` to `to`. */
export function densityBins(events: readonly SimEvent[], picked: readonly number[], from: number, to: number, n: number): number[] {
  const bins = new Array<number>(Math.max(1, n)).fill(0);
  const span = Math.max(1, to - from + 1);
  for (const i of picked) {
    const y = events[i].year;
    if (y < from || y > to) continue;
    bins[Math.min(bins.length - 1, Math.floor(((y - from) / span) * bins.length))]++;
  }
  return bins;
}

// ---- entities ----

export const KIND_LABEL: Record<EntityKind, string> = {
  settlement: 'Settlement', state: 'State', culture: 'People', faith: 'Faith', person: 'Person', family: 'House', war: 'War', landmark: 'Landmark',
  discovery: 'Discovery',
};

export function kindOf(h: History, id: string): EntityKind | null {
  return h.index[id]?.kind ?? null;
}

/** The first and last year an entity was in the world; `to` is null while it lasts. */
export function lifespan(h: History, id: string): { from: number; to: number | null } | null {
  const e = entityOf(h, id);
  const k = kindOf(h, id);
  if (!e || !k) return null;
  if (k === 'person') {
    const p = e as Person;
    return { from: p.born, to: p.died ?? p.faded };
  }
  if (k === 'discovery') {
    const d = h.discoveries[h.index[id].idx];
    return { from: d.finds.length ? d.finds[0].year : h.year + 1, to: null };
  }
  if (k === 'war') return { from: (e as { start: number }).start, to: (e as { end: number | null }).end };
  if (k === 'landmark') return { from: (e as { from: number }).from, to: null };
  return { from: (e as { founded: number }).founded, to: (e as { ended: number | null }).ended };
}

/**
 * A sentence with `[[id]]` names, in pieces: plain text, and names that carry their id, each as
 * it was called in that year. Only the first letter of a sentence is raised, so "the Kingdom of
 * Aren" keeps its small "the" in the middle of one.
 */
export function partsOf(h: History, text: string, year: number): { text: string; id?: string }[] {
  const out: { text: string; id?: string }[] = [];
  let last = 0, opens = true;
  const push = (t: string, id?: string) => {
    if (!t) return;
    if (!id) t = t.replace(/([.!?]\s+)([a-z])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
    if (opens) t = t.charAt(0).toUpperCase() + t.slice(1);
    opens = /[.!?]\s*$/.test(t);
    out.push(id ? { text: t, id } : { text: t });
  };
  for (const m of text.matchAll(TOKEN)) {
    push(text.slice(last, m.index));
    if (h.index[m[1]]) push(nameOf(h, m[1], year), m[1]);
    else push(m[0]);
    last = m.index + m[0].length;
  }
  push(text.slice(last));
  return out;
}
/** An event's sentence in pieces. */
export const eventPartsOf = (h: History, ev: SimEvent) => partsOf(h, ev.text, ev.year);

export interface Milestone {
  year: number;
  /** A short line; names are written as `[[id]]` (read it with `partsOf`). */
  text: string;
  tone: 'begin' | 'end' | 'change' | 'war' | 'ruler' | 'kin';
}

const L = (id: string) => `[[${id}]]`;
const END_WORDS: Record<string, string> = {
  abandoned: 'abandoned', razed: 'razed in war', eruption: 'buried by an eruption', plague: 'emptied by plague', famine: 'emptied by famine',
  conquered: 'conquered', collapsed: 'fell apart', union: 'joined by union', died: 'died', deposed: 'was deposed', fell: 'fell with the realm',
};
/** How a reign ended, as words to follow "Reign over ... ended:". Every way the simulator knows has an entry. */
export const REIGN_END: Record<NonNullable<RoleSpan['end']>, string> = { died: 'died', deposed: 'was deposed', fell: 'fell with the realm', killed: 'was killed' };

const DEATH_WORDS: Record<string, string> = {
  age: 'of old age', sickness: 'of a sickness', battle: 'in battle', plague: 'of the plague', killed: 'killed', executed: 'put to death', childbirth: 'in childbirth',
};
const ROLE_BEGIN: Record<Role, (of: string) => string> = {
  ruler: (of) => `Took the throne${of ? ` of ${of}` : ''}`,
  regent: (of) => `Became regent${of ? ` of ${of}` : ''}`,
  heir: (of) => `Named heir${of ? ` to ${of}` : ''}`,
  consort: (of) => `Became consort${of ? ` in ${of}` : ''}`,
  leader: (of) => `Came to lead${of ? ` ${of}` : ' the camp'}`,
  general: (of) => `Given command of the host${of ? ` of ${of}` : ''}`,
  priest: (of) => `Began to preach${of ? ` ${of}` : ''}`,
  founder: (of) => `Founded${of ? ` ${of}` : ' a new home'}`,
  rebel: (of) => `Rose in revolt${of ? ` and raised ${of}` : ''}`,
  inventor: (of) => `Worked out${of ? ` ${of}` : ' something new'}`,
  explorer: (of) => `Went exploring${of ? ` and found the way to ${of}` : ''}`,
  claimant: (of) => `Lived on as a claimant${of ? ` to ${of}` : ''}`,
};

/**
 * A rebel's line. The simulator keeps the new state the rebel raised in the role's `of`; the state risen
 * against is that state's parent.
 */
export function rebelLine(h: History, r: RoleSpan): string {
  const ref = r.of ? h.index[r.of] : undefined;
  if (!r.of || !ref) return 'Rose in revolt';
  const parent = ref.kind === 'state' ? h.states[ref.idx].parent : null;
  return parent && h.index[parent] ? `Rose in revolt against ${L(parent)} and raised ${L(r.of)}` : `Rose in revolt and raised ${L(r.of)}`;
}

function renames(names: { year: number; name: string }[], first: number): Milestone[] {
  const out: Milestone[] = [];
  for (let i = 1; i < names.length; i++) {
    if (names[i].year <= first || names[i].name.includes('[[')) continue;
    out.push({ year: names[i].year, text: `Renamed ${names[i].name}`, tone: 'change' });
  }
  return out;
}

/**
 * An entity's own timeline from its record: when it began, its names, who held it, its rulers
 * and wars, and how it ended. In order of year.
 */
export function entityTimeline(h: History, id: string): Milestone[] {
  const ref = h.index[id];
  if (!ref) return [];
  const out: Milestone[] = [];
  switch (ref.kind) {
    case 'settlement': {
      const s = h.settlements[ref.idx];
      out.push({
        year: s.founded, tone: 'begin',
        text: s.refounds ? `Built over ${L(s.refounds)}${s.parent ? ` by settlers from ${L(s.parent)}` : ''}` : s.parent ? `Founded by settlers from ${L(s.parent)}` : 'Founded',
      });
      out.push(...renames(s.names, s.founded));
      for (let i = 0; i < s.stateT.length; i += 2) {
        const v = s.stateT[i + 1], y = s.stateT[i];
        const before = i >= 2 ? s.stateT[i - 1] : -1;
        if (v === before) continue;
        if (v >= 0) out.push({ year: y, text: `${before >= 0 ? 'Passed to' : 'Came under'} ${L(h.states[v].id)}`, tone: 'change' });
        else if (before >= 0) out.push({ year: y, text: 'Left without a realm', tone: 'change' });
      }
      if (s.ended !== null) out.push({ year: s.ended, text: `Ended: ${END_WORDS[s.endCause ?? 'abandoned']}`, tone: 'end' });
      break;
    }
    case 'state': {
      const st = h.states[ref.idx];
      out.push({ year: st.founded, text: st.parent ? `Founded, out of ${L(st.parent)}` : 'Founded', tone: 'begin' });
      out.push(...renames(st.names, st.founded));
      for (let i = 2; i < st.capitalT.length; i += 2) {
        const v = st.capitalT[i + 1];
        if (v >= 0 && v !== st.capitalT[i - 1]) out.push({ year: st.capitalT[i], text: `Capital moved to ${L(h.settlements[v].id)}`, tone: 'change' });
      }
      for (let i = 0; i < st.rulerT.length; i += 2) {
        const v = st.rulerT[i + 1];
        if (v >= 0) out.push({ year: st.rulerT[i], text: `${titleAt(h, h.people[v], st.rulerT[i])} ${L(h.people[v].id)} took the throne`, tone: 'ruler' });
      }
      for (const w of h.wars) {
        if (w.attacker !== id && w.defender !== id) continue;
        const other = w.attacker === id ? w.defender : w.attacker;
        out.push({ year: w.start, text: `${L(w.id)} began ${w.attacker === id ? 'against' : 'when attacked by'} ${L(other)}`, tone: 'war' });
        if (w.end !== null) {
          const won = (w.result === 'attacker' || w.result === 'conquest') === (w.attacker === id);
          out.push({ year: w.end, text: `${L(w.id)} ended${w.result === 'stalemate' || !w.result ? ' with no victor' : won ? ' in victory' : ' in defeat'}`, tone: 'war' });
        }
      }
      if (st.ended !== null) {
        const text = st.endCause === 'conquered' ? `Conquered${st.heir ? ` by ${L(st.heir)}` : ''}`
          : st.endCause === 'union' ? `Joined${st.heir ? ` to ${L(st.heir)}` : ''} by union`
          : st.endCause === 'collapsed' ? 'Fell apart' : 'Left with no hearth, it ended';
        out.push({ year: st.ended, text, tone: 'end' });
      }
      break;
    }
    case 'culture':
    case 'faith': {
      const g = ref.kind === 'culture' ? h.cultures[ref.idx] : h.faiths[ref.idx];
      const verb = ref.kind === 'culture' ? 'Grew apart from' : 'Broke with';
      out.push({ year: g.founded, text: g.parent ? `${verb} ${L(g.parent)}` : ref.kind === 'culture' ? 'First known' : 'First taught', tone: 'begin' });
      out.push(...renames(g.names, g.founded));
      const kids = (ref.kind === 'culture' ? h.cultures : h.faiths).filter((k) => k.parent === id);
      for (const k of kids) out.push({ year: k.founded, text: `${L(k.id)} ${ref.kind === 'culture' ? 'grew apart from it' : 'broke away'}`, tone: 'change' });
      if (g.ended !== null) out.push({ year: g.ended, text: 'Ended: no one was left who kept it', tone: 'end' });
      break;
    }
    case 'person': {
      const p = h.people[ref.idx];
      const kin = [p.father, p.mother].filter(Boolean).map((k) => L(k!)).join(' and ');
      out.push({ year: p.born, text: `Born${p.bornAt ? ` at ${L(p.bornAt)}` : ''}${kin ? `, child of ${kin}` : ''}`, tone: 'begin' });
      for (let i = 2; i < p.homeT.length; i += 2) {
        const v = p.homeT[i + 1];
        if (v >= 0 && v !== p.homeT[i - 1]) out.push({ year: p.homeT[i], text: `Moved to ${L(h.settlements[v].id)}`, tone: 'change' });
      }
      p.spouses.forEach((s, k) => {
        if ((p.weds[k] ?? p.born) > p.born) out.push({ year: p.weds[k], text: `Married ${L(s)}`, tone: 'kin' });
      });
      for (const c of p.children) {
        const ch = h.people[h.index[c].idx];
        out.push({ year: ch.born, text: `${ch.female ? 'A daughter' : 'A son'}, ${L(c)}, was born`, tone: 'kin' });
      }
      // A revolt is told before the throne it won in the same year.
      const roles = p.roles.map((r, k) => ({ r, k })).sort((a, b) => a.r.from - b.r.from || +(b.r.role === 'rebel') - +(a.r.role === 'rebel') || a.k - b.k).map((x) => x.r);
      for (const r of roles) {
        const of = r.of && h.index[r.of] ? L(r.of) : '';
        out.push({ year: r.from, text: r.role === 'rebel' ? rebelLine(h, r) : ROLE_BEGIN[r.role](of), tone: r.role === 'ruler' ? 'ruler' : 'change' });
        if (r.to !== null && r.role === 'ruler' && r.end && r.end !== 'died') out.push({ year: r.to, text: `Reign over ${of} ended: ${REIGN_END[r.end] ?? 'came to an end'}`, tone: 'change' });
      }
      if (p.epithet && p.epithetYear !== null) out.push({ year: p.epithetYear, text: `Earned the name "${p.epithet}"`, tone: 'change' });
      if (p.died !== null) out.push({ year: p.died, text: `Died, aged ${p.died - p.born}: ${DEATH_WORDS[p.cause ?? 'age']}`, tone: 'end' });
      else if (p.faded !== null) out.push({ year: p.faded, text: 'The chronicle loses sight of them here', tone: 'end' });
      break;
    }
    case 'family': {
      const f = h.families[ref.idx];
      out.push({
        year: f.founded, tone: 'begin',
        text: `Begins with ${L(f.founder)}${f.origin ? ` at ${L(f.origin)}` : ''}${f.parent ? `, a branch of ${L(f.parent)}` : ''}`,
      });
      for (const kid of h.families) if (kid.parent === id) out.push({ year: kid.founded, text: `${L(kid.id)} branched off under ${L(kid.founder)}`, tone: 'change' });
      for (const m of f.members) {
        const p = h.people[h.index[m].idx];
        for (const r of p.roles) if (r.role === 'ruler' && r.of && h.index[r.of]) out.push({ year: r.from, text: `${L(m)} took the throne of ${L(r.of)}`, tone: 'ruler' });
      }
      for (const g of f.grudges) {
        out.push({ year: g.since, text: `A grudge against ${L(g.against)}: ${g.cause}`, tone: 'war' });
        if (g.settled !== null) out.push({ year: g.settled, text: `The grudge against ${L(g.against)} was laid to rest`, tone: 'change' });
      }
      if (f.ended !== null) out.push({ year: f.ended, text: 'The line passes out of the record', tone: 'end' });
      break;
    }
    case 'discovery': {
      const d = h.discoveries[ref.idx];
      d.finds.forEach((f, k) => out.push({ year: f.year, text: `${k === 0 ? 'First worked out' : 'Worked out afresh'} by ${L(f.by)} at ${L(f.at)}`, tone: k === 0 ? 'begin' : 'change' }));
      for (const y of d.lost) out.push({ year: y, text: 'Lost: the last town that knew it forgot it', tone: 'end' });
      break;
    }
    case 'war': {
      const w = h.wars[ref.idx];
      out.push({ year: w.start, text: `${L(w.attacker)} went to war with ${L(w.defender)}`, tone: 'begin' });
      if (w.end !== null) {
        const text = w.result === 'conquest' ? `${L(w.attacker)} conquered ${L(w.defender)}`
          : w.result === 'attacker' ? `${L(w.attacker)} won` : w.result === 'defender' ? `${L(w.defender)} held` : 'Ended with no victor';
        out.push({ year: w.end, text, tone: 'end' });
      }
      break;
    }
    case 'landmark': {
      const lm = h.landmarks[ref.idx];
      out.push({ year: lm.from, text: lm.natural ? 'Part of the land from the start' : lm.about ? `Dates from this year: see ${L(lm.about)}` : 'Dates from this year', tone: 'begin' });
      out.push(...renames(lm.names, lm.from));
      break;
    }
  }
  // Stable sort by year keeps a founding ahead of what followed in the same year.
  return out.map((m, k) => ({ m, k })).sort((a, b) => a.m.year - b.m.year || a.k - b.k).map((x) => x.m);
}

export interface RulerEntry {
  id: string;
  name: string;
  title: string;
  from: number;
  to: number | null;
  end: string | null;
  /** Id of the ruler's house. */
  house: string;
}

/** A state's reigns in order of accession. Someone who came back to the throne is listed once for each reign. */
export function rulersOf(h: History, stateId: string): RulerEntry[] {
  const ref = h.index[stateId];
  if (!ref || ref.kind !== 'state') return [];
  const st = h.states[ref.idx];
  const out: RulerEntry[] = [];
  for (let i = 0; i < st.rulerT.length; i += 2) {
    const v = st.rulerT[i + 1], from = st.rulerT[i];
    if (v < 0) continue;
    const p = h.people[v];
    const role = p.roles.find((r) => r.role === 'ruler' && r.of === stateId && r.from === from);
    const to = i + 2 < st.rulerT.length ? st.rulerT[i + 2] : st.ended;
    out.push({ id: p.id, name: nameOf(h, p.id), title: titleAt(h, p, from), from, to: role ? role.to ?? to : to, end: role?.end ?? null, house: p.family });
  }
  return out;
}

export interface Fact {
  label: string;
  /** Plain text, or a name to link. */
  value: string;
  id?: string;
  /** A few plain words after the value. */
  note?: string;
}

const num = (n: number) => Math.round(n).toLocaleString('en-US');

/** What an entity was in the view's year: the lines of its fact sheet. `alive` is false before it began or after it ended. */
export function entityFacts(h: History, id: string, view: YearView, upTo: number | null = null): { alive: boolean; status: string; facts: Fact[] } {
  const cut = upTo ?? Infinity;
  const ref = h.index[id];
  const y = view.year;
  if (!ref) return { alive: false, status: 'Unknown', facts: [] };
  const link = (label: string, to: string | null | undefined): Fact[] => (to && h.index[to] ? [{ label, value: nameOf(h, to, y), id: to }] : []);
  const span = lifespan(h, id)!;
  const before = span.from > y, after = span.to !== null && span.to <= y;
  const facts: Fact[] = [];
  let status = '';
  switch (ref.kind) {
    case 'settlement': {
      const s = h.settlements[ref.idx];
      const v = view.settlements.find((x) => x.id === id);
      status = before ? `Not yet founded in year ${y}. Founded in ${s.founded}.` : after ? `Gone by year ${y}: ${END_WORDS[s.endCause ?? 'abandoned']} in ${s.ended}.` : '';
      if (v) {
        facts.push({ label: 'Rank', value: v.capital ? `${v.rank}, a capital` : v.rank }, { label: 'People', value: num(v.pop) });
        facts.push(...link('Realm', v.state), ...link('People of', v.culture), ...link('Faith', v.faith));
      }
      facts.push({ label: 'Founded', value: `Year ${s.founded}` }, ...link('Settled from', s.parent), ...link('Built over', s.refounds));
      break;
    }
    case 'state': {
      const st = h.states[ref.idx];
      const v = view.states.find((x) => x.id === id);
      status = before ? `Not yet founded in year ${y}. Founded in ${st.founded}.` : after ? `Gone by year ${y}: ${END_WORDS[st.endCause ?? 'abandoned']} in ${st.ended}.` : '';
      if (v) {
        facts.push({ label: 'Rank', value: v.tier });
        if (v.ruler) facts.push({ label: 'Ruler', value: `${v.ruler.title} ${v.ruler.name}`, id: v.ruler.id, note: `since ${v.ruler.from}` });
        facts.push(...link('Capital', v.capital), { label: 'Settlements', value: num(v.settlements) }, { label: 'People', value: num(v.pop) });
        facts.push(...link('People of', v.culture), ...link('Faith', v.faith));
        for (const w of v.atWar) facts.push(...link('At war with', w));
      }
      facts.push({ label: 'Founded', value: `Year ${st.founded}` }, ...link('Rose out of', st.parent));
      if (after) facts.push(...link('Passed to', st.heir));
      break;
    }
    case 'culture':
    case 'faith': {
      const g = ref.kind === 'culture' ? h.cultures[ref.idx] : h.faiths[ref.idx];
      const v = (ref.kind === 'culture' ? view.cultures : view.faiths).find((x) => x.id === id);
      status = before ? `Not yet known in year ${y}. Began in ${g.founded}.` : !v ? `No settlement kept it in year ${y}.` : '';
      if (v) facts.push({ label: 'Settlements', value: num(v.settlements) }, { label: 'People', value: num(v.pop) });
      facts.push({ label: 'Began', value: `Year ${g.founded}` }, ...link(ref.kind === 'culture' ? 'Grew out of' : 'Broke from', g.parent));
      if (ref.kind === 'faith') facts.push(...link('Holy site', h.faiths[ref.idx].holySite));
      break;
    }
    case 'person': {
      const p = h.people[ref.idx];
      const who = p.female ? 'She' : 'He';
      status = before ? `Not yet born in year ${y}. Born in ${p.born}.`
        : p.died !== null && p.died <= y ? `${who} died in ${p.died}, aged ${p.died - p.born}: ${DEATH_WORDS[p.cause ?? 'age']}.`
        : after ? `The chronicle loses sight of ${p.female ? 'her' : 'him'} after ${p.faded}.` : '';
      const at = Math.max(p.born, Math.min(y, (span.to ?? Infinity) - 1));
      const role = roleAt(p, at);
      if (!before && !after) facts.push({ label: 'Age', value: String(y - p.born) });
      if (!before) {
        const title = titleAt(h, p, at, role);
        if (role && role.of && h.index[role.of]) facts.push({ label: after ? 'Was last' : 'Is', value: title, note: `of ${nameOf(h, role.of, at)}, since ${role.from}` });
        else facts.push({ label: after ? 'Was last' : 'Is', value: title });
        const home = valueAt(p.homeT, at);
        if (home >= 0) facts.push(...link(after ? 'Last home' : 'Home', h.settlements[home].id));
      }
      facts.push(...link('House', p.family));
      facts.push({ label: 'Born', value: `Year ${p.born}` }, ...link('Born at', p.bornAt), ...link('People', p.culture), ...link('Faith', p.faith));
      const words = traitWords(p.traits, 3);
      if (words.length) facts.push({ label: 'Known as', value: words.join(', ') });
      break;
    }
    case 'family': {
      const f = h.families[ref.idx];
      status = before ? `Not yet begun in year ${y}. It begins in ${f.founded}.` : after ? `The line passes out of the record in ${f.ended}.` : '';
      const living = view.people.filter((p) => p.family === id);
      const born = f.members.filter((m) => h.people[h.index[m].idx].born <= y).length;
      facts.push(...link('Founder', f.founder), { label: 'Began', value: `Year ${f.founded}` }, ...link('Began at', f.origin), ...link('Branch of', f.parent));
      if (!before) facts.push({ label: 'Living', value: `${living.length} of ${born} on record` });
      for (const p of living) if (p.role === 'ruler' && p.state) facts.push({ label: 'Holds', value: nameOf(h, p.state, y), id: p.state, note: `under ${p.name}` });
      break;
    }
    case 'discovery': {
      const d = h.discoveries[ref.idx];
      const v = view.discoveries.find((x) => x.id === id);
      status = !v || v.year === null ? `Nobody has worked it out by year ${y}.` : v.known === 0 ? `Nobody knows it in year ${y}: it has been lost.` : '';
      if (v && v.year !== null) {
        facts.push({ label: 'First found', value: `Year ${v.year}` }, ...link('Found by', v.by), ...link('Found at', v.at));
        facts.push({ label: 'Known in', value: `${num(v.known)} of ${num(view.settlements.length)} settlements` });
        const again = d.finds.filter((f) => f.year <= y).length - 1;
        if (again > 0) facts.push({ label: 'Found afresh', value: `${again} ${again === 1 ? 'time' : 'times'}`, note: 'by people who had not heard of it' });
        const lost = d.lost.filter((l) => l <= y);
        if (lost.length) facts.push({ label: 'Lost', value: lost.map((l) => `year ${l}`).join(', ') });
      }
      break;
    }
    case 'war': {
      const w = h.wars[ref.idx];
      status = before ? `Not yet begun in year ${y}.` : after ? `Over by year ${y}.` : `Being fought in year ${y}.`;
      facts.push(...link('Attacker', w.attacker), ...link('Defender', w.defender));
      // With "no future spoilers" an end after the year shown is not given away.
      facts.push({ label: 'Fought', value: w.end === null || w.end > cut ? `From ${w.start}` : `${w.start} to ${w.end}` });
      if (after && w.result) facts.push({ label: 'Outcome', value: { attacker: 'The attacker won', defender: 'The defender held', stalemate: 'No victor', conquest: 'The defender was conquered' }[w.result] });
      if (after) for (const t of w.taken.slice(0, 8)) facts.push(...link('Changed hands', t));
      break;
    }
    case 'landmark': {
      const lm = h.landmarks[ref.idx];
      status = before ? `Not yet there in year ${y}.` : '';
      facts.push({ label: 'Kind', value: lm.kind.replace('-', ' ') }, { label: 'Since', value: lm.natural ? 'The beginning' : `Year ${lm.from}` }, ...link('Belongs to', lm.about));
      break;
    }
  }
  return { alive: !before && !after, status, facts };
}

/** A one-line description: "Settlement", "Kingdom", "Queen of the Kingdom of Aren". */
export function describe(h: History, id: string, view: YearView, upTo: number | null = null): string {
  const cut = upTo ?? Infinity;
  const ref = h.index[id];
  if (!ref) return '';
  if (ref.kind === 'settlement') {
    const v = view.settlements.find((x) => x.id === id);
    return v ? `${cap(v.rank)}${v.state ? ` of ${nameOf(h, v.state, view.year)}` : ''}` : 'Settlement';
  }
  if (ref.kind === 'state') return cap(view.states.find((x) => x.id === id)?.tier ?? 'State');
  if (ref.kind === 'person') {
    const p = h.people[ref.idx];
    const at = Math.max(p.born, Math.min(view.year, (p.died ?? p.faded ?? Infinity) - 1));
    const role = roleAt(p, at);
    const title = titleAt(h, p, at, role);
    // With "no future spoilers" a death or a fading that has not happened yet is not given away.
    const span = p.born > cut ? `born ${p.born}` : `${p.born} to ${p.died !== null && p.died <= cut ? p.died : p.faded !== null && p.faded <= cut ? 'unknown' : 'now'}`;
    return `${title}${role && role.of && h.index[role.of] ? ` of ${nameOf(h, role.of, at)}` : ''}, ${span}`;
  }
  if (ref.kind === 'family') {
    const f = h.families[ref.idx];
    return `Begun in ${f.founded}${f.ended !== null && f.ended <= view.year ? `, ended ${f.ended}` : ''}`;
  }
  if (ref.kind === 'landmark') return cap(h.landmarks[ref.idx].kind.replace('-', ' '));
  return KIND_LABEL[ref.kind];
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The cell to show an entity at on the map in a year, or -1 if it has no place. */
export function cellOf(h: History, id: string, year: number): number {
  const ref = h.index[id];
  if (!ref) return -1;
  switch (ref.kind) {
    case 'settlement': return h.settlements[ref.idx].cell;
    case 'culture': return h.cultures[ref.idx].cell;
    case 'faith': return h.faiths[ref.idx].cell;
    case 'landmark': return h.landmarks[ref.idx].cell;
    case 'state': {
      const st = h.states[ref.idx];
      const c = valueAt(st.capitalT, Math.max(st.founded, Math.min(year, (st.ended ?? Infinity) - 1)));
      return c >= 0 ? h.settlements[c].cell : -1;
    }
    case 'person': {
      const p = h.people[ref.idx];
      const home = valueAt(p.homeT, Math.max(p.born, year));
      return home >= 0 ? h.settlements[home].cell : p.cell;
    }
    case 'family': {
      const f = h.families[ref.idx];
      return f.origin && h.index[f.origin] ? h.settlements[h.index[f.origin].idx].cell : -1;
    }
    case 'discovery': {
      const d = h.discoveries[ref.idx];
      return d.finds.length && d.finds[0].year <= year ? cellOf(h, d.finds[0].at, year) : -1;
    }
    case 'war': return cellOf(h, h.wars[ref.idx].defender, year);
  }
}

// ---- the cast ----

export const CAST_MODES = ['rulers', 'notable'] as const;
export type CastMode = (typeof CAST_MODES)[number];

export interface CastMember {
  /** The person's id. */
  id: string;
  name: string;
  title: string;
  role: Role | null;
  /** The state they rule or live in, if any, and its name. */
  state: string | null;
  stateName: string;
  /** Where they live, for someone outside any state. */
  homeName: string;
  hue: number;
  age: number;
  /** For a ruler: years on the throne so far. */
  years: number;
  /** People of their state. */
  pop: number;
  house: string;
}

/**
 * The cast of a year. `rulers`: whoever sits on a throne, the ruler of the most populous state
 * first. `notable`: every living person the chronicle tracks, the most prominent first.
 */
export function castAt(view: YearView, mode: CastMode = 'rulers'): CastMember[] {
  const states = new Map(view.states.map((s) => [s.id, s]));
  const reign = new Map(view.states.filter((s) => s.ruler).map((s) => [s.ruler!.id, s]));
  const out: CastMember[] = [];
  for (const p of view.people) {
    const rs = reign.get(p.id);
    if (mode === 'rulers' && !rs) continue;
    const st = rs ?? (p.state ? states.get(p.state) : undefined);
    out.push({
      id: p.id, name: p.name, title: rs ? rs.ruler!.title : p.title, role: rs ? 'ruler' : p.role, state: st ? st.id : null, stateName: st ? st.name : '',
      homeName: p.home ? view.settlements.find((s) => s.id === p.home)?.name ?? '' : '', hue: st ? st.hue : 0.09, age: p.age,
      years: rs ? view.year - rs.ruler!.from : 0, pop: st ? st.pop : 0, house: p.family,
    });
  }
  if (mode === 'rulers') out.sort((a, b) => b.pop - a.pop || (a.id < b.id ? -1 : 1));
  return out;
}

// ---- kin ----

export interface KinCard {
  id: string;
  name: string;
  female: boolean;
  born: number;
  /** The year they died, or null: alive, or lost sight of. */
  died: number | null;
  /** A word or two: "Queen", "Heir". Empty for kin with no office. */
  note: string;
}

/** A person as a small card for a family tree, as they were in a year (or at the end of their life). */
export function kinCard(h: History, id: string, year: number, upTo = Infinity): KinCard {
  const p = h.people[h.index[id].idx];
  const at = Math.max(p.born, Math.min(year, (p.died ?? p.faded ?? Infinity) - 1));
  // What they are best remembered as: the weightiest role they ever held up to then.
  let best: Role | null = null;
  for (const r of p.roles) if (r.from <= at && (best === null || ROLE_WEIGHT[r.role] < ROLE_WEIGHT[best])) best = r.role;
  const note = best === 'ruler' ? titleAt(h, p, at, p.roles.filter((r) => r.role === 'ruler' && r.from <= at).pop()!) : best ? ROLE_NOTE[best] : '';
  // A death after `upTo` is not given away ("no future spoilers").
  return { id, name: nameOf(h, id, Math.max(year, p.born)), female: p.female, born: p.born, died: p.died !== null && p.died <= upTo ? p.died : null, note };
}
const ROLE_WEIGHT: Record<Role, number> = { ruler: 0, regent: 1, claimant: 2, general: 3, rebel: 4, priest: 5, inventor: 6, explorer: 7, leader: 8, founder: 9, heir: 10, consort: 11 };
const ROLE_NOTE: Record<Role, string> = {
  ruler: 'Ruler', regent: 'Regent', claimant: 'Claimant', general: 'General', rebel: 'Rebel', priest: 'Preacher', inventor: 'Inventor', explorer: 'Explorer',
  leader: 'Leader', founder: 'Founder', heir: 'Heir', consort: 'Consort',
};

export interface Kin {
  father: KinCard | null;
  mother: KinCard | null;
  siblings: KinCard[];
  spouses: KinCard[];
  children: KinCard[];
}

/** The people round one person: parents, brothers and sisters, spouses, children. Nobody born after `upTo` is listed. */
export function kinAround(h: History, id: string, year: number, upTo = Infinity): Kin {
  const k = kinOf(h, id);
  const card = (x: string | null) => (x && h.people[h.index[x].idx].born <= upTo ? kinCard(h, x, year, upTo) : null);
  const cards = (l: string[]) => l.map(card).filter((c): c is KinCard => c !== null);
  const p = h.people[h.index[id].idx];
  return { father: card(k.father), mother: card(k.mother), siblings: cards(k.siblings), spouses: cards(k.spouses.filter((_, i) => (p.weds[i] ?? -Infinity) <= upTo)), children: cards(k.children) };
}

export interface TreeNode extends KinCard {
  /** How many steps down from the founder. */
  depth: number;
  spouses: KinCard[];
  children: TreeNode[];
  /** Id of the other house their children are counted in, if they left this one. */
  left: string | null;
}

/**
 * A whole house as a tree from its founder down. A child who married into another house, or
 * went off to found a cadet house, is shown where they were born, with the house they left
 * for; their children are in that house's own tree.
 */
export function dynastyTree(h: History, familyId: string, year: number, upTo = Infinity): { root: TreeNode | null; count: number; generations: number } {
  const ref = h.index[familyId];
  if (!ref || ref.kind !== 'family') return { root: null, count: 0, generations: 0 };
  const f = h.families[ref.idx];
  const seen = new Set<string>();
  let count = 0, generations = 0;
  const node = (id: string, depth: number, top: boolean): TreeNode | null => {
    const p = h.people[h.index[id].idx];
    if (seen.has(id) || p.born > upTo) return null;
    seen.add(id);
    count++;
    generations = Math.max(generations, depth + 1);
    const stays = top || p.family === familyId;
    const kids = stays ? kinOf(h, id).children.map((c) => node(c, depth + 1, false)).filter((c): c is TreeNode => c !== null) : [];
    return {
      ...kinCard(h, id, year, upTo), depth, left: stays ? null : p.family, children: kids,
      spouses: stays ? p.spouses.filter((_, i) => (p.weds[i] ?? -Infinity) <= upTo).map((s) => kinCard(h, s, year, upTo)) : [],
    };
  };
  // The founder of a cadet house is counted here though their forebears are elsewhere.
  return { root: node(f.founder, 0, true), count, generations };
}

/** The grudges a house holds and those held against it, oldest first. */
export function grudgesOf(h: History, familyId: string, upTo = Infinity): { held: Grudge[]; against: (Grudge & { holder: string })[] } {
  const ref = h.index[familyId];
  if (!ref || ref.kind !== 'family') return { held: [], against: [] };
  const against: (Grudge & { holder: string })[] = [];
  for (const f of h.families) for (const g of f.grudges) if (g.against === familyId && g.since <= upTo) against.push({ ...g, holder: f.id });
  return { held: h.families[ref.idx].grudges.filter((g) => g.since <= upTo), against: against.sort((a, b) => a.since - b.since) };
}

export interface TraitBar {
  trait: string;
  /** 0 to 100; 50 is ordinary. */
  value: number;
  low: string;
  high: string;
  /** The word that fits: the low or high word when it stands out, "ordinary" otherwise. */
  word: string;
  stands: boolean;
}

/** A person's eight traits, each with the words for its two ends and the one that fits. */
export function traitBars(traits: readonly number[]): TraitBar[] {
  return TRAITS.map((t, i) => {
    const v = traits[i], [low, high] = TRAIT_WORDS[t];
    const d = v - 50;
    const stands = Math.abs(d) >= 18;
    return { trait: t, value: v, low, high, stands, word: stands ? (Math.abs(d) >= 34 ? 'very ' : '') + (d > 0 ? high : low) : Math.abs(d) >= 8 ? `somewhat ${d > 0 ? high : low}` : 'ordinary' };
  });
}

// ---- discoveries ----

export interface KnownIn {
  /** A state's id, or null for the settlements outside any state. */
  id: string | null;
  name: string;
  known: number;
  total: number;
}

/** Where a discovery is known in a year: for each state (and for the free settlements), how many of its settlements know it. */
export function knownWhere(h: History, id: string, view: YearView): KnownIn[] {
  const ref = h.index[id];
  if (!ref || ref.kind !== 'discovery') return [];
  const bit = 1 << DISCOVERY_KINDS.indexOf(h.discoveries[ref.idx].kind);
  const by = new Map<string | null, KnownIn>();
  for (const s of view.settlements) {
    let e = by.get(s.state);
    if (!e) by.set(s.state, (e = { id: s.state, name: s.state ? nameOf(h, s.state, view.year) : 'Free settlements', known: 0, total: 0 }));
    e.total++;
    if (s.know & bit) e.known++;
  }
  return [...by.values()].sort((a, b) => b.known - a.known || b.total - a.total || (a.name < b.name ? -1 : 1));
}

// ---- what changed between two years ----

export interface Change {
  from: number;
  to: number;
  pop: [number, number];
  settlements: [number, number];
  states: [number, number];
  /** Ids. Born or founded after `from` and by `to`; fallen or lost likewise. */
  statesBorn: string[];
  statesFallen: string[];
  settlementsFounded: string[];
  settlementsLost: string[];
  peoplesNew: string[];
  faithsNew: string[];
  /** Thrones that changed hands: the state, and its ruler at each end (null where it had none or did not exist). */
  rulers: { state: string; was: string | null; now: string | null; reigns: number }[];
  /** How many reigns began in the span. */
  accessions: number;
  /** Ids of the discoveries first made in the span, and of the notable people who died in it. */
  discoveries: string[];
  deaths: string[];
  warsBegun: string[];
  warsEnded: string[];
  /** Positions in `history.events` of the most important events in the span, in order of year. */
  highlights: number[];
}

/**
 * What changed between two years, from the two views and the records between them. The years
 * may be given in either order.
 */
export function whatChanged(h: History, va: YearView, vb: YearView, highlights = 6): Change {
  if (va.year > vb.year) [va, vb] = [vb, va];
  const a = va.year, b = vb.year;
  const within = (y: number | null) => y !== null && y > a && y <= b;
  const ids = <T extends { id: string }>(l: T[]) => l.map((x) => x.id);
  const rulers: Change['rulers'] = [];
  const reigns = (t: number[]) => {
    let n = 0;
    for (let i = 0; i < t.length; i += 2) if (t[i + 1] >= 0 && within(t[i])) n++;
    return n;
  };
  const was = new Map(va.states.map((s) => [s.id, s.ruler?.id ?? null]));
  for (const s of vb.states) {
    if (!was.has(s.id)) continue;
    const w = was.get(s.id) ?? null, now = s.ruler?.id ?? null;
    if (w !== now) rulers.push({ state: s.id, was: w, now, reigns: reigns(h.states[s.idx].rulerT) });
  }
  const top: number[] = [];
  for (let i = va.eventCount; i < vb.eventCount; i++) top.push(i);
  top.sort((x, y) => h.events[y].importance - h.events[x].importance || x - y);
  return {
    from: a, to: b,
    pop: [va.totals.pop, vb.totals.pop],
    settlements: [va.totals.settlements, vb.totals.settlements],
    states: [va.totals.states, vb.totals.states],
    statesBorn: ids(h.states.filter((s) => within(s.founded))),
    statesFallen: ids(h.states.filter((s) => within(s.ended))),
    settlementsFounded: ids(h.settlements.filter((s) => within(s.founded))),
    settlementsLost: ids(h.settlements.filter((s) => within(s.ended))),
    peoplesNew: ids(h.cultures.filter((c) => within(c.founded))),
    faithsNew: ids(h.faiths.filter((f) => within(f.founded))),
    rulers,
    accessions: h.states.reduce((n, s) => n + reigns(s.rulerT), 0),
    discoveries: ids(h.discoveries.filter((d) => d.finds.length > 0 && within(d.finds[0].year))),
    deaths: ids(h.people.filter((p) => within(p.died) && p.roles.length > 0)),
    warsBegun: ids(h.wars.filter((w) => within(w.start))),
    warsEnded: ids(h.wars.filter((w) => within(w.end))),
    highlights: top.slice(0, highlights).sort((x, y) => x - y),
  };
}

// ---- numbers and axes ----

/** A count in a few characters: 950, 1.2k, 34k, 1.2M. */
export function short(n: number): string {
  const a = Math.abs(n);
  if (a < 1000) return Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, '');
  if (a < 1e6) return (n / 1000).toFixed(a < 1e4 ? 1 : 0).replace(/\.0$/, '') + 'k';
  if (a < 1e9) return (n / 1e6).toFixed(a < 1e7 ? 1 : 0).replace(/\.0$/, '') + 'M';
  return (n / 1e9).toFixed(1).replace(/\.0$/, '') + 'B';
}
export const whole = num;

/** A round number at or above `max`, to top an axis with: 1, 2, 5 times a power of ten. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (m * p >= max) return m * p;
  return 10 * p;
}

/** Round years to tick an axis from `from` to `to` with, about `want` of them. */
export function yearTicks(from: number, to: number, want = 5): number[] {
  const span = Math.max(1, to - from);
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000, 10000];
  const step = steps.find((s) => span / s <= want) ?? 20000;
  const out: number[] = [];
  for (let y = Math.ceil(from / step) * step; y <= to; y += step) out.push(y);
  return out;
}

/**
 * The encyclopaedia as one index: every entry the world has (bodies and star systems, your marks, your notes,
 * and, once history has run, every settlement, state, people, faith, person, house, war, discovery and
 * landmark), with its title, fields and place in the year in view, the links between them, and each entry's
 * chronicle. The world graph and the AI help read only this.
 *
 * `buildLoreIndex(world, history, year)` is cheap enough to call on every step of a scrub: what does not depend
 * on the year (the entries' names and spans, the links with their years, the events of each entry) is worked out
 * once per history and kept, and only titles, fields and places are read again for the year.
 */
import {
  annotationCentre, annotationName, annotationsOf, currentBody, listBodies, loreKey, loreOf, isBodyScoped, renameOf, simOf, withLore,
  type Body, type Lore, type LoreRecord, type WorldFile,
} from '@fantasim/core';
import {
  eventText, nameOf, popAt, roleAt, titleAt, valueAt, STATE_TIERS,
  type EntityKind, type History, type NameSpan, type Timeline,
  meaningOf,
} from '@fantasim/sim';
import { EventIndex, eventPartsOf, idsOf } from '../narrative/model';
import type { ChronicleLine, EntryKind, EntryPlace, LoreEntry, LoreIndex, LoreLink } from './types';
import { fold, parseWikilinks } from './wikilinks';

export type { ChronicleLine, EntryKind, EntryPlace, LoreEntry, LoreIndex, LoreLink } from './types';
export { parseWikilinks, openLinkAt, completeLink, fold, type Wikilink } from './wikilinks';

/** The folder each kind of entry is filed in until you move it. */
export const DEFAULT_FOLDER: Record<EntryKind, string[]> = {
  settlement: ['Places', 'Settlements'], landmark: ['Places', 'Landmarks'], state: ['States'], culture: ['Peoples'], faith: ['Faiths'],
  person: ['People'], family: ['Houses'], war: ['Wars'], discovery: ['Discoveries'],
  system: ['Universe'], planet: ['Universe'], moon: ['Universe'], plane: ['Universe', 'Planes'],
  marker: ['Map marks'], zone: ['Map marks'], path: ['Map marks'], label: ['Map marks'],
  note: ['Notes'],
};
/** Where an entry you wrote about goes when the history on hand does not have its thing. */
export const MISSING_FOLDER = 'Not in this history';

export const KIND_WORD: Record<EntryKind, string> = {
  settlement: 'Settlement', state: 'State', culture: 'People', faith: 'Faith', person: 'Person', family: 'House', war: 'War', landmark: 'Landmark',
  discovery: 'Discovery', system: 'Star system', planet: 'Planet', moon: 'Moon', plane: 'Plane', marker: 'Marker', zone: 'Zone', path: 'Path',
  label: 'Label', note: 'Note',
};

const SIM_PREFIX: Record<string, EntityKind> = { s: 'settlement', st: 'state', c: 'culture', f: 'faith', p: 'person', h: 'family', d: 'discovery', w: 'war', lm: 'landmark' };
/** The kind of a simulator id from its prefix, for an entry whose thing is not in the history on hand. */
export function kindOfId(id: string): EntryKind {
  if (id.startsWith('note:')) return 'note';
  if (id.startsWith('mark:')) return 'marker';
  return SIM_PREFIX[id.slice(0, id.indexOf(':'))] ?? 'note';
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const num = (n: number) => Math.round(n).toLocaleString('en-US');

// ---------------------------------------------------------------------------------------------------------------
// What does not depend on the year, per history

interface SimEntry {
  id: string;
  kind: EntityKind;
  idx: number;
  names: NameSpan[] | null;
  /** Every name it has had, with the year it took each, so a name it takes later is not given away early. */
  aliases: { name: string; year: number }[];
  from: number | null;
  to: number | null;
}

interface SimBase {
  entries: SimEntry[];
  byId: Map<string, SimEntry>;
  links: LoreLink[];
  events: EventIndex;
}

/** The years a timeline holds each value, as calls of `each(value, from, until)`; `until` is null for the last. */
function spans(t: Timeline, end: number | null, each: (value: number, from: number, until: number | null) => void): void {
  for (let i = 0; i < t.length; i += 2) {
    const until = i + 2 < t.length ? t[i + 2] : end;
    if (until !== null && until <= t[i]) continue;
    each(t[i + 1], t[i], until);
  }
}

const simCache = new WeakMap<History, { key: string; base: SimBase }>();

function simBase(h: History): SimBase {
  const key = `${h.year}|${h.events.length}|${Object.keys(h.renames).length}|${JSON.stringify(h.renames).length}`;
  const hit = simCache.get(h);
  if (hit && hit.key === key) return hit.base;
  const entries: SimEntry[] = [];
  const links: LoreLink[] = [];
  const rel = (from: string, to: string | null | undefined, label: string, since: number | null, until: number | null = null) => {
    if (to && from !== to) links.push({ from, to, kind: 'relation', label, since, until });
  };
  // Every name it has had, as the history gave it (a locked name is the title, the others stay findable).
  const bare: History = { ...h, renames: {} };
  const aliasesOf = (id: string, names: NameSpan[]): SimEntry['aliases'] => {
    const out = new Map<string, number>();
    const add = (name: string, year: number) => {
      if (!out.has(name) || out.get(name)! > year) out.set(name, year);
    };
    for (const n of names) {
      const s = nameOf(bare, id, n.year);
      add(cap(s), n.year);
      if (/^the /i.test(s)) add(cap(s.slice(4)), n.year);
    }
    // A name of your own is its name in every year.
    if (h.renames[id]) add(h.renames[id], -Infinity);
    return [...out].map(([name, year]) => ({ name, year }));
  };
  const add = (id: string, kind: EntityKind, idx: number, names: NameSpan[] | null, from: number | null, to: number | null) =>
    entries.push({ id, kind, idx, names, aliases: names ? aliasesOf(id, names) : [], from, to });

  for (const s of h.settlements) {
    add(s.id, 'settlement', s.idx, s.names, s.founded, s.ended);
    const ref = (t: Timeline, list: { id: string }[], label: string) => spans(t, s.ended, (v, a, b) => v >= 0 && rel(s.id, list[v]?.id, label, a, b));
    ref(s.stateT, h.states, 'realm');
    ref(s.cultureT, h.cultures, 'culture');
    ref(s.faithT, h.faiths, 'faith');
    rel(s.id, s.parent, 'settled from', s.founded);
    rel(s.id, s.refounds, 'built over', s.founded);
  }
  for (const st of h.states) {
    add(st.id, 'state', st.idx, st.names, st.founded, st.ended);
    spans(st.capitalT, st.ended, (v, a, b) => v >= 0 && rel(st.id, h.settlements[v]?.id, 'capital', a, b));
    spans(st.rulerT, st.ended, (v, a, b) => v >= 0 && rel(st.id, h.people[v]?.id, 'ruler', a, b));
    rel(st.id, st.parent, 'parent', st.founded);
    if (st.ended !== null) rel(st.id, st.heir, 'passed to', st.ended);
    // A realm's people and faith are those of its capital, as on the map card.
    spans(st.capitalT, st.ended, (v, a, b) => {
      const town = v >= 0 ? h.settlements[v] : null;
      if (!town) return;
      const within = (t: Timeline, list: { id: string }[], label: string) =>
        spans(t, town.ended, (x, c, d) => {
          const from = Math.max(a, c), until = b === null ? d : d === null ? b : Math.min(b, d);
          if (x >= 0 && (until === null || until > from)) rel(st.id, list[x]?.id, label, from, until);
        });
      within(town.cultureT, h.cultures, 'culture');
      within(town.faithT, h.faiths, 'faith');
    });
  }
  for (const c of h.cultures) {
    add(c.id, 'culture', c.idx, c.names, c.founded, c.ended);
    rel(c.id, c.parent, 'parent', c.founded);
  }
  for (const f of h.faiths) {
    add(f.id, 'faith', f.idx, f.names, f.founded, f.ended);
    rel(f.id, f.parent, 'parent', f.founded);
    rel(f.id, f.holySite, 'holy site', f.founded);
  }
  for (const p of h.people) {
    const end = p.died ?? p.faded;
    add(p.id, 'person', p.idx, p.names, p.born, end);
    rel(p.id, p.father, 'parent', p.born);
    rel(p.id, p.mother, 'parent', p.born);
    // Kin, house, people and faith are facts of a life: they still hold after it ends.
    p.spouses.forEach((sp, i) => rel(p.id, sp, 'spouse', p.weds[i] ?? p.born));
    rel(p.id, p.family, 'house', p.born);
    rel(p.id, p.culture, 'culture', p.born);
    rel(p.id, p.faith, 'faith', p.born);
    rel(p.id, p.bornAt, 'born at', p.born);
    spans(p.homeT, end, (v, a, b) => v >= 0 && rel(p.id, h.settlements[v]?.id, 'at', a, b));
    for (const r of p.roles) {
      // A reign is the state's "ruler" link; a discovery is the discovery's "discoverer" link.
      if (r.role === 'ruler' || r.role === 'inventor' || !r.of) continue;
      rel(p.id, r.of, r.role, r.from, r.to ?? end);
    }
  }
  for (const f of h.families) {
    add(f.id, 'family', f.idx, f.names, f.founded, f.ended);
    rel(f.id, f.founder, 'founder', f.founded);
    rel(f.id, f.origin, 'at', f.founded);
    rel(f.id, f.parent, 'parent', f.founded);
  }
  for (const d of h.discoveries) {
    add(d.id, 'discovery', d.idx, d.names, d.finds.length ? d.finds[0].year : null, null);
    for (const fd of d.finds) {
      rel(d.id, fd.by, 'discoverer', fd.year);
      rel(d.id, fd.at, 'found at', fd.year);
    }
  }
  for (const w of h.wars) {
    add(w.id, 'war', w.idx, null, w.start, w.end);
    rel(w.id, w.attacker, 'attacker', w.start);
    rel(w.id, w.defender, 'defender', w.start);
    rel(w.attacker, w.defender, 'enemy', w.start, w.end);
  }
  for (const lm of h.landmarks) {
    add(lm.id, 'landmark', lm.idx, lm.names, lm.natural ? null : lm.from, null);
    rel(lm.id, lm.about, 'about', lm.natural ? null : lm.from);
  }
  // A people's tongue is found under the people: "Velari tongue" finds the Velari.
  for (const e of entries) if (e.kind === 'culture') e.aliases = [...e.aliases, ...e.aliases.filter((a) => !/^the /i.test(a.name)).map((a) => ({ name: `${a.name} tongue`, year: a.year }))];
  for (const e of entries) if (e.kind === 'war') e.aliases = [{ name: cap(nameOf(h, e.id)), year: -Infinity }];
  const base: SimBase = { entries, byId: new Map(entries.map((e) => [e.id, e])), links, events: new EventIndex(h).sync() };
  simCache.set(h, { key, base });
  return base;
}

/** "the Velari tongue": a people's language, by the people's name in a year. */
export function languageName(h: History, cultureId: string, year: number): string {
  return `the ${nameOf(h, cultureId, year).replace(/^the /i, '')} tongue`;
}

/** The names a thing of the history has had by a year (by its first year, if it begins later): nothing it is called only later. */
function namesBy(s: SimEntry, year: number): string[] {
  const by = Math.max(year, s.from ?? year);
  return s.aliases.filter((a) => a.year <= by).map((a) => a.name);
}

// ---------------------------------------------------------------------------------------------------------------
// What an entry of the history is in a year

interface Read {
  fields: Record<string, string | number>;
  links: Record<string, string>;
  summary: string;
  at: EntryPlace | null;
}

function readSim(h: History, e: SimEntry, year: number, body: string): Read {
  const fields: Record<string, string | number> = {};
  const links: Record<string, string> = {};
  const name = (id: string) => cap(nameOf(h, id, year));
  const link = (label: string, id: string | null | undefined) => {
    if (!id || !h.index[id]) return;
    fields[label] = name(id);
    links[label] = id;
  };
  const place = (lon: number, lat: number): EntryPlace => ({ body, lon, lat });
  const town = (i: number) => (i >= 0 ? h.settlements[i] : null);
  let summary = '';
  let at: EntryPlace | null = null;
  switch (e.kind) {
    case 'settlement': {
      const s = h.settlements[e.idx];
      fields.Founded = s.founded;
      const gone = s.ended !== null && s.ended <= year;
      const pop = gone ? 0 : popAt(h, s, year);
      if (!gone) fields.Population = pop;
      const st = valueAt(s.stateT, year);
      if (st >= 0) {
        link('Realm', h.states[st].id);
        const capital = valueAt(h.states[st].capitalT, year);
        if (capital === s.idx) {
          fields.Capital = 'Yes';
          const r = valueAt(h.states[st].rulerT, year);
          if (r >= 0) link('Ruler', h.people[r].id);
        }
      }
      const c = valueAt(s.cultureT, year), f = valueAt(s.faithT, year);
      if (c >= 0) link('People', h.cultures[c]?.id);
      if (f >= 0) link('Faith', h.faiths[f]?.id);
      link('Settled from', s.parent);
      if (gone) fields.Ended = `${s.ended} (${s.endCause ?? 'abandoned'})`;
      summary = gone
        ? `A settlement founded in ${s.founded}, ${s.endCause ?? 'abandoned'} in ${s.ended}.`
        : `A settlement of ${num(pop)} people${st >= 0 ? ` in ${nameOf(h, h.states[st].id, year)}` : ''}, founded in ${s.founded}.`;
      at = place(s.lon, s.lat);
      break;
    }
    case 'state': {
      const st = h.states[e.idx];
      const t = Math.max(st.founded, Math.min(year, (st.ended ?? Infinity) - 1));
      fields.Founded = st.founded;
      fields.Rank = cap(STATE_TIERS[Math.max(0, valueAt(st.tierT, t, 0))]);
      const c = valueAt(st.capitalT, t), r = valueAt(st.rulerT, t);
      if (c >= 0) link('Capital', h.settlements[c].id);
      if (r >= 0 && (st.ended === null || st.ended > year)) {
        link('Ruler', h.people[r].id);
        fields.Ruler = `${titleAt(h, h.people[r], t)} ${fields.Ruler}`;
      }
      link('Rose out of', st.parent);
      const ct0 = town(c);
      if (ct0) {
        const cu = valueAt(ct0.cultureT, t), fa = valueAt(ct0.faithT, t);
        if (cu >= 0) link('People', h.cultures[cu]?.id);
        if (fa >= 0) link('Faith', h.faiths[fa]?.id);
      }
      const gone = st.ended !== null && st.ended <= year;
      if (gone) {
        fields.Ended = `${st.ended} (${st.endCause ?? 'ended'})`;
        link('Passed to', st.heir);
      }
      summary = gone
        ? `A realm founded in ${st.founded} that ${st.endCause === 'conquered' ? 'was conquered' : st.endCause === 'union' ? 'joined another by union' : 'ended'} in ${st.ended}.`
        : `A ${String(fields.Rank).toLowerCase()}${c >= 0 ? ` ruled from ${nameOf(h, h.settlements[c].id, year)}` : ''}, founded in ${st.founded}.`;
      const ct = town(c);
      if (ct) at = place(ct.lon, ct.lat);
      break;
    }
    case 'culture':
    case 'faith': {
      const g = e.kind === 'culture' ? h.cultures[e.idx] : h.faiths[e.idx];
      fields.Began = g.founded;
      link(e.kind === 'culture' ? 'Grew out of' : 'Broke from', g.parent);
      if (e.kind === 'faith') link('Holy site', h.faiths[e.idx].holySite);
      else fields.Language = `${cap(languageName(h, g.id, year))}`;
      if (g.ended !== null && g.ended <= year) fields.Ended = g.ended;
      summary = `${e.kind === 'culture' ? 'A people' : 'A faith'} that began in ${g.founded}.`;
      at = place(g.lon, g.lat);
      break;
    }
    case 'person': {
      const p = h.people[e.idx];
      const end = p.died ?? p.faded;
      const gone = end !== null && end <= year;
      const t = Math.max(p.born, Math.min(year, (end ?? Infinity) - 1));
      const role = roleAt(p, t);
      fields.Born = p.born;
      if (p.died !== null && p.died <= year) fields.Died = `${p.died} (${p.cause ?? 'age'})`;
      else if (!gone && year >= p.born) fields.Age = year - p.born;
      link('House', p.family);
      fields.Titles = cap(titleAt(h, p, t, role)) + (role && role.of && h.index[role.of] ? ` of ${nameOf(h, role.of, t)}` : '');
      if (role?.of && h.index[role.of]) links.Titles = role.of;
      const home = town(valueAt(p.homeT, t));
      if (home) link(gone ? 'Last home' : 'Home', home.id);
      link('People', p.culture);
      link('Faith', p.faith);
      if (p.epithet && p.epithetYear !== null && p.epithetYear <= year) fields.Called = p.epithet;
      summary = `${fields.Titles}, born in ${p.born}${p.died !== null && p.died <= year ? `, died in ${p.died}` : ''}.`;
      const where = home ?? (p.bornAt && h.index[p.bornAt] ? h.settlements[h.index[p.bornAt].idx] : null);
      if (where) at = place(where.lon, where.lat);
      break;
    }
    case 'family': {
      const f = h.families[e.idx];
      fields.Founded = f.founded;
      link('Founder', f.founder);
      link('Began at', f.origin);
      link('Branch of', f.parent);
      if (f.ended !== null && f.ended <= year) fields.Ended = f.ended;
      let living = 0;
      for (const m of f.members) {
        const p = h.people[h.index[m].idx];
        const end = p.died ?? p.faded;
        if (p.born <= year && (end === null || end > year)) living++;
      }
      fields.Living = living;
      summary = `A house founded in ${f.founded} by ${nameOf(h, f.founder, year)}.`;
      const o = f.origin && h.index[f.origin] ? h.settlements[h.index[f.origin].idx] : null;
      if (o) at = place(o.lon, o.lat);
      break;
    }
    case 'discovery': {
      const d = h.discoveries[e.idx];
      const first = d.finds.length && d.finds[0].year <= year ? d.finds[0] : null;
      if (first) {
        fields['First found'] = first.year;
        link('Found by', first.by);
        link('Found at', first.at);
        const t = h.index[first.at] ? h.settlements[h.index[first.at].idx] : null;
        if (t) at = place(t.lon, t.lat);
      }
      summary = first ? `First worked out in ${first.year}.` : `Not yet worked out in ${year}.`;
      break;
    }
    case 'war': {
      const w = h.wars[e.idx];
      link('Attacker', w.attacker);
      link('Defender', w.defender);
      fields.Began = w.start;
      if (w.end !== null && w.end <= year) {
        fields.Ended = w.end;
        if (w.result) fields.Outcome = { attacker: 'The attacker won', defender: 'The defender held', stalemate: 'No victor', conquest: 'The defender was conquered' }[w.result];
      }
      summary = `A war between ${nameOf(h, w.attacker, w.start)} and ${nameOf(h, w.defender, w.start)}, begun in ${w.start}.`;
      const ds = h.index[w.defender] ? h.states[h.index[w.defender].idx] : null;
      const ct = ds ? town(valueAt(ds.capitalT, Math.max(ds.founded, Math.min(year, (ds.ended ?? Infinity) - 1)))) : null;
      if (ct) at = place(ct.lon, ct.lat);
      break;
    }
    case 'landmark': {
      const lm = h.landmarks[e.idx];
      fields.Kind = cap(lm.kind.replace('-', ' '));
      if (!lm.natural) fields.Since = lm.from;
      link('Belongs to', lm.about);
      summary = `${fields.Kind}${lm.natural ? '' : `, since ${lm.from}`}.`;
      at = place(lm.lon, lm.lat);
      break;
    }
  }
  return { fields, links, summary, at };
}

// ---------------------------------------------------------------------------------------------------------------
// The index

/** True when an entry is in the world in a year: begun, whether or not it has ended. */
export function begunBy(e: Pick<LoreEntry, 'from'>, year: number): boolean {
  return e.from === null || e.from <= year;
}

/** Text parsed for wikilinks, kept so that typing in one article does not parse every other one again. */
const parsed = new Map<string, ReturnType<typeof parseWikilinks>>();
function linksIn(text: string) {
  let l = parsed.get(text);
  if (!l) {
    if (parsed.size > 4000) parsed.clear();
    l = parseWikilinks(text);
    parsed.set(text, l);
  }
  return l;
}

/** The folder path of a folder of yours, outermost first. */
function folderPath(lore: Lore, id: string | null): string[] {
  const out: string[] = [];
  const byId = new Map(lore.folders.map((f) => [f.id, f]));
  for (let f = id ? byId.get(id) : undefined, n = 0; f && n <= lore.folders.length; f = f.parent ? byId.get(f.parent) : undefined, n++) out.unshift(f.name);
  return out;
}

const KIND_RANK: Partial<Record<EntryKind, number>> = { note: 0, state: 1, settlement: 2, culture: 3, faith: 4, family: 5, person: 6, landmark: 7, war: 8, discovery: 9 };

/**
 * The encyclopaedia for a world in a year: its entries, the links between them, and their chronicles.
 * `history` is the history of the body on show (`world.current`), or null before one has been run.
 */
export function buildLoreIndex(world: WorldFile, history: History | null, year: number): LoreIndex {
  const body = currentBody(world);
  const lore = loreOf(world);
  const entries = new Map<string, LoreEntry>();
  const allLinks: LoreLink[] = [];
  const keyOf = (id: string) => loreKey(id, isBodyScoped(id) ? body.id : null);
  const spoilerFree = (to: number | null) => (to !== null && to <= year ? to : null);

  // The universe: star systems and bodies.
  for (const s of world.systems) {
    entries.set(s.id, entry(s.id, 'system', s.name, [s.star.name], DEFAULT_FOLDER.system, { Star: s.star.name, Planets: s.bodies.length }, `A star system with ${s.bodies.length} ${s.bodies.length === 1 ? 'planet' : 'planets'}.`));
  }
  for (const ref of listBodies(world)) {
    const b = ref.body;
    const kind = b.kind as EntryKind;
    const folder = b.kind === 'plane' ? DEFAULT_FOLDER.plane : [...DEFAULT_FOLDER.system, ...(ref.system ? [ref.system.name] : [])];
    const fields: Record<string, string | number> = { Kind: cap(b.kind), Day: `${b.sky.dayHours} hours`, Year: `${b.sky.yearDays} days` };
    const fl: Record<string, string> = {};
    if (ref.system) {
      fields['Star system'] = ref.system.name;
      fl['Star system'] = ref.system.id;
    }
    if (ref.parent) {
      fields.Orbits = ref.parent.name;
      fl.Orbits = ref.parent.id;
      allLinks.push({ from: b.id, to: ref.parent.id, kind: 'relation', label: 'orbits', since: null, until: null });
    } else if (ref.system) allLinks.push({ from: b.id, to: ref.system.id, kind: 'relation', label: 'in system', since: null, until: null });
    if (b.kind === 'planet') fields.Moons = b.moons.length;
    const e = entry(b.id, kind, b.name, [], folder, fields, b.note || `A ${b.kind}${ref.system ? ` of ${ref.system.name}` : ''}.`);
    e.fieldLinks = fl;
    entries.set(b.id, e);
  }
  for (const p of world.portals) allLinks.push({ from: p.plane, to: p.to, kind: 'relation', label: 'portal', since: null, until: null });

  // The marks on the map on show.
  const marks = annotationsOf(body);
  const groups = new Map(marks.groups.map((g) => [g.id, g.name]));
  for (const m of marks.items) {
    const id = `mark:${m.id}`;
    const [lon, lat] = annotationCentre(m);
    const tags = 'tags' in m ? m.tags : [];
    const note = m.kind === 'label' ? '' : m.note;
    const e = entry(id, m.kind, annotationName(m), [], [...DEFAULT_FOLDER[m.kind], groups.get(m.group) ?? 'General'], { Kind: cap(m.kind) }, note || `A ${m.kind} on the map of ${body.name}.`);
    e.tags = [...tags];
    e.at = { body: body.id, lon, lat };
    e.from = m.from ?? null;
    e.to = spoilerFree(m.to ?? null);
    entries.set(id, e);
    if (m.entryId) allLinks.push({ from: id, to: m.entryId, kind: 'relation', label: 'marks', since: m.from ?? null, until: m.to ?? null });
  }

  // The history.
  let sim: SimBase | null = null;
  if (history) {
    sim = simBase(history);
    for (const s of sim.entries) {
      const exists = s.from === null || s.from <= year;
      const read = exists ? readSim(history, s, year, body.id) : null;
      const title = cap(nameOf(history, s.id, Math.max(year, s.from ?? year)));
      // What the name means in its people's tongue, while it still carries that name.
      const gloss = exists ? meaningOf(history, s.id, year) : null;
      const fields = gloss ? { ...(read?.fields ?? {}), 'Name means': `‘${gloss.meaning}’` } : (read?.fields ?? {});
      const e: LoreEntry = {
        id: s.id, kind: s.kind, title, aliases: namesBy(s, year).filter((a) => a !== title), folder: DEFAULT_FOLDER[s.kind], tags: [], fields,
        body: '', summary: read?.summary ?? `Not yet in the record in year ${year}.`, from: s.from, to: spoilerFree(s.to), at: read?.at ?? null,
        images: [], authored: false, key: keyOf(s.id), folderId: null, fieldLinks: read?.links ?? {}, exists,
      };
      entries.set(s.id, e);
    }
    for (const l of sim.links) allLinks.push(l);
  }

  // What you wrote: notes, and your additions to the entries above.
  for (const [key, r] of Object.entries(lore.entries)) {
    if (r.body && r.body !== body.id) continue;
    let e = entries.get(r.id);
    if (!e) {
      if (r.id.startsWith('note:')) {
        e = entry(r.id, 'note', r.title || 'Untitled note', [], DEFAULT_FOLDER.note, {}, '');
        if (r.noteKind) e.fields.Kind = r.noteKind;
      } else {
        // A thing of a history that is not on hand: still listed, by the name it had (or the name you gave it).
        const own = renameOf(simOf(body), r.id)?.name;
        e = entry(r.id, kindOfId(r.id), own ? cap(own) : r.title || r.id, [], [MISSING_FOLDER], {}, history ? 'This is not in the history on hand.' : 'Run history to see what the simulation knows of it.');
        e.missing = true;
      }
      entries.set(r.id, e);
    }
    apply(e, r, key);
  }

  // Wikilinks, from your articles.
  const byName = new Map<string, LoreEntry[]>();
  const name = (s: string, e: LoreEntry) => {
    const k = fold(s);
    const l = byName.get(k);
    if (!l) byName.set(k, [e]);
    else if (!l.includes(e)) l.push(e);
  };
  for (const e of entries.values()) {
    name(e.title, e);
    for (const a of e.aliases) name(a, e);
    // A link you wrote to a name it takes later still reaches it; search does not find it by that name before then.
    const s = sim?.byId.get(e.id);
    if (s) for (const a of s.aliases) name(a.name, e);
  }
  const rank = (e: LoreEntry) => (e.exists === false ? 100 : 0) + (e.missing ? 50 : 0) + (KIND_RANK[e.kind] ?? 20);
  const byTitle = (s: string): LoreEntry | undefined => {
    const direct = entries.get(s.trim());
    if (direct) return direct;
    const l = byName.get(fold(s));
    if (!l) return undefined;
    // An exact title beats another name; then an entry in the world this year; then notes, states and places before people.
    let best = l[0];
    const k = fold(s);
    for (const e of l) {
      const a = (fold(e.title) === k ? 0 : 1000) + rank(e), b = (fold(best.title) === k ? 0 : 1000) + rank(best);
      if (a < b) best = e;
    }
    return best;
  };
  const back = new Map<string, string[]>();
  for (const e of entries.values()) {
    if (!e.body) continue;
    for (const w of linksIn(e.body)) {
      const to = byTitle(w.target);
      if (!to || to.id === e.id) continue;
      allLinks.push({ from: e.id, to: to.id, kind: 'wikilink', label: 'mentions', since: null, until: null });
      const l = back.get(to.id);
      if (!l) back.set(to.id, [e.id]);
      else if (!l.includes(e.id)) l.push(e.id);
    }
  }

  // The links that hold this year, between entries that are there.
  const there = (id: string) => {
    const e = entries.get(id);
    return !!e && begunBy(e, year);
  };
  const links = allLinks.filter((l) => (l.since === null || l.since <= year) && (l.until === null || l.until > year) && there(l.from) && there(l.to));
  let outIn: Map<string, { out: LoreLink[]; in: LoreLink[] }> | null = null;
  const linksOf = (id: string) => {
    if (!outIn) {
      outIn = new Map();
      const get = (k: string) => {
        let v = outIn!.get(k);
        if (!v) outIn!.set(k, (v = { out: [], in: [] }));
        return v;
      };
      for (const l of links) {
        get(l.from).out.push(l);
        get(l.to).in.push(l);
      }
    }
    return outIn.get(id) ?? { out: [], in: [] };
  };

  const chronicle = (id: string): ChronicleLine[] => {
    if (!history || !sim) return [];
    const out: ChronicleLine[] = [];
    for (const i of sim.events.of(id)) {
      const ev = history.events[i];
      if (ev.year > year) break;
      out.push({ year: ev.year, text: eventText(history, ev), refs: idsOf(ev).filter((x) => x !== id), parts: eventPartsOf(history, ev), at: ev.cell >= 0 ? { lon: ev.lon, lat: ev.lat } : null });
    }
    return out;
  };

  return {
    year,
    entries,
    links,
    allLinks,
    byTitle,
    chronicle,
    backlinks: (id) => back.get(id) ?? [],
    linksOf,
    body: body.id,
    hasHistory: !!history,
  };

  function entry(id: string, kind: EntryKind, title: string, aliases: string[], folder: string[], fields: Record<string, string | number>, summary: string): LoreEntry {
    return { id, kind, title, aliases, folder, tags: [], fields, body: '', summary, from: null, to: null, at: null, images: [], authored: false, key: keyOf(id), folderId: null, fieldLinks: {}, exists: true };
  }
  function apply(e: LoreEntry, r: LoreRecord, key: string): void {
    e.key = key;
    e.body = r.text;
    if (r.tags.length) e.tags = [...new Set([...e.tags, ...r.tags])];
    if (Object.keys(r.fields).length) {
      e.fields = { ...e.fields, ...r.fields };
      e.ownFields = { ...r.fields };
      if (e.fieldLinks) for (const k of Object.keys(r.fields)) delete e.fieldLinks[k];
    }
    if (r.folder) {
      const path = folderPath(lore, r.folder);
      if (path.length) {
        e.folder = path;
        e.folderId = r.folder;
      }
    }
    e.images = r.images.slice();
    e.authored = !!(r.text.trim() || r.tags.length || Object.keys(r.fields).length || r.folder || r.images.length || r.id.startsWith('note:'));
    if (r.title && e.kind === 'note') e.title = r.title;
  }
}

/**
 * The world with the saved name of each entry you wrote on brought up to date with the names you gave on a body,
 * so that what is kept is listed under its new name when its thing is not on hand. Unchanged when nothing differs.
 */
export function withLockedTitles(world: WorldFile, body: Body): WorldFile {
  const lore = loreOf(world);
  if (!body.sim || !Object.keys(lore.entries).length) return world;
  let entries: Lore['entries'] | null = null;
  for (const a of body.sim.authored) {
    if (a.kind !== 'rename') continue;
    const key = loreKey(a.target, body.id);
    const r = lore.entries[key];
    const title = cap(a.name);
    if (!r || r.title === title) continue;
    entries ??= { ...lore.entries };
    entries[key] = { ...r, title };
  }
  return entries ? withLore(world, { ...lore, entries }) : world;
}

/** A record for an entry, as the world file keeps it: the one there, or a blank one to start from. */
export function recordFor(world: WorldFile, e: LoreEntry): { key: string; record: LoreRecord | null } {
  const key = e.key ?? loreKey(e.id, isBodyScoped(e.id) ? currentBody(world).id : null);
  return { key, record: loreOf(world).entries[key] ?? null };
}

/**
 * A stand-in for the Lore workspace's index builder, for the graph and AI harnesses and tests.
 * It makes a `LoreIndex` straight from a history, with a few written notes that carry wikilinks,
 * so the graph and the AI help can be tried on realistic data before the real index exists.
 * It is not used by the app.
 */
import {
  entityOf, eventText, languageOf, meaningOf, nameOf, roleAt, valueAt, type History, type Timeline,
} from '@fantasim/sim';
import type { ChronicleLine, EntryKind, LoreEntry, LoreIndex, LoreLink } from '../lore/types';

const span = (t: Timeline, year: number): { from: number; to: number | null; value: number }[] => {
  const out: { from: number; to: number | null; value: number }[] = [];
  for (let i = 0; i < t.length; i += 2) {
    if (t[i] > year) break;
    out.push({ from: t[i], to: i + 2 < t.length ? t[i + 2] - 1 : null, value: t[i + 1] });
  }
  return out;
};

/** Build an index of everything in the history up to `year`, with `notes` written articles. */
export function fakeIndex(h: History, year: number, notes = true): LoreIndex {
  const entries = new Map<string, LoreEntry>();
  const links: LoreLink[] = [];
  const name = (id: string) => nameOf(h, id, year);
  const add = (id: string, kind: EntryKind, from: number | null, to: number | null, extra: Partial<LoreEntry> = {}) => {
    if (from !== null && from > year) return;
    const e = entityOf(h, id);
    const aliases = e && 'names' in e ? [...new Set(e.names.map((n) => n.name).filter((n) => !n.includes('[[') && n !== name(id)))] : [];
    const m = meaningOf(h, id, year);
    entries.set(id, {
      id, kind, title: name(id), aliases, folder: [kind[0].toUpperCase() + kind.slice(1) + 's'], tags: [], fields: m ? { meaning: `'${m.meaning}'` } : {},
      body: '', summary: '', from, to: to !== null && to > year ? null : to, at: null, images: [], authored: false, ...extra,
    });
  };
  const rel = (from: string, to: string, label: string, since: number | null = null, until: number | null = null) => {
    if (since !== null && since > year) return;
    links.push({ from, to, kind: 'relation', label, since, until: until !== null && until > year ? null : until });
  };

  for (const c of h.cultures) {
    const lang = languageOf(h, c.id, year);
    add(c.id, 'culture', c.founded, c.ended, {
      tags: ['people'],
      summary: `The ${name(c.id)} are a people who appear in ${c.founded}${c.parent ? `, splitting from the ${name(c.parent)}` : ''}. ${lang ? `Their tongue is ${lang.sound.toLowerCase()} Words: ${lang.words.slice(0, 6).map((w) => `${w.word} (${w.meaning})`).join(', ')}.` : ''}`,
    });
    if (c.parent) rel(c.id, c.parent, 'parent', c.founded);
  }
  for (const f of h.faiths) {
    add(f.id, 'faith', f.founded, f.ended, { tags: ['faith'], summary: `${name(f.id)} arose in ${f.founded} and holds the ${f.symbol} sacred.` });
    if (f.parent) rel(f.id, f.parent, 'parent', f.founded);
    if (f.holySite) rel(f.id, f.holySite, 'holy site', f.founded);
  }
  for (const s of h.settlements) {
    const st = span(s.stateT, year).filter((x) => x.value >= 0);
    const state = st.length ? st[st.length - 1] : null;
    const folder = state ? [name(h.states[state.value].id), 'Settlements'] : ['Settlements'];
    const cu = valueAt(s.cultureT, year);
    add(s.id, 'settlement', s.founded, s.ended, {
      folder, tags: s.ended !== null && s.ended <= year ? ['ruin'] : [],
      fields: { founded: s.founded, ...(cu >= 0 ? { culture: name(h.cultures[cu].id) } : {}), ...(meaningOf(h, s.id, year) ? { meaning: `'${meaningOf(h, s.id, year)!.meaning}'` } : {}) },
      at: { body: 'planet', lat: s.lat, lon: s.lon },
      summary: `${name(s.id)} was founded in ${s.founded}${s.parent ? ` by settlers from ${name(s.parent)}` : ''}.${s.ended !== null && s.ended <= year ? ` It was abandoned in ${s.ended}.` : ''}`,
    });
    for (const x of span(s.cultureT, year)) if (x.value >= 0) rel(s.id, h.cultures[x.value].id, 'culture', x.from, x.to);
    for (const x of span(s.faithT, year)) if (x.value >= 0) rel(s.id, h.faiths[x.value].id, 'faith', x.from, x.to);
    for (const x of st) rel(s.id, h.states[x.value].id, 'state', x.from, x.to);
    if (s.parent) rel(s.id, s.parent, 'founded from', s.founded);
  }
  for (const st of h.states) {
    add(st.id, 'state', st.founded, st.ended, { tags: ['realm'], summary: `${name(st.id)} was founded in ${st.founded}.${st.ended !== null && st.ended <= year ? ` It ended in ${st.ended}.` : ''}` });
    for (const x of span(st.capitalT, year)) if (x.value >= 0) rel(st.id, h.settlements[x.value].id, 'capital', x.from, x.to);
    for (const x of span(st.rulerT, year)) if (x.value >= 0) rel(h.people[x.value].id, st.id, 'ruler', x.from, x.to);
    if (st.parent) rel(st.id, st.parent, 'parent', st.founded);
    const capital = h.settlements[valueAt(st.capitalT, Math.min(year, st.ended ?? year))];
    if (capital) {
      const cu = valueAt(capital.cultureT, year);
      if (cu >= 0) rel(st.id, h.cultures[cu].id, 'culture', st.founded, st.ended);
    }
  }
  for (const f of h.families) {
    add(f.id, 'family', f.founded, f.ended, { tags: ['house'], summary: `${name(f.id)} was founded by ${name(f.founder)} in ${f.founded}.` });
    rel(f.id, f.founder, 'founder', f.founded);
    const founder = h.people[h.index[f.founder].idx];
    rel(f.id, founder.culture, 'culture', f.founded, f.ended);
    if (f.parent) rel(f.id, f.parent, 'parent', f.founded);
  }
  for (const p of h.people) {
    const end = p.died ?? p.faded;
    const role = roleAt(p, Math.min(year, end ?? year));
    add(p.id, 'person', p.born, end, {
      tags: p.roles.some((r) => r.role === 'ruler') ? ['ruler'] : [],
      fields: { born: p.born, ...(p.died !== null && p.died <= year ? { died: p.died } : {}), ...(role ? { role: role.role } : {}), ...(meaningOf(h, p.id) ? { meaning: `'${meaningOf(h, p.id)!.meaning}'` } : {}) },
      summary: `${name(p.id)} was born in ${p.born}${p.bornAt ? ` in ${name(p.bornAt)}` : ''}${p.died !== null && p.died <= year ? ` and died in ${p.died}` : ''}.`,
    });
    if (p.father) rel(p.id, p.father, 'parent', p.born);
    if (p.mother) rel(p.id, p.mother, 'parent', p.born);
    p.spouses.forEach((s, i) => { if (p.id < s) rel(p.id, s, 'spouse', p.weds[i] ?? p.born); });
    if (p.family) rel(p.id, p.family, 'house', p.born);
    rel(p.id, p.culture, 'culture', p.born, end);
  }
  for (const w of h.wars) {
    add(w.id, 'war', w.start, w.end, { tags: ['war'], summary: `${name(w.id)} was fought between ${name(w.attacker)} and ${name(w.defender)} from ${w.start}${w.end !== null && w.end <= year ? ` to ${w.end}` : ''}.` });
    rel(w.id, w.attacker, 'attacker', w.start, w.end);
    rel(w.id, w.defender, 'defender', w.start, w.end);
  }
  for (const l of h.landmarks) {
    add(l.id, 'landmark', l.natural ? null : l.from, null, { tags: [l.kind], at: { body: 'planet', lat: l.lat, lon: l.lon }, summary: `${name(l.id)} is a ${l.kind.replace('-', ' ')}.` });
    if (l.about && h.index[l.about]) rel(l.id, l.about, 'about', l.from);
  }
  for (const d of h.discoveries) {
    if (!d.finds.length || d.finds[0].year > year) continue;
    add(d.id, 'discovery', d.finds[0].year, null, { summary: `${name(d.id)} was first worked out in ${d.finds[0].year} in ${name(d.finds[0].at)}.` });
    rel(d.id, d.finds[0].by, 'inventor', d.finds[0].year);
  }

  // Keep only links whose ends are both entries.
  const kept = links.filter((l) => entries.has(l.from) && entries.has(l.to));

  if (notes) {
    const states = h.states.filter((s) => entries.has(s.id)).slice(0, 3);
    const cultures = h.cultures.filter((c) => entries.has(c.id)).slice(0, 2);
    const towns = h.settlements.filter((s) => entries.has(s.id)).slice(0, 4);
    const writeNote = (id: string, title: string, body: string, tags: string[]) => {
      entries.set(id, { id, kind: 'note', title, aliases: [], folder: ['Notes'], tags, fields: {}, body, summary: '', from: null, to: null, at: null, images: [], authored: true });
      for (const m of body.matchAll(/\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
        const target = [...entries.values()].find((e) => e.title.toLowerCase() === m[1].toLowerCase());
        if (target) kept.push({ from: id, to: target.id, kind: 'wikilink', label: '', since: null, until: null });
      }
    };
    if (states[0] && cultures[0] && towns[0]) {
      writeNote('note:salt-road', 'The Salt Road',
        `The Salt Road ran from [[${entries.get(towns[0].id)!.title}]] to [[${entries.get(towns[1]?.id ?? towns[0].id)!.title}]]. ` +
        `Merchants of the [[${entries.get(cultures[0].id)!.title}]] carried salt and iron along it every spring. ` +
        `The road was guarded by riders sworn to [[${entries.get(states[0].id)!.title}]].\n\nIn hard winters the road closed for three months.`, ['trade']);
      writeNote('note:order-of-the-ash', 'The Order of the Ash',
        `The Order of the Ash is a brotherhood of healers. It was founded in [[${entries.get(towns[2]?.id ?? towns[0].id)!.title}]] after a plague. ` +
        `Its members wear grey and take no names. They are welcome in [[${entries.get(states[1]?.id ?? states[0].id)!.title}]] but banned in [[${entries.get(states[2]?.id ?? states[0].id)!.title}]].`, ['order', 'healers']);
      writeNote('note:sky-myth', 'The Myth of the Falling Star',
        `The ${entries.get(cultures[1]?.id ?? cultures[0].id)!.title} tell that a star fell into the sea and became the first island. ` +
        `See [[The Salt Road]] for the road that later crossed it.`, ['myth']);
    }
  }

  const byName = new Map<string, LoreEntry>();
  for (const e of entries.values()) for (const n of [e.title, ...e.aliases]) if (!byName.has(n.toLowerCase())) byName.set(n.toLowerCase(), e);
  const evIndex = new Map<string, number[]>();
  h.events.forEach((ev, i) => { if (ev.year <= year) for (const id of ev.ids) (evIndex.get(id) ?? evIndex.set(id, []).get(id)!).push(i); });

  return {
    year,
    entries,
    links: kept,
    byTitle: (n) => byName.get(n.trim().toLowerCase()),
    chronicle: (id): ChronicleLine[] => (evIndex.get(id) ?? []).map((i) => ({ year: h.events[i].year, text: eventText(h, h.events[i]), refs: h.events[i].ids })),
    backlinks: (id) => kept.filter((l) => l.kind === 'wikilink' && l.to === id).map((l) => l.from),
  };
}

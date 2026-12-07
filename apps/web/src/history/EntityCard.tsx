import type { ReactNode } from 'react';
import { eventParts, nameOf, titleAt, traitWords, valueAt, type History, type SimEvent, type YearView } from '@fantasim/sim';
import './history.css';
import { NameLock } from './NameLock';
import { useHistory } from './useHistory';

const n = (v: number) => Math.round(v).toLocaleString('en');
const KIND_WORD: Record<string, string> = {
  settlement: 'Settlement', state: 'State', culture: 'Culture', faith: 'Faith', person: 'Person', family: 'House', war: 'War', landmark: 'Landmark', discovery: 'Discovery',
};
const LANDMARK_WORD: Record<string, string> = {
  peak: 'Mountain', volcano: 'Volcano', 'river-mouth': 'River mouth', sea: 'Sea', desert: 'Desert', forest: 'Forest',
  battlefield: 'Battlefield', ruin: 'Ruin', 'holy-site': 'Holy site', wonder: 'Wonder',
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Several names in one row, each opening its own card, with plain words before and after them. */
export interface Links {
  before?: string;
  names: { text: string; id: string }[];
  after?: string;
}
/** A row of a card: a label and a value. With `to` the whole value links to that thing; with `links` each name in it does. */
export type Row = [label: string, value: ReactNode, to?: string, links?: Links];

/** The states a state is at war with: each name opens that state's card. */
const atWarRow = (names: { text: string; id: string }[]): Row => ['At war with', names.map((x) => x.text).join(', '), undefined, { names }];

/** The facts of one thing in one year, as rows of a label and a value. A value that names another thing links to it. */
export function factsOf(history: History | null, view: YearView, id: string): { title: string; kind: string; rows: Row[]; place: { lon: number; lat: number } | null } | null {
  const name = (other: string | null): [string, string | undefined] => {
    if (!other) return ['None', undefined];
    const found = view.states.find((s) => s.id === other) ?? view.cultures.find((s) => s.id === other) ?? view.faiths.find((s) => s.id === other) ?? view.settlements.find((s) => s.id === other);
    return [found ? found.name : history ? nameOf(history, other, view.year) : other, other];
  };
  const link = (label: string, other: string | null): Row => {
    const [text, to] = name(other);
    return [label, cap(text), to];
  };
  const s = view.settlements.find((x) => x.id === id);
  if (s) {
    const rec = history?.settlements[s.idx];
    return {
      title: s.name, kind: cap(s.rank) + (s.capital ? ', a capital' : ''), place: { lon: s.lon, lat: s.lat },
      rows: [['People', n(s.pop)], link('State', s.state), link('Culture', s.culture), link('Faith', s.faith), ...(rec ? [['Founded', `Year ${rec.founded}`] as [string, ReactNode]] : [])],
    };
  }
  const st = view.states.find((x) => x.id === id);
  if (st) {
    const capital = view.settlements.find((x) => x.id === st.capital);
    return {
      title: cap(st.name), kind: cap(st.tier), place: capital ? { lon: capital.lon, lat: capital.lat } : null,
      rows: [
        st.ruler
          ? ['Ruler', `${st.ruler.title} ${st.ruler.name}, since ${st.ruler.from}`, undefined, { before: `${st.ruler.title} `, names: [{ text: st.ruler.name, id: st.ruler.id }], after: `, since ${st.ruler.from}` }]
          : ['Ruler', 'None'],
        link('Capital', st.capital),
        ['People', `${n(st.pop)} in ${n(st.settlements)} ${st.settlements === 1 ? 'settlement' : 'settlements'}`],
        link('Culture', st.culture), link('Faith', st.faith),
        ...(st.atWar.length ? [atWarRow(st.atWar.map((w) => ({ text: cap(name(w)[0]), id: w })))] : []),
      ],
    };
  }
  const group = view.cultures.find((x) => x.id === id) ?? view.faiths.find((x) => x.id === id);
  if (group) {
    const culture = view.cultures.includes(group);
    const rec = history ? (culture ? history.cultures[group.idx] : history.faiths[group.idx]) : null;
    return {
      title: cap(group.name), kind: culture ? 'Culture' : 'Faith', place: rec ? { lon: rec.lon, lat: rec.lat } : null,
      rows: [
        ['People', `${n(group.pop)} in ${n(group.settlements)} ${group.settlements === 1 ? 'settlement' : 'settlements'}`],
        ...(rec ? [[culture ? 'Began' : 'Arose', `Year ${rec.founded}`] as [string, ReactNode]] : []),
      ],
    };
  }
  const lm = view.landmarks.find((x) => x.id === id);
  if (lm) {
    return { title: cap(lm.name), kind: LANDMARK_WORD[lm.kind] ?? 'Landmark', place: { lon: lm.lon, lat: lm.lat }, rows: history && !history.landmarks[lm.idx]?.natural ? [['Since', `Year ${lm.from}`]] : [] };
  }
  // Not in this year's world: before its time, or gone.
  const ref = history?.index[id];
  if (!history || !ref) return null;
  const gone: Row[] = [];
  let place: { lon: number; lat: number } | null = null;
  if (ref.kind === 'settlement' || ref.kind === 'state') {
    const rec = ref.kind === 'settlement' ? history.settlements[ref.idx] : history.states[ref.idx];
    gone.push(['Founded', `Year ${rec.founded}`]);
    // Nothing after the year in view is given away.
    if (rec.ended !== null && rec.ended <= view.year) gone.push(['Ended', `Year ${rec.ended}${rec.endCause ? ` (${rec.endCause})` : ''}`]);
    if (ref.kind === 'settlement') place = { lon: history.settlements[ref.idx].lon, lat: history.settlements[ref.idx].lat };
  } else if (ref.kind === 'person') {
    // A notable person: who they were in this year, or at the end of their life.
    const p = history.people[ref.idx];
    const y = view.year;
    const at = Math.max(p.born, Math.min(y, (p.died ?? p.faded ?? Infinity) - 1));
    const dead = p.died !== null && p.died <= y;
    const home = valueAt(p.homeT, at);
    const town = home >= 0 ? history.settlements[home] : null;
    const words = traitWords(p.traits, 3);
    const kin = (label: string, ids: (string | null)[]): Row[] => {
      const l = ids.filter((x): x is string => !!x && history.people[history.index[x].idx].born <= y);
      const names = l.map((x) => ({ text: nameOf(history, x, y), id: x }));
      return l.length ? [[label, names.map((x) => x.text).join(', '), undefined, { names }]] : [];
    };
    return {
      title: cap(nameOf(history, id, Math.max(y, p.born))),
      kind: p.born > y ? `Person, not yet born in year ${y}` : `${titleAt(history, p, at)}${dead ? `, died ${p.died}` : p.faded !== null && p.faded <= y ? ', lost to the record' : `, aged ${y - p.born}`}`,
      place: town ? { lon: town.lon, lat: town.lat } : null,
      rows: [
        ['Lived', dead ? `Years ${p.born} to ${p.died}` : `Born in year ${p.born}`],
        link('House', p.family),
        ...(town ? [link(dead ? 'Last home' : 'Home', town.id)] : []),
        ...kin('Parents', [p.father, p.mother]), ...kin('Married', p.spouses), ...kin('Children', p.children),
        ...(words.length ? [['Known as', words.join(', ')] as [string, ReactNode]] : []),
        ...(p.epithet && p.epithetYear !== null && p.epithetYear <= y ? [['Called', p.epithet] as [string, ReactNode]] : []),
      ],
    };
  } else if (ref.kind === 'family') {
    const f = history.families[ref.idx];
    const living = view.people.filter((p) => p.family === id).length;
    const known = f.members.filter((m) => history.index[m] && history.people[history.index[m].idx].born <= view.year).length;
    gone.push(['Began', `Year ${f.founded}`], ['Founder', cap(nameOf(history, f.founder, view.year)), f.founder], ['Living', `${living} of ${known} on record`]);
    return { title: cap(nameOf(history, id, view.year)), kind: 'House', rows: gone, place: null };
  } else if (ref.kind === 'discovery') {
    const d = view.discoveries.find((x) => x.id === id);
    if (d && d.year !== null) gone.push(['First found', `Year ${d.year}`], link('Found by', d.by), link('Found at', d.at), ['Known in', `${n(d.known)} of ${n(view.settlements.length)} settlements`]);
    return { title: cap(nameOf(history, id, view.year)), kind: d && d.year !== null ? 'Discovery' : `Discovery, not yet made in year ${view.year}`, rows: gone, place: null };
  } else if (ref.kind === 'war') {
    const w = history.wars[ref.idx];
    gone.push(['Fought', w.end === null || w.end > view.year ? `From year ${w.start}` : `Years ${w.start} to ${w.end}`]);
  }
  const before = (ref.kind === 'settlement' && history.settlements[ref.idx].founded > view.year) || (ref.kind === 'state' && history.states[ref.idx].founded > view.year);
  return {
    title: cap(nameOf(history, id, view.year)), kind: KIND_WORD[ref.kind] + (ref.kind === 'war' ? '' : before ? `, not yet there in year ${view.year}` : `, gone by year ${view.year}`),
    rows: gone, place,
  };
}

/** The events that name a thing, up to a year, newest first. */
export function eventsOf(history: History, id: string, year: number, max = 60): SimEvent[] {
  const out: SimEvent[] = [];
  for (let i = history.events.length - 1; i >= 0 && out.length < max; i--) {
    const e = history.events[i];
    if (e.year <= year && e.ids.includes(id)) out.push(e);
  }
  return out;
}

/** A small card for the selected settlement, state, person, house, culture, faith, discovery or landmark: its facts this year and its events so far. */
export function EntityCard({ onClose, onOpenInLore }: { onClose: () => void; onOpenInLore?: (id: string) => void }) {
  const H = useHistory();
  const { history, view, selected, year } = H;
  if (!selected || !view) return null;
  const facts = factsOf(history, view, selected);
  if (!facts) return null;
  const events = history ? eventsOf(history, selected, year) : [];
  return (
    <aside className="entity-card" aria-label={facts.title}>
      <header>
        <div>
          <h3>{facts.title}</h3>
          <span className="entity-kind">
            {facts.kind} · year {view.year}
          </span>
        </div>
        <button type="button" onClick={onClose} title="Close">
          Close
        </button>
      </header>
      {facts.rows.length > 0 && (
        <dl>
          {facts.rows.map(([label, value, to, links]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {links ? (
                  <>
                    {links.before}
                    {links.names.map((x, k) => (
                      <span key={x.id}>
                        {k > 0 && ', '}
                        <button type="button" className="link" onClick={() => H.select(x.id)}>
                          {x.text}
                        </button>
                      </span>
                    ))}
                    {links.after}
                  </>
                ) : to ? (
                  <button type="button" className="link" onClick={() => H.select(to)}>
                    {value}
                  </button>
                ) : (
                  value
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {(facts.place || onOpenInLore) && (
        <div className="entity-actions">
          {facts.place && (
            <button type="button" onClick={() => H.focusOnMap(facts.place!, { zoom: 3 })}>
              Show on the map
            </button>
          )}
          {onOpenInLore && (
            <button type="button" onClick={() => onOpenInLore(selected)} title="Open its entry in the encyclopaedia (Lore)">
              Open in Lore
            </button>
          )}
        </div>
      )}
      <NameLock id={selected} name={facts.title} className="entity-actions name-lock" />
      <h4>What has happened{events.length ? '' : ' so far'}</h4>
      {!history ? (
        <p className="quiet">Its events are listed once the run has finished.</p>
      ) : events.length === 0 ? (
        <p className="quiet">Nothing is recorded of it up to year {year}.</p>
      ) : (
        <ol className="entity-events">
          {events.map((e) => (
            <li key={e.id}>
              <button type="button" className="link when" onClick={() => H.setYear(e.year)} title={`Go to year ${e.year}`}>
                {e.year}
              </button>
              <span>
                {eventParts(history, e).map((p, i) =>
                  p.id && p.id !== selected ? (
                    <button key={i} type="button" className="link" onClick={() => H.select(p.id!)}>
                      {p.text}
                    </button>
                  ) : (
                    <span key={i}>{p.text}</span>
                  ),
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}

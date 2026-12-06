import type { ReactNode } from 'react';
import { eventParts, nameOf, type History, type SimEvent, type YearView } from '@fantasim/sim';
import { useHistory } from './useHistory';

const n = (v: number) => Math.round(v).toLocaleString('en');
const KIND_WORD: Record<string, string> = {
  settlement: 'Settlement', state: 'State', culture: 'Culture', faith: 'Faith', ruler: 'Ruler', war: 'War', landmark: 'Landmark',
};
const LANDMARK_WORD: Record<string, string> = {
  peak: 'Mountain', volcano: 'Volcano', 'river-mouth': 'River mouth', sea: 'Sea', desert: 'Desert', forest: 'Forest',
  battlefield: 'Battlefield', ruin: 'Ruin', 'holy-site': 'Holy site', wonder: 'Wonder',
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The facts of one thing in one year, as rows of a label and a value. A value that names another thing links to it. */
export function factsOf(history: History | null, view: YearView, id: string): { title: string; kind: string; rows: [string, ReactNode, string?][]; place: { lon: number; lat: number } | null } | null {
  const name = (other: string | null): [string, string | undefined] => {
    if (!other) return ['None', undefined];
    const found = view.states.find((s) => s.id === other) ?? view.cultures.find((s) => s.id === other) ?? view.faiths.find((s) => s.id === other) ?? view.settlements.find((s) => s.id === other);
    return [found ? found.name : history ? nameOf(history, other, view.year) : other, other];
  };
  const link = (label: string, other: string | null): [string, ReactNode, string?] => {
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
        ['Ruler', st.ruler ? `${st.ruler.title} ${st.ruler.name}, since ${st.ruler.from}` : 'None'],
        link('Capital', st.capital),
        ['People', `${n(st.pop)} in ${n(st.settlements)} ${st.settlements === 1 ? 'settlement' : 'settlements'}`],
        link('Culture', st.culture), link('Faith', st.faith),
        ...(st.atWar.length ? [['At war with', st.atWar.map((w) => cap(name(w)[0])).join(', ')] as [string, ReactNode]] : []),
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
  const gone: [string, ReactNode][] = [];
  let place: { lon: number; lat: number } | null = null;
  if (ref.kind === 'settlement' || ref.kind === 'state') {
    const rec = ref.kind === 'settlement' ? history.settlements[ref.idx] : history.states[ref.idx];
    gone.push(['Founded', `Year ${rec.founded}`]);
    if (rec.ended !== null) gone.push(['Ended', `Year ${rec.ended}${rec.endCause ? ` (${rec.endCause})` : ''}`]);
    if (ref.kind === 'settlement') place = { lon: history.settlements[ref.idx].lon, lat: history.settlements[ref.idx].lat };
  } else if (ref.kind === 'ruler') {
    const r = history.rulers[ref.idx];
    gone.push(['Reign', r.to === null ? `From year ${r.from}` : `Years ${r.from} to ${r.to}`], ['Known as', r.traits.join(' and ')]);
  } else if (ref.kind === 'war') {
    const w = history.wars[ref.idx];
    gone.push(['Fought', w.end === null ? `From year ${w.start}` : `Years ${w.start} to ${w.end}`]);
  }
  const before = (ref.kind === 'settlement' && history.settlements[ref.idx].founded > view.year) || (ref.kind === 'state' && history.states[ref.idx].founded > view.year);
  return {
    title: cap(nameOf(history, id, view.year)), kind: KIND_WORD[ref.kind] + (ref.kind === 'ruler' || ref.kind === 'war' ? '' : before ? `, not yet there in year ${view.year}` : `, gone by year ${view.year}`),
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

/** A small card for the selected settlement, state, culture, faith or landmark: its facts this year and its events so far. */
export function EntityCard({ onClose }: { onClose: () => void }) {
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
          {facts.rows.map(([label, value, to]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {to ? (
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
      {facts.place && (
        <div className="entity-actions">
          <button type="button" onClick={() => H.focusOnMap(facts.place!, { zoom: 3 })}>
            Show on the map
          </button>
        </div>
      )}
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

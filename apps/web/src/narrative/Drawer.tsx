import { nameOf, type History, type YearView } from '@fantasim/sim';
import { Name, Sentence } from './Chronicle';
import { eventPartsOf, CATEGORY, KIND_LABEL, categoryOf, describe, entityFacts, entityTimeline, kindOf, partsOf, rulersOf, type EventIndex } from './model';

export interface DrawerProps {
  history: History;
  id: string;
  view: YearView;
  index: EventIndex;
  /** Hide what lies after this year. */
  upTo: number | null;
  followed: ReadonlySet<string>;
  /** The entry that was open before this one, to go back to. */
  back: string | null;
  onBack: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
  onFollow: (id: string) => void;
  onFocus: (id: string) => void;
  onShowOnMap: (id: string) => void;
  onYear: (y: number) => void;
  canShowOnMap: boolean;
}

const SHOWN = 8;

/** One entry: what it is, its facts in the current year, its own timeline, and the ways on from it. */
export function Drawer(p: DrawerProps) {
  const { history: h, id, view } = p;
  const year = view.year;
  const kind = kindOf(h, id);
  if (!kind) return null;
  const { status, facts } = entityFacts(h, id, view);
  const cut = p.upTo ?? Infinity;
  const story = entityTimeline(h, id).filter((m) => m.year <= cut);
  const rulers = kind === 'state' ? rulersOf(h, id).filter((r) => r.from <= cut) : [];
  const own = story.filter((m) => kind !== 'state' || m.tone !== 'ruler');
  const mentions = p.index.of(id).filter((i) => h.events[i].year <= cut);
  const record = h[kind === 'settlement' ? 'settlements' : kind === 'state' ? 'states' : kind === 'culture' ? 'cultures' : kind === 'faith' ? 'faiths' : kind === 'ruler' ? 'rulers' : kind === 'war' ? 'wars' : 'landmarks'][h.index[id].idx];
  const names = 'names' in record ? record.names.filter((n) => n.year <= cut && !n.name.includes('[[')) : [];
  const isFollowed = p.followed.has(id);
  const raw = nameOf(h, id, year);
  const title = raw.charAt(0).toUpperCase() + raw.slice(1);

  return (
    <aside className="nv-drawer" aria-label={`Entry: ${title}`}>
      <header>
        <div className="nv-drawer-top">
          {p.back ? (
            <button type="button" className="nv-quiet-btn" onClick={p.onBack}>
              ‹ Back to {nameOf(h, p.back, year)}
            </button>
          ) : (
            <span className="nv-label">{KIND_LABEL[kind]}</span>
          )}
          <button type="button" className="nv-quiet-btn" onClick={p.onClose} title="Close the entry (Esc)">
            Close
          </button>
        </div>
        <h2>{title}</h2>
        <p className="nv-drawer-what">
          {p.back ? `${KIND_LABEL[kind]} · ` : ''}
          {describe(h, id, view)}
        </p>
        <div className="nv-actions">
          <button type="button" className={isFollowed ? 'on' : 'primary'} aria-pressed={isFollowed} onClick={() => p.onFollow(id)} title={isFollowed ? 'Stop following this thread' : 'Pin this as a thread in the side column'}>
            {isFollowed ? 'Following' : 'Follow'}
          </button>
          <button type="button" onClick={() => p.onFocus(id)} title="Show only this entry's history in the chronicle (F)">
            Focus
          </button>
          <button type="button" onClick={() => p.onShowOnMap(id)} disabled={!p.canShowOnMap} title={p.canShowOnMap ? 'Show where this is on the map' : 'This entry has no place on the map'}>
            Show on map
          </button>
          <button type="button" disabled title="The Lore workspace comes in a later milestone">
            Open in Lore
          </button>
        </div>
      </header>
      <div className="nv-drawer-body">
        <section>
          <h3>In year {year}</h3>
          {status && <p className="nv-status">{status}</p>}
          <dl className="nv-facts">
            {facts.map((f, k) => (
              <div key={k}>
                <dt>{f.label}</dt>
                <dd>{f.id ? <Name id={f.id} onOpen={p.onOpen} followed={p.followed.has(f.id)}>{f.value}</Name> : f.value}
                  {f.note && <small> {f.note}</small>}</dd>
              </div>
            ))}
          </dl>
        </section>
        {own.length > 0 && (
          <section>
            <h3>Its story</h3>
            <ol className="nv-story">
              {own.map((m, k) => (
                <li key={k} className={`${m.tone}${m.year > year ? ' later' : ''}`}>
                  <button type="button" className="nv-y" onClick={() => p.onYear(m.year)} title={`Go to year ${m.year}`}>
                    {m.year}
                  </button>
                  <span>
                    <Sentence parts={partsOf(h, m.text, m.year)} onOpen={p.onOpen} followed={p.followed} />
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {rulers.length > 0 && (
          <section>
            <h3>
              Line of rulers <span className="nv-count">{rulers.length}</span>
            </h3>
            <ol className="nv-story">
              {rulers.map((r) => (
                <li key={r.id} className={r.from > year ? 'later' : ''}>
                  <button type="button" className="nv-y" onClick={() => p.onYear(r.from)} title={`Go to year ${r.from}`}>
                    {r.from}
                  </button>
                  <span>
                    {r.title} <Name id={r.id} onOpen={p.onOpen} followed={p.followed.has(r.id)}>{r.name}</Name>
                    <small>{r.to === null || r.to > cut ? ' reigning' : `, ${r.to - r.from} ${r.to - r.from === 1 ? 'year' : 'years'}${r.end === 'deposed' ? ', deposed' : r.end === 'fell' ? ', the last' : ''}`}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {names.length > 1 && (
          <section>
            <h3>Names it has had</h3>
            <ol className="nv-story">
              {names.map((n, k) => (
                <li key={k} className={n.year > year ? 'later' : ''}>
                  <span className="nv-y plain">{n.year}</span>
                  <span>{n.name}</span>
                </li>
              ))}
            </ol>
          </section>
        )}
        <section>
          <h3>
            In the chronicle <span className="nv-count">{mentions.length === 1 ? '1 entry' : `${mentions.length} entries`}</span>
          </h3>
          {mentions.length === 0 ? (
            <p className="nv-status">The chronicle does not name it{p.upTo !== null ? ' yet' : ''}.</p>
          ) : (
            <ol className="nv-story wide">
              {mentions.slice(0, SHOWN).map((i) => {
                const ev = h.events[i];
                return (
                  <li key={ev.id} className={ev.year > year ? 'later' : ''} style={{ ['--c' as string]: CATEGORY[categoryOf(ev.kind)].color }}>
                    <button type="button" className="nv-y" onClick={() => p.onYear(ev.year)} title={`Go to year ${ev.year}`}>
                      {ev.year}
                    </button>
                    <span>
                      <Sentence parts={eventPartsOf(h, ev)} onOpen={p.onOpen} followed={p.followed} />
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          {mentions.length > SHOWN && (
            <button type="button" className="nv-more" onClick={() => p.onFocus(id)}>
              Focus to read all {mentions.length} entries
            </button>
          )}
        </section>
      </div>
    </aside>
  );
}

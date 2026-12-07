import { useEffect, useRef, useState, type ReactNode } from 'react';
import { entityOf, nameOf, type History, type YearView } from '@fantasim/sim';
import { NameLock } from '../history/NameLock';
import { Name, Sentence } from './Chronicle';
import {
  eventPartsOf, CATEGORY, KIND_LABEL, categoryOf, describe, dynastyTree, entityFacts, entityTimeline, grudgesOf, kinAround, kindOf, knownWhere, partsOf, rulersOf,
  traitBars, type EventIndex, type KinCard, type TreeNode,
} from './model';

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
  /** Open this entry in the Lore workspace; absent where there is no Lore workspace. */
  onOpenInLore?: (id: string) => void;
}

const SHOWN = 8;
const STORY_HEAD: Record<string, string> = { person: 'Life', family: 'The story of the line', discovery: 'Found and lost' };
const NAMES_HEAD: Record<string, string> = { person: 'Names', family: 'Names it has had' };
const GRUDGE_WORD: Record<string, string> = {
  usurped: 'A throne taken', conquered: 'A realm conquered', killed: 'A killing', 'passed-over': 'An heir passed over', challenged: 'A challenge',
};

/** Pieces of a sentence to run on after a colon: the first word keeps its small letter. */
const lower = (parts: { text: string; id?: string }[]) => parts.map((x, k) => (k === 0 && !x.id ? { ...x, text: x.text.charAt(0).toLowerCase() + x.text.slice(1) } : x));

/** A person as a small card in a family tree: the name, a word for what they were, their years. Click to walk to them. */
function Card({ c, year, self, onOpen }: { c: KinCard; year: number; self?: boolean; onOpen: (id: string) => void }) {
  const dead = c.died !== null && c.died <= year;
  const unborn = c.born > year;
  const years = dead ? `${c.born} to ${c.died}` : unborn ? `born ${c.born}` : `born ${c.born}, aged ${year - c.born}`;
  const body = (
    <>
      <b>{c.name}</b>
      <small>
        {c.note ? `${c.note} · ` : ''}
        {years}
      </small>
    </>
  );
  if (self) return <span className="nv-kc self">{body}</span>;
  return (
    <button type="button" className={`nv-kc${dead ? ' dead' : ''}${unborn ? ' later' : ''}`} onClick={() => onOpen(c.id)} title={`Open ${c.name}`}>
      {body}
    </button>
  );
}

/** One generation of the compact tree: a label, and the cards. */
function TreeRow({ label, children, none }: { label: string; children: ReactNode; none?: string }) {
  return (
    <div className="nv-tree-row">
      <span className="nv-tree-label">{label}</span>
      <div className="nv-tree-cards">{none ? <span className="nv-tree-none">{none}</span> : children}</div>
    </div>
  );
}

/** A whole house, nested from its founder. A line of only children runs straight down; brothers and sisters step in. */
function Branch({ n, year, here, followed, onOpen, nameOf: name }: { n: TreeNode; year: number; here: string | null; followed: ReadonlySet<string>; onOpen: (id: string) => void; nameOf: (id: string) => string }) {
  const dead = n.died !== null && n.died <= year;
  return (
    <li className={n.born > year ? 'later' : ''}>
      <div className={`nv-dyn-one${n.id === here ? ' here' : ''}${dead ? ' dead' : ''}`}>
        <span className="nv-dyn-name">
          <Name id={n.id} onOpen={onOpen} followed={followed.has(n.id)}>{n.name}</Name>
          {n.note && <em> {n.note}</em>}
        </span>
        <small>
          {n.died !== null ? `${n.born} to ${n.died}` : `born ${n.born}`}
          {n.spouses.map((s) => (
            <span key={s.id}>
              , married <Name id={s.id} onOpen={onOpen}>{s.name}</Name>
            </span>
          ))}
          {n.left && (
            <span>
              , of <Name id={n.left} onOpen={onOpen}>{name(n.left)}</Name>
            </span>
          )}
        </small>
      </div>
      {n.children.length > 0 && (
        <ul className={n.children.length === 1 ? 'chain' : ''}>
          {n.children.map((c) => (
            <Branch key={c.id} n={c} year={year} here={here} followed={followed} onOpen={onOpen} nameOf={name} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** One entry: what it is, its facts in the current year, its own timeline, and the ways on from it. */
export function Drawer(p: DrawerProps) {
  const { history: h, id, view } = p;
  const [wide, setWide] = useState(false);
  // Another entry opens at its top, not where the last one was scrolled to.
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
  }, [id]);
  const year = view.year;
  const kind = kindOf(h, id);
  if (!kind) return null;
  const { status, facts } = entityFacts(h, id, view, p.upTo ?? null);
  const cut = p.upTo ?? Infinity;
  const story = entityTimeline(h, id).filter((m) => m.year <= cut);
  const rulers = kind === 'state' ? rulersOf(h, id).filter((r) => r.from <= cut) : [];
  const own = story.filter((m) => kind !== 'state' || m.tone !== 'ruler');
  const mentions = p.index.of(id).filter((i) => h.events[i].year <= cut);
  const record = entityOf(h, id)!;
  const names = 'names' in record ? record.names.filter((n) => n.year <= cut && !n.name.includes('[[')) : [];
  const isFollowed = p.followed.has(id);
  const raw = nameOf(h, id, year);
  const title = raw.charAt(0).toUpperCase() + raw.slice(1);

  const person = kind === 'person' ? h.people[h.index[id].idx] : null;
  const houseId = person ? person.family : kind === 'family' ? id : null;
  const kin = person ? kinAround(h, id, year, cut) : null;
  const traits = person ? traitBars(person.traits) : [];
  const tree = kind === 'family' ? dynastyTree(h, id, year, cut) : null;
  const grudges = houseId ? grudgesOf(h, houseId, cut) : null;
  const where = kind === 'discovery' ? knownWhere(h, id, view).filter((w) => w.total > 0) : [];
  const houseName = houseId ? nameOf(h, houseId, year) : '';
  const nameAt = (other: string) => <Name id={other} onOpen={p.onOpen} followed={p.followed.has(other)}>{nameOf(h, other, year)}</Name>;

  return (
    <aside className={`nv-drawer${wide && kind === 'family' ? ' wide' : ''}`} aria-label={`Entry: ${title}`}>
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
          {describe(h, id, view, p.upTo)}
        </p>
        <div className="nv-actions">
          <button type="button" className={isFollowed ? 'on' : 'primary'} aria-pressed={isFollowed} onClick={() => p.onFollow(id)} title={isFollowed ? 'Stop following this thread' : 'Pin this as a thread in the side column'}>
            {isFollowed ? 'Following' : 'Follow'}
          </button>
          {person && (
            <button
              type="button"
              className={p.followed.has(person.family) ? 'on' : ''}
              aria-pressed={p.followed.has(person.family)}
              onClick={() => p.onFollow(person.family)}
              title={`${p.followed.has(person.family) ? 'Stop following' : 'Follow'} the whole line of ${houseName}: everyone in it, down the generations`}
            >
              {p.followed.has(person.family) ? 'Following the house' : 'Follow the house'}
            </button>
          )}
          <button type="button" onClick={() => p.onFocus(id)} title={kind === 'family' ? 'Show only the history of this house and its people in the chronicle (F)' : "Show only this entry's history in the chronicle (F)"}>
            Focus
          </button>
          <button type="button" onClick={() => p.onShowOnMap(id)} disabled={!p.canShowOnMap} title={p.canShowOnMap ? 'Show where this is on the map' : 'This entry has no place on the map'}>
            Show on map
          </button>
          <button type="button" disabled={!p.onOpenInLore} onClick={() => p.onOpenInLore?.(id)} title="Open its entry in the encyclopaedia (Lore)">
            Open in Lore
          </button>
        </div>
        <NameLock id={id} name={title} className="nv-actions nv-name-lock" />
      </header>
      <div className="nv-drawer-body" ref={scroller}>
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
        {person && (
          <section>
            <h3>
              Character <span className="nv-count">inborn, partly from the parents</span>
            </h3>
            <ul className="nv-traits">
              {traits.map((t) => (
                <li key={t.trait} className={t.stands ? 'stands' : ''}>
                  <span className="nv-trait-name">{t.trait.charAt(0).toUpperCase() + t.trait.slice(1)}</span>
                  <span className="nv-trait-bar" role="img" aria-label={`${t.trait}: ${t.value} of 100, ${t.word}`} title={`${t.low} at one end, ${t.high} at the other: ${t.value} of 100`}>
                    <i style={t.value >= 50 ? { left: '50%', width: `${t.value - 50}%` } : { left: `${t.value}%`, width: `${50 - t.value}%` }} />
                  </span>
                  <span className="nv-trait-word">{t.word}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {person && kin && (
          <section>
            <h3>
              Family <span className="nv-count">click a name to walk the tree</span>
            </h3>
            <div className="nv-tree">
              <TreeRow label="Parents" none={kin.father || kin.mother ? undefined : person.marriedIn ? 'Not on record: married into the house.' : 'Not on record: the line begins here.'}>
                {kin.father && <Card c={kin.father} year={year} onOpen={p.onOpen} />}
                {kin.mother && <Card c={kin.mother} year={year} onOpen={p.onOpen} />}
              </TreeRow>
              {kin.siblings.length > 0 && (
                <TreeRow label={kin.siblings.every((s) => s.female) ? 'Sisters' : kin.siblings.every((s) => !s.female) ? 'Brothers' : 'Brothers, sisters'}>
                  {kin.siblings.map((c) => (
                    <Card key={c.id} c={c} year={year} onOpen={p.onOpen} />
                  ))}
                </TreeRow>
              )}
              <TreeRow label={kin.spouses.length ? 'Married' : 'Self'}>
                <Card c={{ id, name: title, female: person.female, born: person.born, died: person.died !== null && person.died <= cut ? person.died : null, note: '' }} year={year} self onOpen={p.onOpen} />
                {kin.spouses.map((c) => (
                  <Card key={c.id} c={c} year={year} onOpen={p.onOpen} />
                ))}
              </TreeRow>
              <TreeRow label="Children" none={kin.children.length ? undefined : 'None on record.'}>
                {kin.children.map((c) => (
                  <Card key={c.id} c={c} year={year} onOpen={p.onOpen} />
                ))}
              </TreeRow>
            </div>
            <button type="button" className="nv-more" onClick={() => p.onOpen(person.family)}>
              The whole of {houseName}
            </button>
          </section>
        )}
        {tree && tree.root && (
          <section>
            <h3>
              The whole house{' '}
              <span className="nv-count">
                {tree.count} {tree.count === 1 ? 'person' : 'people'}, {tree.generations} {tree.generations === 1 ? 'generation' : 'generations'}
              </span>
            </h3>
            <div className="nv-dyn-tools">
              <button type="button" onClick={() => setWide(!wide)} aria-pressed={wide} title="Give the tree more room">
                {wide ? 'Narrower' : 'Wider'}
              </button>
              <span className="nv-hint">An only child follows straight below; brothers and sisters step in.</span>
            </div>
            <ul className="nv-dyn">
              <Branch n={tree.root} year={year} here={p.back} followed={p.followed} onOpen={p.onOpen} nameOf={(x) => nameOf(h, x, year)} />
            </ul>
          </section>
        )}
        {grudges && grudges.held.length + grudges.against.length > 0 && (
          <section>
            <h3>
              Old wrongs {person && <span className="nv-count">of {houseName}</span>}
            </h3>
            <ol className="nv-story">
              {grudges.held.map((g, k) => (
                <li key={`h${k}`} className={`${g.since > year ? 'later' : ''}${g.settled !== null && g.settled <= year ? ' settled' : ''}`}>
                  <button type="button" className="nv-y" onClick={() => p.onYear(g.since)} title={`Go to year ${g.since}`}>
                    {g.since}
                  </button>
                  <span>
                    {GRUDGE_WORD[g.kind]}, held against {nameAt(g.against)}: <Sentence parts={lower(partsOf(h, g.cause, g.since))} onOpen={p.onOpen} followed={p.followed} />.
                    <small>{g.settled !== null && g.settled <= cut ? ` Laid to rest in ${g.settled}.` : ` Still remembered${year > g.since ? `, ${year - g.since} years on` : ''}.`}</small>
                  </span>
                </li>
              ))}
              {grudges.against.map((g, k) => (
                <li key={`a${k}`} className={`${g.since > year ? 'later' : ''}${g.settled !== null && g.settled <= year ? ' settled' : ''}`}>
                  <button type="button" className="nv-y" onClick={() => p.onYear(g.since)} title={`Go to year ${g.since}`}>
                    {g.since}
                  </button>
                  <span>
                    {nameAt(g.holder)} holds it against them: <Sentence parts={lower(partsOf(h, g.cause, g.since))} onOpen={p.onOpen} followed={p.followed} />.
                    <small>{g.settled !== null && g.settled <= cut ? ` Laid to rest in ${g.settled}.` : ' Not forgiven.'}</small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {where.length > 0 && (
          <section>
            <h3>
              Where it is known <span className="nv-count">in year {year}</span>
            </h3>
            <ul className="nv-known">
              {where.slice(0, 12).map((w) => (
                <li key={w.id ?? 'free'}>
                  <span className="nv-known-name">{w.id ? nameAt(w.id) : w.name}</span>
                  <span className="nv-known-bar" aria-hidden="true">
                    <i style={{ width: `${(100 * w.known) / w.total}%` }} />
                  </span>
                  <small>
                    {w.known} of {w.total}
                  </small>
                </li>
              ))}
            </ul>
            {where.length > 12 && <p className="nv-hint">And {where.length - 12} smaller realms.</p>}
          </section>
        )}
        {own.length > 0 && (
          <section>
            <h3>{STORY_HEAD[kind] ?? 'Its story'}</h3>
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
              {rulers.map((r, k) => (
                <li key={`${r.id}:${r.from}`} className={r.from > year ? 'later' : ''}>
                  <button type="button" className="nv-y" onClick={() => p.onYear(r.from)} title={`Go to year ${r.from}`}>
                    {r.from}
                  </button>
                  <span>
                    {r.title} <Name id={r.id} onOpen={p.onOpen} followed={p.followed.has(r.id)}>{r.name}</Name>
                    <small>
                      {r.to === null || r.to > cut ? ' reigning' : `, ${r.to - r.from} ${r.to - r.from === 1 ? 'year' : 'years'}${r.end === 'deposed' ? ', deposed' : r.end === 'killed' ? ', killed' : r.end === 'fell' ? ', the last' : ''}`}
                      {(k === 0 || rulers[k - 1].house !== r.house) && (
                        <>
                          {' · '}
                          <Name id={r.house} onOpen={p.onOpen} followed={p.followed.has(r.house)}>{nameOf(h, r.house, r.from)}</Name>
                        </>
                      )}
                    </small>
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
        {names.length > 1 && (
          <section>
            <h3>{NAMES_HEAD[kind] ?? 'Names it has had'}</h3>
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

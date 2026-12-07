/** The middle of the Lore workspace: one entry, with its article, its chronicle and its relations. */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent, type ReactNode } from 'react';
import { LORE_LIMITS, loreOf, withRecord, withoutRecord, type Lore as LoreData, type LoreRecord, type WorldFile } from '@fantasim/core';
import { languageOf, nameOf, type History } from '@fantasim/sim';
import { NameLock } from '../history/NameLock';
import { useHistory } from '../history/useHistory';
import { dynastyTree, kinAround, rulersOf, type KinCard, type TreeNode } from '../narrative/model';
import { Markdown, type LinkTarget } from './Markdown';
import { KIND_WORD, begunBy, languageName } from './index';
import { relationGroups, suggest, withRenamedLinks, yearsText } from './model';
import type { ChronicleLine, LoreEntry, LoreIndex } from './types';
import { completeLink, fold, openLinkAt } from './wikilinks';

type Patch = Partial<Omit<LoreRecord, 'id' | 'body' | 'created'>>;

export interface EntryViewProps {
  entry: LoreEntry;
  index: LoreIndex;
  world: WorldFile;
  tab: 'article' | 'chronicle' | 'relations';
  onTab: (t: 'article' | 'chronicle' | 'relations') => void;
  editing: boolean;
  onEditing: (on: boolean) => void;
  onSelect: (id: string | null) => void;
  onEdit: (e: LoreEntry, patch: Patch, tag?: string) => void;
  onLore: (lore: LoreData | null, tag?: string) => void;
  onOpenInMap: (e: LoreEntry) => void;
  onUndo: () => void;
  onRedo: () => void;
  say: (text: string, bad?: boolean) => void;
}

const TABS = [
  { id: 'article', label: 'Article' },
  { id: 'chronicle', label: 'Chronicle' },
  { id: 'relations', label: 'Relations' },
] as const;

export function EntryView(p: EntryViewProps) {
  const { entry: e, index } = p;
  const H = useHistory();
  const history = H.history ?? H.kept;
  const year = index.year;
  const later = !begunBy(e, year);
  const canMap = !!e.at && e.at.body === index.body || e.kind === 'planet' || e.kind === 'moon' || e.kind === 'plane' || e.kind === 'system';
  const simId = !!history && !!history.index[e.id];
  const lore = loreOf(p.world);
  const link: LinkTarget = { resolve: (t) => index.byTitle(t), onOpen: (id) => p.onSelect(id), year };
  const folderLabel = e.folder.join(' › ');
  return (
    <article className="lore-entry" aria-labelledby="lore-entry-title">
      <header className="lore-entry-head">
        <p className="lore-crumb">{folderLabel}</p>
        <h2 id="lore-entry-title" className={later ? 'later' : ''}>
          {e.title}
        </h2>
        <p className="lore-kind">
          {KIND_WORD[e.kind]}
          {e.kind === 'note' && e.fields.Kind ? `, ${e.fields.Kind}` : ''}
          {yearsText(e, year) ? ` · ${yearsText(e, year)}` : ''}
        </p>
        {later && (
          <p className="lore-banner" role="status">
            Not yet in the world in year {year}. Move the time bar on to read about it; nothing later is shown.
          </p>
        )}
        {e.missing && (
          <p className="lore-banner" role="status">
            {index.hasHistory
              ? 'This is not in the history on hand: it was run differently. What you wrote is kept.'
              : 'Run history to see what the simulation knows of this. What you wrote is kept.'}
          </p>
        )}
        <div className="lore-actions">
          <button type="button" onClick={() => p.onOpenInMap(e)} disabled={!canMap || later} title={canMap ? 'Show it on the map, in the year on the time bar' : 'This entry has no place on the map'}>
            Open in Map
          </button>
          <MoveTo entry={e} lore={lore} onMove={(folder) => p.onEdit(e, { folder })} />
          {(e.kind === 'note' || e.missing) && (
            <button
              type="button"
              className="danger"
              onClick={() => {
                p.onLore(withoutRecord(lore, e.key!));
                p.onSelect(null);
                p.say(`Deleted “${e.title}”. Undo brings it back.`);
              }}
              title={e.kind === 'note' ? 'Delete this note. Undo brings it back.' : 'Delete what you wrote about it. Undo brings it back.'}
            >
              {e.kind === 'note' ? 'Delete note' : 'Delete entry'}
            </button>
          )}
        </div>
        {simId && <NameLock id={e.id} name={e.title} className="lore-actions name-lock" />}
      </header>

      <div className="lore-tabs" role="tablist" aria-label="Parts of the entry">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" id={`lore-tab-${t.id}`} aria-selected={p.tab === t.id} aria-controls="lore-tabpanel" className={p.tab === t.id ? 'on' : ''} onClick={() => p.onTab(t.id)}>
            {t.label}
            {t.id === 'chronicle' && !later ? <small>{index.chronicle(e.id).length || ''}</small> : null}
          </button>
        ))}
      </div>
      <div className="lore-tabpanel" id="lore-tabpanel" role="tabpanel" aria-labelledby={`lore-tab-${p.tab}`}>
        {p.tab === 'article' && <Article {...p} link={link} later={later} />}
        {p.tab === 'chronicle' && (
          <ChronicleTab
            e={e}
            index={index}
            history={history}
            later={later}
            onSelect={p.onSelect}
            onYear={H.setYear}
            onPlace={(at, y) => {
              // Clicking where a line happened flies the map there, at that year.
              H.setYear(y);
              H.focusOnMap(at, { zoom: 3 });
            }}
          />
        )}
        {p.tab === 'relations' && <Relations e={e} index={index} history={history} later={later} onSelect={p.onSelect} onYear={H.setYear} />}
      </div>
    </article>
  );
}

function MoveTo({ entry, lore, onMove }: { entry: LoreEntry; lore: LoreData; onMove: (folder: string | null) => void }) {
  const paths = useMemo(() => {
    const byId = new Map(lore.folders.map((f) => [f.id, f]));
    const path = (id: string) => {
      const out: string[] = [];
      for (let f = byId.get(id), n = 0; f && n <= lore.folders.length; f = f.parent ? byId.get(f.parent) : undefined, n++) out.unshift(f.name);
      return out.join(' › ');
    };
    return lore.folders.map((f) => ({ id: f.id, path: path(f.id) })).sort((a, b) => a.path.localeCompare(b.path));
  }, [lore.folders]);
  return (
    <select
      aria-label="Move to folder"
      title={paths.length ? 'File this entry in one of your folders' : 'Make a folder with New folder first, then file entries in it'}
      value={entry.folderId ?? ''}
      onChange={(ev) => onMove(ev.target.value || null)}
    >
      <option value="">{entry.folderId ? 'Back to its own place' : 'Move to folder…'}</option>
      {paths.map((f) => (
        <option key={f.id} value={f.id}>
          {f.path}
        </option>
      ))}
    </select>
  );
}

// ---- the article ----

function Article(p: EntryViewProps & { link: LinkTarget; later: boolean }) {
  const { entry: e } = p;
  const lore = loreOf(p.world);
  const pics = e.images.map((id) => lore.images[id]).filter(Boolean);
  if (p.later) return <p className="lore-quiet">Its story begins after year {p.index.year}.</p>;
  return (
    <div className="lore-article">
      {pics[0] && (
        <figure className="lore-figure">
          <img src={pics[0].url} alt={pics[0].name || `Picture of ${e.title}`} width={pics[0].w} height={pics[0].h} />
          {pics[0].name && <figcaption>{pics[0].name}</figcaption>}
        </figure>
      )}
      {e.summary && (
        <p className="lore-summary">
          <span className="lore-label">{e.kind === 'note' || e.missing ? 'Note' : e.id.startsWith('mark:') ? 'On the map' : ['system', 'planet', 'moon', 'plane'].includes(e.kind) ? 'In the universe' : 'From the simulation'}</span> {e.summary}
        </p>
      )}
      {p.editing ? (
        <Editor {...p} />
      ) : e.body.trim() ? (
        <>
          <Markdown text={e.body} link={p.link} />
          <div className="lore-actions">
            <button type="button" onClick={() => p.onEditing(true)} title="Change the article">
              Edit article
            </button>
          </div>
        </>
      ) : (
        <div className="lore-empty-box">
          <p>Nothing written yet. Write its story here: what the simulation does not know, legends, what people say of it.</p>
          <button type="button" className="primary" onClick={() => p.onEditing(true)}>
            Write the article
          </button>
        </div>
      )}
      {e.kind === 'culture' && !e.missing && <Tongue id={e.id} year={p.index.year} onSelect={p.onSelect} known={(id) => p.index.entries.get(id)?.exists !== false} />}
      {pics.length > 1 && (
        <div className="lore-gallery" aria-label="More pictures">
          {pics.slice(1).map((im) => (
            <figure key={im.id}>
              <img src={im.url} alt={im.name || `Picture of ${e.title}`} />
              {im.name && <figcaption>{im.name}</figcaption>}
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}

/** A people's tongue, as the simulation made it: how it sounds, its root words, and the names it gave. */
function Tongue({ id, year, onSelect, known }: { id: string; year: number; onSelect: (id: string) => void; known: (id: string) => boolean }) {
  const H = useHistory();
  const h = H.history ?? H.kept;
  const lang = useMemo(() => (h && h.index[id] ? languageOf(h, id, year, 40) : null), [h, id, year]);
  // Nothing named only after the year in view.
  const names = lang ? lang.names.filter((n) => known(n.id)).slice(0, 12) : [];
  if (!h || !lang) return null;
  const tongue = (cid: string | null) => (cid && h.index[cid] ? languageName(h, cid, year) : null);
  return (
    <section className="lore-section lore-tongue" aria-labelledby="lore-tongue">
      <h3 id="lore-tongue">{lang.name.charAt(0).toUpperCase() + lang.name.slice(1)}</h3>
      <p>{lang.sound}</p>
      <dl className="lore-groups">
        <div>
          <dt>Syllables</dt>
          <dd>{lang.syllable}</dd>
        </div>
        <div>
          <dt>Sounds</dt>
          <dd>
            {lang.consonants.join(' ')} · {lang.vowels.join(' ')}
          </dd>
        </div>
        {lang.spelling.length > 0 && (
          <div>
            <dt>Spelling</dt>
            <dd>{lang.spelling.map((x) => x.charAt(0).toUpperCase() + x.slice(1)).join('. ')}.</dd>
          </div>
        )}
        {lang.parent && tongue(lang.parent) && (
          <div>
            <dt>Grew out of</dt>
            <dd>
              <button type="button" className="link" onClick={() => onSelect(lang.parent!)}>
                {tongue(lang.parent)}
              </button>
            </dd>
          </div>
        )}
        {lang.changes.length > 0 && (
          <div>
            <dt>Sound changes</dt>
            <dd>{lang.changes.join('; ')}</dd>
          </div>
        )}
        {lang.daughters.length > 0 && (
          <div>
            <dt>Gave rise to</dt>
            <dd>
              {lang.daughters.map((d, i) => (
                <span key={d}>
                  {i > 0 && ', '}
                  <button type="button" className="link" onClick={() => onSelect(d)}>
                    {tongue(d)}
                  </button>
                </span>
              ))}
            </dd>
          </div>
        )}
        <div>
          <dt>Endings</dt>
          <dd>
            {[
              `Peoples -${lang.endings.people}`,
              lang.endings.women.length ? `women ${lang.endings.women.map((x) => '-' + x).join(', ')}` : '',
              lang.endings.men.length ? `men ${lang.endings.men.map((x) => '-' + x).join(', ')}` : '',
            ].filter(Boolean).join('; ')}
          </dd>
        </div>
        {lang.words.length > 0 && (
          <div>
            <dt>Words</dt>
            <dd>
              {lang.words.slice(0, 16).map((w, i) => (
                <span key={w.word + i}>
                  {i > 0 && ', '}
                  <i>{w.word}</i> ‘{w.meaning}’
                </span>
              ))}
            </dd>
          </div>
        )}
        {names.length > 0 && (
          <div>
            <dt>Names in it</dt>
            <dd>
              {names.map((n, i) => (
                <span key={n.id}>
                  {i > 0 && ', '}
                  <button type="button" className="link" onClick={() => onSelect(n.id)}>
                    {n.name.charAt(0).toUpperCase() + n.name.slice(1)}
                  </button>{' '}
                  ‘{n.meaning}’
                </span>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}

const TOOLS: { label: string; title: string; wrap: [string, string]; line?: boolean }[] = [
  { label: 'B', title: 'Bold', wrap: ['**', '**'] },
  { label: 'I', title: 'Italic', wrap: ['*', '*'] },
  { label: 'Heading', title: 'A heading', wrap: ['## ', ''], line: true },
  { label: 'List', title: 'A list item', wrap: ['- ', ''], line: true },
  { label: 'Quote', title: 'A quotation', wrap: ['> ', ''], line: true },
  { label: '[[Link]]', title: 'A link to another entry: type its name', wrap: ['[[', ']]'] },
];

function Editor(p: EntryViewProps & { link: LinkTarget }) {
  const { entry: e, index } = p;
  const area = useRef<HTMLTextAreaElement>(null);
  const titleBox = useRef<HTMLInputElement>(null);
  const [caret, setCaret] = useState(0);
  const [pick, setPick] = useState(0);
  const [closed, setClosed] = useState(false);
  const text = e.body;
  const open = closed ? null : openLinkAt(text, caret);
  const options = useMemo(() => (open ? suggest(index, open.query, 8) : []), [open?.query, index]);
  useEffect(() => setPick(0), [open?.query]);
  // A note's title, as it was when you began to change it. Once you leave the box, links to that name follow the new one.
  const titleAtStart = useRef(e.title);
  const latest = useRef(p);
  latest.current = p;
  const settleTitle = (typed?: string) => {
    const q = latest.current;
    const was = titleAtStart.current;
    const now = (typed ?? q.entry.title).trim() || 'Untitled note';
    titleAtStart.current = now;
    let lore = loreOf(q.world);
    const r = q.entry.key ? lore.entries[q.entry.key] : undefined;
    if (r && r.title !== now) lore = withRecord(lore, q.entry.key!, r, { title: now }, new Date().toISOString()) ?? lore;
    // Only when no other entry answers to the old name, so a link meant for another is never moved.
    const other = q.index.byTitle(was);
    if (fold(was) !== fold(now) && (!other || other.id === q.entry.id)) lore = withRenamedLinks(lore, was, now);
    if (lore !== loreOf(q.world)) q.onLore(lore, `lore-title:${q.entry.key}`);
  };
  useEffect(
    () => () => {
      if (latest.current.entry.kind === 'note' && fold(titleAtStart.current) !== fold(latest.current.entry.title)) settleTitle();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // A new note starts with its title ready to type over.
  useEffect(() => {
    if (e.kind === 'note' && e.title === 'New note') titleBox.current?.select();
    else area.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setText = (t: string, c?: number) => {
    p.onEdit(e, { text: t.slice(0, LORE_LIMITS.text) }, `lore-text:${e.key}`);
    if (c !== undefined) {
      setCaret(c);
      requestAnimationFrame(() => {
        const a = area.current;
        if (a) {
          a.focus();
          a.setSelectionRange(c, c);
        }
      });
    }
  };
  const choose = (le: LoreEntry) => {
    if (!open) return;
    // A name more than one entry has is linked by id, so the link always reaches this one.
    const shared = [...index.entries.values()].some((x) => x !== le && fold(x.title) === fold(le.title));
    const done = completeLink(text, open.from, caret, shared ? `${le.id}|${le.title}` : le.title);
    setText(done.text, done.caret);
  };
  const tool = (t: (typeof TOOLS)[number]) => {
    const a = area.current;
    if (!a) return;
    const s = a.selectionStart, en = a.selectionEnd;
    if (t.line) {
      const ls = text.lastIndexOf('\n', s - 1) + 1;
      setText(text.slice(0, ls) + t.wrap[0] + text.slice(ls), s + t.wrap[0].length);
    } else {
      const inner = text.slice(s, en);
      setText(text.slice(0, s) + t.wrap[0] + inner + t.wrap[1] + text.slice(en), inner ? en + t.wrap[0].length + t.wrap[1].length : s + t.wrap[0].length);
      if (t.wrap[0] === '[[' && !inner) setClosed(false);
    }
  };
  const onKey = (ev: RKeyboardEvent<HTMLTextAreaElement>) => {
    const mod = ev.ctrlKey || ev.metaKey;
    // Undo and redo go through the world's undo history, like every other change.
    if (mod && !ev.altKey && (ev.key.toLowerCase() === 'z' || ev.key.toLowerCase() === 'y')) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.key.toLowerCase() === 'y' || ev.shiftKey) p.onRedo();
      else p.onUndo();
      return;
    }
    if (mod && ev.key.toLowerCase() === 'b') return ev.preventDefault(), tool(TOOLS[0]);
    if (mod && ev.key.toLowerCase() === 'i') return ev.preventDefault(), tool(TOOLS[1]);
    if (open && options.length) {
      if (ev.key === 'ArrowDown') return ev.preventDefault(), setPick((pick + 1) % options.length);
      if (ev.key === 'ArrowUp') return ev.preventDefault(), setPick((pick - 1 + options.length) % options.length);
      if (ev.key === 'Enter' || ev.key === 'Tab') return ev.preventDefault(), choose(options[pick]);
    }
    if (ev.key === 'Escape') {
      ev.stopPropagation();
      ev.preventDefault();
      if (open && options.length) setClosed(true);
      else p.onEditing(false);
    }
  };
  const track = () => {
    const a = area.current;
    if (a) setCaret(a.selectionStart);
  };
  return (
    <div className="lore-editor">
      {e.kind === 'note' && (
        <div className="lore-note-head">
          <label>
            <span className="lore-label">Title</span>
            <input
              ref={titleBox}
              type="text"
              value={e.title}
              maxLength={LORE_LIMITS.title}
              onChange={(ev) => p.onEdit(e, { title: ev.target.value }, `lore-title:${e.key}`)}
              onBlur={(ev) => settleTitle(ev.target.value)}
              onKeyDown={(ev) => ev.stopPropagation()}
            />
          </label>
          <label>
            <span className="lore-label">What it is</span>
            <input
              type="text"
              placeholder="Myth, order, custom…"
              value={String(e.fields.Kind ?? '')}
              maxLength={LORE_LIMITS.tag}
              onChange={(ev) => p.onEdit(e, { noteKind: ev.target.value }, `lore-kind:${e.key}`)}
              onKeyDown={(ev) => ev.stopPropagation()}
            />
          </label>
        </div>
      )}
      <div className="lore-toolbar" role="toolbar" aria-label="Formatting">
        {TOOLS.map((t) => (
          <button key={t.label} type="button" onMouseDown={(ev) => ev.preventDefault()} onClick={() => tool(t)} title={t.title} className={t.label.length === 1 ? 'lore-tool-' + t.label : ''}>
            {t.label}
          </button>
        ))}
        <span className="nv-grow" />
        <button type="button" className="primary" onClick={() => p.onEditing(false)} title="Stop editing (Esc)">
          Done
        </button>
      </div>
      <div className="lore-write">
        <textarea
          ref={area}
          value={text}
          aria-label={`Article about ${e.title}`}
          placeholder="Write in plain text. **bold**, *italic*, ## for a heading, - for a list. Type [[ to link another entry."
          role="combobox"
          aria-expanded={!!open && options.length > 0}
          aria-controls="lore-suggest"
          aria-autocomplete="list"
          aria-activedescendant={open && options.length ? `lore-suggest-${pick}` : undefined}
          onChange={(ev) => {
            setClosed(false);
            setCaret(ev.target.selectionStart);
            p.onEdit(e, { text: ev.target.value.slice(0, LORE_LIMITS.text) }, `lore-text:${e.key}`);
          }}
          onKeyDown={onKey}
          onKeyUp={track}
          onClick={track}
          onBlur={() => setTimeout(() => setClosed(true), 150)}
          onFocus={() => setClosed(false)}
        />
        {open && options.length > 0 && (
          <ul className="lore-suggest" id="lore-suggest" role="listbox" aria-label="Entries to link">
            {options.map((o, i) => (
              <li
                key={o.id}
                id={`lore-suggest-${i}`}
                role="option"
                aria-selected={i === pick}
                className={i === pick ? 'on' : ''}
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  choose(o);
                }}
              >
                <b>{o.title}</b> <small>{o.kind === 'person' && o.fields.Titles ? `${o.fields.Titles}, born ${o.from}` : KIND_WORD[o.kind]}</small>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="lore-help">
        {text.length.toLocaleString('en')} of {LORE_LIMITS.text.toLocaleString('en')} characters. Ctrl Z undoes, as everywhere.
      </p>
      <section className="lore-preview" aria-label="Preview">
        <span className="lore-label">Preview</span>
        {text.trim() ? <Markdown text={text} link={p.link} /> : <p className="lore-quiet">The article will show here as you write.</p>}
      </section>
    </div>
  );
}

// ---- the chronicle ----

/** A line of the chronicle with the names in it as links: exactly the names the event recorded, never a name inside another word. */
function Linked({ line, here, onSelect }: { line: ChronicleLine; here: string; onSelect: (id: string) => void }) {
  if (!line.parts) return <>{line.text}</>;
  return (
    <>
      {line.parts.map((p, i) =>
        p.id && p.id !== here ? (
          <button key={i} type="button" className="link" onClick={() => onSelect(p.id!)}>
            {p.text}
          </button>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

function ChronicleTab({ e, index, history, later, onSelect, onYear, onPlace }: {
  e: LoreEntry;
  index: LoreIndex;
  history: History | null;
  later: boolean;
  onSelect: (id: string) => void;
  onYear: (y: number) => void;
  onPlace: (at: { lon: number; lat: number }, year: number) => void;
}) {
  const lines = useMemo(() => index.chronicle(e.id), [index, e.id]);
  if (later) return <p className="lore-quiet">Its story begins after year {index.year}.</p>;
  if (!lines.length) {
    return (
      <p className="lore-quiet">
        {!index.hasHistory
          ? 'There is no history yet. Run history, and the events that name this will be listed here.'
          : history && history.index[e.id]
            ? `Nothing in the chronicle names it up to year ${index.year}.`
            : 'Only the things of the history have a chronicle. Link this entry to them in its article.'}
      </p>
    );
  }
  return (
    <ol className="lore-chronicle">
      {lines.map((l, i) => (
        <li key={i}>
          <button type="button" className="link lore-when" onClick={() => onYear(l.year)} title={`Go to year ${l.year}`}>
            {l.year}
          </button>
          <span>
            <Linked line={l} here={e.id} onSelect={onSelect} />
          </span>
          {l.at ? (
            <button type="button" className="lore-chron-map" onClick={() => onPlace(l.at!, l.year)} title={`Fly the map to where this happened, in year ${l.year}`}>
              Map
            </button>
          ) : (
            <span />
          )}
        </li>
      ))}
    </ol>
  );
}

// ---- relations ----

function KinButton({ c, year, onSelect }: { c: KinCard; year: number; onSelect: (id: string) => void }) {
  const dead = c.died !== null && c.died <= year;
  return (
    <button type="button" className={'lore-kin' + (dead ? ' dead' : '')} onClick={() => onSelect(c.id)}>
      <b>{c.name}</b>
      <small>
        {c.note ? `${c.note} · ` : ''}
        {dead ? `${c.born} to ${c.died}` : `born ${c.born}`}
        {dead ? ' (dead)' : ''}
      </small>
    </button>
  );
}

function Branch({ n, year, here, onSelect }: { n: TreeNode; year: number; here: string; onSelect: (id: string) => void }) {
  return (
    <li>
      <div className={'lore-dyn' + (n.id === here ? ' here' : '')}>
        <button type="button" className="link" onClick={() => onSelect(n.id)}>
          {n.name}
        </button>
        <small>
          {n.note ? ` ${n.note},` : ''} {n.died !== null ? `${n.born} to ${n.died}` : `born ${n.born}`}
        </small>
      </div>
      {n.children.length > 0 && (
        <ul>
          {n.children.map((c) => (
            <Branch key={c.id} n={c} year={year} here={here} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Relations({ e, index, history, later, onSelect, onYear }: { e: LoreEntry; index: LoreIndex; history: History | null; later: boolean; onSelect: (id: string) => void; onYear: (y: number) => void }) {
  const year = index.year;
  const groups = useMemo(() => relationGroups(index, e.id), [index, e.id]);
  if (later) return <p className="lore-quiet">Its relations begin after year {year}.</p>;
  const sim = history && history.index[e.id] ? history.index[e.id].kind : null;
  let tree: ReactNode = null;
  if (history && sim === 'person') {
    const k = kinAround(history, e.id, year, year);
    const row = (label: string, list: (KinCard | null)[]) => {
      const l = list.filter((x): x is KinCard => x !== null);
      return (
        <div className="lore-tree-row">
          <span className="lore-label">{label}</span>
          <div>{l.length ? l.map((c) => <KinButton key={c.id} c={c} year={year} onSelect={onSelect} />) : <span className="lore-quiet">None on record</span>}</div>
        </div>
      );
    };
    tree = (
      <section className="lore-section">
        <h3>Family</h3>
        {row('Parents', [k.father, k.mother])}
        {row('Brothers and sisters', k.siblings)}
        {row('Married', k.spouses)}
        {row('Children', k.children)}
      </section>
    );
  } else if (history && sim === 'family') {
    const t = dynastyTree(history, e.id, year, year);
    tree = t.root && (
      <section className="lore-section">
        <h3>
          The house <small className="lore-quiet">{t.count} people, {t.generations} generations</small>
        </h3>
        <ul className="lore-dynasty">
          <Branch n={t.root} year={year} here="" onSelect={onSelect} />
        </ul>
      </section>
    );
  } else if (history && sim === 'state') {
    const rulers = rulersOf(history, e.id).filter((r) => r.from <= year);
    tree = rulers.length > 0 && (
      <section className="lore-section">
        <h3>Rulers to year {year}</h3>
        <ol className="lore-rulers">
          {rulers.map((r, i) => (
            <li key={i}>
              <button type="button" className="link lore-when" onClick={() => onYear(r.from)} title={`Go to year ${r.from}`}>
                {r.from}
              </button>
              <span>
                {r.title}{' '}
                <button type="button" className="link" onClick={() => onSelect(r.id)}>
                  {nameOf(history, r.id, year)}
                </button>
                {r.to !== null && r.to <= year ? <small className="lore-quiet"> to {r.to}</small> : null}
              </span>
            </li>
          ))}
        </ol>
      </section>
    );
  }
  return (
    <div className="lore-relations">
      {tree}
      {groups.length ? (
        <section className="lore-section">
          <h3>In year {year}</h3>
          <dl className="lore-groups">
            {groups.map((g) => (
              <div key={g.label}>
                <dt>{g.label}</dt>
                <dd>
                  {g.items.slice(0, 40).map((x, i) => (
                    <span key={x.id}>
                      {i > 0 && ', '}
                      <button type="button" className="link" onClick={() => onSelect(x.id)}>
                        {x.title}
                      </button>
                      {x.since !== null && x.since > (e.from ?? -Infinity) ? <small className="lore-quiet"> since {x.since}</small> : null}
                    </span>
                  ))}
                  {g.items.length > 40 && <span className="lore-quiet"> and {g.items.length - 40} more</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ) : (
        !tree && (
          <p className="lore-quiet">
            {index.hasHistory || !e.id.includes(':') ? 'No relations in this year. Link it to other entries by writing [[their names]] in its article.' : 'Run history to see its relations.'}
          </p>
        )
      )}
    </div>
  );
}

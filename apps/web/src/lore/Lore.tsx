/**
 * The Lore workspace: the encyclopaedia as a wiki. Folders and search on the left, the entry in the middle
 * (its article, its chronicle and its relations), its fields, tags, pictures, backlinks and a small map of where
 * it is on the right. It follows the time bar: titles, fields and relations are those of the year in view.
 *
 * ## Slots for the world graph and the AI help
 *
 * The centre has a view switch, "Entry | Graph", and the right column has tabs, "Details" first. Both take
 * other views without changes here:
 *
 * ```tsx
 * <Lore
 *   …
 *   graph={(p) => <WorldGraph {...p} />}                        // the centre's "Graph" view; the switch is disabled without it
 *   sideTabs={[{ id: 'ai', label: 'AI', render: (p) => <AiPanel {...p} /> }]}   // more tabs beside "Details"
 * />
 * ```
 *
 * Each render gets `LoreSlotProps`: the index for the year in view (`LoreIndex`, see `./types`), the selected
 * entry's id, `onSelect` to open another entry (the selection is shared with the map and the Narrative), the year
 * and `onYear` to move the time bar, and `onWorld` to change the world file through the undo history.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import {
  addFolder, addNote, deleteFolder, loreOf, moveFolder, renameFolder, withLore, withRecord, blankRecord, isBodyScoped, currentBody, LORE_LIMITS,
  type Lore as LoreData, type WorldFile,
} from '@fantasim/core';
import { useHistory } from '../history/useHistory';
import { isTyping } from '../keys';
import { EntryView } from './Entry';
import { SidePanel } from './Side';
import { KIND_WORD, begunBy, buildLoreIndex } from './index';
import { allTags, emptyQuery, folderTree, parseQuery, search, withEdit, type FolderNode } from './model';
import type { EntryKind, LoreEntry, LoreIndex } from './types';
import { WorldGraph } from '../graph/WorldGraph';
import type { ColourBy } from '../graph/model';
import { AiPanel } from '../ai/AiPanel';
import './lore.css';

export interface LoreSlotProps {
  index: LoreIndex;
  selected: string | null;
  onSelect: (id: string | null) => void;
  year: number;
  onYear: (year: number) => void;
  world: WorldFile;
  onWorld: (world: WorldFile, tag?: string) => void;
}

export interface LoreProps {
  world: WorldFile;
  /** Change the world: one undo step, or merged into the last change with the same tag (typing). */
  onWorld: (world: WorldFile, tag?: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  /** The open entry, shared with the other workspaces. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Show an entry on the map (switches to the Map workspace). */
  onOpenInMap: (entry: LoreEntry) => void;
  say: (text: string, bad?: boolean) => void;
  /** Changes each time "/" asks for the search box. */
  searchFocus: number;
  /** Changes each time another workspace asks to show the selected entry (Open in Lore): the middle then shows the entry, not the graph. */
  showEntry?: number;
  /** The centre's "Graph" view, when there is one. */
  graph?: (p: LoreSlotProps) => ReactNode;
  /** More tabs for the right column, after "Details". */
  sideTabs?: { id: string; label: string; title?: string; render: (p: LoreSlotProps) => ReactNode }[];
}

interface Prefs {
  tree: boolean;
  side: boolean;
  /** Entries that begin after the year in view: shown greyed, or hidden. */
  later: 'grey' | 'hide';
  tab: 'article' | 'chronicle' | 'relations';
  view: 'entry' | 'graph';
  sideTab: string;
  colourBy: ColourBy;
  depth: 1 | 2;
}
const PREFS_KEY = 'fantasim.lore.v1';
const DEFAULT_PREFS: Prefs = { tree: true, side: true, later: 'grey', tab: 'article', view: 'entry', sideTab: 'details', colourBy: 'kind', depth: 1 };
function loadPrefs(): Prefs {
  try {
    const p = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') } as Prefs;
    return {
      tree: p.tree !== false, side: p.side !== false, later: p.later === 'hide' ? 'hide' : 'grey',
      tab: (['article', 'chronicle', 'relations'] as const).includes(p.tab) ? p.tab : 'article', view: p.view === 'graph' ? 'graph' : 'entry',
      sideTab: typeof p.sideTab === 'string' ? p.sideTab : 'details',
      colourBy: (['kind', 'folder', 'tag', 'culture', 'state'] as const).includes(p.colourBy) ? p.colourBy : 'kind',
      depth: p.depth === 2 ? 2 : 1,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

const now = () => new Date().toISOString();
/** The last press of "/" the search box answered. */
let searchHandled = 0;
/** The last Open in Lore the middle answered. */
let entryHandled = 0;
const FOLDER_SHOWN = 150;

export function Lore(props: LoreProps) {
  const { world, onWorld, selected, onSelect, say } = props;
  const H = useHistory();
  const history = H.history ?? H.kept;
  const year = H.year;
  const index = useMemo(() => buildLoreIndex(world, history, year), [world, history, year, history?.year]);
  const lore = loreOf(world);
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const setPrefs = useCallback((patch: Partial<Prefs>) => setPrefsState((p) => {
    const next = { ...p, ...patch };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // A private window may refuse: the layout then lasts for the visit.
    }
    return next;
  }), []);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<EntryKind | ''>('');
  const searchBox = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);

  // "/" from anywhere brings the search box.
  const wantSearch = useRef(false);
  useEffect(() => {
    // Only a new press: coming back to Lore later does not take the focus again.
    if (props.searchFocus === searchHandled) return;
    searchHandled = props.searchFocus;
    wantSearch.current = true;
    setPrefs({ tree: true });
  }, [props.searchFocus, setPrefs]);
  // Open in Lore shows the entry itself, even when the graph was on show.
  useEffect(() => {
    if (props.showEntry === undefined || props.showEntry === entryHandled) return;
    entryHandled = props.showEntry;
    setPrefs({ view: 'entry' });
  }, [props.showEntry, setPrefs]);
  // The box may only be there after the folded column has opened, so the focus waits for it.
  useEffect(() => {
    if (!wantSearch.current || !searchBox.current) return;
    wantSearch.current = false;
    searchBox.current.focus();
    searchBox.current.select();
  });
  // [ and ] fold the folders and the right column.
  const prefsNow = useRef(prefs);
  prefsNow.current = prefs;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target as Element)) return;
      if (e.key === '[') setPrefs({ tree: !prefsNow.current.tree });
      else if (e.key === ']') setPrefs({ side: !prefsNow.current.side });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setPrefs]);

  const entry = selected ? (index.entries.get(selected) ?? null) : null;
  const hideLater = prefs.later === 'hide';

  // ---- changes to the world's lore ----
  const body = currentBody(world);
  const setLore = useCallback((next: LoreData | null, tag?: string, full?: string) => {
    if (!next) return say(full ?? `The encyclopaedia is full: it keeps at most ${LORE_LIMITS.entries} entries of yours.`, true);
    onWorld(withLore(world, next), tag);
  }, [world, onWorld, say]);
  const edit = useCallback((e: LoreEntry, patch: Parameters<typeof withRecord>[3], tag?: string) => {
    const key = e.key!;
    const base = blankRecord(e.id, e.title, now(), isBodyScoped(e.id) ? body.id : null);
    // The name it has now is kept with what you wrote, so the entry can be listed when its thing is not on hand.
    const title = e.kind === 'note' || e.missing ? undefined : e.title;
    // Emptied of everything you wrote, a record of a thing on hand is dropped; one not on hand stays until you delete it.
    setLore(withEdit(loreOf(world), key, base, title !== undefined ? { title, ...patch } : patch, now(), !e.missing && e.kind !== 'note'), tag);
  }, [world, body.id, setLore]);

  const newNote = (folder: string | null = null) => {
    const made = addNote(lore, 'New note', now(), folder);
    if (!made) return setLore(null);
    setLore(made.lore);
    onSelect(made.id);
    setPrefs({ view: 'entry', tab: 'article' });
    setEditing(made.id);
  };
  const [renaming, setRenaming] = useState<string | null>(null);
  const newFolder = (parent: string | null = null) => {
    const made = addFolder(lore, 'New folder', parent);
    if (!made) return say(`There can be at most ${LORE_LIMITS.folders} folders.`, true);
    setLore(made.lore);
    setRenaming(made.id);
  };

  const slot: LoreSlotProps = { index, selected, onSelect, year, onYear: H.setYear, world, onWorld };

  // ---- the world graph and the AI help, built in unless the caller brings its own ----
  const openEntry = (id: string) => {
    onSelect(id);
    setPrefs({ view: 'entry' });
  };
  const graph = props.graph ?? ((p: LoreSlotProps) => (
    <WorldGraph index={p.index} selected={p.selected} onSelect={p.onSelect} onOpen={openEntry} colourBy={prefs.colourBy} onColourBy={(colourBy) => setPrefs({ colourBy })} />
  ));
  const languageOf = (cultureId: string) => {
    const at = history?.index[cultureId];
    return at && at.kind === 'culture' ? history!.cultures[at.idx].lang : null;
  };
  const builtInTabs: NonNullable<LoreProps['sideTabs']> = [
    {
      id: 'local', label: 'Graph', title: 'The open entry and its neighbours, one or two steps out',
      render: (p) => p.selected && p.index.entries.has(p.selected) ? (
        <div className="lore-local-graph">
          <div className="seg" role="group" aria-label="Steps out">
            {([1, 2] as const).map((d) => (
              <button key={d} type="button" className={prefs.depth === d ? 'on' : ''} aria-pressed={prefs.depth === d} onClick={() => setPrefs({ depth: d })}>{d === 1 ? 'One step' : 'Two steps'}</button>
            ))}
          </div>
          <WorldGraph index={p.index} selected={p.selected} onSelect={p.onSelect} onOpen={openEntry} focus={p.selected} depth={prefs.depth} compact colourBy={prefs.colourBy} />
        </div>
      ) : <p className="lore-hint">Open an entry to see its neighbours here.</p>,
    },
    {
      id: 'ai', label: 'AI', title: 'Ask the lore, review, rewrite, draft, names and fields, with your own key',
      render: (p) => (
        <AiPanel
          index={p.index}
          selectedId={p.selected}
          onOpen={openEntry}
          languageOf={history ? languageOf : undefined}
          onApplyText={(text) => {
            if (entry) edit(entry, { text });
            say('The rewrite is in the article. Undo brings the old text back.');
          }}
          onCreateDraft={(d) => {
            const made = addNote(lore, d.title, now());
            if (!made) return setLore(null);
            const r = made.lore.entries[made.id];
            const next = withRecord(made.lore, made.id, r, { text: d.body, noteKind: d.kind, tags: ['draft'] }, now());
            setLore(next);
            onSelect(made.id);
            setPrefs({ view: 'entry', tab: 'article' });
            say(`Saved the draft “${d.title}” as a note tagged draft.`);
          }}
          onAcceptFields={(id, accepted) => {
            const e = index.entries.get(id);
            if (!e) return;
            const fields: Record<string, string> = { ...(lore.entries[e.key!]?.fields ?? {}) };
            let noteKind: string | undefined;
            for (const a of accepted) {
              if (a.what === 'kind') { noteKind = a.value; continue; }
              const name = a.what === 'from' ? 'from' : a.what === 'to' ? 'to' : a.name;
              const target = a.target ? index.entries.get(a.target) : null;
              fields[name] = target ? `[[${target.id}|${target.title}]]` : a.value;
            }
            edit(e, e.kind === 'note' && noteKind ? { fields, noteKind } : { fields });
            say(`Added ${accepted.length === 1 ? 'one field' : accepted.length + ' fields'} to “${e.title}”.`);
          }}
        />
      ),
    },
  ];
  const q = useMemo(() => {
    const parsed = parseQuery(query);
    if (kind) parsed.kinds.push(kind);
    return parsed;
  }, [query, kind]);
  const results = useMemo(() => (emptyQuery(q) ? null : search(index, q, hideLater)), [index, q, hideLater]);
  const tags = useMemo(() => allTags(index).slice(0, 12), [index]);
  const kindsHere = useMemo(() => {
    const s = new Set<EntryKind>();
    for (const e of index.entries.values()) s.add(e.kind);
    return (Object.keys(KIND_WORD) as EntryKind[]).filter((k) => s.has(k));
  }, [index]);

  const cls = `lore${prefs.tree ? '' : ' no-tree'}${prefs.side ? '' : ' no-side'}`;
  return (
    <div className={cls}>
      {prefs.tree ? (
        <nav className="lore-tree" aria-label="Encyclopaedia folders and search">
          <div className="lore-tree-head">
            <div className="lore-search">
              <input
                ref={searchBox}
                id="lore-search"
                type="search"
                value={query}
                placeholder="Search the lore"
                aria-label="Search the encyclopaedia"
                aria-describedby="lore-search-help"
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    if (query) setQuery('');
                    else e.currentTarget.blur();
                  } else if (e.key === 'Enter' && results?.[0]) onSelect(results[0].id);
                }}
              />
              <button type="button" className="lore-fold" onClick={() => setPrefs({ tree: false })} title="Hide the folders ([)" aria-label="Hide the folders">
                ‹
              </button>
            </div>
            <p id="lore-search-help" className="lore-help">
              Try <code>tag:hero</code>, <code>type:person</code>, <code>born:120</code> or <code>year:300</code>. Press / to search from anywhere.
            </p>
            <div className="lore-filters">
              <select aria-label="Kind of entry" value={kind} onChange={(e) => setKind(e.target.value as EntryKind | '')}>
                <option value="">Every kind</option>
                {kindsHere.map((k) => (
                  <option key={k} value={k}>
                    {KIND_WORD[k]}
                  </option>
                ))}
              </select>
              <select className="lore-later" aria-label="Entries that begin later" value={prefs.later} onChange={(e) => setPrefs({ later: e.target.value as Prefs['later'] })} title="Entries that begin after the year on the time bar">
                <option value="grey">Later ones greyed</option>
                <option value="hide">Later ones hidden</option>
              </select>
            </div>
            {tags.length > 0 && (
              <div className="lore-tags" aria-label="Tags in use">
                {tags.map((t) => (
                  <button key={t.tag} type="button" className="lore-chip" onClick={() => setQuery(`tag:${t.tag.includes(' ') ? `"${t.tag}"` : t.tag}`)} title={`Entries tagged ${t.tag}`}>
                    #{t.tag} <small>{t.count}</small>
                  </button>
                ))}
              </div>
            )}
            <div className="lore-new">
              <button type="button" onClick={() => newNote(entry?.folderId ?? null)} title="Write a note about anything: a myth, an order, a custom">
                New note
              </button>
              <button type="button" onClick={() => newFolder(null)} title="A folder of your own, to file entries in">
                New folder
              </button>
            </div>
          </div>
          {!index.hasHistory && (
            <div className="lore-nohistory">
              <p>Run history to fill the encyclopaedia with the places, realms, peoples and people of {body.name}.</p>
              <button type="button" className="primary" disabled={!H.canRun || H.running} onClick={H.run} title={H.canRun ? 'Work out the history of this planet' : 'The planet’s cells are still being built'}>
                {H.running ? 'Running…' : 'Run history'}
              </button>
            </div>
          )}
          <div className="lore-tree-scroll">
            {results ? (
              <Results results={results} selected={selected} year={year} onSelect={onSelect} />
            ) : (
              <Tree
                index={index}
                lore={lore}
                selected={selected}
                hideLater={hideLater}
                onSelect={onSelect}
                renaming={renaming}
                setRenaming={setRenaming}
                onLore={setLore}
                onMove={(id, folder) => {
                  const e = index.entries.get(id);
                  if (e) edit(e, { folder }, undefined);
                }}
                onNewNote={newNote}
                onNewFolder={newFolder}
              />
            )}
          </div>
        </nav>
      ) : (
        <button type="button" className="lore-unfold left" onClick={() => setPrefs({ tree: true })} title="Show the folders ([)">
          <span>Folders</span>
        </button>
      )}

      <main className="lore-centre">
        <div className="lore-viewbar">
          <div className="seg" role="group" aria-label="What the middle shows">
            <button type="button" className={prefs.view === 'entry' ? 'on' : ''} aria-pressed={prefs.view === 'entry'} onClick={() => setPrefs({ view: 'entry' })}>
              Entry
            </button>
            <button
              type="button"
              className={prefs.view === 'graph' ? 'on' : ''}
              aria-pressed={prefs.view === 'graph'}
              onClick={() => setPrefs({ view: 'graph' })}
              title="The world as a graph of links"
            >
              Graph
            </button>
          </div>
          {index.hasHistory && <span className="lore-year">Year {year}</span>}
        </div>
        {prefs.view === 'graph' ? (
          <div className="lore-graph-slot">{graph(slot)}</div>
        ) : entry ? (
          <EntryView
            key={entry.id}
            entry={entry}
            index={index}
            world={world}
            tab={prefs.tab}
            onTab={(tab) => setPrefs({ tab })}
            editing={editing === entry.id}
            onEditing={(on) => setEditing(on ? entry.id : null)}
            onSelect={onSelect}
            onEdit={edit}
            onLore={setLore}
            onOpenInMap={props.onOpenInMap}
            onUndo={props.onUndo}
            onRedo={props.onRedo}
            say={say}
          />
        ) : (
          <div className="lore-empty">
            <h2>The encyclopaedia of {world.name}</h2>
            <p>
              Pick an entry from the folders on the left, or search for one. Every place, realm, people, faith, person and house of the history has an entry, and so does
              every planet, moon and mark on your maps.
            </p>
            <p>
              Write a <b>New note</b> for anything else: a myth, an order of knights, a custom. Link entries by writing their names in double brackets, like{' '}
              <code>[[Name]]</code>.
            </p>
            {!index.hasHistory && <p>There is no history yet, so only your maps and notes are here. Run history to fill it.</p>}
            {selected && !entry && <p>The entry that was open is not in this world any more.</p>}
          </div>
        )}
      </main>

      {prefs.side ? (
        <SidePanel
          entry={entry}
          index={index}
          world={world}
          tab={prefs.sideTab}
          onTab={(sideTab) => setPrefs({ sideTab })}
          extra={[...builtInTabs, ...(props.sideTabs ?? [])]}
          slot={slot}
          onSelect={onSelect}
          onEdit={edit}
          onLore={setLore}
          onFold={() => setPrefs({ side: false })}
          onOpenInMap={props.onOpenInMap}
          say={say}
        />
      ) : (
        <button type="button" className="lore-unfold right" onClick={() => setPrefs({ side: true })} title="Show the details (])">
          <span>Details</span>
        </button>
      )}
    </div>
  );
}

function Results({ results, selected, year, onSelect }: { results: LoreEntry[]; selected: string | null; year: number; onSelect: (id: string) => void }) {
  if (!results.length) return <p className="lore-help lore-pad">Nothing matches. Check the spelling, or take a filter off.</p>;
  return (
    <>
      <p className="lore-help lore-pad">
        {results.length >= 300 ? 'The first 300 matches' : `${results.length} ${results.length === 1 ? 'match' : 'matches'}`}
      </p>
      <ul className="lore-list">
        {results.map((e) => (
          <li key={e.id}>
            <EntryRow e={e} selected={selected === e.id} year={year} onSelect={onSelect} showKind />
          </li>
        ))}
      </ul>
    </>
  );
}

function EntryRow({ e, selected, year, onSelect, showKind }: { e: LoreEntry; selected: boolean; year: number; onSelect: (id: string) => void; showKind?: boolean }) {
  const later = !begunBy(e, year);
  return (
    <button
      type="button"
      className={'lore-row' + (selected ? ' on' : '') + (later ? ' later' : '') + (e.missing ? ' missing' : '')}
      aria-current={selected ? 'true' : undefined}
      onClick={() => onSelect(e.id)}
      draggable
      onDragStart={(ev) => {
        ev.dataTransfer.setData('text/x-lore-entry', e.id);
        ev.dataTransfer.effectAllowed = 'move';
      }}
      title={later ? `${e.title}: not yet in the world in year ${year}` : e.title}
    >
      <span className="lore-row-title">{e.title}</span>
      {later && <small>later</small>}
      {e.missing && <small>not on hand</small>}
      {e.authored && !later && <small aria-label="You wrote in this entry">✎</small>}
      {showKind && <small>{KIND_WORD[e.kind]}</small>}
    </button>
  );
}

interface TreeProps {
  index: LoreIndex;
  lore: LoreData;
  selected: string | null;
  hideLater: boolean;
  onSelect: (id: string) => void;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  onLore: (lore: LoreData, tag?: string) => void;
  onMove: (entryId: string, folder: string | null) => void;
  onNewNote: (folder: string | null) => void;
  onNewFolder: (parent: string | null) => void;
}

function Tree(p: TreeProps) {
  const { index } = p;
  const shown = useMemo(() => (p.hideLater ? [...index.entries.values()].filter((e) => begunBy(e, index.year)) : index.entries.values()), [index, p.hideLater]);
  const root = useMemo(() => folderTree(shown, p.lore), [shown, p.lore]);
  const [open, setOpen] = useState<Set<string>>(() => new Set(['Notes']));
  // The folders above the open entry open with it.
  const sel = p.selected ? index.entries.get(p.selected) : null;
  const selPath = sel ? sel.folder.join('/') : '';
  useEffect(() => {
    if (!selPath) return;
    setOpen((o) => {
      const parts = selPath.split('/');
      const keys = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
      if (keys.every((k) => o.has(k))) return o;
      const n = new Set(o);
      for (const k of keys) n.add(k);
      return n;
    });
  }, [selPath]);
  // A folder being named is shown: the folders above it open, so its name box is in sight.
  const naming = p.renaming;
  const folders = p.lore.folders;
  useEffect(() => {
    if (!naming) return;
    const byId = new Map(folders.map((f) => [f.id, f]));
    const names: string[] = [];
    for (let f = byId.get(naming), n = 0; f && n <= folders.length; f = f.parent ? byId.get(f.parent) : undefined, n++) names.unshift(f.name);
    const keys = names.slice(0, -1).map((_, i) => names.slice(0, i + 1).join('/'));
    setOpen((o) => {
      if (keys.every((k) => o.has(k))) return o;
      const n = new Set(o);
      for (const k of keys) n.add(k);
      return n;
    });
  }, [naming, folders]);
  useEffect(() => {
    if (!naming) return;
    requestAnimationFrame(() => document.querySelector('.lore-folder-edit input')?.scrollIntoView({ block: 'nearest' }));
  }, [naming, open]);
  useEffect(() => {
    if (!p.selected) return;
    const el = document.querySelector('.lore-tree .lore-row.on');
    el?.scrollIntoView({ block: 'nearest' });
  }, [p.selected, open]);
  const toggle = (key: string) => setOpen((o) => {
    const n = new Set(o);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
  if (!root.folders.length && !root.entries.length) return <p className="lore-help lore-pad">Nothing here yet. Write a New note, or run history.</p>;
  return (
    <ul className="lore-folders" role="tree" aria-label="Folders">
      {root.folders.map((f) => (
        <Folder key={f.key} node={f} depth={0} open={open} toggle={toggle} {...p} />
      ))}
      {root.entries.map((e) => (
        <li key={e.id} role="treeitem" aria-selected={p.selected === e.id}>
          <EntryRow e={e} selected={p.selected === e.id} year={index.year} onSelect={p.onSelect} />
        </li>
      ))}
    </ul>
  );
}

function Folder({ node, depth, open, toggle, ...p }: TreeProps & { node: FolderNode; depth: number; open: Set<string>; toggle: (key: string) => void }) {
  const isOpen = open.has(node.key);
  const [all, setAll] = useState(false);
  const [menu, setMenu] = useState(false);
  const [over, setOver] = useState(false);
  const mine = node.folderId;
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const away = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMenu(false);
      }
    };
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc, true);
    };
  }, [menu]);
  const drop = mine
    ? {
        onDragOver: (e: DragEvent) => {
          if (e.dataTransfer.types.includes('text/x-lore-entry') || e.dataTransfer.types.includes('text/x-lore-folder')) {
            e.preventDefault();
            setOver(true);
          }
        },
        onDragLeave: () => setOver(false),
        onDrop: (e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          const id = e.dataTransfer.getData('text/x-lore-entry');
          const f = e.dataTransfer.getData('text/x-lore-folder');
          if (id) p.onMove(id, mine);
          else if (f && f !== mine) p.onLore(moveFolder(p.lore, f, mine));
        },
      }
    : {};
  const entries = all ? node.entries : node.entries.slice(0, FOLDER_SHOWN);
  return (
    <li role="treeitem" aria-expanded={isOpen} aria-selected={false}>
      <div className={'lore-folder' + (over ? ' over' : '') + (mine ? ' mine' : '')} style={{ paddingLeft: 4 + depth * 14 }} {...drop}>
        {p.renaming === mine && mine ? (
          <FolderName
            name={node.name}
            onDone={(name) => {
              if (name !== null) p.onLore(renameFolder(p.lore, mine, name));
              p.setRenaming(null);
            }}
          />
        ) : (
          <button
            type="button"
            className="lore-folder-btn"
            onClick={() => toggle(node.key)}
            draggable={!!mine}
            onDragStart={(e) => {
              if (!mine) return;
              e.dataTransfer.setData('text/x-lore-folder', mine);
              e.dataTransfer.effectAllowed = 'move';
            }}
            title={mine ? `${node.name}: your folder. Drag entries here to file them.` : node.name}
          >
            <span aria-hidden="true" className="lore-caret">{isOpen ? '▾' : '▸'}</span>
            <span className="lore-folder-name">{node.name}</span>
            <small>{node.count}</small>
          </button>
        )}
        {mine && (
          <div className="lore-menu-wrap" ref={menuRef}>
            <button type="button" className="lore-menu-btn" aria-haspopup="menu" aria-expanded={menu} aria-label={`Folder ${node.name}: more`} onClick={() => setMenu(!menu)} title="Rename, add or delete">
              ⋯
            </button>
            {menu && (
              <div className="lore-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => (setMenu(false), p.setRenaming(mine))}>
                  Rename
                </button>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), p.onNewNote(mine))}>
                  New note here
                </button>
                <button type="button" role="menuitem" onClick={() => (setMenu(false), p.onNewFolder(mine))}>
                  New folder inside
                </button>
                {p.lore.folders.find((f) => f.id === mine)?.parent && (
                  <button type="button" role="menuitem" onClick={() => (setMenu(false), p.onLore(moveFolder(p.lore, mine, null)))}>
                    Move to the top
                  </button>
                )}
                <button type="button" role="menuitem" className="danger" onClick={() => (setMenu(false), p.onLore(deleteFolder(p.lore, mine)))} title="The entries in it move up a level; none is deleted">
                  Delete folder
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      {isOpen && (
        <ul role="group">
          {node.folders.map((f) => (
            <Folder key={f.key} node={f} depth={depth + 1} open={open} toggle={toggle} {...p} />
          ))}
          {entries.map((e) => (
            <li key={e.id} role="treeitem" aria-selected={p.selected === e.id} style={{ paddingLeft: 18 + depth * 14 }}>
              <EntryRow e={e} selected={p.selected === e.id} year={p.index.year} onSelect={p.onSelect} showKind={!!mine} />
            </li>
          ))}
          {!all && node.entries.length > FOLDER_SHOWN && (
            <li style={{ paddingLeft: 18 + depth * 14 }}>
              <button type="button" className="lore-more" onClick={() => setAll(true)}>
                Show all {node.entries.length}
              </button>
            </li>
          )}
          {mine && !node.count && (
            <li className="lore-help" style={{ paddingLeft: 18 + depth * 14 }}>
              Empty. Drag entries here, or use Move to folder on an entry.
            </li>
          )}
        </ul>
      )}
    </li>
  );
}

function FolderName({ name, onDone: done }: { name: string; onDone: (name: string | null) => void }) {
  const [text, setText] = useState(name);
  const finished = useRef(false);
  const onDone = (v: string | null) => {
    if (finished.current) return;
    finished.current = true;
    done(v);
  };
  return (
    <form
      className="lore-folder-edit"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(text.trim() || null);
      }}
    >
      <input
        type="text"
        autoFocus
        value={text}
        aria-label="Folder name"
        maxLength={LORE_LIMITS.title}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => onDone(text.trim() || null)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Escape') onDone(null);
        }}
      />
    </form>
  );
}


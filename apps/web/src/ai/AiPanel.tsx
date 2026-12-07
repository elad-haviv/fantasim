/**
 * The AI help panel: optional tools that use the writer's own Anthropic key.
 *
 * Props
 * - `index`        The encyclopaedia index. The AI reads entries only through it.
 * - `selectedId`   The entry open in the editor, or null. Review, Draft (from facts) and Fields use it.
 * - `passage`      Optional. Text selected in the editor, offered to Writing help.
 * - `onApplyText`  Optional. Called with a rewrite the writer chose to use. The panel never edits
 *                  anything itself; without this prop the rewrite can only be copied.
 * - `onCreateDraft` Optional. Called with a draft entry the writer chose to keep (marked as a draft).
 * - `onAcceptFields` Optional. Called with the entry id and the proposals the writer accepted.
 * - `onOpen`       Optional. Called with an entry id when a cited source is clicked.
 * - `languageOf`   Optional. A culture's generated language (from the history), for Names. Without
 *                  it the Names tab is hidden.
 * - `fetch`        Optional. A fetch to call the API with (the harness passes a fake responder).
 * - `tab`, `onTab` Optional. Control the open tab from outside.
 *
 * Every claim about the lore is shown with its quote and whether the quote was found in the entry
 * word for word; anything without a found quote is labelled opinion or improvised. The key and the
 * model are kept in this browser's local storage only.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Language } from '@fantasim/sim';
import type { LoreIndex } from '../lore/types';
import { AiError } from './client';
import { MODELS, formatCost, loadKey, loadModel, maskKey, modelInfo, saveKey, saveModel } from './models';
import type { Source } from './retrieve';
import {
  NAME_KINDS, REWRITE_MODES, askLore, draftEntry, namesWithoutModel, proposeFields, reviewEntry, rewritePassage, suggestNames,
  type AnswerPart, type Conn, type Draft, type NameIdea, type NameKind, type Proposal, type Ran, type ReviewNote, type Rewrite, type RewriteMode,
} from './tasks';
import './ai.css';

export type AiTab = 'ask' | 'review' | 'write' | 'draft' | 'names' | 'fields' | 'settings';

export interface AiPanelProps {
  index: LoreIndex;
  selectedId: string | null;
  passage?: string;
  onApplyText?(text: string): void;
  onCreateDraft?(draft: Draft): void;
  onAcceptFields?(id: string, accepted: Proposal[]): void;
  onOpen?(id: string): void;
  languageOf?(cultureId: string): Language | null;
  fetch?: typeof globalThis.fetch;
  tab?: AiTab;
  onTab?(tab: AiTab): void;
}

const TABS: { id: AiTab; label: string }[] = [
  { id: 'ask', label: 'Ask' }, { id: 'review', label: 'Review' }, { id: 'write', label: 'Rewrite' }, { id: 'draft', label: 'Draft' },
  { id: 'names', label: 'Names' }, { id: 'fields', label: 'Fields' }, { id: 'settings', label: 'Settings' },
];

type CallInfo = Ran<unknown>['call'] & {} | null;

export function AiPanel(p: AiPanelProps) {
  const [ownTab, setOwnTab] = useState<AiTab>(p.tab ?? 'ask');
  const tab = p.tab ?? ownTab;
  const setTab = (t: AiTab) => { setOwnTab(t); p.onTab?.(t); };
  const [key, setKey] = useState(loadKey);
  const [model, setModel] = useState(loadModel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<{ call: CallInfo; read: Ran<unknown>['read'] } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const selected = p.selectedId ? p.index.entries.get(p.selectedId) ?? null : null;
  const tabs = TABS.filter((t) => t.id !== 'names' || p.languageOf);

  /** Run a task with the shared busy, error and usage handling. */
  async function run<T>(f: (c: Conn) => Promise<Ran<T>>, done: (r: T) => void) {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setBusy(true);
    setError(null);
    try {
      const r = await f({ key, model, fetch: p.fetch, signal: ac.signal });
      done(r.result);
      setLast({ call: r.call, read: r.read });
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof AiError || e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      if (abort.current === ac) { setBusy(false); abort.current = null; }
    }
  }
  const stop = () => { abort.current?.abort(); setBusy(false); setError('Stopped.'); };
  useEffect(() => () => abort.current?.abort(), []);

  const needKey = !key && tab !== 'settings' && tab !== 'names';
  const shared = { index: p.index, run, busy, onOpen: p.onOpen };

  return (
    <section className="ai" aria-label="AI help">
      <div className="ai-tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      <div className="ai-body" role="tabpanel">
        {needKey && (
          <p className="ai-note">
            The AI help is optional and uses your own Anthropic key. <button type="button" className="ai-link" onClick={() => setTab('settings')}>Add a key</button>
          </p>
        )}
        {/* Every tab stays mounted, so a question or a result is still there when you come back to it. */}
        <div hidden={tab !== 'ask'}><AskTab {...shared} /></div>
        <div hidden={tab !== 'review'}><ReviewTab {...shared} id={p.selectedId} title={selected?.title ?? null} /></div>
        <div hidden={tab !== 'write'}><WriteTab {...shared} passage={p.passage ?? selected?.body ?? ''} entryId={p.selectedId} onApply={p.onApplyText} /></div>
        <div hidden={tab !== 'draft'}><DraftTab {...shared} id={p.selectedId} title={selected?.title ?? null} onKeep={p.onCreateDraft} /></div>
        {p.languageOf && <div hidden={tab !== 'names'}><NamesTab {...shared} languageOf={p.languageOf} hasKey={!!key} selectedId={p.selectedId} /></div>}
        <div hidden={tab !== 'fields'}><FieldsTab {...shared} id={p.selectedId} title={selected?.title ?? null} hasBody={!!selected?.body.trim()} onAccept={p.onAcceptFields} /></div>
        {tab === 'settings' && (
          <Settings
            keyValue={key} model={model}
            onKey={(k) => { saveKey(k); setKey(k.trim()); }}
            onModel={(m) => { saveModel(m); setModel(m); }}
          />
        )}
        {busy && (
          <div className="ai-busy" role="status">
            <span className="ai-spinner" aria-hidden="true" /> Working… <button type="button" onClick={stop}>Stop</button>
          </div>
        )}
        {error && <p className="ai-error" role="alert">{error}</p>}
        {last?.call && tab !== 'settings' && (
          <p className="ai-usage">
            Used {last.call.usage.input.toLocaleString()} tokens in and {last.call.usage.output.toLocaleString()} out
            {last.call.usage.cacheRead ? ` (${last.call.usage.cacheRead.toLocaleString()} from cache)` : ''}, {formatCost(last.call.cost)} with {modelInfo(last.call.model).label}.
            {last.read.length > 0 && ` Read ${last.read.length} ${last.read.length === 1 ? 'entry' : 'entries'}.`}
          </p>
        )}
      </div>
    </section>
  );
}

// ---- pieces ----

type Run = <T>(f: (c: Conn) => Promise<Ran<T>>, done: (r: T) => void) => Promise<void>;
interface Shared { index: LoreIndex; run: Run; busy: boolean; onOpen?(id: string): void; }

const BADGE: Record<string, { label: string; cls: string; help: string }> = {
  quoted: { label: 'From the lore', cls: 'lore', help: 'Backed by a quote found in the entry.' },
  unsupported: { label: 'Opinion', cls: 'opinion', help: 'Offered as lore, but its quote was not found in the entry, so it is shown as opinion.' },
  opinion: { label: 'Opinion', cls: 'opinion', help: "The model's own reading." },
  improvised: { label: 'Improvised', cls: 'improvised', help: 'Not in the lore: an idea to use or ignore.' },
};
const Badge = ({ k }: { k: string }) => <span className={`ai-badge ai-${BADGE[k].cls}`} title={BADGE[k].help}>{BADGE[k].label}</span>;

function Sources({ sources, onOpen }: { sources: Source[]; onOpen?(id: string): void }) {
  if (!sources.length) return null;
  return (
    <ul className="ai-sources">
      {sources.map((s, i) => (
        <li key={i} className={s.verified ? 'ok' : 'bad'}>
          <blockquote>“{s.quote}”</blockquote>
          <span className="ai-src">
            {s.verified ? '✓ Found in ' : '✗ Not found in '}
            {onOpen && s.verified ? <button type="button" className="ai-link" onClick={() => onOpen(s.id)}>{s.title}</button> : <b>{s.title}</b>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** How many names a typed count asks for: a whole number from 1 to 20, or 8 while the box is empty or unreadable. */
export function countOf(text: string): number {
  const n = Math.round(Number(text));
  return text.trim() && Number.isFinite(n) ? Math.max(1, Math.min(20, n)) : 8;
}

const Help = ({ children }: { children: ReactNode }) => <p className="ai-help">{children}</p>;

function AskTab({ index, run, busy, onOpen }: Shared) {
  const [q, setQ] = useState('');
  const [parts, setParts] = useState<AnswerPart[] | null>(null);
  const ask = () => q.trim() && run((c) => askLore(index, q, c), setParts);
  return (
    <>
      <Help>Ask about your world. Answers come from your entries and the chronicle, with the words they rest on.</Help>
      <textarea value={q} onChange={(e) => setQ(e.target.value)} rows={3} placeholder="Who ruled the coast before the war?" aria-label="Question"
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) ask(); }} />
      <div className="ai-row"><button type="button" className="primary" disabled={busy || !q.trim()} onClick={ask}>Ask</button></div>
      {parts && (
        <div className="ai-answer">
          {parts.length === 0 && <p className="ai-empty">No answer came back.</p>}
          {parts.map((part, i) => (
            <div key={i} className={`ai-part ai-part-${BADGE[part.status].cls}`}>
              <Badge k={part.status} />
              <p>{part.text}</p>
              {part.status === 'unsupported' && <p className="ai-warn">The quote given for this was not found in the entry.</p>}
              <Sources sources={part.sources} onOpen={onOpen} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

const NOTE_LABEL: Record<ReviewNote['kind'], string> = { contradiction: 'Contradiction', gap: 'Gap', style: 'Style' };

function ReviewTab({ index, run, busy, onOpen, id, title }: Shared & { id: string | null; title: string | null }) {
  const [notes, setNotes] = useState<{ id: string; notes: ReviewNote[] } | null>(null);
  if (!id) return <p className="ai-empty">Open an entry to have it reviewed.</p>;
  const mine = notes?.id === id ? notes.notes : null;
  return (
    <>
      <Help>A second opinion on “{title}”: where it disagrees with other entries, what is missing, and how it reads. Nothing is changed.</Help>
      <div className="ai-row"><button type="button" className="primary" disabled={busy} onClick={() => run((c) => reviewEntry(index, id, c), (n) => setNotes({ id, notes: n }))}>Review this entry</button></div>
      {mine && (
        <div className="ai-answer">
          {mine.map((n, i) => (
            <div key={i} className="ai-part">
              <div className="ai-badges">
                <span className={`ai-badge ai-kind-${n.kind}`}>{NOTE_LABEL[n.kind]}</span>
                {n.kind === 'contradiction' && !n.backed && <span className="ai-badge ai-opinion" title="Its quotes were not all found.">Opinion: quotes not found</span>}
              </div>
              <p>{n.text}</p>
              {n.passage && (
                <div className={'ai-passage ' + (n.passageFound ? 'ok' : 'bad')}>
                  <blockquote>“{n.passage}”</blockquote>
                  <span className="ai-src">{n.passageFound ? '✓ Found in this entry' : '✗ Not found in this entry'}</span>
                </div>
              )}
              <Sources sources={n.sources} onOpen={onOpen} />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function WriteTab({ index, run, busy, passage, entryId, onApply }: Shared & { passage: string; entryId: string | null; onApply?(t: string): void }) {
  const [text, setText] = useState(passage);
  useEffect(() => setText(passage), [passage]);
  const [mode, setMode] = useState<RewriteMode>('tighten');
  const [tone, setTone] = useState('');
  const [newFacts, setNewFacts] = useState(false);
  const [out, setOut] = useState<Rewrite | null>(null);
  const [used, setUsed] = useState(false);
  return (
    <>
      <Help>Rewrite a passage. You get a proposal to use or throw away; your text is not touched until you choose.</Help>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} aria-label="Passage to rewrite" placeholder="Paste or select a passage." />
      <div className="seg ai-seg" role="group" aria-label="How to rewrite">
        {REWRITE_MODES.map((m) => <button key={m.id} type="button" className={mode === m.id ? 'on' : ''} aria-pressed={mode === m.id} onClick={() => setMode(m.id)} title={m.says}>{m.label}</button>)}
      </div>
      {mode === 'tone' && <input type="text" value={tone} onChange={(e) => setTone(e.target.value)} placeholder="Tone, such as solemn, plain or like an old chronicle" aria-label="Tone" />}
      <label className="ai-check"><input type="checkbox" checked={newFacts} onChange={(e) => setNewFacts(e.target.checked)} /> Allow new details</label>
      <div className="ai-row">
        <button type="button" className="primary" disabled={busy || !text.trim()} onClick={() => { setUsed(false); run((c) => rewritePassage(index, text, mode, c, { tone, entryId, newFacts }), setOut); }}>Rewrite</button>
      </div>
      {out && (
        <div className="ai-proposal">
          <h3>Proposal</h3>
          <p className="ai-text">{out.text}</p>
          {out.newNames.length > 0 && <p className="ai-warn">New names that are not in your entries: {out.newNames.join(', ')}. Check them before you use this.</p>}
          <div className="ai-row">
            {onApply && <button type="button" className="primary" disabled={used} onClick={() => { onApply(out.text); setUsed(true); }}>{used ? 'Used' : 'Use this'}</button>}
            <button type="button" onClick={() => void navigator.clipboard?.writeText(out.text)}>Copy</button>
            <button type="button" onClick={() => setOut(null)}>Discard</button>
          </div>
        </div>
      )}
    </>
  );
}

function DraftTab({ index, run, busy, onOpen, id, title, onKeep }: Shared & { id: string | null; title: string | null; onKeep?(d: Draft): void }) {
  const [notes, setNotes] = useState('');
  const [fromFacts, setFromFacts] = useState(!!id);
  const [d, setD] = useState<Draft | null>(null);
  const [kept, setKept] = useState(false);
  return (
    <>
      <Help>Turn your notes, or what the simulation knows about an entry, into a draft article. It stays a draft until you accept it.</Help>
      <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={4} aria-label="Notes" placeholder="A few lines: who, what, where, why it matters." />
      {id && <label className="ai-check"><input type="checkbox" checked={fromFacts} onChange={(e) => setFromFacts(e.target.checked)} /> Use the facts of “{title}”</label>}
      <div className="ai-row">
        <button type="button" className="primary" disabled={busy || (!notes.trim() && !(fromFacts && id))} onClick={() => { setKept(false); run((c) => draftEntry(index, { notes, fromId: fromFacts ? id : null }, c), setD); }}>Write a draft</button>
      </div>
      {d && (
        <div className="ai-proposal">
          <h3>{d.title} <span className="ai-badge ai-draft">Draft</span></h3>
          {d.summary && <p className="ai-sub">{d.summary}</p>}
          <div className="ai-text">{d.body}</div>
          {d.invented.length > 0 && (
            <div className="ai-part ai-part-improvised"><span className="ai-badge ai-improvised">Improvised</span><p>Added by the model, not from your lore:</p><ul>{d.invented.map((x, i) => <li key={i}>{x}</li>)}</ul></div>
          )}
          {d.brokenLinks.length > 0 && <p className="ai-warn">Links to entries that do not exist: {d.brokenLinks.join(', ')}.</p>}
          {d.sources.length > 0 && <><h4>Based on</h4><Sources sources={d.sources} onOpen={onOpen} /></>}
          <div className="ai-row">
            {onKeep && <button type="button" className="primary" disabled={kept} onClick={() => { onKeep(d); setKept(true); }}>{kept ? 'Kept as a draft' : 'Keep as a draft'}</button>}
            <button type="button" onClick={() => setD(null)}>Discard</button>
          </div>
        </div>
      )}
    </>
  );
}

function NamesTab({ index, run, busy, languageOf, hasKey, selectedId }: Shared & { languageOf(id: string): Language | null; hasKey: boolean; selectedId: string | null }) {
  const cultures = useMemo(() => [...index.entries.values()].filter((e) => e.kind === 'culture' && languageOf(e.id)).sort((a, b) => a.title.localeCompare(b.title)), [index, languageOf]);
  const [culture, setCulture] = useState<string>(() => (selectedId && cultures.some((c) => c.id === selectedId) ? selectedId : cultures[0]?.id ?? ''));
  const [kind, setKind] = useState<NameKind>('place');
  const [brief, setBrief] = useState('');
  // What is typed stays as typed (an empty box while you type a new number); the count is read from it.
  const [countText, setCountText] = useState('8');
  const count = countOf(countText);
  const [round, setRound] = useState(0);
  const [list, setList] = useState<NameIdea[] | null>(null);
  if (!cultures.length) return <p className="ai-empty">No culture with a language yet.</p>;
  const lang = languageOf(culture);
  const cultureTitle = index.entries.get(culture)?.title ?? '';
  return (
    <>
      <Help>Names in a culture's own language, each with its meaning. Without a key the language makes them; with one, the model picks the roots to fit your brief.</Help>
      <div className="ai-grid">
        <label className="ai-wide">Culture <select value={culture} onChange={(e) => setCulture(e.target.value)}>{cultures.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
        <label>For <select value={kind} onChange={(e) => setKind(e.target.value as NameKind)}>{NAME_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select></label>
        <label>How many <input type="number" min={1} max={20} value={countText} onChange={(e) => setCountText(e.target.value)} onBlur={() => setCountText(String(count))} /></label>
      </div>
      <input type="text" value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="Brief, such as harbour towns, or a warrior queen" aria-label="Brief" />
      <div className="ai-row">
        <button type="button" disabled={!lang} onClick={() => { const r = round + 1; setRound(r); setList(namesWithoutModel(lang!, kind, count, `${culture}|${r}`)); }}>Make names</button>
        <button type="button" className="primary" disabled={busy || !hasKey || !lang} title={hasKey ? '' : 'Needs a key'} onClick={() => run((c) => suggestNames(lang!, cultureTitle, kind, count, brief, c), setList)}>Ask the model</button>
      </div>
      {list && (
        <ul className="ai-names">
          {list.map((n, i) => (
            <li key={i}>
              <b>{n.name}</b> <span className="ai-meaning">‘{n.meaning}’</span>
              <span className="ai-sub"> {n.parts.map((x) => `${x.word} = ${x.meaning}`).join(', ')}</span>
              {n.why && <span className="ai-why">{n.why}</span>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const WHAT: Record<Proposal['what'], string> = { kind: 'Type', from: 'Began', to: 'Ended', field: 'Field', relation: 'Relation' };

function FieldsTab({ index, run, busy, onOpen, id, title, hasBody, onAccept }: Shared & { id: string | null; title: string | null; hasBody: boolean; onAccept?(id: string, accepted: Proposal[]): void }) {
  const [props, setProps] = useState<{ id: string; list: Proposal[] } | null>(null);
  const [pick, setPick] = useState<Record<string, boolean>>({});
  const [done, setDone] = useState(false);
  if (!id) return <p className="ai-empty">Open an entry to read fields from its article.</p>;
  if (!hasBody) return <p className="ai-empty">“{title}” has no article text yet.</p>;
  const mine = props?.id === id ? props.list : null;
  return (
    <>
      <Help>Read “{title}” and propose its type, dates, fields and relations, each with the sentence it comes from. Accept or reject each one.</Help>
      <div className="ai-row">
        <button type="button" className="primary" disabled={busy} onClick={() => run((c) => proposeFields(index, id, c), (list) => {
          setProps({ id, list });
          setPick(Object.fromEntries(list.map((x) => [x.key, x.found])));
          setDone(false);
        })}>Read the article</button>
      </div>
      {mine && (
        <>
          <ul className="ai-fields">
            {mine.map((x) => (
              <li key={x.key} className={x.found ? '' : 'bad'}>
                <label className="ai-check">
                  <input type="checkbox" checked={!!pick[x.key]} onChange={(e) => setPick({ ...pick, [x.key]: e.target.checked })} />
                  <span><b>{WHAT[x.what]}{x.what === 'field' || x.what === 'relation' ? `: ${x.name}` : ''}</b> = {x.target && onOpen ? <button type="button" className="ai-link" onClick={() => onOpen(x.target!)}>{x.value}</button> : x.value}
                    {x.what === 'relation' && !x.target && <span className="ai-sub"> (no entry by that name)</span>}</span>
                </label>
                <blockquote>“{x.sentence}”</blockquote>
                <span className="ai-src">{x.found ? '✓ Sentence found in the article' : '✗ Sentence not found in the article'}</span>
              </li>
            ))}
          </ul>
          <div className="ai-row">
            {onAccept && <button type="button" className="primary" disabled={done || !mine.some((x) => pick[x.key])} onClick={() => { onAccept(id, mine.filter((x) => pick[x.key])); setDone(true); }}>{done ? 'Applied' : `Apply ${mine.filter((x) => pick[x.key]).length} accepted`}</button>}
          </div>
        </>
      )}
    </>
  );
}

function Settings({ keyValue, model, onKey, onModel }: { keyValue: string; model: string; onKey(k: string): void; onModel(m: string): void }) {
  const [draft, setDraft] = useState('');
  return (
    <div className="ai-settings">
      <h3>Your key</h3>
      <p className="ai-help">The AI help is optional. It calls Anthropic from this browser with your own key. The key is kept in this browser only: never in the world file, never sent anywhere else.</p>
      {keyValue ? (
        <div className="ai-row"><span className="ai-mask">{maskKey(keyValue)}</span><button type="button" className="danger" onClick={() => onKey('')}>Forget the key</button></div>
      ) : (
        <div className="ai-row">
          <input type="password" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="sk-ant-…" aria-label="Anthropic API key" autoComplete="off" spellCheck={false} />
          <button type="button" className="primary" disabled={!draft.trim()} onClick={() => { onKey(draft); setDraft(''); }}>Save</button>
        </div>
      )}
      <p className="ai-sub">Get a key from the Anthropic Console (console.anthropic.com). Calls are billed to it.</p>
      <h3>Model</h3>
      <div className="ai-models" role="radiogroup" aria-label="Model">
        {MODELS.map((m) => (
          <label key={m.id} className={'ai-model' + (m.id === model ? ' on' : '')}>
            <input type="radio" name="ai-model" checked={m.id === model} onChange={() => onModel(m.id)} />
            <span><b>{m.label}</b> <span className="ai-sub">${m.inPrice} in, ${m.outPrice} out per million tokens.</span><br /><span className="ai-sub">{m.note}</span></span>
          </label>
        ))}
      </div>
    </div>
  );
}

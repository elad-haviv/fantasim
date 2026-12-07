/**
 * A stand-alone page for the AI help: a real history, a stand-in lore index (see
 * `graph/fake.ts`), an entry list and a simple editor, and the AI panel beside them.
 * By default calls go to a fake responder (any key will do; "bad", "rate", "busy" and "offline"
 * show the errors). Untick "Fake responder" to call Anthropic with a real key.
 * Open `/ai-harness.html`. In the address: `years` (default 400), `cells` (8000), `fake=0`.
 */
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cleanSim, defaultSim, newBody } from '@fantasim/core';
import { createHistory, runTo, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { fakeIndex } from '../graph/fake';
import type { LoreEntry, LoreIndex } from '../lore/types';
import { AiPanel, type AiTab } from './AiPanel';
import { fakeFetch } from './fake';
import '../styles.css';

const q = new URLSearchParams(location.search);
const int = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);

function Harness() {
  const [history, setHistory] = useState<History | null>(null);
  const [bodies, setBodies] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(q.get('entry'));
  const [fake, setFake] = useState(q.get('fake') !== '0');
  const [log, setLog] = useState<string[]>([]);
  const [tab, setTab] = useState<AiTab>((q.get('tab') as AiTab) ?? 'ask');
  const say = (s: string) => setLog((l) => [s, ...l].slice(0, 6));

  useEffect(() => {
    const bodySeed = int('body', 7341), years = int('years', 400);
    const terrain = buildTerrain({ ...newBody('Continents', bodySeed), cells: int('cells', 8000) });
    const settings = cleanSim({ ...defaultSim(bodySeed), peoples: 3, runTo: years }, bodySeed);
    setHistory(runTo(createHistory(terrain, settings), terrain, years));
  }, []);
  const index = useMemo<LoreIndex | null>(() => {
    if (!history) return null;
    const ix = fakeIndex(history, history.year);
    const entries = new Map([...ix.entries].map(([id, e]) => [id, bodies[id] !== undefined ? { ...e, body: bodies[id], authored: true } : e]));
    return { ...ix, entries, byTitle: (n: string) => { const e = ix.byTitle(n); return e ? entries.get(e.id) : undefined; } };
  }, [history, bodies]);
  useEffect(() => {
    if (index && !selected) setSelected([...index.entries.values()].find((e) => e.kind === 'note')?.id ?? null);
    Object.assign(window, { __index: index, __select: setSelected });
  });
  const fetcher = useMemo(() => (fake ? fakeFetch(int('delay', 600)) : undefined), [fake]);

  if (!index || !history) return <p style={{ padding: 20 }}>Making a history…</p>;
  const sel = selected ? index.entries.get(selected) : null;
  const list = [...index.entries.values()].filter((e) => e.kind === 'note' || e.kind === 'state' || e.kind === 'culture').slice(0, 40);
  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateColumns: '260px minmax(0,1fr) 520px', gap: 10, padding: 10 }}>
      <nav style={{ overflowY: 'auto', background: 'var(--paper-2)', border: '1px solid var(--line)', borderRadius: 8, padding: 8 }} aria-label="Entries">
        <strong style={{ fontFamily: 'var(--serif)', fontSize: 18 }}>Entries</strong>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0', minHeight: 32 }}>
          <input type="checkbox" checked={fake} onChange={(e) => setFake(e.target.checked)} /> Fake responder
        </label>
        {list.map((e: LoreEntry) => (
          <button key={e.id} type="button" onClick={() => setSelected(e.id)} style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 4, fontWeight: e.id === selected ? 700 : 400, overflow: 'hidden', textOverflow: 'ellipsis' }}>{e.title}</button>
        ))}
      </nav>
      <main style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr) auto', gap: 8, minHeight: 0 }}>
        <h2 style={{ fontSize: 24 }}>{sel?.title ?? 'Nothing selected'}</h2>
        <textarea
          aria-label="Article" value={sel?.body ?? ''} onChange={(e) => sel && setBodies({ ...bodies, [sel.id]: e.target.value })}
          style={{ font: '17px/1.55 var(--serif)', padding: 12, border: '1px solid var(--line-2)', borderRadius: 8, background: 'var(--card)', resize: 'none' }}
          placeholder={sel?.summary || 'Write the article here.'}
        />
        <div id="said" style={{ font: '13.5px/1.5 ui-monospace, monospace', color: 'var(--grey)', minHeight: 60 }}>{log.map((l, i) => <div key={i}>{l}</div>)}</div>
      </main>
      <AiPanel
        index={index} selectedId={selected} tab={tab} onTab={setTab}
        fetch={fetcher}
        languageOf={(id) => (history.index[id]?.kind === 'culture' ? history.cultures[history.index[id].idx].lang : null)}
        onOpen={(id) => { setSelected(id); say(`onOpen(${id})`); }}
        onApplyText={(t) => { if (sel) setBodies({ ...bodies, [sel.id]: t }); say(`onApplyText(${t.length} characters)`); }}
        onCreateDraft={(d) => say(`onCreateDraft("${d.title}", draft: ${d.draft})`)}
        onAcceptFields={(id, acc) => say(`onAcceptFields(${id}, ${acc.map((a) => `${a.name}=${a.value}`).join('; ')})`)}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

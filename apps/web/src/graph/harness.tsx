/**
 * A stand-alone page for the world graph: it builds a planet and a history on the main thread,
 * makes a stand-in lore index from it (see `fake.ts`) and shows the whole-world graph with a
 * year slider, and the local graph of the selected entry beside it.
 * Open `/graph-harness.html`. In the address: `years` (default 600), `cells` (12000), `peoples` (4), `seed`, `year`,
 * `colour` (kind, folder, tag, culture, state), and `all=1` to show every entry of every year at once (a stress test).
 */
import { StrictMode, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cleanSim, defaultSim, newBody } from '@fantasim/core';
import { createHistory, runTo, type History } from '@fantasim/sim';
import { buildTerrain } from '@fantasim/terrain';
import { fakeIndex } from './fake';
import type { ColourBy } from './model';
import { WorldGraph } from './WorldGraph';
import '../styles.css';

const q = new URLSearchParams(location.search);
const int = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);

function Harness() {
  const [history, setHistory] = useState<History | null>(null);
  const years = int('years', 600);
  const [year, setYear] = useState(int('year', years));
  const [selected, setSelected] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [colourBy, setColourBy] = useState<ColourBy>((q.get('colour') as ColourBy) ?? 'kind');
  const [depth, setDepth] = useState<1 | 2>(1);

  useEffect(() => {
    const bodySeed = int('body', 7341);
    const terrain = buildTerrain({ ...newBody('Continents', bodySeed), cells: int('cells', 12000) });
    const settings = cleanSim({ ...defaultSim(bodySeed), peoples: int('peoples', 4), runTo: years, ...(q.has('seed') ? { seed: int('seed', 1) } : {}) }, bodySeed);
    setHistory(runTo(createHistory(terrain, settings), terrain, years));
  }, []);
  const index = useMemo(() => {
    if (!history) return null;
    const ix = fakeIndex(history, year);
    if (q.get('all') !== '1') return ix;
    // Stress: every entry and link that ever existed, all shown at once.
    return {
      ...ix,
      entries: new Map([...ix.entries].map(([id, e]) => [id, { ...e, from: null, to: null }])),
      links: ix.links.map((l) => ({ ...l, since: null, until: null })),
    };
  }, [history, year]);
  useEffect(() => {
    Object.assign(window, { __index: index, __setYear: setYear, __select: setSelected, __colour: setColourBy, __opened: opened });
  });

  if (!index) return <p style={{ padding: 20 }}>Making a history…</p>;
  const sel = selected ? index.entries.get(selected) : null;
  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 10, padding: 10 }}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <strong style={{ fontFamily: 'var(--serif)', fontSize: 20 }}>World graph</strong>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: 1, maxWidth: 520 }}>
          Year <input type="range" min={0} max={years} value={year} onChange={(e) => setYear(Number(e.target.value))} style={{ flex: 1 }} aria-label="Year" />
          <output style={{ width: 44, fontVariantNumeric: 'tabular-nums' }}>{year}</output>
        </label>
        <span id="said" style={{ color: 'var(--grey)' }}>{opened ? `Opened: ${index.entries.get(opened)?.title ?? opened}` : 'Click a node to select it, click again to open it.'}</span>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 440px', gap: 10, minHeight: 0 }}>
        <WorldGraph index={index} selected={selected} onSelect={setSelected} onOpen={setOpened} colourBy={colourBy} onColourBy={setColourBy} />
        <div style={{ display: 'grid', gridTemplateRows: 'auto minmax(0,1fr)', gap: 8, minHeight: 0 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', minHeight: 34 }}>
            <strong>{sel ? `Local graph: ${sel.title}` : 'Local graph: select an entry'}</strong>
            <span style={{ flex: 1 }} />
            <div className="seg">
              <button type="button" className={depth === 1 ? 'on' : ''} onClick={() => setDepth(1)}>1 step</button>
              <button type="button" className={depth === 2 ? 'on' : ''} onClick={() => setDepth(2)}>2 steps</button>
            </div>
          </div>
          {sel ? <WorldGraph index={index} selected={selected} onSelect={setSelected} onOpen={setOpened} focus={selected} depth={depth} colourBy={colourBy} compact /> : <p className="empty">Nothing selected.</p>}
        </div>
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

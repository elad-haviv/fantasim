/**
 * A stand-alone page for working on the Narrative workspace without the rest of the app:
 * it builds a planet and a history on the main thread and mounts `<Narrative>` full screen.
 * Open `/narrative-harness.html` on the dev server. In the address: `years` (default 800),
 * `cells` (20000), `peoples` (4), `seed`, `empty=1` for no history, `grow=1` to watch a run
 * being written, `year` to start at.
 */
import { StrictMode, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { cleanSim, defaultSim, newBody } from '@fantasim/core';
import { createHistory, runTo, type History } from '@fantasim/sim';
import { buildTerrain, type Terrain } from '@fantasim/terrain';
import { Narrative } from './Narrative';
import '../styles.css';

const q = new URLSearchParams(location.search);
const int = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d);

function Harness() {
  const [world, setWorld] = useState<{ terrain: Terrain; history: History } | null>(null);
  const [year, setYear] = useState(int('year', 0));
  const [running, setRunning] = useState(false);
  const [, tick] = useState(0);
  const said = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (q.get('empty') === '1') return;
    const bodySeed = int('body', 7341), years = int('years', 800);
    const terrain = buildTerrain({ ...newBody('Continents', bodySeed), cells: int('cells', 20000) });
    const settings = cleanSim({ ...defaultSim(bodySeed), peoples: int('peoples', 4), runTo: years, ...(q.has('seed') ? { seed: int('seed', 1) } : {}) }, bodySeed);
    const history = createHistory(terrain, settings);
    if (q.get('grow') !== '1') {
      runTo(history, terrain, years);
      setWorld({ terrain, history });
      return;
    }
    setWorld({ terrain, history });
    setRunning(true);
    const timer = setInterval(() => {
      runTo(history, terrain, Math.min(years, history.year + int('chunk', 10)));
      tick((n) => n + 1);
      if (history.year >= years) {
        clearInterval(timer);
        setRunning(false);
      }
    }, int('every', 400));
    return () => clearInterval(timer);
  }, []);

  // For checks from a test script.
  useEffect(() => {
    Object.assign(window, { __year: year, __setYear: setYear, __history: world?.history ?? null });
  });

  return (
    <div style={{ height: '100%', display: 'grid', gridTemplateRows: '1fr auto' }}>
      <Narrative
        history={world?.history ?? null}
        terrain={world?.terrain ?? null}
        year={year}
        onYear={setYear}
        running={running}
        onShowOnMap={(t) => {
          if (said.current) said.current.textContent = `onShowOnMap(${JSON.stringify(t)})`;
        }}
      />
      <p ref={said} id="harness-said" style={{ font: '12.5px/1.6 ui-monospace, monospace', padding: '2px 10px', background: '#2b2118', color: '#f3ecdc' }}>
        Harness: year {year}. The app's time bar and map are not here.
      </p>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Harness />
  </StrictMode>,
);

import { OVERLAY_INFO, POP_TOP, RAMPS, css, ownerColour, type HistoryOverlay } from './cellData';
import { useHistory } from './useHistory';

const n = (v: number) => Math.round(v).toLocaleString('en');
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const ENDS: Record<Exclude<HistoryOverlay, 'states' | 'cultures' | 'faiths'>, [string, string, string]> = {
  population: ['A few', `${n(POP_TOP)} in a cell`, 'People living in each cell of the land. Each step of colour is about ten times as many.'],
  life: ['Sparse', 'Teeming', 'Wild plants and animals. People wear it down where they live thickly.'],
  food: ['Poor soil', 'Rich farmland', 'How well the land feeds those who farm it. It does not change over the years.'],
  timber: ['Little', 'Deep forest', 'Wood for building and burning. It does not change over the years.'],
  ore: ['Little', 'Rich seams', 'Metal and stone in the hills. It does not change over the years.'],
  fish: ['Thin waters', 'Rich waters', 'Fishing in the seas and along the shore. It does not change over the years.'],
};
const MAX_ROWS = 14;

/** The legend of a history overlay: who is who by colour, or what the colours of a measure mean. */
export function HistoryLegend({ overlay }: { overlay: HistoryOverlay }) {
  const H = useHistory();
  const info = OVERLAY_INFO[overlay];
  if (!H.view) {
    return (
      <div className="legend" aria-label={info.title}>
        <h3>{info.title}</h3>
        <p className="legend-wait">
          {H.status === 'running' ? 'The history is being run…' : H.status === 'stale' ? 'The history is out of date. Run it again to see this.' : 'This overlay shows the history. Run it to see this.'}
        </p>
        {H.status !== 'running' && (
          <button type="button" className="primary" disabled={!H.canRun} onClick={H.run}>
            {H.status === 'stale' ? 'Run again' : 'Run history'}
          </button>
        )}
      </div>
    );
  }
  if (info.mode === 'territory') {
    const list = (overlay === 'states' ? H.view.states : overlay === 'cultures' ? H.view.cultures : H.view.faiths).slice().sort((a, b) => b.pop - a.pop);
    const rows = list.slice(0, MAX_ROWS);
    return (
      <div className="legend legend-wide" aria-label={info.title}>
        <h3>
          {info.title} <small>in year {H.view.year}</small>
        </h3>
        {list.length === 0 ? (
          <p className="legend-wait">{overlay === 'states' ? 'No state has been founded yet.' : overlay === 'faiths' ? 'No faith has a name yet.' : 'No one lives here yet.'}</p>
        ) : (
          <ul className="legend-owners">
            {rows.map((e) => (
              <li key={e.id}>
                <i style={{ background: css(ownerColour(e.hue)) }} />
                <button type="button" className={'link' + (H.selected === e.id ? ' on' : '')} onClick={() => H.select(e.id)} title="Its facts and its events so far">
                  {cap(e.name)}
                </button>
                <em>{n(e.pop)}</em>
              </li>
            ))}
          </ul>
        )}
        {list.length > rows.length && <p>and {list.length - rows.length} smaller ones.</p>}
        {list.length > 0 && <p>The number is how many people live there.</p>}
      </div>
    );
  }
  const kind = overlay as keyof typeof RAMPS;
  const [low, high, text] = ENDS[kind];
  return (
    <div className="legend" aria-label={info.title}>
      <h3>
        {info.title}
        {(overlay === 'population' || overlay === 'life') && <small> in year {H.view.year}</small>}
      </h3>
      <div className="ramp" style={{ background: `linear-gradient(90deg, ${RAMPS[kind].map(css).join(', ')})` }} />
      <div className="ramp-ends">
        <span>{low}</span>
        <span>{high}</span>
      </div>
      <p>{text}</p>
    </div>
  );
}

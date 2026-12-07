import { useEffect, useRef, useState } from 'react';
import {
  NOTABLE_LIMITS, RULES_DEFAULT, SIM_LIMITS, addAuthored, addStart, cleanSim, rerollSeed, simOf, startsOf, withSim, withStart, withoutAuthored, withoutStart,
  type Body, type PeopleDef, type SimRules, type SimSettings,
} from '@fantasim/core';
import { nameOf } from '@fantasim/sim';
import { Check, Section, Slider, WholeNumberInput } from '../panels/controls';
import './history.css';
import { authoredText, brokenLines, peopleFlavour, placeText, placingAfterRemove } from './peoples';
import { useHistory } from './useHistory';

const RULES: { key: keyof SimRules; label: string; hint: string }[] = [
  { key: 'wars', label: 'Wars', hint: 'States go to war and take each other’s towns' },
  { key: 'faiths', label: 'Faiths', hint: 'Faiths arise, spread and split' },
  { key: 'disasters', label: 'Disasters', hint: 'Plagues, famines and eruptions' },
  { key: 'trade', label: 'Trade routes', hint: 'Roads and sea lanes open between towns' },
  { key: 'drift', label: 'Cultures drift', hint: 'Cultures grow apart and split over the centuries' },
  { key: 'breakaways', label: 'Breakaways', hint: 'States split, lose provinces and collapse' },
];

/** A name you type: yours while you type, taken when you leave the field or press Enter. Esc puts it back and leaves the box. */
function NameField(props: { value: string; placeholder: string; label: string; onChange: (v: string) => void }) {
  const [text, setText] = useState<string | null>(null);
  const dropped = useRef(false);
  const commit = () => {
    if (!dropped.current && text !== null && text.trim() !== props.value) props.onChange(text.trim());
    dropped.current = false;
    setText(null);
  };
  return (
    <input
      type="text"
      value={text ?? props.value}
      placeholder={props.placeholder}
      aria-label={props.label}
      maxLength={SIM_LIMITS.name}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        else if (e.key === 'Escape') {
          // The typing is dropped, and the focus leaves the box so the app's keys work again.
          e.stopPropagation();
          dropped.current = true;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

/** Adding a pin or a note by hand: which form is open. */
type PinForm = 'settlement' | 'protect' | 'note' | null;

/** The history settings of a body, in the Planet panel. They are part of the world file; the history itself is worked out again from them. */
export function HistorySection({ body, advanced, onChange }: { body: Body; advanced: boolean; onChange: (body: Body, tag?: string) => void }) {
  const H = useHistory();
  const sim = cleanSim(simOf(body), body.seed);
  const put = (next: SimSettings, tag: string) => onChange(withSim(body, cleanSim(next, body.seed)), tag ? 'sim-' + tag : undefined);
  const set = (patch: Partial<SimSettings>, tag: string) => put({ ...sim, ...patch }, tag);
  const years = sim.runTo - sim.startYear;
  // While this section is on screen the map marks where each people starts.
  const { setShowStarts, setPlacing } = H;
  useEffect(() => {
    setShowStarts(true);
    return () => {
      setShowStarts(false);
      setPlacing(null);
    };
  }, [setShowStarts, setPlacing]);

  // Esc lets go of the placing tool.
  const placingNow = H.placing !== null;
  useEffect(() => {
    if (!placingNow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setPlacing(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [placingNow, setPlacing]);

  const peoples = startsOf(sim);
  const history = H.history;
  // The culture each people became in the history on show, so a made-up name can be shown.
  const became = (p: PeopleDef): string | null => {
    const pin = H.status === 'ready' && history ? H.pins.find((x) => x.kind === 'people' && x.id === p.id) : undefined;
    return pin?.entity && history ? nameOf(history, pin.entity, history.startYear) : null;
  };
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const peopleName = (id: string) => {
    const k = peoples.findIndex((p) => p.id === id);
    return k < 0 ? 'A starting people' : peoples[k].name || `People ${k + 1}`;
  };
  const broken = H.status === 'ready' || H.status === 'stale' ? brokenLines(H.pins, sim.authored, peopleName) : [];
  const status =
    H.status === 'running' && H.progress
      ? `Running: year ${H.progress.year} of ${H.progress.to}.`
      : H.status === 'stale'
        ? H.staleWhy === 'land'
          ? 'The land has changed since the history was run, so it is out of date.'
          : 'These settings have changed since the history was run, so it is out of date.'
        : H.status === 'ready' && H.span
          ? `Run from year ${H.span.from} to year ${H.span.done}. The time bar under the map moves through it.`
          : 'Not run yet. The history is worked out again each time, from these settings and the land.';
  return (
    <Section title="History">
      <p className="help">
        Peoples arrive, settle, and found towns, faiths and states. It is worked out from the land as it is now, so shape
        the land first.
      </p>
      {H.olderSim && (
        <p className="hint bad" role="status">
          This world was made with an older history simulator; running history again may tell a different story.
        </p>
      )}
      <div className="row">
        <label htmlFor="sim-years">Years</label>
        <WholeNumberInput id="sim-years" value={years} min={10} max={SIM_LIMITS.years - sim.startYear} onChange={(v) => set({ runTo: sim.startYear + v }, 'runTo')} />
        <button type="button" className="primary" disabled={!H.canRun || H.running} onClick={H.run} title="Work out the history of this planet with these settings">
          {H.status === 'none' ? 'Run history' : 'Run again'}
        </button>
      </div>
      <p className={'hint' + (H.status === 'stale' ? ' bad' : '')} role="status">
        {status}
      </p>

      <div className="peoples-head">
        <h3>
          Starting peoples <span className="count">{peoples.length}</span>
        </h3>
        <button
          type="button"
          disabled={peoples.length >= SIM_LIMITS.peoples}
          onClick={() => {
            const next = addStart(sim);
            if (next) put(next, '');
          }}
          title={peoples.length >= SIM_LIMITS.peoples ? `No more than ${SIM_LIMITS.peoples} peoples can start a history` : 'Add a starting people. The simulator places it unless you do.'}
        >
          Add
        </button>
      </div>
      {peoples.length === 0 && <p className="hint">No peoples arrive, so nothing happens unless you place it yourself.</p>}
      <ol className="peoples">
        {peoples.map((p, slot) => {
          const made = became(p);
          const placed = p.lon !== null && p.lat !== null;
          const active = H.placing === slot;
          return (
            <li key={p.id} className={active ? 'placing' : ''}>
              <div className="people-name">
                <span className="people-n" aria-hidden="true">{slot + 1}</span>
                <NameField
                  value={p.name}
                  label={`Name of people ${slot + 1}`}
                  placeholder={made ? `${cap(made)} (named by the simulator)` : 'Named by the simulator'}
                  onChange={(name) => put(withStart(sim, slot, { name }), '')}
                />
                <button type="button" className="quiet-btn" onClick={() => {
                    // Placing stops if it was this people, and follows a people further down to its new place.
                    const after = placingAfterRemove(H.placing, slot);
                    if (after !== H.placing) H.setPlacing(after);
                    put(withoutStart(sim, slot), '');
                  }} title={`Remove ${p.name || `people ${slot + 1}`}`} aria-label={`Remove ${p.name || `people ${slot + 1}`}`}>
                  Remove
                </button>
              </div>
              <p className="hint">{peopleFlavour(p)}.</p>
              <div className="people-place">
                <span>{placed ? `Starts at ${placeText(p.lon!, p.lat!)}` : 'Starts at a random place'}</span>
                {active ? (
                  <button type="button" className="on" aria-pressed="true" onClick={() => H.setPlacing(null)} title="Stop placing">
                    Cancel
                  </button>
                ) : (
                  <button type="button" aria-pressed="false" disabled={!H.canRun} onClick={() => H.setPlacing(slot)} title={H.canRun ? 'Click the map to choose where this people starts' : 'The planet’s cells are still being built'}>
                    Place on map
                  </button>
                )}
                {placed && !active && (
                  <button type="button" onClick={() => put(withStart(sim, slot, { lon: null, lat: null }), '')} title="Let the simulator choose where this people starts">
                    Random
                  </button>
                )}
              </div>
              {active && <p className="hint people-go" role="status">Click a spot of land on the map. Esc cancels.</p>}
              {advanced && (
                <div className="people-traits">
                  <Slider label="Growth" value={p.growth} min={0.5} max={2} step={0.05} hint="How fast they grow and spread: 1 is ordinary." onChange={(growth) => put(withStart(sim, slot, { growth }), `people-g-${slot}`)} />
                  <Slider label="Climate" value={p.climate} min={0} max={1} step={0.01} hint="The warmth they like best: 0 is polar, 0.55 temperate, 1 the hottest." onChange={(climate) => put(withStart(sim, slot, { climate }), `people-c-${slot}`)} />
                  <Slider label="Seafaring" value={p.seafaring} min={0} max={1} step={0.01} hint="0 never leaves the shore; 1 crosses wide seas to settle." onChange={(seafaring) => put(withStart(sim, slot, { seafaring }), `people-s-${slot}`)} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {broken.map((line, k) => (
        <p key={k} className="hint bad" role="status">
          {line}
        </p>
      ))}

      {advanced && (
        <>
          <div className="row">
            <label htmlFor="sim-seed">History seed</label>
            <WholeNumberInput id="sim-seed" value={sim.seed} min={0} max={99999} onChange={(seed) => set({ seed }, 'seed')} />
            <button type="button" onClick={() => set({ seed: rerollSeed(sim.seed, Date.now()) }, '')} title="Another history on the same land">
              Reroll
            </button>
          </div>
          <div className="row">
            <label htmlFor="sim-start">Start year</label>
            <WholeNumberInput
              id="sim-start"
              value={sim.startYear}
              min={-SIM_LIMITS.years}
              max={SIM_LIMITS.years - 10}
              onChange={(startYear) => set({ startYear, runTo: startYear + years }, 'start')}
            />
            <span />
          </div>
          <p className="hint">What may happen in this history:</p>
          {RULES.map((r) => (
            <Check key={r.key} label={r.label} hint={r.hint} value={sim.rules[r.key]} onChange={(v) => set({ rules: { ...RULES_DEFAULT, ...sim.rules, [r.key]: v } }, '')} />
          ))}

          <h3 className="sub-head">People tracked by name</h3>
          <p className="hint">The living people the history follows by name. Everyone else is counted in their town.</p>
          <div className="row">
            <label htmlFor="sim-cap-state">In one state</label>
            <WholeNumberInput id="sim-cap-state" value={sim.notables.perState} min={NOTABLE_LIMITS.perState[0]} max={NOTABLE_LIMITS.perState[1]} onChange={(perState) => set({ notables: { ...sim.notables, perState } }, 'cap-state')} />
            <span className="hint">{NOTABLE_LIMITS.perState[0]} to {NOTABLE_LIMITS.perState[1]}</span>
          </div>
          <div className="row">
            <label htmlFor="sim-cap-all">In all</label>
            <WholeNumberInput id="sim-cap-all" value={sim.notables.total} min={NOTABLE_LIMITS.total[0]} max={NOTABLE_LIMITS.total[1]} onChange={(total) => set({ notables: { ...sim.notables, total } }, 'cap-all')} />
            <span className="hint">{NOTABLE_LIMITS.total[0]} to {NOTABLE_LIMITS.total[1].toLocaleString('en')}</span>
          </div>

          <h3 className="sub-head">
            Pins and locks <span className="count">{sim.authored.length}</span>
          </h3>
          <p className="hint">To lock a name, open anything named in the history and choose Rename or Lock name.</p>
          <AddPins sim={sim} onAdd={(next) => put(next, '')} />
          {sim.authored.length === 0 ? (
            <p className="hint">None yet.</p>
          ) : (
            <ul className="pins">
              {sim.authored.map((a) => {
                const pin = H.pins.find((x) => x.id === a.id && x.kind !== 'people');
                return (
                  <li key={a.id} className={pin?.status === 'broken' ? 'broken' : ''}>
                    <span>
                      {authoredText(a, (id) => (history && history.index[id] ? nameOf(history, id) : null))}
                      {pin && pin.status !== 'honoured' && <small> {pin.status === 'broken' ? `Not kept: ${pin.reason}` : `Waiting: ${pin.reason}`}</small>}
                      {pin && pin.status === 'honoured' && <small> Kept{pin.reason ? `: ${pin.reason}` : '.'}</small>}
                    </span>
                    <button type="button" className="quiet-btn" onClick={() => put(withoutAuthored(sim, a.id), '')} title="Remove this from the world">
                      Remove
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </Section>
  );
}

/**
 * The three things you can add to a history by hand: a settlement that stands at a spot from a year on (placed by
 * clicking the map), a state that is not conquered before a year, and a line of your own in the chronicle.
 */
function AddPins({ sim, onAdd }: { sim: SimSettings; onAdd: (next: SimSettings) => void }) {
  const H = useHistory();
  const [form, setForm] = useState<PinForm>(null);
  const history = H.history ?? H.kept;
  const shown = H.status === 'ready' && H.span ? H.year : sim.startYear;
  const [name, setName] = useState('');
  const [year, setYear] = useState(shown);
  const [state, setState] = useState('');
  const [until, setUntil] = useState(sim.runTo);
  const [note, setNote] = useState('');
  const open = (f: PinForm) => {
    if (H.placing !== null && typeof H.placing !== 'number') H.setPlacing(null);
    setForm(form === f ? null : f);
    setYear(shown);
    setUntil(sim.runTo);
    setName('');
    setNote('');
  };
  // The settlement form closes once its pin has been placed; Esc or Cancel leaves it open.
  const pinPlacing = H.placing !== null && typeof H.placing !== 'number';
  const placedFrom = useRef<number | null>(null);
  const count = sim.authored.length;
  useEffect(() => {
    if (pinPlacing) placedFrom.current ??= count;
    else {
      if (placedFrom.current !== null && count > placedFrom.current) setForm(null);
      placedFrom.current = null;
    }
  }, [pinPlacing, count]);
  const states = history
    ? history.states
        .map((st) => ({ id: st.id, label: `${nameOf(history, st.id)}, from year ${st.founded}` }))
        .sort((a, b) => a.label.localeCompare(b.label))
    : [];
  const Y = SIM_LIMITS.years;
  return (
    <div className="pin-add">
      <div className="pin-add-buttons" role="group" aria-label="Add a pin or a note">
        <button type="button" aria-pressed={form === 'settlement'} className={form === 'settlement' ? 'on' : ''} onClick={() => open('settlement')}>
          Settlement pin
        </button>
        <button type="button" aria-pressed={form === 'protect'} className={form === 'protect' ? 'on' : ''} onClick={() => open('protect')}>
          Protect a state
        </button>
        <button type="button" aria-pressed={form === 'note'} className={form === 'note' ? 'on' : ''} onClick={() => open('note')}>
          Chronicle note
        </button>
      </div>
      {form === 'settlement' && (
        <div className="pin-form">
          <p className="hint">A settlement that stands at a spot you choose, from a year on.</p>
          <div className="row">
            <label htmlFor="pin-name">Name</label>
            <input id="pin-name" type="text" value={name} maxLength={SIM_LIMITS.name} placeholder="Named by the simulator" onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="row">
            <label htmlFor="pin-year">From year</label>
            <WholeNumberInput id="pin-year" value={year} min={-Y} max={Y} onChange={setYear} />
            <span />
          </div>
          <div className="pin-form-go">
            {pinPlacing ? (
              <>
                <span className="hint people-go" role="status">Click a spot of land on the map. Esc cancels.</span>
                <button type="button" className="on" onClick={() => H.setPlacing(null)}>
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                className="primary"
                disabled={!H.canRun}
                onClick={() => H.setPlacing({ kind: 'settlement', name: name.trim(), year })}
                title={H.canRun ? 'Click the map to choose where it stands' : 'The planet’s cells are still being built'}
              >
                Place on map
              </button>
            )}
          </div>
        </div>
      )}
      {form === 'protect' && (
        <div className="pin-form">
          <p className="hint">A state that no one conquers before a year.</p>
          {states.length === 0 ? (
            <p className="hint">Run history first. Then you can choose one of its states.</p>
          ) : (
            <>
              <div className="row">
                <label htmlFor="pin-state">State</label>
                <select id="pin-state" value={state} onChange={(e) => setState(e.target.value)}>
                  <option value="">Choose a state</option>
                  {states.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="row">
                <label htmlFor="pin-until">Until year</label>
                <WholeNumberInput id="pin-until" value={until} min={-Y} max={Y} onChange={setUntil} />
                <span />
              </div>
              <div className="pin-form-go">
                <button
                  type="button"
                  className="primary"
                  disabled={!state}
                  onClick={() => {
                    onAdd(addAuthored(sim, { kind: 'protect', state, until }));
                    setForm(null);
                    setState('');
                  }}
                >
                  Add protection
                </button>
              </div>
            </>
          )}
        </div>
      )}
      {form === 'note' && (
        <div className="pin-form">
          <p className="hint">A line of your own in the chronicle.</p>
          <div className="row">
            <label htmlFor="pin-note-year">Year</label>
            <WholeNumberInput id="pin-note-year" value={year} min={-Y} max={Y} onChange={setYear} />
            <span />
          </div>
          <label className="pin-note-label" htmlFor="pin-note">
            What happened
          </label>
          <textarea id="pin-note" rows={3} value={note} maxLength={SIM_LIMITS.note} placeholder="A comet was seen for forty nights." onChange={(e) => setNote(e.target.value)} />
          <div className="pin-form-go">
            <button
              type="button"
              className="primary"
              disabled={!note.trim()}
              onClick={() => {
                onAdd(addAuthored(sim, { kind: 'note', year, lon: null, lat: null, text: note.trim() }));
                setForm(null);
                setNote('');
              }}
            >
              Add note
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

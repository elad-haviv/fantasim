import { RULES_DEFAULT, SIM_LIMITS, cleanSim, rerollSeed, simOf, withSim, type Body, type SimRules, type SimSettings } from '@fantasim/core';
import { Check, Section, Slider, WholeNumberInput } from '../panels/controls';
import { useHistory } from './useHistory';

const RULES: { key: keyof SimRules; label: string; hint: string }[] = [
  { key: 'wars', label: 'Wars', hint: 'States go to war and take each other’s towns' },
  { key: 'faiths', label: 'Faiths', hint: 'Faiths arise, spread and split' },
  { key: 'disasters', label: 'Disasters', hint: 'Plagues, famines and eruptions' },
  { key: 'trade', label: 'Trade routes', hint: 'Roads and sea lanes open between towns' },
  { key: 'drift', label: 'Cultures drift', hint: 'Cultures grow apart and split over the centuries' },
  { key: 'breakaways', label: 'Breakaways', hint: 'States split, lose provinces and collapse' },
];

/** The history settings of a body, in the Planet panel. They are part of the world file; the history itself is worked out again from them. */
export function HistorySection({ body, advanced, onChange }: { body: Body; advanced: boolean; onChange: (body: Body, tag?: string) => void }) {
  const H = useHistory();
  const sim = cleanSim(simOf(body), body.seed);
  const set = (patch: Partial<SimSettings>, tag: string) => onChange(withSim(body, cleanSim({ ...sim, ...patch }, body.seed)), tag ? 'sim-' + tag : undefined);
  const years = sim.runTo - sim.startYear;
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
      <div className="row">
        <label htmlFor="sim-years">Years</label>
        <WholeNumberInput id="sim-years" value={years} min={10} max={SIM_LIMITS.years - sim.startYear} onChange={(v) => set({ runTo: sim.startYear + v }, 'runTo')} />
        <button type="button" className="primary" disabled={!H.canRun || H.running} onClick={H.run} title="Work out the history of this planet with these settings">
          {H.status === 'none' ? 'Run history' : 'Run again'}
        </button>
      </div>
      <Slider
        label="Peoples"
        value={sim.peoples}
        min={Math.max(0, sim.starts.length)}
        max={SIM_LIMITS.peoples}
        step={1}
        hint="How many peoples arrive at the start. With none, nothing happens unless you place it yourself."
        onChange={(v) => set({ peoples: Math.round(v) }, 'peoples')}
      />
      <p className={'hint' + (H.status === 'stale' ? ' bad' : '')} role="status">
        {status}
      </p>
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
        </>
      )}
    </Section>
  );
}

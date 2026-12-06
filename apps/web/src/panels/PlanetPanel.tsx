import { useState } from 'react';
import {
  CELL_COUNTS, MAX_LAYERS, PRESET_NAMES, applyPreset, makeLayer, rerollSeed, type Body, type Layer,
} from '@fantasim/core';
import { LayerCard } from './LayerCard';
import { Section, Segmented, Slider, pct, signed } from './controls';

export function PlanetPanel(props: {
  body: Body;
  thumbs: ImageData[];
  advanced: boolean;
  onAdvanced: (v: boolean) => void;
  onChange: (body: Body, tag?: string) => void;
  onReroll: () => void;
}) {
  const { body: b, advanced } = props;
  const [open, setOpen] = useState<number | null>(null);
  const set = (patch: Partial<Body>, tag: string) => props.onChange({ ...b, ...patch }, tag);
  const setStack = (stack: Layer[], tag = '') => props.onChange({ ...b, stack, preset: 'Custom' }, tag);
  const canAdd = b.stack.length < MAX_LAYERS;

  return (
    <aside className="panel" aria-label="Planet settings">
      <div className="panel-scroll">
        <Section
          title="Planet"
          aside={
            <Segmented
              label="How many settings to show"
              value={advanced ? 'advanced' : 'simple'}
              options={[
                { value: 'simple', label: 'Simple' },
                { value: 'advanced', label: 'Advanced' },
              ]}
              onChange={(v) => props.onAdvanced(v === 'advanced')}
            />
          }
        >
          <div className="row">
            <label htmlFor="planet-name">Name</label>
            <input
              id="planet-name"
              type="text"
              value={b.name}
              onChange={(e) => set({ name: e.target.value }, 'name')}
              onKeyDown={(e) => e.stopPropagation()}
            />
          </div>
          <div className="row">
            <label htmlFor="preset">Start from</label>
            <select
              id="preset"
              value={PRESET_NAMES.includes(b.preset) ? b.preset : ''}
              onChange={(e) => {
                setOpen(null);
                props.onChange(applyPreset(b, e.target.value));
              }}
            >
              {!PRESET_NAMES.includes(b.preset) && <option value="">Custom</option>}
              {PRESET_NAMES.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </div>
          <div className="row">
            <label htmlFor="seed">Seed</label>
            <input
              id="seed"
              type="number"
              min={0}
              max={99999}
              value={b.seed}
              onChange={(e) => set({ seed: Math.max(0, Math.min(99999, Math.round(Number(e.target.value) || 0))) }, 'seed')}
              onKeyDown={(e) => e.stopPropagation()}
            />
            <button type="button" className="primary" onClick={props.onReroll} title="A new planet from the same settings (R)">
              Reroll
            </button>
          </div>
        </Section>

        <Section title="Land and sea">
          <Slider label="Sea level" value={b.sea} min={0.2} max={0.8} step={0.005} format={pct} onChange={(v) => set({ sea: v }, 'sea')} />
          <Slider label="Relief" value={b.curve} min={0.6} max={2.5} step={0.01} hint="Higher keeps lowlands flat and peaks sharp" onChange={(v) => set({ curve: v }, 'curve')} />
        </Section>

        <Section title="Climate">
          <Slider label="Temperature" value={b.temp} min={-0.5} max={0.5} step={0.01} format={signed} onChange={(v) => set({ temp: v }, 'temp')} />
          <Slider label="Rainfall" value={b.wet} min={-0.5} max={0.5} step={0.01} format={signed} onChange={(v) => set({ wet: v }, 'wet')} />
          {advanced && (
            <Slider label="Axial tilt" value={b.tilt} min={0} max={1} step={0.01} format={pct} hint="More tilt means milder poles" onChange={(v) => set({ tilt: v }, 'tilt')} />
          )}
        </Section>

        <Section title="Noise layers" aside={<span className="count">{b.stack.length} of {MAX_LAYERS}</span>}>
          <p className="help">Each layer adds a pattern to the height of the land, from top to bottom. Click a layer to change it.</p>
          {b.stack.length === 0 && <p className="empty">No layers yet, so the planet is a flat ball. Add a layer to raise some land.</p>}
          {b.stack.map((l, i) => (
            <LayerCard
              key={i}
              layer={l}
              index={i}
              count={b.stack.length}
              thumb={props.thumbs[i]}
              advanced={advanced}
              open={open === i}
              canAdd={canAdd}
              onToggle={() => setOpen(open === i ? null : i)}
              onChange={(patch, tag) => setStack(b.stack.map((x, k) => (k === i ? { ...x, ...patch } : x)), tag)}
              onReseed={() => setStack(b.stack.map((x, k) => (k === i ? { ...x, seed: rerollSeed(x.seed, Date.now()) } : x)))}
              onMove={(dir) => {
                const s = b.stack.slice();
                [s[i], s[i + dir]] = [s[i + dir], s[i]];
                setOpen(i + dir);
                setStack(s);
              }}
              onDuplicate={() => {
                const s = b.stack.slice();
                s.splice(i + 1, 0, { ...l, name: l.name + ' copy', seed: rerollSeed(l.seed, i) });
                setOpen(i + 1);
                setStack(s);
              }}
              onDelete={() => {
                setOpen(null);
                setStack(b.stack.filter((_, k) => k !== i));
              }}
            />
          ))}
          <button
            type="button"
            className="add"
            disabled={!canAdd}
            title={canAdd ? 'Add a noise layer' : `A planet can have up to ${MAX_LAYERS} layers`}
            onClick={() => {
              const used = new Set(b.stack.map((l) => l.seed));
              let seed = 1;
              while (used.has(seed)) seed++;
              setOpen(b.stack.length);
              setStack([...b.stack, makeLayer({ name: 'New layer', seed })]);
            }}
          >
            + Add layer
          </button>
        </Section>

        {advanced && (
          <Section title="Mesh">
            <div className="row">
              <label htmlFor="cells">Cells</label>
              <select id="cells" value={b.cells} onChange={(e) => set({ cells: Number(e.target.value) }, 'cells')}>
                {[...new Set([...CELL_COUNTS, b.cells])].sort((x, y) => x - y).map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString('en')}
                  </option>
                ))}
              </select>
            </div>
            <p className="help">
              Rivers and biomes are worked out on this many cells. More cells means finer rivers and a slower build.
            </p>
          </Section>
        )}
      </div>
    </aside>
  );
}

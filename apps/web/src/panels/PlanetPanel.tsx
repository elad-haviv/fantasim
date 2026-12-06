import { useState } from 'react';
import {
  CELL_COUNTS, KIND_LABELS, MAX_IMAGES, MAX_LAYERS, PRESET_NAMES, applyPreset, imageKindFor, insertLayer, moveLayer,
  removeLayer, rerollSeed, type Body, type Layer, type SkyFacts,
} from '@fantasim/core';
import { SkySection } from './SkySection';
import { LAYER_KINDS, LayerCard } from './LayerCard';
import { Section, Segmented, Slider, pct, signed } from './controls';

export function PlanetPanel(props: {
  body: Body;
  /** The planet a moon circles, by name; empty otherwise. */
  parentName: string;
  facts: SkyFacts | null;
  onUniverse: () => void;
  thumbs: ImageData[];
  advanced: boolean;
  onAdvanced: (v: boolean) => void;
  onChange: (body: Body, tag?: string) => void;
  onReroll: () => void;
}) {
  const { body: b, advanced } = props;
  const [open, setOpen] = useState<number | null>(null);
  const [adding, setAdding] = useState(false);
  const set = (patch: Partial<Body>, tag: string) => props.onChange({ ...b, ...patch }, tag);
  const setStack = (stack: Layer[], tag = '') => props.onChange({ ...b, stack, preset: 'Custom' }, tag);
  const canAdd = b.stack.length < MAX_LAYERS;
  // Pictures share a few places on the graphics card, so a planet can use only so many different ones.
  const pictures = new Set(b.stack.filter((l) => l.image && imageKindFor(l) === l.image.kind).map((l) => l.image));
  const pictureRoom = pictures.size < MAX_IMAGES;
  const add = (kind: (typeof LAYER_KINDS)[number]) => {
    const used = new Set(b.stack.map((l) => l.seed));
    let seed = 1;
    while (used.has(seed)) seed++;
    // A distorter bends what comes after it, so it goes in at the top; everything else goes at the bottom.
    const at = kind.top ? 0 : b.stack.length;
    setAdding(false);
    setOpen(at);
    setStack(insertLayer(b.stack, at, { ...kind.make(), seed }));
  };

  return (
    <aside className="panel" aria-label={`${KIND_LABELS[b.kind]} settings`}>
      <div className="panel-scroll">
        <Section
          title={KIND_LABELS[b.kind]}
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
          {b.kind === 'plane' && (
            <p className="help">
              A plane is a mythic realm outside any star system. For now its map is drawn as a globe, like a planet’s; flat
              and disc worlds come later.
            </p>
          )}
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
            <button type="button" className="primary" onClick={props.onReroll} title="A new map from the same settings (R)">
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
        </Section>

        {props.facts && (
          <SkySection body={b} parentName={props.parentName} facts={props.facts} onChange={props.onChange} onUniverse={props.onUniverse} />
        )}

        <Section title="Layers" aside={<span className="count">{b.stack.length} of {MAX_LAYERS}</span>}>
          <p className="help">
            The world is built from these layers, from top to bottom. Most add a pattern to the height of the land; a
            distorter bends the layers below it, and a colour layer tints the map. Click a layer to change it.
          </p>
          {b.stack.length === 0 && <p className="empty">No layers yet, so the planet is a flat ball. Add a layer to raise some land.</p>}
          {b.stack.map((l, i) => (
            <LayerCard
              key={i}
              layer={l}
              index={i}
              stack={b.stack}
              thumb={props.thumbs[i]}
              advanced={advanced}
              open={open === i}
              canAdd={canAdd}
              pictureRoom={pictureRoom}
              onToggle={() => setOpen(open === i ? null : i)}
              onChange={(patch, tag) => setStack(b.stack.map((x, k) => (k === i ? { ...x, ...patch } : x)), tag)}
              onReseed={() => setStack(b.stack.map((x, k) => (k === i ? { ...x, seed: rerollSeed(x.seed, Date.now()) } : x)))}
              onMove={(dir) => {
                setOpen(i + dir);
                setStack(moveLayer(b.stack, i, dir));
              }}
              onDuplicate={() => {
                setOpen(i + 1);
                setStack(insertLayer(b.stack, i + 1, { ...l, name: l.name + ' copy', seed: rerollSeed(l.seed, i), solo: false }));
              }}
              onDelete={() => {
                setOpen(null);
                setStack(removeLayer(b.stack, i));
              }}
            />
          ))}
          <button
            type="button"
            className="add"
            disabled={!canAdd}
            aria-expanded={adding}
            title={canAdd ? 'Choose a kind of layer to add' : `A planet can have up to ${MAX_LAYERS} layers`}
            onClick={() => setAdding(!adding)}
          >
            {adding ? 'Cancel' : '+ Add layer'}
          </button>
          {adding && canAdd && (
            <div className="kinds" role="group" aria-label="Kind of layer to add">
              {LAYER_KINDS.map((k) => (
                <button key={k.id} type="button" disabled={k.picture && !pictureRoom} title={k.picture && !pictureRoom ? 'This planet already uses 4 pictures' : k.text} onClick={() => add(k)}>
                  <b>{k.title}</b>
                  <span>{k.text}</span>
                </button>
              ))}
            </div>
          )}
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

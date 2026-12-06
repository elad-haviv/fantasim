import { useEffect, useRef, useState } from 'react';
import {
  BLEND_LABELS, BLEND_MODES, MASKS, MASK_LABELS, NOISE_LABELS, NOISE_TYPES, type Layer,
} from '@fantasim/core';
import { Select, Slider, pct } from './controls';

const FRACTAL = new Set(['fbm', 'ridged', 'billow', 'turbulence']);

export function LayerCard(props: {
  layer: Layer;
  index: number;
  count: number;
  thumb?: ImageData;
  advanced: boolean;
  open: boolean;
  onToggle: () => void;
  onChange: (patch: Partial<Layer>, tag: string) => void;
  onMove: (dir: -1 | 1) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onReseed: () => void;
  canAdd: boolean;
}) {
  const { layer: l, index: i } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [naming, setNaming] = useState(false);
  useEffect(() => {
    const c = canvas.current;
    if (c && props.thumb) c.getContext('2d')!.putImageData(props.thumb, 0, 0);
  }, [props.thumb]);
  const set = (patch: Partial<Layer>, key: string) => props.onChange(patch, `layer-${i}-${key}`);
  const noisy = l.type !== 'gradient' && l.type !== 'solid';

  return (
    <div className={'layer' + (l.mute ? ' muted' : '') + (props.open ? ' open' : '')}>
      <div className="layer-head">
        <button
          type="button"
          className="thumb"
          onClick={props.onToggle}
          aria-expanded={props.open}
          title={props.open ? 'Hide this layer’s settings' : 'Show this layer’s settings'}
        >
          <canvas ref={canvas} width={64} height={32} />
        </button>
        <div className="layer-title">
          {naming ? (
            <input
              autoFocus
              className="name-input"
              defaultValue={l.name}
              aria-label="Layer name"
              onBlur={(e) => {
                setNaming(false);
                const v = e.target.value.trim();
                if (v && v !== l.name) set({ name: v }, 'name');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
                e.stopPropagation();
              }}
            />
          ) : (
            <button type="button" className="name" onClick={props.onToggle} onDoubleClick={() => setNaming(true)} title="Click for settings, double-click to rename">
              {l.name}
            </button>
          )}
          <span className="sub">
            {NOISE_LABELS[l.type]} · {BLEND_LABELS[l.blend]}
            {l.mask !== 'none' ? ' · ' + MASK_LABELS[l.mask] : ''}
          </span>
        </div>
        <button type="button" className={'icon' + (l.solo ? ' on' : '')} aria-pressed={l.solo} title="Solo: show only this layer" onClick={() => set({ solo: !l.solo }, 'solo')}>
          S
        </button>
        <button type="button" className={'icon' + (l.mute ? '' : ' on')} aria-pressed={!l.mute} title={l.mute ? 'Turn this layer on' : 'Turn this layer off'} onClick={() => set({ mute: !l.mute }, 'mute')}>
          {l.mute ? '○' : '●'}
        </button>
      </div>
      <Slider label="Strength" value={l.op} min={0} max={1} step={0.01} format={pct} onChange={(v) => set({ op: v }, 'op')} />
      {props.open && (
        <div className="layer-body">
          <Select label="Noise" value={l.type} options={NOISE_TYPES} labels={NOISE_LABELS} onChange={(v) => set({ type: v }, 'type')} />
          <Select label="Blend" value={l.blend} options={BLEND_MODES} labels={BLEND_LABELS} onChange={(v) => set({ blend: v }, 'blend')} />
          <Select label="Where" value={l.mask} options={MASKS} labels={MASK_LABELS} onChange={(v) => set({ mask: v }, 'mask')} />
          {noisy && (
            <>
              <Slider label="Feature size" value={l.scale} min={0.3} max={16} step={0.05} hint="Higher means smaller features" onChange={(v) => set({ scale: v }, 'scale')} />
              <Slider label="Warp" value={l.warp} min={0} max={2} step={0.02} hint="Bends the pattern, which breaks up round blobs" onChange={(v) => set({ warp: v }, 'warp')} />
            </>
          )}
          {props.advanced && (
            <>
              {FRACTAL.has(l.type) && (
                <>
                  <Slider label="Octaves" value={l.oct} min={1} max={10} step={1} hint="How many levels of finer detail are added" onChange={(v) => set({ oct: v }, 'oct')} />
                  <Slider label="Roughness" value={l.gain} min={0.2} max={0.8} step={0.01} hint="Gain: how strong each finer level is" onChange={(v) => set({ gain: v }, 'gain')} />
                  <Slider label="Lacunarity" value={l.lac} min={1.5} max={3.5} step={0.05} hint="How much finer each level is than the last" onChange={(v) => set({ lac: v }, 'lac')} />
                </>
              )}
              <Slider label="Contrast" value={l.contrast} min={0.2} max={3} step={0.02} onChange={(v) => set({ contrast: v }, 'contrast')} />
              <Slider label="Offset" value={l.offset} min={-1} max={1} step={0.01} onChange={(v) => set({ offset: v }, 'offset')} />
            </>
          )}
          <div className="layer-actions">
            {noisy && (
              <button type="button" onClick={props.onReseed} title="A new random pattern for this layer only">
                Reroll layer
              </button>
            )}
            <button type="button" disabled={i === 0} onClick={() => props.onMove(-1)} title="Apply earlier">
              ↑
            </button>
            <button type="button" disabled={i === props.count - 1} onClick={() => props.onMove(1)} title="Apply later">
              ↓
            </button>
            <button type="button" disabled={!props.canAdd} onClick={props.onDuplicate}>
              Duplicate
            </button>
            <button type="button" className="danger" onClick={props.onDelete}>
              Delete
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

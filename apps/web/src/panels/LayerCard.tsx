import { useEffect, useRef, useState } from 'react';
import {
  BLEND_HELP, BLEND_LABELS, BLEND_MODES, COLOUR_BLENDS, COLOUR_BLEND_LABELS, COLOUR_SOURCES, COLOUR_SOURCE_LABELS,
  MASKS, MASK_HELP, MASK_LABELS, NOISE_LABELS, NOISE_TYPES, REACHES, REACH_LABELS, ROLES, ROLE_LABELS, canMaskBy, cleanName, imageKindFor, makeLayer,
  maskRefusal,
  type Layer, type LayerImage, type NoiseType,
} from '@fantasim/core';
import { SIZE_MAX, SIZE_MIN, SIZE_STEP, scaleOfSize, sizeOfScale, sizeText } from './featureSize';
import { imageLimitText, imageSizeText, loadLayerImage } from '../images';
import { Check, Colours, Select, Slider, deg, pct } from './controls';

const FRACTAL = new Set<NoiseType>(['fbm', 'ridged', 'billow', 'turbulence']);
const NOISES: NoiseType[] = ['perlin', 'fbm', 'ridged', 'billow', 'turbulence', 'cellular'];
const PATTERN_GROUPS: { title: string; options: NoiseType[] }[] = [
  { title: 'Noise', options: NOISES },
  { title: 'Gradient', options: ['gradient', 'radial', 'linear'] },
  { title: 'Other', options: ['solid', 'image'] },
];
const BLEND_GROUPS = [
  { title: 'Raise and lower', options: ['add', 'subtract', 'replace'] as const },
  { title: 'Keep the higher or lower', options: ['max', 'min'] as const },
  { title: 'Scale', options: ['multiply', 'screen', 'divide'] as const },
  { title: 'Contrast', options: ['overlay', 'hardlight', 'softlight'] as const },
  { title: 'Compare', options: ['difference', 'exclusion'] as const },
];

/** The kinds offered by "Add layer": a name, a line of plain words, and the layer each starts as. */
export const LAYER_KINDS: { id: string; title: string; text: string; top?: boolean; picture?: boolean; make: () => Layer }[] = [
  { id: 'noise', title: 'Noise', text: 'A random pattern: continents, ridges, hills.', make: () => makeLayer({ name: 'Noise', type: 'fbm' }) },
  {
    id: 'gradient', title: 'Gradient', text: 'A smooth slope: round a point, across the world, or equator to poles.',
    // Screen only raises, so the new slope makes a rise round its centre and leaves the rest of the world alone.
    make: () => makeLayer({ name: 'Gradient', type: 'radial', blend: 'screen', op: 0.5 }),
  },
  { id: 'solid', title: 'Flat value', text: 'Raises or lowers everything by the same amount.', make: () => makeLayer({ name: 'Flat value', type: 'solid', op: 0.1 }) },
  {
    id: 'image', title: 'Height map', text: 'A grey picture you load: white is high, black is low.', picture: true,
    make: () => makeLayer({ name: 'Height map', type: 'image', blend: 'replace', op: 1 }),
  },
  {
    id: 'distort', title: 'Distorter', text: 'Bends the layers below it. It is added at the top.', top: true,
    make: () => makeLayer({ name: 'Distorter', role: 'distort', type: 'fbm', scale: 2, op: 0.4 }),
  },
  {
    id: 'colour', title: 'Colour', text: 'Tints the map: one colour or a gradient.',
    make: () => makeLayer({ name: 'Colour', role: 'colour', colourBy: 'height', op: 0.8 }),
  },
  {
    id: 'picture', title: 'Picture', text: 'A colour picture you load, laid over the map.', picture: true,
    make: () => makeLayer({ name: 'Picture', role: 'colour', colourBy: 'image', op: 1, shade: false }),
  },
];

/** A line of plain words on what the open layer does. */
function explain(l: Layer): string {
  if (l.role === 'distort') {
    return 'A distorter adds no height of its own. It pushes the layers below it sideways along its pattern, so straight edges turn into bends and swirls. It has no Solo, since alone it would show nothing: turn it off and on (●) to see what it does.';
  }
  if (l.role === 'colour') {
    return l.colourBy === 'image'
      ? 'This picture is laid over the map’s colours. It does not change the shape of the land.'
      : 'This layer changes the map’s colours only. It does not change the shape of the land.';
  }
  if (l.type === 'image') return 'A height map: white parts of the picture are high land, black parts are deep sea, mid grey is the shore.';
  return '';
}

function subtitle(l: Layer, stack: Layer[]): string {
  const at = stack.indexOf(l);
  const where = l.mask === 'none' || (l.mask === 'layer' && !canMaskBy(stack, at, l.maskLayer)) ? '' : ' · ' + (l.mask === 'layer' ? `masked by ${stack[l.maskLayer]?.name ?? 'a layer'}` : MASK_LABELS[l.mask]);
  if (l.role === 'distort') return `Distorter · ${NOISE_LABELS[l.type]}${where}`;
  if (l.role === 'colour') {
    const from = l.colourBy === 'pattern' ? NOISE_LABELS[l.type] : COLOUR_SOURCE_LABELS[l.colourBy];
    return `Colour · ${from}${where}`;
  }
  return `${NOISE_LABELS[l.type]} · ${BLEND_LABELS[l.blend]}${where}`;
}

/** Choosing and showing a layer's picture. */
function PictureField(props: {
  kind: LayerImage['kind'];
  image: LayerImage | null;
  /** False when the planet already uses as many pictures as it can. */
  room: boolean;
  onChange: (image: LayerImage | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const has = props.image && props.image.kind === props.kind ? props.image : null;
  return (
    <div className="picture">
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        hidden
        aria-label="Picture file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          setError('');
          loadLayerImage(file, props.kind).then(
            (image) => {
              setBusy(false);
              props.onChange(image);
            },
            (err) => {
              setBusy(false);
              setError(err instanceof Error ? err.message : 'That picture could not be loaded.');
            },
          );
        }}
      />
      <div className="picture-row">
        <button type="button" disabled={busy || (!has && !props.room)} onClick={() => input.current?.click()} title="Choose a PNG or JPEG from your computer">
          {busy ? 'Loading…' : has ? 'Change picture…' : 'Load picture…'}
        </button>
        {has ? (
          <span className="hint">
            {has.w} × {has.h}, about {imageSizeText(has)} in the world file
          </span>
        ) : (
          <span className="hint">No picture yet</span>
        )}
      </div>
      {error && <p className="hint bad" role="alert">{error}</p>}
      {!has && !props.room && <p className="hint bad">This planet already uses 4 pictures, which is the most it can hold.</p>}
      <p className="hint">
        Use a flat map of the whole world, twice as wide as it is tall, north at the top
        {props.kind === 'height' ? ', in greys' : ''}. It is scaled down to at most {imageLimitText(props.kind)} and saved
        inside the world file.
      </p>
    </div>
  );
}

export function LayerCard(props: {
  layer: Layer;
  index: number;
  /** The whole stack, for the list of layers a mask can read. */
  stack: Layer[];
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
  /** True while the planet can take another picture. */
  pictureRoom: boolean;
}) {
  const { layer: l, index: i, stack, advanced } = props;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [naming, setNaming] = useState(false);
  const nameButton = useRef<HTMLButtonElement>(null);
  /** How the rename in hand ends: Esc gives it up, and a rename ended from the keyboard puts the focus back on the title. */
  const rename = useRef({ cancelled: false, refocus: false });
  useEffect(() => {
    if (!naming && rename.current.refocus) {
      rename.current.refocus = false;
      nameButton.current?.focus();
    }
  }, [naming]);
  const startNaming = () => {
    rename.current = { cancelled: false, refocus: false };
    setNaming(true);
  };
  useEffect(() => {
    const c = canvas.current;
    if (c && props.thumb) c.getContext('2d')!.putImageData(props.thumb, 0, 0);
  }, [props.thumb]);
  const set = (patch: Partial<Layer>, key: string) => props.onChange(patch, `layer-${i}-${key}`);

  const colour = l.role === 'colour';
  const distort = l.role === 'distort';
  /** Whether the layer's pattern is in use: always, except for a colour layer that takes its colour from elsewhere. */
  const patterned = !colour || l.colourBy === 'pattern';
  const noisy = patterned && NOISES.includes(l.type);
  /** The layers this one's mask can read: those with a value of their own (see `canMaskBy`). */
  const others = stack.map((x, k) => ({ x, k })).filter(({ k }) => canMaskBy(stack, i, k));
  /** A mask left pointing at a layer that can no longer be read, say after that layer was turned into one colour. */
  const lostMask = l.mask === 'layer' && !canMaskBy(stack, i, l.maskLayer);
  const why = explain(l);
  const picture = imageKindFor(l);
  const setMask = (mask: Layer['mask']) => {
    if (mask !== 'layer') return set({ mask, maskLayer: -1 }, 'mask');
    // Start with the layer just above, which is the one most often wanted.
    const first = others.length ? (others.filter(({ k }) => k < i).pop() ?? others[0]).k : -1;
    set({ mask, maskLayer: canMaskBy(stack, i, l.maskLayer) ? l.maskLayer : first }, 'mask');
  };

  return (
    <div className={'layer' + (l.mute ? ' muted' : '') + (props.open ? ' open' : '') + ' role-' + l.role}>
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
              title="Enter keeps the new name, Esc keeps the old one"
              onFocus={(e) => e.target.select()}
              onBlur={(e) => {
                setNaming(false);
                if (rename.current.cancelled) return;
                // A blank name is not kept: the layer goes on being called what it was.
                const v = cleanName(e.target.value, l.name);
                if (v !== l.name) set({ name: v }, 'name');
              }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== 'Escape') return;
                rename.current = { cancelled: e.key === 'Escape', refocus: true };
                (e.target as HTMLInputElement).blur();
                e.stopPropagation();
              }}
            />
          ) : (
            <button
              ref={nameButton}
              type="button"
              className="name"
              onClick={props.onToggle}
              onDoubleClick={startNaming}
              onKeyDown={(e) => {
                if (e.key !== 'F2') return;
                e.preventDefault();
                startNaming();
              }}
              title="Click for settings. Double-click, or press F2, to rename"
            >
              {l.name}
            </button>
          )}
          <span className="sub" title={distort ? 'A distorter bends the layers below it and has no height of its own, so it cannot be shown alone: it has no Solo button. Turn it off and on (●) to see what it does.' : undefined}>
            {subtitle(l, stack)}
          </span>
        </div>
        {!colour && !distort && (
          <button type="button" className={'icon' + (l.solo ? ' on' : '')} aria-pressed={l.solo} title="Solo: show only this layer" onClick={() => set({ solo: !l.solo }, 'solo')}>
            S
          </button>
        )}
        <button type="button" className={'icon' + (l.mute ? '' : ' on')} aria-pressed={!l.mute} title={l.mute ? 'Turn this layer on' : 'Turn this layer off'} onClick={() => set({ mute: !l.mute }, 'mute')}>
          {l.mute ? '○' : '●'}
        </button>
      </div>
      <Slider
        label={colour ? 'Opacity' : distort ? 'Bend' : 'Strength'}
        value={l.op}
        min={0}
        max={1}
        step={0.01}
        format={pct}
        hint={distort ? 'How far the layers below are pushed' : undefined}
        onChange={(v) => set({ op: v }, 'op')}
      />
      {props.open && (
        <div className="layer-body">
          {why && <p className="hint">{why}</p>}

          {colour && (
            <>
              <Select
                label="Colour from"
                value={l.colourBy}
                options={COLOUR_SOURCES}
                labels={COLOUR_SOURCE_LABELS}
                onChange={(v) => set({ colourBy: v, ...(v === 'image' ? { shade: false } : {}) }, 'colourBy')}
              />
              {l.colourBy === 'solid' && <Colours label="Colour" items={[{ name: 'Colour', value: l.c1, onChange: (v) => set({ c1: v }, 'c1') }]} />}
              {l.colourBy !== 'solid' && l.colourBy !== 'image' && (
                <>
                  <Colours
                    label="Colours"
                    items={[
                      { name: 'Low', value: l.c1, onChange: (v) => set({ c1: v }, 'c1') },
                      ...(l.mid ? [{ name: 'Middle', value: l.c2, onChange: (v: string) => set({ c2: v }, 'c2') }] : []),
                      { name: 'High', value: l.c3, onChange: (v) => set({ c3: v }, 'c3') },
                    ]}
                  />
                  <p className="hint">
                    {l.colourBy === 'height' && (l.mid ? 'Low is the deepest sea, the middle is the shore, high is the highest peak.' : 'Low is the deepest sea, high is the highest peak; the shore falls half way between the two colours.')}
                    {l.colourBy === 'latitude' && 'Low is the equator, high is the poles.'}
                    {l.colourBy === 'temperature' && 'Low is frozen, high is hot.'}
                    {l.colourBy === 'moisture' && 'Low is dry, high is wet.'}
                    {l.colourBy === 'pattern' && 'Low is where the pattern below is dark, high is where it is bright.'}
                  </p>
                  <Check label="Middle colour" value={l.mid} hint="Use three colours and not two" onChange={(v) => set({ mid: v }, 'mid')} />
                </>
              )}
              <Select
                label="Lay over"
                value={l.colourBlend}
                options={COLOUR_BLENDS}
                labels={COLOUR_BLEND_LABELS}
                hint="How the colour meets the map’s own colours"
                onChange={(v) => set({ colourBlend: v }, 'colourBlend')}
              />
            </>
          )}

          {patterned && (
            <Select
              label="Pattern"
              value={l.type}
              options={NOISE_TYPES}
              labels={NOISE_LABELS}
              groups={PATTERN_GROUPS}
              onChange={(v) => set({ type: v }, 'type')}
            />
          )}
          {!colour && !distort && (
            <>
              <Select label="Blend" value={l.blend} options={BLEND_MODES} labels={BLEND_LABELS} groups={BLEND_GROUPS} onChange={(v) => set({ blend: v }, 'blend')} />
              <p className="hint">{BLEND_HELP[l.blend]}</p>
            </>
          )}
          {distort && (
            <Select label="Bends" value={l.reach} options={REACHES} labels={REACH_LABELS} onChange={(v) => set({ reach: v }, 'reach')} />
          )}

          {picture && <PictureField kind={picture} image={l.image} room={props.pictureRoom} onChange={(image) => set({ image }, 'image')} />}
          {noisy && (
            <>
              <Slider
                label="Feature size"
                value={sizeOfScale(l.scale)}
                min={SIZE_MIN}
                max={SIZE_MAX}
                step={SIZE_STEP}
                format={() => sizeText(l.scale)}
                hint="How big the shapes of the pattern are. Further right is bigger; 1 is about as wide as the planet’s radius."
                onChange={(v) => set({ scale: scaleOfSize(v) }, 'scale')}
              />
              <Slider label="Warp" value={l.warp} min={0} max={2} step={0.02} hint="Bends this layer’s own pattern, which breaks up round blobs" onChange={(v) => set({ warp: v }, 'warp')} />
            </>
          )}
          {patterned && (l.type === 'radial' || l.type === 'linear') && (
            <>
              <Slider
                label={l.type === 'radial' ? 'Centre: east' : 'Towards: east'}
                value={l.gLon}
                min={-180}
                max={180}
                step={1}
                format={deg}
                hint="Longitude of the point, in degrees east. The small picture shows where it is."
                onChange={(v) => set({ gLon: v }, 'gLon')}
              />
              <Slider
                label={l.type === 'radial' ? 'Centre: north' : 'Towards: north'}
                value={l.gLat}
                min={-90}
                max={90}
                step={1}
                format={deg}
                hint="Latitude of the point, in degrees north"
                onChange={(v) => set({ gLat: v }, 'gLat')}
              />
              {l.type === 'radial' && (
                <Slider label="Reach" value={l.gRadius} min={5} max={180} step={1} format={deg} hint="How far from the centre the slope runs. 180° is the far side of the world." onChange={(v) => set({ gRadius: v }, 'gRadius')} />
              )}
              <p className="hint">
                {l.type === 'radial'
                  ? 'Highest at the centre, falling away to the edge of its reach.'
                  : 'Highest at the chosen point, lowest on the far side of the world.'}
              </p>
            </>
          )}

          <Select
            label="Where"
            value={l.mask}
            options={others.length || l.mask === 'layer' ? MASKS : MASKS.filter((m) => m !== 'layer')}
            labels={MASK_LABELS}
            hint={`Limit the layer to part of the world. ${MASK_LABELS[l.mask]}: ${MASK_HELP[l.mask]}`}
            onChange={setMask}
          />
          {l.mask === 'inland' && (colour || distort) && (
            <p className="hint">{distort ? 'It reads the finished land, as it stands without the inland-only distorters: the same land for the height and for the colours.' : 'It reads the finished land.'}</p>
          )}
          {l.mask === 'layer' && (
            <div
              className="row"
              title="This layer acts where the chosen layer is bright: white in its small picture. Only layers with a value of their own are offered: a pattern, a height image or, for a colour layer, a colour picture’s brightness. A layer of one colour is not. A layer that is switched off still works as a mask."
            >
              <label htmlFor={`mask-layer-${i}`}>Mask layer</label>
              <select id={`mask-layer-${i}`} value={l.maskLayer} onChange={(e) => set({ maskLayer: Number(e.target.value) }, 'maskLayer')}>
                {lostMask && (
                  <option value={l.maskLayer} disabled>
                    {stack[l.maskLayer] && l.maskLayer !== i ? `${l.maskLayer + 1}. ${stack[l.maskLayer].name} (cannot be read)` : 'Choose a layer'}
                  </option>
                )}
                {others.map(({ x, k }) => (
                  <option key={k} value={k}>
                    {k + 1}. {x.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {lostMask && (
            <p className="hint bad" role="note">
              {maskRefusal(stack, i, l.maskLayer) || 'There is no layer for this mask to read.'} Until another is chosen, this layer acts everywhere.
            </p>
          )}

          {advanced && (
            <>
              {l.mask !== 'none' && (
                <Check label="Flip mask" value={l.maskInv} hint="Turn the mask round: act everywhere except where it says" onChange={(v) => set({ maskInv: v }, 'maskInv')} />
              )}
              {patterned && FRACTAL.has(l.type) && (
                <>
                  <Slider label="Octaves" value={l.oct} min={1} max={10} step={1} hint="How many levels of finer detail are added" onChange={(v) => set({ oct: v }, 'oct')} />
                  <Slider label="Roughness" value={l.gain} min={0.2} max={0.8} step={0.01} hint="Gain: how strong each finer level is" onChange={(v) => set({ gain: v }, 'gain')} />
                  <Slider label="Lacunarity" value={l.lac} min={1.5} max={3.5} step={0.05} hint="How much finer each level is than the last" onChange={(v) => set({ lac: v }, 'lac')} />
                </>
              )}
              {patterned && (
                <>
                  <Slider label="Contrast" value={l.contrast} min={0.2} max={3} step={0.02} hint="Stretches the pattern between dark and bright" onChange={(v) => set({ contrast: v }, 'contrast')} />
                  <Slider label="Offset" value={l.offset} min={-1} max={1} step={0.01} hint="Makes the whole pattern brighter or darker" onChange={(v) => set({ offset: v }, 'offset')} />
                </>
              )}
              {colour && l.colourBlend === 'normal' && (
                <Check label="Hill shading" value={l.shade} hint="Keep the light and shade of the hills on top of the colour" onChange={(v) => set({ shade: v }, 'shade')} />
              )}
              <Select
                label="Layer does"
                value={l.role}
                options={ROLES}
                labels={ROLE_LABELS}
                onChange={(v) => set({ role: v, ...(v !== 'height' ? { solo: false } : {}) }, 'role')}
              />
            </>
          )}
          <div className="layer-actions">
            {noisy && (
              <button type="button" onClick={props.onReseed} title="A new random pattern for this layer only">
                Reroll layer
              </button>
            )}
            <button type="button" onClick={startNaming} title="Give this layer another name (F2 on its name)">
              Rename
            </button>
            <button type="button" disabled={i === 0} onClick={() => props.onMove(-1)} title="Move up: apply earlier" aria-label="Move layer up">
              ↑
            </button>
            <button type="button" disabled={i === stack.length - 1} onClick={() => props.onMove(1)} title="Move down: apply later" aria-label="Move layer down">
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

import { useEffect, useId, useRef, useState } from 'react';
import {
  ANNOTATION_KIND_LABELS, ANNOTATION_LIMITS, ICON_LABELS, LABEL_STYLES, LABEL_STYLE_LABELS, MARKER_ICONS, PATH_STYLES,
  PATH_STYLE_LABELS, cleanTags, deletePoint, minPoints, updateAnnotation,
  type Annotation, type Annotations,
} from '@fantasim/core';
import { Segmented, Select, Slider, pct } from '../panels/controls';
import { INK_COLOURS } from './icons';
import { IconGlyph, ToolGlyph } from './ToolStrip';

const LABEL_SIZES: { value: number; label: string }[] = [
  { value: 14, label: 'Small' },
  { value: 20, label: 'Medium' },
  { value: 28, label: 'Large' },
  { value: 40, label: 'Very large' },
];

type Patch = Parameters<typeof updateAnnotation>[2];

function Colours(props: { value: string; onChange: (c: string) => void }) {
  const named = INK_COLOURS.find((c) => c.value === props.value);
  return (
    <div className="row colours">
      <span className="row-label">Colour</span>
      <div className="swatches" role="group" aria-label="Colour">
        {INK_COLOURS.map((c) => (
          <button
            key={c.value}
            type="button"
            className={'swatch' + (c.value === props.value ? ' on' : '')}
            aria-pressed={c.value === props.value}
            aria-label={c.label}
            title={c.label}
            onClick={() => props.onChange(c.value)}
          >
            <i style={{ background: c.value }} />
          </button>
        ))}
        <label className={'swatch custom' + (named ? '' : ' on')} title="Another colour">
          <input type="color" value={props.value} aria-label="Another colour" onChange={(e) => props.onChange(e.target.value)} />
        </label>
      </div>
      <span className="swatch-name">{named ? named.label : props.value}</span>
    </div>
  );
}

/** The selected mark's settings, in a small card on the map. */
export function MarkCard(props: {
  item: Annotation;
  /** The chosen corner of a path or zone. */
  vertex: number | null;
  marks: Annotations;
  onChange: (a: Annotations, tag?: string) => void;
  onVertex: (v: number | null) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const { item, marks } = props;
  const id = useId();
  const first = useRef<HTMLInputElement>(null);
  const set = (patch: Patch, key: string) => props.onChange(updateAnnotation(marks, item.id, patch), `mark-${item.id}-${key}`);
  // Tags are typed as text with commas; the text is kept as typed while the field has the focus.
  const [tagText, setTagText] = useState('');
  const [tagging, setTagging] = useState(false);
  const tags = item.kind === 'label' ? [] : item.tags;
  useEffect(() => {
    if (!tagging) setTagText(tags.join(', '));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, tags.join('\n'), tagging]);
  // A new mark is named straight away: its first field has the focus, with the made-up name selected.
  const fresh = useRef<string | null>(null);
  useEffect(() => {
    if (fresh.current === item.id) return;
    fresh.current = item.id;
    const el = first.current;
    const made = new RegExp(`^${ANNOTATION_KIND_LABELS[item.kind]} \\d+$`);
    if (el && made.test(el.value) && marks.items[marks.items.length - 1]?.id === item.id) {
      el.focus();
      el.select();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);
  const stop = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') (e.target as HTMLElement).blur();
  };
  const shaped = item.kind === 'path' || item.kind === 'zone';
  const what = ANNOTATION_KIND_LABELS[item.kind];

  return (
    <aside className="mark-card" aria-label={`${what} settings`} onKeyDown={stop}>
      <header>
        <ToolGlyph tool={item.kind} colour={item.colour} />
        <h3>{what}</h3>
        <button type="button" onClick={props.onClose} title="Close this card and keep the mark (Esc)">
          Close
        </button>
      </header>

      <div className="row">
        <label htmlFor={id + 'name'}>{item.kind === 'label' ? 'Text' : 'Name'}</label>
        <input
          id={id + 'name'}
          ref={first}
          type="text"
          maxLength={item.kind === 'label' ? ANNOTATION_LIMITS.text : ANNOTATION_LIMITS.name}
          value={item.kind === 'label' ? item.text : item.name}
          placeholder={item.kind === 'label' ? 'What the map should say' : 'Shown on the map'}
          onChange={(e) => set(item.kind === 'label' ? { text: e.target.value } : { name: e.target.value }, 'name')}
        />
      </div>

      {item.kind === 'marker' && (
        <div className="row icons-row">
          <span className="row-label">Icon</span>
          <div className="icon-grid" role="group" aria-label="Icon">
            {MARKER_ICONS.map((ic) => (
              <button
                key={ic}
                type="button"
                className={ic === item.icon ? 'on' : ''}
                aria-pressed={ic === item.icon}
                aria-label={ICON_LABELS[ic]}
                title={ICON_LABELS[ic]}
                onClick={() => set({ icon: ic }, 'icon')}
              >
                <IconGlyph icon={ic} colour={ic === item.icon ? item.colour : undefined} />
              </button>
            ))}
          </div>
        </div>
      )}

      <Colours value={item.colour} onChange={(colour) => set({ colour }, 'colour')} />

      {item.kind === 'path' && (
        <>
          <Slider label="Width" value={item.width} min={ANNOTATION_LIMITS.width[0]} max={8} step={0.5} format={(v) => `${v} px`} onChange={(width) => set({ width }, 'width')} />
          <div className="row">
            <span className="row-label">Line</span>
            <Segmented
              label="Line"
              value={item.style}
              options={PATH_STYLES.map((s) => ({ value: s, label: PATH_STYLE_LABELS[s] }))}
              onChange={(style) => set({ style }, 'style')}
            />
          </div>
        </>
      )}
      {item.kind === 'zone' && (
        <Slider label="Fill" value={item.fill} min={0} max={0.8} step={0.01} format={pct} hint="How strongly the zone is coloured in" onChange={(fill) => set({ fill }, 'fill')} />
      )}
      {item.kind === 'label' && (
        <>
          <div className="row">
            <label htmlFor={id + 'size'}>Size</label>
            <select id={id + 'size'} value={item.size} onChange={(e) => set({ size: Number(e.target.value) }, 'size')}>
              {!LABEL_SIZES.some((s) => s.value === item.size) && <option value={item.size}>{item.size} px</option>}
              {LABEL_SIZES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <Select label="Style" value={item.style} options={LABEL_STYLES} labels={LABEL_STYLE_LABELS} onChange={(style) => set({ style }, 'style')} />
        </>
      )}

      <div className="row">
        <label htmlFor={id + 'group'}>Group</label>
        <select id={id + 'group'} value={item.group} title="The map layer this mark is shown and hidden with" onChange={(e) => set({ group: e.target.value }, 'group')}>
          {marks.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </div>

      {item.kind !== 'label' && (
        <>
          <div className="row">
            <label htmlFor={id + 'tags'}>Tags</label>
            <input
              id={id + 'tags'}
              type="text"
              value={tagText}
              placeholder="holy site, ruin"
              title="Words to find this mark by, with commas between them"
              onFocus={() => setTagging(true)}
              onBlur={() => setTagging(false)}
              onChange={(e) => {
                setTagText(e.target.value);
                set({ tags: cleanTags(e.target.value) }, 'tags');
              }}
            />
          </div>
          <div className="row note-row">
            <label htmlFor={id + 'note'}>Note</label>
            <textarea
              id={id + 'note'}
              rows={2}
              maxLength={ANNOTATION_LIMITS.note}
              value={item.note}
              placeholder="Anything worth remembering about it"
              onChange={(e) => set({ note: e.target.value }, 'note')}
            />
          </div>
        </>
      )}

      {shaped && (
        <p className="help">
          {props.vertex !== null && props.vertex < item.points.length
            ? `${item.kind === 'zone' ? 'Corner' : 'Point'} ${props.vertex + 1} of ${item.points.length} is chosen.`
            : `${item.points.length} ${item.kind === 'zone' ? 'corners' : 'points'}. Drag one to move it; drag a small dot between two to add one.`}
        </p>
      )}
      <div className="mark-actions">
        {shaped && props.vertex !== null && props.vertex < item.points.length && (
          <button
            type="button"
            disabled={item.points.length <= minPoints(item.kind)}
            title={
              item.points.length <= minPoints(item.kind)
                ? `A ${item.kind} keeps at least ${minPoints(item.kind)} ${item.kind === 'zone' ? 'corners' : 'points'}`
                : `Delete only this ${item.kind === 'zone' ? 'corner' : 'point'} (Delete)`
            }
            onClick={() => {
              props.onChange(deletePoint(marks, item.id, props.vertex!));
              props.onVertex(null);
            }}
          >
            Delete {item.kind === 'zone' ? 'corner' : 'point'}
          </button>
        )}
        <button type="button" className="danger" onClick={props.onDelete} title={`Delete this ${what.toLowerCase()} (Delete)`}>
          Delete {what.toLowerCase()}
        </button>
      </div>
    </aside>
  );
}

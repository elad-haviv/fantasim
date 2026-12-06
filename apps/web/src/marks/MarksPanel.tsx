import { useState } from 'react';
import {
  ANNOTATION_LIMITS, DEFAULT_GROUP, addGroup, annotationName, deleteGroup, groupItems, renameGroup, setGroupHidden,
  type Annotation, type Annotations,
} from '@fantasim/core';
import { Section } from '../panels/controls';
import { IconGlyph, ToolGlyph } from './ToolStrip';

/**
 * Map layers: the groups your marks are kept in, each with a switch to show or hide it, and the marks in each.
 * This is the list for what you draw on the map; the noise layers that shape the land are on the other tab.
 */
export function MarksPanel(props: {
  bodyName: string;
  marks: Annotations;
  selected: string | null;
  /** The group new marks go into. */
  active: string;
  onActive: (group: string) => void;
  onChange: (a: Annotations, tag?: string) => void;
  /** Select a mark and fly the map to it. */
  onOpen: (item: Annotation) => void;
}) {
  const { marks } = props;
  const [naming, setNaming] = useState<string | null>(null);
  const canAdd = marks.groups.length < ANNOTATION_LIMITS.groups;
  const active = marks.groups.some((g) => g.id === props.active) ? props.active : DEFAULT_GROUP;

  return (
    <aside className="panel" aria-label="Map layers">
      <div className="panel-scroll">
        <Section title="Map layers" aside={<span className="count">{marks.items.length} {marks.items.length === 1 ? 'mark' : 'marks'}</span>}>
          <p className="help">
            Your own markers, paths, zones and labels on the map of {props.bodyName}, in groups you can show and hide.
          </p>
          {marks.items.length === 0 && (
            <p className="empty">
              Nothing is marked on this map yet. Pick <b>Marker</b>, <b>Path</b>, <b>Zone</b> or <b>Label</b> from the strip
              at the left edge of the map, then click the map.
            </p>
          )}
          {marks.groups.map((g) => {
            const items = groupItems(marks, g.id);
            const isActive = g.id === active;
            return (
              <div key={g.id} className={'group' + (g.hidden ? ' hidden' : '') + (isActive ? ' active' : '')}>
                <div className="group-head">
                  <label className="group-show" title={g.hidden ? `Show the marks in ${g.name}` : `Hide the marks in ${g.name}`}>
                    <input
                      type="checkbox"
                      checked={!g.hidden}
                      aria-label={`Show ${g.name} on the map`}
                      onChange={(e) => props.onChange(setGroupHidden(marks, g.id, !e.target.checked))}
                    />
                  </label>
                  <div className="layer-title">
                    {naming === g.id ? (
                      <input
                        autoFocus
                        className="name-input"
                        defaultValue={g.name}
                        aria-label="Group name"
                        maxLength={ANNOTATION_LIMITS.name}
                        onFocus={(e) => e.target.select()}
                        onBlur={(e) => {
                          setNaming(null);
                          // Esc gives the rename up.
                          if (e.target.dataset.cancelled) return;
                          props.onChange(renameGroup(marks, g.id, e.target.value));
                        }}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter' && e.key !== 'Escape') return;
                          if (e.key === 'Escape') e.currentTarget.dataset.cancelled = '1';
                          e.currentTarget.blur();
                          e.stopPropagation();
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className="name"
                        aria-pressed={isActive}
                        title={isActive ? 'New marks go into this group' : 'Put new marks into this group'}
                        onClick={() => props.onActive(g.id)}
                      >
                        {g.name}
                      </button>
                    )}
                    <span className="sub">
                      {items.length} {items.length === 1 ? 'mark' : 'marks'}
                      {g.hidden ? ' · hidden' : ''}
                    </span>
                  </div>
                  <button type="button" className="group-btn" onClick={() => setNaming(g.id)} title={`Rename the group ${g.name}`}>
                    Rename
                  </button>
                  {g.id !== DEFAULT_GROUP && (
                    <button
                      type="button"
                      className="group-btn danger"
                      title={`Delete the group ${g.name}. Its marks move to ${marks.groups.find((x) => x.id === DEFAULT_GROUP)?.name ?? 'the first group'}.`}
                      onClick={() => {
                        if (isActive) props.onActive(DEFAULT_GROUP);
                        props.onChange(deleteGroup(marks, g.id));
                      }}
                    >
                      Delete
                    </button>
                  )}
                </div>
                {isActive && marks.groups.length > 1 && items.length > 0 && <p className="group-empty">New marks go into this group.</p>}
                {items.length === 0 ? (
                  marks.items.length > 0 && (
                    <p className="group-empty">
                      {isActive ? 'No marks here yet. The next one you place goes into this group.' : 'No marks here yet. Click the group’s name to put new marks into it.'}
                    </p>
                  )
                ) : (
                  <ul className="mark-list">
                    {items.map((it) => (
                      <li key={it.id}>
                        <button
                          type="button"
                          className={'node' + (it.id === props.selected ? ' focus' : '')}
                          aria-pressed={it.id === props.selected}
                          title={g.hidden ? 'Show this group and go to the mark' : 'Select this mark and go to it on the map'}
                          onClick={() => props.onOpen(it)}
                        >
                          <span className="glyph" aria-hidden="true">
                            {it.kind === 'marker' ? <IconGlyph icon={it.icon} colour={it.colour} size={18} /> : <ToolGlyph tool={it.kind} colour={it.colour} size={18} />}
                          </span>
                          <span className="node-name">{annotationName(it)}</span>
                          <span className="node-kind">{it.kind === 'marker' ? 'Marker' : it.kind === 'path' ? 'Path' : it.kind === 'zone' ? 'Zone' : 'Label'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="add"
            disabled={!canAdd}
            title={canAdd ? 'Add a group of marks you can show and hide together' : `A map can have up to ${ANNOTATION_LIMITS.groups} groups`}
            onClick={() => {
              const added = addGroup(marks);
              props.onChange(added.annotations);
              if (added.id) {
                props.onActive(added.id);
                setNaming(added.id);
              }
            }}
          >
            + Add group
          </button>
        </Section>
      </div>
    </aside>
  );
}

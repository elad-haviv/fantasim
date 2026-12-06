import { ANNOTATION_KIND_LABELS, minPoints, type MarkerIcon } from '@fantasim/core';
import { ICONS } from './icons';
import type { Draft, Tool } from './draw';

export const TOOLS: { value: Tool; label: string; key: string; title: string }[] = [
  { value: 'select', label: 'Select', key: 'V', title: 'Select: move the map, and pick up, move and change your marks' },
  { value: 'marker', label: 'Marker', key: 'M', title: 'Marker: click the map to place a point with an icon' },
  { value: 'path', label: 'Path', key: 'P', title: 'Path: click point after point to draw a line, such as a road or a frontier' },
  { value: 'zone', label: 'Zone', key: 'Z', title: 'Zone: click corner after corner to draw an area, such as a forest or a battlefield' },
  { value: 'label', label: 'Label', key: 'L', title: 'Label: click the map to place a line of text' },
];

/** A marker icon as a small picture, for buttons and lists. */
export function IconGlyph({ icon, colour, size = 20 }: { icon: MarkerIcon; colour?: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={ICONS[icon].d} fill={colour ?? 'currentColor'} fillRule="evenodd" />
    </svg>
  );
}

/** The picture for a tool, and for a kind of mark in lists. */
export function ToolGlyph({ tool, colour, size = 20 }: { tool: Tool; colour?: string; size?: number }) {
  const c = colour ?? 'currentColor';
  const svg = { viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true, focusable: false } as const;
  switch (tool) {
    case 'select':
      return <svg {...svg}><path d="M5 2.5v17l4.6-4.3 2.9 6.3 2.6-1.2-2.9-6.2h6.3z" fill={c} /></svg>;
    case 'marker':
      return <IconGlyph icon="pin" colour={c} size={size} />;
    case 'path':
      return (
        <svg {...svg}>
          <path d="M4 19 9.5 8.5 15 14.5 20 5" fill="none" stroke={c} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          <circle cx="4" cy="19" r="2.4" fill={c} /><circle cx="9.5" cy="8.5" r="2.4" fill={c} />
          <circle cx="15" cy="14.5" r="2.4" fill={c} /><circle cx="20" cy="5" r="2.4" fill={c} />
        </svg>
      );
    case 'zone':
      return (
        <svg {...svg}>
          <path d="M4 8.5 13 3.5 20.5 9.5 17.5 19.5 6.5 20.5z" fill={c} fillOpacity="0.28" stroke={c} strokeWidth="2" strokeLinejoin="round" />
        </svg>
      );
    case 'label':
      return <svg {...svg}><path d="M4 4h16v4.5h-2V6.5h-4.8v11.5H16V20H8v-2h2.8V6.5H6v2H4z" fill={c} /></svg>;
  }
}

/** The map tools: one small strip at the left edge of the map. */
export function ToolStrip(props: { tool: Tool; onTool: (t: Tool) => void }) {
  return (
    <div className="tools" role="toolbar" aria-label="Map tools" aria-orientation="vertical">
      {TOOLS.map((t) => (
        <button
          key={t.value}
          type="button"
          className={t.value === props.tool ? 'on' : ''}
          aria-pressed={t.value === props.tool}
          title={`${t.title} (${t.key})`}
          onClick={() => props.onTool(t.value)}
        >
          <ToolGlyph tool={t.value} />
          <span>{t.label}</span>
        </button>
      ))}
    </div>
  );
}

/** One line under the map that says what a click will do while a placing tool is on. */
export function ToolHint(props: { tool: Tool; draft: Draft | null; onFinish: () => void; onCancel: () => void }) {
  const { tool, draft } = props;
  if (tool === 'select') return null;
  const n = draft?.points.length ?? 0;
  let text: string;
  if (tool === 'marker' || tool === 'label') text = `Click the map to place a ${tool}.`;
  else if (n === 0) text = `Click the map to start a ${tool}.`;
  else if (n < minPoints(tool)) text = `Click to add ${tool === 'zone' ? 'corners' : 'points'}. A ${tool} needs at least ${tool === 'zone' ? 'three' : 'two'}.`;
  else text = tool === 'zone' ? 'Click to add corners. Double-click or click the first corner to finish.' : 'Click to add points. Double-click to finish.';
  return (
    <div className="tool-hint" role="status">
      <ToolGlyph tool={tool} size={18} />
      <span>
        <b>{ANNOTATION_KIND_LABELS[tool]}.</b> {text}
      </span>
      {(tool === 'path' || tool === 'zone') && (
        <button type="button" className="primary" disabled={n < minPoints(tool)} onClick={props.onFinish} title="Finish the shape (Enter)">
          Finish
        </button>
      )}
      <button type="button" onClick={props.onCancel} title="Stop without placing anything (Esc)">
        Cancel
      </button>
    </div>
  );
}

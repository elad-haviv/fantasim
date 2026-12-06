import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  hint?: string;
}) {
  const id = useId();
  const text = props.format ? props.format(props.value) : String(Math.round(props.value * 100) / 100);
  return (
    <div className="row" title={props.hint}>
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <output htmlFor={id}>{text}</output>
    </div>
  );
}

/** A number you type, with its unit. Half-typed text is left alone; only a real number is passed on, clamped. */
export function NumberField(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit: string;
  hint?: string;
  onChange: (v: number) => void;
}) {
  const id = useId();
  const [text, setText] = useState(String(props.value));
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setText(String(props.value));
  }, [props.value, editing]);
  return (
    <div className="row" title={props.hint}>
      <label htmlFor={id}>{props.label}</label>
      <input
        id={id}
        type="number"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={text}
        onFocus={() => setEditing(true)}
        onBlur={() => setEditing(false)}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== '' && Number.isFinite(v)) props.onChange(Math.min(props.max, Math.max(props.min, v)));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
          e.stopPropagation();
        }}
      />
      <output htmlFor={id}>{props.unit}</output>
    </div>
  );
}

export function Select<T extends string>(props: {
  label: string;
  value: T;
  options: readonly T[];
  labels?: Record<T, string>;
  /** Headings inside the list, each over some of the options. Options in no group come first. */
  groups?: { title: string; options: readonly T[] }[];
  hint?: string;
  onChange: (v: T) => void;
}) {
  const id = useId();
  const option = (o: T) => (
    <option key={o} value={o}>
      {props.labels ? props.labels[o] : o}
    </option>
  );
  const grouped = new Set(props.groups?.flatMap((g) => g.options));
  return (
    <div className="row" title={props.hint}>
      <label htmlFor={id}>{props.label}</label>
      <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)}>
        {props.options.filter((o) => !grouped.has(o)).map(option)}
        {props.groups?.map((g) => (
          <optgroup key={g.title} label={g.title}>
            {g.options.filter((o) => props.options.includes(o)).map(option)}
          </optgroup>
        ))}
      </select>
    </div>
  );
}

/** A yes or no setting. */
export function Check(props: { label: string; value: boolean; hint?: string; onChange: (v: boolean) => void }) {
  const id = useId();
  return (
    <div className="row tick" title={props.hint}>
      <label htmlFor={id}>{props.label}</label>
      <input id={id} type="checkbox" checked={props.value} onChange={(e) => props.onChange(e.target.checked)} />
    </div>
  );
}

/** One to three colours side by side, each with its own name. */
export function Colours(props: { label: string; items: { name: string; value: string; onChange: (v: string) => void }[] }) {
  return (
    <div className="row" role="group" aria-label={props.label}>
      <span className="row-label">{props.label}</span>
      <div className="colours">
        {props.items.map((c) => (
          <label key={c.name} title={c.name}>
            <input type="color" value={c.value} aria-label={c.name} onChange={(e) => c.onChange(e.target.value)} />
            <span>{c.name}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

export function Section(props: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="section">
      <header>
        <h2>{props.title}</h2>
        {props.aside}
      </header>
      {props.children}
    </section>
  );
}

export function Segmented<T extends string>(props: {
  value: T;
  options: { value: T; label: string; title?: string; disabled?: boolean }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="seg" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          className={o.value === props.value ? 'on' : ''}
          aria-pressed={o.value === props.value}
          disabled={o.disabled}
          title={o.title}
          onClick={() => props.onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export const deg = (v: number) => Math.round(v) + '°';
export const pct = (v: number) => Math.round(v * 100) + '%';
export const signed = (v: number) => (v > 0 ? '+' : '') + Math.round(v * 100);

/**
 * A button that opens a small list of tick boxes under it. A click anywhere else, or Esc, closes the list.
 * It keeps a row of rarely changed switches down to one control.
 */
export function TickMenu(props: {
  label: string;
  title: string;
  items: { key: string; label: string; title: string; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }[];
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    // Caught before the app's own keys, so Esc closes only the list.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  const on = props.items.filter((i) => i.checked && !i.disabled).length;
  return (
    <div className="tickmenu" ref={box}>
      <button ref={button} type="button" aria-haspopup="true" aria-expanded={open} aria-controls={open ? id : undefined} title={props.title} onClick={() => setOpen(!open)}>
        {props.label}
        <span className="tickmenu-count" aria-label={`${on} shown`}>{on}</span>
        <span className="caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="tickmenu-list" id={id} role="group" aria-label={props.title}>
          {props.items.map((i) => (
            <label key={i.key} title={i.title} className={i.disabled ? 'off' : ''}>
              <input type="checkbox" checked={i.checked} disabled={i.disabled} onChange={(e) => i.onChange(e.target.checked)} />
              {i.label}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

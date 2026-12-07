/** The right column of the Lore workspace: where the entry is, its fields, tags, pictures and backlinks, and room for more tabs. */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { LORE_LIMITS, addLoreImage, blankRecord, isBodyScoped, loreOf, removeLoreImage, withRecord, currentBody, type Lore as LoreData, type LoreRecord, type WorldFile } from '@fantasim/core';
import type { Terrain } from '@fantasim/terrain';
import { useHistory } from '../history/useHistory';
import { KIND_WORD } from './index';
import { loadLoreImage } from './images';
import type { LoreSlotProps } from './Lore';
import type { EntryPlace, LoreEntry, LoreIndex } from './types';

type Patch = Partial<Omit<LoreRecord, 'id' | 'body' | 'created'>>;

export interface SidePanelProps {
  entry: LoreEntry | null;
  index: LoreIndex;
  world: WorldFile;
  tab: string;
  onTab: (t: string) => void;
  extra: { id: string; label: string; title?: string; render: (p: LoreSlotProps) => ReactNode }[];
  slot: LoreSlotProps;
  onSelect: (id: string | null) => void;
  onEdit: (e: LoreEntry, patch: Patch, tag?: string) => void;
  onLore: (lore: LoreData | null, tag?: string, full?: string) => void;
  onFold: () => void;
  say: (text: string, bad?: boolean) => void;
  /** Fly the map to the entry, in the year in view. */
  onOpenInMap?: (e: LoreEntry) => void;
}

export function SidePanel(p: SidePanelProps) {
  const tabs = [{ id: 'details', label: 'Details', title: 'Where it is, its fields, tags, pictures and links' }, ...p.extra];
  const tab = tabs.some((t) => t.id === p.tab) ? p.tab : 'details';
  const extra = p.extra.find((t) => t.id === tab);
  return (
    <aside className="lore-side" aria-label="Details of the entry">
      <div className="lore-side-tabs">
        <div className="lore-tabs" role="tablist" aria-label="Right column">
          {tabs.map((t) => (
            <button key={t.id} type="button" role="tab" aria-selected={t.id === tab} className={t.id === tab ? 'on' : ''} onClick={() => p.onTab(t.id)} title={t.title}>
              {t.label}
            </button>
          ))}
        </div>
        <button type="button" className="lore-fold" onClick={p.onFold} title="Hide this column (])" aria-label="Hide the details column">
          ›
        </button>
      </div>
      <div className="lore-side-scroll">{extra ? extra.render(p.slot) : p.entry ? <Details {...p} entry={p.entry} /> : <p className="lore-quiet lore-pad">Open an entry to see where it is, its fields, tags and links.</p>}</div>
    </aside>
  );
}

function Details(p: SidePanelProps & { entry: LoreEntry }) {
  const { entry: e, index } = p;
  const H = useHistory();
  const later = e.exists === false;
  const back = index.backlinks(e.id);
  return (
    <>
      <section className="lore-section">
        <h3>Where</h3>
        {later ? (
          <p className="lore-quiet">Not yet in the world in year {index.year}.</p>
        ) : e.at && e.at.body === index.body ? (
          <Locator terrain={H.terrain} at={e.at} onMap={p.onOpenInMap ? () => p.onOpenInMap!(e) : undefined} />
        ) : (
          <p className="lore-quiet">It has no place on the map. Open in Map works for entries with a place.</p>
        )}
      </section>
      {!later && <Fields {...p} />}
      <Tags {...p} />
      <Pictures {...p} />
      <section className="lore-section">
        <h3>Linked from</h3>
        {back.length ? (
          <ul className="lore-backlinks">
            {back.map((id) => {
              const b = index.entries.get(id);
              return b ? (
                <li key={id}>
                  <button type="button" className="link" onClick={() => p.onSelect(id)}>
                    {b.title}
                  </button>{' '}
                  <small className="lore-quiet">{KIND_WORD[b.kind]}</small>
                </li>
              ) : null;
            })}
          </ul>
        ) : (
          <p className="lore-quiet">No article links here yet. Write [[{e.title}]] in another entry to link it.</p>
        )}
      </section>
      {e.authored && e.key && loreOf(p.world).entries[e.key] && (
        <p className="lore-quiet lore-pad">
          You last changed this on {new Date(loreOf(p.world).entries[e.key].modified).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.
        </p>
      )}
    </>
  );
}

function Fields(p: SidePanelProps & { entry: LoreEntry }) {
  const { entry: e } = p;
  const own = e.ownFields ?? {};
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const rows = Object.entries(e.fields).filter(([k]) => !(e.kind === 'note' && k === 'Kind'));
  const setOwn = (fields: Record<string, string>, tag?: string) => p.onEdit(e, { fields }, tag);
  return (
    <section className="lore-section">
      <h3>Facts</h3>
      {rows.length ? (
        <dl className="lore-fields">
          {rows.map(([k, v]) => {
            const to = e.fieldLinks?.[k];
            const mine = k in own;
            return (
              <div key={k}>
                <dt>
                  {k}
                  {mine && <small className="lore-mine"> yours</small>}
                </dt>
                <dd>
                  {mine ? (
                    <span className="lore-field-edit">
                      <input
                        type="text"
                        value={own[k]}
                        aria-label={`${k}, your value`}
                        maxLength={LORE_LIMITS.fieldValue}
                        onChange={(ev) => setOwn({ ...own, [k]: ev.target.value }, `lore-field:${e.key}:${k}`)}
                        onKeyDown={(ev) => ev.stopPropagation()}
                      />
                      <button
                        type="button"
                        aria-label={`Remove the field ${k}`}
                        title="Remove this field of yours"
                        onClick={() => {
                          const next = { ...own };
                          delete next[k];
                          setOwn(next);
                        }}
                      >
                        ×
                      </button>
                    </span>
                  ) : to ? (
                    <button type="button" className="link" onClick={() => p.onSelect(to)}>
                      {String(v)}
                    </button>
                  ) : (
                    String(typeof v === 'number' && k !== 'Population' && k !== 'Living' ? v : typeof v === 'number' ? v.toLocaleString('en') : v)
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : (
        <p className="lore-quiet">No facts yet. Add one of your own below.</p>
      )}
      <form
        className="lore-add-field"
        onSubmit={(ev) => {
          ev.preventDefault();
          const n = name.trim();
          if (!n) return;
          if (!(n in own) && Object.keys(own).length >= LORE_LIMITS.fields) return p.say(`An entry can have at most ${LORE_LIMITS.fields} fields of yours.`, true);
          setOwn({ ...own, [n]: value.trim() || '—' });
          setName('');
          setValue('');
        }}
      >
        <input type="text" placeholder="Field, such as Motto" aria-label="Name of a new field" value={name} maxLength={LORE_LIMITS.fieldName} onChange={(ev) => setName(ev.target.value)} onKeyDown={(ev) => ev.stopPropagation()} />
        <input type="text" placeholder="Value" aria-label="Value of the new field" value={value} maxLength={LORE_LIMITS.fieldValue} onChange={(ev) => setValue(ev.target.value)} onKeyDown={(ev) => ev.stopPropagation()} />
        <button type="submit" disabled={!name.trim()} title="Add this field. A field with the name of a generated one replaces it.">
          Add
        </button>
      </form>
    </section>
  );
}

function Tags(p: SidePanelProps & { entry: LoreEntry }) {
  const { entry: e, world } = p;
  const [text, setText] = useState('');
  const rec = e.key ? loreOf(world).entries[e.key] : undefined;
  const mine = rec?.tags ?? [];
  const add = () => {
    const t = text.trim().replace(/^#/, '');
    if (!t) return;
    if (mine.length >= LORE_LIMITS.tags) return p.say(`An entry can have at most ${LORE_LIMITS.tags} tags.`, true);
    p.onEdit(e, { tags: [...mine, t] });
    setText('');
  };
  return (
    <section className="lore-section">
      <h3>Tags</h3>
      <div className="lore-tags">
        {e.tags.map((t) => {
          const own = mine.some((m) => m.toLowerCase() === t.toLowerCase());
          return (
            <span key={t} className="lore-chip static">
              #{t}
              {own && (
                <button type="button" aria-label={`Remove the tag ${t}`} title="Remove this tag" onClick={() => p.onEdit(e, { tags: mine.filter((m) => m.toLowerCase() !== t.toLowerCase()) })}>
                  ×
                </button>
              )}
            </span>
          );
        })}
        {!e.tags.length && <span className="lore-quiet">No tags. Tags group entries for search: tag:name.</span>}
      </div>
      <form
        className="lore-add-tag"
        onSubmit={(ev) => {
          ev.preventDefault();
          add();
        }}
      >
        <input type="text" placeholder="New tag" aria-label="New tag" value={text} maxLength={LORE_LIMITS.tag} onChange={(ev) => setText(ev.target.value)} onKeyDown={(ev) => ev.stopPropagation()} />
        <button type="submit" disabled={!text.trim()}>
          Add tag
        </button>
      </form>
    </section>
  );
}

function Pictures(p: SidePanelProps & { entry: LoreEntry }) {
  const { entry: e, world } = p;
  const input = useRef<HTMLInputElement>(null);
  const lore = loreOf(world);
  const [busy, setBusy] = useState(false);
  const pics = e.images.map((id) => lore.images[id]).filter(Boolean);
  const body = currentBody(world).id;
  const load = async (file: File | undefined) => {
    if (!file) return;
    if (e.images.length >= LORE_LIMITS.imagesPerEntry) return p.say(`An entry can have at most ${LORE_LIMITS.imagesPerEntry} pictures.`, true);
    setBusy(true);
    try {
      const im = await loadLoreImage(file);
      const now = new Date().toISOString();
      const added = addLoreImage(loreOf(world), im);
      if (!added) return p.say(`The encyclopaedia holds at most ${LORE_LIMITS.images} pictures.`, true);
      const base = blankRecord(e.id, e.title, now, isBodyScoped(e.id) ? body : null);
      const old = added.lore.entries[e.key!];
      p.onLore(withRecord(added.lore, e.key!, base, { images: [...(old?.images ?? []), added.id], ...(e.kind === 'note' || e.missing ? {} : { title: e.title }) }, now));
      p.say(`Added the picture “${im.name}”. It is kept in the world file.`);
    } catch (err) {
      p.say(err instanceof Error ? err.message : 'That picture could not be loaded.', true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="lore-section">
      <h3>Pictures</h3>
      {pics.length ? (
        <ul className="lore-thumbs">
          {pics.map((im) => (
            <li key={im.id}>
              <img src={im.url} alt={im.name || 'Picture'} />
              <button type="button" aria-label={`Remove the picture ${im.name}`} title="Remove this picture" onClick={() => p.onLore(removeLoreImage(lore, e.key!, im.id, new Date().toISOString()))}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lore-quiet">No pictures. Add a portrait, a coat of arms or a sketch.</p>
      )}
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(ev) => (load(ev.target.files?.[0]), (ev.target.value = ''))} />
      <button type="button" onClick={() => input.current?.click()} disabled={busy}>
        {busy ? 'Loading…' : 'Add a picture'}
      </button>
    </section>
  );
}

// ---- where it is ----

const W = 280, Hh = 140;
const landCache = new WeakMap<Terrain, ImageData>();
function landOf(t: Terrain): ImageData {
  let img = landCache.get(t);
  if (img) return img;
  img = new ImageData(W, Hh);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i] = 0xcd;
    d[i + 1] = 0xd9;
    d[i + 2] = 0xd2;
    d[i + 3] = 255;
  }
  const { n, xyz } = t.mesh;
  const r = Math.max(1, Math.round(Math.sqrt((W * Hh) / n) * 1.2));
  for (let c = 0; c < n; c++) {
    if (t.elev[c] <= 0) continue;
    const x = xyz[c * 3], y = xyz[c * 3 + 1], z = xyz[c * 3 + 2];
    const px = Math.floor(((Math.atan2(y, x) / Math.PI + 1) / 2) * W), py = Math.floor((0.5 - Math.asin(Math.max(-1, Math.min(1, z))) / Math.PI) * Hh);
    for (let dy = 0; dy < r; dy++) for (let dx = 0; dx < r; dx++) {
      const qx = (px + dx) % W, qy = py + dy;
      if (qy >= Hh) continue;
      const o = (qy * W + qx) * 4;
      d[o] = 0xe0;
      d[o + 1] = 0xd0;
      d[o + 2] = 0xa8;
    }
  }
  landCache.set(t, img);
  return img;
}

/** A small flat map of the whole body with the entry's place marked. */
function Locator({ terrain, at, onMap }: { terrain: Terrain | null; at: EntryPlace | null; onMap?: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const land = useMemo(() => (terrain ? landOf(terrain) : null), [terrain]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    if (land) ctx.putImageData(land, 0, 0);
    else {
      ctx.fillStyle = '#efe6d2';
      ctx.fillRect(0, 0, W, Hh);
    }
    ctx.strokeStyle = 'rgba(43,33,24,0.18)';
    ctx.lineWidth = 1;
    for (let i = 1; i < 6; i++) {
      ctx.beginPath();
      ctx.moveTo((i * W) / 6 + 0.5, 0);
      ctx.lineTo((i * W) / 6 + 0.5, Hh);
      ctx.stroke();
    }
    for (let i = 1; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(0, (i * Hh) / 4 + 0.5);
      ctx.lineTo(W, (i * Hh) / 4 + 0.5);
      ctx.stroke();
    }
    if (at) {
      const x = ((at.lon + 180) / 360) * W, y = ((90 - at.lat) / 180) * Hh;
      ctx.strokeStyle = '#2b2118';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#7a3b22';
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }, [land, at?.lon, at?.lat]);
  const label = at ? `Where it is: ${Math.abs(at.lat).toFixed(0)}° ${at.lat >= 0 ? 'N' : 'S'}, ${Math.abs(at.lon).toFixed(0)}° ${at.lon >= 0 ? 'E' : 'W'}` : 'A map of the whole planet';
  return (
    <figure className="lore-locator">
      {onMap ? (
        <button type="button" className="lore-locator-go" onClick={onMap} title="Fly the map here, in the year on the time bar">
          <canvas ref={canvas} width={W} height={Hh} role="img" aria-label={label} />
        </button>
      ) : (
        <canvas ref={canvas} width={W} height={Hh} role="img" aria-label={label} />
      )}
      {at && <figcaption>{label.replace('Where it is: ', '')}{onMap ? '. Click the map to fly there.' : ''}</figcaption>}
      {!terrain && <figcaption className="lore-quiet">The land shows once the planet’s cells are built.</figcaption>}
    </figure>
  );
}

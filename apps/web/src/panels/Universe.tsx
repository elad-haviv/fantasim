import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import {
  KIND_LABELS, LIMITS, STAR_KINDS, STAR_LABELS, addMoon, addPlane, addPlanet, addPortal, addSystem, canDelete, canMove,
  climateInputs, currentRef, deleteNode, deletePortal, duplicateNode, findBody, findSystem, kindLabel, listBodies,
  moveNode, portalsOf, renameNode, rerollSeed, withBody, withPortal, withSystem,
  type Added, type Body, type StarKind, type StarSystem, type WorldFile,
} from '@fantasim/core';

/** What the browser is showing the details of: the world, a star system, the planes, or a body (by id). */
export const WORLD_NODE = 'world';
export const PLANES_NODE = 'planes';

const STAR_COLOURS: Record<StarKind, string> = { yellow: '#e8b730', orange: '#e08a3c', red: '#c8553d', white: '#f4f1e6', blue: '#8fb8e8' };

/** A small picture of a body, from its settings: more sea is bluer, cold is paler, dry and hot is sandier. */
export function swatch(body: Body): CSSProperties {
  const { temp } = climateInputs(body);
  const land = temp < -0.25 ? '#e9eef0' : temp > 0.12 || body.wet < -0.2 ? '#cfa868' : '#7fa56a';
  const sea = temp < -0.25 ? '#a9c3cf' : '#4f86a8';
  const stop = Math.round(Math.min(0.85, Math.max(0.15, 1 - body.sea)) * 100);
  return { background: `radial-gradient(circle at 35% 35%, ${land} 0 ${Math.round(stop * 0.6)}%, ${sea} ${stop}%)` };
}

/** Where you are: World > System > Planet > Moon. The last crumb is the open map and is never shortened away. */
export function Crumbs(props: { world: WorldFile; onOpen: (node: string) => void }) {
  const { world } = props;
  const ref = currentRef(world);
  const crumbs: { node: string; label: string; what: string }[] = [{ node: WORLD_NODE, label: world.name || 'Untitled world', what: 'World' }];
  if (ref.system) crumbs.push({ node: ref.system.id, label: ref.system.name, what: 'Star system' });
  else crumbs.push({ node: PLANES_NODE, label: 'Planes', what: 'Planes' });
  if (ref.parent) crumbs.push({ node: ref.parent.id, label: ref.parent.name, what: 'Planet' });
  crumbs.push({ node: ref.body.id, label: ref.body.name, what: KIND_LABELS[ref.body.kind] });
  return (
    <nav className="crumbs" aria-label="Where you are">
      <ol>
        {crumbs.map((c, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={c.node} className={last ? 'here' : ''}>
              {i > 0 && <span className="crumb-sep" aria-hidden="true">›</span>}
              <button
                type="button"
                aria-current={last ? 'location' : undefined}
                title={last ? `${c.what}: ${c.label}. Its map is open. Show it in the Universe list` : `${c.what}: ${c.label}. Show it in the Universe list`}
                onClick={() => props.onOpen(c.node)}
              >
                {c.label}
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function NameRow(props: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="row">
      <label htmlFor={props.id}>{props.label}</label>
      <input
        id={props.id}
        type="text"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
          e.stopPropagation();
        }}
      />
    </div>
  );
}

/**
 * The universe browser: every star system, planet, moon and plane as a tree.
 * It sits where the settings panel sits, so the map stays in view beside it.
 */
export function UniverseBrowser(props: {
  world: WorldFile;
  focus: string;
  onFocus: (node: string) => void;
  /** A change that goes in the undo history. */
  onWorld: (world: WorldFile, tag?: string) => void;
  /** Open a body's map. */
  onSelect: (id: string) => void;
  onClose: () => void;
  say: (text: string, bad?: boolean) => void;
}) {
  const { world, focus } = props;
  const current = currentRef(world);
  const all = listBodies(world);
  const tree = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tree.current?.querySelector(`[data-node="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focus]);

  const seed = () => rerollSeed(current.body.seed, Date.now());
  const added = (a: Added, what: string, full: string) => {
    if (!a.id) return props.say(full, true);
    props.onWorld(a.world);
    props.onFocus(a.id);
    props.say(what);
  };
  const remove = (id: string, name: string) => {
    const ref = findBody(world, id);
    const up = ref?.parent?.id ?? ref?.system?.id ?? (ref ? PLANES_NODE : WORLD_NODE);
    const next = deleteNode(world, id);
    if (next === world) return;
    props.onWorld(next);
    props.onFocus(up);
    props.say(`Deleted ${name}. Undo brings it back.`);
  };
  const actions = (id: string, name: string, extra?: ReactNode) => {
    const deletable = canDelete(world, id);
    return (
      <div className="node-actions">
        {extra}
        <button type="button" onClick={() => added(duplicateNode(world, id), `Duplicated ${name}.`, 'There is no room for another copy here.')}>
          Duplicate
        </button>
        <button type="button" disabled={!canMove(world, id, -1)} onClick={() => props.onWorld(moveNode(world, id, -1))}>
          Move up
        </button>
        <button type="button" disabled={!canMove(world, id, 1)} onClick={() => props.onWorld(moveNode(world, id, 1))}>
          Move down
        </button>
        <button
          type="button"
          className="danger"
          disabled={!deletable}
          title={deletable ? `Delete ${name}. Undo brings it back` : 'A world needs at least one map, so the last one cannot be deleted'}
          onClick={() => remove(id, name)}
        >
          Delete
        </button>
      </div>
    );
  };

  const row = (node: string, depth: number, glyph: ReactNode, name: string, kind: string, onClick: () => void) => (
    <button
      type="button"
      data-node={node}
      className={'node' + (focus === node ? ' focus' : '')}
      style={{ paddingLeft: 8 + depth * 18 }}
      aria-expanded={focus === node}
      onClick={onClick}
    >
      <span className="glyph" aria-hidden="true">{glyph}</span>
      <span className="node-name">{name}</span>
      <span className="node-kind">{node === current.body.id ? `${kind} · map open` : kind}</span>
    </button>
  );

  const bodyNode = (b: Body, depth: number) => {
    const ref = findBody(world, b.id)!;
    const focused = focus === b.id;
    const portals = b.kind === 'plane' ? portalsOf(world, b.id) : [];
    const others = all.filter((r) => r.body.id !== b.id);
    return (
      <li key={b.id}>
        {row(b.id, depth, <i className={'dot ' + b.kind} style={swatch(b)} />, b.name, kindLabel(ref), () => {
          props.onFocus(b.id);
          props.onSelect(b.id);
        })}
        {focused && (
          <div className="node-detail" style={{ marginLeft: 8 + depth * 18 }}>
            <NameRow id={'name-' + b.id} label="Name" value={b.name} onChange={(v) => props.onWorld(withBody(world, { ...b, name: v }), 'rename-' + b.id)} />
            {b.kind === 'plane' && (
              <>
                <div className="row">
                  <label htmlFor={'note-' + b.id}>Note</label>
                  <input
                    id={'note-' + b.id}
                    type="text"
                    value={b.note}
                    placeholder="What kind of realm is it?"
                    onChange={(e) => props.onWorld(withBody(world, { ...b, note: e.target.value.slice(0, 2000) }), 'note-' + b.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
                      e.stopPropagation();
                    }}
                  />
                </div>
                <h3>Paths and portals</h3>
                {portals.length === 0 && (
                  <p className="empty">
                    {others.length
                      ? 'No way in or out yet. Add a portal to join this plane to a planet, a moon or another plane.'
                      : 'A portal needs somewhere to lead. Add a planet or another plane first.'}
                  </p>
                )}
                {portals.map((p) => (
                  <div className="portal" key={p.id}>
                    <input
                      type="text"
                      aria-label="Name of the portal"
                      value={p.name}
                      onChange={(e) => props.onWorld(withPortal(world, { ...p, name: e.target.value.slice(0, 200) }), 'portal-' + p.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape' || e.key === 'Enter') e.currentTarget.blur();
                        e.stopPropagation();
                      }}
                    />
                    <span className="quiet">leads to</span>
                    <select aria-label="Where the portal leads" value={p.to} onChange={(e) => props.onWorld(withPortal(world, { ...p, to: e.target.value }))}>
                      {others.map((r) => (
                        <option key={r.body.id} value={r.body.id}>
                          {r.body.name}
                        </option>
                      ))}
                    </select>
                    <button type="button" className="danger" onClick={() => props.onWorld(deletePortal(world, p.id))} title={`Delete the portal ${p.name}`}>
                      Delete
                    </button>
                  </div>
                ))}
                <p className="help">Portals are kept with the world. They do not show on the map yet.</p>
              </>
            )}
            {actions(
              b.id,
              b.name,
              <>
                {b.kind === 'planet' && (
                  <button
                    type="button"
                    disabled={b.moons.length >= LIMITS.moons}
                    onClick={() => added(addMoon(world, b.id, seed()), `Added a moon of ${b.name}. Its map is open.`, 'This planet has all the moons it can hold.')}
                  >
                    Add a moon
                  </button>
                )}
                {b.kind === 'plane' && (
                  <button
                    type="button"
                    disabled={!others.length}
                    onClick={() => {
                      const a = addPortal(world, b.id, others[0].body.id);
                      if (a.id) props.onWorld(a.world);
                      else props.say('This world has all the portals it can hold.', true);
                    }}
                  >
                    Add a portal
                  </button>
                )}
              </>,
            )}
          </div>
        )}
        {b.moons.length > 0 && <ul>{b.moons.map((m) => bodyNode(m, depth + 1))}</ul>}
      </li>
    );
  };

  const systemNode = (s: StarSystem) => (
    <li key={s.id}>
      {row(s.id, 1, <span style={{ color: STAR_COLOURS[s.star.kind] }} className="star">✶</span>, s.name, 'Star system', () => props.onFocus(s.id))}
      {focus === s.id && (
        <div className="node-detail" style={{ marginLeft: 26 }}>
          <p className="help">
            Star-system maps arrive in a later milestone. Until then a star system is this list: pick a planet or a moon to
            open its map.
          </p>
          <NameRow id={'name-' + s.id} label="Name" value={s.name} onChange={(v) => props.onWorld(renameNode(world, s.id, v), 'rename-' + s.id)} />
          <NameRow
            id={'star-' + s.id}
            label="Star"
            value={s.star.name}
            onChange={(v) => props.onWorld(withSystem(world, { ...s, star: { ...s.star, name: v.slice(0, 200) } }), 'star-' + s.id)}
          />
          <div className="row">
            <label htmlFor={'starkind-' + s.id}>Star colour</label>
            <select
              id={'starkind-' + s.id}
              value={s.star.kind}
              title="The colour of its light, used in the sky description. Sunlight strength is set on each planet"
              onChange={(e) => props.onWorld(withSystem(world, { ...s, star: { ...s.star, kind: e.target.value as StarKind } }))}
            >
              {STAR_KINDS.map((k) => (
                <option key={k} value={k}>
                  {STAR_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          {actions(
            s.id,
            s.name,
            <button
              type="button"
              disabled={s.bodies.length >= LIMITS.planets}
              onClick={() => added(addPlanet(world, s.id, seed()), `Added a planet to ${s.name}. Its map is open.`, 'This star system has all the planets it can hold.')}
            >
              Add a planet
            </button>,
          )}
        </div>
      )}
      {s.bodies.length ? (
        <ul>{s.bodies.map((b) => bodyNode(b, 2))}</ul>
      ) : (
        <p className="empty" style={{ marginLeft: 44 }}>
          No planets circle {s.star.name} yet. Click {s.name}, then Add a planet.
        </p>
      )}
    </li>
  );

  return (
    <aside className="panel universe" aria-label="Universe">
      <div className="panel-scroll">
        <button type="button" className="back" onClick={props.onClose} title="Close the Universe list (Esc)">
          ‹ Back to the map of {current.body.name}
        </button>
        <section className="section">
          <header>
            <h2>Universe</h2>
            <span className="count">
              {all.length} {all.length === 1 ? 'map' : 'maps'}
            </span>
          </header>
          <p className="help">Every star system, planet, moon and plane in this world. Click one to open its map and change it.</p>
          <div className="tree" ref={tree}>
            <ul>
              <li>
                {row(WORLD_NODE, 0, '◎', world.name || 'Untitled world', 'World', () => props.onFocus(WORLD_NODE))}
                {focus === WORLD_NODE && (
                  <div className="node-detail" style={{ marginLeft: 8 }}>
                    <p className="help">
                      Galaxy and universe maps arrive in a later milestone. Until then the world is this list of star systems
                      and planes.
                    </p>
                    <NameRow id="world-name" label="Name" value={world.name} onChange={(v) => props.onWorld({ ...world, name: v.slice(0, 200) }, 'world-name')} />
                    <div className="node-actions">
                      <button
                        type="button"
                        disabled={world.systems.length >= LIMITS.systems}
                        onClick={() => {
                          const a = addSystem(world, seed());
                          added(a, 'Added a star system with a first planet. Its map is open.', 'This world has all the star systems it can hold.');
                        }}
                      >
                        Add a star system
                      </button>
                      <button
                        type="button"
                        disabled={world.planes.length >= LIMITS.planes}
                        onClick={() => added(addPlane(world, seed()), 'Added a plane. Its map is open.', 'This world has all the planes it can hold.')}
                      >
                        Add a plane
                      </button>
                    </div>
                  </div>
                )}
                {world.systems.length ? (
                  <ul>{world.systems.map(systemNode)}</ul>
                ) : (
                  <p className="empty" style={{ marginLeft: 26 }}>
                    No star systems. Click the world above, then Add a star system, to get a sun and a first planet.
                  </p>
                )}
              </li>
              <li>
                {row(PLANES_NODE, 0, '◇', 'Planes', world.planes.length ? `${world.planes.length} mythic` : 'Mythic realms', () => props.onFocus(PLANES_NODE))}
                {focus === PLANES_NODE && (
                  <div className="node-detail" style={{ marginLeft: 8 }}>
                    <p className="help">
                      A plane is a mythic realm with its own map, outside any star system: an underworld, a heaven, a world
                      tree. Portals join planes to planets, moons and each other.
                    </p>
                    <div className="node-actions">
                      <button
                        type="button"
                        disabled={world.planes.length >= LIMITS.planes}
                        onClick={() => added(addPlane(world, seed()), 'Added a plane. Its map is open.', 'This world has all the planes it can hold.')}
                      >
                        Add a plane
                      </button>
                    </div>
                  </div>
                )}
                {world.planes.length ? (
                  <ul>{world.planes.map((b) => bodyNode(b, 1))}</ul>
                ) : (
                  focus !== PLANES_NODE && (
                    <p className="empty" style={{ marginLeft: 26 }}>
                      No planes yet. Click Planes, then Add a plane, to start a mythic realm with its own map.
                    </p>
                  )
                )}
              </li>
            </ul>
          </div>
        </section>
      </div>
    </aside>
  );
}

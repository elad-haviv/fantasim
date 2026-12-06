import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION, GENERATOR_VERSION, KIND_LABELS, WorldFileError, currentRef, findBody, findSystem, generatorChanged, newWorld,
  packStack, parseWorld, rerollSeed, selectBody, skyFacts, withBody, type Body,
} from '@fantasim/core';
import type { MapStyle, Overlay, Projection, View } from '@fantasim/render';
import { PROJECTIONS, isTilted, nextProjection, northUp, withProjection, zoomView } from '@fantasim/render';
import { BIOMES, terrainKey as keyOfTerrain, type Terrain } from '@fantasim/terrain';
import { MapView, type HoverInfo } from './MapView';
import { MarkCard } from './marks/MarkCard';
import { MarksPanel } from './marks/MarksPanel';
import { ToolHint, ToolStrip } from './marks/ToolStrip';
import { MARK_KEYS, useMarks } from './marks/useMarks';
import { PlanetPanel } from './panels/PlanetPanel';
import { Crumbs, PLANES_NODE, UniverseBrowser, WORLD_NODE } from './panels/Universe';
import { Segmented, TickMenu } from './panels/controls';
import { autosave, downloadWorld, loadAutosave, loadPrefs, savePrefs } from './storage';
import { useWorld } from './store';
import { TerrainClient } from './terrainClient';

interface Prefs {
  view: View;
  /** How the map is painted. A preference of this browser, not part of the world file. */
  mapStyle: MapStyle;
  clouds: boolean;
  overlay: Overlay;
  overlayAlpha: number;
  graticule: boolean;
  contours: boolean;
  rivers: boolean;
  mesh: boolean;
  advanced: boolean;
  panel: boolean;
  /** Which tab of the left panel is open: the body's settings or the map layers. */
  side: 'body' | 'marks';
  welcomed: boolean;
}

const DEFAULT_PREFS: Prefs = {
  view: { lon: 0, lat: 0.25, zoom: 1, proj: 'globe' },
  mapStyle: 'atlas',
  clouds: true,
  overlay: 'none',
  overlayAlpha: 0.75,
  graticule: false,
  contours: false,
  rivers: true,
  mesh: false,
  advanced: false,
  panel: true,
  side: 'body',
  welcomed: false,
};

const OVERLAYS: { value: Overlay; label: string }[] = [
  { value: 'none', label: 'No overlay' },
  { value: 'height', label: 'Height overlay' },
  { value: 'biome', label: 'Biome overlay' },
  { value: 'water', label: 'Water overlay' },
];

const KEYS: [string, string][] = [
  ['Drag', 'Move the map'],
  ['Scroll', 'Zoom in and out'],
  ['Double-click', 'Centre and zoom in'],
  ...MARK_KEYS,
  ['Arrows', 'Move the map'],
  ['+  −', 'Zoom'],
  ['G', 'Next map shape'],
  ['S', 'Switch between atlas and satellite style'],
  ['O', 'Next overlay'],
  ['R', 'Reroll the planet'],
  ['[', 'Hide or show the settings'],
  ['U', 'Open or close the Universe list'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Shift Z', 'Redo'],
  ['Ctrl S', 'Save the world as a file'],
  ['Ctrl O', 'Open a world file'],
  ['?', 'This list'],
  ['Esc', 'Close'],
];

const deg = (rad: number, pos: string, neg: string) => `${Math.abs((rad * 180) / Math.PI).toFixed(1)}° ${rad >= 0 ? pos : neg}`;
const metres = (e: number) =>
  e > 0 ? `${Math.round((e * 8800) / 10) * 10} m` : `${Math.round((-e * 9000) / 10) * 10} m deep`;
const celsius = (t: number) => `${Math.round(-32 + t * 66)} °C`;

function Legend({ overlay, terrain }: { overlay: Overlay; terrain: Terrain | null }) {
  if (overlay === 'none') return null;
  if (overlay === 'biome') {
    const counts = terrain?.stats.biomeCounts;
    const total = terrain?.stats.cells ?? 1;
    const rows = BIOMES.map((b, i) => ({ b, share: counts ? counts[i] / total : 0 })).filter((r) => !counts || r.share > 0.002);
    return (
      <div className="legend" aria-label="Biome colours">
        <h3>Biomes</h3>
        <ul>
          {rows.map(({ b, share }) => (
            <li key={b.name}>
              <i style={{ background: `rgb(${b.color.join(',')})` }} />
              <span>{b.name}</span>
              {counts && <em>{share < 0.01 ? '<1' : Math.round(share * 100)}%</em>}
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const height = overlay === 'height';
  return (
    <div className="legend" aria-label={height ? 'Height colours' : 'Water colours'}>
      <h3>{height ? 'Height' : 'Water'}</h3>
      <div className={'ramp ' + (height ? 'ramp-land' : 'ramp-wet')} />
      <div className="ramp-ends">
        <span>{height ? 'Shore' : 'Dry land'}</span>
        <span>{height ? 'Peaks' : 'Wet land'}</span>
      </div>
      <div className="ramp ramp-sea" />
      <div className="ramp-ends">
        <span>Shallow sea</span>
        <span>Deep sea</span>
      </div>
      {height ? <p>Lines join places of equal height.</p> : <p>Rivers are drawn where enough rain gathers.</p>}
    </div>
  );
}

export function App() {
  const { world, canUndo, canRedo, setWorld, nudgeWorld, replaceWorld, undo, redo } = useWorld(useMemo(() => newWorld(), []));
  const [prefs, setPrefsState] = useState<Prefs>(() => loadPrefs(DEFAULT_PREFS));
  const [terrain, setTerrain] = useState<Terrain | null>(null);
  const [building, setBuilding] = useState(true);
  const [thumbs, setThumbs] = useState<ImageData[]>([]);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // The universe browser takes the place of the settings panel; `universe` is the node it shows the details of.
  const [universe, setUniverse] = useState<string | null>(null);
  const here = currentRef(world);
  const body = here.body;
  const packed = useMemo(() => packStack(body), [body]);
  const facts = useMemo(() => skyFacts(world, body.id), [world, body.id]);
  // Undo, redo or opening a file can remove what the browser was showing: fall back to the world.
  const universeNode =
    universe === null || universe === WORLD_NODE || universe === PLANES_NODE || findBody(world, universe) || findSystem(world, universe)
      ? universe
      : WORLD_NODE;

  const setPrefs = useCallback((patch: Partial<Prefs>) => setPrefsState((p) => ({ ...p, ...patch })), []);
  useEffect(() => {
    const id = setTimeout(() => savePrefs(prefs), 400);
    return () => clearTimeout(id);
  }, [prefs]);

  const say = useCallback((text: string, bad = false) => setNotice({ text, bad }), []);
  useEffect(() => {
    if (!notice) return;
    const id = setTimeout(() => setNotice(null), notice.bad ? 9000 : 4500);
    return () => clearTimeout(id);
  }, [notice]);

  const openText = useCallback(
    (text: string, quiet = false) => {
      try {
        const w = parseWorld(text);
        replaceWorld(w);
        if (!quiet) {
          say(
            generatorChanged(w)
              ? `Opened “${w.name}”. It was made with generator ${w.generator}; this app uses ${GENERATOR_VERSION}, so the planet may look different.`
              : `Opened “${w.name}”.`,
            generatorChanged(w),
          );
        }
      } catch (err) {
        say(err instanceof WorldFileError ? err.message : 'That file could not be opened.', true);
      }
    },
    [replaceWorld, say],
  );

  // Pick up the world from the last visit.
  useEffect(() => {
    loadAutosave()
      .then((text) => text && openText(text, true))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, [openText]);
  useEffect(() => {
    if (!loaded) return;
    const id = setTimeout(() => autosave(world).catch(() => undefined), 600);
    return () => clearTimeout(id);
  }, [world, loaded]);

  // The real planet, on cells, in a worker. The GPU preview does not wait for it.
  const client = useRef<TerrainClient | null>(null);
  useEffect(() => {
    const c = new TerrainClient(
      (t, error) => {
        if (t) setTerrain(t);
        else if (error) say('The planet’s cells could not be built: ' + error, true);
      },
      setBuilding,
    );
    client.current = c;
    return () => c.dispose();
  }, [say]);
  // Only what the generator reads: a new name, note or moon does not rebuild the cells, and nor does a colour layer.
  const terrainKey = useMemo(() => keyOfTerrain(packed, body.cells), [packed, body.cells]);
  useEffect(() => {
    if (!loaded) return;
    setBuilding(true);
    const id = setTimeout(() => client.current?.request(body), 220);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainKey, loaded]);

  const changeBody = useCallback((b: Body, tag?: string, held?: boolean) => setWorld(withBody(world, b), tag, held), [world, setWorld]);
  const view = prefs.view;
  const marks = useMarks({ body, changeBody, view, setView: (v) => setPrefs({ view: v }), say });
  const reroll = useCallback(() => {
    changeBody({ ...body, seed: rerollSeed(body.seed, Date.now()) });
  }, [body, changeBody]);
  const save = useCallback(() => {
    downloadWorld(world);
    say('Saved as a .fantasim file in your downloads.');
  }, [world, say]);
  const startNew = useCallback(() => {
    const seed = rerollSeed(body.seed, Date.now());
    setWorld(newWorld('Continents', seed));
    say('A new world. Undo brings the last one back.');
  }, [body.seed, setWorld, say]);
  const readFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      file.text().then((t) => openText(t), () => say('That file could not be read.', true));
    },
    [openText, say],
  );

  const stateRef = useRef({ prefs, keysOpen, universe: universeNode, at: body.id, marks });
  stateRef.current = { prefs, keysOpen, universe: universeNode, at: body.id, marks };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      // Sliders, tick boxes and the colour picker take no text, so the map keys still work from them.
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA') && !['range', 'checkbox', 'color'].includes((el as HTMLInputElement).type);
      const { prefs: p, keysOpen: ko, universe: uo, at } = stateRef.current;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === 'y') return e.preventDefault(), redo();
      if (mod && k === 's') return e.preventDefault(), save();
      if (mod && k === 'o') return e.preventDefault(), fileInput.current?.click();
      if (mod || e.altKey) return;
      if (e.key === 'Escape') {
        if (ko) setKeysOpen(false);
        else if (typing) el!.blur();
        else if (stateRef.current.marks.escape()) return;
        else if (uo !== null) setUniverse(null);
        return;
      }
      if (typing) return;
      // The arrow keys belong to a slider that has the focus: they change its value, not the view.
      if (e.key.startsWith('Arrow') && el?.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range') return;
      if (!ko && stateRef.current.marks.key(e)) return e.preventDefault();
      const step = 0.35 / p.view.zoom;
      if (k === 'g') setPrefs({ view: withProjection(p.view, nextProjection(p.view.proj)) });
      else if (k === 's') setPrefs({ mapStyle: p.mapStyle === 'satellite' ? 'atlas' : 'satellite' });
      else if (k === 'o') setPrefs({ overlay: OVERLAYS[(OVERLAYS.findIndex((o) => o.value === p.overlay) + 1) % OVERLAYS.length].value });
      else if (k === 'r') reroll();
      else if (e.key === '[') setPrefs({ panel: !p.panel });
      else if (k === 'u') setUniverse(uo === null ? at : null);
      else if (e.key === '?') setKeysOpen(!ko);
      else if (e.key === '+' || e.key === '=') setPrefs({ view: zoomView(p.view, 1.4) });
      else if (e.key === '-' || e.key === '_') setPrefs({ view: zoomView(p.view, 1 / 1.4) });
      else if (e.key === 'ArrowLeft') setPrefs({ view: { ...p.view, lon: p.view.lon - step } });
      else if (e.key === 'ArrowRight') setPrefs({ view: { ...p.view, lon: p.view.lon + step } });
      else if (e.key === 'ArrowUp') setPrefs({ view: { ...p.view, lat: Math.min(Math.PI / 2, p.view.lat + step) } });
      else if (e.key === 'ArrowDown') setPrefs({ view: { ...p.view, lat: Math.max(-Math.PI / 2, p.view.lat - step) } });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, save, reroll, setPrefs]);

  const stopFly = marks.stopFly;
  const onView = useCallback(
    (view: View) => {
      stopFly(); // the hand on the map wins over a flight to a mark
      setPrefs({ view });
    },
    [setPrefs, stopFly],
  );
  const onMapError = useCallback((m: string) => setFatal(m), []);
  const stats = terrain?.stats;

  return (
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        readFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar">
        <div className="wordmark" title={`Fantasim ${APP_VERSION}`}>
          Fantasim
        </div>
        <Segmented
          label="Workspace"
          value="map"
          onChange={() => undefined}
          options={[
            { value: 'map', label: 'Map' },
            { value: 'lore', label: 'Lore', disabled: true, title: 'The encyclopaedia arrives in a later milestone' },
            { value: 'narrative', label: 'Narrative', disabled: true, title: 'History and stories arrive in a later milestone' },
          ]}
        />
        <Crumbs world={world} onOpen={setUniverse} />
        <button
          type="button"
          className="universe-toggle"
          aria-pressed={universeNode !== null}
          onClick={() => setUniverse(universeNode === null ? body.id : null)}
          title="Every star system, planet, moon and plane in this world (U)"
        >
          Universe
        </button>
        <div className="spacer" />
        <button type="button" onClick={undo} disabled={!canUndo} title="Undo (Ctrl Z)">
          Undo
        </button>
        <button type="button" onClick={redo} disabled={!canRedo} title="Redo (Ctrl Shift Z)">
          Redo
        </button>
        <span className="sep" />
        <button type="button" onClick={startNew} title="Start a new world">
          New
        </button>
        <button type="button" onClick={() => fileInput.current?.click()} title="Open a .fantasim file (Ctrl O)">
          Open
        </button>
        <button type="button" className="primary" onClick={save} title="Save the world as a .fantasim file (Ctrl S)">
          Save
        </button>
        <button type="button" className="round" onClick={() => setKeysOpen(true)} title="Keys (?)" aria-label="Keys">
          ?
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".fantasim,application/json"
          hidden
          onChange={(e) => {
            readFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </header>

      <div className="main">
        {universeNode !== null ? (
          <UniverseBrowser
            world={world}
            focus={universeNode}
            onFocus={setUniverse}
            onWorld={setWorld}
            onSelect={(id) => nudgeWorld(selectBody(world, id))}
            onClose={() => setUniverse(null)}
            say={say}
          />
        ) : prefs.panel && (
          <div className="side">
            <div className="side-tabs">
              <Segmented
                label="What the panel shows"
                value={prefs.side}
                options={[
                  { value: 'body', label: KIND_LABELS[body.kind], title: `The settings and noise layers of ${body.name}` },
                  { value: 'marks', label: 'Map layers', title: 'Your own markers, paths, zones and labels, in groups you can hide' },
                ]}
                onChange={(side) => setPrefs({ side })}
              />
            </div>
            {prefs.side === 'marks' ? (
              <MarksPanel
                bodyName={body.name}
                marks={marks.data}
                selected={marks.selected?.id ?? null}
                active={marks.group}
                onActive={marks.setGroup}
                onChange={marks.change}
                onOpen={marks.open}
              />
            ) : (
              <PlanetPanel
                body={body}
                parentName={here.parent?.name ?? ''}
                facts={facts}
                onUniverse={() => setUniverse(body.id)}
                thumbs={thumbs}
                advanced={prefs.advanced}
                onAdvanced={(advanced) => setPrefs({ advanced })}
                onChange={changeBody}
                onReroll={reroll}
              />
            )}
          </div>
        )}
        <div className="stage">
          {fatal ? (
            <div className="fatal">
              <h2>The map cannot be drawn here</h2>
              <p>{fatal}</p>
            </div>
          ) : (
            <MapView
              marks={marks.map}
              packed={packed}
              layerCount={body.stack.length}
              terrain={terrain}
              view={prefs.view}
              onView={onView}
              style={prefs.mapStyle}
              clouds={prefs.clouds}
              overlay={prefs.overlay}
              overlayAlpha={prefs.overlayAlpha}
              graticule={prefs.graticule}
              contours={prefs.contours}
              rivers={prefs.rivers}
              mesh={prefs.mesh && prefs.advanced}
              onHover={setHover}
              onThumbs={setThumbs}
              onFps={setFps}
              onError={onMapError}
            />
          )}

          <div className="toolbar">
            <button type="button" className="panel-toggle" onClick={() => setPrefs({ panel: !prefs.panel })} title="Hide or show the settings ([)" aria-pressed={prefs.panel}>
              {prefs.panel ? '‹ Settings' : 'Settings ›'}
            </button>
            <select
              className="shape"
              aria-label="Map shape"
              title="Map shape (G for the next)"
              value={prefs.view.proj}
              onChange={(e) => {
                setPrefs({ view: withProjection(prefs.view, e.target.value as Projection) });
                e.target.blur(); // so the map keys work again straight away
              }}
            >
              {PROJECTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
            <Segmented
              label="Map style"
              value={prefs.mapStyle}
              options={[
                { value: 'atlas', label: 'Atlas', title: 'Parchment atlas style (S)' },
                { value: 'satellite', label: 'Satellite', title: 'Realistic colours, as seen from orbit (S)' },
              ]}
              onChange={(mapStyle) => setPrefs({ mapStyle })}
            />
            <select
              className="shape"
              aria-label="Overlay"
              title="A coloured overlay on the map (O for the next)"
              value={prefs.overlay}
              onChange={(e) => {
                setPrefs({ overlay: e.target.value as Overlay });
                e.target.blur();
              }}
            >
              {OVERLAYS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            {prefs.overlay !== 'none' && (
              <input
                className="alpha"
                type="range"
                min={0.2}
                max={1}
                step={0.01}
                value={prefs.overlayAlpha}
                aria-label="Overlay strength"
                title="Overlay strength"
                onChange={(e) => setPrefs({ overlayAlpha: Number(e.target.value) })}
              />
            )}
            <TickMenu
              label="Show"
              title="What is drawn on the map"
              items={[
                { key: 'rivers', label: 'Rivers', title: 'Draw the rivers', checked: prefs.rivers, onChange: (rivers) => setPrefs({ rivers }) },
                { key: 'grid', label: 'Grid', title: 'Lines of longitude and latitude, every 15 degrees', checked: prefs.graticule, onChange: (graticule) => setPrefs({ graticule }) },
                { key: 'contours', label: 'Contours', title: 'Lines that join places of equal height', checked: prefs.contours, onChange: (contours) => setPrefs({ contours }) },
                {
                  key: 'clouds',
                  label: 'Clouds',
                  title: prefs.mapStyle === 'satellite' ? 'A layer of cloud over the satellite picture' : 'Clouds are drawn in the satellite style only',
                  checked: prefs.clouds,
                  disabled: prefs.mapStyle !== 'satellite',
                  onChange: (clouds) => setPrefs({ clouds }),
                },
                ...(prefs.advanced
                  ? [{ key: 'cells', label: 'Cells', title: 'The cell mesh the planet is computed on.', checked: prefs.mesh, onChange: (mesh: boolean) => setPrefs({ mesh }) }]
                  : []),
              ]}
            />
            {isTilted(prefs.view) && (
              <button type="button" onClick={() => setPrefs({ view: northUp(prefs.view) })} title="Set the map upright again, with north at the top">
                North up
              </button>
            )}
            {prefs.view.zoom !== 1 && (
              <button type="button" onClick={() => setPrefs({ view: { ...prefs.view, zoom: 1 } })} title="Show the whole planet">
                Whole planet
              </button>
            )}
          </div>

          <Legend overlay={prefs.overlay} terrain={terrain} />

          {!fatal && <ToolStrip tool={marks.tool} onTool={marks.setTool} />}
          {!fatal && <ToolHint tool={marks.tool} draft={marks.draft} onFinish={marks.finish} onCancel={marks.cancel} />}
          {marks.selected && (
            <MarkCard
              item={marks.selected}
              vertex={marks.vertex}
              marks={marks.data}
              onChange={marks.change}
              onVertex={marks.setVertex}
              onDelete={marks.remove}
              onClose={marks.deselect}
            />
          )}

          {!prefs.welcomed && (
            <div className="coach" role="note">
              <h3>Start here</h3>
              <p>
                This is {body.name}. Drag to turn it and scroll to zoom. <b>Reroll</b> gives a new planet, and the noise
                layers on the left shape the land. <b>Universe</b> in the top bar lists every system, planet and moon.
                The tools at the left edge of the map place your own markers, paths, zones and labels.
              </p>
              <button type="button" className="primary" onClick={() => setPrefs({ welcomed: true })}>
                Got it
              </button>
            </div>
          )}

          {notice && (
            <div className={'toast' + (notice.bad ? ' bad' : '')} role="status">
              {notice.text}
            </div>
          )}
        </div>
      </div>

      <footer className="status">
        <div className="readout">
          {hover ? (
            <>
              <span>
                {deg(hover.lat, 'N', 'S')}, {deg(hover.lon, 'E', 'W')}
              </span>
              {hover.cell && (
                <>
                  <b>{hover.cell.biome}</b>
                  <span>{metres(hover.cell.elev)}</span>
                  <span title="A rough yearly average">{celsius(hover.cell.temp)}</span>
                  {hover.cell.elev > 0 && <span>{Math.round(hover.cell.moist * 100)}% moisture</span>}
                  {hover.cell.river && <span>river</span>}
                </>
              )}
            </>
          ) : (
            <span className="quiet">Point at the map to read a place.</span>
          )}
        </div>
        <div className="facts">
          {building ? (
            <span className="busy">Working out cells, rivers and biomes…</span>
          ) : stats ? (
            <span title="The map you see is a live preview; these are the real cells behind it.">
              {stats.cells.toLocaleString('en')} cells · {Math.round(stats.landFraction * 100)}% land · {stats.rivers} rivers · built in {stats.ms} ms
            </span>
          ) : null}
          {fps !== null && <span title="Frame rate while the map was last being moved">{fps} fps</span>}
        </div>
      </footer>

      {keysOpen && (
        <div className="scrim" onClick={() => setKeysOpen(false)}>
          <div className="sheet" role="dialog" aria-label="Keys" onClick={(e) => e.stopPropagation()}>
            <header>
              <h2>Keys</h2>
              <button type="button" onClick={() => setKeysOpen(false)}>
                Close
              </button>
            </header>
            <dl>
              {KEYS.map(([k, what]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{what}</dd>
                </div>
              ))}
            </dl>
            <p className="quiet">
              Fantasim {APP_VERSION}, generator {GENERATOR_VERSION}. Worlds stay in this browser until you save them as a file.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

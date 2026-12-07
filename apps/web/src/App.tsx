import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APP_VERSION, GENERATOR_VERSION, KIND_LABELS, WorldFileError, currentRef, findBody, findSystem, generatorChanged, newWorld, simulatorChanged, addAuthored, cleanSim, simOf, startsOf, withSim, withStart,
  packStack, readWorld, rerollSeed, selectBody, skyFacts, withBody, type Body, type WorldFile,
} from '@fantasim/core';
import type { MapStyle, Overlay as RenderOverlay, Projection, View } from '@fantasim/render';
import { PROJECTIONS, isTilted, nextProjection, northUp, withProjection, zoomView } from '@fantasim/render';
import { BIOMES, terrainKey as keyOfTerrain, type Terrain } from '@fantasim/terrain';
import { MapView, type HoverInfo, type MapHistory, type MapStarts } from './MapView';
import { EntityCard } from './history/EntityCard';
import { HistoryLegend } from './history/HistoryLegend';
import { TimeBar } from './history/TimeBar';
import { HISTORY_OVERLAYS, OVERLAY_INFO, cellData, isHistoryOverlay, type HistoryOverlay } from './history/cellData';
import { Narrative } from './narrative/Narrative';
import { Lore } from './lore/Lore';
import type { LoreEntry } from './lore/types';
import { withLockedTitles } from './lore';
import { HistoryContext, SPEEDS, STEPS, useHistoryEngine } from './history/useHistory';
import { startPoints, startRefusal } from './history/starts';
import type { FrameHost } from './record/frame';
import { MarkCard } from './marks/MarkCard';
import { MarksPanel } from './marks/MarksPanel';
import { ToolHint, ToolStrip } from './marks/ToolStrip';
import { MARK_KEYS, useMarks } from './marks/useMarks';
import { PlanetPanel } from './panels/PlanetPanel';
import { Crumbs, PLANES_NODE, UniverseBrowser, WORLD_NODE } from './panels/Universe';
import { Segmented, TickMenu } from './panels/controls';
import { autosave, autosaveNow, downloadWorld, loadAutosave, loadPrefs, savePrefs } from './storage';
import { focusables, isTyping } from './keys';
import { useWorld } from './store';
import { TerrainClient } from './terrainClient';

// The Record panel and its encoders are fetched when the panel is first opened.
const RecordPanel = lazy(() => import('./record/RecordPanel').then((m) => ({ default: m.RecordPanel })));

/** What can be laid over the map: the land's own overlays, and the history's, which follow the year. */
type Overlay = 'none' | 'height' | 'biome' | 'water' | HistoryOverlay;
type Workspace = 'map' | 'lore' | 'narrative';

interface Prefs {
  /** Which workspace fills the screen. */
  workspace: Workspace;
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
  /** The history's settlements and landmarks, and the routes between them. */
  places: boolean;
  routes: boolean;
  /** Years a second while the history plays, and years to a step of the time bar. */
  speed: number;
  step: number;
  advanced: boolean;
  panel: boolean;
  /** Which tab of the left panel is open: the body's settings or the map layers. */
  side: 'body' | 'marks';
  welcomed: boolean;
}

const DEFAULT_PREFS: Prefs = {
  workspace: 'map',
  view: { lon: 0, lat: 0.25, zoom: 1, proj: 'globe' },
  mapStyle: 'atlas',
  clouds: true,
  overlay: 'none',
  overlayAlpha: 0.75,
  graticule: false,
  contours: false,
  rivers: true,
  mesh: false,
  places: true,
  routes: true,
  speed: 10,
  step: 10,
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
/** The history's overlays, in the order of the menu. */
const HISTORY_MENU: { value: HistoryOverlay; label: string }[] = HISTORY_OVERLAYS.map((value) => ({ value, label: OVERLAY_INFO[value].label }));
const ALL_OVERLAYS: Overlay[] = [...OVERLAYS.map((o) => o.value), ...HISTORY_OVERLAYS];
const RENDER_OVERLAY: Record<'territory' | 'land' | 'all', RenderOverlay> = { territory: 'territory', land: 'cellsLand', all: 'cellsAll' };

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
  ['Space', 'Play or pause the history'],
  [',  .', 'Step the year back or forward'],
  ['Home  End', 'First or last year of the history'],
  ['1  2  3', 'Map, Lore or Narrative workspace'],
  ['/', 'Search the encyclopaedia (Lore)'],
  ['Shift R', 'Record an animation of the years'],
  ['R', 'Reroll the planet'],
  ['F2', 'Rename the layer whose name has the focus'],
  ['[', 'Hide or show the settings; in Lore, the folders'],
  [']', 'In Lore, hide or show the details column'],
  ['U', 'Open or close the Universe list'],
  ['Ctrl Z', 'Undo'],
  ['Ctrl Shift Z', 'Redo'],
  ['Ctrl S', 'Save the world as a file'],
  ['Ctrl O', 'Open a world file'],
  ['?', 'This list'],
  ['Esc', 'Close, or leave a text box'],
];

const deg = (rad: number, pos: string, neg: string) => `${Math.abs((rad * 180) / Math.PI).toFixed(1)}° ${rad >= 0 ? pos : neg}`;
const metres = (e: number) =>
  e > 0 ? `${Math.round((e * 8800) / 10) * 10} m` : `${Math.round((-e * 9000) / 10) * 10} m deep`;
const celsius = (t: number) => `${Math.round(-32 + t * 66)} °C`;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Legend({ overlay, terrain }: { overlay: Overlay; terrain: Terrain | null }) {
  if (overlay === 'none') return null;
  if (isHistoryOverlay(overlay)) return <HistoryLegend overlay={overlay} />;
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
  const [prefs, setPrefsState] = useState<Prefs>(() => {
    const p = loadPrefs(DEFAULT_PREFS);
    // Kept from an earlier visit, so checked: a value this version does not know falls back to its default.
    return {
      ...p,
      workspace: p.workspace === 'narrative' || p.workspace === 'lore' ? p.workspace : 'map',
      overlay: ALL_OVERLAYS.includes(p.overlay) ? p.overlay : 'none',
      speed: (SPEEDS as readonly number[]).includes(p.speed) ? p.speed : DEFAULT_PREFS.speed,
      step: (STEPS as readonly number[]).includes(p.step) ? p.step : DEFAULT_PREFS.step,
    };
  });
  // The cells last built, with what they were built from, and the key of a build that failed.
  const [built, setBuilt] = useState<{ terrain: Terrain; key: string; of: string } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<ImageData[]>([]);
  const [hover, setHover] = useState<HoverInfo | null>(null);
  const [fps, setFps] = useState<number | null>(null);
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  // The Record panel, the map's side of a recording, and whether one is being made: while it is, the app holds still.
  const [recordOpen, setRecordOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [frameHost, setFrameHost] = useState<FrameHost | null>(null);
  const [loaded, setLoaded] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const keysButton = useRef<HTMLButtonElement>(null);
  const keysSheet = useRef<HTMLDivElement>(null);
  // The universe browser takes the place of the settings panel; `universe` is the node it shows the details of.
  const [universe, setUniverse] = useState<string | null>(null);
  // The entry open in Lore. It follows the selection on the map and in the Narrative, and leads it for things of the history.
  const [loreSel, setLoreSel] = useState<string | null>(null);
  const [loreFocus, setLoreFocus] = useState(0);
  const [loreShow, setLoreShow] = useState(0);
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

  // Set further down, once the map tools exist: puts the tool down and lets go of a half-drawn shape and the selection.
  const resetMarks = useRef<() => void>(() => undefined);
  const openText = useCallback(
    (text: string, quiet = false) => {
      try {
        const { world: w, warnings } = readWorld(text);
        if (quiet) return replaceWorld(w);
        // The world that was open stays in the undo history, the way it does for New.
        setWorld(w);
        // Nothing of the last world's drawing carries over, even when the new one's body has the same id.
        resetMarks.current();
        const changed = generatorChanged(w), olderSim = simulatorChanged(w);
        say(
          [
            `Opened “${w.name}”.`,
            ...warnings,
            ...(changed ? [`It was made with generator ${w.generator}; this app uses ${GENERATOR_VERSION}, so the planet may look different.`] : []),
            // The history is never run again by itself: the person is told, and runs it when they choose.
            ...(olderSim ? ['This world was made with an older history simulator; running history again may tell a different story.'] : []),
            'Undo brings the last world back.',
          ].join(' '),
          // Lost pictures or cut lists are a warning too, kept on screen as long as the others.
          changed || olderSim || warnings.length > 0,
        );
      } catch (err) {
        // No file was opened when the world kept from the last visit turns out to be unreadable: say what happened instead.
        if (quiet) say('The world kept in this browser from your last visit could not be read, so this is a new one.', true);
        else say(err instanceof WorldFileError ? err.message : 'That file could not be opened.', true);
      }
    },
    [replaceWorld, setWorld, say],
  );

  // Pick up the world from the last visit.
  useEffect(() => {
    loadAutosave()
      .then((text) => text && openText(text, true))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, [openText]);
  // The world is kept a moment after each change. `unsaved` is the change still waiting for that moment.
  const unsaved = useRef<WorldFile | null>(null);
  // A world made with an older simulator says so until its history has been run again here (`rerun` names the
  // world, by its creation time, whose history was). Until then the autosave keeps the older version too.
  const [rerun, setRerun] = useState<string | null>(null);
  const rerunNow = useRef(rerun);
  rerunNow.current = rerun;
  const flush = useCallback((leaving: boolean) => {
    const w = unsaved.current;
    if (!w) return;
    unsaved.current = null;
    const older = simulatorChanged(w) && rerunNow.current !== w.created;
    if (leaving) autosaveNow(w, older);
    else autosave(w, older).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!loaded) return;
    unsaved.current = world;
    const id = setTimeout(() => flush(false), 600);
    return () => clearTimeout(id);
  }, [world, loaded, flush, rerun]);
  // Leaving the page (a reload, a closed tab, another app on a phone) must not lose the change that was waiting.
  useEffect(() => {
    const onLeave = () => flush(true);
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush(true);
    };
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onLeave);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onLeave);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flush]);

  // The real planet, on cells, in a worker. The GPU preview does not wait for it.
  const client = useRef<TerrainClient | null>(null);
  // Only what the generator reads: a new name, note or moon does not rebuild the cells, and nor does a colour layer.
  const terrainKey = useMemo(() => keyOfTerrain(packed, body.cells), [packed, body.cells]);
  // Which planet the cells belong to. Another world, another body or another seed is another planet altogether.
  const planet = `${world.created}|${body.id}|${body.seed}`;
  const wanted = useRef({ key: terrainKey, of: planet });
  wanted.current = { key: terrainKey, of: planet };
  useEffect(() => {
    const c = new TerrainClient(
      (t, key, error) => {
        // Cells for anything but the planet as it is now are out of date: they are never shown.
        if (key !== wanted.current.key) return;
        if (t) setBuilt({ terrain: t, key, of: wanted.current.of });
        else {
          setFailed(key);
          if (error) say('The planet’s cells could not be built: ' + error, true);
        }
      },
      () => undefined,
    );
    client.current = c;
    return () => c.dispose();
  }, [say]);
  useEffect(() => {
    if (!loaded) return;
    const id = setTimeout(() => client.current?.request(body, terrainKey), 220);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [terrainKey, loaded]);
  const building = built?.key !== terrainKey && failed !== terrainKey;
  // While a slider of the same planet is dragged, its last cells stay on screen (marked as being worked out).
  // The cells of another planet never do: its rivers and biomes would be drawn over the wrong land.
  const terrain = built && (built.key === terrainKey || built.of === planet) ? built.terrain : null;
  // A name you give is also the saved name of what you wrote on it (#100).
  const changeBody = useCallback((b: Body, tag?: string, held?: boolean) => setWorld(withLockedTitles(withBody(world, b), b), tag, held), [world, setWorld]);

  // The history of this planet: run in a worker when asked for, read from here by the whole app.
  const prefsNow = useRef(prefs);
  prefsNow.current = prefs;
  const olderSim = simulatorChanged(world) && rerun !== world.created ? (world.simulator ?? null) : null;
  const createdNow = useRef(world.created);
  createdNow.current = world.created;
  const H = useHistoryEngine({
    olderSim,
    onRun: useCallback(() => setRerun(createdNow.current), []),
    body,
    // The history belongs to the body. A new seed is new land on the same body: the history is then out of date, not gone.
    planet: `${world.created}|${body.id}`,
    terrainKey,
    terrain: built && built.key === terrainKey ? built.terrain : null,
    changeBody,
    say,
    focus: useCallback(
      (lon: number, lat: number, zoom: number | undefined, stay: boolean) => {
        const v = prefsNow.current.view;
        setPrefs({ view: { ...v, lon, lat, zoom: Math.max(v.zoom, zoom ?? v.zoom) }, ...(stay ? {} : { workspace: 'map' as const }) });
        if (!stay) setUniverse(null);
      },
      [setPrefs],
    ),
    speed: prefs.speed,
    step: prefs.step,
    onPrefs: setPrefs,
  });
  const histOverlay = isHistoryOverlay(prefs.overlay) ? prefs.overlay : null;
  // The year's colours for each cell, for the overlay on show. Worked out again for each year; only this goes to the GPU.
  const cells = useMemo(
    () => (histOverlay && H.view && H.fields && H.terrain ? cellData(histOverlay, { view: H.view, fields: H.fields, nbOff: H.terrain.mesh.nbOff, nb: H.terrain.mesh.nb }) : null),
    [histOverlay, H.view, H.fields, H.terrain],
  );
  // The biome overlay is painted from the cells, so it waits for them too; the history's overlays wait for a history.
  const overlay: RenderOverlay = histOverlay
    ? cells ? RENDER_OVERLAY[OVERLAY_INFO[histOverlay].mode] : 'none'
    : prefs.overlay === 'biome' && !terrain ? 'none' : (prefs.overlay as RenderOverlay);
  // What was read under the cursor belongs to the cells it was read from.
  useEffect(() => setHover(null), [terrain, planet]);

  const view = prefs.view;
  const marks = useMarks({ body, scope: `${world.created}|${body.id}`, changeBody, view, setView: (v) => setPrefs({ view: v }), say });
  resetMarks.current = marks.reset;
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
    resetMarks.current();
    say('A new world. Undo brings the last one back.');
  }, [body.seed, setWorld, say]);
  const readFile = useCallback(
    (file: File | undefined | null) => {
      if (!file) return;
      file.text().then((t) => openText(t), () => say('That file could not be read.', true));
    },
    [openText, say],
  );

  // One selection: picking a mark lets go of the history's entity, and the other way round.
  const selectEntity = H.select;
  const deselectMark = marks.deselect;
  const markSelected = marks.selected?.id ?? null;
  useEffect(() => {
    if (markSelected) selectEntity(null);
  }, [markSelected, selectEntity]);
  const openEntity = useCallback(
    (id: string) => {
      deselectMark();
      selectEntity(id);
    },
    [deselectMark, selectEntity],
  );
  // One selection across the workspaces: what is picked on the map or in the Narrative is the entry open in Lore.
  useEffect(() => {
    if (H.selected) setLoreSel(H.selected);
  }, [H.selected]);
  useEffect(() => {
    if (markSelected) setLoreSel(`mark:${markSelected}`);
  }, [markSelected]);
  const selectLore = useCallback(
    (id: string | null) => {
      setLoreSel(id);
      const sim = id && H.history?.index[id] ? id : null;
      if (sim) openEntity(sim);
      else {
        selectEntity(null);
        if (!id?.startsWith('mark:')) deselectMark();
      }
    },
    [H.history, openEntity, selectEntity, deselectMark],
  );
  const openInLore = useCallback(
    (id: string) => {
      setLoreSel(id);
      setLoreShow((n) => n + 1);
      setPrefs({ workspace: 'lore' });
    },
    [setPrefs],
  );
  const openLoreInMap = useCallback(
    (e: LoreEntry) => {
      if (e.kind === 'planet' || e.kind === 'moon' || e.kind === 'plane') {
        nudgeWorld(selectBody(world, e.id));
        setUniverse(null);
        setPrefs({ workspace: 'map' });
        return;
      }
      if (e.kind === 'system') {
        setUniverse(e.id);
        setPrefs({ workspace: 'map' });
        return;
      }
      if (e.id.startsWith('mark:')) {
        const item = marks.data.items.find((m) => `mark:${m.id}` === e.id);
        setPrefs({ workspace: 'map' });
        setUniverse(null);
        if (item) marks.open(item);
        return;
      }
      if (H.history?.index[e.id]) openEntity(e.id);
      if (e.at) H.focusOnMap({ lon: e.at.lon, lat: e.at.lat }, { zoom: 3 });
      else setPrefs({ workspace: 'map' });
      setUniverse(null);
    },
    [world, nudgeWorld, setPrefs, marks, H, openEntity],
  );
  // A click on the land, with an overlay of owners on: whoever holds that cell.
  const openCell = useCallback(
    (cell: number) => {
      const v = H.view, h = H.history;
      const which = histOverlay === 'states' ? v?.cells.state : histOverlay === 'cultures' ? v?.cells.culture : histOverlay === 'faiths' ? v?.cells.faith : null;
      const at = which ? which[cell] : 0;
      const list = histOverlay === 'states' ? h?.states : histOverlay === 'cultures' ? h?.cultures : h?.faiths;
      selectEntity(at && list ? (list[at - 1]?.id ?? null) : null);
    },
    [H.view, H.history, histOverlay, selectEntity],
  );
  const mapHistory = useMemo<MapHistory | null>(
    () => (H.view ? { view: H.view, cells, places: prefs.places, routes: prefs.routes, selected: H.selected, onOpenEntity: openEntity, onCell: openCell } : null),
    [H.view, cells, prefs.places, prefs.routes, H.selected, openEntity, openCell],
  );
  // Where the starting peoples begin, marked on the map while the History section is open or one is being placed.
  const placeStart = useCallback(
    (lon: number, lat: number, cell: number) => {
      const what = H.placing, T = H.terrain ?? terrain;
      if (what === null || !T) return;
      const sim = cleanSim(simOf(body), body.seed);
      if (typeof what !== 'number') {
        // A settlement pin: it stands on the spot clicked, from its year on.
        if (cell < 0 || cell >= T.mesh.n) return say('That spot is off the planet.', true);
        if (!(T.elev[cell] > 0)) return say('That spot is under the sea. A settlement has to stand on land.', true);
        changeBody(withSim(body, cleanSim(addAuthored(sim, { kind: 'settlement', year: what.year, lon, lat, name: what.name }), body.seed)));
        H.setPlacing(null);
        return say(`${what.name ? `“${what.name}”` : 'A settlement'} will stand here from year ${what.year}. Run history again to see it.`);
      }
      const slot = what;
      // The people may have been removed since placing began.
      if (slot >= startsOf(sim).length) return H.setPlacing(null);
      const refuse = startRefusal(T, cell, startsOf(sim), slot);
      if (refuse) return say(refuse, true);
      changeBody(withSim(body, cleanSim(withStart(sim, slot, { lon, lat }), body.seed)));
      H.setPlacing(null);
      say(`${startsOf(sim)[slot]?.name || `People ${slot + 1}`} will start here. Run history to see it.`);
    },
    [H, terrain, body, changeBody, say],
  );
  // Placing belongs to the map: in another workspace it stops, so it holds no keys or clicks there.
  const { setPlacing: setPlacingNow } = H;
  useEffect(() => {
    if (prefs.workspace !== 'map') setPlacingNow(null);
  }, [prefs.workspace, setPlacingNow]);
  // One map tool at a time: a mark tool stops placing, and placing goes back to the select tool.
  const { tool: markTool, setTool: setMarkTool } = marks;
  useEffect(() => {
    if (markTool !== 'select') setPlacingNow(null);
  }, [markTool, setPlacingNow]);
  const placingNow = H.placing !== null;
  useEffect(() => {
    if (placingNow) setMarkTool('select');
    // Only when placing begins: the tool is read, not followed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [placingNow]);
  const showStarts = (H.showStarts && prefs.panel && prefs.side === 'body' && universeNode === null) || H.placing !== null;
  const mapStarts = useMemo<MapStarts | null>(
    () => (showStarts ? { points: startPoints(cleanSim(simOf(body), body.seed), H.status === 'ready' ? H.history : null, H.placing), placing: H.placing !== null, onPlace: placeStart } : null),
    [showStarts, body, H.status, H.history, H.placing, placeStart],
  );
  // What the history says of the cell under the cursor.
  const hoverCell = hover?.cell?.index;
  const hoverHistory = useMemo(() => {
    const v = H.view, h = H.history;
    if (!v || hoverCell === undefined || hoverCell >= v.cells.state.length) return null;
    const name = (list: { idx: number; name: string }[], at: number) => (at ? (list.find((e) => e.idx === at - 1)?.name ?? null) : null);
    return {
      state: name(v.states, v.cells.state[hoverCell]),
      culture: name(v.cultures, v.cells.culture[hoverCell]),
      faith: name(v.faiths, v.cells.faith[hoverCell]),
      people: Math.round(v.cells.density[hoverCell]),
      value: histOverlay && h && (histOverlay === 'food' || histOverlay === 'timber' || histOverlay === 'ore' || histOverlay === 'fish') ? h.fields[histOverlay][hoverCell] : histOverlay === 'life' ? v.cells.life[hoverCell] : null,
    };
  }, [H.view, H.history, hoverCell, histOverlay]);

  const stateRef = useRef({ prefs, keysOpen, universe: universeNode, at: body.id, marks, H, recording, recordOpen });
  stateRef.current = { prefs, keysOpen, universe: universeNode, at: body.id, marks, H, recording, recordOpen };
  // Keys that must work from anywhere, a text box included, and the keys of an open dialog. They are heard on the way
  // down, before a text box can keep a key to itself.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      const k = e.key.toLowerCase();
      const file = mod && !e.shiftKey && (k === 's' || k === 'o');
      // The browser's own "save page" and "open file" never come up over the app.
      if (file) e.preventDefault();
      if (stateRef.current.recording) {
        // A recording is being made: no key reaches the app. Tab and Enter still work the panel's Cancel button.
        if (e.key !== 'Tab' && e.key !== 'Enter' && e.key !== ' ') {
          e.preventDefault();
          e.stopPropagation();
        }
        return;
      }
      if (stateRef.current.keysOpen) {
        // A dialog is open: nothing behind it hears a key.
        e.stopPropagation();
        const sheet = keysSheet.current;
        if (e.key === 'Escape' || (e.key === '?' && !mod)) {
          e.preventDefault();
          setKeysOpen(false);
        } else if (e.key === 'Tab' && sheet) {
          // Tab goes round the dialog and not out of it.
          const stops = focusables(sheet);
          const at = stops.indexOf(document.activeElement as HTMLElement);
          const next = stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length] ?? sheet;
          e.preventDefault();
          next.focus();
        }
        return;
      }
      if (!file || e.repeat) return;
      e.stopPropagation();
      if (k === 's') save();
      else fileInput.current?.click();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [save]);
  // The Keys dialog takes the focus when it opens and hands it back to its button when it closes.
  const keysWasOpen = useRef(false);
  useEffect(() => {
    if (keysOpen) (keysSheet.current?.querySelector('button') ?? keysSheet.current)?.focus();
    else if (keysWasOpen.current) keysButton.current?.focus();
    keysWasOpen.current = keysOpen;
  }, [keysOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      const typing = isTyping(el);
      const { prefs: p, at } = stateRef.current;
      // The Universe list lives beside the map. In another workspace it is not on show, and holds no keys back.
      const uo = p.workspace === 'map' ? stateRef.current.universe : null;
      if (stateRef.current.recording) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // In a text box Ctrl Z and Ctrl Y undo the typing, as they do everywhere else.
      if (mod && typing) return;
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (mod && k === 'y') return e.preventDefault(), redo();
      if (mod || e.altKey) return;
      if (e.key === 'Escape') {
        if (typing) el!.blur();
        else if (stateRef.current.recordOpen) setRecordOpen(false);
        else if (stateRef.current.marks.escape()) return;
        else if (uo !== null) setUniverse(null);
        return;
      }
      if (typing) return;
      if (k === 'r' && e.shiftKey) return e.preventDefault(), setRecordOpen((open) => !open);
      // The arrow keys belong to a slider that has the focus: they change its value, not the view.
      if ((e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') && el?.tagName === 'INPUT' && (el as HTMLInputElement).type === 'range') return;
      if (uo !== null) {
        // The Universe list is open over the settings: the keys of the map behind it wait, as they do behind a dialog.
        if (k === 'u') setUniverse(null);
        else if (e.key === '?') setKeysOpen(true);
        return;
      }
      // The time bar's keys, in every workspace. Space still presses a button or ticks a box that has the focus.
      const hist = stateRef.current.H;
      if (hist.span) {
        const tag = el?.tagName;
        const press = tag === 'BUTTON' || tag === 'INPUT' || tag === 'A' || tag === 'SUMMARY';
        if (e.key === ' ' && !press) return e.preventDefault(), hist.setPlaying(!hist.playing);
        if (e.key === ',' || e.key === '.') return e.preventDefault(), hist.stepBy(e.key === ',' ? -1 : 1);
        if (e.key === 'Home' || e.key === 'End') {
          e.preventDefault();
          hist.setPlaying(false);
          return hist.setYear(e.key === 'Home' ? hist.span.from : hist.span.done);
        }
      }
      if (e.key === '1' || e.key === '2' || e.key === '3') return e.preventDefault(), setPrefs({ workspace: e.key === '1' ? 'map' : e.key === '2' ? 'lore' : 'narrative' });
      // "/" opens the encyclopaedia's search from any workspace.
      if (e.key === '/') {
        e.preventDefault();
        setPrefs({ workspace: 'lore' });
        setLoreFocus((n) => n + 1);
        return;
      }
      if (p.workspace !== 'map') {
        // The map is not on show: its keys wait.
        if (e.key === '?') setKeysOpen(true);
        return;
      }
      if (stateRef.current.marks.key(e)) return e.preventDefault();
      const step = 0.35 / p.view.zoom;
      if (k === 'g') setPrefs({ view: withProjection(p.view, nextProjection(p.view.proj)) });
      else if (k === 's') setPrefs({ mapStyle: p.mapStyle === 'satellite' ? 'atlas' : 'satellite' });
      else if (k === 'o') {
        // The history's overlays join the round once there is a history to show.
        const round = hist.span ? ALL_OVERLAYS : OVERLAYS.map((o) => o.value);
        setPrefs({ overlay: round[(round.indexOf(p.overlay) + 1) % round.length] });
      }
      else if (k === 'r') reroll();
      else if (e.key === '[') setPrefs({ panel: !p.panel });
      else if (k === 'u') setUniverse(uo === null ? at : null);
      else if (e.key === '?') setKeysOpen(true);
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
  }, [undo, redo, reroll, setPrefs]);

  const stopFly = marks.stopFly;
  const onView = useCallback(
    (view: View) => {
      stopFly(); // the hand on the map wins over a flight to a mark
      setPrefs({ view });
    },
    [setPrefs, stopFly],
  );
  const onMapError = useCallback((m: string) => setFatal(m), []);
  const stats = building ? undefined : terrain?.stats;

  const narrative = prefs.workspace === 'narrative';
  const lore = prefs.workspace === 'lore';
  // The Universe list sits beside the map, so opening it, or a place in it, from another workspace goes to the map.
  const openUniverse = (node: string | null) => {
    setUniverse(node);
    if (node !== null && prefs.workspace !== 'map') setPrefs({ workspace: 'map' });
  };
  return (
    <HistoryContext.Provider value={H}>
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        readFile(e.dataTransfer.files[0]);
      }}
    >
      <header className="topbar" inert={recording}>
        <div className="wordmark" title={`Fantasim ${APP_VERSION}`}>
          Fantasim
        </div>
        <Segmented
          label="Workspace"
          value={prefs.workspace as Workspace | 'lore'}
          onChange={(w) => setPrefs({ workspace: w })}
          options={[
            { value: 'map', label: 'Map', title: 'The map fills the screen (1)' },
            { value: 'lore', label: 'Lore', title: 'The encyclopaedia fills the screen (2)' },
            { value: 'narrative', label: 'Narrative', title: 'The chronicle of the history fills the screen (3)' },
          ]}
        />
        <Crumbs world={world} onOpen={openUniverse} />
        <button
          type="button"
          className="universe-toggle"
          aria-pressed={universeNode !== null && prefs.workspace === 'map'}
          onClick={() => openUniverse(universeNode === null || prefs.workspace !== 'map' ? (universeNode ?? body.id) : null)}
          title="Every star system, planet, moon and plane in this world (U)"
        >
          Universe
        </button>
        <div className="spacer" />
        <div className="topbar-actions">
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
          <button ref={keysButton} type="button" className="round" onClick={() => setKeysOpen(true)} title="Keys (?)" aria-label="Keys" aria-haspopup="dialog">
            ?
          </button>
        </div>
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

      {narrative && (
        <div className="narrative-slot" inert={recording}>
          <Narrative
            history={H.history ?? H.kept}
            stale={H.status === 'stale' ? H.staleWhy : null}
            onRun={H.canRun ? H.run : null}
            terrain={H.terrain}
            year={H.year}
            onYear={H.setYear}
            running={H.running}
            onOpenInLore={openInLore}
            selected={loreSel}
            onSelect={selectLore}
            onShowOnMap={(t) => {
              if (t.entityId) H.select(t.entityId);
              if (t.cell !== undefined) H.focusOnMap(t.cell);
              else setPrefs({ workspace: 'map' });
            }}
          />
        </div>
      )}
      {lore && (
        <div className="lore-slot" inert={recording}>
          <Lore
            world={world}
            onWorld={setWorld}
            onUndo={undo}
            onRedo={redo}
            selected={loreSel}
            onSelect={selectLore}
            onOpenInMap={openLoreInMap}
            say={say}
            searchFocus={loreFocus}
            showEntry={loreShow}
          />
        </div>
      )}
      {/* The map stays in the page while another workspace is on show, so its shader is not built twice. */}
      <div className="main" hidden={narrative || lore} inert={recording}>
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
              history={mapHistory}
              starts={mapStarts}
              view={prefs.view}
              onView={onView}
              style={prefs.mapStyle}
              clouds={prefs.clouds}
              overlay={overlay}
              overlayAlpha={prefs.overlayAlpha}
              graticule={prefs.graticule}
              contours={prefs.contours}
              rivers={prefs.rivers}
              mesh={prefs.mesh && prefs.advanced}
              onHover={setHover}
              onThumbs={setThumbs}
              onFps={setFps}
              onError={onMapError}
              onRecorder={setFrameHost}
            />
          )}

          <div className="toolbar">
            {/* A message sits in a row of its own under the buttons, however many rows they take, so it never covers one. */}
            {notice && (
              <div className="toast-row">
                <div className={'toast' + (notice.bad ? ' bad' : '')} role="status">
                  {notice.text}
                </div>
              </div>
            )}
            {/* While the Universe list has the side panel, the settings are not there to hide or show. */}
            <button
              type="button"
              className="panel-toggle"
              disabled={universeNode !== null}
              onClick={() => setPrefs({ panel: !prefs.panel })}
              title={universeNode !== null ? 'The Universe list is open in the side panel. Close it (U, or Back to the map) to get the settings back.' : 'Hide or show the settings ([)'}
              aria-pressed={prefs.panel}
            >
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
              <optgroup label="History, by year">
                {HISTORY_MENU.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </optgroup>
            </select>
            {prefs.overlay !== 'none' && (
              <label className="alpha-box" title="How strongly the overlay covers the map">
                <span>Strength</span>
                <input
                  className="alpha"
                  type="range"
                  min={0.2}
                  max={1}
                  step={0.01}
                  value={prefs.overlayAlpha}
                  aria-label="Overlay strength"
                  onChange={(e) => setPrefs({ overlayAlpha: Number(e.target.value) })}
                />
                <output>{Math.round(prefs.overlayAlpha * 100)}%</output>
              </label>
            )}
            <TickMenu
              label="Show"
              title="What is drawn on the map"
              items={[
                { key: 'rivers', label: 'Rivers', title: 'Draw the rivers', checked: prefs.rivers, onChange: (rivers) => setPrefs({ rivers }) },
                {
                  key: 'places', label: 'Settlements', title: H.view ? 'The history’s settlements and landmarks in the year on the time bar' : 'Run the history to see its settlements',
                  checked: prefs.places, disabled: !H.view, onChange: (places) => setPrefs({ places }),
                },
                {
                  key: 'routes', label: 'Roads and sea lanes', title: H.view ? 'The routes between settlements in the year on the time bar' : 'Run the history to see its routes',
                  checked: prefs.routes, disabled: !H.view || !prefs.places, onChange: (routes) => setPrefs({ routes }),
                },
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
          {H.selected && !marks.selected && <EntityCard onClose={() => H.select(null)} onOpenInLore={openInLore} />}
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
                This is {body.name}. Drag the map to move it and scroll to zoom.{' '}
                {universeNode !== null ? (
                  <>
                    <b>Back to the map</b>, at the top of the list on the left, brings back the settings that shape the land.
                  </>
                ) : !prefs.panel ? (
                  <>
                    <b>Settings</b>, above the map, opens the panel that shapes the land.
                  </>
                ) : prefs.side !== 'body' ? (
                  <>
                    The <b>{KIND_LABELS[body.kind]}</b> tab, at the top of the panel on the left, has the settings that shape the land.
                  </>
                ) : (
                  <>
                    In the panel on the left, <b>Reroll</b> gives a new planet and <b>Start from</b> another kind of
                    world. Scroll that panel down to <b>Layers</b> for the noise layers that shape the land.
                  </>
                )}{' '}
                <b>Universe</b> in the top bar lists every system, planet and moon. The tools at the left edge of the map
                place your own markers, paths, zones and labels.
              </p>
              <button type="button" className="primary" onClick={() => setPrefs({ welcomed: true })}>
                Got it
              </button>
            </div>
          )}

        </div>
      </div>

      <TimeBar onRecord={() => setRecordOpen((open) => !open)} recordOpen={recordOpen} locked={recording} />

      <footer className="status" inert={recording}>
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
              {hoverHistory && (hoverHistory.state || hoverHistory.culture || hoverHistory.people > 0) && (
                <span className="readout-history">
                  {[
                    hoverHistory.state && cap(hoverHistory.state),
                    histOverlay === 'faiths' ? hoverHistory.faith && cap(hoverHistory.faith) : hoverHistory.culture && cap(hoverHistory.culture),
                    hoverHistory.people > 0 && `${hoverHistory.people.toLocaleString('en')} people`,
                  ].filter(Boolean).join(' · ')}
                </span>
              )}
              {hoverHistory && hoverHistory.value !== null && histOverlay && (
                <span>
                  {OVERLAY_INFO[histOverlay].label} {Math.round(hoverHistory.value * 100)}%
                </span>
              )}
            </>
          ) : narrative || lore ? null : (
            <span className="quiet">Point at the map to read a place.</span>
          )}
        </div>
        <div className="facts">
          {H.view && !building && (
            <span title="The world in the year on the time bar">
              Year {H.view.year}: {H.view.totals.pop.toLocaleString('en')} people · {H.view.totals.settlements} settlements · {H.view.totals.states} states
            </span>
          )}
          {building ? (
            <span className="busy">Working out cells, rivers and biomes…</span>
          ) : stats ? (
            <span title="The map you see is a live preview; these are the real cells behind it.">
              {stats.cells.toLocaleString('en')} cells · {Math.round(stats.landFraction * 100)}% land · {stats.rivers} rivers{H.view ? '' : ` · built in ${stats.ms} ms`}
            </span>
          ) : null}
          {fps !== null && <span title="Frame rate while the map was last being moved">{fps} fps</span>}
        </div>
      </footer>

      {recordOpen && (
        <Suspense fallback={null}>
        <RecordPanel
          world={world}
          bodyName={body.name}
          host={fatal ? null : frameHost}
          view={prefs.view}
          style={prefs.mapStyle}
          clouds={prefs.clouds}
          graticule={prefs.graticule}
          contours={prefs.contours}
          rivers={prefs.rivers}
          overlay={prefs.overlay}
          overlayAlpha={prefs.overlayAlpha}
          places={prefs.places}
          routes={prefs.routes}
          marks={marks.data}
          onBusy={setRecording}
          onClose={() => setRecordOpen(false)}
        />
        </Suspense>
      )}

      {keysOpen && (
        <div className="scrim" onClick={() => setKeysOpen(false)}>
          <div ref={keysSheet} className="sheet" role="dialog" aria-modal="true" aria-label="Keys" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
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
    </HistoryContext.Provider>
  );
}

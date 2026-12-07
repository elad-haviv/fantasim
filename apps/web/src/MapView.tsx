import { drawPreview } from './preview';
import { useEffect, useRef, useState } from 'react';
import {
  insertPoint, lonLatToXYZ, moveAnnotation, movePoint, visibleAnnotations, xyzToLonLat,
  type Annotations, type LonLat, type PackedStack, type Vec3,
} from '@fantasim/core';
import {
  MapRenderer, makeFrame, panView, projectXYZ, unprojectXYZ, zoomView, type Frame, type MapStyle, type Overlay, type View,
} from '@fantasim/render';
import { BIOMES, nearestCell, type Terrain } from '@fantasim/terrain';
import { EMPTY_SCENE, drawMarks, findAt, type Draft, type Scene, type Tool } from './marks/draw';
import { rotatePoints, setPoints } from './marks/move';
import type { YearView } from '@fantasim/sim';
import { DATA_W, dataHeight } from './history/cellData';
import { EMPTY_HISTORY_SCENE, drawHistory, historyAt, type HistoryScene } from './history/drawHistory';
import { drawStarts, type StartPoint } from './history/drawStarts';
import type { FrameHost, FrameSpec } from './record/frame';

export interface HoverInfo {
  lon: number;
  lat: number;
  /** Null while the cells are still being built. */
  cell: { index: number; biome: string; elev: number; temp: number; moist: number; river: boolean } | null;
}

/** The history's year on the map. */
export interface MapHistory {
  /** The world in the current year: its settlements, landmarks and routes are drawn in ink. */
  view: YearView;
  /** One RGBA texel for each cell for the overlay on show (see `cellData`), or null when the overlay is not one of the history's. */
  cells: Uint8Array | null;
  /** Draw the settlements and landmarks, and the routes between them. */
  places: boolean;
  routes: boolean;
  /** The selected entity's id. */
  selected: string | null;
  /** A settlement or landmark was clicked. */
  onOpenEntity: (id: string) => void;
  /** An empty spot of the planet was clicked, on this cell. */
  onCell: (cell: number) => void;
}

/** Your marks on the map and what the map may do with them. Positions are in degrees. */
export interface MapMarks {
  data: Annotations;
  tool: Tool;
  selected: string | null;
  /** The chosen corner of the selected path or zone. */
  vertex: number | null;
  /** The path or zone being drawn. */
  draft: Draft | null;
  /** A mark was moved or reshaped. Changes with the same tag belong to one drag. */
  onChange: (a: Annotations, tag: string) => void;
  onSelect: (id: string | null, vertex?: number | null) => void;
  /** A click on the planet with a placing tool: a new marker or label, or the next corner of the shape being drawn. */
  onPlace: (lon: number, lat: number) => void;
  /** The shape being drawn is done. */
  onFinish: () => void;
}

/** Where the starting peoples begin, and the tool that gives one its place. */
export interface MapStarts {
  points: StartPoint[];
  /** True while a click on the planet gives a people its starting place. */
  placing: boolean;
  onPlace: (lon: number, lat: number, cell: number) => void;
}

export interface MapProps {
  marks: MapMarks;
  /** Null when the starting places are not on show. */
  starts?: MapStarts | null;
  packed: PackedStack;
  layerCount: number;
  terrain: Terrain | null;
  /** Null when there is no history to show for these cells. */
  history: MapHistory | null;
  view: View;
  onView: (v: View) => void;
  style: MapStyle;
  clouds: boolean;
  overlay: Overlay;
  overlayAlpha: number;
  graticule: boolean;
  contours: boolean;
  rivers: boolean;
  mesh: boolean;
  onHover: (info: HoverInfo | null) => void;
  onThumbs: (thumbs: ImageData[]) => void;
  onFps: (fps: number) => void;
  onError: (message: string) => void;
  /** The map's renderer and drawing code, lent to a recording: given once the map can draw, and null when it goes. */
  onRecorder?: (host: FrameHost | null) => void;
}

// The tool strip stands at the left edge, so the whole map starts to the right of it: no part of a flat map is under it.
const PAD = { l: 84, r: 16, t: 64, b: 16 };
/** Where the tool strip sits over a map `h` tall (see .tools in the stylesheet), with a little room round it. */
const TOOL_STRIP = (h: number): [number, number, number, number] => [0, h / 2 - 136, 80, h / 2 + 136];
/** A recorded frame has no toolbar over it: the map sits in the middle. */
const FRAME_PAD = { l: 12, r: 12, t: 12, b: 12 };
/** The page behind the map, as the stylesheet paints it: the middle and the rim of a soft glow. */
const BACKDROP: Record<MapStyle, [string, string]> = { atlas: ['#efe6d0', '#dccfb1'], satellite: ['#111a2b', '#04060c'] };
/** Inks for the lines drawn over the map. Dark on parchment; pale on the satellite picture, where dark lines sink into the land. */
const INKS: Record<MapStyle, { river: string; mesh: string }> = {
  atlas: { river: 'rgba(52, 86, 112, 0.9)', mesh: 'rgba(56, 42, 28, 0.38)' },
  satellite: { river: 'rgba(126, 196, 232, 0.95)', mesh: 'rgba(255, 255, 255, 0.32)' },
};

/**
 * A line segment longer than this on screen has wrapped round the edge of the map and is not drawn.
 * It is measured against the map, not the window, so it still works when the whole map is small on screen.
 */
const riverJump = (F: Frame) => Math.max(40, Math.min(Math.max(F.w, F.h) * 0.25, F.k * 0.6));

function drawRivers(ctx: CanvasRenderingContext2D, F: Frame, T: Terrain, zoom: number, ink: string) {
  const R = T.rivers;
  const grow = Math.min(1 + Math.log2(Math.max(zoom, 1)) * 0.3, 2.4);
  const widths = [0.75 * grow, 1.25 * grow, 2 * grow];
  const jump = riverJump(F);
  // On the disc map the far side is stretched round the rim, where rivers would smear into arcs: they stop short of it.
  const disc = F.proj === 'azimuthal';
  const far = (x: number, y: number, z: number) => disc && x * F.f[0] + y * F.f[1] + z * F.f[2] < -0.8;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  for (let cls = 0; cls < 3; cls++) {
    ctx.beginPath();
    ctx.lineWidth = widths[cls];
    for (let r = 0; r < R.start.length - 1; r++) {
      let px = 0, py = 0, has = false;
      for (let i = R.start[r]; i < R.start[r + 1]; i++) {
        const s = far(R.xyz[i * 3], R.xyz[i * 3 + 1], R.xyz[i * 3 + 2]) ? null : projectXYZ(F, R.xyz[i * 3], R.xyz[i * 3 + 1], R.xyz[i * 3 + 2]);
        if (!s) {
          has = false;
          continue;
        }
        if (has) {
          const ratio = R.flux[i] / R.threshold;
          const c = ratio < 3 ? 0 : ratio < 10 ? 1 : 2;
          if (c === cls && Math.abs(s[0] - px) + Math.abs(s[1] - py) < jump) {
            ctx.moveTo(px, py);
            ctx.lineTo(s[0], s[1]);
          }
        }
        px = s[0];
        py = s[1];
        has = true;
      }
    }
    ctx.stroke();
  }
}

/** Screen places of the mesh's cells, kept between frames so a moving map does not make new lists sixty times a second. */
let meshBuf: { n: number; sx: Float32Array; sy: Float32Array; ok: Uint8Array } | null = null;

/**
 * The cell mesh, edge by edge. Only edges on screen are drawn. `thin` above 1 draws the edges of one cell in every
 * `thin`: a lighter picture for a frame that has to be quick. Gives back how many edges it drew.
 */
function drawMesh(ctx: CanvasRenderingContext2D, F: Frame, T: Terrain, ink: string, thin = 1): number {
  const { tris, xyz, n } = T.mesh;
  if (!meshBuf || meshBuf.n !== n) meshBuf = { n, sx: new Float32Array(n), sy: new Float32Array(n), ok: new Uint8Array(n) };
  const { sx, sy, ok } = meshBuf;
  ok.fill(0);
  for (let i = 0; i < n; i++) {
    const s = projectXYZ(F, xyz[i * 3], xyz[i * 3 + 1], xyz[i * 3 + 2]);
    if (s && s[0] > -40 && s[0] < F.w + 40 && s[1] > -40 && s[1] < F.h + 40) {
      sx[i] = s[0];
      sy[i] = s[1];
      ok[i] = 1;
    }
  }
  const jump = riverJump(F);
  ctx.beginPath();
  ctx.lineWidth = 0.6;
  ctx.strokeStyle = ink;
  let drawn = 0;
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + ((k + 1) % 3)];
      if (a > b || !ok[a] || !ok[b]) continue; // each edge once
      // Scattered evenly: the cells are numbered along a spiral, so every `thin`th one would draw as stripes.
      if (thin > 1 && (Math.imul(a, 0x9e3779b1) >>> 16) % thin) continue;
      if (Math.abs(sx[a] - sx[b]) + Math.abs(sy[a] - sy[b]) > jump) continue;
      ctx.moveTo(sx[a], sy[a]);
      ctx.lineTo(sx[b], sy[b]);
      drawn++;
    }
  ctx.stroke();
  return drawn;
}

const LANDMARK_WORDS: Record<string, string> = {
  peak: 'Mountain', volcano: 'Volcano', 'river-mouth': 'River mouth', sea: 'Sea', desert: 'Desert', forest: 'Forest',
  battlefield: 'Battlefield', ruin: 'Ruin', 'holy-site': 'Holy site', wonder: 'Wonder',
};

type Press =
  | { mode: 'pan'; x: number; y: number; sx: number; sy: number; moved: boolean; onMark: boolean }
  | { mode: 'item'; id: string; dx: number; dy: number; sx: number; sy: number; moved: boolean; tag: string }
  | { mode: 'corner'; id: string; index: number; sx: number; sy: number; moved: boolean; tag: string }
  /** A whole path or zone: `from` is the place it was picked up by and `points` its corners at that moment. */
  | { mode: 'shape'; id: string; from: Vec3; points: LonLat[]; sx: number; sy: number; moved: boolean; tag: string };
let dragCount = 0;

/** The map: a WebGL canvas for the terrain and a 2D canvas over it for rivers, the cell mesh and your marks. */
export function MapView(props: MapProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const inkCanvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  live.current = props;
  const dirty = useRef(true);
  dirty.current = true; // any new prop means a new frame
  const renderer = useRef<MapRenderer | null>(null);
  const [preparing, setPreparing] = useState(true);
  /** True while the rough preview stands in for the map. */
  const [roughShown, setRough] = useState(false);
  const frame = useRef<Frame | null>(null);
  const lastTouch = useRef(0);
  const scene = useRef<Scene>(EMPTY_SCENE);
  /** Where the cursor is on the planet, in degrees. */
  const cursor = useRef<LonLat | null>(null);
  /** The settlements and landmarks drawn last, and the one under the cursor. */
  const places = useRef<HistoryScene>(EMPTY_HISTORY_SCENE);
  const overPlace = useRef<string | null>(null);
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = wrap.current!, glc = glCanvas.current!, ink = inkCanvas.current!;
    let R: MapRenderer;
    try {
      R = new MapRenderer(glc);
    } catch (err) {
      live.current.onError(err instanceof Error ? err.message : String(err));
      return;
    }
    R.setPalette(BIOMES.map((b) => b.color));
    // A layer's colour picture loads a moment after it is set: draw again, and redo the thumbnails, when it arrives.
    R.onLoad = () => {
      dirty.current = true;
      const p = live.current;
      R.setStack(p.packed);
      p.onThumbs(Array.from({ length: p.layerCount }, (_, i) => R.thumbnail(i)));
    };
    // The driver can drop the map's drawing context, most often while it builds the shader.
    const lost = (e: Event) => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      renderer.current = null;
      live.current.onRecorder?.(null);
      live.current.onError('The graphics driver stopped drawing the map. Reloading the page usually brings it back.');
    };
    glc.addEventListener('webglcontextlost', lost);
    const ctx = ink.getContext('2d')!;
    let raf = 0;
    let built = false;
    let rough = false;
    const holdUntil = performance.now() + (Number(new URLSearchParams(location.search).get('holdshader')) || 0);
    let quality = 1;
    let wasMoving = false;
    let prev = 0;
    let fpsSum = 0, fpsN = 0, fpsAt = 0;
    let cellsShown: Terrain | null = null;
    let dataShown: Uint8Array | null = null;
    /** While the map moves, the cell mesh is thinned by this much to keep the frame rate. 1 is every edge. */
    let meshThin = 1;
    let lastDt = 0;
    /** A recording has the renderer: the live map waits. */
    let held = false;

    /**
     * One frame of a recording, drawn by the same code as the live map: the terrain by the renderer at full quality
     * into its own canvas, sized to the frame, then copied to `target` with the rivers, the year's places and the
     * marks inked over it. The live canvas is resized for it; the loop below puts it back when the recording lets go.
     */
    const drawFrame = (spec: FrameSpec, target: HTMLCanvasElement) => {
      const gl = glc.getContext('webgl2');
      if (!held || !built || !gl || gl.isContextLost()) throw new Error('The map cannot be drawn just now.');
      const p = live.current;
      const { size } = spec;
      R.resize(size.cssWidth, size.cssHeight, size.scale);
      const F = makeFrame(spec.view, size.cssWidth, size.cssHeight, FRAME_PAD);
      if (p.terrain && p.terrain !== cellsShown) {
        R.setCells(p.terrain.raster.w, p.terrain.raster.h, p.terrain.raster.data);
        R.setCellIds(p.terrain.raster.iw, p.terrain.raster.ih, p.terrain.raster.ids);
        cellsShown = p.terrain;
      }
      const hist = p.terrain ? spec.history : null;
      const cells = hist ? hist.cells : null;
      if (cells && cells !== dataShown) {
        R.setCellData(DATA_W, dataHeight(p.terrain!.mesh.n), cells);
        dataShown = cells;
      }
      const cellOverlay = spec.overlay === 'territory' || spec.overlay === 'cellsLand' || spec.overlay === 'cellsAll';
      const overlay = (cellOverlay && !cells) || (spec.overlay === 'biome' && !p.terrain) ? 'none' : spec.overlay;
      R.setStack(p.packed);
      R.draw(F, { style: spec.style, clouds: spec.clouds, overlay, overlayAlpha: spec.overlayAlpha, graticule: spec.graticule, contours: spec.contours, sharp: true });

      if (target.width !== size.width || target.height !== size.height) {
        target.width = size.width;
        target.height = size.height;
      }
      // The frames are read back one after another (for a GIF, every one). Asked for from the start, the canvas is kept
      // in memory throughout; otherwise the browser moves it there part way through a clip, and text and lines are
      // drawn a shade differently from that frame on.
      const c = target.getContext('2d', { willReadFrequently: true })!;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      // The page behind the map: the same soft glow the stylesheet gives the stage.
      const [mid, rim] = BACKDROP[spec.style];
      c.fillStyle = rim;
      c.fillRect(0, 0, size.width, size.height);
      c.save();
      c.translate(size.width * 0.5, size.height * 0.45);
      c.scale(size.width * 0.5, size.height * 0.55);
      const glow = c.createRadialGradient(0, 0, 0, 0, 0, Math.SQRT2 * 0.85);
      glow.addColorStop(0, mid);
      glow.addColorStop(1, rim);
      c.fillStyle = glow;
      c.fillRect(-1, -1, 2, 2.2);
      c.restore();
      c.drawImage(glc, 0, 0, size.width, size.height);
      c.setTransform(size.scale, 0, 0, size.scale, 0, 0);
      c.save();
      if (p.terrain && spec.rivers) drawRivers(c, F, p.terrain, spec.view.zoom, INKS[spec.style].river);
      if (hist && hist.places) drawHistory(c, F, hist.view, { zoom: spec.view.zoom, style: spec.style, selected: null, hover: null, routes: hist.routes, names: true });
      if (spec.marks.length) drawMarks(c, F, { items: spec.marks, selected: null, vertex: null, draft: null, cursor: null, zoom: spec.view.zoom, style: spec.style });
      c.restore();
      c.setLineDash([]);
      spec.decorate?.(c, size.cssWidth, size.cssHeight);
    };
    const host: FrameHost = {
      hold: () => {
        held = true;
        return () => {
          if (!held) return;
          held = false;
          // The live map again: its own size, and this year's colours for the cells sent afresh.
          dataShown = null;
          dirty.current = true;
        };
      },
      draw: drawFrame,
      screen: () => (el.clientWidth >= 2 && el.clientHeight >= 2 ? { width: el.clientWidth, height: el.clientHeight, dpr: Math.min(window.devicePixelRatio || 1, 2) } : null),
      watch: (onResize) => {
        const seen = new ResizeObserver(() => onResize());
        seen.observe(el);
        return () => seen.disconnect();
      },
    };

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (!built) {
        // The shader is still being built. The page stays live meanwhile; the first picture follows when it is done.
        try {
          // ?holdshader=5000 in the address keeps the preview up for that many milliseconds, to look at it on a fast machine.
          if (now < holdUntil || !R.ready()) {
            // Meanwhile a rough picture from the worker's cells, so the planet is on screen within a second.
            const p = live.current;
            const w = el.clientWidth, h = el.clientHeight;
            if (dirty.current && p.terrain && w > 1 && h > 1) {
              dirty.current = false;
              const dpr = Math.min(window.devicePixelRatio || 1, 2);
              if (ink.width !== Math.round(w * dpr) || ink.height !== Math.round(h * dpr)) {
                ink.width = Math.round(w * dpr);
                ink.height = Math.round(h * dpr);
              }
              const F = makeFrame(p.view, w, h, PAD);
              frame.current = F;
              ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              ctx.clearRect(0, 0, w, h);
              drawPreview(ctx, F, p.terrain, w, h, p.style === 'satellite');
              if (p.rivers) drawRivers(ctx, F, p.terrain, p.view.zoom, INKS[p.style].river);
              if (!rough) setRough((rough = true));
            }
            return;
          }
        } catch (err) {
          cancelAnimationFrame(raf);
          live.current.onError(err instanceof Error ? err.message : String(err));
          return;
        }
        built = true;
        dirty.current = true;
        renderer.current = R;
        setPreparing(false);
        R.onLoad();
        live.current.onRecorder?.(host);
      }
      if (held) return;
      const moving = now - lastTouch.current < 180;
      if (wasMoving && !moving) dirty.current = true; // settle: one sharp frame
      if (moving && wasMoving && prev) {
        const dt = now - prev;
        lastDt = dt;
        fpsSum += dt;
        fpsN++;
        // Hold the frame rate while the map is being moved by drawing fewer pixels, then sharpen when it rests.
        if (dt > 24) quality = Math.max(0.35, quality * 0.88);
        else if (dt < 15) quality = Math.min(1, quality * 1.04);
        if (now - fpsAt > 500 && fpsN > 3) {
          live.current.onFps(Math.round(1000 / (fpsSum / fpsN)));
          fpsSum = fpsN = 0;
          fpsAt = now;
        }
      }
      prev = now;
      wasMoving = moving;
      if (!dirty.current) return;
      dirty.current = false;
      const p = live.current;
      const w = el.clientWidth, h = el.clientHeight;
      if (w < 2 || h < 2) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      R.resize(w, h, moving ? dpr * quality : dpr);
      const F = makeFrame(p.view, w, h, PAD);
      frame.current = F;
      if (p.terrain && p.terrain !== cellsShown) {
        R.setCells(p.terrain.raster.w, p.terrain.raster.h, p.terrain.raster.data);
        R.setCellIds(p.terrain.raster.iw, p.terrain.raster.ih, p.terrain.raster.ids);
        cellsShown = p.terrain;
      }
      // The year's colours for the cells: a small texture, sent again whenever the year or the overlay changes.
      const cells = p.terrain && p.history ? p.history.cells : null;
      if (cells && cells !== dataShown) {
        R.setCellData(DATA_W, dataHeight(p.terrain!.mesh.n), cells);
        dataShown = cells;
      }
      const cellOverlay = p.overlay === 'territory' || p.overlay === 'cellsLand' || p.overlay === 'cellsAll';
      const overlay = cellOverlay && !cells ? 'none' : p.overlay;
      R.setStack(p.packed);
      R.draw(F, { style: p.style, clouds: p.clouds, overlay, overlayAlpha: p.overlayAlpha, graticule: p.graticule, contours: p.contours, sharp: !moving });

      if (ink.width !== Math.round(w * dpr) || ink.height !== Math.round(h * dpr)) {
        ink.width = Math.round(w * dpr);
        ink.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (p.terrain) {
        if (p.rivers) drawRivers(ctx, F, p.terrain, p.view.zoom, INKS[p.style].river);
        if (p.mesh) {
          // The mesh stays on while the map moves. If drawing every edge would cost the frame rate, fewer are drawn
          // until the map rests.
          const t0 = performance.now();
          const drawn = drawMesh(ctx, F, p.terrain, INKS[p.style].mesh, moving ? meshThin : 1);
          const ms = performance.now() - t0;
          // The browser may paint the lines after this returns, so a slow frame with many lines on it counts too,
          // once drawing fewer pixels has not been enough. A few thousand lines are never what makes a frame slow.
          if (!moving) meshThin = 1;
          else if (ms > 6 || (drawn > 12000 && lastDt > 34 && quality <= 0.36)) meshThin = Math.min(8, meshThin * 2);
          else if (ms * 2 < 4 && lastDt < 20 && meshThin > 1) meshThin /= 2;
        }
      }
      const hist = p.terrain ? p.history : null;
      places.current =
        hist && hist.places
          ? drawHistory(ctx, F, hist.view, { zoom: p.view.zoom, style: p.style, selected: hist.selected, hover: overPlace.current, routes: hist.routes, names: true, keepOut: [TOOL_STRIP(h)] })
          : EMPTY_HISTORY_SCENE;
      const m = p.marks;
      scene.current = drawMarks(ctx, F, {
        items: visibleAnnotations(m.data),
        selected: m.selected,
        vertex: m.vertex,
        draft: m.draft,
        cursor: m.draft ? cursor.current : null,
        zoom: p.view.zoom,
        style: p.style,
      });
      if (p.starts && p.starts.points.length) drawStarts(ctx, F, p.starts.points);
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => (dirty.current = true));
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      glc.removeEventListener('webglcontextlost', lost);
      renderer.current = null;
      live.current.onRecorder?.(null);
    };
  }, []);

  // Layer thumbnails, a moment after the stack settles.
  useEffect(() => {
    const id = setTimeout(() => {
      const R = renderer.current;
      if (!R) return;
      R.setStack(props.packed);
      const out: ImageData[] = [];
      for (let i = 0; i < props.layerCount; i++) out.push(R.thumbnail(i));
      dirty.current = true;
      props.onThumbs(out);
    }, 90);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.packed, props.layerCount]);

  const press = useRef<Press | null>(null);
  const placedAt = useRef(0);
  // Several wheel or pointer events can arrive before React re-renders, so the newest view and marks are kept here too.
  const viewNow = useRef(props.view);
  viewNow.current = props.view;
  const setView = (v: View) => {
    viewNow.current = v;
    props.onView(v);
  };
  const marksNow = useRef(props.marks.data);
  marksNow.current = props.marks.data;
  const setMarks = (a: Annotations, tag: string) => {
    if (a === marksNow.current) return;
    marksNow.current = a;
    dirty.current = true;
    props.marks.onChange(a, tag);
  };
  const hoverCell = useRef(0);

  const touch = () => {
    lastTouch.current = performance.now();
    dirty.current = true;
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = wrap.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  /** The place under a point of the map, in degrees, or null off the planet. */
  const placeAt = (F: Frame, x: number, y: number): LonLat | null => {
    const p = unprojectXYZ(F, x, y);
    return p ? xyzToLonLat(p) : null;
  };
  const screenOf = (F: Frame, p: LonLat) => {
    const v = lonLatToXYZ(p[0], p[1]);
    return projectXYZ(F, v[0], v[1], v[2]);
  };
  /** The mark, or the corner of the selected shape, under a point of the map. Only the Select tool picks things up. */
  const markAt = (x: number, y: number) => {
    const ctx = inkCanvas.current?.getContext('2d');
    return ctx && props.marks.tool === 'select' ? findAt(ctx, scene.current, x, y) : null;
  };
  const setCursor = (c: string) => {
    if (wrap.current && wrap.current.style.cursor !== c) wrap.current.style.cursor = c;
  };
  /** The settlement or landmark under a point of the map. Like the marks, they are picked with the Select tool. */
  const placeUnder = (x: number, y: number) => (props.history && props.marks.tool === 'select' ? historyAt(places.current, x, y) : null);
  const setOver = (id: string | null, x = 0, y = 0) => {
    if (id !== overPlace.current) {
      overPlace.current = id;
      dirty.current = true;
    }
    setTip((t) => (id === null ? null : t && t.id === id && Math.abs(t.x - x) < 3 && Math.abs(t.y - y) < 3 ? t : { id, x, y }));
  };
  const tipFacts = (() => {
    const v = props.history?.view;
    if (!tip || !v) return null;
    const s = v.settlements.find((q) => q.id === tip.id);
    if (s) {
      const st = s.state ? v.states.find((q) => q.id === s.state) : null;
      return { name: s.name, lines: [`${s.rank.charAt(0).toUpperCase()}${s.rank.slice(1)}${s.capital ? ', a capital' : ''} · ${s.pop.toLocaleString('en')} people`, st ? st.name.charAt(0).toUpperCase() + st.name.slice(1) : 'No state'] };
    }
    const l = v.landmarks.find((q) => q.id === tip.id);
    return l ? { name: l.name.charAt(0).toUpperCase() + l.name.slice(1), lines: [LANDMARK_WORDS[l.kind] ?? 'Landmark'] } : null;
  })();

  return (
    <div
      ref={wrap}
      className={'map' + (props.style === 'satellite' ? ' sat' : '')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        const [x, y] = local(e);
        const F = frame.current;
        const m = props.marks;
        const pan: Press = { mode: 'pan', x: e.clientX, y: e.clientY, sx: x, sy: y, moved: false, onMark: false };
        press.current = pan;
        const found = F && !props.starts?.placing ? markAt(x, y) : null;
        if (!F || !found) return;
        const tag = `mark-drag-${++dragCount}`;
        if (found.what === 'corner' && m.selected) {
          m.onSelect(m.selected, found.index);
          press.current = { mode: 'corner', id: m.selected, index: found.index, sx: x, sy: y, moved: false, tag };
        } else if (found.what === 'between' && m.selected) {
          // Pulling the spot between two corners makes a new corner there.
          const at = placeAt(F, x, y);
          if (!at) return;
          setMarks(insertPoint(marksNow.current, m.selected, found.index, at[0], at[1]), tag);
          m.onSelect(m.selected, found.index);
          press.current = { mode: 'corner', id: m.selected, index: found.index, sx: x, sy: y, moved: true, tag };
        } else if (found.what === 'item') {
          m.onSelect(found.id, null);
          pan.onMark = true;
          const item = marksNow.current.items.find((it) => it.id === found.id);
          if (item && (item.kind === 'marker' || item.kind === 'label')) {
            const s = screenOf(F, [item.lon, item.lat]);
            if (s) press.current = { mode: 'item', id: item.id, dx: s[0] - x, dy: s[1] - y, sx: x, sy: y, moved: false, tag };
          } else if (item) {
            // A path or zone is picked up by the place under the cursor and turned over the planet as one piece.
            const from = unprojectXYZ(F, x, y);
            if (from) press.current = { mode: 'shape', id: item.id, from, points: item.points, sx: x, sy: y, moved: false, tag };
          }
        }
      }}
      onPointerMove={(e) => {
        const F = frame.current;
        if (!F) return;
        const [x, y] = local(e);
        const pr = press.current;
        if (pr) {
          if (!pr.moved && Math.hypot(x - pr.sx, y - pr.sy) > 3) pr.moved = true;
          if (pr.moved) setOver(null);
          if (pr.mode === 'pan') {
            const dx = e.clientX - pr.x, dy = e.clientY - pr.y;
            pr.x = e.clientX;
            pr.y = e.clientY;
            touch();
            setView(panView(viewNow.current, F, dx, dy));
          } else if (pr.mode === 'shape') {
            if (!pr.moved) return;
            const to = unprojectXYZ(F, x, y);
            if (!to) return;
            setCursor('grabbing');
            // Always from where the shape was when it was picked up, so small errors do not add up along the drag.
            setMarks(setPoints(marksNow.current, pr.id, rotatePoints(pr.points, pr.from, to)), pr.tag);
          } else if (pr.moved) {
            // A marker keeps the spot it was picked up by under the cursor; a corner goes to the cursor.
            const at = pr.mode === 'item' ? placeAt(F, x + pr.dx, y + pr.dy) : placeAt(F, x, y);
            if (!at) return;
            setCursor('grabbing');
            if (pr.mode === 'item') setMarks(moveAnnotation(marksNow.current, pr.id, at[0], at[1]), pr.tag);
            else setMarks(movePoint(marksNow.current, pr.id, pr.index, at[0], at[1]), pr.tag);
          }
          return;
        }
        const p = unprojectXYZ(F, x, y);
        const tool = props.marks.tool;
        const before = cursor.current;
        cursor.current = p ? xyzToLonLat(p) : null;
        if (props.marks.draft && (before || cursor.current)) dirty.current = true;
        if (tool !== 'select' || props.starts?.placing) setCursor(p ? 'crosshair' : '');
        else {
          const found = p ? markAt(x, y) : null;
          const place = p && !found ? placeUnder(x, y) : null;
          setOver(place, x, y);
          setCursor(place ? 'pointer' : !found ? '' : found.what === 'item' ? 'pointer' : 'move');
        }
        if (!p) return props.onHover(null);
        const T = props.terrain;
        let cell: HoverInfo['cell'] = null;
        if (T) {
          const c = nearestCell(T.mesh, p[0], p[1], p[2], Math.min(hoverCell.current, T.mesh.n - 1));
          hoverCell.current = c;
          cell = {
            index: c,
            biome: BIOMES[T.biome[c]].name,
            elev: T.elev[c],
            temp: T.temp[c],
            moist: T.moist[c],
            river: T.elev[c] > 0 && T.flux[c] > T.rivers.threshold,
          };
        }
        props.onHover({ lon: Math.atan2(p[1], p[0]), lat: Math.asin(Math.max(-1, Math.min(1, p[2]))), cell });
      }}
      onPointerUp={(e) => {
        const pr = press.current;
        press.current = null;
        const F = frame.current;
        if (!pr || !F || pr.mode !== 'pan' || pr.moved) return;
        // A click, not a drag.
        const m = props.marks;
        const [x, y] = local(e);
        const starts = props.starts;
        if (starts?.placing) {
          // Placing a starting people: the click gives it its place and nothing else.
          const T = props.terrain, p = unprojectXYZ(F, x, y);
          if (T && p) {
            const at = xyzToLonLat(p);
            starts.onPlace(at[0], at[1], nearestCell(T.mesh, p[0], p[1], p[2], Math.min(hoverCell.current, T.mesh.n - 1)));
          }
          return;
        }
        if (m.tool === 'select') {
          if (!pr.onMark && m.selected) m.onSelect(null);
          const hist = props.history, T = props.terrain;
          if (pr.onMark || !hist || !T) return;
          const place = placeUnder(x, y);
          if (place) return hist.onOpenEntity(place);
          const p = unprojectXYZ(F, x, y);
          if (p) hist.onCell(nearestCell(T.mesh, p[0], p[1], p[2], Math.min(hoverCell.current, T.mesh.n - 1)));
          return;
        }
        const at = placeAt(F, x, y);
        if (!at) return;
        if (m.draft && m.draft.points.length) {
          const first = scene.current.draftStart;
          if (m.draft.kind === 'zone' && m.draft.points.length >= 3 && first && Math.hypot(first[0] - x, first[1] - y) <= 10) return m.onFinish();
          // The second click of a double-click lands on the corner just made: it is not another corner.
          const last = screenOf(F, m.draft.points[m.draft.points.length - 1]);
          if (last && Math.hypot(last[0] - x, last[1] - y) <= 4) return;
        }
        placedAt.current = performance.now();
        m.onPlace(at[0], at[1]);
      }}
      onPointerCancel={() => (press.current = null)}
      onPointerLeave={() => {
        cursor.current = null;
        if (props.marks.draft) dirty.current = true;
        setOver(null);
        props.onHover(null);
      }}
      onWheel={(e) => {
        const F = frame.current;
        if (!F) return;
        touch();
        const [x, y] = local(e);
        const under = unprojectXYZ(F, x, y);
        let v = zoomView(viewNow.current, Math.exp(-e.deltaY * 0.0016));
        if (under) {
          // Keep the place under the cursor under the cursor. A pan is only exact at the centre, so home in.
          for (let i = 0; i < 4; i++) {
            const F2 = makeFrame(v, F.w, F.h, PAD);
            const s = projectXYZ(F2, under[0], under[1], under[2]);
            if (!s) break;
            v = panView(v, F2, x - s[0], y - s[1]);
          }
        }
        frame.current = makeFrame(v, F.w, F.h, PAD);
        setView(v);
      }}
      onDoubleClick={(e) => {
        const F = frame.current;
        if (!F) return;
        const tool = props.marks.tool;
        if (tool === 'path' || tool === 'zone') return props.marks.onFinish();
        const [x, y] = local(e);
        // Not on a mark, and not as the tail of the click that has just placed one.
        if (tool !== 'select' || performance.now() - placedAt.current < 500 || markAt(x, y)) return;
        const p = unprojectXYZ(F, x, y);
        if (!p) return;
        touch();
        setView(zoomView({ ...viewNow.current, lon: Math.atan2(p[1], p[0]), lat: Math.asin(p[2]) }, 2));
      }}
    >
      <canvas ref={glCanvas} className="map-gl" />
      <canvas ref={inkCanvas} className="map-ink" />
      {tip && tipFacts && (
        <div className="place-tip" style={{ left: Math.min(tip.x + 16, (wrap.current?.clientWidth ?? 9999) - 250), top: tip.y + 22 }}>
          <b>{tipFacts.name}</b>
          {tipFacts.lines.map((l) => (
            <span key={l}>{l}</span>
          ))}
        </div>
      )}
      {preparing && (
        <div className={'map-wait' + (roughShown ? ' rough' : '')} role="status">
          <span>{roughShown ? 'A rough preview. The sharp map is being prepared…' : 'Preparing the map…'}</span>
        </div>
      )}
    </div>
  );
}

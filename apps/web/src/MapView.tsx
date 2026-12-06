import { useEffect, useRef } from 'react';
import type { PackedStack } from '@fantasim/core';
import {
  MapRenderer, makeFrame, panView, projectXYZ, unprojectXYZ, zoomView, type Frame, type MapStyle, type Overlay, type View,
} from '@fantasim/render';
import { BIOMES, nearestCell, type Terrain } from '@fantasim/terrain';

export interface HoverInfo {
  lon: number;
  lat: number;
  /** Null while the cells are still being built. */
  cell: { biome: string; elev: number; temp: number; moist: number; river: boolean } | null;
}

export interface MapProps {
  packed: PackedStack;
  layerCount: number;
  terrain: Terrain | null;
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
}

const PAD = { l: 16, r: 16, t: 64, b: 16 };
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
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ink;
  for (let cls = 0; cls < 3; cls++) {
    ctx.beginPath();
    ctx.lineWidth = widths[cls];
    for (let r = 0; r < R.start.length - 1; r++) {
      let px = 0, py = 0, has = false;
      for (let i = R.start[r]; i < R.start[r + 1]; i++) {
        const s = projectXYZ(F, R.xyz[i * 3], R.xyz[i * 3 + 1], R.xyz[i * 3 + 2]);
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

function drawMesh(ctx: CanvasRenderingContext2D, F: Frame, T: Terrain, ink: string) {
  const { tris, xyz, n } = T.mesh;
  const sx = new Float32Array(n), sy = new Float32Array(n);
  const ok = new Uint8Array(n);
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
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = tris[t + k], b = tris[t + ((k + 1) % 3)];
      if (a > b || !ok[a] || !ok[b]) continue; // each edge once
      if (Math.abs(sx[a] - sx[b]) + Math.abs(sy[a] - sy[b]) > jump) continue;
      ctx.moveTo(sx[a], sy[a]);
      ctx.lineTo(sx[b], sy[b]);
    }
  ctx.stroke();
}

/** The map: a WebGL canvas for the terrain and a 2D canvas over it for rivers and the cell mesh. */
export function MapView(props: MapProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const glCanvas = useRef<HTMLCanvasElement>(null);
  const inkCanvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  live.current = props;
  const dirty = useRef(true);
  dirty.current = true; // any new prop means a new frame
  const renderer = useRef<MapRenderer | null>(null);
  const frame = useRef<Frame | null>(null);
  const lastTouch = useRef(0);

  useEffect(() => {
    const el = wrap.current!, glc = glCanvas.current!, ink = inkCanvas.current!;
    let R: MapRenderer;
    try {
      R = new MapRenderer(glc);
    } catch (err) {
      live.current.onError(err instanceof Error ? err.message : String(err));
      return;
    }
    renderer.current = R;
    R.setPalette(BIOMES.map((b) => b.color));
    // A layer's colour picture loads a moment after it is set: draw again, and redo the thumbnails, when it arrives.
    R.onLoad = () => {
      dirty.current = true;
      const p = live.current;
      R.setStack(p.packed);
      p.onThumbs(Array.from({ length: p.layerCount }, (_, i) => R.thumbnail(i)));
    };
    const ctx = ink.getContext('2d')!;
    let raf = 0;
    let quality = 1;
    let wasMoving = false;
    let prev = 0;
    let fpsSum = 0, fpsN = 0, fpsAt = 0;
    let cellsShown: Terrain | null = null;

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const moving = now - lastTouch.current < 180;
      if (wasMoving && !moving) dirty.current = true; // settle: one sharp frame
      if (moving && wasMoving && prev) {
        const dt = now - prev;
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
        cellsShown = p.terrain;
      }
      R.setStack(p.packed);
      R.draw(F, { style: p.style, clouds: p.clouds, overlay: p.overlay, overlayAlpha: p.overlayAlpha, graticule: p.graticule, contours: p.contours, sharp: !moving });

      if (ink.width !== Math.round(w * dpr) || ink.height !== Math.round(h * dpr)) {
        ink.width = Math.round(w * dpr);
        ink.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      if (p.terrain) {
        if (p.rivers) drawRivers(ctx, F, p.terrain, p.view.zoom, INKS[p.style].river);
        if (p.mesh && !moving) drawMesh(ctx, F, p.terrain, INKS[p.style].mesh);
      }
    };
    raf = requestAnimationFrame(loop);
    const ro = new ResizeObserver(() => (dirty.current = true));
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.current = null;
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

  const drag = useRef<{ x: number; y: number } | null>(null);
  // Several wheel or pointer events can arrive before React re-renders, so the newest view is kept here too.
  const viewNow = useRef(props.view);
  viewNow.current = props.view;
  const setView = (v: View) => {
    viewNow.current = v;
    props.onView(v);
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

  return (
    <div
      ref={wrap}
      className={'map' + (props.style === 'satellite' ? ' sat' : '') + (drag.current ? ' dragging' : '')}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        const F = frame.current;
        if (!F) return;
        if (drag.current) {
          const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
          drag.current = { x: e.clientX, y: e.clientY };
          touch();
          setView(panView(viewNow.current, F, dx, dy));
          return;
        }
        const [x, y] = local(e);
        const p = unprojectXYZ(F, x, y);
        if (!p) return props.onHover(null);
        const T = props.terrain;
        let cell: HoverInfo['cell'] = null;
        if (T) {
          const c = nearestCell(T.mesh, p[0], p[1], p[2], Math.min(hoverCell.current, T.mesh.n - 1));
          hoverCell.current = c;
          cell = {
            biome: BIOMES[T.biome[c]].name,
            elev: T.elev[c],
            temp: T.temp[c],
            moist: T.moist[c],
            river: T.elev[c] > 0 && T.flux[c] > T.rivers.threshold,
          };
        }
        props.onHover({ lon: Math.atan2(p[1], p[0]), lat: Math.asin(Math.max(-1, Math.min(1, p[2]))), cell });
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onPointerLeave={() => props.onHover(null)}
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
        const [x, y] = local(e);
        const p = unprojectXYZ(F, x, y);
        if (!p) return;
        touch();
        setView(zoomView({ ...viewNow.current, lon: Math.atan2(p[1], p[0]), lat: Math.asin(p[2]) }, 2));
      }}
    >
      <canvas ref={glCanvas} className="map-gl" />
      <canvas ref={inkCanvas} className="map-ink" />
    </div>
  );
}

/**
 * Makes a recording: for each frame, the year's view is fetched, the camera is placed, the map draws the frame at the
 * chosen size and the encoder takes it. Nothing here looks at the clock, so the frames are the same on any machine.
 */
import type { Annotation } from '@fantasim/core';
import type { MapStyle, Overlay as RenderOverlay, View } from '@fantasim/render';
import type { Fields, YearView } from '@fantasim/sim';
import { OVERLAY_INFO, cellData, type HistoryOverlay } from '../history/cellData';
import { drawCaption, legendOf } from './caption';
import { cameraAt, sameView, type CameraPlan } from './camera';
import { breathe, openSink, type FrameSink, type Route } from './encoders';
import type { FrameHost, FrameSpec } from './frame';
import { samplePixels } from './gifFrames';
import type { RecordFormat } from './names';
import type { Schedule } from './schedule';
import { gifDelays, type FrameSize } from './sizes';

const RENDER_OVERLAY: Record<'territory' | 'land' | 'all', RenderOverlay> = { territory: 'territory', land: 'cellsLand', all: 'cellsAll' };

export interface RecordJob {
  host: FrameHost;
  /** The canvas the frames are put together on. It can be on the page, as a preview. */
  canvas: HTMLCanvasElement;
  schedule: Schedule;
  size: FrameSize;
  format: RecordFormat;
  route: Route;
  camera: CameraPlan;
  /** The map as it was when the recording was asked for. */
  view: View;
  style: MapStyle;
  clouds: boolean;
  graticule: boolean;
  contours: boolean;
  rivers: boolean;
  /** The overlay to draw: one of the land's (`height`, `biome`, `water`), one of the history's, or none. */
  overlay: 'none' | 'height' | 'biome' | 'water' | HistoryOverlay;
  overlayAlpha: number;
  /** The history to read years from, or null to record the land alone. */
  history: {
    viewAt: (year: number) => Promise<YearView>;
    fields: Fields;
    nbOff: Uint32Array;
    nb: Uint32Array;
    places: boolean;
    routes: boolean;
  } | null;
  marks: Annotation[];
  caption: { year: boolean; title: string; legend: boolean };
  gif: { palette: 'global' | 'frame'; dither: boolean };
  onProgress: (done: number, total: number, phase: 'palette' | 'frames' | 'closing', bytes: number) => void;
  /** Checked before every frame. */
  cancelled: () => boolean;
}

export class Cancelled extends Error {
  constructor() {
    super('The recording was cancelled.');
  }
}

/** How many frames across the clip the shared GIF palette is worked out from. */
const PALETTE_FRAMES = 8;

/** Make the recording. Rejects with `Cancelled` when `cancelled()` turns true. The map is let go whatever happens. */
export async function record(job: RecordJob): Promise<Blob> {
  const { host, canvas, schedule: S, size } = job;
  const isHist = (o: RecordJob['overlay']): o is HistoryOverlay => o in OVERLAY_INFO;
  const histOverlay = job.history && isHist(job.overlay) ? job.overlay : null;
  const overlay: RenderOverlay = isHist(job.overlay) ? (histOverlay ? RENDER_OVERLAY[OVERLAY_INFO[histOverlay].mode] : 'none') : job.overlay;

  let year = NaN;
  let view: YearView | null = null;
  let cells: Uint8Array | null = null;
  let drawn: { year: number; view: View } | null = null;

  /** Draw frame `i` onto the canvas. The year's view is awaited first, so no frame shows another year's world. */
  const drawFrame = async (i: number) => {
    const y = S.yearAt(i);
    if (job.history && y !== year) {
      view = await job.history.viewAt(y);
      // A fresh array each year: the frame before may still be on its way to the GPU's texture.
      cells = histOverlay ? cellData(histOverlay, { view, fields: job.history.fields, nbOff: job.history.nbOff, nb: job.history.nb }) : null;
    }
    year = y;
    const cam = cameraAt(job.camera, job.view, S.progressAt(i));
    // The same year from the same place is the same picture: it is not drawn twice.
    if (drawn && drawn.year === y && sameView(drawn.view, cam)) return;
    const v = view;
    const spec: FrameSpec = {
      size,
      view: cam,
      style: job.style,
      clouds: job.clouds,
      overlay: overlay === 'territory' || overlay === 'cellsLand' || overlay === 'cellsAll' ? (cells ? overlay : 'none') : overlay,
      overlayAlpha: job.overlayAlpha,
      graticule: job.graticule,
      contours: job.contours,
      rivers: job.rivers,
      history: job.history && v ? { view: v, cells, places: job.history.places, routes: job.history.routes } : null,
      marks: job.marks,
      decorate:
        (job.caption.year && v) || job.caption.title.trim() || (job.caption.legend && histOverlay && v)
          ? (ctx, w, h) =>
              drawCaption(ctx, w, h, {
                year: job.caption.year && v ? v.year : null,
                title: job.caption.title,
                legend: job.caption.legend && histOverlay && v ? legendOf(histOverlay, v) : null,
                style: job.style,
              })
          : null,
    };
    host.draw(spec, canvas);
    drawn = { year: y, view: cam };
  };

  const release = host.hold();
  let sink: FrameSink | null = null;
  try {
    let samples: Uint8Array | null = null;
    if (job.format === 'gif' && job.gif.palette === 'global') {
      // One palette for the whole clip, from frames spread across it. They are drawn again in their turn below.
      const want = Math.min(PALETTE_FRAMES, S.frames);
      const picks = [...new Set(Array.from({ length: want }, (_, k) => Math.round((k * (S.frames - 1)) / Math.max(1, want - 1))))];
      const parts: Uint8Array[] = [];
      for (let k = 0; k < picks.length; k++) {
        if (job.cancelled()) throw new Cancelled();
        job.onProgress(k, picks.length, 'palette', 0);
        await drawFrame(picks[k]);
        const px = canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, size.width, size.height).data;
        parts.push(samplePixels(px, 60000));
        await breathe();
      }
      samples = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        samples.set(p, at);
        at += p.length;
      }
      drawn = null;
    }

    sink = await openSink(job.format, job.route, { width: size.width, height: size.height, fps: S.fps, frames: S.frames }, job.format === 'gif' ? { samples, dither: job.gif.dither, delays: gifDelays(S.frames, S.fps) } : null);
    for (let i = 0; i < S.frames; i++) {
      if (job.cancelled()) throw new Cancelled();
      await drawFrame(i);
      await sink.add(canvas, i);
      job.onProgress(i + 1, S.frames, 'frames', sink.bytes());
      await breathe();
    }
    if (job.cancelled()) throw new Cancelled();
    job.onProgress(S.frames, S.frames, 'closing', sink.bytes());
    const file = await sink.finish();
    // Whatever made it, an empty file is not a recording.
    if (!file.size) throw new Error('The encoder gave back an empty file, so nothing was saved.');
    return file;
  } catch (err) {
    sink?.abort();
    throw err;
  } finally {
    release();
  }
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { visibleAnnotations, type Annotations, type WorldFile } from '@fantasim/core';
import { PROJECTIONS, type MapStyle, type View } from '@fantasim/render';
import { OVERLAY_INFO, isHistoryOverlay, type HistoryOverlay } from '../history/cellData';
import { useHistory } from '../history/useHistory';
import type { CameraKey, CameraPlan, Easing } from './camera';
import { estimateBytes, probeSupport, recorderPacing, type Route, type Support } from './encoders';
import type { FrameHost } from './frame';
import { recordingName, type RecordFormat } from './names';
import { Cancelled, record } from './recorder';
import { FPS_CHOICES, MAX_FRAMES, clockText, frameSchedule, sizeText } from './schedule';
import { GIF_MAX_FPS, GIF_PIXEL_BUDGET, GIF_STILL_BONUS, SIZE_CHOICES, frameSize, gifFit, type SizePreset } from './sizes';

type MapOverlay = 'none' | 'height' | 'biome' | 'water' | HistoryOverlay;

export interface RecordPanelProps {
  world: WorldFile;
  bodyName: string;
  /** The map's side of a recording, or null while the map cannot draw. */
  host: FrameHost | null;
  /** The map as it is now. */
  view: View;
  style: MapStyle;
  clouds: boolean;
  graticule: boolean;
  contours: boolean;
  rivers: boolean;
  overlay: MapOverlay;
  overlayAlpha: number;
  /** Whether the map shows the history's settlements and routes now: the recording starts from the same choice. */
  places: boolean;
  routes: boolean;
  marks: Annotations;
  /** A recording is being made: the rest of the app must hold still. */
  onBusy: (busy: boolean) => void;
  onClose: () => void;
}

interface Settings {
  /** Null follows the history: its first year and the last year run so far. */
  from: number | null;
  to: number | null;
  yearsPerSecond: number;
  stillSeconds: number;
  fps: number;
  size: SizePreset;
  format: RecordFormat;
  overlay: boolean;
  places: boolean | null;
  marks: boolean;
  year: boolean;
  legend: boolean;
  title: string;
  camera: 'still' | 'spin' | 'path';
  degrees: number;
  start: CameraKey | null;
  end: CameraKey | null;
  easing: Easing;
  gifPalette: 'global' | 'frame';
  gifDither: boolean;
}

const DEFAULTS: Settings = {
  from: null, to: null, yearsPerSecond: 10, stillSeconds: 10, fps: 30, size: '720p', format: 'webm',
  overlay: true, places: null, marks: true, year: true, legend: false, title: '',
  camera: 'still', degrees: 90, start: null, end: null, easing: 'smooth', gifPalette: 'global', gifDither: true,
};
/**
 * The panel's choices outlive the panel: closing and opening it again in one visit keeps them. The title, the years
 * and the saved camera spots belong to one body of one world (`of`): on another they start afresh.
 */
let remembered: { of: string; s: Settings } = { of: '', s: DEFAULTS };
function recall(of: string): Settings {
  const s = remembered.s;
  if (remembered.of === of) return s;
  return { ...s, title: '', from: null, to: null, start: null, end: null, camera: s.camera === 'path' ? 'still' : s.camera };
}

type Phase =
  | { at: 'setup' }
  | { at: 'working'; done: number; total: number; phase: 'palette' | 'frames' | 'closing'; started: number; bytes: number }
  | { at: 'done'; url: string; name: string; bytes: number; format: RecordFormat; frames: number; seconds: number; width: number; height: number; took: number }
  | { at: 'failed'; message: string; offers: RecordFormat[] };

const FORMATS: { value: RecordFormat; label: string }[] = [
  { value: 'webm', label: 'Video (WebM)' },
  { value: 'mp4', label: 'Video (MP4)' },
  { value: 'gif', label: 'GIF' },
];
const deg = (rad: number) => (rad * 180) / Math.PI;
const spot = (k: CameraKey) =>
  `${Math.abs(deg(k.lat)).toFixed(0)}° ${k.lat >= 0 ? 'N' : 'S'}, ${Math.abs(deg(k.lon)).toFixed(0)}° ${k.lon >= 0 ? 'E' : 'W'}, zoom ${k.zoom >= 10 ? k.zoom.toFixed(0) : k.zoom.toFixed(1)}`;

/** A number box that lets a half-typed value stand until it is left. */
function NumberBox({ value, onChange, min, max, step, id, disabled, label }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; id?: string; disabled?: boolean; label?: string }) {
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      id={id}
      type="number"
      aria-label={label}
      disabled={disabled}
      min={min}
      max={max}
      step={step}
      value={text ?? String(value)}
      onChange={(e) => {
        setText(e.target.value);
        const v = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(v)) onChange(Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v)));
      }}
      onBlur={() => setText(null)}
    />
  );
}

/**
 * The Record panel: choose a stretch of years, a pace, a size, a format and a camera, then make the clip. The frames are
 * drawn one by one by the map itself, off screen, so the clip is the same however fast the machine is.
 */
export function RecordPanel(props: RecordPanelProps) {
  const H = useHistory();
  const { host, onBusy } = props;
  const of = `${props.world.created}|${props.world.current}`;
  const [s, setS] = useState<Settings>(() => recall(of));
  const set = useCallback((patch: Partial<Settings>) => setS((old) => (remembered = { of, s: { ...old, ...patch } }).s), [of]);
  // New, Open or another body while the panel is open: the last world's title, years and camera spots do not follow.
  const shownOf = useRef(of);
  useEffect(() => {
    if (shownOf.current === of) return;
    shownOf.current = of;
    setS(recall(of));
  }, [of]);
  const [phase, setPhase] = useState<Phase>({ at: 'setup' });
  const [support, setSupport] = useState<Support | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const cancel = useRef(false);
  const panel = useRef<HTMLDivElement>(null);

  // The years on offer: the history on show, when there is one for this land.
  const span = H.view && H.span && H.fields && H.terrain ? H.span : null;
  const from = span ? Math.round(Math.max(span.from, Math.min(span.done, s.from ?? span.from))) : 0;
  const to = span ? Math.round(Math.max(from, Math.min(span.done, s.to ?? span.done))) : 0;
  const histOverlay = isHistoryOverlay(props.overlay) ? props.overlay : null;
  const places = s.places ?? props.places;

  // The map's size on screen, read again whenever the map changes size: a resized window, or a side panel shown or hidden.
  const [resized, setResized] = useState(0);
  useEffect(() => host?.watch?.(() => setResized((n) => n + 1)), [host]);
  const screen = useMemo(() => host?.screen() ?? null, [host, phase.at, resized]); // eslint-disable-line react-hooks/exhaustive-deps
  const fps = s.format === 'gif' ? Math.min(s.fps, GIF_MAX_FPS) : s.fps;
  const schedule = useMemo(
    () => frameSchedule({ from, to, yearsPerSecond: s.yearsPerSecond, fps, stillSeconds: s.stillSeconds }),
    [from, to, s.yearsPerSecond, fps, s.stillSeconds],
  );
  const asked = useMemo(() => frameSize(s.size, screen), [s.size, screen]);
  const moving = s.camera === 'spin' ? s.degrees !== 0 : s.camera === 'path';
  // With the camera held still, one set of colours serves the whole clip: a new set for each frame would let the
  // parts of the picture that do not change shift in colour from frame to frame.
  const gifPalette = moving ? s.gifPalette : 'global';
  const fit = useMemo(
    () => (s.format === 'gif' ? gifFit(asked, schedule.frames, GIF_PIXEL_BUDGET * (moving ? 1 : GIF_STILL_BONUS)) : { size: asked, reduced: false, ok: true }),
    [s.format, asked, schedule.frames, moving],
  );
  const size = fit.size;

  // What this browser can encode at this size. Asked again when the size or rate changes: an encoder may take 720p and not 4K.
  useEffect(() => {
    let live = true;
    probeSupport({ width: size.width, height: size.height, fps, frames: schedule.frames }).then((r) => live && setSupport(r));
    return () => {
      live = false;
    };
  }, [size.width, size.height, fps, schedule.frames]);
  const route: Route | null = support ? support[s.format] : null;

  const plan: CameraPlan | null =
    s.camera === 'spin' ? { kind: 'spin', degrees: s.degrees } : s.camera === 'path' ? (s.start && s.end ? { kind: 'path', start: s.start, end: s.end, easing: s.easing } : null) : { kind: 'still' };
  const estimate = estimateBytes(s.format, { width: size.width, height: size.height, fps, frames: schedule.frames }, moving);
  const tooLong = schedule.frames >= MAX_FRAMES;
  const here: CameraKey = { lon: props.view.lon, lat: props.view.lat, zoom: props.view.zoom };
  const working = phase.at === 'working';

  const blocked = !host
    ? 'The map is not ready to draw yet.'
    : !route
      ? 'Checking what this browser can encode…'
      : route.how === 'none'
        ? route.why
        : !plan
          ? 'Set where the camera starts and where it ends.'
          : !fit.ok
            ? 'This clip is too long for a GIF. Choose fewer years, more years a second, a lower frame rate, or a video format.'
            : tooLong
              ? 'This clip is too long. Choose fewer years or more years a second.'
              : null;

  // The finished file's address is given back to the browser when it is no longer shown.
  const shownUrl = phase.at === 'done' ? phase.url : null;
  useEffect(() => () => void (shownUrl && URL.revokeObjectURL(shownUrl)), [shownUrl]);
  useEffect(() => () => {
    cancel.current = true; // the panel went away in mid-recording
  }, []);
  useEffect(() => {
    panel.current?.querySelector<HTMLElement>('select, input, button')?.focus();
  }, []);

  const playing = useRef(H.playing);
  playing.current = H.playing;
  const start = async () => {
    if (blocked || !host || !route || !plan || !canvas.current || working) return;
    const wasPlaying = playing.current;
    H.setPlaying(false);
    cancel.current = false;
    const started = performance.now();
    setPhase({ at: 'working', done: 0, total: schedule.frames, phase: s.format === 'gif' && gifPalette === 'global' ? 'palette' : 'frames', started, bytes: 0 });
    onBusy(true);
    let last = 0;
    try {
      const blob = await record({
        host,
        canvas: canvas.current,
        schedule,
        size,
        format: s.format,
        route,
        camera: plan,
        view: props.view,
        style: props.style,
        clouds: props.clouds,
        graticule: props.graticule,
        contours: props.contours,
        rivers: props.rivers,
        overlay: s.overlay ? props.overlay : 'none',
        overlayAlpha: props.overlayAlpha,
        history: span && H.fields && H.terrain ? { viewAt: H.viewAt, fields: H.fields, nbOff: H.terrain.mesh.nbOff, nb: H.terrain.mesh.nb, places, routes: places && props.routes } : null,
        marks: s.marks ? visibleAnnotations(props.marks) : [],
        caption: { year: s.year, title: s.title, legend: s.legend },
        gif: { palette: gifPalette, dither: s.gifDither },
        cancelled: () => cancel.current,
        onProgress: (done, total, ph, bytes) => {
          // The bar is redrawn a few times a second, not for every frame.
          const now = performance.now();
          if (now - last < 120 && done < total && ph === 'frames') return;
          last = now;
          setPhase({ at: 'working', done, total, phase: ph, started, bytes });
        },
      });
      setPhase({
        at: 'done',
        url: URL.createObjectURL(blob),
        name: recordingName(props.world, props.bodyName, span ? { from, to } : null, s.format),
        bytes: blob.size,
        format: s.format,
        frames: schedule.frames,
        seconds: schedule.seconds,
        width: size.width,
        height: size.height,
        took: (performance.now() - started) / 1000,
      });
    } catch (err) {
      if (err instanceof Cancelled) setPhase({ at: 'setup' });
      else {
        // Say which other formats can be made here, so there is somewhere to go from a failure.
        const offers: RecordFormat[] = [];
        for (const f of FORMATS) {
          const r = f.value === s.format ? null : support?.[f.value];
          if (!r || r.how === 'none') continue;
          if (r.how !== 'mediarecorder' || (await recorderPacing(r.mime).catch(() => null))) offers.push(f.value);
        }
        setPhase({ at: 'failed', message: err instanceof Error ? err.message : String(err), offers });
      }
    } finally {
      onBusy(false);
      if (wasPlaying) H.setPlaying(true);
    }
  };

  const left =
    phase.at === 'working' && phase.phase === 'frames' && phase.done > 2
      ? (((performance.now() - phase.started) / 1000) * (phase.total - phase.done)) / phase.done
      : null;

  return (
    <>
      {/* While a clip is made, a curtain covers the app: nothing under it can be clicked. The frame being made shows on it. */}
      <div className={'rec-curtain' + (working ? '' : ' off')} aria-hidden={!working}>
        <div className="rec-stage">
          <canvas ref={canvas} className="rec-frame" />
          <span>Recording. The map and the time bar come back when it is done.</span>
        </div>
      </div>
      <div ref={panel} className="rec-panel" role="dialog" aria-label="Record an animation">
        <header>
          <h2>Record</h2>
          <button type="button" onClick={props.onClose} disabled={working} title="Close (Shift R)">
            Close
          </button>
        </header>

        {phase.at === 'working' ? (
          <div className="rec-body" role="status">
            <p className="rec-lead">
              {phase.phase === 'palette' ? 'Choosing the colours…' : phase.phase === 'closing' ? 'Finishing the file…' : `Frame ${phase.done} of ${phase.total}`}
            </p>
            <progress max={phase.total} value={phase.phase === 'palette' ? undefined : phase.done} />
            <p className="rec-note">
              {phase.phase === 'frames' ? (left === null ? 'Working out how long it will take…' : `About ${clockText(left)} left`) : ' '}
              {phase.bytes > 0 && ` · ${sizeText(phase.bytes)} so far`}
            </p>
            <div className="rec-actions">
              <button type="button" onClick={() => (cancel.current = true)}>
                Cancel
              </button>
            </div>
          </div>
        ) : phase.at === 'done' ? (
          <div className="rec-body">
            <p className="rec-lead">The recording is ready.</p>
            {phase.format === 'gif' ? <img className="rec-preview" src={phase.url} alt="The finished recording" /> : <video className="rec-preview" src={phase.url} controls loop muted playsInline />}
            <p className="rec-note">
              {phase.format === 'gif' ? 'GIF' : phase.format === 'mp4' ? 'MP4 video' : 'WebM video'} · {phase.width} × {phase.height} · {clockText(phase.seconds)} · {phase.frames} frames · <b>{sizeText(phase.bytes)}</b>
            </p>
            <p className="rec-note">Made in {clockText(phase.took)}.</p>
            <div className="rec-actions">
              <a className="rec-download" href={phase.url} download={phase.name} title={phase.name}>
                Download
              </a>
              <button type="button" onClick={() => setPhase({ at: 'setup' })}>
                Record another
              </button>
            </div>
            <p className="rec-file">{phase.name}</p>
          </div>
        ) : (
          <div className="rec-body">
            {phase.at === 'failed' && (
              <div className="rec-warn" role="alert">
                <p>The recording could not be made. {phase.message}</p>
                {phase.offers.length > 0 && (
                  <p className="rec-offers">
                    <span>{phase.offers.length === 1 ? 'This format works here:' : 'These formats work here:'}</span>
                    {phase.offers.map((f) => (
                      <button
                        key={f}
                        type="button"
                        className="rec-small"
                        onClick={() => {
                          set({ format: f });
                          setPhase({ at: 'setup' });
                        }}
                      >
                        {FORMATS.find((x) => x.value === f)?.label}
                      </button>
                    ))}
                  </p>
                )}
              </div>
            )}
            <fieldset>
              <legend>Years</legend>
              {span ? (
                <>
                  <div className="rec-row">
                    <label htmlFor="rec-from">From</label>
                    <NumberBox id="rec-from" value={from} min={span.from} max={span.done} step={1} onChange={(v) => set({ from: Math.round(v) })} />
                    <label htmlFor="rec-to">to</label>
                    <NumberBox id="rec-to" value={to} min={span.from} max={span.done} step={1} onChange={(v) => set({ to: Math.round(v) })} />
                    <button type="button" className="rec-small" onClick={() => set({ from: null, to: null })} disabled={s.from === null && s.to === null} title={`The whole history so far: ${span.from} to ${span.done}`}>
                      All
                    </button>
                  </div>
                  {to > from ? (
                    <div className="rec-row">
                      <label htmlFor="rec-yps">Years a second</label>
                      <NumberBox id="rec-yps" value={s.yearsPerSecond} min={0.5} max={1000} step={1} onChange={(v) => set({ yearsPerSecond: v })} />
                    </div>
                  ) : (
                    <div className="rec-row">
                      <label htmlFor="rec-secs">One year, held for</label>
                      <NumberBox id="rec-secs" value={s.stillSeconds} min={1} max={120} step={1} onChange={(v) => set({ stillSeconds: v })} />
                      <span>seconds</span>
                    </div>
                  )}
                </>
              ) : (
                <>
                  <p className="rec-note">
                    {H.status === 'stale' ? 'The history is out of date, so the years cannot be played.' : H.status === 'running' ? 'The history is still being run.' : 'There is no history yet, so there are no years to play.'}{' '}
                    The land alone can still be recorded, with a moving camera.
                  </p>
                  <div className="rec-row">
                    <label htmlFor="rec-secs">Length</label>
                    <NumberBox id="rec-secs" value={s.stillSeconds} min={1} max={120} step={1} onChange={(v) => set({ stillSeconds: v })} />
                    <span>seconds</span>
                  </div>
                </>
              )}
            </fieldset>

            <fieldset>
              <legend>Picture</legend>
              <div className="rec-row">
                <label htmlFor="rec-format">Format</label>
                <select id="rec-format" value={s.format} onChange={(e) => set({ format: e.target.value as RecordFormat })}>
                  {FORMATS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                      {support && support[f.value].how === 'none' ? ' (not in this browser)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rec-row">
                <label htmlFor="rec-size">Size</label>
                <select id="rec-size" value={s.size} onChange={(e) => set({ size: e.target.value as SizePreset })}>
                  {SIZE_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.value === 'screen' ? `${c.label} (${frameSize('screen', screen).width} × ${frameSize('screen', screen).height})` : c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="rec-row">
                <label htmlFor="rec-fps">Frames a second</label>
                <select id="rec-fps" value={s.fps} onChange={(e) => set({ fps: Number(e.target.value) })}>
                  {FPS_CHOICES.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>
              {route?.how === 'none' && (
                <p className="rec-warn" role="alert">
                  {route.why}
                </p>
              )}
              {route?.how === 'mediarecorder' && (
                <p className="rec-note">This browser has no frame-exact video encoder, so its own recorder is used: every frame is still drawn in full, but the clip’s length may be a little off.</p>
              )}
              {s.format === 'gif' && (
                <>
                  <div className="rec-row">
                    <label htmlFor="rec-pal">Colours</label>
                    <select
                      id="rec-pal"
                      value={gifPalette}
                      disabled={!moving}
                      title={moving ? undefined : 'With the camera held still, one set of colours is used for the whole clip, so the parts that do not change stay exactly as they are.'}
                      onChange={(e) => set({ gifPalette: e.target.value as 'global' | 'frame' })}
                    >
                      <option value="global">One set of 255 for the clip</option>
                      <option value="frame">A new set for each frame</option>
                    </select>
                  </div>
                  <label className="rec-tick" title="A fine pattern of dots that stands in for the colours a GIF cannot hold. Smoother shading, a larger file.">
                    <input type="checkbox" checked={s.gifDither} onChange={(e) => set({ gifDither: e.target.checked })} />
                    <span>Dither (smoother shading, larger file)</span>
                  </label>
                  {s.fps > GIF_MAX_FPS && <p className="rec-note">A GIF is made at {GIF_MAX_FPS} frames a second at most; browsers play faster ones slowly.</p>}
                  {fit.reduced && fit.ok && (
                    <p className="rec-warn" role="status">
                      A GIF this long would be very large at {asked.width} × {asked.height}, so it will be made at {size.width} × {size.height}. A lower frame rate, fewer years or a camera held still keeps it sharper; video has no such limit.
                    </p>
                  )}
                </>
              )}
            </fieldset>

            <fieldset>
              <legend>In the frame</legend>
              <label className="rec-tick">
                <input type="checkbox" checked={s.overlay && props.overlay !== 'none'} disabled={props.overlay === 'none'} onChange={(e) => set({ overlay: e.target.checked })} />
                <span>{props.overlay === 'none' ? 'Overlay (none is on; choose one above the map)' : `Overlay: ${histOverlay ? OVERLAY_INFO[histOverlay].label : props.overlay.charAt(0).toUpperCase() + props.overlay.slice(1)}`}</span>
              </label>
              <label className="rec-tick">
                <input type="checkbox" checked={places && !!span} disabled={!span} onChange={(e) => set({ places: e.target.checked })} />
                <span>Settlements and their names</span>
              </label>
              <label className="rec-tick">
                <input type="checkbox" checked={s.marks} onChange={(e) => set({ marks: e.target.checked })} />
                <span>Your marks</span>
              </label>
              <label className="rec-tick">
                <input type="checkbox" checked={s.year && !!span} disabled={!span} onChange={(e) => set({ year: e.target.checked })} />
                <span>The year, in a corner</span>
              </label>
              <label className="rec-tick">
                <input type="checkbox" checked={s.legend && !!histOverlay && !!span && s.overlay} disabled={!histOverlay || !span || !s.overlay} onChange={(e) => set({ legend: e.target.checked })} />
                <span>A legend for the overlay</span>
              </label>
              <div className="rec-row">
                <label htmlFor="rec-title">Title</label>
                <input id="rec-title" type="text" value={s.title} maxLength={80} placeholder="None" onChange={(e) => set({ title: e.target.value })} />
              </div>
            </fieldset>

            <fieldset>
              <legend>Camera</legend>
              <div className="rec-row">
                <label htmlFor="rec-cam">Movement</label>
                <select id="rec-cam" value={s.camera} onChange={(e) => set({ camera: e.target.value as Settings['camera'] })}>
                  <option value="still">As it is now, held still</option>
                  <option value="spin">Slow spin</option>
                  <option value="path">From here to there</option>
                </select>
              </div>
              {s.camera === 'spin' && (
                <div className="rec-row">
                  <label htmlFor="rec-deg">Turns through</label>
                  <NumberBox id="rec-deg" value={s.degrees} min={-1440} max={1440} step={15} onChange={(v) => set({ degrees: v })} />
                  <span>degrees{s.degrees < 0 ? ', westwards' : ''}</span>
                </div>
              )}
              {s.camera === 'path' && (
                <>
                  <div className="rec-key">
                    <button type="button" onClick={() => set({ start: here })} title="Move the map to where the clip should begin, then press this">
                      Set start
                    </button>
                    <span>{s.start ? spot(s.start) : 'Not set'}</span>
                  </div>
                  <div className="rec-key">
                    <button type="button" onClick={() => set({ end: here })} title="Move the map to where the clip should end, then press this">
                      Set end
                    </button>
                    <span>{s.end ? spot(s.end) : 'Not set'}</span>
                  </div>
                  <label className="rec-tick">
                    <input type="checkbox" checked={s.easing === 'smooth'} onChange={(e) => set({ easing: e.target.checked ? 'smooth' : 'linear' })} />
                    <span>Ease in and out</span>
                  </label>
                  <p className="rec-note">Move the map, then set each end. The camera goes the short way round between them.</p>
                </>
              )}
              <p className="rec-note">Map shape: {PROJECTIONS.find((p) => p.value === props.view.proj)?.label ?? props.view.proj}. It stays the same through the clip.</p>
            </fieldset>

            <div className="rec-foot">
              <p className="rec-sum">
                {clockText(schedule.seconds)} · {schedule.frames} {schedule.frames === 1 ? 'frame' : 'frames'} · {size.width} × {size.height} · about <b>{sizeText(estimate)}</b>
              </p>
              {blocked && route?.how !== 'none' && <p className="rec-warn">{blocked}</p>}
              <div className="rec-actions">
                <button type="button" className="primary" disabled={!!blocked} onClick={start}>
                  Record
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );
}


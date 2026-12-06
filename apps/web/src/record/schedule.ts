/**
 * Which year each frame of a recording shows. Pure arithmetic: the same settings always give the same frames, however
 * fast or slow the machine that draws them.
 */

export interface ScheduleInput {
  /** First and last year of the clip, both shown. */
  from: number;
  to: number;
  /** Years of history that pass in one second of the clip. */
  yearsPerSecond: number;
  /** Frames in one second of the clip. */
  fps: number;
  /** How long a clip with no years to pass lasts (a still year, or no history at all), in seconds. */
  stillSeconds: number;
}

export interface Schedule {
  /** How many frames the clip has. At least one. */
  frames: number;
  fps: number;
  /** The clip's length in seconds: every frame is shown for 1 / fps. */
  seconds: number;
  /** The year frame `i` shows. */
  yearAt: (i: number) => number;
  /** How far through the clip frame `i` is, 0 at the first frame and 1 at the last. The camera follows this. */
  progressAt: (i: number) => number;
}

export const FPS_CHOICES = [24, 30, 60] as const;
/** The longest clip that can be asked for, in frames: ten minutes at 60 frames a second. */
export const MAX_FRAMES = 36000;

const whole = (v: number, fallback: number) => (Number.isFinite(v) ? Math.round(v) : fallback);

/**
 * The frames of a clip. The first frame shows `from` and the last shows `to`; between them the year moves on by
 * `yearsPerSecond / fps` a frame and is rounded down, the way a clock shows the hour that has begun.
 * When `to` is not after `from` the year stands still for `stillSeconds`.
 */
export function frameSchedule(input: ScheduleInput): Schedule {
  const fps = Math.max(1, whole(input.fps, 30));
  const from = whole(input.from, 0);
  const to = Math.max(from, whole(input.to, from));
  const rate = Number.isFinite(input.yearsPerSecond) && input.yearsPerSecond > 0 ? input.yearsPerSecond : 10;
  const span = to - from;
  let frames: number;
  if (span === 0) frames = Math.max(1, Math.round(Math.max(0, Number.isFinite(input.stillSeconds) ? input.stillSeconds : 0) * fps));
  // The frame on which the last year begins, and that frame too.
  else frames = Math.ceil((span * fps) / rate - 1e-9) + 1;
  frames = Math.min(frames, MAX_FRAMES);
  const last = frames - 1;
  return {
    frames,
    fps,
    seconds: frames / fps,
    yearAt: (i) => {
      if (span === 0 || i <= 0) return from;
      if (i >= last) return to;
      return Math.min(to, from + Math.floor((i * rate) / fps + 1e-9));
    },
    progressAt: (i) => (last <= 0 ? 0 : Math.max(0, Math.min(1, i / last))),
  };
}

/** A length of time for people: "8 s", "1 min 20 s". */
export function clockText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${seconds < 10 && seconds > 0 ? Math.round(seconds * 10) / 10 : s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

/** A file size for people: "840 KB", "12.4 MB". */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${Math.round(bytes)} bytes`;
  if (bytes < 999_500) return `${Math.round(bytes / 1000)} KB`;
  const mb = bytes / 1e6;
  return mb < 100 ? `${mb.toFixed(1)} MB` : `${Math.round(mb)} MB`;
}

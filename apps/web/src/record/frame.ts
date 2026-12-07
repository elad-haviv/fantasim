/** One frame of a recording, as the map is asked to draw it, and the map's side of the bargain. */
import type { Annotation } from '@fantasim/core';
import type { MapStyle, Overlay, View } from '@fantasim/render';
import type { YearView } from '@fantasim/sim';
import type { FrameSize, ScreenSize } from './sizes';

export interface FrameSpec {
  size: FrameSize;
  /** The camera for this frame. */
  view: View;
  style: MapStyle;
  clouds: boolean;
  overlay: Overlay;
  overlayAlpha: number;
  graticule: boolean;
  contours: boolean;
  rivers: boolean;
  /** The year to draw, or null when there is no history. `cells` is the overlay's colours for that year, when the overlay is one of the history's. */
  history: { view: YearView; cells: Uint8Array | null; places: boolean; routes: boolean } | null;
  /** Your marks, or none. */
  marks: Annotation[];
  /** Drawn last, over everything, in the frame's own units (`size.cssWidth` by `size.cssHeight`). */
  decorate: ((ctx: CanvasRenderingContext2D, width: number, height: number) => void) | null;
}

/**
 * What the map lends to a recording. The recording draws with the map's own renderer and drawing code, so a frame is
 * the map exactly, at any size. While it is held the live map stands still; letting go puts it back as it was.
 */
export interface FrameHost {
  /** Stop the live map drawing and take its renderer. Call the function it gives back to let go. */
  hold(): () => void;
  /** Draw one whole frame onto `target`, which is sized to fit. Only between `hold` and letting go. */
  draw(spec: FrameSpec, target: HTMLCanvasElement): void;
  /** The map's size on screen now, or null when it is not on show. */
  screen(): ScreenSize | null;
  /** Call `onResize` whenever the map's size on screen changes. Gives back the function that stops it. */
  watch?(onResize: () => void): () => void;
}

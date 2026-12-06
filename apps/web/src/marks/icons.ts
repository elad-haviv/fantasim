/**
 * The marker icons, as SVG path data in a 24 by 24 box, filled with the even-odd rule. One set of shapes serves the
 * map (through Path2D) and the panels (through <svg>), so an icon looks the same in both.
 */
import type { MarkerIcon } from '@fantasim/core';

export interface IconShape {
  d: string;
  /** The point of the box that sits on the place. The middle, unless the icon points at something. */
  anchor: [number, number];
}

const mid: [number, number] = [12, 12];

export const ICONS: Record<MarkerIcon, IconShape> = {
  pin: { d: 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 4.5a2.5 2.5 0 1 1 0 5a2.5 2.5 0 0 1 0-5z', anchor: [12, 22] },
  town: { d: 'M2 21v-7l3.5-3.5L9 14v7zM10 21V8.5l3-4.5 3 4.5V21zM17 21v-6l2.5-2.5L22 15v6z', anchor: mid },
  castle: { d: 'M3 21V6h3v3h3V6h2v3h2V6h2v3h3V6h3v15h-7v-5a2 2 0 0 0-4 0v5z', anchor: mid },
  tower: { d: 'M8.5 22V10H7V3h2v2.5h2V3h2v2.5h2V3h2v7h-1.5v12zM11 12.5h2v3.5h-2z', anchor: mid },
  temple: { d: 'M12 2.5l10 6v2H2v-2zM4 12h3v7H4zM10.5 12h3v7h-3zM17 12h3v7h-3zM2 20h20v2H2z', anchor: mid },
  camp: { d: 'M12 3.5L22.5 20.5H1.5zM12 12l-3.2 8.5h6.4z', anchor: mid },
  ruin: { d: 'M4 19V8.5H3V6h6v2.5H8V19zM10.5 19v-8l3.5-3V19zM16 19v-5.5l1.7 1.7 1.8-2.7V19zM2 20h20v2H2z', anchor: mid },
  cave: { d: 'M1.5 20.5C1.5 12 6 5 12 5s10.5 7 10.5 15.5zM8.5 20.5c0-4.5 1.2-8 3.5-8s3.5 3.5 3.5 8z', anchor: mid },
  mountain: { d: 'M1 20.5L8.5 5l4 7.5 2.5-3.5L23 20.5z', anchor: mid },
  tree: { d: 'M12 2l5 6.5h-2.5l4 5.5h-3l4.5 6h-6.5v2h-3v-2H4l4.5-6h-3l4-5.5H7z', anchor: mid },
  ship: { d: 'M2 15.5h20l-3.5 5.5h-13zM11 2.5v11.5H4.5zM13 5l6.5 9H13z', anchor: mid },
  battle: { d: 'M5 2.5L2.5 5l7 7-7 7L5 21.5l7-7 7 7 2.5-2.5-7-7 7-7L19 2.5l-7 7z', anchor: mid },
  skull: { d: 'M12 2a8 8 0 0 0-8 8c0 3 1.5 5 3 6v5h10v-5c1.5-1 3-3 3-6a8 8 0 0 0-8-8zM8.5 9a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM15.5 9a2 2 0 1 0 0 4a2 2 0 0 0 0-4zM11 17.5h2V21h-2z', anchor: mid },
  star: { d: 'M12 1.5L14.6 8.9 22.5 9.1 16.2 13.9 18.5 21.5 12 17 5.5 21.5 7.8 13.9 1.5 9.1 9.4 8.9z', anchor: mid },
};

/** Inks to choose from. Any colour can be stored; these are the ones the card offers by name. */
export const INK_COLOURS: { value: string; label: string }[] = [
  { value: '#2b2118', label: 'Ink' },
  { value: '#8a2a1e', label: 'Oxblood' },
  { value: '#b4551f', label: 'Rust' },
  { value: '#a37b12', label: 'Ochre' },
  { value: '#2f6b3a', label: 'Forest' },
  { value: '#1b6e78', label: 'Teal' },
  { value: '#274f8f', label: 'Blue' },
  { value: '#6a3d8a', label: 'Violet' },
];

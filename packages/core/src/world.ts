/**
 * The world file. It holds inputs only: seeds, settings and edits. Everything
 * else (heights, rivers, biomes) is recomputed from it, so the same file gives
 * the same world every time.
 */

import { cleanAnnotations, type Annotations } from './annotations';
import { SIMULATOR_VERSION, cleanSim, type SimSettings } from './simulation';

/** 0.1.0 was milestone 1a (file format 0); 0.2.0 is milestone 1b (file format 1). Kept in step with the package versions. */
export const APP_VERSION = '0.2.0';
/** Bump when the same inputs would give a different planet. */
export const GENERATOR_VERSION = 'terrain-2';
/** 0: a flat list of planets. 1: star systems, moons, planes and the sky settings. */
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = '.fantasim';
export const MAX_LAYERS = 12;
/** The sea can never fill the whole height range: the land above it is divided by what is left. */
export const MAX_SEA = 0.98;
/** The longest name of a world, system, body or layer, counted in characters and not in UTF-16 units. */
export const MAX_NAME = 200;
/** Pictures (height images and colour images together) one body's layers can use at once. */
export const MAX_IMAGES = 4;

/** The pattern a layer is made of. New ones go at the end: the position in this list is what the generator reads. */
export const NOISE_TYPES = [
  'perlin', 'fbm', 'ridged', 'billow', 'turbulence', 'cellular', 'gradient', 'solid', 'radial', 'linear', 'image',
] as const;
export type NoiseType = (typeof NOISE_TYPES)[number];
export const NOISE_LABELS: Record<NoiseType, string> = {
  perlin: 'Perlin',
  fbm: 'Fractal (FBM)',
  ridged: 'Ridged',
  billow: 'Billow',
  turbulence: 'Turbulence',
  cellular: 'Cellular',
  gradient: 'Equator to poles',
  solid: 'Flat value',
  radial: 'Round a point',
  linear: 'Across the world',
  image: 'Image (height map)',
};

export const BLEND_MODES = [
  'add', 'subtract', 'multiply', 'max', 'min', 'screen', 'overlay',
  'replace', 'difference', 'exclusion', 'hardlight', 'softlight', 'divide',
] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export const BLEND_LABELS: Record<BlendMode, string> = {
  add: 'Add',
  subtract: 'Subtract',
  multiply: 'Multiply',
  max: 'Lighten (max)',
  min: 'Darken (min)',
  screen: 'Screen',
  overlay: 'Overlay',
  replace: 'Replace (mix)',
  difference: 'Difference',
  exclusion: 'Exclusion',
  hardlight: 'Hard light',
  softlight: 'Soft light',
  divide: 'Divide',
};
/** One line on what each blend does to the land, for the layer card. */
export const BLEND_HELP: Record<BlendMode, string> = {
  add: 'Bright parts of the pattern raise the land, dark parts lower it.',
  subtract: 'The pattern only lowers the land: bright parts dig deepest.',
  multiply: 'Dark parts of the pattern pull the land down towards the sea floor.',
  max: 'Keeps whichever is higher, the land so far or the pattern.',
  min: 'Keeps whichever is lower, the land so far or the pattern.',
  screen: 'The pattern only raises the land: bright parts push it up most.',
  overlay: 'Makes high land higher and low land lower, following the pattern.',
  replace: 'Swaps the land so far for the pattern. At half strength it is the average of the two.',
  difference: 'How far apart the land so far and the pattern are. Gives sharp creases where they cross.',
  exclusion: 'A softer Difference: mid heights flatten, extremes swap over.',
  hardlight: 'Like Overlay, but the pattern decides: its bright parts raise, its dark parts lower.',
  softlight: 'A gentle Overlay, for a slight push up and down.',
  divide: 'Raises the land where the pattern is dark. Strong: use a low strength.',
};

export const MASKS = ['none', 'equator', 'poles', 'inland', 'north', 'south', 'layer'] as const;
export type Mask = (typeof MASKS)[number];
export const MASK_LABELS: Record<Mask, string> = {
  none: 'Everywhere',
  equator: 'Equator',
  poles: 'Poles',
  inland: 'Inland only',
  north: 'Northern half',
  south: 'Southern half',
  layer: 'By another layer',
};

/** What a layer does: shape the land, bend the layers after it, or colour the map. */
export const ROLES = ['height', 'distort', 'colour'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABELS: Record<Role, string> = {
  height: 'Shapes the land',
  distort: 'Bends other layers',
  colour: 'Colours the map',
};
/** Which layers a distorter bends. */
export const REACHES = ['all', 'next'] as const;
export type Reach = (typeof REACHES)[number];
export const REACH_LABELS: Record<Reach, string> = { all: 'Every layer below it', next: 'Only the next layer' };
/** How far a distorter at full strength moves a point, as a fraction of the planet's radius. */
export const DISTORT_REACH = 0.5;

/** What a colour layer takes its colour from. */
export const COLOUR_SOURCES = ['solid', 'pattern', 'height', 'latitude', 'temperature', 'moisture', 'image'] as const;
export type ColourSource = (typeof COLOUR_SOURCES)[number];
export const COLOUR_SOURCE_LABELS: Record<ColourSource, string> = {
  solid: 'One colour',
  pattern: 'Gradient along a pattern',
  height: 'Gradient by height',
  latitude: 'Gradient from equator to poles',
  temperature: 'Gradient by temperature',
  moisture: 'Gradient by rainfall',
  image: 'A picture you load',
};
export const COLOUR_BLENDS = ['normal', 'multiply', 'screen', 'overlay'] as const;
export type ColourBlend = (typeof COLOUR_BLENDS)[number];
export const COLOUR_BLEND_LABELS: Record<ColourBlend, string> = {
  normal: 'Normal (cover)',
  multiply: 'Multiply (darken)',
  screen: 'Screen (lighten)',
  overlay: 'Overlay (tint)',
};

/**
 * A picture kept inside the world file as a data URL. Both kinds are equirectangular: the whole
 * globe, 360 degrees across and 180 down, north at the top.
 * - 'height': 8-bit grey, one byte per pixel, row by row, as base64 (see `greyToUrl`). Raw bytes
 *   and not PNG, so the worker, the shader and every browser read exactly the same numbers.
 * - 'colour': an ordinary PNG or JPEG data URL. Only the map's colours use it.
 */
export interface LayerImage {
  kind: 'height' | 'colour';
  w: number;
  h: number;
  url: string;
}
/** Pictures are scaled down to these sizes when they are loaded, to keep the world file a sensible size. */
export const IMAGE_LIMITS = { height: { w: 1024, h: 512 }, colour: { w: 2048, h: 1024 } } as const;
const GREY_PREFIX = 'data:application/octet-stream;base64,';
const COLOUR_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
/** Longest colour data URL kept: a full-size PNG of a busy picture can come near this. */
const COLOUR_URL_MAX = 12_000_000;

/** Pack grey pixels (one byte each) into the data URL a height image is stored as. */
export function greyToUrl(data: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return GREY_PREFIX + btoa(bin);
}
/** The grey pixels of a height image, or null when the data does not fit its stated size. */
export function greyFromUrl(image: LayerImage): Uint8Array | null {
  if (image.kind !== 'height' || !image.url.startsWith(GREY_PREFIX)) return null;
  let bin: string;
  try {
    bin = atob(image.url.slice(GREY_PREFIX.length));
  } catch {
    return null;
  }
  if (bin.length !== image.w * image.h) return null;
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The kind of picture a layer uses, if any. */
export function imageKindFor(l: Pick<Layer, 'type' | 'role' | 'colourBy'>): LayerImage['kind'] | null {
  if (l.role === 'colour' && l.colourBy === 'image') return 'colour';
  if (l.role === 'colour' && l.colourBy !== 'pattern') return null;
  return l.type === 'image' ? 'height' : null;
}

export interface Layer {
  name: string;
  type: NoiseType;
  blend: BlendMode;
  /** Opacity, 0 to 1. */
  op: number;
  /** Feature size: higher means smaller features. */
  scale: number;
  oct: number;
  gain: number;
  lac: number;
  /** Domain warp strength. */
  warp: number;
  seed: number;
  mask: Mask;
  contrast: number;
  offset: number;
  mute: boolean;
  solo: boolean;
  /** What the layer does. Files from before roles have none, which reads as 'height'. */
  role: Role;
  /** For a distorter: which layers it bends. */
  reach: Reach;
  /** For the mask 'layer': the position in the stack of the layer whose pattern is the mask. -1 when unused. */
  maskLayer: number;
  /** Turn the mask round: the layer acts where the mask would have kept it out. */
  maskInv: boolean;
  /** For the gradients 'radial' and 'linear': the point they are centred on or rise towards, in degrees. */
  gLon: number;
  gLat: number;
  /** For 'radial': how far from the centre the gradient reaches, in degrees of arc (180 is the far side). */
  gRadius: number;
  /** For a colour layer: where the colour comes from, how it is laid over the map, and the colours (#rrggbb). */
  colourBy: ColourSource;
  colourBlend: ColourBlend;
  /** Low end of a gradient, or the one colour of a solid layer. */
  c1: string;
  /** Middle of a gradient, used when `mid` is on. */
  c2: string;
  /** High end of a gradient. */
  c3: string;
  mid: boolean;
  /** Keep the hill shading on top of the colour. */
  shade: boolean;
  image: LayerImage | null;
}

export const CELL_COUNTS = [10000, 20000, 40000, 80000] as const;

export const BODY_KINDS = ['planet', 'moon', 'plane'] as const;
export type BodyKind = (typeof BODY_KINDS)[number];
export const KIND_LABELS: Record<BodyKind, string> = { planet: 'Planet', moon: 'Moon', plane: 'Plane' };

/** What the sky and the calendar are worked out from. */
export interface Sky {
  /** Length of a day, in hours. */
  dayHours: number;
  /** Length of a year, in this body's own days. A moon shares its planet's year. */
  yearDays: number;
  /** Axial tilt, in degrees. It sets `Body.tilt`, which the generator reads. */
  tiltDeg: number;
  /** Sunlight reaching the body: 1 is Earth-like, 2 is twice as much. A moon shares its planet's. */
  sun: number;
}

export const SKY_DEFAULTS: Sky = { dayHours: 24, yearDays: 365, tiltDeg: 24, sun: 1 };
export const SKY_LIMITS = {
  dayHours: [1, 10000],
  yearDays: [1, 100000],
  tiltDeg: [0, 90],
  sun: [0.1, 8],
  orbitDays: [0.5, 10000],
} as const;
/** Tilt in degrees at which the generator's tilt input reaches 1. */
const TILT_FULL = 60;

/** The generator's tilt input (0 to 1) for an axial tilt in degrees. */
export function tiltFromDegrees(deg: number): number {
  return Math.min(1, Math.max(0, deg / TILT_FULL));
}
/** The axial tilt in degrees that gives a generator tilt input (0 to 1). */
export function degreesFromTilt(tilt: number): number {
  return Math.min(1, Math.max(0, tilt)) * TILT_FULL;
}
/**
 * How much the sunlight warms or cools the whole body, on the generator's
 * temperature scale. Earth-like sunlight (1) gives exactly 0; each doubling adds 0.25.
 */
export function sunWarmth(sun: number): number {
  if (!(sun > 0)) return -1;
  return Math.min(1, Math.max(-1, 0.25 * Math.log2(sun)));
}
/**
 * The two climate numbers the generator reads, worked out from the sky settings
 * and the body's own temperature offset. `packStack` uses this, so the terrain
 * worker and the shader follow the sky without knowing about it.
 */
export function climateInputs(body: Pick<Body, 'temp' | 'tilt' | 'sky'>): { tilt: number; temp: number } {
  return { tilt: body.tilt, temp: Math.min(1, Math.max(-1, body.temp + sunWarmth(body.sky.sun))) };
}

export interface Body {
  id: string;
  name: string;
  /** A planet circles a star, a moon circles a planet, a plane is a mythic realm outside any system. */
  kind: BodyKind;
  seed: number;
  /** Cells in the spherical mesh. */
  cells: number;
  /** Sea level, 0 to 1 of the raw height. */
  sea: number;
  /** Relief curve: above 1 keeps lowlands flat and peaks sharp. */
  curve: number;
  /** Climate offsets. */
  temp: number;
  wet: number;
  /** Generator input, 0 to 1. Always `tiltFromDegrees(sky.tiltDeg)`; change it with `withSky`. */
  tilt: number;
  preset: string;
  stack: Layer[];
  sky: Sky;
  /** For a moon: days (of its planet) to circle the planet once. Not used by planets and planes. */
  orbitDays: number;
  /** Free text. Planes use it to say what kind of realm they are. */
  note: string;
  /** A planet's moons, in order; the first is the main moon the months follow. Empty for moons and planes. */
  moons: Body[];
  /** Your own markers, zones, paths and labels on this body's map. Left out means none; read it with `annotationsOf`. */
  annotations?: Annotations;
  /** The history simulator's inputs for this body. Left out means the defaults; read it with `simOf`. */
  sim?: SimSettings;
}

export const STAR_KINDS = ['yellow', 'orange', 'red', 'white', 'blue'] as const;
export type StarKind = (typeof STAR_KINDS)[number];
export const STAR_LABELS: Record<StarKind, string> = {
  yellow: 'Yellow', orange: 'Orange', red: 'Red', white: 'White', blue: 'Blue',
};

export interface Star {
  name: string;
  /** The colour of its light. It shows in the sky description; it does not change the climate. */
  kind: StarKind;
}

export interface StarSystem {
  id: string;
  name: string;
  star: Star;
  /** Planets, in order. Each planet holds its own moons. */
  bodies: Body[];
}

/** A named path or portal from a plane to another body. Data only for now. */
export interface Portal {
  id: string;
  name: string;
  /** Id of the plane it belongs to. */
  plane: string;
  /** Id of the body it leads to. */
  to: string;
}

export const LIMITS = { systems: 64, planets: 64, moons: 16, planes: 32, portals: 128 } as const;

export interface WorldFile {
  format: 'fantasim';
  formatVersion: number;
  /** App version that last saved the file. */
  app: string;
  /** Generator version the world was last built with. */
  generator: string;
  /** History simulator version the world was last saved with. Files from before the simulator have none. */
  simulator?: string;
  name: string;
  created: string;
  modified: string;
  /** Id of the body whose map is open. */
  current: string;
  systems: StarSystem[];
  /** Mythic planes. They sit at world level, outside any star system. */
  planes: Body[];
  portals: Portal[];
}

export const LAYER_DEFAULTS: Layer = {
  name: 'Layer',
  type: 'fbm',
  blend: 'add',
  op: 0.3,
  scale: 3,
  oct: 5,
  gain: 0.5,
  lac: 2,
  warp: 0,
  seed: 1,
  mask: 'none',
  contrast: 1,
  offset: 0,
  mute: false,
  solo: false,
  role: 'height',
  reach: 'all',
  maskLayer: -1,
  maskInv: false,
  gLon: 0,
  gLat: 0,
  gRadius: 60,
  colourBy: 'height',
  colourBlend: 'normal',
  c1: '#2c5a86',
  c2: '#d8c98c',
  c3: '#ffffff',
  mid: true,
  shade: true,
  image: null,
};

export function makeLayer(over: Partial<Layer> = {}): Layer {
  return { ...LAYER_DEFAULTS, ...over };
}

export class WorldFileError extends Error {}

const num = (v: unknown, def: number, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return n < lo ? lo : n > hi ? hi : n;
};
const str = (v: unknown, def: string): string => (typeof v === 'string' && v.length ? v.slice(0, 200) : def);

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
/**
 * The first `max` characters of a text, counted in code points. The cut never falls inside a surrogate pair,
 * and never between a letter and the marks or joiners that belong to it.
 */
export function clipText(text: string, max: number): string {
  let count = 0;
  let end = 0;
  const pieces = segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
  for (const piece of pieces) {
    const n = Array.from(piece).length;
    if (count + n > max) break;
    count += n;
    end += piece.length;
  }
  return text.slice(0, end);
}
/** A name while it is being typed: cut to the limit and otherwise left alone, so a space can be typed. */
export const clipName = (name: string): string => clipText(name, MAX_NAME);
/** A name to keep: trimmed and cut to the limit, or `def` when nothing is left. Blank and empty are the same. */
export function cleanName(v: unknown, def: string): string {
  if (typeof v !== 'string') return def;
  return clipName(v.trim()).trim() || def;
}

/** What `readWorld` found wrong with a file that could still be opened. */
interface Found {
  /** Bodies that had more layers than a body can hold, with how many each had. */
  cut: { name: string; layers: number }[];
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** An entry of a list in the file. Anything but an object means the file is damaged: it is not turned into a default. */
function entry(raw: unknown, what: string): Record<string, unknown> {
  if (isRecord(raw)) return raw;
  const holds = raw === null || raw === undefined ? 'nothing' : Array.isArray(raw) ? 'a list' : typeof raw === 'string' ? 'a piece of text' : `a ${typeof raw}`;
  throw new WorldFileError(`This world file is damaged: ${what} holds ${holds} where its settings should be.`);
}
const pick = <T extends string>(v: unknown, all: readonly T[], def: T): T =>
  typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : def;

const hex = (v: unknown, def: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : def);

/** A picture from a file, or null when it is missing, too big or not what it says it is. */
function cleanImage(raw: unknown): LayerImage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind === 'height' || r.kind === 'colour' ? r.kind : null;
  if (!kind || typeof r.url !== 'string') return null;
  const lim = IMAGE_LIMITS[kind];
  const w = r.w, h = r.h;
  if (typeof w !== 'number' || typeof h !== 'number' || !Number.isInteger(w) || !Number.isInteger(h)) return null;
  if (w < 1 || h < 1 || w > lim.w || h > lim.h) return null;
  if (kind === 'height') {
    // Exactly one byte per pixel, or the worker and the shader would read different pictures.
    if (!r.url.startsWith(GREY_PREFIX) || r.url.length !== GREY_PREFIX.length + 4 * Math.ceil((w * h) / 3)) return null;
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(r.url.slice(GREY_PREFIX.length))) return null;
  } else if (r.url.length > COLOUR_URL_MAX || !COLOUR_URL.test(r.url)) return null;
  return { kind, w, h, url: r.url };
}

function cleanLayer(raw: unknown, i = 0): Layer {
  const r = entry(raw, `layer ${i + 1}`);
  const d = LAYER_DEFAULTS;
  const role = pick(r.role, ROLES, d.role);
  const type = pick(r.type, NOISE_TYPES, d.type);
  const colourBy = pick(r.colourBy, COLOUR_SOURCES, d.colourBy);
  const image = cleanImage(r.image);
  return {
    role,
    reach: pick(r.reach, REACHES, d.reach),
    maskLayer: Math.round(num(r.maskLayer, -1, -1, MAX_LAYERS - 1)),
    maskInv: r.maskInv === true,
    gLon: num(r.gLon, d.gLon, -180, 180),
    gLat: num(r.gLat, d.gLat, -90, 90),
    gRadius: num(r.gRadius, d.gRadius, 1, 180),
    colourBy,
    colourBlend: pick(r.colourBlend, COLOUR_BLENDS, d.colourBlend),
    c1: hex(r.c1, d.c1),
    c2: hex(r.c2, d.c2),
    c3: hex(r.c3, d.c3),
    mid: r.mid === undefined ? d.mid : r.mid === true,
    shade: r.shade === undefined ? d.shade : r.shade === true,
    // A picture of the wrong kind for what the layer does is dropped.
    image: image && image.kind === imageKindFor({ role, type, colourBy }) ? image : null,
    name: cleanName(r.name, d.name),
    type,
    blend: pick(r.blend, BLEND_MODES, d.blend),
    op: num(r.op, d.op, 0, 1),
    scale: num(r.scale, d.scale, 0.1, 64),
    oct: Math.round(num(r.oct, d.oct, 1, 10)),
    gain: num(r.gain, d.gain, 0.1, 0.9),
    lac: num(r.lac, d.lac, 1.2, 4),
    warp: num(r.warp, d.warp, 0, 3),
    seed: Math.round(num(r.seed, d.seed, 0, 99999)),
    mask: pick(r.mask, MASKS, d.mask),
    contrast: num(r.contrast, d.contrast, 0.1, 4),
    offset: num(r.offset, d.offset, -1, 1),
    mute: r.mute === true,
    // Solo is for looking at one shaping layer on its own; a colour layer has no solo.
    solo: r.solo === true && role !== 'colour',
  };
}

/** Rules that span the stack: a layer mask must point at another layer that is there. */
function cleanStack(raw: unknown[]): Layer[] {
  const stack = raw.slice(0, MAX_LAYERS).map((l, i) => cleanLayer(l, i));
  stack.forEach((l, i) => {
    if (l.mask !== 'layer') l.maskLayer = -1;
    else if (l.maskLayer < 0 || l.maskLayer >= stack.length || l.maskLayer === i) {
      l.mask = 'none';
      l.maskLayer = -1;
    }
  });
  return stack;
}

function cleanSky(raw: unknown, tilt: unknown): Sky {
  const r = (raw ?? {}) as Record<string, unknown>;
  const d = SKY_DEFAULTS;
  const L = SKY_LIMITS;
  // A version 0 body has no sky, only the generator's tilt: keep the planet it had.
  const tiltDef = typeof tilt === 'number' && Number.isFinite(tilt) ? degreesFromTilt(tilt) : d.tiltDeg;
  return {
    dayHours: num(r.dayHours, d.dayHours, L.dayHours[0], L.dayHours[1]),
    yearDays: num(r.yearDays, d.yearDays, L.yearDays[0], L.yearDays[1]),
    tiltDeg: num(r.tiltDeg, tiltDef, L.tiltDeg[0], L.tiltDeg[1]),
    sun: num(r.sun, d.sun, L.sun[0], L.sun[1]),
  };
}

/** Hands out ids that are unique in one file, repairing missing and repeated ones. */
class Ids {
  private seen = new Set<string>();
  take(raw: unknown, prefix: string): string {
    let id = typeof raw === 'string' && raw.length ? raw.slice(0, 80) : '';
    for (let n = this.seen.size + 1; !id || this.seen.has(id); n++) id = `${prefix}-${n}`;
    this.seen.add(id);
    return id;
  }
}

function cleanBody(raw: unknown, i: number, kind: BodyKind, ids: Ids, found: Found, parent?: Body): Body {
  const r = entry(raw, `${kind} ${i + 1}`);
  const name = cleanName(r.name, `${KIND_LABELS[kind]} ${i + 1}`);
  const stack = Array.isArray(r.stack) ? cleanStack(r.stack) : [];
  if (Array.isArray(r.stack) && r.stack.length > MAX_LAYERS) found.cut.push({ name, layers: r.stack.length });
  const sky = cleanSky(r.sky, r.tilt);
  if (parent) {
    sky.yearDays = parent.sky.yearDays;
    sky.sun = parent.sky.sun;
  }
  // The stored tilt is kept when it agrees with the sky, so a migrated file gives the very same planet.
  const derived = tiltFromDegrees(sky.tiltDeg);
  const stored = num(r.tilt, derived, 0, 1);
  const body: Body = {
    id: ids.take(r.id, 'body'),
    name,
    kind,
    seed: Math.round(num(r.seed, 1, 0, 99999)),
    cells: Math.round(num(r.cells, 40000, 2000, 100000)),
    sea: num(r.sea, 0.5, 0, MAX_SEA),
    curve: num(r.curve, 1.3, 0.3, 4),
    temp: num(r.temp, 0, -1, 1),
    wet: num(r.wet, 0, -1, 1),
    tilt: Math.abs(stored - derived) < 1e-6 ? stored : derived,
    preset: str(r.preset, 'Custom'),
    stack,
    sky,
    orbitDays: num(r.orbitDays, 28, SKY_LIMITS.orbitDays[0], SKY_LIMITS.orbitDays[1]),
    note: typeof r.note === 'string' ? r.note.slice(0, 2000) : '',
    moons: [],
    annotations: cleanAnnotations(r.annotations),
  };
  if (r.sim !== undefined) body.sim = cleanSim(r.sim, body.seed);
  if (kind === 'planet' && Array.isArray(r.moons)) {
    body.moons = r.moons.slice(0, LIMITS.moons).map((m, k) => cleanBody(m, k, 'moon', ids, found, body));
  }
  return body;
}

function cleanSystem(raw: unknown, i: number, ids: Ids, found: Found): StarSystem {
  const r = entry(raw, `system ${i + 1}`);
  const star = (isRecord(r.star) ? r.star : {}) as Record<string, unknown>;
  return {
    id: ids.take(r.id, 'system'),
    name: cleanName(r.name, `System ${i + 1}`),
    star: { name: cleanName(star.name, 'Sun'), kind: pick(star.kind, STAR_KINDS, 'yellow') },
    bodies: Array.isArray(r.bodies) ? r.bodies.slice(0, LIMITS.planets).map((b, k) => cleanBody(b, k, 'planet', ids, found)) : [],
  };
}

/** Turn a world into the text of a .fantasim file, stamped with this app's versions. */
export function serializeWorld(world: WorldFile, now: Date = new Date()): string {
  const out: WorldFile = {
    ...world,
    format: 'fantasim',
    formatVersion: FORMAT_VERSION,
    app: APP_VERSION,
    generator: GENERATOR_VERSION,
    simulator: SIMULATOR_VERSION,
    modified: now.toISOString(),
  };
  return JSON.stringify(out, null, 2);
}

/** A world read from a file, with what the person should be told about it. */
export interface ReadWorld {
  world: WorldFile;
  /** Whole sentences on what was changed while reading, such as layers past the limit that were left out. */
  warnings: string[];
}

/**
 * Read a .fantasim file. Unknown fields are dropped and out-of-range numbers
 * are clamped, so a hand-edited file cannot put the app in a broken state.
 */
export function parseWorld(text: string): WorldFile {
  return readWorld(text).world;
}

/** `parseWorld`, and what it had to change to open the file. */
export function readWorld(text: string): ReadWorld {
  let raw: unknown;
  try {
    // A byte order mark at the start is legal in a UTF-8 file but not in JSON.
    raw = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    throw new WorldFileError('This file is not a Fantasim world: it is not valid JSON.');
  }
  const r = raw as Record<string, unknown> | null;
  if (!isRecord(r) || r.format !== 'fantasim') {
    throw new WorldFileError('This file is not a Fantasim world.');
  }
  const version = r.formatVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new WorldFileError('This is not a Fantasim world file: it has no valid format version.');
  }
  if (version > FORMAT_VERSION) {
    throw new WorldFileError(`This world was saved by a newer Fantasim (file format ${version}). Update the app to open it.`);
  }
  const found: Found = { cut: [] };
  const ids = new Ids();
  let systems: StarSystem[];
  let planes: Body[] = [];
  let currentRaw: unknown = r.current;
  if (version < 1) {
    // Version 0 was a flat list of planets: they become the planets of one star system.
    const bodies = Array.isArray(r.bodies) ? r.bodies.slice(0, LIMITS.planets).map((b, i) => cleanBody(b, i, 'planet', ids, found)) : [];
    systems = bodies.length
      ? [{ id: ids.take('system-1', 'system'), name: `${bodies[0].name} system`, star: { name: 'Sun', kind: 'yellow' }, bodies }]
      : [];
    currentRaw = bodies[Math.round(num(r.current, 0, 0, Math.max(0, bodies.length - 1)))]?.id;
  } else {
    systems = Array.isArray(r.systems) ? r.systems.slice(0, LIMITS.systems).map((s, i) => cleanSystem(s, i, ids, found)) : [];
    planes = Array.isArray(r.planes) ? r.planes.slice(0, LIMITS.planes).map((b, i) => cleanBody(b, i, 'plane', ids, found)) : [];
  }
  const all = [...systems.flatMap((s) => s.bodies.flatMap((p) => [p, ...p.moons])), ...planes];
  if (!all.length) throw new WorldFileError('This world file has no planets in it.');
  const known = new Set(all.map((b) => b.id));
  const isPlane = new Set(planes.map((b) => b.id));
  const portals: Portal[] = [];
  for (const raw of Array.isArray(r.portals) ? r.portals.slice(0, LIMITS.portals) : []) {
    if (!isRecord(raw)) continue;
    const p = raw;
    // A portal whose ends are gone is dropped rather than left pointing at nothing.
    if (typeof p.plane !== 'string' || typeof p.to !== 'string') continue;
    if (!isPlane.has(p.plane) || !known.has(p.to) || p.plane === p.to) continue;
    portals.push({ id: ids.take(p.id, 'portal'), name: cleanName(p.name, 'Portal'), plane: p.plane, to: p.to });
  }
  const nowIso = new Date().toISOString();
  const warnings = found.cut.map(
    (c) => `${all.length === 1 ? 'It' : `“${c.name}”`} had ${c.layers} layers; Fantasim keeps the first ${MAX_LAYERS}.`,
  );
  const world: WorldFile = {
    format: 'fantasim',
    formatVersion: FORMAT_VERSION,
    app: str(r.app, 'unknown'),
    generator: str(r.generator, 'unknown'),
    simulator: str(r.simulator, 'unknown'),
    name: cleanName(r.name, 'Untitled world'),
    created: str(r.created, nowIso),
    modified: str(r.modified, nowIso),
    current: typeof currentRaw === 'string' && known.has(currentRaw) ? currentRaw : all[0].id,
    systems,
    planes,
    portals,
  };
  return { world, warnings };
}

/** True when the file was built by a different generator, so the planet may look different now. */
export function generatorChanged(world: WorldFile): boolean {
  return world.generator !== GENERATOR_VERSION;
}

/** True when the file's history was made by a different simulator, so the same inputs may give another history now. */
export function simulatorChanged(world: WorldFile): boolean {
  return world.simulator !== undefined && world.simulator !== 'unknown' && world.simulator !== SIMULATOR_VERSION;
}

/** The longest file name offered, before the extension. Well inside what any file system takes, even at four bytes a character. */
const MAX_FILE_NAME = 80;
/**
 * The name a world is saved under. Letters and digits of any script are kept; a run of anything else
 * becomes one dash. A world with no letters or digits in its name is saved as "world".
 */
export function fileNameFor(world: WorldFile): string {
  // Marks stay with the letter they belong to, so pointed Hebrew and Indic vowel signs survive.
  const slug = world.name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/(^|-)\p{M}+/gu, '$1')
    .replace(/^-+|-+$/g, '');
  return (clipText(slug, MAX_FILE_NAME).replace(/-+$/, '') || 'world') + FILE_EXTENSION;
}

/**
 * Reordering, removing and copying layers. A layer mask points at another layer by its position,
 * so these keep every mask pointing at the same layer it did before, and clear a mask whose layer is gone.
 */
function remapMasks(stack: Layer[], to: (old: number) => number): Layer[] {
  return stack.map((l) => {
    if (l.mask !== 'layer') return l;
    const j = to(l.maskLayer);
    return j < 0 ? { ...l, mask: 'none' as const, maskLayer: -1 } : j === l.maskLayer ? l : { ...l, maskLayer: j };
  });
}
/** Swap layer `i` with its neighbour above (-1) or below (1). */
export function moveLayer(stack: Layer[], i: number, dir: -1 | 1): Layer[] {
  const j = i + dir;
  if (i < 0 || j < 0 || i >= stack.length || j >= stack.length) return stack;
  const out = remapMasks(stack, (k) => (k === i ? j : k === j ? i : k));
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}
export function removeLayer(stack: Layer[], i: number): Layer[] {
  return remapMasks(stack, (k) => (k === i ? -1 : k > i ? k - 1 : k)).filter((_, k) => k !== i);
}
/** Put `layer` in at position `at`, moving the layers from there on down by one. */
export function insertLayer(stack: Layer[], at: number, layer: Layer): Layer[] {
  if (stack.length >= MAX_LAYERS) return stack;
  const out = remapMasks(stack, (k) => (k >= at ? k + 1 : k));
  out.splice(at, 0, layer);
  return out;
}

const FNV = (h: number, c: number) => Math.imul(h ^ c, 16777619) >>> 0;

/** A height image ready for the generator: its grey pixels and a short key that stands for them. */
export class PackedImage {
  constructor(readonly w: number, readonly h: number, readonly data: Uint8Array, readonly key: string) {}
  /** Only the key is written when a packed stack is turned into text to see whether it changed. */
  toJSON(): string {
    return this.key;
  }
}
/** A colour picture for the map: the shader loads it from its data URL. The generator never reads it. */
export class PackedPicture {
  constructor(readonly w: number, readonly h: number, readonly url: string, readonly key: string) {}
  toJSON(): string {
    return this.key;
  }
}
// Decoding a picture takes a moment, so it is done once for each picture object.
const packedImages = new WeakMap<LayerImage, PackedImage | PackedPicture | null>();
function packImage(image: LayerImage): PackedImage | PackedPicture | null {
  let out = packedImages.get(image);
  if (out !== undefined) return out;
  let h = 2166136261;
  if (image.kind === 'height') {
    const data = greyFromUrl(image);
    if (data) {
      for (let i = 0; i < data.length; i++) h = FNV(h, data[i]);
      out = new PackedImage(image.w, image.h, data, `grey-${image.w}x${image.h}-${h.toString(36)}`);
    } else out = null;
  } else {
    for (let i = 0; i < image.url.length; i++) h = FNV(h, image.url.charCodeAt(i));
    out = new PackedPicture(image.w, image.h, image.url, `pic-${image.w}x${image.h}-${image.url.length}-${h.toString(36)}`);
  }
  packedImages.set(image, out);
  return out;
}

const rgb = (hexColour: string): [number, number, number] => {
  const n = parseInt(hexColour.slice(1), 16) || 0;
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
};

/** The stack as flat numbers, in the layout both the worker and the shader read. */
export interface PackedStack {
  n: number;
  /** Per layer: type, blend, opacity (0 when muted or not soloed), scale. */
  a: Float32Array;
  /** Per layer: octaves, gain, lacunarity, warp. */
  b: Float32Array;
  /** Per layer: seed, mask, contrast, offset. */
  c: Float32Array;
  /**
   * Per layer: role (0 height, 1 distorter, 2 colour), the layer its mask reads, flags
   * (1 mask turned round, 2 a distorter that bends only the next layer, 4 keep hill shading),
   * and its picture's place in `images` plus one (0 for none).
   */
  d: Float32Array;
  /** Per layer: the gradient's point as a unit vector (x, y, z) and its reach in radians. */
  e: Float32Array;
  /** Per colour layer: the three colours as r, g, b; the fourth numbers are the colour source, the blend and whether the middle colour is used. */
  k1: Float32Array;
  k2: Float32Array;
  k3: Float32Array;
  /** How many colour layers are switched on. The shader skips its colour pass when there are none. */
  colours: number;
  /** The pictures the layers use, by place. Height images carry their pixels; colour pictures their data URL. */
  images: (PackedImage | PackedPicture | null)[];
  seed: number;
  sea: number;
  curve: number;
  temp: number;
  wet: number;
  tilt: number;
}

export function packStack(body: Body): PackedStack {
  const st = body.stack.slice(0, MAX_LAYERS);
  const anySolo = st.some((l) => l.solo);
  const a = new Float32Array(MAX_LAYERS * 4);
  const b = new Float32Array(MAX_LAYERS * 4);
  const c = new Float32Array(MAX_LAYERS * 4);
  const d = new Float32Array(MAX_LAYERS * 4);
  const e = new Float32Array(MAX_LAYERS * 4);
  const k1 = new Float32Array(MAX_LAYERS * 4);
  const k2 = new Float32Array(MAX_LAYERS * 4);
  const k3 = new Float32Array(MAX_LAYERS * 4);
  const images: (PackedImage | PackedPicture | null)[] = [];
  let colours = 0;
  st.forEach((l, i) => {
    const on = !l.mute && (!anySolo || l.solo);
    const role = Math.max(0, ROLES.indexOf(l.role ?? 'height'));
    // A layer mask whose layer is missing acts as no mask.
    const masked = l.mask === 'layer' && l.maskLayer >= 0 && l.maskLayer < st.length && l.maskLayer !== i;
    // A soloed layer is shown on its own, so a mask that reads the height so far (inland only) has nothing to
    // read: the layers under it are switched off. It lets the layer through everywhere while it is soloed.
    const blind = anySolo && l.solo && l.mask === 'inland';
    const mask = blind || (l.mask === 'layer' && !masked) ? 0 : MASKS.indexOf(l.mask);
    a.set([NOISE_TYPES.indexOf(l.type), BLEND_MODES.indexOf(l.blend), on ? l.op : 0, l.scale], i * 4);
    b.set([l.oct, l.gain, l.lac, l.warp], i * 4);
    c.set([l.seed, mask, l.contrast, l.offset], i * 4);
    // Pictures share a few places; two layers with the same picture share one.
    let slot = 0;
    const want = l.image ? imageKindFor(l) : null;
    if (l.image && want === l.image.kind) {
      const packed = packImage(l.image);
      if (packed) {
        let at = images.findIndex((x) => x !== null && x.key === packed.key);
        if (at < 0 && images.length < MAX_IMAGES) at = images.push(packed) - 1;
        slot = at + 1;
      }
    }
    const flags = (l.maskInv && mask !== 0 ? 1 : 0) + (l.reach === 'next' ? 2 : 0) + (l.shade !== false ? 4 : 0);
    d.set([role, masked ? l.maskLayer : 0, flags, slot], i * 4);
    const lon = ((l.gLon ?? 0) * Math.PI) / 180, lat = ((l.gLat ?? 0) * Math.PI) / 180;
    e.set([Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat), ((l.gRadius ?? 60) * Math.PI) / 180], i * 4);
    if (role === 2) {
      if (on && l.op > 0) colours++;
      k1.set([...rgb(l.c1), COLOUR_SOURCES.indexOf(l.colourBy)], i * 4);
      k2.set([...rgb(l.c2), COLOUR_BLENDS.indexOf(l.colourBlend)], i * 4);
      k3.set([...rgb(l.c3), l.mid ? 1 : 0], i * 4);
    }
  });
  const climate = climateInputs(body);
  return {
    n: st.length,
    a,
    b,
    c,
    d,
    e,
    k1,
    k2,
    k3,
    colours,
    images,
    seed: body.seed % 100000,
    sea: body.sea,
    curve: body.curve,
    temp: climate.temp,
    wet: body.wet,
    tilt: climate.tilt,
  };
}

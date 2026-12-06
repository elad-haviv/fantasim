/**
 * The world file. It holds inputs only: seeds, settings and edits. Everything
 * else (heights, rivers, biomes) is recomputed from it, so the same file gives
 * the same world every time.
 */

export const APP_VERSION = '0.1.0';
/** Bump when the same inputs would give a different planet. */
export const GENERATOR_VERSION = 'terrain-1';
export const FORMAT_VERSION = 0;
export const FILE_EXTENSION = '.fantasim';
export const MAX_LAYERS = 8;

export const NOISE_TYPES = ['perlin', 'fbm', 'ridged', 'billow', 'turbulence', 'cellular', 'gradient', 'solid'] as const;
export type NoiseType = (typeof NOISE_TYPES)[number];
export const NOISE_LABELS: Record<NoiseType, string> = {
  perlin: 'Perlin',
  fbm: 'Fractal (FBM)',
  ridged: 'Ridged',
  billow: 'Billow',
  turbulence: 'Turbulence',
  cellular: 'Cellular',
  gradient: 'Gradient (latitude)',
  solid: 'Solid value',
};

export const BLEND_MODES = ['add', 'subtract', 'multiply', 'max', 'min', 'screen', 'overlay'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export const BLEND_LABELS: Record<BlendMode, string> = {
  add: 'Add',
  subtract: 'Subtract',
  multiply: 'Multiply',
  max: 'Lighten (max)',
  min: 'Darken (min)',
  screen: 'Screen',
  overlay: 'Overlay',
};

export const MASKS = ['none', 'equator', 'poles', 'inland', 'north', 'south'] as const;
export type Mask = (typeof MASKS)[number];
export const MASK_LABELS: Record<Mask, string> = {
  none: 'Everywhere',
  equator: 'Equator',
  poles: 'Poles',
  inland: 'Inland only',
  north: 'Northern half',
  south: 'Southern half',
};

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
}

export const CELL_COUNTS = [10000, 20000, 40000, 80000] as const;

export interface Body {
  id: string;
  name: string;
  kind: 'planet';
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
  tilt: number;
  preset: string;
  stack: Layer[];
}

export interface WorldFile {
  format: 'fantasim';
  formatVersion: number;
  /** App version that last saved the file. */
  app: string;
  /** Generator version the world was last built with. */
  generator: string;
  name: string;
  created: string;
  modified: string;
  current: number;
  bodies: Body[];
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
const pick = <T extends string>(v: unknown, all: readonly T[], def: T): T =>
  typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : def;

function cleanLayer(raw: unknown): Layer {
  const r = (raw ?? {}) as Record<string, unknown>;
  const d = LAYER_DEFAULTS;
  return {
    name: str(r.name, d.name),
    type: pick(r.type, NOISE_TYPES, d.type),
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
    solo: r.solo === true,
  };
}

function cleanBody(raw: unknown, i: number): Body {
  const r = (raw ?? {}) as Record<string, unknown>;
  const stack = Array.isArray(r.stack) ? r.stack.slice(0, MAX_LAYERS).map(cleanLayer) : [];
  return {
    id: str(r.id, `body-${i + 1}`),
    name: str(r.name, `Planet ${i + 1}`),
    kind: 'planet',
    seed: Math.round(num(r.seed, 1, 0, 99999)),
    cells: Math.round(num(r.cells, 40000, 2000, 100000)),
    sea: num(r.sea, 0.5, 0, 1),
    curve: num(r.curve, 1.3, 0.3, 4),
    temp: num(r.temp, 0, -1, 1),
    wet: num(r.wet, 0, -1, 1),
    tilt: num(r.tilt, 0.4, 0, 1),
    preset: str(r.preset, 'Custom'),
    stack,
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
    modified: now.toISOString(),
  };
  return JSON.stringify(out, null, 2);
}

/**
 * Read a .fantasim file. Unknown fields are dropped and out-of-range numbers
 * are clamped, so a hand-edited file cannot put the app in a broken state.
 */
export function parseWorld(text: string): WorldFile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new WorldFileError('This file is not a Fantasim world: it is not valid JSON.');
  }
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || r.format !== 'fantasim') {
    throw new WorldFileError('This file is not a Fantasim world.');
  }
  if (typeof r.formatVersion !== 'number' || r.formatVersion > FORMAT_VERSION) {
    throw new WorldFileError(
      `This world was saved by a newer Fantasim (file format ${String(r.formatVersion)}). Update the app to open it.`,
    );
  }
  const bodies = Array.isArray(r.bodies) ? r.bodies.map(cleanBody) : [];
  if (!bodies.length) throw new WorldFileError('This world file has no planets in it.');
  const nowIso = new Date().toISOString();
  return {
    format: 'fantasim',
    formatVersion: FORMAT_VERSION,
    app: str(r.app, 'unknown'),
    generator: str(r.generator, 'unknown'),
    name: str(r.name, 'Untitled world'),
    created: str(r.created, nowIso),
    modified: str(r.modified, nowIso),
    current: Math.round(num(r.current, 0, 0, bodies.length - 1)),
    bodies,
  };
}

/** True when the file was built by a different generator, so the planet may look different now. */
export function generatorChanged(world: WorldFile): boolean {
  return world.generator !== GENERATOR_VERSION;
}

export function fileNameFor(world: WorldFile): string {
  const slug = world.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (slug || 'world') + FILE_EXTENSION;
}

/** The stack as flat numbers, in the layout both the worker and the shader read. */
export interface PackedStack {
  n: number;
  /** Per layer: type, blend, opacity (0 when muted or not soloed), scale. */
  a: Float32Array;
  /** Per layer: octaves, gain, lacunarity, warp. */
  b: Float32Array;
  /** Per layer: seed, mask, contrast, offset. */
  c: Float32Array;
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
  st.forEach((l, i) => {
    const on = !l.mute && (!anySolo || l.solo);
    a.set([NOISE_TYPES.indexOf(l.type), BLEND_MODES.indexOf(l.blend), on ? l.op : 0, l.scale], i * 4);
    b.set([l.oct, l.gain, l.lac, l.warp], i * 4);
    c.set([l.seed, MASKS.indexOf(l.mask), l.contrast, l.offset], i * 4);
  });
  return {
    n: st.length,
    a,
    b,
    c,
    seed: body.seed % 100000,
    sea: body.sea,
    curve: body.curve,
    temp: body.temp,
    wet: body.wet,
    tilt: body.tilt,
  };
}

/**
 * The world file. It holds inputs only: seeds, settings and edits. Everything
 * else (heights, rivers, biomes) is recomputed from it, so the same file gives
 * the same world every time.
 */

import { cleanAnnotations, type Annotations } from './annotations';

export const APP_VERSION = '0.1.0';
/** Bump when the same inputs would give a different planet. */
export const GENERATOR_VERSION = 'terrain-1';
/** 0: a flat list of planets. 1: star systems, moons, planes and the sky settings. */
export const FORMAT_VERSION = 1;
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

function cleanBody(raw: unknown, i: number, kind: BodyKind, ids: Ids, parent?: Body): Body {
  const r = (raw ?? {}) as Record<string, unknown>;
  const stack = Array.isArray(r.stack) ? r.stack.slice(0, MAX_LAYERS).map(cleanLayer) : [];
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
    name: str(r.name, `${KIND_LABELS[kind]} ${i + 1}`),
    kind,
    seed: Math.round(num(r.seed, 1, 0, 99999)),
    cells: Math.round(num(r.cells, 40000, 2000, 100000)),
    sea: num(r.sea, 0.5, 0, 1),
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
  if (kind === 'planet' && Array.isArray(r.moons)) {
    body.moons = r.moons.slice(0, LIMITS.moons).map((m, k) => cleanBody(m, k, 'moon', ids, body));
  }
  return body;
}

function cleanSystem(raw: unknown, i: number, ids: Ids): StarSystem {
  const r = (raw ?? {}) as Record<string, unknown>;
  const star = (r.star ?? {}) as Record<string, unknown>;
  return {
    id: ids.take(r.id, 'system'),
    name: str(r.name, `System ${i + 1}`),
    star: { name: str(star.name, 'Sun'), kind: pick(star.kind, STAR_KINDS, 'yellow') },
    bodies: Array.isArray(r.bodies) ? r.bodies.slice(0, LIMITS.planets).map((b, k) => cleanBody(b, k, 'planet', ids)) : [],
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
  const ids = new Ids();
  let systems: StarSystem[];
  let planes: Body[] = [];
  let currentRaw: unknown = r.current;
  if (r.formatVersion < 1) {
    // Version 0 was a flat list of planets: they become the planets of one star system.
    const bodies = Array.isArray(r.bodies) ? r.bodies.slice(0, LIMITS.planets).map((b, i) => cleanBody(b, i, 'planet', ids)) : [];
    systems = bodies.length
      ? [{ id: ids.take('system-1', 'system'), name: `${bodies[0].name} system`, star: { name: 'Sun', kind: 'yellow' }, bodies }]
      : [];
    currentRaw = bodies[Math.round(num(r.current, 0, 0, Math.max(0, bodies.length - 1)))]?.id;
  } else {
    systems = Array.isArray(r.systems) ? r.systems.slice(0, LIMITS.systems).map((s, i) => cleanSystem(s, i, ids)) : [];
    planes = Array.isArray(r.planes) ? r.planes.slice(0, LIMITS.planes).map((b, i) => cleanBody(b, i, 'plane', ids)) : [];
  }
  const all = [...systems.flatMap((s) => s.bodies.flatMap((p) => [p, ...p.moons])), ...planes];
  if (!all.length) throw new WorldFileError('This world file has no planets in it.');
  const known = new Set(all.map((b) => b.id));
  const isPlane = new Set(planes.map((b) => b.id));
  const portals: Portal[] = [];
  for (const raw of Array.isArray(r.portals) ? r.portals.slice(0, LIMITS.portals) : []) {
    const p = (raw ?? {}) as Record<string, unknown>;
    // A portal whose ends are gone is dropped rather than left pointing at nothing.
    if (typeof p.plane !== 'string' || typeof p.to !== 'string') continue;
    if (!isPlane.has(p.plane) || !known.has(p.to) || p.plane === p.to) continue;
    portals.push({ id: ids.take(p.id, 'portal'), name: str(p.name, 'Portal'), plane: p.plane, to: p.to });
  }
  const nowIso = new Date().toISOString();
  return {
    format: 'fantasim',
    formatVersion: FORMAT_VERSION,
    app: str(r.app, 'unknown'),
    generator: str(r.generator, 'unknown'),
    name: str(r.name, 'Untitled world'),
    created: str(r.created, nowIso),
    modified: str(r.modified, nowIso),
    current: typeof currentRaw === 'string' && known.has(currentRaw) ? currentRaw : all[0].id,
    systems,
    planes,
    portals,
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
  const climate = climateInputs(body);
  return {
    n: st.length,
    a,
    b,
    c,
    seed: body.seed % 100000,
    sea: body.sea,
    curve: body.curve,
    temp: climate.temp,
    wet: body.wet,
    tilt: climate.tilt,
  };
}

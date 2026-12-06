import { keyed, keyedInt } from './rng';
import { emptyAnnotations } from './annotations';
import {
  APP_VERSION,
  FORMAT_VERSION,
  GENERATOR_VERSION,
  SKY_DEFAULTS,
  makeLayer,
  tiltFromDegrees,
  type Body,
  type BodyKind,
  type Layer,
  type WorldFile,
} from './world';

export interface Preset {
  sea: number;
  curve: number;
  temp: number;
  wet: number;
  stack: Layer[];
}

const L = makeLayer;

export const PRESETS: Record<string, Preset> = {
  Continents: {
    sea: 0.505,
    curve: 1.35,
    temp: 0,
    wet: 0,
    stack: [
      L({ name: 'Continents', type: 'fbm', op: 1, scale: 1.25, oct: 6, warp: 0.7 }),
      L({ name: 'Mountain chains', type: 'ridged', op: 0.42, scale: 2.6, mask: 'inland', warp: 0.5, seed: 4 }),
      L({ name: 'Rolling hills', type: 'billow', op: 0.14, scale: 7, oct: 4, mask: 'inland', seed: 9 }),
      L({ name: 'Bays and inlets', type: 'cellular', blend: 'subtract', op: 0.16, scale: 4.5, warp: 0.8, seed: 5 }),
    ],
  },
  Archipelago: {
    sea: 0.63,
    curve: 1.2,
    temp: 0.06,
    wet: 0.08,
    stack: [
      L({ name: 'Island fields', type: 'fbm', op: 0.85, scale: 3.1, oct: 6, warp: 0.9 }),
      L({ name: 'Island chains', type: 'cellular', blend: 'screen', op: 0.35, scale: 5.5, warp: 1.1, seed: 3, contrast: 1.3 }),
      L({ name: 'Volcanic ridges', type: 'ridged', op: 0.32, scale: 4, mask: 'inland', seed: 8 }),
    ],
  },
  Pangaea: {
    sea: 0.5,
    curve: 1.5,
    temp: 0.02,
    wet: -0.06,
    stack: [
      L({ name: 'One great land', type: 'fbm', op: 1, scale: 0.75, oct: 6, warp: 1.1, offset: 0.05 }),
      L({ name: 'Spine of the world', type: 'ridged', op: 0.5, scale: 1.8, mask: 'inland', warp: 0.6, seed: 2 }),
      L({ name: 'Northern weight', type: 'gradient', op: 0.25, scale: 1, mask: 'north' }),
      L({ name: 'Hills', type: 'billow', op: 0.12, scale: 6, oct: 4, mask: 'inland', seed: 6 }),
    ],
  },
  'Shattered isles': {
    sea: 0.6,
    curve: 1.1,
    temp: 0,
    wet: 0.05,
    stack: [
      L({ name: 'Shards', type: 'cellular', op: 0.9, scale: 3.4, warp: 1.5, seed: 2, contrast: 1.2 }),
      L({ name: 'Drift', type: 'fbm', op: 0.5, scale: 2, oct: 5, warp: 0.4, seed: 7 }),
      L({ name: 'Broken ridges', type: 'ridged', blend: 'overlay', op: 0.4, scale: 5, seed: 3 }),
    ],
  },
  'Great desert': {
    sea: 0.4,
    curve: 1.6,
    temp: 0.16,
    wet: -0.3,
    stack: [
      L({ name: 'Old shields', type: 'fbm', op: 1, scale: 1.1, oct: 6, warp: 0.5 }),
      L({ name: 'Dune seas', type: 'billow', op: 0.12, scale: 9, oct: 3, mask: 'inland', seed: 2 }),
      L({ name: 'Rim ranges', type: 'ridged', op: 0.5, scale: 2.2, mask: 'inland', seed: 5, warp: 0.7 }),
    ],
  },
  'Ice moon': {
    sea: 0.3,
    curve: 1,
    temp: -0.45,
    wet: -0.1,
    stack: [
      L({ name: 'Old plains', type: 'fbm', op: 0.6, scale: 1.6, oct: 5 }),
      L({ name: 'Craters', type: 'cellular', blend: 'subtract', op: 0.5, scale: 6, seed: 2, contrast: 1.4 }),
      L({ name: 'Cracked crust', type: 'ridged', op: 0.2, scale: 5, seed: 6, warp: 0.8 }),
    ],
  },
};

export const PRESET_NAMES = Object.keys(PRESETS);

const A = ['Tess', 'Orm', 'Bran', 'Val', 'Ysm', 'Kar', 'Eld', 'Mor', 'Ash', 'Luth', 'Ser', 'Dun', 'Hal', 'Ith', 'Nar', 'Ves'];
const B = ['aly', 'und', 'ere', 'ia', 'oth', 'ara', 'en', 'ys', 'ora', 'ium', 'eth', 'ael', 'ond', 'ira'];

/** A pronounceable planet name that depends only on the seed. */
export function planetName(seed: number): string {
  return A[keyedInt(A.length, 'planet-name-a', seed)] + B[keyedInt(B.length, 'planet-name-b', seed)];
}

/** Copy a preset's settings and layers onto a body, keeping its identity and seed. */
export function applyPreset(body: Body, presetName: string): Body {
  const p = PRESETS[presetName];
  if (!p) return body;
  return {
    ...body,
    preset: presetName,
    sea: p.sea,
    curve: p.curve,
    temp: p.temp,
    wet: p.wet,
    stack: p.stack.map((l) => ({ ...l })),
  };
}

/** The preset a new body of each kind starts from. */
export const KIND_PRESETS: Record<BodyKind, string> = { planet: 'Continents', moon: 'Ice moon', plane: 'Shattered isles' };

export function newBody(presetName: string, seed: number, id = 'body-1', kind: BodyKind = 'planet'): Body {
  const base: Body = {
    id,
    name: planetName(seed),
    kind,
    seed,
    cells: 40000,
    sea: 0.5,
    curve: 1.3,
    temp: 0,
    wet: 0,
    tilt: tiltFromDegrees(SKY_DEFAULTS.tiltDeg),
    preset: presetName,
    stack: [],
    sky: { ...SKY_DEFAULTS },
    orbitDays: 28,
    note: '',
    moons: [],
    annotations: emptyAnnotations(),
  };
  return applyPreset(base, presetName);
}

export function newWorld(presetName = 'Continents', seed = 7341, now: Date = new Date()): WorldFile {
  const iso = now.toISOString();
  const body = newBody(presetName, seed);
  return {
    format: 'fantasim',
    formatVersion: FORMAT_VERSION,
    app: APP_VERSION,
    generator: GENERATOR_VERSION,
    name: `The world of ${body.name}`,
    created: iso,
    modified: iso,
    current: body.id,
    systems: [{ id: 'system-1', name: `${body.name} system`, star: { name: planetName(seed + 1), kind: 'yellow' }, bodies: [body] }],
    planes: [],
    portals: [],
  };
}

/** A fresh seed for a reroll. `salt` is any number that changes between rerolls. */
export function rerollSeed(prev: number, salt: number): number {
  return 1 + Math.floor(keyed('reroll', prev, salt) * 99998);
}

/**
 * The universe as a simple tree: a world holds star systems and planes, a
 * system holds planets, a planet holds moons. Every change here returns a new
 * world and leaves the old one alone, so undo is just the previous world.
 */
import { KIND_PRESETS, newBody, planetName } from './presets';
import {
  KIND_LABELS, LIMITS, MAX_NAME, SKY_LIMITS, clipText, tiltFromDegrees,
  type Body, type BodyKind, type Portal, type Sky, type StarSystem, type WorldFile,
  cleanName, clipName,
} from './world';

export interface BodyRef {
  body: Body;
  /** The star system it is in; null for a plane. */
  system: StarSystem | null;
  /** The planet a moon circles; null otherwise. */
  parent: Body | null;
}

/** Every body in the world, in the order the tree shows them. */
export function listBodies(world: WorldFile): BodyRef[] {
  const out: BodyRef[] = [];
  for (const system of world.systems) {
    for (const body of system.bodies) {
      out.push({ body, system, parent: null });
      for (const moon of body.moons) out.push({ body: moon, system, parent: body });
    }
  }
  for (const body of world.planes) out.push({ body, system: null, parent: null });
  return out;
}

export function findBody(world: WorldFile, id: string): BodyRef | null {
  return listBodies(world).find((r) => r.body.id === id) ?? null;
}

export function findSystem(world: WorldFile, id: string): StarSystem | null {
  return world.systems.find((s) => s.id === id) ?? null;
}

export function bodyCount(world: WorldFile): number {
  return listBodies(world).length;
}

/** The body whose map is open. A world always has at least one body. */
export function currentRef(world: WorldFile): BodyRef {
  const all = listBodies(world);
  return all.find((r) => r.body.id === world.current) ?? all[0];
}
export function currentBody(world: WorldFile): Body {
  return currentRef(world).body;
}

export function selectBody(world: WorldFile, id: string): WorldFile {
  return world.current === id || !findBody(world, id) ? world : { ...world, current: id };
}

/** A moon has its planet's year and sunlight. */
function inherit(moon: Body, planet: Body): Body {
  if (moon.sky.yearDays === planet.sky.yearDays && moon.sky.sun === planet.sky.sun) return moon;
  return { ...moon, sky: { ...moon.sky, yearDays: planet.sky.yearDays, sun: planet.sky.sun } };
}

/** Put a changed body back in the tree, found by its id. */
export function withBody(world: WorldFile, body: Body): WorldFile {
  const swap = (b: Body): Body => {
    if (b.id === body.id) return body.kind === 'planet' ? { ...body, moons: body.moons.map((m) => inherit(m, body)) } : body;
    if (b.moons.some((m) => m.id === body.id)) return { ...b, moons: b.moons.map((m) => (m.id === body.id ? inherit(body, b) : m)) };
    return b;
  };
  return {
    ...world,
    systems: world.systems.map((s) => ({ ...s, bodies: s.bodies.map(swap) })),
    planes: world.planes.map(swap),
  };
}

export function withSystem(world: WorldFile, system: StarSystem): WorldFile {
  return { ...world, systems: world.systems.map((s) => (s.id === system.id ? system : s)) };
}

const clampTo = (v: number, [lo, hi]: readonly [number, number], def: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : def;

/** Change a body's sky settings. The generator's tilt input follows the tilt in degrees. */
export function withSky(body: Body, patch: Partial<Sky>): Body {
  const s = { ...body.sky, ...patch };
  const sky: Sky = {
    dayHours: clampTo(s.dayHours, SKY_LIMITS.dayHours, body.sky.dayHours),
    yearDays: clampTo(s.yearDays, SKY_LIMITS.yearDays, body.sky.yearDays),
    tiltDeg: clampTo(s.tiltDeg, SKY_LIMITS.tiltDeg, body.sky.tiltDeg),
    sun: clampTo(s.sun, SKY_LIMITS.sun, body.sky.sun),
  };
  return { ...body, sky, tilt: tiltFromDegrees(sky.tiltDeg) };
}

function freshId(world: WorldFile, prefix: string, taken: Set<string> = new Set()): string {
  const used = new Set([
    ...world.systems.map((s) => s.id), ...listBodies(world).map((r) => r.body.id), ...world.portals.map((p) => p.id), ...taken,
  ]);
  let n = used.size + 1;
  while (used.has(`${prefix}-${n}`)) n++;
  taken.add(`${prefix}-${n}`);
  return `${prefix}-${n}`;
}

export interface Added {
  world: WorldFile;
  /** Id of the new thing, or null when nothing could be added (a limit was reached). */
  id: string | null;
}
const nothing = (world: WorldFile): Added => ({ world, id: null });

/** A new star system with one planet in it, so it is never an empty shell. The planet's map is opened. */
export function addSystem(world: WorldFile, seed: number): Added {
  if (world.systems.length >= LIMITS.systems) return nothing(world);
  const taken = new Set<string>();
  const id = freshId(world, 'system', taken);
  const planet = newBody(KIND_PRESETS.planet, seed, freshId(world, 'body', taken));
  const system: StarSystem = { id, name: withSuffix(planet.name, ' system'), star: { name: planetName(seed + 1), kind: 'yellow' }, bodies: [planet] };
  return { world: { ...world, systems: [...world.systems, system], current: planet.id }, id };
}

export function addPlanet(world: WorldFile, systemId: string, seed: number): Added {
  const system = findSystem(world, systemId);
  if (!system || system.bodies.length >= LIMITS.planets) return nothing(world);
  const planet = newBody(KIND_PRESETS.planet, seed, freshId(world, 'body'));
  return { world: { ...withSystem(world, { ...system, bodies: [...system.bodies, planet] }), current: planet.id }, id: planet.id };
}

export function addMoon(world: WorldFile, planetId: string, seed: number): Added {
  const ref = findBody(world, planetId);
  if (!ref || ref.body.kind !== 'planet' || ref.body.moons.length >= LIMITS.moons) return nothing(world);
  const planet = ref.body;
  const orbitDays = 8 + (seed % 53);
  const base = newBody(KIND_PRESETS.moon, seed, freshId(world, 'body'), 'moon');
  // A new moon keeps one face to its planet, so its day is as long as its orbit.
  const dayHours = clampTo(Math.round(orbitDays * planet.sky.dayHours), SKY_LIMITS.dayHours, 24);
  const moon = withSky({ ...base, orbitDays }, { dayHours, tiltDeg: 5, yearDays: planet.sky.yearDays, sun: planet.sky.sun });
  return { world: { ...withBody(world, { ...planet, moons: [...planet.moons, moon] }), current: moon.id }, id: moon.id };
}

export function addPlane(world: WorldFile, seed: number): Added {
  if (world.planes.length >= LIMITS.planes) return nothing(world);
  const plane = newBody(KIND_PRESETS.plane, seed, freshId(world, 'body'), 'plane');
  return { world: { ...world, planes: [...world.planes, plane], current: plane.id }, id: plane.id };
}

/** Rename a star system or a body. An empty name is not kept. */
export function renameNode(world: WorldFile, id: string, name: string): WorldFile {
  const clean = clipName(name);
  if (!clean.trim()) return world;
  const system = findSystem(world, id);
  if (system) return withSystem(world, { ...system, name: clean });
  const ref = findBody(world, id);
  return ref ? withBody(world, { ...ref.body, name: clean }) : world;
}

/** A name with a word added, the name cut so that the whole still fits the limit and is not cut again when the file is next read. */
export function withSuffix(name: string, suffix: string): string {
  return clipText(name, MAX_NAME - Array.from(suffix).length).trimEnd() + suffix;
}

function copyBody(world: WorldFile, body: Body, taken: Set<string>, rename: boolean): Body {
  return {
    ...body,
    id: freshId(world, 'body', taken),
    name: rename ? withSuffix(body.name, ' copy') : body.name,
    stack: body.stack.map((l) => ({ ...l })),
    sky: { ...body.sky },
    moons: body.moons.map((m) => copyBody(world, m, taken, false)),
  };
}

const insertAfter = <T extends { id: string }>(list: T[], id: string, item: T): T[] => {
  const i = list.findIndex((x) => x.id === id);
  return [...list.slice(0, i + 1), item, ...list.slice(i + 1)];
};

/** Copy a star system (with its planets and moons) or a body (a planet takes its moons along). */
export function duplicateNode(world: WorldFile, id: string): Added {
  const taken = new Set<string>();
  const system = findSystem(world, id);
  if (system) {
    if (world.systems.length >= LIMITS.systems) return nothing(world);
    const copy: StarSystem = {
      ...system,
      id: freshId(world, 'system', taken),
      name: withSuffix(system.name, ' copy'),
      star: { ...system.star },
      bodies: system.bodies.map((b) => copyBody(world, b, taken, false)),
    };
    return { world: { ...world, systems: insertAfter(world.systems, id, copy) }, id: copy.id };
  }
  const ref = findBody(world, id);
  if (!ref) return nothing(world);
  const copy = copyBody(world, ref.body, taken, true);
  if (ref.parent) {
    if (ref.parent.moons.length >= LIMITS.moons) return nothing(world);
    return { world: withBody(world, { ...ref.parent, moons: insertAfter(ref.parent.moons, id, copy) }), id: copy.id };
  }
  if (ref.system) {
    if (ref.system.bodies.length >= LIMITS.planets) return nothing(world);
    return { world: withSystem(world, { ...ref.system, bodies: insertAfter(ref.system.bodies, id, copy) }), id: copy.id };
  }
  if (world.planes.length >= LIMITS.planes) return nothing(world);
  // Portals stay with the original plane: a copy starts with none.
  return { world: { ...world, planes: insertAfter(world.planes, id, copy) }, id: copy.id };
}

/** The list a node sits in (systems, a system's planets, a planet's moons, or the planes) and its place there. */
function siblings(world: WorldFile, id: string): { list: { id: string }[]; index: number } | null {
  const lists: { id: string }[][] = [world.systems, world.planes, ...world.systems.map((s) => s.bodies)];
  for (const s of world.systems) for (const p of s.bodies) lists.push(p.moons);
  for (const list of lists) {
    const index = list.findIndex((x) => x.id === id);
    if (index >= 0) return { list, index };
  }
  return null;
}

/** Whether a node can move one place up (-1) or down (1) among its siblings. */
export function canMove(world: WorldFile, id: string, dir: -1 | 1): boolean {
  const at = siblings(world, id);
  return !!at && at.index + dir >= 0 && at.index + dir < at.list.length;
}

/** Move a star system or body one place up (-1) or down (1) among its siblings. */
export function moveNode(world: WorldFile, id: string, dir: -1 | 1): WorldFile {
  if (!canMove(world, id, dir)) return world;
  const swap = <T extends { id: string }>(list: T[]): T[] => {
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return list;
    const out = list.slice();
    [out[i], out[i + dir]] = [out[i + dir], out[i]];
    return out;
  };
  return {
    ...world,
    systems: swap(world.systems).map((s) => ({ ...s, bodies: swap(s.bodies).map((p) => ({ ...p, moons: swap(p.moons) })) })),
    planes: swap(world.planes),
  };
}

/** How many bodies would go if this node were deleted (a system takes its planets, a planet its moons). */
function bodiesUnder(world: WorldFile, id: string): string[] {
  const system = findSystem(world, id);
  if (system) return system.bodies.flatMap((p) => [p.id, ...p.moons.map((m) => m.id)]);
  const ref = findBody(world, id);
  return ref ? [ref.body.id, ...ref.body.moons.map((m) => m.id)] : [];
}

/** A world must keep at least one body, so the last one (or the system holding all of them) cannot go. */
export function canDelete(world: WorldFile, id: string): boolean {
  if (!findSystem(world, id) && !findBody(world, id)) return false;
  return bodiesUnder(world, id).length < bodyCount(world);
}

/**
 * Delete a star system or body with everything under it. Portals to or from
 * the deleted bodies go too. If the open map was deleted, a neighbour is opened.
 */
export function deleteNode(world: WorldFile, id: string): WorldFile {
  if (!canDelete(world, id)) return world;
  const gone = new Set(bodiesUnder(world, id));
  const before = listBodies(world);
  const next: WorldFile = {
    ...world,
    systems: world.systems
      .filter((s) => s.id !== id)
      .map((s) => ({ ...s, bodies: s.bodies.filter((p) => p.id !== id).map((p) => ({ ...p, moons: p.moons.filter((m) => m.id !== id) })) })),
    planes: world.planes.filter((p) => p.id !== id),
    portals: world.portals.filter((p) => !gone.has(p.plane) && !gone.has(p.to)),
  };
  if (!gone.has(world.current)) return next;
  // Open the parent planet if a moon went, otherwise the nearest body that is left.
  const at = before.findIndex((r) => r.body.id === world.current);
  const parent = before[at].parent;
  const left = [...before.slice(0, at).reverse(), ...before.slice(at + 1)].find((r) => !gone.has(r.body.id))!;
  return { ...next, current: parent && !gone.has(parent.id) ? parent.id : left.body.id };
}

export function portalsOf(world: WorldFile, planeId: string): Portal[] {
  return world.portals.filter((p) => p.plane === planeId);
}

/** Add a named path or portal from a plane to another body. */
export function addPortal(world: WorldFile, planeId: string, toId: string, name = 'Portal'): Added {
  const plane = findBody(world, planeId);
  if (!plane || plane.body.kind !== 'plane' || !findBody(world, toId) || planeId === toId) return nothing(world);
  if (world.portals.length >= LIMITS.portals) return nothing(world);
  const portal: Portal = { id: freshId(world, 'portal'), name: cleanName(name, 'Portal'), plane: planeId, to: toId };
  return { world: { ...world, portals: [...world.portals, portal] }, id: portal.id };
}

export function withPortal(world: WorldFile, portal: Portal): WorldFile {
  if (!findBody(world, portal.to) || portal.to === portal.plane) return world;
  return { ...world, portals: world.portals.map((p) => (p.id === portal.id ? { ...portal, plane: p.plane } : p)) };
}

export function deletePortal(world: WorldFile, id: string): WorldFile {
  return { ...world, portals: world.portals.filter((p) => p.id !== id) };
}

export interface SkyFacts {
  kind: BodyKind;
  dayHours: number;
  /** The year in this body's own days. */
  yearDays: number;
  /** The year in hours, which is the same for a planet and its moons. */
  yearHours: number;
  /** Moons in the sky, main moon first, with the days each takes to go round. Empty for moons and planes. */
  moons: { name: string; orbitDays: number }[];
  /** Months in a year, counted by the main moon. 0 when there is no moon to count by. */
  months: number;
  /** Days in a month; 0 when there are no months. */
  monthDays: number;
  /** How strong the seasons are, from the tilt. */
  seasons: string;
  /** Days in each of the four seasons; 0 when there are none to speak of. */
  seasonDays: number;
  /** One line on what the sky looks like. */
  sky: string;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function seasonsFromTilt(tiltDeg: number): string {
  if (tiltDeg < 3) return 'No seasons';
  if (tiltDeg < 12) return 'Faint seasons';
  if (tiltDeg < 30) return 'Clear seasons';
  if (tiltDeg < 50) return 'Strong seasons';
  return 'Extreme seasons';
}

function sunWord(sun: number): string {
  if (sun < 0.5) return 'dim ';
  if (sun < 0.85) return 'pale ';
  if (sun <= 1.2) return '';
  if (sun <= 2) return 'bright ';
  return 'fierce ';
}

const listNames = (names: string[]) =>
  names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

/** Everything the "Sky and calendar" card shows, worked out from the body's settings and its place in the tree. */
export function skyFacts(world: WorldFile, id: string): SkyFacts | null {
  const ref = findBody(world, id);
  if (!ref) return null;
  const { body, system, parent } = ref;
  const { dayHours, tiltDeg, sun } = body.sky;
  // A moon's year is its planet's year, so in the moon's own days it is a different count.
  const yearHours = parent ? parent.sky.yearDays * parent.sky.dayHours : body.sky.yearDays * dayHours;
  const yearDays = round1(yearHours / dayHours);
  const moons = body.kind === 'planet' ? body.moons.map((m) => ({ name: m.name, orbitDays: m.orbitDays })) : [];
  const main = moons[0];
  const months = main ? Math.max(1, Math.round(body.sky.yearDays / main.orbitDays)) : 0;
  const seasons = seasonsFromTilt(tiltDeg);
  let sky: string;
  if (body.kind === 'plane') {
    sky = `A ${sunWord(sun)}light with no star behind it, and no moons.`;
  } else {
    const star = system ? `${sunWord(sun)}${system.star.kind} sun, ${system.star.name}` : `${sunWord(sun)}sun`;
    const article = /^[aeiou]/.test(star) ? 'An' : 'A';
    if (parent) sky = `${article} ${star}, and ${parent.name} hanging large in the sky.`;
    else if (!moons.length) sky = `${article} ${star}, and no moon at night.`;
    else sky = `${article} ${star}, and ${moons.length === 1 ? 'one moon' : `${moons.length} moons`}: ${listNames(moons.map((m) => m.name))}.`;
  }
  return {
    kind: body.kind,
    dayHours,
    yearDays,
    yearHours,
    moons,
    months,
    monthDays: months ? round1(body.sky.yearDays / months) : 0,
    seasons,
    seasonDays: tiltDeg < 3 ? 0 : round1(yearDays / 4),
    sky,
  };
}

/** "Planet", "Moon of Tessaly" or "Plane": the kind as the tree and the breadcrumbs say it. */
export function kindLabel(ref: BodyRef): string {
  return ref.parent ? `Moon of ${ref.parent.name}` : KIND_LABELS[ref.body.kind];
}

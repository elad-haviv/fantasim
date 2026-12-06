import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, FORMAT_VERSION, GENERATOR_VERSION, WorldFileError, addMoon, addPlane, addPlanet, addPortal, addSystem,
  canDelete, canMove, climateInputs, currentBody, deleteNode, duplicateNode, fileNameFor, findBody, hash3, hashString,
  keyed, listBodies, moveNode, newBody, newWorld, packStack, parseWorld, renameNode, rerollSeed, selectBody,
  serializeWorld, skyFacts, sunWarmth, tiltFromDegrees, degreesFromTilt, withBody, withSky, type WorldFile,
} from '../src';

/** A world with two systems, a planet with two moons, and a plane with a portal. */
function bigWorld(): WorldFile {
  let w = newWorld('Continents', 7341);
  const home = w.current;
  w = addMoon(w, home, 11).world;
  w = addMoon(w, home, 12).world;
  w = addPlanet(w, w.systems[0].id, 13).world;
  w = addSystem(w, 14).world;
  const plane = addPlane(w, 15);
  w = addPortal(plane.world, plane.id!, home, 'The well of stars').world;
  return w;
}

describe('keyed randomness', () => {
  it('gives the same number for the same keys', () => {
    expect(keyed('river', 12, 'bend')).toBe(keyed('river', 12, 'bend'));
    expect(hashString('abc')).toBe(hashString('abc'));
  });
  it('gives different numbers for different keys, all in [0, 1)', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const v = keyed('cell', i);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      seen.add(v);
    }
    expect(seen.size).toBeGreaterThan(1990);
  });
  it('is roughly uniform', () => {
    let sum = 0;
    for (let i = 0; i < 20000; i++) sum += keyed('u', i);
    expect(sum / 20000).toBeGreaterThan(0.48);
    expect(sum / 20000).toBeLessThan(0.52);
  });
  it('hashes lattice points to unsigned 32-bit integers, including negatives', () => {
    const h = hash3(-3, 7, -120, 42);
    expect(Number.isInteger(h)).toBe(true);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(2 ** 32);
    expect(hash3(-3, 7, -120, 42)).toBe(h);
    expect(hash3(-3, 7, -120, 43)).not.toBe(h);
  });
  it('rerolls to a seed in range', () => {
    for (let i = 0; i < 100; i++) {
      const s = rerollSeed(7341, i);
      expect(s).toBeGreaterThanOrEqual(1);
      expect(s).toBeLessThanOrEqual(99999);
    }
  });
});

describe('world file', () => {
  it('round-trips and is stamped with the app and generator versions', () => {
    const w = newWorld('Archipelago', 99);
    const text = serializeWorld(w);
    const back = parseWorld(text);
    expect(back.app).toBe(APP_VERSION);
    expect(back.generator).toBe(GENERATOR_VERSION);
    expect(back.formatVersion).toBe(FORMAT_VERSION);
    expect(back.systems).toEqual(w.systems);
    expect(back.current).toBe(w.current);
    expect(back.name).toBe(w.name);
  });
  it('holds inputs only, so it stays small', () => {
    expect(serializeWorld(newWorld()).length).toBeLessThan(6000);
  });
  it('rejects files that are not worlds or are from a newer format', () => {
    expect(() => parseWorld('not json')).toThrow(WorldFileError);
    expect(() => parseWorld('{"format":"other"}')).toThrow(WorldFileError);
    expect(() => parseWorld('{"format":"fantasim","formatVersion":99,"bodies":[{}]}')).toThrow(/newer/);
    expect(() => parseWorld('{"format":"fantasim","formatVersion":0,"bodies":[]}')).toThrow(WorldFileError);
  });
  it('clamps bad numbers and drops unknown choices', () => {
    const w = parseWorld(
      JSON.stringify({
        format: 'fantasim', formatVersion: 0,
        bodies: [{ sea: 7, cells: 5, stack: [{ type: 'nonsense', op: -3, oct: 99 }, ...Array(20).fill({})] }],
      }),
    );
    const b = currentBody(w);
    expect(b.sea).toBe(1);
    expect(b.cells).toBe(2000);
    expect(b.stack.length).toBe(8);
    expect(b.stack[0].type).toBe('fbm');
    expect(b.stack[0].op).toBe(0);
    expect(b.stack[0].oct).toBe(10);
  });
  it('names the file after the world', () => {
    expect(fileNameFor({ ...newWorld(), name: 'The Orrery of Nine Lamps!' })).toBe('the-orrery-of-nine-lamps.fantasim');
  });
  it('packs mute and solo into the opacity', () => {
    const w = newWorld('Continents', 1);
    const b = currentBody(w);
    b.stack[1].solo = true;
    const p = packStack(b);
    expect(p.n).toBe(4);
    expect(p.a[2]).toBe(0);
    expect(p.a[4 + 2]).toBeCloseTo(b.stack[1].op);
    b.stack[1].mute = true;
    expect(packStack(b).a[4 + 2]).toBe(0);
  });
  it('round-trips a whole universe: systems, moons, planes and portals', () => {
    const w = bigWorld();
    const back = parseWorld(serializeWorld(w));
    expect(back.systems).toEqual(w.systems);
    expect(back.planes).toEqual(w.planes);
    expect(back.portals).toEqual(w.portals);
    expect(back.current).toBe(w.current);
    expect(listBodies(back).map((r) => r.body.kind)).toEqual(['planet', 'moon', 'moon', 'planet', 'planet', 'plane']);
  });
  it('reads a version 0 file: its planets become one star system and look the same', () => {
    const old = {
      format: 'fantasim', formatVersion: 0, app: '0.1.0', generator: GENERATOR_VERSION, name: 'Old world', current: 1,
      bodies: [
        { id: 'body-1', name: 'Tessaly', kind: 'planet', seed: 7341, cells: 40000, sea: 0.505, curve: 1.35, temp: 0.1, wet: 0, tilt: 0.37, preset: 'Continents', stack: [{ name: 'Continents', type: 'fbm', op: 1 }] },
        { id: 'body-1', name: 'Ormund', kind: 'planet', seed: 12, temp: -0.2, tilt: 0.8, stack: [] },
      ],
    };
    const w = parseWorld(JSON.stringify(old));
    expect(w.formatVersion).toBe(1);
    expect(w.systems.length).toBe(1);
    expect(w.systems[0].bodies.map((b) => b.name)).toEqual(['Tessaly', 'Ormund']);
    expect(w.planes).toEqual([]);
    expect(w.portals).toEqual([]);
    // Ids are made unique, and the open planet is still the second one.
    const [a, b] = w.systems[0].bodies;
    expect(a.id).not.toBe(b.id);
    expect(currentBody(w).name).toBe('Ormund');
    // The generator gets exactly the numbers it got before.
    expect(a.tilt).toBe(0.37);
    expect(a.sky.tiltDeg).toBeCloseTo(22.2);
    expect(a.sky.sun).toBe(1);
    expect(packStack(a).tilt).toBe(0.37);
    expect(packStack(a).temp).toBe(0.1);
    expect(packStack(b).tilt).toBe(0.8);
    expect(packStack(b).temp).toBe(-0.2);
    // Saving it again writes the new format, and it reads back the same.
    const again = parseWorld(serializeWorld(w));
    expect(again.systems).toEqual(w.systems);
    expect(JSON.parse(serializeWorld(w)).formatVersion).toBe(1);
  });
  it('clamps the sky, repairs ids and drops broken portals', () => {
    const w = parseWorld(
      JSON.stringify({
        format: 'fantasim', formatVersion: 1, current: 'nowhere',
        systems: [
          {
            id: 'x', star: { kind: 'purple' },
            bodies: [
              {
                id: 'x', kind: 'plane', tilt: 0.1, sky: { dayHours: -5, yearDays: 1e9, tiltDeg: 400, sun: 0 },
                moons: [{ id: 'x', kind: 'planet', orbitDays: -3, sky: { yearDays: 7, sun: 5 }, moons: [{}] }, ...Array(40).fill({})],
              },
            ],
          },
          'junk',
        ],
        planes: [{ id: 'p', moons: [{}] }, { id: 'q' }],
        portals: [
          { id: 'a', name: 'Good', plane: 'p', to: 'q' },
          { id: 'b', plane: 'p', to: 'missing' },
          { id: 'c', plane: 'x', to: 'p' },
          { id: 'e', plane: 'missing', to: 'p' },
          { id: 'd', plane: 'p', to: 'p' },
          null,
        ],
      }),
    );
    const sys = w.systems[0];
    expect(sys.star).toEqual({ name: 'Sun', kind: 'yellow' });
    const planet = sys.bodies[0];
    expect(planet.kind).toBe('planet');
    expect(planet.sky).toEqual({ dayHours: 1, yearDays: 100000, tiltDeg: 90, sun: 0.1 });
    // The tilt the generator reads follows the sky, not a stale stored number.
    expect(planet.tilt).toBe(1);
    expect(planet.moons.length).toBe(16);
    const moon = planet.moons[0];
    expect(moon.kind).toBe('moon');
    expect(moon.moons).toEqual([]);
    expect(moon.orbitDays).toBe(0.5);
    // A moon has its planet's year and sunlight.
    expect(moon.sky.yearDays).toBe(100000);
    expect(moon.sky.sun).toBe(0.1);
    expect(w.planes[0].kind).toBe('plane');
    expect(w.planes[0].moons).toEqual([]);
    const ids = [...w.systems.map((s) => s.id), ...listBodies(w).map((r) => r.body.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(w.systems[1].bodies).toEqual([]);
    expect(w.portals.map((p) => p.name)).toEqual(['Good']);
    expect(w.current).toBe(listBodies(w)[0].body.id);
    expect(() => parseWorld('{"format":"fantasim","formatVersion":1,"systems":[{"bodies":[]}],"planes":[]}')).toThrow(WorldFileError);
  });
});

describe('sky and climate', () => {
  it('turns tilt in degrees into the generator input and back', () => {
    expect(tiltFromDegrees(0)).toBe(0);
    expect(tiltFromDegrees(24)).toBe(0.4);
    expect(tiltFromDegrees(60)).toBe(1);
    expect(tiltFromDegrees(90)).toBe(1);
    expect(degreesFromTilt(0.4)).toBeCloseTo(24);
    expect(tiltFromDegrees(degreesFromTilt(0.73))).toBeCloseTo(0.73, 12);
  });
  it('leaves an Earth-like sky giving the same planet as before', () => {
    const b = newBody('Great desert', 5);
    expect(b.tilt).toBe(0.4);
    expect(sunWarmth(1)).toBe(0);
    expect(climateInputs(b)).toEqual({ tilt: 0.4, temp: b.temp });
    expect(packStack(b).temp).toBe(b.temp);
    expect(packStack(b).tilt).toBe(0.4);
  });
  it('feeds tilt and sunlight to the generator', () => {
    const b = newBody('Continents', 5);
    const tilted = withSky(b, { tiltDeg: 45 });
    expect(tilted.tilt).toBe(0.75);
    expect(packStack(tilted).tilt).toBe(0.75);
    expect(packStack(withSky(b, { sun: 2 })).temp).toBeCloseTo(0.25);
    expect(packStack(withSky(b, { sun: 0.5 })).temp).toBeCloseTo(-0.25);
    // The body's own temperature offset adds to the sunlight, and the sum stays in range.
    expect(packStack(withSky({ ...b, temp: 0.2 }, { sun: 2 })).temp).toBeCloseTo(0.45);
    expect(packStack(withSky({ ...b, temp: 1 }, { sun: 8 })).temp).toBe(1);
    expect(withSky(b, { tiltDeg: 999, dayHours: 0, sun: NaN }).sky).toEqual({ dayHours: 1, yearDays: 365, tiltDeg: 90, sun: 1 });
  });
  it('works out the calendar and the sky line', () => {
    let w = newWorld('Continents', 7341);
    const home = w.current;
    const none = skyFacts(w, home)!;
    expect(none.dayHours).toBe(24);
    expect(none.yearDays).toBe(365);
    expect(none.yearHours).toBe(8760);
    expect(none.months).toBe(0);
    expect(none.seasons).toBe('Clear seasons');
    expect(none.sky).toMatch(/yellow sun.*no moon/);
    const m1 = addMoon(w, home, 20);
    w = withBody(m1.world, { ...findBody(m1.world, m1.id!)!.body, name: 'Luth', orbitDays: 30 });
    const m2 = addMoon(w, home, 21);
    w = withBody(m2.world, { ...findBody(m2.world, m2.id!)!.body, name: 'Ser', orbitDays: 9 });
    const two = skyFacts(w, home)!;
    expect(two.moons).toEqual([{ name: 'Luth', orbitDays: 30 }, { name: 'Ser', orbitDays: 9 }]);
    expect(two.months).toBe(12);
    expect(two.monthDays).toBeCloseTo(30.4);
    expect(two.sky).toMatch(/2 moons: Luth and Ser/);
    // The first moon in the list is the one the months follow.
    expect(skyFacts(moveNode(w, m2.id!, -1), home)!.months).toBe(41);
    // Tilt sets the seasons.
    w = withBody(w, withSky(findBody(w, home)!.body, { tiltDeg: 0 }));
    expect(skyFacts(w, home)!.seasons).toBe('No seasons');
    expect(skyFacts(w, home)!.seasonDays).toBe(0);
    // A moon shares its planet's year: changing the planet's year and sunlight reaches the moon.
    w = withBody(w, withSky(findBody(w, home)!.body, { yearDays: 100, sun: 2, dayHours: 10 }));
    const moon = findBody(w, m1.id!)!.body;
    expect(moon.sky.yearDays).toBe(100);
    expect(moon.sky.sun).toBe(2);
    const fm = skyFacts(w, m1.id!)!;
    expect(fm.yearHours).toBe(1000);
    expect(fm.yearDays).toBeCloseTo(1000 / moon.sky.dayHours, 1);
    expect(fm.months).toBe(0);
    expect(fm.sky).toMatch(/bright yellow sun.*hanging large/);
    const plane = addPlane(w, 3);
    expect(skyFacts(plane.world, plane.id!)!.sky).toMatch(/no star/);
    expect(skyFacts(w, 'missing')).toBeNull();
  });
});

describe('universe tree', () => {
  it('adds planets, moons, planes and systems with unique ids and opens the new map', () => {
    const w = bigWorld();
    const all = listBodies(w);
    expect(all.length).toBe(6);
    expect(new Set([...all.map((r) => r.body.id), ...w.systems.map((s) => s.id)]).size).toBe(8);
    expect(currentBody(w).kind).toBe('plane');
    expect(all[1].parent).toBe(all[0].body);
    expect(all[1].system).toBe(w.systems[0]);
    expect(all[5].system).toBeNull();
    // A moon cannot have moons, and a moon cannot be added to a plane.
    expect(addMoon(w, all[1].body.id, 1).id).toBeNull();
    expect(addMoon(w, all[5].body.id, 1).id).toBeNull();
    expect(addPlanet(w, 'missing', 1).world).toBe(w);
  });
  it('selects, renames and changes a body in place', () => {
    let w = bigWorld();
    const moon = listBodies(w)[2].body;
    w = selectBody(w, moon.id);
    expect(currentBody(w)).toBe(moon);
    expect(selectBody(w, 'missing')).toBe(w);
    w = renameNode(w, moon.id, 'Ser');
    expect(currentBody(w).name).toBe('Ser');
    expect(renameNode(w, moon.id, '   ')).toBe(w);
    w = renameNode(w, w.systems[1].id, 'The far lamps');
    expect(w.systems[1].name).toBe('The far lamps');
    w = withBody(w, { ...currentBody(w), sea: 0.2 });
    expect(listBodies(w)[2].body.sea).toBe(0.2);
    expect(listBodies(w).length).toBe(6);
  });
  it('duplicates with new ids, next to the original', () => {
    const w = bigWorld();
    const home = listBodies(w)[0].body;
    const d = duplicateNode(w, home.id);
    const copy = findBody(d.world, d.id!)!.body;
    expect(d.world.systems[0].bodies.map((b) => b.name)).toEqual([home.name, `${home.name} copy`, d.world.systems[0].bodies[2].name]);
    expect(copy.moons.length).toBe(2);
    expect(copy.moons[0].id).not.toBe(home.moons[0].id);
    expect({ ...copy, id: '', name: '', moons: [] }).toEqual({ ...home, id: '', name: '', moons: [] });
    const ids = listBodies(d.world).map((r) => r.body.id);
    expect(new Set(ids).size).toBe(ids.length);
    const s = duplicateNode(w, w.systems[0].id);
    expect(s.world.systems.length).toBe(3);
    expect(s.world.systems[1].id).toBe(s.id);
    expect(s.world.systems[1].bodies.length).toBe(2);
    const ids2 = listBodies(s.world).map((r) => r.body.id);
    expect(new Set(ids2).size).toBe(ids2.length);
    expect(duplicateNode(w, 'missing').id).toBeNull();
  });
  it('reorders among siblings only', () => {
    const w = bigWorld();
    const [a, m1, m2] = listBodies(w).map((r) => r.body);
    expect(canMove(w, m1.id, -1)).toBe(false);
    expect(canMove(w, m1.id, 1)).toBe(true);
    expect(moveNode(w, m1.id, -1)).toBe(w);
    const moved = moveNode(w, m1.id, 1);
    expect(findBody(moved, a.id)!.body.moons.map((m) => m.id)).toEqual([m2.id, m1.id]);
    expect(moveNode(w, a.id, 1).systems[0].bodies[1].id).toBe(a.id);
    expect(moveNode(w, w.systems[0].id, 1).systems[1].id).toBe(w.systems[0].id);
    expect(canMove(w, w.planes[0].id, 1)).toBe(false);
  });
  it('deletes with what is under it, fixes the open map and the portals, and never deletes the last body', () => {
    const w = bigWorld();
    const [a, m1] = listBodies(w).map((r) => r.body);
    // Deleting a planet takes its moons and the portal that led to it.
    const gone = deleteNode(selectBody(w, m1.id), a.id);
    expect(listBodies(gone).length).toBe(3);
    expect(gone.portals).toEqual([]);
    expect(findBody(gone, gone.current)).not.toBeNull();
    // Deleting the open moon opens its planet.
    expect(deleteNode(selectBody(w, m1.id), m1.id).current).toBe(a.id);
    // Deleting a plane takes its portals; deleting something else leaves the open map alone.
    expect(deleteNode(w, w.planes[0].id).portals).toEqual([]);
    expect(deleteNode(w, m1.id).current).toBe(w.current);
    expect(deleteNode(w, w.systems[1].id).systems.length).toBe(1);
    const one = newWorld();
    expect(canDelete(one, one.current)).toBe(false);
    expect(canDelete(one, one.systems[0].id)).toBe(false);
    expect(deleteNode(one, one.current)).toBe(one);
    expect(deleteNode(one, one.systems[0].id)).toBe(one);
    // With a plane as well, the only system can go.
    const withPlane = addPlane(one, 2).world;
    expect(listBodies(deleteNode(withPlane, one.systems[0].id)).length).toBe(1);
  });
});

import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, FORMAT_VERSION, GENERATOR_VERSION, MASKS, MAX_IMAGES, MAX_LAYERS, MAX_SEA, PRESETS, PackedImage, PackedPicture, WorldFileError,
  greyFromUrl, greyToUrl, insertLayer, makeLayer, moveLayer, removeLayer, addMoon, addPlane, addPlanet, addPortal, addSystem,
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
    expect(b.sea).toBe(MAX_SEA);
    expect(b.cells).toBe(2000);
    expect(b.stack.length).toBe(MAX_LAYERS);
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
          { id: 'x' },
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
    expect(climateInputs(b)).toEqual({ tilt: 0.4, temp: b.temp, flat: 0, bands: 6, dry: 0, swing: 0, harsh: 0 });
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

describe('layer toolkit in the world file', () => {
  const fileWith = (stack: unknown[]) => JSON.stringify({ format: 'fantasim', formatVersion: 1, systems: [{ bodies: [{ stack }] }] });
  const grey = (w: number, h: number) => ({ kind: 'height', w, h, url: greyToUrl(Uint8Array.from({ length: w * h }, (_, i) => (i * 37) % 256)) });

  it('gives a layer from an older file the plain defaults', () => {
    const l = currentBody(parseWorld(fileWith([{ name: 'Old', type: 'ridged', op: 0.4 }]))).stack[0];
    expect(l).toEqual(makeLayer({ name: 'Old', type: 'ridged', op: 0.4 }));
    expect(l.role).toBe('height');
    expect(l.image).toBe(null);
    expect(l.maskLayer).toBe(-1);
  });
  it('clamps and drops bad values in the new fields', () => {
    const b = currentBody(parseWorld(fileWith([
      { role: 'sideways', reach: 'far', blend: 'hardlight', type: 'radial', gLon: 999, gLat: -999, gRadius: 0, colourBy: 'smell', colourBlend: 'burn', c1: 'red', c2: '#12345', c3: '#ABCDEF', mid: 'yes', shade: 0, maskInv: 1 },
      { role: 'colour', solo: true, colourBy: 'moisture', colourBlend: 'overlay', c1: '#102030' },
    ])));
    const [x, y] = b.stack;
    expect(x.role).toBe('height');
    expect(x.reach).toBe('all');
    expect(x.blend).toBe('hardlight');
    expect(x.type).toBe('radial');
    expect([x.gLon, x.gLat, x.gRadius]).toEqual([180, -90, 1]);
    expect(x.colourBy).toBe('height');
    expect(x.colourBlend).toBe('normal');
    expect(x.c1).toBe(makeLayer().c1);
    expect(x.c2).toBe(makeLayer().c2);
    expect(x.c3).toBe('#abcdef');
    expect(x.mid).toBe(false);
    expect(x.shade).toBe(false);
    expect(x.maskInv).toBe(false);
    expect(y.role).toBe('colour');
    expect(y.solo).toBe(false); // a colour layer has no solo
    expect(y.colourBy).toBe('moisture');
    expect(y.c1).toBe('#102030');
  });
  it('keeps a layer mask only when it points at another layer that is there', () => {
    const b = currentBody(parseWorld(fileWith([
      { mask: 'layer', maskLayer: 1 },
      { mask: 'layer', maskLayer: 1 }, // itself
      { mask: 'layer', maskLayer: 7 }, // not there
      { mask: 'layer' }, // none named
      { mask: 'north', maskLayer: 2 }, // not a layer mask: the number is cleared
    ])));
    expect(b.stack.map((l) => [l.mask, l.maskLayer])).toEqual([['layer', 1], ['none', -1], ['none', -1], ['none', -1], ['north', -1]]);
  });
  it('keeps layer masks on the same layer through moves, removals and insertions', () => {
    const names = (s: ReturnType<typeof makeLayer>[]) => s.map((l) => l.name + (l.mask === 'layer' ? '>' + s[l.maskLayer].name : ''));
    const stack = [makeLayer({ name: 'a' }), makeLayer({ name: 'b', mask: 'layer', maskLayer: 0 }), makeLayer({ name: 'c', mask: 'layer', maskLayer: 1 })];
    expect(names(moveLayer(stack, 0, 1))).toEqual(['b>a', 'a', 'c>b']);
    expect(names(moveLayer(stack, 2, -1))).toEqual(['a', 'c>b', 'b>a']);
    expect(moveLayer(stack, 0, -1)).toBe(stack);
    expect(names(insertLayer(stack, 0, makeLayer({ name: 'n' })))).toEqual(['n', 'a', 'b>a', 'c>b']);
    expect(names(removeLayer(stack, 0))).toEqual(['b', 'c>b']);
    expect(removeLayer(stack, 0)[0].mask).toBe('none');
    const full = Array.from({ length: MAX_LAYERS }, () => makeLayer());
    expect(insertLayer(full, 0, makeLayer())).toBe(full);
  });
  it('round-trips grey pixels through the data URL', () => {
    const data = Uint8Array.from({ length: 70000 }, (_, i) => (i * 7919) % 256);
    const back = greyFromUrl({ kind: 'height', w: 350, h: 200, url: greyToUrl(data) });
    expect(back && Array.from(back)).toEqual(Array.from(data));
    expect(greyFromUrl({ kind: 'height', w: 351, h: 200, url: greyToUrl(data) })).toBe(null);
  });
  it('keeps a picture only when it is sound, small enough and of the kind the layer uses', () => {
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const b = currentBody(parseWorld(fileWith([
      { type: 'image', image: grey(8, 4) },
      { type: 'image', image: { ...grey(8, 4), w: 9 } }, // size does not fit the data
      { type: 'image', image: { ...grey(8, 4), w: 4096, h: 2048 } }, // too big
      { type: 'fbm', image: grey(8, 4) }, // not an image layer
      { role: 'colour', colourBy: 'image', image: { kind: 'colour', w: 2048, h: 1024, url: png } },
      { role: 'colour', colourBy: 'image', image: { kind: 'colour', w: 4096, h: 1024, url: png } }, // too big
      { role: 'colour', colourBy: 'image', image: { kind: 'colour', w: 16, h: 8, url: 'javascript:alert(1)' } },
      { role: 'colour', colourBy: 'image', image: grey(8, 4) }, // wrong kind
      { type: 'image', image: { kind: 'height', w: 8, h: 4, url: 'data:application/octet-stream;base64,' + '!'.repeat(44) } },
    ])));
    expect(b.stack.map((l) => l.image !== null)).toEqual([true, false, false, false, true, false, false, false, false]);
    const again = currentBody(parseWorld(serializeWorld(parseWorld(fileWith([{ type: 'image', image: grey(8, 4) }])))));
    expect(again.stack[0].image).toEqual(grey(8, 4));
  });
  it('packs roles, masks, gradients, colours and pictures', () => {
    const body = newBody('Continents', 5);
    const image = grey(8, 4) as never;
    body.stack = [
      makeLayer({ role: 'distort', reach: 'next', op: 0.5 }),
      makeLayer({ type: 'radial', gLon: 90, gLat: 0, gRadius: 90, mask: 'layer', maskLayer: 0, maskInv: true }),
      makeLayer({ type: 'image', image }),
      makeLayer({ type: 'image', image }),
      makeLayer({ role: 'colour', colourBy: 'image', image: { kind: 'colour', w: 2, h: 1, url: 'data:image/png;base64,AAAA' } }),
      makeLayer({ role: 'colour', colourBy: 'pattern', colourBlend: 'screen', c1: '#ff0000', c2: '#00ff00', c3: '#0000ff', mid: false, shade: false, mute: true }),
    ];
    const P = packStack(body);
    expect(P.n).toBe(6);
    expect(Array.from(P.d.slice(0, 4))).toEqual([1, 0, 2 + 4, 0]);
    expect(Array.from(P.d.slice(4, 8))).toEqual([0, 0, 1 + 4, 0]);
    expect(P.c[4 + 1]).toBe(6);
    expect(P.e[4]).toBeCloseTo(0, 6);
    expect(P.e[4 + 1]).toBeCloseTo(1, 6);
    expect(P.e[4 + 3]).toBeCloseTo(Math.PI / 2, 6);
    // Two layers with one picture share a place; the colour picture takes the next.
    expect(P.d[2 * 4 + 3]).toBe(1);
    expect(P.d[3 * 4 + 3]).toBe(1);
    expect(P.d[4 * 4 + 3]).toBe(2);
    expect(P.images.length).toBe(2);
    expect(P.images[0]).toBeInstanceOf(PackedImage);
    expect(P.images[1]).toBeInstanceOf(PackedPicture);
    expect(P.colours).toBe(1); // the muted colour layer does not count
    expect(Array.from(P.k1.slice(20, 24))).toEqual([1, 0, 0, 1]);
    expect(Array.from(P.k2.slice(20, 24))).toEqual([0, 1, 0, 2]);
    expect(Array.from(P.k3.slice(20, 24))).toEqual([0, 0, 1, 0]);
    expect(P.d[5 * 4 + 2]).toBe(0);
    // Turned into text, a packed picture is only its short key, so comparing stacks stays cheap.
    expect(JSON.stringify(P.images)).toBe(JSON.stringify(P.images.map((x) => x!.key)));
    expect(JSON.stringify(P).length).toBeLessThan(20000);
  });
  it('packs at most the pictures there are places for, and a broken layer mask as no mask', () => {
    const body = newBody('Continents', 5);
    body.stack = Array.from({ length: MAX_IMAGES + 2 }, (_, i) =>
      makeLayer({ type: 'image', image: { kind: 'height', w: 2, h: 1, url: greyToUrl(Uint8Array.from([i, 255 - i])) } }));
    body.stack.push(makeLayer({ mask: 'layer', maskLayer: 11, maskInv: true }));
    const P = packStack(body);
    expect(P.images.length).toBe(MAX_IMAGES);
    expect(Array.from({ length: MAX_IMAGES + 2 }, (_, i) => P.d[i * 4 + 3])).toEqual([1, 2, 3, 4, 0, 0]);
    const last = (MAX_IMAGES + 2) * 4;
    expect(P.c[last + 1]).toBe(0);
    expect(P.d[last + 2] & 1).toBe(0);
  });
  it('packs a soloed inland mask as no mask, so the layer shows on its own', () => {
    const body = newBody('Continents', 5);
    body.stack = [makeLayer({}), makeLayer({ mask: 'inland', maskInv: true }), makeLayer({ mask: 'north' })];
    const inland = MASKS.indexOf('inland');
    expect(packStack(body).c[4 + 1]).toBe(inland);
    body.stack[1].solo = true;
    body.stack[2].solo = true;
    const P = packStack(body);
    expect(P.c[4 + 1]).toBe(0);
    expect(P.d[4 + 2] & 1).toBe(0); // and it is not turned inside out either
    expect(P.c[8 + 1]).toBe(MASKS.indexOf('north')); // masks that do not read the height stay
    // Another layer's solo does not change an inland layer that is merely switched off by it.
    body.stack[1].solo = false;
    expect(packStack(body).c[4 + 1]).toBe(inland);
  });
  it('switches colour layers off while a layer is soloed', () => {
    const body = newBody('Continents', 5);
    body.stack = [makeLayer({ solo: true }), makeLayer({ role: 'colour' })];
    const P = packStack(body);
    expect(P.a[4 + 2]).toBe(0);
    expect(P.colours).toBe(0);
  });
  it('has presets that pass through a file unchanged and stay within the layer limit', () => {
    for (const name of Object.keys(PRESETS)) {
      const w = newWorld(name, 3);
      expect(PRESETS[name].stack.length).toBeLessThanOrEqual(MAX_LAYERS);
      expect(parseWorld(serializeWorld(w)).systems).toEqual(w.systems);
    }
  });
});

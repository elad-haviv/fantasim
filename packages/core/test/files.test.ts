import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, FORMAT_VERSION, MAX_LAYERS, MAX_NAME, MAX_SEA, WorldFileError, addPortal, cleanName, clipText, currentBody,
  fileNameFor, newWorld, parseWorld, readWorld, renameNode, serializeWorld,
  ANNOTATION_LIMITS, LIMITS, RESERVED_ID, duplicateNode, findBody, greyToUrl, makeLayer, newBody, pictureCount, usedImage, withSuffix,
  type Layer, type LayerImage,
} from '../src';
import rootPackage from '../../../package.json';
import webPackage from '../../../apps/web/package.json';
import corePackage from '../package.json';

const file = (over: Record<string, unknown>) => JSON.stringify({ format: 'fantasim', formatVersion: 0, bodies: [{}], ...over });
const named = (name: string) => fileNameFor({ ...newWorld(), name });
const points = (s: string) => Array.from(s).length;
const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe('app version', () => {
  it('is 0.2.0 for milestone 1b and matches every package', () => {
    expect(APP_VERSION).toBe('0.2.0');
    for (const p of [rootPackage, webPackage, corePackage]) expect(p.version, p.name).toBe(APP_VERSION);
  });
  it('is what a saved file is stamped with, whatever the file said when it was opened', () => {
    const old = parseWorld(file({ app: '0.1.0' }));
    expect(old.app).toBe('0.1.0');
    const saved = JSON.parse(serializeWorld(old));
    expect(saved.app).toBe(APP_VERSION);
    expect(saved.formatVersion).toBe(FORMAT_VERSION);
  });
});

describe('world file validation', () => {
  it('says a file with no valid format version is not a world file, and never that it is newer', () => {
    const bad: unknown[] = [undefined, null, '1', true, -1, -0.5, 0.5, 1.5, [], {}];
    for (const v of bad) {
      const text = file({ formatVersion: v });
      expect(() => parseWorld(text), String(v)).toThrow(WorldFileError);
      expect(() => parseWorld(text), String(v)).toThrow(/not a Fantasim world file.*no valid format version/);
      expect(() => parseWorld(text), String(v)).not.toThrow(/newer/);
    }
    // JSON has no Infinity or NaN, but an overflowing number reads as one.
    for (const v of ['-1e309', '1e309']) {
      expect(() => parseWorld(`{"format":"fantasim","formatVersion":${v},"bodies":[{}]}`), v).toThrow(/no valid format version/);
    }
  });
  it('says only a version above the current one is from a newer Fantasim', () => {
    expect(() => parseWorld(file({ formatVersion: FORMAT_VERSION + 1 }))).toThrow(/newer Fantasim \(file format 2\)/);
    expect(() => parseWorld(file({ formatVersion: 0 }))).not.toThrow();
    expect(() => parseWorld(serializeWorld(newWorld()))).not.toThrow();
  });
  it('rejects entries that are not objects instead of making defaults of them', () => {
    for (const v of [null, 123, 'str', [], true]) {
      expect(() => parseWorld(file({ bodies: [v] })), 'body ' + JSON.stringify(v)).toThrow(/damaged: planet 1 /);
      expect(() => parseWorld(file({ bodies: [{ stack: [{}, v] }] })), 'layer ' + JSON.stringify(v)).toThrow(/damaged: layer 2 /);
      expect(() => parseWorld(file({ bodies: [{ moons: [v] }] })), 'moon ' + JSON.stringify(v)).toThrow(/damaged: moon 1 /);
      expect(() => parseWorld(file({ formatVersion: 1, systems: [v] })), 'system ' + JSON.stringify(v)).toThrow(/damaged: system 1 /);
      expect(() => parseWorld(file({ formatVersion: 1, systems: [{ bodies: [{}, v] }] })), 'planet ' + JSON.stringify(v)).toThrow(/damaged: planet 2 /);
      expect(() => parseWorld(file({ formatVersion: 1, systems: [{ bodies: [{}] }], planes: [v] })), 'plane ' + JSON.stringify(v)).toThrow(/damaged: plane 1 /);
    }
    expect(() => parseWorld(file({ bodies: [null] }))).toThrow(WorldFileError);
    expect(() => parseWorld('[]')).toThrow(/not a Fantasim world/);
    // An empty object is still a layer or a planet with every setting left at its default.
    expect(currentBody(parseWorld(file({ bodies: [{ stack: [{}] }] }))).stack.length).toBe(1);
  });
  it('warns when layers past the limit are left out', () => {
    const one = readWorld(file({ bodies: [{ stack: Array(15).fill({}) }] }));
    expect(currentBody(one.world).stack.length).toBe(MAX_LAYERS);
    expect(one.warnings).toEqual([`It had 15 layers; Fantasim keeps the first ${MAX_LAYERS}.`]);
    const two = readWorld(file({ bodies: [{ name: 'Aldo', stack: Array(13).fill({}) }, { stack: Array(MAX_LAYERS).fill({}) }] }));
    expect(two.warnings).toEqual([`“Aldo” had 13 layers; Fantasim keeps the first ${MAX_LAYERS}.`]);
    expect(readWorld(serializeWorld(newWorld())).warnings).toEqual([]);
  });
  it('reads a file that starts with a byte order mark', () => {
    const w = newWorld('Archipelago', 7);
    expect(parseWorld('﻿' + serializeWorld(w)).systems).toEqual(w.systems);
  });
  it('keeps the sea below the top of the height range', () => {
    expect(currentBody(parseWorld(file({ bodies: [{ sea: 1 }] }))).sea).toBe(MAX_SEA);
    expect(currentBody(parseWorld(file({ bodies: [{ sea: 7 }] }))).sea).toBe(MAX_SEA);
    expect(currentBody(parseWorld(file({ bodies: [{ sea: 0.63 }] }))).sea).toBe(0.63);
    expect(MAX_SEA).toBeLessThan(1);
  });
});

describe('names', () => {
  it('keeps letters and digits of any script in the file name', () => {
    expect(named('העולם של אלד')).toBe('העולם-של-אלד.fantasim');
    expect(named('ארץ התיכונה 2')).toBe('ארץ-התיכונה-2.fantasim');
    expect(named('Ærø & Öland')).toBe('ærø-öland.fantasim');
    expect(named('中つ国')).toBe('中つ国.fantasim');
    expect(named('The Orrery of Nine Lamps!')).toBe('the-orrery-of-nine-lamps.fantasim');
  });
  it('turns a run of anything else into one dash and trims the ends', () => {
    expect(named('  a / b \\ c:d*e?"f<g>h|i  ')).toBe('a-b-c-d-e-f-g-h-i.fantasim');
    expect(named('..\\..//etc')).toBe('etc.fantasim');
    expect(named('🌍 Terra 🌍')).toBe('terra.fantasim');
  });
  it('falls back to "world" when nothing is left', () => {
    for (const n of ['', '   ', '!!!', '🌍', '́']) expect(named(n), JSON.stringify(n)).toBe('world.fantasim');
  });
  it('caps the file name at 80 characters without splitting a character', () => {
    expect(named('a'.repeat(260))).toBe('a'.repeat(80) + '.fantasim');
    // A letter outside the basic plane is two UTF-16 units: the cut falls before it or after it, never inside.
    const wide = named('a'.repeat(79) + '𠀀𠀀');
    expect(wide).toBe('a'.repeat(79) + '𠀀.fantasim');
    expect(loneSurrogate.test(wide)).toBe(false);
    expect(loneSurrogate.test(named('𠀀'.repeat(200)))).toBe(false);
    expect(points(named('𠀀'.repeat(200)))).toBe(80 + '.fantasim'.length);
    // A combining mark stays with its letter: both are kept or both go.
    expect(named('a'.repeat(79) + 'é̂')).toBe('a'.repeat(79) + '.fantasim');
    expect(named('a'.repeat(78) + 'שׁ' + 'b')).toBe('a'.repeat(78) + 'שׁ.fantasim');
    // No dash is left dangling at the cut.
    expect(named('a'.repeat(79) + ' b')).toBe('a'.repeat(79) + '.fantasim');
  });
  it('cuts text by characters, keeping an emoji at the cut whole', () => {
    expect(clipText('ab🌍cd', 3)).toBe('ab🌍');
    expect(clipText('ab🌍cd', 2)).toBe('ab');
    expect(clipText('👨‍👩‍👧x', 2)).toBe(''); // one family, five code points: all or nothing
    expect(clipText('éé', 3)).toBe('é');
    expect(clipText('plain', 99)).toBe('plain');
  });
  it('caps a name at 200 characters, not 200 UTF-16 units, when a file is read', () => {
    const w = parseWorld(file({ name: 'x'.repeat(199) + '🌍🌍', bodies: [{ name: '🌍'.repeat(260) }] }));
    expect(w.name).toBe('x'.repeat(199) + '🌍');
    expect(loneSurrogate.test(w.name)).toBe(false);
    expect(points(currentBody(w).name)).toBe(MAX_NAME);
    expect(currentBody(w).name.length).toBe(2 * MAX_NAME);
  });
  it('trims names, and treats a blank name like an empty one', () => {
    for (const blank of ['', '   ', '\t\n', ' ']) {
      const w = parseWorld(file({ name: blank, bodies: [{ name: blank, stack: [{ name: blank }] }] }));
      expect(w.name, JSON.stringify(blank)).toBe('Untitled world');
      expect(currentBody(w).name).toBe('Planet 1');
      expect(currentBody(w).stack[0].name).toBe('Layer');
    }
    expect(parseWorld(file({ name: '  Middle  Earth ' })).name).toBe('Middle  Earth');
    expect(cleanName(12, 'x')).toBe('x');
    expect(cleanName('העולם של אלד', 'x')).toBe('העולם של אלד');
  });
  it('keeps a typed name within the limit and does not keep a blank one', () => {
    const w = newWorld();
    const id = currentBody(w).id;
    expect(currentBody(renameNode(w, id, '   ')).name).toBe(currentBody(w).name);
    expect(currentBody(renameNode(w, id, 'Aldo ')).name).toBe('Aldo '); // a space can be typed on the way to the next word
    expect(points(currentBody(renameNode(w, id, '🌍'.repeat(300))).name)).toBe(MAX_NAME);
    const plane = parseWorld(file({ formatVersion: 1, systems: [{ bodies: [{ id: 'p' }] }], planes: [{ id: 'q' }] }));
    expect(addPortal(plane, 'q', 'p', '   ').world.portals[0].name).toBe('Portal');
  });
});

describe('pictures in the world file', () => {
  const grey = (w: number, h: number, fill = 128): LayerImage => ({ kind: 'height', w, h, url: greyToUrl(new Uint8Array(w * h).fill(fill)) });
  const fileOf = (stack: unknown[]) => JSON.stringify({ format: 'fantasim', formatVersion: 1, systems: [{ bodies: [{ name: 'Veseth', stack }] }] });
  const heightMap = (image: LayerImage | null, over: Partial<Layer> = {}) => makeLayer({ name: 'Height map', type: 'image', image, ...over });

  it('counts a picture once however many layers share it, before and after saving and opening', () => {
    const image = grey(8, 4);
    const body = { ...newBody('Continents', 1), stack: [heightMap(image), heightMap(image), heightMap(image), heightMap(image)] };
    expect(pictureCount(body.stack)).toBe(1);
    const world = { ...newWorld('Continents', 1) };
    world.systems = [{ ...world.systems[0], bodies: [{ ...body, id: world.current }] }];
    const again = parseWorld(serializeWorld(world));
    const stack = currentBody(again).stack;
    expect(stack.every((l) => l.image !== null)).toBe(true);
    expect(pictureCount(stack)).toBe(1);
    // Equal copies count once too, and the layers share one object again.
    expect(pictureCount(stack.map((l) => ({ ...l, image: { ...l.image! } })))).toBe(1);
    expect(new Set(stack.map((l) => l.image)).size).toBe(1);
    expect(pictureCount([...stack, heightMap(grey(8, 4, 7))])).toBe(2);
  });
  it('does not count, and does not save, a picture the layer no longer uses', () => {
    const image = grey(8, 4);
    const colourPicture: LayerImage = { kind: 'colour', w: 2, h: 1, url: 'data:image/png;base64,iVBORw0KGgo=' };
    const stack = [
      heightMap(image, { type: 'fbm' }),
      makeLayer({ role: 'colour', colourBy: 'solid', image: colourPicture }),
      makeLayer({ role: 'colour', colourBy: 'image', image: colourPicture, name: 'Kept' }),
    ];
    expect(pictureCount(stack)).toBe(1);
    expect(usedImage(stack[0])).toBeNull();
    const world = newWorld('Continents', 1);
    const body = currentBody(world);
    const withMoon = { ...body, stack, moons: [{ ...newBody('Ice moon', 2), id: 'm', kind: 'moon' as const, stack: [heightMap(image, { type: 'ridged' })] }] };
    const text = serializeWorld({ ...world, systems: [{ ...world.systems[0], bodies: [withMoon] }] });
    expect(text.includes(image.url)).toBe(false);
    expect(text.split(colourPicture.url).length - 1).toBe(1);
    // The world in hand keeps it, so switching back in the same sitting still finds the picture.
    expect(stack[0].image).toBe(image);
    // Saving again after opening gives the same size.
    expect(serializeWorld(parseWorld(text), new Date(0)).length).toBe(serializeWorld(parseWorld(serializeWorld(parseWorld(text))), new Date(0)).length);
  });
  it('turns away a height image whose bytes do not fill its size, though the text is the right length', () => {
    // Eight characters without padding decode to six bytes, not the four of a 2 by 2 picture.
    const six = 'data:application/octet-stream;base64,AAAAAAAA';
    const { world, warnings } = readWorld(fileOf([{ name: 'Bad one', type: 'image', image: { kind: 'height', w: 2, h: 2, url: six } }]));
    expect(currentBody(world).stack[0].image).toBeNull();
    expect(warnings.join(' ')).toMatch(/picture of the layer “Bad one” could not be read/);
    const good = readWorld(fileOf([{ type: 'image', image: grey(2, 2) }]));
    expect(currentBody(good.world).stack[0].image).not.toBeNull();
    expect(good.warnings).toEqual([]);
  });
  it('says so when a body has more different pictures than it can show', () => {
    const stack = Array.from({ length: 6 }, (_, i) => ({ type: 'image', image: grey(2, 2, i * 20) }));
    const { warnings } = readWorld(fileOf(stack));
    expect(warnings.join(' ')).toMatch(/uses 6 different pictures; a body can show 4/);
  });
});

describe('what a file is told about when it is opened', () => {
  const body = (over: object = {}) => ({ stack: [], ...over });
  const file = (over: object) => JSON.stringify({ format: 'fantasim', formatVersion: 1, systems: [{ bodies: [body()] }], ...over });
  it('reports every list that was longer than the app keeps', () => {
    const many = (n: number, of: () => unknown) => Array.from({ length: n }, of);
    const points = many(ANNOTATION_LIMITS.points + 5, () => [1, 2]);
    const { world, warnings } = readWorld(
      file({
        systems: [
          ...many(LIMITS.systems, () => ({ bodies: [] })),
          {
            bodies: [
              body({
                moons: many(LIMITS.moons + 3, () => body()),
                annotations: { items: [{ kind: 'path', points }, { kind: 'marker', tags: many(40, () => Math.random().toString(36)) }] },
              }),
            ],
          },
        ],
        planes: many(LIMITS.planes + 1, () => body()),
      }),
    );
    const all = warnings.join(' ');
    expect(world.systems.length).toBe(LIMITS.systems);
    expect(all).toMatch(/had 65 star systems; Fantasim keeps the first 64/);
    expect(all).toMatch(/had 33 planes; Fantasim keeps the first 32/);
    // The system with the moons and the marks was the 65th, so nothing is said of what it held.
    expect(all).not.toMatch(/moons|corners|tags/);
    const second = readWorld(file({ systems: [{ bodies: [body({ name: 'Veseth', moons: many(LIMITS.moons + 3, () => body()), annotations: { items: [{ kind: 'path', points }, { kind: 'marker', tags: many(40, (() => { let n = 0; return () => `t${n++}`; })()) }] } })] }] }));
    const said = second.warnings.join(' ');
    expect(said).toMatch(/had 19 moons of “Veseth”; Fantasim keeps the first 16/);
    expect(said).toMatch(/A path or zone had more than 500 corners/);
    expect(said).toMatch(/A mark had more than 16 tags/);
    expect(readWorld(file({})).warnings).toEqual([]);
  });
  it('calls an empty file empty, since a world of planes alone is a world', () => {
    expect(() => readWorld(file({ systems: [{ bodies: [] }], planes: [] }))).toThrow(/empty: it has no planets, moons or planes/);
    expect(readWorld(file({ systems: [], planes: [body()] })).world.planes.length).toBe(1);
  });
  it('cuts long text between characters, never inside one', () => {
    const family = '👨‍👩‍👧‍👦';
    const { world } = readWorld(file({ systems: [{ bodies: [body({ note: 'x'.repeat(1999) + family, annotations: { items: [{ kind: 'marker', name: 'n'.repeat(119) + family, tags: ['t'.repeat(39) + family] }] } })] }] }));
    const b = currentBody(world);
    expect(b.note).toBe('x'.repeat(1999));
    const mark = b.annotations!.items[0];
    expect(mark.kind === 'marker' && mark.name).toBe('n'.repeat(119));
    expect(mark.kind === 'marker' && mark.tags).toEqual(['t'.repeat(39)]);
  });
  it('keeps a copy’s name, and a new system’s, inside the limit', () => {
    const long = 'é'.repeat(MAX_NAME);
    expect(Array.from(withSuffix(long, ' copy')).length).toBe(MAX_NAME);
    expect(withSuffix(long, ' copy').endsWith(' copy')).toBe(true);
    expect(withSuffix('Veseth', ' copy')).toBe('Veseth copy');
    let world = newWorld('Continents', 1);
    world = renameNode(world, world.current, long);
    const copy = duplicateNode(world, world.current);
    const name = findBody(copy.world, copy.id!)!.body.name;
    expect(parseWorld(serializeWorld(copy.world)).systems[0].bodies.map((b) => b.name)).toContain(name);
    expect(name.endsWith(' copy')).toBe(true);
  });
});

describe('ids the app keeps for itself', () => {
  it('leaves "world" and "planes" alone, and gives another id to one that starts with the reserved mark, keeping what pointed at it', () => {
    const text = JSON.stringify({
      format: 'fantasim', formatVersion: 1, current: '@planes',
      systems: [{ id: 'world', bodies: [{ id: 'planes', stack: [] }, { id: '@world', stack: [] }] }],
      planes: [{ id: '@planes', stack: [] }],
      portals: [{ id: 'p', plane: '@planes', to: '@world' }],
    });
    const world = parseWorld(text);
    const ids = [world.systems[0].id, ...world.systems[0].bodies.map((b) => b.id), world.planes[0].id];
    expect(ids.slice(0, 2)).toEqual(['world', 'planes']);
    expect(ids.every((id) => !id.startsWith(RESERVED_ID))).toBe(true);
    expect(new Set(ids).size).toBe(4);
    expect(world.current).toBe(world.planes[0].id);
    expect(world.portals).toEqual([{ id: 'p', name: 'Portal', plane: world.planes[0].id, to: world.systems[0].bodies[1].id }]);
  });
});

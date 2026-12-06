import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, FORMAT_VERSION, MAX_LAYERS, MAX_NAME, MAX_SEA, WorldFileError, addPortal, cleanName, clipText, currentBody,
  fileNameFor, newWorld, parseWorld, readWorld, renameNode, serializeWorld,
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

import { describe, expect, it } from 'vitest';
import {
  LORE_LIMITS, addFolder, addLoreImage, addNote, blankRecord, cleanLore, deleteFolder, emptyLore, folderWithin, isBlank, loreKey, loreOf, moveFolder,
  newWorld, pictureReadable, readWorld, removeLoreImage, renameFolder, serializeWorld, withLore, withRecord, withoutRecord, type Lore,
} from '../src';

const NOW = '2026-01-01T00:00:00.000Z';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const fileWith = (lore: unknown) => JSON.stringify({ ...JSON.parse(serializeWorld(newWorld())), lore });

describe('the lore section of a world file', () => {
  it('is absent from a new world and reads as empty', () => {
    const w = newWorld();
    expect(w.lore).toBeUndefined();
    expect(loreOf(w)).toEqual(emptyLore());
  });

  it('opens files from before the encyclopaedia as they were, with no lore and no warning', () => {
    const { world, warnings } = readWorld(serializeWorld(newWorld()));
    expect(world.lore).toBeUndefined();
    expect(warnings).toEqual([]);
  });

  it('keeps articles, tags, fields, folders and pictures through a save and an open', () => {
    let lore: Lore = emptyLore();
    const f = addFolder(lore, 'Orders', null, 1)!;
    lore = f.lore;
    const pic = addLoreImage(lore, { name: 'arms.png', w: 10, h: 12, url: PNG }, 2)!;
    lore = pic.lore;
    const note = addNote(lore, 'The Grey Order', NOW, f.id, 3)!;
    lore = withRecord(note.lore, note.id, blankRecord(note.id, '', NOW), { text: 'Founded by [[Asha]].', tags: ['order', 'secret'], fields: { Founded: '120' }, images: [pic.id] }, NOW)!;
    const key = loreKey('s:12:40', 'planet-1');
    lore = withRecord(lore, key, blankRecord('s:12:40', 'Aren', NOW, 'planet-1'), { text: 'A river town.' }, NOW)!;
    const world = withLore(newWorld(), lore);
    const back = readWorld(serializeWorld(world));
    expect(back.warnings).toEqual([]);
    expect(back.world.lore).toEqual(lore);
    expect(back.world.lore!.entries[key].body).toBe('planet-1');
  });

  it('cuts text, tags and fields to their limits and drops what cannot be read, with plain warnings', () => {
    const raw = {
      entries: {
        a: { id: 'note:a', title: 'x'.repeat(500), text: 'y'.repeat(LORE_LIMITS.text + 10), tags: ['One', 'one', ' ', 5, 'Two  words'], fields: { ' Born ': 12, Bad: {}, '': 'z' }, images: ['nope'], folder: 'gone' },
        b: 'not a record',
        c: { title: 'no id' },
      },
      folders: [{ id: 'f1', name: '', parent: 'f2' }, { id: 'f2', name: 'B', parent: 'f1' }, { id: 'f1', name: 'again' }],
      images: { i1: { id: 'i1', name: 'bad', w: 10, h: 10, url: 'javascript:alert(1)' }, i2: { id: 'i2', name: 'big', w: 5000, h: 10, url: PNG } },
    };
    const { world, warnings } = readWorld(fileWith(raw));
    const lore = world.lore!;
    const a = lore.entries['note:a'];
    expect(Array.from(a.title).length).toBe(LORE_LIMITS.title);
    expect(a.text.length).toBe(LORE_LIMITS.text);
    expect(a.tags).toEqual(['One', 'Two words']);
    expect(a.fields).toEqual({ Born: '12' });
    expect(a.images).toEqual([]);
    expect(a.folder).toBeNull();
    expect(Object.keys(lore.entries)).toEqual(['note:a']);
    expect(lore.images).toEqual({});
    // A circle of folders is broken: at least one of them is at the top.
    expect(lore.folders.length).toBe(2);
    expect(lore.folders.some((f) => f.parent === null)).toBe(true);
    expect(lore.folders.find((f) => f.id === 'f1')!.name).toBe('Folder');
    expect(warnings.join(' ')).toMatch(/parts of the encyclopaedia could not be read/);
    expect(warnings.join(' ')).toMatch(/2 pictures in the encyclopaedia could not be read/);
  });

  it('keeps no more entries than the cap, and says so', () => {
    const entries: Record<string, unknown> = {};
    for (let i = 0; i < LORE_LIMITS.entries + 3; i++) entries['note:' + i] = { id: 'note:' + i, title: 'N' + i };
    const { world, warnings } = readWorld(fileWith({ entries }));
    expect(Object.keys(world.lore!.entries).length).toBe(LORE_LIMITS.entries);
    expect(warnings).toContain(`The file had ${LORE_LIMITS.entries + 3} entries in the encyclopaedia; Fantasim keeps the first ${LORE_LIMITS.entries}.`);
  });

  it('refuses a picture whose base64 holds no picture, with the bad-picture warning (#104)', () => {
    const raw = {
      entries: { n: { id: 'note:n', title: 'N', images: ['bad', 'cut', 'good'] } },
      images: {
        bad: { id: 'bad', name: 'bad', w: 64, h: 64, url: 'data:image/png;base64,AAAA' },
        cut: { id: 'cut', name: 'cut', w: 64, h: 64, url: 'data:image/png;base64,iVBORw0KGgo=AAAA' },
        good: { id: 'good', name: 'good', w: 1, h: 1, url: PNG },
      },
    };
    const { world, warnings } = readWorld(fileWith(raw));
    expect(Object.keys(world.lore!.images)).toEqual(['good']);
    expect(world.lore!.entries['note:n'].images).toEqual(['good']);
    expect(warnings).toContain('2 pictures in the encyclopaedia could not be read and were left out.');
  });

  it('knows a picture that can be shown', () => {
    expect(pictureReadable(PNG)).toBe(true);
    expect(pictureReadable('data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAg=')).toBe(true);
    expect(pictureReadable('data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=')).toBe(true);
    expect(pictureReadable('data:image/png;base64,AAAA')).toBe(false);
    expect(pictureReadable('data:image/png;base64,AAAAAAAAAAAAAAAAAAAAAAAA')).toBe(false);
    expect(pictureReadable(PNG.slice(0, -2) + '=A')).toBe(false);
    expect(addLoreImage(emptyLore(), { name: 'x', w: 64, h: 64, url: 'data:image/png;base64,AAAA' })).toBeNull();
  });

  it('treats a lore section that is not an object as empty', () => {
    for (const v of [null, 3, 'text', []]) expect(cleanLore(v)).toEqual(emptyLore());
  });
});

describe('editing lore', () => {
  it('makes a record on the first change and stamps it', () => {
    const lore = withRecord(emptyLore(), 'st:1:2', blankRecord('st:1:2', 'Aren', NOW), { tags: ['realm'] }, '2026-02-02T00:00:00.000Z')!;
    expect(lore.entries['st:1:2'].tags).toEqual(['realm']);
    expect(lore.entries['st:1:2'].created).toBe(NOW);
    expect(lore.entries['st:1:2'].modified).toBe('2026-02-02T00:00:00.000Z');
  });

  it('moves, renames and deletes folders without losing entries', () => {
    let lore = emptyLore();
    const a = addFolder(lore, 'A', null, 1)!;
    const b = addFolder(a.lore, 'B', a.id, 2)!;
    lore = b.lore;
    const n = addNote(lore, 'Note', NOW, b.id, 3)!;
    lore = n.lore;
    expect(folderWithin(lore, b.id, a.id)).toBe(true);
    // A folder cannot go inside itself or one of its own.
    expect(moveFolder(lore, a.id, b.id)).toBe(lore);
    lore = renameFolder(lore, a.id, '  Places ');
    expect(lore.folders.find((f) => f.id === a.id)!.name).toBe('Places');
    lore = deleteFolder(lore, b.id);
    expect(lore.entries[n.id].folder).toBe(a.id);
    expect(lore.folders.map((f) => f.id)).toEqual([a.id]);
  });

  it('lets go of a picture nothing uses', () => {
    let lore = emptyLore();
    const p = addLoreImage(lore, { name: 'x', w: 1, h: 1, url: PNG }, 1)!;
    lore = withRecord(p.lore, 'note:x', blankRecord('note:x', 'X', NOW), { images: [p.id] }, NOW)!;
    expect(Object.keys(lore.images)).toEqual([p.id]);
    const without = removeLoreImage(lore, 'note:x', p.id, NOW);
    expect(without.images).toEqual({});
    expect(withoutRecord(lore, 'note:x').images).toEqual({});
    expect(addLoreImage(lore, { name: 'x', w: 1, h: 1, url: 'data:text/html,hi' })).toBeNull();
  });

  it('knows a record with nothing written in it', () => {
    expect(isBlank(blankRecord('s:1:1', 'A', NOW))).toBe(true);
    expect(isBlank({ ...blankRecord('s:1:1', 'A', NOW), tags: ['x'] })).toBe(false);
    expect(isBlank(blankRecord('note:1', 'A', NOW))).toBe(false);
  });
});

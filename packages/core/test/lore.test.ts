import { describe, expect, it } from 'vitest';
import {
  LORE_LIMITS, addFolder, freeFolderName, addLoreImage, addNote, blankRecord, cleanLore, deleteFolder, emptyLore, folderWithin, isBlank, loreKey, loreOf, moveFolder,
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

  it('says when a whole part of the lore could not be read (#102)', () => {
    expect(readWorld(fileWith('a string')).warnings).toContain('The encyclopaedia in the file could not be read and was left out.');
    const { world, warnings } = readWorld(fileWith({ entries: { n: { id: 'note:n', title: 'Kept' } }, folders: 'a string', images: [1] }));
    expect(Object.keys(world.lore!.entries)).toEqual(['note:n']);
    expect(warnings).toContain('The folders of the encyclopaedia could not be read and were left out.');
    expect(warnings).toContain('The pictures of the encyclopaedia could not be read and were left out.');
    expect(readWorld(fileWith({ entries: [] })).warnings).toContain('The entries of the encyclopaedia could not be read and were left out.');
    // A file with no lore, or an empty one, says nothing.
    expect(readWorld(fileWith({})).warnings).toEqual([]);
  });

  it('says when an entry is cut to its limits, and lets go of pictures only the cut part used (#102)', () => {
    const images: Record<string, unknown> = {};
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      ids.push('p' + i);
      images['p' + i] = { id: 'p' + i, name: 'p' + i, w: 1, h: 1, url: PNG };
    }
    const fields: Record<string, string> = {};
    for (let i = 0; i < 48; i++) fields['F' + i] = 'v';
    const raw = {
      entries: {
        n: {
          id: 'note:n', title: 'T'.repeat(250), text: 'x'.repeat(110_000), images: ids, fields,
          tags: Array.from({ length: 40 }, (_, i) => 'tag' + i),
        },
        m: { id: 'note:m', title: 'Fine', tags: ['t'.repeat(60)] },
      },
      images,
    };
    const { world, warnings } = readWorld(fileWith(raw));
    const n = world.lore!.entries['note:n'];
    expect(n.tags.length).toBe(LORE_LIMITS.tags);
    expect(Object.keys(n.fields).length).toBe(LORE_LIMITS.fields);
    expect(n.images).toEqual(ids.slice(0, LORE_LIMITS.imagesPerEntry));
    expect(Object.keys(world.lore!.images).sort()).toEqual(ids.slice(0, LORE_LIMITS.imagesPerEntry).sort());
    expect(warnings).toEqual([
      'An entry in the encyclopaedia had more than 32 tags; the first 32 are kept.',
      'An entry in the encyclopaedia had more than 40 fields; the first 40 are kept.',
      'An entry in the encyclopaedia had more than 12 pictures; the first 12 are kept.',
      'An article in the encyclopaedia had more than 100,000 characters and was cut short.',
      'A title in the encyclopaedia had more than 200 characters and was cut short.',
      'A tag or field in the encyclopaedia was too long and was cut short.',
    ]);
  });

  it('keeps the first of two entries or pictures with the same id, and says so (#102)', () => {
    const raw = {
      entries: { a: { id: 'note:x', title: 'First' }, b: { id: 'note:x', title: 'Second' } },
      images: { a: { id: 'i', name: 'first', w: 1, h: 1, url: PNG }, b: { id: 'i', name: 'second', w: 1, h: 1, url: PNG } },
    };
    raw.entries.a = { ...raw.entries.a, images: ['i'] } as typeof raw.entries.a;
    const { world, warnings } = readWorld(fileWith(raw));
    expect(world.lore!.entries['note:x'].title).toBe('First');
    expect(world.lore!.images.i.name).toBe('first');
    expect(warnings).toContain('An entry in the encyclopaedia had the same id as an earlier one and was left out.');
    expect(warnings).toContain('A picture in the encyclopaedia had the same id as an earlier one and was left out.');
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

  it('never leaves two folders with one name in one place (#105)', () => {
    let lore = emptyLore();
    const a = addFolder(lore, 'Shared', null, 1)!;
    const b = addFolder(a.lore, 'shared', null, 2)!;
    lore = b.lore;
    expect(lore.folders.map((f) => f.name)).toEqual(['Shared', 'shared 2']);
    expect(addFolder(lore, 'New folder', null, 3)!.lore.folders.at(-1)!.name).toBe('New folder');
    // Renaming to a name taken there, but not to its own.
    expect(renameFolder(lore, b.id, 'SHARED').folders.find((f) => f.id === b.id)!.name).toBe('SHARED 2');
    expect(renameFolder(lore, a.id, 'shared').folders.find((f) => f.id === a.id)!.name).toBe('shared');
    // Moving into a folder that has one of that name, and deleting a folder whose folders move up beside one.
    const inner = addFolder(lore, 'Shared', a.id, 4)!;
    lore = inner.lore;
    expect(lore.folders.find((f) => f.id === inner.id)!.name).toBe('Shared');
    const out = moveFolder(lore, inner.id, null);
    expect(out.folders.filter((f) => f.parent === null).map((f) => f.name)).toEqual(['Shared', 'shared 2', 'Shared 3']);
    const del = deleteFolder(lore, a.id);
    expect(del.folders.map((f) => f.name)).toEqual(['shared 2', 'Shared']);
    expect(freeFolderName([], null, 'x'.repeat(LORE_LIMITS.title))).toBe('x'.repeat(LORE_LIMITS.title));
    const long = [{ id: 'l', name: 'x'.repeat(LORE_LIMITS.title), parent: null }];
    expect(freeFolderName(long, null, 'x'.repeat(LORE_LIMITS.title)).length).toBe(LORE_LIMITS.title);
  });

  it('gives a folder from a file a number when one beside it has its name, and says so (#105)', () => {
    const raw = {
      folders: [
        { id: 'f1', name: 'SharedName', parent: null },
        { id: 'f2', name: 'SharedName', parent: null },
        { id: 'f3', name: 'SharedName', parent: 'f1' },
      ],
      entries: { a: { id: 'note:a', title: 'A', folder: 'f1' }, b: { id: 'note:b', title: 'B', folder: 'f2' } },
    };
    const { world, warnings } = readWorld(fileWith(raw));
    expect(world.lore!.folders.map((f) => f.name)).toEqual(['SharedName', 'SharedName 2', 'SharedName']);
    expect(world.lore!.entries['note:b'].folder).toBe('f2');
    expect(warnings).toEqual(['A folder in the encyclopaedia had the same name as another in the same place, so it is now called “SharedName 2”.']);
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

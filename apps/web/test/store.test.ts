import { describe, expect, it } from 'vitest';
import { newWorld, parseWorld, serializeWorld } from '@fantasim/core';
import { reduce, type History } from '../src/store';

describe('undo history', () => {
  const mine = { ...newWorld('Continents', 5), name: 'My unsaved world' };
  const start: History = { past: [newWorld('Continents', 1)], present: mine, future: [] };
  const opened = parseWorld(serializeWorld({ ...newWorld('Archipelago', 9), name: 'From a file' }));

  it('keeps the world that was open when a file is opened, so Undo brings it back', () => {
    const after = reduce(start, { kind: 'set', world: opened, merge: false });
    expect(after.present).toBe(opened);
    expect(after.past.length).toBe(2);
    const back = reduce(after, { kind: 'undo' });
    expect(back.present).toBe(mine);
    expect(back.present.name).toBe('My unsaved world');
    // And Redo opens the file again.
    expect(reduce(back, { kind: 'redo' }).present).toBe(opened);
  });
  it('keeps the earlier undo steps too', () => {
    const after = reduce(start, { kind: 'set', world: opened, merge: false });
    expect(reduce(reduce(after, { kind: 'undo' }), { kind: 'undo' }).present).toBe(start.past[0]);
  });
  it('still starts a visit with nothing to undo', () => {
    const after = reduce(start, { kind: 'replace', world: opened });
    expect(after.past).toEqual([]);
    expect(after.present).toBe(opened);
  });
});

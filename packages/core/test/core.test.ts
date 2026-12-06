import { describe, expect, it } from 'vitest';
import {
  APP_VERSION, GENERATOR_VERSION, WorldFileError, fileNameFor, hash3, hashString, keyed, newWorld, packStack,
  parseWorld, rerollSeed, serializeWorld,
} from '../src';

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
    expect(back.bodies).toEqual(w.bodies);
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
    const b = w.bodies[0];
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
    const b = w.bodies[0];
    b.stack[1].solo = true;
    const p = packStack(b);
    expect(p.n).toBe(4);
    expect(p.a[2]).toBe(0);
    expect(p.a[4 + 2]).toBeCloseTo(b.stack[1].op);
    b.stack[1].mute = true;
    expect(packStack(b).a[4 + 2]).toBe(0);
  });
});

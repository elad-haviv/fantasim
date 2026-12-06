import { describe, expect, it } from 'vitest';
import { makeLayer, newBody, packStack, type Body, type Layer } from '@fantasim/core';
import { terrainKey } from '../src';

const key = (b: Body) => terrainKey(packStack(b), b.cells);
const withLayer = (b: Body, i: number, patch: Partial<Layer>): Body => ({ ...b, stack: b.stack.map((l, k) => (k === i ? { ...l, ...patch } : l)) });

describe('terrainKey', () => {
  const base = newBody('Continents', 7);
  const colour = makeLayer({ role: 'colour', name: 'Tint', colourBy: 'height', c1: '#ff0000', c3: '#0000ff', op: 0.5 });
  const body: Body = { ...base, stack: [...base.stack, colour] };
  const at = body.stack.length - 1;

  it('ignores every change to a colour layer', () => {
    const k = key(body);
    expect(key(withLayer(body, at, { c1: '#00ff00' }))).toBe(k);
    expect(key(withLayer(body, at, { op: 0.9 }))).toBe(k);
    expect(key(withLayer(body, at, { colourBlend: 'multiply', colourBy: 'pattern', scale: 5, seed: 99 }))).toBe(k);
    expect(key(withLayer(body, at, { mute: true, mask: 'inland', shade: false }))).toBe(k);
  });
  it('ignores the name and the notes of the body', () => {
    expect(key({ ...body, name: 'Another name' })).toBe(key(body));
  });
  it('changes with what the cells are made from', () => {
    const k = key(body);
    expect(key({ ...body, seed: body.seed + 1 })).not.toBe(k);
    expect(key({ ...body, sea: body.sea + 0.05 })).not.toBe(k);
    expect(key({ ...body, cells: body.cells * 2 })).not.toBe(k);
    expect(key(withLayer(body, 0, { scale: body.stack[0].scale + 0.5 }))).not.toBe(k);
    expect(key(withLayer(body, 0, { op: body.stack[0].op * 0.5 }))).not.toBe(k);
    expect(key(withLayer(body, 0, { role: 'colour' }))).not.toBe(k);
  });
  it('ignores the settings of a height layer that is switched off', () => {
    const off = withLayer(body, 1, { mute: true });
    expect(key(off)).not.toBe(key(body));
    expect(key(withLayer(off, 1, { scale: 9, blend: 'multiply' }))).toBe(key(off));
  });
  it('keeps the pattern of a colour layer that another layer is masked by', () => {
    const masked = withLayer(body, 0, { mask: 'layer', maskLayer: at });
    const k = key(masked);
    expect(k).not.toBe(key(body));
    expect(key(withLayer(masked, at, { c1: '#123456', op: 0.2 }))).toBe(k);
    expect(key(withLayer(masked, at, { scale: body.stack[at].scale + 1 }))).not.toBe(k);
  });
});

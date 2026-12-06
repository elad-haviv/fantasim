import { describe, expect, it } from 'vitest';
import {
  FORMAT_VERSION, SIMULATOR_VERSION, cleanSim, currentBody, defaultSim, newWorld, parseWorld, serializeWorld, simOf, simulatorChanged,
  withAuthored, withBody, withSim, withoutAuthored,
} from '../src';

describe('history settings in the world file', () => {
  it('gives a body defaults seeded from the body, without storing them', () => {
    const body = currentBody(newWorld('Continents', 7341));
    expect(body.sim).toBeUndefined();
    const sim = simOf(body);
    expect(sim).toEqual(defaultSim(body.seed));
    expect(sim.peoples).toBe(3);
    expect(sim.rules.wars).toBe(true);
    expect(defaultSim(1).seed).not.toBe(defaultSim(2).seed);
  });

  it('round-trips through a file, stamped with the simulator version', () => {
    let w = newWorld('Continents', 7341);
    const body = currentBody(w);
    const sim = withAuthored(
      { ...simOf(body), seed: 77, peoples: 2, runTo: 900, starts: [{ id: 'p1', name: 'Velari', lon: 10, lat: -20, growth: 1.2, climate: 0.4, seafaring: 0.9 }] },
      { id: 'pin-1', kind: 'settlement', year: 120, lon: 12.5, lat: 40, name: 'Highgate' },
    );
    w = withBody(w, withSim(body, sim));
    const text = serializeWorld(w);
    const back = parseWorld(text);
    expect(back.formatVersion).toBe(FORMAT_VERSION);
    expect(back.simulator).toBe(SIMULATOR_VERSION);
    expect(simulatorChanged(back)).toBe(false);
    expect(currentBody(back).sim).toEqual(sim);
    expect(simulatorChanged({ ...back, simulator: 'history-0' })).toBe(true);
    // A file from before the simulator has no stamp and no settings, and still opens.
    const old = JSON.parse(text);
    delete old.simulator;
    delete old.systems[0].bodies[0].sim;
    const opened = parseWorld(JSON.stringify(old));
    expect(opened.simulator).toBe('unknown');
    expect(simulatorChanged(opened)).toBe(false);
    expect(currentBody(opened).sim).toBeUndefined();
  });

  it('clamps numbers and drops what it cannot read', () => {
    const sim = cleanSim({
      seed: -5, startYear: 100, runTo: 50, peoples: 99,
      starts: [{ growth: 9, climate: -1, seafaring: 'yes', lon: 540, lat: 100 }, { id: 'x', lon: 10 }, null],
      rules: { wars: false, faiths: 'no' },
      authored: [
        { kind: 'settlement', year: 10.4, lon: 190, lat: -95, name: 'A'.repeat(500) },
        { kind: 'settlement', year: 10 },
        { kind: 'protect', state: 'st:5:10', until: 1e9 },
        { kind: 'protect' },
        { kind: 'rename', target: 's:1:2', name: '  Brightwater ' },
        { kind: 'rename', target: 's:1:2', name: '' },
        { kind: 'note', year: 3, text: 'A comet.', lon: 5 },
        { kind: 'mystery' },
        'nonsense',
      ],
      extra: true,
    });
    expect(sim.seed).toBe(0);
    expect(sim.startYear).toBe(100);
    expect(sim.runTo).toBe(100);
    expect(sim.peoples).toBe(12);
    expect(sim.starts.length).toBe(3);
    expect(sim.starts[0]).toMatchObject({ growth: 2, climate: 0, seafaring: 0.4, lon: -180, lat: 90 });
    expect(sim.starts[1]).toMatchObject({ id: 'x', lon: null, lat: null });
    expect(new Set(sim.starts.map((p) => p.id)).size).toBe(3);
    expect(sim.rules).toEqual({ wars: false, faiths: true, disasters: true, trade: true, drift: true, breakaways: true });
    expect(sim.authored.map((a) => a.kind)).toEqual(['settlement', 'protect', 'rename', 'note']);
    expect(sim.authored[0]).toMatchObject({ year: 10, lon: -170, lat: -90 });
    expect((sim.authored[0] as { name: string }).name.length).toBe(80);
    expect(sim.authored[1]).toMatchObject({ until: 20000 });
    expect(sim.authored[2]).toMatchObject({ name: 'Brightwater' });
    expect(sim.authored[3]).toMatchObject({ lon: null, lat: null });
    expect(new Set(sim.authored.map((a) => a.id)).size).toBe(4);
    expect('extra' in sim).toBe(false);
    // Cleaning what is already clean changes nothing.
    expect(cleanSim(sim)).toEqual(sim);
    expect(cleanSim(null, 7)).toEqual(defaultSim(7));
  });

  it('adds, replaces and removes authored items', () => {
    let sim = defaultSim(1);
    sim = withAuthored(sim, { id: 'a', kind: 'rename', target: 's:1:1', name: 'One' });
    sim = withAuthored(sim, { id: 'a', kind: 'rename', target: 's:1:1', name: 'Two' });
    expect(sim.authored).toEqual([{ id: 'a', kind: 'rename', target: 's:1:1', name: 'Two' }]);
    expect(withoutAuthored(sim, 'a').authored).toEqual([]);
  });
});

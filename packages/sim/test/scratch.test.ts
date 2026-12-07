import { it } from 'vitest';
import { cleanSim, newBody } from '@fantasim/core';
import { buildTerrain } from '@fantasim/terrain';
import { createHistory, runTo, nameOf, meaningOf, languageOf } from '../src';
it('prints', () => {
  const terrain = buildTerrain({ ...newBody('Continents', 7341), cells: 4000 });
  const h = runTo(createHistory(terrain, cleanSim({ seed: 21, peoples: 4, runTo: 500 })), terrain, 500);
  for (const cu of h.cultures.slice(0, 6)) {
    const rows: string[] = [];
    const ids = [cu.id, ...h.settlements.filter((s) => s.culture === cu.idx).slice(0, 4).map((s) => s.id), ...h.people.filter((p) => p.culture === cu.id).slice(0, 3).map((p) => p.id), ...h.families.filter((f) => h.glosses[f.id]?.culture === cu.id).slice(0, 2).map((f) => f.id), ...h.states.filter(s=>h.glosses[s.id]?.culture===cu.id).slice(0,1).map(s=>s.id), ...h.faiths.filter(s=>h.glosses[s.id]?.culture===cu.id).slice(0,1).map(s=>s.id)];
    for (const id of ids) rows.push(`${nameOf(h, id)} = '${meaningOf(h, id)?.meaning ?? '-'}'`);
    console.log(`${nameOf(h, cu.id)} (parent ${cu.parent ? nameOf(h, cu.parent) : '-'}):\n  ` + rows.join('\n  '));
  }
  const l = languageOf(h, h.cultures[0].id)!;
  console.log(JSON.stringify(l, null, 1).slice(0, 1500));
});

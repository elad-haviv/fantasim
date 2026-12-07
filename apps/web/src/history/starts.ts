/** Where the starting peoples begin: the markers for the map, and whether a clicked spot will do. */
import { lonLatToXYZ, startsOf, type PeopleDef, type SimSettings } from '@fantasim/core';
import type { History } from '@fantasim/sim';
import { nearestCell, type Terrain } from '@fantasim/terrain';
import type { StartPoint } from './drawStarts';
import type { Placing } from './useHistory';

type Land = Pick<Terrain, 'mesh' | 'elev'>;

const cellOf = (T: Land, lon: number, lat: number): number => {
  const v = lonLatToXYZ(lon, lat);
  return nearestCell(T.mesh, v[0], v[1], v[2]);
};

/**
 * Why a people cannot start on this cell, in words for the person, or null when it can. The simulator refuses
 * the same spots (the sea, and a place on or beside another people's start), so they are refused here first.
 */
export function startRefusal(T: Land, cell: number, peoples: PeopleDef[], slot: number): string | null {
  if (cell < 0 || cell >= T.mesh.n) return 'That spot is off the planet.';
  if (!(T.elev[cell] > 0)) return 'That spot is under the sea. A people has to start on land.';
  for (let k = 0; k < peoples.length; k++) {
    const p = peoples[k];
    if (k === slot || p.lon === null || p.lat === null) continue;
    const other = cellOf(T, p.lon, p.lat);
    let beside = other === cell;
    for (let i = T.mesh.nbOff[cell]; i < T.mesh.nbOff[cell + 1] && !beside; i++) beside = T.mesh.nb[i] === other;
    if (beside) return `${p.name || `People ${k + 1}`} already starts there. Pick a spot further off.`;
  }
  return null;
}

/**
 * A marker for each starting people: where the user put it, or, for one left to the simulator, where the history
 * on show started it (none before a run).
 */
export function startPoints(sim: SimSettings, history: History | null, placing: Placing | null): StartPoint[] {
  const out: StartPoint[] = [];
  startsOf(sim).forEach((p, slot) => {
    const label = String(slot + 1), active = placing === slot;
    if (p.lon !== null && p.lat !== null) return void out.push({ lon: p.lon, lat: p.lat, label, chosen: true, active });
    const pin = history?.pins.find((x) => x.kind === 'people' && x.id === p.id);
    const ref = pin?.entity ? history!.index[pin.entity] : undefined;
    if (ref && ref.kind === 'culture') {
      const c = history!.cultures[ref.idx];
      out.push({ lon: c.lon, lat: c.lat, label, chosen: false, active });
    }
  });
  return out;
}

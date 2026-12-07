/** Words for the starting peoples and the pins and locks, kept apart from the panel so they can be tested. */
import type { Authored, PeopleDef } from '@fantasim/core';
import type { PinStatus } from '@fantasim/sim';

/** A place in degrees as people write it: "12.3° N, 45.6° W". */
export function placeText(lon: number, lat: number): string {
  const one = (v: number, pos: string, neg: string) => `${Math.abs(v).toFixed(1)}° ${v >= 0 ? pos : neg}`;
  return `${one(lat, 'N', 'S')}, ${one(lon, 'E', 'W')}`;
}

/** How a people lives, in three plain words, from the three numbers the simulator reads. */
export function peopleFlavour(p: Pick<PeopleDef, 'growth' | 'climate' | 'seafaring'>): string {
  const climate = p.climate < 0.35 ? 'Cold lands' : p.climate < 0.5 ? 'Cool lands' : p.climate < 0.65 ? 'Temperate lands' : p.climate < 0.8 ? 'Warm lands' : 'Hot lands';
  const sea = p.seafaring < 0.25 ? 'keeps to the land' : p.seafaring < 0.6 ? 'sails the coasts' : 'crosses the seas';
  const growth = p.growth < 0.9 ? 'grows slowly' : p.growth < 1.15 ? 'grows steadily' : 'grows fast';
  return `${climate}, ${sea}, ${growth}`;
}

/** One authored pin or lock as a line of plain words. `name` gives the current name of an entity id. */
export function authoredText(a: Authored, name: (id: string) => string | null): string {
  switch (a.kind) {
    case 'settlement':
      return `Settlement pin: ${a.name ? `“${a.name}”` : 'a settlement'} from year ${a.year}, at ${placeText(a.lon, a.lat)}`;
    case 'protect':
      return `Protection: ${name(a.state) ?? `the state ${a.state}`} is not conquered before year ${a.until}`;
    case 'rename': {
      const kind = a.target.startsWith('st:') ? 'State' : a.target.startsWith('s:') ? 'Settlement' : a.target.startsWith('p:') ? 'Person' : 'Entry';
      return `Name lock: ${kind.toLowerCase() === 'entry' ? 'an entry' : `a ${kind.toLowerCase()}`} is always called “${a.name}”`;
    }
    case 'note':
      return `Chronicle note, year ${a.year}: “${a.text.length > 70 ? a.text.slice(0, 69) + '…' : a.text}”`;
  }
}

/** The pins that could not be made true in the last run, each as one clear line. */
export function brokenLines(pins: PinStatus[], authored: Authored[], peopleName: (id: string) => string): string[] {
  const out: string[] = [];
  for (const p of pins) {
    if (p.status !== 'broken') continue;
    if (p.kind === 'people') {
      out.push(`${peopleName(p.id)}: ${p.reason}`);
      continue;
    }
    const a = authored.find((x) => x.id === p.id);
    const what = a && a.kind === 'settlement' ? `The settlement pin ${a.name ? `“${a.name}”` : `for year ${a.year}`}` : a && a.kind === 'protect' ? `The protection until year ${a.until}` : 'A pin';
    out.push(`${what} could not be kept: ${p.reason}`);
  }
  return out;
}

/** Which kinds of entity can be renamed and have their name locked from a card. */
export const canLockName = (id: string): boolean => id.startsWith('s:') || id.startsWith('st:') || id.startsWith('p:');

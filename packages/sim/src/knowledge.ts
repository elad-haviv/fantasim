/**
 * Discoveries: a ladder of ten, each found by a named person in a named town, passed from town
 * to neighbouring town, and lost again where too few people are left to keep it.
 *
 * A settlement's `know` is a mask with one bit per rung. What a rung does to the simulation is
 * small and cheap: land feeds more, hosts fight harder, ships go further, plagues kill fewer.
 */
import { keyed, keyedInt } from '@fantasim/core';
import { L, P, emit, hot, mark, type Ctx } from './ctx';
import { CURIOSITY, addPerson, ageOf, alive, giveEpithet, startRole } from './people';
import { DISCOVERY_KINDS, type Discovery, type DiscoveryKind, type First, type History, type Person, type Settlement } from './types';

const BIT: Record<DiscoveryKind, number> = Object.fromEntries(DISCOVERY_KINDS.map((k, i) => [k, 1 << i])) as never;
export const KNOWS = BIT;

interface Def {
  kind: DiscoveryKind;
  /** What it is called in a sentence. */
  name: string;
  /** Rungs that must be known in the town first. */
  need: number;
  /** The least people a town needs to find it or to keep it. */
  pop: number;
  /** How readily it is found once it can be: the chance per attempt. */
  ease: number;
  /** What the discoverer did, to follow their name. */
  did: string[];
}
const DEFS: Def[] = [
  { kind: 'farming', name: 'farming', need: 0, pop: 0, ease: 0.5, did: ['kept back seed through the winter and sowed it in spring', 'cleared a plot by the water and planted what had only been gathered before'] },
  { kind: 'pottery', name: 'pottery', need: 0, pop: 0, ease: 0.35, did: ['found that clay left in the fire turned to stone, and made pots to keep grain dry', 'fired the first clay jars'] },
  { kind: 'herding', name: 'herding', need: 0, pop: 0, ease: 0.3, did: ['penned the wild herds instead of hunting them', 'raised orphaned kids by hand until there was a flock'] },
  { kind: 'sailing', name: 'sailing', need: 0, pop: 600, ease: 0.12, did: ['stretched a hide on a mast and let the wind carry the boat', 'built a hull of planks that could ride the open sea'] },
  { kind: 'bronze', name: 'bronze-working', need: BIT.pottery, pop: 2000, ease: 0.1, did: ['melted green stone with grey in a potter\'s kiln and poured the first bronze', 'cast an axe-head that kept its edge'] },
  { kind: 'writing', name: 'writing', need: BIT.farming | BIT.pottery, pop: 5000, ease: 0.07, did: ['pressed marks into clay to count the granary, and then to set down words', 'made a sign for every sound of the tongue'] },
  { kind: 'masonry', name: 'masonry', need: BIT.bronze, pop: 6000, ease: 0.07, did: ['cut stone to fit without mortar and raised a wall that stood', 'built the first arch'] },
  { kind: 'iron', name: 'ironworking', need: BIT.bronze | BIT.masonry, pop: 9000, ease: 0.035, did: ['drove a furnace hot enough to draw iron from red earth', 'forged a blade from bog iron that bit through bronze'] },
  { kind: 'coinage', name: 'coinage', need: BIT.bronze | BIT.writing, pop: 15000, ease: 0.035, did: ['stamped lumps of metal with the mark of the town, each of one weight', 'struck the first coins'] },
  { kind: 'medicine', name: 'medicine', need: BIT.writing | BIT.coinage, pop: 22000, ease: 0.03, did: ['wrote down which herbs healed and which killed, and taught it', 'opened a house where the sick were tended and their sicknesses recorded'] },
];
/** Crafts that need hands to pass them on: a shrunken town forgets them. */
const CRAFTS = BIT.bronze | BIT.writing | BIT.masonry | BIT.iron | BIT.coinage | BIT.medicine;

/** How much more a town's land feeds for what it knows, by mask. */
const FEED = new Float32Array(1 << DISCOVERY_KINDS.length);
/** How much harder a realm fights for what its capital knows. */
const ARMS = new Float32Array(1 << DISCOVERY_KINDS.length);
for (let m = 0; m < FEED.length; m++) {
  FEED[m] = 0.8 * (m & BIT.farming ? 1.15 : 1) * (m & BIT.herding ? 1.06 : 1) * (m & BIT.pottery ? 1.04 : 1) * (m & BIT.iron ? 1.06 : 1) * (m & BIT.coinage ? 1.04 : 1) * (m & BIT.medicine ? 1.03 : 1);
  ARMS[m] = 1 + (m & BIT.bronze ? 0.12 : 0) + (m & BIT.iron ? 0.18 : 0);
}
export const feedOf = (mask: number): number => FEED[mask];
export const armsOf = (mask: number): number => ARMS[mask];

/** The ladder, empty: every rung is in the history from the start, so its id always resolves. */
export function makeDiscoveries(h: History): void {
  DEFS.forEach((d, i) => {
    const rec: Discovery = { id: `d:${d.kind}`, idx: i, kind: d.kind, names: [{ year: h.startYear, name: d.name }], finds: [], lost: [], known: 0 };
    h.discoveries.push(rec);
    h.index[rec.id] = { kind: 'discovery', idx: i };
  });
}

function setKnow(x: Ctx, s: Settlement, mask: number, year: number): void {
  const D = x.h.discoveries;
  const diff = s.know ^ mask;
  for (let i = 0; i < D.length; i++) if (diff & (1 << i)) D[i].known += mask & (1 << i) ? 1 : -1;
  s.know = mask;
  mark(s.knowT, year, mask);
}

/** A new town knows what the town its settlers came from knew. */
export function inherit(x: Ctx, s: Settlement, from: Settlement | null, year: number): void {
  if (from && from.know) setKnow(x, s, from.know & (x.h.fields.coast[s.cell] ? ~0 : ~BIT.sailing), year);
}

function lostToWorld(x: Ctx, s: Settlement, i: number, year: number, how: string): void {
  const d = x.h.discoveries[i];
  if (d.known > 0 || !d.finds.length) return;
  d.lost.push(year);
  emit(x, year, 'discovery-lost', [d.id, s.id], s.cell, how, 42, 'lost-knowledge');
}

/** A town is gone, and what only it knew goes with it. */
export function forgetAll(x: Ctx, s: Settlement, year: number): void {
  const had = s.know;
  if (!had) return;
  setKnow(x, s, 0, year);
  for (let i = 0; i < DEFS.length; i++) if (had & (1 << i)) lostToWorld(x, s, i, year, `With ${L(s.id)} gone, no one living knew ${L(`d:${DEFS[i].kind}`)}. It would have to be found again.`);
}

/** The discoverer has died. If the craft never left a small town, it may die too. */
export function inventorDied(x: Ctx, p: Person, year: number): boolean {
  const h = x.h;
  let told = false;
  for (const r of p.roles) {
    if (r.role !== 'inventor' || !r.of) continue;
    const d = h.discoveries[h.index[r.of].idx];
    const s = h.settlements[p.home];
    const bit = 1 << d.idx;
    if (d.known > 2 || !(s.know & bit) || s.ended !== null || s.pop >= 4000 || keyed(x.seed, 'secret', p.id, d.id) >= 0.5) continue;
    setKnow(x, s, s.know & ~bit, year);
    lostToWorld(x, s, d.idx, year, `${L(p.id)} of ${L(s.id)} died without teaching anyone, and ${L(d.id)} died with ${p.female ? 'her' : 'him'}.`);
    told = true;
  }
  return told;
}

/** The most curious grown notable who lives in a town, if any is curious enough to count. */
function thinker(x: Ctx, s: Settlement, year: number): Person | null {
  const h = x.h;
  let best: Person | null = null;
  for (const i of h.live.living) {
    const p = h.people[i];
    if (p.home !== s.idx || !alive(p) || ageOf(p, year) < 16) continue;
    if (!best || p.traits[CURIOSITY] > best.traits[CURIOSITY]) best = p;
  }
  return best && best.traits[CURIOSITY] >= 58 ? best : null;
}

const RANK_RATE = [0.5, 1, 2, 3.2, 4.5];

/**
 * One settlement's year of learning: what a neighbour teaches, what is found afresh, what is
 * forgotten. `other` is the neighbour that has its say this year. `room` says whether a new
 * person may be tracked.
 */
export function learnYear(x: Ctx, s: Settlement, other: Settlement | null, year: number, room: () => boolean): void {
  const h = x.h;
  // From a neighbour: the lowest rung they have and we lack. Roads carry it faster.
  if (other && other.know & ~s.know) {
    if (hot(x, s.key, year, P.LEARN) < (s.routes ? 0.05 : 0.02)) {
      let miss = other.know & ~s.know;
      if (!h.fields.coast[s.cell]) miss &= ~BIT.sailing;
      const bit = miss & -miss;
      if (bit) {
        setKnow(x, s, s.know | bit, year);
        const cu = h.cultures[s.culture];
        if (!(cu.knows & bit)) {
          cu.knows |= bit;
          const d = h.discoveries[31 - Math.clz32(bit)];
          if (other.culture !== s.culture && cu.count >= 3) {
            emit(x, year, 'discovery-spread', [d.id, s.id, other.id, cu.id], s.cell, `The ${L(cu.id)} learned ${L(d.id)} at ${L(s.id)}, from the people of ${L(other.id)}.`, 18 + d.idx * 2);
          }
        }
      }
    }
  }
  // Afresh.
  // Looked at one year in four, to keep the yearly round short. The first three rungs come quickly to anyone.
  if (((s.key + year) & 3) === 0 && hot(x, s.key, year, P.DISCOVER) < 0.006 * RANK_RATE[s.rank] * ((s.know & 7) !== 7 ? 3 : 1)) {
    for (let i = 0; i < DEFS.length; i++) {
      const def = DEFS[i], bit = 1 << i;
      if (s.know & bit || (s.know & def.need) !== def.need || s.pop < def.pop) continue;
      if (def.kind === 'sailing' && !h.fields.coast[s.cell]) continue;
      if ((def.kind === 'bronze' || def.kind === 'iron') && h.fields.ore[s.cell] < 0.18) continue;
      const d = h.discoveries[i];
      // Whether it is known in far countries makes no difference here: a town finds what it is ready to find.
      if (keyed(x.seed, 'find', s.id, year, i) >= def.ease) continue;
      discover(x, s, d, def, year, room);
      break;
    }
  }
  // Forgotten: a town too small for its crafts loses the highest of them.
  if (s.know & CRAFTS && s.pop < 150 && hot(x, s.key, year, P.FORGET) < 0.04) {
    const i = 31 - Math.clz32(s.know & CRAFTS);
    setKnow(x, s, s.know & ~(1 << i), year);
    lostToWorld(x, s, i, year, `Too few were left in ${L(s.id)} to keep ${L(`d:${DEFS[i].kind}`)} alive, and no one else knew it. It was forgotten.`);
  }
}

function discover(x: Ctx, s: Settlement, d: Discovery, def: Def, year: number, room: () => boolean): void {
  const h = x.h;
  let who = thinker(x, s, year);
  let fresh = false;
  if (!who) {
    if (!room()) return;
    const a = 18 + keyedInt(30, x.seed, 'inventor-age', s.id, year);
    who = addPerson(x, { home: s, born: year - a, now: year, origin: `inventor|${s.id}|${year}`, lift: { curiosity: 28, cunning: 8 } });
    if (!who) return;
    fresh = true;
  }
  setKnow(x, s, s.know | (1 << d.idx), year);
  h.cultures[s.culture].knows |= 1 << d.idx;
  const again = d.finds.length > 0;
  d.finds.push({ by: who.id, at: s.id, year });
  startRole(who, 'inventor', year, d.id);
  const did = def.did[keyedInt(def.did.length, x.seed, 'did', s.id, year)];
  const what = fresh ? `${L(who.id)}, a ${TRADE[def.kind]} of ${L(s.id)},` : `In ${L(s.id)}, ${L(who.id)}`;
  let text: string;
  if (!again) text = `${what} ${did}. So ${L(d.id)} began.`;
  else if (d.known > 1) text = `${what} ${did}, not knowing that ${L(d.id)} was already practised in far countries.`;
  else text = `${what} ${did}. ${cap(def.name)}, once lost, was found again.`;
  const st = s.state >= 0 ? h.states[s.state] : null;
  const ids = [d.id, who.id, s.id, who.family];
  if (st) ids.push(st.id);
  text += giveEpithet(x, who, year, 'wise', again ? 0.25 : 0.6);
  emit(x, year, 'discovery', ids, s.cell, text, again ? 22 + d.idx : 46 + d.idx * 2, again ? undefined : (def.kind as First));
}

const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const TRADE: Record<DiscoveryKind, string> = {
  farming: 'gatherer', pottery: 'hearth-keeper', herding: 'hunter', sailing: 'fisher', bronze: 'potter', writing: 'granary-keeper',
  masonry: 'builder', iron: 'smith', coinage: 'merchant', medicine: 'healer',
};

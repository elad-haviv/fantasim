/**
 * Reading a history: the world as it stood in any year, names, the chronicle's sentences,
 * and hashes for replay tests. Nothing here changes the history.
 */
import { tierWords } from './names';
import {
  POP_STEP, RANKS, STATE_TIERS, TRAITS, TRAIT_WORDS,
  type CellLayers, type Culture, type Discovery, type Faith, type Family, type GroupView, type History, type Landmark, type NameSpan, type Person,
  type PersonView, type Role, type RoleSpan, type Settlement, type SimEvent, type State, type Timeline, type War, type YearView,
} from './types';

/** The value a timeline holds in a year, or `none` before its first pair. */
export function valueAt(t: Timeline, year: number, none = -1): number {
  let v = none;
  for (let i = 0; i < t.length; i += 2) {
    if (t[i] > year) break;
    v = t[i + 1];
  }
  return v;
}

/** The record behind an id, or null. */
export function entityOf(h: History, id: string): Settlement | State | Culture | Faith | Person | Family | Discovery | War | Landmark | null {
  const ref = h.index[id];
  if (!ref) return null;
  switch (ref.kind) {
    case 'settlement': return h.settlements[ref.idx];
    case 'state': return h.states[ref.idx];
    case 'culture': return h.cultures[ref.idx];
    case 'faith': return h.faiths[ref.idx];
    case 'person': return h.people[ref.idx];
    case 'family': return h.families[ref.idx];
    case 'discovery': return h.discoveries[ref.idx];
    case 'war': return h.wars[ref.idx];
    case 'landmark': return h.landmarks[ref.idx];
  }
}

const TOKEN = /\[\[([^\]]+)\]\]/g;

function spanAt(names: NameSpan[], year: number): string {
  let name = names[0].name;
  for (const n of names) {
    if (n.year > year) break;
    name = n.name;
  }
  return name;
}

/**
 * A locked name as it reads in a year. A person's lock stands for the name before any epithet: the epithet the
 * history gave them still joins it from the year after it was earned, as it does without a lock, so the sentence
 * that gives the epithet ("is remembered as [[p:..]] the Lawgiver") does not read it twice. A lock that was taken
 * from a name that already carried the epithet is read without it.
 */
export function lockedAt(h: History, id: string, year = Infinity): string | undefined {
  const locked = h.renames[id];
  if (!locked) return undefined;
  const ref = h.index[id];
  if (!ref || ref.kind !== 'person') return locked;
  const p = h.people[ref.idx];
  if (!p.epithet) return locked;
  const tail = ' ' + p.epithet;
  const base = locked.length > tail.length && locked.endsWith(tail) ? locked.slice(0, -tail.length) : locked;
  return p.epithetYear !== null && year > p.epithetYear ? base + tail : base;
}

/**
 * What an entity was called in a year (its latest name if no year is given). A locked name
 * from the user wins in every year. Names that are built on other names ("the Ruins of ...")
 * follow those through renames too.
 */
export function nameOf(h: History, id: string, year = Infinity, depth = 0): string {
  const locked = lockedAt(h, id, year);
  if (locked) return locked;
  const e = entityOf(h, id);
  if (!e) return id;
  const raw = 'names' in e ? spanAt(e.names, year) : e.name;
  if (depth > 3 || !raw.includes('[[')) return raw;
  return raw.replace(TOKEN, (_: string, inner: string) => nameOf(h, inner, year, depth + 1));
}

/** An event's sentence as plain text, with every name as it was in the event's year. */
export function eventText(h: History, ev: SimEvent): string {
  return sentenceCase(ev.text.replace(TOKEN, (_, id: string) => nameOf(h, id, ev.year)));
}

/** Capital letters at the start and after each full stop: names such as "the Kingdom of Aren" begin in lower case. */
function sentenceCase(s: string): string {
  return s.replace(/(^|[.!?]\s+)([a-z])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
}

/** An event's sentence in pieces: plain text, and names that carry the id they stand for (to make links of). */
export function eventParts(h: History, ev: SimEvent): { text: string; id?: string }[] {
  const out: { text: string; id?: string }[] = [];
  let last = 0;
  for (const m of ev.text.matchAll(TOKEN)) {
    if (m.index > last) out.push({ text: ev.text.slice(last, m.index) });
    out.push(h.index[m[1]] ? { text: nameOf(h, m[1], ev.year), id: m[1] } : { text: m[0] });
    last = m.index + m[0].length;
  }
  if (last < ev.text.length) out.push({ text: ev.text.slice(last) });
  let opens = true;
  for (const p of out) {
    if (!p.text) continue;
    // Inside a piece, only what follows a full stop is capitalised; the piece's own first letter only when it opens a sentence.
    p.text = p.text.replace(/([.!?]\s+)([a-z])/g, (_, lead: string, ch: string) => lead + ch.toUpperCase());
    if (opens) p.text = p.text.charAt(0).toUpperCase() + p.text.slice(1);
    opens = /[.!?]\s*$/.test(p.text);
  }
  return out;
}

/** How many events happened up to and including a year: `history.events.slice(0, n)` is the chronicle so far. */
export function eventsUpTo(h: History, year: number): number {
  let lo = 0, hi = h.events.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (h.events[mid].year <= year) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A settlement's people in a year. Between the kept samples the number is drawn as a straight line. */
export function popAt(h: History, s: Settlement, year: number): number {
  if (year < s.founded || (s.ended !== null && year >= s.ended)) return 0;
  const t = s.popT;
  if (year <= s.founded || t.length === 1) {
    if (t.length === 1 && s.ended === null && h.year > s.founded) return t[0] + ((s.pop - t[0]) * (Math.min(year, h.year) - s.founded)) / (h.year - s.founded);
    return t[0];
  }
  const base = Math.floor(s.founded / POP_STEP) * POP_STEP;
  const k = Math.floor((year - base) / POP_STEP);
  const y0 = k === 0 ? s.founded : base + k * POP_STEP;
  if (k + 1 < t.length) {
    const y1 = base + (k + 1) * POP_STEP;
    return t[k] + ((t[k + 1] - t[k]) * (year - y0)) / (y1 - y0);
  }
  const lastK = t.length - 1;
  const lastY = base + lastK * POP_STEP;
  if (s.ended !== null || h.year <= lastY) return t[lastK];
  return t[lastK] + ((s.pop - t[lastK]) * (Math.min(year, h.year) - lastY)) / (h.year - lastY);
}

/** Which settlement held each cell in a year: positions in `history.settlements` plus one, 0 for none. */
export function claimsAt(h: History, year: number): Uint16Array {
  const { keys, diffs } = h.claims;
  let k = 0;
  for (let i = 1; i < keys.length; i++) if (keys[i].year <= year) k = i;
  const out = keys.length ? keys[k].data.slice() : new Uint16Array(h.cells);
  for (let i = keys.length ? keys[k].at : 0; i < diffs.length; i++) {
    const d = diffs[i];
    if (d.year > year) break;
    const { cells, vals } = d;
    for (let j = 0; j < cells.length; j++) out[cells[j]] = vals[j];
  }
  return out;
}

/**
 * The world as it stood at the end of a year: settlements, states with their rulers, cultures,
 * faiths, landmarks, routes, and the per-cell layers. The year is brought into the range the
 * history covers. On 40,000 cells this takes a few milliseconds.
 */
export function viewAt(h: History, year: number): YearView {
  year = Math.round(Math.max(h.startYear, Math.min(h.year, year)));
  const n = h.cells, S = h.settlements;
  const nS = S.length;
  const pop = new Float64Array(nS), stOf = new Int32Array(nS).fill(-1), cuOf = new Int32Array(nS).fill(-1), faOf = new Int32Array(nS).fill(-1);
  const alive = new Uint8Array(nS);
  const stCount = new Int32Array(h.states.length), stPop = new Float64Array(h.states.length);
  const cuCount = new Int32Array(h.cultures.length), cuPop = new Float64Array(h.cultures.length);
  const faCount = new Int32Array(h.faiths.length), faPop = new Float64Array(h.faiths.length);
  let total = 0;

  const capitalOf = new Int32Array(h.states.length).fill(-1);
  for (const st of h.states) if (st.founded <= year && (st.ended === null || st.ended > year)) capitalOf[st.idx] = valueAt(st.capitalT, year);

  const view: YearView = {
    year, settlements: [], states: [], cultures: [], faiths: [], landmarks: [], routes: [], people: [], discoveries: [],
    cells: null as unknown as CellLayers, densityMax: 0, eventCount: eventsUpTo(h, year),
    totals: { pop: 0, settlements: 0, states: 0, cultures: 0, faiths: 0, wars: 0, people: 0 },
  };
  const known = new Int32Array(h.discoveries.length);
  for (let i = 0; i < nS; i++) {
    const s = S[i];
    if (s.founded > year || (s.ended !== null && s.ended <= year)) continue;
    alive[i] = 1;
    const p = (pop[i] = popAt(h, s, year));
    const st = (stOf[i] = valueAt(s.stateT, year));
    const cu = (cuOf[i] = valueAt(s.cultureT, year));
    const fa = (faOf[i] = valueAt(s.faithT, year));
    total += p;
    if (st >= 0) {
      stCount[st]++;
      stPop[st] += p;
    }
    if (cu >= 0) {
      cuCount[cu]++;
      cuPop[cu] += p;
    }
    if (fa >= 0) {
      faCount[fa]++;
      faPop[fa] += p;
    }
    const know = s.knowT.length ? valueAt(s.knowT, year, 0) : 0;
    for (let m = know, b = 0; m; m >>>= 1, b++) if (m & 1) known[b]++;
    view.settlements.push({
      id: s.id, idx: i, name: nameOf(h, s.id, year), cell: s.cell, lon: s.lon, lat: s.lat, pop: Math.round(p), know,
      rank: RANKS[p >= 50000 ? 4 : p >= 10000 ? 3 : p >= 2000 ? 2 : p >= 300 ? 1 : 0],
      culture: cu >= 0 ? h.cultures[cu].id : null, faith: fa >= 0 ? h.faiths[fa].id : null, state: st >= 0 ? h.states[st].id : null,
      capital: st >= 0 && capitalOf[st] === i,
    });
  }

  for (const st of h.states) {
    if (st.founded > year || (st.ended !== null && st.ended <= year)) continue;
    const cap = capitalOf[st.idx];
    const capS = cap >= 0 && alive[cap] ? S[cap] : null;
    const ri = valueAt(st.rulerT, year);
    const r = ri >= 0 ? h.people[ri] : null;
    const tier = Math.max(0, valueAt(st.tierT, year, 0));
    const words = tierWords(st.titles, tier);
    const atWar: string[] = [];
    for (const w of h.wars) {
      if (w.start > year || (w.end !== null && w.end <= year)) continue;
      if (w.attacker === st.id) atWar.push(w.defender);
      else if (w.defender === st.id) atWar.push(w.attacker);
    }
    view.states.push({
      id: st.id, idx: st.idx, name: nameOf(h, st.id, year), tier: STATE_TIERS[tier], hue: st.hue,
      capital: capS ? capS.id : null,
      ruler: r ? { id: r.id, name: nameOf(h, r.id, year), title: words[r.female ? 'female' : 'male'], traits: traitWords(r.traits), from: reignFrom(st, year) } : null,
      culture: capS && cuOf[cap] >= 0 ? h.cultures[cuOf[cap]].id : null,
      faith: capS && faOf[cap] >= 0 ? h.faiths[faOf[cap]].id : null,
      settlements: stCount[st.idx], pop: Math.round(stPop[st.idx]), atWar,
    });
  }
  const group = (list: (Culture | Faith)[], count: Int32Array, pops: Float64Array, out: GroupView[]) => {
    for (const g of list) {
      if (g.founded > year || !count[g.idx]) continue;
      out.push({ id: g.id, idx: g.idx, name: nameOf(h, g.id, year), hue: g.hue, settlements: count[g.idx], pop: Math.round(pops[g.idx]) });
    }
  };
  group(h.cultures, cuCount, cuPop, view.cultures);
  group(h.faiths, faCount, faPop, view.faiths);
  for (const lm of h.landmarks) {
    if (lm.from > year) continue;
    view.landmarks.push({ id: lm.id, idx: lm.idx, kind: lm.kind, name: nameOf(h, lm.id, year), cell: lm.cell, lon: lm.lon, lat: lm.lat, from: lm.from });
  }
  for (const r of h.routes) {
    if (r.from > year || (r.to !== null && r.to <= year)) continue;
    const a = S[r.a], b = S[r.b];
    view.routes.push({ a: a.id, b: b.id, kind: r.kind, from: [a.lon, a.lat], to: [b.lon, b.lat] });
  }
  let wars = 0;
  for (const w of h.wars) if (w.start <= year && (w.end === null || w.end > year)) wars++;

  // The living people the chronicle knows by name, the most prominent first.
  const rank: number[] = [];
  for (const p of h.people) {
    if (p.homeT[0] > year) break;
    if ((p.died !== null && p.died <= year) || (p.faded !== null && p.faded <= year)) continue;
    const home = valueAt(p.homeT, year);
    const st = home >= 0 && alive[home] ? stOf[home] : -1;
    const role = roleAt(p, year);
    view.people.push({
      id: p.id, idx: p.idx, name: lockedAt(h, p.id, year) || spanAt(p.names, year), female: p.female, age: year - p.born, role: role ? role.role : null,
      title: titleAt(h, p, year, role), home: home >= 0 && alive[home] ? S[home].id : null, state: st >= 0 ? h.states[st].id : null,
      family: p.family, epithet: p.epithetYear !== null && p.epithetYear < year ? p.epithet : null,
    });
    rank.push((role ? ROLE_RANK[role.role] : 20) * 1e9 - (st >= 0 ? stPop[st] : 0));
  }
  const order = view.people.map((_, k) => k).sort((a, b) => rank[a] - rank[b] || (view.people[a].id < view.people[b].id ? -1 : 1));
  view.people = order.map((k) => view.people[k]);
  for (const d of h.discoveries) {
    const f = d.finds.length && d.finds[0].year <= year ? d.finds[0] : null;
    view.discoveries.push({ id: d.id, kind: d.kind, name: nameOf(h, d.id, year), year: f ? f.year : null, by: f ? f.by : null, at: f ? f.at : null, known: known[d.idx] });
  }

  // The per-cell layers, from who held each cell and what that settlement was then.
  const claim = claimsAt(h, year);
  const { hab, life: life0 } = h.fields;
  const state = new Uint16Array(n), culture = new Uint16Array(n), faith = new Uint16Array(n);
  const density = new Float32Array(n), life = new Float32Array(n);
  const share = new Float64Array(nS);
  for (let c = 0; c < n; c++) {
    const v = claim[c];
    if (!v) continue;
    if (!alive[v - 1]) {
      claim[c] = 0;
      continue;
    }
    share[v - 1] += hab[c] + 0.02;
    state[c] = stOf[v - 1] + 1;
    culture[c] = cuOf[v - 1] + 1;
    faith[c] = faOf[v - 1] + 1;
  }
  // A third of a settlement's people live in its own cell; the rest are spread over its land by how good the land is.
  let max = 0;
  for (let c = 0; c < n; c++) {
    const v = claim[c];
    let d = 0;
    if (v) {
      const i = v - 1;
      d = (0.67 * pop[i] * (hab[c] + 0.02)) / share[i];
      if (S[i].cell === c) d += 0.33 * pop[i];
      if (d > max) max = d;
      density[c] = d;
    }
    life[c] = life0[c] * (1 - Math.min(0.75, d / 6000));
  }
  view.cells = { settlement: claim, state, culture, faith, density, life };
  view.densityMax = max;
  view.totals = {
    pop: Math.round(total), settlements: view.settlements.length, states: view.states.length, cultures: view.cultures.length,
    faiths: view.faiths.length, wars, people: view.people.length,
  };
  return view;
}

// ---- people ----

const ROLE_RANK: Record<Role, number> = {
  ruler: 0, regent: 1, heir: 2, general: 3, leader: 4, claimant: 5, consort: 6, priest: 7, rebel: 8, inventor: 9, explorer: 10, founder: 11,
};
const ROLE_TITLE: Record<Role, string> = {
  ruler: 'Ruler', regent: 'Regent', heir: 'Heir', general: 'General', leader: 'Leader', claimant: 'Claimant in exile', consort: 'Consort', priest: 'Preacher',
  rebel: 'Rebel', inventor: 'Inventor', explorer: 'Explorer', founder: 'Founder',
};

/** The year the ruler of a state in a given year came to its throne. */
function reignFrom(st: State, year: number): number {
  let from = st.founded;
  for (let i = 0; i < st.rulerT.length; i += 2) {
    if (st.rulerT[i] > year) break;
    from = st.rulerT[i];
  }
  return from;
}

/** What a person chiefly was in a year: the weightiest of the roles they held then, or null. */
export function roleAt(p: Person, year: number): RoleSpan | null {
  let best: RoleSpan | null = null;
  for (const r of p.roles) {
    if (r.from > year || (r.to !== null && r.to <= year)) continue;
    if (!best || ROLE_RANK[r.role] < ROLE_RANK[best.role]) best = r;
  }
  return best;
}

/** How to call a person in a year: "Queen", "Heir", "Leader", "Daughter of Asha". */
/** A person's name in a year, without the general lookup: their names hold no other names. */
function personName(h: History, id: string, year: number): string {
  return lockedAt(h, id, year) || spanAt(h.people[h.index[id].idx].names, year);
}
export function titleAt(h: History, p: Person, year: number, role: RoleSpan | null = roleAt(p, year)): string {
  if (role) {
    if (role.role === 'ruler' && role.of && h.index[role.of]) {
      const st = h.states[h.index[role.of].idx];
      const w = tierWords(st.titles, Math.max(0, valueAt(st.tierT, year, 0)));
      return p.female ? w.female : w.male;
    }
    return ROLE_TITLE[role.role];
  }
  const parent = p.father ?? p.mother;
  if (parent) return `${p.female ? 'Daughter' : 'Son'} of ${personName(h, parent, year)}`;
  if (p.spouses.length) return `${p.female ? 'Wife' : 'Husband'} of ${personName(h, p.spouses[0], year)}`;
  return 'Of ' + nameOf(h, p.family, year);
}

/** The words for the traits that stand out in a person, the most marked first: "ambitious", "cruel". At most `max`. */
export function traitWords(traits: readonly number[], max = 2): string[] {
  return TRAITS.map((t, i) => ({ t, d: traits[i] - 50 }))
    .filter((x) => Math.abs(x.d) >= 18)
    .sort((a, b) => Math.abs(b.d) - Math.abs(a.d))
    .slice(0, max)
    .map((x) => TRAIT_WORDS[x.t][x.d > 0 ? 1 : 0]);
}

/** A person's nearest kin, as ids: parents, brothers and sisters (eldest first), spouses, children (eldest first). */
export function kinOf(h: History, id: string): { father: string | null; mother: string | null; siblings: string[]; spouses: string[]; children: string[] } {
  const p = h.people[h.index[id].idx];
  const byBirth = (ids: string[]) => ids.slice().sort((a, b) => h.people[h.index[a].idx].born - h.people[h.index[b].idx].born || (a < b ? -1 : 1));
  const sib = new Set<string>();
  for (const par of [p.father, p.mother]) if (par) for (const c of h.people[h.index[par].idx].children) if (c !== id) sib.add(c);
  return { father: p.father, mother: p.mother, siblings: byBirth([...sib]), spouses: p.spouses.slice(), children: byBirth(p.children) };
}

/** The house a person belongs to. */
export function familyOf(h: History, personId: string): Family {
  return h.families[h.index[h.people[h.index[personId].idx].family].idx];
}

/** The buffers of a view's layers, to hand to `postMessage` as its transfer list. */
export function viewTransferables(view: YearView): ArrayBuffer[] {
  const c = view.cells;
  return [c.settlement.buffer, c.state.buffer, c.culture.buffer, c.faith.buffer, c.density.buffer, c.life.buffer] as ArrayBuffer[];
}

// ---- hashes, for replay tests ----

class Hasher {
  private a = 2166136261;
  private b = 0x9e3779b9;
  num(v: number): this {
    // Whole numbers and fractions both: mix the value scaled to keep three decimals.
    const k = Math.round(v * 1000);
    const lo = k | 0, hi = Math.floor(k / 4294967296) | 0;
    this.a = Math.imul(this.a ^ lo, 16777619);
    this.a = Math.imul(this.a ^ hi, 16777619);
    this.b = Math.imul(this.b ^ lo, 0x85ebca6b) + 0x27d4eb2f;
    this.b ^= this.b >>> 13;
    return this;
  }
  str(s: string | null): this {
    if (s === null) return this.num(-1);
    this.num(s.length);
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      this.a = Math.imul(this.a ^ ch, 16777619);
      this.b = Math.imul(this.b ^ ch, 0x85ebca6b) + 0x27d4eb2f;
    }
    this.b ^= this.b >>> 13;
    return this;
  }
  list(l: ArrayLike<number>): this {
    this.num(l.length);
    for (let i = 0; i < l.length; i++) this.num(l[i]);
    return this;
  }
  names(l: NameSpan[]): this {
    for (const n of l) this.num(n.year).str(n.name);
    return this;
  }
  hex(): string {
    return (this.a >>> 0).toString(16).padStart(8, '0') + (this.b >>> 0).toString(16).padStart(8, '0');
  }
}

/** A short fingerprint of the chronicle alone. */
export function hashEvents(h: History, upTo = Infinity): string {
  const x = new Hasher();
  for (const e of h.events) {
    if (e.year > upTo) break;
    x.str(e.id).num(e.year).str(e.kind).str(e.ids.join(',')).num(e.cell).str(e.text).num(e.importance).str(e.first ?? null);
  }
  return x.hex();
}

/**
 * A short fingerprint of everything a history records: the chronicle, every entity with its
 * timelines, the routes, the claims and the yearly counts. Two histories with the same
 * fingerprint are, for all practical purposes, the same history.
 */
export function hashHistory(h: History): string {
  const x = new Hasher();
  x.str(h.version).num(h.cells).num(h.startYear).num(h.year).str(hashEvents(h));
  for (const s of h.settlements) {
    x.str(s.id).num(s.cell).num(s.founded).num(s.ended ?? -1e6).str(s.endCause).names(s.names).str(s.parent).str(s.refounds).str(s.pin);
    x.list(s.stateT).list(s.cultureT).list(s.faithT).list(s.knowT).list(s.popT).num(s.pop);
  }
  for (const s of h.states) {
    x.str(s.id).num(s.founded).num(s.ended ?? -1e6).str(s.endCause).names(s.names).str(s.parent).str(s.heir);
    x.list(s.capitalT).list(s.rulerT).list(s.tierT).list(s.members);
  }
  for (const c of h.cultures) x.str(c.id).num(c.founded).num(c.ended ?? -1e6).names(c.names).str(c.parent).num(c.count);
  for (const f of h.faiths) x.str(f.id).num(f.founded).num(f.ended ?? -1e6).names(f.names).str(f.parent).str(f.holySite).num(f.count);
  for (const p of h.people) {
    x.str(p.id).names(p.names).num(p.female ? 1 : 0).num(p.born).num(p.died ?? -1e6).str(p.cause).num(p.faded ?? -1e6).str(p.family).str(p.father).str(p.mother);
    x.str(p.spouses.join(',')).list(p.weds).str(p.children.join(',')).list(p.homeT).list(p.traits).str(p.epithet);
    for (const r of p.roles) x.str(r.role).num(r.from).num(r.to ?? -1e6).str(r.of).str(r.end ?? null);
  }
  for (const f of h.families) {
    x.str(f.id).names(f.names).str(f.founder).str(f.parent).num(f.ended ?? -1e6).str(f.members.join(','));
    for (const g of f.grudges) x.str(g.against).num(g.since).str(g.kind).str(g.cause).num(g.settled ?? -1e6);
  }
  for (const d of h.discoveries) {
    x.str(d.id).num(d.known).list(d.lost);
    for (const f of d.finds) x.str(f.by).str(f.at).num(f.year);
  }
  for (const w of h.wars) x.str(w.id).str(w.name).str(w.attacker).str(w.defender).num(w.start).num(w.end ?? -1e6).str(w.result).str(w.taken.join(','));
  for (const l of h.landmarks) x.str(l.id).str(l.kind).names(l.names).num(l.cell).num(l.from).str(l.about);
  for (const r of h.routes) x.num(r.a).num(r.b).str(r.kind).num(r.from).num(r.to ?? -1e6);
  for (const k of h.claims.keys) x.num(k.year).num(k.at).list(k.data);
  for (const d of h.claims.diffs) x.num(d.year).list(d.cells).list(d.vals);
  x.list(h.stats.pop).list(h.stats.settlements).list(h.stats.states).list(h.stats.cultures).list(h.stats.faiths).list(h.stats.wars);
  for (const p of h.pins) x.str(p.id).str(p.status).str(p.reason).str(p.entity);
  return x.hex();
}

/** A short fingerprint of one year's view. */
export function hashView(v: YearView): string {
  const x = new Hasher();
  x.num(v.year).num(v.eventCount).num(v.densityMax);
  for (const s of v.settlements) x.str(s.id).str(s.name).num(s.pop).str(s.culture).str(s.faith).str(s.state).num(s.capital ? 1 : 0).num(s.know);
  for (const p of v.people) x.str(p.id).str(p.name).num(p.age).str(p.role).str(p.title).str(p.home).str(p.state);
  for (const d of v.discoveries) x.str(d.id).num(d.year ?? -1e6).num(d.known);
  for (const s of v.states) x.str(s.id).str(s.name).str(s.tier).str(s.capital).str(s.ruler ? s.ruler.id : null).num(s.settlements).num(s.pop).str(s.atWar.join(','));
  for (const g of v.cultures) x.str(g.id).str(g.name).num(g.settlements).num(g.pop);
  for (const g of v.faiths) x.str(g.id).str(g.name).num(g.settlements).num(g.pop);
  for (const l of v.landmarks) x.str(l.id).str(l.name);
  for (const r of v.routes) x.str(r.a).str(r.b).str(r.kind);
  x.list(v.cells.settlement).list(v.cells.state).list(v.cells.culture).list(v.cells.faith).list(v.cells.density).list(v.cells.life);
  return x.hex();
}

/** Rough size in bytes of what a history keeps, by part: for watching memory. */
export function historySize(h: History): { claims: number; populations: number; timelines: number; events: number; fields: number; total: number } {
  let claims = 0, populations = 0, timelines = 0;
  for (const k of h.claims.keys) claims += k.data.byteLength;
  for (const d of h.claims.diffs) claims += d.cells.byteLength + d.vals.byteLength;
  for (const s of h.settlements) {
    populations += s.popT.length * 8;
    timelines += (s.stateT.length + s.cultureT.length + s.faithT.length) * 8;
  }
  for (const s of h.states) timelines += (s.capitalT.length + s.rulerT.length + s.tierT.length) * 8;
  let events = 0;
  for (const e of h.events) events += 120 + 2 * (e.id.length + e.text.length) + e.ids.reduce((a, i) => a + 2 * i.length + 16, 0);
  const f = h.fields;
  const fields = f.land.byteLength + f.coast.byteLength + f.river.byteLength + f.sea.byteLength + 7 * f.hab.byteLength;
  return { claims, populations, timelines, events, fields, total: claims + populations + timelines + events + fields };
}

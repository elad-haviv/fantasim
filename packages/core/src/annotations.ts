/**
 * Your own marks on a body's map: markers, zones, paths and labels, kept in
 * named groups (the "map layers") that can be hidden. They are inputs, like
 * everything else in the world file, and every change here returns a new
 * object and leaves the old one alone, so undo is just the previous world.
 *
 * Positions are longitude and latitude in degrees: east and north are positive.
 */
import { clipText } from './world';

export const MARKER_ICONS = [
  'pin', 'town', 'castle', 'tower', 'temple', 'camp', 'ruin', 'cave', 'mountain', 'tree', 'ship', 'battle', 'skull', 'star',
] as const;
export type MarkerIcon = (typeof MARKER_ICONS)[number];
export const ICON_LABELS: Record<MarkerIcon, string> = {
  pin: 'Pin', town: 'Town', castle: 'Castle', tower: 'Tower', temple: 'Temple', camp: 'Camp', ruin: 'Ruin', cave: 'Cave',
  mountain: 'Mountain', tree: 'Tree', ship: 'Ship', battle: 'Battle', skull: 'Skull', star: 'Star',
};

export const PATH_STYLES = ['solid', 'dashed'] as const;
export type PathStyle = (typeof PATH_STYLES)[number];
export const PATH_STYLE_LABELS: Record<PathStyle, string> = { solid: 'Solid', dashed: 'Dashed' };

export const LABEL_STYLES = ['regular', 'italic', 'bold', 'caps'] as const;
export type LabelStyle = (typeof LABEL_STYLES)[number];
export const LABEL_STYLE_LABELS: Record<LabelStyle, string> = {
  regular: 'Regular', italic: 'Italic', bold: 'Bold', caps: 'Spaced capitals',
};

/** [longitude, latitude] in degrees. */
export type LonLat = [number, number];

/** What every mark has. The optional fields are for later milestones and have no controls yet. */
interface MarkBase {
  /** Unique among the marks of one body. */
  id: string;
  /** Id of the group (map layer) it belongs to. */
  group: string;
  /** Later: the encyclopaedia entry this mark stands for. */
  entryId?: string;
  /** Later: the first and last year the mark exists. */
  from?: number;
  to?: number;
}

export interface Marker extends MarkBase {
  kind: 'marker';
  name: string;
  lon: number;
  lat: number;
  icon: MarkerIcon;
  /** `#rrggbb`. */
  colour: string;
  note: string;
  tags: string[];
}

export interface Zone extends MarkBase {
  kind: 'zone';
  name: string;
  /** The corners, in order. The last joins back to the first. */
  points: LonLat[];
  colour: string;
  /** Opacity of the fill, 0 to 1. */
  fill: number;
  note: string;
  tags: string[];
}

export interface Path extends MarkBase {
  kind: 'path';
  name: string;
  points: LonLat[];
  colour: string;
  /** Line width in pixels at zoom 1. */
  width: number;
  style: PathStyle;
  note: string;
  tags: string[];
}

export interface Label extends MarkBase {
  kind: 'label';
  text: string;
  lon: number;
  lat: number;
  /** Text height in pixels at zoom 1. */
  size: number;
  colour: string;
  style: LabelStyle;
}

export type Annotation = Marker | Zone | Path | Label;
export type AnnotationKind = Annotation['kind'];
export const ANNOTATION_KINDS = ['marker', 'path', 'zone', 'label'] as const;
export const ANNOTATION_KIND_LABELS: Record<AnnotationKind, string> = { marker: 'Marker', path: 'Path', zone: 'Zone', label: 'Label' };

/** A named set of marks that is shown or hidden together. */
export interface AnnotationGroup {
  id: string;
  name: string;
  hidden: boolean;
}

export interface Annotations {
  /** In the order the list shows them. The default group is always there. */
  groups: AnnotationGroup[];
  /** In drawing order within each kind: later ones are drawn on top. */
  items: Annotation[];
}

/** The group that is always there. It can be renamed and hidden, not deleted; marks of a deleted group move here. */
export const DEFAULT_GROUP = 'default';
export const DEFAULT_GROUP_NAME = 'General';

export const ANNOTATION_LIMITS = {
  groups: 32,
  items: 2000,
  /** Corners of one path or zone. */
  points: 500,
  tags: 16,
  tag: 40,
  name: 120,
  text: 200,
  note: 2000,
  width: [1, 12],
  fill: [0, 0.9],
  size: [10, 72],
  year: [-1e9, 1e9],
} as const;

export const MARK_DEFAULTS = {
  marker: { icon: 'pin' as MarkerIcon, colour: '#8a2a1e' },
  zone: { colour: '#8a2a1e', fill: 0.25 },
  path: { colour: '#2b2118', width: 2.5, style: 'solid' as PathStyle },
  label: { colour: '#2b2118', size: 20, style: 'regular' as LabelStyle },
};

/** The fewest corners a path or a zone can have. */
export const minPoints = (kind: 'path' | 'zone'): number => (kind === 'zone' ? 3 : 2);

export function emptyAnnotations(): Annotations {
  return { groups: [{ id: DEFAULT_GROUP, name: DEFAULT_GROUP_NAME, hidden: false }], items: [] };
}

const EMPTY = emptyAnnotations();
Object.freeze(EMPTY.groups[0]);
Object.freeze(EMPTY.groups);
Object.freeze(EMPTY.items);
Object.freeze(EMPTY);

/** A body's marks; a body that has none yet gives the empty set. */
export function annotationsOf(body: { annotations?: Annotations }): Annotations {
  return body.annotations ?? EMPTY;
}

/** The body with its marks replaced. */
export function withAnnotations<B extends { annotations?: Annotations }>(body: B, annotations: Annotations): B {
  return body.annotations === annotations ? body : { ...body, annotations };
}

// ---- cleaning: used by parseWorld and by every helper that takes values from outside ----

const fin = (v: unknown, def: number, lo: number, hi: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : def;
  return n < lo ? lo : n > hi ? hi : n;
};
// Cut by whole characters: a plain slice can leave half of an emoji or a letter without its marks.
const text = (v: unknown, max: number, def = ''): string => (typeof v === 'string' ? (v.length > max ? clipText(v, max) : v) : def);
/** What `cleanAnnotations` had to leave out because a list was over its limit: how many lists of each kind were cut. */
export interface AnnotationCuts {
  groups: number;
  items: number;
  points: number;
  tags: number;
}
const oneOf = <T extends string>(v: unknown, all: readonly T[], def: T): T =>
  typeof v === 'string' && (all as readonly string[]).includes(v) ? (v as T) : def;

/** A longitude in degrees brought into -180 to 180. */
export function wrapLon(lon: number): number {
  if (!Number.isFinite(lon)) return 0;
  const w = ((((lon + 180) % 360) + 360) % 360) - 180;
  return w === -180 && lon > 0 ? 180 : w;
}
const cleanLon = (v: unknown): number => (typeof v === 'number' ? wrapLon(v) : 0);
const cleanLat = (v: unknown): number => fin(v, 0, -90, 90);

/** `#rrggbb` in lower case; `#rgb` is widened; anything else gives the default. */
export function cleanColour(v: unknown, def: string): string {
  if (typeof v !== 'string') return def;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3];
  return def;
}

/** Tags from a list or from text with commas: trimmed, no empties, no repeats (whatever the case), within the limits. */
export function cleanTags(v: unknown, cut?: AnnotationCuts): string[] {
  const raw = typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of raw) {
    if (typeof t !== 'string') continue;
    const tag = clipText(t.trim().replace(/\s+/g, ' '), ANNOTATION_LIMITS.tag).trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    if (out.length >= ANNOTATION_LIMITS.tags) {
      if (cut) cut.tags++;
      break;
    }
    seen.add(key);
    out.push(tag);
  }
  return out;
}

function cleanPoints(v: unknown, cut?: AnnotationCuts): LonLat[] {
  const out: LonLat[] = [];
  for (const p of Array.isArray(v) ? v : []) {
    if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') continue;
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (out.length >= ANNOTATION_LIMITS.points) {
      if (cut) cut.points++;
      break;
    }
    out.push([wrapLon(p[0]), cleanLat(p[1])]);
  }
  return out;
}

/** One mark made safe, or null when it cannot be kept (unknown kind, or too few corners). `id` and `group` are checked by the caller. */
function cleanItem(raw: unknown, cut?: AnnotationCuts): Annotation | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const L = ANNOTATION_LIMITS;
  const base: MarkBase = { id: text(r.id, 80), group: text(r.group, 80, DEFAULT_GROUP) };
  if (typeof r.entryId === 'string' && r.entryId.length) base.entryId = r.entryId.slice(0, 80);
  if (typeof r.from === 'number' && Number.isFinite(r.from)) base.from = fin(r.from, 0, L.year[0], L.year[1]);
  if (typeof r.to === 'number' && Number.isFinite(r.to)) base.to = fin(r.to, 0, L.year[0], L.year[1]);
  const D = MARK_DEFAULTS;
  switch (r.kind) {
    case 'marker':
      return {
        ...base, kind: 'marker', name: text(r.name, L.name), lon: cleanLon(r.lon), lat: cleanLat(r.lat),
        icon: oneOf(r.icon, MARKER_ICONS, D.marker.icon), colour: cleanColour(r.colour, D.marker.colour),
        note: text(r.note, L.note), tags: cleanTags(r.tags, cut),
      };
    case 'label':
      return {
        ...base, kind: 'label', text: text(r.text, L.text), lon: cleanLon(r.lon), lat: cleanLat(r.lat),
        size: fin(r.size, D.label.size, L.size[0], L.size[1]), colour: cleanColour(r.colour, D.label.colour),
        style: oneOf(r.style, LABEL_STYLES, D.label.style),
      };
    case 'path': {
      const points = cleanPoints(r.points, cut);
      if (points.length < minPoints('path')) return null;
      return {
        ...base, kind: 'path', name: text(r.name, L.name), points, colour: cleanColour(r.colour, D.path.colour),
        width: fin(r.width, D.path.width, L.width[0], L.width[1]), style: oneOf(r.style, PATH_STYLES, D.path.style),
        note: text(r.note, L.note), tags: cleanTags(r.tags, cut),
      };
    }
    case 'zone': {
      const points = cleanPoints(r.points, cut);
      if (points.length < minPoints('zone')) return null;
      return {
        ...base, kind: 'zone', name: text(r.name, L.name), points, colour: cleanColour(r.colour, D.zone.colour),
        fill: fin(r.fill, D.zone.fill, L.fill[0], L.fill[1]), note: text(r.note, L.note), tags: cleanTags(r.tags, cut),
      };
    }
    default:
      return null;
  }
}

/**
 * Marks read from a file, made safe: counts are capped, coordinates, numbers, text and colours are checked, ids are
 * made unique, the default group is put back if it is missing and a mark in an unknown group moves to the default one.
 */
export function cleanAnnotations(raw: unknown, cut?: AnnotationCuts): Annotations {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const groups: AnnotationGroup[] = [];
  const groupIds = new Set<string>();
  for (const g of Array.isArray(r.groups) ? r.groups : []) {
    if (!g || typeof g !== 'object') continue;
    const q = g as Record<string, unknown>;
    const id = text(q.id, 80);
    if (!id || groupIds.has(id)) continue;
    if (groups.length >= ANNOTATION_LIMITS.groups) {
      if (cut) cut.groups++;
      break;
    }
    groupIds.add(id);
    const name = text(q.name, ANNOTATION_LIMITS.name).trim();
    groups.push({ id, name: name || (id === DEFAULT_GROUP ? DEFAULT_GROUP_NAME : 'Group'), hidden: q.hidden === true });
  }
  if (!groupIds.has(DEFAULT_GROUP)) {
    // Room is made for the default group, which the rest of the app counts on.
    if (groups.length >= ANNOTATION_LIMITS.groups) groupIds.delete(groups.pop()!.id);
    groups.unshift({ id: DEFAULT_GROUP, name: DEFAULT_GROUP_NAME, hidden: false });
    groupIds.add(DEFAULT_GROUP);
  }
  const items: Annotation[] = [];
  const ids = new Set<string>();
  for (const it of Array.isArray(r.items) ? r.items : []) {
    const item = cleanItem(it, cut);
    if (!item) continue;
    if (items.length >= ANNOTATION_LIMITS.items) {
      if (cut) cut.items++;
      break;
    }
    if (!groupIds.has(item.group)) item.group = DEFAULT_GROUP;
    if (!item.id || ids.has(item.id)) item.id = nextId(ids, 'mark');
    ids.add(item.id);
    items.push(item);
  }
  return { groups, items };
}

function nextId(used: Set<string>, prefix: string): string {
  let n = used.size + 1;
  while (used.has(`${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

// ---- marks ----

export function findAnnotation(a: Annotations, id: string | null | undefined): Annotation | null {
  return id ? (a.items.find((x) => x.id === id) ?? null) : null;
}

/** What a mark is called in lists: its name, or its text for a label. */
export function annotationName(item: Annotation): string {
  const name = (item.kind === 'label' ? item.text : item.name).trim();
  return name || `Unnamed ${ANNOTATION_KIND_LABELS[item.kind].toLowerCase()}`;
}

/** A name for a new mark that no other mark of its kind has: "Marker 3". */
export function freshName(a: Annotations, kind: AnnotationKind): string {
  const taken = new Set(a.items.filter((x) => x.kind === kind).map((x) => (x.kind === 'label' ? x.text : x.name)));
  let n = taken.size + 1;
  while (taken.has(`${ANNOTATION_KIND_LABELS[kind]} ${n}`)) n++;
  return `${ANNOTATION_KIND_LABELS[kind]} ${n}`;
}

export interface AddedMark {
  annotations: Annotations;
  /** Id of the new mark or group, or null when nothing was added (a limit was reached, or the mark was not valid). */
  id: string | null;
}

/** What `addAnnotation` needs: the kind and where it is. Everything else has a default. */
export type NewAnnotation =
  | ({ kind: 'marker'; lon: number; lat: number } & Partial<Omit<Marker, 'kind' | 'id'>>)
  | ({ kind: 'label'; lon: number; lat: number } & Partial<Omit<Label, 'kind' | 'id'>>)
  | ({ kind: 'path'; points: LonLat[] } & Partial<Omit<Path, 'kind' | 'id'>>)
  | ({ kind: 'zone'; points: LonLat[] } & Partial<Omit<Zone, 'kind' | 'id'>>);

/** Add a mark. It gets a fresh id and, unless one is given, a name such as "Marker 3"; an unknown group becomes the default one. */
export function addAnnotation(a: Annotations, draft: NewAnnotation): AddedMark {
  if (a.items.length >= ANNOTATION_LIMITS.items) return { annotations: a, id: null };
  const named = draft.kind === 'label' ? { text: freshName(a, 'label'), ...draft } : { name: freshName(a, draft.kind), ...draft };
  const item = cleanItem({ ...named, id: 'new' });
  if (!item) return { annotations: a, id: null };
  item.id = nextId(new Set(a.items.map((x) => x.id)), 'mark');
  if (!a.groups.some((g) => g.id === item.group)) item.group = DEFAULT_GROUP;
  return { annotations: { ...a, items: [...a.items, item] }, id: item.id };
}

/**
 * Change a mark's fields. The result is cleaned like a file is, so a bad colour or a width out of range cannot get in.
 * The id and the kind never change; a change that would leave a path or zone with too few corners is ignored.
 */
export function updateAnnotation(a: Annotations, id: string, patch: Partial<Omit<Marker, 'kind' | 'id'>> | Partial<Omit<Zone, 'kind' | 'id'>> | Partial<Omit<Path, 'kind' | 'id'>> | Partial<Omit<Label, 'kind' | 'id'>>): Annotations {
  const old = findAnnotation(a, id);
  if (!old) return a;
  const next = cleanItem({ ...old, ...patch, id: old.id, kind: old.kind });
  if (!next) return a;
  if (!a.groups.some((g) => g.id === next.group)) next.group = old.group;
  return { ...a, items: a.items.map((x) => (x.id === id ? next : x)) };
}

export function deleteAnnotation(a: Annotations, id: string): Annotations {
  return a.items.some((x) => x.id === id) ? { ...a, items: a.items.filter((x) => x.id !== id) } : a;
}

/** Put a marker or a label somewhere else. */
export function moveAnnotation(a: Annotations, id: string, lon: number, lat: number): Annotations {
  const old = findAnnotation(a, id);
  if (!old || (old.kind !== 'marker' && old.kind !== 'label')) return a;
  return updateAnnotation(a, id, { lon, lat });
}

const shaped = (a: Annotations, id: string): Path | Zone | null => {
  const item = findAnnotation(a, id);
  return item && (item.kind === 'path' || item.kind === 'zone') ? item : null;
};
const withPoints = (a: Annotations, id: string, points: LonLat[]): Annotations =>
  ({ ...a, items: a.items.map((x) => (x.id === id ? ({ ...x, points } as Annotation) : x)) });

/** Move one corner of a path or zone. */
export function movePoint(a: Annotations, id: string, index: number, lon: number, lat: number): Annotations {
  const item = shaped(a, id);
  if (!item || !Number.isInteger(index) || index < 0 || index >= item.points.length) return a;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return a;
  return withPoints(a, id, item.points.map((p, i) => (i === index ? [wrapLon(lon), cleanLat(lat)] : p)));
}

/** Put a new corner before the one at `index` (or at the end when `index` is the number of corners). */
export function insertPoint(a: Annotations, id: string, index: number, lon: number, lat: number): Annotations {
  const item = shaped(a, id);
  if (!item || !Number.isInteger(index) || index < 0 || index > item.points.length) return a;
  if (item.points.length >= ANNOTATION_LIMITS.points || !Number.isFinite(lon) || !Number.isFinite(lat)) return a;
  const points = item.points.slice();
  points.splice(index, 0, [wrapLon(lon), cleanLat(lat)]);
  return withPoints(a, id, points);
}

/** Take a corner away. A path keeps at least two and a zone at least three, so the last ones cannot go. */
export function deletePoint(a: Annotations, id: string, index: number): Annotations {
  const item = shaped(a, id);
  if (!item || !Number.isInteger(index) || index < 0 || index >= item.points.length) return a;
  if (item.points.length <= minPoints(item.kind)) return a;
  return withPoints(a, id, item.points.filter((_, i) => i !== index));
}

// ---- groups ----

export function findGroup(a: Annotations, id: string): AnnotationGroup | null {
  return a.groups.find((g) => g.id === id) ?? null;
}

export function addGroup(a: Annotations, name?: string): AddedMark {
  if (a.groups.length >= ANNOTATION_LIMITS.groups) return { annotations: a, id: null };
  const id = nextId(new Set(a.groups.map((g) => g.id)), 'group');
  const names = new Set(a.groups.map((g) => g.name));
  let label = text(name, ANNOTATION_LIMITS.name).trim();
  for (let n = a.groups.length + 1; !label || (name === undefined && names.has(label)); n++) label = `Group ${n}`;
  return { annotations: { ...a, groups: [...a.groups, { id, name: label, hidden: false }] }, id };
}

/** Rename a group. An empty name is ignored. */
export function renameGroup(a: Annotations, id: string, name: string): Annotations {
  const label = text(name, ANNOTATION_LIMITS.name).trim();
  const g = findGroup(a, id);
  if (!g || !label || g.name === label) return a;
  return { ...a, groups: a.groups.map((x) => (x.id === id ? { ...x, name: label } : x)) };
}

export function setGroupHidden(a: Annotations, id: string, hidden: boolean): Annotations {
  const g = findGroup(a, id);
  if (!g || g.hidden === hidden) return a;
  return { ...a, groups: a.groups.map((x) => (x.id === id ? { ...x, hidden } : x)) };
}

/** Delete a group. Its marks move to the default group, which cannot itself be deleted. */
export function deleteGroup(a: Annotations, id: string): Annotations {
  if (id === DEFAULT_GROUP || !findGroup(a, id)) return a;
  return {
    groups: a.groups.filter((g) => g.id !== id),
    items: a.items.map((x) => (x.group === id ? { ...x, group: DEFAULT_GROUP } : x)),
  };
}

export function groupItems(a: Annotations, groupId: string): Annotation[] {
  return a.items.filter((x) => x.group === groupId);
}

/** The marks in groups that are shown. */
export function visibleAnnotations(a: Annotations): Annotation[] {
  const hidden = new Set(a.groups.filter((g) => g.hidden).map((g) => g.id));
  return hidden.size ? a.items.filter((x) => !hidden.has(x.group)) : a.items;
}

// ---- geometry on the sphere ----

export type Vec3 = [number, number, number];
const RAD = Math.PI / 180;

/** Longitude and latitude in degrees to a unit vector (z north), the same frame the map uses. */
export function lonLatToXYZ(lon: number, lat: number): Vec3 {
  const cp = Math.cos(lat * RAD);
  return [cp * Math.cos(lon * RAD), cp * Math.sin(lon * RAD), Math.sin(lat * RAD)];
}

export function xyzToLonLat(v: Vec3): LonLat {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [Math.atan2(v[1], v[0]) / RAD, Math.asin(Math.max(-1, Math.min(1, v[2] / len))) / RAD];
}

/** The angle between two places, in degrees along the great circle. */
export function angleBetween(a: LonLat, b: LonLat): number {
  const p = lonLatToXYZ(a[0], a[1]), q = lonLatToXYZ(b[0], b[1]);
  const cross = Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]);
  return Math.atan2(cross, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]) / RAD;
}

/** The place a fraction `t` of the way from `a` to `b` along the great circle. */
export function interpolate(a: LonLat, b: LonLat, t: number): LonLat {
  return xyzToLonLat(slerp(lonLatToXYZ(a[0], a[1]), lonLatToXYZ(b[0], b[1]), t));
}

function slerp(p: Vec3, q: Vec3, t: number): Vec3 {
  const dot = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
  const w = Math.acos(dot);
  const s = Math.sin(w);
  if (s < 1e-9) return t < 0.5 ? p : q; // the same place, or opposite places with no single shortest way
  const u = Math.sin((1 - t) * w) / s, v = Math.sin(t * w) / s;
  return [p[0] * u + q[0] * v, p[1] * u + q[1] * v, p[2] * u + q[2] * v];
}

/**
 * The line through the points along great circles, as unit vectors no more than `stepDeg` apart. Every corner is
 * in the result; a closed line ends where it began. This is what makes a long path curve the right way on any map.
 */
export function greatCircleLine(points: LonLat[], closed = false, stepDeg = 1): Vec3[] {
  const out: Vec3[] = [];
  const n = points.length;
  if (!n) return out;
  const step = Math.max(0.05, stepDeg);
  const v = points.map((p) => lonLatToXYZ(p[0], p[1]));
  out.push(v[0]);
  const edges = closed && n > 1 ? n : n - 1;
  for (let i = 0; i < edges; i++) {
    const p = v[i], q = v[(i + 1) % n];
    const dot = Math.max(-1, Math.min(1, p[0] * q[0] + p[1] * q[1] + p[2] * q[2]));
    const parts = Math.max(1, Math.ceil(Math.acos(dot) / RAD / step));
    for (let k = 1; k < parts; k++) out.push(slerp(p, q, k / parts));
    out.push(q);
  }
  return out;
}

/** The middle of a mark, for flying the map to it: its own place, or the centre of its corners on the sphere. */
export function annotationCentre(item: Annotation): LonLat {
  if (item.kind === 'marker' || item.kind === 'label') return [item.lon, item.lat];
  const c: Vec3 = [0, 0, 0];
  for (const p of item.points) {
    const v = lonLatToXYZ(p[0], p[1]);
    c[0] += v[0];
    c[1] += v[1];
    c[2] += v[2];
  }
  if (Math.hypot(c[0], c[1], c[2]) < 1e-9) return item.points[0] ?? [0, 0];
  return xyzToLonLat(c);
}

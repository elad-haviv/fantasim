/**
 * The encyclopaedia's authored part: what you wrote about the world, kept in the world file as `WorldFile.lore`.
 *
 * The simulation and the map make most entries; this keeps only what you add to them (an article, tags, your own
 * fields, the folder you put it in, pictures) and the notes you write about things the simulation knows nothing of.
 * A record is found by its key: the entry id for world-level entries (`note:…`, a body or system id) and
 * `<body id>/<entry id>` for things that belong to one body's map or history (a settlement `s:…`, a mark `mark:…`),
 * so a rerun of history, which keeps ids, keeps what you wrote.
 *
 * Every change returns a new object and leaves the old one alone, so undo is just the previous world.
 */
import { clipText, type WorldFile } from './world';

export interface LoreRecord {
  /** The entry it belongs to: a simulator id, a body or system id, `mark:<id>`, or `note:<id>`. */
  id: string;
  /** For a thing of one body's history or map: that body's id. Absent for notes and world-level entries. */
  body?: string;
  /**
   * For a note: its title. For anything else: the name it had when you last changed it, so an entry whose thing
   * is not in the history on hand (not run yet, or run differently) can still be listed by name.
   */
  title: string;
  /** For a note only: what kind of thing it is about, in your own word ("Order", "Myth"). Empty for none. */
  noteKind?: string;
  /** Your article, in Markdown with [[wikilinks]]. */
  text: string;
  tags: string[];
  /** Your own fields, shown beside the simulation's. A field of the same name as a generated one replaces it. */
  fields: Record<string, string>;
  /** Id of the folder you put it in, or null for its default place. */
  folder: string | null;
  /** Ids of pictures in `Lore.images`, in order. The first is shown at the top of the article. */
  images: string[];
  created: string;
  modified: string;
}

export interface LoreFolder {
  id: string;
  name: string;
  /** Id of the folder it is in, or null at the top. */
  parent: string | null;
}

/** A picture of an entry: a portrait, a coat of arms, a sketch. A PNG or JPEG data URL, scaled down when loaded. */
export interface LoreImage {
  id: string;
  /** A caption, such as the file name it was loaded from. */
  name: string;
  w: number;
  h: number;
  url: string;
}

export interface Lore {
  /** By key: see `loreKey`. */
  entries: Record<string, LoreRecord>;
  folders: LoreFolder[];
  images: Record<string, LoreImage>;
}

export const LORE_LIMITS = {
  entries: 5000,
  folders: 500,
  images: 300,
  imagesPerEntry: 12,
  tags: 32,
  tag: 40,
  fields: 40,
  fieldName: 60,
  fieldValue: 400,
  title: 200,
  text: 100_000,
  /** The longest side a picture is scaled down to when it is loaded. */
  imageSide: 1024,
  /** Longest data URL kept for one picture. */
  imageUrl: 3_000_000,
} as const;

/** The key a record is kept under: the id alone for world-level entries, `<body>/<id>` for one body's things. */
export function loreKey(id: string, body?: string | null): string {
  return body ? `${body}/${id}` : id;
}

/** Entry ids that belong to one body: the simulator's things and the map's marks. Notes, bodies and systems do not. */
export function isBodyScoped(id: string): boolean {
  return !id.startsWith('note:') && /^(s|st|c|f|p|h|d|w|lm|mark):/.test(id);
}

export function emptyLore(): Lore {
  return { entries: {}, folders: [], images: {} };
}

const EMPTY = emptyLore();
/** A world's lore; a world that has none yet reads as empty. */
export function loreOf(world: { lore?: Lore }): Lore {
  return world.lore ?? EMPTY;
}

/** The world with its lore replaced. */
export function withLore(world: WorldFile, lore: Lore): WorldFile {
  return world.lore === lore ? world : { ...world, lore };
}

/** A fresh record for an entry, with nothing written yet. */
export function blankRecord(id: string, title: string, now: string, body?: string | null): LoreRecord {
  const r: LoreRecord = { id, title: clipText(title, LORE_LIMITS.title), text: '', tags: [], fields: {}, folder: null, images: [], created: now, modified: now };
  if (body) r.body = body;
  return r;
}

/** Tags as kept: trimmed, cut to length, without blanks and repeats (whatever the case), at most `LORE_LIMITS.tags`. */
export function cleanLoreTags(v: unknown, max: number = LORE_LIMITS.tags, shortened?: { n: number }): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const t of v) {
    if (out.length >= max) break;
    if (typeof t !== 'string') continue;
    const whole = t.trim().replace(/\s+/g, ' ');
    const clean = clipText(whole, LORE_LIMITS.tag).trim();
    const k = clean.toLowerCase();
    if (!clean || seen.has(k)) continue;
    if (shortened && clean !== whole) shortened.n++;
    seen.add(k);
    out.push(clean);
  }
  return out;
}

/** Fields as kept: names trimmed and unique, values as text, at most `LORE_LIMITS.fields`. */
export function cleanLoreFields(v: unknown, max: number = LORE_LIMITS.fields, shortened?: { n: number }): Record<string, string> {
  const out: Record<string, string> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  let n = 0;
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (n >= max) break;
    const name = clipText(k.trim(), LORE_LIMITS.fieldName).trim();
    if (!name || name in out) continue;
    const value = typeof raw === 'string' ? raw : typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : null;
    if (value === null) continue;
    out[name] = clipText(value, LORE_LIMITS.fieldValue);
    if (shortened && (name !== k.trim() || out[name] !== value)) shortened.n++;
    n++;
  }
  return out;
}

const LORE_IMAGE_URL = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * True when a picture's data URL is one that can be shown: a PNG, JPEG or WebP data URL whose base64 is whole and
 * whose bytes start as such a picture does. A file can hold a URL of the right shape with nothing behind it.
 */
export function pictureReadable(url: string): boolean {
  if (url.length > LORE_LIMITS.imageUrl || !LORE_IMAGE_URL.test(url)) return false;
  const data = url.slice(url.indexOf(',') + 1);
  if (data.length % 4 === 1 || data.length < 16) return false;
  let head: string;
  try {
    head = atob(data.slice(0, 16));
  } catch {
    return false;
  }
  const b = (i: number) => head.charCodeAt(i);
  const png = head.startsWith('\x89PNG\r\n\x1a\n');
  const jpeg = b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff;
  const webp = head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP';
  return png || jpeg || webp;
}
const text = (v: unknown, max: number): string => (typeof v === 'string' ? clipText(v, max) : '');
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const goodId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** What `cleanLore` had to leave out of a file, cut short or drop as a repeat. */
export interface LoreCuts {
  /** Lists longer than kept: what, how many there were, how many are kept. */
  over: { what: string; had: number; kept: number }[];
  /** Records, folders or pictures that could not be read at all. */
  unreadable: number;
  /** Pictures that were not a whole PNG, JPEG or WebP data URL of a sensible size. */
  badImages: number;
  /** Whole parts that were not what they should be, so nothing in them could be read: 'lore', 'entries', 'folders', 'pictures'. */
  broken: ('lore' | 'entries' | 'folders' | 'pictures')[];
  /** Entries that had more of these than an entry keeps. */
  tooMany: { tags: number; fields: number; pictures: number };
  /** Entries whose article or title was longer than kept. */
  long: { text: number; title: number };
  /** Tags and fields that were longer than kept. */
  shortened: number;
  /** Entries and pictures that had the id of an earlier one; the first is kept. */
  sameId: { entries: number; pictures: number };
  /** Folders renamed because another in the same place had their name: the names they now have. */
  renamedFolders: string[];
}

/** Nothing left out yet: what `cleanLore` fills in. */
export function noLoreCuts(): LoreCuts {
  return { over: [], unreadable: 0, badImages: 0, broken: [], tooMany: { tags: 0, fields: 0, pictures: 0 }, long: { text: 0, title: 0 }, shortened: 0, sameId: { entries: 0, pictures: 0 }, renamedFolders: [] };
}

/**
 * Lore from a file or from the outside: unknown fields dropped, text cut to its limits, folders that point at
 * nothing or round in a circle put at the top, pictures that cannot be read left out (and their uses with them).
 */
export function cleanLore(raw: unknown, cuts?: LoreCuts, remap: (id: string) => string = (id) => id): Lore {
  const c: LoreCuts = cuts ?? noLoreCuts();
  if (!isRecord(raw)) {
    c.broken.push('lore');
    return emptyLore();
  }
  const L = LORE_LIMITS;
  if (raw.images !== undefined && !isRecord(raw.images)) c.broken.push('pictures');
  if (raw.folders !== undefined && !Array.isArray(raw.folders)) c.broken.push('folders');
  if (raw.entries !== undefined && !isRecord(raw.entries)) c.broken.push('entries');

  // Pictures first: entries may only keep the ones that are there.
  const images: Record<string, LoreImage> = {};
  const rawImages = isRecord(raw.images) ? Object.values(raw.images) : [];
  if (rawImages.length > L.images) c.over.push({ what: 'pictures in the encyclopaedia', had: rawImages.length, kept: L.images });
  for (const im of rawImages.slice(0, L.images)) {
    if (!isRecord(im) || !goodId(im.id)) {
      c.unreadable++;
      continue;
    }
    const w = im.w, h = im.h;
    const ok =
      typeof im.url === 'string' && pictureReadable(im.url) &&
      typeof w === 'number' && typeof h === 'number' && Number.isInteger(w) && Number.isInteger(h) && w >= 1 && h >= 1 && w <= L.imageSide && h <= L.imageSide;
    if (!ok) {
      c.badImages++;
      continue;
    }
    if (images[im.id]) {
      c.sameId.pictures++;
      continue;
    }
    images[im.id] = { id: im.id, name: text(im.name, L.title), w: w as number, h: h as number, url: im.url as string };
  }

  // Folders: unique ids, and every parent a folder that is there, with no circles.
  const rawFolders = Array.isArray(raw.folders) ? raw.folders : [];
  if (rawFolders.length > L.folders) c.over.push({ what: 'folders in the encyclopaedia', had: rawFolders.length, kept: L.folders });
  const folders: LoreFolder[] = [];
  const fids = new Set<string>();
  for (const f of rawFolders.slice(0, L.folders)) {
    if (!isRecord(f) || !goodId(f.id) || fids.has(f.id)) {
      c.unreadable++;
      continue;
    }
    fids.add(f.id);
    folders.push({ id: f.id, name: clipText(typeof f.name === 'string' ? f.name.trim() : '', L.title).trim() || 'Folder', parent: goodId(f.parent) ? f.parent : null });
  }
  const byId = new Map(folders.map((f) => [f.id, f]));
  for (const f of folders) {
    if (f.parent !== null && !byId.has(f.parent)) f.parent = null;
    // Walk up: a folder met twice means a circle, which is broken at this folder.
    const seen = new Set<string>([f.id]);
    for (let p = f.parent; p !== null; p = byId.get(p)?.parent ?? null) {
      if (seen.has(p)) {
        f.parent = null;
        break;
      }
      seen.add(p);
    }
  }
  // Two folders in one place with one name would show as one, so the later one takes a number.
  for (let i = 0; i < folders.length; i++) {
    const f = folders[i];
    const name = freeFolderName(folders.slice(0, i), f.parent, f.name, f.id);
    if (name !== f.name) {
      f.name = name;
      c.renamedFolders.push(name);
    }
  }

  const entries: Record<string, LoreRecord> = {};
  const rawEntries = isRecord(raw.entries) ? Object.values(raw.entries) : [];
  if (rawEntries.length > L.entries) c.over.push({ what: 'entries in the encyclopaedia', had: rawEntries.length, kept: L.entries });
  for (const e of rawEntries.slice(0, L.entries)) {
    if (!isRecord(e) || !goodId(e.id)) {
      c.unreadable++;
      continue;
    }
    // A body or system whose id the file reader had to change keeps its records.
    const body = goodId(e.body) ? remap(e.body) : undefined;
    const id = body ? e.id : remap(e.id);
    const key = loreKey(id, body);
    if (entries[key]) {
      c.sameId.entries++;
      continue;
    }
    const now = new Date(0).toISOString();
    const pics = [...new Set(Array.isArray(e.images) ? e.images.filter((i): i is string => typeof i === 'string' && i in images) : [])];
    const short = { n: 0 };
    const tags = cleanLoreTags(e.tags, Infinity, short);
    const fields = cleanLoreFields(e.fields, Infinity, short);
    const title = typeof e.title === 'string' ? e.title.trim() : '';
    const r: LoreRecord = {
      id,
      title: clipText(title, L.title).trim(),
      text: text(e.text, L.text),
      tags: tags.slice(0, L.tags),
      fields: Object.fromEntries(Object.entries(fields).slice(0, L.fields)),
      folder: goodId(e.folder) && fids.has(e.folder) ? e.folder : null,
      images: pics.slice(0, L.imagesPerEntry),
      created: goodId(e.created) ? e.created : now,
      modified: goodId(e.modified) ? e.modified : now,
    };
    if (body) r.body = body;
    if (typeof e.noteKind === 'string' && e.noteKind.trim()) r.noteKind = clipText(e.noteKind.trim(), L.tag);
    if (r.id.startsWith('note:') && !r.title) r.title = 'Untitled note';
    if (tags.length > L.tags) c.tooMany.tags++;
    if (Object.keys(fields).length > L.fields) c.tooMany.fields++;
    if (pics.length > L.imagesPerEntry) c.tooMany.pictures++;
    if (typeof e.text === 'string' && r.text !== e.text) c.long.text++;
    if (clipText(title, L.title) !== title) c.long.title++;
    c.shortened += short.n;
    entries[key] = r;
  }
  // A picture only an entry's cut-off pictures used goes with them.
  return dropUnused({ entries, folders, images });
}

/** Sentences for `readWorld`'s warnings about what `cleanLore` left out. */
export function loreWarnings(c: LoreCuts): string[] {
  const L = LORE_LIMITS;
  const out: string[] = [];
  const parts = { entries: 'entries', folders: 'folders', pictures: 'pictures' } as const;
  for (const b of c.broken) {
    out.push(b === 'lore' ? 'The encyclopaedia in the file could not be read and was left out.' : `The ${parts[b]} of the encyclopaedia could not be read and were left out.`);
  }
  out.push(...c.over.map((o) => `The file had ${o.had} ${o.what}; Fantasim keeps the first ${o.kept}.`));
  const many = (n: number, what: string, max: number) =>
    n && out.push(`${n === 1 ? 'An entry' : `${n} entries`} in the encyclopaedia had more than ${max} ${what}; the first ${max} are kept.`);
  many(c.tooMany.tags, 'tags', L.tags);
  many(c.tooMany.fields, 'fields', L.fields);
  many(c.tooMany.pictures, 'pictures', L.imagesPerEntry);
  if (c.long.text) out.push(`${c.long.text === 1 ? 'An article' : `${c.long.text} articles`} in the encyclopaedia had more than ${L.text.toLocaleString('en')} characters and ${c.long.text === 1 ? 'was' : 'were'} cut short.`);
  if (c.long.title) out.push(`${c.long.title === 1 ? 'A title' : `${c.long.title} titles`} in the encyclopaedia had more than ${L.title} characters and ${c.long.title === 1 ? 'was' : 'were'} cut short.`);
  if (c.shortened) out.push(c.shortened === 1 ? 'A tag or field in the encyclopaedia was too long and was cut short.' : `${c.shortened} tags and fields in the encyclopaedia were too long and were cut short.`);
  const rf = c.renamedFolders;
  if (rf.length) {
    const names = rf.slice(0, 3).map((n) => `“${n}”`).join(', ') + (rf.length > 3 ? ' and others' : '');
    out.push(`${rf.length === 1 ? 'A folder' : `${rf.length} folders`} in the encyclopaedia had the same name as another in the same place, so ${rf.length === 1 ? 'it is' : 'they are'} now called ${names}.`);
  }
  if (c.sameId.entries) out.push(`${c.sameId.entries === 1 ? 'An entry' : `${c.sameId.entries} entries`} in the encyclopaedia had the same id as an earlier one and ${c.sameId.entries === 1 ? 'was' : 'were'} left out.`);
  if (c.sameId.pictures) out.push(`${c.sameId.pictures === 1 ? 'A picture' : `${c.sameId.pictures} pictures`} in the encyclopaedia had the same id as an earlier one and ${c.sameId.pictures === 1 ? 'was' : 'were'} left out.`);
  if (c.unreadable) out.push(`${c.unreadable === 1 ? 'One part' : `${c.unreadable} parts`} of the encyclopaedia could not be read and ${c.unreadable === 1 ? 'was' : 'were'} left out.`);
  if (c.badImages) out.push(`${c.badImages === 1 ? 'A picture' : `${c.badImages} pictures`} in the encyclopaedia could not be read and ${c.badImages === 1 ? 'was' : 'were'} left out.`);
  return out;
}

/** A record, if there is one. */
export function recordOf(lore: Lore, key: string): LoreRecord | null {
  return lore.entries[key] ?? null;
}

/** The text of a record's article, tags and fields as they would be kept. */
function tidy(r: LoreRecord): LoreRecord {
  return {
    ...r,
    title: clipText(r.title, LORE_LIMITS.title),
    text: clipText(r.text, LORE_LIMITS.text),
    tags: cleanLoreTags(r.tags),
    fields: cleanLoreFields(r.fields),
    images: r.images.slice(0, LORE_IMAGE_CAP),
  };
}
const LORE_IMAGE_CAP = LORE_LIMITS.imagesPerEntry;

/**
 * The lore with one record changed, or made if it was not there yet (from `base`). `now` stamps it as modified.
 * Null when the encyclopaedia is full and this would be a new record.
 */
export function withRecord(lore: Lore, key: string, base: LoreRecord, patch: Partial<Omit<LoreRecord, 'id' | 'body' | 'created'>>, now: string): Lore | null {
  const old = lore.entries[key];
  if (!old && Object.keys(lore.entries).length >= LORE_LIMITS.entries) return null;
  const next = tidy({ ...(old ?? base), ...patch, modified: now });
  return { ...lore, entries: { ...lore.entries, [key]: next } };
}

/** The lore without a record. Pictures no other record uses go with it. */
export function withoutRecord(lore: Lore, key: string): Lore {
  if (!lore.entries[key]) return lore;
  const entries = { ...lore.entries };
  delete entries[key];
  return dropUnused({ ...lore, entries });
}

/** Pictures no record uses are not kept. */
function dropUnused(lore: Lore): Lore {
  const used = new Set<string>();
  for (const r of Object.values(lore.entries)) for (const i of r.images) used.add(i);
  const ids = Object.keys(lore.images);
  if (ids.every((i) => used.has(i))) return lore;
  const images: Record<string, LoreImage> = {};
  for (const i of ids) if (used.has(i)) images[i] = lore.images[i];
  return { ...lore, images };
}

/** An id not yet used among `taken`, made from a prefix and a counter. */
function freshId(prefix: string, taken: (id: string) => boolean, seed = Date.now()): string {
  let n = Math.abs(seed) % 1_000_000;
  let id = `${prefix}${n.toString(36)}`;
  while (taken(id)) id = `${prefix}${(++n).toString(36)}`;
  return id;
}

/** A new note. Returns the lore and the note's key (which is its id), or null when the encyclopaedia is full. */
export function addNote(lore: Lore, title: string, now: string, folder: string | null = null, seed?: number): { lore: Lore; id: string } | null {
  if (Object.keys(lore.entries).length >= LORE_LIMITS.entries) return null;
  const id = freshId('note:', (k) => k in lore.entries, seed);
  const r = blankRecord(id, title.trim() || 'Untitled note', now);
  r.folder = folder && lore.folders.some((f) => f.id === folder) ? folder : null;
  return { lore: { ...lore, entries: { ...lore.entries, [id]: r } }, id };
}

/**
 * A name for a folder in `parent` that no other folder there has (whatever the case): `name` itself, or `name 2`,
 * `name 3`… Folders in one place with one name would show as one in the folder tree.
 */
export function freeFolderName(folders: readonly LoreFolder[], parent: string | null, name: string, self?: string): string {
  const taken = new Set(folders.filter((f) => f.parent === parent && f.id !== self).map((f) => f.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let n = 2; ; n++) {
    const end = ` ${n}`;
    const next = clipText(name, LORE_LIMITS.title - end.length).trim() + end;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

/** A new folder, at the top or inside another. Null when there are as many folders as can be kept. */
export function addFolder(lore: Lore, name: string, parent: string | null = null, seed?: number): { lore: Lore; id: string } | null {
  if (lore.folders.length >= LORE_LIMITS.folders) return null;
  const id = freshId('folder-', (k) => lore.folders.some((f) => f.id === k), seed);
  const p = parent && lore.folders.some((f) => f.id === parent) ? parent : null;
  const clean = freeFolderName(lore.folders, p, clipText(name.trim(), LORE_LIMITS.title).trim() || 'New folder');
  return { lore: { ...lore, folders: [...lore.folders, { id, name: clean, parent: p }] }, id };
}

/** A folder renamed. A name another folder in the same place has takes a number. */
export function renameFolder(lore: Lore, id: string, name: string): Lore {
  const f = lore.folders.find((x) => x.id === id);
  const clean = clipText(name.trim(), LORE_LIMITS.title).trim();
  if (!f || !clean) return lore;
  const free = freeFolderName(lore.folders, f.parent, clean, id);
  return { ...lore, folders: lore.folders.map((x) => (x.id === id ? { ...x, name: free } : x)) };
}

/** True when `id` is `inside` or one of the folders in it. */
export function folderWithin(lore: Lore, id: string, inside: string): boolean {
  const byId = new Map(lore.folders.map((f) => [f.id, f]));
  for (let p: string | null = id, n = 0; p !== null && n <= lore.folders.length; p = byId.get(p)?.parent ?? null, n++) if (p === inside) return true;
  return false;
}

/** A folder moved into another (or to the top). A folder cannot go inside itself. It takes a number if one there has its name. */
export function moveFolder(lore: Lore, id: string, parent: string | null): Lore {
  if (parent !== null && (folderWithin(lore, parent, id) || !lore.folders.some((f) => f.id === parent))) return lore;
  return { ...lore, folders: lore.folders.map((f) => (f.id === id ? { ...f, parent, name: freeFolderName(lore.folders, parent, f.name, id) } : f)) };
}

/** A folder deleted. The folders and entries in it move up to its parent; nothing else is deleted. */
export function deleteFolder(lore: Lore, id: string): Lore {
  const gone = lore.folders.find((f) => f.id === id);
  if (!gone) return lore;
  // The folders in it move up, and one whose name a folder there has takes a number.
  const folders = lore.folders.filter((f) => f.id !== id);
  for (let i = 0; i < folders.length; i++) {
    const f = folders[i];
    if (f.parent === id) folders[i] = { ...f, parent: gone.parent, name: freeFolderName(folders.filter((x) => x.parent !== id), gone.parent, f.name, f.id) };
  }
  const entries: Record<string, LoreRecord> = {};
  for (const [k, r] of Object.entries(lore.entries)) entries[k] = r.folder === id ? { ...r, folder: gone.parent } : r;
  return { ...lore, folders, entries };
}

/** A picture added to the store. Returns its id; null when the store is full or the picture cannot be kept. */
export function addLoreImage(lore: Lore, image: Omit<LoreImage, 'id'>, seed?: number): { lore: Lore; id: string } | null {
  if (Object.keys(lore.images).length >= LORE_LIMITS.images) return null;
  if (!pictureReadable(image.url)) return null;
  const id = freshId('img-', (k) => k in lore.images, seed);
  return { lore: { ...lore, images: { ...lore.images, [id]: { ...image, id, name: clipText(image.name, LORE_LIMITS.title) } } }, id };
}

/** A record's picture taken off it; the picture leaves the store when nothing else uses it. */
export function removeLoreImage(lore: Lore, key: string, imageId: string, now: string): Lore {
  const r = lore.entries[key];
  if (!r || !r.images.includes(imageId)) return lore;
  return dropUnused({ ...lore, entries: { ...lore.entries, [key]: { ...r, images: r.images.filter((i) => i !== imageId), modified: now } } });
}

/** True when a record holds nothing of yours: no article, tags, fields, folder or pictures. Such a record can be let go. */
export function isBlank(r: LoreRecord): boolean {
  return !r.text.trim() && !r.tags.length && !Object.keys(r.fields).length && r.folder === null && !r.images.length && !r.id.startsWith('note:');
}

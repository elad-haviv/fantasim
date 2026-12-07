/**
 * Worlds live in the browser (IndexedDB) and travel as .fantasim files.
 * Nothing is sent anywhere.
 */
import { fileNameFor, serializeWorld, type WorldFile } from '@fantasim/core';

const DB = 'fantasim';
const STORE = 'kv';
const CURRENT = 'current-world';
/** Where a world is set aside (in local storage) when the page closes before the database has it. */
const PENDING = 'fantasim-pending-world';

/** The one connection, kept open: a write asked for as the page closes has no time to open another. */
let ready: IDBDatabase | null = null;
let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (ready) return Promise.resolve(ready);
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => {
      const db = req.result;
      ready = db;
      const gone = () => {
        if (ready === db) ready = null;
        opening = null;
      };
      db.onclose = gone;
      // Another tab wants to change the database: let it, and open again when next needed.
      db.onversionchange = () => {
        db.close();
        gone();
      };
      resolve(db);
    };
    req.onerror = () => {
      opening = null;
      reject(req.error);
    };
  });
  return opening;
}

function put(db: IDBDatabase, text: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(text, CURRENT);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/**
 * Keep the world being worked on, so a reload picks up where you left off.
 */
export function autosave(world: WorldFile, keepSimulator = false): Promise<void> {
  return keep(autosaveText(world, keepSimulator));
}

/**
 * The text an autosave keeps. With `keepSimulator` the world keeps the simulator version it was opened with (one
 * whose history has not been run again here), so after a reload it still says it was made with an older one.
 */
export function autosaveText(world: WorldFile, keepSimulator: boolean): string {
  return keepSimulator && world.simulator ? serializeWorld(world, new Date(), world.simulator) : serializeWorld(world);
}

function keep(text: string): Promise<void> {
  const done = () => {
    // What was set aside as the page closed is now safely in the database.
    try {
      if (localStorage.getItem(PENDING) === text) localStorage.removeItem(PENDING);
    } catch {
      /* no local storage: nothing was set aside */
    }
  };
  try {
    if (ready) return put(ready, text).then(done);
  } catch {
    // The connection went away under us: open another.
    ready = null;
    opening = null;
  }
  return open().then((db) => put(db, text)).then(done);
}

/**
 * Keep the world as the page is closing or going out of sight. A browser may drop a database write that is still
 * under way when the page goes, so the world is also set aside where writing takes no time at all, and the next
 * visit picks it up from there. (A world too big for that, with large pictures in it, has only the database write.)
 */
export function autosaveNow(world: WorldFile, keepSimulator = false): void {
  const text = autosaveText(world, keepSimulator);
  try {
    localStorage.setItem(PENDING, text);
  } catch {
    /* full, or private mode */
  }
  keep(text).catch(() => undefined);
}

export async function loadAutosave(): Promise<string | null> {
  let pending: string | null = null;
  try {
    pending = localStorage.getItem(PENDING);
  } catch {
    /* no local storage */
  }
  if (pending !== null) {
    // The last visit ended with a change still on its way to the database: that change is the newest there is.
    keep(pending).catch(() => undefined);
    return pending;
  }
  const db = await open();
  return new Promise<string | null>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(CURRENT);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
    req.onerror = () => reject(req.error);
  });
}

/** Hand the world to the user as a .fantasim file. */
export function downloadWorld(world: WorldFile): void {
  const blob = new Blob([serializeWorld(world)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileNameFor(world);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PREFS = 'fantasim-prefs';
export function loadPrefs<T extends object>(defaults: T): T {
  try {
    const raw = localStorage.getItem(PREFS);
    return raw ? { ...defaults, ...(JSON.parse(raw) as Partial<T>) } : defaults;
  } catch {
    return defaults;
  }
}
export function savePrefs(prefs: object): void {
  try {
    localStorage.setItem(PREFS, JSON.stringify(prefs));
  } catch {
    /* private mode or storage full: preferences just do not persist */
  }
}

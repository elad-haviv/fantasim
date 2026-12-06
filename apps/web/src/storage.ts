/**
 * Worlds live in the browser (IndexedDB) and travel as .fantasim files.
 * Nothing is sent anywhere.
 */
import { fileNameFor, serializeWorld, type WorldFile } from '@fantasim/core';

const DB = 'fantasim';
const STORE = 'kv';
const CURRENT = 'current-world';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Keep the world being worked on, so a reload picks up where you left off. */
export async function autosave(world: WorldFile): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(serializeWorld(world), CURRENT);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadAutosave(): Promise<string | null> {
  const db = await open();
  const text = await new Promise<string | null>((resolve, reject) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(CURRENT);
    req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return text;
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

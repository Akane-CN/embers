// Local save in IndexedDB: one key-value object store.
// Stands in for the chain while the game runs offline: the collection mirrors
// the player's card tokens, tapes are what would be submitted for verification.

const DB = "embers";
const STORE = "kv";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let db: Promise<IDBDatabase> | null = null;
// Last resort when the browser allows no storage at all: the save lasts for this visit.
const memory = new Map<string, unknown>();
const conn = () => (db ??= open());

export async function get<T>(key: string): Promise<T | undefined> {
  try {
    const d = await conn();
    return await new Promise((resolve, reject) => {
      const req = d.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(`embers:${key}`);
      return raw ? (JSON.parse(raw) as T) : undefined;
    } catch {
      return memory.get(key) as T | undefined;
    }
  }
}

/**
 * Where a write landed. "memory" means the browser allows no storage at all (a private window, say): what
 * was written is gone when the tab closes, so the page warns before it records anything that pays.
 */
export type Saved = "idb" | "local" | "memory";

export async function set(key: string, value: unknown): Promise<Saved> {
  try {
    const d = await conn();
    await new Promise<void>((resolve, reject) => {
      const tx = d.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return "idb";
  } catch {
    try {
      localStorage.setItem(`embers:${key}`, JSON.stringify(value));
      return "local";
    } catch {
      memory.set(key, value);
      return "memory";
    }
  }
}

export async function del(key: string): Promise<void> {
  try {
    const d = await conn();
    await new Promise<void>((resolve) => {
      const tx = d.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    try {
      localStorage.removeItem(`embers:${key}`);
    } catch {
      memory.delete(key);
    }
  }
}

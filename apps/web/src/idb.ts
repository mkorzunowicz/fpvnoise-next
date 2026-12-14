/** A key-value store in IndexedDB: the library and the folder handles survive reloads. Page and worker both open it. */
import type { KeyValue } from "./files.js";

const DB = "fpvnoise";
const STORE = "kv";

let opened: Promise<IDBDatabase> | null = null;
const open = (): Promise<IDBDatabase> =>
  (opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB could not open"));
  }));

const request = async <T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> => {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = run(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result as T);
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB write failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB write was aborted"));
  });
};

export const idb: KeyValue = {
  get: (key) => request("readonly", (s) => s.get(key)),
  set: async (key, value) => {
    await request("readwrite", (s) => s.put(value, key));
  },
};

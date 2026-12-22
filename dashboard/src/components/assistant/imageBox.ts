/**
 * Where the pictures of the browser's chats live: IndexedDB, because
 * localStorage holds text and about 5 MB. A chat keeps only references
 * (`ImageRef`); a picture no saved chat refers to any more (deleted, signed
 * out, made room for newer ones) is deleted by `keepOnly`.
 *
 * Storage that is missing, blocked or full makes `put` answer false and `get`
 * null; nothing here throws or waits for ever.
 */

import { withTimeout } from "../../lib/with-timeout";

export interface ImageBox {
  put(id: string, blob: Blob): Promise<boolean>;
  get(id: string): Promise<Blob | null>;
  /** Deletes every picture not in `wanted()`, and the oldest past the cap. `wanted` is asked after the box is read, so a picture saved meanwhile is safe. */
  keepOnly(wanted: () => Set<string>): Promise<void>;
}

const DB = "bypass_chat_images_v1";
const STORE = "images";
/** ~40 MB of typical pictures; the oldest go first and their place in the chat says so. */
const MAX_KEPT = 150;
const TIMEOUT_MS = 5_000;

interface Row {
  id: string;
  blob: Blob;
  at: number;
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (tx: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error);
  });

function openDb(): Promise<IDBDatabase> {
  const request = indexedDB.open(DB, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" }).createIndex("at", "at");
  return done(request);
}

/** The browser's box. The connection closes after each use, so no tab ever blocks another. */
export const browserImageBox: ImageBox = {
  put: (id, blob) =>
    withBox("readwrite", async (store, tx) => {
      store.put({ id, blob, at: Date.now() } satisfies Row);
      await finished(tx);
      return true;
    }, false),
  get: (id) => withBox("readonly", async (store) => ((await done(store.get(id))) as Row | undefined)?.blob ?? null, null),
  keepOnly: (wanted) =>
    withBox("readwrite", async (store, tx) => {
      const ids = (await done(store.index("at").getAllKeys())) as string[];
      const keep = wanted();
      const kept = ids.filter((id) => keep.has(id));
      const old = new Set(kept.slice(0, Math.max(0, kept.length - MAX_KEPT)));
      for (const id of ids) if (!keep.has(id) || old.has(id)) store.delete(id);
      await finished(tx);
    }, undefined),
};

async function withBox<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, tx: IDBTransaction) => Promise<T>, otherwise: T): Promise<T> {
  const run = async () => {
    const db = await openDb();
    try {
      const tx = db.transaction(STORE, mode);
      return await work(tx.objectStore(STORE), tx);
    } finally {
      db.close();
    }
  };
  return (await withTimeout(run(), TIMEOUT_MS)) ?? otherwise;
}

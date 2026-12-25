// People and notes live only on this device, in IndexedDB.
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("amma-cheppindi", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("people", { keyPath: "id" });
      request.result.createObjectStore("notes", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export const all = (store) => run(store, "readonly", (s) => s.getAll());
export const put = (store, value) => run(store, "readwrite", (s) => s.put(value));
export const remove = (store, id) => run(store, "readwrite", (s) => s.delete(id));

/** The file another app just shared, left here by the service worker. */
export async function takeShared() {
  const cache = await caches.open("shared");
  const hit = await cache.match("/shared-audio");
  if (!hit) return null;
  await cache.delete("/shared-audio");
  return hit.blob();
}

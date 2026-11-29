// IndexedDB storage for sound packs (audio blobs) and the saved output folder handle.

const DB_NAME = "jsfxile";
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        db.createObjectStore("packs", { keyPath: "name" });
        const sounds = db.createObjectStore("sounds", { keyPath: ["pack", "path"] });
        sounds.createIndex("pack", "pack");
        db.createObjectStore("kv");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function done(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Storage transaction aborted"));
  });
}

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listPacks() {
  const db = await openDb();
  const packs = await request(db.transaction("packs").objectStore("packs").getAll());
  return packs.sort((a, b) => a.name.localeCompare(b.name));
}

// files: [{path, blob}]
export async function savePack(name, files) {
  const db = await openDb();
  const tx = db.transaction(["packs", "sounds"], "readwrite");
  const size = files.reduce((n, f) => n + f.blob.size, 0);
  tx.objectStore("packs").put({ name, count: files.length, size, addedAt: Date.now() });
  const sounds = tx.objectStore("sounds");
  for (const f of files) sounds.put({ pack: name, path: f.path, blob: f.blob });
  await done(tx);
}

export async function deletePack(name) {
  const db = await openDb();
  const tx = db.transaction(["packs", "sounds"], "readwrite");
  tx.objectStore("packs").delete(name);
  tx.objectStore("sounds").delete(IDBKeyRange.bound([name, ""], [name, "￿"]));
  await done(tx);
}

export async function renamePack(oldName, newName) {
  const db = await openDb();
  const tx = db.transaction(["packs", "sounds"], "readwrite");
  const packs = tx.objectStore("packs");
  const sounds = tx.objectStore("sounds");
  const pack = await request(packs.get(oldName));
  const rows = await request(sounds.index("pack").getAll(oldName));
  packs.delete(oldName);
  packs.put({ ...pack, name: newName });
  for (const row of rows) {
    sounds.delete([oldName, row.path]);
    sounds.put({ ...row, pack: newName });
  }
  await done(tx);
}

export async function listSoundPaths(pack) {
  const db = await openDb();
  const keys = await request(db.transaction("sounds").objectStore("sounds").index("pack").getAllKeys(pack));
  return keys.map((k) => k[1]).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

export async function getSound(pack, path) {
  const db = await openDb();
  const row = await request(db.transaction("sounds").objectStore("sounds").get([pack, path]));
  return row ? row.blob : null;
}

export async function kvGet(key) {
  const db = await openDb();
  return request(db.transaction("kv").objectStore("kv").get(key));
}

export async function kvSet(key, value) {
  const db = await openDb();
  const tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").put(value, key);
  await done(tx);
}

export async function kvDelete(key) {
  const db = await openDb();
  const tx = db.transaction("kv", "readwrite");
  tx.objectStore("kv").delete(key);
  await done(tx);
}

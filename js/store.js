// IndexedDB storage. Everything stays on this device.

const DB_NAME = 'cat-night-watch';
let dbp;

function db() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('nights', { keyPath: 'id', autoIncrement: true });
      d.createObjectStore('events', { keyPath: 'id', autoIncrement: true }).createIndex('nightId', 'nightId');
      d.createObjectStore('media', { keyPath: 'id', autoIncrement: true }).createIndex('nightId', 'nightId');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

const done = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

async function store(name, mode = 'readonly') {
  return (await db()).transaction(name, mode).objectStore(name);
}

export const addNight = async (n) => done((await store('nights', 'readwrite')).add(n));
export const putNight = async (n) => done((await store('nights', 'readwrite')).put(n));
export const getNight = async (id) => done((await store('nights')).get(id));
export const listNights = async () => (await done((await store('nights')).getAll())).sort((a, b) => b.start - a.start);

export const addEvent = async (e) => done((await store('events', 'readwrite')).add(e));
export const eventsFor = async (nightId) =>
  (await done((await store('events')).index('nightId').getAll(nightId))).sort((a, b) => a.t - b.t);

export const addMedia = async (nightId, type, blob) => done((await store('media', 'readwrite')).add({ nightId, type, blob }));
export const putMedia = async (m) => done((await store('media', 'readwrite')).put(m));
export const getMedia = async (id) => done((await store('media')).get(id));

export async function deleteNight(id) {
  const d = await db();
  const tx = d.transaction(['nights', 'events', 'media'], 'readwrite');
  tx.objectStore('nights').delete(id);
  for (const name of ['events', 'media']) {
    const idx = tx.objectStore(name).index('nightId');
    const keys = await done(idx.getAllKeys(id));
    for (const k of keys) tx.objectStore(name).delete(k);
  }
  return new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}

/** Nights left open by a crash or closed tab get closed at their last event. */
export async function closeOrphanNights(activeId) {
  for (const n of await listNights()) {
    if (n.end || n.id === activeId) continue;
    const ev = await eventsFor(n.id);
    n.end = ev.length ? ev[ev.length - 1].t : n.start;
    n.interrupted = true;
    await putNight(n);
  }
}

export async function storageEstimate() {
  if (!navigator.storage?.estimate) return null;
  const { usage, quota } = await navigator.storage.estimate();
  return { usage, quota };
}

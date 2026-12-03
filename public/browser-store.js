import { musicSelectionField, normalizeMusicSelections } from './album-selection.js?v=5';

const maxArtwork = 10 * 1024 * 1024;
const formats = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const storagePath = new URL('.', import.meta.url).pathname;
const databaseName = `Echo Archive ${storagePath}`;
let connection;

function database() {
  connection ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('boards');
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        connection = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(new Error('浏览器无法打开本地档案。请允许此网站保存数据后重试。'));
  }).catch((error) => {
    connection = undefined;
    throw error;
  });
  return connection;
}

function readBoard(db, board) {
  return new Promise((resolve, reject) => {
    const request = db.transaction('boards').objectStore('boards').get(board);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function openLegacyWorksDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('Echo Archive /echo-archive/');
    let missing = false;
    request.onupgradeneeded = () => {
      missing = true;
      request.transaction.abort();
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => missing ? resolve(undefined) : reject(request.error);
  });
}

async function migrateWorks(db) {
  const legacyDb = await openLegacyWorksDatabase();
  if (!legacyDb) return undefined;
  let legacy;
  try {
    if (legacyDb.objectStoreNames.contains('boards')) legacy = await readBoard(legacyDb, 'works');
  } finally {
    legacyDb.close();
  }
  if (!legacy) return undefined;

  // Keep the original record. An existing destination always takes precedence.
  return new Promise((resolve, reject) => {
    const transaction = db.transaction('boards', 'readwrite');
    const records = transaction.objectStore('boards');
    const request = records.get('works');
    let selected;
    request.onsuccess = () => {
      selected = request.result ?? legacy;
      if (!request.result) records.put(legacy, 'works');
    };
    transaction.oncomplete = () => resolve(selected);
    transaction.onabort = () => reject(transaction.error);
  });
}

function asDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function cacheRemoteImage(image) {
  if (!/^https:\/\//i.test(image)) return '';
  try {
    const response = await fetch(image, { signal: AbortSignal.timeout(5000), credentials: 'omit', referrerPolicy: 'no-referrer' });
    const type = response.headers.get('content-type')?.split(';')[0];
    if (!response.ok || !formats.has(type) || Number(response.headers.get('content-length')) > maxArtwork) {
      await response.body?.cancel();
      return '';
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxArtwork) return '';
      chunks.push(chunk);
    }
    return size ? await asDataUrl(new Blob(chunks, { type })) : '';
  } catch {
    return '';
  }
}

export function browserStore(board, loadSeed) {
  let seed;
  const demo = () => seed ??= loadSeed().then((items) => ({ revision: 0, demo: true, items })).catch((error) => {
    seed = undefined;
    throw error;
  });

  async function read() {
    try {
      const db = await database();
      const saved = await readBoard(db, board);
      if (saved) return saved;
      if (board === 'works' && storagePath === '/recommendation-index/') {
        const migrated = await migrateWorks(db);
        if (migrated) return migrated;
      }
    } catch {
      // The bundled demo remains readable even when browser storage is disabled.
    }
    return demo();
  }

  async function write(input, previous) {
    const db = await database();
    const previousById = new Map(previous.items.map((item) => [item.id, item]));
    const items = await Promise.all(input.items.map(async (item) => {
      const { imageUpload, ...saved } = item;
      const old = previousById.get(item.id);
      saved.image = saved.image || '';
      if (imageUpload) {
        saved.imageData = imageUpload;
        saved.image = '';
      } else if (!old || saved.image !== old.image) {
        const cached = await cacheRemoteImage(saved.image);
        if (cached) saved.imageData = cached;
        else delete saved.imageData;
      }
      if (saved.history) saved.history = [...saved.history].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
      return saved;
    }));
    const next = { revision: input.revision + 1, demo: input.demo, items };
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('boards', 'readwrite');
      const records = transaction.objectStore('boards');
      const request = records.get(board);
      let conflict = false;
      request.onsuccess = () => {
        if ((request.result?.revision ?? 0) !== input.revision) {
          conflict = true;
          transaction.abort();
          return;
        }
        const selectionField = musicSelectionField(board);
        if (selectionField) {
          const selections = {
            ...normalizeMusicSelections(request.result?.[selectionField], items),
            ...normalizeMusicSelections(input[selectionField], items),
          };
          if (Object.keys(selections).length) next[selectionField] = selections;
        }
        records.put(next, board);
      };
      transaction.oncomplete = () => resolve(next);
      transaction.onabort = () => reject(new Error(conflict
        ? '榜单已在另一个页面更新。请刷新后重试。'
        : '浏览器无法保存档案。请检查网站存储权限或可用空间。'));
    });
  }

  return { read, write };
}

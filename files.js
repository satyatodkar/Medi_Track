// Prescription files (photos / PDFs) are kept in IndexedDB on the device.
// localStorage is too small for images, so only file metadata lives in the main app state.
const DB_NAME = 'meditrack-files';
const STORE = 'files';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGE_SIDE = 1600;

let dbPromise = null;
function openDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('File storage is not available on this device.'));
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => { dbPromise = null; reject(request.error || new Error('Could not open file storage.')); };
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return openDb().then(db => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result.result);
    tx.onerror = () => reject(tx.error || new Error('File storage error.'));
    tx.onabort = () => reject(tx.error || new Error('File storage was interrupted (the device may be out of space).'));
  }));
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be read.')); };
    img.src = url;
  });
}

// Shrink large photos (phone cameras produce 3-10 MB images) to keep storage small.
async function shrinkImage(file) {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && file.size < 1.5 * 1024 * 1024) return file;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.82));
  return blob || file;
}

export function validateFile(file) {
  if (!file) return null;
  const okType = /^image\/(jpeg|png|webp)$/.test(file.type) || file.type === 'application/pdf' || /\.(jpe?g|png|webp|pdf)$/i.test(file.name);
  if (!okType) return 'Please choose a JPG, PNG or PDF file.';
  if (file.size > MAX_FILE_BYTES) return 'This file is larger than 10 MB. Please choose a smaller file or photo.';
  if (file.size === 0) return 'This file is empty.';
  return null;
}

export async function saveFile(id, file) {
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  const blob = isPdf ? file : await shrinkImage(file);
  const type = isPdf ? 'application/pdf' : (blob.type || file.type || 'image/jpeg');
  await run('readwrite', store => store.put({ blob, name: file.name, type }, id));
  return { id, name: file.name, type, size: blob.size };
}

export function getFile(id) {
  return run('readonly', store => store.get(id));
}

export function deleteFile(id) {
  if (!id) return Promise.resolve();
  return run('readwrite', store => store.delete(id)).catch(() => {});
}

export function clearFiles() {
  return run('readwrite', store => store.clear()).catch(() => {});
}

export async function getAllFiles() {
  const db = await openDb().catch(() => null);
  if (!db) return [];
  return new Promise((resolve, reject) => {
    const out = [];
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (cursor) { out.push({ id: String(cursor.key), record: cursor.value }); cursor.continue(); }
    };
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error || new Error('Could not read stored files.'));
  });
}

export function putFileRecord(id, record) {
  return run('readwrite', store => store.put(record, id));
}

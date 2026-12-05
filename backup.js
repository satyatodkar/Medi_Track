// Backup file export (Android share sheet / browser download) and import helpers.
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { getAllFiles, putFileRecord, clearFiles } from './files.js';

export const BACKUP_VERSION = 1;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error || new Error('Could not read a prescription file.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64, type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: type || 'application/octet-stream' });
}

export async function buildBackup(data) {
  const files = {};
  for (const { id, record } of await getAllFiles()) {
    if (!record?.blob) continue;
    files[id] = { name: record.name, type: record.type, data: await blobToBase64(record.blob) };
  }
  return { app: 'MediTrack', type: 'backup', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data, files };
}

// Returns true when the backup was shared/saved, false when the person cancelled.
export async function exportBackup(backup) {
  const stamp = backup.exportedAt.slice(0, 16).replace(/[:T]/g, '-');
  const fileName = `MediTrack-backup-${stamp}.json`;
  const json = JSON.stringify(backup);
  if (Capacitor.isNativePlatform()) {
    const written = await Filesystem.writeFile({ path: fileName, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 });
    try {
      await Share.share({
        title: 'MediTrack backup',
        text: 'MediTrack backup file. Keep it safe: it contains health information.',
        files: [written.uri],
        dialogTitle: 'Save or send your MediTrack backup'
      });
      return true;
    } catch (error) {
      if (/cancel/i.test(String(error?.message || error))) return false;
      throw error;
    }
  }
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return true;
}

export function parseBackup(text) {
  let backup;
  try { backup = JSON.parse(text); } catch { throw new Error('This is not a MediTrack backup file.'); }
  if (!backup || backup.app !== 'MediTrack' || backup.type !== 'backup' || typeof backup.data !== 'object' || !backup.data) {
    throw new Error('This is not a MediTrack backup file.');
  }
  if (Number(backup.version) > BACKUP_VERSION) throw new Error('This backup was made by a newer version of MediTrack. Update the app first.');
  if (!Array.isArray(backup.data.patients) || !Array.isArray(backup.data.medicines) || !Array.isArray(backup.data.history)) {
    throw new Error('This backup file is damaged or incomplete.');
  }
  return backup;
}

export async function restoreFiles(files) {
  await clearFiles();
  let restored = 0;
  for (const [id, file] of Object.entries(files || {})) {
    if (!file?.data) continue;
    await putFileRecord(id, { blob: base64ToBlob(file.data, file.type), name: file.name || 'prescription', type: file.type || 'application/octet-stream' });
    restored++;
  }
  return restored;
}

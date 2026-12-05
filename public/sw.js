// MediTrack local Service Worker for dose reminder notification actions (zero network calls).
// Handles Taken, Snooze, and Skip even when all app tabs are closed by queuing actions in IndexedDB.
const SW_DB_NAME = 'meditrack-sw-db';
const SW_STORE = 'pending-actions';
const MISSED_AFTER_MINUTES = 30;
const MAX_SNOOZES = 3;

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(self.clients.claim());
});

function openActionDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SW_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SW_STORE)) {
        db.createObjectStore(SW_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function queuePendingAction(record) {
  try {
    const db = await openActionDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(SW_STORE, 'readwrite');
      tx.objectStore(SW_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB unavailable in this context.
  }
}

function formatHHMM(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function slotTimestamp(day, time) {
  const [y, mo, d] = String(day || '').split('-').map(Number);
  const [h, mi] = String(time || '').split(':').map(Number);
  if (!y || !mo || !d || Number.isNaN(h) || Number.isNaN(mi)) return NaN;
  return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
}

function buildDoseDialogUrl(data) {
  const url = new URL('./index.html', self.registration.scope);
  url.searchParams.set('doseAction', '1');
  if (data.medicineId) url.searchParams.set('med', data.medicineId);
  if (data.day) url.searchParams.set('day', data.day);
  if (data.time) url.searchParams.set('slot', data.time);
  return url.toString();
}

async function showClosedAppFeedback(action, data, nowMs) {
  const name = data.name || 'Medicine';
  const defaultMinutes = [5, 10, 15, 30].includes(Number(data.defaultSnoozeMinutes))
    ? Number(data.defaultSnoozeMinutes)
    : 10;
  const snoozeCount = Number(data.snoozeCount) || 0;
  const originalMs = slotTimestamp(data.day, data.time);
  const missedMs = Number.isFinite(originalMs) ? originalMs + MISSED_AFTER_MINUTES * 60000 : Infinity;
  const nextDoseMs = data.nextDoseAt ? Date.parse(data.nextDoseAt) : Infinity;

  if (action === 'taken') {
    await queuePendingAction({
      id: `act-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      action: 'taken',
      medicineId: data.medicineId,
      day: data.day,
      time: data.time,
      at: new Date(nowMs).toISOString()
    });
    return;
  }

  if (action === 'skip') {
    await queuePendingAction({
      id: `act-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      action: 'skip',
      medicineId: data.medicineId,
      day: data.day,
      time: data.time,
      at: new Date(nowMs).toISOString()
    });
    return;
  }

  if (action === 'snooze') {
    if (snoozeCount >= MAX_SNOOZES) {
      await self.registration.showNotification(`${name} · Snooze limit reached`, {
        body: 'Maximum of 3 snoozes reached for this dose. Open MediTrack to mark Taken or Skip.',
        icon: 'logo.svg',
        tag: `snooze-limit:${data.medicineId}:${data.day}:${data.time}`,
        data
      });
      return;
    }

    const untilMs = nowMs + defaultMinutes * 60000;
    if (untilMs >= missedMs) {
      await self.registration.showNotification(`${name} · Cannot snooze`, {
        body: 'Snoozing would pass the 30-minute missed-dose limit from the original time.',
        icon: 'logo.svg',
        tag: `snooze-blocked:${data.medicineId}:${data.day}:${data.time}`,
        data
      });
      return;
    }

    if (Number.isFinite(nextDoseMs) && untilMs >= nextDoseMs) {
      await self.registration.showNotification(`${name} · Cannot snooze`, {
        body: 'Cannot snooze past the next scheduled dose of this medicine.',
        icon: 'logo.svg',
        tag: `snooze-blocked:${data.medicineId}:${data.day}:${data.time}`,
        data
      });
      return;
    }

    const untilIso = new Date(untilMs).toISOString();
    await queuePendingAction({
      id: `act-${nowMs}-${Math.random().toString(36).slice(2, 8)}`,
      action: 'snooze',
      medicineId: data.medicineId,
      day: data.day,
      time: data.time,
      minutes: defaultMinutes,
      snoozedUntil: untilIso,
      at: new Date(nowMs).toISOString()
    });

    await self.registration.showNotification(`${name} · Snoozed until ${formatHHMM(new Date(untilMs))}`, {
      body: `Snoozed for ${defaultMinutes} minutes (${snoozeCount + 1} of ${MAX_SNOOZES}). Open MediTrack to keep web reminders active.`,
      icon: 'logo.svg',
      tag: `snooze-ack:${data.medicineId}:${data.day}:${data.time}`,
      data: { ...data, snoozeCount: snoozeCount + 1, snoozedUntil: untilIso }
    });
  }
}

self.addEventListener('notificationclick', event => {
  const notification = event.notification;
  const action = event.action || '';
  const data = (notification && notification.data) || {};
  notification.close();

  event.waitUntil((async () => {
    const windowClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const hasDose = Boolean(data.medicineId && data.day && data.time);

    if (action === 'taken' || action === 'snooze' || action === 'skip') {
      if (!hasDose) return;
      if (windowClients.length > 0) {
        const client = windowClients.find(c => c.focused) || windowClients[0];
        client.postMessage({
          type: 'meditrack-sw-action',
          action,
          data
        });
        return;
      }
      await showClosedAppFeedback(action, data, Date.now());
      return;
    }

    // Notification body tap (or platforms that do not support action buttons):
    // open/focus the app with the dose action dialog showing Taken, Snooze, and Skip.
    const targetUrl = hasDose ? buildDoseDialogUrl(data) : new URL('./index.html', self.registration.scope).toString();
    if (windowClients.length > 0) {
      const client = windowClients[0];
      if (hasDose) {
        client.postMessage({
          type: 'meditrack-sw-open-dose',
          data
        });
      }
      if ('focus' in client) await client.focus();
      return;
    }
    if (self.clients.openWindow) {
      await self.clients.openWindow(targetUrl);
    }
  })());
});

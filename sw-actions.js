// Local Service Worker bridge & IndexedDB queue for dose notification actions (zero network calls).
const SW_DB_NAME = 'meditrack-sw-db';
const SW_STORE = 'pending-actions';

let swRegistration = null;
let swRegisterPromise = null;

export function supportsNotificationActions() {
  try {
    return (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'actions' in Notification.prototype &&
      (typeof Notification.maxActions !== 'number' || Notification.maxActions >= 3)
    );
  } catch {
    return false;
  }
}

export async function registerReminderServiceWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (swRegistration) return swRegistration;
  if (!swRegisterPromise) {
    swRegisterPromise = navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then(async reg => {
        swRegistration = reg;
        try {
          const ready = await navigator.serviceWorker.ready;
          swRegistration = ready || reg;
        } catch {
          // Use initial registration.
        }
        return swRegistration;
      })
      .catch(err => {
        console.warn('Service worker registration skipped:', err?.message || err);
        swRegisterPromise = null;
        return null;
      });
  }
  return swRegisterPromise;
}

export async function showWebDoseNotification({ title, body, tag, data, includeActions = true, onFallbackClick }) {
  if (typeof window === 'undefined' || !('Notification' in window) || Notification.permission !== 'granted') {
    return false;
  }

  const canActions = includeActions && supportsNotificationActions();
  const options = {
    body,
    icon: 'logo.svg',
    badge: 'logo.svg',
    tag,
    renotify: true,
    data: data || {}
  };

  if (canActions) {
    options.actions = [
      { action: 'taken', title: 'Taken' },
      { action: 'snooze', title: 'Snooze' },
      { action: 'skip', title: 'Skip' }
    ];
  }

  try {
    const reg = await registerReminderServiceWorker();
    if (reg && typeof reg.showNotification === 'function') {
      await reg.showNotification(title, options);
      return true;
    }
  } catch {
    // Fall back to Window Notification API below.
  }

  try {
    const notification = new Notification(title, {
      body,
      icon: 'logo.svg',
      tag,
      data: data || {}
    });
    if (typeof onFallbackClick === 'function') {
      notification.onclick = () => {
        try { window.focus(); } catch { /* ignore */ }
        notification.close();
        onFallbackClick(data || {});
      };
    }
    return true;
  } catch {
    return false;
  }
}

export async function closeWebDoseNotifications(medicineId, day, time) {
  try {
    const reg = swRegistration || (navigator.serviceWorker ? await navigator.serviceWorker.getRegistration('./') : null);
    if (!reg || typeof reg.getNotifications !== 'function') return;
    const notifications = await reg.getNotifications();
    for (const n of notifications) {
      const d = n.data || {};
      if (d.medicineId === medicineId && d.day === day && d.time === time) {
        n.close();
      }
    }
  } catch {
    // Ignore when SW notifications are unavailable.
  }
}

function openActionDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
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

export async function consumePendingSwActions() {
  try {
    const db = await openActionDb();
    if (!db) return [];
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SW_STORE, 'readwrite');
      const store = tx.objectStore(SW_STORE);
      const getAllReq = store.getAll();
      let items = [];
      getAllReq.onsuccess = () => {
        items = Array.isArray(getAllReq.result) ? getAllReq.result : [];
        if (items.length) store.clear();
      };
      tx.oncomplete = () => resolve(items.sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))));
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    return [];
  }
}

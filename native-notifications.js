import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

const isNative = Capacitor.isNativePlatform();

// One channel per reminder sound (Android fixes the sound per channel).
const DOSE_CHANNELS = {
  voice: { id: 'mt-dose-voice', name: 'Medicine reminders (voice)', sound: 'meditrack_voice.wav' },
  chime: { id: 'mt-dose-chime', name: 'Medicine reminders (gentle chime)', sound: 'meditrack_chime.wav' },
  alert: { id: 'mt-dose-alert', name: 'Medicine reminders (loud alert)', sound: 'meditrack_alert.wav' },
  default: { id: 'mt-dose-default', name: 'Medicine reminders (phone sound)', sound: null }
};
const ALERT_CHANNEL = 'mt-alerts';
const OLD_CHANNELS = ['medicine-reminders', 'medicine-alerts'];
let soundStyle = 'voice';
const doseChannel = () => (DOSE_CHANNELS[soundStyle] || DOSE_CHANNELS.voice);
const FRIENDLY_MESSAGES = [
  'Stay healthy!',
  "You're doing great, keep it up!",
  'Small steps every day keep you well.',
  'Take care of yourself today.',
  'A glass of water helps too.',
  'Thank you for looking after your health.'
];
const DOSE_ACTIONS = 'MED_DOSE';
const MISSED_ACTIONS = 'MED_MISSED';
const MISSED_AFTER_MINUTES = 30;
const SNOOZE_MINUTES = 10;
const MAX_HORIZON_DAYS = 30;
// Android caps each app at roughly 500 pending alarms. Stay well below it.
const MAX_SCHEDULED = 400;
const SNOOZE_KEY = 'meditrack_snoozes_v1';
// Channels must exist before anything is scheduled on them (setup never throws).
let channelsReady = Promise.resolve();

function localDateTime(dateString, timeString) {
  const [year, month, day] = dateString.split('-').map(Number);
  const [hour, minute] = timeString.split(':').map(Number);
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

function dateKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
}

function addDays(dateString, days) {
  const [y, m, d] = dateString.split('-').map(Number);
  return dateKey(new Date(y, m - 1, d + days));
}

function time12(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}

function notificationId(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2147483000 + 1;
}

function unitsText(n) {
  return `${n} unit${n === 1 ? '' : 's'}`;
}

function medicineTimes(medicine) {
  const times = Array.isArray(medicine.times) ? medicine.times : medicine.time ? [medicine.time] : [];
  return [...new Set(times.filter(Boolean))].sort();
}

const INSTRUCTION_LABELS = {
  before: 'Before food', after: 'After food', with: 'With food', empty: 'On an empty stomach', bedtime: 'At bedtime'
};

function instructionsText(medicine) {
  const notes = String(medicine.prescription || '').replace(/\s+/g, ' ').trim();
  const text = [INSTRUCTION_LABELS[medicine.instructions], notes].filter(Boolean).join('. ');
  return text.length > 90 ? `${text.slice(0, 87)}…` : text;
}

// Doses scheduled before the medicine was added (or before its times were changed) are ignored.
function scheduleFrom(medicine) {
  const value = medicine.scheduleFrom || medicine.createdAt;
  const date = value ? new Date(value) : null;
  return date && !isNaN(date) ? date : null;
}

function takenKeys(history) {
  return new Set((history || []).filter(h => h.medicineId && h.slot && (h.type === 'taken' || h.type === 'skipped' || !h.type)).map(h => `${h.medicineId}|${h.scheduledDay || h.day}|${h.slot}`));
}

function loadSnoozes() {
  try { return JSON.parse(localStorage.getItem(SNOOZE_KEY)) || {}; } catch { return {}; }
}

function saveSnoozes(snoozes) {
  try { localStorage.setItem(SNOOZE_KEY, JSON.stringify(snoozes)); } catch { /* storage unavailable */ }
}

async function setupChannelsAndActions() {
  if (!isNative) return;
  try {
    for (const channel of Object.values(DOSE_CHANNELS)) {
      await LocalNotifications.createChannel({
        id: channel.id,
        name: channel.name,
        description: 'Dose reminders, snoozed reminders and missed-dose follow-ups',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
        lightColor: '#176B60',
        ...(channel.sound ? { sound: channel.sound } : {})
      });
    }
    await LocalNotifications.createChannel({
      id: ALERT_CHANNEL,
      name: 'Stock and expiry alerts',
      description: 'Low stock, out of stock and expiry warnings',
      importance: 4,
      visibility: 1,
      vibration: true,
      sound: 'meditrack_chime.wav'
    });
    for (const id of OLD_CHANNELS) {
      try { await LocalNotifications.deleteChannel({ id }); } catch { /* not present */ }
    }
  } catch (error) {
    console.warn('Notification channel setup:', error);
  }
  try {
    await LocalNotifications.registerActionTypes({
      types: [{
        id: DOSE_ACTIONS,
        actions: [
          { id: 'taken', title: 'Taken' },
          { id: 'snooze', title: 'Snooze' },
          { id: 'skip', title: 'Skip' }
        ]
      }, {
        id: MISSED_ACTIONS,
        actions: [
          { id: 'taken', title: 'Taken' },
          { id: 'skip', title: 'Skip' },
          { id: 'tell', title: 'Tell caregiver' }
        ]
      }]
    });
  } catch (error) {
    console.warn('Notification action setup:', error);
  }
}

async function status() {
  if (!isNative) return { display: 'unsupported', exact: 'unsupported' };
  const permission = await LocalNotifications.checkPermissions();
  let exact = 'granted';
  try {
    const setting = await LocalNotifications.checkExactNotificationSetting();
    exact = setting.exact_alarm;
  } catch { /* older Android: exact alarms always allowed */ }
  return { display: permission.display, exact };
}

async function requestPermission() {
  if (!isNative) return false;
  let permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') {
    permission = await LocalNotifications.requestPermissions();
  }
  await setupChannelsAndActions();
  return permission.display === 'granted';
}

async function openExactAlarmSettings() {
  if (!isNative) return;
  try { await LocalNotifications.changeExactNotificationSetting(); } catch (error) { console.warn(error); }
}

function friendlyMessage(key) {
  return FRIENDLY_MESSAGES[notificationId(key) % FRIENDLY_MESSAGES.length];
}

// Title: medicine name and time. Body: dose, how to take it, and a short friendly message.
function doseNotification(medicine, day, time, at, kind, isLastDose) {
  const units = unitsText(Number(medicine.unitsPerDose) || 1);
  const instructions = instructionsText(medicine);
  const when = time12(time);
  let title;
  let body;
  if (kind === 'missed') {
    title = `Missed dose: ${medicine.name} · ${when}`;
    body = `Your ${when} dose (${units}) is not marked as taken yet. If you took it, tap Taken. If not, check your prescription for what to do.`;
  } else if (kind === 'snooze') {
    title = `Reminder: ${medicine.name} · ${when}`;
    body = `Time to take ${units}.${instructions ? ` ${instructions}.` : ''}`;
  } else {
    title = `${medicine.name} · ${when}`;
    body = `Time to take ${units}.${instructions ? ` ${instructions}.` : ''}`;
    if (isLastDose) body += ' This is your last dose in stock: please refill.';
    body += ` ${friendlyMessage(`${medicine.id}:${day}:${time}`)}`;
  }
  // With several patients on one phone, say whose reminder it is.
  if (medicine.patientLabel) title = `${medicine.patientLabel}: ${title}`;
  const channel = doseChannel();
  return {
    id: notificationId(`${kind}:${medicine.id}:${day}:${time}`),
    title,
    body,
    largeBody: body,
    summaryText: medicine.patientLabel ? `For ${medicine.patientLabel}` : 'Medicine reminder',
    schedule: { at, allowWhileIdle: true },
    channelId: channel.id,
    ...(channel.sound ? { sound: channel.sound } : {}),
    actionTypeId: kind === 'missed' ? MISSED_ACTIONS : DOSE_ACTIONS,
    autoCancel: true,
    group: 'meditrack-doses',
    extra: { kind, medicineId: medicine.id, day, time }
  };
}

// Only one sync runs at a time; overlapping runs could re-add reminders for a dose
// that was just marked as taken.
let syncChain = Promise.resolve();
function sync(medicines = [], history = []) {
  const run = syncChain.then(() => runSync(medicines, history));
  syncChain = run.catch(() => {});
  return run;
}

async function runSync(medicines, history) {
  if (!isNative) return;
  await channelsReady;
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') return;

  const now = new Date();
  const today = dateKey(now);
  const taken = takenKeys(history);

  // Keep snoozed reminders that are still in the future and not yet taken.
  const snoozes = loadSnoozes();
  const keepIds = new Set();
  for (const [key, snooze] of Object.entries(snoozes)) {
    if (new Date(snooze.at) <= now || taken.has(key)) {
      delete snoozes[key];
    } else {
      keepIds.add(snooze.id);
    }
  }
  saveSnoozes(snoozes);

  const pending = await LocalNotifications.getPending();
  const toCancel = pending.notifications.filter(n => !keepIds.has(n.id)).map(n => ({ id: n.id }));
  if (toCancel.length) await LocalNotifications.cancel({ notifications: toCancel });

  const active = medicines.filter(m => m && m.id && m.start && m.expiry && medicineTimes(m).length);
  const slotsPerDay = active.reduce((sum, m) => sum + medicineTimes(m).length, 0);
  const expiryCount = active.length * 3;
  const budget = Math.max(0, MAX_SCHEDULED - expiryCount - keepIds.size);
  // Each dose uses two alarms: the reminder and the missed-dose follow-up.
  const horizonDays = slotsPerDay ? Math.max(1, Math.min(MAX_HORIZON_DAYS, Math.floor(budget / (slotsPerDay * 2)))) : 0;

  const reminders = [];
  for (const medicine of active) {
    const unitsPerDose = Number(medicine.unitsPerDose) || 0;
    let dosesLeft = unitsPerDose > 0 ? Math.floor(Number(medicine.remaining) / unitsPerDose) : 0;
    if (medicine.expiry < today || dosesLeft < 1) continue;

    for (let offset = 0; offset < horizonDays && dosesLeft > 0; offset++) {
      const day = addDays(today, offset);
      if (day < medicine.start || day > medicine.expiry) continue;
      for (const time of medicineTimes(medicine)) {
        if (dosesLeft < 1) break;
        if (taken.has(`${medicine.id}|${day}|${time}`)) continue;
        const at = localDateTime(day, time);
        const from = scheduleFrom(medicine);
        if (from && at < from) continue;
        const missedAt = new Date(at.getTime() + MISSED_AFTER_MINUTES * 60000);
        if (missedAt <= now) continue;
        dosesLeft--;
        if (at > now) reminders.push(doseNotification(medicine, day, time, at, 'dose', dosesLeft === 0));
        reminders.push(doseNotification(medicine, day, time, missedAt, 'missed', false));
      }
    }
  }

  // Expiry warnings at 9:00 AM: 7 days before, 1 day before and on the expiry date.
  for (const medicine of active) {
    const warnings = [
      { days: 7, text: `${medicine.name} expires in 7 days (${medicine.expiry}). Plan a replacement.` },
      { days: 1, text: `${medicine.name} expires tomorrow (${medicine.expiry}).` },
      { days: 0, text: `${medicine.name} expires today. Do not use it after today; check with your pharmacist.` }
    ];
    for (const warning of warnings) {
      const day = addDays(medicine.expiry, -warning.days);
      const at = localDateTime(day, '09:00');
      if (at <= now) continue;
      reminders.push({
        id: notificationId(`expiry:${medicine.id}:${warning.days}`),
        title: medicine.patientLabel ? `${medicine.patientLabel}: Medicine expiry alert` : 'Medicine expiry alert',
        body: warning.text,
        largeBody: warning.text,
        schedule: { at, allowWhileIdle: true },
        channelId: ALERT_CHANNEL,
        autoCancel: true,
        extra: { kind: 'expiry', medicineId: medicine.id }
      });
    }
  }

  for (let i = 0; i < reminders.length; i += 100) {
    await LocalNotifications.schedule({ notifications: reminders.slice(i, i + 100) });
  }
}

async function snooze(medicine, day, time, minutesOrDate = SNOOZE_MINUTES) {
  if (!isNative || !medicine) return false;
  await channelsReady;
  const at = minutesOrDate instanceof Date
    ? minutesOrDate
    : typeof minutesOrDate === 'string' && !Number.isNaN(Date.parse(minutesOrDate))
      ? new Date(minutesOrDate)
      : new Date(Date.now() + (Number(minutesOrDate) || SNOOZE_MINUTES) * 60000);
  if (at <= new Date()) return false;
  const snoozeId = notificationId(`snooze:${medicine.id}:${day}:${time}`);
  try { await LocalNotifications.cancel({ notifications: [{ id: snoozeId }] }); } catch { /* ignore */ }
  const notification = doseNotification(medicine, day, time, at, 'snooze', false);
  await LocalNotifications.schedule({ notifications: [notification] });
  const snoozes = loadSnoozes();
  snoozes[`${medicine.id}|${day}|${time}`] = { id: notification.id, at: at.toISOString() };
  saveSnoozes(snoozes);
  return true;
}

async function clearDose(medicineId, day, time) {
  if (!isNative) return;
  const ids = ['dose', 'missed', 'snooze'].map(kind => ({ id: notificationId(`${kind}:${medicineId}:${day}:${time}`) }));
  try {
    await LocalNotifications.cancel({ notifications: ids });
    await LocalNotifications.removeDeliveredNotifications({ notifications: ids.map(n => ({ ...n, title: '', body: '' })) });
  } catch (error) { console.warn('Clearing dose notifications:', error); }
  const snoozes = loadSnoozes();
  delete snoozes[`${medicineId}|${day}|${time}`];
  saveSnoozes(snoozes);
}

async function alert(title, body, key) {
  if (!isNative) return;
  await channelsReady;
  const permission = await LocalNotifications.checkPermissions();
  if (permission.display !== 'granted') return;
  await LocalNotifications.schedule({
    notifications: [{
      id: notificationId(`alert:${key}`),
      title,
      body,
      largeBody: body,
      channelId: ALERT_CHANNEL,
      sound: 'meditrack_chime.wav',
      autoCancel: true,
      extra: { kind: 'alert' }
    }]
  });
}

async function test() {
  if (!isNative) return false;
  await channelsReady;
  const at = new Date(Date.now() + 10000);
  await LocalNotifications.schedule({
    notifications: [{
      id: notificationId(`test:${at.getTime()}`),
      title: 'Test reminder · now',
      body: 'Notifications and sound are working. Real reminders show the medicine name, time and dose, with Mark as taken and Snooze buttons.',
      largeBody: 'Notifications and sound are working. Real reminders show the medicine name, time and dose, with Mark as taken and Snooze buttons.',
      schedule: { at, allowWhileIdle: true },
      channelId: doseChannel().id,
      ...(doseChannel().sound ? { sound: doseChannel().sound } : {}),
      autoCancel: true,
      extra: { kind: 'test' }
    }]
  });
  return true;
}

function setSoundStyle(style) {
  soundStyle = DOSE_CHANNELS[style] ? style : 'voice';
}

window.MediTrackNative = { isNative, status, requestPermission, openExactAlarmSettings, sync, snooze, clearDose, alert, test, setSoundStyle };

if (isNative) {
  channelsReady = setupChannelsAndActions();
  // Fired when a notification (or one of its buttons) is tapped. Capacitor keeps the
  // event until this listener is added, so it also works when the tap opened the app.
  LocalNotifications.addListener('localNotificationActionPerformed', action => {
    window.dispatchEvent(new CustomEvent('meditrack-notification-action', {
      detail: { actionId: action.actionId, extra: action.notification?.extra || {} }
    }));
  });
  // Fired when a reminder arrives while the app is open on screen.
  LocalNotifications.addListener('localNotificationReceived', notification => {
    window.dispatchEvent(new CustomEvent('meditrack-notification-received', {
      detail: { title: notification.title, extra: notification.extra || {} }
    }));
  });
}

window.dispatchEvent(new Event('meditrack-native-ready'));

// Refresh the reminder window whenever the app returns to the foreground.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    window.dispatchEvent(new CustomEvent('meditrack-refresh-native-reminders'));
  }
});

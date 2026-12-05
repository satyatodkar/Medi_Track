import { validateFile, saveFile, getFile, deleteFile, clearFiles } from "./files.js";
import { buildBackup, exportBackup, parseBackup, restoreFiles } from "./backup.js";
import { askAI, buildPrompt, renderAnswer } from "./ai.js";
import { playReminderSound } from "./sounds.js";
import { enhanceSelects } from "./select.js";
import {
  registerReminderServiceWorker,
  showWebDoseNotification,
  closeWebDoseNotifications,
  consumePendingSwActions
} from "./sw-actions.js";
import "@fontsource-variable/inter/wght.css";

const $ = id => document.getElementById(id);
const DB_KEY = "meditrack_demo_v2";
const SNOOZE_KEY = "meditrack_snoozes_v1";
const MAX_TIMES = 6;
const MISSED_AFTER_MINUTES = 30;
const SNOOZE_OPTIONS = [5, 10, 15, 30];
const DEFAULT_SNOOZE_MINUTES = 10;
const MAX_SNOOZES = 3;
const LOW_STOCK_DAYS = 3;
const EXPIRY_WARN_DAYS = 7;
const MAX_HISTORY_DAYS = 90;
const THEMES = ["system", "light", "dark"];
const TEXT_SIZES = ["normal", "large", "xlarge"];
const SOUND_STYLES = ["voice", "chime", "alert", "default"];
const HISTORY_TYPES = ["taken", "skipped", "snoozed", "refill"];
const MAX_BACKUP_BYTES = 80 * 1024 * 1024;
const INSTRUCTION_LABELS = { before: "Before food", after: "After food", with: "With food", empty: "On an empty stomach", bedtime: "At bedtime" };
const native = () => (window.MediTrackNative?.isNative ? window.MediTrackNative : null);

let state = loadState();
let reminderLoop = null;
let lastRenderMinute = "";
let editingId = null;
let refillId = null;
let pendingFile = null;
let removeExistingFile = false;
let profileMode = "first";
let aiController = null;
let activeSnoozeTarget = null;
let activeDoseDialogTarget = null;
const notifiedToday = new Set();
const snoozeTimers = new Map();

function validSnoozeMinutes(value) {
  const n = Number(value);
  return SNOOZE_OPTIONS.includes(n) ? n : DEFAULT_SNOOZE_MINUTES;
}

// ---- Storage ---------------------------------------------------------------------
// Turns any saved or restored data (including older single-patient and pre-snooze backups) into the current shape.
function normalizeData(raw) {
  if (!raw || typeof raw !== "object") raw = {};
  const nowIso = new Date().toISOString();
  let patients = Array.isArray(raw.patients) ? raw.patients.filter(p => p && p.id && p.name) : [];
  if (!patients.length && raw.patient && raw.patient.name) patients = [{ ...raw.patient, id: `p-${newId()}`, createdAt: nowIso }];
  patients = patients.map(p => ({
    ...p,
    defaultSnoozeMinutes: validSnoozeMinutes(p.defaultSnoozeMinutes ?? raw.settings?.defaultSnoozeMinutes)
  }));
  const ids = new Set(patients.map(p => p.id));
  const firstId = patients[0]?.id || null;
  const medicines = (Array.isArray(raw.medicines) ? raw.medicines : []).filter(m => m && m.id).map(m => ({
    ...m,
    patientId: ids.has(m.patientId) ? m.patientId : firstId,
    times: medicineTimes(m),
    unitsPerDose: Math.max(1, Number(m.unitsPerDose) || 1),
    remaining: Math.max(0, Number(m.remaining) || 0),
    createdAt: m.createdAt || nowIso
  })).filter(m => m.patientId);
  const medicineMap = new Map(medicines.map(m => [m.id, m]));
  const history = (Array.isArray(raw.history) ? raw.history : []).filter(Boolean).map((h, i) => {
    const type = HISTORY_TYPES.includes(h.type) ? h.type : "taken";
    const entry = {
      ...h,
      id: h.id || `legacy-${i}`,
      type,
      patientId: ids.has(h.patientId) ? h.patientId : (medicineMap.get(h.medicineId)?.patientId || firstId)
    };
    if (h.snoozeCount !== undefined) entry.snoozeCount = Math.max(0, Math.min(MAX_SNOOZES, Number(h.snoozeCount) || 0));
    if (h.snoozedUntil !== undefined) entry.snoozedUntil = h.snoozedUntil || null;
    if (h.snoozeMinutes !== undefined) entry.snoozeMinutes = validSnoozeMinutes(h.snoozeMinutes);
    return entry;
  }).filter(h => h.patientId);

  const snoozes = {};
  if (raw.snoozes && typeof raw.snoozes === "object") {
    for (const [rawKey, rec] of Object.entries(raw.snoozes)) {
      if (!rec || typeof rec !== "object") continue;
      const med = medicineMap.get(rec.medicineId);
      if (!med || !isValidDay(rec.day) || !isValidTime(rec.slot)) continue;
      const key = `${med.id}|${rec.day}|${rec.slot}`;
      const snoozeCount = Math.max(0, Math.min(MAX_SNOOZES, Number(rec.snoozeCount) || 0));
      const untilValid = rec.snoozedUntil && !Number.isNaN(Date.parse(rec.snoozedUntil)) ? rec.snoozedUntil : null;
      if (!snoozeCount && !untilValid) continue;
      snoozes[key] = {
        medicineId: med.id,
        patientId: med.patientId,
        day: rec.day,
        slot: rec.slot,
        snoozeCount,
        snoozedUntil: untilValid,
        lastMinutes: validSnoozeMinutes(rec.lastMinutes),
        notifiedForUntil: typeof rec.notifiedForUntil === "string" ? rec.notifiedForUntil : null
      };
      if (rawKey !== key) delete snoozes[rawKey];
    }
  }

  return {
    schema: 4,
    patients,
    activePatientId: ids.has(raw.activePatientId) ? raw.activePatientId : firstId,
    medicines,
    history,
    snoozes,
    settings: {
      lastBackupAt: raw.settings?.lastBackupAt || null,
      theme: THEMES.includes(raw.settings?.theme) ? raw.settings.theme : "system",
      textSize: TEXT_SIZES.includes(raw.settings?.textSize) ? raw.settings.textSize : "normal",
      sound: SOUND_STYLES.includes(raw.settings?.sound) ? raw.settings.sound : "voice"
    }
  };
}
function loadState() {
  let loaded = null;
  try { loaded = JSON.parse(localStorage.getItem(DB_KEY)); } catch { loaded = null; }
  const normalized = normalizeData(loaded);
  // Save data converted from an older version straight away, so new IDs stay the same
  // (this also drops the PIN saved by older versions).
  if (loaded && (loaded.schema !== normalized.schema || loaded.settings?.pin !== undefined)) {
    try { localStorage.setItem(DB_KEY, JSON.stringify(normalized)); } catch { /* storage full: keep working in memory */ }
  }
  return normalized;
}
function saveState() {
  try { localStorage.setItem(DB_KEY, JSON.stringify(state)); return true; }
  catch { showToast("Could not save: the device storage may be full."); return false; }
}
function newId() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`; }

// ---- Patients -------------------------------------------------------------------------
function activePatient() { return state.patients.find(p => p.id === state.activePatientId) || null; }
function patientOf(m) { return state.patients.find(p => p.id === m.patientId) || null; }
function myMedicines() { return state.medicines.filter(m => m.patientId === state.activePatientId); }
function myHistory() { return state.history.filter(h => h.patientId === state.activePatientId); }
function firstName(p) { return (p?.name || "").trim().split(/\s+/)[0] || ""; }
function patientLabel(m) { return state.patients.length > 1 ? firstName(patientOf(m)) : ""; }
function setActivePatient(id) {
  if (!state.patients.some(p => p.id === id)) return;
  state.activePatientId = id;
  saveState();
  showDashboard();
}

// ---- Date & text helpers ------------------------------------------------------------
function dateKey(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function today() { return dateKey(new Date()); }
function addDays(day, n) { const [y, m, d] = day.split("-").map(Number); return dateKey(new Date(y, m - 1, d + n)); }
function daysBetween(a, b) { const [y1, m1, d1] = a.split("-").map(Number); const [y2, m2, d2] = b.split("-").map(Number); return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000); }
function slotDate(day, time) { const [y, mo, d] = day.split("-").map(Number); const [h, mi] = time.split(":").map(Number); return new Date(y, mo - 1, d, h, mi, 0, 0); }
function formatHHMM(d) { return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
function nowHHMM() { return formatHHMM(new Date()); }
function escapeHTML(v) { return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
// Icons come from the SVG sprite at the top of index.html (Lucide icon set).
function icon(name, cls = "") { return `<svg class="icon${cls ? ` ${cls}` : ""}" aria-hidden="true" focusable="false"><use href="#i-${name}"></use></svg>`; }
// A status line with a coloured icon: kind is "ok", "bad" or "warn".
function setStatus(el, kind, text) {
  const name = { ok: "circle-check", bad: "circle-x", warn: "triangle-exclamation-point" }[kind];
  el.classList.remove("ok", "bad", "warn");
  el.classList.add("status-line");
  if (kind) el.classList.add(kind);
  el.innerHTML = `${name ? icon(name) : ""}<span>${escapeHTML(text)}</span>`;
}
function time12(t) { if (!t) return "Not set"; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`; }
function prettyDay(day) { const [y, m, d] = day.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); }
function prettyTimeOf(date) { return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }); }
function plural(n, word) { return `${n} ${word}${n === 1 ? "" : "s"}`; }
function showToast(msg) { $("toast").textContent = msg; $("toast").classList.add("show"); clearTimeout(showToast.timer); showToast.timer = setTimeout(() => $("toast").classList.remove("show"), 3800); }
function isValidTime(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t || ""); }
function isValidDay(d) { return /^\d{4}-\d{2}-\d{2}$/.test(d || ""); }
function medicineTimes(m) {
  const times = Array.isArray(m.times) ? m.times : m.time ? [m.time] : [];
  return [...new Set(times.filter(isValidTime))].sort();
}

// ---- Dialogs & busy buttons -----------------------------------------------------------
function showDialog(dialog) {
  if (!dialog.open) dialog.showModal();
}
// Shows a spinner inside a button while something is in progress.
function setBusy(button, busy, label = "Please wait…") {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleHtml) button.dataset.idleHtml = button.innerHTML;
    button.innerHTML = `<span class="spinner" aria-hidden="true"></span> ${escapeHTML(label)}`;
    button.classList.add("is-busy");
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
  } else {
    if (button.dataset.idleHtml) { button.innerHTML = button.dataset.idleHtml; delete button.dataset.idleHtml; }
    button.classList.remove("is-busy");
    button.disabled = false;
    button.removeAttribute("aria-busy");
  }
}
function setFormError(id, message) { $(id).textContent = message || ""; $(id).classList.toggle("hidden", !message); }

// Opens WhatsApp, the SMS app or a website outside MediTrack.
function openExternal(url) {
  if (native()) { window.location.href = url; return; }
  const link = document.createElement("a");
  link.href = url; link.target = "_blank"; link.rel = "noopener";
  document.body.appendChild(link); link.click(); link.remove();
}

// ---- Dose & snooze logic -------------------------------------------------------------------
function doseKey(medicineId, day, slot) { return `${medicineId}|${day}|${slot}`; }
function patientDefaultSnooze(patient = activePatient()) { return validSnoozeMinutes(patient?.defaultSnoozeMinutes); }
function setPatientDefaultSnooze(minutes, patient = activePatient()) {
  if (!patient) return;
  patient.defaultSnoozeMinutes = validSnoozeMinutes(minutes);
  saveState();
  renderSettings();
}
function takenEntry(m, day, slot) {
  return state.history.find(h => h.type === "taken" && h.medicineId === m.id && (h.scheduledDay || h.day) === day && h.slot === slot);
}
function skippedEntry(m, day, slot) {
  return state.history.find(h => h.type === "skipped" && h.medicineId === m.id && (h.scheduledDay || h.day) === day && h.slot === slot);
}
function isTaken(m, day, slot) { return Boolean(takenEntry(m, day, slot)); }
function isSkipped(m, day, slot) { return Boolean(skippedEntry(m, day, slot)); }
function isResolved(m, day, slot) { return isTaken(m, day, slot) || isSkipped(m, day, slot); }
function snoozeRecord(medicineId, day, slot) { return state.snoozes?.[doseKey(medicineId, day, slot)] || null; }
function snoozeCountFor(medicineId, day, slot) { return Number(snoozeRecord(medicineId, day, slot)?.snoozeCount) || 0; }
function missedDeadlineFor(day, slot) { return new Date(slotDate(day, slot).getTime() + MISSED_AFTER_MINUTES * 60000); }
function scheduleFrom(m) { const d = new Date(m.scheduleFrom || m.createdAt || 0); return isNaN(d) ? new Date(0) : d; }
function isActiveOn(m, day) { return m.start <= day && m.expiry >= day; }
function isOutOfStock(m) { return m.remaining < m.unitsPerDose; }
function daysLeft(m) { return Math.floor(m.remaining / (m.unitsPerDose * Math.max(1, m.times.length))); }
function isLow(m) { return !isOutOfStock(m) && daysLeft(m) <= LOW_STOCK_DAYS; }
function daysToExpiry(m) { return daysBetween(today(), m.expiry); }
function canTakeToday(m) { return isActiveOn(m, today()) && !isOutOfStock(m); }

function nextScheduledDoseAfter(m, day, slot) {
  if (!m || !Array.isArray(m.times) || !m.times.length) return null;
  if (isActiveOn(m, day)) {
    const laterToday = m.times.find(t => t > slot);
    if (laterToday) return { day, slot: laterToday, at: slotDate(day, laterToday) };
  }
  const tomorrow = addDays(day, 1);
  if (isActiveOn(m, tomorrow)) {
    return { day: tomorrow, slot: m.times[0], at: slotDate(tomorrow, m.times[0]) };
  }
  return null;
}

function activeSnoozeFor(m, day, slot, now = new Date()) {
  if (!m || isResolved(m, day, slot)) return null;
  const rec = snoozeRecord(m.id, day, slot);
  if (!rec?.snoozedUntil) return null;
  const until = new Date(rec.snoozedUntil);
  if (Number.isNaN(until.getTime()) || until <= now) return null;
  const missedAt = missedDeadlineFor(day, slot);
  if (now >= missedAt || until >= missedAt) return null;
  const nextDose = nextScheduledDoseAfter(m, day, slot);
  if (nextDose && until >= nextDose.at) return null;
  return { ...rec, until };
}

function evaluateSnoozeOption(m, day, slot, minutes, now = new Date()) {
  const mins = validSnoozeMinutes(minutes);
  const until = new Date(now.getTime() + mins * 60000);
  if (!m) return { allowed: false, until, reason: "missing", warning: "That medicine is no longer in the list." };
  if (isTaken(m, day, slot)) return { allowed: false, until, reason: "taken", warning: `${m.name}: the ${time12(slot)} dose is already taken.` };
  if (isSkipped(m, day, slot)) return { allowed: false, until, reason: "skipped", warning: `${m.name}: the ${time12(slot)} dose was skipped.` };
  if (m.expiry < today()) return { allowed: false, until, reason: "expired", warning: `${m.name} has expired.` };
  if (isOutOfStock(m)) return { allowed: false, until, reason: "out-of-stock", warning: `${m.name} is out of stock.` };
  const count = snoozeCountFor(m.id, day, slot);
  if (count >= MAX_SNOOZES) return { allowed: false, until, reason: "limit", warning: "Snooze limit reached (maximum 3 snoozes per dose)." };

  const missedAt = missedDeadlineFor(day, slot);
  if (now >= missedAt || until >= missedAt) {
    return {
      allowed: false,
      until,
      reason: "missed-window",
      warning: `Cannot snooze past the 30-minute missed-dose deadline (${formatHHMM(missedAt)}) from the original ${time12(slot)} time.`
    };
  }

  const nextDose = nextScheduledDoseAfter(m, day, slot);
  if (nextDose && until >= nextDose.at) {
    return {
      allowed: false,
      until,
      reason: "next-dose",
      warning: `Warning: the next scheduled dose of ${m.name} is at ${formatHHMM(nextDose.at)}. You cannot snooze past it.`
    };
  }

  return { allowed: true, until, reason: null, warning: "" };
}

// taken | skipped | snoozed | missed | due | upcoming | before (scheduled before the medicine was added or its times changed)
function slotStatus(m, day, slot, now = new Date()) {
  if (isTaken(m, day, slot)) return "taken";
  if (isSkipped(m, day, slot)) return "skipped";
  const at = slotDate(day, slot);
  if (at < scheduleFrom(m)) return "before";
  const late = (now - at) / 60000;
  if (late >= MISSED_AFTER_MINUTES) return "missed";
  if (activeSnoozeFor(m, day, slot, now)) return "snoozed";
  if (late >= 0) return "due";
  return "upcoming";
}
function suggestedSlot(m) {
  const day = today();
  const unresolved = m.times.filter(t => !isResolved(m, day, t));
  const past = unresolved.filter(t => slotDate(day, t) <= new Date());
  return past.length ? past[past.length - 1] : unresolved[0] || null;
}
function todaysDoses(meds) {
  const day = today(), now = new Date();
  const doses = [];
  for (const m of meds) {
    if (!isActiveOn(m, day)) continue;
    for (const t of m.times) {
      doses.push({
        m,
        time: t,
        status: slotStatus(m, day, t, now),
        snooze: activeSnoozeFor(m, day, t, now),
        snoozeCount: snoozeCountFor(m.id, day, t)
      });
    }
  }
  return doses.sort((a, b) => a.time.localeCompare(b.time) || a.m.name.localeCompare(b.m.name));
}
function nextReminder(meds) {
  const now = new Date();
  let best = null;
  // Active snoozes can be the soonest reminder.
  for (const m of meds) {
    if (isOutOfStock(m) || m.expiry < today()) continue;
    for (const t of m.times) {
      const sn = activeSnoozeFor(m, today(), t, now);
      if (sn && sn.until > now && (!best || sn.until < best.at)) {
        best = { at: sn.until, m, time: formatHHMM(sn.until), day: today(), snoozed: true };
      }
    }
  }
  for (let offset = 0; offset <= 1; offset++) {
    const day = addDays(today(), offset);
    for (const m of meds) {
      if (!isActiveOn(m, day) || isOutOfStock(m)) continue;
      for (const t of m.times) {
        const at = slotDate(day, t);
        if (at <= now || isResolved(m, day, t) || at < scheduleFrom(m)) continue;
        if (!best || at < best.at) best = { at, m, time: t, day, snoozed: false };
      }
    }
    if (best) break;
  }
  return best;
}

// ---- Native & Web reminders --------------------------------------------------------------
function nativeMedicines() { return state.medicines.map(m => ({ ...m, patientLabel: patientLabel(m) })); }
function syncNativeReminders() {
  if (native() && state.patients.length) {
    native().setSoundStyle?.(state.settings.sound);
    native().sync(nativeMedicines(), state.history).catch(err => console.warn("Native reminder sync failed", err));
  }
}
function sendAlert(title, body, key) {
  if (native()) { native().alert(title, body, key).catch(() => {}); return; }
  showWebDoseNotification({ title, body, tag: key, data: { kind: "alert" }, includeActions: false }).catch(() => {});
}
function clearSnoozeTimer(key) {
  const timer = snoozeTimers.get(key);
  if (timer) {
    clearTimeout(timer);
    snoozeTimers.delete(key);
  }
}
function cancelPendingSnooze(medicineId, day, slot) {
  const key = doseKey(medicineId, day, slot);
  clearSnoozeTimer(key);
  const rec = state.snoozes?.[key];
  if (rec && rec.snoozedUntil) {
    rec.snoozedUntil = null;
    rec.notifiedForUntil = null;
  }
  closeWebDoseNotifications(medicineId, day, slot).catch(() => {});
  if (native()) native().clearDose(medicineId, day, slot).catch(() => {});
}
function deliverDoseNotification(m, day, slot, kind = "dose") {
  if (native()) return;
  const who = patientLabel(m) ? `${patientLabel(m)}: ` : "";
  const title = kind === "missed"
    ? `${who}Missed dose: ${m.name} · ${time12(slot)}`
    : kind === "snooze"
      ? `${who}Snoozed reminder: ${m.name} · ${time12(slot)}`
      : `${who}${m.name} · ${time12(slot)}`;
  const instr = INSTRUCTION_LABELS[m.instructions] ? ` · ${INSTRUCTION_LABELS[m.instructions]}` : "";
  const body = kind === "missed"
    ? `The ${time12(slot)} dose is not marked as taken yet.`
    : `Take ${plural(m.unitsPerDose, "unit")} (${time12(slot)} dose${instr}).`;
  const tag = `${kind}:${m.id}:${day}:${slot}`;
  const data = {
    kind,
    medicineId: m.id,
    patientId: m.patientId,
    day,
    time: slot,
    name: m.name,
    unitsPerDose: m.unitsPerDose,
    defaultSnoozeMinutes: patientDefaultSnooze(patientOf(m)),
    snoozeCount: snoozeCountFor(m.id, day, slot),
    nextDoseAt: nextScheduledDoseAfter(m, day, slot)?.at?.toISOString() || null
  };
  showWebDoseNotification({
    title,
    body,
    tag,
    data,
    includeActions: kind !== "missed",
    onFallbackClick: d => {
      if (d?.medicineId && d?.day && d?.time) openDoseActionDialog(d.medicineId, d.day, d.time);
    }
  }).catch(() => {});
  playReminderSound(state.settings.sound);
}

// Re-evaluates persisted snoozes on startup, reload, visibility change, and timer ticks.
function reconcileSnoozes(now = new Date()) {
  if (!state.snoozes || typeof state.snoozes !== "object") state.snoozes = {};
  let changed = false;
  const cutoffDay = addDays(today(), -7);

  for (const [key, rec] of Object.entries(state.snoozes)) {
    const m = state.medicines.find(x => x.id === rec.medicineId);
    if (!m || rec.day < cutoffDay) {
      clearSnoozeTimer(key);
      delete state.snoozes[key];
      changed = true;
      continue;
    }
    if (!rec.snoozedUntil) continue;

    if (isResolved(m, rec.day, rec.slot) || m.expiry < today() || isOutOfStock(m)) {
      clearSnoozeTimer(key);
      rec.snoozedUntil = null;
      changed = true;
      continue;
    }

    const until = new Date(rec.snoozedUntil);
    const missedAt = missedDeadlineFor(rec.day, rec.slot);
    const nextDose = nextScheduledDoseAfter(m, rec.day, rec.slot);

    // If the original 30-min missed deadline passed or snooze would cross missed/next-dose boundary, cancel snooze.
    if (Number.isNaN(until.getTime()) || now >= missedAt || until >= missedAt || (nextDose && until >= nextDose.at)) {
      clearSnoozeTimer(key);
      rec.snoozedUntil = null;
      if (native()) native().clearDose(m.id, rec.day, rec.slot).catch(() => {});
      changed = true;
      continue;
    }

    // Snooze fired while closed or right now (still before the 30-min missed deadline).
    if (until <= now) {
      clearSnoozeTimer(key);
      if (rec.notifiedForUntil !== rec.snoozedUntil) {
        rec.notifiedForUntil = rec.snoozedUntil;
        deliverDoseNotification(m, rec.day, rec.slot, "snooze");
      }
      rec.snoozedUntil = null;
      changed = true;
    }
  }

  if (changed) saveState();
  return changed;
}

function scheduleSnoozeTimers() {
  for (const key of [...snoozeTimers.keys()]) clearSnoozeTimer(key);
  const now = new Date();
  for (const [key, rec] of Object.entries(state.snoozes || {})) {
    if (!rec?.snoozedUntil) continue;
    const m = state.medicines.find(x => x.id === rec.medicineId);
    if (!m || isResolved(m, rec.day, rec.slot)) continue;
    const until = new Date(rec.snoozedUntil);
    const delay = until.getTime() - now.getTime();
    if (delay <= 0) continue;
    if (native()) {
      native().snooze({ ...m, patientLabel: patientLabel(m) }, rec.day, rec.slot, until).catch(() => {});
    }
    const timer = setTimeout(() => {
      snoozeTimers.delete(key);
      reconcileSnoozes(new Date());
      render();
      scheduleSnoozeTimers();
    }, Math.min(delay + 150, 2147483647));
    snoozeTimers.set(key, timer);
  }
}

// ---- Dose actions --------------------------------------------------------------------
function recordDose(medicineId, day, slot, source = "app", customAt = null) {
  const m = state.medicines.find(x => x.id === medicineId);
  if (!m) { if (source !== "sw-replay") showToast("That medicine is no longer in the list."); return false; }
  if (!isValidTime(slot) || !isValidDay(day)) { if (source !== "sw-replay") showToast("This dose could not be identified."); return false; }
  if (isTaken(m, day, slot)) { if (source !== "sw-replay") showToast(`${m.name}: the ${time12(slot)} dose is already recorded.`); return false; }
  if (isSkipped(m, day, slot)) { if (source !== "sw-replay") showToast(`${m.name}: the ${time12(slot)} dose was skipped. Undo it in Medicine records first.`); return false; }
  if (m.expiry < today()) { if (source !== "sw-replay") showToast(`${m.name} has expired. Dose not recorded.`); return false; }
  if (isOutOfStock(m)) { if (source !== "sw-replay") showToast(`${m.name} is out of stock. Use Refill to add new stock first.`); return false; }

  const snoozeCount = snoozeCountFor(m.id, day, slot);
  cancelPendingSnooze(m.id, day, slot);

  const wasLow = isLow(m);
  m.remaining -= m.unitsPerDose;
  const at = customAt ? new Date(customAt) : new Date();
  state.history.push({
    id: newId(), type: "taken", at: at.toISOString(), date: at.toLocaleString(), day: dateKey(at), scheduledDay: day, slot,
    patientId: m.patientId, medicineId: m.id, name: m.name, units: m.unitsPerDose, remaining: m.remaining,
    ...(snoozeCount ? { snoozeCount } : {}), source
  });
  saveState();
  render();
  syncNativeReminders();
  if (source !== "sw-replay") showToast(`${m.name}: ${time12(slot)} dose recorded. ${m.remaining} unit(s) left.`);

  const who = patientLabel(m) ? `${patientLabel(m)}: ` : "";
  if (isOutOfStock(m)) {
    sendAlert(`${who}Out of stock`, `${m.name} has run out. Reminders for it are paused until you refill.`, `out:${m.id}`);
  } else if (!wasLow && isLow(m)) {
    const d = daysLeft(m);
    sendAlert(`${who}Running low`, `${m.name}: only ${m.remaining} unit(s) left, about ${plural(d, "day")} of doses. Please refill soon.`, `low:${m.id}`);
  }
  return true;
}

function skipDose(medicineId, day, slot, source = "app", customAt = null) {
  const m = state.medicines.find(x => x.id === medicineId);
  if (!m) { if (source !== "sw-replay") showToast("That medicine is no longer in the list."); return false; }
  if (!isValidTime(slot) || !isValidDay(day)) { if (source !== "sw-replay") showToast("This dose could not be identified."); return false; }
  if (isTaken(m, day, slot)) { if (source !== "sw-replay") showToast(`${m.name}: the ${time12(slot)} dose is already marked as taken.`); return false; }
  if (isSkipped(m, day, slot)) { if (source !== "sw-replay") showToast(`${m.name}: the ${time12(slot)} dose is already marked as skipped.`); return false; }

  const snoozeCount = snoozeCountFor(m.id, day, slot);
  cancelPendingSnooze(m.id, day, slot);

  const at = customAt ? new Date(customAt) : new Date();
  state.history.push({
    id: newId(), type: "skipped", at: at.toISOString(), date: at.toLocaleString(), day: dateKey(at), scheduledDay: day, slot,
    patientId: m.patientId, medicineId: m.id, name: m.name, units: m.unitsPerDose, remaining: m.remaining,
    ...(snoozeCount ? { snoozeCount } : {}), source
  });
  saveState();
  render();
  syncNativeReminders();
  if (source !== "sw-replay") showToast(`${m.name}: ${time12(slot)} dose skipped. Stock unchanged.`);
  return true;
}

function snoozeDose(medicineId, day, slot, minutes, source = "app", customUntil = null, customAt = null) {
  const m = state.medicines.find(x => x.id === medicineId);
  const mins = validSnoozeMinutes(minutes ?? patientDefaultSnooze(patientOf(m)));
  const now = customAt ? new Date(customAt) : new Date();
  const check = evaluateSnoozeOption(m, day, slot, mins, now);
  const until = customUntil && !Number.isNaN(Date.parse(customUntil)) ? new Date(customUntil) : check.until;

  if (!check.allowed) {
    if (source !== "sw-replay") showToast(check.warning || "Could not snooze this dose.");
    return false;
  }

  const key = doseKey(m.id, day, slot);
  const prev = state.snoozes[key];
  const nextCount = (Number(prev?.snoozeCount) || 0) + 1;
  state.snoozes[key] = {
    medicineId: m.id,
    patientId: m.patientId,
    day,
    slot,
    snoozeCount: nextCount,
    snoozedUntil: until.toISOString(),
    lastMinutes: mins,
    notifiedForUntil: null
  };

  const p = patientOf(m);
  if (p) p.defaultSnoozeMinutes = mins;

  state.history.push({
    id: newId(),
    type: "snoozed",
    at: now.toISOString(),
    date: now.toLocaleString(),
    day: dateKey(now),
    scheduledDay: day,
    slot,
    patientId: m.patientId,
    medicineId: m.id,
    name: m.name,
    units: m.unitsPerDose,
    remaining: m.remaining,
    snoozeMinutes: mins,
    snoozeCount: nextCount,
    snoozedUntil: until.toISOString(),
    source
  });

  saveState();
  closeWebDoseNotifications(m.id, day, slot).catch(() => {});
  reconcileSnoozes(new Date());
  scheduleSnoozeTimers();
  renderSettings();
  render();
  if (source !== "sw-replay") {
    showToast(`${m.name}: snoozed ${mins} min until ${formatHHMM(until)} (${nextCount} of ${MAX_SNOOZES}).`);
  }
  return true;
}

function undoDose(entryId) {
  const entry = state.history.find(h => h.id === entryId && (h.type === "taken" || h.type === "skipped"));
  if (!entry) return;
  const m = state.medicines.find(x => x.id === entry.medicineId);
  if (!m) { showToast("This medicine was removed, so the dose cannot be undone."); return; }
  const isSkip = entry.type === "skipped";
  const promptText = isSkip
    ? `Undo skipping the ${entry.slot ? time12(entry.slot) + " " : ""}dose of ${m.name}?`
    : `Undo the ${entry.slot ? time12(entry.slot) + " " : ""}dose of ${m.name}? ${entry.units} unit(s) will be added back.`;
  if (!confirm(promptText)) return;
  if (!isSkip) m.remaining += Number(entry.units) || m.unitsPerDose;
  state.history = state.history.filter(h => h.id !== entryId);
  saveState(); render(); syncNativeReminders();
  showToast(isSkip ? `Undone. ${m.name} is no longer marked skipped.` : `Undone. ${m.name} now has ${m.remaining} unit(s).`);
}

async function removeMedicine(id) {
  const m = state.medicines.find(x => x.id === id);
  if (!m || !confirm(`Remove ${m.name}? Its reminders will stop. Past dose records will remain.`)) return;
  for (const key of Object.keys(state.snoozes || {})) {
    if (state.snoozes[key]?.medicineId === id) {
      clearSnoozeTimer(key);
      delete state.snoozes[key];
    }
  }
  state.medicines = state.medicines.filter(x => x.id !== id);
  saveState(); render(); syncNativeReminders();
  if (m.prescriptionFile) deleteFile(m.prescriptionFile.id);
  showToast(`${m.name} removed.`);
}

// ---- Snooze picker & fallback dose dialog ----------------------------------------------
function renderSnoozePickerOptions(container, warningEl, countEl, m, day, slot, onChoose) {
  const now = new Date();
  const count = snoozeCountFor(m.id, day, slot);
  const preferred = patientDefaultSnooze(patientOf(m));
  if (countEl) {
    countEl.textContent = count >= MAX_SNOOZES
      ? "Snooze limit reached (3 of 3 used)."
      : `${count} of ${MAX_SNOOZES} snoozes used for this dose.`;
  }

  const warnings = [];
  container.innerHTML = "";
  for (const mins of SNOOZE_OPTIONS) {
    const check = evaluateSnoozeOption(m, day, slot, mins, now);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `snooze-option-btn${mins === preferred && check.allowed ? " is-default" : ""}`;
    btn.disabled = !check.allowed;
    btn.setAttribute(
      "aria-label",
      check.allowed
        ? `Snooze ${m.name} for ${mins} minutes until ${formatHHMM(check.until)}`
        : `${mins} minutes unavailable: ${check.warning}`
    );
    btn.innerHTML = `<span>${mins} min</span><small>${check.allowed ? `until ${formatHHMM(check.until)}` : "Unavailable"}</small>`;
    if (check.allowed) {
      btn.addEventListener("click", () => onChoose(mins));
    } else if (check.warning && !warnings.includes(check.warning)) {
      warnings.push(check.warning);
    }
    container.appendChild(btn);
  }

  if (warningEl) {
    warningEl.textContent = warnings.join(" ");
    warningEl.classList.toggle("hidden", warnings.length === 0);
  }
}

function openSnoozePicker(medicineId, day, slot) {
  const m = state.medicines.find(x => x.id === medicineId);
  if (!m) { showToast("That medicine is no longer in the list."); return; }
  if (isResolved(m, day, slot)) { showToast(`${m.name}: the ${time12(slot)} dose is already resolved.`); return; }
  if (snoozeCountFor(m.id, day, slot) >= MAX_SNOOZES) { showToast("Snooze limit reached for this dose."); return; }
  activeSnoozeTarget = { medicineId: m.id, day, slot };
  $("snoozeDialogTitle").textContent = `Snooze ${m.name}`;
  $("snoozeDialogMeta").textContent = `Original schedule: ${time12(slot)} · ${plural(m.unitsPerDose, "unit")}`;
  renderSnoozePickerOptions(
    $("snoozeOptions"),
    $("snoozeWarning"),
    $("snoozeCountNote"),
    m,
    day,
    slot,
    mins => {
      if (snoozeDose(m.id, day, slot, mins, "app")) {
        $("snoozeDialog").close();
      }
    }
  );
  showDialog($("snoozeDialog"));
}

function openDoseActionDialog(medicineId, day, slot) {
  const m = state.medicines.find(x => x.id === medicineId);
  if (!m) { showToast("That medicine is no longer in the list."); return; }
  if (m.patientId !== state.activePatientId) setActivePatient(m.patientId);
  activeDoseDialogTarget = { medicineId: m.id, day, slot };
  const instr = INSTRUCTION_LABELS[m.instructions] ? ` · ${INSTRUCTION_LABELS[m.instructions]}` : "";
  const status = slotStatus(m, day, slot, new Date());
  const snooze = activeSnoozeFor(m, day, slot, new Date());
  const statusNote = status === "taken" ? "Already marked as taken."
    : status === "skipped" ? "Already marked as skipped."
    : snooze ? `Currently snoozed until ${formatHHMM(snooze.until)}.`
    : status === "missed" ? "Past the 30-minute missed-dose deadline."
    : "";

  $("doseActionTitle").textContent = m.name;
  $("doseActionMeta").textContent = `${time12(slot)} dose · ${plural(m.unitsPerDose, "unit")}${instr}${statusNote ? ` · ${statusNote}` : ""}`;

  const resolved = isResolved(m, day, slot);
  $("doseActionTaken").disabled = resolved || isOutOfStock(m) || m.expiry < today();
  $("doseActionSkip").disabled = resolved;

  const limitReached = snoozeCountFor(m.id, day, slot) >= MAX_SNOOZES;
  const hideSnooze = resolved || limitReached || status === "missed";
  $("doseActionSnoozeSection").classList.toggle("hidden", hideSnooze);
  $("doseActionLimitMsg").classList.toggle("hidden", !limitReached || resolved);
  if (limitReached) $("doseActionLimitMsg").textContent = "Snooze limit reached (maximum 3 snoozes per dose).";

  if (!hideSnooze) {
    renderSnoozePickerOptions(
      $("doseActionSnoozeOptions"),
      $("doseActionSnoozeWarning"),
      $("doseActionSnoozeCount"),
      m,
      day,
      slot,
      mins => {
        if (snoozeDose(m.id, day, slot, mins, "notification")) {
          $("doseActionDialog").close();
        }
      }
    );
  }

  showDialog($("doseActionDialog"));
}

// ---- Caregiver messages -------------------------------------------------------------
// WhatsApp needs the number with country code and digits only; 10-digit numbers are taken as Indian (+91).
function caregiverDigits(phone) {
  let digits = String(phone || "").replace(/\D/g, "");
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
}
function summaryMessage(p) {
  const day = today();
  const meds = state.medicines.filter(m => m.patientId === p.id);
  const doses = todaysDoses(meds).filter(d => d.status !== "before");
  const taken = doses.filter(d => d.status === "taken");
  const skipped = doses.filter(d => d.status === "skipped");
  const missed = doses.filter(d => d.status === "missed");
  const pending = doses.filter(d => d.status === "due" || d.status === "upcoming" || d.status === "snoozed");
  const low = meds.filter(m => m.expiry >= day && (isLow(m) || isOutOfStock(m)));
  const expiring = meds.filter(m => daysToExpiry(m) <= EXPIRY_WARN_DAYS);
  const lines = [`MediTrack update for ${p.name} (${new Date().toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })})`];
  lines.push(doses.length ? `Taken today: ${taken.length} of ${plural(doses.length, "dose")}.` : "No doses scheduled today.");
  if (skipped.length) lines.push(`Skipped: ${skipped.map(d => `${d.m.name} ${time12(d.time)}`).join(", ")}.`);
  if (missed.length) lines.push(`Missed: ${missed.map(d => `${d.m.name} ${time12(d.time)}`).join(", ")}.`);
  if (pending.length) lines.push(`Still to take: ${pending.map(d => `${d.m.name} ${d.snooze ? `(snoozed until ${formatHHMM(d.snooze.until)})` : time12(d.time)}`).join(", ")}.`);
  if (low.length) lines.push(`Low stock: ${low.map(m => `${m.name} (${m.remaining} left)`).join(", ")}.`);
  if (expiring.length) lines.push(`Expiring soon: ${expiring.map(m => `${m.name} (${prettyDay(m.expiry)})`).join(", ")}.`);
  return lines.join("\n");
}
function missedMessage(m, day, time) {
  const p = patientOf(m);
  const when = `${time12(time)} dose${day !== today() ? ` on ${prettyDay(day)}` : ""}`;
  return `MediTrack alert: ${p?.name || "The patient"} has not marked ${m.name} (${when}, ${plural(m.unitsPerDose, "unit")}) as taken yet. Please check on them.`;
}
function openCaregiverDialog(message, title = "Send update to caregiver") {
  const p = activePatient();
  if (!p) return;
  const digits = caregiverDigits(p.emergencyPhone);
  $("caregiverTitle").textContent = title;
  $("caregiverTo").innerHTML = digits
    ? `To: <strong>${escapeHTML(p.emergencyName || "Caregiver")}</strong> (+${digits})`
    : `No caregiver number is saved for ${escapeHTML(p.name)}, so WhatsApp or SMS will ask you to choose a contact. Add a number in Edit profile.`;
  $("caregiverMessage").value = message;
  showDialog($("caregiverDialog"));
}
function sendCaregiverMessage(channel) {
  const text = $("caregiverMessage").value.trim();
  if (!text) { showToast("Write a message first."); return; }
  const digits = caregiverDigits(activePatient()?.emergencyPhone);
  const body = encodeURIComponent(text);
  const url = channel === "whatsapp"
    ? (digits ? `https://wa.me/${digits}?text=${body}` : `https://wa.me/?text=${body}`)
    : `sms:${digits ? `+${digits}` : ""}?body=${body}`;
  $("caregiverDialog").close();
  openExternal(url);
}

// ---- Rendering ---------------------------------------------------------------------
function showDashboard() {
  const p = activePatient();
  if (!p) { showProfileForm("first"); return; }
  $("loginView").classList.add("hidden"); $("dashboardView").classList.remove("hidden");
  $("helloName").textContent = firstName(p) || p.name;
  $("profileName").textContent = p.name; $("profileAge").textContent = `${p.age} years`; $("profilePhone").textContent = p.phone;
  const digits = caregiverDigits(p.emergencyPhone);
  $("profileEmergency").innerHTML = p.emergencyPhone
    ? `${escapeHTML(p.emergencyName || "Call")} · <a href="tel:${digits ? `+${digits}` : escapeHTML(p.emergencyPhone.replace(/[^0-9+]/g, ""))}">${escapeHTML(p.emergencyPhone)}</a>`
    : p.emergencyName ? escapeHTML(p.emergencyName) : "Not added";
  $("caregiverStatus").textContent = digits
    ? `Send ${firstName(p)}'s summary for today to ${p.emergencyName || "the caregiver"} on WhatsApp or SMS.`
    : `Add a caregiver number in Edit profile to send updates directly, or pick a contact when sending.`;
  $("callCaregiverName").textContent = digits ? `${p.emergencyName || "Caregiver"} · +${digits}` : "Add a number in Edit profile";
  const select = $("patientSelect");
  select.innerHTML = state.patients.map(x => `<option value="${escapeHTML(x.id)}">${escapeHTML(x.name)}</option>`).join("");
  select.value = p.id;
  select.classList.toggle("hidden", state.patients.length < 2);
  reconcileSnoozes();
  scheduleSnoozeTimers();
  updateNotificationStatus(); render(); renderSettings(); startReminderChecker(); syncNativeReminders();
}

function statusPills(m) {
  const day = today();
  const pills = [];
  if (m.expiry < day) pills.push('<span class="pill expired">Expired</span>');
  else if (daysToExpiry(m) <= EXPIRY_WARN_DAYS) pills.push(`<span class="pill warning">Expires ${daysToExpiry(m) === 0 ? "today" : `in ${plural(daysToExpiry(m), "day")}`}</span>`);
  if (isOutOfStock(m)) pills.push('<span class="pill expired">Out of stock</span>');
  else if (isLow(m)) pills.push('<span class="pill warning">Running low</span>');
  if (m.start > day) pills.push(`<span class="pill">Starts ${escapeHTML(prettyDay(m.start))}</span>`);
  if (!pills.length) pills.push('<span class="pill">Active</span>');
  return pills.join("");
}

function render() {
  if (!activePatient()) return;
  lastRenderMinute = nowHHMM();
  const day = today(), now = new Date();
  const meds = myMedicines();
  $("todayLabel").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  const doses = todaysDoses(meds).filter(d => d.status !== "before");
  $("statToday").textContent = `${doses.filter(d => d.status === "taken").length} / ${doses.length}`;
  const next = nextReminder(meds);
  $("statNext").textContent = next ? time12(next.time) : "—";
  $("statNextLabel").textContent = next
    ? `${next.snoozed ? "Snoozed" : next.day === day ? "Next" : "Tomorrow"}: ${next.m.name}`
    : "No upcoming reminders";
  $("statLow").textContent = meds.filter(m => m.expiry >= day && (isLow(m) || isOutOfStock(m))).length;
  $("statExpiry").textContent = meds.filter(m => daysToExpiry(m) <= EXPIRY_WARN_DAYS).length;
  $("totalMedicines").textContent = meds.length;

  const todayRows = todaysDoses(meds);
  $("todayList").innerHTML = todayRows.map(({ m, time, status, snooze, snoozeCount }) => {
    const entry = status === "taken" ? takenEntry(m, day, time) : status === "skipped" ? skippedEntry(m, day, time) : null;
    const label = status === "snoozed" && snooze
      ? `Snoozed until ${formatHHMM(snooze.until)}`
      : { taken: "Taken", skipped: "Skipped", missed: "Missed", due: "Due now", upcoming: "Upcoming", before: "Not scheduled" }[status];
    const instr = INSTRUCTION_LABELS[m.instructions] ? ` · ${INSTRUCTION_LABELS[m.instructions]}` : "";
    const limitReached = snoozeCount >= MAX_SNOOZES;
    let action;
    if (status === "taken") {
      action = `<span class="done-note">${icon("circle-check")}${entry?.at ? prettyTimeOf(new Date(entry.at)) : "Taken"}</span>`;
    } else if (status === "skipped") {
      action = `<span class="done-note skipped-note">${icon("skip-forward")}${entry?.at ? `Skipped · ${prettyTimeOf(new Date(entry.at))}` : "Skipped"}</span>`;
    } else if (isOutOfStock(m)) {
      action = `<button class="small-btn" data-refill="${m.id}" aria-label="Refill ${escapeHTML(m.name)}">${icon("package-plus")}Refill</button>`;
    } else if (status === "missed") {
      action = `<div class="today-action-btns">` +
        `<button class="small-btn primary-small" data-take="${m.id}" data-slot="${time}" aria-label="Mark ${escapeHTML(m.name)} ${time12(time)} dose as taken">${icon("check")}Taken</button>` +
        `<button class="small-btn skip-btn" data-skip="${m.id}" data-slot="${time}" aria-label="Skip ${escapeHTML(m.name)} ${time12(time)} dose">${icon("skip-forward")}Skip</button>` +
        `</div>` +
        `<button class="link-btn" data-tell="${m.id}" data-slot="${time}">${icon("send")}Tell caregiver</button>`;
    } else {
      const takenBtn = `<button class="small-btn primary-small" data-take="${m.id}" data-slot="${time}" aria-label="Mark ${escapeHTML(m.name)} ${time12(time)} dose as taken">${icon("check")}Taken</button>`;
      const snoozeBtn = limitReached ? "" : `<button class="small-btn snooze-btn" data-snooze="${m.id}" data-slot="${time}" aria-label="Snooze ${escapeHTML(m.name)} ${time12(time)} dose">${icon("alarm-clock")}Snooze</button>`;
      const skipBtn = `<button class="small-btn skip-btn" data-skip="${m.id}" data-slot="${time}" aria-label="Skip ${escapeHTML(m.name)} ${time12(time)} dose">${icon("skip-forward")}Skip</button>`;
      action = `<div class="today-action-btns">${takenBtn}${snoozeBtn}${skipBtn}</div>${limitReached ? '<span class="snooze-limit-note" role="status">Snooze limit reached</span>' : ""}`;
    }
    return `<div class="today-row ${status}"><div class="today-time">${time12(time)}</div>
      <div class="today-info"><strong>${escapeHTML(m.name)}</strong><span>${plural(m.unitsPerDose, "unit")}${escapeHTML(instr)}</span></div>
      <span class="status-tag ${status}">${escapeHTML(label)}</span><div class="today-action">${action}</div></div>`;
  }).join("");
  $("todayEmpty").classList.toggle("hidden", todayRows.length > 0);

  $("medicineList").innerHTML = meds.map(m => {
    const canTake = canTakeToday(m);
    const slots = isActiveOn(m, day) ? m.times.map(t => {
      const s = slotStatus(m, day, t, now);
      const sn = s === "snoozed" ? activeSnoozeFor(m, day, t, now) : null;
      const prefix = { taken: icon("check"), skipped: "Skipped · ", snoozed: "Snoozed · ", missed: "Missed · ", due: "Due · ", upcoming: "", before: "" }[s];
      const text = s === "snoozed" && sn ? `${prefix}${formatHHMM(sn.until)}` : `${prefix}${time12(t)}`;
      const disabled = s === "taken" || s === "skipped" || !canTake;
      const title = s === "taken" ? "Already taken"
        : s === "skipped" ? "Skipped"
        : s === "snoozed" && sn ? `Snoozed until ${formatHHMM(sn.until)}. Tap to mark taken.`
        : `Mark the ${time12(t)} dose as taken`;
      return `<button class="slot ${s}" data-take="${m.id}" data-slot="${t}" ${disabled ? "disabled" : ""} title="${escapeHTML(title)}" aria-label="${escapeHTML(m.name)} ${time12(t)}: ${escapeHTML(title)}">${text}</button>`;
    }).join("") : "";
    const nextSlot = canTake ? suggestedSlot(m) : null;
    const nextStatus = nextSlot ? slotStatus(m, day, nextSlot, now) : null;
    const nextSnoozeCount = nextSlot ? snoozeCountFor(m.id, day, nextSlot) : 0;
    const mainBtn = !canTake ? ""
      : nextSlot ? `<button class="small-btn primary-small main-take" data-take="${m.id}" data-slot="${nextSlot}" aria-label="Mark ${escapeHTML(m.name)} ${time12(nextSlot)} dose taken">${icon("check")}Mark ${time12(nextSlot)} dose taken</button>`
      : `<button class="small-btn main-take" disabled>${icon("circle-check")}All doses done today</button>`;
    const cardSnooze = canTake && nextSlot
      ? (nextSnoozeCount >= MAX_SNOOZES
          ? '<span class="snooze-limit-note" role="status">Snooze limit reached</span>'
          : nextStatus !== "missed"
            ? `<button class="small-btn snooze-btn" data-snooze="${m.id}" data-slot="${nextSlot}" aria-label="Snooze ${escapeHTML(m.name)} ${time12(nextSlot)} dose">${icon("alarm-clock")}Snooze</button>`
            : "")
      : "";
    const fact = (name, html) => `<li>${icon(name)}<span>${html}</span></li>`;
    const facts = [
      fact("package", `<strong>${m.remaining}</strong> unit(s) left · ${m.unitsPerDose} per dose${isOutOfStock(m) ? "" : ` · about ${plural(daysLeft(m), "day")}`}`),
      fact("clock", `<strong>${m.times.map(time12).join(", ")}</strong> every day${INSTRUCTION_LABELS[m.instructions] ? ` · ${INSTRUCTION_LABELS[m.instructions]}` : ""}`),
      fact("calendar-days", `${escapeHTML(prettyDay(m.start))} to ${escapeHTML(prettyDay(m.expiry))}`),
      m.doctor ? fact("stethoscope", escapeHTML(m.doctor)) : "",
      m.prescription ? fact("notebook-pen", escapeHTML(m.prescription)) : "",
      m.prescriptionFile ? fact("file-text", `<button class="link-btn" data-view-file="${m.id}">View prescription (${escapeHTML(m.prescriptionFile.name)})</button>`) : ""
    ].join("");
    return `<article class="medicine-card">
    <div class="med-main">
      <div class="med-head"><span class="med-icon">${icon("pill")}</span><div class="med-head-text"><div class="med-title">${escapeHTML(m.name)}</div><div class="med-pills">${statusPills(m)}</div></div></div>
      <ul class="med-facts">${facts}</ul>
      ${slots ? `<div class="slot-row" aria-label="Today's doses">${slots}</div>` : ""}
    </div>
    <div class="med-actions">${mainBtn}${cardSnooze}
      <button class="small-btn" data-ai="${m.id}">${icon("sparkles")}Ask AI</button>
      <button class="small-btn" data-refill="${m.id}">${icon("package-plus")}Refill</button>
      <button class="small-btn" data-edit="${m.id}">${icon("pencil")}Edit</button>
      <button class="small-btn danger-btn" data-delete="${m.id}">${icon("trash")}Remove</button>
    </div></article>`;
  }).join("");
  $("emptyState").classList.toggle("hidden", meds.length > 0);
  $("medicineList").classList.toggle("hidden", meds.length === 0);

  renderHistory();
}

function historyRows(periodDays) {
  const day = today(), now = new Date();
  const fromDay = periodDays > 0 ? addDays(day, -(periodDays - 1)) : addDays(day, -(MAX_HISTORY_DAYS - 1));
  const rows = myHistory().filter(h => periodDays === 0 || (h.scheduledDay || h.day || day) >= fromDay).map(h => ({
    kind: HISTORY_TYPES.includes(h.type) ? h.type : "taken",
    sortAt: h.at ? new Date(h.at) : (h.scheduledDay && h.slot ? slotDate(h.scheduledDay, h.slot) : new Date(Date.parse(h.date) || 0)),
    day: h.scheduledDay || h.day, slot: h.slot, name: h.name, units: h.units, remaining: h.remaining, entry: h
  }));
  // Missed doses are worked out from the schedule (not stored). Actively snoozed & skipped doses are not missed.
  for (const m of myMedicines()) {
    const startDay = [fromDay, m.start, dateKey(scheduleFrom(m))].sort().pop();
    for (let d = startDay; d <= day && d <= m.expiry; d = addDays(d, 1)) {
      for (const t of m.times) {
        if (slotStatus(m, d, t, now) === "missed") rows.push({ kind: "missed", sortAt: slotDate(d, t), day: d, slot: t, name: m.name, units: m.unitsPerDose, remaining: null });
      }
    }
  }
  return rows.sort((a, b) => b.sortAt - a.sortAt);
}

function renderHistory() {
  const select = $("filterMedicine");
  const chosen = select.value;
  const names = [...new Set([...myMedicines().map(m => m.name), ...myHistory().map(h => h.name)].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  select.innerHTML = `<option value="">All medicines</option>` + names.map(n => `<option value="${escapeHTML(n)}">${escapeHTML(n)}</option>`).join("");
  select.value = names.includes(chosen) ? chosen : "";

  const status = $("filterStatus").value;
  let rows = historyRows(Number($("filterPeriod").value));
  if (select.value) rows = rows.filter(r => r.name === select.value);
  const takenCount = rows.filter(r => r.kind === "taken").length;
  const skippedCount = rows.filter(r => r.kind === "skipped").length;
  const missedCount = rows.filter(r => r.kind === "missed").length;
  const scheduled = takenCount + skippedCount + missedCount;
  $("historySummary").textContent = scheduled
    ? `Taken: ${takenCount}${skippedCount ? ` · Skipped: ${skippedCount}` : ""} · Missed: ${missedCount} · Adherence: ${Math.round((takenCount / scheduled) * 100)}%`
    : "";
  if (status) rows = rows.filter(r => r.kind === status);

  const day = today();
  $("historyBody").innerHTML = rows.slice(0, 300).map(r => {
    const when = r.kind === "missed" ? prettyDay(r.day) : `${prettyDay(dateKey(r.sortAt))}, ${prettyTimeOf(r.sortAt)}`;
    const otherDay = (r.kind === "taken" || r.kind === "skipped" || r.kind === "snoozed") && r.day && r.entry?.at && r.day !== dateKey(new Date(r.entry.at)) ? ` (${prettyDay(r.day)})` : "";
    const scheduledText = r.kind === "refill" ? "—" : `${r.slot ? time12(r.slot) : "—"}${otherDay} · ${plural(Number(r.units) || 0, "unit")}`;
    const fromNotif = r.entry?.source === "notification" || r.entry?.source === "sw-replay";
    let statusText;
    if (r.kind === "refill") {
      statusText = `<span class="status-tag refill">Refilled +${r.units}</span>`;
    } else if (r.kind === "missed") {
      statusText = '<span class="status-tag missed">Missed</span>';
    } else if (r.kind === "snoozed") {
      const mins = validSnoozeMinutes(r.entry?.snoozeMinutes);
      const untilText = r.entry?.snoozedUntil ? `Until ${formatHHMM(new Date(r.entry.snoozedUntil))}` : "";
      const countText = r.entry?.snoozeCount ? `#${r.entry.snoozeCount} of ${MAX_SNOOZES}` : "";
      const sub = [untilText, countText].filter(Boolean).join(" · ");
      statusText = `<span class="status-tag snoozed">Snoozed ${mins} min</span>${sub ? `<span class="history-sub">${escapeHTML(sub)}</span>` : ""}`;
    } else if (r.kind === "skipped") {
      statusText = `<span class="status-tag skipped">Skipped${fromNotif ? " (from notification)" : ""}</span>`;
    } else {
      statusText = `<span class="status-tag taken">Taken${fromNotif ? " (from notification)" : ""}</span>${r.entry?.snoozeCount ? `<span class="history-sub">After ${plural(r.entry.snoozeCount, "snooze")}</span>` : ""}`;
    }
    const canUndo = (r.kind === "taken" || r.kind === "skipped") && r.entry?.day === day && state.medicines.some(m => m.id === r.entry.medicineId);
    return `<tr><td data-label="Date">${escapeHTML(when)}</td><td data-label="Medicine">${escapeHTML(r.name)}</td><td data-label="Scheduled">${scheduledText}</td><td data-label="Status">${statusText}</td><td data-label="Left">${r.remaining ?? "—"}</td><td data-label="">${canUndo ? `<button class="link-btn" data-undo="${escapeHTML(r.entry.id)}">${icon("undo-2")}Undo</button>` : ""}</td></tr>`;
  }).join("");
  $("noHistory").classList.toggle("hidden", rows.length > 0);
}

function renderSettings() {
  document.querySelectorAll("[data-theme-choice]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.themeChoice === state.settings.theme)));
  document.querySelectorAll("[data-text-choice]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.textChoice === state.settings.textSize)));
  const snoozePref = patientDefaultSnooze(activePatient());
  document.querySelectorAll("[data-snooze-default]").forEach(b => b.setAttribute("aria-pressed", String(Number(b.dataset.snoozeDefault) === snoozePref)));
  $("soundSelect").value = state.settings.sound;
  const last = state.settings.lastBackupAt ? new Date(state.settings.lastBackupAt) : null;
  const stale = !last || Date.now() - last.getTime() > 14 * 86400000;
  $("backupStatus").textContent = last
    ? `Last backup: ${last.toLocaleString()}${stale ? ". It's been a while: create a new one." : "."}`
    : "Last backup: never. Create one so you don't lose data if the phone is lost or reset.";
}

// ---- Notification settings -------------------------------------------------------
async function updateNotificationStatus() {
  const n = native();
  const exactBtn = $("exactAlarmBtn"), exactText = $("exactAlarmStatus"), testBtn = $("testNotification"), tip = $("batteryTip");
  if (n) {
    let s;
    try { s = await n.status(); } catch { s = { display: "prompt", exact: "granted" }; }
    const granted = s.display === "granted";
    if (granted) setStatus($("notificationStatus"), "ok", "Notifications are on. Reminders arrive even when the app is closed.");
    else if (s.display === "denied") setStatus($("notificationStatus"), "bad", "Notifications are blocked. Tap the button, or allow them in Android Settings › Apps › MediTrack › Notifications.");
    else setStatus($("notificationStatus"), "warn", "Notifications are off. Tap the button and choose Allow.");
    $("enableNotifications").classList.toggle("hidden", granted);
    const exactOk = s.exact === "granted";
    exactText.classList.toggle("hidden", !granted);
    if (exactOk) setStatus(exactText, "ok", "Exact alarms allowed: reminders arrive on time.");
    else setStatus(exactText, "warn", "Exact alarms are off, so reminders may arrive late. Tap \"Allow exact alarms\" and turn on Alarms & reminders.");
    exactBtn.classList.toggle("hidden", !granted || exactOk);
    testBtn.classList.toggle("hidden", !granted);
    tip.classList.toggle("hidden", !granted);
    return;
  }
  exactBtn.classList.add("hidden"); exactText.classList.add("hidden"); tip.classList.add("hidden");
  const status = $("notificationStatus");
  if (!("Notification" in window)) {
    $("enableNotifications").classList.remove("hidden");
    testBtn.classList.add("hidden");
    setStatus(status, "warn", "This browser does not support notifications. Install the Android app for reminders.");
    return;
  }
  const webGranted = Notification.permission === "granted";
  $("enableNotifications").classList.toggle("hidden", webGranted);
  testBtn.classList.toggle("hidden", !webGranted);
  if (webGranted) setStatus(status, "ok", "Browser notifications are on with Taken, Snooze, and Skip actions.");
  else if (Notification.permission === "denied") setStatus(status, "bad", "Notifications are blocked by browser settings. Allow them in site settings to receive reminders.");
  else setStatus(status, "warn", "Permission is not enabled yet. Tap the button and allow notifications.");
}

async function enableNotifications() {
  const n = native();
  if (n) {
    try {
      const ok = await n.requestPermission();
      await updateNotificationStatus(); syncNativeReminders();
      showToast(ok ? "Notifications enabled and reminders scheduled." : "Please allow notifications in Android Settings › Apps › MediTrack.");
    } catch { showToast("Could not enable Android notifications. Check app permissions."); }
    return;
  }
  if (!("Notification" in window)) { showToast("This browser does not support notifications."); return; }
  try {
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      await registerReminderServiceWorker();
      updateNotificationStatus();
      showToast("Notifications enabled.");
      checkReminders();
    } else {
      updateNotificationStatus();
      showToast("Notification permission was not granted.");
    }
  } catch { showToast("Could not request notification permission."); }
}

// Re-render every minute (Due/Missed update, midnight rollover, snooze expiration). In a browser this also shows reminders.
function startReminderChecker() {
  if (reminderLoop) clearInterval(reminderLoop);
  reminderLoop = setInterval(() => {
    const snoozeChanged = reconcileSnoozes();
    if (snoozeChanged) scheduleSnoozeTimers();
    checkReminders();
    if ((snoozeChanged || nowHHMM() !== lastRenderMinute) && !document.querySelector("dialog[open]")) render();
  }, 15000);
  checkReminders();
}
function checkReminders() {
  if (native()) return;
  if (!state.patients.length || !("Notification" in window) || Notification.permission !== "granted") return;
  const day = today(), now = new Date();
  for (const m of state.medicines) {
    if (!canTakeToday(m)) continue;
    for (const t of m.times) {
      const status = slotStatus(m, day, t, now);
      if (status !== "due" && status !== "missed") continue;
      const late = Math.floor((now - slotDate(day, t)) / 60000);
      const kind = status === "due" && late === 0
        ? "dose"
        : status === "missed" && late >= MISSED_AFTER_MINUTES && late <= MISSED_AFTER_MINUTES + 1
          ? "missed"
          : null;
      if (!kind) continue;
      const key = `${day}_${m.id}_${t}_${kind}`;
      if (notifiedToday.has(key)) continue;
      notifiedToday.add(key);
      deliverDoseNotification(m, day, t, kind);
    }
  }
}

// ---- Medicine dialog (add / edit) -------------------------------------------------
function addTimeRow(value = "") {
  const rows = $("timeList").children.length;
  if (rows >= MAX_TIMES) { showToast(`You can add up to ${MAX_TIMES} times.`); return; }
  const row = document.createElement("div");
  row.className = "time-row";
  row.innerHTML = `<input type="time" step="60" aria-label="Reminder time ${rows + 1}"><button type="button" class="small-btn danger-btn" aria-label="Remove this time">${icon("x")}</button>`;
  row.querySelector("input").value = value;
  row.querySelector("button").addEventListener("click", () => {
    if ($("timeList").children.length > 1) row.remove(); else showToast("Keep at least one reminder time.");
  });
  $("timeList").appendChild(row);
}

function openDialog(id = null) {
  const m = id ? state.medicines.find(x => x.id === id) : null;
  editingId = m ? m.id : null;
  pendingFile = null; removeExistingFile = false;
  $("medicineForm").reset(); setFormError("formError", "");
  $("dialogTitle").textContent = m ? "Edit medicine" : `Add a medicine for ${firstName(activePatient())}`;
  $("medQtyLabel").textContent = m ? "Quantity remaining *" : "Starting quantity *";
  $("medQty").min = m ? "0" : "1";
  $("timeList").innerHTML = "";
  if (m) {
    $("medName").value = m.name; $("medQty").value = m.remaining; $("doseAmount").value = m.unitsPerDose;
    $("startDate").value = m.start; $("endDate").value = m.expiry; $("endDate").min = "";
    m.times.forEach(t => addTimeRow(t));
    $("instructions").value = m.instructions || ""; $("doctor").value = m.doctor || ""; $("prescription").value = m.prescription || "";
  } else {
    $("startDate").value = today(); $("endDate").min = today(); $("doseAmount").value = 1;
    addTimeRow("08:00");
  }
  updateFileCurrent(m);
  setBusy($("saveMedicine"), false);
  showDialog($("medicineDialog"));
}
function updateFileCurrent(m) {
  const show = m?.prescriptionFile && !removeExistingFile && !pendingFile;
  $("fileCurrent").classList.toggle("hidden", !show);
  if (show) $("fileCurrentName").innerHTML = `${icon("file-text")}<span>${escapeHTML(m.prescriptionFile.name)}</span>`;
}

function readMedicineForm() {
  const isEdit = Boolean(editingId);
  const name = $("medName").value.trim();
  const qty = Number($("medQty").value), units = Number($("doseAmount").value);
  const start = $("startDate").value, expiry = $("endDate").value;
  const times = [...new Set([...$("timeList").querySelectorAll("input")].map(i => i.value).filter(Boolean))].sort();
  if (!name) return { error: "Enter the medicine name." };
  if ($("medQty").value === "" || !Number.isInteger(qty) || qty < 0 || qty > 10000) return { error: "Enter the quantity as a whole number (0 to 10000)." };
  if (!Number.isInteger(units) || units < 1 || units > 100) return { error: "Units per dose must be a whole number from 1 to 100." };
  if (!isEdit && qty < units) return { error: "Starting quantity must cover at least one dose." };
  if (!isValidDay(start) || !isValidDay(expiry)) return { error: "Choose both the starting date and the expiry date." };
  if (expiry < start) return { error: "Expiry date cannot be before the starting date." };
  if (!isEdit && expiry < today()) return { error: "This medicine has already expired. Choose a future expiry date." };
  if (!times.length || !times.every(isValidTime)) return { error: "Add at least one valid reminder time." };
  return { name, qty, units, start, expiry, times, instructions: $("instructions").value, doctor: $("doctor").value.trim(), prescription: $("prescription").value.trim() };
}

async function saveMedicine(e) {
  e.preventDefault();
  const data = readMedicineForm();
  if (data.error) { setFormError("formError", data.error); return; }
  setFormError("formError", "");
  setBusy($("saveMedicine"), true, pendingFile ? "Saving photo…" : "Saving…");

  const existing = editingId ? state.medicines.find(x => x.id === editingId) : null;
  if (editingId && !existing) { $("medicineDialog").close(); showToast("This medicine was removed."); return; }
  const id = existing ? existing.id : newId();
  let prescriptionFile = existing?.prescriptionFile || null;
  const oldFileId = prescriptionFile?.id;
  try {
    if (pendingFile) prescriptionFile = await saveFile(`rx-${id}-${Date.now()}`, pendingFile);
    else if (removeExistingFile) prescriptionFile = null;
  } catch (error) {
    setBusy($("saveMedicine"), false);
    setFormError("formError", `The prescription file could not be saved: ${error.message || error}. Try a smaller file, or save without it.`);
    return;
  }

  const nowIso = new Date().toISOString();
  if (existing) {
    const timesChanged = existing.times.join() !== data.times.join();
    if (timesChanged) {
      for (const [key, rec] of Object.entries(state.snoozes || {})) {
        if (rec.medicineId === existing.id && !data.times.includes(rec.slot)) {
          clearSnoozeTimer(key);
          delete state.snoozes[key];
        }
      }
    }
    Object.assign(existing, {
      name: data.name, remaining: data.qty, unitsPerDose: data.units, start: data.start, expiry: data.expiry, times: data.times,
      instructions: data.instructions, doctor: data.doctor, prescription: data.prescription, prescriptionFile,
      ...(timesChanged ? { scheduleFrom: nowIso } : {})
    });
  } else {
    state.medicines.push({
      id, patientId: state.activePatientId, name: data.name, remaining: data.qty, initial: data.qty, unitsPerDose: data.units, start: data.start, expiry: data.expiry,
      times: data.times, instructions: data.instructions, doctor: data.doctor, prescription: data.prescription, prescriptionFile, createdAt: nowIso
    });
  }
  if (!saveState()) { setBusy($("saveMedicine"), false); return; }
  if (oldFileId && oldFileId !== prescriptionFile?.id) deleteFile(oldFileId);
  reconcileSnoozes();
  scheduleSnoozeTimers();
  $("medicineDialog").close(); render(); syncNativeReminders();
  showToast(existing ? `${data.name} updated.` : `${data.name} saved with ${plural(data.times.length, "daily reminder")}.`);
}

// ---- Refill dialog ------------------------------------------------------------------
function openRefill(id) {
  const m = state.medicines.find(x => x.id === id);
  if (!m) return;
  refillId = id;
  $("refillForm").reset(); setFormError("refillError", "");
  $("refillTitle").textContent = `Refill ${m.name}`;
  $("refillCurrent").textContent = `Currently ${m.remaining} unit(s) left. Expiry: ${prettyDay(m.expiry)}.`;
  $("refillExpiry").value = m.expiry; $("refillExpiry").min = today();
  showDialog($("refillDialog"));
}
function saveRefill(e) {
  e.preventDefault();
  const m = state.medicines.find(x => x.id === refillId);
  if (!m) { $("refillDialog").close(); return; }
  const qty = Number($("refillQty").value), expiry = $("refillExpiry").value;
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) return setFormError("refillError", "Enter how many units you are adding (1 to 10000).");
  if (expiry && !isValidDay(expiry)) return setFormError("refillError", "Choose a valid expiry date.");
  if (expiry && expiry < today()) return setFormError("refillError", "The new pack is already expired. Check the expiry date.");
  if (expiry && expiry < m.start) return setFormError("refillError", "Expiry date cannot be before the medicine's starting date.");
  m.remaining += qty;
  if (expiry) m.expiry = expiry;
  const at = new Date();
  state.history.push({ id: newId(), type: "refill", at: at.toISOString(), date: at.toLocaleString(), day: today(), patientId: m.patientId, medicineId: m.id, name: m.name, units: qty, remaining: m.remaining, source: "app" });
  if (!saveState()) return;
  $("refillDialog").close(); render(); syncNativeReminders();
  showToast(`${m.name} refilled: ${m.remaining} unit(s) now. Reminders are active.`);
}

// ---- Prescription viewer ----------------------------------------------------------
let viewerUrl = null;
async function viewPrescription(id) {
  const m = state.medicines.find(x => x.id === id);
  if (!m?.prescriptionFile) return;
  if (viewerUrl) { URL.revokeObjectURL(viewerUrl); viewerUrl = null; }
  $("fileTitle").textContent = `${m.name}: prescription`;
  $("fileBody").innerHTML = '<p class="muted">Loading…</p>';
  showDialog($("fileDialog"));
  try {
    const record = await getFile(m.prescriptionFile.id);
    if (!record?.blob) throw new Error("missing");
    viewerUrl = URL.createObjectURL(record.blob);
    const name = escapeHTML(record.name || m.prescriptionFile.name);
    if (record.type === "application/pdf") {
      $("fileBody").innerHTML = native()
        ? `<p class="file-line">${icon("file-text")}<span><strong>${name}</strong> is saved with this medicine.</span></p><p class="muted">PDF preview isn't available inside the app in this prototype. Tip: upload a photo of the prescription to view it here.</p>`
        : `<p class="file-line">${icon("file-text")}<strong>${name}</strong></p><a class="primary-btn link-as-btn" href="${viewerUrl}" target="_blank" rel="noopener" download="${name}">${icon("external-link")}Open PDF</a>`;
    } else {
      $("fileBody").innerHTML = `<img src="${viewerUrl}" alt="Prescription for ${escapeHTML(m.name)}" class="rx-image"><p class="muted">${name}</p>`;
    }
  } catch {
    $("fileBody").innerHTML = '<p class="form-error">This file could not be found on the device. Edit the medicine to upload it again.</p>';
  }
}

// ---- Profiles ------------------------------------------------------------------------
function showProfileForm(mode) {
  profileMode = mode;
  const editing = mode === "edit";
  $("dashboardView").classList.add("hidden"); $("loginView").classList.remove("hidden");
  $("loginEyebrow").textContent = mode === "first" ? "WELCOME TO MEDITRACK" : "PATIENT PROFILE";
  $("loginTitle").textContent = mode === "first" ? "Medicine care, made simple." : editing ? "Edit profile" : "Add a patient";
  $("loginSubmit").innerHTML = mode === "first" ? `Continue to MediTrack ${icon("arrow-right")}` : editing ? `${icon("check")}Save profile` : `${icon("user-plus")}Add patient`;
  $("cancelProfile").classList.toggle("hidden", mode === "first");
  $("removePatient").classList.toggle("hidden", !editing || state.patients.length < 2);
  $("restoreFromLogin").classList.toggle("hidden", mode !== "first");
  const p = editing ? activePatient() || {} : {};
  $("patientName").value = p.name || ""; $("patientAge").value = p.age || ""; $("patientPhone").value = p.phone || "";
  $("emergencyName").value = p.emergencyName || ""; $("emergencyPhone").value = p.emergencyPhone || "";
  window.scrollTo(0, 0);
}

function saveProfile(e) {
  e.preventDefault();
  const name = $("patientName").value.trim(), age = Number($("patientAge").value), phone = $("patientPhone").value.trim();
  if (!name) { showToast("Enter the patient's name."); return; }
  if (!Number.isInteger(age) || age < 1 || age > 120) { showToast("Enter an age between 1 and 120."); return; }
  const details = { name, age, phone, emergencyName: $("emergencyName").value.trim(), emergencyPhone: $("emergencyPhone").value.trim() };
  const editingPatient = profileMode === "edit" ? activePatient() : null;
  if (editingPatient) {
    Object.assign(editingPatient, details);
  } else {
    if (state.patients.some(x => x.name.toLowerCase() === name.toLowerCase()) && !confirm(`A patient named ${name} already exists. Add another one with the same name?`)) return;
    const patient = { id: `p-${newId()}`, createdAt: new Date().toISOString(), defaultSnoozeMinutes: DEFAULT_SNOOZE_MINUTES, ...details };
    state.patients.push(patient);
    state.activePatientId = patient.id;
  }
  if (!saveState()) return;
  const mode = profileMode;
  showDashboard();
  if (mode === "edit") showToast("Profile saved.");
  else if (mode === "add") showToast(`${name} added. Use the patient menu at the top to switch between patients.`);
}

async function removeActivePatient() {
  const p = activePatient();
  if (!p || state.patients.length < 2) return;
  if (!confirm(`Remove ${p.name}? Their medicines, history, prescription files and reminders will be deleted. This cannot be undone.`)) return;
  for (const m of state.medicines.filter(x => x.patientId === p.id)) if (m.prescriptionFile) deleteFile(m.prescriptionFile.id);
  for (const [key, rec] of Object.entries(state.snoozes || {})) {
    if (rec.patientId === p.id) {
      clearSnoozeTimer(key);
      delete state.snoozes[key];
    }
  }
  state.medicines = state.medicines.filter(m => m.patientId !== p.id);
  state.history = state.history.filter(h => h.patientId !== p.id);
  state.patients = state.patients.filter(x => x.id !== p.id);
  state.activePatientId = state.patients[0].id;
  saveState();
  showDashboard();
  showToast(`${p.name} removed.`);
}

async function resetAllData(skipConfirm = false) {
  if (!skipConfirm && !confirm("Delete ALL data on this device: every patient, medicine, history record, prescription and scheduled reminder? This cannot be undone.")) return;
  try { await native()?.sync([], []); } catch { /* ignore */ }
  await clearFiles();
  try { localStorage.removeItem(DB_KEY); localStorage.removeItem(SNOOZE_KEY); } catch { /* ignore */ }
  location.reload();
}

// ---- Appearance: theme and text size --------------------------------------------------
const darkQuery = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function resolvedTheme() {
  return state.settings.theme === "system" ? (darkQuery?.matches ? "dark" : "light") : state.settings.theme;
}
function applyAppearance() {
  const theme = resolvedTheme();
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  if (state.settings.textSize === "normal") root.removeAttribute("data-text");
  else root.setAttribute("data-text", state.settings.textSize);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#0e1614" : "#176b60");
  $("themeToggle").innerHTML = icon(theme === "dark" ? "sun" : "moon");
  $("themeToggle").setAttribute("aria-label", theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
}
function setSetting(key, value) {
  state.settings[key] = value;
  saveState();
  applyAppearance();
  renderSettings();
}
darkQuery?.addEventListener?.("change", () => { if (state.settings.theme === "system") applyAppearance(); });

// ---- Emergency & nearby help ------------------------------------------------------------
const mapsSearch = query => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
function callCaregiver() {
  const digits = caregiverDigits(activePatient()?.emergencyPhone);
  if (!digits) { showToast("Add a caregiver number in Edit profile first."); return; }
  openExternal(`tel:+${digits}`);
}

// ---- Ask AI (Gemini) -----------------------------------------------------------------------
function openAiDialog(name = "", autoAsk = false) {
  $("aiMedicine").value = name || $("infoMedicine").value.trim();
  $("aiQuestion").value = "";
  $("aiResult").innerHTML = "";
  $("aiResult").classList.add("hidden");
  setBusy($("aiAsk"), false);
  showDialog($("aiDialog"));
  if (autoAsk && $("aiMedicine").value.trim()) runAi();
  else setTimeout(() => $("aiMedicine").focus(), 60);
}
async function runAi(e) {
  e?.preventDefault();
  const medicine = $("aiMedicine").value.trim();
  const question = $("aiQuestion").value.trim();
  const box = $("aiResult");
  box.classList.remove("hidden");
  if (!medicine) { box.innerHTML = '<p class="form-error">Enter a medicine name first.</p>'; return; }
  aiController?.abort();
  const controller = new AbortController();
  aiController = controller;
  setBusy($("aiAsk"), true, "Asking…");
  box.innerHTML = `<div class="ai-loading"><span class="spinner big" aria-hidden="true"></span><span>Asking Gemini about <b>${escapeHTML(medicine)}</b>…</span></div>`;
  try {
    const { text, cached } = await askAI(medicine, question, { signal: controller.signal });
    if (controller !== aiController) return;
    box.innerHTML = `<p class="ai-question">${escapeHTML(question || `About ${medicine}`)}</p>${renderAnswer(text)}<p class="ai-disclaimer">AI-generated general information${cached ? " (saved answer)" : ""}. It is not medical advice: confirm with your doctor or pharmacist before changing anything.</p>`;
  } catch (error) {
    if (controller !== aiController || error.code === "cancelled") return;
    if (error.code === "not-configured") {
      box.innerHTML = '<p><strong>AI answers inside the app are not set up in this version.</strong></p><p class="muted">Tap <b>Open in Gemini</b>: your question is copied so you can paste it there.</p>';
      return;
    }
    box.innerHTML = `<p class="form-error">${escapeHTML(error.message || "The AI could not answer. Please try again.")}</p>`;
  } finally {
    if (controller === aiController) { aiController = null; setBusy($("aiAsk"), false); }
  }
}
async function openInGemini() {
  const medicine = $("aiMedicine").value.trim() || $("infoMedicine").value.trim();
  if (!medicine) { showToast("Enter a medicine name first."); return; }
  const prompt = `${buildPrompt(medicine, $("aiQuestion").value)}\nPlease do not recommend a personal dose, and remind me to confirm with a doctor or pharmacist.`;
  try { await navigator.clipboard.writeText(prompt); showToast("Question copied. Paste it into Gemini."); }
  catch { showToast("Gemini opened. Type your question there."); }
  openExternal("https://gemini.google.com/app");
}

// ---- Splash screen -----------------------------------------------------------------------
function hideSplash() {
  const splash = $("splash");
  if (!splash) return;
  const wait = Math.max(0, 700 - performance.now());
  setTimeout(() => { splash.classList.add("gone"); setTimeout(() => splash.remove(), 500); }, wait);
}

// ---- Backup & restore -----------------------------------------------------------------
async function createBackup() {
  setBusy($("createBackup"), true, "Preparing…");
  try {
    const exportedAt = new Date().toISOString();
    const data = { ...state, settings: { ...state.settings, lastBackupAt: exportedAt } };
    const backup = await buildBackup(data);
    if (await exportBackup(backup)) {
      state.settings.lastBackupAt = backup.exportedAt;
      saveState(); renderSettings();
      showToast("Backup created. Keep the file somewhere safe, like Google Drive.");
    }
  } catch (error) {
    showToast(`Backup failed: ${error.message || error}`);
  } finally {
    setBusy($("createBackup"), false);
  }
}
function chooseBackupFile() {
  $("restoreFile").value = "";
  $("restoreFile").click();
}
async function restoreFromFile(file) {
  if (!file) return;
  if (file.size > MAX_BACKUP_BYTES) { showToast("This file is too large to be a MediTrack backup."); return; }
  let backup;
  try { backup = parseBackup(await file.text()); }
  catch (error) { showToast(error.message || "This is not a MediTrack backup file."); return; }
  const when = new Date(backup.exportedAt).toLocaleString();
  const counts = `${plural(backup.data.patients.length, "patient")}, ${plural(backup.data.medicines.length, "medicine")}`;
  if (!confirm(`Restore the backup from ${when} (${counts})? Everything currently on this phone will be replaced.`)) return;
  setBusy($("restoreBackup"), true, "Restoring…");
  try {
    // Keep this phone's appearance and sound choices.
    const keep = { theme: state.settings.theme, textSize: state.settings.textSize, sound: state.settings.sound };
    await restoreFiles(backup.files);
    state = normalizeData(backup.data);
    Object.assign(state.settings, keep, { lastBackupAt: backup.exportedAt });
    try { localStorage.removeItem(SNOOZE_KEY); } catch { /* ignore */ }
    reconcileSnoozes();
    if (!saveState()) return;
    if (state.patients.length) showDashboard(); else showProfileForm("first");
    showToast(`Backup restored: ${counts}. Reminders have been rescheduled.`);
  } catch (error) {
    showToast(`Restore failed: ${error.message || error}`);
  } finally {
    setBusy($("restoreBackup"), false);
  }
}

// ---- Events -------------------------------------------------------------------------
$("loginForm").addEventListener("submit", saveProfile);
$("cancelProfile").addEventListener("click", () => { if (activePatient()) showDashboard(); });
$("removePatient").addEventListener("click", removeActivePatient);
$("restoreFromLogin").addEventListener("click", chooseBackupFile);
$("switchPatient").addEventListener("click", () => showProfileForm("edit"));
$("addPatient").addEventListener("click", () => showProfileForm("add"));
$("patientSelect").addEventListener("change", e => setActivePatient(e.target.value));
$("enableNotifications").addEventListener("click", enableNotifications);
$("exactAlarmBtn").addEventListener("click", async () => { await native()?.openExactAlarmSettings(); });
$("testNotification").addEventListener("click", async () => {
  if (native()) {
    try { await native().test(); showToast("Test notification in 10 seconds. You can close or lock the app to check."); }
    catch { showToast("Could not schedule a test notification."); }
    return;
  }
  const activeMed = myMedicines().find(m => canTakeToday(m) && suggestedSlot(m));
  if (activeMed) {
    const slot = suggestedSlot(activeMed);
    deliverDoseNotification(activeMed, today(), slot, "dose");
    showToast(`Test reminder sent for ${activeMed.name} (${time12(slot)}).`);
  } else {
    const ok = await showWebDoseNotification({
      title: "MediTrack test reminder",
      body: "Add a medicine to test Taken, Snooze, and Skip on a scheduled dose.",
      tag: `test-${Date.now()}`,
      data: { kind: "test" },
      includeActions: true
    });
    showToast(ok ? "Test notification sent." : "Could not display a browser notification.");
  }
});
$("sendUpdate").addEventListener("click", () => { const p = activePatient(); if (p) openCaregiverDialog(summaryMessage(p)); });
$("sendWhatsApp").addEventListener("click", () => sendCaregiverMessage("whatsapp"));
$("sendSms").addEventListener("click", () => sendCaregiverMessage("sms"));
$("caregiverForm").addEventListener("submit", e => e.preventDefault());
$("openAdd").addEventListener("click", () => openDialog()); $("emptyAdd").addEventListener("click", () => openDialog());
$("addTime").addEventListener("click", () => addTimeRow(""));
$("closeDialog").addEventListener("click", () => $("medicineDialog").close()); $("cancelDialog").addEventListener("click", () => $("medicineDialog").close());
$("medicineForm").addEventListener("submit", saveMedicine);
$("prescriptionFile").addEventListener("change", e => {
  const file = e.target.files?.[0] || null;
  const error = validateFile(file);
  if (error) { e.target.value = ""; pendingFile = null; setFormError("formError", error); return; }
  setFormError("formError", "");
  pendingFile = file;
  updateFileCurrent(state.medicines.find(x => x.id === editingId));
});
$("fileRemove").addEventListener("click", () => { removeExistingFile = true; updateFileCurrent(state.medicines.find(x => x.id === editingId)); });
$("refillForm").addEventListener("submit", saveRefill);
document.querySelectorAll("[data-close]").forEach(btn => btn.addEventListener("click", () => $(btn.dataset.close).close()));
$("fileDialog").addEventListener("close", () => { if (viewerUrl) { URL.revokeObjectURL(viewerUrl); viewerUrl = null; } $("fileBody").innerHTML = ""; });
$("medicineDialog").addEventListener("close", () => { $("prescriptionFile").value = ""; pendingFile = null; });
$("snoozeDialog").addEventListener("close", () => { activeSnoozeTarget = null; });
$("doseActionDialog").addEventListener("close", () => { activeDoseDialogTarget = null; });
$("doseActionTaken").addEventListener("click", () => {
  if (!activeDoseDialogTarget) return;
  const { medicineId, day, slot } = activeDoseDialogTarget;
  if (recordDose(medicineId, day, slot, "notification")) $("doseActionDialog").close();
});
$("doseActionSkip").addEventListener("click", () => {
  if (!activeDoseDialogTarget) return;
  const { medicineId, day, slot } = activeDoseDialogTarget;
  if (skipDose(medicineId, day, slot, "notification")) $("doseActionDialog").close();
});
$("themeToggle").addEventListener("click", () => setSetting("theme", resolvedTheme() === "dark" ? "light" : "dark"));
document.querySelectorAll("[data-theme-choice]").forEach(b => b.addEventListener("click", () => setSetting("theme", b.dataset.themeChoice)));
document.querySelectorAll("[data-text-choice]").forEach(b => b.addEventListener("click", () => setSetting("textSize", b.dataset.textChoice)));
document.querySelectorAll("[data-snooze-default]").forEach(b => b.addEventListener("click", () => {
  const mins = validSnoozeMinutes(Number(b.dataset.snoozeDefault));
  setPatientDefaultSnooze(mins);
  showToast(`Default snooze time set to ${mins} minutes.`);
}));
$("soundSelect").addEventListener("change", e => {
  const style = SOUND_STYLES.includes(e.target.value) ? e.target.value : "voice";
  state.settings.sound = style;
  saveState();
  syncNativeReminders();
  playReminderSound(style);
  showToast({ voice: "Reminders will say: \"Medicine time. Please take your medicine.\"", chime: "Reminder sound: Gentle chime.", alert: "Reminder sound: Loud alert.", default: "Reminders will use your phone's notification sound." }[style]);
});
$("playSound").addEventListener("click", () => {
  if (!playReminderSound(state.settings.sound)) showToast("Sound preview isn't available here.");
  else if (state.settings.sound === "default") showToast("Preview only: reminders will use your phone's own notification sound.");
});
$("callAmbulance").addEventListener("click", () => openExternal("tel:108"));
$("nearestHospital").addEventListener("click", () => openExternal(mapsSearch("hospital near me")));
$("nearestPharmacy").addEventListener("click", () => openExternal(mapsSearch("pharmacy near me")));
$("callCaregiver").addEventListener("click", callCaregiver);
$("aiForm").addEventListener("submit", runAi);
$("aiOpenGemini").addEventListener("click", openInGemini);
document.querySelectorAll("#aiDialog .chip").forEach(chip => chip.addEventListener("click", () => { $("aiQuestion").value = chip.dataset.q; runAi(); }));
$("aiDialog").addEventListener("close", () => { aiController?.abort(); aiController = null; setBusy($("aiAsk"), false); });
$("createBackup").addEventListener("click", createBackup);
$("restoreBackup").addEventListener("click", chooseBackupFile);
$("restoreFile").addEventListener("change", e => restoreFromFile(e.target.files?.[0]));
$("resetData").addEventListener("click", () => resetAllData());

document.addEventListener("click", e => {
  const btn = e.target.closest("button"); if (!btn || btn.disabled) return;
  const d = btn.dataset;
  if (d.take) recordDose(d.take, today(), d.slot);
  else if (d.snooze) openSnoozePicker(d.snooze, today(), d.slot);
  else if (d.skip) skipDose(d.skip, today(), d.slot);
  else if (d.edit) openDialog(d.edit);
  else if (d.refill) openRefill(d.refill);
  else if (d.delete) removeMedicine(d.delete);
  else if (d.undo) undoDose(d.undo);
  else if (d.viewFile) viewPrescription(d.viewFile);
  else if (d.ai) { const m = state.medicines.find(x => x.id === d.ai); if (m) openAiDialog(m.name, true); }
  else if (d.tell) { const m = state.medicines.find(x => x.id === d.tell); if (m) openCaregiverDialog(missedMessage(m, today(), d.slot), "Tell caregiver about a missed dose"); }
});
["filterMedicine", "filterStatus", "filterPeriod"].forEach(id => $(id).addEventListener("change", renderHistory));

$("askAiBtn").addEventListener("click", () => {
  const name = $("infoMedicine").value.trim();
  if (!name) { showToast("Enter a medicine name first."); $("infoMedicine").focus(); return; }
  openAiDialog(name, true);
});
$("infoMedicine").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); $("askAiBtn").click(); } });
$("googleBtn").addEventListener("click", () => { const name = $("infoMedicine").value.trim(); if (!name) return showToast("Enter a medicine name first."); openExternal("https://www.google.com/search?q=" + encodeURIComponent(name + " medicine uses side effects warnings official")); });

// Replay notification actions queued by the Service Worker while the app was closed.
async function replayPendingSwActions() {
  const pending = await consumePendingSwActions();
  if (!pending.length) return false;
  let applied = 0;
  for (const item of pending) {
    if (!item?.medicineId || !item?.day || !item?.time) continue;
    if (item.action === "taken") {
      if (recordDose(item.medicineId, item.day, item.time, "sw-replay", item.at)) applied++;
    } else if (item.action === "skip") {
      if (skipDose(item.medicineId, item.day, item.time, "sw-replay", item.at)) applied++;
    } else if (item.action === "snooze") {
      if (snoozeDose(item.medicineId, item.day, item.time, item.minutes, "sw-replay", item.snoozedUntil, item.at)) applied++;
    }
  }
  return applied > 0;
}

function handleSwMessage(msg) {
  if (!msg || !state.patients.length) return;
  if (msg.type === "meditrack-sw-action") {
    const { action, data } = msg;
    if (!data?.medicineId || !data?.day || !data?.time) return;
    const m = state.medicines.find(x => x.id === data.medicineId);
    if (!m) { showToast("That medicine is no longer in the list."); return; }
    if (m.patientId !== state.activePatientId) setActivePatient(m.patientId);
    if (action === "taken") recordDose(m.id, data.day, data.time, "notification");
    else if (action === "skip") skipDose(m.id, data.day, data.time, "notification");
    else if (action === "snooze") snoozeDose(m.id, data.day, data.time, patientDefaultSnooze(patientOf(m)), "notification");
  } else if (msg.type === "meditrack-sw-open-dose") {
    const d = msg.data;
    if (d?.medicineId && d?.day && d?.time) openDoseActionDialog(d.medicineId, d.day, d.time);
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("message", event => handleSwMessage(event.data));
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && activePatient()) {
    (async () => {
      await replayPendingSwActions();
      reconcileSnoozes();
      scheduleSnoozeTimers();
      if (!document.querySelector("dialog[open]")) render();
    })();
  }
});

// Notification buttons (Taken / Snooze / Skip / Tell caregiver) or a tap on the notification itself.
window.addEventListener("meditrack-notification-action", async e => {
  const { actionId, extra } = e.detail || {};
  if (!state.patients.length || !extra?.medicineId) return;
  const m = state.medicines.find(x => x.id === extra.medicineId);
  if (!m) { showToast("That medicine is no longer in the list."); return; }
  if (m.patientId !== state.activePatientId) setActivePatient(m.patientId);
  if (actionId === "taken" && extra.day && extra.time) {
    recordDose(m.id, extra.day, extra.time, "notification");
  } else if (actionId === "snooze" && extra.day && extra.time) {
    snoozeDose(m.id, extra.day, extra.time, patientDefaultSnooze(patientOf(m)), "notification");
  } else if (actionId === "skip" && extra.day && extra.time) {
    skipDose(m.id, extra.day, extra.time, "notification");
  } else if (actionId === "tell" && extra.day && extra.time) {
    openCaregiverDialog(missedMessage(m, extra.day, extra.time), "Tell caregiver about a missed dose");
  } else if (extra.day && extra.time) {
    openDoseActionDialog(m.id, extra.day, extra.time);
  } else {
    document.querySelector(".today-list")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }
});
window.addEventListener("meditrack-notification-received", e => { render(); if (e.detail?.title) showToast(e.detail.title); });
window.addEventListener("meditrack-native-ready", () => { if (state.patients.length) { updateNotificationStatus(); reconcileSnoozes(); scheduleSnoozeTimers(); syncNativeReminders(); } });
window.addEventListener("meditrack-refresh-native-reminders", () => { if (state.patients.length) { updateNotificationStatus(); reconcileSnoozes(); scheduleSnoozeTimers(); render(); syncNativeReminders(); } });

// Android back button support (see native-shell.js).
window.MediTrackShell = {
  handleBack() {
    if (activePatient() && !$("loginView").classList.contains("hidden")) { showDashboard(); return true; }
    return false;
  }
};

async function boot() {
  enhanceSelects();
  applyAppearance();
  if (!native()) registerReminderServiceWorker().catch(() => {});
  await replayPendingSwActions();
  reconcileSnoozes();
  if (activePatient()) {
    showDashboard();
    const params = new URLSearchParams(window.location.search);
    if (params.get("doseAction") === "1") {
      const med = params.get("med"), day = params.get("day") || today(), slot = params.get("slot");
      if (med && slot) openDoseActionDialog(med, day, slot);
      try { window.history.replaceState({}, "", window.location.pathname + window.location.hash); } catch { /* ignore */ }
    }
  } else {
    showProfileForm("first");
  }
  hideSplash();
}

boot();

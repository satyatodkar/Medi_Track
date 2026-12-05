# MediTrack Phase 0 Audit & Google Cloud Backend Plan

> **Audit baseline:** Audited against MediTrack commit `e65d412` prior to Phase 1 backend implementation.

---

## 1. Repository Inventory & Current Architecture

### File Inventory
| Path | Purpose | Lines |
| :--- | :--- | ---: |
| `index.html` | Single-page shell, SVG icon sprite, views, and modal `<dialog>`s | 360 |
| `app.js` | App state, scheduling/missed logic, DOM rendering, event handlers | 1056 |
| `style.css` | Design tokens, light/dark themes, text-size scaling, responsive sheets | 523 |
| `ai.js` | Direct client-side Gemini API client, 7-day `localStorage` cache, Markdown->HTML | 133 |
| `files.js` | IndexedDB wrapper (`meditrack-files`) and client-side image downscaling | 106 |
| `backup.js` | JSON + base64 backup export/import (`@capacitor/share` or browser download) | 87 |
| `select.js` | Custom WAI-ARIA combobox replacement for `<select>` elements | 232 |
| `sounds.js` | Web Audio synthesized chime/alert tones + WAV voice playback | 76 |
| `native-notifications.js` | Capacitor Android local notification scheduler (400-alarm budget) | 412 |
| `native-shell.js` | Capacitor Android hardware back-button handler | 18 |
| `analytics.js` | Optional Firebase Analytics loaded dynamically from `gstatic.com` | 30 |
| `package.json` | Vite `^6.3.5`, Capacitor `^7.4.3`, `@fontsource-variable/inter` | 24 |
| `capacitor.config.json` | Capacitor config (`com.meditrack.app`, `webDir: "dist"`) | 17 |
| `public/manifest.webmanifest` | Web App Manifest (`start_url: "./index.html"`, `display: "standalone"`) | 16 |
| `public/logo.svg` | App icon SVG | 8 |
| `public/sounds/meditrack_voice.wav` | Spoken reminder recording | — |
| `scripts/patch-android.mjs` | Post-`cap add android` manifest permissions, icons, splash, WAV generation | 197 |
| `scripts/android-res/drawable/ic_stat_meditrack.xml` | Android status-bar notification icon | — |
| `.github/workflows/build-android.yml` | CI workflow building the Capacitor Android debug APK | 65 |
| `.github/workflows/deploy-pages.yml` | CI workflow building with Vite (`--base=./`) and deploying to GitHub Pages | 54 |
| `README.md` | App documentation & planned requirements | 411 |

### Stack & Runtime Mechanics
- **Frontend:** Vanilla ES modules (`"type": "module"` in `package.json`), no UI framework. Bundled with **Vite `^6.3.5`**.
- **Service Worker:** **None.** There is a web manifest (`public/manifest.webmanifest`), but no service worker file or registration—meaning no offline cache on the web and no background Web Push / FCM receiver yet.
- **Native Wrapper:** **Capacitor 7** (`android/` is generated in CI via `npx cap add android` and patched by `scripts/patch-android.mjs`). No TWA.
- **Client Data Storage:**
  - `localStorage` (`meditrack_demo_v2` at `app.js:9`): stores `{ schema: 3, patients, activePatientId, medicines, history, settings }`.
  - `localStorage` (`meditrack_snoozes_v1` at `app.js:10`, `native-notifications.js:32`): active snoozed native alarm IDs and timestamps.
  - `localStorage` (`meditrack_ai_cache_v1` at `ai.js:8`): up to 40 cached Gemini responses for 7 days.
  - `IndexedDB` (`meditrack-files` -> `files` store at `files.js:3-4`): stores prescription photo/PDF `Blob`s keyed by `rx-<medId>-<timestamp>`. Metadata (`{ id, name, type, size }`) is stored on `medicine.prescriptionFile` in `localStorage`.
- **Ask AI (`ai.js` + `app.js:832-876`):** Reads `VITE_GEMINI_API_KEY` baked at build time (`ai.js:4`) and calls `generativelanguage.googleapis.com/v1beta/models/*:generateContent` directly from the client (`ai.js:75-77`). If unconfigured, offers "Open in Gemini" via clipboard + external link (`app.js:869-876`).
- **Reminders:**
  - *Web (`app.js:553-582`):* `setInterval(..., 15000)` fires `new Notification()` only while the page is open and `late === 0` or `late === 30` minutes. Missed status in the UI is computed dynamically from timestamps (`slotStatus` at `app.js:177-185`).
  - *Android (`native-notifications.js:233-317`):* Schedules up to 400 `LocalNotifications` alarms (dose + 30-min missed follow-up + 3 expiry warnings per medicine).
- **Caregiver Updates (`app.js:287-336`):** Formats text summaries and opens `https://wa.me/{digits}?text=...` or `sms:+{digits}?body=...` via `openExternal()`.
- **Backup & Restore (`backup.js`, `app.js:887-933`):** Exports state + base64-encoded IndexedDB blobs to a single JSON file (`MediTrack-backup-*.json`). Restore replaces IndexedDB files and `localStorage` state.

---

## 2. Audit Findings (by Severity)

### Critical

1. **Client-Side Gemini API Key Exposure Pattern**
   - **Location:** `ai.js:4, 77`; `.github/workflows/build-android.yml:39`; `.github/workflows/deploy-pages.yml:34`
   - **Issue:** `VITE_GEMINI_API_KEY` is embedded into the public Vite client bundle (`dist/assets/index-*.js`) and sent directly from the browser (`'x-goog-api-key': API_KEY`). Once populated, anyone can extract the key from GitHub Pages JS or the APK and abuse quota/billing. *(Note: `GEMINI_API_KEY` is currently unset in the repo, so `aiAvailable()` is `false` today; no Gemini key or service-account secret was found in git history.)*

2. **Shared-Origin Health Data Exposure on `satyatodkar.github.io`**
   - **Location:** `app.js:9-10, 74, 84`; `ai.js:8`; `files.js:3`; deployment URL `https://satyatodkar.github.io/MediTrack/`
   - **Issue:** All GitHub Pages sites under `satyatodkar.github.io/*` share the same browser origin. Any other project hosted under `satyatodkar.github.io` can read, overwrite, or exfiltrate `localStorage` (`meditrack_demo_v2`, `meditrack_ai_cache_v1`) and `IndexedDB` (`meditrack-files`).

### High

3. **Stored XSS via Unescaped Backup-Controlled Fields in `innerHTML`**
   - **Location:** `app.js:395-397, 410, 414, 423, 432-435` (`m.id` unescaped in attributes); `app.js:484` (`r.units` unescaped in `Refilled +${r.units}`); `app.js:488` (`r.remaining` unescaped in `<td>`)
   - **Issue:** `normalizeData()` (`app.js:36-71`) does not validate `m.id` format, `h.units` type, or `h.remaining` type. Importing a crafted backup JSON with HTML/attribute payloads in `m.id`, `h.units` (on a `refill` entry), or `h.remaining` executes arbitrary JavaScript in the user's session when `render()` or `renderHistory()` assigns `innerHTML`.
   - **Also note (`ai.js:115-133`, `app.js:861`):** `renderAnswer()` escapes `&<>"'` first before building HTML and writing `box.innerHTML`, which blocks tags, but Phase 2 should switch to plain text + `textContent`.

4. **Weak Backup Restore Schema Validation & Destructive Mid-Restore Wipe**
   - **Location:** `backup.js:65-87`; `app.js:908-933`
   - **Issue:**
     - `parseBackup()` (`backup.js:65-76`) only checks top-level `app`, `type`, `version <= 1`, and array types for `patients`/`medicines`/`history`. It does not validate item fields (`id`, `start`/`expiry` dates, `times`, numeric ranges, `settings`, `exportedAt`) or negative/NaN `version`.
     - `restoreFiles()` (`backup.js:78-87`) calls `await clearFiles()` **before** validating `files` entries, MIME types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), sizes, or base64 validity (`atob` in `base64ToBlob` at `backup.js:19`). A malformed file throws mid-loop after existing prescription files were already wiped.
     - Additionally, `backup.js:83` allows arbitrary `file.type` (e.g., `text/html`, `image/svg+xml`) from backup JSON into IndexedDB.

5. **Missing Content Security Policy (CSP) & Missing SRI on Runtime CDN Imports**
   - **Location:** `index.html:1-25, 13-24, 354`; `analytics.js:13-22`
   - **Issue:**
     - `index.html` defines no CSP (`Content-Security-Policy`) and relies on two inline `<script>` blocks (`index.html:13-24, 354`).
     - `analytics.js:13-22` dynamically `import()`s `firebase-app.js` and `firebase-analytics.js` from `https://www.gstatic.com/firebasejs/13.4.0/...` without Subresource Integrity (`integrity`) and points to hardcoded project `meditrack-18d89` (`analytics.js:3-11`).

6. **In-Memory State Mutation Before `saveState()` Persistence Check (`QuotaExceededError`)**
   - **Location:** `app.js:83-86, 242-248, 270-272, 673-678, 704-708, 768-771, 783-787`
   - **Issue:**
     - `saveMedicine()` (`app.js:673-678`), `saveRefill()` (`app.js:704-708`), `recordDose()` (`app.js:242-248`), and `undoDose()` (`app.js:270-272`) mutate `state` in memory **before** calling `saveState()`. If `localStorage.setItem` throws `QuotaExceededError`, `saveState()` returns `false`, yet `recordDose()` and `undoDose()` ignore the return value and `saveMedicine()`/`saveRefill()` leave dirty state in memory.
     - PDFs up to 10 MB are stored uncompressed in IndexedDB (`files.js:68-71`) and base64-expanded (~33%) in `buildBackup()` (`backup.js:25-32`). Exporting >~58 MB of attachments creates a backup exceeding `MAX_BACKUP_BYTES` (80 MB at `app.js:19, 910`), producing backups the app itself refuses to restore.

### Medium

7. **Editing Medicine Times Advances `scheduleFrom`, Retroactively Hiding Earlier Missed Doses**
   - **Location:** `app.js:179-180, 454, 670`
   - **Issue:** Editing a medicine's reminder times sets `scheduleFrom: nowIso` (`app.js:670`). Because `slotStatus()` (`app.js:180`) marks any slot `< scheduleFrom(m)` as `"before"`, and `historyRows()` (`app.js:454`) starts from `Math.max(fromDay, m.start, dateKey(scheduleFrom(m)))`, changing a future time erases earlier missed doses and alters historical adherence percentages.

8. **Date Parsing & Loop Bounds on Restored Data (`YYYY-MM-DD`)**
   - **Location:** `app.js:106-108, 122, 420, 454-455`; `backup.js:36`
   - **Issue:** Client helpers avoid UTC `new Date("YYYY-MM-DD")` bugs by manually splitting strings (`app.js:106-108`), which is good. However, `normalizeData()` (`app.js:43-50`) does not validate `m.start` or `m.expiry` with `isValidDay()` or check `m.expiry >= m.start`. Malformed dates from a backup cause `prettyDay()` (`app.js:122`) to render `"Invalid Date"` or throw if `start`/`expiry` is non-string. (Also `backup.js:36` uses UTC `exportedAt.slice(0, 16)` in the backup filename.)

9. **No Support for Fractional Doses (e.g., `0.5` Tablet)**
   - **Location:** `index.html:268-269, 304`; `app.js:633-634, 700`
   - **Issue:** Inputs use `step="1"` and JS enforces `Number.isInteger(...)` on quantity and `unitsPerDose`. Half-tablet (`0.5`) and liquid (`2.5`) regimens common in India cannot be entered.

10. **Silent Deduplication of Duplicate Reminder Times**
    - **Location:** `app.js:631`
    - **Issue:** `readMedicineForm()` silently collapses duplicate `<input type="time">` values via `Set` instead of showing a validation error, which can surprise users expecting two rows they entered.

11. **Dose Undo UX & Validation Gaps; Multi-Device Idempotency**
    - **Location:** `app.js:233-274, 487`
    - **Issue:**
      - `recordDose()` (`app.js:237`) prevents double-taps locally via `isTaken(m, day, slot)`, and `m.remaining` cannot drop below 0 while `isOutOfStock` guards it (`app.js:239`). However, there is no server-side atomic idempotency key for multi-device/notification races once synced to a backend.
      - `undoDose()` (`app.js:270`) uses `Number(entry.units) || m.unitsPerDose` without clamping, and `canUndo` (`app.js:487`) checks `entry.day === day` (logged day) instead of `scheduledDay`, and is only available in the bottom History table rather than Today's schedule.

12. **Phone Normalization Edge Cases & Missing JS Validation on Profile Save**
    - **Location:** `index.html:114, 118`; `app.js:287-292, 333, 756-761`
    - **Issue:**
      - `saveProfile()` (`app.js:756-761`) validates `name` and `age` in JS, but never validates `phone` or `emergencyPhone` formats.
      - `caregiverDigits()` (`app.js:287-292`) fails on international `0091...` prefixes (14 digits -> `+0091...`) and `+91 098...` (`910...` -> 13 digits, invalid).
      - `openExternal()` (`app.js:158-160`) sets `target="_blank"` even for `tel:` and `sms:` links, which can flash blank tabs in some browsers.

13. **Web Reminders Only Fire When Tab Is Open at Exact Minute `0` or `30`**
    - **Location:** `app.js:553-582`
    - **Issue:** `checkReminders()` only fires notifications when `late === 0` or `late === 30` (`app.js:571`) while the browser tab is open. If the tab is closed or the device sleeps across that 60-second window, web reminders and missed alerts never fire.

### Low / Accessibility

14. **Focus Management & Native `confirm()` Reliability**
    - **Location:** `app.js:134-136, 269, 278, 339-342, 740-753, 781, 793, 916, 965`
    - **Issue:**
      - Switching between `#loginView` and `#dashboardView` (`app.js:339, 740`) does not move focus to the new view heading/input.
      - Closing `#medicineDialog` after `render()` replaces the DOM element that opened it, dropping focus to `<body>`.
      - Destructive actions rely on `window.confirm()`, which browsers/WebViews can suppress. `#fileRemove` (`app.js:965`) has no confirmation (though it only commits on form submit).

15. **Touch Target Sizes & `prefers-reduced-motion` Side Effects**
    - **Location:** `style.css:154, 159, 272, 301, 349, 521-523`; `app.js:125, 1038`; `index.html:352`
    - **Issue:**
      - `.small-btn` and `.close-btn` (`style.css:154, 349`) are `2.6rem` (~41.6 px), and `.slot`, `.chip`, and `.link-btn` (`style.css:159, 272, 301`) have heights below 44 px.
      - `#toast` (`index.html:352`, `app.js:125`) has `aria-live="polite"`, which is good, though repeating the identical toast text without clearing first may not re-announce in some screen readers.
      - `style.css:521-523` reduces `.spinner` animation to `0.01ms`, making loading indicators appear frozen, and `app.js:1038` calls `scrollIntoView({ behavior: "smooth" })` without checking reduced-motion preference.

16. **Custom `select.js` Unescaped Icon Name Interpolation**
    - **Location:** `select.js:10, 43, 82, 93`
    - **Issue:** `svg(icon, ...)` interpolates `data-icon` into `innerHTML` without escaping (low risk because values come from static HTML today).

---

## 3. Proposed Google Cloud Backend Design

### Architecture Overview
```
Web / Capacitor App (Firebase Hosting dedicated origin, e.g. meditrack-*.web.app)
  │  Firebase Auth ID Token (Authorization: Bearer <token>)
  ▼
Cloud Run (`backend/`, Node.js 22 + TypeScript + Fastify + Zod)
  ├──► Firebase Admin SDK ──► Verify ID tokens & send FCM push messages
  ├──► Firestore (Native) ──► Users, Patients, Medicines, Doses, Reminders, Rx metadata
  ├──► Cloud Storage (GCS)──► Prescription PDFs/images (private bucket, proxied/signed access)
  ├──► Vertex AI (Gemini) ──► POST /ai/medicine-info (server-side service account, no client key)
  └──► Cloud Tasks        ──► Idempotent scheduled dose & +30m missed-dose triggers + DLQ
```

### Database Choice: **Firestore (Native Mode)**
- **Justification:** MediTrack's data model is strictly hierarchical per user (`users → patients → medicines → doses/prescriptions`), queries are single-patient scoped (`today`, `last 90 days`, `by medicine`), and document counts per patient are small. Firestore provides:
  - Deterministic document IDs (`${medicineId}_${scheduledDay}_${slot}`) for atomic, idempotent dose logging via Firestore transactions (`remaining` decrement + dose lock in one transaction).
  - Serverless scale-to-zero pricing (generous daily free tier vs. ~$10–$50+/month idle cost for Cloud SQL Postgres).

### Firestore Data Model
- `users/{uid}` — `{ timezone: "Asia/Kolkata", settings: { theme, textSize, sound }, createdAt, updatedAt }`
- `users/{uid}/patients/{patientId}` — `{ name, age, phone, emergencyName, emergencyPhone, createdAt, updatedAt }`
- `users/{uid}/patients/{patientId}/medicines/{medicineId}` — `{ name, remaining, initial, unitsPerDose, start, expiry, times, scheduleFrom, instructions, doctor, prescription, prescriptionFileId, createdAt, updatedAt }`
- `users/{uid}/patients/{patientId}/doses/{doseId}` —
  - Taken dose doc ID: `taken_${medicineId}_${scheduledDay}_${slot}` (enforces 1 taken record per slot atomically).
  - Refill doc ID: auto-generated `refill_${uuid}`.
  - Fields: `{ type: "taken" | "refill", medicineId, medicineName, scheduledDay, slot, units, remainingAfter, source, at, undoneAt? }`.
- `users/{uid}/patients/{patientId}/prescriptions/{fileId}` — `{ medicineId, name, contentType, sizeBytes, storagePath, createdAt }` (binary stored in private GCS bucket `users/{uid}/patients/{patientId}/{fileId}`).
- `users/{uid}/devices/{deviceId}` — `{ fcmToken, platform, updatedAt }`
- `users/{uid}/reminders/{reminderKey}` — deterministic ID `${kind}_${medicineId}_${day}_${slot}` (`dose` | `missed`) storing `{ taskName, scheduledAt, status, attempts }` for idempotent Cloud Tasks creation and cancellation when a dose is marked taken.

### Dedicated Origin Recommendation
Hosting the web app on **Firebase Hosting** (or serving static assets from a dedicated domain instead of `satyatodkar.github.io/MediTrack/`) eliminates the shared-origin `localStorage`/`IndexedDB` exposure across other `satyatodkar.github.io` projects and enables clean `Content-Security-Policy` headers via `firebase.json`.

---

## 4. Phased Task List, Risks & Effort Estimates

### Phase 1: Backend Foundation & Auth/IDOR Protection
| # | Task | Est. Effort |
| :- | :--- | :--- |
| 1.1 | Scaffold `backend/` (Node 22, TypeScript, Fastify, Pino structured JSON logger with PII redaction, `/healthz`, `/readyz`, graceful SIGTERM/SIGINT shutdown) | 2–3 hrs |
| 1.2 | Config validation (env schema with Zod) & `.env.example`; strict CORS origin allowlist; JSON body size limits | 1 hr |
| 1.3 | Firebase Admin Auth middleware verifying `Authorization: Bearer <ID token>` on all protected routes | 1.5 hrs |
| 1.4 | Firestore repositories + Zod schemas for `users`, `patients`, `medicines`, `doses` (atomic transaction for dose logging/clamping/undo) | 4–5 hrs |
| 1.5 | Authorization & IDOR integration test suite (Firestore Emulator + Vitest/Supertest proving User A cannot read/update/delete User B's patients, medicines, doses, or files) | 2–3 hrs |

### Phase 2: Feature Endpoints & Frontend Integration
| # | Task | Est. Effort |
| :- | :--- | :--- |
| 2.1 | **`POST /ai/medicine-info`** using Vertex AI (`@google-cloud/vertexai` / GenAI SDK) with service account, per-user rate limiting, input cap, fixed safety system prompt, plain-text response, and frontend `textContent` rendering | 2–3 hrs |
| 2.2 | **Reminders (`Cloud Tasks` + `FCM`)**: user `timezone` storage, idempotent task creation (`dose` + `+30m` `missed`), task cancellation on `taken`/edit/delete, retry + dead-letter queue/path, client timestamp missed recomputation | 5–6 hrs |
| 2.3 | **Prescription files (GCS)**: server-side MIME/magic-byte & size validation, private GCS upload/download endpoints (or short-lived V4 signed URLs), safe `Content-Disposition` | 3–4 hrs |
| 2.4 | **Frontend Auth, Sync & Migration**: Firebase Auth UI (Email/Google), API client, one-time local-to-cloud migration helper, hardened backup restore validation, fixing XSS/date/phone/fractional-dose/a11y/CSP issues | 5–6 hrs |

### Phase 3: Deployment & Hardening
| # | Task | Est. Effort |
| :- | :--- | :--- |
| 3.1 | `Dockerfile` + Cloud Run service deployment config (`terraform/` or `gcloud` dry-run/plan) + least-privilege IAM service accounts | 2–3 hrs |
| 3.2 | Dedicated Firebase Hosting setup with strict `Content-Security-Policy` headers (and bundling `firebase` SDK instead of CDN `import()`) | 1.5 hrs |

### Risk Register
| Risk | Impact | Mitigation |
| :--- | :--- | :--- |
| **Paid GCP services & billing** (Vertex AI, Cloud Run/Firestore/Cloud Tasks/GCS on Blaze) | Unexpected charges if abused | Confirm before enabling paid APIs; enforce per-user AI rate limits, max tokens, budget alerts, and Cloud Run `max-instances` cap |
| **Web Push / FCM reliability on iOS & closed tabs** | Missed web reminders if SW/permissions blocked | Bundle service worker for Web FCM; keep native Capacitor local notifications as offline fallback on Android; recompute missed status from timestamps on every open |
| **Double-tap / multi-device race on stock decrement** | `remaining` decremented twice | Firestore transaction checking deterministic `taken_${medId}_${day}_${slot}` doc existence before decrementing |
| **Local-only data loss during transition** | Existing prototype users lose local data | Offer explicit "Import local device data to your account" flow on first sign-in |
| **PHI in logs or backups** | Privacy leak | Redact request bodies/names/phones/medicines from Pino logs; log only opaque IDs, status codes, and latencies |

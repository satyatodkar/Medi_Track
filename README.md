# 💊 MediTrack

**Medicine reminders, stock tracking and dose history for patients and caregivers.**
A website wrapped in a native Android shell with **Capacitor**.

![Status](https://img.shields.io/badge/status-prototype-orange)
![Platform](https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white)
![Built with](https://img.shields.io/badge/built%20with-Capacitor-119EFF?logo=capacitor&logoColor=white)
![Notifications](https://img.shields.io/badge/reminders-local%20(no%20server)-blue)

[✨ Features](#-current-features) · [🗺️ Roadmap](#%EF%B8%8F-roadmap) · [📱 Build APK](#-build-an-apk-no-android-studio) · [🤖 Ask AI setup](#-enable-in-app-ask-ai-optional) · [⚠️ Safety](#%EF%B8%8F-limitations--safety) · [🎬 Demo](#-5-minute-demo)

> [!WARNING]
> This is a **prototype**. Use **fictional test data only**, and do not rely on it as the only reminder for important medicines.

**Status key:** ✅ Built · 🟡 Partly built · 🔲 Planned (not available until built and tested)

---

## 🧭 At a glance

| Area | Status | Notes |
|---|:---:|---|
| Patients & caregivers | ✅ | Multiple profiles, caregiver updates via WhatsApp/SMS |
| Dashboard & medicines | ✅ | Schedule, refill, prescriptions, history & adherence |
| Local notifications | ✅ | Works offline, survives restart |
| Backup & restore | ✅ | One JSON file, share sheet |
| Emergency & nearby help | 🟡 | Dialer/Maps shortcuts only; in-app map & doctor search planned |
| Ask AI (Gemini) | 🟡 | Works with a build-time key; secure backend planned |
| Spoken reminders (TTS) | 🔲 | Android + browser |
| Appearance & accessibility | ✅ | Light/dark, text size, bottom sheets |
| PIN lock | ❌ | Removed — app opens directly |

---

## ✨ Current features

<details>
<summary><b>👨‍👩‍👧 Patients &amp; caregivers</b></summary>

- Multiple patient profiles on one phone, with a patient switcher and separate medicines/history for each.
- Reminders name the patient, e.g. `Asha: Metformin 500 mg · 8:00 AM`.
- Caregiver / emergency contact with tap-to-call; editable any time.
- **Send update to caregiver** opens WhatsApp or SMS with today's summary pre-written (taken / missed / still to take / low stock / expiring).
- Missed-dose notifications and missed rows in *Today's schedule* have a **Tell caregiver** button.
- Messages go from the patient's own WhatsApp/SIM, and **a person must review and tap Send**. Nothing is sent automatically.
</details>

<details>
<summary><b>📊 Dashboard &amp; medicines</b></summary>

- Dashboard: doses taken today, next reminder, low/out-of-stock count, expiring/expired count, and **Today's schedule** (Taken / Due / Missed / Upcoming).
- Add, edit, refill and remove medicines.
- Fields: quantity and dose (separate), start/expiry date, up to **6 reminder times/day**, food instruction (before / after / with food, empty stomach, bedtime), doctor/clinic, notes.
- **Prescriptions:** attach a photo or PDF. Photos are resized, stored on the device and viewable in-app. PDFs are stored but can't be previewed yet.
- Mark doses as taken (once per scheduled dose) and undo today's dose. Remaining quantity drops automatically.
- **History:** taken, missed (calculated from schedule) and refill records; filter by medicine, status and period; adherence %.
</details>

<details>
<summary><b>🔔 Local notifications</b></summary>

Scheduled on the phone with Capacitor Local Notifications. **No server needed.**

| Notification | Details |
|---|---|
| Dose reminder | Sound + vibration. Title: medicine and time. Text: dose, instructions, friendly message |
| Actions | **Mark as taken** · **Snooze 10 min** |
| Missed follow-up | 30 min later if not marked taken |
| Low stock | 3 days or less remaining |
| Out of stock | Also prompts refill on the last dose |
| Expiry (9:00 AM) | 7 days before, 1 day before, on the day |

- **Sound choices (Settings):** *Voice* (default: chime, then a recorded *"Medicine time. Please take your medicine."*), gentle chime, loud alert, or phone default. Plays even when the app is closed or the phone is locked.
- Custom voice: replace `public/sounds/meditrack_voice.wav` with a mono WAV (~5 s) of the same name and rebuild.
- Uses exact alarms (`USE_EXACT_ALARM`) on supported Android versions.
- **Send test notification** button.
- Schedules are restored after restart, refreshed on every app open, and set up to **30 days ahead** (shorter with many medicines, to respect Android alarm limits).
</details>

<details>
<summary><b>💾 Backup &amp; restore</b></summary>

- Export one file with all patients, medicines, history and prescription files.
- Share via the Android share sheet (Drive, WhatsApp, email…).
- Restore from the first screen on a new phone.
- **Reset all data** wipes the app for a fresh demo.
</details>

<details>
<summary><b>🚑 Emergency &amp; nearby help</b></summary>

One-tap buttons: **Call ambulance (108)**, **Nearest hospital**, **Nearest pharmacy** (Google Maps search), **Call caregiver**. These open the dialer or maps app. The in-app map, list and doctor search are [planned](#2-nearby-hospitals-clinics--doctors).
</details>

<details>
<summary><b>🤖 Ask AI about a medicine (Gemini)</b></summary>

- Type a medicine name or tap **Ask AI** on a medicine card for short general info: uses, how it's usually taken, side effects, precautions, interactions. Quick-question buttons included.
- Never suggests a personal dose, points to 108/112 for emergencies, and always shows a medical disclaimer. Answers are cached on the phone for 7 days.
- No key? The app offers **Open in Gemini** with the question copied.
- ⚠️ This version calls Gemini directly using a build-time key and **does not yet meet the secure-backend requirement** (see [roadmap](#3-ask-gemini--medicine-information)).
</details>

<details>
<summary><b>🎨 Appearance, accessibility &amp; app behaviour</b></summary>

- Light/dark theme (follows phone or manual), text size Normal / Large / Larger.
- Lucide line icons, bundled Inter font (works offline), accessible dropdowns.
- Safe-area aware layout (status bar, notch, gesture bar); history as cards on small screens; dialogs as bottom sheets.
- App icon, splash screen, loading spinners.
- Android back button closes dialogs instead of exiting.
- Firebase is used for **Analytics only** (`analytics.js`), loaded in the background and skipped offline.
- **No PIN lock.** It was removed; the app opens directly.
</details>

---

## 🗺️ Roadmap

> Everything here is a **requirement, not a feature**. Don't describe it as working until it's implemented and tested.

### 1. Spoken medicine reminders

- [ ] Speak the reminder aloud on notification, e.g. *"XYZ medicine time. Please take your medicine."*
- [ ] Use medicine name, plus dose/food instructions where fitting; optionally the patient: *"Asha, it is time for XYZ…"*
- [ ] Setting to enable/disable speech, and adjust volume/voice where supported
- [ ] Avoid duplicate speech if a notification is delivered twice
- [ ] Keep the normal notification visible when speech is muted or unavailable

<details>
<summary>📱 Android &amp; 💻 PC / website requirements</summary>

**Android**
- Use Android TextToSpeech (TTS).
- Respect notification permissions, media volume, Do Not Disturb and accessibility settings.

**PC / website**
- Use the Web Speech API where supported, while the site is open and the user has interacted/granted permission.
- Provide an enable/disable setting.
- State clearly that speech may fail when the browser is closed, the device is locked, or the tab is in the background.
- Don't promise spoken reminders on a closed browser unless a tested desktop app or background service exists.

**Note:** a notification's alert tone is *not* text-to-speech. The reminder text must actually be read aloud.
</details>

### 2. Nearby hospitals, clinics &amp; doctors

🟡 *Nearest hospital/pharmacy buttons exist (open Google Maps). Everything below is still to build.*

- [ ] Ask for location permission before using location
- [ ] Interactive map **and** list of nearby facilities
- [ ] Details when available: name, address, distance, phone, hours, website, directions
- [ ] Search by facility or specialty (general physician, cardiologist, paediatrician, dermatologist…)
- [ ] Tap a result to view details, call, or open directions
- [ ] Manual area search if location is denied
- [ ] Show data source and last-updated status where possible

<details>
<summary>Implementation notes</summary>

- A maps/places provider is needed (e.g. Google Maps Platform Places & Maps).
- Restrict API keys to the required app and APIs. **Never commit unrestricted keys to a public repo.**
- Listings, hours and contacts may be incomplete or outdated, so users should call to confirm.
- This helps find healthcare services. **It is not an emergency service.** In an emergency, call the local emergency number.
</details>

### 3. Ask Gemini — medicine information

🟡 *Ask AI exists on each medicine card. Still to do: secure backend (no key in the app), ingredient & allergy guidance, and links to the medicine leaflet. Until then, use a free key made only for this app and **don't publish the APK**.*

- [ ] Secure backend or other protected integration. **No Gemini key in browser JS, Android code or a public repo.**
- [ ] Cover: uses, how it works, side effects & warning signs, allergy info, ingredients (when reliable), precautions/interactions, questions to ask the doctor
- [ ] Link to the original leaflet or a reliable source when available
- [ ] Show the medicine name used and a clear "AI may be incomplete or incorrect" disclaimer

<details>
<summary>🛡️ Allergy-safety rules</summary>

- Explain that medicines can cause allergic reactions in some people and that Gemini **cannot** decide if a medicine is safe for a particular patient.
- Never claim a medicine has "no allergies" or is allergy-free.
- Don't infer a patient's allergies from the medicine name. If an allergy list is added later, use it only as a cautious warning aid to confirm with a clinician.
- Encourage checking the leaflet and asking a doctor/pharmacist, especially before starting, stopping or changing a medicine.
- Never recommend changing a prescribed dose or schedule.
- Always show a medical disclaimer. The feature must not diagnose, prescribe or replace professional advice.
- Send the minimum data needed. No patient-identifying info without a clear, consented, secure reason.
</details>

---

## 📱 Build an APK (no Android Studio)

<details>
<summary><b>Step-by-step with GitHub Actions</b></summary>

1. Create a **private** GitHub repo named `MediTrack`.
2. Extract the project ZIP and upload **all** contents (including the hidden `.github` folder), or push to `main` with Git.
3. Open **Actions** and enable workflows if prompted.
4. Select **Build MediTrack Android APK → Run workflow** (a push to `main` may also trigger it).
5. When the run succeeds, open it and download the **`MediTrack-debug-apk`** artifact.
6. Extract it and transfer `app-debug.apk` to your phone.
7. Open the APK and approve installation. Only install APKs built from source you trust.

The debug APK is for testing. Google Play needs a separately signed release build and Play Console setup.
</details>

<details>
<summary><b>Building locally / Android patch</b></summary>

`scripts/patch-android.mjs` adds exact-alarm permissions, status-bar and launcher icons, the splash screen, bar colours and reminder sounds to the generated Android project. The workflow runs it automatically after `npx cap add android`. Locally:

```bash
npm run android:patch
```
</details>

## 🤖 Enable in-app Ask AI (optional)

<details>
<summary><b>Free setup in 4 steps</b></summary>

1. Create a key in [Google AI Studio](https://aistudio.google.com/apikey) (**Create API key**).
2. In your repo: **Settings → Secrets and variables → Actions → New repository secret**.
3. Name: `GEMINI_API_KEY`, Value: your key. Save.
4. Re-run the workflow and install the new APK.

- The key is never in the source code. Without it the build still works and the app shows **Open in Gemini**.
- **Local try-out:** create `.env` with `VITE_GEMINI_API_KEY=your-key` (Git ignores it).
- **Security:** the key ships *inside the APK* and can be extracted. Use a free key made only for this app, restrict it to the Generative Language API, and don't publish the APK.
</details>

---

## 🎬 5-minute demo

- [ ] **1.** Install the APK, create a patient, tap **Enable notifications** and allow the permission.
- [ ] **2.** Tap **Send test notification** and lock the phone (arrives in ~10 s, subject to device settings).
- [ ] **3.** Add a medicine with a reminder a few minutes ahead, a food instruction and a prescription photo.
- [ ] **4.** Background the app. When the reminder fires, tap **Mark as taken**. The app opens and the quantity drops.
- [ ] **5.** Add another medicine and test **Snooze 10 min**.
- [ ] **6.** Show *Today's schedule*, **Refill**, **Edit**, **View prescription** and the history filters.
- [ ] **7.** *Next version only:* test spoken reminders, nearby search and Ask Gemini once built. Confirm speech can be disabled and AI disclaimers are visible.

---

## ⚠️ Limitations &amp; safety

<details open>
<summary><b>🔔 Reminders</b></summary>

- Local notifications are **not** remote push. They're scheduled on the phone, with no server.
- Open the app periodically to refresh future reminders. Force-stopping can cancel them until the next open.
- On **Xiaomi, Oppo, Vivo, Realme, OnePlus** and some **Samsung** phones, set battery to **Unrestricted** and enable **Autostart** for MediTrack.
- Exact-alarm and notification permissions vary by Android version/device. Google Play may require a `USE_EXACT_ALARM` declaration.
- PC browser notifications and speech depend on browser support, permissions, user interaction and OS limits. A closed browser may not deliver either.
</details>

<details open>
<summary><b>🔒 Data &amp; privacy</b></summary>

- Data is stored locally and **not encrypted**. Backups are plain JSON. **Use fictional data only.**
- Not configured: Firebase Auth, Firestore, Storage, Cloud Functions, FCM. So there are no accounts, cloud sync, automatic SMS or server push.
- Caregiver updates are manual (a person taps Send). Caregivers get no live view on their own phone.
- The Gemini key is inside the APK (see above).
</details>

<details open>
<summary><b>🩺 Medical</b></summary>

- MediTrack doesn't verify prescriptions or decide whether to take a medicine. Follow your clinician's written instructions.
- AI answers can be wrong or incomplete. Check them with a qualified professional.
- Nearby facility listings may be outdated. Confirm with the hospital or clinic.
- PDF prescriptions can't be previewed in the Android app yet. Photos can.
- Not in the current prototype: Hindi/Marathi, spoken reminders, weekly/custom (non-daily) schedules, online accounts, cloud sync.
</details>

---

## 🧰 Tech stack

| Layer | Tech |
|---|---|
| Website | HTML, CSS, JavaScript |
| Android wrapper | Capacitor |
| Reminders | Capacitor Local Notifications |
| Analytics | Firebase Analytics only |
| Medicine info | Gemini API (direct from app now; secure backend planned) |
| Planned | Android TextToSpeech / Web Speech API; maps/places provider |
| Icons & font | Lucide (SVG sprite) · Inter (bundled) |

## 🙏 Credits

- Icons: [Lucide](https://lucide.dev) v1.73.0, ISC License, © Lucide Icons and Contributors.
- Font: [Inter](https://rsms.me/inter/) by Rasmus Andersson, SIL Open Font License 1.1, via `@fontsource-variable/inter`.

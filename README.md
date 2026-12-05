# MediTrack Android

MediTrack is a medicine reminder and tracking app built by wrapping the
MediTrack website in a native Android shell using **Capacitor**. It is
designed to help patients and caregivers organize medicines, schedules,
stock, expiry dates, prescriptions, and dose history.

This README describes the current prototype and the additional features
requested for the next version. Features marked **Planned** are
requirements for a future implementation; they should not be treated as
available until they have been built and tested.

## Current features

### Patient and caregiver management

-   Multiple patient profiles on one phone (for example, a caregiver
    managing parents).
-   Patient switcher, with separate medicines and history for each
    patient.
-   Reminders identify the patient, for example:
    `Asha: Metformin 500 mg · 8:00 AM`.
-   Patient profile includes a caregiver / emergency contact with
    tap-to-call.
-   Caregiver details can be edited at any time.
-   **Send update to caregiver** opens WhatsApp or the SMS app with
    today's summary already written (taken / missed / still to take /
    low stock / expiring).
-   Missed-dose notifications and missed rows in Today's schedule
    include a **Tell caregiver** button.
-   Messages are sent from the patient's own WhatsApp account or SIM. A
    person must review and tap Send; updates are not sent automatically.

### Dashboard and medicine management

-   Dashboard shows doses taken today, next reminder, low/out-of-stock
    count, expiring/expired count, and a **Today's schedule** list.
-   Schedule statuses include Taken, Due, Missed, and Upcoming.
-   Add, edit, refill, and remove medicines.
-   Separate fields for medicine quantity and dose.
-   Start date and expiry date.
-   Up to 6 reminder times per day.
-   Food instructions: before food, after food, with food, empty
    stomach, or bedtime.
-   Doctor / clinic name and additional notes.
-   Prescription photo or PDF for each medicine.
-   Prescription photos are resized and stored on the device and can be
    viewed in the app.
-   PDF prescriptions are stored, but cannot currently be previewed
    inside the Android app.
-   Mark doses as taken. Each scheduled dose can only be recorded once.
-   Undo a dose recorded today.
-   Remaining quantity decreases when a dose is marked as taken.
-   History includes taken, missed (calculated from the schedule), and
    refill records.
-   History filters by medicine, status, and period, plus an adherence
    percentage.

### Local notifications

Android reminders are scheduled on the phone using the Capacitor Local
Notifications plugin. No notification server is required for these local
reminders.

-   Dose reminder at each scheduled time, with sound and vibration. The
    title shows the medicine name and time; the text shows the dose,
    instructions, and a short friendly message.
-   Reminder sound can be chosen in Settings. The default is **Voice**: a
    short chime, then a spoken *"Medicine time. Please take your
    medicine."* It plays even when the app is closed or the phone is
    locked. The other choices are gentle chime, loud alert, or the
    phone's default notification sound.
-   The voice recording is `public/sounds/meditrack_voice.wav` (made
    with a computer voice). To use your own recording, replace that file
    with a WAV of the same name (mono, about 5 seconds) and rebuild.
-   Notification actions: **Mark as taken** and **Snooze 10 min**.
-   Missed-dose follow-up 30 minutes later if the dose has not been
    marked as taken.
-   Low-stock alert when 3 days or less of medicine remain.
-   Out-of-stock alert; the last dose in stock also prompts the user to
    refill.
-   Expiry alerts at 9:00 AM: 7 days before expiry, 1 day before expiry,
    and on the expiry date.
-   Exact alarms (`USE_EXACT_ALARM`) for reminders on supported Android
    versions.
-   **Send test notification** button.
-   Reminder schedules are restored after a phone restart.
-   Reminders are scheduled up to 30 days ahead. The schedule may be
    shorter when many medicines are configured, to stay within Android
    alarm limits.
-   Reminders are refreshed whenever the app is opened.

### Backup and restore

-   Export one backup file containing all patients, medicines, history,
    and prescription files.
-   Share the backup through the Android share sheet (for example,
    Google Drive, WhatsApp, or email).
-   Restore a backup on the first screen of a new phone.
-   **Reset all data** clears the app data for a fresh demo.

### Emergency and nearby help

-   One-tap **Call ambulance (108)**, **Nearest hospital**, **Nearest
    pharmacy** (opens a Google Maps search near the user), and **Call
    caregiver**.
-   These buttons open the phone's dialer or maps app. The in-app map,
    list, and doctor search described under *Nearby hospitals, clinics,
    and doctors* below are not built yet.

### Ask AI about a medicine (Gemini)

-   Type a medicine name, or tap **Ask AI** on a medicine card, to get
    short general information from Google Gemini inside the app: uses,
    how it is usually taken, side effects, precautions, and
    interactions, with quick-question buttons.
-   Answers never suggest a personal dose, point to 108/112 for
    emergencies, and always show a medical-information disclaimer.
    Answers are saved on the phone for 7 days.
-   Without a Gemini key, the app offers **Open in Gemini** with the
    question copied instead.
-   **Note:** this version calls Gemini directly from the app using a
    key added at build time (see *Turn on in-app Ask AI* below). It does
    not yet meet the secure-backend requirement in *Ask Gemini* below.

### Appearance and accessibility

-   Light and dark theme (follows the phone, or choose Light / Dark) and
    text size (Normal / Large / Larger).
-   Line icons throughout, the Inter font bundled in the app (works
    offline), and accessible dropdown menus.
-   Phone-friendly layout that stays clear of the status bar, camera
    notch, and gesture bar. History shows as cards on small screens, and
    dialogs open as bottom sheets.
-   MediTrack app icon, splash screen, and loading spinners.

### Other app behaviour

-   Android back button closes dialogs instead of immediately exiting
    the app.
-   Firebase is used for Analytics only (`analytics.js`), loaded in the
    background and skipped when offline.

## New features requested for the next version

The following are **planned requirements**. They need to be implemented
and tested before being described as working features in a release.

### 1. Spoken medicine reminders (Android and PC)

When a medicine reminder notification appears, MediTrack should provide
an audible spoken announcement, not just a notification sound.

Example: if a medicine called `XYZ` is scheduled for 8:00 AM, the spoken
reminder should say:

> "XYZ medicine time. Please take your medicine."

The spoken message should use the medicine name and, where appropriate,
the dose and food instructions. For a patient-specific reminder, it may
also include the patient's name, for example:

> "Asha, it is time for XYZ. Please take your medicine."

**Android requirements** - Use Android text-to-speech (TTS) to speak the
reminder aloud. - Provide an in-app setting to enable or disable spoken
reminders and adjust speech volume or voice where supported. - Respect
Android notification permissions, media volume, Do Not Disturb settings,
and device accessibility settings. - Avoid speaking duplicate reminders
when the same notification is delivered more than once. - Keep the
regular notification visible so the reminder is still available if
speech is muted or unavailable.

**PC / website requirements** - Where supported, use browser
text-to-speech (for example, the Web Speech API) while the website is
open and the user has granted the required permissions or interaction. -
Provide a setting to enable or disable spoken reminders. - Explain
clearly that browser and operating-system restrictions may prevent
speech when the browser is closed, the device is locked, or the site is
running in the background. - Do not promise spoken reminders on a fully
closed browser unless a separately installed desktop app or supported
background service is implemented and tested.

**Important:** A notification's ordinary alert tone is different from
text-to-speech. The spoken announcement must actually read the medicine
reminder text aloud.

### 2. Nearby hospitals, clinics, and doctors

> **Status: partly done.** The app has **Nearest hospital** and
> **Nearest pharmacy** buttons that open Google Maps. The in-app map,
> list, facility details, and doctor/specialty search are still to be
> built.

Add a **Nearby Hospitals & Clinics** section so users can find
healthcare facilities and doctors near their current location.

**Requested behaviour** - Ask the user for location permission before
using their location. - Show nearby hospitals and clinics on an
interactive map and in a list. - Include available details when supplied
by the place-data provider: facility name, address, distance, phone
number, opening hours, website, and directions. - Let users search by
facility or doctor/specialty, such as general physician, cardiologist,
paediatrician, or dermatologist. - Allow users to tap a result to view
details, call the facility, or open directions in a maps application. -
Provide a manual location or area search if the user does not grant
location permission. - Clearly identify the source and last-updated
status of place information where possible.

**Implementation notes** - A maps/places provider (for example, Google
Maps Platform Places and Maps services, or another suitable provider)
will be required for reliable nearby search and map results. - Configure
API keys securely and restrict them to the required application and
APIs. Do not commit unrestricted API keys to a public repository. -
Nearby search results, doctor availability, opening hours, and contact
details may be incomplete or out of date. Users should call the facility
to confirm before travelling. - This feature is for finding healthcare
services; it is not an emergency-response service. For emergencies,
contact the local emergency service directly.

### 3. Ask Gemini --- medicine information

> **Status: partly done.** Each medicine card has **Ask AI**, with
> answers shown inside the app and a disclaimer. Still to do: a secure
> backend so that no Gemini key is inside the app, ingredient and
> allergy guidance as described below, and links to the medicine
> leaflet. Until then, use a free key made only for this app and do not
> publish the APK.

Add an **Ask Gemini** section to each medicine record. It should help
users understand general information about the medicine they entered.

**Information the user should be able to ask about** - What the medicine
is commonly used for and what it is intended to treat. - How the
medicine generally works. - Common side effects and important warning
signs. - Known allergies or allergic reactions associated with the
medicine. - Ingredients or active substances, where reliable information
is available. - Important precautions and possible interactions to
discuss with a doctor or pharmacist. - Questions the patient may want to
ask their doctor or pharmacist.

**Allergy-safety requirements** - Explain that a medicine can cause an
allergic reaction in some people, but Gemini cannot determine whether it
is safe for a particular patient. - Do not claim that a medicine has "no
allergies" or guarantee that it is allergy-free. - Do not infer a
patient's allergies from the medicine name. If a patient allergy list is
added in the future, compare it only as a cautious warning aid and ask
the user to confirm it with a clinician. - Encourage users to check the
package leaflet and consult a doctor or pharmacist, especially before
starting, stopping, or changing a medicine. - Do not recommend changing
a prescribed dose or schedule. - Show a clear medical-information
disclaimer with Gemini responses. The feature must not diagnose,
prescribe, or replace professional medical advice.

**Implementation notes** - Connect Gemini through a secure backend or
other approved protected integration. - Never place a Gemini API key in
browser JavaScript, Android app code, or a public GitHub repository. -
Send only the minimum information needed for the user's question. Do not
send patient-identifying information unless there is a clear, consented,
and secure reason. - Display the medicine name used for the question and
make it clear that AI-generated information may be incomplete or
incorrect. - Provide a way to open the original medicine leaflet or
another reliable source when available.

## PIN lock

The PIN-lock feature has been **removed from the requirements** and from
the app. The app
should not ask users to create a PIN, enter a PIN on launch, wait after
incorrect PIN attempts, or use a "Forgot PIN" reset flow.

The app should open directly without an in-app PIN lock.

## Important limitations and safety notes

-   Local scheduled notifications are not remote push notifications.
    They are scheduled on the phone and do not require a server.
-   The app must be opened periodically so it can refresh future
    reminders. Force-stopping the app can cancel its reminders until it
    is opened again.
-   On Xiaomi, Oppo, Vivo, Realme, OnePlus, and some Samsung phones,
    users may need to set battery usage to **Unrestricted** and enable
    **Autostart** for MediTrack. Device settings can affect notification
    delivery.
-   Android exact-alarm access and notification permissions depend on
    the Android version and device settings. Google Play may require a
    declaration for `USE_EXACT_ALARM`.
-   PC browser notifications and speech depend on browser support,
    permission, user interaction, and operating-system restrictions. A
    closed browser may not deliver notifications or spoken reminders.
-   Do not use this prototype as the only reminder for important
    medicine schedules.
-   Current prototype data is stored locally and is not encrypted.
    Backup files are plain JSON. Use fictional test data only; do not
    enter real patient information in this demo.
-   Caregiver updates are not automatic. WhatsApp/SMS opens with a
    prepared message and a person must tap Send. The caregiver does not
    receive a live view on another phone.
-   MediTrack does not verify prescriptions or decide whether a medicine
    should be taken. Follow the clinician's written instructions.
-   Firebase Authentication, Firestore, Storage, Cloud Functions, and
    Firebase Cloud Messaging (FCM) are not configured. There are no real
    accounts, cloud sync, automatic SMS, or server push notifications.
-   Gemini integration is not an in-app medical authority. AI responses
    can be wrong or incomplete and must be checked with a qualified
    healthcare professional.
-   Nearby facility listings may be incomplete or out of date. Confirm
    details directly with the hospital or clinic.
-   PDF prescriptions are stored but cannot currently be previewed
    inside the Android app; prescription photos can be viewed.
-   In the current build the Gemini key is included inside the APK, so
    anyone who has the APK could extract it. Use a free key made only
    for this app, restrict it to the Generative Language API, and do not
    publish the APK.
-   Hindi/Marathi, spoken (voice) reminders, weekly/custom (non-daily)
    schedules, online accounts, and cloud sync are not part of the
    current prototype unless separately implemented.

## Demo script (5 minutes)

1.  Install the APK, create a patient profile, and tap **Enable
    notifications**. Allow notification permission.
2.  Tap **Send test notification** and lock the phone. The test
    notification should arrive in about 10 seconds, subject to device
    settings.
3.  Add a medicine with a reminder a few minutes ahead, a food
    instruction, and a prescription photo.
4.  Close or background the app. When the reminder arrives, test **Mark
    as taken** on the notification. Confirm that the app opens and the
    quantity decreases.
5.  Add another medicine with a reminder a few minutes ahead and test
    **Snooze 10 min**.
6.  Show **Today's schedule**, **Refill**, **Edit**, **View
    prescription**, and the history filters.
7.  For the next version, test spoken reminders, nearby facility search,
    and Ask Gemini only after those features have been implemented.
    Verify that speech can be disabled and that AI medical disclaimers
    are visible.

## Build an APK without Android Studio (GitHub Actions)

1.  Create a new **private** GitHub repository named `MediTrack`.
2.  Extract this project ZIP on your computer.
3.  Open the extracted folder. Upload all its contents, including the
    hidden `.github` folder, to the repository, or use Git to push them
    to the `main` branch.
4.  In the GitHub repository, open **Actions**. If prompted, enable
    workflows.
5.  Select **Build MediTrack Android APK** and click **Run workflow**. A
    push to `main` also starts a build if the workflow is configured
    that way.
6.  Wait for the workflow to finish successfully. Open that workflow run
    and find **Artifacts**.
7.  Download `MediTrack-debug-apk`, extract it, and transfer
    `app-debug.apk` to your Android phone.
8.  Open the APK on your phone and approve installation if Android asks.
    Only install APKs built from source you trust.

The debug APK is for testing and direct installation. Publishing on
Google Play requires a separately signed release build and Play Console
setup.

## Turn on in-app Ask AI (optional, free)

1.  Open [Google AI Studio](https://aistudio.google.com/apikey), sign in
    with a Google account, and click **Create API key**.
2.  In the GitHub repository, open **Settings → Secrets and variables →
    Actions → New repository secret**.
3.  Name: `GEMINI_API_KEY`. Value: the key. Save.
4.  Run the workflow again and install the new APK.

The key is never stored in the source code. Without the secret the build
still succeeds, and the app shows **Open in Gemini** instead. To try it
on your computer, create a `.env` file in the project folder containing
`VITE_GEMINI_API_KEY=your-key`. Git ignores `.env`, so it is not
uploaded.

## Android project patch

`scripts/patch-android.mjs` adds exact-alarm permissions, the
status-bar and launcher icons, the splash screen, the status/navigation
bar colours, and the reminder sound files to the generated Android
project. The GitHub workflow
runs it automatically after `npx cap add android`.

If building locally, run:

``` bash
npm run android:patch
```

## Technology overview

-   Website: HTML, CSS, and JavaScript.
-   Android wrapper: Capacitor.
-   Local reminders: Capacitor Local Notifications plugin.
-   Analytics: Firebase Analytics only.
-   Planned spoken reminders: Android TextToSpeech and browser speech
    APIs where supported.
-   Planned nearby facilities: a maps/places provider with location
    permission.
-   Medicine information: Gemini API called from the app (current); a
    secure backend integration is planned.
-   Icons: Lucide (SVG sprite in `index.html`). Font: Inter, bundled.

## Third-party assets

-   Icons: [Lucide](https://lucide.dev) v1.73.0, ISC License, Copyright
    (c) Lucide Icons and Contributors.
-   Font: [Inter](https://rsms.me/inter/) by Rasmus Andersson, SIL Open
    Font License 1.1, from the `@fontsource-variable/inter` npm package.

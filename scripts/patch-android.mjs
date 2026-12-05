// Run after `npx cap add android` (the android/ folder is generated fresh on every CI build).
// - Adds exact-alarm permissions so medicine reminders fire on time on Android 12+.
// - Adds the MediTrack app icon, splash screen and green status/navigation bars.
// - Generates the reminder sounds (no audio files need to be stored in the repo).
// - Copies the white status-bar notification icon.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const main = join(root, 'android', 'app', 'src', 'main');
const res = join(main, 'res');
const manifestPath = join(main, 'AndroidManifest.xml');

if (!existsSync(manifestPath)) {
  console.error(`AndroidManifest.xml not found at ${manifestPath}. Run "npx cap add android" first.`);
  process.exit(1);
}

function write(relPath, content) {
  const full = join(res, relPath);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
  console.log(`Wrote res/${relPath}`);
}

// ---- Permissions ----------------------------------------------------------------
const permissions = [
  // Android 12 (API 31-32): exact alarms are allowed by default once declared.
  '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" android:maxSdkVersion="32" />',
  // Android 13+ (API 33+): granted at install time for reminder/alarm apps.
  '<uses-permission android:name="android.permission.USE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.VIBRATE" />'
];
let manifest = readFileSync(manifestPath, 'utf8');
const missing = permissions.filter(p => !manifest.includes(p.match(/android:name="([^"]+)"/)[0]));
if (missing.length) {
  manifest = manifest.replace('</manifest>', `    ${missing.join('\n    ')}\n</manifest>`);
  writeFileSync(manifestPath, manifest);
}
console.log(`AndroidManifest.xml: added ${missing.length} permission(s).`);

// ---- Static resources kept in the repo (notification icon) -------------------------
const resSource = join(root, 'scripts', 'android-res');
for (const folder of readdirSync(resSource)) {
  mkdirSync(join(res, folder), { recursive: true });
  for (const file of readdirSync(join(resSource, folder))) {
    copyFileSync(join(resSource, folder, file), join(res, folder, file));
    console.log(`Copied res/${folder}/${file}`);
  }
}

// ---- Colors ---------------------------------------------------------------------------
write('values/meditrack_colors.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="mt_green">#176B60</color>
    <color name="mt_green_dark">#10564D</color>
    <color name="mt_white">#FFFFFF</color>
</resources>
`);

// ---- App icon (adaptive, vector: sharp on every screen) ----------------------------
const logoForeground = `<?xml version="1.0" encoding="utf-8"?>
<!-- MediTrack mark: white medical cross with a soft ring, sized for the adaptive-icon safe zone. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path
        android:fillColor="#00000000"
        android:strokeColor="#59FFFFFF"
        android:strokeWidth="2.5"
        android:pathData="M54,25a29,29 0 1,1 0,58a29,29 0 1,1 0,-58z" />
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="M49,33h10a3,3 0 0 1 3,3v13h13a3,3 0 0 1 3,3v4a3,3 0 0 1 -3,3h-13v13a3,3 0 0 1 -3,3h-10a3,3 0 0 1 -3,-3v-13h-13a3,3 0 0 1 -3,-3v-4a3,3 0 0 1 3,-3h13v-13a3,3 0 0 1 3,-3z" />
</vector>
`;
write('drawable/ic_meditrack_foreground.xml', logoForeground);
const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/mt_green"/>
    <foreground android:drawable="@drawable/ic_meditrack_foreground"/>
    <monochrome android:drawable="@drawable/ic_meditrack_foreground"/>
</adaptive-icon>
`;
write('mipmap-anydpi-v26/ic_launcher.xml', adaptiveIcon);
write('mipmap-anydpi-v26/ic_launcher_round.xml', adaptiveIcon);

// ---- Splash screen ------------------------------------------------------------------
// Remove Capacitor's default splash images; a vector splash replaces them.
for (const folder of readdirSync(res)) {
  if (!folder.startsWith('drawable')) continue;
  const png = join(res, folder, 'splash.png');
  if (existsSync(png)) { rmSync(png); console.log(`Removed res/${folder}/splash.png`); }
}
write('drawable/splash.xml', `<?xml version="1.0" encoding="utf-8"?>
<!-- Splash for Android 11 and older: green background with the MediTrack mark. -->
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/mt_green" />
    <item
        android:width="160dp"
        android:height="160dp"
        android:gravity="center"
        android:drawable="@drawable/ic_meditrack_foreground" />
</layer-list>
`);

// ---- Themes: splash (Android 12+), green status/navigation bars with white icons ------
write('values/styles.xml', `<?xml version="1.0" encoding="utf-8"?>
<resources xmlns:tools="http://schemas.android.com/tools">

    <style name="AppTheme" parent="Theme.AppCompat.Light.DarkActionBar">
        <item name="colorPrimary">@color/mt_green</item>
        <item name="colorPrimaryDark">@color/mt_green_dark</item>
        <item name="colorAccent">@color/mt_green</item>
    </style>

    <style name="AppTheme.NoActionBar" parent="Theme.AppCompat.DayNight.NoActionBar">
        <item name="windowActionBar">false</item>
        <item name="windowNoTitle">true</item>
        <item name="android:background">@null</item>
        <!-- Shown behind the status and navigation bars (the web content is kept clear of them). -->
        <item name="android:windowBackground">@color/mt_green</item>
        <item name="android:statusBarColor">@color/mt_green</item>
        <item name="android:navigationBarColor">@color/mt_green</item>
        <item name="android:windowLightStatusBar">false</item>
        <item name="android:windowLightNavigationBar" tools:targetApi="27">false</item>
    </style>

    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/mt_green</item>
        <item name="windowSplashScreenAnimatedIcon">@drawable/ic_meditrack_foreground</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
        <item name="android:background">@drawable/splash</item>
        <item name="android:statusBarColor">@color/mt_green</item>
        <item name="android:navigationBarColor">@color/mt_green</item>
    </style>
</resources>
`);

// ---- Reminder sounds (generated as 16-bit mono WAV) ------------------------------------
function wav(seconds, sampleFn, rate = 22050) {
  const count = Math.round(seconds * rate);
  const samples = new Float32Array(count);
  let peak = 0;
  for (let i = 0; i < count; i++) {
    samples[i] = sampleFn(i / rate);
    peak = Math.max(peak, Math.abs(samples[i]));
  }
  const scale = peak > 0 ? 0.92 / peak : 0;
  const buffer = Buffer.alloc(44 + count * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(36 + count * 2, 4); buffer.write('WAVE', 8);
  buffer.write('fmt ', 12); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(count * 2, 40);
  for (let i = 0; i < count; i++) buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i] * scale)) * 32767), 44 + i * 2);
  return buffer;
}
const tone = (t, start, freq, length, decay) => {
  const x = t - start;
  if (x < 0 || x > length) return 0;
  const attack = Math.min(1, x / 0.01);
  return attack * Math.exp(-x * decay) * (Math.sin(2 * Math.PI * freq * x) + 0.35 * Math.sin(4 * Math.PI * freq * x));
};
// Gentle chime: three rising bell notes, played twice.
const chime = wav(3.2, t => {
  let s = 0;
  for (const offset of [0, 1.6]) {
    s += tone(t, offset + 0.00, 659.25, 1.2, 3.2);
    s += tone(t, offset + 0.22, 783.99, 1.2, 3.2);
    s += tone(t, offset + 0.44, 1046.5, 1.4, 2.6);
  }
  return s;
});
// Loud alert for people who are hard of hearing: strong two-tone beeps for about 5 seconds.
const loud = wav(5.2, t => {
  const cycle = t % 0.65;
  const freq = Math.floor(t / 0.65) % 2 === 0 ? 988 : 1319;
  if (cycle > 0.42) return 0;
  const env = Math.min(1, cycle / 0.01) * Math.min(1, (0.42 - cycle) / 0.02);
  const w = 2 * Math.PI * freq * cycle;
  return env * (Math.sin(w) + 0.45 * Math.sin(3 * w) + 0.25 * Math.sin(5 * w));
});
mkdirSync(join(res, 'raw'), { recursive: true });
writeFileSync(join(res, 'raw', 'meditrack_chime.wav'), chime);
writeFileSync(join(res, 'raw', 'meditrack_alert.wav'), loud);
console.log(`Wrote res/raw/meditrack_chime.wav (${Math.round(chime.length / 1024)} KB) and meditrack_alert.wav (${Math.round(loud.length / 1024)} KB)`);

// Voice reminder ("Medicine time. Please take your medicine."): a recording kept in public/sounds.
const voiceSource = join(root, 'public', 'sounds', 'meditrack_voice.wav');
if (!existsSync(voiceSource)) throw new Error('public/sounds/meditrack_voice.wav is missing: the Voice reminder sound needs it.');
copyFileSync(voiceSource, join(res, 'raw', 'meditrack_voice.wav'));
console.log('Copied res/raw/meditrack_voice.wav');

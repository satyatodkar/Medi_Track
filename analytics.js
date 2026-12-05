// Firebase Analytics (optional). Loaded in the background so that the app still works
// fully offline or when Firebase cannot run (for example inside some Android WebViews).
const firebaseConfig = {
  apiKey: "AIzaSyDyUvvweOI4v37kPKEKSUX-LuFQr5NTQjs",
  authDomain: "meditrack-18d89.firebaseapp.com",
  projectId: "meditrack-18d89",
  storageBucket: "meditrack-18d89.firebasestorage.app",
  messagingSenderId: "589165043765",
  appId: "1:589165043765:web:3302a2853530c72878517c",
  measurementId: "G-ZR2SHRYNM2"
};

const APP_URL = "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
const ANALYTICS_URL = "https://www.gstatic.com/firebasejs/13.4.0/firebase-analytics.js";

async function startAnalytics() {
  try {
    if (!navigator.onLine) return;
    const [{ initializeApp }, { getAnalytics, isSupported }] = await Promise.all([
      import(/* @vite-ignore */ APP_URL),
      import(/* @vite-ignore */ ANALYTICS_URL)
    ]);
    if (!(await isSupported())) return;
    getAnalytics(initializeApp(firebaseConfig));
  } catch (error) {
    console.info("Analytics not started:", error?.message || error);
  }
}

startAnalytics();

import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { closeAllDropdowns } from './select.js';

// Android back button: close an open dialog first, then leave a profile form,
// otherwise send the app to the background (instead of closing it) so reminders keep working.
if (Capacitor.isNativePlatform()) {
  App.addListener('backButton', () => {
    if (closeAllDropdowns()) return;
    const openDialogs = [...document.querySelectorAll('dialog[open]')];
    if (openDialogs.length) {
      openDialogs[openDialogs.length - 1].close();
      return;
    }
    if (window.MediTrackShell?.handleBack?.()) return;
    App.minimizeApp().catch(() => {});
  }).catch(error => console.warn('Back button setup:', error));
}

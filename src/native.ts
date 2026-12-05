// Android app glue (Capacitor plugins). Every function is a no-op in a browser.
import { App } from '@capacitor/app';
import { Preferences } from '@capacitor/preferences';
import { isNative } from './platform';

/** Keys the game keeps in localStorage. */
const PREFIX = 'zombietown';

/**
 * Android may clear a WebView's localStorage with the app's cache, so in the app progress is
 * also kept in Capacitor Preferences: copied back on start, saved whenever the app is put away.
 */
export async function restoreSaves(): Promise<void> {
  if (!isNative()) return;
  try {
    const { keys } = await Preferences.keys();
    for (const key of keys) {
      if (!key.startsWith(PREFIX) || localStorage.getItem(key) !== null) continue;
      const { value } = await Preferences.get({ key });
      if (value !== null) localStorage.setItem(key, value);
    }
  } catch {
    /* play on with what localStorage has */
  }
}

export async function backupSaves(): Promise<void> {
  if (!isNative()) return;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key?.startsWith(PREFIX)) continue;
    const value = localStorage.getItem(key);
    if (value !== null) await Preferences.set({ key, value }).catch(() => {});
  }
}

/** App lifecycle: the back button (return false to close the app) and putting the app away. */
export function onAppEvents(handlers: { back: () => boolean; pause: () => void; resume: () => void }): void {
  if (!isNative()) return;
  void App.addListener('backButton', () => {
    if (!handlers.back()) void App.exitApp();
  });
  void App.addListener('appStateChange', ({ isActive }) => {
    if (isActive) handlers.resume();
    else {
      handlers.pause();
      void backupSaves();
    }
  });
}

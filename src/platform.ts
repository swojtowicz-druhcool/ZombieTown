// Where the game runs: the dev/web server (which saves maps and data files), a plain static host,
// or the Android app (Capacitor), which serves the built files from inside the APK.
// Node-safe: the asset checks load modules that read `platform`. App-only code is in native.ts.

/** True inside the Android (or iOS) app. Capacitor injects this global before the page runs. */
export const isNative = (): boolean =>
  !!(globalThis as { Capacitor?: { isNativePlatform?(): boolean } }).Capacitor?.isNativePlatform?.();

/**
 * Whether a server that can save maps and data answers (`npm run dev`, `npm start`).
 * Without one the game reads the bundled maps and hides the editors.
 */
export const platform = { server: false };

export async function detectServer(): Promise<boolean> {
  if (isNative()) return (platform.server = false);
  try {
    const res = await fetch('/__levels', { cache: 'no-store' });
    const type = res.headers.get('Content-Type') ?? '';
    platform.server = res.ok && type.includes('json');
  } catch {
    platform.server = false;
  }
  return platform.server;
}

/**
 * Developer tools: the Dev button on the menu (level list, level creator, game editor) and the
 * in-run cheats panel. Set false to ship without them.
 */
export const DEV_TOOLS = true;

// Player settings: audio levels and graphics options, kept between visits. Node-safe.

const KEY = 'zombietown-settings';

export interface Settings {
  /** Volumes, 0..1. */
  master: number;
  music: number;
  sfx: number;
  /** Camera shake on hits and explosions. */
  shake: boolean;
  /** Blood and acid splashes when zombies die. */
  gore: boolean;
  /** Bodies stay where they fell; off clears them sooner. */
  bodies: boolean;
  /** Draw at the screen's full pixel density; off is lighter on slow phones. */
  sharp: boolean;
}

const DEFAULTS: Settings = { master: 0.8, music: 0.5, sfx: 0.9, shake: true, gore: true, bodies: true, sharp: true };

function load(): Settings {
  const out = { ...DEFAULTS };
  if (typeof localStorage === 'undefined') return out;
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    for (const key of ['master', 'music', 'sfx'] as const) {
      const v = Number(raw[key]);
      if (Number.isFinite(v)) out[key] = Math.max(0, Math.min(1, v));
    }
    for (const key of ['shake', 'gore', 'bodies', 'sharp'] as const) {
      if (typeof raw[key] === 'boolean') out[key] = raw[key];
    }
  } catch {
    /* defaults */
  }
  return out;
}

export const settings: Settings = load();

const listeners: (() => void)[] = [];

/** Run `fn` whenever a setting changes. */
export function onSettings(fn: () => void): void {
  listeners.push(fn);
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  settings[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    /* holds for this visit */
  }
  for (const fn of listeners) fn();
}

const KEY = 'zombietown-zoom';

export const ZOOM_MIN = 0.45;
export const ZOOM_MAX = 2.2;

export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, value));
}

export function loadZoom(): number {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw == null || raw === '') return 1;
    return clampZoom(Number(raw));
  } catch {
    return 1;
  }
}

export function saveZoom(value: number): number {
  const zoom = clampZoom(value);
  try {
    localStorage.setItem(KEY, String(Math.round(zoom * 100) / 100));
  } catch {
    /* ignore quota or private mode */
  }
  return zoom;
}

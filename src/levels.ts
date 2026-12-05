import { useTileset } from './catalog';
import { generateMap, tilesetOf, type MapKind } from './generate';
import { isTownMap, normalizeMap } from './mapdata';
import { platform } from './platform';
import type { TownMap } from './types';

export interface LevelInfo {
  id: string;
  title: string;
}

export function levelTitle(id: string): string {
  return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function levelIdFromName(name: string): string | null {
  const id = name.trim().toLowerCase().replace(/[\s_]+/g, '-').replace(/[^a-z0-9-]/g, '');
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(id)) return null;
  return id;
}

/** Without a server the maps come from the build: maps/index.json and maps/<id>.json. */
const levelsUrl = () => (platform.server ? '/__levels' : '/maps/index.json');
const mapUrl = (id: string) => (platform.server ? `/__map?id=${encodeURIComponent(id)}` : `/maps/${encodeURIComponent(id)}.json`);

export async function fetchLevels(): Promise<LevelInfo[]> {
  const res = await fetch(levelsUrl(), { cache: 'no-store' });
  if (!res.ok) return [];
  const data: unknown = await res.json();
  if (!Array.isArray(data)) return [];
  return data.filter((item): item is LevelInfo => {
    if (!item || typeof item !== 'object') return false;
    const row = item as LevelInfo;
    return typeof row.id === 'string' && typeof row.title === 'string';
  });
}

export async function fetchLevel(id: string): Promise<TownMap> {
  const res = await fetch(mapUrl(id), { cache: 'no-store' });
  if (res.ok) {
    const data: unknown = await res.json();
    if (isTownMap(data)) return normalizeMap(data);
  }
  const keys = [`zombietown-map:${id}`];
  if (id === 'town') keys.push('zombietown-map');
  for (const key of keys) {
    const raw = localStorage.getItem(key);
    if (!raw) continue;
    try {
      const data: unknown = JSON.parse(raw);
      if (isTownMap(data)) return normalizeMap(data);
    } catch {
      /* ignore a bad local copy */
    }
  }
  throw new Error(`Could not load ${id}`);
}

export async function createLevel(id: string, kind: MapKind = 'town'): Promise<void> {
  await useTileset(tilesetOf(kind));
  const map = generateMap(kind, Math.floor(Math.random() * 1_000_000_000));
  const res = await fetch(`/__map?id=${encodeURIComponent(id)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(map),
  });
  if (!res.ok) throw new Error('Could not create that level');
}

export async function reorderLevels(ids: string[]): Promise<void> {
  const res = await fetch('/__levels', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  if (!res.ok) throw new Error('Could not reorder levels');
}

export async function renameLevel(id: string, nextId: string): Promise<void> {
  const res = await fetch(`/__map?id=${encodeURIComponent(id)}&rename=${encodeURIComponent(nextId)}`, {
    method: 'POST',
  });
  if (res.status === 409) throw new Error('That level already exists.');
  if (!res.ok) throw new Error('Could not rename that level');
}

export async function deleteLevel(id: string): Promise<void> {
  const res = await fetch(`/__map?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Could not delete that level');
}

import { catalog } from './catalog';
import { platform } from './platform';
import type { ObjCat } from './types';

/**
 * A collision box on the ground plane, in grid cells, measured from the piece's
 * origin (the north corner of its footprint). Each facing of a piece has its own boxes.
 */
export interface CollisionBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type CollisionCat = ObjCat;

/**
 * Hand-drawn boxes, keyed by `tileset/cat/pieceId` like "zombiecity1/walls/Wall A1_N", since
 * tilesets share piece names. A missing key means the piece uses the default worked out from
 * its sprite. An empty list means no collision.
 */
export type CollisionTable = Record<string, CollisionBox[]>;

export const COLLISION_CATS: CollisionCat[] = ['walls', 'props', 'vehicles', 'flora', 'details'];

export const collision: { table: CollisionTable } = { table: {} };

export function collisionKey(cat: CollisionCat, id: string): string {
  return `${catalog.tileset}/${cat}/${id}`;
}

export function footprintBox(fp: [number, number]): CollisionBox {
  return { x0: 0, y0: 0, x1: fp[0], y1: fp[1] };
}

export function normBox(b: CollisionBox): CollisionBox {
  return {
    x0: Math.min(b.x0, b.x1),
    y0: Math.min(b.y0, b.y1),
    x1: Math.max(b.x0, b.x1),
    y1: Math.max(b.y0, b.y1),
  };
}

/** The default boxes for a piece: the ones read from its sprite, or its whole footprint. */
export function autoBoxes(id: string): CollisionBox[] {
  const def = catalog.pieces[id];
  if (!def) return [footprintBox([1, 1])];
  return def.boxes ?? [footprintBox(def.footprint)];
}

/** The boxes a piece collides with. `custom` says whether they were drawn by hand. */
export function boxesOf(cat: CollisionCat, id: string): { boxes: CollisionBox[]; custom: boolean } {
  const own = collision.table[collisionKey(cat, id)];
  if (own) return { boxes: own, custom: true };
  return { boxes: autoBoxes(id), custom: false };
}

/** The boxes in map grid space for a piece placed with its origin at gx, gy. */
export function placedBoxes(cat: CollisionCat, id: string, gx: number, gy: number): CollisionBox[] {
  return boxesOf(cat, id).boxes.map((b) => {
    const n = normBox(b);
    return { x0: gx + n.x0, y0: gy + n.y0, x1: gx + n.x1, y1: gy + n.y1 };
  });
}

function isBox(v: unknown): v is CollisionBox {
  if (!v || typeof v !== 'object') return false;
  const b = v as Record<string, unknown>;
  return ['x0', 'y0', 'x1', 'y1'].every((k) => typeof b[k] === 'number' && Number.isFinite(b[k]));
}

export function cleanTable(data: unknown): CollisionTable {
  const out: CollisionTable = {};
  if (!data || typeof data !== 'object') return out;
  for (const [key, list] of Object.entries(data as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    out[key] = list.filter(isBox).map(normBox);
  }
  return out;
}

export async function loadCollision(): Promise<void> {
  const urls = platform.server ? ['/__collision', '/assets/collision.json'] : ['/assets/collision.json'];
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      collision.table = cleanTable(await res.json());
      return;
    } catch {
      /* try the next source */
    }
  }
  collision.table = {};
}

export async function saveCollision(): Promise<boolean> {
  try {
    const res = await fetch('/__collision', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collision.table),
    });
    return res.ok;
  } catch {
    return false;
  }
}

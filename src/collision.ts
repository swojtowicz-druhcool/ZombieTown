import type { ObjCat } from './types';

/**
 * A collision box on the ground plane, in grid cells, measured from the piece's
 * origin cell (its back corner). x runs along the footprint's first axis, y along
 * the second. Boxes are stored for the unmirrored piece; a mirrored piece swaps x and y.
 */
export interface CollisionBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type CollisionCat = ObjCat | 'barricades';

/**
 * Keyed by `cat/name`. A missing key means the piece blocks its whole footprint.
 * An empty list means the piece has no collision at all.
 */
export type CollisionTable = Record<string, CollisionBox[]>;

export const COLLISION_CATS: CollisionCat[] = ['buildings', 'props', 'vehicles', 'camp', 'barricades'];

export const collision: { table: CollisionTable } = { table: {} };

export function collisionKey(cat: CollisionCat, name: string): string {
  return `${cat}/${name}`;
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

/** The boxes a piece collides with, unmirrored. `custom` says whether they were drawn or are the footprint default. */
export function boxesOf(cat: CollisionCat, name: string, fp: [number, number]): { boxes: CollisionBox[]; custom: boolean } {
  const own = collision.table[collisionKey(cat, name)];
  if (own) return { boxes: own, custom: true };
  return { boxes: [footprintBox(fp)], custom: false };
}

/** The boxes in map grid space for a piece placed at gx, gy. */
export function placedBoxes(
  cat: CollisionCat,
  name: string,
  fp: [number, number],
  gx: number,
  gy: number,
  flip = false,
): CollisionBox[] {
  return boxesOf(cat, name, fp).boxes.map((b) => {
    const n = normBox(b);
    return flip
      ? { x0: gx + n.y0, y0: gy + n.x0, x1: gx + n.y1, y1: gy + n.x1 }
      : { x0: gx + n.x0, y0: gy + n.y0, x1: gx + n.x1, y1: gy + n.y1 };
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
  for (const url of ['/__collision', '/assets/collision.json']) {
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

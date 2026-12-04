import { catalog, DEFAULT_TILESET, defaultGround, footprintOf, fullGround, pieceId } from './catalog';
import { placedBoxes, type CollisionBox } from './collision';
import type { Dir, MapObject, ObjCat, TownMap } from './types';

export function cellKey(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

export function blankMap(cols = 32, rows = 32, tileset: string = catalog.tileset): TownMap {
  return { version: 2, tileset, cols, rows, ground: {}, decals: [], objects: [] };
}

export function isTownMap(v: unknown): v is TownMap {
  if (!v || typeof v !== 'object') return false;
  const m = v as TownMap;
  return m.version === 2 && typeof m.cols === 'number' && typeof m.rows === 'number' && !!m.ground;
}

export function normalizeMap(m: TownMap): TownMap {
  m.tileset ??= DEFAULT_TILESET;
  m.ground ??= {};
  m.decals ??= [];
  m.objects ??= [];
  for (const o of m.objects) o.dir ??= 'N';
  for (const d of m.decals) d.dir ??= 'N';
  // Mixed ground tiles are retired: each becomes the full tile it mostly shows.
  for (const [key, id] of Object.entries(m.ground)) {
    const full = fullGround(id, m.tileset);
    if (full === id) continue;
    if (full === defaultGround(m.tileset)) delete m.ground[key];
    else m.ground[key] = full;
  }
  return m;
}

/** The ground piece id a cell shows. */
export function groundAt(map: TownMap, x: number, y: number): string {
  return map.ground[cellKey(x, y)] ?? defaultGround(map.tileset);
}

export function setGround(map: TownMap, x: number, y: number, id: string): void {
  if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return;
  if (id === defaultGround(map.tileset)) delete map.ground[cellKey(x, y)];
  else map.ground[cellKey(x, y)] = id;
}

export function objectId(o: Pick<MapObject, 'name' | 'dir'>): string {
  return pieceId(o.name, o.dir);
}

export interface MapIndex {
  /** Solid collision boxes in grid space. */
  boxes: CollisionBox[];
  /** Hazard boxes in grid space. No piece in the current tileset is one. */
  hazards: CollisionBox[];
  /** Cell key to the indexes of the solid boxes that touch it. */
  buckets: Map<string, number[]>;
  /** Water boxes in grid space, from the ground tiles. Wading is allowed but slow. */
  water: CollisionBox[];
  /** Cell key to the water boxes in that cell. */
  waterCells: Map<string, CollisionBox[]>;
}

function bucketBox(buckets: Map<string, number[]>, b: CollisionBox, index: number): void {
  // A box edge exactly on a grid line does not reach into the next cell.
  const x1 = Math.ceil(b.x1) - 1;
  const y1 = Math.ceil(b.y1) - 1;
  for (let x = Math.floor(b.x0); x <= Math.max(Math.floor(b.x0), x1); x++) {
    for (let y = Math.floor(b.y0); y <= Math.max(Math.floor(b.y0), y1); y++) {
      const k = cellKey(x, y);
      const list = buckets.get(k);
      if (list) list.push(index);
      else buckets.set(k, [index]);
    }
  }
}

export function indexMap(map: TownMap): MapIndex {
  const boxes: CollisionBox[] = [];
  for (const o of map.objects) boxes.push(...placedBoxes(o.cat, objectId(o), o.gx, o.gy));
  const buckets = new Map<string, number[]>();
  boxes.forEach((b, i) => {
    if (b.x1 - b.x0 > 0 && b.y1 - b.y0 > 0) bucketBox(buckets, b, i);
  });
  const water: CollisionBox[] = [];
  const waterCells = new Map<string, CollisionBox[]>();
  for (let x = 0; x < map.cols; x++) {
    for (let y = 0; y < map.rows; y++) {
      const wet = catalog.pieces[groundAt(map, x, y)]?.water;
      if (!wet?.length) continue;
      const placed = wet.map((b) => ({ x0: x + b.x0, y0: y + b.y0, x1: x + b.x1, y1: y + b.y1 }));
      water.push(...placed);
      waterCells.set(cellKey(x, y), placed);
    }
  }
  return { boxes, hazards: [], buckets, water, waterCells };
}

export function emptyIndex(): MapIndex {
  return { boxes: [], hazards: [], buckets: new Map(), water: [], waterCells: new Map() };
}

/** True when the grid point stands in water. */
export function inWater(index: MapIndex, gx: number, gy: number): boolean {
  const list = index.waterCells.get(cellKey(Math.floor(gx), Math.floor(gy)));
  return !!list && list.some((b) => gx >= b.x0 && gx < b.x1 && gy >= b.y0 && gy < b.y1);
}

/** True when a ground piece shows any water. */
export function isWaterGround(id: string): boolean {
  return !!catalog.pieces[id]?.water?.length;
}

/**
 * Make the map a square of `size` cells a side. Growing adds default ground; shrinking
 * drops whatever no longer fits.
 */
export function resizeMap(map: TownMap, size: number): void {
  map.cols = size;
  map.rows = size;
  for (const key of Object.keys(map.ground)) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    if (x >= size || y >= size) delete map.ground[key];
  }
  map.objects = map.objects.filter((o) => {
    const fp = footprintOf(o.name, o.dir);
    return o.gx + fp[0] <= size && o.gy + fp[1] <= size;
  });
  map.decals = map.decals.filter((d) => d.gx < size && d.gy < size);
}

/** True when the grid point stands in a hazard box. */
export function inHazard(index: MapIndex, gx: number, gy: number): boolean {
  return index.hazards.some((b) => gx >= b.x0 && gx < b.x1 && gy >= b.y0 && gy < b.y1);
}

/** Circle in grid space against the map edge and the solid collision boxes. */
export function fits(
  gx: number,
  gy: number,
  radius: number,
  index: MapIndex,
  cols: number,
  rows: number,
): boolean {
  if (gx - radius < 0 || gy - radius < 0 || gx + radius > cols || gy + radius > rows) return false;
  const r2 = radius * radius;
  for (let x = Math.floor(gx - radius); x <= Math.floor(gx + radius); x++) {
    for (let y = Math.floor(gy - radius); y <= Math.floor(gy + radius); y++) {
      const list = index.buckets.get(cellKey(x, y));
      if (!list) continue;
      for (const i of list) {
        const b = index.boxes[i];
        if (!b) continue;
        const cx = Math.max(b.x0, Math.min(gx, b.x1));
        const cy = Math.max(b.y0, Math.min(gy, b.y1));
        const dx = gx - cx;
        const dy = gy - cy;
        if (dx * dx + dy * dy < r2) return false;
      }
    }
  }
  return true;
}

export function footprintCells(name: string, dir: Dir, gx: number, gy: number): { x: number; y: number }[] {
  const fp = footprintOf(name, dir);
  const cells: { x: number; y: number }[] = [];
  for (let x = 0; x < fp[0]; x++) {
    for (let y = 0; y < fp[1]; y++) cells.push({ x: gx + x, y: gy + y });
  }
  return cells;
}

/** Index of the topmost object of `cat` (any category when left out) covering the cell, or -1. */
export function objectAt(map: TownMap, cx: number, cy: number, cat?: ObjCat): number {
  for (let i = map.objects.length - 1; i >= 0; i--) {
    const o = map.objects[i];
    if (!o || (cat && o.cat !== cat)) continue;
    const fp = footprintOf(o.name, o.dir);
    if (cx >= o.gx && cy >= o.gy && cx < o.gx + fp[0] && cy < o.gy + fp[1]) return i;
  }
  return -1;
}

/** Edges a wall piece stands on; '' for pieces that fill their cell. */
export function wallEdges(name: string, dir: Dir): string {
  return catalog.pieces[pieceId(name, dir)]?.edges ?? '';
}

function edgesClash(a: string, b: string): boolean {
  if (!a || !b) return true;
  return [...a].some((e) => b.includes(e));
}

/**
 * A piece fits when it stays on the map and its cells hold nothing else of its category.
 * Walls standing on different edges of one cell may share it, so corners can be built.
 * `ignore` is an object index to leave out, for re-placing an object over its own cells.
 */
export function placementOk(
  map: TownMap,
  cat: ObjCat,
  name: string,
  dir: Dir,
  gx: number,
  gy: number,
  ignore = -1,
): boolean {
  const cells = footprintCells(name, dir, gx, gy);
  if (cells.length === 0) return false;
  const edges = cat === 'walls' ? wallEdges(name, dir) : '';
  for (const c of cells) {
    if (c.x < 0 || c.y < 0 || c.x >= map.cols || c.y >= map.rows) return false;
  }
  for (let i = 0; i < map.objects.length; i++) {
    const o = map.objects[i];
    if (!o || i === ignore || o.cat !== cat) continue;
    const fp = footprintOf(o.name, o.dir);
    const hit = cells.some((c) => c.x >= o.gx && c.y >= o.gy && c.x < o.gx + fp[0] && c.y < o.gy + fp[1]);
    if (!hit) continue;
    if (cat === 'walls' && !edgesClash(edges, wallEdges(o.name, o.dir))) continue;
    return false;
  }
  return true;
}

import { catalog, footprintOf } from './catalog';
import type { ObjCat, TownMap, Wall } from './types';

export function blankMap(cols = 18, rows = 18): TownMap {
  const vertices: Record<string, string> = {};
  for (let x = 0; x <= cols; x++) {
    for (let y = 0; y <= rows; y++) vertices[`${x},${y}`] = 'grass';
  }
  for (let i = 0; i <= cols; i++) {
    vertices[`${i},6`] = 'sidewalk';
    vertices[`${i},7`] = 'asphalt';
    vertices[`${i},8`] = 'asphalt';
    vertices[`${i},9`] = 'asphalt';
    vertices[`${i},10`] = 'asphalt';
    vertices[`${i},11`] = 'sidewalk';
  }
  return { version: 1, cols, rows, vertices, marks: [], decals: [], objects: [], walls: [] };
}

export function isTownMap(v: unknown): v is TownMap {
  if (!v || typeof v !== 'object') return false;
  const m = v as TownMap;
  return m.version === 1 && typeof m.cols === 'number' && typeof m.rows === 'number' && !!m.vertices;
}

export function normalizeMap(m: TownMap): TownMap {
  m.marks ??= [];
  m.decals ??= [];
  m.objects ??= [];
  m.walls ??= [];
  for (const w of m.walls) w.gate ??= null;
  return m;
}

export function vert(map: TownMap, x: number, y: number): string {
  return map.vertices[`${x},${y}`] ?? 'grass';
}

/** Wang corner tile. Corners are n,e,s,w = vertices (x,y),(x+1,y),(x+1,y+1),(x,y+1). */
export function cellTile(n: string, e: string, s: string, w: string): string {
  const cs: Record<string, string> = { n, e, s, w };
  const ts = new Set([n, e, s, w]);
  if (ts.size === 1) return n;
  for (const [base, over] of catalog.pairs) {
    if (ts.size === 2 && ts.has(base) && ts.has(over)) {
      const suffix = ['n', 'e', 's', 'w'].filter((k) => cs[k] === over).join('');
      return `at_${base}_${over}_${suffix}`;
    }
  }
  return n;
}

export function groundTile(map: TownMap, x: number, y: number): string {
  return cellTile(vert(map, x, y), vert(map, x + 1, y), vert(map, x + 1, y + 1), vert(map, x, y + 1));
}

export function paintCell(map: TownMap, cx: number, cy: number, terrain: string): void {
  if (cx < 0 || cy < 0 || cx >= map.cols || cy >= map.rows) return;
  map.vertices[`${cx},${cy}`] = terrain;
  map.vertices[`${cx + 1},${cy}`] = terrain;
  map.vertices[`${cx + 1},${cy + 1}`] = terrain;
  map.vertices[`${cx},${cy + 1}`] = terrain;
}

export function wallKey(gx: number, gy: number): string {
  return `${gx},${gy}`;
}

export function wallSpriteName(map: TownMap, w: Wall): string {
  if (w.gate) return `${w.type}_gate_${w.gate}`;
  // The sand join pieces are a wider drawing than one stack. Filling the cell
  // between two posts swapped the middle for that larger sprite.
  if (w.type === 'sand') return 'sand_post';
  const occupied = new Set(map.walls.map((o) => wallKey(o.gx, o.gy)));
  const dirs: [string, number, number][] = [
    ['n', 0, -1],
    ['e', 1, 0],
    ['s', 0, 1],
    ['w', -1, 0],
  ];
  const mask = dirs
    .filter(([, dx, dy]) => occupied.has(wallKey(w.gx + dx, w.gy + dy)))
    .map(([k]) => k)
    .join('');
  return `${w.type}_${mask || 'post'}`;
}

export interface MapIndex {
  solid: Set<string>;
  spikes: Set<string>;
}

export function indexMap(map: TownMap): MapIndex {
  const solid = new Set<string>();
  const spikes = new Set<string>();
  for (const o of map.objects) {
    const fp = footprintOf(o.cat, o.name);
    const spike = o.cat === 'camp' && o.name === 'spikes';
    for (let x = 0; x < fp[0]; x++) {
      for (let y = 0; y < fp[1]; y++) {
        const k = wallKey(o.gx + x, o.gy + y);
        if (spike) spikes.add(k);
        else solid.add(k);
      }
    }
  }
  for (const w of map.walls) solid.add(wallKey(w.gx, w.gy));
  return { solid, spikes };
}

export function cellBlocks(solid: Set<string>, cols: number, rows: number, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= cols || y >= rows) return true;
  return solid.has(wallKey(x, y));
}

/** Circle in grid space against blocked cell squares (each cell is the iso diamond). */
export function fits(
  gx: number,
  gy: number,
  radius: number,
  solid: Set<string>,
  cols: number,
  rows: number,
): boolean {
  const minX = Math.floor(gx - radius);
  const maxX = Math.floor(gx + radius);
  const minY = Math.floor(gy - radius);
  const maxY = Math.floor(gy + radius);
  for (let x = minX; x <= maxX; x++) {
    for (let y = minY; y <= maxY; y++) {
      if (!cellBlocks(solid, cols, rows, x, y)) continue;
      const cx = Math.max(x, Math.min(gx, x + 1));
      const cy = Math.max(y, Math.min(gy, y + 1));
      const dx = gx - cx;
      const dy = gy - cy;
      if (dx * dx + dy * dy < radius * radius) return false;
    }
  }
  return true;
}

export function footprintCells(cat: ObjCat, name: string, gx: number, gy: number): { x: number; y: number }[] {
  const fp = footprintOf(cat, name);
  const cells: { x: number; y: number }[] = [];
  for (let x = 0; x < fp[0]; x++) {
    for (let y = 0; y < fp[1]; y++) cells.push({ x: gx + x, y: gy + y });
  }
  return cells;
}

export function growMap(map: TownMap, axis: 'col' | 'row'): void {
  if (axis === 'col') {
    const x = map.cols + 1;
    for (let y = 0; y <= map.rows; y++) {
      if (!map.vertices[`${x},${y}`]) map.vertices[`${x},${y}`] = 'grass';
    }
    map.cols += 1;
  } else {
    const y = map.rows + 1;
    for (let x = 0; x <= map.cols; x++) {
      if (!map.vertices[`${x},${y}`]) map.vertices[`${x},${y}`] = 'grass';
    }
    map.rows += 1;
  }
}

export function objectAt(map: TownMap, cx: number, cy: number, cat?: ObjCat): number {
  for (let i = map.objects.length - 1; i >= 0; i--) {
    const o = map.objects[i];
    if (!o || (cat && o.cat !== cat)) continue;
    const fp = footprintOf(o.cat, o.name);
    if (cx >= o.gx && cy >= o.gy && cx < o.gx + fp[0] && cy < o.gy + fp[1]) return i;
  }
  return -1;
}

export function placementOk(map: TownMap, cat: ObjCat, name: string, gx: number, gy: number): boolean {
  const cells = footprintCells(cat, name, gx, gy);
  if (cells.length === 0) return false;
  const walls = new Set(map.walls.map((w) => wallKey(w.gx, w.gy)));
  for (const c of cells) {
    if (c.x < 0 || c.y < 0 || c.x >= map.cols || c.y >= map.rows) return false;
    if (walls.has(wallKey(c.x, c.y))) return false;
    if (objectAt(map, c.x, c.y) >= 0) return false;
  }
  return true;
}

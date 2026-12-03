import { catalog, footprintOf, sprite } from './catalog';
import { placedBoxes, type CollisionBox } from './collision';
import { buildTileIndex, resolveGround, type CornerTerrains } from './terrain';
import type { ObjCat, TownMap, Wall } from './types';

export function blankMap(cols = 32, rows = 32): TownMap {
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

/** Wang corners n,e,s,w = vertices (x,y),(x+1,y),(x+1,y+1),(x,y+1). */
export function cellCorners(map: TownMap, x: number, y: number): CornerTerrains {
  return [vert(map, x, y), vert(map, x + 1, y), vert(map, x + 1, y + 1), vert(map, x, y + 1)];
}

export function groundTile(map: TownMap, x: number, y: number): string {
  return resolveGround(cellCorners(map, x, y), buildTileIndex(catalog.pairs, catalog.tiles)).id;
}

/** Paints the cell's four shared corners. Neighbours pick up the new edge on the next resolve. */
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
  /** Solid collision boxes in grid space. */
  boxes: CollisionBox[];
  /** Hazard boxes (spikes) in grid space. */
  hazards: CollisionBox[];
  /** Cell key to the indexes of the solid boxes that touch it. */
  buckets: Map<string, number[]>;
}

function bucketBox(buckets: Map<string, number[]>, b: CollisionBox, index: number): void {
  // A box edge exactly on a grid line does not reach into the next cell.
  const x1 = Math.ceil(b.x1) - 1;
  const y1 = Math.ceil(b.y1) - 1;
  for (let x = Math.floor(b.x0); x <= Math.max(Math.floor(b.x0), x1); x++) {
    for (let y = Math.floor(b.y0); y <= Math.max(Math.floor(b.y0), y1); y++) {
      const k = wallKey(x, y);
      const list = buckets.get(k);
      if (list) list.push(index);
      else buckets.set(k, [index]);
    }
  }
}

export function indexMap(map: TownMap): MapIndex {
  const boxes: CollisionBox[] = [];
  const hazards: CollisionBox[] = [];
  for (const o of map.objects) {
    const fp = sprite(o.cat, o.name)?.footprint ?? [1, 1];
    const placed = placedBoxes(o.cat, o.name, fp, o.gx, o.gy, o.flip);
    if (o.cat === 'camp' && o.name === 'spikes') hazards.push(...placed);
    else boxes.push(...placed);
  }
  for (const w of map.walls) {
    const name = wallSpriteName(map, w);
    const fp = catalog.walls[name]?.footprint ?? [1, 1];
    boxes.push(...placedBoxes('barricades', name, fp, w.gx, w.gy));
  }
  const buckets = new Map<string, number[]>();
  boxes.forEach((b, i) => {
    if (b.x1 - b.x0 > 0 && b.y1 - b.y0 > 0) bucketBox(buckets, b, i);
  });
  return { boxes, hazards, buckets };
}

export function emptyIndex(): MapIndex {
  return { boxes: [], hazards: [], buckets: new Map() };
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
      const list = index.buckets.get(wallKey(x, y));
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

export function footprintCells(cat: ObjCat, name: string, gx: number, gy: number, flip = false): { x: number; y: number }[] {
  const fp = footprintOf(cat, name, flip);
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
    const fp = footprintOf(o.cat, o.name, o.flip);
    if (cx >= o.gx && cy >= o.gy && cx < o.gx + fp[0] && cy < o.gy + fp[1]) return i;
  }
  return -1;
}

/** `ignore` is an object index to leave out, for re-placing an object over its own cells. */
export function placementOk(
  map: TownMap,
  cat: ObjCat,
  name: string,
  gx: number,
  gy: number,
  flip = false,
  ignore = -1,
): boolean {
  const cells = footprintCells(cat, name, gx, gy, flip);
  if (cells.length === 0) return false;
  const walls = new Set(map.walls.map((w) => wallKey(w.gx, w.gy)));
  for (const c of cells) {
    if (c.x < 0 || c.y < 0 || c.x >= map.cols || c.y >= map.rows) return false;
    if (walls.has(wallKey(c.x, c.y))) return false;
    const hit = objectAt(map, c.x, c.y);
    if (hit >= 0 && hit !== ignore) return false;
  }
  return true;
}

import { catalog, pieceId } from './catalog';
import { blankMap, cellKey, placementOk, setGround, wallEdges } from './mapdata';
import type { Dir, ObjCat, TownMap } from './types';

export const MAP_SIZE = 32;

export const MAP_KINDS = [
  { id: 'town', label: 'Town' },
  { id: 'city', label: 'City' },
  { id: 'main-street', label: 'Main street' },
  { id: 'park', label: 'Park' },
] as const;

export type MapKind = (typeof MAP_KINDS)[number]['id'];

export function isMapKind(value: string): value is MapKind {
  return MAP_KINDS.some((kind) => kind.id === value);
}

/**
 * Facing that puts an edge piece on each cell edge. Walls and road lines in this tileset
 * turn clockwise: N stands on the east edge (x = 1), E on south (y = 1), S on west, W on north.
 */
const EDGE_DIR: Record<string, Dir> = { e: 'N', s: 'E', w: 'S', n: 'W' };

interface Road {
  /** First row (along x) or column (along y) of the road. */
  at: number;
  width: number;
}

interface Theme {
  /** Paving pieces for open ground, picked at random; the first is the most common. */
  paving: string[];
  alongX: Road[];
  alongY: Road[];
  buildings: number;
  /** Wall families buildings are drawn from. */
  walls: string[];
  cars: number;
  props: number;
  lamps: boolean;
  trees: number;
  weeds: number;
  splats: number;
}

function themeFor(kind: MapKind): Theme {
  if (kind === 'city') {
    return {
      paving: ['Ground A1', 'Ground A2', 'Ground A3', 'Ground A4'],
      alongX: [{ at: 4, width: 3 }, { at: 15, width: 5 }, { at: 26, width: 3 }],
      alongY: [{ at: 4, width: 3 }, { at: 16, width: 3 }, { at: 26, width: 3 }],
      buildings: 10,
      walls: ['A', 'B', 'D'],
      cars: 12,
      props: 26,
      lamps: true,
      trees: 2,
      weeds: 14,
      splats: 22,
    };
  }
  if (kind === 'main-street') {
    return {
      paving: ['Ground A1', 'Ground A5', 'Ground A6', 'Ground A7'],
      alongX: [{ at: 14, width: 5 }],
      alongY: [{ at: 7, width: 3 }, { at: 23, width: 3 }],
      buildings: 9,
      walls: ['A', 'D'],
      cars: 9,
      props: 22,
      lamps: true,
      trees: 4,
      weeds: 18,
      splats: 16,
    };
  }
  if (kind === 'park') {
    return {
      paving: ['Ground E1', 'Ground E1', 'Ground A7', 'Ground D1'],
      alongX: [{ at: 24, width: 3 }],
      alongY: [{ at: 6, width: 3 }],
      buildings: 3,
      walls: ['B'],
      cars: 4,
      props: 12,
      lamps: true,
      trees: 18,
      weeds: 60,
      splats: 14,
    };
  }
  return {
    paving: ['Ground A1', 'Ground A2', 'Ground A6', 'Ground E1'],
    alongX: [{ at: 9, width: 3 }, { at: 22, width: 3 }],
    alongY: [{ at: 15, width: 3 }],
    buildings: 8,
    walls: ['A', 'B', 'D'],
    cars: 7,
    props: 18,
    lamps: true,
    trees: 6,
    weeds: 26,
    splats: 14,
  };
}

export function generateMap(kind: MapKind, seed = 1): TownMap {
  const map = blankMap(MAP_SIZE, MAP_SIZE);
  const rand = mulberry32(seed);
  const theme = themeFor(kind);
  const roads = new Set<string>();
  const taken = new Set<string>();

  for (let x = 0; x < map.cols; x++) {
    for (let y = 0; y < map.rows; y++) {
      const k = rand();
      const name = k < 0.6 ? theme.paving[0] : theme.paving[1 + Math.floor(rand() * (theme.paving.length - 1))];
      setGround(map, x, y, pieceId(name ?? 'Ground A1', randomDir(rand)));
    }
  }
  const alongX = new Set<string>();
  const alongY = new Set<string>();
  for (const road of theme.alongX) paintRoad(map, alongX, road, 'x');
  for (const road of theme.alongY) paintRoad(map, alongY, road, 'y');
  // Where roads cross, the lines stop: plain asphalt.
  for (const key of alongX) {
    if (!alongY.has(key)) continue;
    const [x, y] = key.split(',').map(Number) as [number, number];
    setGround(map, x, y, pieceId('Ground B1', 'N'));
  }
  for (const key of [...alongX, ...alongY]) roads.add(key);

  // Keep the middle open: the player starts there.
  const mid = Math.floor(MAP_SIZE / 2);
  for (let x = mid - 2; x <= mid + 1; x++) for (let y = mid - 2; y <= mid + 1; y++) taken.add(cellKey(x, y));

  placeBuildings(map, roads, taken, theme, rand);
  placeCars(map, roads, taken, theme, rand);
  if (theme.lamps) placeLamps(map, roads, taken, theme, rand);
  placeScatter(map, roads, taken, 'props', catalog.bases.props.filter((b) => b.startsWith('Object')), theme.props, rand);
  placeScatter(map, roads, taken, 'flora', ['Tree A1'], theme.trees, rand);
  placeScatter(map, roads, taken, 'flora', floraOf(/^Flora [ABE]\d+$/), theme.weeds, rand, true);
  placeSplats(map, theme, rand);
  return map;
}

function floraOf(re: RegExp): string[] {
  return catalog.bases.flora.filter((b) => re.test(b));
}

function randomDir(rand: () => number): Dir {
  return (['N', 'E', 'S', 'W'] as const)[Math.floor(rand() * 4)] ?? 'N';
}

/**
 * Asphalt with an edge line on each side and a centre line down the middle row.
 * A road along x runs through rows `at`.., along y through columns.
 */
function paintRoad(map: TownMap, roads: Set<string>, road: Road, axis: 'x' | 'y'): void {
  const len = axis === 'x' ? map.cols : map.rows;
  const centre = road.width % 2 === 1 ? road.at + (road.width - 1) / 2 : -1;
  for (let i = 0; i < len; i++) {
    for (let j = road.at; j < road.at + road.width; j++) {
      const [x, y] = axis === 'x' ? [i, j] : [j, i];
      if (x >= map.cols || y >= map.rows) continue;
      let id = pieceId('Ground B1', 'N');
      // Line pieces: an edge line on the first and last lane, a double yellow in the middle.
      if (j === road.at) id = pieceId('Ground B4', EDGE_DIR[axis === 'x' ? 'n' : 'w'] ?? 'N');
      else if (j === road.at + road.width - 1) id = pieceId('Ground B4', EDGE_DIR[axis === 'x' ? 's' : 'e'] ?? 'N');
      else if (j === centre) id = pieceId(road.width >= 5 ? 'Ground B2' : 'Ground B7', axis === 'x' ? 'E' : 'N');
      setGround(map, x, y, id);
      roads.add(cellKey(x, y));
    }
  }
}

function free(map: TownMap, roads: Set<string>, taken: Set<string>, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < map.cols && y < map.rows && !roads.has(cellKey(x, y)) && !taken.has(cellKey(x, y));
}

/** Wall pieces of one family that stand on exactly these edges. */
function wallsFor(family: string, edges: string): string[] {
  const re = new RegExp(`^Wall ${family}\\d+$`);
  const out: string[] = [];
  for (const base of catalog.bases.walls) {
    if (!re.test(base)) continue;
    for (const dir of ['N', 'E', 'S', 'W'] as const) {
      if (wallEdges(base, dir) === edges) out.push(pieceId(base, dir));
    }
  }
  return out;
}

function addPiece(map: TownMap, cat: ObjCat, id: string, gx: number, gy: number): boolean {
  const name = id.slice(0, -2);
  const dir = id.slice(-1) as Dir;
  if (!catalog.pieces[id] || !placementOk(map, cat, name, dir, gx, gy)) return false;
  map.objects.push({ cat, name, dir, gx, gy });
  return true;
}

/**
 * Open-roofed ruins: a floor, walls on the outer edges of the rim cells, and a gap or two
 * for a doorway so nothing gets shut in.
 */
function placeBuildings(map: TownMap, roads: Set<string>, taken: Set<string>, theme: Theme, rand: () => number): void {
  let placed = 0;
  for (let attempt = 0; attempt < 400 && placed < theme.buildings; attempt++) {
    const w = 3 + Math.floor(rand() * 4);
    const h = 3 + Math.floor(rand() * 4);
    const x0 = Math.floor(rand() * (map.cols - w));
    const y0 = Math.floor(rand() * (map.rows - h));
    let ok = true;
    // One cell of open ground all round, so the sidewalk and alleys stay walkable.
    for (let x = x0 - 1; x <= x0 + w && ok; x++) {
      for (let y = y0 - 1; y <= y0 + h && ok; y++) {
        if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) continue;
        if (!free(map, roads, taken, x, y)) ok = false;
      }
    }
    if (!ok) continue;
    const family = theme.walls[Math.floor(rand() * theme.walls.length)] ?? 'A';
    const plain: Record<string, string[]> = {};
    for (const e of ['n', 'e', 's', 'w']) plain[e] = wallsFor(family, e);
    if (Object.values(plain).some((list) => list.length === 0)) continue;
    // Each side mostly uses one piece, with others mixed in for windows and damage.
    const main: Record<string, string> = {};
    for (const e of Object.keys(plain)) main[e] = pick(plain[e] ?? [], rand);
    const floor = pick(['Ground C1', 'Ground D1', 'Ground A3', 'Ground A4'], rand);
    const floorDir = randomDir(rand);
    const rim: { x: number; y: number; edges: string }[] = [];
    for (let x = x0; x < x0 + w; x++) {
      for (let y = y0; y < y0 + h; y++) {
        setGround(map, x, y, pieceId(floor, floorDir));
        taken.add(cellKey(x, y));
        const edges = `${y === y0 ? 'n' : ''}${x === x0 + w - 1 ? 'e' : ''}${y === y0 + h - 1 ? 's' : ''}${x === x0 ? 'w' : ''}`;
        if (edges) rim.push({ x, y, edges });
      }
    }
    for (let x = x0 - 1; x <= x0 + w; x++) {
      taken.add(cellKey(x, y0 - 1));
      taken.add(cellKey(x, y0 + h));
    }
    for (let y = y0 - 1; y <= y0 + h; y++) {
      taken.add(cellKey(x0 - 1, y));
      taken.add(cellKey(x0 + w, y));
    }
    const sides = rim.filter((c) => c.edges.length === 1);
    const doors = new Set<number>();
    const doorCount = 1 + (rand() < 0.5 ? 1 : 0);
    for (let i = 0; i < doorCount && sides.length; i++) doors.add(Math.floor(rand() * sides.length));
    sides.forEach((c, i) => {
      if (doors.has(i)) c.edges = '';
    });
    for (const c of rim) {
      if (!c.edges) continue;
      if (c.edges.length === 2) {
        const corner = wallsFor(family, c.edges);
        if (corner.length && addPiece(map, 'walls', pick(corner, rand), c.x, c.y)) continue;
        for (const e of c.edges) addPiece(map, 'walls', main[e] ?? '', c.x, c.y);
        continue;
      }
      const list = plain[c.edges] ?? [];
      const id = rand() < 0.7 ? main[c.edges] : pick(list, rand);
      addPiece(map, 'walls', id ?? '', c.x, c.y);
      if (rand() < 0.12) {
        const ivy = floraOf(/^Flora [DG]\d+$/);
        addPiece(map, 'flora', pieceId(pick(ivy, rand), EDGE_DIR[c.edges] ?? 'N'), c.x, c.y);
      }
    }
    placed++;
  }
}

/** Wrecks parked in the road, lengthwise. Cars cover 2 x 2 cells. */
function placeCars(map: TownMap, roads: Set<string>, taken: Set<string>, theme: Theme, rand: () => number): void {
  const cars = catalog.bases.vehicles;
  if (!cars.length) return;
  let placed = 0;
  for (let attempt = 0; attempt < 300 && placed < theme.cars; attempt++) {
    const x = Math.floor(rand() * (map.cols - 1));
    const y = Math.floor(rand() * (map.rows - 1));
    const cells = [cellKey(x, y), cellKey(x + 1, y), cellKey(x, y + 1), cellKey(x + 1, y + 1)];
    if (!cells.every((k) => roads.has(k) && !taken.has(k))) continue;
    const alongX = roads.has(cellKey(x - 1, y)) && roads.has(cellKey(x + 2, y));
    const name = pick(cars, rand);
    // Models differ in which facings run along x, so read it off each facing's collision.
    const lengthwise = (['N', 'E', 'S', 'W'] as const).filter((d) => {
      const b = catalog.pieces[pieceId(name, d)]?.boxes[0];
      if (!b) return false;
      const along = b.x1 - b.x0 > b.y1 - b.y0;
      return along === alongX;
    });
    const dirs: Dir[] = lengthwise.length ? lengthwise : ['N', 'E', 'S', 'W'];
    if (addPiece(map, 'vehicles', pieceId(name, pick(dirs, rand)), x, y)) {
      for (const k of cells) taken.add(k);
      placed++;
    }
  }
}

/** Street lamps along the roadside, every few cells. */
function placeLamps(map: TownMap, roads: Set<string>, taken: Set<string>, theme: Theme, rand: () => number): void {
  for (const road of theme.alongX) {
    for (let x = 2; x < map.cols; x += 6) {
      for (const y of [road.at - 1, road.at + road.width]) {
        if (free(map, roads, taken, x, y) && addPiece(map, 'props', pieceId(pick(['StreetLamp 1', 'StreetLamp 2'], rand), y < road.at ? 'W' : 'E'), x, y)) taken.add(cellKey(x, y));
      }
    }
  }
  for (const road of theme.alongY) {
    for (let y = 2; y < map.rows; y += 6) {
      for (const x of [road.at - 1, road.at + road.width]) {
        if (free(map, roads, taken, x, y) && addPiece(map, 'props', pieceId(pick(['StreetLamp 1', 'StreetLamp 2'], rand), x < road.at ? 'S' : 'N'), x, y)) taken.add(cellKey(x, y));
      }
    }
  }
}

function placeScatter(
  map: TownMap,
  roads: Set<string>,
  taken: Set<string>,
  cat: ObjCat,
  names: string[],
  count: number,
  rand: () => number,
  passable = false,
): void {
  if (!names.length) return;
  let placed = 0;
  for (let attempt = 0; attempt < count * 20 && placed < count; attempt++) {
    const x = Math.floor(rand() * map.cols);
    const y = Math.floor(rand() * map.rows);
    // Weeds don't block, so they may grow anywhere off the road.
    const open = passable ? !roads.has(cellKey(x, y)) : free(map, roads, taken, x, y);
    if (!open) continue;
    if (addPiece(map, cat, pieceId(pick(names, rand), randomDir(rand)), x, y)) {
      if (!passable) taken.add(cellKey(x, y));
      placed++;
    }
  }
}

function placeSplats(map: TownMap, theme: Theme, rand: () => number): void {
  const names = catalog.bases.decals;
  if (!names.length) return;
  for (let i = 0; i < theme.splats; i++) {
    map.decals.push({
      name: pick(names, rand),
      dir: randomDir(rand),
      gx: Math.round(rand() * (map.cols - 1) * 10) / 10,
      gy: Math.round(rand() * (map.rows - 1) * 10) / 10,
    });
  }
}

function pick<T>(items: readonly T[], rand: () => number): T {
  return items[Math.floor(rand() * items.length)] as T;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

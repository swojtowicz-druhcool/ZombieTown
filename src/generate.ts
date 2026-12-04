import { catalog, footprintOf, pieceId, type TilesetId } from './catalog';
import { blankMap, cellKey, placementOk, setGround, wallEdges } from './mapdata';
import { fixShores } from './shore';
import type { DensityKey, Dir, GenSettings, ObjCat, TownMap } from './types';

/** Cells per side of a new map, and the size the map types' layouts were drawn for. */
export const MAP_SIZE = 32;
export const MIN_MAP_SIZE = 16;
export const MAX_MAP_SIZE = 96;

/** The density sliders, in editor order. Water is a share of the map; the rest scale the map type's usual amount. */
export const DENSITIES: { key: DensityKey; label: string; max: number; step: number }[] = [
  { key: 'buildings', label: 'Buildings', max: 3, step: 0.05 },
  { key: 'barricades', label: 'Barricades', max: 3, step: 0.05 },
  { key: 'vehicles', label: 'Vehicles', max: 3, step: 0.05 },
  { key: 'props', label: 'Props', max: 3, step: 0.05 },
  { key: 'trees', label: 'Trees', max: 3, step: 0.05 },
  { key: 'plants', label: 'Plants', max: 3, step: 0.05 },
  { key: 'splats', label: 'Blood', max: 3, step: 0.05 },
  { key: 'water', label: 'Water', max: 0.4, step: 0.01 },
];

/** Map types a new level can be, grouped by the tileset they're built from. */
export const MAP_KINDS = [
  { id: 'town', label: 'Town', tileset: 'zombiecity1' },
  { id: 'city', label: 'City', tileset: 'zombiecity1' },
  { id: 'main-street', label: 'Main street', tileset: 'zombiecity1' },
  { id: 'park', label: 'Park', tileset: 'zombiecity1' },
  { id: 'farm', label: 'Farm', tileset: 'zombierural1' },
  { id: 'woods', label: 'Woods', tileset: 'zombierural1' },
] as const satisfies readonly { id: string; label: string; tileset: TilesetId }[];

export type MapKind = (typeof MAP_KINDS)[number]['id'];

export function isMapKind(value: string): value is MapKind {
  return MAP_KINDS.some((kind) => kind.id === value);
}

/** The tileset a map type is built from. Load it with useTileset before generateMap. */
export function tilesetOf(kind: MapKind): TilesetId {
  return MAP_KINDS.find((k) => k.id === kind)?.tileset ?? 'zombiecity1';
}

/**
 * Facing that puts a city edge piece on each cell edge. City walls and road lines turn
 * clockwise: N stands on the east edge (x = 1), E on south (y = 1), S on west, W on north.
 */
const EDGE_DIR: Record<string, Dir> = { e: 'N', s: 'E', w: 'S', n: 'W' };

/**
 * How a road is surfaced. `city`: asphalt with edge lines and a centre line. `country`: worn
 * asphalt with a dashed yellow centre. `dirt`: a mud track.
 */
type RoadStyle = 'city' | 'country' | 'dirt';

interface Road {
  /** First row (along x) or column (along y) of the road. */
  at: number;
  width: number;
  style?: RoadStyle;
}

interface Theme {
  /** Ground for open cells, picked at random; the first is the most common. */
  paving: string[];
  /** How much of the open ground is the first paving piece. */
  mainShare?: number;
  /**
   * Blobs of other ground over the paving, for ground that isn't one terrain: bare dirt in
   * grass. Patches come out in clumps, so the drawn edges between terrains read as banks
   * rather than speckle. `share` is the part of the map they cover.
   */
  patches?: { names: string[]; share: number };
  roadStyle: RoadStyle;
  alongX: Road[];
  alongY: Road[];
  buildings: number;
  /** Wall families buildings are drawn from, like "Wall A". */
  walls: string[];
  /** Ground pieces for building floors. */
  floors: string[];
  /** Plants that cling to a wall's face. */
  ivy: RegExp;
  cars: number;
  props: number;
  lamps: boolean;
  /** Tree pieces, and how many. */
  treeNames: RegExp;
  trees: number;
  weeds: number;
  splats: number;
  /** Short fence runs thrown across the way. */
  barricades: number;
  /** Share of the map under ponds. */
  water: number;
  /** Fenced fields: a fence family, how many, and the ground inside. */
  fields?: { fence: string; count: number; soil: string[] };
  /** Big landmarks (silo, water tower) and how many. */
  landmarks?: { names: string[]; count: number };
  /** Clusters of rock that block the way. */
  cliffs?: number;
  /** A railway: a column of track along y. */
  rails?: number;
}

const CITY_BASE = {
  roadStyle: 'city' as const,
  barricades: 4,
  water: 0,
  floors: ['Ground C1', 'Ground D1', 'Ground A3', 'Ground A4'],
  ivy: /^Flora [DG]\d+$/,
  lamps: true,
  treeNames: /^Tree A1$/,
};

const RURAL_BASE = {
  roadStyle: 'country' as const,
  barricades: 3,
  floors: ['Ground D1', 'Ground D2', 'Ground D3', 'Ground C1'],
  ivy: /^Flora D[1-9]$/,
  lamps: false,
  treeNames: /^Tree [ABC]\d+$/,
  splats: 0,
};

function themeFor(kind: MapKind): Theme {
  switch (kind) {
    case 'city':
      return {
        ...CITY_BASE,
        paving: ['Ground A1', 'Ground A2', 'Ground A3', 'Ground A4'],
        alongX: [{ at: 4, width: 3 }, { at: 15, width: 5 }, { at: 26, width: 3 }],
        alongY: [{ at: 4, width: 3 }, { at: 16, width: 3 }, { at: 26, width: 3 }],
        buildings: 10,
        walls: ['Wall A', 'Wall B', 'Wall D'],
        cars: 12,
        props: 26,
        trees: 2,
        weeds: 14,
        splats: 22,
      };
    case 'main-street':
      return {
        ...CITY_BASE,
        paving: ['Ground A1', 'Ground A5', 'Ground A6', 'Ground A7'],
        alongX: [{ at: 14, width: 5 }],
        alongY: [{ at: 7, width: 3 }, { at: 23, width: 3 }],
        buildings: 9,
        walls: ['Wall A', 'Wall D'],
        cars: 9,
        props: 22,
        trees: 4,
        weeds: 18,
        splats: 16,
      };
    case 'park':
      return {
        ...CITY_BASE,
        paving: ['Ground E1', 'Ground E1', 'Ground A7', 'Ground D1'],
        alongX: [{ at: 24, width: 3 }],
        alongY: [{ at: 6, width: 3 }],
        buildings: 3,
        walls: ['Wall B'],
        cars: 4,
        props: 12,
        trees: 18,
        weeds: 60,
        splats: 14,
        water: 0.06,
      };
    case 'farm':
      return {
        ...RURAL_BASE,
        paving: ['Ground G1'],
        patches: { names: ['Ground E8', 'Ground E1'], share: 0.14 },
        alongX: [{ at: 21, width: 3 }],
        alongY: [{ at: 9, width: 2, style: 'dirt' }],
        buildings: 4,
        walls: ['Wall C', 'Wall D', 'Wall E'],
        cars: 4,
        props: 22,
        trees: 10,
        weeds: 50,
        water: 0.04,
        fields: { fence: 'Fence A', count: 3, soil: ['Ground E8', 'Ground E8', 'Ground E1', 'Ground C1'] },
        landmarks: { names: ['Silo', 'WaterTower', 'Windmill'], count: 3 },
        rails: 28,
      };
    case 'woods':
      return {
        ...RURAL_BASE,
        paving: ['Ground G1'],
        patches: { names: ['Ground E8', 'Ground E8', 'Ground C2', 'Ground E1'], share: 0.2 },
        alongX: [{ at: 7, width: 2, style: 'dirt' }],
        alongY: [{ at: 22, width: 3 }],
        buildings: 3,
        walls: ['Wall A', 'Wall B'],
        cars: 3,
        props: 14,
        trees: 34,
        weeds: 70,
        water: 0.08,
        cliffs: 6,
      };
    default:
      return {
        ...CITY_BASE,
        paving: ['Ground A1', 'Ground A2', 'Ground A6', 'Ground E1'],
        alongX: [{ at: 9, width: 3 }, { at: 22, width: 3 }],
        alongY: [{ at: 15, width: 3 }],
        buildings: 8,
        walls: ['Wall A', 'Wall B', 'Wall D'],
        cars: 7,
        props: 18,
        trees: 6,
        weeds: 26,
        splats: 14,
      };
  }
}

/** The usual settings for a map type: its own amounts of everything, at the standard size. */
export function defaultSettings(kind: MapKind): GenSettings {
  const water = themeFor(kind).water;
  return {
    kind,
    size: MAP_SIZE,
    density: { buildings: 1, barricades: 1, vehicles: 1, props: 1, trees: 1, plants: 1, splats: 1, water },
  };
}

export function clampSize(size: number): number {
  return Math.max(MIN_MAP_SIZE, Math.min(MAX_MAP_SIZE, Math.round(size) || MAP_SIZE));
}

/**
 * A new map of this type. The catalog must hold the type's tileset (see tilesetOf).
 * `opts` changes the size and how much of each thing is placed; left out, the type's usual map.
 */
export function generateMap(kind: MapKind, seed = 1, opts: Partial<Omit<GenSettings, 'kind'>> = {}): TownMap {
  const base = defaultSettings(kind);
  const size = clampSize(opts.size ?? base.size);
  const density = { ...base.density, ...opts.density };
  const map = blankMap(size, size, tilesetOf(kind));
  map.gen = { kind, size, density };
  const rand = mulberry32(seed);
  const scale = size / MAP_SIZE;
  // Counts grow with the map's area, road positions with its side.
  const area = scale * scale;
  const count = (n: number, key: DensityKey) => Math.round(n * area * (density[key] ?? 1));
  const pos = (at: number) => Math.round(at * scale);
  const def = themeFor(kind);
  const theme: Theme = {
    ...def,
    alongX: def.alongX.map((r) => ({ ...r, at: pos(r.at) })),
    alongY: def.alongY.map((r) => ({ ...r, at: pos(r.at) })),
    buildings: count(def.buildings, 'buildings'),
    cars: count(def.cars, 'vehicles'),
    props: count(def.props, 'props'),
    trees: count(def.trees, 'trees'),
    weeds: count(def.weeds, 'plants'),
    splats: count(def.splats, 'splats'),
    barricades: count(def.barricades, 'barricades'),
    water: Math.max(0, density.water ?? def.water),
    fields: def.fields && { ...def.fields, count: count(def.fields.count, 'buildings') },
    landmarks: def.landmarks && { ...def.landmarks, count: count(def.landmarks.count, 'props') },
    cliffs: def.cliffs && count(def.cliffs, 'barricades'),
    rails: def.rails && pos(def.rails),
  };
  const roads = new Set<string>();
  const taken = new Set<string>();

  for (let x = 0; x < map.cols; x++) {
    for (let y = 0; y < map.rows; y++) {
      const k = rand();
      const name = k < (theme.mainShare ?? 0.6) ? theme.paving[0] : theme.paving[1 + Math.floor(rand() * (theme.paving.length - 1))];
      setGround(map, x, y, pieceId(name ?? theme.paving[0] ?? 'Ground A1', randomDir(rand)));
    }
  }
  if (theme.patches) placePatches(map, theme.patches, rand);
  const alongX = new Set<string>();
  const alongY = new Set<string>();
  for (const road of theme.alongX) paintRoad(map, alongX, road, 'x', road.style ?? theme.roadStyle, rand);
  for (const road of theme.alongY) paintRoad(map, alongY, road, 'y', road.style ?? theme.roadStyle, rand);
  // Where roads cross, the lines stop: plain surface.
  for (const key of alongX) {
    if (!alongY.has(key)) continue;
    const [x, y] = key.split(',').map(Number) as [number, number];
    const style = theme.roadStyle;
    setGround(map, x, y, pieceId(style === 'dirt' ? 'Ground E1' : 'Ground B1', 'N'));
  }
  for (const key of [...alongX, ...alongY]) roads.add(key);

  // Keep the middle open: the player starts there.
  const mid = Math.floor(size / 2);
  for (let x = mid - 2; x <= mid + 1; x++) for (let y = mid - 2; y <= mid + 1; y++) taken.add(cellKey(x, y));

  if (theme.rails) placeRails(map, roads, taken, theme.rails, rand);
  const wet = placePonds(map, roads, taken, theme.water, rand);
  placeBuildings(map, roads, taken, theme, rand);
  if (theme.fields) placeFields(map, roads, taken, theme.fields, rand);
  if (theme.landmarks) placeScatter(map, roads, taken, 'props', theme.landmarks.names, theme.landmarks.count, rand);
  if (theme.cliffs) placeCliffs(map, roads, taken, theme.cliffs, rand);
  placeBarricades(map, taken, theme.barricades, rand);
  placeCars(map, roads, taken, theme, rand);
  if (theme.lamps) placeLamps(map, roads, taken, theme, rand);
  placeScatter(map, roads, taken, 'props', catalog.bases.props.filter((b) => /^Object\d+$/.test(b)), theme.props, rand);
  placeScatter(map, roads, taken, 'flora', catalog.bases.flora.filter((b) => theme.treeNames.test(b)), theme.trees, rand);
  placeScatter(map, roads, taken, 'flora', floraOf(/^Flora [ABE]\d+$/), theme.weeds, rand, wet);
  placeSplats(map, theme, rand, wet);
  return map;
}

function floraOf(re: RegExp): string[] {
  return catalog.bases.flora.filter((b) => re.test(b));
}

function randomDir(rand: () => number): Dir {
  return (['N', 'E', 'S', 'W'] as const)[Math.floor(rand() * 4)] ?? 'N';
}

/** Smooth random values in 0..1 over the map, in blobs about `scale` cells across. */
function blobField(cols: number, rows: number, scale: number, rand: () => number): number[] {
  const gw = Math.ceil(cols / scale) + 2;
  const gh = Math.ceil(rows / scale) + 2;
  const grid = Array.from({ length: gw * gh }, () => rand());
  const ease = (k: number) => k * k * (3 - 2 * k);
  const out: number[] = [];
  for (let x = 0; x < cols; x++) {
    for (let y = 0; y < rows; y++) {
      const fx = x / scale;
      const fy = y / scale;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const u = ease(fx - ix);
      const v = ease(fy - iy);
      const at = (i: number, j: number) => grid[j * gw + i] ?? 0;
      const top = at(ix, iy) * (1 - u) + at(ix + 1, iy) * u;
      const bottom = at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u;
      out.push(top * (1 - v) + bottom * v);
    }
  }
  return out;
}

/** Clumps of other ground over the paving, covering about `share` of the map. */
function placePatches(map: TownMap, patches: NonNullable<Theme['patches']>, rand: () => number): void {
  if (!patches.names.length || patches.share <= 0) return;
  const where = blobField(map.cols, map.rows, 4, rand);
  // By rank, so each name gets an even share of the patches.
  const mix = blobField(map.cols, map.rows, 7, rand);
  const order = [...mix].sort((a, b) => a - b);
  const which = mix.map((v) => order.indexOf(v) / mix.length);
  const cut = [...where].sort((a, b) => a - b)[Math.floor((1 - patches.share) * where.length)] ?? 1;
  let i = 0;
  for (let x = 0; x < map.cols; x++) {
    for (let y = 0; y < map.rows; y++, i++) {
      if ((where[i] ?? 0) < cut) continue;
      const k = Math.min(patches.names.length - 1, Math.floor((which[i] ?? 0) * patches.names.length));
      setGround(map, x, y, pieceId(patches.names[k]!, randomDir(rand)));
    }
  }
}

/** A road along x runs through rows `at`.., along y through columns. */
function paintRoad(map: TownMap, roads: Set<string>, road: Road, axis: 'x' | 'y', style: RoadStyle, rand: () => number): void {
  const len = axis === 'x' ? map.cols : map.rows;
  const centre = road.width % 2 === 1 ? road.at + (road.width - 1) / 2 : -1;
  for (let i = 0; i < len; i++) {
    for (let j = road.at; j < road.at + road.width; j++) {
      const [x, y] = axis === 'x' ? [i, j] : [j, i];
      if (x >= map.cols || y >= map.rows) continue;
      let id = pieceId('Ground B1', 'N');
      if (style === 'city') {
        // An edge line on the first and last lane, a double yellow in the middle.
        if (j === road.at) id = pieceId('Ground B4', EDGE_DIR[axis === 'x' ? 'n' : 'w'] ?? 'N');
        else if (j === road.at + road.width - 1) id = pieceId('Ground B4', EDGE_DIR[axis === 'x' ? 's' : 'e'] ?? 'N');
        else if (j === centre) id = pieceId(road.width >= 5 ? 'Ground B2' : 'Ground B7', axis === 'x' ? 'E' : 'N');
      } else if (style === 'country') {
        // Plain asphalt with a dashed centre line every other cell; the verge is drawn.
        if (j === centre && i % 2 === 0) id = pieceId('Ground B14', axis === 'x' ? 'E' : 'N');
      } else {
        id = pieceId('Ground E1', randomDir(rand));
      }
      setGround(map, x, y, id);
      roads.add(cellKey(x, y));
    }
  }
}

function free(map: TownMap, roads: Set<string>, taken: Set<string>, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < map.cols && y < map.rows && !roads.has(cellKey(x, y)) && !taken.has(cellKey(x, y));
}

/** Edge pieces of one family ("Wall A", "Fence A") that stand on exactly these edges. */
function wallsFor(family: string, edges: string): string[] {
  const re = new RegExp(`^${family}\\d+$`);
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

/** A rectangle with one cell of open ground all round, clear of roads and anything placed. */
function openRect(map: TownMap, roads: Set<string>, taken: Set<string>, x0: number, y0: number, w: number, h: number): boolean {
  for (let x = x0 - 1; x <= x0 + w; x++) {
    for (let y = y0 - 1; y <= y0 + h; y++) {
      if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) continue;
      if (!free(map, roads, taken, x, y)) return false;
    }
  }
  return true;
}

function takeRect(taken: Set<string>, x0: number, y0: number, w: number, h: number): void {
  for (let x = x0 - 1; x <= x0 + w; x++) for (let y = y0 - 1; y <= y0 + h; y++) taken.add(cellKey(x, y));
}

/** The cells on a rectangle's rim and the outer edges each one has. */
function rimOf(x0: number, y0: number, w: number, h: number): { x: number; y: number; edges: string }[] {
  const rim: { x: number; y: number; edges: string }[] = [];
  for (let x = x0; x < x0 + w; x++) {
    for (let y = y0; y < y0 + h; y++) {
      const edges = `${y === y0 ? 'n' : ''}${x === x0 + w - 1 ? 'e' : ''}${y === y0 + h - 1 ? 's' : ''}${x === x0 ? 'w' : ''}`;
      if (edges) rim.push({ x, y, edges });
    }
  }
  return rim;
}

/** Open a gap or two in the straight sides, so nothing gets shut in. */
function openDoors(rim: { edges: string }[], count: number, rand: () => number): void {
  const sides = rim.filter((c) => c.edges.length === 1);
  for (let i = 0; i < count && sides.length; i++) {
    const side = sides[Math.floor(rand() * sides.length)];
    if (side) side.edges = '';
  }
}

/** Put edge pieces of a family on a rim: corner pieces where they exist, else two straight ones. */
function buildRim(
  map: TownMap,
  rim: { x: number; y: number; edges: string }[],
  family: string,
  rand: () => number,
  onWall?: (id: string, x: number, y: number) => void,
): boolean {
  const plain: Record<string, string[]> = {};
  for (const e of ['n', 'e', 's', 'w']) plain[e] = wallsFor(family, e);
  if (Object.values(plain).some((list) => list.length === 0)) return false;
  // Each side mostly uses one piece, with others mixed in for windows and damage.
  const main: Record<string, string> = {};
  for (const e of Object.keys(plain)) main[e] = pick(plain[e] ?? [], rand);
  for (const c of rim) {
    if (!c.edges) continue;
    if (c.edges.length === 2) {
      const corner = wallsFor(family, c.edges);
      if (corner.length && addPiece(map, 'walls', pick(corner, rand), c.x, c.y)) continue;
      for (const e of c.edges) addPiece(map, 'walls', main[e] ?? '', c.x, c.y);
      continue;
    }
    const id = rand() < 0.7 ? main[c.edges] : pick(plain[c.edges] ?? [], rand);
    if (id && addPiece(map, 'walls', id, c.x, c.y)) onWall?.(id, c.x, c.y);
  }
  return true;
}

/** Open-roofed ruins: a floor, walls on the outer edges of the rim cells, and a doorway or two. */
function placeBuildings(map: TownMap, roads: Set<string>, taken: Set<string>, theme: Theme, rand: () => number): void {
  const ivy = floraOf(theme.ivy);
  let placed = 0;
  for (let attempt = 0; attempt < 400 && placed < theme.buildings; attempt++) {
    const w = 3 + Math.floor(rand() * 4);
    const h = 3 + Math.floor(rand() * 4);
    const x0 = Math.floor(rand() * (map.cols - w));
    const y0 = Math.floor(rand() * (map.rows - h));
    if (!openRect(map, roads, taken, x0, y0, w, h)) continue;
    const family = pick(theme.walls, rand);
    if (!wallsFor(family, 'n').length) continue;
    const floor = pick(theme.floors, rand);
    const floorDir = randomDir(rand);
    for (let x = x0; x < x0 + w; x++) for (let y = y0; y < y0 + h; y++) setGround(map, x, y, pieceId(floor, floorDir));
    takeRect(taken, x0, y0, w, h);
    const rim = rimOf(x0, y0, w, h);
    openDoors(rim, 1 + (rand() < 0.5 ? 1 : 0), rand);
    buildRim(map, rim, family, rand, (id, x, y) => {
      // Ivy is drawn for the wall facing it shares.
      if (ivy.length && rand() < 0.12) addPiece(map, 'flora', pieceId(pick(ivy, rand), id.slice(-1) as Dir), x, y);
    });
    placed++;
  }
}

/** Fenced fields of tilled soil with a few plants, and a gate or two. */
function placeFields(map: TownMap, roads: Set<string>, taken: Set<string>, fields: NonNullable<Theme['fields']>, rand: () => number): void {
  const crops = floraOf(/^Flora [AB]\d+$/);
  let placed = 0;
  for (let attempt = 0; attempt < 300 && placed < fields.count; attempt++) {
    const w = 5 + Math.floor(rand() * 5);
    const h = 4 + Math.floor(rand() * 4);
    const x0 = Math.floor(rand() * (map.cols - w));
    const y0 = Math.floor(rand() * (map.rows - h));
    if (!openRect(map, roads, taken, x0, y0, w, h)) continue;
    const soil = pick(fields.soil, rand);
    for (let x = x0; x < x0 + w; x++) {
      for (let y = y0; y < y0 + h; y++) {
        setGround(map, x, y, pieceId(soil, randomDir(rand)));
        if (crops.length && rand() < 0.3) addPiece(map, 'flora', pieceId(pick(crops, rand), randomDir(rand)), x, y);
      }
    }
    takeRect(taken, x0, y0, w, h);
    const rim = rimOf(x0, y0, w, h);
    openDoors(rim, 2, rand);
    if (buildRim(map, rim, fields.fence, rand)) placed++;
  }
}

/** Little clusters of rock, each a few cells across. */
function placeCliffs(map: TownMap, roads: Set<string>, taken: Set<string>, count: number, rand: () => number): void {
  const rocks = catalog.bases.walls.filter((b) => /^Cliff /.test(b));
  if (!rocks.length) return;
  for (let c = 0; c < count; c++) {
    const cx = Math.floor(rand() * map.cols);
    const cy = Math.floor(rand() * map.rows);
    const size = 2 + Math.floor(rand() * 4);
    for (let i = 0; i < size; i++) {
      const x = cx + Math.floor(rand() * 3) - 1;
      const y = cy + Math.floor(rand() * 3) - 1;
      if (!free(map, roads, taken, x, y)) continue;
      if (addPiece(map, 'walls', pieceId(pick(rocks, rand), randomDir(rand)), x, y)) taken.add(cellKey(x, y));
    }
  }
}

/** How much of a ground tile's top is water, from its N facing. */
function waterShare(base: string): number {
  const boxes = catalog.pieces[pieceId(base, 'N')]?.water ?? [];
  return boxes.reduce((sum, b) => sum + (b.x1 - b.x0) * (b.y1 - b.y0), 0);
}

/**
 * Ponds: blobs of water grown cell by cell until `share` of the map is wet. They keep off the
 * roads and anything already claimed, and are claimed in turn so nothing is built in them.
 * Returns the wet cells.
 */
function placePonds(map: TownMap, roads: Set<string>, taken: Set<string>, share: number, rand: () => number): Set<string> {
  const wet = new Set<string>();
  const full = catalog.bases.ground.filter((b) => waterShare(b) >= 0.999);
  if (share <= 0 || !full.length) return wet;
  // Tiles that are mostly water with a rock or two, for a little variety mid-pond.
  const rocky = catalog.bases.ground.filter((b) => {
    const w = waterShare(b);
    return w >= 0.7 && w < 0.999;
  });
  const target = Math.round(share * map.cols * map.rows);
  const ok = (x: number, y: number) => free(map, roads, taken, x, y) && !wet.has(cellKey(x, y));
  for (let pond = 0; pond < 200 && wet.size < target; pond++) {
    const sx = Math.floor(rand() * map.cols);
    const sy = Math.floor(rand() * map.rows);
    if (!ok(sx, sy)) continue;
    const want = Math.min(target - wet.size, 10 + Math.floor(rand() * 30));
    const edge = [[sx, sy] as [number, number]];
    let grown = 0;
    // Grow from a random cell on the rim each time, so ponds come out round-ish and ragged.
    for (let guard = 0; guard < want * 12 && grown < want && edge.length; guard++) {
      const i = Math.floor(rand() * edge.length);
      const [x, y] = edge[i]!;
      if (!ok(x, y)) {
        edge.splice(i, 1);
        continue;
      }
      wet.add(cellKey(x, y));
      grown++;
      edge.splice(i, 1);
      edge.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
    }
  }
  // Round the ponds off: fill notches, drop strays, so shores read as banks rather than speckle.
  const wetAround = (x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => wet.has(cellKey(x + dx!, y + dy!))).length;
  for (let pass = 0; pass < 2; pass++) {
    const add: string[] = [];
    const drop: string[] = [];
    for (let x = 0; x < map.cols; x++) {
      for (let y = 0; y < map.rows; y++) {
        const k = cellKey(x, y);
        const n = wetAround(x, y);
        if (wet.has(k) && n <= 1) drop.push(k);
        else if (!wet.has(k) && n >= 3 && free(map, roads, taken, x, y)) add.push(k);
      }
    }
    for (const k of drop) wet.delete(k);
    for (const k of add) wet.add(k);
  }
  for (const key of wet) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    const name = rocky.length && rand() < 0.08 ? pick(rocky, rand) : pick(full, rand);
    setGround(map, x, y, pieceId(name, randomDir(rand)));
    taken.add(key);
  }
  // Edge cells get shore tiles that run into the land round them.
  fixShores(map, [...wet].map((k) => {
    const [x, y] = k.split(',').map(Number) as [number, number];
    return { x, y };
  }), rand);
  return wet;
}

/**
 * Barricades: short runs of fence across the way, on open ground or across a road. They
 * slow a chase down without walling anything in: each run is two to four cells long.
 */
function placeBarricades(map: TownMap, taken: Set<string>, count: number, rand: () => number): void {
  const family = ['Fence B', 'Fence A'].find((f) => wallsFor(f, 'n').length && wallsFor(f, 'w').length);
  if (!family || count <= 0) return;
  let placed = 0;
  for (let attempt = 0; attempt < count * 30 && placed < count; attempt++) {
    const alongX = rand() < 0.5;
    const len = 2 + Math.floor(rand() * 3);
    const x0 = Math.floor(rand() * (map.cols - (alongX ? len : 0)));
    const y0 = Math.floor(rand() * (map.rows - (alongX ? 0 : len)));
    const cells = Array.from({ length: len }, (_, i) => (alongX ? [x0 + i, y0] : [x0, y0 + i]) as [number, number]);
    if (!cells.every(([x, y]) => x < map.cols && y < map.rows && !taken.has(cellKey(x, y)))) continue;
    // A run along x stands on the cells' north edges, one along y on their west edges.
    const options = wallsFor(family, alongX ? 'n' : 'w');
    const main = pick(options, rand);
    let any = false;
    for (const [x, y] of cells) {
      if (addPiece(map, 'walls', rand() < 0.75 ? main : pick(options, rand), x, y)) {
        taken.add(cellKey(x, y));
        any = true;
      }
    }
    if (any) placed++;
  }
}

/** A railway line down one column, off the roads. The track is flat, so it never blocks; nothing is built on it. */
function placeRails(map: TownMap, roads: Set<string>, taken: Set<string>, column: number, rand: () => number): void {
  const track = catalog.bases.decals.filter((b) => /^Ground F\d+$/.test(b));
  if (!track.length || column >= map.cols) return;
  for (let y = 0; y < map.rows; y++) {
    if (roads.has(cellKey(column, y))) continue;
    taken.add(cellKey(column, y));
    const name = rand() < 0.8 ? (track[0] ?? '') : pick(track, rand);
    // Track pieces facing N run along y.
    map.decals.push({ name, dir: rand() < 0.5 ? 'N' : 'S', gx: column, gy: y });
  }
}

/** Wrecks parked in the road, lengthwise. Cars cover 2 x 2 cells. */
function placeCars(map: TownMap, roads: Set<string>, taken: Set<string>, theme: Theme, rand: () => number): void {
  const cars = catalog.bases.vehicles.filter((b) => /^Car/.test(b));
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

/** Scatter pieces off the road. Big ones (trees, silos) need their whole footprint clear. */
function placeScatter(
  map: TownMap,
  roads: Set<string>,
  taken: Set<string>,
  cat: ObjCat,
  names: string[],
  count: number,
  rand: () => number,
  /** Set for pieces that don't block, like weeds: they may grow on anything but road and these cells. */
  passable?: Set<string>,
): void {
  if (!names.length) return;
  let placed = 0;
  for (let attempt = 0; attempt < count * 20 && placed < count; attempt++) {
    const x = Math.floor(rand() * map.cols);
    const y = Math.floor(rand() * map.rows);
    const name = pick(names, rand);
    const dir = randomDir(rand);
    const [fw, fh] = footprintOf(name, dir);
    const cells: string[] = [];
    let open = true;
    for (let dx = 0; dx < fw && open; dx++) {
      for (let dy = 0; dy < fh && open; dy++) {
        // Weeds don't block, so they may grow anywhere off the road.
        const k = cellKey(x + dx, y + dy);
        const ok = passable ? !roads.has(k) && !passable.has(k) : free(map, roads, taken, x + dx, y + dy);
        if (!ok) open = false;
        cells.push(cellKey(x + dx, y + dy));
      }
    }
    if (!open) continue;
    if (addPiece(map, cat, pieceId(name, dir), x, y)) {
      if (!passable) for (const k of cells) taken.add(k);
      placed++;
    }
  }
}

/** Blood on the ground, but not on the water. */
function placeSplats(map: TownMap, theme: Theme, rand: () => number, wet: Set<string>): void {
  const names = catalog.bases.decals.filter((b) => /^Splat/.test(b));
  if (!names.length) return;
  for (let i = 0; i < theme.splats; i++) {
    const name = pick(names, rand);
    const dir = randomDir(rand);
    const gx = Math.round(rand() * (map.cols - 1) * 10) / 10;
    const gy = Math.round(rand() * (map.rows - 1) * 10) / 10;
    // A splat's canvas covers one cell from its origin; its middle is what shows.
    if (wet.has(cellKey(Math.floor(gx + 0.5), Math.floor(gy + 0.5)))) continue;
    map.decals.push({ name, dir, gx, gy });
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

import type { ObjCat, TownMap, WallType } from './types';

export const MAP_SIZE = 32;

export const MAP_KINDS = [
  { id: 'town', label: 'Town' },
  { id: 'city', label: 'City' },
  { id: 'main-street', label: 'Main street' },
  { id: 'neighbourhood', label: 'Neighbourhood' },
  { id: 'farm', label: 'Farm' },
  { id: 'industrial', label: 'Industrial' },
  { id: 'camp', label: 'Survivor camp' },
] as const;

export type MapKind = (typeof MAP_KINDS)[number]['id'];

const FOOT: Record<string, [number, number]> = {
  house_intact: [2, 2],
  house_damaged: [2, 2],
  house_ruined: [2, 2],
  store_intact: [2, 2],
  store_damaged: [2, 2],
  store_ruined: [2, 2],
  car_wreck: [2, 1],
  car_burnt: [2, 1],
  car_flipped: [2, 1],
  tent: [2, 2],
  watchtower: [1, 1],
  spikes: [1, 1],
  jersey: [1, 1],
  crate_closed: [1, 1],
  crate_open: [1, 1],
  drum_fire: [1, 1],
  barrels: [1, 1],
  rubble: [1, 1],
  tyres: [1, 1],
  dumpster: [1, 1],
  lamp_bent: [1, 1],
};

interface Band {
  at: number;
  width: number;
  sidewalk: number;
  surface: 'asphalt' | 'dirt';
}

interface Theme {
  base: 'grass' | 'lot' | 'dirt';
  horizontal: Band[];
  vertical: Band[];
  fields: 'lots' | 'dirt' | 'rubble' | 'none';
  houses: number;
  stores: number;
  ruined: number;
  cars: number;
  props: number;
  decals: number;
  camp: boolean;
  fence: boolean;
  streetBlock: boolean;
}

export function isMapKind(value: string): value is MapKind {
  return MAP_KINDS.some((kind) => kind.id === value);
}

export function generateMap(kind: MapKind, seed = 1): TownMap {
  const map = empty(MAP_SIZE, MAP_SIZE);
  const rand = mulberry32(seed);
  const theme = themeFor(kind);
  fill(map, 0, 0, map.cols, map.rows, theme.base);
  paintFields(map, theme, rand);
  for (const band of [...theme.horizontal, ...theme.vertical]) paintSidewalk(map, band, theme.horizontal.includes(band));
  for (const band of theme.horizontal) paintRoad(map, band, true);
  for (const band of theme.vertical) paintRoad(map, band, false);
  const taken = reservedCenter(map);
  if (theme.camp) placeCamp(map, taken, kind === 'camp', rand);
  if (theme.fence) placeFence(map, taken);
  if (theme.streetBlock) placeStreetBlock(map, taken, rand);
  placeBuildings(map, taken, theme, rand);
  placeCars(map, taken, theme, rand);
  placeProps(map, taken, theme, rand);
  placeDecals(map, theme, rand);
  placeMarks(map, theme);
  return map;
}

function themeFor(kind: MapKind): Theme {
  const road = (at: number, width: number, sidewalk: number, surface: Band['surface'] = 'asphalt'): Band => ({
    at, width, sidewalk, surface,
  });
  if (kind === 'city') {
    return {
      base: 'lot',
      horizontal: [road(3, 2, 1), road(13, 3, 1), road(24, 2, 1)],
      vertical: [road(3, 2, 1), road(14, 3, 1), road(24, 2, 1)],
      fields: 'rubble',
      houses: 8,
      stores: 10,
      ruined: 0.55,
      cars: 10,
      props: 14,
      decals: 12,
      camp: true,
      fence: false,
      streetBlock: true,
    };
  }
  if (kind === 'main-street') {
    return {
      base: 'grass',
      horizontal: [road(13, 5, 2)],
      vertical: [road(8, 3, 1), road(22, 3, 1)],
      fields: 'lots',
      houses: 2,
      stores: 12,
      ruined: 0.35,
      cars: 8,
      props: 10,
      decals: 8,
      camp: true,
      fence: false,
      streetBlock: true,
    };
  }
  if (kind === 'neighbourhood') {
    return {
      base: 'grass',
      horizontal: [road(7, 3, 2), road(22, 3, 2)],
      vertical: [road(16, 3, 1)],
      fields: 'lots',
      houses: 14,
      stores: 2,
      ruined: 0.15,
      cars: 4,
      props: 8,
      decals: 4,
      camp: true,
      fence: false,
      streetBlock: true,
    };
  }
  if (kind === 'farm') {
    return {
      base: 'grass',
      horizontal: [road(18, 2, 0, 'dirt')],
      vertical: [road(6, 2, 0, 'dirt')],
      fields: 'dirt',
      houses: 3,
      stores: 0,
      ruined: 0.1,
      cars: 1,
      props: 6,
      decals: 2,
      camp: true,
      fence: true,
      streetBlock: false,
    };
  }
  if (kind === 'industrial') {
    return {
      base: 'lot',
      horizontal: [road(6, 4, 1), road(20, 4, 1)],
      vertical: [road(10, 4, 1), road(22, 4, 1)],
      fields: 'rubble',
      houses: 0,
      stores: 8,
      ruined: 0.8,
      cars: 8,
      props: 16,
      decals: 14,
      camp: true,
      fence: false,
      streetBlock: true,
    };
  }
  if (kind === 'camp') {
    return {
      base: 'grass',
      horizontal: [road(20, 2, 0, 'dirt')],
      vertical: [],
      fields: 'none',
      houses: 1,
      stores: 0,
      ruined: 0.8,
      cars: 1,
      props: 6,
      decals: 3,
      camp: true,
      fence: false,
      streetBlock: false,
    };
  }
  return {
    base: 'grass',
    horizontal: [road(14, 4, 2)],
    vertical: [road(14, 4, 2)],
    fields: 'lots',
    houses: 8,
    stores: 4,
    ruined: 0.3,
    cars: 5,
    props: 8,
    decals: 6,
    camp: true,
    fence: false,
    streetBlock: true,
  };
}

function empty(cols: number, rows: number): TownMap {
  const vertices: Record<string, string> = {};
  for (let x = 0; x <= cols; x++) {
    for (let y = 0; y <= rows; y++) vertices[`${x},${y}`] = 'grass';
  }
  return { version: 1, cols, rows, vertices, marks: [], decals: [], objects: [], walls: [] };
}

function fill(map: TownMap, x0: number, y0: number, x1: number, y1: number, terrain: string): void {
  const xa = clamp(Math.min(x0, x1), 0, map.cols);
  const xb = clamp(Math.max(x0, x1), 0, map.cols);
  const ya = clamp(Math.min(y0, y1), 0, map.rows);
  const yb = clamp(Math.max(y0, y1), 0, map.rows);
  for (let x = xa; x <= xb; x++) {
    for (let y = ya; y <= yb; y++) map.vertices[`${x},${y}`] = terrain;
  }
}

function paintFields(map: TownMap, theme: Theme, rand: () => number): void {
  if (theme.fields === 'lots') {
    fill(map, 1, 1, map.cols - 1, map.rows - 1, 'lot');
    return;
  }
  if (theme.fields === 'dirt') {
    fill(map, 2, 2, 16, 16, 'dirt');
    fill(map, 18, 3, 30, 14, 'dirt');
    fill(map, 4, 20, 16, 30, 'grass');
    return;
  }
  if (theme.fields === 'rubble') {
    for (let i = 0; i < 6; i++) {
      const x = 2 + Math.floor(rand() * 22);
      const y = 2 + Math.floor(rand() * 22);
      fill(map, x, y, x + 3 + Math.floor(rand() * 3), y + 2 + Math.floor(rand() * 3), 'rubble');
    }
  }
}

function paintSidewalk(map: TownMap, band: Band, horizontal: boolean): void {
  if (band.sidewalk <= 0) return;
  const a = band.at - band.sidewalk;
  const b = band.at + band.width + band.sidewalk;
  if (horizontal) fill(map, 0, a, map.cols, b, 'sidewalk');
  else fill(map, a, 0, b, map.rows, 'sidewalk');
}

function paintRoad(map: TownMap, band: Band, horizontal: boolean): void {
  const b = band.at + band.width;
  if (horizontal) fill(map, 0, band.at, map.cols, b, band.surface);
  else fill(map, band.at, 0, b, map.rows, band.surface);
}

function cellKind(map: TownMap, x: number, y: number): string {
  const corners = [
    map.vertices[`${x},${y}`],
    map.vertices[`${x + 1},${y}`],
    map.vertices[`${x + 1},${y + 1}`],
    map.vertices[`${x},${y + 1}`],
  ];
  return corners.every((corner) => corner === corners[0]) ? corners[0] ?? 'grass' : 'mix';
}

function reservedCenter(map: TownMap): Set<string> {
  const taken = new Set<string>();
  const x0 = Math.floor(map.cols / 2) - 1;
  const y0 = Math.floor(map.rows / 2) - 1;
  for (let x = x0; x <= x0 + 3; x++) {
    for (let y = y0; y <= y0 + 3; y++) taken.add(`${x},${y}`);
  }
  return taken;
}

function canPlace(map: TownMap, taken: Set<string>, gx: number, gy: number, fw: number, fh: number): boolean {
  for (let x = gx; x < gx + fw; x++) {
    for (let y = gy; y < gy + fh; y++) {
      if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return false;
      if (taken.has(`${x},${y}`)) return false;
    }
  }
  return true;
}

function take(taken: Set<string>, gx: number, gy: number, fw: number, fh: number): void {
  for (let x = gx; x < gx + fw; x++) {
    for (let y = gy; y < gy + fh; y++) taken.add(`${x},${y}`);
  }
}

/** `flip` mirrors the piece (west–east instead of north–south), which swaps its footprint. */
function placeObject(map: TownMap, taken: Set<string>, cat: ObjCat, name: string, gx: number, gy: number, flip = false): boolean {
  const [a, b] = FOOT[name] ?? [1, 1];
  const [fw, fh] = flip ? [b, a] : [a, b];
  if (!canPlace(map, taken, gx, gy, fw, fh)) return false;
  map.objects.push(flip ? { cat, name, gx, gy, flip } : { cat, name, gx, gy });
  take(taken, gx, gy, fw, fh);
  return true;
}

const coin = (rand: () => number) => rand() < 0.5;

function placeWall(map: TownMap, taken: Set<string>, gx: number, gy: number, type: WallType, gate: 'x' | 'y' | null = null): boolean {
  if (!canPlace(map, taken, gx, gy, 1, 1)) return false;
  map.walls.push({ gx, gy, type, gate });
  take(taken, gx, gy, 1, 1);
  return true;
}

function spots(map: TownMap, taken: Set<string>, kinds: Set<string>, fw: number, fh: number): { x: number; y: number }[] {
  const found: { x: number; y: number }[] = [];
  for (let y = 1; y < map.rows - fh; y++) {
    for (let x = 1; x < map.cols - fw; x++) {
      let ok = canPlace(map, taken, x, y, fw, fh);
      for (let ix = 0; ok && ix < fw; ix++) {
        for (let iy = 0; ok && iy < fh; iy++) ok = kinds.has(cellKind(map, x + ix, y + iy));
      }
      if (ok) found.push({ x, y });
    }
  }
  return found;
}

function placeBuildings(map: TownMap, taken: Set<string>, theme: Theme, rand: () => number): void {
  const ground = new Set(theme.fields === 'rubble' ? ['lot', 'grass', 'dirt', 'rubble'] : ['lot', 'grass', 'dirt']);
  const bag = shuffle(spots(map, taken, ground, 2, 2), rand);
  let houses = theme.houses;
  let stores = theme.stores;
  for (const spot of bag) {
    if (houses <= 0 && stores <= 0) break;
    const store = stores > 0 && (houses <= 0 || rand() < 0.45);
    const group = store ? 'store' : 'house';
    if (store) stores -= 1;
    else houses -= 1;
    const roll = rand();
    const state = roll < theme.ruined * 0.45 ? 'ruined' : roll < theme.ruined ? 'damaged' : 'intact';
    placeObject(map, taken, 'buildings', `${group}_${state}`, spot.x, spot.y, coin(rand));
  }
}

function placeCars(map: TownMap, taken: Set<string>, theme: Theme, rand: () => number): void {
  const names = ['car_wreck', 'car_burnt', 'car_flipped'];
  // Cars are 2x1; mirrored ones are 1x2, so gather open spots for both facings.
  const ground = new Set(['asphalt', 'dirt']);
  const bag = shuffle(
    [
      ...spots(map, taken, ground, 2, 1).map((spot) => ({ ...spot, flip: false })),
      ...spots(map, taken, ground, 1, 2).map((spot) => ({ ...spot, flip: true })),
    ],
    rand,
  );
  let left = theme.cars;
  for (const spot of bag) {
    if (left <= 0) break;
    const name = names[Math.floor(rand() * names.length)] ?? 'car_wreck';
    if (placeObject(map, taken, 'vehicles', name, spot.x, spot.y, spot.flip)) left -= 1;
  }
}

function placeProps(map: TownMap, taken: Set<string>, theme: Theme, rand: () => number): void {
  const names = ['crate_closed', 'crate_open', 'barrels', 'tyres', 'dumpster', 'lamp_bent', 'drum_fire', 'jersey', 'rubble'];
  const bag = shuffle(spots(map, taken, new Set(['sidewalk', 'lot', 'grass', 'dirt', 'rubble', 'mix']), 1, 1), rand);
  let left = theme.props;
  for (const spot of bag) {
    if (left <= 0) break;
    if (rand() > 0.35) continue;
    const name = names[Math.floor(rand() * names.length)] ?? 'crate_closed';
    if (placeObject(map, taken, 'props', name, spot.x, spot.y, coin(rand))) left -= 1;
  }
}

function placeDecals(map: TownMap, theme: Theme, rand: () => number): void {
  const names = ['decal_blood', 'decal_oil', 'decal_crack', 'decal_scorch', 'decal_skid', 'decal_litter'];
  for (let i = 0; i < theme.decals; i++) {
    const name = names[Math.floor(rand() * names.length)] ?? 'decal_litter';
    const decal = {
      name,
      gx: 1 + rand() * (map.cols - 2),
      gy: 1 + rand() * (map.rows - 2),
    };
    map.decals.push(coin(rand) ? { ...decal, flip: true } : decal);
  }
}

function placeMarks(map: TownMap, theme: Theme): void {
  for (const band of theme.horizontal) {
    const row = band.at + Math.floor(band.width / 2);
    for (let x = 1; x < map.cols - 1; x += 2) {
      if (cellKind(map, x, row) !== band.surface) continue;
      const crossing = band.surface === 'asphalt' && theme.vertical.some((vert) => x >= vert.at - 1 && x <= vert.at + vert.width);
      map.marks.push({ name: crossing ? 'road_zebra_x' : 'road_lane_x', gx: x, gy: row });
    }
    if (band.surface !== 'asphalt') continue;
    for (const vert of theme.vertical) {
      const stopX = vert.at - 2;
      if (stopX > 0 && cellKind(map, stopX, row) === 'asphalt') map.marks.push({ name: 'road_stop_x', gx: stopX, gy: row });
    }
  }
  for (const band of theme.vertical) {
    const col = band.at + Math.floor(band.width / 2);
    for (let y = 1; y < map.rows - 1; y += 2) {
      if (cellKind(map, col, y) !== band.surface) continue;
      if (map.marks.some((mark) => mark.gx === col && mark.gy === y)) continue;
      map.marks.push({ name: 'road_lane_y', gx: col, gy: y });
    }
  }
}

function placeFence(map: TownMap, taken: Set<string>): void {
  const road = (x: number, y: number) => {
    const kind = cellKind(map, x, y);
    return kind === 'dirt' || kind === 'asphalt';
  };
  for (let x = 2; x <= 16; x++) {
    if (!road(x, 2)) placeWall(map, taken, x, 2, 'chain');
    if (!road(x, 16)) placeWall(map, taken, x, 16, 'chain', x === 9 ? 'x' : null);
  }
  for (let y = 3; y <= 15; y++) {
    if (!road(2, y)) placeWall(map, taken, 2, y, 'chain');
    if (!road(16, y)) placeWall(map, taken, 16, y, 'chain');
  }
}

function placeStreetBlock(map: TownMap, taken: Set<string>, rand: () => number): void {
  const type: WallType = rand() < 0.5 ? 'sand' : 'plank';
  const run = 7;
  let chosen: { x: number; y: number } | null = null;
  for (let y = 2; y < map.rows - 2 && !chosen; y++) {
    for (let x = 2; x < map.cols - run; x++) {
      let open = true;
      let onRoad = false;
      for (let i = 0; i < run; i++) {
        if (!canPlace(map, taken, x + i, y, 1, 1)) open = false;
        const kind = cellKind(map, x + i, y);
        if (kind === 'asphalt' || kind === 'dirt') onRoad = true;
      }
      if (open && onRoad) {
        chosen = { x, y };
        break;
      }
    }
  }
  if (!chosen) return;
  const gate = chosen.x + Math.floor(run / 2);
  for (let x = chosen.x; x < chosen.x + run; x++) placeWall(map, taken, x, chosen.y, type, x === gate ? 'x' : null);
}

function placeCamp(map: TownMap, taken: Set<string>, large: boolean, rand: () => number): void {
  const w = large ? 11 : 7;
  const h = large ? 9 : 6;
  const open = (x: number, y: number) => {
    return cellKind(map, x, y) !== 'asphalt' && canPlace(map, taken, x, y, 1, 1);
  };
  let x0 = -1;
  let y0 = -1;
  for (let y = 1; y < map.rows - h - 1 && x0 < 0; y++) {
    for (let x = 1; x < map.cols - w - 1; x++) {
      let fits = true;
      for (let iy = 0; fits && iy < h; iy++) {
        for (let ix = 0; fits && ix < w; ix++) fits = open(x + ix, y + iy);
      }
      if (fits) {
        x0 = x;
        y0 = y;
        break;
      }
    }
  }
  if (x0 < 0) return;
  const x1 = x0 + w - 1;
  const y1 = y0 + h - 1;
  const gate = x0 + Math.floor(w / 2);
  for (let x = x0; x <= x1; x++) {
    placeWall(map, taken, x, y0, 'plank');
    placeWall(map, taken, x, y1, 'plank', x === gate ? 'x' : null);
  }
  for (let y = y0 + 1; y < y1; y++) {
    placeWall(map, taken, x0, y, 'plank');
    placeWall(map, taken, x1, y, 'plank');
  }
  // These pieces have square footprints, so mirroring them keeps the layout.
  placeObject(map, taken, 'camp', 'tent', x0 + 1, y0 + 1, coin(rand));
  placeObject(map, taken, 'camp', 'tent', x0 + 4, y0 + 1, coin(rand));
  placeObject(map, taken, 'camp', 'watchtower', x0 + 1, y0 + 4, coin(rand));
  placeObject(map, taken, 'props', 'crate_closed', x0 + 4, y0 + 4, coin(rand));
  placeObject(map, taken, 'props', 'barrels', x0 + 5, y0 + 4, coin(rand));
  if (large) {
    placeObject(map, taken, 'camp', 'tent', x0 + 7, y0 + 4, coin(rand));
    for (let x = x0; x <= x1; x++) placeObject(map, taken, 'camp', 'spikes', x, y0 > 1 ? y0 - 1 : y1 + 1);
  }
}

function shuffle<T>(items: T[], rand: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a === undefined || b === undefined) continue;
    copy[i] = b;
    copy[j] = a;
  }
  return copy;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

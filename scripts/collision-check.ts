// Collision boxes. src imports have no extensions, so bundle first:
//   npx esbuild scripts/collision-check.ts --bundle --platform=node --format=esm --outfile=dist/collision-check.mjs && node dist/collision-check.mjs
import { catalog } from '../src/catalog.ts';
import { collision, collisionKey } from '../src/collision.ts';
import { fits, indexMap, placementOk } from '../src/mapdata.ts';
import type { Piece, TownMap } from '../src/types.ts';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  if (!ok) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  }
};

const def = (cat: Piece['cat'], base: string, dir: Piece['dir'], footprint: [number, number], boxes: Piece['boxes'], edges?: string): Piece => ({
  cat,
  base,
  dir,
  file: 'x.png',
  size: [128 * footprint[0], 256 * footprint[0]],
  anchor: [64, 176],
  footprint,
  boxes,
  edges,
});
catalog.pieces = {
  car_N: def('vehicles', 'car', 'N', [2, 2], [{ x0: 0, y0: 0.7, x1: 2, y1: 1.3 }]),
  wall_N: def('walls', 'wall', 'N', [1, 1], [{ x0: 0.8, y0: 0, x1: 1, y1: 1 }], 'e'),
  wall_W: def('walls', 'wall', 'W', [1, 1], [{ x0: 0, y0: 0, x1: 1, y1: 0.2 }], 'n'),
  crate_N: def('props', 'crate', 'N', [1, 1], []),
};

const map: TownMap = {
  version: 2,
  tileset: 'test',
  cols: 10,
  rows: 10,
  ground: {},
  decals: [],
  objects: [
    { cat: 'vehicles', name: 'car', dir: 'N', gx: 2, gy: 2 },
    { cat: 'walls', name: 'wall', dir: 'N', gx: 8, gy: 8 },
    { cat: 'props', name: 'crate', dir: 'N', gx: 5, gy: 5 },
  ],
};

// Default: the boxes read from the sprite.
let index = indexMap(map);
check(!fits(3, 3, 0.2, index, 10, 10), 'the car blocks its middle');
check(fits(3, 2.3, 0.15, index, 10, 10), 'the car leaves its long sides free');
check(!fits(8.9, 8.5, 0.15, index, 10, 10), 'a wall blocks its edge');
check(fits(8.3, 8.5, 0.15, index, 10, 10), 'a wall leaves the rest of its cell free');
check(fits(5.5, 5.5, 0.2, index, 10, 10), 'a piece with no boxes does not block');
check(!fits(0.1, 5, 0.2, index, 10, 10), 'map edge blocks');

// Hand-drawn boxes win over the default.
collision.table[collisionKey('vehicles', 'car_N')] = [{ x0: 0, y0: 0, x1: 2, y1: 2 }];
collision.table[collisionKey('walls', 'wall_N')] = [];
index = indexMap(map);
check(!fits(3, 2.3, 0.15, index, 10, 10), 'a drawn box replaces the default');
check(fits(8.9, 8.5, 0.15, index, 10, 10), 'an empty list means no collision');

// Walls on different edges of one cell can share it; the same edge can't.
check(placementOk(map, 'walls', 'wall', 'W', 8, 8), 'a north wall fits beside an east wall');
check(!placementOk(map, 'walls', 'wall', 'N', 8, 8), 'two east walls clash');
check(!placementOk(map, 'vehicles', 'car', 'N', 3, 3), 'cars overlap');
check(placementOk(map, 'props', 'crate', 'N', 3, 3), 'other categories may share a cell');
check(!placementOk(map, 'vehicles', 'car', 'N', 9, 9), 'a 2x2 piece must stay on the map');

if (failed) {
  console.error(`${failed} collision checks failed`);
  process.exit(1);
}
console.log('collision checks passed');

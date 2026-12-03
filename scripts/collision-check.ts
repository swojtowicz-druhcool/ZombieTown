// Collision boxes. src imports have no extensions, so bundle first:
//   npx esbuild scripts/collision-check.ts --bundle --platform=node --format=esm --outfile=dist/collision-check.mjs && node dist/collision-check.mjs
import { catalog } from '../src/catalog.ts';
import { collision } from '../src/collision.ts';
import { fits, inHazard, indexMap } from '../src/mapdata.ts';
import type { TownMap } from '../src/types.ts';

let failed = 0;
const check = (ok: boolean, msg: string) => {
  if (!ok) {
    failed += 1;
    console.error(`FAIL ${msg}`);
  }
};

const def = (footprint: [number, number]) => ({ file: 'x.png', size: [1, 1] as [number, number], anchor: [0, 0] as [number, number], footprint });
catalog.objects.vehicles = { car: def([2, 1]) };
catalog.objects.camp = { spikes: def([1, 1]) };
catalog.walls = { plank_post: def([1, 1]), plank_gate_x: def([1, 1]) };

const map: TownMap = {
  version: 1,
  cols: 10,
  rows: 10,
  vertices: {},
  marks: [],
  decals: [],
  objects: [
    { cat: 'vehicles', name: 'car', gx: 2, gy: 2 },
    { cat: 'vehicles', name: 'car', gx: 6, gy: 2, flip: true },
    { cat: 'camp', name: 'spikes', gx: 5, gy: 7 },
  ],
  walls: [{ gx: 8, gy: 8, type: 'plank', gate: null }],
};

// Default: the whole footprint blocks.
let index = indexMap(map);
check(!fits(3.5, 2.5, 0.2, index, 10, 10), 'default footprint blocks the car');
check(!fits(6.5, 3.5, 0.2, index, 10, 10), 'mirrored car blocks its swapped footprint');
check(fits(7.5, 2.5, 0.2, index, 10, 10), 'mirrored car leaves the unswapped cell free');
check(!fits(8.5, 8.5, 0.2, index, 10, 10), 'wall post blocks');
check(inHazard(index, 5.5, 7.5) && fits(5.5, 7.5, 0.2, index, 10, 10), 'spikes hurt but do not block');
check(!fits(0.1, 5, 0.2, index, 10, 10), 'map edge blocks');

// Custom: a thin box down the car's middle.
collision.table['vehicles/car'] = [{ x0: 0.25, y0: 0.4, x1: 1.75, y1: 0.6 }];
collision.table['barricades/plank_post'] = [];
index = indexMap(map);
check(fits(2.5, 2.1, 0.15, index, 10, 10), 'space beside the custom box is free');
check(!fits(2.5, 2.5, 0.15, index, 10, 10), 'the custom box blocks');
check(!fits(2.5, 2.25, 0.2, index, 10, 10), 'a circle touching the box is blocked');
check(!fits(6.5, 2.5, 0.15, index, 10, 10), 'mirrored custom box is turned (x and y swap)');
check(fits(6.1, 2.5, 0.08, index, 10, 10), 'mirrored custom box leaves its side free');
check(fits(8.5, 8.5, 0.2, index, 10, 10), 'an empty list means no collision');

// A box reaching past the footprint still blocks the cell it spills into.
collision.table['vehicles/car'] = [{ x0: 0, y0: 0, x1: 2, y1: 1.5 }];
index = indexMap(map);
check(!fits(3, 3.3, 0.1, index, 10, 10), 'box past the footprint blocks the next cell');

if (failed) {
  console.error(`${failed} collision checks failed`);
  process.exit(1);
}
console.log('collision checks passed');

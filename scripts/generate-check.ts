import { MAP_KINDS, generateMap } from '../src/generate.ts';

const foot: Record<string, [number, number]> = {
  house_intact: [2, 2], house_damaged: [2, 2], house_ruined: [2, 2],
  store_intact: [2, 2], store_damaged: [2, 2], store_ruined: [2, 2],
  car_wreck: [2, 1], car_burnt: [2, 1], car_flipped: [2, 1],
  tent: [2, 2],
};

let failed = 0;
function check(cond: boolean, message: string): void {
  if (!cond) {
    failed += 1;
    console.error('FAIL', message);
  }
}

for (const kind of MAP_KINDS) {
  const map = generateMap(kind.id, 7);
  check(map.cols === 32 && map.rows === 32, `${kind.id} size ${map.cols}x${map.rows}`);
  check(Object.keys(map.vertices).length === 33 * 33, `${kind.id} vertices`);
  const occupied = new Set<string>();
  for (const wall of map.walls) {
    const key = `${wall.gx},${wall.gy}`;
    check(!occupied.has(key), `${kind.id} wall overlap ${key}`);
    occupied.add(key);
  }
  for (const obj of map.objects) {
    const fp = foot[obj.name] ?? [1, 1];
    for (let x = 0; x < fp[0]; x++) {
      for (let y = 0; y < fp[1]; y++) {
        const key = `${obj.gx + x},${obj.gy + y}`;
        check(!occupied.has(key), `${kind.id} object overlap ${obj.name} ${key}`);
        check(obj.gx + x >= 0 && obj.gy + y >= 0 && obj.gx + x < 32 && obj.gy + y < 32, `${kind.id} outside ${key}`);
        occupied.add(key);
      }
    }
  }
  const layers = {
    marks: map.marks.length,
    decals: map.decals.length,
    objects: map.objects.length,
    walls: map.walls.length,
  };
  check(layers.objects > 0 && layers.decals > 0 && layers.marks > 0 && layers.walls > 0, `${kind.id} sparse ${JSON.stringify(layers)}`);
  const cats = new Set(map.objects.map((obj) => obj.cat));
  check(cats.has('buildings') && cats.has('props') && cats.has('vehicles') && cats.has('camp'), `${kind.id} layers ${[...cats].join(',')}`);
  console.log(kind.id, layers, 'buildings', map.objects.filter((o) => o.cat === 'buildings').length);
}

const again = generateMap('city', 7);
const once = generateMap('city', 7);
check(JSON.stringify(again) === JSON.stringify(once), 'same seed matches');
check(JSON.stringify(generateMap('city', 8)) !== JSON.stringify(once), 'different seed changes the map');

if (failed) {
  console.error(`${failed} failures`);
  process.exit(1);
}
console.log('generate checks passed');

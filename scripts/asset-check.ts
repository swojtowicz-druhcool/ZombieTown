// Asset, map and generator checks. src imports have no extensions, so this is bundled first:
//   npm test
import fs from 'node:fs';
import path from 'node:path';
import { catalog, pieceId, PLAYER, setManifests, TILESET, ZOMBIE_PACK } from '../src/catalog.ts';
import { generateMap, MAP_KINDS } from '../src/generate.ts';
import { fits, groundAt, indexMap, isTownMap, objectId, placementOk } from '../src/mapdata.ts';
import type { TownMap } from '../src/types.ts';

let failed = 0;
function check(cond: boolean, message: string): void {
  if (cond) return;
  failed += 1;
  if (failed <= 40) console.error('FAIL', message);
}

const tileDir = path.join('assets', 'tilesets', TILESET);
const packDir = path.join('assets', 'characters', ZOMBIE_PACK);
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
const playerFile = path.join('assets', 'characters', PLAYER, 'player.json');
setManifests(readJson(path.join(tileDir, 'tileset.json')), readJson(path.join(packDir, 'zombies.json')), fs.existsSync(playerFile) ? readJson(playerFile) : undefined);

// ---------- Manifests match the art on disk ----------

const pngs = fs.readdirSync(tileDir).filter((f) => f.endsWith('.png'));
check(Object.keys(catalog.pieces).length === pngs.length, `every tileset png is a piece (${Object.keys(catalog.pieces).length} of ${pngs.length}); run npm run assets`);
for (const [id, def] of Object.entries(catalog.pieces)) {
  check(fs.existsSync(path.join(tileDir, def.file)), `${id}: missing ${def.file}`);
  check(def.size[0] === 128 * def.footprint[0] && def.size[1] === 256 * def.footprint[0], `${id}: canvas ${def.size} for footprint ${def.footprint}`);
  for (const b of def.boxes) {
    check(b.x0 < b.x1 && b.y0 < b.y1, `${id}: empty box`);
    check(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= def.footprint[0] && b.y1 <= def.footprint[1], `${id}: box outside its footprint`);
  }
  if (def.cat === 'ground' || def.cat === 'decals') check(def.boxes.length === 0, `${id}: flat pieces don't collide`);
}
for (const cat of ['ground', 'walls', 'props', 'vehicles', 'flora', 'decals'] as const) {
  check(catalog.bases[cat].length > 0, `no ${cat} pieces`);
  for (const base of catalog.bases[cat]) {
    for (const dir of ['N', 'E', 'S', 'W'] as const) check(!!catalog.pieces[pieceId(base, dir)], `${base} has no ${dir} facing`);
  }
}
// Straight walls turn clockwise: N stands on the east edge, E south, S west, W north.
const turns: Record<string, string> = { N: 'e', E: 's', S: 'w', W: 'n' };
for (const [dir, edge] of Object.entries(turns)) {
  check(catalog.pieces[`Wall A1_${dir}`]?.edges === edge, `Wall A1_${dir} stands on edge ${edge}, got "${catalog.pieces[`Wall A1_${dir}`]?.edges}"`);
}

const looks = Object.entries(catalog.looks);
check(looks.length > 0, 'no zombie looks');
for (const [name, look] of looks) {
  check(look.walk.length > 0 && look.attack.length > 0 && look.die.length > 0, `${name}: needs Walk, Attack and Die`);
  for (const file of [...look.walk, ...look.attack, ...look.die]) check(fs.existsSync(path.join(packDir, file)), `${name}: missing ${file}`);
  check(look.height > 20 && look.foot[1] > look.cell / 2, `${name}: odd figure metrics ${look.foot} ${look.height}`);
}
check(Object.values(catalog.fx).some((f) => f.group === 'Blood'), 'no blood splashes');

// The player's sheets: idle, running and shooting while moving, and a death.
const player = catalog.player;
check(!!player, 'no player manifest; run npm run assets');
for (const sheet of ['Idle', 'Run', 'Attack1', 'RunAttack', 'RunBackwards', 'StrafeLeft', 'StrafeRight', 'Die']) {
  const file = player?.sheets[sheet];
  check(!!file && fs.existsSync(path.join('assets', 'characters', file)), `player: missing ${sheet} sheet`);
}

// ---------- Saved maps only use pieces that exist ----------

function checkMap(label: string, map: TownMap): void {
  check(isTownMap(map), `${label}: not a version 2 map`);
  if (!isTownMap(map)) return;
  for (let y = 0; y < map.rows; y++) {
    for (let x = 0; x < map.cols; x++) {
      const id = groundAt(map, x, y);
      check(catalog.pieces[id]?.cat === 'ground', `${label}: ground ${id} at ${x},${y}`);
    }
  }
  for (const d of map.decals) check(!!catalog.pieces[pieceId(d.name, d.dir)], `${label}: decal ${d.name}_${d.dir}`);
  for (const o of map.objects) {
    const def = catalog.pieces[objectId(o)];
    check(def?.cat === o.cat, `${label}: ${o.cat} piece ${objectId(o)}`);
    const fp = def?.footprint ?? [1, 1];
    check(o.gx >= 0 && o.gy >= 0 && o.gx + fp[0] <= map.cols && o.gy + fp[1] <= map.rows, `${label}: ${objectId(o)} off the map at ${o.gx},${o.gy}`);
  }
}

for (const file of fs.readdirSync('maps').filter((f) => f.endsWith('.json') && !f.startsWith('_'))) {
  checkMap(`maps/${file}`, JSON.parse(fs.readFileSync(path.join('maps', file), 'utf8')) as TownMap);
}

// ---------- Generator ----------

for (const kind of MAP_KINDS) {
  const map = generateMap(kind.id, 7);
  checkMap(kind.id, map);
  check(map.cols === 32 && map.rows === 32, `${kind.id} size ${map.cols}x${map.rows}`);
  // Every piece should still fit if placed again on the map without itself.
  map.objects.forEach((o, i) => {
    check(placementOk(map, o.cat, o.name, o.dir, o.gx, o.gy, i), `${kind.id}: ${objectId(o)} overlaps at ${o.gx},${o.gy}`);
  });
  const cats = new Set(map.objects.map((o) => o.cat));
  check(cats.has('walls') && cats.has('props') && cats.has('vehicles') && cats.has('flora'), `${kind.id} layers ${[...cats].join(',')}`);
  check(map.decals.length > 0, `${kind.id}: no splats`);
  const index = indexMap(map);
  check(fits(map.cols / 2, map.rows / 2, 0.22, index, map.cols, map.rows), `${kind.id}: the player's start is blocked`);
  const count = (cat: string) => map.objects.filter((o) => o.cat === cat).length;
  console.log(kind.id, { walls: count('walls'), props: count('props'), vehicles: count('vehicles'), flora: count('flora'), splats: map.decals.length });
}
const once = generateMap('city', 7);
check(JSON.stringify(generateMap('city', 7)) === JSON.stringify(once), 'same seed matches');
check(JSON.stringify(generateMap('city', 8)) !== JSON.stringify(once), 'different seed changes the map');

if (failed) {
  console.error(`${failed} failures`);
  process.exit(1);
}
console.log('asset checks passed');

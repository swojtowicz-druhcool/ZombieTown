// Asset, map and generator checks. src imports have no extensions, so this is bundled first:
//   npm test
import fs from 'node:fs';
import path from 'node:path';
import { catalog, pieceId, PLAYER, setManifests, setTileset, TILESETS, ZOMBIE_PACK } from '../src/catalog.ts';
import { generateMap, MAP_KINDS } from '../src/generate.ts';
import { fits, groundAt, indexMap, isTownMap, objectId, placementOk } from '../src/mapdata.ts';
import { FlowField } from '../src/pathfind.ts';
import type { TownMap } from '../src/types.ts';

let failed = 0;
function check(cond: boolean, message: string): void {
  if (cond) return;
  failed += 1;
  if (failed <= 40) console.error('FAIL', message);
}

const readJson = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
const tileDir = (id: string) => path.join('assets', 'tilesets', id);
const packDir = path.join('assets', 'characters', ZOMBIE_PACK);
const playerFile = path.join('assets', 'characters', PLAYER, 'player.json');
const manifests = new Map(TILESETS.map((t) => [t.id as string, readJson(path.join(tileDir(t.id), 'tileset.json'))]));
setManifests(manifests.get(TILESETS[0].id) ?? {}, readJson(path.join(packDir, 'zombies.json')), fs.existsSync(playerFile) ? readJson(playerFile) : undefined);

/** Every PNG with a facing, in subfolders too. */
function facingPngs(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) out.push(...facingPngs(path.join(dir, entry.name)));
    else if (/_[NESW]\.png$/.test(entry.name)) out.push(entry.name);
  }
  return out;
}

// ---------- Each tileset's manifest matches the art on disk ----------

const CW = ['e', 's', 'w', 'n'];
for (const set of TILESETS) {
  setTileset(manifests.get(set.id) ?? {});
  const dir = tileDir(set.id);
  check(catalog.tileset === set.id, `${set.id}: manifest is named ${catalog.tileset}`);
  const pngs = facingPngs(dir);
  check(Object.keys(catalog.pieces).length === pngs.length, `${set.id}: every png is a piece (${Object.keys(catalog.pieces).length} of ${pngs.length}); run npm run assets`);
  check(!!catalog.pieces[set.ground], `${set.id}: default ground ${set.ground} is missing`);
  for (const [id, def] of Object.entries(catalog.pieces)) {
    check(fs.existsSync(path.join(dir, def.file)), `${set.id} ${id}: missing ${def.file}`);
    check(def.size[0] === 128 * def.footprint[0] && def.size[1] === 256 * def.footprint[0], `${set.id} ${id}: canvas ${def.size} for footprint ${def.footprint}`);
    for (const b of def.boxes) {
      check(b.x0 < b.x1 && b.y0 < b.y1, `${set.id} ${id}: empty box`);
      check(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= def.footprint[0] && b.y1 <= def.footprint[1], `${set.id} ${id}: box outside its footprint`);
    }
    if (def.cat === 'ground' || def.cat === 'decals') check(def.boxes.length === 0, `${set.id} ${id}: flat pieces don't collide`);
  }
  for (const cat of ['ground', 'walls', 'props', 'vehicles', 'flora'] as const) {
    check(catalog.bases[cat].length > 0, `${set.id}: no ${cat} pieces`);
    for (const base of catalog.bases[cat]) {
      for (const dir of ['N', 'E', 'S', 'W'] as const) check(!!catalog.pieces[pieceId(base, dir)], `${set.id}: ${base} has no ${dir} facing`);
    }
  }
  // A straight wall's facings are one drawing turned: N, E, S, W stand on edges one step clockwise apart.
  let straight = 0;
  for (const base of catalog.bases.walls) {
    const edges = (['N', 'E', 'S', 'W'] as const).map((d) => catalog.pieces[pieceId(base, d)]?.edges ?? '');
    if (!edges.every((e) => e.length === 1)) continue;
    straight++;
    const turns = edges.every((e, i) => CW.indexOf(e) === (CW.indexOf(edges[0] ?? '') + i) % 4);
    check(turns, `${set.id}: ${base} facings stand on ${edges.join('/')}, which don't turn together`);
  }
  check(straight >= 10, `${set.id}: only ${straight} straight walls`);
}
// City walls in particular: N stands on the east edge, E south, S west, W north.
setTileset(manifests.get('zombiecity1') ?? {});
const cityTurns: Record<string, string> = { N: 'e', E: 's', S: 'w', W: 'n' };
for (const [dir, edge] of Object.entries(cityTurns)) {
  check(catalog.pieces[`Wall A1_${dir}`]?.edges === edge, `city Wall A1_${dir} stands on edge ${edge}, got "${catalog.pieces[`Wall A1_${dir}`]?.edges}"`);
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

// ---------- Saved maps only use pieces from their own tileset ----------

function checkMap(label: string, map: TownMap): void {
  check(isTownMap(map), `${label}: not a version 2 map`);
  if (!isTownMap(map)) return;
  const manifest = manifests.get(map.tileset);
  check(!!manifest, `${label}: unknown tileset ${map.tileset}`);
  if (!manifest) return;
  setTileset(manifest);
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
  setTileset(manifests.get(kind.tileset) ?? {});
  for (const seed of [7, 21, 99]) {
    const label = `${kind.id} #${seed}`;
    const map = generateMap(kind.id, seed);
    check(map.tileset === kind.tileset, `${label}: built on ${map.tileset}`);
    checkMap(label, map);
    check(map.cols === 32 && map.rows === 32, `${label} size ${map.cols}x${map.rows}`);
    // Every piece should still fit if placed again on the map without itself.
    map.objects.forEach((o, i) => {
      check(placementOk(map, o.cat, o.name, o.dir, o.gx, o.gy, i), `${label}: ${objectId(o)} overlaps at ${o.gx},${o.gy}`);
    });
    const cats = new Set(map.objects.map((o) => o.cat));
    check(cats.has('walls') && cats.has('props') && cats.has('vehicles') && cats.has('flora'), `${label} layers ${[...cats].join(',')}`);
    const index = indexMap(map);
    const start = { gx: map.cols / 2, gy: map.rows / 2 };
    check(fits(start.gx, start.gy, 0.22, index, map.cols, map.rows), `${label}: the player's start is blocked`);
    // Zombies path to the player: nearly all open ground must connect to the start.
    const flow = new FlowField(index, map.cols, map.rows, 0.22);
    flow.update(start.gx, start.gy);
    let open = 0;
    let reach = 0;
    for (let y = 0.5; y < map.rows; y += 1) {
      for (let x = 0.5; x < map.cols; x += 1) {
        if (!fits(x, y, 0.22, index, map.cols, map.rows)) continue;
        open++;
        if (flow.next(x, y)) reach++;
      }
    }
    check(reach / open > 0.95, `${label}: only ${reach} of ${open} open cells reach the player`);
    if (seed === 7) {
      const count = (cat: string) => map.objects.filter((o) => o.cat === cat).length;
      console.log(label, { walls: count('walls'), props: count('props'), vehicles: count('vehicles'), flora: count('flora'), decals: map.decals.length, reachable: `${reach}/${open}` });
    }
  }
}
setTileset(manifests.get('zombiecity1') ?? {});
const once = generateMap('city', 7);
check(JSON.stringify(generateMap('city', 7)) === JSON.stringify(once), 'same seed matches');
check(JSON.stringify(generateMap('city', 8)) !== JSON.stringify(once), 'different seed changes the map');

if (failed) {
  console.error(`${failed} failures`);
  process.exit(1);
}
console.log('asset checks passed');

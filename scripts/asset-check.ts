// Asset, map and generator checks. src imports have no extensions, so this is bundled first:
//   npm test
import fs from 'node:fs';
import path from 'node:path';
import { buyGun, buyLevels, buyStar, equipGun, gearOf, guns, gunStats, levelCap, levelCost, MAX_STARS, maxLevel, starCost, type Armory } from '../src/armory.ts';
import { attackMul, buyLevel, FEATS, hasFeat, MAX_LEVEL, xpCost, type Survivor } from '../src/survivor.ts';
import { checkDefs, DEF_NAMES, defs, perkText } from '../src/defs.ts';
import { canTake, PERKS, rollBoons, rollOffer } from '../src/perks.ts';
import { shapeNotes } from '../src/perkEditor.ts';
import { catalog, isMixedGround, MIXED_GROUND, pieceId, PLAYER, setManifests, setTileset, TILESETS, ZOMBIE_PACK } from '../src/catalog.ts';
import { DENSITIES, generateMap, MAP_KINDS } from '../src/generate.ts';
import { fits, groundAt, indexMap, inWater, isTownMap, isWaterGround, normalizeMap, objectId, placementOk, resizeMap, setGround } from '../src/mapdata.ts';
import { FlowField } from '../src/pathfind.ts';
import { NEIGHBOURS, PERIOD, spreadAlpha, spreadsAt, terrainOf, terrainOfBase } from '../src/terrain.ts';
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
      check(!isMixedGround(id.slice(0, -2), map.tileset), `${label}: mixed ground ${id} at ${x},${y}`);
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

// ---------- Water ----------

for (const set of TILESETS) {
  setTileset(manifests.get(set.id) ?? {});
  const wet = catalog.bases.ground.filter((b) => isWaterGround(pieceId(b, 'N')));
  check(wet.length > 0, `${set.id}: no water ground tiles`);
  check(!isWaterGround(set.ground), `${set.id}: the default ground shows water`);
  const full = wet.filter((b) => (['N', 'E', 'S', 'W'] as const).every((d) => {
    const w = catalog.pieces[pieceId(b, d)]?.water ?? [];
    return w.length === 1 && w[0]!.x0 === 0 && w[0]!.y0 === 0 && w[0]!.x1 === 1 && w[0]!.y1 === 1;
  }));
  check(full.length > 0, `${set.id}: no tile that is all water`);
  for (const [id, def] of Object.entries(catalog.pieces)) {
    if (def.water) check(def.cat === 'ground', `${set.id} ${id}: only ground shows water`);
    for (const b of def.water ?? []) check(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= 1 && b.y1 <= 1 && b.x0 < b.x1 && b.y0 < b.y1, `${set.id} ${id}: odd water box`);
  }
}

// Sizes and density sliders: ponds appear and stay crossable, the size is honoured, zero means none.
for (const kind of MAP_KINDS) {
  setTileset(manifests.get(kind.tileset) ?? {});
  const all = Object.fromEntries(DENSITIES.map((d) => [d.key, d.key === 'water' ? 0.25 : 2])) as Record<string, number>;
  for (const size of [16, 48]) {
    const label = `${kind.id} ${size}`;
    const map = generateMap(kind.id, 5, { size, density: all as never });
    check(map.cols === size && map.rows === size, `${label}: built ${map.cols}x${map.rows}`);
    checkMap(label, map);
    map.objects.forEach((o, i) => check(placementOk(map, o.cat, o.name, o.dir, o.gx, o.gy, i), `${label}: ${objectId(o)} overlaps`));
    const index = indexMap(map);
    check(index.water.length > 0, `${label}: no water at 25%`);
    const start = { gx: size / 2, gy: size / 2 };
    check(fits(start.gx, start.gy, 0.22, index, size, size) && !inWater(index, start.gx, start.gy), `${label}: the start is blocked or wet`);
    // Water slows but never blocks: a wet cell is still walkable.
    let wetOpen = 0;
    for (const b of index.water) if (fits((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 0.22, index, size, size)) wetOpen++;
    check(wetOpen > index.water.length * 0.8, `${label}: water is blocked`);
  }
  {
    // Pond edges use shore tiles, not only all-water ones.
    const map = generateMap(kind.id, 9, { density: { ...all, water: 0.2 } as never });
    const wetIds = Object.values(map.ground).filter((id) => isWaterGround(id));
    const shore = wetIds.filter((id) => (catalog.pieces[id]?.water ?? []).reduce((a, b) => a + (b.x1 - b.x0) * (b.y1 - b.y0), 0) < 0.7);
    check(shore.length > wetIds.length * 0.1, `${kind.id}: only ${shore.length} of ${wetIds.length} water cells are shore`);
  }
  const none = Object.fromEntries(DENSITIES.map((d) => [d.key, 0])) as Record<string, number>;
  const bare = generateMap(kind.id, 5, { density: none as never });
  check(indexMap(bare).water.length === 0, `${kind.id}: water at 0%`);
  check(!bare.objects.some((o) => o.cat === 'vehicles'), `${kind.id}: vehicles at 0%`);
}

// ---------- Terrain transitions ----------

for (const set of TILESETS) {
  setTileset(manifests.get(set.id) ?? {});
  for (const base of catalog.bases.ground) {
    check(!!terrainOf(pieceId(base, 'N')), `${set.id}: ${base} has no terrain; add it to TERRAINS in src/terrain.ts`);
    if (isWaterGround(pieceId(base, 'N'))) check(!terrainOfBase(set.id, base)?.takes, `${set.id}: water ${base} would take transitions`);
  }
  const styles = new Set(catalog.bases.ground.map((b) => terrainOf(pieceId(b, 'N'))?.spread).filter((s) => !!s));
  for (const style of styles) {
    if (!style) continue;
    // A spreading terrain fully covers the strip where it touches, and two cells taking the
    // same neighbour (one by its edge, one by its corner) agree along their shared edge.
    check(style.reach - style.amp - style.feather > 0.03, `${set.id}: an edge style leaves a seam where it touches`);
    for (let i = 0; i <= 20; i++) {
      const s = i / 20;
      for (const [dx, dy] of NEIGHBOURS.slice(0, 4)) {
        const u = dx > 0 ? 1 : dx < 0 ? 0 : s;
        const v = dy > 0 ? 1 : dy < 0 ? 0 : s;
        check(spreadAlpha(style, dx, dy, u, v, u + 3, v + 5) > 0.999, `${set.id}: spread fades at its edge`);
      }
      // Cell (0,0) takes (1,0) by its edge; cell (0,1) takes it by its corner; they share y = 1.
      const a = spreadAlpha(style, 1, 0, s, 1, s, 1);
      const b = spreadAlpha(style, 1, -1, s, 0, s, 1);
      check(Math.abs(a - b) < 1e-9, `${set.id}: spreads disagree across a shared edge`);
      check(Math.abs(spreadAlpha(style, 1, 0, s, 0.5, s, 0.5) - spreadAlpha(style, 1, 0, s, 0.5, s + PERIOD, 0.5 - PERIOD)) < 1e-9, `${set.id}: edge noise doesn't tile`);
    }
  }
}
{
  setTileset(manifests.get('zombierural1') ?? {});
  const map = generateMap('farm', 2);
  let spreads = 0;
  for (let x = 0; x < map.cols; x++) {
    for (let y = 0; y < map.rows; y++) {
      const list = spreadsAt(map, x, y);
      spreads += list.length;
      for (const s of list) check(!isWaterGround(s.id) && !isWaterGround(groundAt(map, x, y)), `farm: water blends at ${x},${y}`);
    }
  }
  check(spreads > 0, 'farm: no ground transitions');
}

// ---------- Mixed ground tiles stand for full ones ----------

for (const [tileset, table] of Object.entries(MIXED_GROUND)) {
  const manifest = manifests.get(tileset);
  check(!!manifest, `MIXED_GROUND: unknown tileset ${tileset}`);
  if (!manifest) continue;
  setTileset(manifest);
  for (const [mixed, full] of Object.entries(table)) {
    check(catalog.bases.ground.includes(full) && !isMixedGround(full), `${tileset}: ${mixed} stands for ${full}, which is not a full ground tile`);
    check(!!terrainOfBase(tileset, full), `${tileset}: ${full} has no terrain`);
  }
  // Old maps load with the full tile, facing kept.
  const [mixed, full] = Object.entries(table)[0] ?? ['', ''];
  const old = { version: 2, tileset, cols: 2, rows: 1, ground: {}, decals: [], objects: [] } as TownMap;
  setGround(old, 1, 0, pieceId(mixed, 'E'));
  check(groundAt(normalizeMap(old), 1, 0) === pieceId(full, 'E'), `${tileset}: ${mixed} doesn't load as ${full}`);
}

// ---------- Armory ----------

{
  for (const name of DEF_NAMES) {
    const problems = checkDefs(name, defs[name]);
    check(!problems.length, `data/${name}.json: ${problems.join('; ')}`);
  }
  for (const perk of defs.perks.perks) check(!/\{\w+%?\}/.test(perkText(perk)), `perk ${perk.id}: desc names a value it doesn't have`);
  // Painted perk and boss-bonus art must exist under assets/.
  for (const item of [...defs.perks.perks, ...defs.perks.boons]) {
    if (item.art) check(fs.existsSync(path.join('assets', item.art)), `${item.id}: art ${item.art} is missing`);
  }
  // Every shown perk tree is the diamond: tier 1 → two tier 2s → a capstone needing either → the elite perk.
  for (const b of defs.perks.branches) {
    const notes = shapeNotes(defs.perks, b.id);
    check(!notes.length, `perk tree ${b.id}: ${notes.join('; ')}`);
  }
  {
    // "Any one" requirements: the capstone opens with either tier-2 perk, not before.
    const cap = PERKS.find((p) => p.branch === 'fire' && p.capstone)!;
    const [a1, a2] = cap.req!;
    check(!canTake(cap, {}, 1) && canTake(cap, { [a1![0]]: a1![1] }, 1) && canTake(cap, { [a2![0]]: a2![1] }, 1), 'perks: an any-one requirement is not either-or');
    const hidden = new Set(defs.perks.branches.filter((b) => b.hidden).map((b) => b.id));
    const all = Object.fromEntries(PERKS.map((p) => [p.id, 0]));
    for (let i = 0; i < 50; i++) check(rollOffer(all, 99, 3).every((p) => !hidden.has(p.branch) && !p.trunk), 'perks: a level-up offered a vault or elite perk');
    check(rollBoons(3).length === 3 && new Set(rollBoons(3).map((b) => b.id)).size === 3, 'boss bonuses: an offer is not three different bonuses');
  }
  const GUNS = guns();
  check(GUNS.filter((g) => g.price === 0).length >= 1, 'armory: no free gun');
  check(levelCap(1) < levelCap(2) && levelCap(2) < levelCap(3) && levelCap(3) === maxLevel(), 'armory: level caps must rise with stars');
  for (const gun of GUNS) {
    const s0 = gunStats(gun.id);
    const top = gunStats(gun.id, { level: maxLevel(), stars: MAX_STARS });
    check(s0.damage > 0 && s0.interval > 0 && s0.pellets >= 1 && s0.range > 0, `armory ${gun.id}: odd base stats`);
    check(top.damage > s0.damage && top.interval < s0.interval && top[gun.special.stat] > s0[gun.special.stat], `armory ${gun.id}: upgrades do nothing`);
    for (let l = 2; l < maxLevel(); l++) check(levelCost(gun, l) > levelCost(gun, l - 1), `armory ${gun.id}: costs don't rise`);
  }
  const a: Armory = { cash: 100, modules: 0, owned: ['ar'], equipped: 'ar', gear: {} };
  check(!buyGun(a, 'sniper') && a.cash === 100, 'armory: bought a gun without the cash');
  check(!equipGun(a, 'sniper') && a.equipped === 'ar', 'armory: equipped a gun not owned');
  check(buyLevels(a, 'ar') === 1 && a.cash === 100 - levelCost(GUNS[0]!, 1) && gearOf(a, 'ar').level === 2, 'armory: level not bought');
  a.cash = 1e9;
  check(buyLevels(a, 'ar', 1000) === levelCap(1) - 2 && gearOf(a, 'ar').level === levelCap(1), 'armory: levels go past the 1-star cap');
  check(!buyStar(a, 'ar'), 'armory: a star bought without modules');
  a.modules = starCost(1);
  check(buyStar(a, 'ar') && gearOf(a, 'ar').stars === 2 && a.modules === 0, 'armory: star not bought');
  check(buyLevels(a, 'ar') === 1, 'armory: a star did not open more levels');
  a.modules = 999;
  check(!buyStar(a, 'ar'), 'armory: a star bought below the cap');
  check(buyGun(a, 'shotgun') && a.equipped === 'shotgun' && !buyGun(a, 'shotgun'), 'armory: buying a gun equips it once');
  check(buyLevels(a, 'sniper') === 0, 'armory: upgraded a gun not owned');
  // Survivor levels.
  const sv: Survivor = { level: 1, xp: xpCost(1) + xpCost(2) - 1, lifetime: 0 };
  check(buyLevel(sv, 5) === 1 && sv.level === 2, 'survivor: levels bought past the xp');
  check(attackMul(10) > attackMul(1), 'survivor: levels add no attack');
  check(FEATS.every((f, i) => f.level === (i + 1) * 10 && f.level <= MAX_LEVEL), 'survivor: a feat every ten levels');
  check(!hasFeat('frostbite', { level: 9, xp: 0, lifetime: 0 }) && hasFeat('frostbite', { level: 10, xp: 0, lifetime: 0 }), 'survivor: feats unlock at their level');
}

// Resizing keeps the map square and drops what no longer fits.
setTileset(manifests.get('zombiecity1') ?? {});
const big = generateMap('city', 3);
resizeMap(big, 20);
check(big.cols === 20 && big.rows === 20, 'resize to 20');
checkMap('resized city', big);

if (failed) {
  console.error(`${failed} failures`);
  process.exit(1);
}
console.log('asset checks passed');

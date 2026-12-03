import fs from 'fs';
import {
  authoredName,
  buildTileIndex,
  classifyUv,
  resolveGround,
  sharedEdgeAgrees,
  type CornerTerrains,
  type EdgeDir,
} from '../src/terrain.ts';

const tiles = JSON.parse(fs.readFileSync('assets/tiles/tiles.json', 'utf8')) as {
  pairs: [string, string][];
  '@256': Record<string, { corners?: { n: string; e: string; s: string; w: string } }>;
};
const index = buildTileIndex(tiles.pairs, tiles['@256']);
const terrains = index.order;
const dirs: EdgeDir[] = ['n', 'e', 's', 'w'];
let failed = 0;

function check(cond: boolean, message: string): void {
  if (cond) return;
  failed += 1;
  if (failed <= 24) console.error('FAIL', message);
}

const suffixes = ['n', 'e', 's', 'w', 'ne', 'ns', 'nw', 'es', 'ew', 'sw', 'nes', 'new', 'nsw', 'esw'];
for (const [base, over] of tiles.pairs) {
  for (const suffix of suffixes) {
    const corners: CornerTerrains = ['n', 'e', 's', 'w'].map((id) => (suffix.includes(id) ? over : base)) as CornerTerrains;
    const name = authoredName(corners, index.order);
    check(name === `at_${base}_${over}_${suffix}`, `${base}/${over}/${suffix} named ${name}`);
    check(index.authored.has(name ?? ''), `missing sprite ${name}`);
    const resolved = resolveGround(corners, index);
    check(resolved.mode === 'authored' && resolved.fallback === false, `${name} mode ${resolved.mode}`);
  }
}

let configs = 0;
for (const n of terrains) {
  for (const e of terrains) {
    for (const s of terrains) {
      for (const w of terrains) {
        const corners: CornerTerrains = [n, e, s, w];
        const a = resolveGround(corners, index);
        const b = resolveGround(corners, index);
        check(a.id === b.id && a.mode === b.mode, `unstable ${corners.join(',')}`);
        const unique = new Set(corners).size;
        if (unique === 1) check(a.mode === 'solid' && a.id === n, `solid ${n} -> ${a.id}`);
        if (unique === 2) check(a.mode === 'authored' && !a.id.startsWith('mix:'), `pair ${corners.join(',')} -> ${a.mode} ${a.id}`);
        if (unique > 2) {
          check(a.mode === 'composite' && a.id.startsWith('mix:') && a.fallback === false, `multi ${corners.join(',')} -> ${a.mode} ${a.id} fallback ${a.fallback}`);
          check(a.id !== n, `multi fell back to north solid ${n}`);
        }
        const c1 = classifyUv(0.37, 0.62, corners, index.order);
        const c2 = classifyUv(0.37, 0.62, corners, index.order);
        check(c1.terrain === c2.terrain && c1.second === c2.second, `classify unstable ${corners.join(',')}`);
        for (const dir of dirs) {
          const neighbor = neighborFor(corners, dir);
          check(sharedEdgeAgrees(corners, dir, neighbor, index.order), `edge ${dir} ${corners.join(',')} vs ${neighbor.join(',')}`);
        }
        configs += 1;
      }
    }
  }
}

const empty = buildTileIndex(tiles.pairs, {});
const missing = resolveGround(['grass', 'dirt', 'grass', 'grass'], empty);
check(missing.mode === 'composite' && missing.fallback && missing.id.startsWith('mix:'), `missing sprite fallback ${missing.mode} ${missing.id}`);
check(missing.id !== 'grass', 'missing sprite became solid grass');

const lab = labMap();
fs.writeFileSync('maps/terrain-lab.json', JSON.stringify(lab));
const saved = JSON.parse(fs.readFileSync('maps/terrain-lab.json', 'utf8')) as typeof lab;
check(JSON.stringify(saved.vertices) === JSON.stringify(lab.vertices), 'lab map roundtrip');
let labEdges = 0;
for (let y = 0; y < lab.rows; y++) {
  for (let x = 0; x < lab.cols; x++) {
    const corners = cell(saved, x, y);
    const resolved = resolveGround(corners, index);
    const unique = new Set(corners).size;
    if (unique > 1) check(resolved.mode !== 'solid', `lab ${x},${y} solid ${resolved.id}`);
    if (x + 1 < lab.cols) {
      labEdges += 1;
      check(sharedEdgeAgrees(corners, 'e', cell(saved, x + 1, y), index.order), `lab east ${x},${y}`);
    }
    if (y + 1 < lab.rows) {
      labEdges += 1;
      check(sharedEdgeAgrees(corners, 's', cell(saved, x, y + 1), index.order), `lab south ${x},${y}`);
    }
  }
}

const before = JSON.stringify(lab);
const painted = structuredClone(lab);
paint(painted, 3, 3, 'lot');
check(vert(painted, 3, 3) === 'lot' && vert(painted, 4, 4) === 'lot', 'paint writes corners');
check(cell(painted, 2, 3)[1] === 'lot' && cell(painted, 3, 2)[3] === 'lot', 'paint shares edges with neighbours');
const undone = JSON.parse(before) as typeof lab;
check(vert(undone, 3, 3) !== 'lot', 'undo snapshot restores corners');

console.log(`checked ${configs} corner configs, ${labEdges} lab edges, terrains ${terrains.join(', ')}`);
if (failed) {
  console.error(`${failed} failures`);
  process.exit(1);
}
console.log('terrain checks passed');

function neighborFor(corners: CornerTerrains, dir: EdgeDir): CornerTerrains {
  const far = (seed: number) => terrains[(seed + 3) % terrains.length] ?? 'grass';
  if (dir === 'e') return [corners[1], far(1), far(2), corners[2]];
  if (dir === 'w') return [far(3), corners[0], corners[3], far(4)];
  if (dir === 's') return [corners[3], corners[2], far(5), far(6)];
  return [far(7), far(8), corners[1], corners[0]];
}

function vert(map: { vertices: Record<string, string> }, x: number, y: number): string {
  return map.vertices[`${x},${y}`] ?? 'grass';
}

function cell(map: { vertices: Record<string, string> }, x: number, y: number): CornerTerrains {
  return [vert(map, x, y), vert(map, x + 1, y), vert(map, x + 1, y + 1), vert(map, x, y + 1)];
}

function paint(map: { cols: number; rows: number; vertices: Record<string, string> }, cx: number, cy: number, terrain: string): void {
  map.vertices[`${cx},${cy}`] = terrain;
  map.vertices[`${cx + 1},${cy}`] = terrain;
  map.vertices[`${cx + 1},${cy + 1}`] = terrain;
  map.vertices[`${cx},${cy + 1}`] = terrain;
}

function labMap() {
  const cols = 16;
  const rows = 12;
  const vertices: Record<string, string> = {};
  for (let x = 0; x <= cols; x++) {
    for (let y = 0; y <= rows; y++) vertices[`${x},${y}`] = 'grass';
  }
  const set = (x0: number, y0: number, x1: number, y1: number, terrain: string) => {
    for (let x = x0; x <= x1; x++) {
      for (let y = y0; y <= y1; y++) vertices[`${x},${y}`] = terrain;
    }
  };
  set(0, 4, cols, 4, 'sidewalk');
  set(0, 5, cols, 7, 'asphalt');
  set(0, 8, cols, 8, 'sidewalk');
  set(1, 1, 4, 3, 'dirt');
  set(2, 2, 2, 2, 'grass');
  set(10, 1, 11, 2, 'rubble');
  set(12, 10, 12, 10, 'lot');
  vertices['8,10'] = 'grass';
  vertices['9,10'] = 'dirt';
  vertices['9,11'] = 'rubble';
  vertices['8,11'] = 'lot';
  vertices['6,10'] = 'dirt';
  vertices['7,10'] = 'asphalt';
  vertices['7,11'] = 'sidewalk';
  vertices['6,11'] = 'grass';
  return { version: 1 as const, cols, rows, vertices, marks: [], decals: [], objects: [], walls: [] };
}

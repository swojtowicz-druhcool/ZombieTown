// Make dist/ stand on its own, with no server behind it (the Android app, any static host):
// copy the art into dist/assets, and the levels into dist/maps with an index.json listing them in
// play order. Run after `vite build` (npm run build:app does both).
// Then report the art's size, and how much of it no manifest names (candidates to leave out).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listLevels } from '../maps-api.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const assets = path.join(root, 'assets');
const SKIP = new Set(['.md', '.txt', '.tmp']);

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/index.html is missing: run `npm run build` first.');
  process.exit(1);
}

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

// Art.
const outAssets = path.join(dist, 'assets');
fs.rmSync(outAssets, { recursive: true, force: true });
let bytes = 0;
const files = walk(assets).filter((f) => !SKIP.has(path.extname(f).toLowerCase()));
for (const file of files) {
  const dest = path.join(outAssets, path.relative(assets, file));
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(file, dest);
  bytes += fs.statSync(file).size;
}

// Levels.
const outMaps = path.join(dist, 'maps');
fs.rmSync(outMaps, { recursive: true, force: true });
fs.mkdirSync(outMaps, { recursive: true });
const levels = listLevels();
for (const { id } of levels) fs.copyFileSync(path.join(root, 'maps', `${id}.json`), path.join(outMaps, `${id}.json`));
fs.writeFileSync(path.join(outMaps, 'index.json'), JSON.stringify(levels));

// Which images a manifest names: tilesets name files in their own folder, the zombie pack in its
// folder, the player under assets/characters.
const named = new Set();
const pngRefs = (json) => JSON.stringify(json).match(/[^"]+\.png/g) ?? [];
for (const set of fs.readdirSync(path.join(assets, 'tilesets'))) {
  const dir = path.join(assets, 'tilesets', set);
  const manifest = path.join(dir, 'tileset.json');
  if (!fs.existsSync(manifest)) continue;
  const json = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  for (const ref of pngRefs(json)) named.add(path.join(dir, ref));
  // A piece without a file falls back to <id>.png.
  for (const id of Object.keys(json.pieces ?? {})) named.add(path.join(dir, `${id}.png`));
}
for (const pack of fs.readdirSync(path.join(assets, 'characters'))) {
  const dir = path.join(assets, 'characters', pack);
  for (const name of ['zombies.json', 'player.json']) {
    const manifest = path.join(dir, name);
    if (!fs.existsSync(manifest)) continue;
    const base = name === 'player.json' ? path.join(assets, 'characters') : dir;
    for (const ref of pngRefs(JSON.parse(fs.readFileSync(manifest, 'utf8')))) named.add(path.join(base, ref));
  }
}
const pngs = files.filter((f) => f.endsWith('.png'));
const unnamed = pngs.filter((f) => !named.has(f));
const size = (list) => list.reduce((n, f) => n + fs.statSync(f).size, 0);
const mb = (n) => `${(n / 1024 / 1024).toFixed(1)} MB`;

console.log(`dist/assets: ${files.length} files, ${mb(bytes)}`);
console.log(`dist/maps: ${levels.length} level(s): ${levels.map((l) => l.id).join(', ')}`);
console.log(`Images no manifest names: ${unnamed.length} of ${pngs.length}, ${mb(size(unnamed))}`);
const byFolder = new Map();
for (const f of unnamed) {
  const key = path.relative(assets, f).split(path.sep).slice(0, 2).join('/');
  byFolder.set(key, (byFolder.get(key) ?? 0) + fs.statSync(f).size);
}
for (const [folder, n] of [...byFolder].sort((a, b) => b[1] - a[1])) console.log(`  ${folder}: ${mb(n)}`);

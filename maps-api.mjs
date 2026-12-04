import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const mapsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'maps');
const orderFile = path.join(mapsDir, '_order.json');

export function levelTitle(id) {
  return id.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function levelPath(id) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,40}$/i.test(id)) return null;
  const file = path.resolve(mapsDir, `${id}.json`);
  const rel = path.relative(mapsDir, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return file;
}

function mapIds() {
  if (!fs.existsSync(mapsDir)) return [];
  return fs
    .readdirSync(mapsDir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.slice(0, -'.json'.length))
    .filter((id) => levelPath(id));
}

function readOrder() {
  try {
    const data = JSON.parse(fs.readFileSync(orderFile, 'utf8'));
    if (Array.isArray(data)) return data.filter((id) => typeof id === 'string');
  } catch {
    /* missing or unreadable order uses the file list */
  }
  return [];
}

function writeOrder(ids) {
  fs.mkdirSync(mapsDir, { recursive: true });
  fs.writeFileSync(orderFile, JSON.stringify(ids));
}

/** Saved order first, then any new maps at the bottom. */
export function displayIds() {
  const files = mapIds();
  const known = new Set(files);
  const saved = readOrder().filter((id) => known.has(id));
  const placed = new Set(saved);
  const rest = files.filter((id) => !placed.has(id)).sort((a, b) => a.localeCompare(b));
  return [...saved, ...rest];
}

export function listLevels() {
  return displayIds().map((id) => ({ id, title: levelTitle(id) }));
}

export function orderLevels(ids) {
  if (!Array.isArray(ids)) throw new Error('bad order');
  const known = new Set(mapIds());
  const next = [];
  for (const id of ids) {
    if (typeof id === 'string' && known.has(id) && !next.includes(id)) next.push(id);
  }
  for (const id of displayIds()) {
    if (!next.includes(id)) next.push(id);
  }
  writeOrder(next);
  return listLevels();
}

export function renameLevel(from, to) {
  if (from === to) return listLevels();
  const src = levelPath(from);
  const dest = levelPath(to);
  if (!src || !dest) throw new Error('bad id');
  if (!fs.existsSync(src)) throw new Error('missing');
  if (fs.existsSync(dest)) throw new Error('exists');
  const next = displayIds().map((id) => (id === from ? to : id));
  fs.renameSync(src, dest);
  writeOrder(next);
  return listLevels();
}

export function deleteLevel(id) {
  const file = levelPath(id);
  if (!file || !fs.existsSync(file)) throw new Error('missing');
  const next = displayIds().filter((item) => item !== id);
  fs.unlinkSync(file);
  writeOrder(next);
  return listLevels();
}

export function isMapBody(data) {
  return Boolean(data && data.version === 2 && typeof data.cols === 'number' && data.ground && typeof data.ground === 'object');
}

export function writeLevel(id, data) {
  const file = levelPath(id);
  if (!file) throw new Error('bad id');
  const existed = fs.existsSync(file);
  fs.mkdirSync(mapsDir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
  if (!existed) {
    const ids = displayIds().filter((item) => item !== id);
    ids.push(id);
    writeOrder(ids);
  }
  return file;
}

const collisionFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'assets', 'collision.json');
const collisionKeyRe = /^(buildings|props|vehicles|camp|barricades)\/[a-z0-9_-]{1,60}$/i;

/** Collision boxes per piece, keyed `cat/name`. Missing file means every piece uses its footprint. */
export function readCollision() {
  try {
    return JSON.parse(fs.readFileSync(collisionFile, 'utf8'));
  } catch {
    return {};
  }
}

export function isCollisionBody(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  return Object.entries(data).every(
    ([key, list]) =>
      collisionKeyRe.test(key) &&
      Array.isArray(list) &&
      list.length <= 32 &&
      list.every(
        (b) => b && typeof b === 'object' && ['x0', 'y0', 'x1', 'y1'].every((k) => typeof b[k] === 'number' && Number.isFinite(b[k])),
      ),
  );
}

export function writeCollision(data) {
  const sorted = {};
  for (const key of Object.keys(data).sort()) {
    sorted[key] = data[key].map((b) => ({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }));
  }
  const tmp = `${collisionFile}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(sorted, null, 1)}\n`);
  fs.renameSync(tmp, collisionFile);
  return collisionFile;
}

// Game definitions (guns, zombies, perks), edited in the game editor.
const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');
const DATA_NAMES = new Set(['guns', 'zombies', 'perks']);

/** The file of a definition name, or null for a name that isn't one. */
export function dataPath(name) {
  return DATA_NAMES.has(name) ? path.join(dataDir, `${name}.json`) : null;
}

export function readData(name) {
  const file = dataPath(name);
  if (!file) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function isDataBody(name, data) {
  if (!dataPath(name) || !data || typeof data !== 'object' || Array.isArray(data)) return false;
  return JSON.stringify(data).length < 512 * 1024;
}

export function writeData(name, data) {
  const file = dataPath(name);
  if (!file) throw new Error('bad name');
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
  fs.renameSync(tmp, file);
  return file;
}

import fs from 'node:fs';

const html = fs.readFileSync('assets/demo/index.html', 'utf8');
const start = html.indexOf('const D = ');
const end = html.indexOf('const STATES');
if (start < 0 || end < 0) throw new Error('sample data not found in demo');
let src = html.slice(start + 'const D = '.length, end).trim();
if (src.endsWith(';')) src = src.slice(0, -1);
const D = Function('return ' + src)();
const map = {
  version: 1,
  cols: D.N,
  rows: D.N,
  vertices: D.vertex,
  marks: D.marks,
  decals: D.decals,
  objects: D.objects,
  walls: D.walls.map((w) => ({ gx: w.gx, gy: w.gy, type: w.type, gate: w.gate })),
};
fs.mkdirSync('maps', { recursive: true });
fs.writeFileSync('maps/town.json', JSON.stringify(map));
console.log(`cols ${map.cols} vertices ${Object.keys(map.vertices).length} objects ${map.objects.length} walls ${map.walls.length}`);

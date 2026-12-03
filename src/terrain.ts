/** Corner order is n, e, s, w = vertices (x,y), (x+1,y), (x+1,y+1), (x,y+1). */

export type CornerId = 'n' | 'e' | 's' | 'w';
export type CornerTerrains = [string, string, string, string];
export type EdgeDir = 'n' | 'e' | 's' | 'w';

export const CORNER_IDS: readonly CornerId[] = ['n', 'e', 's', 'w'];

/** Warp stays off this close to a shared edge so both tiles classify it the same way. */
export const EDGE_LOCK = 0.04;

export interface TerrainStyle {
  amp: number;
  freq: number;
  sharp: number;
}

export interface TileIndex {
  order: string[];
  authored: Set<string>;
}

export interface GroundResolve {
  id: string;
  mode: 'solid' | 'authored' | 'composite';
  corners: CornerTerrains;
  fallback: boolean;
  detail: string;
}

interface StyleRule {
  amp: number;
  freq: number;
  sharp: number;
}

const DEFAULT_STYLE: TerrainStyle = { amp: 0.11, freq: 3, sharp: 2.1 };

/** Pair styles stay in tile space and differ by material. freq is an integer so noise repeats every tile. */
const STYLES: Record<string, StyleRule> = {
  'dirt|grass': { amp: 0.18, freq: 3, sharp: 1.35 },
  'grass|rubble': { amp: 0.15, freq: 4, sharp: 1.55 },
  'grass|sidewalk': { amp: 0.055, freq: 2, sharp: 3.3 },
  'asphalt|grass': { amp: 0.1, freq: 3, sharp: 1.85 },
  'grass|lot': { amp: 0.17, freq: 3, sharp: 1.4 },
  'dirt|rubble': { amp: 0.14, freq: 4, sharp: 1.6 },
  'dirt|sidewalk': { amp: 0.05, freq: 2, sharp: 3.4 },
  'asphalt|dirt': { amp: 0.09, freq: 3, sharp: 2 },
  'dirt|lot': { amp: 0.12, freq: 3, sharp: 1.7 },
  'rubble|sidewalk': { amp: 0.07, freq: 3, sharp: 2.5 },
  'asphalt|rubble': { amp: 0.08, freq: 4, sharp: 2.2 },
  'lot|rubble': { amp: 0.13, freq: 3, sharp: 1.65 },
  'asphalt|sidewalk': { amp: 0.032, freq: 2, sharp: 4 },
  'lot|sidewalk': { amp: 0.05, freq: 2, sharp: 3.2 },
  'asphalt|lot': { amp: 0.08, freq: 3, sharp: 2.2 },
};

export function styleKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function terrainStyle(a: string, b: string): TerrainStyle {
  if (a === b) return { amp: 0, freq: 1, sharp: 4 };
  return STYLES[styleKey(a, b)] ?? DEFAULT_STYLE;
}

export function buildTileIndex(
  pairs: readonly (readonly [string, string])[],
  tiles: Record<string, { corners?: { n: string; e: string; s: string; w: string } }>,
): TileIndex {
  const order: string[] = [];
  const add = (name: string) => {
    if (name && !order.includes(name)) order.push(name);
  };
  for (const [base, over] of pairs) {
    add(base);
    add(over);
  }
  const authored = new Set<string>();
  for (const [name, def] of Object.entries(tiles)) {
    const c = def.corners;
    if (c) {
      add(c.n);
      add(c.e);
      add(c.s);
      add(c.w);
    }
    if (name.startsWith('at_')) authored.add(name);
  }
  return { order, authored };
}

export function authoredName(corners: CornerTerrains, order: readonly string[]): string | null {
  const unique = [...new Set(corners)];
  if (unique.length !== 2) return null;
  const [a, b] = unique;
  const ra = rankOf(a, order);
  const rb = rankOf(b, order);
  const base = ra <= rb ? a : b;
  const over = base === a ? b : a;
  const suffix = CORNER_IDS.filter((_, i) => corners[i] === over).join('');
  if (!suffix) return null;
  return `at_${base}_${over}_${suffix}`;
}

export function resolveGround(corners: CornerTerrains, index: TileIndex): GroundResolve {
  const unique = [...new Set(corners)];
  if (unique.length <= 1) {
    const terrain = unique[0] || 'grass';
    return { id: terrain, mode: 'solid', corners, fallback: false, detail: terrain };
  }
  if (unique.length === 2) {
    const name = authoredName(corners, index.order);
    if (name && index.authored.has(name)) {
      return { id: name, mode: 'authored', corners, fallback: false, detail: name };
    }
    return {
      id: mixId(corners),
      mode: 'composite',
      corners,
      fallback: true,
      detail: name ? `missing ${name}` : 'missing pair',
    };
  }
  return {
    id: mixId(corners),
    mode: 'composite',
    corners,
    fallback: false,
    detail: `${unique.length} terrains`,
  };
}

export function mixId(corners: CornerTerrains): string {
  return `mix:${corners.join('|')}`;
}

export interface Classified {
  terrain: string;
  second: string;
  cover: number;
}

export function classifyUv(u: number, v: number, corners: CornerTerrains, order: readonly string[]): Classified {
  const uu = clamp(u, 0, 1);
  const vv = clamp(v, 0, 1);
  const edge = nearestEdge(uu, vv, corners);
  const fade = smoothstep(EDGE_LOCK, 0.32, edge.dist);
  const pair = edge.dist < 0.28 ? [edge.a, edge.b] : topTwo(uu, vv, corners, order);
  const style = terrainStyle(pair[0], pair[1]);
  const n = periodicNoise(uu * style.freq, vv * style.freq);
  const wu = uu + n.x * style.amp * fade;
  const wv = vv + n.y * style.amp * fade;
  const scored = scoreCorners(wu, wv, corners, order, style.sharp);
  const best = scored[0];
  const next = scored[1];
  if (!best) return { terrain: 'grass', second: 'grass', cover: 1 };
  if (!next || best.t === next.t) return { terrain: best.t, second: best.t, cover: 1 };
  const cover = clamp((best.w - next.w) / (best.w * 0.14), 0, 1);
  return { terrain: best.t, second: next.t, cover };
}

export function pixelToUv(px: number, py: number, width: number, height: number): { u: number; v: number } {
  const sx = px + 0.5 - width / 2;
  const sy = py + 0.5;
  const hw = width / 2;
  const hh = height / 2;
  return {
    u: (sx / hw + sy / hh) / 2,
    v: (sy / hh - sx / hw) / 2,
  };
}

export function insideDiamond(u: number, v: number): boolean {
  return u >= -0.002 && v >= -0.002 && u <= 1.002 && v <= 1.002;
}

export function edgeSampleUv(dir: EdgeDir, t: number, inset: number): { u: number; v: number } {
  if (dir === 'n') return { u: t, v: inset };
  if (dir === 's') return { u: t, v: 1 - inset };
  if (dir === 'w') return { u: inset, v: t };
  return { u: 1 - inset, v: t };
}

const OPPOSITE: Record<EdgeDir, EdgeDir> = { n: 's', s: 'n', e: 'w', w: 'e' };

/** True when two cells agree along the edge they share. `dir` is the edge of `corners`. */
export function sharedEdgeAgrees(
  corners: CornerTerrains,
  dir: EdgeDir,
  neighbor: CornerTerrains,
  order: readonly string[],
): boolean {
  const other = OPPOSITE[dir];
  for (const t of [0.08, 0.32, 0.5, 0.68, 0.92]) {
    const a = classifyUv(edgeSampleUv(dir, t, 0.01).u, edgeSampleUv(dir, t, 0.01).v, corners, order);
    const bUv = edgeSampleUv(other, t, 0.01);
    const b = classifyUv(bUv.u, bUv.v, neighbor, order);
    if (a.terrain !== b.terrain) return false;
  }
  return true;
}

function rankOf(name: string, order: readonly string[]): number {
  const i = order.indexOf(name);
  return i === -1 ? 1000 : i;
}

function nearestEdge(u: number, v: number, corners: CornerTerrains): { a: string; b: string; dist: number } {
  const edges = [
    { a: corners[0], b: corners[1], dist: v },
    { a: corners[1], b: corners[2], dist: 1 - u },
    { a: corners[3], b: corners[2], dist: 1 - v },
    { a: corners[0], b: corners[3], dist: u },
  ];
  let best = edges[0];
  for (const edge of edges) if (edge.dist < best.dist) best = edge;
  return best;
}

function topTwo(u: number, v: number, corners: CornerTerrains, order: readonly string[]): [string, string] {
  const scored = scoreCorners(u, v, corners, order, 1);
  return [scored[0]?.t ?? 'grass', scored[1]?.t ?? scored[0]?.t ?? 'grass'];
}

function scoreCorners(
  u: number,
  v: number,
  corners: CornerTerrains,
  order: readonly string[],
  sharp: number,
): { t: string; w: number; rank: number }[] {
  const pts = [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ];
  const scored = pts.map(([cu, cv], i) => {
    const du = u - cu;
    const dv = v - cv;
    const base = 1 / (du * du + dv * dv + 0.02);
    const t = corners[i] || 'grass';
    return { t, w: base ** sharp, rank: rankOf(t, order) };
  });
  scored.sort((a, b) => b.w - a.w || b.rank - a.rank || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  return scored;
}

function periodicNoise(u: number, v: number): { x: number; y: number } {
  const p = Math.PI * 2;
  const x = Math.sin(u * p) * Math.cos(v * p)
    + 0.5 * Math.sin((u * 2 + v) * p)
    + 0.35 * Math.cos((u * 3 - v * 2) * p);
  const y = Math.cos(u * p) * Math.sin(v * p)
    + 0.5 * Math.cos((u * 2 - v) * p)
    + 0.35 * Math.sin((u + v * 3) * p);
  return { x: x / 1.85, y: y / 1.85 };
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

// Flow-field pathfinding: one distance map from the target, shared by every zombie.
import { fits, inWater, type MapIndex } from './mapdata';

/** Nav nodes per grid cell, along each axis. */
const RES = 3;
const STEP = 1 / RES;
const DIAG = Math.SQRT2;
/** Steps through water cost this much more: zombies wade in only when going round is far longer. */
const WATER_COST = 2.5;
/** The eight neighbours, as [dx, dy, cost]. */
const NEIGHBOURS: [number, number, number][] = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, DIAG], [1, -1, DIAG], [-1, 1, DIAG], [-1, -1, DIAG],
];

/** Walkable nodes for one body size, and the distance from each to the target. */
export class FlowField {
  readonly w: number;
  readonly h: number;
  private open: Uint8Array;
  /** Cost multiplier for stepping onto each node. */
  private cost: Float32Array;
  private dist: Float64Array;
  private targetNode = -1;

  constructor(index: MapIndex, cols: number, rows: number, readonly radius: number) {
    this.w = cols * RES;
    this.h = rows * RES;
    this.open = new Uint8Array(this.w * this.h);
    this.cost = new Float32Array(this.w * this.h).fill(1);
    this.dist = new Float64Array(this.w * this.h).fill(Infinity);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const gx = (x + 0.5) * STEP;
        const gy = (y + 0.5) * STEP;
        this.open[y * this.w + x] = fits(gx, gy, radius, index, cols, rows) ? 1 : 0;
        if (index.water.length && inWater(index, gx, gy)) this.cost[y * this.w + x] = WATER_COST;
      }
    }
  }

  node(gx: number, gy: number): number {
    const x = Math.floor(gx * RES);
    const y = Math.floor(gy * RES);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return -1;
    return y * this.w + x;
  }

  private walkable(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h && this.open[y * this.w + x] === 1;
  }

  /** The open node nearest to a point, searching outward a little; -1 if none is close. */
  private nearestOpen(gx: number, gy: number): number {
    const cx = Math.floor(gx * RES);
    const cy = Math.floor(gy * RES);
    for (let r = 0; r <= 3; r++) {
      let best = -1;
      let bestD = Infinity;
      for (let y = cy - r; y <= cy + r; y++) {
        for (let x = cx - r; x <= cx + r; x++) {
          if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) !== r || !this.walkable(x, y)) continue;
          const d = Math.hypot((x + 0.5) * STEP - gx, (y + 0.5) * STEP - gy);
          if (d < bestD) {
            bestD = d;
            best = y * this.w + x;
          }
        }
      }
      if (best >= 0) return best;
    }
    return -1;
  }

  /** Recompute distances if the target moved to another node. */
  update(gx: number, gy: number): void {
    const start = this.nearestOpen(gx, gy);
    if (start < 0 || start === this.targetNode) return;
    this.targetNode = start;
    const { w, dist } = this;
    dist.fill(Infinity);
    dist[start] = 0;
    const heap = new MinHeap();
    heap.push(start, 0);
    while (heap.size) {
      const [i, d] = heap.pop();
      if (d > dist[i]!) continue;
      const x = i % w;
      const y = (i - x) / w;
      for (const [dx, dy, cost] of NEIGHBOURS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!this.walkable(nx, ny)) continue;
        // No cutting corners past a wall.
        if (dx && dy && (!this.walkable(x + dx, y) || !this.walkable(x, y + dy))) continue;
        const j = ny * w + nx;
        const nd = d + cost * this.cost[j]!;
        if (nd < dist[j]!) {
          dist[j] = nd;
          heap.push(j, nd);
        }
      }
    }
  }

  /**
   * Grid-space point to head for: the centre of the neighbouring node closest to the target.
   * Null when there is no path from here.
   */
  next(gx: number, gy: number): { gx: number; gy: number } | null {
    let here = this.node(gx, gy);
    if (here < 0 || !this.open[here] || this.dist[here] === Infinity) here = this.nearestOpen(gx, gy);
    if (here < 0 || this.dist[here] === Infinity) return null;
    const x = here % this.w;
    const y = (here - x) / this.w;
    let best = here;
    let bestD = this.dist[here]!;
    for (const [dx, dy] of NEIGHBOURS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!this.walkable(nx, ny)) continue;
      if (dx && dy && (!this.walkable(x + dx, y) || !this.walkable(x, y + dy))) continue;
      const d = this.dist[ny * this.w + nx]!;
      if (d < bestD) {
        bestD = d;
        best = ny * this.w + nx;
      }
    }
    const bx = best % this.w;
    const by = (best - bx) / this.w;
    return { gx: (bx + 0.5) * STEP, gy: (by + 0.5) * STEP };
  }

  /** True if a body of this size could walk straight from a to b without wading: water sends it to the flow field, which weighs going round. */
  clear(ax: number, ay: number, bx: number, by: number): boolean {
    const len = Math.hypot(bx - ax, by - ay);
    const steps = Math.ceil(len / (STEP * 0.5));
    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const i = this.node(ax + (bx - ax) * t, ay + (by - ay) * t);
      if (i < 0 || !this.open[i] || this.cost[i] !== 1) return false;
    }
    return true;
  }
}

/** A binary min-heap of node indexes keyed by distance. */
class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];

  get size(): number {
    return this.ids.length;
  }

  push(id: number, key: number): void {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      ids[i] = ids[p]!;
      keys[i] = keys[p]!;
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }

  pop(): [number, number] {
    const { ids, keys } = this;
    const top: [number, number] = [ids[0]!, keys[0]!];
    const lastId = ids.pop()!;
    const lastKey = keys.pop()!;
    const n = ids.length;
    if (n) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= n) break;
        const r = l + 1;
        const c = r < n && keys[r]! < keys[l]! ? r : l;
        if (keys[c]! >= lastKey) break;
        ids[i] = ids[c]!;
        keys[i] = keys[c]!;
        i = c;
      }
      ids[i] = lastId;
      keys[i] = lastKey;
    }
    return top;
  }
}

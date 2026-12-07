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
const STEP_COST = new Float64Array(NEIGHBOURS.map(([, , c]) => c));

/**
 * Walkable nodes for one body size, and the distance from each to the target.
 *
 * A search covers the whole map, which on a big map takes long enough to drop frames, so
 * `track` runs it a slice at a time into a second buffer and swaps it in when done; zombies
 * follow the last finished one meanwhile. `update` runs a search through at once.
 */
export class FlowField {
  readonly w: number;
  readonly h: number;
  private open: Uint8Array;
  /** Cost multiplier for stepping onto each node. */
  private cost: Float32Array;
  /** Bit k set: the step to NEIGHBOURS[k] is open (in bounds, walkable, no cut corner). */
  private moves: Uint8Array;
  /** Index offset of each neighbour. */
  private offset: Int32Array;
  /** Distances of the last finished search: what zombies follow. */
  private dist: Float64Array;
  /** Distances of the search in progress. */
  private work: Float64Array;
  private heap: NodeHeap;
  private targetNode = -1;
  /** Target node of the search in progress, or -1 when none is running. */
  private searching = -1;

  constructor(index: MapIndex, cols: number, rows: number, readonly radius: number) {
    const w = (this.w = cols * RES);
    const h = (this.h = rows * RES);
    const n = w * h;
    this.open = new Uint8Array(n);
    this.cost = new Float32Array(n).fill(1);
    this.dist = new Float64Array(n).fill(Infinity);
    this.work = new Float64Array(n).fill(Infinity);
    this.heap = new NodeHeap(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const gx = (x + 0.5) * STEP;
        const gy = (y + 0.5) * STEP;
        this.open[y * w + x] = fits(gx, gy, radius, index, cols, rows) ? 1 : 0;
        if (index.water.length && inWater(index, gx, gy)) this.cost[y * w + x] = WATER_COST;
      }
    }
    this.offset = new Int32Array(NEIGHBOURS.map(([dx, dy]) => dy * w + dx));
    this.moves = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!this.open[y * w + x]) continue;
        let mask = 0;
        NEIGHBOURS.forEach(([dx, dy], k) => {
          if (!this.walkable(x + dx, y + dy)) return;
          // No cutting corners past a wall.
          if (dx && dy && (!this.walkable(x + dx, y) || !this.walkable(x, y + dy))) return;
          mask |= 1 << k;
        });
        this.moves[y * w + x] = mask;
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

  /** Recompute distances now if the target moved to another node. */
  update(gx: number, gy: number): void {
    const start = this.nearestOpen(gx, gy);
    if (start < 0 || start === this.targetNode) return;
    this.begin(start);
    this.run(Infinity);
  }

  /**
   * Keep the distances heading for a moving target, doing at most `budget` nodes of search
   * work: finishes the search under way, or starts one if the target moved to another node.
   */
  track(gx: number, gy: number, budget: number): void {
    if (this.searching < 0) {
      const start = this.nearestOpen(gx, gy);
      if (start < 0 || start === this.targetNode) return;
      this.begin(start);
    }
    this.run(budget);
  }

  private begin(start: number): void {
    this.searching = start;
    this.work.fill(Infinity);
    this.work[start] = 0;
    this.heap.clear();
    this.heap.push(start, 0);
  }

  /** Settle up to `budget` nodes of the search under way; on finishing, it becomes the field. */
  private run(budget: number): void {
    const { work: dist, heap, moves, offset, cost } = this;
    while (heap.size) {
      if (budget-- <= 0) return;
      const i = heap.pop();
      const d = heap.popped;
      if (d > dist[i]!) continue;
      const mask = moves[i]!;
      for (let k = 0; k < 8; k++) {
        if (!(mask & (1 << k))) continue;
        const j = i + offset[k]!;
        const nd = d + STEP_COST[k]! * cost[j]!;
        if (nd < dist[j]!) {
          dist[j] = nd;
          heap.push(j, nd);
        }
      }
    }
    this.work = this.dist;
    this.dist = dist;
    this.targetNode = this.searching;
    this.searching = -1;
  }

  /**
   * Grid-space point to head for: the centre of the neighbouring node closest to the target.
   * Null when there is no path from here.
   */
  next(gx: number, gy: number): { gx: number; gy: number } | null {
    let here = this.node(gx, gy);
    if (here < 0 || !this.open[here] || this.dist[here] === Infinity) here = this.nearestOpen(gx, gy);
    if (here < 0 || this.dist[here] === Infinity) return null;
    let best = here;
    let bestD = this.dist[here]!;
    const mask = this.moves[here]!;
    for (let k = 0; k < 8; k++) {
      if (!(mask & (1 << k))) continue;
      const j = here + this.offset[k]!;
      const d = this.dist[j]!;
      if (d < bestD) {
        bestD = d;
        best = j;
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

/** A binary min-heap of node indexes keyed by distance, in typed arrays that grow as needed. */
class NodeHeap {
  private ids: Int32Array;
  private keys: Float64Array;
  size = 0;
  /** Key of the node `pop` last returned. */
  popped = 0;

  constructor(capacity: number) {
    this.ids = new Int32Array(Math.max(16, capacity));
    this.keys = new Float64Array(Math.max(16, capacity));
  }

  clear(): void {
    this.size = 0;
  }

  push(id: number, key: number): void {
    if (this.size === this.ids.length) {
      const ids = new Int32Array(this.size * 2);
      const keys = new Float64Array(this.size * 2);
      ids.set(this.ids);
      keys.set(this.keys);
      this.ids = ids;
      this.keys = keys;
    }
    const { ids, keys } = this;
    let i = this.size++;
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

  pop(): number {
    const { ids, keys } = this;
    const top = ids[0]!;
    this.popped = keys[0]!;
    const n = --this.size;
    if (n) {
      const lastId = ids[n]!;
      const lastKey = keys[n]!;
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

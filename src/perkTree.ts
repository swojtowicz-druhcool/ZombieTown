// A perk branch drawn as a tree: tiers top to bottom, lines from each perk to the ones it
// unlocks. Used by the level-up screen and by the perk editor.
import { icon, perkIcons } from './icons';
import type { PerkDef } from './defs';
import { BRANCHES, PERK, PERKS, type Perk, type Ranks } from './perks';

export type NodeState = 'taken' | 'offered' | 'open' | 'locked' | 'maxed';

export interface TreeOpts {
  /** The perk whose details are shown; ringed in the tree. */
  focus?: string;
  /** Perks lit as the path to the focus. */
  path?: Set<string>;
  ranks?: Ranks;
  state?: (perk: Perk) => NodeState;
  onPick?: (perk: Perk) => void;
  /** Draw these perks instead of the live table (the perk editor's draft). */
  list?: PerkDef[];
  /** Branch colour, when drawing a draft. */
  color?: string;
}

/** Every perk `id` needs, directly or through others, in any branch. */
export function pathTo(id: string, list?: PerkDef[]): Set<string> {
  const out = new Set<string>([id]);
  const find = (pid: string) => (list ? list.find((p) => p.id === pid) : PERK[pid]);
  const walk = (pid: string) => {
    for (const [req] of find(pid)?.req ?? []) {
      if (out.has(req)) continue;
      out.add(req);
      walk(req);
    }
  };
  walk(id);
  return out;
}

/** Rank pips under a node: filled for ranks taken. */
export function pips(rank: number, max: number): HTMLElement {
  const row = document.createElement('span');
  row.className = 'pips';
  if (!Number.isFinite(max) || max > 6) {
    row.textContent = rank ? `×${rank}` : '';
    return row;
  }
  for (let i = 0; i < max; i++) {
    const pip = document.createElement('i');
    if (i < rank) pip.className = 'on';
    row.append(pip);
  }
  return row;
}

export function renderTree(host: HTMLElement, branchId: string, opts: TreeOpts = {}): void {
  host.replaceChildren();
  host.classList.add('perk-tree');
  const branch = BRANCHES[branchId];
  host.style.setProperty('--c', opts.color ?? branch?.color ?? 'var(--toxic)');
  const list = ((opts.list ?? PERKS) as Perk[]).filter((p) => p.branch === branchId);
  if (!list.length) return;
  const tiers = [...new Set(list.map((p) => p.tier))].sort((a, b) => a - b);
  // Placed by the perk editor when every perk has a spot; laid out by tier otherwise.
  const placed = list.every((p) => p.at);
  const rows = placed ? Math.max(...list.map((p) => p.at![1])) + 1 : tiers.length;
  // Each row needs room for a (rotated, possibly scaled) gem plus its pips.
  host.style.minHeight = `${treeHeight(rows)}em`;
  const pos = placed ? placedLayout(list, rows) : layout(list, tiers);
  const rowY = [...new Set([...pos.values()].map((p) => p.y))].sort((a, b) => a - b);

  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  for (const p of list) {
    const to = pos.get(p.id)!;
    for (const [req] of p.req ?? []) {
      const from = pos.get(req);
      if (!from) continue;
      const line = document.createElementNS(svgNs, 'path');
      line.setAttribute('d', placed ? `M${from.x} ${from.y} L${to.x} ${to.y}` : edgePath(from, to, rowY, pos));
      line.setAttribute('vector-effect', 'non-scaling-stroke');
      // Either-or requirements are dashed.
      if (p.any && (p.req?.length ?? 0) > 1) line.classList.add('any');
      if (opts.path?.has(p.id) && opts.path.has(req)) line.classList.add('lit');
      if ((opts.ranks?.[req] ?? 0) > 0) line.classList.add('done');
      svg.append(line);
    }
  }
  host.append(svg);

  for (const p of list) {
    const at = pos.get(p.id)!;
    const node = document.createElement('button');
    node.type = 'button';
    node.className = `node ${opts.state?.(p) ?? ''}`;
    if (p.id === opts.focus) node.classList.add('focus');
    if (opts.path?.has(p.id)) node.classList.add('lit');
    if (p.capstone) node.classList.add('cap');
    if (p.trunk) node.classList.add('trunk');
    node.style.left = `${at.x}%`;
    node.style.top = `${at.y}%`;
    node.title = p.name;
    const gem = document.createElement('span');
    gem.className = 'gem';
    gem.innerHTML = perkIcons[p.icon] ?? icon.bolt;
    // Pips and tags hang below the gem so the node's centre is the gem's centre,
    // which is where the lines meet it.
    const under = document.createElement('span');
    under.className = 'under';
    under.append(pips(opts.ranks?.[p.id] ?? 0, p.max > 0 ? p.max : Infinity));
    if (p.trunk) {
      const tag = document.createElement('small');
      tag.className = 'drop-tag';
      tag.textContent = 'Elite drop';
      under.append(tag);
    }
    node.append(gem, under);
    node.addEventListener('click', () => opts.onPick?.(p));
    host.append(node);
  }
}

type Pt = { x: number; y: number };

/** Narrowest spacing between nodes in a row, and how close a line may pass one (% of width). */
const GAP = 26;
const CLEAR = 11;

/**
 * Places perks: one row per tier, each perk under the perks it needs (ordered to keep lines
 * from crossing), pushed apart so no two gems touch.
 */
/** Rows are ROW em apart, with room above the first gem and, below the last, for its pips and tag. */
const ROW = 4.3;
const TOP = 2;
const BOTTOM = 3.5;
const treeHeight = (rows: number) => TOP + (rows - 1) * ROW + BOTTOM;

/** Positions the perk editor stored: x as % across, y as a row from the top. */
function placedLayout(list: Perk[], rows: number): Map<string, Pt> {
  const h = treeHeight(rows);
  return new Map(list.map((p) => [p.id, { x: Math.min(94, Math.max(6, p.at![0])), y: ((TOP + p.at![1] * ROW) / h) * 100 }]));
}

function layout(list: Perk[], tiers: number[]): Map<string, Pt> {
  const pos = new Map<string, Pt>();
  const h = treeHeight(tiers.length);
  tiers.forEach((tier, row) => {
    const y = ((TOP + row * ROW) / h) * 100;
    const inTier = list.filter((p) => p.tier === tier);
    const n = inTier.length;
    const want = inTier.map((p, i) => {
      const parents = (p.req ?? []).map(([r]) => pos.get(r)).filter((q): q is Pt => !!q);
      const x = parents.length ? parents.reduce((s, q) => s + q.x, 0) / parents.length : ((i + 1) / (n + 1)) * 100;
      return { p, x, i };
    });
    want.sort((a, b) => a.x - b.x || a.i - b.i);
    const xs = spread(want.map((w) => w.x), Math.min(GAP, n > 1 ? 84 / (n - 1) : GAP), 8, 92);
    want.forEach((w, k) => pos.set(w.p.id, { x: xs[k]!, y }));
  });
  return pos;
}

/** Moves sorted positions apart to at least `gap`, as little as possible, within [lo, hi]. */
function spread(xs: number[], gap: number, lo: number, hi: number): number[] {
  const out = [...xs];
  for (let iter = 0; iter < 60; iter++) {
    let moved = false;
    for (let i = 0; i + 1 < out.length; i++) {
      const d = gap - (out[i + 1]! - out[i]!);
      if (d > 0.01) {
        out[i]! -= d / 2;
        out[i + 1]! += d / 2;
        moved = true;
      }
    }
    for (let i = 0; i < out.length; i++) out[i] = Math.min(hi, Math.max(lo, out[i]!));
    if (!moved) break;
  }
  return out;
}

/**
 * The line from a perk to one it unlocks. Lines that skip rows are routed down a lane clear
 * of the perks in between, so they never seem to pass through (and connect to) another gem.
 */
function edgePath(from: Pt, to: Pt, rowY: number[], pos: Map<string, Pt>): string {
  const between = rowY.filter((y) => y > from.y + 0.01 && y < to.y - 0.01);
  if (!between.length) return `M${from.x} ${from.y} L${to.x} ${to.y}`;
  const nodes = [...pos.values()].filter((q) => between.includes(q.y));
  const clear = (x: number) => nodes.every((q) => Math.abs(q.x - x) >= CLEAR);
  const straight = between.every((y) => clear(from.x + ((to.x - from.x) * (y - from.y)) / (to.y - from.y)));
  if (straight) return `M${from.x} ${from.y} L${to.x} ${to.y}`;
  const mid = (from.x + to.x) / 2;
  let lane = mid;
  for (let d = 0; d <= 100; d += 0.5) {
    if (clear(mid - d) && mid - d >= 2) { lane = mid - d; break; }
    if (clear(mid + d) && mid + d <= 98) { lane = mid + d; break; }
  }
  const y0 = between[0]!;
  const y1 = between[between.length - 1]!;
  // Curve out to the lane, run down it, curve back in.
  return (
    `M${from.x} ${from.y} C${from.x} ${(from.y + y0) / 2} ${lane} ${(from.y + y0) / 2} ${lane} ${y0}` +
    ` L${lane} ${y1} C${lane} ${(y1 + to.y) / 2} ${to.x} ${(y1 + to.y) / 2} ${to.x} ${to.y}`
  );
}

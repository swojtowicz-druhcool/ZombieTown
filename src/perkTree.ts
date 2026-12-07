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
  const pos = new Map<string, { x: number; y: number }>();
  tiers.forEach((tier, row) => {
    const inTier = list.filter((p) => p.tier === tier);
    inTier.forEach((p, i) => {
      pos.set(p.id, {
        x: ((i + 1) / (inTier.length + 1)) * 100,
        y: tiers.length > 1 ? 7 + (row / (tiers.length - 1)) * 80 : 40,
      });
    });
  });

  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  for (const p of list) {
    const to = pos.get(p.id)!;
    for (const [req] of p.req ?? []) {
      const from = pos.get(req);
      if (!from) continue;
      const line = document.createElementNS(svgNs, 'line');
      line.setAttribute('x1', String(from.x));
      line.setAttribute('y1', String(from.y));
      line.setAttribute('x2', String(to.x));
      line.setAttribute('y2', String(to.y));
      line.setAttribute('vector-effect', 'non-scaling-stroke');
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
    node.append(gem, pips(opts.ranks?.[p.id] ?? 0, p.max > 0 ? p.max : Infinity));
    if (p.trunk) {
      const tag = document.createElement('small');
      tag.className = 'drop-tag';
      tag.textContent = 'Elite drop';
      node.append(tag);
    }
    node.addEventListener('click', () => opts.onPick?.(p));
    host.append(node);
  }
}

// The game editor's perk pages: a branch's tree as a canvas (drag perks to move them, drag
// from a perk's bottom handle onto another to make it a requirement, click a link to edit or
// remove it) with the selected perk's form under it; and the boss-bonus pages.
import { boonCard } from './bossBonus';
import { BOON_STATS, BOON_UNITS, cycles, perkText, type BoonDef, type BoonEffect, type BoonKind, type BoonStat, type PerkDef, type PerksFile } from './defs';
import { field, grid, numInput, section, select, smallBtn, textInput, uniqueId } from './formKit';
import { fillGem, perkIcons } from './icons';

export interface PerkPageCtx {
  /** The draft perks file. */
  d: PerksFile;
  /** After an edit: mark unsaved (and relist when names change). */
  touched: (relist?: boolean) => void;
  /** Show another page of the perks tab: a perk id, "@tree:<branch>", "@boon:<id>". */
  go: (key: string) => void;
}

/** Rows are this many em apart on the canvas. */
const ROW_EM = 7;
/** Room above the first row and below the last, in rows. */
const PAD = 0.6;
/** Snap steps: x in % across, y in rows. */
const SNAP_X = 2.5;
const SNAP_Y = 0.5;

/** The diamond: tier 1, two tier 2s, the tier 3 capstone, the elite perk. */
const DIAMOND: [number, number][] = [[50, 0], [22, 1], [78, 1], [50, 2], [50, 3]];

const inBranch = (d: PerksFile, branch: string) => d.perks.filter((p) => p.branch === branch);

/** Where a perk sits; perks the editor never placed get a spot from their tier. */
function spot(p: PerkDef, list: PerkDef[]): [number, number] {
  if (p.at) return p.at;
  const same = list.filter((q) => q.tier === p.tier);
  return [((same.indexOf(p) + 1) / (same.length + 1)) * 100, Math.max(0, p.tier - 1)];
}

/**
 * Places a branch by its links: each perk one row below the deepest perk it needs, rows spread
 * evenly across. A five-perk diamond comes out as the template.
 */
export function autoArrange(list: PerkDef[]): void {
  const ids = new Set(list.map((p) => p.id));
  const depth = new Map<string, number>();
  const deep = (p: PerkDef, seen = new Set<string>()): number => {
    if (depth.has(p.id)) return depth.get(p.id)!;
    if (seen.has(p.id)) return 0;
    seen.add(p.id);
    const parents = (p.req ?? []).filter(([id]) => ids.has(id)).map(([id]) => list.find((q) => q.id === id)!);
    const d = parents.length ? Math.max(...parents.map((q) => deep(q, seen))) + 1 : 0;
    depth.set(p.id, d);
    return d;
  };
  for (const p of list) deep(p);
  const rows = new Map<number, PerkDef[]>();
  for (const p of list) rows.set(depth.get(p.id)!, [...(rows.get(depth.get(p.id)!) ?? []), p]);
  for (const [row, perks] of rows) {
    // Keep the old left-to-right order where there was one.
    perks.sort((a, b) => (a.at?.[0] ?? 50) - (b.at?.[0] ?? 50));
    perks.forEach((p, i) => {
      const x = perks.length === 1 ? 50 : perks.length === 2 ? [22, 78][i]! : 12 + (76 * i) / (perks.length - 1);
      p.at = [x, row];
      p.tier = row + 1;
    });
  }
}

/** How a branch differs from the diamond, as short notes. Empty when it matches. */
export function shapeNotes(d: PerksFile, branch: string): string[] {
  const list = inBranch(d, branch);
  if (d.branches.find((b) => b.id === branch)?.hidden) return [];
  const ids = new Set(list.map((p) => p.id));
  const needs = (p: PerkDef) => (p.req ?? []).map(([id]) => id).filter((id) => ids.has(id));
  const out: string[] = [];
  const roots = list.filter((p) => !needs(p).length);
  if (roots.length !== 1) out.push(`${roots.length} perks need nothing in this branch; the diamond starts from one`);
  const root = roots[0];
  const mids = root ? list.filter((p) => needs(p).length === 1 && needs(p)[0] === root.id && !p.trunk) : [];
  if (root && mids.length !== 2) out.push(`${mids.length} perks follow ${root.name}; the diamond has two`);
  const cap = list.find((p) => mids.length === 2 && mids.every((m) => needs(p).includes(m.id)));
  if (mids.length === 2 && !cap) out.push('No perk needs both tier-2 perks');
  else if (cap && !cap.any) out.push(`${cap.name} needs both tier-2 perks; set it to need any one`);
  const trunks = list.filter((p) => p.trunk);
  if (trunks.length !== 1) out.push(`${trunks.length} elite perks; the diamond ends in one`);
  else if (cap && (needs(trunks[0]!).length !== 1 || !needs(trunks[0]!).includes(cap.id))) out.push(`The elite perk should need only ${cap.name}`);
  if (list.length !== 5) out.push(`${list.length} perks; the diamond has five`);
  return out;
}

// ---------- The tree canvas ----------

export function renderTreePage(host: HTMLElement, ctx: PerkPageCtx, branchId: string, selectedId: string): void {
  const { d } = ctx;
  const branch = d.branches.find((b) => b.id === branchId);
  if (!branch) return;
  const list = inBranch(d, branchId);
  let selected = list.find((p) => p.id === selectedId) ?? list[0];
  let edge: { from: string; to: string } | null = null;

  const page = document.createElement('div');
  page.className = 'pe-page';
  page.style.setProperty('--c', branch.color);

  // Toolbar.
  const bar = document.createElement('div');
  bar.className = 'pe-bar';
  const title = document.createElement('b');
  title.className = 'pe-title';
  title.textContent = branch.hidden ? `${branch.name} · boss-bonus perks, never offered` : `${branch.name} tree`;
  bar.append(
    title,
    smallBtn('+ Perk', () => {
      const rows = list.map((p) => spot(p, list)[1]);
      const perk: PerkDef = {
        id: uniqueId('perk', d.perks.map((p) => p.id)),
        name: 'New perk',
        branch: branchId,
        tier: 1,
        icon: 'bolt',
        max: 1,
        desc: 'Describe what it does',
        values: {},
        at: [50, rows.length ? Math.max(...rows) + 1 : 0],
      };
      perk.tier = perk.at![1] + 1;
      d.perks.push(perk);
      ctx.touched(true);
      ctx.go(perk.id);
    }),
    smallBtn('Auto-arrange', () => {
      autoArrange(list);
      ctx.touched();
      redraw();
    }, 'ghost'),
  );
  if (!branch.hidden && list.length === 5) {
    bar.append(
      smallBtn('Make diamond', () => {
        if (!window.confirm(`Re-link ${branch.name} as a diamond, in its current top-to-bottom order? Links inside the branch are replaced.`)) return;
        const order = [...list].sort((a, b) => spot(a, list)[1] - spot(b, list)[1] || spot(a, list)[0] - spot(b, list)[0]);
        const ids = new Set(order.map((p) => p.id));
        const [p1, a, b, p3, top] = order as [PerkDef, PerkDef, PerkDef, PerkDef, PerkDef];
        for (const p of order) {
          p.req = (p.req ?? []).filter(([id]) => !ids.has(id));
          delete p.any;
          delete p.capstone;
          delete p.trunk;
        }
        a.req!.push([p1.id, 1]);
        b.req!.push([p1.id, 1]);
        p3.req!.push([a.id, 1], [b.id, 1]);
        p3.any = true;
        p3.capstone = true;
        top.req!.push([p3.id, 1]);
        top.trunk = true;
        order.forEach((p, i) => {
          p.at = [...DIAMOND[i]!];
          p.tier = DIAMOND[i]![1] + 1;
          if (!p.req?.length) delete p.req;
        });
        ctx.touched(true);
        ctx.go(selected?.id ?? `@tree:${branchId}`);
      }, 'ghost'),
    );
  }
  const legend = document.createElement('span');
  legend.className = 'pe-legend';
  legend.innerHTML = '<i class="solid"></i>needs <i class="dash"></i>needs any one <i class="ring"></i>elite drop';
  bar.append(legend);

  const canvas = document.createElement('div');
  canvas.className = 'pe-canvas';
  const help = document.createElement('p');
  help.className = 'ge-note';
  help.textContent = 'Drag a perk to move it. Drag from the dot under a perk onto another perk to make it a requirement. Click a link to change or remove it.';
  const notesEl = document.createElement('div');
  notesEl.className = 'pe-notes';
  const edgeBox = document.createElement('div');
  const inspector = document.createElement('div');
  inspector.className = 'pe-inspector';
  page.append(bar, help, canvas, notesEl, edgeBox, inspector);
  host.append(page);

  const svgNs = 'http://www.w3.org/2000/svg';
  let rows = 1;
  const yEm = (y: number) => (y + PAD) * ROW_EM;

  const drawEdges = (svg: SVGSVGElement, live?: Map<string, [number, number]>) => {
    svg.replaceChildren();
    const at = (p: PerkDef) => live?.get(p.id) ?? spot(p, list);
    const ids = new Set(list.map((p) => p.id));
    for (const p of list) {
      for (const [req, n] of p.req ?? []) {
        if (!ids.has(req)) continue;
        const from = at(list.find((q) => q.id === req)!);
        const to = at(p);
        const g = document.createElementNS(svgNs, 'g');
        g.classList.add('pe-edge');
        if (p.any && (p.req?.length ?? 0) > 1) g.classList.add('any');
        if (edge?.from === req && edge.to === p.id) g.classList.add('on');
        const dPath = `M${from[0]} ${yEm(from[1])} L${to[0]} ${yEm(to[1])}`;
        for (const cls of ['hit', 'line']) {
          const path = document.createElementNS(svgNs, 'path');
          path.setAttribute('d', dPath);
          path.setAttribute('vector-effect', 'non-scaling-stroke');
          path.classList.add(cls);
          g.append(path);
        }
        if (n > 1) {
          const label = document.createElementNS(svgNs, 'text');
          label.setAttribute('x', String((from[0] + to[0]) / 2 + 2));
          label.setAttribute('y', String((yEm(from[1]) + yEm(to[1])) / 2));
          label.textContent = `×${n}`;
          g.append(label);
        }
        g.addEventListener('click', (ev) => {
          ev.stopPropagation();
          edge = { from: req, to: p.id };
          redraw();
        });
        svg.append(g);
      }
    }
  };

  const redraw = () => {
    canvas.replaceChildren();
    rows = Math.max(1, ...list.map((p) => spot(p, list)[1] + 1)) + 1;
    const hEm = (rows - 1 + PAD * 2) * ROW_EM;
    canvas.style.height = `${hEm}em`;
    canvas.style.setProperty('--row', `${ROW_EM}em`);
    const svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('viewBox', `0 0 100 ${hEm}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    drawEdges(svg);
    canvas.append(svg);

    for (const p of list) {
      const [x, y] = spot(p, list);
      const node = document.createElement('div');
      node.className = 'pe-node';
      node.classList.toggle('on', p === selected);
      node.classList.toggle('trunk', !!p.trunk);
      node.classList.toggle('cap', !!p.capstone);
      node.style.left = `${x}%`;
      node.style.top = `${yEm(y)}em`;
      const gem = document.createElement('span');
      gem.className = 'gem';
      fillGem(gem, p);
      const name = document.createElement('b');
      name.textContent = p.name;
      const tag = document.createElement('small');
      tag.textContent = p.trunk ? 'Elite drop' : p.any && (p.req?.length ?? 0) > 1 ? 'Needs any one' : p.max > 0 ? `${p.max} rank${p.max > 1 ? 's' : ''}` : 'No cap';
      const port = document.createElement('span');
      port.className = 'port';
      port.title = 'Drag onto a perk to make this one its requirement';
      node.append(gem, port, name, tag);
      node.dataset.id = p.id;
      canvas.append(node);
      dragNode(node, p, svg);
      dragLink(port, p, svg);
    }

    const notes = shapeNotes(d, branchId);
    notesEl.replaceChildren();
    if (notes.length) {
      notesEl.className = 'pe-notes warn';
      notesEl.innerHTML = '<b>Not a diamond:</b> ';
      notesEl.append(notes.join(' · '));
    } else if (!branch.hidden) {
      notesEl.className = 'pe-notes ok';
      notesEl.textContent = 'Diamond: tier 1 → either tier 2 → capstone → elite perk.';
    }
    renderEdgeBox();
  };

  const toUnits = (ev: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const em = parseFloat(getComputedStyle(canvas).fontSize) || 16;
    return [((ev.clientX - r.left) / r.width) * 100, (ev.clientY - r.top) / em / ROW_EM - PAD];
  };

  const dragNode = (node: HTMLElement, p: PerkDef, svg: SVGSVGElement) => {
    node.addEventListener('pointerdown', (ev) => {
      if ((ev.target as Element).closest('.port')) return;
      ev.preventDefault();
      node.setPointerCapture(ev.pointerId);
      const start = spot(p, list);
      const [ux, uy] = toUnits(ev);
      const off: [number, number] = [start[0] - ux, start[1] - uy];
      const sx = ev.clientX;
      const sy = ev.clientY;
      let moved = false;
      let to: [number, number] = start;
      const move = (e: PointerEvent) => {
        if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 4) return;
        moved = true;
        node.classList.add('dragging');
        const [mx, my] = toUnits(e);
        to = [
          Math.min(94, Math.max(6, Math.round((mx + off[0]) / SNAP_X) * SNAP_X)),
          Math.max(0, Math.min(rows, Math.round((my + off[1]) / SNAP_Y) * SNAP_Y)),
        ];
        node.style.left = `${to[0]}%`;
        node.style.top = `${yEm(to[1])}em`;
        drawEdges(svg, new Map([[p.id, to]]));
      };
      const up = () => {
        node.removeEventListener('pointermove', move);
        node.removeEventListener('pointerup', up);
        node.removeEventListener('pointercancel', up);
        if (moved) {
          p.at = to;
          p.tier = Math.round(to[1]) + 1;
          ctx.touched();
        }
        selected = p;
        edge = null;
        redraw();
        renderInspector();
      };
      node.addEventListener('pointermove', move);
      node.addEventListener('pointerup', up);
      node.addEventListener('pointercancel', up);
    });
  };

  const dragLink = (port: HTMLElement, p: PerkDef, svg: SVGSVGElement) => {
    port.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      port.setPointerCapture(ev.pointerId);
      const from = spot(p, list);
      const temp = document.createElementNS(svgNs, 'path');
      temp.classList.add('pe-temp');
      temp.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(temp);
      let over: HTMLElement | null = null;
      const move = (e: PointerEvent) => {
        const [mx, my] = toUnits(e);
        temp.setAttribute('d', `M${from[0]} ${yEm(from[1])} L${mx} ${yEm(my)}`);
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.pe-node') ?? null;
        if (over !== el) {
          over?.classList.remove('target');
          over = el && el.dataset.id !== p.id ? el : null;
          over?.classList.add('target');
        }
      };
      const up = () => {
        port.removeEventListener('pointermove', move);
        port.removeEventListener('pointerup', up);
        port.removeEventListener('pointercancel', up);
        temp.remove();
        const target = list.find((q) => q.id === over?.dataset.id);
        over?.classList.remove('target');
        if (target) link(p, target);
        else redraw();
      };
      port.addEventListener('pointermove', move);
      port.addEventListener('pointerup', up);
      port.addEventListener('pointercancel', up);
    });
  };

  /** Make `from` a requirement of `to`, unless that would loop. */
  const link = (from: PerkDef, to: PerkDef) => {
    to.req ??= [];
    if (to.req.some(([id]) => id === from.id)) {
      edge = { from: from.id, to: to.id };
      redraw();
      return;
    }
    to.req.push([from.id, 1]);
    if (cycles(d.perks, to.id)) {
      to.req.pop();
      if (!to.req.length) delete to.req;
      window.alert(`${to.name} can't need ${from.name}: ${from.name} already needs it.`);
      redraw();
      return;
    }
    edge = { from: from.id, to: to.id };
    ctx.touched();
    redraw();
    if (to === selected) renderInspector();
  };

  const renderEdgeBox = () => {
    edgeBox.replaceChildren();
    edgeBox.className = '';
    if (!edge) return;
    const to = d.perks.find((p) => p.id === edge!.to);
    const from = d.perks.find((p) => p.id === edge!.from);
    const r = to?.req?.find(([id]) => id === edge!.from);
    if (!to || !from || !r) return;
    edgeBox.className = 'pe-edgebox';
    const label = document.createElement('span');
    label.innerHTML = `<b></b> needs <b></b>`;
    const names = label.querySelectorAll('b');
    names[0]!.textContent = to.name;
    names[1]!.textContent = from.name;
    edgeBox.append(
      label,
      field('Ranks', numInput(r[1], (v) => { r[1] = Math.max(1, Math.round(v)); ctx.touched(); redraw(); }, '1')),
      smallBtn('Remove link', () => {
        to.req = to.req!.filter(([id]) => id !== from.id);
        if (!to.req.length) delete to.req;
        if ((to.req?.length ?? 0) < 2) delete to.any;
        edge = null;
        ctx.touched();
        redraw();
        if (to === selected) renderInspector();
      }, 'danger'),
      smallBtn('Done', () => { edge = null; redraw(); }, 'ghost'),
    );
  };

  const renderInspector = () => {
    inspector.replaceChildren();
    if (!selected) return;
    inspector.append(...perkFields(selected, ctx, () => { redraw(); }));
  };

  canvas.addEventListener('click', (ev) => {
    if (ev.target === canvas && edge) {
      edge = null;
      redraw();
    }
  });

  redraw();
  renderInspector();
}

/** The selected perk's form: identity, requirements, values, icon. */
function perkFields(perk: PerkDef, ctx: PerkPageCtx, onTree: () => void): HTMLElement[] {
  const { d } = ctx;
  const descOut = document.createElement('div');
  descOut.className = 'ge-preview';
  const showDesc = () => {
    descOut.textContent = `Card text: ${perkText(perk)}`;
  };
  showDesc();

  const values = document.createElement('div');
  values.className = 'ge-rows';
  const renderValues = () => {
    values.replaceChildren();
    for (const key of Object.keys(perk.values)) {
      const row = document.createElement('div');
      row.className = 'ge-row';
      const name = document.createElement('code');
      name.textContent = key;
      row.append(
        name,
        numInput(perk.values[key]!, (v) => { perk.values[key] = v; showDesc(); ctx.touched(); }),
        smallBtn('×', () => { delete perk.values[key]; renderValues(); showDesc(); ctx.touched(); }, 'ghost'),
      );
      values.append(row);
    }
    values.append(smallBtn('+ Value', () => {
      const key = window.prompt('Value name (letters only). The game code must read it to have an effect.');
      if (!key || !/^\w+$/.test(key)) return;
      perk.values[key] = 0;
      renderValues();
      ctx.touched();
    }, 'ghost'));
  };
  renderValues();

  // Requirements, including ones in other branches (the canvas only draws its own).
  const reqs = document.createElement('div');
  reqs.className = 'ge-rows';
  const renderReqs = () => {
    reqs.replaceChildren();
    const req = perk.req ?? [];
    if (req.length > 1) {
      reqs.append(field('Needs', select([['all', 'All of these'], ['any', 'Any one of these']], perk.any ? 'any' : 'all', (v) => {
        if (v === 'any') perk.any = true;
        else delete perk.any;
        ctx.touched();
        onTree();
      })));
    }
    req.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'ge-row';
      row.append(
        select(d.perks.filter((p) => p.id !== perk.id).map((p) => [p.id, `${p.name} (${d.branches.find((b) => b.id === p.branch)?.name ?? p.branch})`]), r[0], (v) => {
          const old = r[0];
          r[0] = v;
          if (cycles(d.perks, perk.id)) {
            r[0] = old;
            window.alert('That would make the requirements loop.');
            renderReqs();
            return;
          }
          ctx.touched();
          onTree();
        }),
        numInput(r[1], (v) => { r[1] = Math.max(1, Math.round(v)); ctx.touched(); onTree(); }, '1'),
        smallBtn('×', () => {
          perk.req!.splice(i, 1);
          if (!perk.req!.length) delete perk.req;
          if ((perk.req?.length ?? 0) < 2) delete perk.any;
          renderReqs();
          ctx.touched();
          onTree();
        }, 'ghost'),
      );
      reqs.append(row);
    });
    reqs.append(smallBtn('+ Requirement', () => {
      const other = d.perks.find((p) => p.id !== perk.id && !(perk.req ?? []).some(([id]) => id === p.id) && !cycles([...d.perks.filter((q) => q !== perk), { ...perk, req: [...(perk.req ?? []), [p.id, 1]] }], perk.id));
      if (!other) return;
      (perk.req ??= []).push([other.id, 1]);
      renderReqs();
      ctx.touched();
      onTree();
    }, 'ghost'));
  };
  renderReqs();

  const icons = document.createElement('div');
  icons.className = 'ge-icons';
  for (const [name, svg] of Object.entries(perkIcons)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = name;
    b.innerHTML = svg;
    b.classList.toggle('on', perk.icon === name);
    b.addEventListener('click', () => {
      perk.icon = name;
      icons.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      ctx.touched();
      onTree();
    });
    icons.append(b);
  }

  const role = select(
    [['', 'Regular'], ['cap', 'Capstone (tier 3)'], ['trunk', 'Elite perk (elite drop only)']],
    perk.trunk ? 'trunk' : perk.capstone ? 'cap' : '',
    (v) => {
      delete perk.trunk;
      delete perk.capstone;
      if (v === 'trunk') perk.trunk = true;
      if (v === 'cap') perk.capstone = true;
      ctx.touched(true);
      onTree();
    },
  );

  return [
    section(
      perk.name,
      grid(
        field('Id', textInput(perk.id, (v) => {
          for (const p of d.perks) for (const r of p.req ?? []) if (r[0] === perk.id) r[0] = v;
          for (const b of d.boons) for (const e of b.effects) if (e.kind === 'perk' && e.perk === perk.id) e.perk = v;
          perk.id = v;
          ctx.touched(true);
        }), 'The game code finds effects by id'),
        field('Name', textInput(perk.name, (v) => { perk.name = v; ctx.touched(true); onTree(); })),
        field('Branch', select(d.branches.map((b) => [b.id, b.name]), perk.branch, (v) => {
          perk.branch = v;
          delete perk.at;
          ctx.touched(true);
          ctx.go(perk.id);
        }), 'Moving it clears its spot'),
        field('Role', role),
        field('Max ranks', numInput(perk.max, (v) => { perk.max = Math.max(0, Math.round(v)); ctx.touched(); onTree(); }, '1'), '0 = no cap'),
        field('Player level', numInput(perk.level ?? 0, (v) => { if (v > 0) perk.level = Math.round(v); else delete perk.level; ctx.touched(); }, '1'), 'Needed before it is offered; 0 = any'),
        field('Art', textInput(perk.art ?? '', (v) => { if (v.trim()) perk.art = v.trim(); else delete perk.art; ctx.touched(); onTree(); }), 'Image under assets/, e.g. icons/perks/<id>.webp; blank uses the line icon'),
      ),
      field('Description', textInput(perk.desc, (v) => { perk.desc = v; showDesc(); ctx.touched(); }, true), '{name} shows a value, {name%} shows it as a percent'),
      descOut,
    ),
    section('Requirements', reqs),
    section('Values', Object.assign(document.createElement('p'), { className: 'ge-note', textContent: 'Numbers the effect uses. Changing them changes the game; new names do nothing until code reads them.' }), values),
    section('Line icon (shown without art)', icons),
    section('', smallBtn('Delete this perk', () => {
      if (!window.confirm(`Delete ${perk.name}? Perks that need it lose that requirement.`)) return;
      for (const p of d.perks) {
        if (!p.req) continue;
        p.req = p.req.filter((r) => r[0] !== perk.id);
        if (!p.req.length) delete p.req;
        if ((p.req?.length ?? 0) < 2) delete p.any;
      }
      for (const b of d.boons) b.effects = b.effects.filter((e) => !(e.kind === 'perk' && e.perk === perk.id));
      d.perks.splice(d.perks.indexOf(perk), 1);
      ctx.touched(true);
      ctx.go(`@tree:${perk.branch}`);
    }, 'danger')),
  ];
}

// ---------- Boss bonuses ----------

const STAT_LABEL: Record<BoonStat, string> = {
  damage: 'Damage', rate: 'Fire rate', speed: 'Move speed', range: 'Range', reload: 'Reload speed', crit: 'Crit chance',
  magnet: 'Pickup reach', xp: 'Xp gain', hearts: 'Max hearts', pierce: 'Pierce', pellets: 'Bullets per shot',
};

function newEffect(kind: BoonKind, d: PerksFile): BoonEffect {
  if (kind === 'lightning') return { kind, every: 1, damage: 0.2, arcs: 2, arcDamage: 0.15, arcRange: 140 };
  if (kind === 'perk') return { kind, perk: d.perks.find((p) => d.branches.find((b) => b.id === p.branch)?.hidden)?.id ?? d.perks[0]!.id, ranks: 1 };
  return { kind: 'stat', stat: 'damage', add: 0.25 };
}

export function newBoon(d: PerksFile): BoonDef {
  return { id: uniqueId('bonus', d.boons.map((b) => b.id)), name: 'New bonus', icon: 'star', desc: '', effects: [{ kind: 'stat', stat: 'damage', add: 0.25 }] };
}

export function renderBoonPage(host: HTMLElement, ctx: PerkPageCtx, boonId: string): void {
  const { d } = ctx;
  const boon = d.boons.find((b) => b.id === boonId);
  if (!boon) return;
  const preview = document.createElement('div');
  preview.className = 'pe-boon-preview';
  const showPreview = () => preview.replaceChildren(boonCard(boon));

  const effects = document.createElement('div');
  effects.className = 'pe-effects';
  const renderEffects = () => {
    effects.replaceChildren();
    boon.effects.forEach((e, i) => {
      const row = document.createElement('div');
      row.className = 'pe-effect';
      const changed = () => { ctx.touched(); showPreview(); };
      const kind = select([['stat', 'Stat boost'], ['lightning', 'Lightning'], ['perk', 'Grant a perk']], e.kind, (v) => {
        boon.effects[i] = newEffect(v as BoonKind, d);
        renderEffects();
        changed();
      });
      const fields: HTMLElement[] = [field('Effect', kind)];
      if (e.kind === 'stat') {
        fields.push(
          field('Stat', select(BOON_STATS.map((s) => [s, STAT_LABEL[s]]), e.stat, (v) => { e.stat = v as BoonStat; renderEffects(); changed(); })),
          field('Adds', numInput(e.add, (v) => { e.add = v; changed(); }), BOON_UNITS.includes(e.stat) ? 'Whole units added' : 'A share: 0.5 = +50%'),
        );
      } else if (e.kind === 'lightning') {
        fields.push(
          field('Every', numInput(e.every, (v) => { e.every = Math.max(0.05, v); changed(); }), 'Seconds between strikes'),
          field('Damage', numInput(e.damage, (v) => { e.damage = v; changed(); }), '× bullet damage (0.2 = 20%)'),
          field('Arcs', numInput(e.arcs, (v) => { e.arcs = Math.max(0, Math.round(v)); changed(); }, '1'), 'Zombies it jumps to'),
          field('Arc damage', numInput(e.arcDamage, (v) => { e.arcDamage = v; changed(); }), '× bullet damage'),
          field('Arc reach', numInput(e.arcRange, (v) => { e.arcRange = Math.max(0, v); changed(); }), 'Pixels between jumps'),
        );
      } else {
        const label = (p: PerkDef) => `${p.name} (${d.branches.find((b) => b.id === p.branch)?.name ?? p.branch})`;
        fields.push(
          field('Perk', select(d.perks.map((p) => [p.id, label(p)]), e.perk, (v) => { e.perk = v; changed(); }), 'Vault perks are only ever had this way'),
          field('Ranks', numInput(e.ranks, (v) => { e.ranks = Math.max(1, Math.round(v)); changed(); }, '1')),
        );
      }
      const g = grid(...fields);
      row.append(g, smallBtn('×', () => { boon.effects.splice(i, 1); renderEffects(); changed(); }, 'ghost'));
      effects.append(row);
    });
    effects.append(smallBtn('+ Effect', () => {
      boon.effects.push(newEffect('stat', d));
      renderEffects();
      ctx.touched();
      showPreview();
    }, 'ghost'));
  };
  renderEffects();
  showPreview();

  const icons = document.createElement('div');
  icons.className = 'ge-icons';
  for (const [name, svg] of Object.entries(perkIcons)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.title = name;
    b.innerHTML = svg;
    b.classList.toggle('on', boon.icon === name);
    b.addEventListener('click', () => {
      boon.icon = name;
      icons.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      ctx.touched();
      showPreview();
    });
    icons.append(b);
  }

  host.append(
    section(
      'Boss bonus',
      Object.assign(document.createElement('p'), { className: 'ge-note', textContent: 'Killing the boss drops a trophy; picking it up offers three bonuses at random. Each lasts the rest of the run.' }),
      grid(
        field('Id', textInput(boon.id, (v) => { boon.id = v; ctx.touched(true); })),
        field('Name', textInput(boon.name, (v) => { boon.name = v; ctx.touched(true); showPreview(); })),
        field('Art', textInput(boon.art ?? '', (v) => { if (v.trim()) boon.art = v.trim(); else delete boon.art; ctx.touched(); showPreview(); }), 'Image under assets/, e.g. icons/boons/<id>.webp'),
      ),
      field('Flavour', textInput(boon.desc, (v) => { boon.desc = v; ctx.touched(); showPreview(); }), 'A line under the effects; optional'),
    ),
    section('Card', preview),
    section('Effects', effects),
    section('Line icon (shown without art)', icons),
    section('', smallBtn('Delete this bonus', () => {
      if (!window.confirm(`Delete ${boon.name}?`)) return;
      d.boons.splice(d.boons.indexOf(boon), 1);
      ctx.touched(true);
      ctx.go(d.boons[0] ? `@boon:${d.boons[0].id}` : '@branches');
    }, 'danger')),
  );
}


import { catalog, defaultGround, piece, pieceId, pieceUrl, splitId } from './catalog';
import { mountCollisionEditor } from './collisionEditor';
import type { Game } from './game';
import { input } from './game';
import { screenToGrid, type View } from './iso';
import { groundAt, growMap, objectAt, objectId, placementOk, setGround } from './mapdata';
import type { DrawOpts, Ghost } from './render';
import { DIRS, OBJ_CATS, type Dir, type LayerId, type ObjCat, type TownMap } from './types';

type EditTool = 'brush' | 'line' | 'rect' | 'fill' | 'pick';

const TOOLS: { id: EditTool; label: string; key: string }[] = [
  { id: 'brush', label: 'Brush', key: 'B' },
  { id: 'line', label: 'Line', key: 'L' },
  { id: 'rect', label: 'Area', key: 'R' },
  { id: 'fill', label: 'Fill', key: 'F' },
  { id: 'pick', label: 'Pick', key: 'I' },
];

const LAYERS: { id: LayerId; label: string }[] = [
  { id: 'ground', label: 'Ground' },
  { id: 'decals', label: 'Splats' },
  { id: 'walls', label: 'Walls' },
  { id: 'details', label: 'Wall details' },
  { id: 'flora', label: 'Plants' },
  { id: 'props', label: 'Props' },
  { id: 'vehicles', label: 'Vehicles' },
];

const DIR_LABEL: Record<Dir, string> = { N: 'North', E: 'East', S: 'South', W: 'West' };

export const editorDraw: DrawOpts & { active: boolean } = {
  active: false,
  hidden: new Set(),
  showGrid: false,
  showCollision: false,
  hover: null,
  ghost: null,
  preview: null,
};

const isObjCat = (layer: LayerId): layer is ObjCat => (OBJ_CATS as readonly string[]).includes(layer);

export function mountEditor(game: Game, canvas: HTMLCanvasElement, viewOf: () => View): (dt: number) => void {
  const hidden = editorDraw.hidden;
  let layer: LayerId = 'ground';
  /** The selected piece name per layer, so switching layers keeps each choice. */
  const chosen: Partial<Record<LayerId, string>> = {};
  let dir: Dir = 'N';
  let open = false;
  const undo: string[] = [];
  const redo: string[] = [];
  let painting = false;
  let erasing = false;
  let panning = false;
  let strokeBefore = '';
  let saveTimer = 0;
  let tool: EditTool = 'brush';
  let shapeAnchor: { cx: number; cy: number } | null = null;
  let gridOn = true;
  let hitsOn = false;

  const root = document.createElement('aside');
  root.id = 'editor';
  root.hidden = true;
  root.innerHTML = `
    <header>
      <div class="grip"></div>
      <div class="ed-title">
        <b>Map editor</b>
        <div class="help">Edits save into this level.</div>
      </div>
      <button type="button" id="ed-play" class="btn primary" title="Back to the game (Space)">
        <svg class="ico" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg><span>Play</span>
      </button>
    </header>
    <div class="scroll">
      <h3>Layers</h3>
      <div class="layers" id="ed-layers"></div>
      <h3>Tools</h3>
      <div class="row" id="ed-tools"></div>
      <div class="row" id="ed-orient"></div>
      <h3 id="ed-tool-label">Brush</h3>
      <div class="palette kit" id="ed-palette"></div>
      <h3>Map</h3>
      <div class="row">
        <button type="button" id="ed-col">+ column</button>
        <button type="button" id="ed-row">+ row</button>
        <button type="button" id="ed-undo">Undo</button>
        <button type="button" id="ed-redo">Redo</button>
        <button type="button" id="ed-grid">Grid</button>
      </div>
      <h3>Collision</h3>
      <div class="row">
        <button type="button" id="ed-coll" title="Draw collision boxes for pieces (C)">Edit collision</button>
        <button type="button" id="ed-hits" title="Show collision boxes on the map (H)">Hitboxes</button>
      </div>
      <p class="status" id="ed-status">Ready</p>
      <p class="help">Brush drags. Line and Area drag, then release. Fill replaces a connected patch. Pick samples a cell (Alt-click does this from any tool). T turns pieces to the next facing; brush over a placed piece to turn it. Walls on different edges of a cell can share it. Right click erases. Middle mouse or WASD pans. Wheel zooms. Keys 1–9 pick a brush. B, L, R, F, and I select tools. G toggles the grid. C edits collision boxes for the selected piece; H shows them on the map. Ctrl+Z undoes.</p>
    </div>`;
  const phone = document.querySelector('#phone');
  (phone ?? document.body).appendChild(root);
  const coll = mountCollisionEditor((phone as HTMLElement | null) ?? document.body, () => game.rebuild());

  const layersEl = root.querySelector('#ed-layers') as HTMLElement;
  const paletteEl = root.querySelector('#ed-palette') as HTMLElement;
  const orientEl = root.querySelector('#ed-orient') as HTMLElement;
  const statusEl = root.querySelector('#ed-status') as HTMLElement;
  const toolLabel = root.querySelector('#ed-tool-label') as HTMLElement;

  const names = (l: LayerId) => catalog.bases[l] ?? [];
  const current = () => {
    const list = names(layer);
    const name = chosen[layer];
    return name && list.includes(name) ? name : (list[0] ?? '');
  };

  const setStatus = (text: string) => {
    statusEl.textContent = text;
  };

  const scheduleSave = () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => void persist(), 350);
  };

  const persist = async () => {
    const body = JSON.stringify(game.map);
    try {
      localStorage.setItem(`zombietown-map:${game.levelId}`, body);
    } catch {
      /* ignore quota */
    }
    try {
      const res = await fetch(`/__map?id=${encodeURIComponent(game.levelId)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      setStatus(res.ok ? `Saved to maps/${game.levelId}.json` : 'Saved in this browser only');
    } catch {
      setStatus('Saved in this browser only');
    }
  };

  const applyMap = (next: TownMap) => {
    game.map.cols = next.cols;
    game.map.rows = next.rows;
    game.map.ground = next.ground;
    game.map.decals = next.decals;
    game.map.objects = next.objects;
    game.rebuild();
  };

  const undoOnce = () => {
    const prev = undo.pop();
    if (!prev) return;
    redo.push(JSON.stringify(game.map));
    applyMap(JSON.parse(prev) as TownMap);
    scheduleSave();
  };

  const redoOnce = () => {
    const next = redo.pop();
    if (!next) return;
    undo.push(JSON.stringify(game.map));
    applyMap(JSON.parse(next) as TownMap);
    scheduleSave();
  };

  const renderLayers = () => {
    layersEl.replaceChildren();
    for (const item of LAYERS) {
      const label = document.createElement('label');
      label.className = item.id === layer ? 'on' : '';
      const eye = document.createElement('input');
      eye.type = 'checkbox';
      eye.checked = !hidden.has(item.id);
      eye.title = 'Show layer';
      eye.addEventListener('click', (ev) => ev.stopPropagation());
      eye.addEventListener('change', () => {
        if (eye.checked) hidden.delete(item.id);
        else hidden.add(item.id);
      });
      const name = document.createElement('span');
      name.textContent = item.label;
      label.append(eye, name);
      label.addEventListener('click', (ev) => {
        if ((ev.target as HTMLElement).tagName === 'INPUT') return;
        layer = item.id;
        renderLayers();
        renderPalette();
      });
      layersEl.append(label);
    }
  };

  const selectPiece = (name: string) => {
    chosen[layer] = name;
    for (const btn of Array.from(paletteEl.querySelectorAll('button'))) {
      btn.classList.toggle('sel', btn.dataset.name === name);
    }
  };

  const shapesOk = () => layer !== 'decals';

  const setTool = (next: EditTool) => {
    if (!shapesOk() && next !== 'brush' && next !== 'pick') return;
    tool = next;
    renderTools();
  };

  const renderTools = () => {
    const host = root.querySelector('#ed-tools') as HTMLElement;
    host.replaceChildren();
    for (const item of TOOLS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = item.label;
      btn.title = `${item.label} (${item.key})`;
      btn.className = tool === item.id ? 'on' : '';
      btn.disabled = !shapesOk() && item.id !== 'brush' && item.id !== 'pick';
      btn.addEventListener('click', () => setTool(item.id));
      host.append(btn);
    }
  };

  const setDir = (next: Dir) => {
    dir = next;
    renderPalette();
  };

  const turn = () => setDir(DIRS[(DIRS.indexOf(dir) + 1) % DIRS.length] ?? 'N');

  const renderPalette = () => {
    paletteEl.replaceChildren();
    toolLabel.textContent = LAYERS.find((l) => l.id === layer)?.label ?? layer;
    const sel = current();
    for (const name of names(layer)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = name === sel ? 'sel' : '';
      if (layer === 'ground') btn.classList.add('tile');
      btn.style.backgroundImage = `url("${pieceUrl(pieceId(name, dir))}")`;
      btn.title = name;
      btn.dataset.name = name;
      const span = document.createElement('span');
      span.textContent = name;
      btn.append(span);
      btn.addEventListener('click', () => selectPiece(name));
      paletteEl.append(btn);
    }
    orientEl.replaceChildren();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'mirror on';
    btn.title = 'Turn pieces to the next facing (T). Brush over a placed piece to turn it.';
    btn.innerHTML = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/></svg><span>Turn</span><b>${DIR_LABEL[dir]}</b>`;
    btn.addEventListener('click', turn);
    orientEl.append(btn);
    renderTools();
  };

  renderLayers();
  renderPalette();

  const finishStroke = () => {
    if (!strokeBefore) return;
    const after = JSON.stringify(game.map);
    if (after !== strokeBefore) {
      undo.push(strokeBefore);
      if (undo.length > 40) undo.shift();
      redo.length = 0;
      game.rebuild();
      scheduleSave();
    }
    strokeBefore = '';
  };

  const paintAt = (gx: number, gy: number, fromDrag: boolean) => {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const map = game.map;
    if (cx < 0 || cy < 0 || cx >= map.cols || cy >= map.rows) return;
    const name = current();
    if (layer === 'ground') {
      setGround(map, cx, cy, erasing || !name ? defaultGround(map.tileset) : pieceId(name, dir));
      return;
    }
    if (layer === 'decals') {
      if (erasing) {
        let best = -1;
        let bestD = 0.7;
        map.decals.forEach((d, i) => {
          const dist = Math.hypot(d.gx + 0.5 - gx, d.gy + 0.5 - gy);
          if (dist < bestD) {
            best = i;
            bestD = dist;
          }
        });
        if (best >= 0) map.decals.splice(best, 1);
        return;
      }
      if (!name || fromDrag) return;
      // A splat canvas covers one cell; centre it on the cursor.
      map.decals.push({ name, dir, gx: Math.round((gx - 0.5) * 10) / 10, gy: Math.round((gy - 0.5) * 10) / 10 });
      return;
    }
    if (!isObjCat(layer)) return;
    const cat = layer;
    if (erasing) {
      const i = objectAt(map, cx, cy, cat);
      if (i >= 0) map.objects.splice(i, 1);
      return;
    }
    if (!name) return;
    if (placementOk(map, cat, name, dir, cx, cy)) {
      map.objects.push({ cat, name, dir, gx: cx, gy: cy });
      return;
    }
    // Brushing over the same piece turns it to the current facing, if it still fits.
    const at = objectAt(map, cx, cy, cat);
    const obj = at >= 0 ? map.objects[at] : null;
    if (obj && obj.name === name && obj.dir !== dir && placementOk(map, cat, name, dir, obj.gx, obj.gy, at)) {
      map.objects[at] = { cat, name, dir, gx: obj.gx, gy: obj.gy };
    }
  };

  const inMap = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < game.map.cols && cy < game.map.rows;

  const lineCells = (x0: number, y0: number, x1: number, y1: number) => {
    const cells: { cx: number; cy: number }[] = [];
    let x = x0;
    let y = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    for (let guard = 0; guard < 4000; guard++) {
      if (inMap(x, y)) cells.push({ cx: x, cy: y });
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x += sx;
      }
      if (e2 < dx) {
        err += dx;
        y += sy;
      }
    }
    return cells;
  };

  const rectCells = (x0: number, y0: number, x1: number, y1: number) => {
    const cells: { cx: number; cy: number }[] = [];
    for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) {
        if (inMap(x, y)) cells.push({ cx: x, cy: y });
      }
    }
    return cells;
  };

  const neighbors = (cx: number, cy: number) => [
    [cx + 1, cy],
    [cx - 1, cy],
    [cx, cy + 1],
    [cx, cy - 1],
  ];

  const walk = (cx: number, cy: number, match: (x: number, y: number) => boolean) => {
    const cells: { cx: number; cy: number }[] = [];
    const seen = new Set<string>();
    const stack = [[cx, cy]];
    while (stack.length && cells.length < 8000) {
      const next = stack.pop();
      if (!next) break;
      const [x, y] = next as [number, number];
      const key = `${x},${y}`;
      if (seen.has(key) || !inMap(x, y) || !match(x, y)) continue;
      seen.add(key);
      cells.push({ cx: x, cy: y });
      stack.push(...neighbors(x, y));
    }
    return cells;
  };

  const region = (cx: number, cy: number): { cx: number; cy: number }[] => {
    if (!inMap(cx, cy)) return [];
    const map = game.map;
    if (layer === 'ground') {
      const target = groundAt(map, cx, cy);
      return walk(cx, cy, (x, y) => groundAt(map, x, y) === target);
    }
    if (!isObjCat(layer)) return [{ cx, cy }];
    const cat = layer;
    const start = objectAt(map, cx, cy, cat);
    if (start < 0) return [{ cx, cy }];
    const name = map.objects[start]?.name;
    return walk(cx, cy, (x, y) => {
      const index = objectAt(map, x, y, cat);
      return index >= 0 && map.objects[index]?.name === name;
    });
  };

  const applyRegion = (cells: { cx: number; cy: number }[]) => {
    if (!isObjCat(layer)) {
      for (const cell of cells) paintAt(cell.cx, cell.cy, true);
      return;
    }
    const cat = layer;
    const indexes = new Set<number>();
    for (const cell of cells) {
      const index = objectAt(game.map, cell.cx, cell.cy, cat);
      if (index >= 0) indexes.add(index);
    }
    if (indexes.size === 0) {
      const first = cells[0];
      if (first && !erasing) paintAt(first.cx, first.cy, false);
      return;
    }
    const origins = [...indexes]
      .map((index) => game.map.objects[index])
      .filter((obj): obj is NonNullable<typeof obj> => !!obj)
      .map((obj) => ({ gx: obj.gx, gy: obj.gy }));
    for (const index of [...indexes].sort((a, b) => b - a)) game.map.objects.splice(index, 1);
    const name = current();
    if (erasing || !name) return;
    for (const origin of origins) {
      if (placementOk(game.map, cat, name, dir, origin.gx, origin.gy)) {
        game.map.objects.push({ cat, name, dir, gx: origin.gx, gy: origin.gy });
      }
    }
  };

  const pickAt = (gx: number, gy: number) => {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    const map = game.map;
    if (!inMap(cx, cy)) return;
    if (layer === 'ground') {
      const found = splitId(groundAt(map, cx, cy));
      chosen.ground = found.base;
      setDir(found.dir);
      return;
    }
    if (layer === 'decals') {
      let best: { name: string; dir: Dir; dist: number } | null = null;
      for (const d of map.decals) {
        const dist = Math.hypot(d.gx + 0.5 - gx, d.gy + 0.5 - gy);
        if (dist < 0.7 && (!best || dist < best.dist)) best = { name: d.name, dir: d.dir, dist };
      }
      if (best) {
        chosen.decals = best.name;
        setDir(best.dir);
      }
      return;
    }
    if (!isObjCat(layer)) return;
    const index = objectAt(map, cx, cy, layer);
    const obj = index >= 0 ? map.objects[index] : null;
    if (!obj) return;
    chosen[layer] = obj.name;
    setDir(obj.dir);
  };

  const pointerPos = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const g = screenToGrid(ev.clientX - rect.left, ev.clientY - rect.top, game.cam, viewOf());
    return { gx: g.gx, gy: g.gy, cx: Math.floor(g.gx), cy: Math.floor(g.gy) };
  };

  const updateGhost = (gx: number, gy: number) => {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    editorDraw.hover = { cx, cy };
    const map = game.map;
    const name = current();
    let ghost: Ghost | null = null;
    if (name && piece(name, dir)) {
      if (layer === 'ground') ghost = { kind: 'ground', name, dir, gx: cx, gy: cy, ok: true };
      else if (layer === 'decals') ghost = { kind: 'decal', name, dir, gx: gx - 0.5, gy: gy - 0.5, ok: true };
      else if (isObjCat(layer)) {
        const cat = layer;
        const at = objectAt(map, cx, cy, cat);
        const obj = at >= 0 ? map.objects[at] : null;
        if (obj && obj.name === name && obj.dir !== dir) {
          // Preview turning the piece under the cursor.
          ghost = { kind: 'object', cat, name, dir, gx: obj.gx, gy: obj.gy, ok: placementOk(map, cat, name, dir, obj.gx, obj.gy, at) };
        } else {
          ghost = { kind: 'object', cat, name, dir, gx: cx, gy: cy, ok: placementOk(map, cat, name, dir, cx, cy) };
        }
      }
    }
    editorDraw.ghost = ghost;
    const banner = document.getElementById('banner');
    if (banner) {
      const under = inMap(cx, cy) ? ` · ${groundAt(map, cx, cy)}` : '';
      const at = isObjCat(layer) && inMap(cx, cy) ? objectAt(map, cx, cy, layer) : -1;
      const obj = at >= 0 ? map.objects[at] : null;
      banner.textContent = `Editing ${layer} · ${tool} · ${cx}, ${cy}${obj ? ` · ${objectId(obj)}` : under} · Space to play`;
    }
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (!open) return;
    if (ev.button === 1) {
      panning = true;
      canvas.setPointerCapture(ev.pointerId);
      ev.preventDefault();
      return;
    }
    if (ev.button !== 0 && ev.button !== 2) return;
    const p = pointerPos(ev);
    painting = ev.button === 0;
    erasing = ev.button === 2;
    if (ev.altKey || tool === 'pick') {
      pickAt(p.gx, p.gy);
      if (tool === 'pick') setTool('brush');
      painting = false;
      erasing = false;
      return;
    }
    if ((tool === 'line' || tool === 'rect') && shapesOk()) {
      strokeBefore = JSON.stringify(game.map);
      shapeAnchor = { cx: p.cx, cy: p.cy };
      editorDraw.preview = inMap(p.cx, p.cy) ? [{ cx: p.cx, cy: p.cy }] : [];
      canvas.setPointerCapture(ev.pointerId);
      return;
    }
    if (tool === 'fill' && shapesOk()) {
      strokeBefore = JSON.stringify(game.map);
      applyRegion(region(p.cx, p.cy));
      finishStroke();
      painting = false;
      erasing = false;
      editorDraw.preview = null;
      return;
    }
    strokeBefore = JSON.stringify(game.map);
    paintAt(p.gx, p.gy, false);
    canvas.dataset.cell = `${p.cx},${p.cy}`;
    canvas.setPointerCapture(ev.pointerId);
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!open) return;
    if (panning) {
      game.cam.x -= ev.movementX / game.cam.zoom;
      game.cam.y -= ev.movementY / game.cam.zoom;
      return;
    }
    const p = pointerPos(ev);
    updateGhost(p.gx, p.gy);
    if (shapeAnchor && (tool === 'line' || tool === 'rect')) {
      editorDraw.preview = tool === 'line'
        ? lineCells(shapeAnchor.cx, shapeAnchor.cy, p.cx, p.cy)
        : rectCells(shapeAnchor.cx, shapeAnchor.cy, p.cx, p.cy);
      return;
    }
    if (tool === 'fill' && shapesOk() && !strokeBefore) editorDraw.preview = region(p.cx, p.cy);
    else if (!shapeAnchor) editorDraw.preview = null;
    if (!strokeBefore || (!painting && !erasing)) return;
    if (layer === 'decals') {
      if (erasing) paintAt(p.gx, p.gy, true);
      return;
    }
    const key = `${p.cx},${p.cy}`;
    if (key !== (canvas.dataset.cell ?? '')) {
      canvas.dataset.cell = key;
      paintAt(p.gx, p.gy, true);
    }
  });

  const endPointer = (ev: PointerEvent) => {
    if (!open) return;
    if (shapeAnchor && ev.type === 'pointerup') {
      for (const cell of editorDraw.preview ?? []) paintAt(cell.cx, cell.cy, true);
    }
    shapeAnchor = null;
    editorDraw.preview = tool === 'fill' && shapesOk() ? editorDraw.preview : null;
    panning = false;
    painting = false;
    erasing = false;
    delete canvas.dataset.cell;
    finishStroke();
  };
  canvas.addEventListener('pointerleave', () => {
    if (!open || painting || erasing || shapeAnchor) return;
    editorDraw.hover = null;
    editorDraw.ghost = null;
  });
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('contextmenu', (ev) => {
    if (open) ev.preventDefault();
  });

  canvas.addEventListener('wheel', (ev) => {
    if (!open) return;
    ev.preventDefault();
    const rect = canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const view = viewOf();
    const worldX = (sx - view.w / 2) / game.cam.zoom + game.cam.x;
    const worldY = (sy - view.h / 2) / game.cam.zoom + game.cam.y;
    game.setZoom(game.cam.zoom * (ev.deltaY < 0 ? 1.1 : 1 / 1.1));
    game.cam.x = worldX - (sx - view.w / 2) / game.cam.zoom;
    game.cam.y = worldY - (sy - view.h / 2) / game.cam.zoom;
  }, { passive: false });

  const openCollision = () => {
    const name = current();
    if (isObjCat(layer) && name) coll.open(layer, pieceId(name, dir));
    else coll.open();
    if (!hitsOn) {
      hitsOn = true;
      syncViewToggles();
    }
  };

  const syncViewToggles = () => {
    editorDraw.showGrid = open && gridOn;
    editorDraw.showCollision = open && hitsOn;
    const gridBtn = root.querySelector('#ed-grid');
    if (gridBtn) gridBtn.textContent = gridOn ? 'Grid on' : 'Grid off';
    root.querySelector('#ed-hits')?.classList.toggle('on', hitsOn);
  };
  syncViewToggles();

  root.querySelector('#ed-grid')?.addEventListener('click', () => {
    gridOn = !gridOn;
    syncViewToggles();
  });
  root.querySelector('#ed-coll')?.addEventListener('click', openCollision);
  root.querySelector('#ed-hits')?.addEventListener('click', () => {
    hitsOn = !hitsOn;
    syncViewToggles();
  });
  root.querySelector('#ed-undo')?.addEventListener('click', undoOnce);
  root.querySelector('#ed-redo')?.addEventListener('click', redoOnce);
  const grow = (axis: 'col' | 'row') => {
    const before = JSON.stringify(game.map);
    growMap(game.map, axis);
    undo.push(before);
    game.rebuild();
    scheduleSave();
  };
  root.querySelector('#ed-col')?.addEventListener('click', () => grow('col'));
  root.querySelector('#ed-row')?.addEventListener('click', () => grow('row'));

  window.addEventListener('keydown', (ev) => {
    if (!open || ev.repeat || coll.isOpen()) return;
    const mod = ev.ctrlKey || ev.metaKey;
    if (ev.code === 'KeyZ' && mod && ev.shiftKey) {
      ev.preventDefault();
      redoOnce();
    } else if (ev.code === 'KeyZ' && mod) {
      ev.preventDefault();
      undoOnce();
    } else if (ev.code === 'KeyY' && mod) {
      ev.preventDefault();
      redoOnce();
    } else if (ev.code === 'KeyS' && mod) {
      ev.preventDefault();
      void persist();
    } else if (mod) {
      return;
    } else if (ev.code === 'KeyB') setTool('brush');
    else if (ev.code === 'KeyL') setTool('line');
    else if (ev.code === 'KeyR') setTool('rect');
    else if (ev.code === 'KeyF') setTool('fill');
    else if (ev.code === 'KeyI') setTool('pick');
    else if (ev.code === 'KeyT') turn();
    else if (ev.code === 'KeyC') openCollision();
    else if (ev.code === 'KeyH') {
      hitsOn = !hitsOn;
      syncViewToggles();
    } else if (ev.code === 'KeyG') {
      gridOn = !gridOn;
      syncViewToggles();
    } else if (/^Digit[1-9]$/.test(ev.code)) {
      const btn = Array.from(paletteEl.querySelectorAll('button'))[Number(ev.code.slice(5)) - 1];
      if (btn) btn.click();
    }
  });

  const toggle = () => {
    if (game.offer) return;
    open = !open;
    game.editing = open;
    root.hidden = !open;
    editorDraw.active = open;
    // The level may have changed tileset since the palette was drawn.
    if (open) renderPalette();
    syncViewToggles();
    if (!open) {
      editorDraw.hover = null;
      editorDraw.ghost = null;
      editorDraw.preview = null;
      shapeAnchor = null;
      finishStroke();
    }
    const banner = document.getElementById('banner');
    banner?.classList.toggle('on', open);
    if (banner && open) banner.textContent = 'Editing · Space to play';
  };

  (root as HTMLElement & { toggleEdit?: () => void }).toggleEdit = toggle;
  root.querySelector('#ed-play')?.addEventListener('click', toggle);

  return (dt: number) => {
    if (!open) return;
    let sx = 0;
    let sy = 0;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) sy -= 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) sy += 1;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) sx -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) sx += 1;
    const len = Math.hypot(sx, sy);
    if (len > 0) {
      const speed = 520 / game.cam.zoom;
      game.cam.x += (sx / len) * speed * dt;
      game.cam.y += (sy / len) * speed * dt;
    }
  };
}

export function editorToggle(root: ParentNode = document): void {
  const el = root.querySelector('#editor') as (HTMLElement & { toggleEdit?: () => void }) | null;
  el?.toggleEdit?.();
}

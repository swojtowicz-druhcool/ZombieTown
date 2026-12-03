import { assetUrl, catalog, decalUrl, groundUrl, RES, terrainNames } from './catalog';
import { mountCollisionEditor } from './collisionEditor';
import type { Game } from './game';
import { input } from './game';
import { screenToGrid, type View } from './iso';
import { cellCorners, growMap, objectAt, paintCell, placementOk, vert, wallSpriteName } from './mapdata';
import type { DrawOpts, Ghost } from './render';
import { buildTileIndex, sharedEdgeAgrees, type EdgeDir } from './terrain';
import { terrainCacheStats, terrainEntry } from './terrainDraw';
import type { LayerId, ObjCat, TownMap, Wall, WallType } from './types';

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
  { id: 'roads', label: 'Road marks' },
  { id: 'decals', label: 'Decals' },
  { id: 'buildings', label: 'Buildings' },
  { id: 'props', label: 'Props' },
  { id: 'vehicles', label: 'Vehicles' },
  { id: 'barricades', label: 'Barricades' },
  { id: 'camp', label: 'Camp' },
];

export const editorDraw: DrawOpts & { active: boolean } = {
  active: false,
  hidden: new Set(),
  showGrid: false,
  showCollision: false,
  debugTerrain: false,
  hover: null,
  ghost: null,
  preview: null,
};

export function mountEditor(game: Game, canvas: HTMLCanvasElement, viewOf: () => View): (dt: number) => void {
  const hidden = editorDraw.hidden;
  let layer: LayerId = 'ground';
  let terrain: string = 'grass';
  let piece = '';
  let wallType: WallType = 'plank';
  let gate: 'x' | 'y' | null = null;
  // Place pieces mirrored (west–east instead of north–south). Ground and barricades don't use it.
  let flip = false;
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
  let debugOn = false;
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
      <h3 id="ed-tool-label">Brush</h3>
      <div class="palette" id="ed-palette"></div>
      <div class="row" id="ed-wall-extra"></div>
      <div class="row" id="ed-orient"></div>
      <h3>Map</h3>
      <div class="row">
        <button type="button" id="ed-col">+ column</button>
        <button type="button" id="ed-row">+ row</button>
        <button type="button" id="ed-undo">Undo</button>
        <button type="button" id="ed-redo">Redo</button>
        <button type="button" id="ed-grid">Grid</button>
        <button type="button" id="ed-debug">Terrain debug</button>
      </div>
      <h3>Collision</h3>
      <div class="row">
        <button type="button" id="ed-coll" title="Draw collision boxes for pieces (C)">Edit collision</button>
        <button type="button" id="ed-hits" title="Show collision boxes on the map (H)">Hitboxes</button>
      </div>
      <p class="status" id="ed-status">Ready</p>
      <p class="help">Brush drags. Line and Area drag, then release. Fill replaces a connected patch. Pick samples a cell (Alt-click does this from any tool). M mirrors pieces to face west–east; brush over a placed piece to turn it. Right click erases. Middle mouse or WASD pans. Wheel zooms. Keys 1–9 pick a brush. B, L, R, F, and I select tools. G toggles the grid. C edits collision boxes for the selected piece; H shows them on the map. F3 toggles terrain debug. Ctrl+Z undoes.</p>
    </div>`;
  const phone = document.querySelector('#phone');
  (phone ?? document.body).appendChild(root);
  const coll = mountCollisionEditor((phone as HTMLElement | null) ?? document.body, () => game.rebuild());

  const layersEl = root.querySelector('#ed-layers') as HTMLElement;
  const paletteEl = root.querySelector('#ed-palette') as HTMLElement;
  const wallExtra = root.querySelector('#ed-wall-extra') as HTMLElement;
  const orientEl = root.querySelector('#ed-orient') as HTMLElement;
  const canFlip = () => layer !== 'ground' && layer !== 'barricades';
  const flipped = <T extends object>(item: T): T & { flip?: boolean } => (flip ? { ...item, flip: true } : item);
  const setFlip = (next: boolean) => {
    flip = next;
    renderPalette();
  };
  const statusEl = root.querySelector('#ed-status') as HTMLElement;
  const toolLabel = root.querySelector('#ed-tool-label') as HTMLElement;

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
    game.map.vertices = next.vertices;
    game.map.marks = next.marks;
    game.map.decals = next.decals;
    game.map.objects = next.objects;
    game.map.walls = next.walls;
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

  const thumb = (url: string, label: string, selected: boolean, onPick: () => void, tile = false) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = selected ? 'sel' : '';
    if (tile) btn.classList.add('tile');
    btn.style.backgroundImage = `url("${url}")`;
    btn.title = label;
    const span = document.createElement('span');
    span.textContent = label;
    btn.append(span);
    btn.addEventListener('click', onPick);
    return btn;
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
    piece = name;
    if (layer === 'ground') terrain = name;
    if (layer === 'barricades' && (name === 'plank' || name === 'sand' || name === 'chain')) {
      wallType = name;
      if (name === 'sand') gate = null;
      renderPalette();
      return;
    }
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

  const renderPalette = () => {
    paletteEl.replaceChildren();
    wallExtra.replaceChildren();
    const add = (name: string, url: string, label: string, tile = false) => {
      const btn = thumb(url, label, piece === name, () => selectPiece(name), tile);
      btn.dataset.name = name;
      paletteEl.append(btn);
    };
    if (layer === 'ground') {
      toolLabel.textContent = 'Terrain';
      piece = terrain;
      for (const name of terrainNames()) add(name, groundUrl(name), name, true);
    } else if (layer === 'roads' || layer === 'decals') {
      toolLabel.textContent = layer === 'roads' ? 'Road marks' : 'Decals';
      const want = layer === 'roads' ? 'road_marking' : 'decal';
      const names = Object.entries(catalog.decals)
        .filter(([, def]) => def.kind === want)
        .map(([name]) => name);
      if (!names.includes(piece)) piece = names[0] ?? '';
      for (const name of names) add(name, decalUrl(name), name.replace(/^decal_|^road_/, ''), layer === 'roads');
    } else if (layer === 'barricades') {
      toolLabel.textContent = 'Barricades';
      piece = wallType;
      for (const name of ['plank', 'sand', 'chain'] as WallType[]) {
        add(name, assetUrl('barricades', `${RES}/${name}_ew.png`), name);
      }
      for (const [id, label] of [
        ['', 'Wall'],
        ['x', 'Gate X'],
        ['y', 'Gate Y'],
      ] as const) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.className = gate === (id || null) ? 'sel' : '';
        btn.addEventListener('click', () => {
          gate = id === '' ? null : id;
          if (wallType === 'sand') gate = null;
          renderPalette();
        });
        wallExtra.append(btn);
      }
    } else {
      toolLabel.textContent = layer;
      const cat = layer as ObjCat;
      const names = Object.keys(catalog.objects[cat] ?? {});
      if (!names.includes(piece)) piece = names[0] ?? '';
      for (const name of names) {
        const def = catalog.objects[cat][name];
        if (!def) continue;
        add(name, assetUrl(cat, def.file), name);
      }
    }
    paletteEl.classList.toggle('mirrored', canFlip() && flip);
    orientEl.replaceChildren();
    if (canFlip()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = flip ? 'mirror on' : 'mirror';
      btn.title = 'Mirror pieces to face the other way (M). Brush over a placed piece to turn it.';
      btn.setAttribute('aria-pressed', String(flip));
      btn.innerHTML = `<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M9 7 3 17h6zM15 7l6 10h-6z"/></svg><span>Mirror</span><b>${flip ? 'West–East' : 'North–South'}</b>`;
      btn.addEventListener('click', () => setFlip(!flip));
      orientEl.append(btn);
    }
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
    if (layer === 'ground') {
      if (erasing) paintCell(map, cx, cy, 'grass');
      else paintCell(map, cx, cy, terrain);
      return;
    }
    if (layer === 'roads') {
      const i = map.marks.findIndex((m) => m.gx === cx && m.gy === cy);
      if (erasing) {
        if (i >= 0) map.marks.splice(i, 1);
        return;
      }
      if (!piece) return;
      const mark = flipped({ name: piece, gx: cx, gy: cy });
      if (i >= 0) map.marks[i] = mark;
      else map.marks.push(mark);
      return;
    }
    if (layer === 'decals') {
      if (erasing) {
        let best = -1;
        let bestD = 0.7;
        map.decals.forEach((d, i) => {
          const dist = Math.hypot(d.gx - gx, d.gy - gy);
          if (dist < bestD) {
            best = i;
            bestD = dist;
          }
        });
        if (best >= 0) map.decals.splice(best, 1);
        return;
      }
      if (!piece || fromDrag) return;
      map.decals.push(flipped({ name: piece, gx: Math.round(gx * 10) / 10, gy: Math.round(gy * 10) / 10 }));
      return;
    }
    if (layer === 'barricades') {
      const i = map.walls.findIndex((w) => w.gx === cx && w.gy === cy);
      if (erasing) {
        if (i >= 0) map.walls.splice(i, 1);
        return;
      }
      if (objectAt(map, cx, cy) >= 0) return;
      const useGate = wallType === 'sand' ? null : gate;
      if (i >= 0) map.walls[i] = { gx: cx, gy: cy, type: wallType, gate: useGate };
      else map.walls.push({ gx: cx, gy: cy, type: wallType, gate: useGate });
      return;
    }
    const cat = layer as ObjCat;
    if (erasing) {
      const i = objectAt(map, cx, cy, cat);
      if (i >= 0) map.objects.splice(i, 1);
      return;
    }
    if (!piece) return;
    if (placementOk(map, cat, piece, cx, cy, flip)) {
      map.objects.push(flipped({ cat, name: piece, gx: cx, gy: cy }));
      return;
    }
    // Brushing over the same piece turns it to the current facing, if it still fits.
    const at = objectAt(map, cx, cy, cat);
    const obj = at >= 0 ? map.objects[at] : null;
    if (obj && obj.name === piece && !!obj.flip !== flip && placementOk(map, cat, piece, obj.gx, obj.gy, flip, at)) {
      map.objects[at] = flipped({ cat, name: piece, gx: obj.gx, gy: obj.gy });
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
    const xMin = Math.min(x0, x1);
    const xMax = Math.max(x0, x1);
    const yMin = Math.min(y0, y1);
    const yMax = Math.max(y0, y1);
    for (let x = xMin; x <= xMax; x++) {
      for (let y = yMin; y <= yMax; y++) {
        if (inMap(x, y)) cells.push({ cx: x, cy: y });
      }
    }
    return cells;
  };

  const groundKey = (cx: number, cy: number) => {
    const n = vert(game.map, cx, cy);
    const e = vert(game.map, cx + 1, cy);
    const s = vert(game.map, cx + 1, cy + 1);
    const w = vert(game.map, cx, cy + 1);
    return n === e && e === s && s === w ? n : `mix:${cx},${cy}`;
  };

  const neighbors = (cx: number, cy: number) => [
    [cx + 1, cy],
    [cx - 1, cy],
    [cx, cy + 1],
    [cx, cy - 1],
  ];

  const region = (cx: number, cy: number): { cx: number; cy: number }[] => {
    if (!inMap(cx, cy)) return [];
    const map = game.map;
    if (layer === 'ground') {
      const target = groundKey(cx, cy);
      return walk(cx, cy, (x, y) => groundKey(x, y) === target);
    }
    if (layer === 'roads') {
      const mark = map.marks.find((item) => item.gx === cx && item.gy === cy);
      if (!mark) return [{ cx, cy }];
      return walk(cx, cy, (x, y) => map.marks.some((item) => item.gx === x && item.gy === y && item.name === mark.name));
    }
    if (layer === 'barricades') {
      const wall = map.walls.find((item) => item.gx === cx && item.gy === cy);
      if (!wall) return [{ cx, cy }];
      return walk(cx, cy, (x, y) => map.walls.some((item) => item.gx === x && item.gy === y && item.type === wall.type));
    }
    const cat = layer as ObjCat;
    const start = objectAt(map, cx, cy, cat);
    if (start < 0) return [{ cx, cy }];
    const name = map.objects[start]?.name;
    return walk(cx, cy, (x, y) => {
      const index = objectAt(map, x, y, cat);
      return index >= 0 && map.objects[index]?.name === name;
    });
  };

  const walk = (cx: number, cy: number, match: (x: number, y: number) => boolean) => {
    const cells: { cx: number; cy: number }[] = [];
    const seen = new Set<string>();
    const stack = [[cx, cy]];
    while (stack.length && cells.length < 8000) {
      const next = stack.pop();
      if (!next) break;
      const [x, y] = next;
      const key = `${x},${y}`;
      if (seen.has(key) || !inMap(x, y) || !match(x, y)) continue;
      seen.add(key);
      cells.push({ cx: x, cy: y });
      stack.push(...neighbors(x, y));
    }
    return cells;
  };

  const applyRegion = (cells: { cx: number; cy: number }[]) => {
    if (layer !== 'buildings' && layer !== 'props' && layer !== 'vehicles' && layer !== 'camp') {
      for (const cell of cells) paintAt(cell.cx, cell.cy, true);
      return;
    }
    const cat = layer as ObjCat;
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
    const origins = [...indexes].map((index) => {
      const obj = game.map.objects[index];
      return obj ? { gx: obj.gx, gy: obj.gy } : null;
    }).filter((item): item is { gx: number; gy: number } => item !== null);
    for (const index of [...indexes].sort((a, b) => b - a)) game.map.objects.splice(index, 1);
    if (erasing || !piece) return;
    for (const origin of origins) {
      if (placementOk(game.map, cat, piece, origin.gx, origin.gy, flip)) {
        game.map.objects.push(flipped({ cat, name: piece, gx: origin.gx, gy: origin.gy }));
      }
    }
  };

  const pickAt = (cx: number, cy: number) => {
    const map = game.map;
    if (!inMap(cx, cy)) return;
    if (layer === 'ground') {
      const key = groundKey(cx, cy);
      const name = key.startsWith('mix:') ? vert(map, cx, cy) : key;
      terrain = name;
      piece = name;
      renderPalette();
      return;
    }
    if (layer === 'roads' || layer === 'decals') {
      const found = layer === 'roads'
        ? map.marks.find((item) => item.gx === cx && item.gy === cy)
        : map.decals.reduce<{ name: string; dist: number; flip?: boolean } | null>((best, item) => {
          const dist = Math.hypot(item.gx - cx, item.gy - cy);
          if (dist > 0.7 || (best && dist >= best.dist)) return best;
          return { name: item.name, dist, flip: item.flip };
        }, null);
      if (found) {
        piece = found.name;
        flip = !!found.flip;
        renderPalette();
      }
      return;
    }
    if (layer === 'barricades') {
      const wall = map.walls.find((item) => item.gx === cx && item.gy === cy);
      if (!wall) return;
      wallType = wall.type;
      piece = wall.type;
      gate = wall.type === 'sand' ? null : wall.gate;
      renderPalette();
      return;
    }
    const index = objectAt(map, cx, cy, layer as ObjCat);
    const obj = index >= 0 ? map.objects[index] : null;
    if (!obj) return;
    piece = obj.name;
    flip = !!obj.flip;
    renderPalette();
  };

  const pointerPos = (ev: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    const sx = ev.clientX - rect.left;
    const sy = ev.clientY - rect.top;
    const g = screenToGrid(sx, sy, game.cam, viewOf());
    return { gx: g.gx, gy: g.gy, cx: Math.floor(g.gx), cy: Math.floor(g.gy) };
  };

  const updateGhost = (gx: number, gy: number) => {
    const cx = Math.floor(gx);
    const cy = Math.floor(gy);
    editorDraw.hover = { cx, cy };
    const map = game.map;
    let ghost: Ghost | null = null;
    if (layer === 'roads' && piece) ghost = { kind: 'mark', name: piece, gx: cx, gy: cy, ok: true, flip };
    else if (layer === 'decals' && piece) ghost = { kind: 'decal', name: piece, gx, gy, ok: true, flip };
    else if (layer === 'barricades') {
      const useGate = wallType === 'sand' ? null : gate;
      const preview: Wall = { gx: cx, gy: cy, type: wallType, gate: useGate };
      const name = wallSpriteName(map, preview);
      const already = map.walls.find((w) => w.gx === cx && w.gy === cy);
      const samePiece =
        already &&
        already.type === wallType &&
        already.gate === useGate &&
        wallSpriteName(map, already) === name;
      // A second sprite on top of the real segment (the old preview was always
      // the straight piece) read as a cut through the wall under the cursor.
      if (!samePiece && catalog.walls[name]) {
        ghost = { kind: 'wall', name, gx: cx, gy: cy, ok: objectAt(map, cx, cy) < 0 };
      }
    } else if (layer !== 'ground' && piece) {
      const cat = layer as ObjCat;
      const at = objectAt(map, cx, cy, cat);
      const obj = at >= 0 ? map.objects[at] : null;
      if (obj && obj.name === piece && !!obj.flip !== flip) {
        // Preview turning the piece under the cursor.
        const ok = placementOk(map, cat, piece, obj.gx, obj.gy, flip, at);
        ghost = { kind: 'object', cat, name: piece, gx: obj.gx, gy: obj.gy, ok, flip };
      } else {
        ghost = { kind: 'object', cat, name: piece, gx: cx, gy: cy, ok: placementOk(map, cat, piece, cx, cy, flip), flip };
      }
    }
    editorDraw.ghost = ghost;
    const banner = document.getElementById('banner');
    if (banner) banner.textContent = `Editing ${layer} · ${tool} · ${cx}, ${cy}${groundBanner(cx, cy)} · Space to play`;
  };

  const groundBanner = (cx: number, cy: number) => {
    if (layer !== 'ground' || !inMap(cx, cy)) return '';
    const corners = cellCorners(game.map, cx, cy);
    const entry = terrainEntry(corners, false);
    const mode = entry ? `${entry.mode}${entry.fallback ? ' fallback' : ''}` : 'pending';
    if (!debugOn) return ` · ${corners.join(' ')} · ${mode}`;
    const index = buildTileIndex(catalog.pairs, catalog.tiles);
    const shifts: Record<EdgeDir, [number, number]> = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
    let fault = '';
    if (entry?.mode === 'composite') {
      for (const dir of Object.keys(shifts) as EdgeDir[]) {
        const [dx, dy] = shifts[dir];
        const nx = cx + dx;
        const ny = cy + dy;
        if (!inMap(nx, ny)) continue;
        const neighbor = cellCorners(game.map, nx, ny);
        if (terrainEntry(neighbor, false)?.mode !== 'composite') continue;
        if (!sharedEdgeAgrees(corners, dir, neighbor, index.order)) fault = ` · edge ${dir} mismatch`;
      }
    }
    const cache = terrainCacheStats();
    return ` · ${corners.join(' ')} · ${mode} · ${entry?.detail ?? 'pending'}${fault || ' · edges ok'} · cache ${cache.entries} hit ${cache.hits} gen ${cache.composites} art ${cache.authored} fallback ${cache.fallbacks}`;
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
    if (layer === 'ground') terrain = piece || terrain;
    if (layer === 'barricades' && (piece === 'plank' || piece === 'sand' || piece === 'chain')) wallType = piece;
    if (ev.altKey || tool === 'pick') {
      pickAt(p.cx, p.cy);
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
    if (shapeAnchor && (tool === 'line' || tool === 'rect')) {
      updateGhost(p.gx, p.gy);
      editorDraw.preview = tool === 'line'
        ? lineCells(shapeAnchor.cx, shapeAnchor.cy, p.cx, p.cy)
        : rectCells(shapeAnchor.cx, shapeAnchor.cy, p.cx, p.cy);
      return;
    }
    updateGhost(p.gx, p.gy);
    if (tool === 'fill' && shapesOk() && !strokeBefore) {
      editorDraw.preview = region(p.cx, p.cy);
    } else if (!shapeAnchor) {
      editorDraw.preview = null;
    }
    if (!strokeBefore || (!painting && !erasing)) return;
    if (layer === 'decals') {
      if (erasing) paintAt(p.gx, p.gy, true);
      return;
    }
    if (layer === 'ground' || layer === 'roads' || layer === 'barricades') {
      paintAt(p.gx, p.gy, true);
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
      const cells = editorDraw.preview ?? [];
      for (const cell of cells) paintAt(cell.cx, cell.cy, true);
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
    const factor = ev.deltaY < 0 ? 1.1 : 1 / 1.1;
    game.setZoom(game.cam.zoom * factor);
    game.cam.x = worldX - (sx - view.w / 2) / game.cam.zoom;
    game.cam.y = worldY - (sy - view.h / 2) / game.cam.zoom;
  }, { passive: false });

  const openCollision = () => {
    if (layer === 'barricades') {
      const name = gate && wallType !== 'sand' ? `${wallType}_gate_${gate}` : `${wallType}_ew`;
      coll.open('barricades', name);
    } else if (layer === 'buildings' || layer === 'props' || layer === 'vehicles' || layer === 'camp') {
      coll.open(layer, piece);
    } else {
      coll.open();
    }
    if (!hitsOn) {
      hitsOn = true;
      syncViewToggles();
    }
  };

  const syncViewToggles = () => {
    editorDraw.showGrid = open && gridOn;
    editorDraw.showCollision = open && hitsOn;
    editorDraw.debugTerrain = open && debugOn;
    const gridBtn = root.querySelector('#ed-grid');
    const debugBtn = root.querySelector('#ed-debug');
    if (gridBtn) gridBtn.textContent = gridOn ? 'Grid on' : 'Grid off';
    if (debugBtn) debugBtn.textContent = debugOn ? 'Debug on' : 'Terrain debug';
    root.querySelector('#ed-hits')?.classList.toggle('on', hitsOn);
  };
  syncViewToggles();

  root.querySelector('#ed-grid')?.addEventListener('click', () => {
    gridOn = !gridOn;
    syncViewToggles();
  });
  root.querySelector('#ed-debug')?.addEventListener('click', () => {
    debugOn = !debugOn;
    syncViewToggles();
  });
  root.querySelector('#ed-coll')?.addEventListener('click', openCollision);
  root.querySelector('#ed-hits')?.addEventListener('click', () => {
    hitsOn = !hitsOn;
    syncViewToggles();
  });
  root.querySelector('#ed-undo')?.addEventListener('click', undoOnce);
  root.querySelector('#ed-redo')?.addEventListener('click', redoOnce);
  root.querySelector('#ed-col')?.addEventListener('click', () => {
    const before = JSON.stringify(game.map);
    growMap(game.map, 'col');
    undo.push(before);
    game.rebuild();
    scheduleSave();
  });
  root.querySelector('#ed-row')?.addEventListener('click', () => {
    const before = JSON.stringify(game.map);
    growMap(game.map, 'row');
    undo.push(before);
    game.rebuild();
    scheduleSave();
  });

  window.addEventListener('keydown', (ev) => {
    if (!open || ev.repeat || coll.isOpen()) return;
    if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey) && ev.shiftKey) {
      ev.preventDefault();
      redoOnce();
    } else if (ev.code === 'KeyZ' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      undoOnce();
    } else if (ev.code === 'KeyY' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      redoOnce();
    } else if (ev.code === 'KeyS' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      void persist();
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyB') {
      setTool('brush');
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyL') {
      setTool('line');
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyR') {
      setTool('rect');
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyF') {
      setTool('fill');
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyI') {
      setTool('pick');
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyM' && canFlip()) {
      setFlip(!flip);
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyC') {
      openCollision();
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyH') {
      hitsOn = !hitsOn;
      syncViewToggles();
    } else if (!ev.ctrlKey && !ev.metaKey && ev.code === 'KeyG') {
      gridOn = !gridOn;
      syncViewToggles();
    } else if (ev.code === 'F3') {
      ev.preventDefault();
      debugOn = !debugOn;
      syncViewToggles();
    } else if (/^Digit[1-9]$/.test(ev.code)) {
      const index = Number(ev.code.slice(5)) - 1;
      const buttons = Array.from(paletteEl.querySelectorAll('button'));
      const btn = buttons[index];
      if (btn) btn.click();
    }
  });

  const toggle = () => {
    if (game.offer) return;
    open = !open;
    game.editing = open;
    root.hidden = !open;
    editorDraw.active = open;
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

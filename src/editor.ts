import { assetUrl, catalog, decalUrl, groundUrl, TERRAINS } from './catalog';
import type { Game } from './game';
import { input } from './game';
import { screenToGrid, type View } from './iso';
import { growMap, objectAt, paintCell, placementOk, wallSpriteName } from './mapdata';
import type { DrawOpts, Ghost } from './render';
import type { LayerId, ObjCat, TownMap, Wall, WallType } from './types';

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
  hover: null,
  ghost: null,
};

export function mountEditor(game: Game, canvas: HTMLCanvasElement, viewOf: () => View): (dt: number) => void {
  const hidden = editorDraw.hidden;
  let layer: LayerId = 'ground';
  let terrain: string = 'grass';
  let piece = '';
  let wallType: WallType = 'plank';
  let gate: 'x' | 'y' | null = null;
  let open = false;
  const undo: string[] = [];
  const redo: string[] = [];
  let painting = false;
  let erasing = false;
  let panning = false;
  let strokeBefore = '';
  let saveTimer = 0;

  const root = document.createElement('aside');
  root.id = 'editor';
  root.hidden = true;
  root.innerHTML = `
    <header>
      <b>Map editor</b>
      <div class="help">Space resumes play. Edits save into maps/town.json.</div>
    </header>
    <div class="scroll">
      <h3>Layers</h3>
      <div class="layers" id="ed-layers"></div>
      <h3 id="ed-tool-label">Brush</h3>
      <div class="palette" id="ed-palette"></div>
      <div class="row" id="ed-wall-extra"></div>
      <div class="row">
        <button type="button" id="ed-col">+ column</button>
        <button type="button" id="ed-row">+ row</button>
        <button type="button" id="ed-undo">Undo</button>
        <button type="button" id="ed-redo">Redo</button>
      </div>
      <p class="status" id="ed-status">Ready</p>
      <p class="help">Left click paints the active layer. Right click erases it. Drag to paint ground, roads, and barricades. Middle mouse or WASD pans. Wheel zooms. Keys 1–9 pick a brush. Ctrl+Z undoes.</p>
    </div>`;
  document.body.appendChild(root);

  const layersEl = root.querySelector('#ed-layers') as HTMLElement;
  const paletteEl = root.querySelector('#ed-palette') as HTMLElement;
  const wallExtra = root.querySelector('#ed-wall-extra') as HTMLElement;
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
      localStorage.setItem('zombietown-map', body);
    } catch {
      /* ignore quota */
    }
    try {
      const res = await fetch('/__map', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      setStatus(res.ok ? 'Saved to maps/town.json' : 'Saved in this browser only');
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

  const thumb = (url: string, label: string, selected: boolean, onPick: () => void) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = selected ? 'sel' : '';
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

  const renderPalette = () => {
    paletteEl.replaceChildren();
    wallExtra.replaceChildren();
    const add = (name: string, url: string, label: string) => {
      const btn = thumb(url, label, piece === name, () => selectPiece(name));
      btn.dataset.name = name;
      paletteEl.append(btn);
    };
    if (layer === 'ground') {
      toolLabel.textContent = 'Terrain';
      piece = terrain;
      for (const name of TERRAINS) add(name, groundUrl(name), name);
    } else if (layer === 'roads' || layer === 'decals') {
      toolLabel.textContent = layer === 'roads' ? 'Road marks' : 'Decals';
      const want = layer === 'roads' ? 'road_marking' : 'decal';
      const names = Object.entries(catalog.decals)
        .filter(([, def]) => def.kind === want)
        .map(([name]) => name);
      if (!names.includes(piece)) piece = names[0] ?? '';
      for (const name of names) add(name, decalUrl(name), name.replace(/^decal_|^road_/, ''));
    } else if (layer === 'barricades') {
      toolLabel.textContent = 'Barricades';
      piece = wallType;
      for (const name of ['plank', 'sand', 'chain'] as WallType[]) {
        add(name, assetUrl('barricades', `@128/${name}_ew.png`), name);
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
      if (i >= 0) map.marks[i] = { name: piece, gx: cx, gy: cy };
      else map.marks.push({ name: piece, gx: cx, gy: cy });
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
      map.decals.push({ name: piece, gx: Math.round(gx * 10) / 10, gy: Math.round(gy * 10) / 10 });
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
    if (!piece || !placementOk(map, cat, piece, cx, cy)) return;
    map.objects.push({ cat, name: piece, gx: cx, gy: cy });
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
    if (layer === 'roads' && piece) ghost = { kind: 'mark', name: piece, gx: cx, gy: cy, ok: true };
    else if (layer === 'decals' && piece) ghost = { kind: 'decal', name: piece, gx, gy, ok: true };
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
      ghost = { kind: 'object', cat, name: piece, gx: cx, gy: cy, ok: placementOk(map, cat, piece, cx, cy) };
    }
    editorDraw.ghost = ghost;
    const banner = document.getElementById('banner');
    if (banner) banner.textContent = `Editing ${layer} · ${cx}, ${cy} · Space to play`;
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
    strokeBefore = JSON.stringify(game.map);
    if (layer === 'ground') terrain = piece || terrain;
    if (layer === 'barricades' && (piece === 'plank' || piece === 'sand' || piece === 'chain')) wallType = piece;
    paintAt(p.gx, p.gy, false);
    canvas.dataset.cell = `${p.cx},${p.cy}`;
    painting = ev.button === 0;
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

  const endPointer = () => {
    if (!open) return;
    panning = false;
    painting = false;
    erasing = false;
    delete canvas.dataset.cell;
    finishStroke();
  };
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
    game.cam.zoom = Math.min(2.4, Math.max(0.4, game.cam.zoom * factor));
    game.cam.x = worldX - (sx - view.w / 2) / game.cam.zoom;
    game.cam.y = worldY - (sy - view.h / 2) / game.cam.zoom;
  }, { passive: false });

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
    if (!open || ev.repeat) return;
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
    editorDraw.showGrid = open;
    if (!open) {
      editorDraw.hover = null;
      editorDraw.ghost = null;
      finishStroke();
    }
    const banner = document.getElementById('banner');
    banner?.classList.toggle('on', open);
    if (banner && open) banner.textContent = 'Editing · Space to play';
  };

  (root as HTMLElement & { toggleEdit?: () => void }).toggleEdit = toggle;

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

import { catalog, image, pieceUrl } from './catalog';
import {
  COLLISION_CATS,
  autoBoxes,
  boxesOf,
  collision,
  collisionKey,
  footprintBox,
  normBox,
  saveCollision,
  type CollisionBox,
  type CollisionCat,
} from './collision';
import { guessBox } from './collisionGuess';
import { ART, gridToWorld, worldToGrid } from './iso';
import type { Piece } from './types';

const CAT_LABELS: Record<CollisionCat, string> = {
  walls: 'Walls',
  props: 'Props',
  vehicles: 'Vehicles',
  flora: 'Plants',
  details: 'Wall details',
};

const SNAPS: { label: string; step: number }[] = [
  { label: 'Snap 1/2', step: 1 / 2 },
  { label: 'Snap 1/4', step: 1 / 4 },
  { label: 'Snap 1/8', step: 1 / 8 },
  { label: 'Snap 1/16', step: 1 / 16 },
  { label: 'Free', step: 0 },
];

/** Room around the footprint where boxes may be drawn, in cells. */
const MARGIN = 1;
/** Player radius, shown as a size reference at the cursor. */
const PLAYER_R = 0.22;

type Drag =
  | { mode: 'move'; start: { gx: number; gy: number }; orig: CollisionBox }
  | { mode: 'corner'; fixed: { gx: number; gy: number } };

export interface CollisionEditor {
  open: (cat?: CollisionCat, name?: string) => void;
  isOpen: () => boolean;
}

/** Pieces are edited one facing at a time: "Wall A1_N" and "Wall A1_E" have their own boxes. */
function spriteDef(cat: CollisionCat, id: string): Piece | undefined {
  const def = catalog.pieces[id];
  return def && def.cat === cat ? def : undefined;
}

function namesOf(cat: CollisionCat): string[] {
  const out: string[] = [];
  for (const base of catalog.bases[cat] ?? []) {
    for (const dir of ['N', 'E', 'S', 'W']) if (catalog.pieces[`${base}_${dir}`]) out.push(`${base}_${dir}`);
  }
  return out;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

export function mountCollisionEditor(host: HTMLElement, onChange: () => void): CollisionEditor {
  let cat: CollisionCat = 'walls';
  let name = '';
  let sel = -1;
  let snapIndex = 2;
  let ghostSprite = false;
  let drag: Drag | null = null;
  let before: { boxes: string; own: CollisionBox[] | undefined } | null = null;
  let cursor: { gx: number; gy: number } | null = null;
  let clipboard: CollisionBox[] | null = null;
  let saveTimer = 0;
  let frame = 0;
  const undo: { key: string; boxes: CollisionBox[] | undefined }[] = [];

  const root = document.createElement('div');
  root.id = 'coll';
  root.hidden = true;
  root.innerHTML = `
    <div class="coll-panel" role="dialog" aria-label="Collision editor">
      <header>
        <div class="ed-title">
          <b>Collision editor</b>
          <div class="help">Draw the ground area each piece blocks, per facing. Saved for every map.</div>
        </div>
        <button type="button" class="btn primary" id="coll-done">Done</button>
      </header>
      <div class="coll-body">
        <div class="coll-side">
          <div class="coll-cats"></div>
          <div class="palette coll-palette"></div>
        </div>
        <div class="coll-main">
          <div class="coll-head"><b id="coll-name"></b><span id="coll-kind"></span></div>
          <div class="coll-stage"><canvas></canvas></div>
          <div class="coll-fields" id="coll-fields">
            <label>x0 <input type="number" data-k="x0" /></label>
            <label>y0 <input type="number" data-k="y0" /></label>
            <label>x1 <input type="number" data-k="x1" /></label>
            <label>y1 <input type="number" data-k="y1" /></label>
          </div>
          <div class="row coll-bar">
            <select id="coll-snap" aria-label="Snap"></select>
            <button type="button" id="coll-del" title="Delete the selected box (Delete)">Delete box</button>
            <button type="button" id="coll-guess" title="Guess a box from the sprite, then tweak it (G)">Guess</button>
            <button type="button" id="coll-auto" title="Go back to the boxes read from the sprite (the default)">Auto</button>
            <button type="button" id="coll-foot" title="Block the whole footprint">Footprint</button>
            <button type="button" id="coll-none" title="Nothing blocks: actors walk through">No collision</button>
            <button type="button" id="coll-copy" title="Copy these boxes (Ctrl+C)">Copy</button>
            <button type="button" id="coll-paste" title="Paste boxes onto this piece (Ctrl+V)">Paste</button>
            <button type="button" id="coll-undo" title="Undo (Ctrl+Z)">Undo</button>
            <button type="button" id="coll-ghost" title="Fade the sprite to see the ground">Fade sprite</button>
          </div>
          <p class="status" id="coll-status"></p>
          <p class="help">Drag on empty ground to draw a box. Drag a box to move it, or a corner to resize. Right click or Delete removes a box. Shift turns snapping off while dragging. Guess (G) fits one box to the sprite: its front edges are read from the image, the back edges assume the piece sits centred in its footprint. The ring at the cursor is the player's size. Each facing has its own boxes. Pieces nobody has drawn use boxes worked out from the sprite (dashed); drawing the first box starts from those. Auto goes back to them.</p>
        </div>
      </div>
    </div>`;
  host.appendChild(root);

  const catsEl = root.querySelector('.coll-cats') as HTMLElement;
  const paletteEl = root.querySelector('.coll-palette') as HTMLElement;
  const canvas = root.querySelector('canvas') as HTMLCanvasElement;
  const stage = root.querySelector('.coll-stage') as HTMLElement;
  const nameEl = root.querySelector('#coll-name') as HTMLElement;
  const kindEl = root.querySelector('#coll-kind') as HTMLElement;
  const statusEl = root.querySelector('#coll-status') as HTMLElement;
  const snapEl = root.querySelector('#coll-snap') as HTMLSelectElement;
  const ghostBtn = root.querySelector('#coll-ghost') as HTMLButtonElement;
  const fields = Array.from(root.querySelectorAll<HTMLInputElement>('#coll-fields input'));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  const g = ctx;

  SNAPS.forEach((s, i) => {
    const opt = document.createElement('option');
    opt.value = String(i);
    opt.textContent = s.label;
    snapEl.append(opt);
  });
  snapEl.value = String(snapIndex);
  snapEl.addEventListener('change', () => {
    snapIndex = Number(snapEl.value);
    syncFields();
  });

  const setStatus = (text: string) => {
    statusEl.textContent = text;
  };

  const key = () => collisionKey(cat, name);
  const footprint = (): [number, number] => spriteDef(cat, name)?.footprint ?? [1, 1];
  const current = () => boxesOf(cat, name);
  const isOpen = () => !root.hidden;

  const scheduleSave = () => {
    window.clearTimeout(saveTimer);
    setStatus('Saving…');
    saveTimer = window.setTimeout(async () => {
      const ok = await saveCollision();
      setStatus(ok ? 'Saved to assets/collision.json' : 'Could not save: the server did not accept it');
    }, 300);
  };

  /** Record the piece's boxes before a change, so Undo can put them back. */
  const remember = () => {
    const own = collision.table[key()];
    undo.push({ key: key(), boxes: own ? own.map((b) => ({ ...b })) : undefined });
    if (undo.length > 80) undo.shift();
  };

  const changed = () => {
    onChange();
    scheduleSave();
    renderPalette();
    syncFields();
  };

  /** The piece's own list, created from the sprite default the first time it is edited. */
  const ownBoxes = (): CollisionBox[] => {
    const k = key();
    let own = collision.table[k];
    if (!own) {
      own = autoBoxes(name).map((b) => ({ ...b }));
      collision.table[k] = own;
    }
    return own;
  };

  const setBoxes = (boxes: CollisionBox[] | undefined) => {
    remember();
    if (boxes) collision.table[key()] = boxes.map((b) => normBox(b));
    else delete collision.table[key()];
    sel = -1;
    changed();
  };

  const undoOnce = () => {
    const last = undo.pop();
    if (!last) return;
    if (last.boxes) collision.table[last.key] = last.boxes;
    else delete collision.table[last.key];
    const slash = last.key.indexOf('/');
    const c = last.key.slice(0, slash) as CollisionCat;
    const n = last.key.slice(slash + 1);
    if (c !== cat || n !== name) select(c, n);
    sel = -1;
    changed();
  };

  // ---------- Pieces ----------

  const renderCats = () => {
    catsEl.replaceChildren();
    for (const c of COLLISION_CATS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = CAT_LABELS[c];
      btn.className = c === cat ? 'on' : '';
      btn.addEventListener('click', () => select(c, namesOf(c)[0] ?? ''));
      catsEl.append(btn);
    }
  };

  const renderPalette = () => {
    paletteEl.replaceChildren();
    for (const n of namesOf(cat)) {
      const def = spriteDef(cat, n);
      if (!def) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.style.backgroundImage = `url("${pieceUrl(n)}")`;
      btn.title = n;
      btn.className = n === name ? 'sel' : '';
      const own = collision.table[collisionKey(cat, n)];
      if (own) btn.classList.add(own.length ? 'custom' : 'none');
      const span = document.createElement('span');
      span.textContent = n;
      btn.append(span);
      btn.addEventListener('click', () => select(cat, n));
      paletteEl.append(btn);
    }
    paletteEl.querySelector('.sel')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const select = (c: CollisionCat, n: string) => {
    cat = c;
    name = n;
    sel = -1;
    drag = null;
    renderCats();
    renderPalette();
    syncFields();
  };

  const syncFields = () => {
    const info = current();
    nameEl.textContent = name || '—';
    const fp = footprint();
    kindEl.textContent = !info.custom
      ? ` · ${fp[0]}×${fp[1]} · ${info.boxes.length ? 'auto from the sprite' : 'no collision (auto)'}`
      : info.boxes.length === 0
        ? ' · no collision'
        : ` · ${info.boxes.length} box${info.boxes.length === 1 ? '' : 'es'}`;
    const box = info.custom ? info.boxes[sel] : undefined;
    const step = SNAPS[snapIndex]?.step || 0.01;
    for (const input of fields) {
      input.disabled = !box;
      input.step = String(step);
      const k = input.dataset.k as keyof CollisionBox;
      if (document.activeElement !== input) input.value = box ? String(round(box[k])) : '';
    }
    (root.querySelector('#coll-del') as HTMLButtonElement).disabled = !box;
    ghostBtn.classList.toggle('on', ghostSprite);
  };

  for (const input of fields) {
    input.addEventListener('change', () => {
      const own = collision.table[key()];
      const box = own?.[sel];
      const value = Number(input.value);
      if (!own || !box || !Number.isFinite(value)) return;
      remember();
      box[input.dataset.k as keyof CollisionBox] = value;
      own[sel] = normBox(box);
      changed();
    });
  }

  // ---------- View transform ----------

  let scale = 1;
  let originX = 0;
  let originY = 0;

  const layout = () => {
    const rect = stage.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const fp = footprint();
    const def = spriteDef(cat, name);
    const pts = [
      gridToWorld(-MARGIN, -MARGIN),
      gridToWorld(fp[0] + MARGIN, -MARGIN),
      gridToWorld(fp[0] + MARGIN, fp[1] + MARGIN),
      gridToWorld(-MARGIN, fp[1] + MARGIN),
    ];
    let minX = Math.min(...pts.map((p) => p.x));
    let maxX = Math.max(...pts.map((p) => p.x));
    let minY = Math.min(...pts.map((p) => p.y));
    let maxY = Math.max(...pts.map((p) => p.y));
    if (def) {
      minX = Math.min(minX, -def.anchor[0] * ART);
      maxX = Math.max(maxX, (def.size[0] - def.anchor[0]) * ART);
      minY = Math.min(minY, -def.anchor[1] * ART);
      maxY = Math.max(maxY, (def.size[1] - def.anchor[1]) * ART);
    }
    const cw = rect.width;
    const ch = rect.height;
    scale = Math.min(cw / (maxX - minX), ch / (maxY - minY)) * 0.9;
    originX = cw / 2 - ((minX + maxX) / 2) * scale;
    originY = ch / 2 - ((minY + maxY) / 2) * scale;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { cw, ch };
  };

  const toScreen = (gx: number, gy: number) => {
    const p = gridToWorld(gx, gy);
    return { x: originX + p.x * scale, y: originY + p.y * scale };
  };

  const toGrid = (sx: number, sy: number) => worldToGrid((sx - originX) / scale, (sy - originY) / scale);

  const snapped = (gx: number, gy: number, free: boolean) => {
    const fp = footprint();
    const step = free ? 0 : (SNAPS[snapIndex]?.step ?? 0);
    const s = (v: number) => (step ? Math.round(v / step) * step : Math.round(v * 1000) / 1000);
    return {
      gx: Math.max(-MARGIN, Math.min(fp[0] + MARGIN, s(gx))),
      gy: Math.max(-MARGIN, Math.min(fp[1] + MARGIN, s(gy))),
    };
  };

  const quad = (b: CollisionBox) => [toScreen(b.x0, b.y0), toScreen(b.x1, b.y0), toScreen(b.x1, b.y1), toScreen(b.x0, b.y1)];

  const pathQuad = (pts: { x: number; y: number }[]) => {
    g.beginPath();
    pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
    g.closePath();
  };

  // ---------- Drawing ----------

  const draw = () => {
    if (!isOpen()) return;
    frame = requestAnimationFrame(draw);
    const { cw, ch } = layout();
    g.clearRect(0, 0, cw, ch);
    const fp = footprint();

    for (let x = -MARGIN; x < fp[0] + MARGIN; x++) {
      for (let y = -MARGIN; y < fp[1] + MARGIN; y++) {
        const inside = x >= 0 && y >= 0 && x < fp[0] && y < fp[1];
        pathQuad(quad({ x0: x, y0: y, x1: x + 1, y1: y + 1 }));
        g.fillStyle = inside ? 'rgba(166,255,61,0.07)' : 'rgba(255,255,255,0.025)';
        g.fill();
        g.strokeStyle = inside ? 'rgba(166,255,61,0.35)' : 'rgba(255,255,255,0.1)';
        g.lineWidth = 1;
        g.stroke();
      }
    }

    const def = spriteDef(cat, name);
    const img = def ? image(pieceUrl(name)) : null;
    if (def && img) {
      const a = toScreen(0, 0);
      const k = ART * scale;
      g.globalAlpha = ghostSprite ? 0.3 : 0.85;
      g.drawImage(img, a.x - def.anchor[0] * k, a.y - def.anchor[1] * k, def.size[0] * k, def.size[1] * k);
      g.globalAlpha = 1;
    }

    // Footprint outline on top of the sprite, so it stays readable.
    pathQuad(quad(footprintBox(fp)));
    g.setLineDash([6, 5]);
    g.strokeStyle = 'rgba(166,255,61,0.75)';
    g.lineWidth = 1.5;
    g.stroke();
    g.setLineDash([]);

    const info = current();
    info.boxes.forEach((raw, i) => {
      const b = normBox(raw);
      const pts = quad(b);
      const on = info.custom && i === sel;
      pathQuad(pts);
      g.fillStyle = on ? 'rgba(255,204,46,0.3)' : info.custom ? 'rgba(255,59,59,0.3)' : 'rgba(255,59,59,0.14)';
      g.fill();
      if (!info.custom) g.setLineDash([4, 4]);
      g.strokeStyle = on ? '#ffcc2e' : '#ff3b3b';
      g.lineWidth = on ? 2.5 : 2;
      g.stroke();
      g.setLineDash([]);
      if (on) {
        for (const p of pts) {
          g.fillStyle = '#ffcc2e';
          g.strokeStyle = '#0a0d09';
          g.lineWidth = 1.5;
          g.beginPath();
          g.arc(p.x, p.y, 5.5, 0, Math.PI * 2);
          g.fill();
          g.stroke();
        }
        const mid = toScreen((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
        g.font = '600 13px "Barlow Condensed", sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const label = `${round(b.x1 - b.x0)} × ${round(b.y1 - b.y0)}`;
        const w = g.measureText(label).width + 10;
        g.fillStyle = 'rgba(0,0,0,0.7)';
        g.fillRect(mid.x - w / 2, mid.y - 9, w, 18);
        g.fillStyle = '#ffcc2e';
        g.fillText(label, mid.x, mid.y);
      }
    });

    if (cursor) {
      // The player's footprint, as a ground ellipse at the snapped cursor.
      const c = toScreen(cursor.gx, cursor.gy);
      g.beginPath();
      g.ellipse(c.x, c.y, PLAYER_R * Math.SQRT2 * 128 * scale, PLAYER_R * Math.SQRT2 * 64 * scale, 0, 0, Math.PI * 2);
      g.strokeStyle = 'rgba(150,214,255,0.9)';
      g.lineWidth = 1.5;
      g.stroke();
      g.fillStyle = 'rgba(150,214,255,0.95)';
      g.beginPath();
      g.arc(c.x, c.y, 2.5, 0, Math.PI * 2);
      g.fill();
      g.font = '600 12px "Barlow Condensed", sans-serif';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(`${round(cursor.gx)}, ${round(cursor.gy)}`, c.x + 8, c.y + 6);
    }
  };

  // ---------- Pointer ----------

  const local = (ev: PointerEvent | MouseEvent) => {
    const rect = canvas.getBoundingClientRect();
    return { sx: ev.clientX - rect.left, sy: ev.clientY - rect.top };
  };

  /** Only drawn boxes can be grabbed; the dashed footprint default is a guide. */
  const hitBox = (gx: number, gy: number): number => {
    const { boxes, custom } = current();
    if (!custom) return -1;
    for (let i = boxes.length - 1; i >= 0; i--) {
      const b = boxes[i];
      if (!b) continue;
      const n = normBox(b);
      if (gx >= n.x0 && gx <= n.x1 && gy >= n.y0 && gy <= n.y1) return i;
    }
    return -1;
  };

  const hitCorner = (sx: number, sy: number): { gx: number; gy: number } | null => {
    const info = current();
    const b = info.custom ? info.boxes[sel] : undefined;
    if (!b) return null;
    const n = normBox(b);
    const corners: [number, number, number, number][] = [
      [n.x0, n.y0, n.x1, n.y1],
      [n.x1, n.y0, n.x0, n.y1],
      [n.x1, n.y1, n.x0, n.y0],
      [n.x0, n.y1, n.x1, n.y0],
    ];
    for (const [x, y, ox, oy] of corners) {
      const p = toScreen(x, y);
      if (Math.hypot(p.x - sx, p.y - sy) < 10) return { gx: ox, gy: oy };
    }
    return null;
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (!name) return;
    const { sx, sy } = local(ev);
    const raw = toGrid(sx, sy);
    const p = snapped(raw.gx, raw.gy, ev.shiftKey);
    if (ev.button === 2) {
      const i = hitBox(raw.gx, raw.gy);
      if (i < 0) return;
      remember();
      ownBoxes().splice(i, 1);
      sel = -1;
      changed();
      return;
    }
    if (ev.button !== 0) return;
    const own0 = collision.table[key()];
    before = { boxes: JSON.stringify(current().boxes), own: own0 ? own0.map((b) => ({ ...b })) : undefined };
    const corner = hitCorner(sx, sy);
    if (corner) {
      drag = { mode: 'corner', fixed: corner };
    } else {
      const i = hitBox(raw.gx, raw.gy);
      if (i >= 0) {
        const own = ownBoxes();
        sel = i;
        drag = { mode: 'move', start: p, orig: normBox(own[i] as CollisionBox) };
      } else {
        if (!current().custom) collision.table[key()] = [];
        const own = ownBoxes();
        own.push({ x0: p.gx, y0: p.gy, x1: p.gx, y1: p.gy });
        sel = own.length - 1;
        drag = { mode: 'corner', fixed: p };
      }
    }
    canvas.setPointerCapture(ev.pointerId);
    syncFields();
  });

  canvas.addEventListener('pointermove', (ev) => {
    const { sx, sy } = local(ev);
    const raw = toGrid(sx, sy);
    const p = snapped(raw.gx, raw.gy, ev.shiftKey);
    cursor = p;
    const corner = !drag && hitCorner(sx, sy);
    canvas.style.cursor = drag?.mode === 'move' ? 'grabbing' : corner ? 'nwse-resize' : hitBox(raw.gx, raw.gy) >= 0 ? 'grab' : 'crosshair';
    if (!drag) return;
    const own = collision.table[key()];
    if (!own || !own[sel]) return;
    if (drag.mode === 'corner') {
      own[sel] = normBox({ x0: drag.fixed.gx, y0: drag.fixed.gy, x1: p.gx, y1: p.gy });
    } else {
      const dx = p.gx - drag.start.gx;
      const dy = p.gy - drag.start.gy;
      const o = drag.orig;
      own[sel] = { x0: o.x0 + dx, y0: o.y0 + dy, x1: o.x1 + dx, y1: o.y1 + dy };
    }
    syncFields();
  });

  canvas.addEventListener('pointerleave', () => {
    if (!drag) cursor = null;
  });

  const endDrag = () => {
    if (!drag) return;
    drag = null;
    const own = collision.table[key()];
    const box = own?.[sel];
    if (own && box && (box.x1 - box.x0 < 0.02 || box.y1 - box.y0 < 0.02)) {
      own.splice(sel, 1);
      sel = -1;
    }
    if (before && JSON.stringify(current().boxes) === before.boxes) {
      // Nothing moved: a click on a default piece leaves it on the sprite default.
      if (!before.own) delete collision.table[key()];
      syncFields();
    } else if (before && !before.own && collision.table[key()]?.length === 0) {
      // A click without a drag on a default piece: stay on the sprite default.
      delete collision.table[key()];
      syncFields();
    } else if (before) {
      undo.push({ key: key(), boxes: before.own });
      if (undo.length > 80) undo.shift();
      changed();
    }
    before = null;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
  canvas.addEventListener('contextmenu', (ev) => ev.preventDefault());

  // ---------- Buttons and keys ----------

  const deleteSelected = () => {
    const own = collision.table[key()];
    if (!own || !own[sel]) return;
    remember();
    own.splice(sel, 1);
    sel = -1;
    changed();
  };

  const copy = () => {
    clipboard = current().boxes.map((b) => ({ ...b }));
    setStatus(`Copied ${clipboard.length} box${clipboard.length === 1 ? '' : 'es'} from ${name}`);
  };

  const paste = () => {
    if (!clipboard) {
      setStatus('Copy a piece first');
      return;
    }
    setBoxes(clipboard.map((b) => ({ ...b })));
  };

  const guess = () => {
    const def = spriteDef(cat, name);
    const img = def ? image(pieceUrl(name)) : null;
    if (!def || !img) {
      setStatus('The sprite has not loaded yet');
      return;
    }
    const box = guessBox(def, img, SNAPS[snapIndex]?.step ?? 0, MARGIN);
    if (!box) {
      setStatus('Could not find where this sprite meets the ground');
      return;
    }
    setBoxes([box]);
    sel = 0;
    syncFields();
  };

  root.querySelector('#coll-guess')?.addEventListener('click', guess);
  root.querySelector('#coll-del')?.addEventListener('click', deleteSelected);
  root.querySelector('#coll-auto')?.addEventListener('click', () => setBoxes(undefined));
  root.querySelector('#coll-foot')?.addEventListener('click', () => setBoxes([footprintBox(footprint())]));
  root.querySelector('#coll-none')?.addEventListener('click', () => setBoxes([]));
  root.querySelector('#coll-copy')?.addEventListener('click', copy);
  root.querySelector('#coll-paste')?.addEventListener('click', paste);
  root.querySelector('#coll-undo')?.addEventListener('click', undoOnce);
  ghostBtn.addEventListener('click', () => {
    ghostSprite = !ghostSprite;
    syncFields();
  });

  const close = () => {
    root.hidden = true;
    cancelAnimationFrame(frame);
    drag = null;
    cursor = null;
  };
  root.querySelector('#coll-done')?.addEventListener('click', close);

  // Capture phase: while open, the map editor and the game don't see these keys.
  window.addEventListener(
    'keydown',
    (ev) => {
      if (!isOpen()) return;
      ev.stopImmediatePropagation();
      const typing = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement;
      const mod = ev.ctrlKey || ev.metaKey;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        close();
      } else if (typing) {
        return;
      } else if (mod && ev.code === 'KeyZ') {
        ev.preventDefault();
        undoOnce();
      } else if (mod && ev.code === 'KeyC') {
        copy();
      } else if (mod && ev.code === 'KeyV') {
        paste();
      } else if (!mod && ev.code === 'KeyG') {
        guess();
      } else if (ev.key === 'Delete' || ev.key === 'Backspace') {
        ev.preventDefault();
        deleteSelected();
      } else if (ev.code === 'Space') {
        ev.preventDefault();
      }
    },
    true,
  );

  const open = (c?: CollisionCat, n?: string) => {
    const nextCat = c ?? cat;
    const names = namesOf(nextCat);
    select(nextCat, n && names.includes(n) ? n : names.includes(name) ? name : (names[0] ?? ''));
    setStatus('');
    root.hidden = false;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  };

  return { open, isOpen };
}

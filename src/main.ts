import { loadCatalog } from './catalog';
import { Game, input, preloadUsed } from './game';
import type { View } from './iso';
import { MAP_KINDS, isMapKind } from './generate';
import { createLevel, deleteLevel, fetchLevel, fetchLevels, levelIdFromName, levelTitle, renameLevel, reorderLevels, type LevelInfo } from './levels';
import { drawWorld, type DrawOpts } from './render';
import { loadZoom, ZOOM_MAX, ZOOM_MIN } from './zoom';
import './style.css';

const phone = document.querySelector('#phone') as HTMLElement;
const canvas = document.querySelector('#view') as HTMLCanvasElement;
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas unavailable');
const g = ctx;

const hud = document.createElement('div');
hud.id = 'hud';
hud.innerHTML = `
  <div class="track" id="hp"><span></span></div>
  <div class="track" id="xp"><span></span></div>
  <div id="mapname"></div>
  <div id="stats"></div>
  <div id="hint"></div>`;
const zoomCtl = document.createElement('label');
zoomCtl.id = 'zoom';
zoomCtl.innerHTML = `<span>Zoom</span><input type="range" min="${ZOOM_MIN}" max="${ZOOM_MAX}" step="0.01" value="${loadZoom()}" aria-label="Zoom" />`;
const zoomInput = zoomCtl.querySelector('input') as HTMLInputElement;
const banner = document.createElement('div');
banner.id = 'banner';
const modal = document.createElement('div');
modal.id = 'modal';
modal.hidden = true;
const loading = document.createElement('div');
loading.id = 'load';
loading.textContent = 'Loading Dead Town…';
const levelsBtn = document.createElement('button');
levelsBtn.id = 'levels-btn';
levelsBtn.type = 'button';
levelsBtn.textContent = 'Levels';
levelsBtn.hidden = true;
const picker = document.createElement('div');
picker.id = 'picker';
picker.hidden = true;
picker.innerHTML = `
  <div class="card-wrap">
    <h2>Levels</h2>
    <p class="note">Pick a level.</p>
    <div class="level-list"></div>
    <form>
      <select name="kind" aria-label="Map type"></select>
      <input name="level" placeholder="New level name" maxlength="40" autocomplete="off" />
      <button type="submit">Create</button>
    </form>
    <p class="err"></p>
  </div>`;
hud.hidden = true;
zoomCtl.hidden = true;
phone.append(hud, zoomCtl, banner, modal, levelsBtn, picker, loading);

const view = (): View => {
  const rect = phone.getBoundingClientRect();
  return { w: rect.width, h: rect.height };
};

function resize(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = view().w;
  const h = view().h;
  const bw = Math.floor(w * dpr);
  const bh = Math.floor(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

let game: Game | null = null;

window.addEventListener('keydown', (ev) => {
  if (ev.code === 'Space') ev.preventDefault();
  input.keys.add(ev.code);
  if (ev.code === 'Space' && !ev.repeat && game && !game.picking) onSpace();
});
window.addEventListener('keyup', (ev) => input.keys.delete(ev.code));
window.addEventListener('blur', () => input.keys.clear());
window.addEventListener('mousemove', (ev) => {
  input.x = ev.clientX;
  input.y = ev.clientY;
});
window.addEventListener('resize', resize);
zoomInput.addEventListener('input', () => {
  game?.setZoom(Number(zoomInput.value));
});
canvas.addEventListener('wheel', (ev) => {
  if (!game || game.editing) return;
  ev.preventDefault();
  const factor = ev.deltaY < 0 ? 1.08 : 1 / 1.08;
  game.setZoom(game.cam.zoom * factor);
}, { passive: false });

let shownOffer = -1;
let shownOver = false;
let onSpace = () => {};

function syncUi(game: Game): void {
  const hp = hud.querySelector('#hp > span') as HTMLElement;
  const xp = hud.querySelector('#xp > span') as HTMLElement;
  const stats = hud.querySelector('#stats') as HTMLElement;
  const hint = hud.querySelector('#hint') as HTMLElement;
  hp.style.width = `${Math.max(0, (100 * game.hp) / game.maxHp)}%`;
  xp.style.width = `${Math.max(0, Math.min(100, (100 * game.xp) / game.xpNext))}%`;
  const t = Math.floor(game.time);
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  stats.textContent = `Lv ${game.level}   ${mm}:${ss}   ${game.kills} kills`;
  hint.textContent = game.devHint
    ? 'WASD move · weapons fire on their own · Space pauses into the map editor'
    : 'WASD move · weapons fire on their own';
  const mapname = hud.querySelector('#mapname') as HTMLElement;
  mapname.textContent = levelTitle(game.levelId);
  if (document.activeElement !== zoomInput) zoomInput.value = game.cam.zoom.toFixed(2);

  if (game.picking) {
    modal.hidden = true;
    return;
  }

  if (game.editing) {
    modal.hidden = true;
    return;
  }

  if (game.offer && game.offerId !== shownOffer) {
    shownOffer = game.offerId;
    shownOver = false;
    modal.hidden = false;
    const wrap = document.createElement('div');
    wrap.className = 'card-wrap';
    const title = document.createElement('h2');
    title.textContent = `Level ${game.level}`;
    const choices = document.createElement('div');
    choices.className = 'choices';
    for (const upgrade of game.offer) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const name = document.createElement('b');
      name.textContent = upgrade.name;
      btn.append(name, document.createTextNode(upgrade.desc));
      btn.addEventListener('click', () => {
        game.choose(upgrade);
        modal.hidden = true;
        shownOffer = -1;
      });
      choices.append(btn);
    }
    wrap.append(title, choices);
    modal.replaceChildren(wrap);
  } else if (!game.offer && !game.over) {
    if (!modal.hidden && !shownOver) {
      modal.hidden = true;
      shownOffer = -1;
    }
  }

  if (game.over) modal.hidden = false;
  if (game.over && !shownOver) {
    shownOver = true;
    const wrap = document.createElement('div');
    wrap.className = 'over';
    const title = document.createElement('h2');
    title.textContent = 'You died';
    const line = document.createElement('p');
    const t2 = Math.floor(game.time);
    line.textContent = `${game.kills} kills · ${Math.floor(t2 / 60)}m ${t2 % 60}s · level ${game.level}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Try again';
    btn.addEventListener('click', () => {
      game.restart();
      shownOver = false;
      modal.hidden = true;
    });
    wrap.append(title, line, btn);
    modal.replaceChildren(wrap);
  }
}

async function boot(): Promise<void> {
  resize();
  await loadCatalog();
  loading.remove();

  let editorTick: (dt: number) => void = () => {};
  let editOpts: () => DrawOpts | undefined = () => undefined;
  const levelList = picker.querySelector('.level-list') as HTMLElement;
  const levelForm = picker.querySelector('form') as HTMLFormElement;
  const levelError = picker.querySelector('.err') as HTMLElement;

  const openPicker = async () => {
    if (game?.editing) onSpace();
    if (game) game.picking = true;
    levelsBtn.hidden = true;
    hud.hidden = true;
    zoomCtl.hidden = true;
    modal.hidden = true;
    picker.hidden = false;
    levelError.textContent = '';
    let levels: LevelInfo[] = [];
    try {
      levels = await fetchLevels();
    } catch {
      levelError.textContent = 'Could not list levels.';
    }
    renderLevelList(levels);
  };

  const renderLevelList = (levels: LevelInfo[]) => {
    levelList.replaceChildren();
    if (levels.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'No maps yet. Create one below.';
      levelList.append(empty);
      return;
    }
    levels.forEach((level, index) => {
      const row = document.createElement('div');
      row.className = 'level-row';
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'play slot';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(index + 1);
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = level.title;
      play.append(num, title);
      play.addEventListener('click', () => void enterLevel(level.id));

      const up = document.createElement('button');
      up.type = 'button';
      up.className = 'mini';
      up.textContent = '↑';
      up.title = 'Move up';
      up.disabled = index === 0;
      up.addEventListener('click', () => void moveLevel(levels, index, index - 1));

      const down = document.createElement('button');
      down.type = 'button';
      down.className = 'mini';
      down.textContent = '↓';
      down.title = 'Move down';
      down.disabled = index === levels.length - 1;
      down.addEventListener('click', () => void moveLevel(levels, index, index + 1));

      const rename = document.createElement('button');
      rename.type = 'button';
      rename.className = 'mini rename';
      rename.textContent = 'Rename';
      rename.addEventListener('click', () => startRename(play, level, index + 1));

      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mini rename';
      remove.textContent = 'Delete';
      remove.addEventListener('click', () => void removeLevel(level));

      row.append(play, up, down, rename, remove);
      levelList.append(row);
    });
  };

  const moveLevel = async (levels: LevelInfo[], from: number, to: number) => {
    if (to < 0 || to >= levels.length) return;
    const ids = levels.map((level) => level.id);
    const [moved] = ids.splice(from, 1);
    if (!moved) return;
    ids.splice(to, 0, moved);
    levelError.textContent = '';
    try {
      await reorderLevels(ids);
      renderLevelList(await fetchLevels());
    } catch (err) {
      levelError.textContent = err instanceof Error ? err.message : 'Could not reorder levels.';
    }
  };

  const startRename = (play: HTMLButtonElement, level: LevelInfo, number: number) => {
    if (play.parentElement?.querySelector('input')) return;
    const editor = document.createElement('div');
    editor.className = 'play slot';
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(number);
    const input = document.createElement('input');
    input.value = level.title;
    input.maxLength = 40;
    editor.append(num, input);
    play.replaceWith(editor);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save: boolean) => {
      if (done) return;
      done = true;
      if (!save) {
        renderLevelList(await fetchLevels());
        return;
      }
      const nextId = levelIdFromName(input.value);
      if (!nextId) {
        levelError.textContent = 'Use a short name with letters or numbers.';
        done = false;
        input.focus();
        return;
      }
      if (nextId === level.id) {
        renderLevelList(await fetchLevels());
        return;
      }
      try {
        await renameLevel(level.id, nextId);
        const raw = localStorage.getItem(`zombietown-map:${level.id}`);
        if (raw) {
          localStorage.setItem(`zombietown-map:${nextId}`, raw);
          localStorage.removeItem(`zombietown-map:${level.id}`);
        }
        if (game?.levelId === level.id) game.levelId = nextId;
        levelError.textContent = '';
        renderLevelList(await fetchLevels());
      } catch (err) {
        done = false;
        levelError.textContent = err instanceof Error ? err.message : 'Could not rename that level.';
        input.focus();
      }
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        void finish(true);
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        void finish(false);
      }
    });
    input.addEventListener('blur', () => void finish(true));
  };

  const removeLevel = async (level: LevelInfo) => {
    if (!window.confirm(`Delete ${level.title}? This cannot be undone.`)) return;
    levelError.textContent = '';
    try {
      await deleteLevel(level.id);
      localStorage.removeItem(`zombietown-map:${level.id}`);
      renderLevelList(await fetchLevels());
    } catch (err) {
      levelError.textContent = err instanceof Error ? err.message : 'Could not delete that level.';
    }
  };

  const enterLevel = async (id: string) => {
    levelError.textContent = '';
    try {
      const map = await fetchLevel(id);
      await preloadUsed(map);
      if (!game) {
        game = new Game(map);
        game.levelId = id;
        game.devHint = import.meta.env.DEV;
        if (import.meta.env.DEV) {
          const editor = await import('./editor');
          editorTick = editor.mountEditor(game, canvas, view);
          editOpts = () => (editor.editorDraw.active ? editor.editorDraw : undefined);
          onSpace = () => editor.editorToggle();
        }
      } else {
        game.levelId = id;
        game.adoptMap(map);
      }
      game.picking = false;
      shownOffer = -1;
      shownOver = false;
      modal.hidden = true;
      picker.hidden = true;
      hud.hidden = false;
      zoomCtl.hidden = false;
      levelsBtn.hidden = false;
    } catch (err) {
      levelError.textContent = err instanceof Error ? err.message : 'Could not open that level.';
    }
  };

  const kindSelect = levelForm.elements.namedItem('kind');
  if (kindSelect instanceof HTMLSelectElement) {
    for (const kind of MAP_KINDS) {
      const option = document.createElement('option');
      option.value = kind.id;
      option.textContent = kind.label;
      kindSelect.append(option);
    }
    kindSelect.value = 'town';
  }

  levelForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inputEl = levelForm.elements.namedItem('level');
    const raw = inputEl instanceof HTMLInputElement ? inputEl.value : '';
    const id = levelIdFromName(raw);
    const kindValue = kindSelect instanceof HTMLSelectElement ? kindSelect.value : 'town';
    const kind = isMapKind(kindValue) ? kindValue : 'town';
    if (!id) {
      levelError.textContent = 'Use a short name with letters or numbers.';
      return;
    }
    void (async () => {
      try {
        const existing = await fetchLevels();
        if (existing.some((level) => level.id === id)) {
          levelError.textContent = 'That level already exists.';
          return;
        }
        await createLevel(id, kind);
        if (inputEl instanceof HTMLInputElement) inputEl.value = '';
        await enterLevel(id);
      } catch (err) {
        levelError.textContent = err instanceof Error ? err.message : 'Could not create that level.';
      }
    })();
  });

  levelsBtn.addEventListener('click', () => void openPicker());
  await openPicker();

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    resize();
    const current = view();
    if (!game) {
      g.fillStyle = '#141513';
      g.fillRect(0, 0, current.w, current.h);
    } else {
      if (!game.picking) editorTick(dt);
      game.update(dt);
      drawWorld(g, game, current, editOpts());
      syncUi(game);
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

boot().catch((err: unknown) => {
  loading.textContent = err instanceof Error ? err.message : 'Failed to start';
});

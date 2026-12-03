import { loadCatalog } from './catalog';
import { editorDraw, editorToggle, mountEditor } from './editor';
import { Game, input, preloadUsed } from './game';
import type { View } from './iso';
import { MAP_KINDS, isMapKind } from './generate';
import { createLevel, deleteLevel, fetchLevel, fetchLevels, levelIdFromName, levelTitle, renameLevel, reorderLevels, type LevelInfo } from './levels';
import { icon, perkIcons } from './icons';
import { BRANCHES, leadsTo, type Perk } from './perks';
import { drawWorld, type DrawOpts } from './render';
import { loadZoom, ZOOM_MAX, ZOOM_MIN } from './zoom';
import '@fontsource/creepster/400.css';
import '@fontsource/barlow-condensed/500.css';
import '@fontsource/barlow-condensed/600.css';
import '@fontsource/barlow-condensed/800.css';
import './style.css';

const phone = document.querySelector('#phone') as HTMLElement;
const canvas = document.querySelector('#view') as HTMLCanvasElement;
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas unavailable');
const g = ctx;

const hud = document.createElement('div');
hud.id = 'hud';
hud.innerHTML = `
  <div class="bar-row">
    <span class="bar-ico hp-ico">${icon.heart}</span>
    <div class="track" id="hp"><span></span><em></em></div>
  </div>
  <div class="bar-row">
    <span class="lv-badge" id="lv">1</span>
    <div class="track" id="xp"><span></span></div>
  </div>
  <div class="chips">
    <span class="chip" id="mapname"></span>
    <span class="chip">${icon.clock}<b id="clock">00:00</b></span>
    <span class="chip kills">${icon.skull}<b id="kills">0</b></span>
  </div>
  <div id="hint"></div>`;
const zoomCtl = document.createElement('label');
zoomCtl.id = 'zoom';
zoomCtl.innerHTML = `${icon.zoom}<input type="range" min="${ZOOM_MIN}" max="${ZOOM_MAX}" step="0.01" value="${loadZoom()}" aria-label="Zoom" />`;
const zoomInput = zoomCtl.querySelector('input') as HTMLInputElement;
const banner = document.createElement('div');
banner.id = 'banner';
const modal = document.createElement('div');
modal.id = 'modal';
modal.hidden = true;
const loading = document.createElement('div');
loading.id = 'load';
loading.innerHTML = `
  <div class="logo">Zombie<span>Town</span></div>
  <p class="loading-line">Waking the dead<i>.</i><i>.</i><i>.</i></p>`;
const levelsBtn = document.createElement('button');
levelsBtn.id = 'levels-btn';
levelsBtn.type = 'button';
levelsBtn.innerHTML = `${icon.map}<span>Levels</span>`;
levelsBtn.title = 'Levels';
levelsBtn.hidden = true;
const picker = document.createElement('div');
picker.id = 'picker';
picker.hidden = true;
picker.innerHTML = `
  <div class="fog"></div>
  <div class="picker-inner">
    <header class="hero">
      <div class="logo">Zombie<span>Town</span></div>
      <p class="tagline">Pick your ground. Hold the line.</p>
    </header>
    <section class="panel">
      <h3>Levels</h3>
      <div class="level-list"></div>
    </section>
    <form class="panel">
      <h3>${icon.plus} New level</h3>
      <input type="hidden" name="kind" value="town" />
      <div class="kinds" role="radiogroup" aria-label="Map type"></div>
      <div class="create-row">
        <input name="level" placeholder="Name it…" maxlength="40" autocomplete="off" />
        <button type="submit" class="btn primary">Create</button>
      </div>
      <p class="err" role="alert"></p>
    </form>
  </div>`;
hud.hidden = true;
zoomCtl.hidden = true;
phone.append(hud, zoomCtl, banner, modal, levelsBtn, picker, loading);

// The canvas, not the frame: the desktop editor sidebar takes part of the frame.
const view = (): View => {
  const rect = canvas.getBoundingClientRect();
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
  if ((ev.code === 'ShiftLeft' || ev.code === 'ShiftRight') && !ev.repeat) input.dash = true;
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
  const clock = hud.querySelector('#clock') as HTMLElement;
  const kills = hud.querySelector('#kills') as HTMLElement;
  const lv = hud.querySelector('#lv') as HTMLElement;
  const hpText = hud.querySelector('#hp > em') as HTMLElement;
  const hint = hud.querySelector('#hint') as HTMLElement;
  hp.style.width = `${Math.max(0, (100 * game.hp) / game.maxHp)}%`;
  xp.style.width = `${Math.max(0, Math.min(100, (100 * game.xp) / game.xpNext))}%`;
  const t = Math.floor(game.time);
  const mm = String(Math.floor(t / 60)).padStart(2, '0');
  const ss = String(t % 60).padStart(2, '0');
  clock.textContent = `${mm}:${ss}`;
  if (kills.textContent !== String(game.kills)) {
    kills.textContent = String(game.kills);
    kills.parentElement?.classList.remove('pop');
    void kills.offsetWidth;
    kills.parentElement?.classList.add('pop');
  }
  lv.textContent = String(game.level);
  hpText.textContent = `${Math.max(0, Math.ceil(game.hp))} / ${game.maxHp}`;
  hud.classList.toggle('low', game.hp / game.maxHp < 0.3);
  hint.textContent = `WASD to move${game.rank('dash') ? ' · Shift to dash' : ''} · guns fire on their own · Space opens the editor`;
  const mapname = hud.querySelector('#mapname') as HTMLElement;
  mapname.textContent = levelTitle(game.levelId);
  if (document.activeElement !== zoomInput) zoomInput.value = game.cam.zoom.toFixed(2);

  if (game.picking) {
    modal.hidden = true;
    return;
  }

  phone.classList.toggle('editing', game.editing);
  if (game.editing) {
    modal.hidden = true;
    return;
  }

  if (game.offer && game.offerId !== shownOffer) {
    shownOffer = game.offerId;
    shownOver = false;
    modal.hidden = false;
    const wrap = document.createElement('div');
    wrap.className = 'card-wrap levelup';
    const title = document.createElement('h2');
    title.innerHTML = `<small>Level ${game.level}</small>Level up!`;
    const sub = document.createElement('p');
    sub.className = 'sub';
    sub.textContent = 'Choose a perk';
    const choices = document.createElement('div');
    choices.className = 'choices';
    game.offer.forEach((perk, i) => {
      const btn = perkCard(game, perk);
      btn.style.setProperty('--i', String(i));
      btn.addEventListener('click', () => {
        game.choose(perk);
        modal.hidden = true;
        shownOffer = -1;
      });
      choices.append(btn);
    });
    wrap.append(title, sub, choices);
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
    const t2 = Math.floor(game.time);
    const line = document.createElement('div');
    line.className = 'tally';
    for (const [value, label] of [
      [String(game.kills), 'Kills'],
      [`${Math.floor(t2 / 60)}:${String(t2 % 60).padStart(2, '0')}`, 'Survived'],
      [String(game.level), 'Level'],
    ]) {
      const cell = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = value;
      const span = document.createElement('span');
      span.textContent = label;
      cell.append(b, span);
      line.append(cell);
    }
    const levels = document.createElement('button');
    levels.type = 'button';
    levels.className = 'btn ghost';
    levels.innerHTML = `${icon.map}<span>Levels</span>`;
    levels.addEventListener('click', () => levelsBtn.click());
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn primary';
    btn.innerHTML = `${icon.retry}<span>Try again</span>`;
    btn.addEventListener('click', () => {
      game.restart();
      shownOver = false;
      modal.hidden = true;
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(levels, btn);
    wrap.append(title, line, actions);
    modal.replaceChildren(wrap);
  }
}

/** A level-up choice: the perk, its rank, and what taking it leads to. */
function perkCard(game: Game, perk: Perk): HTMLButtonElement {
  const branch = BRANCHES[perk.branch];
  const rank = game.rank(perk.id);
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.style.setProperty('--c', branch.color);
  const ico = document.createElement('span');
  ico.className = 'perk-ico';
  ico.innerHTML = perkIcons[perk.icon] ?? icon.bolt;
  const text = document.createElement('span');
  text.className = 'perk-text';
  const head = document.createElement('span');
  head.className = 'perk-head';
  const name = document.createElement('b');
  name.textContent = perk.name;
  const badge = document.createElement('i');
  badge.className = 'perk-rank';
  badge.textContent = rank === 0 ? 'New' : Number.isFinite(perk.max) ? `Rank ${rank + 1}/${perk.max}` : `×${rank + 1}`;
  head.append(name, badge);
  const meta = document.createElement('small');
  meta.className = 'perk-meta';
  meta.textContent = `${branch.name} · ${perk.capstone ? 'capstone' : `tier ${perk.tier}`}`;
  const desc = document.createElement('span');
  desc.className = 'perk-desc';
  desc.textContent = perk.desc;
  text.append(head, meta, desc);

  const leads = leadsTo(perk, game.ranks, game.level);
  const foot = document.createElement('span');
  foot.className = 'perk-leads';
  if (leads.length) {
    const label = document.createElement('span');
    label.className = 'lead-h';
    label.textContent = 'Leads to';
    foot.append(label);
    for (const lead of leads) {
      const chip = document.createElement('span');
      const open = lead.missing.length === 0;
      chip.className = lead.already ? 'lead' : open ? 'lead open' : 'lead locked';
      chip.style.setProperty('--lc', BRANCHES[lead.perk.branch].color);
      const li = document.createElement('span');
      li.className = 'lead-ico';
      li.innerHTML = perkIcons[lead.perk.icon] ?? icon.bolt;
      const ln = document.createElement('span');
      ln.textContent = lead.perk.name;
      const note = document.createElement('em');
      note.textContent = lead.already ? 'open' : open ? 'unlocks now' : `needs ${lead.missing.join(', ')}`;
      chip.append(li, ln, note);
      foot.append(chip);
    }
  } else if (perk.capstone) {
    foot.textContent = `Top of the ${branch.name} branch`;
  } else if (rank + 1 >= perk.max) {
    foot.textContent = 'Last rank';
  }
  if (foot.childNodes.length) text.append(foot);
  btn.append(ico, text);
  return btn;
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
    const iconBtn = (svg: string, label: string, onClick: () => void, cls = '') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `icon-btn ${cls}`.trim();
      btn.innerHTML = svg;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.addEventListener('click', onClick);
      return btn;
    };
    levels.forEach((level, index) => {
      const row = document.createElement('div');
      row.className = 'level-row';
      row.style.setProperty('--i', String(index));
      if (game?.levelId === level.id) row.classList.add('current');
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'play slot';
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(index + 1);
      const title = document.createElement('span');
      title.className = 'title';
      title.textContent = level.title;
      const go = document.createElement('span');
      go.className = 'go';
      go.innerHTML = icon.play;
      play.append(num, title, go);
      play.addEventListener('click', () => void enterLevel(level.id));

      const up = iconBtn(icon.up, 'Move up', () => void moveLevel(levels, index, index - 1));
      up.disabled = index === 0;
      const down = iconBtn(icon.down, 'Move down', () => void moveLevel(levels, index, index + 1));
      down.disabled = index === levels.length - 1;
      const rename = iconBtn(icon.edit, 'Rename', () => startRename(play, level, index + 1));
      const remove = iconBtn(icon.trash, 'Delete', () => void removeLevel(level), 'danger');

      const tools = document.createElement('div');
      tools.className = 'row-tools';
      tools.append(up, down, rename, remove);
      row.append(play, tools);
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
    editor.className = 'play slot renaming';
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
        editorTick = mountEditor(game, canvas, view);
        editOpts = () => (editorDraw.active ? editorDraw : undefined);
        onSpace = () => editorToggle();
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
  const kindChips = levelForm.querySelector('.kinds') as HTMLElement;
  for (const kind of MAP_KINDS) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'kind';
    chip.setAttribute('role', 'radio');
    chip.dataset.kind = kind.id;
    chip.textContent = kind.label;
    chip.addEventListener('click', () => {
      if (kindSelect instanceof HTMLInputElement) kindSelect.value = kind.id;
      kindChips.querySelectorAll<HTMLElement>('.kind').forEach((other) => {
        const on = other === chip;
        other.classList.toggle('on', on);
        other.setAttribute('aria-checked', String(on));
      });
    });
    if (kind.id === 'town') {
      chip.classList.add('on');
      chip.setAttribute('aria-checked', 'true');
    }
    kindChips.append(chip);
  }

  levelForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const inputEl = levelForm.elements.namedItem('level');
    const raw = inputEl instanceof HTMLInputElement ? inputEl.value : '';
    const id = levelIdFromName(raw);
    const kindValue = kindSelect instanceof HTMLInputElement ? kindSelect.value : 'town';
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

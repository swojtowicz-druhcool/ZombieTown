import { loadCatalog } from './catalog';
import { Game, input, preloadUsed } from './game';
import type { View } from './iso';
import { blankMap, isTownMap, normalizeMap } from './mapdata';
import { drawWorld, type DrawOpts } from './render';
import type { TownMap } from './types';
import './style.css';

const canvas = document.querySelector('#view') as HTMLCanvasElement;
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('canvas unavailable');
const g = ctx;

const hud = document.createElement('div');
hud.id = 'hud';
hud.innerHTML = `
  <div class="track" id="hp"><span></span></div>
  <div class="track" id="xp"><span></span></div>
  <div id="stats"></div>
  <div id="hint"></div>`;
const banner = document.createElement('div');
banner.id = 'banner';
const modal = document.createElement('div');
modal.id = 'modal';
modal.hidden = true;
const loading = document.createElement('div');
loading.id = 'load';
loading.textContent = 'Loading Dead Town…';
document.body.append(hud, banner, modal, loading);

const view = (): View => ({ w: window.innerWidth, h: window.innerHeight });

function resize(): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = window.innerWidth;
  const h = window.innerHeight;
  const bw = Math.floor(w * dpr);
  const bh = Math.floor(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

async function loadMap(): Promise<TownMap> {
  try {
    const res = await fetch('/__map', { cache: 'no-store' });
    if (res.ok) {
      const data: unknown = await res.json();
      if (isTownMap(data)) return normalizeMap(data);
    }
  } catch {
    /* dev server may be absent */
  }
  try {
    const raw = localStorage.getItem('zombietown-map');
    if (raw) {
      const data: unknown = JSON.parse(raw);
      if (isTownMap(data)) return normalizeMap(data);
    }
  } catch {
    /* ignore */
  }
  return blankMap();
}

window.addEventListener('keydown', (ev) => {
  if (ev.code === 'Space') ev.preventDefault();
  input.keys.add(ev.code);
  if (ev.code === 'Space' && !ev.repeat) onSpace();
});
window.addEventListener('keyup', (ev) => input.keys.delete(ev.code));
window.addEventListener('blur', () => input.keys.clear());
window.addEventListener('mousemove', (ev) => {
  input.x = ev.clientX;
  input.y = ev.clientY;
});
window.addEventListener('resize', resize);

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
  const map = await loadMap();
  await preloadUsed(map);
  const game = new Game(map);
  game.devHint = import.meta.env.DEV;
  let editorTick: (dt: number) => void = () => {};
  let editOpts: () => DrawOpts | undefined = () => undefined;
  if (import.meta.env.DEV) {
    const editor = await import('./editor');
    editorTick = editor.mountEditor(game, canvas, view);
    editOpts = () => (editor.editorDraw.active ? editor.editorDraw : undefined);
    onSpace = () => editor.editorToggle();
  }
  loading.remove();

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    resize();
    editorTick?.(dt);
    game.update(dt);
    drawWorld(g, game, view(), editOpts());
    syncUi(game);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

boot().catch((err: unknown) => {
  loading.textContent = err instanceof Error ? err.message : 'Failed to start';
});

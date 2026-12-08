import { armory } from './armory';
import { mountArmory } from './armoryPanel';
import { openProgressMap, type MapTab } from './progressMap';
import { hasFeat, survivor } from './survivor';
import { mountSurvivor } from './survivorPanel';
import { loadCatalog } from './catalog';
import { loadDefs } from './defs';
import { mountGameEditor } from './gameEditor';
import { EDITOR_FIELDS, editorDraw, editorToggle, mountEditor } from './editor';
import { Game, input, preloadUsed, saveDev, STAGE_LEN, STAGES } from './game';
import { type View } from './iso';
import { MAP_KINDS, isMapKind } from './generate';
import { TILESETS } from './catalog';
import { createLevel, deleteLevel, fetchLevel, fetchLevels, levelIdFromName, levelTitle, renameLevel, reorderLevels, type LevelInfo } from './levels';
import { icon, perkIcons } from './icons';
import { levelUpScreen } from './levelUp';
import { boonScreen } from './bossBonus';
import { drawWorld, type DrawOpts } from './render';
import { onAppEvents } from './native';
import { detectServer, DEV_TOOLS, platform } from './platform';
import { isMuted, setMuted, suspendAudio, tick as uiTick, unlockAudio } from './sound';
import { setMusic } from './music';
import { onSettings, settings } from './settings';
import { mountSettings } from './settingsPanel';
import { makeSheet, mountStageSelect } from './menu';
import { MILESTONES, noteSurvived } from './progress';
import { fmt } from './armoryPanel';
import { xpCost, MAX_LEVEL } from './survivor';
import { mountTouchControls } from './touch';
import { fillDevPicks, markGun, renderStats, statSections, statText, WIDE_QUERY } from './devPanel';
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
// Top: level, XP and buttons on one line, hearts and stage on the next.
// Bottom: ammo on the left, run counters on the right.
hud.innerHTML = `
  <div class="hud-top">
    <div class="hud-row">
      <span class="lv-badge" id="lv">1</span>
      <div class="track" id="xp"><span></span></div>
      <div class="hud-btns"></div>
    </div>
    <div class="hud-row">
      <div class="hearts" id="hp"></div>
      <div class="stage-chip" id="stagechip">
        <span class="stage-n"></span><span class="stage-name"></span><b class="stage-left"></b>
        <i class="stage-track"><span></span></i>
      </div>
    </div>
  </div>
  <div class="hud-bottom">
    <div class="ammo" id="ammo"><span class="ammo-ico">${icon.mag}</span><b></b><i><span></span></i></div>
    <div class="chips">
      <span class="chip aegis" id="aegis" hidden title="Aegis: absorbs one hit, then recharges">${perkIcons.shield}</span>
      <span class="chip relic" id="relic" hidden title="A relic: take a branch's capstone to unlock its trunk perk">${perkIcons.relic}<b>0</b></span>
      <span class="chip">${icon.clock}<b id="clock">00:00</b></span>
      <span class="chip kills">${icon.skull}<b id="kills">0</b></span>
      <span class="chip cash" title="Cash, kept between runs">${perkIcons.coin}<b id="cash">0</b></span>
    </div>
  </div>
  <div id="hint"></div>`;
const stageBanner = document.createElement('div');
stageBanner.id = 'stage-banner';
const bossBar = document.createElement('div');
bossBar.id = 'bossbar';
bossBar.hidden = true;
bossBar.innerHTML = '<b></b><div class="track"><span></span></div>';
const stats = document.createElement('pre');
stats.id = 'stats';
stats.hidden = true;
const devBtn = document.createElement('button');
devBtn.id = 'dev-btn';
devBtn.type = 'button';
devBtn.textContent = 'Dev';
devBtn.title = 'Developer options (`)';
devBtn.hidden = true;
const dev = document.createElement('div');
dev.id = 'dev';
dev.hidden = true;
dev.innerHTML = `
  <h4>Developer</h4>
  <label class="dev-row"><input type="checkbox" name="god" /> God mode</label>
  <label class="dev-row"><input type="checkbox" name="oneShot" /> One-shot kills</label>
  <label class="dev-row dev-stats-row"><input type="checkbox" name="stats" /> Show stats</label>
  <label class="dev-row">XP gain
    <select name="xpMul">
      <option value="1">×1</option><option value="2">×2</option><option value="5">×5</option><option value="10">×10</option>
    </select>
  </label>
  <div class="dev-acts">
    <button type="button" data-act="skip">Skip stage</button>
    <button type="button" data-act="level">Level up</button>
    <button type="button" data-act="relic">Give relic</button>
    <button type="button" data-act="boon">Boss bonus</button>
    <button type="button" data-act="kill">Kill all</button>
    <button type="button" data-act="heal">Full heal</button>
  </div>
  <h5>Hot-swap weapon</h5>
  <div class="dev-guns"></div>
  <h5>Give perk</h5>
  <div class="dev-perk">
    <select name="perk" aria-label="Perk"></select>
    <button type="button" data-act="perk">+1 rank</button>
  </div>`;
// Desktop: the frame stays phone-shaped and the space either side holds dev tools and stats.
const stageEl = document.querySelector('#stage') as HTMLElement;
const sideL = document.createElement('aside');
sideL.className = 'dev-side left';
sideL.innerHTML = '<p class="ds-idle">Start a run for the dev tools.</p>';
const sideR = document.createElement('aside');
sideR.className = 'dev-side right';
sideR.innerHTML = '<h4>Live stats</h4><p class="ds-idle">Start a run to see stats.</p><div class="ds-stats"></div>';
const sideStats = sideR.querySelector('.ds-stats') as HTMLElement;
stageEl.prepend(sideL);
stageEl.append(sideR);
stageEl.classList.toggle('dev-wide', DEV_TOOLS);
const wideMq = window.matchMedia(WIDE_QUERY);
const devWide = () => DEV_TOOLS && wideMq.matches;
/** The dev panel lives in the left sidebar on a wide window, and over the game otherwise. */
function placeDev(): void {
  if (devWide()) sideL.append(dev);
  else if (dev.parentElement !== phone) phone.append(dev);
}
wideMq.addEventListener('change', () => {
  placeDev();
  resize(view());
});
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
const soundBtn = document.createElement('button');
soundBtn.id = 'sound-btn';
soundBtn.type = 'button';
soundBtn.hidden = true;
const syncSoundBtn = () => {
  soundBtn.innerHTML = isMuted() ? icon.soundOff : icon.soundOn;
  soundBtn.title = isMuted() ? 'Sound off (M)' : 'Sound on (M)';
};
syncSoundBtn();
soundBtn.addEventListener('click', () => {
  setMuted(!isMuted());
  syncSoundBtn();
});
// Browsers start audio only after the player taps or presses a key.
for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, unlockAudio, { capture: true });
const levelsBtn = document.createElement('button');
levelsBtn.id = 'levels-btn';
levelsBtn.type = 'button';
levelsBtn.innerHTML = icon.map;
levelsBtn.setAttribute('aria-label', 'Levels');
levelsBtn.title = 'Levels';
levelsBtn.hidden = true;
const pauseBtn = document.createElement('button');
pauseBtn.id = 'pause-btn';
pauseBtn.type = 'button';
pauseBtn.innerHTML = icon.pause;
pauseBtn.setAttribute('aria-label', 'Pause');
pauseBtn.title = 'Pause (P / Esc)';
pauseBtn.addEventListener('click', () => togglePause());
const picker = document.createElement('div');
picker.id = 'picker';
picker.hidden = true;
picker.innerHTML = `
  <div class="fog"></div>
  <div class="menu">
    <header class="menu-top">
      <button type="button" class="dev-open" hidden>${icon.wrench}<span>Dev</span></button>
      <div class="wallet"></div>
    </header>
    <div class="menu-logo"><div class="logo">Zombie<span>Town</span></div></div>
    <section class="stage-host"></section>
    <div class="menu-play">
      <button type="button" class="btn primary play-btn">${icon.play}<span>Play</span></button>
      <p class="err" role="alert"></p>
    </div>
    <nav class="menu-nav">
      <button type="button" data-open="survivor">${perkIcons.survivor}<span>Character</span></button>
      <button type="button" data-open="armory">${icon.gun}<span>Armory</span></button>
      <button type="button" data-open="settings">${icon.gear}<span>Settings</span></button>
    </nav>
  </div>`;
// Everything for building the game, behind the one Dev button (DEV_TOOLS in platform.ts).
const devSheet = makeSheet('dev', 'Developer', icon.wrench);
devSheet.body.innerHTML = `
  <div class="dev-tools">
    <button type="button" class="btn ghost ge-open">${icon.edit}<span>Game editor</span></button>
  </div>
  <section class="panel">
    <h3>Levels</h3>
    <div class="level-list"></div>
  </section>
  <form class="panel new-level">
    <h3>${icon.plus} New level</h3>
    <input type="hidden" name="kind" value="town" />
    <div class="kinds sets" role="radiogroup" aria-label="Setting"></div>
    <div class="kinds types" role="radiogroup" aria-label="Map type"></div>
    <div class="create-row">
      <input name="level" placeholder="Name it…" maxlength="40" autocomplete="off" />
      <button type="submit" class="btn primary">Create</button>
    </div>
  </form>
  <p class="err dev-err" role="alert"></p>`;
const survivorSheet = makeSheet('survivor', 'Character', perkIcons.survivor!, () => syncMenu());
survivorSheet.body.innerHTML = '<section class="panel" id="survivor"></section>';
const armorySheet = makeSheet('armory', 'Armory', icon.gun, () => syncMenu());
armorySheet.body.innerHTML = '<section class="panel" id="armory"></section>';
const settingsSheet = makeSheet('settings', 'Settings', icon.gear);
picker.append(devSheet.el, survivorSheet.el, armorySheet.el, settingsSheet.el);
hud.hidden = true;
(hud.querySelector('.hud-btns') as HTMLElement).append(devBtn, pauseBtn, soundBtn, levelsBtn);
(hud.querySelector('.hud-top') as HTMLElement).append(stats);
phone.append(hud, stageBanner, bossBar, banner, modal, dev, picker, loading);
placeDev();
const touch = mountTouchControls(phone, canvas);
const showMap = (tab: MapTab) => openProgressMap(phone, tab, undefined, () => {
  armoryPanel.render();
  survivorPanel.render();
});
const armoryPanel = mountArmory(picker.querySelector('#armory') as HTMLElement, { onMap: () => showMap('weapons') });
const survivorPanel = mountSurvivor(picker.querySelector('#survivor') as HTMLElement, { onMap: () => showMap('survivor'), onChange: () => syncMenu() });
const settingsPanel = mountSettings(settingsSheet.body, () => syncSoundBtn());
const gameEditor = mountGameEditor(document.body, () => armoryPanel.render());
picker.querySelector('.ge-open')?.addEventListener('click', () => gameEditor.open());
const sheets = { survivor: survivorSheet, armory: armorySheet, settings: settingsSheet };
picker.querySelectorAll<HTMLButtonElement>('.menu-nav [data-open]').forEach((btn) => {
  btn.addEventListener('click', () => {
    uiTick();
    const name = btn.dataset.open as keyof typeof sheets;
    if (name === 'survivor') survivorPanel.render();
    if (name === 'armory') armoryPanel.render();
    if (name === 'settings') settingsPanel.render();
    sheets[name].open();
  });
});
const devOpen = picker.querySelector('.dev-open') as HTMLButtonElement;
devOpen.hidden = !DEV_TOOLS;
devOpen.addEventListener('click', () => devSheet.open());
const stageSelect = mountStageSelect(picker.querySelector('.stage-host') as HTMLElement, {
  onClaim: () => syncMenu(),
  onPick: () => {
    uiTick();
    syncMenu();
  },
});

/** The wallet, the Play button and the nav badges. */
function syncMenu(): void {
  const wallet = picker.querySelector('.wallet') as HTMLElement;
  wallet.innerHTML = `<span class="cash" title="Cash">${perkIcons.coin}<b>${fmt(armory.cash)}</b></span><span class="mods" title="Weapon modules">${perkIcons.module}<b>${fmt(armory.modules)}</b></span><span class="xpb" title="Survivor xp">${perkIcons.gem}<b>${fmt(survivor.xp)}</b></span>`;
  const canLevel = survivor.level < MAX_LEVEL && survivor.xp >= xpCost(survivor.level);
  picker.querySelector('[data-open="survivor"]')?.classList.toggle('badge', canLevel);
  const play = picker.querySelector('.play-btn') as HTMLButtonElement;
  play.disabled = !stageSelect.selected();
}

// The canvas, not the frame: the desktop editor sidebar takes part of the frame.
const view = (): View => {
  const rect = canvas.getBoundingClientRect();
  return { w: rect.width, h: rect.height };
};

function resize({ w, h }: View): void {
  const dpr = settings.sharp ? Math.min(2, window.devicePixelRatio || 1) : 1;
  const bw = Math.floor(w * dpr);
  const bh = Math.floor(h * dpr);
  if (canvas.width !== bw || canvas.height !== bh) {
    canvas.width = bw;
    canvas.height = bh;
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
}

let game: Game | null = null;

function togglePause(on = !game?.paused): void {
  if (!game) return;
  game.setPaused(on);
  if (game.paused) input.dash = false;
}

// Leaving the tab or app pauses the run.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) togglePause(true);
});

window.addEventListener('keydown', (ev) => {
  if (ev.target instanceof Element && ev.target.closest('#dev, #game-editor, #picker input')) return;
  // The editor's size box, sliders and type list take their own keys.
  if (ev.target instanceof Element && ev.target.matches(EDITOR_FIELDS)) return;
  if (DEV_TOOLS && ev.code === 'Backquote' && game && !game.picking && !game.editing) {
    dev.hidden = !dev.hidden;
    return;
  }
  if (ev.code === 'KeyM' && !ev.repeat) {
    setMuted(!isMuted());
    syncSoundBtn();
    return;
  }
  if ((ev.code === 'KeyP' || ev.code === 'Escape') && !ev.repeat && game && (game.paused || game.canPause)) {
    togglePause();
    return;
  }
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
window.addEventListener('resize', () => resize(view()));
onSettings(() => resize(view()));

devBtn.addEventListener('click', () => {
  dev.hidden = !dev.hidden;
});
dev.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!game) return;
  if (el instanceof HTMLInputElement && (el.name === 'god' || el.name === 'oneShot' || el.name === 'stats')) {
    game.dev[el.name] = el.checked;
  } else if (el instanceof HTMLSelectElement && el.name === 'xpMul') {
    game.dev.xpMul = Number(el.value) || 1;
  } else return;
  saveDev(game.dev);
});
dev.addEventListener('click', (ev) => {
  const gunBtn = ev.target instanceof Element ? ev.target.closest<HTMLButtonElement>('[data-gun]') : null;
  if (gunBtn && game) {
    game.swapGun(gunBtn.dataset.gun!);
    markGun(dev, game);
    gunBtn.blur();
    return;
  }
  const btn = ev.target instanceof Element ? ev.target.closest<HTMLButtonElement>('[data-act]') : null;
  if (!btn || !game) return;
  const act = btn.dataset.act;
  if (act === 'skip') game.skipStage();
  else if (act === 'level') game.levelUpNow();
  else if (act === 'relic') game.giveRelic();
  else if (act === 'boon') game.giveBoon();
  else if (act === 'kill') game.killAll();
  else if (act === 'heal') game.hp = game.maxHp;
  else if (act === 'perk') game.grantPerk((dev.querySelector('select[name=perk]') as HTMLSelectElement).value);
  btn.blur();
});

function syncDev(game: Game): void {
  dev.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach((el) => {
    el.checked = game.dev[el.name as 'god' | 'oneShot' | 'stats'];
  });
  const sel = dev.querySelector('select[name=xpMul]') as HTMLSelectElement;
  sel.value = String(game.dev.xpMul);
  fillDevPicks(dev, game);
}

const fmtTime = (secs: number): string => {
  const t = Math.max(0, Math.floor(secs));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

let shownStage = -1;
let endSaved = false;

const toast = document.createElement('div');
toast.id = 'toast';
phone.append(toast);

/** Keep the level's best time, and say so when a run passes a reward milestone. */
function trackSurvived(game: Game): void {
  if (!game.levelId) return;
  const ended = game.over || game.cleared;
  if (ended && endSaved) return;
  endSaved = ended;
  const hit = noteSurvived(game.levelId, game.time, ended);
  if (hit < 0) return;
  toast.innerHTML = `${icon.gift}<span><small>Reward unlocked</small><b></b></span>`;
  (toast.querySelector('b') as HTMLElement).textContent = `${MILESTONES[hit]!.label} · claim it on the menu`;
  toast.classList.remove('on');
  void toast.offsetWidth;
  toast.classList.add('on');
}
let fps = 60;
let statsAt = 0;

function syncStage(game: Game, view: View, dt: number): void {
  const st = game.stageInfo;
  const chip = hud.querySelector("#stagechip") as HTMLElement;
  chip.dataset.type = st.type;
  (chip.querySelector('.stage-n') as HTMLElement).textContent = game.endless ? 'Endless' : `Stage ${game.stage + 1}/${STAGES.length}`;
  (chip.querySelector('.stage-name') as HTMLElement).textContent = st.tag;
  (chip.querySelector('.stage-left') as HTMLElement).textContent = fmtTime(STAGE_LEN - game.stageT);
  (chip.querySelector('.stage-track > span') as HTMLElement).style.width = `${Math.min(100, (100 * game.stageT) / STAGE_LEN)}%`;

  if (game.stageSeq !== shownStage && game.time > 0) {
    shownStage = game.stageSeq;
    stageBanner.dataset.type = st.type;
    stageBanner.innerHTML = '';
    const small = document.createElement('small');
    small.textContent = `${levelTitle(game.levelId)} · ${game.endless ? 'Endless' : `Stage ${game.stage + 1}`} · ${st.tag}`;
    const h = document.createElement('b');
    h.textContent = game.endless ? 'No end in sight' : st.name;
    const p = document.createElement('span');
    p.textContent = st.desc;
    stageBanner.append(small, h, p);
    stageBanner.classList.remove('on');
    void stageBanner.offsetWidth;
    stageBanner.classList.add('on');
  }

  const big = game.bigOnes;
  const boss = big.find((z) => z.kind === 'boss') ?? big[0];
  bossBar.hidden = !boss || game.editing || game.picking;
  if (boss) {
    bossBar.dataset.kind = boss.kind;
    (bossBar.querySelector('b') as HTMLElement).textContent =
      boss.kind === 'boss' ? 'The Abomination' : big.length > 1 ? `Elites ×${big.length}` : 'Elite';
    const hp = big.reduce((a, z) => a + Math.max(0, z.hp), 0);
    const max = big.reduce((a, z) => a + z.maxHp, 0);
    (bossBar.querySelector('span') as HTMLElement).style.width = `${(100 * hp) / max}%`;
  }

  fps += (1 / Math.max(dt, 0.001) - fps) * 0.05;
  const wide = devWide();
  stats.hidden = wide || !game.dev.stats || game.editing || game.picking;
  if ((!wide && stats.hidden) || performance.now() - statsAt < 200) return;
  statsAt = performance.now();
  const sections = statSections(game, view, fps);
  markGun(dev, game);
  if (wide) renderStats(sideStats, sections);
  else stats.textContent = statText(sections);
}

let shownOffer = -1;
let shownOver = false;
let shownPause = false;

/** The run so far: kills, time, level and stage. */
function tally(game: Game): HTMLElement {
  const t = Math.floor(game.time);
  const line = document.createElement('div');
  line.className = 'tally';
  for (const [value, label] of [
    [String(game.kills), 'Kills'],
    [`${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`, 'Survived'],
    [String(game.level), 'Level'],
    [game.endless ? 'Endless' : `${game.stage + 1}/${STAGES.length}`, 'Stage'],
  ]) {
    const cell = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = value;
    const span = document.createElement('span');
    span.textContent = label;
    cell.append(b, span);
    line.append(cell);
  }
  return line;
}

function pauseCard(game: Game): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'over paused';
  const title = document.createElement('h2');
  title.textContent = 'Paused';
  const levels = document.createElement('button');
  levels.type = 'button';
  levels.className = 'btn ghost';
  levels.innerHTML = `${icon.map}<span>Levels</span>`;
  levels.addEventListener('click', () => levelsBtn.click());
  const resume = document.createElement('button');
  resume.type = 'button';
  resume.className = 'btn primary';
  resume.innerHTML = `${icon.play}<span>Resume</span>`;
  resume.addEventListener('click', () => togglePause(false));
  const trees = document.createElement('button');
  trees.type = 'button';
  trees.className = 'btn ghost';
  trees.innerHTML = `${perkIcons.tree}<span>Perk trees</span>`;
  trees.addEventListener('click', () => openProgressMap(phone, 'perks', game));
  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.append(levels, trees, resume);
  wrap.append(title, tally(game), actions);
  return wrap;
}
let onSpace = () => {};

function syncUi(game: Game): void {
  if (!game.paused) shownPause = false;
  touch.sync(
    game.canPause && !game.paused && !hud.hidden,
    game.canDash,
  );
  const hearts = hud.querySelector('#hp') as HTMLElement;
  const xp = hud.querySelector('#xp > span') as HTMLElement;
  const clock = hud.querySelector('#clock') as HTMLElement;
  const kills = hud.querySelector('#kills') as HTMLElement;
  const lv = hud.querySelector('#lv') as HTMLElement;
  const hint = hud.querySelector('#hint') as HTMLElement;
  const heartKey = `${Math.max(0, game.hp)}/${game.maxHp}`;
  if (hearts.dataset.key !== heartKey) {
    const lost = Number(hearts.dataset.hp ?? game.hp) > game.hp;
    hearts.dataset.key = heartKey;
    hearts.dataset.hp = String(game.hp);
    hearts.innerHTML = Array.from({ length: game.maxHp }, (_, i) => `<i class="heart${i < game.hp ? ' on' : ''}${lost && i === game.hp ? ' lost' : ''}">${icon.heart}</i>`).join('');
  }
  hearts.classList.toggle('grace', game.graceT > 0);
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
  const ammo = hud.querySelector('#ammo') as HTMLElement;
  ammo.hidden = !game.clipSize;
  if (game.clipSize) {
    const reloading = game.reloadT > 0;
    ammo.classList.toggle('reloading', reloading);
    ammo.classList.toggle('low', !reloading && game.ammo <= Math.max(1, game.clipSize * 0.2));
    (ammo.querySelector('b') as HTMLElement).textContent = reloading ? 'Reloading' : `${game.ammo} / ${game.clipSize}`;
    const fill = reloading ? 1 - game.reloadT / game.reloadLen : game.ammo / game.clipSize;
    (ammo.querySelector('i > span') as HTMLElement).style.width = `${Math.round(fill * 100)}%`;
  }
  const relicChip = hud.querySelector('#relic') as HTMLElement;
  relicChip.hidden = !game.relicWaiting;
  if (!relicChip.hidden) (relicChip.querySelector('b') as HTMLElement).textContent = game.relics > 1 ? `Relic ×${game.relics}` : 'Relic';
  const aegis = hud.querySelector('#aegis') as HTMLElement;
  aegis.hidden = !hasFeat('aegis');
  aegis.classList.toggle('down', !game.aegisUp);
  const cash = hud.querySelector('#cash') as HTMLElement;
  if (cash.textContent !== String(armory.cash)) cash.textContent = String(armory.cash);
  hud.classList.toggle('low', game.hp <= 1);
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  hint.textContent = coarse
    ? `Drag the thumbstick to move${game.canDash ? ' · tap Dash to dash' : ''} · guns fire on their own`
    : `WASD to move${game.canDash ? ' · Shift to dash' : ''} · guns fire on their own${DEV_TOOLS && platform.server ? ' · Space opens the editor' : ''}${DEV_TOOLS ? ' · \` dev options' : ''}`;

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
    const wrap = levelUpScreen(game, (perk) => {
      game.choose(perk);
      modal.hidden = true;
      shownOffer = -1;
    });
    modal.replaceChildren(wrap);
  } else if (game.boonOffer && game.offerId !== shownOffer) {
    shownOffer = game.offerId;
    shownOver = false;
    modal.hidden = false;
    modal.replaceChildren(
      boonScreen(game, (boon) => {
        game.chooseBoon(boon);
        modal.hidden = true;
        shownOffer = -1;
      }),
    );
  } else if (!game.offer && !game.boonOffer && !game.over && !game.cleared) {
    if (game.paused) {
      if (!shownPause) {
        shownPause = true;
        modal.replaceChildren(pauseCard(game));
        modal.hidden = false;
      }
    } else if (!modal.hidden && !shownOver) {
      modal.hidden = true;
      shownOffer = -1;
    }
  }

  const ended = game.over || game.cleared;
  if (ended) modal.hidden = false;
  if (ended && !shownOver) {
    shownOver = true;
    const wrap = document.createElement('div');
    wrap.className = game.cleared ? 'over won' : 'over';
    const title = document.createElement('h2');
    title.textContent = game.cleared ? 'Level cleared' : 'You died';
    const line = tally(game);
    const earned = document.createElement('p');
    earned.className = 'earned';
    earned.innerHTML = `<span>${perkIcons.coin}<b>+${game.cashEarned}</b> cash</span>${game.modulesEarned ? `<span class="mods">${perkIcons.module}<b>+${game.modulesEarned}</b> module${game.modulesEarned > 1 ? 's' : ''}</span>` : ''}<span class="xpb">${perkIcons.gem}<b>+${game.xpBank}</b> survivor xp</span><small>${armory.cash} cash · ${survivor.xp} xp banked · spend them on the levels screen</small>`;
    const levels = document.createElement('button');
    levels.type = 'button';
    levels.className = 'btn ghost';
    levels.innerHTML = `${icon.map}<span>Upgrades</span>`;
    levels.addEventListener('click', () => levelsBtn.click());
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn primary';
    btn.innerHTML = `${icon.retry}<span>Try again</span>`;
    btn.addEventListener('click', () => {
      game.restart();
      shownOver = false;
      shownStage = -1;
      modal.hidden = true;
    });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(levels, btn);
    if (game.cleared) {
      btn.querySelector('span')!.textContent = 'Play again';
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn primary';
      more.innerHTML = `${icon.play}<span>Keep going</span>`;
      more.addEventListener('click', () => {
        game.keepGoing();
        shownOver = false;
        modal.hidden = true;
      });
      actions.append(more);
    }
    wrap.append(title, line, earned, actions);
    modal.replaceChildren(wrap);
  }
}

async function boot(): Promise<void> {
  resize(view());
  await detectServer();
  await Promise.all([loadCatalog(), loadDefs()]);
  loading.remove();
  // Without a server nothing can be saved: play the bundled levels, no editors.
  const authoring = platform.server;
  picker.classList.toggle('play-only', !authoring);
  (picker.querySelector('.ge-open') as HTMLElement).hidden = !authoring;
  (picker.querySelector('.new-level') as HTMLElement).hidden = !authoring;

  let editorTick: (dt: number) => void = () => {};
  let editOpts: () => DrawOpts | undefined = () => undefined;
  const levelList = picker.querySelector('.level-list') as HTMLElement;
  const levelForm = picker.querySelector('form.new-level') as HTMLFormElement;
  const levelError = picker.querySelector('.dev-err') as HTMLElement;
  const playError = picker.querySelector('.menu-play .err') as HTMLElement;

  const openPicker = async () => {
    if (game?.editing) onSpace();
    if (game) {
      if (!game.picking && game.levelId) noteSurvived(game.levelId, game.time, true);
      game.picking = true;
    }
    levelsBtn.hidden = true;
    devBtn.hidden = true;
    soundBtn.hidden = true;
    dev.hidden = true;
    stats.hidden = true;
    bossBar.hidden = true;
    stageBanner.classList.remove('on');
    hud.hidden = true;
    modal.hidden = true;
    picker.hidden = false;
    armoryPanel.render();
    survivorPanel.render();
    levelError.textContent = '';
    playError.textContent = '';
    let levels: LevelInfo[] = [];
    try {
      levels = await fetchLevels();
    } catch {
      playError.textContent = 'Could not list levels.';
    }
    renderLevelList(levels);
  };

  (picker.querySelector('.play-btn') as HTMLButtonElement).addEventListener('click', () => {
    const level = stageSelect.selected();
    if (level) void enterLevel(level.id);
  });

  const renderLevelList = (levels: LevelInfo[]) => {
    stageSelect.render(levels, game?.levelId);
    syncMenu();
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
      // Dev: play any level, locked or not.
      play.addEventListener('click', () => {
        devSheet.close();
        void enterLevel(level.id);
      });

      const up = iconBtn(icon.up, 'Move up', () => void moveLevel(levels, index, index - 1));
      up.disabled = index === 0;
      const down = iconBtn(icon.down, 'Move down', () => void moveLevel(levels, index, index + 1));
      down.disabled = index === levels.length - 1;
      const rename = iconBtn(icon.edit, 'Rename', () => startRename(play, level, index + 1));
      const remove = iconBtn(icon.trash, 'Delete', () => void removeLevel(level), 'danger');

      const tools = document.createElement('div');
      tools.className = 'row-tools';
      tools.append(up, down, rename, remove);
      row.append(play);
      if (authoring) row.append(tools);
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
    playError.textContent = '';
    try {
      const map = await fetchLevel(id);
      await preloadUsed(map);
      if (!game) {
        game = new Game(map);
        game.levelId = id;
        if (authoring && DEV_TOOLS) {
          editorTick = mountEditor(game, canvas, view);
          editOpts = () => (editorDraw.active ? editorDraw : undefined);
          onSpace = () => editorToggle();
        }
      } else {
        game.levelId = id;
        game.adoptMap(map);
      }
      game.picking = false;
      shownOffer = -1;
      shownOver = false;
      shownStage = -1;
      syncDev(game);
      modal.hidden = true;
      picker.hidden = true;
      devBtn.hidden = !DEV_TOOLS;
      soundBtn.hidden = false;
      hud.hidden = false;
      levelsBtn.hidden = false;
    } catch (err) {
      playError.textContent = err instanceof Error ? err.message : 'Could not open that level.';
    }
  };

  // A new level first picks its setting (the tileset), then a map type built from it.
  const kindSelect = levelForm.elements.namedItem('kind');
  const setChips = levelForm.querySelector('.kinds.sets') as HTMLElement;
  const kindChips = levelForm.querySelector('.kinds.types') as HTMLElement;
  const makeChip = (label: string, onPick: () => void): HTMLButtonElement => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'kind';
    chip.setAttribute('role', 'radio');
    chip.setAttribute('aria-checked', 'false');
    chip.textContent = label;
    chip.addEventListener('click', onPick);
    return chip;
  };
  const markOn = (host: HTMLElement, chip: HTMLElement) => {
    host.querySelectorAll<HTMLElement>('.kind').forEach((other) => {
      const on = other === chip;
      other.classList.toggle('on', on);
      other.setAttribute('aria-checked', String(on));
    });
  };
  const showKinds = (tileset: string) => {
    kindChips.replaceChildren();
    MAP_KINDS.filter((kind) => kind.tileset === tileset).forEach((kind, i) => {
      const chip = makeChip(kind.label, () => {
        if (kindSelect instanceof HTMLInputElement) kindSelect.value = kind.id;
        markOn(kindChips, chip);
      });
      chip.dataset.kind = kind.id;
      kindChips.append(chip);
      if (i === 0) chip.click();
    });
  };
  TILESETS.forEach((set, i) => {
    const chip = makeChip(set.label, () => {
      markOn(setChips, chip);
      showKinds(set.id);
    });
    chip.dataset.tileset = set.id;
    setChips.append(chip);
    if (i === 0) chip.click();
  });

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
        devSheet.close();
        await enterLevel(id);
      } catch (err) {
        levelError.textContent = err instanceof Error ? err.message : 'Could not create that level.';
      }
    })();
  });

  levelsBtn.addEventListener('click', () => void openPicker());
  // Android: back leaves a run for the level list, and from the list closes the app.
  onAppEvents({
    back: () => {
      if (!game || game.picking) return false;
      void openPicker();
      return true;
    },
    pause: () => {
      togglePause(true);
      suspendAudio();
    },
    resume: unlockAudio,
  });
  await openPicker();

  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    // One layout read a frame: the HUD writes below would make every later read lay out again.
    const current = view();
    resize(current);
    stageEl.classList.toggle('live', !!game && !game.picking);
    stageEl.classList.toggle('editing', !!game && !game.picking && game.editing);
    if (!game || game.picking) setMusic('menu');
    else if (game.over || game.cleared) setMusic('menu');
    else setMusic(game.stageInfo.type === 'boss' || game.stageInfo.type === 'onslaught' || game.endless ? 'intense' : 'game');
    if (!game) {
      g.fillStyle = '#141513';
      g.fillRect(0, 0, current.w, current.h);
    } else {
      if (!game.picking) editorTick(dt);
      game.viewW = current.w;
      game.viewH = current.h;
      game.update(dt);
      drawWorld(g, game, current, editOpts());
      syncUi(game);
      if (!game.picking) {
        syncStage(game, current, dt);
        trackSurvived(game);
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

boot().catch((err: unknown) => {
  loading.textContent = err instanceof Error ? err.message : 'Failed to start';
});

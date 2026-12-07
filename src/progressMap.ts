// The upgrade map: everything that grows, on one screen. Three tabs: the survivor's road to level
// 100 and its feats, each gun's levels and stars, and the perk trees (with a run's ranks when
// opened from the pause screen).
import { armory, gearOf, gunMilestones, guns, levelCap, MAX_STARS, maxLevel, starCost } from './armory';
import { fmt, starRow } from './armoryPanel';
import { defs, perkText } from './defs';
import { icon, perkIcons } from './icons';
import { BRANCHES, canTake, missing, PERK, PERKS, type Perk, type Ranks } from './perks';
import { pathTo, renderTree, type NodeState } from './perkTree';
import { ATTACK_PER_LEVEL, FEATS, MAX_LEVEL, survivor, xpCost } from './survivor';

export type MapTab = 'survivor' | 'weapons' | 'perks';

/** Text with its numbers picked out, for perk and feat descriptions. */
export function richText(text: string): string {
  const esc = text.replace(/[&<>"]/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' }[c]};`);
  return esc.replace(/[+×-]?\d+(?:\.\d+)?(?:%|s\b|×)?/g, (m) => `<em>${m}</em>`);
}

export interface MapRun {
  ranks: Ranks;
  level: number;
  rank: (id: string) => number;
}

export function openProgressMap(parent: HTMLElement, tab: MapTab = 'survivor', run?: MapRun, onClose?: () => void): void {
  const wrap = document.createElement('div');
  wrap.id = 'progress-map';
  const head = document.createElement('header');
  head.className = 'pm-head';
  const title = document.createElement('h2');
  title.textContent = 'Upgrade map';
  const tabs = document.createElement('div');
  tabs.className = 'pm-tabs';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'btn ghost pm-close';
  close.innerHTML = `${icon.play}<span>${run ? 'Back' : 'Close'}</span>`;
  head.append(title, tabs, close);
  const body = document.createElement('div');
  body.className = 'pm-body';
  wrap.append(head, body);
  parent.append(wrap);

  const shut = () => {
    wrap.remove();
    window.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.code === 'Escape') {
      ev.stopPropagation();
      shut();
    }
  };
  window.addEventListener('keydown', onKey, true);
  close.addEventListener('click', shut);

  let branch = PERKS[0]?.branch ?? 'fire';
  let focus: Perk | undefined;

  const show = (t: MapTab) => {
    tab = t;
    tabs.replaceChildren();
    for (const [id, label, ico] of [
      ['survivor', 'Survivor', perkIcons.survivor],
      ['weapons', 'Weapons', perkIcons.scope],
      ['perks', run ? 'Perks this run' : 'Perk trees', perkIcons.tree],
    ] as const) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `pm-tab${id === tab ? ' on' : ''}`;
      b.innerHTML = `${ico ?? ''}<span>${label}</span>`;
      b.addEventListener('click', () => show(id));
      tabs.append(b);
    }
    body.replaceChildren();
    body.scrollTop = 0;
    if (t === 'survivor') body.append(survivorRoad());
    else if (t === 'weapons') body.append(weaponTracks());
    else body.append(perkTrees());
  };

  // ---------- Survivor: level 1 to 100, a feat every ten ----------
  const survivorRoad = (): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'pm-road';
    const intro = document.createElement('p');
    intro.className = 'pm-intro';
    intro.innerHTML = richText(
      `Every run banks its xp. Spend it on survivor levels in the levels screen: each level adds +${ATTACK_PER_LEVEL * 100}% base attack, every 10th unlocks a feat. You are level ${survivor.level} with ${fmt(survivor.xp)} xp banked.`,
    );
    box.append(intro);
    const road = document.createElement('ol');
    road.className = 'pm-steps';
    let from = 1;
    for (const f of FEATS) {
      let xp = 0;
      for (let l = from; l < f.level; l++) xp += xpCost(l);
      const li = document.createElement('li');
      const state = survivor.level >= f.level ? 'done' : survivor.level >= from ? 'next' : 'locked';
      li.className = `pm-step ${state}`;
      const span = Math.max(1, f.level - from);
      const fill = Math.max(0, Math.min(1, (survivor.level - from) / span));
      li.innerHTML = `
        <span class="pm-rail"><i style="height:${fill * 100}%"></i></span>
        <span class="pm-gem gem">${perkIcons[f.icon] ?? icon.bolt}</span>
        <div class="pm-text">
          <small>Level ${f.level} · ${fmt(xp)} xp from level ${from}</small>
          <b></b>
          <p>${richText(f.desc)}</p>
        </div>`;
      (li.querySelector('b') as HTMLElement).textContent = f.name;
      road.append(li);
      from = f.level;
    }
    box.append(road);
    if (MAX_LEVEL > (FEATS[FEATS.length - 1]?.level ?? 0)) {
      const tail = document.createElement('p');
      tail.className = 'pm-intro';
      tail.textContent = `Levels go on to ${MAX_LEVEL}.`;
      box.append(tail);
    }
    return box;
  };

  // ---------- Weapons: three star bands of levels per gun ----------
  const weaponTracks = (): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'pm-guns';
    const u = defs.guns.upgrades;
    const m = defs.guns.modules;
    const intro = document.createElement('p');
    intro.className = 'pm-intro';
    intro.innerHTML = richText(
      `Levels cost cash; each adds +${Math.round(u.damagePer * 100)}% damage and fires ${(u.ratePer * 100).toFixed(1)}% faster. A gun stops at level ${levelCap(1)} until it earns its 2nd star (${starCost(1)} modules), then ${levelCap(2)} until its 3rd (${starCost(2)} modules), then ${levelCap(3)}. Each star adds +${Math.round(u.starDamage * 100)}% damage and a boost to the gun's special. Modules: elites drop one ${Math.round(m.eliteChance * 100)}% of the time, bosses drop ${m.boss}, clearing a level pays ${m.clear}. You have ${fmt(armory.modules)}.`,
    );
    box.append(intro);
    const top = maxLevel();
    for (const gun of guns()) {
      const owned = armory.owned.includes(gun.id);
      const gear = gearOf(armory, gun.id);
      const card = document.createElement('section');
      card.className = `pm-gun${owned ? '' : ' locked'}`;
      const h = document.createElement('h3');
      h.textContent = gun.name;
      h.append(starRow(owned ? gear.stars : 0));
      const sub = document.createElement('small');
      sub.textContent = owned ? `Level ${gear.level} / ${levelCap(gear.stars)}` : `Not owned · ${fmt(gun.price)} cash`;
      h.append(sub);
      const track = document.createElement('div');
      track.className = 'pm-track';
      const bands = document.createElement('div');
      bands.className = 'pm-bands';
      let lo = 1;
      for (let st = 1; st <= MAX_STARS; st++) {
        const hi = levelCap(st);
        const band = document.createElement('div');
        band.className = `pm-band s${st}`;
        band.style.flex = String(hi - lo + 1);
        const fill = owned ? Math.max(0, Math.min(1, (gear.level - lo + 1) / (hi - lo + 1))) : 0;
        band.innerHTML = `<i style="width:${fill * 100}%"></i><span>${'★'.repeat(st)} ${lo}–${hi}</span>`;
        bands.append(band);
        lo = hi + 1;
      }
      track.append(bands);
      const marks = document.createElement('div');
      marks.className = 'pm-marks';
      const mark = (level: number, cls: string, label: string, tip: string) => {
        const el = document.createElement('span');
        el.className = `pm-mark ${cls}${owned && gear.level >= level ? ' done' : ''}`;
        el.style.left = `${(level / top) * 100}%`;
        el.title = tip;
        el.innerHTML = label;
        marks.append(el);
      };
      for (const ms of gunMilestones(gun)) mark(ms.level, 'sp', `<b>${ms.level}</b>`, `Level ${ms.level}: ${ms.text}`);
      for (let st = 1; st < MAX_STARS; st++) {
        const at = levelCap(st);
        const el = `${perkIcons.module ?? ''}<b>${starCost(st)}</b>`;
        mark(at, `gate${owned && gear.stars > st ? ' done' : ''}`, el, `Star ${st + 1}: ${starCost(st)} modules, +${Math.round(u.starDamage * 100)}% damage, ${gun.special.desc.toLowerCase()}`);
      }
      track.append(marks);
      const sp = document.createElement('p');
      sp.className = 'pm-special';
      sp.innerHTML = richText(`${gun.special.name}: ${gun.special.desc} at every ${u.specialEvery} levels and each star.`);
      card.append(h, track, sp);
      box.append(card);
    }
    return box;
  };

  // ---------- Perk trees ----------
  const perkTrees = (): HTMLElement => {
    const box = document.createElement('div');
    box.className = 'pm-perks';
    const chips = document.createElement('div');
    chips.className = 'pm-branches';
    for (const b of Object.values(BRANCHES).filter((x) => !x.hidden)) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = `pm-branch${b.id === branch ? ' on' : ''}`;
      chip.style.setProperty('--bc', b.color);
      const taken = run ? PERKS.filter((p) => p.branch === b.id && run.rank(p.id) > 0).length : 0;
      chip.textContent = run && taken ? `${b.name} · ${taken}` : b.name;
      chip.addEventListener('click', () => {
        branch = b.id;
        focus = undefined;
        show('perks');
      });
      chips.append(chip);
    }
    const panel = document.createElement('div');
    panel.className = 'lu-panel pm-perk-panel';
    const detail = document.createElement('div');
    detail.className = 'lu-detail';
    const tree = document.createElement('div');
    panel.append(detail, tree);
    if (!focus || focus.branch !== branch) focus = PERKS.find((p) => p.branch === branch);
    const ranks = run?.ranks ?? {};
    const state = (p: Perk): NodeState => {
      if (!run) return 'open';
      const r = run.rank(p.id);
      if (r >= p.max) return 'maxed';
      if (r > 0) return 'taken';
      return canTake(p, run.ranks, run.level) ? 'open' : 'locked';
    };
    const draw = () => {
      if (!focus) return;
      detail.replaceChildren();
      const h = document.createElement('h3');
      h.textContent = focus.name;
      const meta = document.createElement('small');
      meta.className = 'lu-meta';
      const r = run?.rank(focus.id) ?? 0;
      meta.textContent = `${BRANCHES[focus.branch]?.name ?? ''} · ${focus.trunk ? 'elite drop' : focus.capstone ? 'capstone' : `tier ${focus.tier}`} · ${
        Number.isFinite(focus.max) ? (run ? `rank ${r}/${focus.max}` : `${focus.max} rank${focus.max > 1 ? 's' : ''}`) : 'repeatable'
      }`;
      const desc = document.createElement('p');
      desc.className = 'lu-desc';
      desc.innerHTML = richText(perkText(focus));
      const need = document.createElement('p');
      need.className = 'lu-note';
      const reqs = (focus.req ?? []).map(([id, n]) => `${PERK[id]?.name ?? id}${n > 1 ? ` ${n}` : ''}`);
      if (focus.level) reqs.push(`level ${focus.level}`);
      const left = run ? missing(focus, run.ranks, run.level) : reqs;
      need.textContent = left.length ? `Needs ${left.join(', ')}${focus.trunk ? ', then a relic from an elite' : ''}` : focus.trunk ? 'Granted by a relic from an elite' : run ? 'Can be offered at a level-up' : 'A starting perk';
      detail.append(h, meta, desc, need);
      renderTree(tree, branch, { focus: focus.id, path: pathTo(focus.id), ranks, state, onPick: (p) => { focus = p; draw(); } });
    };
    draw();
    box.append(chips, panel);
    return box;
  };

  show(tab);
}

// The armory panel on the levels screen: pick a gun, buy one, level it with cash and star it up
// with weapon modules.
import {
  armory,
  buyGun,
  buyLevels,
  buyStar,
  equipGun,
  gearOf,
  gunDef,
  guns,
  gunStats,
  levelCap,
  levelCost,
  levelsCost,
  MAX_STARS,
  specialSteps,
  starCost,
  type GunId,
} from './armory';
import { defs } from './defs';
import { perkIcons } from './icons';

export const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

/** A row of 3 stars, `n` lit. */
export function starRow(n: number, max = MAX_STARS): HTMLElement {
  const row = document.createElement('span');
  row.className = 'stars';
  for (let i = 0; i < max; i++) {
    const s = document.createElement('i');
    s.innerHTML = perkIcons.star ?? '★';
    if (i < n) s.className = 'on';
    row.append(s);
  }
  return row;
}

/** Stat bars, each 0..1 against a gun near the top of its upgrades. */
function bars(id: GunId): [string, number][] {
  const s = gunStats(id, gearOf(armory, id));
  return [
    ['Damage', Math.min(1, (s.damage * s.pellets) / 12)],
    ['Fire rate', Math.min(1, 1 / s.interval / 10)],
    ['Range', Math.min(1, s.range / 1.4)],
  ];
}

export function mountArmory(host: HTMLElement, opts: { onMap?: () => void } = {}): { render: () => void } {
  let viewing: GunId = armory.equipped;
  host.classList.add('armory');

  const render = () => {
    host.replaceChildren();
    const head = document.createElement('h3');
    head.innerHTML = `${perkIcons.scope ?? ''} Armory`;
    const purse = document.createElement('span');
    purse.className = 'purse';
    purse.innerHTML = `<span class="cash" title="Cash: earned from kills, kept between runs. Buys guns and levels.">${perkIcons.coin ?? ''}<b>${fmt(armory.cash)}</b></span>
      <span class="mods" title="Weapon modules: elites sometimes drop one, bosses drop ${defs.guns.modules.boss}, clearing a level pays ${defs.guns.modules.clear}. Buys stars.">${perkIcons.module ?? ''}<b>${fmt(armory.modules)}</b></span>`;
    head.append(purse);

    const gunRow = document.createElement('div');
    gunRow.className = 'guns';
    for (const gun of guns()) {
      const owned = armory.owned.includes(gun.id);
      const gear = gearOf(armory, gun.id);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'gun';
      card.classList.toggle('viewing', gun.id === viewing);
      card.classList.toggle('equipped', gun.id === armory.equipped);
      card.classList.toggle('locked', !owned);
      if (gun.icon) {
        const img = document.createElement('img');
        img.className = 'gun-icon';
        img.src = gun.icon;
        img.alt = '';
        card.append(img);
      }
      const name = document.createElement('b');
      name.textContent = gun.name;
      const tag = document.createElement('small');
      tag.textContent = !owned ? `${fmt(gun.price)} cash` : `Lv ${gear.level}${gun.id === armory.equipped ? ' · Equipped' : ''}`;
      card.append(starRow(owned ? gear.stars : 0), name, tag);
      card.addEventListener('click', () => {
        viewing = gun.id;
        render();
      });
      gunRow.append(card);
    }

    if (!guns().some((g) => g.id === viewing)) viewing = armory.equipped;
    const gun = gunDef(viewing);
    const owned = armory.owned.includes(gun.id);
    const gear = gearOf(armory, gun.id);
    const cap = levelCap(gear.stars);
    const detail = document.createElement('div');
    detail.className = 'gun-detail';
    const blurb = document.createElement('p');
    blurb.className = 'blurb';
    blurb.textContent = gun.blurb;
    const statBox = document.createElement('div');
    statBox.className = 'gun-bars';
    for (const [label, v] of bars(gun.id)) {
      const row = document.createElement('div');
      row.innerHTML = `<span>${label}</span><i><em style="width:${Math.round(v * 100)}%"></em></i>`;
      statBox.append(row);
    }
    const s = gunStats(gun.id, gear);
    const mag = document.createElement('p');
    mag.className = 'mag';
    mag.textContent = `${s.clip > 0 ? `${Math.round(s.clip)} rounds · ${s.reload.toFixed(1)}s reload` : 'Never reloads'} · ${gun.special.name} ×${specialSteps(gear)}`;
    detail.append(blurb, statBox, mag);

    if (!owned) {
      const buy = document.createElement('button');
      buy.type = 'button';
      buy.className = 'btn primary';
      buy.disabled = armory.cash < gun.price;
      buy.textContent = armory.cash < gun.price ? `Need ${fmt(gun.price - armory.cash)} more cash` : `Buy for ${fmt(gun.price)}`;
      buy.addEventListener('click', () => {
        if (buyGun(armory, gun.id)) render();
      });
      detail.append(buy);
    } else {
      // Always shown (disabled when already equipped) so the panel doesn't shift between guns.
      const equip = document.createElement('button');
      equip.type = 'button';
      equip.className = 'btn primary';
      const isEquipped = armory.equipped === gun.id;
      equip.disabled = isEquipped;
      equip.textContent = isEquipped ? 'Equipped' : 'Equip';
      equip.addEventListener('click', () => {
        if (equipGun(armory, gun.id)) render();
      });
      detail.append(equip);
    }

    // Level and stars.
    const up = document.createElement('div');
    up.className = 'gear';
    const lvLine = document.createElement('div');
    lvLine.className = 'gear-line';
    const lvText = document.createElement('span');
    lvText.innerHTML = `<b>Level ${gear.level}</b><small> / ${cap}</small>`;
    const track = document.createElement('i');
    track.className = 'gear-track';
    track.innerHTML = `<em style="width:${(gear.level / cap) * 100}%"></em>`;
    lvLine.append(lvText, starRow(gear.stars), track);
    const u = defs.guns.upgrades;
    const nextSpecial = Math.ceil((gear.level + 1) / u.specialEvery) * u.specialEvery;
    const note = document.createElement('small');
    note.className = 'gear-note';
    note.textContent = `Each level: +${Math.round(u.damagePer * 100)}% damage, ${(u.ratePer * 100).toFixed(1)}% faster.${
      nextSpecial <= cap ? ` Level ${nextSpecial}: ${gun.special.desc.toLowerCase()}.` : ''
    }`;
    const btns = document.createElement('div');
    btns.className = 'gear-btns';
    const atCap = gear.level >= cap;
    if (!atCap) {
      for (const n of [1, 10]) {
        const steps = Math.min(n, cap - gear.level);
        if (n > 1 && steps < 2) continue;
        const cost = n === 1 ? levelCost(gun, gear.level) : levelsCost(gun, gear.level, steps);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn buy';
        b.disabled = !owned || armory.cash < (n === 1 ? cost : levelCost(gun, gear.level));
        b.innerHTML = `<span>+${steps}</span>${perkIcons.coin ?? ''}<span>${fmt(cost)}</span>`;
        b.title = n === 1 ? 'Buy one level' : `Buy up to ${steps} levels (as many as you can afford)`;
        b.addEventListener('click', () => {
          if (buyLevels(armory, gun.id, steps)) render();
        });
        btns.append(b);
      }
    } else if (gear.stars < MAX_STARS) {
      const cost = starCost(gear.stars);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn buy star-up';
      b.disabled = !owned || armory.modules < cost;
      b.innerHTML = `${perkIcons.star ?? ''}<span>Star up</span>${perkIcons.module ?? ''}<span>${fmt(cost)}</span>`;
      b.title = `Raises the cap to ${levelCap(gear.stars + 1)}, +${Math.round(u.starDamage * 100)}% damage and ${gun.special.name.toLowerCase()}`;
      b.addEventListener('click', () => {
        if (buyStar(armory, gun.id)) render();
      });
      btns.append(b);
    } else {
      const b = document.createElement('span');
      b.className = 'gear-max';
      b.textContent = 'Fully upgraded';
      btns.append(b);
    }
    if (opts.onMap) {
      const map = document.createElement('button');
      map.type = 'button';
      map.className = 'btn ghost map-link';
      map.innerHTML = `${perkIcons.tree ?? ''}<span>Upgrade map</span>`;
      map.addEventListener('click', () => opts.onMap?.());
      btns.append(map);
    }
    up.append(lvLine, note, btns);

    host.append(head, gunRow, detail, up);
  };

  render();
  return { render };
}

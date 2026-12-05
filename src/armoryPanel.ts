// The armory panel on the levels screen: pick a gun, buy one, and spend cash on upgrades.
import { armory, buyGun, buyUpgrade, equipGun, gunDef, guns, gunStats, levelOf, maxUpgrade, upgradeCost, upgradesOf, type GunId } from './armory';
import { perkIcons } from './icons';

const fmt = (n: number) => Math.floor(n).toLocaleString('en-US');

/** Stat bars, each 0..1 against the best any fully upgraded gun reaches. */
function bars(id: GunId): [string, number][] {
  const s = gunStats(id, armory.levels[id]);
  return [
    ['Damage', Math.min(1, (s.damage * s.pellets) / 8)],
    ['Fire rate', Math.min(1, 1 / s.interval / 7.5)],
    ['Range', Math.min(1, s.range / 1.4)],
  ];
}

export function mountArmory(host: HTMLElement): { render: () => void } {
  let viewing: GunId = armory.equipped;
  host.classList.add('armory');

  const render = () => {
    host.replaceChildren();
    const head = document.createElement('h3');
    head.innerHTML = `${perkIcons.scope ?? ''} Armory`;
    const cash = document.createElement('span');
    cash.className = 'cash';
    cash.innerHTML = `${perkIcons.coin ?? ''}<b>${fmt(armory.cash)}</b>`;
    cash.title = 'Cash: earned from kills, kept between runs';
    head.append(cash);

    const gunRow = document.createElement('div');
    gunRow.className = 'guns';
    for (const gun of guns()) {
      const owned = armory.owned.includes(gun.id);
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
      tag.textContent = gun.id === armory.equipped ? 'Equipped' : owned ? 'Owned' : `${fmt(gun.price)} cash`;
      card.append(name, tag);
      card.addEventListener('click', () => {
        viewing = gun.id;
        render();
      });
      gunRow.append(card);
    }

    if (!guns().some((g) => g.id === viewing)) viewing = armory.equipped;
    const gun = gunDef(viewing);
    const owned = armory.owned.includes(gun.id);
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
    const s = gunStats(gun.id, armory.levels[gun.id]);
    const mag = document.createElement('p');
    mag.className = 'mag';
    mag.textContent = s.clip > 0 ? `${Math.round(s.clip)} rounds · ${s.reload.toFixed(1)}s reload` : 'Never reloads';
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
    } else if (armory.equipped !== gun.id) {
      const equip = document.createElement('button');
      equip.type = 'button';
      equip.className = 'btn primary';
      equip.textContent = 'Equip';
      equip.addEventListener('click', () => {
        if (equipGun(armory, gun.id)) render();
      });
      detail.append(equip);
    }

    const ups = document.createElement('div');
    ups.className = 'ups';
    for (const up of upgradesOf(gun)) {
      const level = levelOf(armory, gun.id, up.id);
      const cost = upgradeCost(gun, level);
      const row = document.createElement('div');
      row.className = 'up';
      const text = document.createElement('span');
      text.className = 'up-text';
      text.innerHTML = `<b></b><small></small>`;
      (text.querySelector('b') as HTMLElement).textContent = up.name;
      (text.querySelector('small') as HTMLElement).textContent = up.desc;
      const pips = document.createElement('span');
      pips.className = 'pips';
      for (let i = 0; i < maxUpgrade(); i++) {
        const pip = document.createElement('i');
        if (i < level) pip.className = 'on';
        pips.append(pip);
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn buy';
      const maxed = level >= maxUpgrade();
      btn.disabled = !owned || maxed || armory.cash < cost;
      btn.innerHTML = maxed ? 'Max' : `${perkIcons.coin ?? ''}<span>${fmt(cost)}</span>`;
      btn.addEventListener('click', () => {
        if (buyUpgrade(armory, gun.id, up.id)) render();
      });
      row.append(text, pips, btn);
      ups.append(row);
    }

    host.append(head, gunRow, detail, ups);
  };

  render();
  return { render };
}

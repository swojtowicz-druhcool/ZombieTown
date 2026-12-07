// The boss-bonus screen: three big cards after the boss's trophy is picked up. Tap one to
// select it, then take it (or tap it again).
import { boonLine, type BoonDef } from './defs';
import type { Game } from './game';
import { icon, perkIcons } from './icons';
import { PERK } from './perks';

/** A boss bonus as a card: icon, name, effect lines and flavour. */
export function boonCard(boon: BoonDef): HTMLElement {
  const card = document.createElement('div');
  card.className = 'boon-card';
  const gem = document.createElement('span');
  gem.className = 'boon-gem';
  gem.innerHTML = perkIcons[boon.icon] ?? icon.bolt;
  const name = document.createElement('b');
  name.className = 'boon-name';
  name.textContent = boon.name;
  const list = document.createElement('ul');
  for (const e of boon.effects) {
    const li = document.createElement('li');
    li.textContent = boonLine(e, (id) => PERK[id]?.name ?? id);
    list.append(li);
  }
  card.append(gem, name, list);
  if (boon.desc) {
    const flavour = document.createElement('small');
    flavour.textContent = boon.desc;
    card.append(flavour);
  }
  return card;
}

export function boonScreen(game: Game, onTake: (boon: BoonDef) => void): HTMLElement {
  const offer = game.boonOffer ?? [];
  let selected: BoonDef | undefined;
  const wrap = document.createElement('div');
  wrap.className = 'card-wrap boons';
  const title = document.createElement('h2');
  title.innerHTML = 'Boss slain!<small>Choose a boss bonus. It lasts the rest of the run</small>';
  const row = document.createElement('div');
  row.className = 'boon-row';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn primary boon-ok';
  ok.innerHTML = `${icon.check}<span>Take it</span>`;
  const sync = () => {
    row.querySelectorAll('.boon-pick').forEach((el, i) => el.classList.toggle('on', offer[i] === selected));
    ok.disabled = !selected;
  };
  offer.forEach((boon, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'boon-pick';
    b.style.setProperty('--i', String(i));
    b.append(boonCard(boon));
    b.addEventListener('click', () => {
      if (selected === boon) onTake(boon);
      selected = boon;
      sync();
    });
    row.append(b);
  });
  sync();
  ok.addEventListener('click', () => selected && onTake(selected));
  wrap.append(title, row, ok);
  return wrap;
}

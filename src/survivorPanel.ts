// The survivor panel on the levels screen: spend banked xp on levels, see the next feat.
import { fmt } from './armoryPanel';
import { icon, perkIcons } from './icons';
import { attackMul, buyLevel, FEATS, MAX_LEVEL, nextFeat, survivor, xpCost } from './survivor';

export function mountSurvivor(host: HTMLElement, opts: { onMap?: () => void; onChange?: () => void } = {}): { render: () => void } {
  host.classList.add('survivor');

  const render = () => {
    host.replaceChildren();
    const s = survivor;
    const head = document.createElement('h3');
    head.innerHTML = `${perkIcons.survivor ?? ''} Survivor`;
    const bank = document.createElement('span');
    bank.className = 'purse';
    bank.innerHTML = `<span class="xpb" title="Xp from every run is banked here; spend it on levels">${perkIcons.gem ?? ''}<b>${fmt(s.xp)}</b> xp</span>`;
    head.append(bank);

    const top = document.createElement('div');
    top.className = 'sv-top';
    const badge = document.createElement('span');
    badge.className = 'sv-badge';
    badge.innerHTML = `<small>Lv</small><b>${s.level}</b>`;
    const info = document.createElement('div');
    info.className = 'sv-info';
    const cost = s.level < MAX_LEVEL ? xpCost(s.level) : 0;
    const bar = document.createElement('i');
    bar.className = 'gear-track';
    bar.innerHTML = `<em style="width:${s.level >= MAX_LEVEL ? 100 : Math.min(100, (s.xp / cost) * 100)}%"></em>`;
    const line = document.createElement('small');
    line.textContent = `Base attack +${Math.round((attackMul(s.level) - 1) * 1000) / 10}% · ${s.level >= MAX_LEVEL ? 'max level' : `next level ${fmt(cost)} xp`}`;
    info.append(bar, line);
    top.append(badge, info);

    const btns = document.createElement('div');
    btns.className = 'gear-btns';
    if (s.level < MAX_LEVEL) {
      const one = document.createElement('button');
      one.type = 'button';
      one.className = 'btn primary';
      one.disabled = s.xp < cost;
      one.innerHTML = `${icon.up}<span>Level up</span>`;
      one.addEventListener('click', () => {
        if (buyLevel(s)) {
          render();
          opts.onChange?.();
        }
      });
      const all = document.createElement('button');
      all.type = 'button';
      all.className = 'btn buy';
      all.disabled = s.xp < cost;
      all.textContent = 'All I can';
      all.addEventListener('click', () => {
        if (buyLevel(s, MAX_LEVEL)) {
          render();
          opts.onChange?.();
        }
      });
      btns.append(one, all);
    }
    if (opts.onMap) {
      const map = document.createElement('button');
      map.type = 'button';
      map.className = 'btn ghost map-link';
      map.innerHTML = `${perkIcons.tree ?? ''}<span>Upgrade map</span>`;
      map.addEventListener('click', () => opts.onMap?.());
      btns.append(map);
    }

    const feats = document.createElement('div');
    feats.className = 'sv-feats';
    for (const f of FEATS) {
      const g = document.createElement('span');
      g.className = `sv-feat${s.level >= f.level ? ' on' : ''}`;
      g.title = `Level ${f.level}: ${f.name}. ${f.desc}`;
      g.innerHTML = `<span class="gem">${perkIcons[f.icon] ?? icon.bolt}</span><small>${f.level}</small>`;
      feats.append(g);
    }
    const next = nextFeat(s);
    const nextLine = document.createElement('p');
    nextLine.className = 'sv-next';
    if (next) {
      nextLine.innerHTML = `<b>Level ${next.level}: </b>`;
      const t = document.createElement('span');
      t.textContent = `${next.name}. ${next.desc}`;
      nextLine.append(t);
    } else nextLine.textContent = 'Every feat unlocked.';

    host.append(head, top, btns, feats, nextLine);
  };

  render();
  return { render };
}

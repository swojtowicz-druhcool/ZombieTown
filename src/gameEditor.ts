// The game editor: guns, zombies and perks as forms over data/*.json. Edits stay in a draft
// until saved; saving checks the draft, applies it to the running game and writes the file
// through the server.
import { armory, gearOf, gunStats } from './armory';
import { checkDefs, DEFAULTS, defs, GUN_STAT_KEYS, perkText, saveDefs, setDefs, type DefName, type Defs, type GunDef, type GunStats, type PerkDef, type ZombieDef } from './defs';
import { perkIcons } from './icons';
import { newBoon, renderBoonPage, renderTreePage, shapeNotes, type PerkPageCtx } from './perkEditor';
import { check, colorInput, field, grid, numInput, section, select, smallBtn, textInput, uniqueId } from './formKit';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const TABS: { id: DefName; label: string }[] = [
  { id: 'guns', label: 'Guns' },
  { id: 'zombies', label: 'Zombies' },
  { id: 'perks', label: 'Perks' },
];

/** What each gun stat means, shown under its field. */
const GUN_HINTS: Record<keyof GunStats, string> = {
  damage: 'Damage of each bullet',
  interval: 'Seconds between shots',
  pellets: 'Bullets per round fired',
  clip: 'Rounds per clip (0 = never reloads)',
  reload: 'Seconds to reload a clip',
  fan: 'Angle the pellets spread over (radians)',
  jitter: 'Random stray per bullet (radians)',
  range: 'Aim range (1 = base)',
  speed: 'Bullet speed (1 = base)',
  pierce: 'Zombies a bullet passes through',
  crit: 'Chance of a double-damage hit (0..1)',
  push: 'Knockback per hit (pixels)',
  kick: 'Screen shake per shot',
};

const ZOMBIE_FIELDS: [keyof ZombieDef, string, string][] = [
  ['hp', 'Health', 'At the start of a run; grows with time'],
  ['speed', 'Speed', 'Pixels per second'],
  ['bite', 'Bite', 'Hearts one hit takes'],
  ['radius', 'Body radius', 'In cells, for walls and crowding'],
  ['hitR', 'Hit radius', 'Pixels; how easy it is to hit'],
  ['scale', 'Sprite scale', ''],
  ['xp', 'Xp gem', 'Xp its gem is worth'],
  ['bounty', 'Bounty', 'Cash a kill pays'],
];

export function mountGameEditor(host: HTMLElement, onClose: () => void = () => {}): { open: () => void } {
  const root = document.createElement('div');
  root.id = 'game-editor';
  root.hidden = true;
  root.innerHTML = `
    <header class="ge-head">
      <b class="ge-title">Game editor</b>
      <nav class="ge-tabs"></nav>
      <span class="ge-status" role="status"></span>
      <div class="ge-actions"></div>
    </header>
    <div class="ge-body">
      <aside class="ge-list"></aside>
      <section class="ge-form"></section>
    </div>`;
  host.append(root);
  const tabsEl = root.querySelector('.ge-tabs') as HTMLElement;
  const statusEl = root.querySelector('.ge-status') as HTMLElement;
  const actionsEl = root.querySelector('.ge-actions') as HTMLElement;
  const listEl = root.querySelector('.ge-list') as HTMLElement;
  const formEl = root.querySelector('.ge-form') as HTMLElement;

  let tab: DefName = 'guns';
  const drafts: Partial<Defs> = {};
  const dirty = new Set<DefName>();
  /** The entry shown per tab: an id, or a settings page such as "@upgrades". */
  const picked: Record<DefName, string> = { guns: '', zombies: '', perks: '' };

  const draft = <N extends DefName>(name: N): Defs[N] => (drafts[name] ??= clone(defs[name])) as Defs[N];

  const status = (text: string, bad = false) => {
    statusEl.textContent = text;
    statusEl.classList.toggle('bad', bad);
  };

  /** After any edit: mark unsaved and show problems. Re-renders the list when names change. */
  const touched = (relist = false) => {
    dirty.add(tab);
    const problems = checkDefs(tab, draft(tab));
    status(problems.length ? `Problems: ${problems.slice(0, 3).join('; ')}` : 'Unsaved changes', problems.length > 0);
    if (relist) renderList();
    renderTabs();
  };

  const renderTabs = () => {
    tabsEl.replaceChildren();
    for (const t of TABS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ge-tab';
      b.classList.toggle('on', t.id === tab);
      b.textContent = dirty.has(t.id) ? `${t.label} •` : t.label;
      b.addEventListener('click', () => {
        tab = t.id;
        if (!dirty.has(tab)) status('');
        render();
      });
      tabsEl.append(b);
    }
  };

  const renderActions = () => {
    actionsEl.replaceChildren(
      smallBtn('Reset to defaults', () => {
        if (!window.confirm(`Reset ${tab} to the values the game shipped with? Save to keep it.`)) return;
        drafts[tab] = clone(DEFAULTS[tab]) as never;
        touched(true);
        renderForm();
      }, 'ghost'),
      smallBtn('Revert', () => {
        delete drafts[tab];
        dirty.delete(tab);
        status('Reverted to the saved copy');
        render();
      }, 'ghost'),
      smallBtn('Download', () => {
        const blob = new Blob([`${JSON.stringify(draft(tab), null, 2)}\n`], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `${tab}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
      }, 'ghost'),
      smallBtn('Save', () => void save(), 'primary'),
      smallBtn('Close', close, 'ghost'),
    );
  };

  const save = async () => {
    const name = tab;
    const problems = setDefs(name, draft(name) as never);
    if (problems.length) {
      status(`Not saved: ${problems.join('; ')}`, true);
      return;
    }
    try {
      await saveDefs(name);
      dirty.delete(name);
      delete drafts[name];
      status(`Saved data/${name}.json. New runs use it.`);
    } catch (err) {
      dirty.delete(name);
      delete drafts[name];
      status(`Applied to this session, but the server didn't save it (${err instanceof Error ? err.message : 'error'}). Use Download to keep it.`, true);
    }
    render();
  };

  const close = () => {
    if (dirty.size && !window.confirm('You have unsaved changes. Close anyway? They stay as drafts until you reload.')) return;
    root.hidden = true;
    onClose();
  };

  // ---------- Lists ----------

  const listItem = (key: string, label: string, sub = '', color = ''): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ge-item';
    b.classList.toggle('on', picked[tab] === key);
    if (color) b.style.setProperty('--c', color);
    b.innerHTML = '<b></b><small></small>';
    (b.querySelector('b') as HTMLElement).textContent = label;
    (b.querySelector('small') as HTMLElement).textContent = sub;
    b.addEventListener('click', () => {
      picked[tab] = key;
      renderList();
      renderForm();
    });
    return b;
  };

  const renderList = () => {
    listEl.replaceChildren();
    if (tab === 'guns') {
      const d = draft('guns');
      if (!picked.guns) picked.guns = d.guns[0]?.id ?? '@armory';
      listEl.append(listItem('@armory', 'Armory settings', 'Levels, stars, modules, clear bonus'));
      for (const g of d.guns) listEl.append(listItem(g.id, g.name, g.price ? `${g.price} cash` : 'Free starter'));
      listEl.append(smallBtn('+ New gun', () => {
        const base = d.guns.find((g) => g.id === picked.guns) ?? d.guns[0];
        const gun = clone(base ?? DEFAULTS.guns.guns[0]!) as GunDef;
        gun.id = uniqueId('gun', d.guns.map((g) => g.id));
        gun.name = `New gun`;
        gun.price = Math.max(100, gun.price);
        d.guns.push(gun);
        picked.guns = gun.id;
        touched(true);
        renderForm();
      }));
    } else if (tab === 'zombies') {
      const d = draft('zombies');
      if (!picked.zombies) picked.zombies = 'walker';
      listEl.append(listItem('@scaling', 'Scaling', 'How zombies toughen over a run'));
      for (const k of d.kinds) listEl.append(listItem(k.id, k.name, `${k.hp} hp · ${k.speed} speed`, k.color));
    } else {
      const d = draft('perks');
      if (!picked.perks) picked.perks = d.branches[0] ? `@tree:${d.branches[0].id}` : '@branches';
      const branchOf = picked.perks.startsWith('@tree:') ? picked.perks.slice(6) : d.perks.find((p) => p.id === picked.perks)?.branch;
      listEl.append(listItem('@branches', 'Branches & offers', 'Names, colours, choices per level-up'));
      const head = (text: string) => Object.assign(document.createElement('h4'), { className: 'ge-list-head', textContent: text });
      listEl.append(head('Perk trees'));
      for (const b of d.branches) {
        const n = d.perks.filter((p) => p.branch === b.id).length;
        const item = listItem(`@tree:${b.id}`, b.hidden ? `${b.name} (hidden)` : b.name, b.hidden ? `${n} boss-bonus perks` : `${n} perks${shapeNotes(d, b.id).length ? ' · not a diamond' : ''}`, b.color);
        item.classList.toggle('on', branchOf === b.id && !picked.perks.startsWith('@boon:'));
        listEl.append(item);
      }
      listEl.append(head('Boss bonuses'));
      for (const b of d.boons) listEl.append(listItem(`@boon:${b.id}`, b.name, b.effects.map((e) => (e.kind === 'stat' ? e.stat : e.kind === 'perk' ? e.perk : 'lightning')).join(' · '), '#ff5a3c'));
      listEl.append(smallBtn('+ New boss bonus', () => {
        const boon = newBoon(d);
        d.boons.push(boon);
        picked.perks = `@boon:${boon.id}`;
        touched(true);
        renderForm();
      }));
    }
  };

  // ---------- Forms ----------

  const renderGunForm = () => {
    const d = draft('guns');
    if (picked.guns === '@armory') {
      const u = d.upgrades;
      formEl.append(
        section(
          'Upgrades',
          grid(
            field('Damage per level', numInput(u.damagePer, (v) => { u.damagePer = v; touched(); }), '0.02 = +2% a level'),
            field('Fire rate per level', numInput(u.ratePer, (v) => { u.ratePer = v; touched(); }), '0.004 = 0.4% faster a level'),
            field('Special every', numInput(u.specialEvery, (v) => { u.specialEvery = Math.max(1, Math.round(v)); touched(); }, '1'), 'Levels between special boosts'),
            field('Damage per star', numInput(u.starDamage, (v) => { u.starDamage = v; touched(); }), 'Each star past the first; also +1 special'),
            field('Paid gun price scale', numInput(u.paidScale, (v) => { u.paidScale = v; touched(); }), 'Levels on bought guns cost this much more'),
          ),
          field('Level caps at 1, 2, 3 stars', textInput(u.caps.join(', '), (v) => {
            u.caps = v.split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
            touched();
          }), 'Three rising numbers, e.g. 100, 150, 200'),
          field('Modules for 2 and 3 stars', textInput(u.starModules.join(', '), (v) => {
            u.starModules = v.split(/[,\s]+/).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
            touched();
          }), 'Two numbers'),
          grid(
            field('Level cost: base', numInput(u.cost.base, (v) => { u.cost.base = v; touched(); })),
            field('Level cost: × level', numInput(u.cost.per, (v) => { u.cost.per = v; touched(); })),
            field('Level cost: × level²', numInput(u.cost.sq, (v) => { u.cost.sq = v; touched(); })),
          ),
        ),
        section(
          'Rewards',
          grid(
            field('Level clear bonus', numInput(d.clearBonus, (v) => { d.clearBonus = v; touched(); }, '1'), 'Cash for clearing the last stage'),
            field('Modules per clear', numInput(d.modules.clear, (v) => { d.modules.clear = Math.max(0, Math.round(v)); touched(); }, '1')),
            field('Modules per boss', numInput(d.modules.boss, (v) => { d.modules.boss = Math.max(0, Math.round(v)); touched(); }, '1')),
            field('Elite module chance', numInput(d.modules.eliteChance, (v) => { d.modules.eliteChance = v; touched(); }), '0.35 = 35%'),
          ),
        ),
      );
      return;
    }
    const gun = d.guns.find((g) => g.id === picked.guns);
    if (!gun) return;
    const preview = document.createElement('div');
    preview.className = 'ge-preview';
    const showPreview = () => {
      const s = { ...gun.stats };
      const dps = (s.damage * s.pellets) / s.interval;
      const cycle = s.clip > 0 ? s.clip * s.interval + s.reload : 0;
      const held = cycle ? (s.damage * s.pellets * s.clip) / cycle : dps;
      preview.textContent = `${s.pellets > 1 ? `${s.pellets} × ` : ''}${s.damage} damage every ${s.interval}s = ${dps.toFixed(1)} damage/s, ${held.toFixed(1)} counting reloads, if every bullet lands`;
    };
    showPreview();
    const statFields = GUN_STAT_KEYS.map((k) =>
      field(k, numInput(gun.stats[k], (v) => { gun.stats[k] = v; showPreview(); touched(); }), GUN_HINTS[k]),
    );
    formEl.append(
      section(
        'Gun',
        grid(
          field('Id', textInput(gun.id, (v) => {
            if (armory.equipped === gun.id) armory.equipped = v;
            gun.id = v;
            picked.guns = v;
            touched(true);
          }), 'Saves and the armory refer to this'),
          field('Name', textInput(gun.name, (v) => { gun.name = v; touched(true); })),
          field('Price', numInput(gun.price, (v) => { gun.price = v; touched(true); }, '1'), '0 = everyone starts with it'),
          field('Icon', textInput(gun.icon, (v) => { gun.icon = v; touched(); }), 'Image path, e.g. /assets/guns/ar.png'),
        ),
        field('Blurb', textInput(gun.blurb, (v) => { gun.blurb = v; touched(); }, true)),
      ),
      section('Stats', preview, grid(...statFields)),
      section(
        'Its own upgrade',
        grid(
          field('Name', textInput(gun.special.name, (v) => { gun.special.name = v; touched(); })),
          field('Description', textInput(gun.special.desc, (v) => { gun.special.desc = v; touched(); })),
          field('Stat', select(GUN_STAT_KEYS.map((k) => [k, k]), gun.special.stat, (v) => { gun.special.stat = v as keyof GunStats; touched(); })),
          field('Per level', numInput(gun.special.per, (v) => { gun.special.per = v; touched(); }), 'Added to the stat each level'),
        ),
      ),
      section('', smallBtn('Delete this gun', () => {
        if (!window.confirm(`Delete ${gun.name}?`)) return;
        d.guns.splice(d.guns.indexOf(gun), 1);
        picked.guns = d.guns[0]?.id ?? '@armory';
        touched(true);
        renderForm();
      }, 'danger')),
    );
  };

  const renderZombieForm = () => {
    const d = draft('zombies');
    if (picked.zombies === '@scaling') {
      const s = d.scaling;
      const f = (key: keyof typeof s, label: string, hint: string) => field(label, numInput(s[key], (v) => { s[key] = v; touched(); }), hint);
      formEl.append(
        section(
          'Health over a run',
          grid(
            f('hpBase', 'Health multiplier', 'Every zombie\'s health × this'),
            f('hpDoubleSecs', 'Health doubles after', 'Seconds; health grows by its base every this long'),
            f('lateStart', 'Late game from', 'Seconds; past this both grow faster'),
            f('lateHpPerSec', 'Late health growth', 'Extra share per second past late start'),
            f('bossHp', 'Boss health ×', 'On top of the rest'),
          ),
        ),
      );
      return;
    }
    const k = d.kinds.find((x) => x.id === picked.zombies);
    if (!k) return;
    const preview = document.createElement('div');
    preview.className = 'ge-preview';
    const showPreview = () => {
      const s = d.scaling;
      const at = (t: number) => k.hp * s.hpBase * (1 + t / s.hpDoubleSecs) * (1 + Math.max(0, t - s.lateStart) * s.lateHpPerSec) * (k.id === 'boss' ? s.bossHp : 1);
      const ar = gunStats(armory.equipped, gearOf(armory, armory.equipped));
      const hits = (t: number) => Math.ceil(at(t) / ar.damage);
      preview.textContent = `Health ${at(0).toFixed(1)} at the start, ${at(360).toFixed(1)} at 6:00, ${at(720).toFixed(1)} at 12:00 · ${hits(0)} / ${hits(360)} / ${hits(720)} hits from your equipped gun`;
    };
    showPreview();
    const fields = ZOMBIE_FIELDS.map(([key, label, hint]) =>
      field(label, numInput(k[key] as number, (v) => { (k[key] as number) = v; showPreview(); touched(key === 'hp' || key === 'speed'); }), hint),
    );
    const trickleOn = check(!!k.trickle, (on) => {
      if (on) k.trickle = { after: 30, share: 0.2 };
      else delete k.trickle;
      touched();
      renderForm();
    });
    const extra: HTMLElement[] = [];
    if (k.abilityCd !== undefined) extra.push(field('Ability every', numInput(k.abilityCd, (v) => { k.abilityCd = v; touched(); }), 'Seconds between special moves'));
    formEl.append(
      section(
        k.name,
        grid(
          field('Name', textInput(k.name, (v) => { k.name = v; touched(true); })),
          field('Body colour', colorInput(k.color, (v) => { k.color = v; touched(true); }), 'Used when no sprite is loaded'),
          field('Skin colour', colorInput(k.skin, (v) => { k.skin = v; touched(); })),
          field('Looks', textInput(k.looks, (v) => { k.looks = v; touched(); }), 'Pattern over zombie pack sprite names'),
        ),
      ),
      section('Stats', preview, grid(...fields, ...extra)),
      k.id === 'walker'
        ? section('Spawning', Object.assign(document.createElement('p'), { className: 'ge-note', textContent: 'Walkers fill every steady spawn the other kinds don\'t take.' }))
        : section(
            'Spawning',
            field('Joins the steady spawns', trickleOn),
            ...(k.trickle
              ? [grid(
                  field('From', numInput(k.trickle.after, (v) => { k.trickle!.after = v; touched(); }), 'Seconds into a run'),
                  field('Share', numInput(k.trickle.share, (v) => { k.trickle!.share = v; touched(); }), '0..1 of steady spawns'),
                )]
              : [Object.assign(document.createElement('p'), { className: 'ge-note', textContent: k.id === 'elite' || k.id === 'boss' ? 'Comes from stages, not the steady spawns.' : 'Off: only stages bring this kind.' })]),
          ),
    );
  };

  const renderPerkForm = () => {
    const d = draft('perks');
    if (picked.perks === '@branches') {
      const rows = d.branches.map((b) =>
        grid(
          field('Id', Object.assign(document.createElement('input'), { value: b.id, disabled: true })),
          field('Name', textInput(b.name, (v) => { b.name = v; touched(true); })),
          field('Colour', colorInput(b.color, (v) => { b.color = v; touched(true); })),
          field('Hidden', check(!!b.hidden, (v) => { if (v) b.hidden = true; else delete b.hidden; touched(true); }), 'Never offered; for boss-bonus perks'),
        ),
      );
      formEl.append(
        section('Level-ups', grid(field('Choices offered', numInput(d.offer.choices, (v) => { d.offer.choices = Math.max(1, Math.round(v)); touched(); }, '1'), 'Before the Wide options perk'))),
        section('Branches', ...rows),
      );
      return;
    }
    const ctx: PerkPageCtx = {
      d,
      touched,
      go: (key) => {
        picked.perks = key;
        renderList();
        renderForm();
      },
    };
    if (picked.perks.startsWith('@boon:')) {
      renderBoonPage(formEl, ctx, picked.perks.slice(6));
      return;
    }
    const branch = picked.perks.startsWith('@tree:') ? picked.perks.slice(6) : d.perks.find((p) => p.id === picked.perks)?.branch;
    if (!branch) return;
    renderTreePage(formEl, ctx, branch, picked.perks);
  };

  const renderForm = () => {
    formEl.replaceChildren();
    formEl.scrollTop = 0;
    if (tab === 'guns') renderGunForm();
    else if (tab === 'zombies') renderZombieForm();
    else renderPerkForm();
  };

  const render = () => {
    renderTabs();
    renderActions();
    renderList();
    renderForm();
  };

  return {
    open: () => {
      root.hidden = false;
      render();
    },
  };
}

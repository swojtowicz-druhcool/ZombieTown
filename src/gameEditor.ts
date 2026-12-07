// The game editor: guns, zombies and perks as forms over data/*.json. Edits stay in a draft
// until saved; saving checks the draft, applies it to the running game and writes the file
// through the server.
import { armory, gearOf, gunStats } from './armory';
import { checkDefs, DEFAULTS, defs, GUN_STAT_KEYS, perkText, saveDefs, setDefs, type DefName, type Defs, type GunDef, type GunStats, type PerkDef, type ZombieDef } from './defs';
import { perkIcons } from './icons';
import { pathTo, renderTree } from './perkTree';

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

type Field = HTMLElement;

function field(label: string, input: HTMLElement, hint = ''): Field {
  const wrap = document.createElement('label');
  wrap.className = 'ge-field';
  const l = document.createElement('span');
  l.className = 'ge-label';
  l.textContent = label;
  wrap.append(l, input);
  if (hint) {
    const h = document.createElement('small');
    h.textContent = hint;
    wrap.append(h);
  }
  return wrap;
}

function numInput(value: number, set: (v: number) => void, step = 'any'): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'number';
  el.step = step;
  el.value = String(value);
  el.addEventListener('input', () => {
    const v = Number(el.value);
    if (el.value !== '' && Number.isFinite(v)) set(v);
  });
  return el;
}

function textInput(value: string, set: (v: string) => void, multi = false): HTMLInputElement | HTMLTextAreaElement {
  const el = document.createElement(multi ? 'textarea' : 'input');
  el.value = value;
  el.addEventListener('input', () => set(el.value));
  return el;
}

function colorInput(value: string, set: (v: string) => void): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'color';
  el.value = /^#[0-9a-f]{6}$/i.test(value) ? value : '#888888';
  el.addEventListener('input', () => set(el.value));
  return el;
}

function select(options: [string, string][], value: string, set: (v: string) => void): HTMLSelectElement {
  const el = document.createElement('select');
  for (const [v, label] of options) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    el.append(o);
  }
  el.value = value;
  el.addEventListener('change', () => set(el.value));
  return el;
}

function check(value: boolean, set: (v: boolean) => void): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'checkbox';
  el.checked = value;
  el.addEventListener('change', () => set(el.checked));
  return el;
}

function section(title: string, ...fields: HTMLElement[]): HTMLElement {
  const s = document.createElement('fieldset');
  s.className = 'ge-section';
  const legend = document.createElement('legend');
  legend.textContent = title;
  s.append(legend, ...fields);
  return s;
}

function grid(...fields: HTMLElement[]): HTMLElement {
  const g = document.createElement('div');
  g.className = 'ge-grid';
  g.append(...fields);
  return g;
}

function smallBtn(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ge-small ${cls}`.trim();
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

function uniqueId(base: string, taken: string[]): string {
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}${i}`;
  return id;
}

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
      if (!picked.perks) picked.perks = d.perks[0]?.id ?? '@branches';
      listEl.append(listItem('@branches', 'Branches & offers', 'Names, colours, choices per level-up'));
      for (const b of d.branches) {
        const h = document.createElement('div');
        h.className = 'ge-group';
        h.style.setProperty('--c', b.color);
        h.textContent = b.name;
        listEl.append(h);
        for (const p of d.perks.filter((x) => x.branch === b.id).sort((x, y) => x.tier - y.tier)) {
          listEl.append(listItem(p.id, p.name, `tier ${p.tier}${p.trunk ? ' · trunk' : p.capstone ? ' · capstone' : ''}`, b.color));
        }
      }
      listEl.append(smallBtn('+ New perk', () => {
        const perk: PerkDef = {
          id: uniqueId('perk', d.perks.map((p) => p.id)),
          name: 'New perk',
          branch: d.perks.find((p) => p.id === picked.perks)?.branch ?? d.branches[0]?.id ?? 'fire',
          tier: 1,
          icon: 'bolt',
          max: 1,
          desc: 'Describe it here',
          values: {},
        };
        d.perks.push(perk);
        picked.perks = perk.id;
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
        ),
      );
      formEl.append(
        section('Level-ups', grid(field('Choices offered', numInput(d.offer.choices, (v) => { d.offer.choices = Math.max(1, Math.round(v)); touched(); }, '1'), 'Before the Wide options perk'))),
        section('Branches', ...rows),
      );
      return;
    }
    const perk = d.perks.find((p) => p.id === picked.perks);
    if (!perk) return;
    const branch = d.branches.find((b) => b.id === perk.branch);
    const descOut = document.createElement('div');
    descOut.className = 'ge-preview';
    const showDesc = () => {
      descOut.textContent = `Card text: ${perkText(perk)}`;
    };
    showDesc();

    // Values the effect reads.
    const values = document.createElement('div');
    values.className = 'ge-rows';
    const renderValues = () => {
      values.replaceChildren();
      for (const key of Object.keys(perk.values)) {
        const row = document.createElement('div');
        row.className = 'ge-row';
        const name = document.createElement('code');
        name.textContent = key;
        row.append(
          name,
          numInput(perk.values[key]!, (v) => { perk.values[key] = v; showDesc(); touched(); }),
          smallBtn('×', () => { delete perk.values[key]; renderValues(); showDesc(); touched(); }, 'ghost'),
        );
        values.append(row);
      }
      const add = smallBtn('+ Value', () => {
        const key = window.prompt('Value name (letters only). The game code must read it to have an effect.');
        if (!key || !/^\w+$/.test(key)) return;
        perk.values[key] = 0;
        renderValues();
        touched();
      }, 'ghost');
      values.append(add);
    };
    renderValues();

    // Requirements.
    const reqs = document.createElement('div');
    reqs.className = 'ge-rows';
    const renderReqs = () => {
      reqs.replaceChildren();
      perk.req ??= [];
      perk.req.forEach((r, i) => {
        const row = document.createElement('div');
        row.className = 'ge-row';
        row.append(
          select(d.perks.filter((p) => p.id !== perk.id).map((p) => [p.id, `${p.name} (${d.branches.find((b) => b.id === p.branch)?.name ?? p.branch})`]), r[0], (v) => { r[0] = v; touched(); renderPreviewTree(); }),
          numInput(r[1], (v) => { r[1] = Math.max(1, Math.round(v)); touched(); }, '1'),
          smallBtn('×', () => { perk.req!.splice(i, 1); renderReqs(); touched(); renderPreviewTree(); }, 'ghost'),
        );
        reqs.append(row);
      });
      reqs.append(smallBtn('+ Requirement', () => {
        const other = d.perks.find((p) => p.id !== perk.id);
        if (!other) return;
        perk.req!.push([other.id, 1]);
        renderReqs();
        touched();
        renderPreviewTree();
      }, 'ghost'));
    };
    renderReqs();

    // Icon picker.
    const icons = document.createElement('div');
    icons.className = 'ge-icons';
    for (const [name, svg] of Object.entries(perkIcons)) {
      const b = document.createElement('button');
      b.type = 'button';
      b.title = name;
      b.innerHTML = svg;
      b.classList.toggle('on', perk.icon === name);
      b.addEventListener('click', () => {
        perk.icon = name;
        icons.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        touched();
        renderPreviewTree();
      });
      icons.append(b);
    }

    // The branch, live from the draft.
    const tree = document.createElement('div');
    const renderPreviewTree = () => {
      renderTree(tree, perk.branch, {
        list: d.perks,
        color: d.branches.find((b) => b.id === perk.branch)?.color,
        focus: perk.id,
        path: pathTo(perk.id, d.perks),
        onPick: (p) => {
          picked.perks = p.id;
          renderList();
          renderForm();
        },
      });
    };

    formEl.append(
      section(
        'Perk',
        grid(
          field('Id', textInput(perk.id, (v) => {
            for (const p of d.perks) for (const r of p.req ?? []) if (r[0] === perk.id) r[0] = v;
            perk.id = v;
            picked.perks = v;
            touched(true);
          }), 'The game code finds effects by id'),
          field('Name', textInput(perk.name, (v) => { perk.name = v; touched(true); })),
          field('Branch', select(d.branches.map((b) => [b.id, b.name]), perk.branch, (v) => { perk.branch = v; touched(true); renderForm(); })),
          field('Tier', numInput(perk.tier, (v) => { perk.tier = Math.max(1, Math.round(v)); touched(true); renderPreviewTree(); }, '1'), 'Row in the tree'),
          field('Max ranks', numInput(perk.max, (v) => { perk.max = Math.max(0, Math.round(v)); touched(); }, '1'), '0 = no cap'),
          field('Player level', numInput(perk.level ?? 0, (v) => { if (v > 0) perk.level = Math.round(v); else delete perk.level; touched(); }, '1'), 'Needed before it is offered; 0 = any'),
          field('Capstone', check(!!perk.capstone, (v) => { if (v) perk.capstone = true; else delete perk.capstone; touched(true); renderPreviewTree(); })),
          field('Trunk', check(!!perk.trunk, (v) => { if (v) perk.trunk = true; else delete perk.trunk; touched(true); renderPreviewTree(); }), 'Never offered at level-ups; only a relic from an elite or boss grants it'),
        ),
        field('Description', textInput(perk.desc, (v) => { perk.desc = v; showDesc(); touched(); }, true), '{name} shows a value, {name%} shows it as a percent'),
        descOut,
      ),
      section('Values', Object.assign(document.createElement('p'), { className: 'ge-note', textContent: 'Numbers the effect uses. Changing them changes the game; new names do nothing until code reads them.' }), values),
      section('Requirements', reqs),
      section('Icon', icons),
      section(`${branch?.name ?? perk.branch} branch`, tree),
      section('', smallBtn('Delete this perk', () => {
        if (!window.confirm(`Delete ${perk.name}? Perks that need it lose that requirement.`)) return;
        for (const p of d.perks) if (p.req) p.req = p.req.filter((r) => r[0] !== perk.id);
        d.perks.splice(d.perks.indexOf(perk), 1);
        picked.perks = d.perks[0]?.id ?? '@branches';
        touched(true);
        renderForm();
      }, 'danger')),
    );
    renderPreviewTree();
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

// Dev stats and the desktop dev sidebars. On a wide window the game keeps its phone-shaped
// frame in the middle and the spare space either side holds the developer tools (left) and live
// stats (right). On a narrow window the same stats print in the small overlay inside the frame.
import { armory, gearOf, gunDef, guns } from './armory';
import { BASE_RANGE, BASE_SPEED, STAGE_LEN, type Game } from './game';
import { worldToScreen, type View } from './iso';
import { BRANCHES, PERK, PERKS, pv } from './perks';

/** A label, a value, and optionally a 0-1 share drawn as a bar. */
export type StatRow = [label: string, value: string, bar?: number];
export interface StatSection {
  title: string;
  rows: StatRow[];
}

/** The desktop layout: wide enough, in landscape, for panels beside the frame. */
export const WIDE_QUERY = '(min-width: 900px) and (orientation: landscape)';

const n1 = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1));
const n2 = (v: number) => v.toFixed(2);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const fmtTime = (secs: number): string => {
  const t = Math.max(0, Math.floor(secs));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Every dev stat for the run, grouped. */
export function statSections(game: Game, view: View, fps: number): StatSection[] {
  const gs = game.gs;
  const gear = gearOf(armory, game.gun);
  const m = game.meter;
  const secs = Math.max(game.time, 1);
  const mins = secs / 60;

  // What the gun should do on paper, with perks: per pellet, crits, fire rate and reloads.
  const critChance = Math.min(1, pv('crit', 'chance') * game.rank('crit') + gs.crit);
  const doom = game.rank('doom') ? pv('doom', 'mult') : 1;
  const perPellet = game.bulletDamage * gs.damage * doom;
  const perShot = perPellet * game.shots * (1 + critChance);
  const rate = 1 / game.fireInterval;
  const clip = game.clipSize;
  const reload = clip ? game.reloadTime : 0;
  const sustained = clip ? clip / (clip * game.fireInterval + reload) : rate;
  const pierce = pv('pierce', 'per') * game.rank('pierce') + gs.pierce;

  const weapon: StatRow[] = [
    ['gun', `${gunDef(game.gun).name}${game.gun !== armory.equipped ? ' (swapped)' : ''}`],
    ['gear', `lv ${gear.level} · ${'★'.repeat(gear.stars)}`],
    ['dmg / pellet', `${n2(perPellet)}  (gun ${n2(gs.damage)} × perks ${n2(game.bulletDamage)}${doom !== 1 ? ` × doom ${n2(doom)}` : ''})`],
    ['pellets / shot', `${game.shots}${game.shots !== gs.pellets ? ` (gun ${gs.pellets})` : ''}`],
    ['crit chance', `${pct(critChance)} · ×2 dmg`],
    ['fire rate', `${n2(rate)}/s · every ${n2(game.fireInterval)}s (gun ${n2(gs.interval)}s)`],
    ['clip', clip ? `${clip} rounds · ${n2(reload)}s reload` : 'never reloads'],
    ['sustained rate', `${n2(sustained)} shots/s`],
    ['burst DPS', n1(perShot * rate)],
    ['sustained DPS', n1(perShot * sustained)],
    ['pierce', n1(pierce)],
    ['range', `${n2(game.range / BASE_RANGE)}× base`],
    ['bullet speed', `${n2(gs.speed)}× base`],
    ['knockback', n2(gs.push + pv('stop', 'push') * game.rank('stop'))],
  ];

  const lately = m.lately(game.time);
  const dealt = Object.entries(m.dmgBy)
    .filter(([src]) => src !== 'cheat')
    .sort((a, b) => b[1] - a[1]);
  const total = dealt.reduce((a, [, v]) => a + v, 0);
  const output: StatRow[] = [
    ['DPS (last 5s)', n1(lately.dps)],
    ['DPS (run)', n1(total / secs)],
    ['damage', n1(total)],
    ['shots fired', `${m.shots.toLocaleString()} · ${n1(m.shots / secs)}/s`],
    ['crits', m.shots ? `${m.crits.toLocaleString()} · ${pct(m.crits / m.shots)}` : '-'],
    ['kills', `${game.kills} · ${n1(game.kills / mins)}/min`],
  ];
  for (const [src, v] of dealt) output.push([`· ${src}`, `${n1(v)} · ${pct(total ? v / total : 0)} · ${n1(v / secs)}/s`, total ? v / total : 0]);

  const survival: StatRow[] = [
    ['hearts', `${game.hp} / ${game.maxHp}`],
    ['heal (last 5s)', `${n2(lately.hps)}/s`],
    ['heal (run)', `${n2(m.healed / secs)}/s · ${n1(m.healed / mins)}/min`],
    ['healed', `${m.healed} hearts`],
    ['hits taken', `${m.lost} hearts · ${n1(m.lost / mins)}/min`],
    ['net', `${m.healed - m.lost >= 0 ? '+' : ''}${m.healed - m.lost} hearts`],
    ['move speed', `${n2(game.speed / BASE_SPEED)}× base`],
    ['magnet', `${Math.round(game.magnet)} reach · ${Math.round(game.pickup)} grab`],
  ];

  const perks: StatRow[] = PERKS.filter((p) => game.rank(p.id) > 0).map((p) => [
    p.name,
    `${game.rank(p.id)}${Number.isFinite(p.max) ? ` / ${p.max}` : ''} · ${BRANCHES[p.branch]?.name ?? p.branch}`,
  ]);
  if (!perks.length) perks.push(['none yet', '']);
  for (const b of game.boons) perks.push([`boon: ${b.name}`, '']);

  let onScreen = 0;
  for (const z of game.zombies) {
    const p = worldToScreen(z.gx, z.gy, game.cam, view);
    if (p.x > -40 && p.x < view.w + 40 && p.y > -60 && p.y < view.h + 40) onScreen++;
  }
  const kinds: Record<string, number> = {};
  for (const z of game.zombies) kinds[z.kind] = (kinds[z.kind] ?? 0) + 1;
  const st = game.stageInfo;
  const run: StatRow[] = [
    ['stage', `${game.stage + 1} ${st.type}${game.endless ? ' (endless)' : ''} · ${fmtTime(game.stageT)} / ${fmtTime(STAGE_LEN)}`],
    ['run time', fmtTime(game.time)],
    ['zombies', `${game.zombies.length} alive · ${onScreen} on screen · peak ${game.peakZombies}`],
    ['mix', Object.entries(kinds).map(([k, v]) => `${v}${k[0]}`).join(' ') || '-'],
  ];
  if (st.type === 'horde') run.push(['wave left', String(game.waveLeft)]);
  for (const z of game.bigOnes.slice(0, 3)) run.push([`${z.kind} hp`, `${Math.ceil(z.hp)} / ${Math.ceil(z.maxHp)}`]);
  run.push(
    ['level', `${game.level} · xp ${Math.round(game.xpGained)} (${(game.xpGained / mins).toFixed(0)}/min)`],
    ['cash', `+${game.cashEarned} run · ${armory.cash} bank`],
    ['entities', `${game.bullets.length} bullets · ${game.gems.length} gems`],
    ['fps', fps.toFixed(0)],
  );
  const flags = [game.dev.god && 'GOD', game.dev.oneShot && 'ONE-SHOT', game.dev.xpMul > 1 && `XP×${game.dev.xpMul}`].filter(Boolean);
  if (flags.length) run.push(['cheats', flags.join(' ')]);

  return [
    { title: 'Weapon', rows: weapon },
    { title: 'Damage output', rows: output },
    { title: 'Survival', rows: survival },
    { title: 'Perks', rows: perks },
    { title: 'Run', rows: run },
  ];
}

/** The sections as plain text, for the small overlay inside the frame. */
export function statText(sections: StatSection[]): string {
  return sections
    .map((s) => [`— ${s.title}`, ...s.rows.map(([k, v]) => `${k.padEnd(14)} ${v}`)].join('\n'))
    .join('\n');
}

/** The sections as HTML rows, for the sidebar. */
export function renderStats(host: HTMLElement, sections: StatSection[]): void {
  host.replaceChildren(
    ...sections.map((s) => {
      const sec = document.createElement('section');
      sec.className = 'ds-sec';
      const h = document.createElement('h5');
      h.textContent = s.title;
      sec.append(h);
      for (const [k, v, bar] of s.rows) {
        const row = document.createElement('div');
        row.className = 'ds-row';
        const a = document.createElement('span');
        a.textContent = k;
        const b = document.createElement('b');
        b.textContent = v;
        row.append(a, b);
        if (bar !== undefined) {
          const i = document.createElement('i');
          i.style.setProperty('--w', `${Math.round(bar * 100)}%`);
          row.append(i);
        }
        sec.append(row);
      }
      return sec;
    }),
  );
}

/** Weapon buttons and the perk list for the dev panel; the guns and perks are data, so fill late. */
export function fillDevPicks(dev: HTMLElement, game: Game): void {
  const gunsBox = dev.querySelector('.dev-guns') as HTMLElement;
  gunsBox.replaceChildren(
    ...guns().map((g) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.dataset.gun = g.id;
      b.textContent = g.name;
      return b;
    }),
  );
  markGun(dev, game);
  const sel = dev.querySelector('select[name=perk]') as HTMLSelectElement;
  const keep = sel.value;
  sel.replaceChildren(
    ...PERKS.map((p) => {
      const o = document.createElement('option');
      o.value = p.id;
      o.textContent = `${p.name} (${BRANCHES[p.branch]?.name ?? p.branch})`;
      return o;
    }),
  );
  if (keep && PERK[keep]) sel.value = keep;
}

/** Light up the gun this run is using. */
export function markGun(dev: HTMLElement, game: Game): void {
  dev.querySelectorAll<HTMLButtonElement>('.dev-guns [data-gun]').forEach((b) => {
    b.classList.toggle('on', b.dataset.gun === game.gun);
  });
}

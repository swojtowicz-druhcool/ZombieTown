// The title screen's parts: the stage select (level card, stage timeline, milestone rewards) and
// the slide-up sheets the bottom bar opens.
import { fmt } from './armoryPanel';
import { STAGE_LEN, STAGES } from './game';
import { icon, perkIcons } from './icons';
import type { LevelInfo } from './levels';
import { claim, MILESTONES, milestoneState, progressOf, rewardFor, unclaimed, unlocked, type Reward } from './progress';
import { chime } from './sound';

const RUN_LEN = STAGES.length * STAGE_LEN;

export const fmtClock = (secs: number): string => {
  const t = Math.max(0, Math.floor(secs));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

/** Icon and line for a reward. */
function rewardBits(r: Reward): { ico: string; text: string; cls: string }[] {
  const out: { ico: string; text: string; cls: string }[] = [];
  if (r.cash) out.push({ ico: perkIcons.coin!, text: fmt(r.cash), cls: 'cash' });
  if (r.xp) out.push({ ico: perkIcons.gem!, text: `${fmt(r.xp)} xp`, cls: 'xpb' });
  if (r.modules) out.push({ ico: perkIcons.module!, text: `×${r.modules}`, cls: 'mods' });
  return out;
}

const STAGE_ICON: Record<string, string> = {
  assault: perkIcons.skull!,
  horde: perkIcons.ring!,
  elite: perkIcons.ghost!,
  boss: perkIcons.crown!,
  onslaught: perkIcons.burst!,
};

export interface StageSelect {
  render(levels: LevelInfo[], currentId?: string): void;
  /** The level the card shows, if it can be played. */
  selected(): LevelInfo | null;
}

export function mountStageSelect(host: HTMLElement, opts: { onClaim: () => void; onPick: () => void }): StageSelect {
  let levels: LevelInfo[] = [];
  let index = 0;
  host.classList.add('stage-sel');

  const ids = () => levels.map((l) => l.id);

  const draw = () => {
    host.replaceChildren();
    const level = levels[index];
    if (!level) {
      const empty = document.createElement('p');
      empty.className = 'note';
      empty.textContent = 'No levels yet.';
      host.append(empty);
      return;
    }
    const open = unlocked(ids(), index);
    const prog = progressOf(level.id);

    // The level card, with arrows to page between levels.
    const card = document.createElement('div');
    card.className = `ss-card${open ? '' : ' locked'}`;
    card.dataset.index = String(index % 4);
    const arrow = (dir: -1 | 1) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ss-arrow ${dir < 0 ? 'prev' : 'next'}`;
      b.innerHTML = dir < 0 ? icon.left : icon.right;
      b.setAttribute('aria-label', dir < 0 ? 'Previous level' : 'Next level');
      b.disabled = index + dir < 0 || index + dir >= levels.length;
      b.addEventListener('click', () => {
        index += dir;
        draw();
        opts.onPick();
      });
      // A dot shows rewards waiting on that side.
      const waiting = levels.some((l, i) => (dir < 0 ? i < index : i > index) && unclaimed(l.id) > 0);
      if (waiting) b.classList.add('waiting');
      return b;
    };
    const body = document.createElement('div');
    body.className = 'ss-body';
    const num = document.createElement('small');
    num.className = 'ss-num';
    num.textContent = `Level ${index + 1}`;
    const title = document.createElement('h2');
    title.className = 'ss-title';
    title.textContent = level.title;
    const best = document.createElement('p');
    best.className = 'ss-best';
    if (!open) best.innerHTML = `${icon.lock}<span>Clear ${levels[index - 1]?.title ?? 'the last level'} to unlock</span>`;
    else if (prog.best >= RUN_LEN) best.innerHTML = `${icon.check}<span>Cleared · best ${fmtClock(prog.best)}</span>`;
    else if (prog.best > 0) best.innerHTML = `${icon.clock}<span>Best ${fmtClock(prog.best)} of ${fmtClock(RUN_LEN)}</span>`;
    else best.innerHTML = `${icon.clock}<span>Survive ${fmtClock(RUN_LEN)} to clear</span>`;
    body.append(num, title, best);
    card.append(arrow(-1), body, arrow(1));

    // The run's six stages, filled to the best time, with the milestones marked.
    const track = document.createElement('div');
    track.className = 'ss-track';
    const stages = document.createElement('div');
    stages.className = 'ss-stages';
    STAGES.forEach((st, i) => {
      const seg = document.createElement('span');
      seg.className = 'ss-seg';
      seg.dataset.type = st.type;
      seg.title = `${fmtClock(i * STAGE_LEN)} · ${st.name}`;
      seg.innerHTML = `${STAGE_ICON[st.type] ?? ''}<small>${st.tag}</small>`;
      stages.append(seg);
    });
    const bar = document.createElement('div');
    bar.className = 'ss-bar';
    bar.innerHTML = `<i style="width:${Math.min(100, (100 * prog.best) / RUN_LEN)}%"></i>`;
    for (const m of MILESTONES) {
      const tick = document.createElement('b');
      tick.style.left = `${(100 * m.at) / RUN_LEN}%`;
      tick.classList.toggle('hit', prog.best >= m.at);
      bar.append(tick);
    }
    track.append(stages, bar);

    // Milestone rewards: tap one that's ready to claim it.
    const rewards = document.createElement('div');
    rewards.className = 'ss-rewards';
    MILESTONES.forEach((m, i) => {
      const state = open ? milestoneState(level.id, i) : 'locked';
      const r = rewardFor(index, i);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `reward ${state}`;
      cell.disabled = state !== 'ready';
      cell.title = `${m.label}${state === 'claimed' ? ' · claimed' : state === 'ready' ? ' · tap to claim' : ''}`;
      const when = document.createElement('small');
      when.className = 'when';
      when.textContent = i === MILESTONES.length - 1 ? 'Clear' : fmtClock(m.at);
      const gift = document.createElement('span');
      gift.className = 'gift';
      gift.innerHTML = state === 'claimed' ? icon.check : state === 'ready' ? icon.gift : icon.lock;
      const what = document.createElement('span');
      what.className = 'what';
      for (const bit of rewardBits(r)) {
        const b = document.createElement('span');
        b.className = bit.cls;
        b.innerHTML = `${bit.ico}<b>${bit.text}</b>`;
        what.append(b);
      }
      const cta = document.createElement('em');
      cta.textContent = state === 'ready' ? 'Claim' : state === 'claimed' ? 'Claimed' : 'Survive';
      cell.append(when, gift, what, cta);
      cell.addEventListener('click', () => {
        if (!claim(level.id, index, i)) return;
        chime();
        cell.classList.add('popping');
        setTimeout(() => {
          draw();
          opts.onClaim();
        }, 380);
      });
      rewards.append(cell);
    });

    const dots = document.createElement('div');
    dots.className = 'ss-dots';
    if (levels.length > 1) {
      levels.forEach((_, i) => {
        const d = document.createElement('i');
        if (i === index) d.className = 'on';
        dots.append(d);
      });
    }

    host.append(card, track, rewards, dots);
  };

  return {
    render(next, currentId) {
      levels = next;
      const at = currentId ? levels.findIndex((l) => l.id === currentId) : -1;
      if (at >= 0) index = at;
      else {
        // Start on the furthest open level.
        index = 0;
        while (index + 1 < levels.length && unlocked(ids(), index + 1)) index++;
      }
      index = Math.max(0, Math.min(levels.length - 1, index));
      draw();
    },
    selected() {
      const level = levels[index];
      return level && unlocked(ids(), index) ? level : null;
    },
  };
}

export interface Sheet {
  el: HTMLElement;
  body: HTMLElement;
  open(): void;
  close(): void;
}

/** A panel that slides up over the menu, with a title and a close button. */
export function makeSheet(name: string, title: string, svg: string, onClose?: () => void): Sheet {
  const el = document.createElement('div');
  el.className = 'sheet';
  el.dataset.sheet = name;
  el.hidden = true;
  const card = document.createElement('div');
  card.className = 'sheet-card';
  const head = document.createElement('header');
  head.innerHTML = `<h2>${svg}<span></span></h2>`;
  (head.querySelector('span') as HTMLElement).textContent = title;
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sheet-close';
  close.innerHTML = icon.close;
  close.setAttribute('aria-label', 'Close');
  head.append(close);
  const body = document.createElement('div');
  body.className = 'sheet-body';
  card.append(head, body);
  el.append(card);
  const sheet: Sheet = {
    el,
    body,
    open() {
      el.hidden = false;
      void el.offsetWidth;
      el.classList.add('on');
    },
    close() {
      el.classList.remove('on');
      setTimeout(() => {
        if (!el.classList.contains('on')) el.hidden = true;
      }, 220);
      onClose?.();
    },
  };
  close.addEventListener('click', () => sheet.close());
  el.addEventListener('click', (ev) => {
    if (ev.target === el) sheet.close();
  });
  return sheet;
}

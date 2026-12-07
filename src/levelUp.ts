// The level-up screen: the offered perks along the bottom, the chosen one's details and its
// branch above. Tap any perk in the branch to read it and see the path there; the offers on
// that path are marked. OK takes the selected offer.
import { perkText } from './defs';
import type { Game } from './game';
import { icon, perkIcons } from './icons';
import { BRANCHES, canTake, missing, PERK, type Perk } from './perks';
import { pathTo, pips, renderTree, type NodeState } from './perkTree';
import { richText } from './progressMap';

export function levelUpScreen(game: Game, onTake: (perk: Perk) => void): HTMLElement {
  const offer = game.offer ?? [];
  let selected = offer[0];
  let focus = selected;

  const wrap = document.createElement('div');
  const relic = game.offerKind === 'relic';
  wrap.className = `card-wrap levelup lu${relic ? ' relic' : ''}`;
  const title = document.createElement('h2');
  title.innerHTML = relic ? 'Elite drop!<small>A relic from the big one: pick a trunk perk</small>' : `Select an upgrade<small>Level ${game.level} reached</small>`;
  const panel = document.createElement('div');
  panel.className = 'lu-panel';
  const detail = document.createElement('div');
  detail.className = 'lu-detail';
  const tree = document.createElement('div');
  const branchTabs = document.createElement('div');
  branchTabs.className = 'lu-branches';
  const treeCol = document.createElement('div');
  treeCol.className = 'lu-tree-col';
  treeCol.append(tree, branchTabs);
  panel.append(detail, treeCol);
  const choices = document.createElement('div');
  choices.className = 'lu-choices';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'lu-ok';
  wrap.append(title, panel, choices, ok);

  const state = (p: Perk): NodeState => {
    const rank = game.rank(p.id);
    if (offer.includes(p)) return 'offered';
    if (rank >= p.max) return 'maxed';
    if (rank > 0) return 'taken';
    return canTake(p, game.ranks, game.level) ? 'open' : 'locked';
  };

  const render = () => {
    if (!selected || !focus) return;
    const path = pathTo(focus.id);
    const branch = BRANCHES[focus.branch];
    panel.style.setProperty('--c', branch?.color ?? 'var(--toxic)');

    // Details of the focused perk.
    detail.replaceChildren();
    const rank = game.rank(focus.id);
    const head = document.createElement('h3');
    head.textContent = focus.name;
    const meta = document.createElement('small');
    meta.className = 'lu-meta';
    meta.textContent = `${branch?.name ?? focus.branch} · ${focus.trunk ? 'trunk' : focus.capstone ? 'capstone' : `tier ${focus.tier}`} · ${
      Number.isFinite(focus.max) ? `rank ${rank}/${focus.max}` : rank ? `taken ×${rank}` : 'repeatable'
    }`;
    const desc = document.createElement('p');
    desc.className = 'lu-desc';
    desc.innerHTML = richText(perkText(focus));
    detail.append(head, meta, desc);
    const st = state(focus);
    const note = document.createElement('p');
    note.className = `lu-note ${st}`;
    const needs = missing(focus, game.ranks, game.level);
    if (st === 'offered') note.textContent = focus === selected ? 'Selected: press OK to take it' : 'On offer now: tap it below to pick it';
    else if (st === 'maxed') note.textContent = 'Fully ranked';
    else if (st === 'open') note.textContent = focus.trunk ? 'Pick up a relic from an elite or boss to take it' : 'Can be offered at a later level-up';
    else if (st === 'taken') note.textContent = 'Taken. More ranks can be offered later';
    else note.textContent = `Needs ${needs.join(', ')}${focus.trunk ? ', then a relic from an elite or boss' : ''}`;
    detail.append(note);
    // Offers that lead here.
    const toward = offer.filter((p) => p !== focus && path.has(p.id));
    if (toward.length && st !== 'offered') {
      const hint = document.createElement('p');
      hint.className = 'lu-hint';
      hint.textContent = `On the way: ${toward.map((p) => p.name).join(', ')}`;
      detail.append(hint);
    }

    renderTree(tree, focus.branch, {
      focus: focus.id,
      path,
      ranks: game.ranks,
      state,
      onPick: (p) => {
        focus = p;
        if (offer.includes(p)) selected = p;
        render();
      },
    });

    // Other branches a perk on the path lives in, to jump to.
    branchTabs.replaceChildren();
    const others = [...new Set([...path].map((id) => PERK[id]?.branch).filter((b): b is string => !!b && b !== focus!.branch))];
    for (const b of others) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'lu-branch';
      chip.style.setProperty('--bc', BRANCHES[b]?.color ?? '#fff');
      chip.textContent = `Also needs ${BRANCHES[b]?.name ?? b}`;
      chip.addEventListener('click', () => {
        const next = [...path].map((id) => PERK[id]!).find((p) => p.branch === b);
        if (next) {
          focus = next;
          render();
        }
      });
      branchTabs.append(chip);
    }

    // The offers.
    choices.replaceChildren();
    offer.forEach((p, i) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lu-choice';
      btn.style.setProperty('--c', BRANCHES[p.branch]?.color ?? 'var(--toxic)');
      btn.style.setProperty('--i', String(i));
      if (p === selected) btn.classList.add('on');
      if (p !== focus && path.has(p.id)) btn.classList.add('toward');
      const gem = document.createElement('span');
      gem.className = 'gem';
      gem.innerHTML = perkIcons[p.icon] ?? icon.bolt;
      btn.setAttribute('aria-label', p.name);
      btn.title = p.name;
      const name = document.createElement('b');
      name.textContent = p.name;
      btn.append(gem, pips(game.rank(p.id) + (p === selected ? 1 : 0), p.max), name);
      btn.addEventListener('click', () => {
        if (selected === p && focus === p) {
          onTake(p);
          return;
        }
        selected = p;
        focus = p;
        render();
      });
      choices.append(btn);
    });
    ok.textContent = 'OK';
    ok.title = `Take ${selected.name}`;
  };

  ok.addEventListener('click', () => {
    if (selected) onTake(selected);
  });
  render();
  // The cards deal in once; later re-renders (tapping around) shouldn't replay it.
  setTimeout(() => wrap.classList.add('dealt'), 700);
  return wrap;
}

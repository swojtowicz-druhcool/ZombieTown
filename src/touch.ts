import { input } from './game';

/** Knob travel, in em of the stick's font size; the base is twice this across. */
const TRAVEL_EM = 3.2;
/** Below this share of the travel the stick reads as centred. */
const DEAD = 0.12;

export interface TouchControls {
  /** Show or hide the controls: only while a run is live, and only on touch screens. */
  sync(active: boolean, canDash: boolean): void;
}

/**
 * A floating analog thumbstick: put a thumb down anywhere on the left side of the view and the
 * stick centres there; drag to move, with speed following how far the knob is pushed.
 * A dash button on the right appears once the dash perk is owned.
 */
export function mountTouchControls(phone: HTMLElement, canvas: HTMLCanvasElement): TouchControls {
  const root = document.createElement('div');
  root.id = 'touchpad';
  root.hidden = true;
  root.innerHTML = `
    <div class="stick"><div class="stick-base"></div><div class="stick-knob"></div></div>
    <button type="button" class="dash-btn" aria-label="Dash">Dash</button>`;
  phone.append(root);
  const stick = root.querySelector('.stick') as HTMLElement;
  const knob = root.querySelector('.stick-knob') as HTMLElement;
  const dashBtn = root.querySelector('.dash-btn') as HTMLButtonElement;

  let touchSeen = window.matchMedia('(pointer: coarse)').matches;
  let active = false;
  let pointer: number | null = null;
  let cx = 0;
  let cy = 0;

  const travel = () => parseFloat(getComputedStyle(stick).fontSize) * TRAVEL_EM;
  const phoneRect = () => phone.getBoundingClientRect();

  /** Rest the stick in the bottom-left corner, where a left thumb sits. */
  const rest = () => {
    stick.classList.remove('held');
    stick.style.left = '';
    stick.style.top = '';
    knob.style.transform = '';
    input.stick.x = 0;
    input.stick.y = 0;
  };

  const release = () => {
    pointer = null;
    rest();
  };

  const place = (x: number, y: number) => {
    const r = phoneRect();
    const t = travel();
    // Keep the whole base on screen even when the thumb lands near an edge.
    cx = Math.min(Math.max(x, r.left + t), r.right - t);
    cy = Math.min(Math.max(y, r.top + t), r.bottom - t);
    stick.classList.add('held');
    stick.style.left = `${cx - r.left}px`;
    stick.style.top = `${cy - r.top}px`;
  };

  const drag = (x: number, y: number) => {
    const t = travel();
    let dx = x - cx;
    let dy = y - cy;
    const d = Math.hypot(dx, dy);
    if (d > t) {
      dx = (dx / d) * t;
      dy = (dy / d) * t;
    }
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.min(1, d / t);
    if (m < DEAD) {
      input.stick.x = 0;
      input.stick.y = 0;
      return;
    }
    // Rescale past the dead zone so a small push still starts at a slow walk, not a jump.
    const k = (m - DEAD) / (1 - DEAD) / m;
    input.stick.x = (dx / t) * k;
    input.stick.y = (dy / t) * k;
  };

  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.pointerType !== 'touch') return;
    if (!touchSeen) {
      touchSeen = true;
      root.hidden = !active;
    }
    if (!active || pointer !== null) return;
    const r = phoneRect();
    // The left two-thirds steers; the right side is left free for the dash button.
    if (ev.clientX > r.left + r.width * 0.66 && !dashBtn.hidden) return;
    ev.preventDefault();
    pointer = ev.pointerId;
    canvas.setPointerCapture(ev.pointerId);
    place(ev.clientX, ev.clientY);
    drag(ev.clientX, ev.clientY);
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerId !== pointer) return;
    drag(ev.clientX, ev.clientY);
  });
  const end = (ev: PointerEvent) => {
    if (ev.pointerId === pointer) release();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);

  dashBtn.addEventListener('pointerdown', (ev) => {
    ev.preventDefault();
    input.dash = true;
    dashBtn.classList.remove('hit');
    void dashBtn.offsetWidth;
    dashBtn.classList.add('hit');
  });

  return {
    sync(next, canDash) {
      if (next !== active) {
        active = next;
        if (!active) release();
      }
      root.hidden = !(active && touchSeen);
      dashBtn.hidden = !canDash;
    },
  };
}

// The settings sheet: audio levels and graphics options.
import { setSetting, settings, type Settings } from './settings';
import { isMuted, setMuted, tick } from './sound';

type Toggle = 'shake' | 'gore' | 'bodies' | 'sharp';
type Level = 'master' | 'music' | 'sfx';

const LEVELS: [Level, string][] = [
  ['master', 'Master volume'],
  ['music', 'Music'],
  ['sfx', 'Sound effects'],
];

const TOGGLES: [Toggle, string, string][] = [
  ['shake', 'Screen shake', 'The camera kicks on hits and explosions'],
  ['gore', 'Blood splatter', 'Splashes when zombies go down'],
  ['bodies', 'Bodies stay', 'Off clears the fallen sooner; easier on slow phones'],
  ['sharp', 'High resolution', 'Full pixel density; off runs lighter'],
];

function switchEl(on: boolean, onChange: (on: boolean) => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'switch';
  b.setAttribute('role', 'switch');
  const sync = (v: boolean) => {
    b.classList.toggle('on', v);
    b.setAttribute('aria-checked', String(v));
  };
  sync(on);
  b.addEventListener('click', () => {
    const next = !b.classList.contains('on');
    sync(next);
    onChange(next);
    tick();
  });
  return b;
}

export function mountSettings(host: HTMLElement, onMute: () => void): { render: () => void } {
  host.classList.add('settings');

  const render = () => {
    host.replaceChildren();
    const audio = document.createElement('section');
    audio.className = 'panel';
    audio.innerHTML = '<h3>Audio</h3>';
    const muteRow = document.createElement('div');
    muteRow.className = 'set-row';
    muteRow.innerHTML = '<span><b>Sound</b><small>M toggles it in a run</small></span>';
    muteRow.append(
      switchEl(!isMuted(), (on) => {
        setMuted(!on);
        onMute();
      }),
    );
    audio.append(muteRow);
    for (const [key, label] of LEVELS) {
      const row = document.createElement('label');
      row.className = 'set-row slider';
      const name = document.createElement('span');
      name.innerHTML = `<b>${label}</b>`;
      const value = document.createElement('output');
      value.textContent = `${Math.round(settings[key] * 100)}`;
      const range = document.createElement('input');
      range.type = 'range';
      range.min = '0';
      range.max = '100';
      range.value = String(Math.round(settings[key] * 100));
      const paint = () => range.style.setProperty('--fill', `${range.value}%`);
      paint();
      range.addEventListener('input', () => {
        value.textContent = range.value;
        paint();
        setSetting(key, Number(range.value) / 100);
      });
      range.addEventListener('change', () => tick());
      row.append(name, range, value);
      audio.append(row);
    }

    const gfx = document.createElement('section');
    gfx.className = 'panel';
    gfx.innerHTML = '<h3>Graphics</h3>';
    for (const [key, label, hint] of TOGGLES) {
      const row = document.createElement('div');
      row.className = 'set-row';
      const name = document.createElement('span');
      name.innerHTML = `<b>${label}</b>`;
      const small = document.createElement('small');
      small.textContent = hint;
      name.append(small);
      row.append(name, switchEl(settings[key as keyof Settings] as boolean, (on) => setSetting(key, on)));
      gfx.append(row);
    }
    host.append(audio, gfx);
  };

  render();
  return { render };
}

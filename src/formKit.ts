// Small form builders shared by the game editor's pages.

export type Field = HTMLElement;

export function field(label: string, input: HTMLElement, hint = ''): Field {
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

export function numInput(value: number, set: (v: number) => void, step = 'any'): HTMLInputElement {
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

export function textInput(value: string, set: (v: string) => void, multi = false): HTMLInputElement | HTMLTextAreaElement {
  const el = document.createElement(multi ? 'textarea' : 'input');
  el.value = value;
  el.addEventListener('input', () => set(el.value));
  return el;
}

export function colorInput(value: string, set: (v: string) => void): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'color';
  el.value = /^#[0-9a-f]{6}$/i.test(value) ? value : '#888888';
  el.addEventListener('input', () => set(el.value));
  return el;
}

export function select(options: [string, string][], value: string, set: (v: string) => void): HTMLSelectElement {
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

export function check(value: boolean, set: (v: boolean) => void): HTMLInputElement {
  const el = document.createElement('input');
  el.type = 'checkbox';
  el.checked = value;
  el.addEventListener('change', () => set(el.checked));
  return el;
}

export function section(title: string, ...fields: HTMLElement[]): HTMLElement {
  const s = document.createElement('fieldset');
  s.className = 'ge-section';
  const legend = document.createElement('legend');
  legend.textContent = title;
  s.append(legend, ...fields);
  return s;
}

export function grid(...fields: HTMLElement[]): HTMLElement {
  const g = document.createElement('div');
  g.className = 'ge-grid';
  g.append(...fields);
  return g;
}

export function smallBtn(label: string, onClick: () => void, cls = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn ge-small ${cls}`.trim();
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

export function uniqueId(base: string, taken: string[]): string {
  let id = base;
  for (let i = 2; taken.includes(id); i++) id = `${base}${i}`;
  return id;
}


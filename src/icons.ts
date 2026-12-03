// Inline SVG icons. They inherit `currentColor` and size to 1em.
const svg = (body: string, fill = false) =>
  `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" ${
    fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"'
  }>${body}</svg>`;

export const icon = {
  heart: svg('<path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.6h2c.7-1.4 2.2-2.6 4.3-2.6 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/>', true),
  skull: svg(
    '<path d="M12 2.5c-5 0-8.5 3.4-8.5 8 0 2.6 1.1 4.6 3 5.8V19a1.5 1.5 0 0 0 1.5 1.5h1v-2h1.5v2h3v-2H15v2h1a1.5 1.5 0 0 0 1.5-1.5v-2.7c1.9-1.2 3-3.2 3-5.8 0-4.6-3.5-8-8.5-8zM8.6 14.2a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4zm6.8 0a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4z"/>',
    true,
  ),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pin: svg('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  play: svg('<path d="M7 4.5v15l13-7.5z"/>', true),
  up: svg('<path d="M12 19V5M5.5 11.5 12 5l6.5 6.5"/>'),
  down: svg('<path d="M12 5v14M5.5 12.5 12 19l6.5-6.5"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  trash: svg('<path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v6M14 11v6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'),
  map: svg('<path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>'),
  zoom: svg('<circle cx="10.5" cy="10.5" r="6.5"/><path d="m20 20-4.8-4.8"/>'),
  retry: svg('<path d="M20 12a8 8 0 1 1-2.6-5.9"/><path d="M20 4v5h-5"/>'),
  bolt: svg('<path d="M13.5 2 4 14h7l-1.5 8L19 10h-7z"/>', true),
  // Upgrade icons
  bullet: svg('<path d="M9 21V10c0-3.5 1.4-6.4 3-8 1.6 1.6 3 4.5 3 8v11z"/><path d="M9 16h6"/>'),
  trigger: svg('<path d="M3 9h15l3-3v6H11l-2 7H5l1.5-7H3z"/>'),
  boot: svg('<path d="M7 3h6v8l6 3c1.3.6 2 1.6 2 3v2H4v-3l1-5z"/><path d="M4 19h17"/>'),
  medkit: svg('<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V4.5h6V7M12 10.5v6M9 13.5h6"/>'),
  fan: svg('<path d="M4 20 20 4M4 20l5-15M4 20l15-5"/>'),
  scope: svg('<circle cx="12" cy="12" r="8"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>'),
  magnet: svg('<path d="M6 3v9a6 6 0 0 0 12 0V3h-4v9a2 2 0 0 1-4 0V3z"/><path d="M6 7h4M14 7h4"/>'),
  syringe: svg('<path d="m18 3 3 3M16 5l3 3M14.5 6.5l3 3L8 19l-3 0 0-3z"/><path d="m3 21 2-2M10 11l3 3"/>'),
};

export const upgradeIcon: Record<string, string> = {
  damage: icon.bullet,
  rate: icon.trigger,
  speed: icon.boot,
  hp: icon.medkit,
  spread: icon.fan,
  range: icon.scope,
  magnet: icon.magnet,
  vital: icon.syringe,
};

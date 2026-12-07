// Inline SVG icons. They inherit `currentColor` and size to 1em.
const svg = (body: string, fill = false) =>
  `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" ${
    fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"'
  }>${body}</svg>`;

export const icon = {
  mag: svg('<path d="M8 3h7l1 6-2 12H8l1-12z"/><path d="M9 7h6M8.5 11h6"/>'),
  soundOn: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>'),
  soundOff: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="m17 9 5 6M22 9l-5 6"/>'),
  heart: svg('<path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.6h2c.7-1.4 2.2-2.6 4.3-2.6 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z"/>', true),
  skull: svg(
    '<path d="M12 2.5c-5 0-8.5 3.4-8.5 8 0 2.6 1.1 4.6 3 5.8V19a1.5 1.5 0 0 0 1.5 1.5h1v-2h1.5v2h3v-2H15v2h1a1.5 1.5 0 0 0 1.5-1.5v-2.7c1.9-1.2 3-3.2 3-5.8 0-4.6-3.5-8-8.5-8zM8.6 14.2a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4zm6.8 0a2.2 2.2 0 1 1 0-4.4 2.2 2.2 0 0 1 0 4.4z"/>',
    true,
  ),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  pin: svg('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
  play: svg('<path d="M7 4.5v15l13-7.5z"/>', true),
  pause: svg('<rect x="6" y="4.5" width="4" height="15" rx="1"/><rect x="14" y="4.5" width="4" height="15" rx="1"/>', true),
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
  // Menu
  gear: svg('<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.6M12 18.9v2.6M21.5 12h-2.6M5.1 12H2.5M18.7 5.3l-1.8 1.8M7.1 16.9l-1.8 1.8M18.7 18.7l-1.8-1.8M7.1 7.1 5.3 5.3"/><circle cx="12" cy="12" r="6.6"/>'),
  lock: svg('<rect x="5" y="10.5" width="14" height="10" rx="2"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>'),
  check: svg('<path d="m5 12.5 4.5 4.5L19 7.5"/>'),
  wrench: svg('<path d="M14.5 3.5a5 5 0 0 0-5.3 6.7L3.5 15.9a1.9 1.9 0 0 0 2.7 2.7l5.7-5.7a5 5 0 0 0 6.7-5.3l-3 3-2.6-.6-.6-2.6z"/>'),
  left: svg('<path d="M15 5l-7 7 7 7"/>'),
  right: svg('<path d="M9 5l7 7-7 7"/>'),
  close: svg('<path d="M6 6l12 12M18 6 6 18"/>'),
  gift: svg('<rect x="3.5" y="9" width="17" height="11.5" rx="1.5"/><path d="M2.5 9h19M12 9v11.5M12 9c-1.5-4-6-4.5-6-2s3.5 2 6 2zm0 0c1.5-4 6-4.5 6-2s-3.5 2-6 2z"/>'),
  gun: svg('<path d="M2.5 8.5h17l2 2v2h-7l-1.5 2h-3l-1 5H4.5l1.6-7H2.5z"/><path d="M19.5 8.5V6.5"/>'),
};

export const perkIcons: Record<string, string> = {
  bullet: icon.bullet,
  mag: icon.mag,
  trigger: icon.trigger,
  boot: icon.boot,
  medkit: icon.medkit,
  fan: icon.fan,
  scope: icon.scope,
  magnet: icon.magnet,
  syringe: icon.syringe,
  bolt: svg('<path d="M13.5 2 4 14h7l-1.5 8L19 10h-7z"/>'),
  crit: svg('<path d="M12 2v6M12 16v6M2 12h6M16 12h6"/><circle cx="12" cy="12" r="2"/>'),
  pierce: svg('<path d="M3 12h16M15 8l4 4-4 4"/><rect x="8" y="5" width="4" height="14" rx="1"/>'),
  burst: svg('<path d="M12 2l2 6 6-3-3 6 5 2-6 2 2 6-6-3-2 5-2-5-6 3 2-6-5-2 5-2-3-6 6 3z"/>'),
  skull: svg('<path d="M12 3c-4.4 0-7.5 3-7.5 7 0 2.3 1 4 2.6 5V19h9.8v-4c1.6-1 2.6-2.7 2.6-5 0-4-3.1-7-7.5-7z"/><circle cx="9" cy="11" r="1.6"/><circle cx="15" cy="11" r="1.6"/><path d="M10 19v-2M14 19v-2"/>'),
  push: svg('<path d="M4 6l6 6-6 6M12 6l6 6-6 6"/>'),
  bounce: svg('<path d="M3 18l6-12 6 12 6-12"/>'),
  ring: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2"/>'),
  regen: svg('<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>'),
  shield: svg('<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/>'),
  drop: svg('<path d="M12 3s7 7.5 7 12a7 7 0 0 1-14 0c0-4.5 7-12 7-12z"/>'),
  hazard: svg('<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.5"/>'),
  wind: svg('<path d="M3 9h11a3 3 0 1 0-3-3M3 15h15a3 3 0 1 1-3 3M3 12h7"/>'),
  dodge: svg('<path d="M7 4c6 2 6 14 0 16M17 4c-6 2-6 14 0 16"/>'),
  dash: svg('<path d="M10 6h11M6 12h15M10 18h11M3 6h3M3 18h3"/>'),
  charge: svg('<path d="M4 12h9M10 6l6 6-6 6"/><path d="M19 5v14"/>'),
  ghost: svg('<path d="M5 21V10a7 7 0 0 1 14 0v11l-2.5-2-2.3 2-2.2-2-2.2 2-2.3-2z"/><circle cx="9.5" cy="10" r="1"/><circle cx="14.5" cy="10" r="1"/>'),
  gem: svg('<path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M12 21 8 9l4-6 4 6z"/>'),
  clover: svg('<circle cx="8.5" cy="8.5" r="3.5"/><circle cx="15.5" cy="8.5" r="3.5"/><circle cx="8.5" cy="15.5" r="3.5"/><circle cx="15.5" cy="15.5" r="3.5"/>'),
  cards: svg('<rect x="2" y="6" width="5" height="12" rx="1"/><rect x="9.5" y="6" width="5" height="12" rx="1"/><rect x="17" y="6" width="5" height="12" rx="1"/>'),
  cross: svg('<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>'),
  coin: svg('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/>'),
  saw: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2l2 4M22 12l-4 2M12 22l-2-4M2 12l4-2M19 5l-3 3M19 19l-3-3M5 19l3-3M5 5l3 3"/>'),
  snow: svg('<path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 3 3-3M9 20l3-3 3 3"/>'),
  turret: svg('<rect x="5" y="12" width="14" height="8" rx="2"/><path d="M12 12V9h9"/><path d="M8 20v2M16 20v2"/>'),
  shard: svg('<path d="M12 2 9 10l3 12 3-12z"/><path d="M4 8l5 4M20 8l-5 4"/>'),
  nova: svg('<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="9" stroke-dasharray="2 3"/>'),
  // Trunks
  meteor: svg('<circle cx="15" cy="15" r="5"/><path d="M3 3l8 8M7 3l6 6M3 7l6 6"/>'),
  tempest: svg('<path d="M4 8h12a3 3 0 1 0-3-3M3 12h17M5 16h10a3 3 0 1 1-3 3"/><path d="M19 4l2 2M20 15l2-1"/>'),
  phoenix: svg('<path d="M12 21c-5-3-8-6-8-10 0-2.5 2-4 4-4 1.6 0 3 1 4 2.5C13 8 14.4 7 16 7c2 0 4 1.5 4 4 0 4-3 7-8 10z"/><path d="M12 3v3M8 2l1 3M16 2l-1 3"/>'),
  phantom: svg('<path d="M7 21V11a5 5 0 0 1 10 0v10l-2-1.5-1.5 1.5-1.5-1.5-1.5 1.5L9 19.5z"/><path d="M2 10h3M2 14h3M19 10h3M19 14h3"/>'),
  crown: svg('<path d="M3 18 2 7l5 4 5-7 5 7 5-4-1 11z"/><path d="M4 21h16"/>'),
  zero: svg('<circle cx="12" cy="12" r="10"/><path d="M12 5v14M6 8.5l12 7M6 15.5l12-7"/>'),
  star: svg('<path d="M12 2.5l2.9 6 6.6.8-4.9 4.5 1.3 6.5L12 17l-5.9 3.3 1.3-6.5L2.5 9.3l6.6-.8z"/>', true),
  module: svg('<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>'),
  survivor: svg('<circle cx="12" cy="7" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>'),
  tree: svg('<path d="M12 3v6M12 9l-6 5M12 9l6 5M6 14v4M18 14v4"/><circle cx="12" cy="3.5" r="1.5"/><circle cx="6" cy="19" r="1.5"/><circle cx="18" cy="19" r="1.5"/>'),
  relic: svg('<path d="M12 2 4 8l8 14 8-14z"/><path d="M4 8h16M9 8l3 14 3-14M8 2.8 9 8M16 2.8 15 8"/>'),
};

/**
 * Fill a perk or boss-bonus gem: its painted art (data `art`, under /assets) when it has one,
 * over the line icon, which shows instead if the image can't load.
 */
export function fillGem(gem: HTMLElement, item: { icon: string; art?: string }): void {
  gem.innerHTML = perkIcons[item.icon] ?? icon.bolt;
  gem.classList.toggle('has-art', !!item.art);
  if (!item.art) return;
  const img = document.createElement('img');
  img.className = 'art';
  img.alt = '';
  img.draggable = false;
  img.decoding = 'async';
  img.src = encodeURI(`/assets/${item.art}`);
  img.addEventListener('error', () => {
    img.remove();
    gem.classList.remove('has-art');
  });
  gem.append(img);
}

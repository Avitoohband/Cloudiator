export const SKINS = {
  'ashroad-ronin': {
    sku: 'skin:ashroad-ronin',
    name: 'Ashroad Ronin',
    description: 'A sand-colored split coat with a rust-red travel scarf.',
    artKey: 'skin-ashroad-ronin',
  },
  'threadstep-ninja': {
    sku: 'skin:threadstep-ninja',
    name: 'Threadstep Ninja',
    description: 'A slate wrap suit with a teal knot at the shoulder.',
    artKey: 'skin-threadstep-ninja',
  },
  'bellgrove-guardian': {
    sku: 'skin:bellgrove-guardian',
    name: 'Bellgrove Guardian',
    description: 'A green shrine coat with pale sleeves and a brass bell.',
    artKey: 'skin-bellgrove-guardian',
  },
  'copper-lantern': {
    sku: 'skin:copper-lantern',
    name: 'Copper Lantern',
    description: 'Looks only. No combat bonuses.',
    artKey: 'skin-copper-lantern',
  },
  'saturnalia-reveler': {
    sku: 'skin:saturnalia-reveler',
    name: 'Saturnalia Reveler',
    description: 'A white festival tunic with red stripes, a red cloak and a laurel wreath with berries.',
    artKey: 'skin-saturnalia-reveler',
  },
  'frostbell-legionary': {
    sku: 'skin:frostbell-legionary',
    name: 'Frostbell Legionary',
    description: 'Red festival armor trimmed with white fur and a belt of gold bells.',
    artKey: 'skin-frostbell-legionary',
  },
  'yule-night-watch': {
    sku: 'skin:yule-night-watch',
    name: 'Yule Night Watch',
    description: 'A pine-green hooded cloak dusted with snow, a holly pin and a small lantern.',
    artKey: 'skin-yule-night-watch',
  },
} as const;

/** The December skins (2.0.2): sold only through the yearly Christmas event; owners keep wearing them all year. */
export const CHRISTMAS_SKIN_IDS = ['saturnalia-reveler', 'frostbell-legionary', 'yule-night-watch'] as const;

export type SkinId = keyof typeof SKINS;
export type SkinSku = (typeof SKINS)[SkinId]['sku'];

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && Object.hasOwn(SKINS, value);
}

export function isSkinSku(value: unknown): value is SkinSku {
  return typeof value === 'string' && value.startsWith('skin:') && isSkinId(value.slice(5));
}

/** Skins sold only through a published event (the crossover's Copper Lantern and the Christmas skins), never in the Skins shop. */
export const EVENT_SKIN_SKUS = ['skin:copper-lantern', 'skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch'] as const satisfies readonly SkinSku[];
export type EventSkinSku = (typeof EVENT_SKIN_SKUS)[number];

export function isEventSkinSku(value: unknown): value is EventSkinSku {
  return EVENT_SKIN_SKUS.some(sku => sku === value);
}

export const SKINS = {
  'ashroad-ronin': {
    sku: 'skin:ashroad-ronin',
    name: 'Ashroad Ronin',
    description: 'A wide straw hat shades a rust-red scarf and a layered, sand-colored split coat.',
    artKey: 'skin-ashroad-ronin',
  },
  'threadstep-ninja': {
    sku: 'skin:threadstep-ninja',
    name: 'Threadstep Ninja',
    description: 'A teal knot fastens this slate wrap suit, and the hood and mask leave only the eyes showing.',
    artKey: 'skin-threadstep-ninja',
  },
  'bellgrove-guardian': {
    sku: 'skin:bellgrove-guardian',
    name: 'Bellgrove Guardian',
    description: 'A crown of leaves and a brass bell complete the green shrine coat with pale sleeves.',
    artKey: 'skin-bellgrove-guardian',
  },
  'copper-lantern': {
    sku: 'skin:copper-lantern',
    name: 'Copper Lantern',
    description: 'A small lantern lights the copper buttons and trim of a dark, high-collared coat.',
    artKey: 'skin-copper-lantern',
  },
  'saturnalia-reveler': {
    sku: 'skin:saturnalia-reveler',
    name: 'Saturnalia Reveler',
    description: 'A gold clasp fastens a red cloak over a striped white tunic, with a berry wreath to match.',
    artKey: 'skin-saturnalia-reveler',
  },
  'frostbell-legionary': {
    sku: 'skin:frostbell-legionary',
    name: 'Frostbell Legionary',
    description: 'A red crest tops fur-trimmed festival armor with gold bells at the belt.',
    artKey: 'skin-frostbell-legionary',
  },
  'yule-night-watch': {
    sku: 'skin:yule-night-watch',
    name: 'Yule Night Watch',
    description: 'A sprig of holly pins a snowy pine-green cloak, with a lantern in hand or at the hip.',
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

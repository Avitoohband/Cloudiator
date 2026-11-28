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
} as const;

export type SkinId = keyof typeof SKINS;
export type SkinSku = (typeof SKINS)[SkinId]['sku'];

export function isSkinId(value: unknown): value is SkinId {
  return typeof value === 'string' && Object.hasOwn(SKINS, value);
}

export function isSkinSku(value: unknown): value is SkinSku {
  return typeof value === 'string' && value.startsWith('skin:') && isSkinId(value.slice(5));
}

export function isEventSkinSku(value: unknown): value is 'skin:copper-lantern' {
  return value === SKINS['copper-lantern'].sku;
}

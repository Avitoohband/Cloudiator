/** Weapon skins (2.0.4): 3 themes x 4 weapon kinds. Names match `public/assets/manifest.json` (actors.gladiator.weaponSkins). */
export const WEAPON_SKIN_THEMES = ['firebird', 'frostglass', 'wildthorn'] as const;
export const WEAPON_KINDS = ['sword', 'axe', 'spear', 'bow'] as const;
export type WeaponSkinTheme = typeof WEAPON_SKIN_THEMES[number];
export type WeaponKind = typeof WEAPON_KINDS[number];
export type WeaponSkinId = `${WeaponSkinTheme}-${WeaponKind}`;
export type WeaponSkinSku = `weapon-skin:${WeaponSkinId}`;

export const WEAPON_SKINS: Readonly<Record<WeaponSkinId, { name: string; kind: WeaponKind }>> = {
  'firebird-sword': { name: 'Sunflare', kind: 'sword' },
  'firebird-axe': { name: 'Firewing', kind: 'axe' },
  'firebird-spear': { name: 'Phoenix Pike', kind: 'spear' },
  'firebird-bow': { name: 'Ember Arc', kind: 'bow' },
  'frostglass-sword': { name: 'Ice Shard', kind: 'sword' },
  'frostglass-axe': { name: 'Frostbite', kind: 'axe' },
  'frostglass-spear': { name: 'Prism Lance', kind: 'spear' },
  'frostglass-bow': { name: 'Northlight', kind: 'bow' },
  'wildthorn-sword': { name: 'Briar Blade', kind: 'sword' },
  'wildthorn-axe': { name: 'Oakheart', kind: 'axe' },
  'wildthorn-spear': { name: 'Thornspire', kind: 'spear' },
  'wildthorn-bow': { name: 'Ivy Arc', kind: 'bow' },
};

export function isWeaponSkinId(value: unknown): value is WeaponSkinId {
  return typeof value === 'string' && Object.hasOwn(WEAPON_SKINS, value);
}
export function isWeaponSkinSku(value: unknown): value is WeaponSkinSku {
  return typeof value === 'string' && value.startsWith('weapon-skin:') && isWeaponSkinId(value.slice(12));
}
export const weaponSkinOf = (sku: WeaponSkinSku): WeaponSkinId => sku.slice(12) as WeaponSkinId;

// Template names and kinds share the level 15–30 icon catalog. Keep the generic
// equipmentLayers silhouettes for older records, attack selection and fallback.
import { PVE_ITEMS } from './pve30.mjs';
import { gearBoots, gearCoat, gearHead } from './gear-armor.mjs';
import { gearShield, gearWeapon } from './gear-hands.mjs';

const slots = { helm: 'head', coat: 'body', boots: 'feet', shield: 'offHand' };
const painters = { helm: gearHead, coat: gearCoat, boots: gearBoots, shield: gearShield };

export const GEAR = {
  atlas: 'looks',
  templates: Object.fromEntries(PVE_ITEMS.map(({ id, level, kind }) => [id, {
    layer: `gear-${id}`, level, kind, slot: slots[kind] ?? 'weapon',
    hands: slots[kind] ? 0 : kind === 'bow' || kind === 'spear' ? 2 : 1,
  }])),
};

export const GEAR_PAINTERS = Object.fromEntries(Object.values(GEAR.templates).map(({ layer, level, kind }) =>
  [layer, (painters[kind] ?? gearWeapon)(level, kind)]));

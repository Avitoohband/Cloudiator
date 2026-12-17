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

export function gearPainters(colors) {
  return Object.fromEntries(Object.values(GEAR.templates).map(({ layer, level, kind }) =>
    [layer, (painters[kind] ?? gearWeapon)(level, kind, colors)]));
}

export const GEAR_PAINTERS = gearPainters();

// A back-carried shield must clear a long costume cloak. Reuse the same
// face, straps and dyed inks, but fit it before the rig's occlusion pass.
export const COSTUME_SHIELDS = Object.values(GEAR.templates).filter(piece => piece.kind === 'shield')
  .map(piece => ({ ...piece, layer: 'costume-' + piece.layer }));
export const costumeShields = colors => Object.fromEntries(COSTUME_SHIELDS.map(({ layer, level }) =>
  [layer, gearShield(level, 'shield', colors, true)]));

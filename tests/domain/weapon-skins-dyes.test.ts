import { describe, expect, it } from 'vitest';
import { DYE_IDS, DYE_PACK_IDS, DYE_PACKS, dyesOfSku } from '@domain/dyes.ts';
import { isSkinSku } from '@domain/skins.ts';
import { WEAPON_SKINS, type WeaponSkinId } from '@domain/weapon-skins.ts';
import { isSku, skuName } from '@contracts/payments.ts';
import { loadAssetManifest } from '@/game/assets';

const manifest = loadAssetManifest();

describe('weapon skins and dyes', () => {
  it('names the 12 weapon skins as the manifest does', () => {
    for (const [id, skin] of Object.entries(manifest.actors.gladiator.weaponSkins.items))
      expect(WEAPON_SKINS[id as WeaponSkinId]).toEqual({ name: skin.name, kind: skin.kind });
    expect(Object.keys(WEAPON_SKINS)).toHaveLength(12);
  });
  it('lists the 11 dyes and 4 packs as the manifest does', () => {
    expect(DYE_IDS).toEqual(Object.keys(manifest.actors.gladiator.dyes.palettes));
    for (const id of DYE_PACK_IDS) expect(DYE_PACKS[id].dyes).toEqual(manifest.actors.gladiator.dyes.packs[id].dyes);
    expect(DYE_PACKS['night-and-day'].dyes).toEqual(['black', 'white', 'silver']);
  });
  it('reads the new skus', () => {
    expect(isSku('weapon-skin:frostglass-bow')).toBe(true);
    expect(isSku('weapon-skin:frostglass-shield')).toBe(false);
    expect(isSku('dye:violet') && isSku('dye-pack:royal')).toBe(true);
    expect(isSkinSku('weapon-skin:firebird-sword')).toBe(false); // the full-body prefix stays its own
    expect(dyesOfSku('dye:gold')).toEqual(['gold']);
    expect(dyesOfSku('dye-pack:metals')).toEqual(['bronze', 'silver', 'gold']);
    expect([skuName('weapon-skin:firebird-spear'), skuName('dye:jade'), skuName('dye-pack:night-and-day')])
      .toEqual(['Phoenix Pike spear skin', 'Jade dye', 'Night and day dye pack']);
  });
});

'use client';

// 2.0.4: the Supporter shop's Weapon skins page: the Collections grid, one row per theme and a column per weapon (Sword, Axe, Spear, Bow).
import { WEAPON_KINDS, WEAPON_SKIN_THEMES, type WeaponSkinId, type WeaponSkinSku } from '@domain/weapon-skins';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { PaidItemCard, type SectionProps } from './PaidItemCard';
import { SUPPORTER_TEXT as TEXT } from './supporter-text';
import styles from './supporter.module.css';

const label = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

export function WeaponSkinsSection(props: SectionProps) {
  const { shop, onTry } = props;
  return <>
    <p className={styles.lead}>{TEXT.weaponSkinsLead}</p>
    {WEAPON_SKIN_THEMES.map(theme => <section key={theme} className={styles.group} aria-label={label(theme)} data-weapon-theme={theme}>
      <h2>{label(theme)}</h2>
      <div className={styles.weaponRow}>
        {WEAPON_KINDS.map(kind => {
          const id: WeaponSkinId = `${theme}-${kind}`, sku: WeaponSkinSku = `weapon-skin:${id}`;
          const item = shop.catalog.find(entry => entry.sku === sku);
          if (!item) return null;
          const frame = `skin-${id}`;
          return <PaidItemCard key={sku} item={item} section={props} tryLabel={TEXT.tryLook} onTry={() => onTry({ weaponSkin: id })}
            icon={hasAtlasFrame(frame) ? <AtlasIcon frame={frame} size={48} data={{ 'data-weapon-skin-icon': id }} /> : null} />;
        })}
      </div>
    </section>)}
  </>;
}

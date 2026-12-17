'use client';

// 2.0.4: the Supporter shop's Dyes page: the Dye chart (11 swatches, each bought with PayPal or 200 renown) and four packs of three
// dyes. A dye goes to the dye stock; the player presses Use in My gladiator › Cosmetics to start its 30 days.
import { DYE_IDS, DYE_NAMES, DYE_PACKS, DYE_PACK_IDS, type DyePackSku } from '@domain/dyes';
import { AtlasIcon, hasAtlasFrame } from '../shops/ShopArt';
import { PaidItemCard, type SectionProps } from './PaidItemCard';
import { SUPPORTER_TEXT as TEXT } from './supporter-text';
import styles from './supporter.module.css';

export function DyesSection(props: SectionProps) {
  const { shop, onTry } = props;
  return <>
    <p className={styles.lead}>{TEXT.dyesLead}</p>
    <section className={styles.group} aria-label={TEXT.dyeChart} data-dye-chart="">
      <h2>{TEXT.dyeChart}</h2>
      <div className={styles.dyeRow}>
        {DYE_IDS.map(id => {
          const item = shop.catalog.find(entry => entry.sku === `dye:${id}`);
          if (!item) return null;
          const frame = `dye-${id}`;
          return <PaidItemCard key={id} item={item} section={props} compact tryLabel={TEXT.tryLook} onTry={() => onTry({ dye: id })}
            icon={hasAtlasFrame(frame) ? <AtlasIcon frame={frame} size={48} data={{ 'data-dye-icon': id }} /> : null} />;
        })}
      </div>
    </section>
    <section className={styles.group} aria-label={TEXT.dyePacks} data-dye-packs="">
      <h2>{TEXT.dyePacks}</h2>
      <div className={styles.cards}>
        {DYE_PACK_IDS.map(id => {
          const sku: DyePackSku = `dye-pack:${id}`, item = shop.catalog.find(entry => entry.sku === sku);
          if (!item) return null;
          const frame = `dye-pack-${id}`;
          return <PaidItemCard key={id} item={item} section={props}
            icon={hasAtlasFrame(frame) ? <AtlasIcon frame={frame} size={48} data={{ 'data-dye-pack-icon': id }} /> : null}
            detail={<ul className={styles.packDyes}>{DYE_PACKS[id].dyes.map(dye => <li key={dye}>{hasAtlasFrame(`dye-${dye}`) && <AtlasIcon frame={`dye-${dye}`} size={16} />}{DYE_NAMES[dye]}</li>)}</ul>} />;
        })}
      </div>
    </section>
  </>;
}

import type { ItemInstance } from '@contracts/reads';
import { isPotion } from '@domain/potions';
import type { Rules } from '@domain/types';
import { PotionArt } from './PotionArt';
import { itemAtlas, itemHeading, itemIconFrame, itemStatLines, type PresentedItem } from './item-presentation';
import styles from './ItemPresentation.module.css';

export function ItemHeading({ item }: { item: ItemInstance }) {
  const heading = itemHeading(item);
  return <><span className={styles.rarity} data-rarity={item.rarity}>{heading.rarity}</span> {heading.name} · {heading.level}{heading.binding ? ` · ${heading.binding}` : ''}</>;
}

export function ItemIcon({ catalogId, size = 32 }: { catalogId: string; size?: number }) {
  if (isPotion(catalogId)) return <PotionArt potion={catalogId} size={size} />;
  const frame = itemIconFrame(catalogId);
  if (!frame) {
    return <span aria-hidden="true" data-item-icon="unknown" className={styles.fallback} style={{ width: size, height: size }}>◇</span>;
  }
  const scale = size / frame.w;
  return <span aria-hidden="true" data-item-icon={frame.name} className={styles.sprite} style={{
    width: size,
    height: frame.h * scale,
    backgroundImage: `url(${itemAtlas.url})`,
    backgroundPosition: `${-frame.x * scale}px ${-frame.y * scale}px`,
    backgroundSize: `${itemAtlas.width * scale}px ${itemAtlas.height * scale}px`,
  }} />;
}

export function ItemStats({ item, rules }: { item: PresentedItem; rules?: Rules }) {
  return <dl className={styles.stats} data-item-stats="">
    {itemStatLines(item, rules).map(([label, value]) => <div key={label} className={label === 'Weight' ? styles.weight : undefined}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>;
}

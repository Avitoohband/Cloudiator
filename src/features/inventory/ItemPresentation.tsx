import { Fragment, type ReactNode } from 'react';
import type { ItemInstance } from '@contracts/reads';
import { isPotion } from '@domain/potions';
import { ATTRIBUTE_KEYS } from '../character/creation-points';
import { itemTips, type StatTip } from '../character/stat-breakdown';
import { useHelpHints } from '../character/stat-hints';
import tipStyles from '../character/stat-tip.module.css';
import type { Rules } from '@domain/types';
import { gearElementProfile, isPveVersion, PVE_VERSION } from '@domain/pve-profile';
import { PotionArt } from './PotionArt';
import { GearElements } from '../roles/element-preview';
import { ARENA_WEAPON_NOTE, arenaWeaponLines, dropOnlyItem, itemAtlas, itemHeading, itemIconFrame, itemStatLines, type PresentedItem } from './item-presentation';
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

/**
 * An item's numbers; under rules v3 (2.0) a weapon's card adds its own Arena numbers in an "In the Arena" box. 2.0.6 Task 17: the Inventory's
 * card shows the numbers high (`part="numbers"`, the drop-only text and the stat list) and the rest under its buttons (`part="extras"`: the
 * Arena box, the elements, the drop-only requirements); every other card shows all of it at once.
 */
const title = (value: string) => value[0].toUpperCase() + value.slice(1);

/** The card's tips; none without rules, or where the rules refuse the piece. */
function tipsOf(item: PresentedItem, rules?: Rules): Partial<Record<string, StatTip>> {
  if (!rules) return {};
  try { return itemTips(item, rules); } catch { return {}; }
}

export function ItemStats({ item, rules, part = 'all' }: { item: PresentedItem & Partial<Pick<ItemInstance, 'rarity' | 'origin'>>; rules?: Rules; part?: 'all' | 'numbers' | 'extras' }) {
  const arena = arenaWeaponLines(item, rules);
  // 2.0.9: each stat label explains the item's own number; an attribute bonus's name opens that attribute's help.
  const { hintRow, hintLabel } = useHelpHints();
  const tips = tipsOf(item, rules);
  // The hint's box is the stat's name, not the whole row: a card that opens under the pointer must not open a tip over its own buttons.
  const line = (key: string, label: string, value: ReactNode, className?: string) => {
    const tip = tips[label];
    return <div key={label} className={className}>{tip ? <dt className={tipStyles.anchor} {...hintRow(key)}>{hintLabel(key, tip, label)}</dt> : <dt>{label}</dt>}<dd>{value}</dd></div>;
  };
  const bonuses = ATTRIBUTE_KEYS.filter(key => item.stats.attributes[key] !== 0 && tips[title(key)]);
  const bonusLine = bonuses.length > 0 && bonuses.map((key, index) => {
    const name = title(key), amount = item.stats.attributes[key];
    return <Fragment key={key}>{index > 0 && ' · '}<span className={tipStyles.word} {...hintRow(name)}>{amount > 0 ? '+' : ''}{amount} {hintLabel(name, tips[name]!)}</span></Fragment>;
  });
  const origin = item.origin ?? (item.catalogId.endsWith(':renown') ? 'renown' : 'shop');
  const elements = rules && isPveVersion(PVE_VERSION, rules.version) ? gearElementProfile(item.catalogId, origin, item.catalogVersion) : undefined;
  const drop = dropOnlyItem(item);
  const dropBox = drop && <div><strong>Drop-only</strong><p>Requires level {drop.tier}</p><p>Drops in {drop.source}.</p>
    <p>Uses tier 10 stats in Arena and tournaments.</p></div>;
  const numbers = <dl className={styles.stats} data-item-stats="">
    {itemStatLines(item, rules).map(([label, value]) => line(label, label, label === 'Attribute bonuses' && bonusLine ? bonusLine : value,
      label === 'Weight' ? styles.weight : undefined))}
  </dl>;
  const arenaBox = arena && <section className={styles.arena} aria-label="In the Arena" data-testid="arena-weapon">
    <h4>In the Arena</h4>
    <dl className={styles.stats}>{arena.map(([label, value]) => line(`Arena ${label}`, label, value))}</dl>
    {!drop && <p>{ARENA_WEAPON_NOTE}</p>}
  </section>;
  if (part === 'numbers') return numbers;
  if (part === 'extras') return <>{arenaBox}<GearElements profile={elements} />{dropBox}</>;
  return <>{dropBox}{numbers}<GearElements profile={elements} />{arenaBox}</>;
}

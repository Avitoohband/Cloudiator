'use client';

import { useEffect, useId, useState, type ReactNode, type RefObject } from 'react';
import type { OwnerState } from '@contracts/reads';
import { FORGE, forgedDamage, isWeapon, upgradeCost, upgradeOf } from '@domain/forge';
import type { Rules } from '@domain/types';
import { ItemIcon } from '../inventory/ItemPresentation';
import { itemName } from '../inventory/item-presentation';
import { gridColumns, rowFill, useGridPage } from '../inventory/grid-page';
import { useCloseOnTurn, usePhoneCard } from '../inventory/phone-card';
import { wearBadge, wearBadgeText } from '../inventory/gear';
import inventory from '../inventory/InventoryPanel.module.css';
import stats from '../inventory/ItemPresentation.module.css';
import { PanelFooter } from '../paging/PanelFooter';
import { Pager } from '../paging/Pager';
import { usePagedList } from '../paging/usePagedList';
import { AtlasIcon } from '../shops/ShopArt';
import { forgeBlock, spendableSalvage } from './forge-text';
import styles from './ForgePanel.module.css';

export function ForgePanel({ owner, rules, busy, preview, outcome, upgrade, goToInventory, active = true }: {
  owner: OwnerState; rules: Rules; busy: boolean; preview: boolean; outcome: ReactNode;
  upgrade(itemId: string): void; goToInventory(): void; active?: boolean;
}) {
  const weapons = owner.inventory.filter(isWeapon), have = spendableSalvage(owner);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const chosen = weapons.find(item => item.id === selectedId) ?? weapons[0];
  if (chosen && chosen.id !== selectedId) setSelectedId(chosen.id);
  const detailsId = `${useId()}-forge`;
  const { size, gridRef, readSize, canReflow } = useGridPage();
  const paged = usePagedList(weapons, { size, reflow: canReflow ? { key: item => item.id, selected: chosen?.id, readSize } : undefined });
  const phoneCard = usePhoneCard(weapons.length > 0);
  useEffect(() => { if (!active) phoneCard.close(false); }, [active, phoneCard.close]);
  useCloseOnTurn(phoneCard, paged.page, paged.listRef as RefObject<HTMLElement | null>);
  const inCard = !(phoneCard.phone && weapons.length > 0) || phoneCard.open;
  const rank = chosen ? upgradeOf(chosen) : 0, cost = upgradeCost(rank), full = rank >= FORGE.maxUpgrade;
  const short = cost !== null && have < cost;
  const block = chosen ? forgeBlock(chosen) : null;
  const now = chosen ? forgedDamage(chosen, rules) : 0;
  const next = chosen && !full ? forgedDamage({ ...chosen, upgrade: rank + 1 }, rules) : now;
  const step = Math.round((next - now) * 100) / 100;
  // As on every card (and the approved mockup's "Spear"), only an upgrade adds "+n" to the name.
  const name = chosen ? itemName(chosen) : '';
  return <section className={styles.panel} aria-label="Forge">
    <p className={styles.head}><span><AtlasIcon frame="salvage" size={14} /> Salvage <b>{have}</b></span><span>The Weaponsmith runs the forge.</span></p>
    <p className={`muted ${styles.intro}`}>Upgrade a weapon with salvage. Each upgrade adds damage, up to +3.</p>
    {!inCard && outcome}
    <div ref={phoneCard.hostRef} className={inventory.columns} data-card={phoneCard.phone && weapons.length ? phoneCard.open ? 'open' : 'closed' : undefined}>
      <div inert={phoneCard.open}>
        <div ref={phoneCard.anchorRef} className={`${inventory.gridScroll} ${inventory.paged}`}>
          <div ref={paged.listRef as RefObject<HTMLDivElement | null>} data-page-list=""><div ref={gridRef} className={`${inventory.grid} ${inventory.paged}`} role="group" aria-label="Your weapons" data-arrow-keys="">
            {paged.rows.map(item => {
              // The Inventory's tile words: a short mark for the eye ("Worn", "Next", "Listed"), the full status in the tile's name.
              const badge = wearBadge(owner, item), listed = item.reservation?.kind === 'listing';
              const status = listed ? 'Listed for sale' : badge ? wearBadgeText(badge, '') : '';
              const word = listed ? 'Listed' : badge ? (badge === 'wears-from' ? 'Next' : 'Worn') : '';
              return <button key={item.id} type="button" className={inventory.tile} data-testid={`forge-tile-${item.id}`} data-page-row="" data-rarity={item.rarity}
                aria-label={[itemName(item), `level ${item.tier} ${item.rarity}`, item.binding === 'bound' ? 'Account-bound' : 'Tradable', status].filter(Boolean).join(', ')}
                aria-pressed={chosen?.id === item.id} aria-controls={detailsId} onClick={event => { setSelectedId(item.id); phoneCard.show(event.currentTarget); }}>
                <ItemIcon catalogId={item.catalogId} /><span className={inventory.level} aria-hidden="true">L{item.tier}</span>
                {word && <span className={inventory.mark} data-mark={word.toLowerCase()} aria-hidden="true">{word}</span>}
                {upgradeOf(item) > 0 && <span className={styles.upgrade} data-upgrade={upgradeOf(item)} aria-hidden="true">+{upgradeOf(item)}</span>}
              </button>;
            })}
            {Array.from({ length: rowFill(paged.rows.length, gridColumns(size)) }, (_, n) => <span key={n} className={inventory.emptyCell} aria-hidden="true" />)}
          </div></div>
        </div>
        <p className={inventory.matchCount}>{weapons.length} weapon{weapons.length === 1 ? '' : 's'} · upgrades stay with the weapon</p>
      </div>
      <section ref={phoneCard.sheetRef} id={detailsId} aria-label="Forge card" className={inventory.details} onKeyDown={phoneCard.onKeyDown}>
        {phoneCard.phone && weapons.length > 0 && <button type="button" className={inventory.closeCard} data-sound="close" aria-label="Close item card" onClick={() => phoneCard.close()}>×</button>}
        {inCard && outcome}
        {chosen ? <article className={inventory.card} data-testid={`forge-item-${chosen.id}`} data-rarity={chosen.rarity}>
          <div className={inventory.cardHead}><ItemIcon catalogId={chosen.catalogId} size={48} /><div><h3>{name}</h3>
            <p>Level {chosen.tier} · {chosen.rarity} · {chosen.binding === 'bound' ? 'Account-bound' : 'Tradable'}</p></div></div>
          <dl className={stats.stats}>
            <div><dt>Damage</dt><dd>{now}{!full && <> → {next} <span className={styles.gain}>▲ {step}</span></>}</dd></div>
            {!full && <div><dt>Attack interval</dt><dd>{(chosen.stats.intervalMs / 1000).toFixed(3).replace(/0$/, '')} s</dd></div>}
            <div><dt>Upgrade</dt><dd>{full ? `+${rank} of ${FORGE.maxUpgrade}` : `+${rank} → +${rank + 1}`}</dd></div>
          </dl>
          <div className={inventory.sellBox}><h4>Upgrade</h4>
            {full ? <><p>Fully upgraded. +3 is the most a weapon gets for now.</p><p className={inventory.hint}>Higher upgrades come later, with forge materials such as copper and iron.</p></>
              : <><p><AtlasIcon frame="salvage" size={16} /> {cost} salvage · you have {have}</p>
                <button type="button" className={styles.upgradeButton} disabled={short || block !== null} aria-disabled={busy || undefined}
                  aria-describedby={short || block ? `${detailsId}-block` : undefined} onClick={() => { if (!busy) upgrade(chosen.id); }}>Upgrade to +{rank + 1}</button>
                {block && <p id={`${detailsId}-block`}>{block}</p>}
                {short ? <><p id={block ? undefined : `${detailsId}-block`} className={styles.warn}>You need {cost} salvage and have {have}.</p>
                  <p>Salvage unused gear in your Inventory. <button type="button" className={styles.link} onClick={goToInventory}>Go to Inventory ›</button></p></>
                  : <p className={inventory.hint}>{have - (cost ?? 0)} salvage left after this.</p>}
              </>}
          </div>
          <p className={inventory.hint}>An upgrade stays with the weapon when you wear, sell or list it. A worn weapon fights with it from your next fight.</p>
        </article> : <p>No weapons in your Inventory. <button type="button" className={styles.link} onClick={goToInventory}>Go to Inventory ›</button></p>}
      </section>
    </div>
    {active && weapons.length > 0 && <PanelFooter><Pager list={paged} /></PanelFooter>}
  </section>;
}

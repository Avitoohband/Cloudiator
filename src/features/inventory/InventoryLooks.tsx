'use client';

// 2.0.3 (idea 189, Avi's approved mockup 2026-12-10: "So need to do how it shows in the item grid, not only in the warn items"): Inventory's
// Cosmetics chip shows the banners, pets and skins the player owns as tiles, with Worn and New marks and a dashed tile to the shop. A tile's
// card has Wear or Take off (the same `set-looks` save as My gladiator › Cosmetics) and the way to all looks. Looks use no bag slot, so they
// never show under All and the slots line does not count them.
import type { OwnerState } from '@contracts/reads';
import type { SeasonPass } from '@/lib/api/season-pass';
import { lookCatalog, type LookEntry, type LookKind } from '../character/look-catalog';
import { LookArt, lookSourceLine } from '../character/CosmeticsTab';
import styles from './InventoryPanel.module.css';

const KIND_ORDER: Record<LookKind, number> = { banner: 0, pet: 1, skin: 2 };
const KIND_WORD: Record<LookKind, string> = { banner: 'Banner', pet: 'Pet', skin: 'Skin' };
/** Where a look shows (the approved card's line). */
export const LOOK_WHERE: Record<LookKind, string> = {
  banner: 'Shows on your gladiator card and Showoff card.',
  pet: 'Follows your gladiator in the camp.',
  skin: 'Changes how your gladiator looks. Skins change looks only.',
};

/** The owned looks the chip shows (never the Normal look): fresh ones first, then banners, pets and skins; `query` keeps those whose name has it. */
export function inventoryLooks(owner: OwnerState, fresh: ReadonlySet<string>, query = '', pass: SeasonPass | null = null): LookEntry[] {
  const text = query.trim().toLowerCase();
  // New first, then banners, pets and skins, each in the catalog's order with nothing worn: wearing a look never moves its tile (small
  // fixes; the Cosmetics tab freezes its own order).
  const bare = owner.looks ? { ...owner, looks: { ...owner.looks, banner: 'none', pet: null, skin: null } } as OwnerState : owner;
  const order = lookCatalog(bare, pass).map(look => look.key), at = (key: string) => order.indexOf(key);
  return lookCatalog(owner, pass)
    .filter(look => look.owned && (!text || look.name.toLowerCase().includes(text)))
    .sort((a, b) => Number(fresh.has(b.key)) - Number(fresh.has(a.key)) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || at(a.key) - at(b.key));
}

/** A look's tile in the grid: its picture, New top-left, Worn top-right (as a worn piece's tile). */
export function LookTile({ look, owner, fresh, chosen, controls, onChoose }: {
  look: LookEntry; owner: OwnerState; fresh: boolean; chosen: boolean; controls?: string; onChoose(tile: HTMLElement): void;
}) {
  return <button type="button" className={`${styles.tile} ${styles.lookTile}`} data-look-tile={look.key} aria-pressed={chosen} aria-controls={controls}
    aria-label={[look.name, look.worn && 'worn', fresh && 'new'].filter(Boolean).join(', ')} onClick={event => onChoose(event.currentTarget)}>
    <span className={styles.lookArt} aria-hidden="true"><LookArt look={look} owner={owner} size={36} /></span>
    {fresh && <span className={`${styles.mark} ${styles.lookNew}`} aria-hidden="true">New</span>}
    {look.worn && <span className={styles.mark} data-mark="worn" aria-hidden="true">Worn</span>}
  </button>;
}

/** The dashed last tile: the Supporter shop's Featured page. */
export function ShopLooksTile({ onOpen }: { onOpen(): void }) {
  return <button type="button" className={`${styles.tile} ${styles.lookMore}`} data-more-looks="" onClick={onOpen}>More looks in the shop ›</button>;
}

/**
 * The chosen look's card. Wear and Take off are one button in one place, so the focus stays on it when it turns over; the line under it
 * says the outcome of the last Wear or Take off made from this card.
 */
export function LookCard({ look, owner, pass = null, busy, notice, error, onWear, onTakeOff, openLooks }: {
  look: LookEntry; owner: OwnerState; pass?: SeasonPass | null; busy: boolean; notice: string; error: string; onWear(): void; onTakeOff(): void; openLooks(): void;
}) {
  return <article className={`${styles.card} ${styles.lookCard}`} data-look-card={look.key}>
    <div className={styles.cardHead}>
      <span className={styles.lookCardArt} aria-hidden="true"><LookArt look={look} owner={owner} size={44} /></span>
      <div><h3>{look.name}</h3><p>{KIND_WORD[look.kind]} · {lookSourceLine(look, pass)}</p></div>
    </div>
    <p>{LOOK_WHERE[look.kind]}</p>
    <p className={styles.lookQuiet}>No combat bonus · uses no bag slot</p>
    <div className={styles.lookAction}>
      {look.worn && <span className={styles.lookWearing}><span aria-hidden="true">✓ </span>Wearing</span>}
      {look.worn
        ? <button type="button" aria-label={`Take off, ${look.name}`} aria-disabled={busy || undefined} onClick={onTakeOff}>Take off</button>
        : <button type="button" className={styles.lookWear} aria-label={`Wear, ${look.name}`} aria-disabled={busy || undefined} onClick={onWear}>Wear</button>}
    </div>
    {error ? <p className={styles.lookError} role="alert">{error}</p> : <p className={styles.lookNotice} role="status">{notice}</p>}
    <button type="button" className={styles.lookAll} onClick={openLooks}>All looks: My gladiator › Cosmetics ›</button>
  </article>;
}

'use client';

import { useEffect, useId, useRef } from 'react';
import type { OpenGift } from '@contracts/reads';
import { PotionArt } from '../inventory/PotionArt';
import { GoldCoin } from '../welcome-gift/GoldCoin';
import { AtlasIcon } from '../shops/ShopArt';
import styles from '../welcome-gift/welcome-gift.module.css';
import type { GiftView } from './useGifts';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** The last day a gift can be claimed: the UTC calendar day before it closes, as `4 January`. */
export function claimByDate(closesAtMs: number): string {
  const day = new Date(closesAtMs - 1);
  return `${day.getUTCDate()} ${MONTHS[day.getUTCMonth()]}`;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What the gift gave, in words: `3 Health potions, 3 Stamina potions, 200 gold and full stamina`. Only what the gift gives. */
export function giftWords(gift: Pick<OpenGift, 'gold' | 'healthPotions' | 'staminaPotions' | 'refillStamina'>): string {
  const parts = [
    ...(gift.healthPotions > 0 ? [plural(gift.healthPotions, 'Health potion')] : []),
    ...(gift.staminaPotions > 0 ? [plural(gift.staminaPotions, 'Stamina potion')] : []),
    ...(gift.gold > 0 ? [`${gift.gold} gold`] : []),
    ...(gift.refillStamina ? ['full stamina'] : [])];
  return parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/**
 * Patch 2.0.5 (Avi, 2026-12-21): the reusable gift card, the Welcome gift card's twin (same look and focus rules). The title and message
 * are the gift's own; only the things it gives are listed. A labelled dialog over the camp (not modal); Escape is Later. While a claim waits for a new slot (Patch 2.0.6) the status line says so, Claim reads Waiting…, and Later, × and Escape stop the tries. A gift the server
 * refused (`redeemed`, `ended`) says why in one line, with only a Close button; closing it closes it for good.
 */
export function GiftCard({ gift, state, failed, stillBusy, onClaim, onLater, onOpenBag, onClose }: {
  gift: OpenGift; state: GiftView; failed: boolean; stillBusy: boolean;
  onClaim(): void; onLater(): void; onOpenBag(): void; onClose(): void;
}) {
  const titleId = useId();
  const primary = useRef<HTMLButtonElement>(null);
  const later = useRef<HTMLButtonElement>(null);
  const busy = state === 'busy';
  const waiting = state === 'waiting';
  useEffect(() => {
    // While it waits for a new slot the Claim button is off, so the focus goes to Later: Escape still reaches the card.
    if (state === 'waiting') later.current?.focus({ preventScroll: true });
    else if (state !== 'busy') primary.current?.focus({ preventScroll: true });
  }, [state, failed]);
  const bag = state === 'claimed' || state === 'full';
  const refused = state === 'redeemed' || state === 'ended';
  return <section className={styles.card} role="dialog" aria-labelledby={titleId} data-gift="" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <div className={styles.head}>
      <div>
        <p className={styles.eyebrow}>A gift from the crew</p>
        <h2 id={titleId}>{gift.title}</h2>
        <p className={styles.sub}>{gift.message}</p>
      </div>
      <button type="button" className={styles.close} data-sound="close" aria-label="Close" disabled={busy} onClick={onClose}>×</button>
    </div>
    {refused ? <div className={styles.body}>
      <p className={styles.warn} role="alert">{state === 'redeemed' ? 'You already claimed this gift.' : 'This gift has ended.'}</p>
      <div className={styles.row}>
        <button ref={primary} type="button" className={styles.primary} onClick={onClose} data-sound="close">Close</button>
      </div>
    </div> : <div className={styles.body}>
      <ul className={styles.items} aria-label="In the gift">
        {gift.healthPotions > 0 && <li><PotionArt potion="health-potion" size={48} /><span className={styles.amount}>× {gift.healthPotions}</span><span className={styles.name}>Health potion</span></li>}
        {gift.staminaPotions > 0 && <li><PotionArt potion="stamina-potion" size={48} /><span className={styles.amount}>× {gift.staminaPotions}</span><span className={styles.name}>Stamina potion</span></li>}
        {gift.gold > 0 && <li><GoldCoin size={48} /><span className={styles.amount}>{gift.gold}</span><span className={styles.name}>Gold</span></li>}
        {gift.refillStamina && <li><AtlasIcon frame="stamina" size={48} /><span className={styles.name}>Full stamina</span></li>}
      </ul>
      <p className={state === 'claimed' ? styles.done : waiting ? styles.wait : styles.sr} role="status">
        {state === 'claimed' && <span>Added: <b>{giftWords(gift)}</b>.</span>}
        {waiting && 'A new slot is starting. Your gift comes in a minute.'}
      </p>
      {state === 'full' && <p className={styles.warn} role="alert">Your bag is full. Make room for the potions, then claim again. The gift keeps waiting.</p>}
      {failed && !bag && <p className={styles.warn} role="alert">{stillBusy ? 'The camp is still busy. Try again in a minute.' : 'The gift could not be claimed. Try again in a moment.'}</p>}
      <div className={styles.row}>
        {bag
          ? <button ref={primary} type="button" className={styles.primary} onClick={onOpenBag}>Open bag</button>
          : <button ref={primary} type="button" className={styles.primary} disabled={busy || waiting} onClick={onClaim}>{waiting ? 'Waiting…' : busy ? 'Claiming…' : 'Claim gift'}</button>}
        <button ref={later} type="button" data-sound="close" className={styles.secondary} disabled={busy} onClick={state === 'claimed' ? onClose : onLater}>
          {state === 'claimed' ? 'Close' : 'Later'}
        </button>
      </div>
      {!bag && <p className={styles.note}>One per gladiator. Claim it by {claimByDate(gift.closesAtMs)}.</p>}
    </div>}
  </section>;
}

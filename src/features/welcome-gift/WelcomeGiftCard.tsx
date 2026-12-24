'use client';

import { useEffect, useId, useRef } from 'react';
import { PotionArt } from '../inventory/PotionArt';
import { GoldCoin } from './GoldCoin';
import type { WelcomeGiftView } from './useWelcomeGift';
import styles from './welcome-gift.module.css';

/**
 * Patch 2.0.3 (Avi, 2026-12-09, mockup "Approve, build it"): the Welcome gift card. Copy is word for word from the approved mockup. A
 * labelled dialog over the camp (not modal: the camp stays usable); Escape is Later. While a claim waits for a new slot (Patch 2.0.6) the status line says so, Claim reads Waiting…, and Later, × and Escape stop the tries. The primary button takes the focus whenever the card's
 * look changes (Claim gift, then Open bag), so a keyboard player never loses it to a button that went away.
 */
export function WelcomeGiftCard({ name, state, failed, stillBusy, onClaim, onLater, onOpenBag, onClose }: {
  name: string; state: WelcomeGiftView; failed: boolean; stillBusy: boolean;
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
  return <section className={styles.card} role="dialog" aria-labelledby={titleId} data-welcome-gift="" onKeyDown={event => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    if (!busy) onClose();
  }}>
    <div className={styles.head}>
      <div>
        <p className={styles.eyebrow}>Welcome gift</p>
        <h2 id={titleId}>Welcome to the camp, {name}!</h2>
        <p className={styles.sub}>A starter pack for your first days. It goes straight to your bag.</p>
      </div>
      <button type="button" className={styles.close} data-sound="close" aria-label="Close" disabled={busy} onClick={onClose}>×</button>
    </div>
    <div className={styles.body}>
      <ul className={styles.items} aria-label="In the gift">
        <li><PotionArt potion="health-potion" size={48} /><span className={styles.amount}>× 3</span><span className={styles.name}>Health potion</span></li>
        <li><PotionArt potion="stamina-potion" size={48} /><span className={styles.amount}>× 3</span><span className={styles.name}>Stamina potion</span></li>
        <li><GoldCoin size={48} /><span className={styles.amount}>100</span><span className={styles.name}>Gold</span></li>
      </ul>
      <p className={state === 'claimed' ? styles.done : waiting ? styles.wait : styles.sr} role="status">
        {state === 'claimed' && <span>Added to your bag: <b>3 Health potions, 3 Stamina potions and 100 gold</b>.</span>}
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
      {!bag && <p className={styles.note}>One gift per gladiator. If you close it, it waits here for your next visit.</p>}
    </div>
  </section>;
}

'use client';

// 2.0.4: one paid card of the Weapon skins and Dyes pages. A weapon skin is bought once with PayPal; a dye is bought with PayPal as often
// as the player likes (each order adds units to the dye stock), and a single dye can also be bought with 200 renown. The checkout
// lifecycle is the shop's own (`useCheckout`); a dye card is never owned and returns to idle after a completed order.
import { useId, useRef, useState, useEffect, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { skuName, type Sku } from '@contracts/payments';
import { DYE_NAMES, dyesOfSku, isDyePackSku, isDyeSku, type DyeId, type DyeSku } from '@domain/dyes';
import type { GameGateway } from '@/lib/api/gateway';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';
import { CurrencyIcon } from '../shops/ShopArt';
import { useOutcomeFocus } from '../shell/focus-lost';
import { SUPPORTER_TEXT as TEXT, checkoutError, dyeAdded, dyeRenownConfirm, pendingText } from './supporter-text';
import { useCheckout, type PayPalReturn } from './useCheckout';
import { SupporterDialog } from './SupporterDialog';
import styles from './supporter.module.css';

type CatalogItem = SupporterShopRead['catalog'][number];
export type TryTarget = { weaponSkin?: import('@domain/weapon-skins').WeaponSkinId; dye?: DyeId };
export type SectionProps = {
  owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>; preview: boolean; openLooks(): void;
  /** The PayPal return that belongs to a sku (only that card handles it). */
  referenceFor(sku: Sku): PayPalReturn | null; onReturnHandled?(orderId: string): void;
  /** Opens the fitting room with this look; a no-op until the fitting room exists (Task 11). */
  onTry(target: TryTarget): void;
};

function RenownLabel({ price }: { price: number }) {
  return <>Buy for <CurrencyIcon currency="renown" size={14} /> {price} renown</>;
}

export function PaidItemCard({ item, icon, detail, tryLabel, onTry, section, compact, needs }: {
  item: CatalogItem; icon: ReactNode; detail?: ReactNode; tryLabel?: string; onTry?(): void; section: Omit<SectionProps, 'onTry'>; compact?: boolean;
  /** 2.0.7: what the item needs first ("Needs the Winged cat" on a coat whose pet is not the player's); its Buy is off. */
  needs?: string;
}) {
  const { owner, gateway, shop, refresh, preview, openLooks, referenceFor, onReturnHandled } = section;
  const heading = useId();
  const sku = item.sku, name = skuName(sku), price = formatPrice(item.amountMinor, item.currency);
  const dye = isDyeSku(sku) || isDyePackSku(sku);
  const color = isDyeSku(sku) ? dyesOfSku(sku as DyeSku)[0] : null;
  const flow = useCheckout(sku, { gateway, owner, shop, refresh, reference: referenceFor(sku), onReturnHandled });
  const [previewMessage, setPreviewMessage] = useState(false), [renownOpen, setRenownOpen] = useState(false);
  const [renownBusy, setRenownBusy] = useState(false), [renownError, setRenownError] = useState(''), [renownDone, setRenownDone] = useState(false);
  const attempt = useRef<GameCommand | null>(null), lock = useRef(false), alive = useRef(false);
  const { outcome, begin, end, target } = useOutcomeFocus(renownBusy);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const available = Math.max(0, owner.wallets.renown - owner.reservedFees.renown);
  const renownPrice = color && item.renownPrice !== null ? item.renownPrice : null;
  const waiting = flow.state === 'opening' || flow.state === 'confirming' || flow.state === 'pending' || (flow.state === 'error' && flow.code === 'review');
  const owned = !dye && (flow.state === 'owned' || !!owner.looks?.owned.includes(sku));
  const buyDisabled = waiting || !shop.checkoutOpen || renownBusy || (!!needs && !owned);
  const receipt = flow.paymentConfirmed && (dye ? flow.state === 'idle' : flow.state === 'owned');
  function confirmPayPal() {
    if (buyDisabled) return;
    setRenownDone(false);
    if (preview) setPreviewMessage(true); else flow.confirm();
  }
  async function buyRenown() {
    setRenownOpen(false);
    if (preview) { setPreviewMessage(true); return; }
    if (lock.current || waiting || renownPrice === null || color === null) return;
    lock.current = true; begin(); setRenownBusy(true); setRenownError(''); setRenownDone(false);
    const command = attempt.current ?? { kind: 'buy-dye' as const, operationId: crypto.randomUUID(), color };
    attempt.current = command;
    try {
      const result = await gateway.command(command);
      if (!alive.current) return;
      // Keep the same operation until the confirming read succeeds, including a lost owner-read response.
      if (result.ok) { await refresh(); attempt.current = null; if (alive.current) setRenownDone(true); }
      else {
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
        setRenownError(result.code === 'action-limit' ? ACTION_LIMIT_TEXT : result.code === 'insufficient-funds'
          ? `Not enough available renown (${available})` : TEXT.commandUnknown);
      }
    } catch { if (alive.current) setRenownError(TEXT.commandUnknown); }
    finally { lock.current = false; end(); if (alive.current) setRenownBusy(false); }
  }
  const added = dyeAdded(dye ? dyesOfSku(sku as DyeSku).map(id => DYE_NAMES[id]) : []);
  return <article className={compact ? `${styles.card} ${styles.swatch}` : styles.card} data-sku={sku} data-payment-state={flow.state} aria-labelledby={heading}>
    <div className={styles.itemArt} aria-hidden="true">{icon}</div>
    <h3 id={heading}>{name}</h3>
    {detail}
    {needs && !owned && <p className={styles.needs} data-needs-pet="">{needs}</p>}
    <p className={styles.price}>{price}{dye ? renownPrice !== null && <> or <CurrencyIcon currency="renown" size={14} /> {renownPrice} renown</> : ' · one time'}</p>
    {flow.state === 'opening' && <div role="status" className={styles.notice}><b><span aria-hidden="true" className={styles.spinner} />{TEXT.opening}</b><p>{TEXT.openingHelp}</p></div>}
    {flow.state === 'confirming' && <div role="status" className={styles.notice}><b>{TEXT.confirming}</b><progress aria-label={TEXT.confirming} /><p>{TEXT.confirmingHelp}</p></div>}
    {receipt && <p className={styles.good} role="status">{dye ? `${TEXT.confirmed} ${added}` : TEXT.confirmed}</p>}
    {renownDone && <p className={styles.good} role="status">{added}</p>}
    {flow.state === 'cancelled' && <p role="status">{TEXT.cancelled}</p>}
    {flow.state === 'pending' && <p className={styles.pending} role="status">{pendingText(sku)}</p>}
    {flow.state === 'failed' && <p className={styles.error} role="alert">{TEXT.failed}</p>}
    {flow.state === 'error' && <p className={styles.error} role="alert">{flow.code === 'review' ? TEXT.review : checkoutError(flow.code)}</p>}
    {previewMessage && <p role="status">{TEXT.preview}</p>}
    <div className={styles.actions}>
      {owned ? <><button type="button" disabled>✓ Owned</button><button type="button" className={styles.link} onClick={openLooks}>{TEXT.choose}</button></>
        : <button type="button" className={styles.primary} disabled={buyDisabled} aria-label={!waiting && flow.state !== 'failed' ? `Buy ${name} for ${price}` : undefined}
          onClick={confirmPayPal}>
          {flow.state === 'pending' ? 'Payment pending' : flow.state === 'opening' ? TEXT.opening : flow.state === 'confirming' ? TEXT.confirming
            : flow.state === 'failed' ? `Try again · ${price}` : `Buy for ${price}`}
        </button>}
      {renownPrice !== null && <>
        <button type="button" disabled={waiting || available < renownPrice} aria-disabled={renownBusy || undefined} aria-busy={renownBusy || undefined}
          aria-label={`Buy ${name} for ${renownPrice} renown`}
          onClick={() => { if (!renownBusy) { setRenownDone(false); if (preview) setPreviewMessage(true); else setRenownOpen(true); } }}><RenownLabel price={renownPrice} /></button>
        {available < renownPrice && <p className={styles.error}>Not enough available renown ({available})</p>}
        {renownError && <p ref={outcome} tabIndex={-1} {...target} role="alert" className={styles.error}>{renownError}</p>}
      </>}
      {onTry && tryLabel && <button type="button" aria-label={`${tryLabel}: ${name}`} onClick={onTry}>{tryLabel}</button>}
    </div>
    <SupporterDialog open={flow.state === 'confirm' && !owned} title={`Buy ${name}`} confirm="Continue to PayPal"
      onConfirm={() => { if (!owned) void flow.create(); }} onClose={flow.dismiss}>
      <p>{TEXT.confirm(name, price)}</p><p>{TEXT.checkoutHelp}</p>
    </SupporterDialog>
    {renownPrice !== null && color !== null && <SupporterDialog open={renownOpen} title={`Buy ${name}`} confirm={<RenownLabel price={renownPrice} />}
      onConfirm={() => void buyRenown()} onClose={() => setRenownOpen(false)}>
      <p>{dyeRenownConfirm(available, DYE_NAMES[color])}</p>
    </SupporterDialog>}
  </article>;
}

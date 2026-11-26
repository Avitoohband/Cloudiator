'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { isLegacySku, isSeasonPassSku, skuName, type CoreSku, type SeasonPassSku } from '@contracts/payments';
import { isSkinSku, SKINS, type SkinId } from '@domain/skins';
import type { GameGateway } from '@/lib/api/gateway';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';
import { ItemIcon } from '../inventory/ItemPresentation';
import { ActorPortrait } from '../character/ActorPortrait';
import { CurrencyIcon } from '../shops/ShopArt';
import { focusLost, useOutcomeFocus } from '../shell/focus-lost';
import { SUPPORTER_ITEMS, SUPPORTER_TEXT as TEXT, bagSlotsLine, checkoutError, couponError, couponSuccess, pendingText, renownConfirm, supporterReadKey } from './supporter-text';
import { coalescedRead, useCheckout, type PayPalReturn } from './useCheckout';
import { PlayerSeasonProduct, type SeasonShop } from '../season-pass/SeasonPassShop';
import styles from './supporter.module.css';

type CatalogItem = SupporterShopRead['catalog'][number];
/** Tab and Shift+Tab wrap inside the dialog: Chrome's native modal lets Tab leave the last control for the browser's own UI. */
function trapTab(event: KeyboardEvent<HTMLDialogElement>) {
  if (event.key !== 'Tab') return;
  const controls = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
  if (!controls.length) return;
  const first = controls[0], last = controls[controls.length - 1], at = document.activeElement;
  if (event.shiftKey ? at === first || !controls.includes(at as HTMLElement) : at === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Modal focus containment (native showModal plus trapTab), Escape and focus restoration; no provider popup or form submission. */
export function SupporterDialog({ open, title, children, id, closeLabel = 'Not now', confirm, confirmLabel, onConfirm, onClose }: {
  open: boolean; title: string; children: ReactNode; id?: string; closeLabel?: string; confirm?: ReactNode; confirmLabel?: string; onConfirm?(): void; onClose(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  return <dialog id={id} ref={dialog} className={styles.dialog} aria-labelledby={heading} onCancel={onClose} onKeyDown={trapTab} onClose={() => { if (open) onClose(); }}>
    <h2 id={heading}>{title}</h2>{children}<div className={styles.buttons}>
      <button type="button" autoFocus onClick={onClose}>{closeLabel}</button>
      {confirm != null && <button type="button" className={styles.primary} aria-label={confirmLabel}
        onClick={() => { dialog.current?.close(); onConfirm?.(); }}>{confirm}</button>}
    </div>
  </dialog>;
}
export function OpeningNotice() {
  return <><b><span aria-hidden="true" className={styles.spinner} data-payment-spinner="" />{TEXT.opening}</b><p>{TEXT.openingHelp}</p></>;
}
export function CouponSuccessLine({ sku, capacity, openLooks }: { sku: CoreSku; capacity: number; openLooks(): void }) {
  const line = couponSuccess(sku, capacity);
  return sku === 'bag-slots' ? <>{line}</> : <>{line.slice(0, -TEXT.choose.length)}<button type="button" className={styles.link} onClick={openLooks}>{TEXT.choose}</button></>;
}
function RenownButtonLabel({ price }: { price: number }) {
  const label = TEXT.renownButton(price), amount = `${price} renown`;
  return <>{label.slice(0, -amount.length)}<CurrencyIcon currency="renown" size={14} />{amount}</>;
}
const PREVIEW_APPEARANCE = { body: 'female', hair: 'short', skin: 4, hairColor: 1, cloth: 0 } as const;
function SkinPortrait({ id, scale }: { id: SkinId; scale: number }) {
  return <ActorPortrait actor={{ gladiatorId: `preview-skin-${id}`, appearance: PREVIEW_APPEARANCE, equipmentSilhouettes: [],
    looks: { skin: id, banner: null, pet: null } }} showGear={false} previewScale={scale} />;
}
function PaidCard({ item, owner, gateway, shop, refresh, preview, openLooks, reference, onReturnHandled }: {
  item: CatalogItem; owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>; preview: boolean;
  openLooks(): void; reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void;
}) {
  const heading = useId(), previewId = useId(), price = formatPrice(item.amountMinor, item.currency);
  const skin = isSkinSku(item.sku) ? item.sku.slice(5) as SkinId : null;
  const legacy = isLegacySku(item.sku) ? SUPPORTER_ITEMS[item.sku] : null;
  const name = legacy?.name ?? skuName(item.sku), description = skin ? SKINS[skin].description : legacy?.description;
  const flow = useCheckout(item.sku, { gateway, owner, shop, refresh, reference, onReturnHandled });
  const [previewOpen, setPreviewOpen] = useState(false), [previewMessage, setPreviewMessage] = useState(false);
  const [renownOpen, setRenownOpen] = useState(false), [renownBusy, setRenownBusy] = useState(false);
  const [renownError, setRenownError] = useState('');
  const attempt = useRef<GameCommand | null>(null), lock = useRef(false), alive = useRef(false);
  const notice = useRef<HTMLElement | null>(null), previousState = useRef(flow.state);
  const noticeRef = (element: HTMLElement | null) => { notice.current = element; };
  const { outcome: renownOutcome, begin, end, target } = useOutcomeFocus(renownBusy);
  useLayoutEffect(() => {
    const before = previousState.current; previousState.current = flow.state;
    if (before !== flow.state && ['confirm', 'opening', 'confirming'].includes(before) && focusLost()) notice.current?.focus();
  }, [flow.state]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const bag = item.sku === 'bag-slots', bought = owner.looks?.bagSlotsBought ?? Math.max(0, Math.min(3, Math.floor((owner.inventoryCapacity - 60) / 10)));
  const maximum = bag && bought >= item.maxPerAccount, available = Math.max(0, owner.wallets.renown - owner.reservedFees.renown);
  const waiting = flow.state === 'opening' || flow.state === 'confirming' || flow.state === 'pending' || (flow.state === 'error' && flow.code === 'review');
  const renownPrice = item.renownPrice;
  const owned = !bag && (flow.state === 'owned' || (skin !== null && owner.looks?.owned.includes(item.sku)));
  const buyDisabled = waiting || maximum || !shop.checkoutOpen || renownBusy;
  function confirmPayPal() {
    if (preview) setPreviewMessage(true);
    else flow.confirm();
  }
  async function buyRenown() {
    setRenownOpen(false);
    if (preview) { setPreviewMessage(true); return; }
    if (lock.current || maximum || waiting || renownPrice === null) return;
    lock.current = true; begin(); setRenownBusy(true); setRenownError('');
    const command = attempt.current ?? { kind: 'buy-bag-slots', operationId: crypto.randomUUID() };
    attempt.current = command;
    try {
      const result = await gateway.command(command);
      if (!alive.current) return;
      // Keep the same operation until the confirming read succeeds, including a lost owner-read response.
      if (result.ok) { await refresh(); attempt.current = null; }
      else {
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
        setRenownError(result.code === 'action-limit' ? ACTION_LIMIT_TEXT : result.code === 'insufficient-funds'
          ? `Not enough available renown (${available})` : result.code === 'owned' ? bagSlotsLine(3, owner.inventoryCapacity) : TEXT.commandUnknown);
      }
    } catch { if (alive.current) setRenownError(TEXT.commandUnknown); }
    finally { lock.current = false; end(); if (alive.current) setRenownBusy(false); }
  }
  return <article className={styles.card} data-sku={item.sku} data-payment-state={flow.state} aria-labelledby={heading}>
    <h3 id={heading}>{legacy && <ItemIcon catalogId={item.sku} size={32} />}{name}</h3>
    {legacy && <p className={styles.type}>{legacy.type}</p>}
    {skin && <div className={styles.skinThumbnail} aria-hidden="true"><SkinPortrait id={skin} scale={1} /></div>}
    <p>{description}</p>
    <p className={styles.price}>{price}{bag ? renownPrice !== null && <> or <CurrencyIcon currency="renown" size={14} /> {renownPrice} renown</> : ' · one time'}</p>
    {bag && bought > 0 && <p ref={renownError ? undefined : renownOutcome} tabIndex={-1} {...(renownError ? {} : target)} className={styles.good} role="status">{bagSlotsLine(bought, owner.inventoryCapacity)}</p>}
    {flow.state === 'opening' && <div ref={noticeRef} tabIndex={-1} role="status" className={styles.notice}><OpeningNotice /></div>}
    {flow.state === 'confirming' && <div ref={noticeRef} tabIndex={-1} role="status" className={styles.notice}><b>{TEXT.confirming}</b><progress aria-label={TEXT.confirming} /><p>{TEXT.confirmingHelp}</p></div>}
    {flow.state === 'owned' && <p ref={noticeRef} tabIndex={-1} className={styles.good} role="status">{TEXT.confirmed}</p>}
    {flow.state === 'cancelled' && <p role="status">{TEXT.cancelled}</p>}
    {flow.state === 'pending' && <p ref={noticeRef} tabIndex={-1} className={styles.pending} role="status">{pendingText(item.sku)}</p>}
    {flow.state === 'failed' && <p className={styles.error} role="alert">{TEXT.failed}</p>}
    {flow.state === 'error' && <p ref={noticeRef} tabIndex={-1} className={styles.error} role="alert">{flow.code === 'review' ? TEXT.review : checkoutError(flow.code)}</p>}
    {previewMessage && <p role="status">{TEXT.preview}</p>}
    <div className={styles.actions}>
      {skin && <button type="button" aria-label={`Preview ${name}`} aria-haspopup="dialog" aria-controls={previewId} onClick={() => setPreviewOpen(true)}>Preview</button>}
      {owned ? <><button type="button" disabled>✓ Owned</button><button type="button" className={styles.link} onClick={openLooks}>{skin ? TEXT.skinLooks : TEXT.choose}</button></>
        : <button type="button" className={styles.primary} disabled={buyDisabled}
          aria-label={skin && !waiting && flow.state !== 'failed' ? `Buy ${name} for ${price}` : undefined}
          onClick={confirmPayPal}>
          {flow.state === 'pending' ? 'Payment pending' : flow.state === 'opening' ? TEXT.opening : flow.state === 'confirming' ? TEXT.confirming
            : flow.state === 'failed' ? `Try again · ${price}` : `Buy for ${price}`}
        </button>}
      {bag && renownPrice !== null && <>
        <button type="button" disabled={maximum || waiting || available < renownPrice} aria-disabled={renownBusy || undefined} aria-busy={renownBusy || undefined}
          onClick={() => { if (!renownBusy) { if (preview) setPreviewMessage(true); else setRenownOpen(true); } }}><RenownButtonLabel price={renownPrice} /></button>
        {!maximum && available < renownPrice && <p className={styles.error}>Not enough available renown ({available})</p>}
        {renownError && <p ref={renownOutcome} tabIndex={-1} {...target} role="alert" className={styles.error}>{renownError}</p>}
      </>}
    </div>
    {skin && <SupporterDialog id={previewId} open={previewOpen} title={name} closeLabel="Close" onClose={() => setPreviewOpen(false)}
      confirm={owned ? TEXT.skinLooks : buyDisabled ? undefined : `Buy for ${price}`} confirmLabel={!owned ? `Buy ${name} for ${price}` : undefined}
      onConfirm={() => { setPreviewOpen(false); if (owned) openLooks(); else if (!buyDisabled) confirmPayPal(); }}>
      {previewOpen && <><div className={styles.skinPreview} data-skin-preview={skin}><SkinPortrait id={skin} scale={2} /></div>
        <p>{description}</p><p>{TEXT.skinIntro}</p></>}
    </SupporterDialog>}
    <SupporterDialog open={flow.state === 'confirm' && !owned} title={`Buy ${name}`} confirm="Continue to PayPal" onConfirm={() => { if (!owned) void flow.create(); }} onClose={flow.dismiss}>
      <p>{TEXT.confirm(name, price)}</p><p>{TEXT.checkoutHelp}</p>
    </SupporterDialog>
    {bag && renownPrice !== null && <SupporterDialog open={renownOpen} title={TEXT.renownTitle} confirm={<RenownButtonLabel price={renownPrice} />} onConfirm={() => void buyRenown()} onClose={() => setRenownOpen(false)}>
      <p>{renownConfirm(available, owner.inventoryCapacity, renownPrice)}</p>
    </SupporterDialog>}
  </article>;
}
export function SupporterShop({ owner, gateway, refresh, preview = false, openLooks, reference, onReturnHandled, initialShop, season }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; preview?: boolean; openLooks(): void;
  reference?: PayPalReturn | null;
  onReturnHandled?(orderId: string): void;
  /** Optional already-read data; the live view still revalidates it on mount. */
  initialShop?: SupporterShopRead;
  season?: SeasonShop;
}) {
  const [shop, setShop] = useState<SupporterShopRead | null>(initialShop ?? null), [failed, setFailed] = useState(false);
  const [returnedSeason, setReturnedSeason] = useState<SeasonPassSku | null>(null);
  const [code, setCode] = useState(''), [couponBusy, setCouponBusy] = useState(false), [couponResult, setCouponResult] = useState<{ sku: CoreSku } | string | null>(null);
  const alive = useRef(false), version = useRef(0), couponLock = useRef(false), attempt = useRef<GameCommand | null>(null);
  const { outcome: couponOutcome, begin, end, target } = useOutcomeFocus(couponBusy);
  const id = useId(), skinsHeading = useId();
  const readKey = JSON.stringify([supporterReadKey(owner), season?.pass?.season?.sku, season?.pass?.progress?.access]);
  const read = useMemo(() => coalescedRead(() => gateway.supporterShop()), [gateway, readKey]);
  const reload = useCallback(async () => {
    const ticket = ++version.current;
    try { const data = await read(); if (alive.current && version.current === ticket) { setShop(data); setFailed(false); } }
    catch { if (alive.current && version.current === ticket) setFailed(true); }
  }, [read]);
  useEffect(() => { alive.current = true; void reload(); return () => { alive.current = false; version.current++; }; }, [reload]);
  const update = useCallback(async () => { await refresh(); }, [refresh]);
  async function redeem() {
    if (couponLock.current) return;
    if (preview) { setCouponResult(TEXT.preview); return; }
    couponLock.current = true; begin(); setCouponBusy(true); setCouponResult(null);
    const command = attempt.current?.kind === 'redeem-coupon' && attempt.current.code === code ? attempt.current
      : { kind: 'redeem-coupon' as const, operationId: crypto.randomUUID(), code };
    attempt.current = command;
    try {
      const result = await gateway.command<{ sku?: CoreSku }>(command);
      if (!alive.current) return;
      if (result.ok) {
        await update(); attempt.current = null; setCode('');
        // Fallback for an older command response without its SKU.
        if (alive.current) setCouponResult(isLegacySku(result.value?.sku) ? { sku: result.value.sku } : 'Coupon redeemed. Your items have been refreshed.');
      } else {
        if (!['processing', 'unavailable', 'rate-limited'].includes(result.code)) attempt.current = null;
        setCouponResult(couponError(result.code));
      }
    } catch { if (alive.current) setCouponResult(TEXT.commandUnknown); }
    finally { couponLock.current = false; end(); if (alive.current) setCouponBusy(false); }
  }
  const returnedOrder = reference && shop?.orders.find(order => order.id === reference.orderId);
  const skins = shop?.catalog.filter(item => isSkinSku(item.sku)) ?? [];
  const card = (item: CatalogItem) => shop && <PaidCard key={item.sku} item={item} owner={owner} gateway={gateway} shop={shop}
    refresh={update} preview={preview} openLooks={openLooks} reference={returnedOrder?.sku === item.sku ? reference : null} onReturnHandled={onReturnHandled} />;
  const returnedSeasonSku = returnedOrder && isSeasonPassSku(returnedOrder.sku) ? returnedOrder.sku : returnedSeason;
  useEffect(() => {
    if (returnedSeasonSku) setReturnedSeason(returnedSeasonSku);
  }, [returnedSeasonSku]);
  const seasonalSku = returnedSeasonSku ?? season?.pass?.season?.sku;
  const focusedSeason = !!season?.focused || !!returnedSeasonSku;
  const seasonProduct = seasonalSku && season && shop ? <PlayerSeasonProduct key={seasonalSku} season={season} sku={seasonalSku}
    owner={owner} gateway={gateway} shop={shop} refresh={update} refreshOrders={reload} reference={returnedOrder?.sku === seasonalSku ? reference : null}
    onReturnHandled={onReturnHandled} focus={focusedSeason} /> : null;
  if (focusedSeason && seasonProduct) return <section className={styles.shop} aria-label="Supporter shop">{seasonProduct}</section>;
  return <section className={styles.shop} aria-label="Supporter shop">
    <p className={styles.head}><CurrencyIcon currency="renown" size={14} /> {TEXT.head(Math.max(0, owner.wallets.renown - owner.reservedFees.renown))}</p><p>{TEXT.intro}</p>
    {failed && <div role="alert"><p>{TEXT.loadError}</p><button type="button" onClick={() => void reload()}>Try again</button></div>}
    {!shop ? !failed && <p role="status">{TEXT.loading}</p> : <>
      {!shop.checkoutOpen && <p role="status" className={styles.pending}>{TEXT.paused}</p>}
      {reference && !returnedOrder && <p role="alert">{TEXT.unknownReturn}</p>}
      <div className={styles.cards}>{seasonProduct}{shop.catalog.filter(item => isLegacySku(item.sku)).map(card)}</div>
      {skins.length > 0 && <section className={styles.skins} aria-labelledby={skinsHeading}>
        <h2 id={skinsHeading}>{TEXT.skinHeading}</h2><p>{TEXT.skinIntro}</p>
        <div className={styles.cards}>{skins.map(card)}</div>
      </section>}
    </>}
    <form className={styles.coupon} onSubmit={event => { event.preventDefault(); void redeem(); }}>
      <h3>{TEXT.couponHeading}</h3><label htmlFor={id}>Coupon code</label>
      <div className={styles.couponRow}><input id={id} value={code} onChange={event => setCode(event.target.value)} maxLength={40} autoComplete="off"
        placeholder={TEXT.couponPlaceholder} readOnly={couponBusy} /><button type="submit" disabled={!code.trim()} aria-disabled={couponBusy || undefined} aria-busy={couponBusy || undefined}>Redeem</button></div>
      <p>{TEXT.couponHelp}</p>{couponResult && <p ref={couponOutcome} tabIndex={-1} {...target} role="status" className={typeof couponResult === 'string' && !couponResult.startsWith('Coupon redeemed') ? styles.error : styles.good}>
        {typeof couponResult === 'string' ? couponResult : <CouponSuccessLine sku={couponResult.sku} capacity={owner.inventoryCapacity} openLooks={openLooks} />}</p>}
    </form><p className={styles.foot}>{TEXT.foot}</p>
  </section>;
}

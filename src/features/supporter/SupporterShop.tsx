'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { isLegacySku, isSeasonPassSku, skuName, type CoreSku, type SeasonPassSku } from '@contracts/payments';
import { isEventSkinSku, isSkinSku, SKINS, type SkinId } from '@domain/skins';
import type { GameGateway } from '@/lib/api/gateway';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { supporterOrder, type CrossoverRead } from '@/lib/api/crossovers';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';
import { ItemIcon } from '../inventory/ItemPresentation';
import { ActorPortrait } from '../character/ActorPortrait';
import { CurrencyIcon } from '../shops/ShopArt';
import { focusLost, useOutcomeFocus } from '../shell/focus-lost';
import { SUPPORTER_ITEMS, SUPPORTER_TEXT as TEXT, bagSlotsLine, checkoutError, couponError, couponSuccess, pendingText, renownConfirm, supporterReadKey } from './supporter-text';
import { coalescedRead, useCheckout, type PayPalReturn } from './useCheckout';
import { PlayerSeasonProduct, type SeasonShop } from '../season-pass/SeasonPassShop';
import { CrossoverOrders, type CrossoverOrderReturn } from '../events/CrossoverOrders';
import { CROSSOVER_TEXT as EVENT_TEXT, eventBoundary } from '../events/crossover-text';
import styles from './supporter.module.css';

type CatalogItem = SupporterShopRead['catalog'][number];
export type CrossoverShop = { read: CrossoverRead | null; refresh(): Promise<CrossoverRead | null>; onEvent(messageId: number): void };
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
export function SupporterDialog({ open, title, children, id, closeLabel = 'Not now', confirm, confirmLabel, onConfirm, onClose, focusFallbackId }: {
  open: boolean; title: string; children: ReactNode; id?: string; closeLabel?: string; confirm?: ReactNode; confirmLabel?: string; onConfirm?(): void; onClose(): void;
  focusFallbackId?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  useLayoutEffect(() => {
    if (open && !dialog.current?.open) dialog.current?.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);
  useLayoutEffect(() => {
    const current = dialog.current;
    return () => {
      if (!focusFallbackId || !current?.open || !current.contains(document.activeElement)) return;
      current.close();
      // The native opener may leave in the same commit as the modal.
      queueMicrotask(() => {
        if (focusLost()) document.getElementById(focusFallbackId)?.focus({ preventScroll: true });
      });
    };
  }, [focusFallbackId]);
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
function PaidCard({ item, owner, gateway, shop, refresh, preview, openLooks, reference, onReturnHandled, sale }: {
  item: CatalogItem; owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>; preview: boolean;
  openLooks(): void; reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void;
  sale?: { checkoutOpen: boolean; fallbackId: string; read(): Promise<SupporterShopRead> };
}) {
  const heading = useId(), previewId = useId();
  const price = formatPrice(item.amountMinor, item.currency) + (sale ? ' USD' : '');
  const skin = isSkinSku(item.sku) ? item.sku.slice(5) as SkinId : null;
  const legacy = isLegacySku(item.sku) ? SUPPORTER_ITEMS[item.sku] : null;
  const name = legacy?.name ?? skuName(item.sku), description = skin ? SKINS[skin].description : legacy?.description;
  const itemDescription = description === TEXT.skinIntro ? null : description;
  const flow = useCheckout(item.sku, { gateway, owner, shop, refresh, reference, onReturnHandled, read: sale?.read });
  const [previewOpen, setPreviewOpen] = useState(false), [previewMessage, setPreviewMessage] = useState(false);
  const [renownOpen, setRenownOpen] = useState(false), [renownBusy, setRenownBusy] = useState(false);
  const [renownError, setRenownError] = useState('');
  const attempt = useRef<GameCommand | null>(null), lock = useRef(false), alive = useRef(false);
  const notice = useRef<HTMLElement | null>(null), previousState = useRef(flow.state);
  const looksAction = useRef<HTMLButtonElement>(null);
  const noticeRef = (element: HTMLElement | null) => { notice.current = element; };
  const { outcome: renownOutcome, begin, end, target } = useOutcomeFocus(renownBusy);
  useLayoutEffect(() => {
    const before = previousState.current; previousState.current = flow.state;
    if (before !== flow.state && ['confirm', 'opening', 'confirming'].includes(before) && focusLost()) {
      (notice.current ?? looksAction.current)?.focus();
    }
  }, [flow.state]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const bag = item.sku === 'bag-slots', bought = owner.looks?.bagSlotsBought ?? Math.max(0, Math.min(3, Math.floor((owner.inventoryCapacity - 60) / 10)));
  const maximum = bag && bought >= item.maxPerAccount, available = Math.max(0, owner.wallets.renown - owner.reservedFees.renown);
  const waiting = flow.state === 'opening' || flow.state === 'confirming' || flow.state === 'pending' || (flow.state === 'error' && flow.code === 'review');
  const renownPrice = item.renownPrice;
  const owned = !bag && (flow.state === 'owned' || (skin !== null && owner.looks?.owned.includes(item.sku)));
  const showReceipt = flow.state === 'owned' && (flow.paymentConfirmed
    || (!bag && shop.orders.some(order => order.sku === item.sku && order.status === 'paid')));
  const canBuy = !sale || sale.checkoutOpen;
  const buyDisabled = waiting || maximum || !shop.checkoutOpen || renownBusy || !canBuy;
  function confirmPayPal() {
    if (buyDisabled) return;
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
    {itemDescription && <p>{itemDescription}</p>}
    <p className={styles.price}>{price}{bag ? renownPrice !== null && <> or <CurrencyIcon currency="renown" size={14} /> {renownPrice} renown</> : ' · one time'}</p>
    {bag && bought > 0 && <p ref={renownError ? undefined : renownOutcome} tabIndex={-1} {...(renownError ? {} : target)} className={styles.good} role="status">{bagSlotsLine(bought, owner.inventoryCapacity)}</p>}
    {flow.state === 'opening' && <div ref={noticeRef} tabIndex={-1} role="status" className={styles.notice}><OpeningNotice /></div>}
    {flow.state === 'confirming' && <div ref={noticeRef} tabIndex={-1} role="status" className={styles.notice}><b>{TEXT.confirming}</b><progress aria-label={TEXT.confirming} /><p>{TEXT.confirmingHelp}</p></div>}
    {showReceipt && <p ref={noticeRef} tabIndex={-1} className={styles.good} role="status">{TEXT.confirmed}</p>}
    {flow.state === 'cancelled' && <p role="status">{TEXT.cancelled}</p>}
    {flow.state === 'pending' && <p ref={noticeRef} tabIndex={-1} className={styles.pending} role="status">{sale ? EVENT_TEXT.pending : pendingText(item.sku)}</p>}
    {flow.state === 'failed' && <p className={styles.error} role="alert">{TEXT.failed}</p>}
    {flow.state === 'error' && <p ref={noticeRef} tabIndex={-1} className={styles.error} role="alert">{
      sale && flow.code === 'expired' ? EVENT_TEXT.closed : sale && flow.code === 'paused' ? EVENT_TEXT.paused
        : flow.code === 'review' ? TEXT.review : checkoutError(flow.code)}</p>}
    {previewMessage && <p role="status">{TEXT.preview}</p>}
    <div className={styles.actions}>
      {skin && <button type="button" aria-label={`Preview ${name}`} aria-haspopup="dialog" aria-controls={previewId} data-focus-fallback={sale?.fallbackId}
        onClick={() => setPreviewOpen(true)}>Preview</button>}
      {owned ? <><button type="button" disabled>✓ Owned</button><button ref={looksAction} type="button" className={styles.link} data-focus-fallback={sale?.fallbackId}
        onClick={openLooks}>{skin ? TEXT.skinLooks : TEXT.choose}</button></>
        : sale && (flow.state === 'pending' || flow.state === 'confirming') ? <button type="button" aria-disabled={flow.state === 'confirming' || undefined}
          data-focus-fallback={sale.fallbackId} onClick={() => void flow.check()}>Check status</button>
        : canBuy && <button type="button" className={styles.primary} disabled={buyDisabled} data-focus-fallback={sale?.fallbackId}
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
    {skin && <SupporterDialog id={previewId} open={previewOpen} title={name} closeLabel="Close" focusFallbackId={sale?.fallbackId} onClose={() => setPreviewOpen(false)}
      confirm={owned ? TEXT.skinLooks : buyDisabled ? undefined : `Buy for ${price}`} confirmLabel={!owned ? `Buy ${name} for ${price}` : undefined}
      onConfirm={() => { setPreviewOpen(false); if (owned) openLooks(); else if (!buyDisabled) confirmPayPal(); }}>
      {previewOpen && <><div className={styles.skinPreview} data-skin-preview={skin}><SkinPortrait id={skin} scale={2} /></div>
        {itemDescription && <p>{itemDescription}</p>}<p>{TEXT.skinIntro}</p></>}
    </SupporterDialog>}
    <SupporterDialog open={flow.state === 'confirm' && !owned && canBuy} title={`Buy ${name}`} focusFallbackId={sale?.fallbackId}
      confirm="Continue to PayPal" onConfirm={() => { if (!owned && canBuy) void flow.create(); }} onClose={flow.dismiss}>
      <p>{TEXT.confirm(name, price)}</p><p>{TEXT.checkoutHelp}</p>
    </SupporterDialog>
    {bag && renownPrice !== null && <SupporterDialog open={renownOpen} title={TEXT.renownTitle} confirm={<RenownButtonLabel price={renownPrice} />} onConfirm={() => void buyRenown()} onClose={() => setRenownOpen(false)}>
      <p>{renownConfirm(available, owner.inventoryCapacity, renownPrice)}</p>
    </SupporterDialog>}
  </article>;
}
export function SupporterShop({ owner, gateway, refresh, preview = false, openLooks, reference, onReturnHandled, initialShop, season, crossovers }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; preview?: boolean; openLooks(): void;
  reference?: PayPalReturn | null;
  onReturnHandled?(orderId: string): void;
  /** Optional already-read data; the live view still revalidates it on mount. */
  initialShop?: SupporterShopRead;
  season?: SeasonShop;
  crossovers?: CrossoverShop;
}) {
  const [shop, setShop] = useState<SupporterShopRead | null>(initialShop ?? null), [failed, setFailed] = useState(false);
  const [returnedSeason, setReturnedSeason] = useState<SeasonPassSku | null>(null);
  const [eventReturn, setEventReturn] = useState<CrossoverOrderReturn | null>(null);
  const [returnLookup, setReturnLookup] = useState<{ id: string; state: 'missing' | 'failed' } | null>(null);
  const [returnAttempt, setReturnAttempt] = useState(0);
  const [code, setCode] = useState(''), [couponBusy, setCouponBusy] = useState(false), [couponResult, setCouponResult] = useState<{ sku: CoreSku } | string | null>(null);
  const alive = useRef(false), version = useRef(0), couponLock = useRef(false), attempt = useRef<GameCommand | null>(null);
  const seenEvent = useRef<{ id: string; endMs: number } | null>(null);
  const { outcome: couponOutcome, begin, end, target } = useOutcomeFocus(couponBusy);
  const id = useId(), skinsHeading = useId(), shopHeading = useId(), eventStatus = useId();
  const refreshEvent = crossovers?.refresh;
  const readKey = JSON.stringify([supporterReadKey(owner), season?.pass?.season?.sku, season?.pass?.progress?.access]);
  const read = useMemo(() => coalescedRead(() => gateway.supporterShop()), [gateway, readKey]);
  const reload = useCallback(async () => {
    const ticket = ++version.current;
    try { const data = await read(); if (alive.current && version.current === ticket) { setShop(data); setFailed(false); } }
    catch { if (alive.current && version.current === ticket) setFailed(true); }
  }, [read]);
  useEffect(() => { alive.current = true; void reload(); return () => { alive.current = false; version.current++; }; }, [reload]);
  useEffect(() => { if (refreshEvent) void refreshEvent(); }, [refreshEvent]);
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
  const eventLookup = crossovers ? gateway.crossovers : undefined;
  useEffect(() => {
    if (!reference || !eventLookup || returnedOrder) return;
    let active = true;
    void eventLookup({ orderId: reference.orderId }).then(read => {
      if (!active) return;
      if (read.returnOrder) setEventReturn({ reference, read, order: read.returnOrder });
      else setReturnLookup({ id: reference.orderId, state: 'missing' });
    }).catch(() => { if (active) setReturnLookup({ id: reference.orderId, state: 'failed' }); });
    return () => { active = false; };
  }, [eventLookup, reference, returnedOrder, returnAttempt]);
  const skins = shop?.catalog.filter(item => isSkinSku(item.sku) && !isEventSkinSku(item.sku)) ?? [];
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
  const event = crossovers?.read?.event;
  const featured = event && event.phase !== 'ended' ? event : null;
  if (featured) seenEvent.current = featured;
  const saleClosed = !!crossovers?.read && (event?.phase === 'ended'
    || (!event && !!seenEvent.current && crossovers.read.serverNowMs >= seenEvent.current.endMs));
  const checkoutOpen = !!featured?.checkoutOpen && (shop?.checkoutOpen ?? true);
  const orderRows = crossovers?.read?.orders ?? [];
  const lookup = reference && returnLookup?.id === reference.orderId ? returnLookup.state : null;
  const unsettledReturn = reference && !returnedOrder && eventReturn?.order.id !== reference.orderId;
  const refreshEventAndOwner = async () => {
    await Promise.all([update(), refreshEvent?.()]);
  };
  return <section className={styles.shop} aria-label="Supporter shop" id={shopHeading} tabIndex={-1}>
    <p className={styles.head}><CurrencyIcon currency="renown" size={14} /> {TEXT.head(Math.max(0, owner.wallets.renown - owner.reservedFees.renown))}</p><p>{TEXT.intro}</p>
    {featured && crossovers && <section className={styles.eventSale} aria-label={featured.title}>
      <p className={styles.eventEyebrow}>{EVENT_TEXT.label}</p>
      <h2 tabIndex={-1} id={featured.phase === 'active' && !checkoutOpen && featured.offers.length > 0 ? undefined : eventStatus}
        data-event-sale-heading="">{featured.title}</h2>
      <p>{eventBoundary(featured.phase === 'announced' ? 'Starts' : 'Ends', featured.phase === 'announced' ? featured.startMs : featured.endMs)}</p>
      {featured.phase === 'active' && !checkoutOpen && featured.offers.length > 0 && <p className={styles.pending} id={eventStatus} tabIndex={-1} role="status">{EVENT_TEXT.paused}</p>}
      <button type="button" data-open-crossover={featured.messageId} data-focus-fallback={eventStatus}
        onClick={() => crossovers.onEvent(featured.messageId)}>{EVENT_TEXT.view}</button>
      {featured.offers.length > 0 && <>
        <p>{TEXT.skinIntro}</p><p>{EVENT_TEXT.keepSkin}</p>
        <div className={styles.eventCards}>{featured.offers.map(offer => {
          const skinOwner = owner.looks ? { ...owner, looks: { ...owner.looks,
            owned: [...owner.looks.owned.filter(sku => sku !== offer.sku), ...(offer.owned ? [offer.sku] : [])] } } : owner;
          return <PaidCard key={offer.sku} item={{ ...offer, renownPrice: null, maxPerAccount: 1 }} owner={skinOwner}
            gateway={gateway} shop={{ catalog: [], checkoutOpen, orders: orderRows.map(supporterOrder) }} refresh={refreshEventAndOwner}
            preview={preview} openLooks={openLooks} sale={{ checkoutOpen, fallbackId: eventStatus,
              read: async () => {
                const read = await gateway.crossovers?.();
                return { catalog: [], checkoutOpen: !!read?.event?.checkoutOpen, orders: (read?.orders ?? []).map(supporterOrder) };
              } }} />;
        })}</div>
      </>}
    </section>}
    {saleClosed && <p className={styles.pending} id={eventStatus} tabIndex={-1} role="status">{EVENT_TEXT.closed}</p>}
    {failed && <div role="alert"><p>{TEXT.loadError}</p><button type="button" onClick={() => void reload()}>Try again</button></div>}
    {!failed && unsettledReturn && lookup === 'failed' && <div role="alert"><p>{TEXT.loadError}</p><button type="button"
      onClick={() => { setReturnLookup(null); setReturnAttempt(n => n + 1); }}>Try again</button></div>}
    {!shop ? !failed && <p role="status">{TEXT.loading}</p> : <>
      {!shop.checkoutOpen && <p role="status" className={styles.pending}>{TEXT.paused}</p>}
      {unsettledReturn && (!eventLookup || lookup === 'missing') && <p role="alert">{TEXT.unknownReturn}</p>}
      <div className={styles.cards}>{seasonProduct}{shop.catalog.filter(item => isLegacySku(item.sku)).map(card)}</div>
      {skins.length > 0 && <section className={styles.skins} aria-labelledby={skinsHeading}>
        <h2 id={skinsHeading}>{TEXT.skinHeading}</h2><p>{TEXT.skinIntro}</p>
        <div className={styles.cards}>{skins.map(card)}</div>
      </section>}
    </>}
    {crossovers && <CrossoverOrders read={crossovers.read} returning={eventReturn} gateway={gateway} refresh={refreshEventAndOwner}
      onReturnHandled={onReturnHandled} fallbackId={shopHeading} />}
    <form className={styles.coupon} onSubmit={event => { event.preventDefault(); void redeem(); }}>
      <h3>{TEXT.couponHeading}</h3><label htmlFor={id}>Coupon code</label>
      <div className={styles.couponRow}><input id={id} value={code} onChange={event => setCode(event.target.value)} maxLength={40} autoComplete="off"
        placeholder={TEXT.couponPlaceholder} readOnly={couponBusy} /><button type="submit" disabled={!code.trim()} aria-disabled={couponBusy || undefined} aria-busy={couponBusy || undefined}>Redeem</button></div>
      <p>{TEXT.couponHelp}</p>{couponResult && <p ref={couponOutcome} tabIndex={-1} {...target} role="status" className={typeof couponResult === 'string' && !couponResult.startsWith('Coupon redeemed') ? styles.error : styles.good}>
        {typeof couponResult === 'string' ? couponResult : <CouponSuccessLine sku={couponResult.sku} capacity={owner.inventoryCapacity} openLooks={openLooks} />}</p>}
    </form><p className={styles.foot}>{TEXT.foot}</p>
  </section>;
}

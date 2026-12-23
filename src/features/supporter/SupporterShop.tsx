'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { GameCommand } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { isLegacySku, isSeasonPassSku, isSku, skuName, type CoreSku, type SeasonPassSku, type Sku } from '@contracts/payments';
import { CHRISTMAS_SKIN_IDS, isEventSkinSku, isSkinSku, SKINS, type SkinId } from '@domain/skins';
import type { GameGateway } from '@/lib/api/gateway';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { supporterOrder, type CrossoverEvent, type CrossoverRead } from '@/lib/api/crossovers';
import { SEASON_REWARDS } from '@/lib/api/season-pass';
import { ACTION_LIMIT_TEXT } from '@/lib/api/command-attempt';
import type { DisplayClock } from '@/game/display-clock';
import { ItemIcon } from '../inventory/ItemPresentation';
import { ActorPortrait } from '../character/ActorPortrait';
import { CurrencyIcon, PetArt } from '../shops/ShopArt';
import { focusLost, useOutcomeFocus } from '../shell/focus-lost';
import { SUPPORTER_ITEMS, SUPPORTER_TEXT as TEXT, bagSlotsLine, checkoutError, couponError, couponSuccess, deerPrice, isCouponSku, pendingText, renownConfirm, supporterReadKey, type CouponSku } from './supporter-text';
import { SHOP_TABS, daysLeftText, limitedOffers, saleUntilText, tabForSku, untilText, type ShopTab } from './shop-tabs';
import { coalescedRead, useCheckout, type PayPalReturn } from './useCheckout';
import { SupporterDialog } from './SupporterDialog';
import { WeaponSkinsSection } from './WeaponSkinsSection';
import { DyesSection } from './DyesSection';
import { PetsSection } from './PetsSection';
import type { TryTarget } from './PaidItemCard';
import { FittingRoom } from './FittingRoom';
import { PlayerSeasonProduct, type SeasonShop } from '../season-pass/SeasonPassShop';
import { CrossoverOrders, type CrossoverOrderReturn } from '../events/CrossoverOrders';
import { CROSSOVER_TEXT as EVENT_TEXT, eventBoundary } from '../events/crossover-text';
import styles from './supporter.module.css';

export { SupporterDialog };
type CatalogItem = SupporterShopRead['catalog'][number];
export type CrossoverShop = { read: CrossoverRead | null; refresh(): Promise<CrossoverRead | null>; onEvent(messageId: number): void };
/** The Christmas skins (Patch 2.0.2): sold each December, so their cards say they come back next December. */
const CHRISTMAS_SKUS: ReadonlySet<Sku> = new Set(CHRISTMAS_SKIN_IDS.map(id => SKINS[id].sku));

export function OpeningNotice() {
  return <><b><span aria-hidden="true" className={styles.spinner} data-payment-spinner="" />{TEXT.opening}</b><p>{TEXT.openingHelp}</p></>;
}
export function CouponSuccessLine({ sku, capacity, openLooks }: { sku: CouponSku; capacity: number; openLooks(): void }) {
  const line = couponSuccess(sku, capacity);
  return sku === 'bag-slots' || sku === 'winter-supporter' || isSeasonPassSku(sku) ? <>{line}</> : <>{line.slice(0, -TEXT.choose.length)}<button type="button" className={styles.link} onClick={openLooks}>{TEXT.choose}</button></>;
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
function PaidCard({ item, owner, gateway, shop, refresh, preview, openLooks, reference, onReturnHandled, sale, hero, note }: {
  item: CatalogItem; owner: OwnerState; gateway: GameGateway; shop: SupporterShopRead; refresh(): Promise<void>; preview: boolean;
  openLooks(): void; reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void;
  sale?: { checkoutOpen: boolean; fallbackId: string; read(): Promise<SupporterShopRead> };
  /** Patch 2.0.2: the Supporter Banner at the top of Featured, with its art large and an eyebrow over its name. */
  hero?: boolean;
  /** Patch 2.0.2: a line under the description (the Christmas skins' "December only · back next December"). */
  note?: string;
}) {
  const heading = useId(), previewId = useId();
  // Polish round (Avi, 4 Dec): a visible price reads "$2.99 · one time"; an event skin's Buy keeps "USD" for a screen reader.
  const price = formatPrice(item.amountMinor, item.currency), spokenPrice = price + (sale ? ' USD' : '');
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
  // The camp dog's card draws the whole dog on top, as the approved mockup (polish round), in place of the small icon by its name.
  const pet = !hero && item.sku === 'camp-dog' ? item.sku : null;
  const content = <>
    {pet && <div className={styles.art} aria-hidden="true"><PetArt pet={pet} /></div>}
    {hero && <p className={styles.eyebrow}>{TEXT.heroEyebrow}</p>}
    <h3 id={heading}>{legacy && !hero && !pet && <ItemIcon catalogId={item.sku} size={32} />}{name}</h3>
    {/* The camp dog's card has no type line, as the mockup's (polish round 2). */}
    {legacy && !hero && !pet && <p className={styles.type}>{legacy.type}</p>}
    {skin && <div className={styles.skinThumbnail} data-skin-thumbnail="" aria-hidden="true"><SkinPortrait id={skin} scale={2} /></div>}
    {itemDescription && <p>{itemDescription}</p>}
    {note && <p className={styles.note}>{note}</p>}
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
    {/* The gold button first, then Preview (polish round, as the approved mockup). */}
    <div className={styles.actions}>
      {owned ? <><button type="button" disabled>✓ Owned</button><button ref={looksAction} type="button" className={styles.link} data-focus-fallback={sale?.fallbackId}
        onClick={openLooks}>{skin ? TEXT.skinLooks : TEXT.choose}</button></>
        : sale && (flow.state === 'pending' || flow.state === 'confirming') ? <button type="button" aria-disabled={flow.state === 'confirming' || undefined}
          data-focus-fallback={sale.fallbackId} onClick={() => void flow.check()}>Check status</button>
        : canBuy && <button type="button" className={styles.primary} disabled={buyDisabled} data-focus-fallback={sale?.fallbackId}
          aria-label={skin && !waiting && flow.state !== 'failed' ? `Buy ${name} for ${spokenPrice}` : undefined}
          onClick={confirmPayPal}>
          {flow.state === 'pending' ? 'Payment pending' : flow.state === 'opening' ? TEXT.opening : flow.state === 'confirming' ? TEXT.confirming
            : flow.state === 'failed' ? `Try again · ${price}` : `Buy for ${price}`}
        </button>}
      {skin && <button type="button" aria-label={`Preview ${name}`} aria-haspopup="dialog" aria-controls={previewId} data-focus-fallback={sale?.fallbackId}
        onClick={() => setPreviewOpen(true)}>Preview</button>}
      {bag && renownPrice !== null && <>
        <button type="button" disabled={maximum || waiting || available < renownPrice} aria-disabled={renownBusy || undefined} aria-busy={renownBusy || undefined}
          onClick={() => { if (!renownBusy) { if (preview) setPreviewMessage(true); else setRenownOpen(true); } }}><RenownButtonLabel price={renownPrice} /></button>
        {!maximum && available < renownPrice && <p className={styles.error}>Not enough available renown ({available})</p>}
        {renownError && <p ref={renownOutcome} tabIndex={-1} {...target} role="alert" className={styles.error}>{renownError}</p>}
      </>}
    </div>
  </>;
  return <article className={hero ? styles.hero : styles.card} data-sku={item.sku} data-payment-state={flow.state} aria-labelledby={heading}>
    {hero ? <><div className={styles.heroArt} aria-hidden="true"><ItemIcon catalogId={item.sku} size={96} /></div><div className={styles.heroBody}>{content}</div></> : content}
    {skin && <SupporterDialog id={previewId} open={previewOpen} title={name} closeLabel="Close" focusFallbackId={sale?.fallbackId} onClose={() => setPreviewOpen(false)}
      confirm={owned ? TEXT.skinLooks : buyDisabled ? undefined : `Buy for ${price}`} confirmLabel={!owned ? `Buy ${name} for ${spokenPrice}` : undefined}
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

/**
 * The Christmas deer on Pets (Patch 2.0.2): it comes with the Winter pass, so its one button leads to the pass offer on Featured.
 * An owner sees it owned, with the way to wear it, as every owned item in the shop (2.0.2 film fix, 2026-12-05).
 */
function SeasonPetCard({ price, onSee, owned, openLooks }: { price: string; onSee(): void; owned: boolean; openLooks(): void }) {
  const heading = useId();
  return <article className={styles.card} data-season-pet="christmas-deer" aria-labelledby={heading}>
    <div className={styles.art} aria-hidden="true"><PetArt pet="christmas-deer" /></div>
    <p className={styles.tag}>{TEXT.deer.tag}</p>
    <h3 id={heading}>{SEASON_REWARDS['christmas-deer'].name}</h3>
    <p>{TEXT.deer.line}</p>
    <p className={styles.note}>{TEXT.deer.note}</p>
    {!owned && <p className={styles.price}>{deerPrice(price)}</p>}
    <div className={styles.actions}>{owned
      ? <><button type="button" disabled>✓ Owned</button><button type="button" className={styles.link} onClick={openLooks}>{TEXT.choose}</button></>
      : <button type="button" className={styles.primary} onClick={onSee}>{TEXT.deer.button}</button>}</div>
  </article>;
}

export function SupporterShop({ owner, gateway, refresh, preview = false, openLooks, reference, onReturnHandled, initialShop, season, crossovers, clock, initialTab = 'featured', onTry }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; preview?: boolean; openLooks(): void;
  reference?: PayPalReturn | null;
  onReturnHandled?(orderId: string): void;
  /** Optional already-read data; the live view still revalidates it on mount. */
  initialShop?: SupporterShopRead;
  season?: SeasonShop;
  crossovers?: CrossoverShop;
  /** The game's clock, for the days left under Limited time (the device's clock when none is given). */
  clock?: Pick<DisplayClock, 'now'>;
  /** Patch 2.0.2: the page the shop opens on (Featured unless a shortcut asks for another). */
  initialTab?: ShopTab;
  /** 2.0.4: Try this look on a weapon skin or a dye opens the fitting room (Task 11); a no-op until then. */
  onTry?(target: TryTarget): void;
}) {
  const [shop, setShop] = useState<SupporterShopRead | null>(initialShop ?? null), [failed, setFailed] = useState(false);
  const [returnedSeason, setReturnedSeason] = useState<SeasonPassSku | null>(null);
  const [eventReturn, setEventReturn] = useState<CrossoverOrderReturn | null>(null);
  const [returnLookup, setReturnLookup] = useState<{ id: string; state: 'missing' | 'failed' } | null>(null);
  const [returnAttempt, setReturnAttempt] = useState(0);
  const [code, setCode] = useState(''), [couponBusy, setCouponBusy] = useState(false), [couponResult, setCouponResult] = useState<{ sku: CouponSku } | string | null>(null);
  const [tab, setTab] = useState<ShopTab>(initialTab);
  // 2.0.4: the look being tried in the fitting room (preview only); closing it returns to this page.
  const [trying, setTrying] = useState<{ target: TryTarget; n: number } | null>(null), [tryOpen, setTryOpen] = useState(false);
  /** The return whose page was chosen: a PayPal return selects its item's page once, then the player chooses. */
  const [returnShown, setReturnShown] = useState<string | null>(null);
  const alive = useRef(false), version = useRef(0), couponLock = useRef(false), attempt = useRef<GameCommand | null>(null);
  const seenEvent = useRef<{ id: string; endMs: number } | null>(null);
  /** The Christmas deer's button asked for the pass offer: Featured focuses its heading once it shows. */
  const passFocus = useRef(false), panel = useRef<HTMLDivElement>(null);
  const { outcome: couponOutcome, begin, end, target } = useOutcomeFocus(couponBusy);
  const id = useId(), shopHeading = useId(), eventStatus = useId(), tabsId = useId(), limitedHeading = useId();
  const skinsLead = useId(), eventGroup = useId(), allYear = useId();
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
  useLayoutEffect(() => {
    if (!passFocus.current || tab !== 'featured') return;
    const heading = panel.current?.querySelector<HTMLElement>('[data-season-product] h3');
    if (heading) { passFocus.current = false; heading.focus(); }
  });
  const update = useCallback(async () => { await refresh(); }, [refresh]);
  async function redeem() {
    if (couponLock.current) return;
    if (preview) { setCouponResult(TEXT.preview); return; }
    couponLock.current = true; begin(); setCouponBusy(true); setCouponResult(null);
    const command = attempt.current?.kind === 'redeem-coupon' && attempt.current.code === code ? attempt.current
      : { kind: 'redeem-coupon' as const, operationId: crypto.randomUUID(), code };
    attempt.current = command;
    try {
      const result = await gateway.command<{ sku?: unknown }>(command);
      if (!alive.current) return;
      if (result.ok) {
        await update(); attempt.current = null; setCode('');
        // Fallback for an older command response without its SKU. A code may hold any shop item since 2.0.2 (SQL61).
        if (alive.current) setCouponResult(isCouponSku(result.value?.sku) ? { sku: result.value.sku } : 'Coupon redeemed. Your items have been refreshed.');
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
  // A PayPal return opens the page that holds its item (an event order's return, Featured, where Recent event orders are), once.
  const returnPage = returnedOrder ? { id: returnedOrder.id, tab: tabForSku(returnedOrder.sku) }
    : eventReturn ? { id: eventReturn.order.id, tab: 'featured' as const } : null;
  if (returnPage && returnShown !== returnPage.id) { setReturnShown(returnPage.id); setTab(returnPage.tab); }
  const skins = shop?.catalog.filter(item => isSkinSku(item.sku) && !isEventSkinSku(item.sku)) ?? [];
  const card = (item: CatalogItem, options: { hero?: boolean } = {}) => shop && <PaidCard key={item.sku} item={item} owner={owner} gateway={gateway} shop={shop}
    refresh={update} preview={preview} openLooks={openLooks} reference={returnedOrder?.sku === item.sku ? reference : null} onReturnHandled={onReturnHandled}
    hero={options.hero} />;
  const returnedSeasonSku = returnedOrder && isSeasonPassSku(returnedOrder.sku) ? returnedOrder.sku : returnedSeason;
  useEffect(() => {
    if (returnedSeasonSku) setReturnedSeason(returnedSeasonSku);
  }, [returnedSeasonSku]);
  const seasonalSku = returnedSeasonSku ?? season?.pass?.season?.sku;
  const focusedSeason = !!season?.focused || !!returnedSeasonSku;
  const event = crossovers?.read?.event;
  const offers = limitedOffers(season?.pass ?? null, event ?? null);
  const passOffer = offers.pass && !focusedSeason && seasonalSku === season?.pass?.season?.sku;
  const seasonProduct = seasonalSku && season && shop ? <PlayerSeasonProduct key={seasonalSku} season={season} sku={seasonalSku}
    owner={owner} gateway={gateway} shop={shop} refresh={update} refreshOrders={reload} reference={returnedOrder?.sku === seasonalSku ? reference : null}
    onReturnHandled={onReturnHandled} focus={focusedSeason} offer={passOffer} /> : null;
  if (focusedSeason && seasonProduct) return <section className={styles.shop} aria-label="Supporter shop">{seasonProduct}</section>;
  const featured = offers.event;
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
  const available = Math.max(0, owner.wallets.renown - owner.reservedFees.renown);
  const item = (sku: CoreSku) => shop?.catalog.find(entry => entry.sku === sku);
  const banner = item('supporter-banner'), dog = item('camp-dog'), bag = item('bag-slots');
  const seasonSale = offers.pass ? season?.pass?.season ?? null : null;
  const left = offers.endMs === null ? null : daysLeftText(offers.endMs, clock ? clock.now() : Date.now());
  // The Christmas line ("they come back next December") only while the Christmas skins are on sale (not while announced).
  const christmas = offers.eventOnSale && !!featured?.offers.some(offer => CHRISTMAS_SKUS.has(offer.sku));
  /** An event skin's card; `fallbackId` takes the focus when the sale closes under it (its status on Featured, the page's lead on Skins). */
  const eventCard = (offer: CrossoverEvent['offers'][number], fallbackId: string, note?: string) => {
    const skinOwner = owner.looks ? { ...owner, looks: { ...owner.looks,
      owned: [...owner.looks.owned.filter(sku => sku !== offer.sku), ...(offer.owned ? [offer.sku] : [])] } } : owner;
    return <PaidCard key={offer.sku} item={{ ...offer, renownPrice: null, maxPerAccount: 1 }} owner={skinOwner}
      gateway={gateway} shop={{ catalog: [], checkoutOpen, orders: orderRows.map(supporterOrder) }} refresh={refreshEventAndOwner}
      preview={preview} openLooks={openLooks} note={note} sale={{ checkoutOpen, fallbackId,
        read: async () => {
          const read = await gateway.crossovers?.();
          return { catalog: [], checkoutOpen: !!read?.event?.checkoutOpen, orders: (read?.orders ?? []).map(supporterOrder) };
        } }} />;
  };
  const limitedCards = [...(passOffer && seasonProduct ? [seasonProduct] : []),
    ...(featured && crossovers && featured.offers.length > 0 ? featured.offers.map(offer => eventCard(offer, eventStatus)) : [])];
  const sectionProps = (read: SupporterShopRead) => ({ owner, gateway, shop: read, refresh: update, preview, openLooks, onReturnHandled,
    referenceFor: (sku: Sku) => (returnedOrder?.sku === sku ? reference ?? null : null), onTry: (target: TryTarget) => { setTrying(last => ({ target, n: (last?.n ?? 0) + 1 })); setTryOpen(true); onTry?.(target); } });
  function select(next: ShopTab) {
    passFocus.current = false;
    setTab(next);
  }
  function tabKeys(event: KeyboardEvent<HTMLButtonElement>, current: ShopTab) {
    const index = SHOP_TABS.findIndex(entry => entry.id === current), count = SHOP_TABS.length;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : event.key === 'ArrowLeft' ? (index - 1 + count) % count
      : event.key === 'ArrowRight' ? (index + 1) % count : null;
    if (next === null) return;
    event.preventDefault();
    select(SHOP_TABS[next].id);
    document.getElementById(`${tabsId}-${SHOP_TABS[next].id}`)?.focus();
  }
  function seeThePass() {
    setTab('featured');
    passFocus.current = true;
  }
  let page: ReactNode;
  switch (tab) {
    case 'featured': page = <>
      {banner && card(banner, { hero: true })}
      {(offers.pass || featured) && <section className={styles.limited} aria-labelledby={limitedHeading}>
        <div className={styles.limitedHead}>
          <div><h2 id={limitedHeading}>{TEXT.limited}</h2>
            {offers.endMs !== null && <p>{saleUntilText(offers.endMs)}{christmas && ` ${TEXT.christmasBack}`}</p>}</div>
          {left && <p className={styles.left}><span aria-hidden="true">⏳</span> {left}</p>}
        </div>
        {/* The event's header: a compact block above the cards (its ids and focus fallbacks as before). */}
        {featured && crossovers && <section className={styles.eventSale} aria-label={featured.title}>
          <div className={styles.eventHead}>
            <p className={styles.eventEyebrow}>{EVENT_TEXT.label}</p>
            <h2 tabIndex={-1} id={featured.phase === 'active' && !checkoutOpen && featured.offers.length > 0 ? undefined : eventStatus}
              data-event-sale-heading="">{featured.title}</h2>
            <p>{eventBoundary(featured.phase === 'announced' ? 'Starts' : 'Ends', featured.phase === 'announced' ? featured.startMs : featured.endMs)}</p>
            <button type="button" data-open-crossover={featured.messageId} data-focus-fallback={eventStatus}
              onClick={() => crossovers.onEvent(featured.messageId)}>{EVENT_TEXT.view}</button>
          </div>
          {featured.phase === 'active' && !checkoutOpen && featured.offers.length > 0 && <p className={styles.pending} id={eventStatus} tabIndex={-1} role="status">{EVENT_TEXT.paused}</p>}
          {featured.offers.length > 0 && <div className={styles.eventNote}><p>{TEXT.skinIntro}</p><p>{EVENT_TEXT.keepSkin}</p></div>}
        </section>}
        {/* One grid, as the approved mockup: the pass offer first, then the event's skins (four columns with all four). */}
        {limitedCards.length > 0 && <div className={styles.limitedRow} data-limited-cards="" data-cols={limitedCards.length > 3 ? 4 : 3}>{limitedCards}</div>}
      </section>}
      {!passOffer && seasonProduct && <div className={styles.cards}>{seasonProduct}</div>}
      {saleClosed && <p className={styles.pending} id={eventStatus} tabIndex={-1} role="status">{EVENT_TEXT.closed}</p>}
      {crossovers && <CrossoverOrders read={crossovers.read} returning={eventReturn} gateway={gateway} refresh={refreshEventAndOwner}
        onReturnHandled={onReturnHandled} fallbackId={shopHeading} />}
    </>; break;
    case 'skins': page = <>
      <p className={styles.lead} id={skinsLead} tabIndex={-1}>{TEXT.skinIntro}</p>
      {featured && crossovers && featured.offers.length > 0 && <section className={styles.group} aria-labelledby={eventGroup}>
        <div className={styles.groupHead}><h2 id={eventGroup}>{featured.title}</h2><span className={styles.tag}>{untilText(featured.endMs)}</span></div>
        <div className={styles.cards}>{featured.offers.map(offer => eventCard(offer, skinsLead, CHRISTMAS_SKUS.has(offer.sku) ? TEXT.christmasNote : undefined))}</div>
      </section>}
      {skins.length > 0 && <section className={styles.group} aria-labelledby={allYear}>
        <h2 id={allYear}>{TEXT.allYear}</h2>
        <div className={styles.cards}>{skins.map(skin => card(skin))}</div>
      </section>}
    </>; break;
    case 'weapon-skins': page = shop ? <WeaponSkinsSection {...sectionProps(shop)} /> : null; break;
    case 'dyes': page = shop ? <DyesSection {...sectionProps(shop)} /> : null; break;
    case 'pets': page = <>
      <p className={styles.lead}>{TEXT.petsLead}</p>
      <div className={styles.cards}>
        {dog && card(dog)}
        {seasonSale?.rewards.some(reward => reward.sku === 'christmas-deer') && <SeasonPetCard
          price={formatPrice(seasonSale.amountMinor, seasonSale.currency)} onSee={seeThePass}
          owned={!!owner.looks?.owned.includes('christmas-deer')} openLooks={openLooks} />}
      </div>
      {shop && <PetsSection {...sectionProps(shop)} />}
    </>; break;
    case 'cosmetics': page = <>
      <p className={styles.lead}>{TEXT.cosmeticsLead}</p>
      <div className={styles.cards}>{banner && card(banner)}</div>
    </>; break;
    case 'bag-slots': page = <>
      <p className={styles.head}><CurrencyIcon currency="renown" size={14} /> {TEXT.renown(available)}</p>
      <div className={styles.cards}>{bag && card(bag)}</div>
    </>; break;
    case 'redeem': page = <form className={styles.coupon} onSubmit={event => { event.preventDefault(); void redeem(); }}>
      <h3>{TEXT.couponHeading}</h3><label htmlFor={id}>Coupon code</label>
      <div className={styles.couponRow}><input id={id} value={code} onChange={event => setCode(event.target.value)} maxLength={40} autoComplete="off"
        placeholder={TEXT.couponPlaceholder} readOnly={couponBusy} /><button type="submit" disabled={!code.trim()} aria-disabled={couponBusy || undefined} aria-busy={couponBusy || undefined}>Redeem</button></div>
      <p>{TEXT.couponHelp}</p>{couponResult && <p ref={couponOutcome} tabIndex={-1} {...target} role="status" className={typeof couponResult === 'string' && !couponResult.startsWith('Coupon redeemed') ? styles.error : styles.good}>
        {typeof couponResult === 'string' ? couponResult : <CouponSuccessLine sku={couponResult.sku} capacity={owner.inventoryCapacity} openLooks={openLooks} />}</p>}
    </form>; break;
  }
  return <section className={styles.shop} aria-label="Supporter shop" id={shopHeading} tabIndex={-1}>
    {failed && <div role="alert"><p>{TEXT.loadError}</p><button type="button" onClick={() => void reload()}>Try again</button></div>}
    {!failed && unsettledReturn && lookup === 'failed' && <div role="alert"><p>{TEXT.loadError}</p><button type="button"
      onClick={() => { setReturnLookup(null); setReturnAttempt(n => n + 1); }}>Try again</button></div>}
    {!shop && !failed && <p role="status">{TEXT.loading}</p>}
    {shop && !shop.checkoutOpen && <p role="status" className={styles.pending}>{TEXT.paused}</p>}
    {shop && unsettledReturn && (!eventLookup || lookup === 'missing') && <p role="alert">{TEXT.unknownReturn}</p>}
    <div className={styles.tabs} role="tablist" aria-label="Supporter shop pages">
      {SHOP_TABS.map(entry => <button key={entry.id} id={`${tabsId}-${entry.id}`} type="button" role="tab" className={styles.tab}
        aria-selected={entry.id === tab} aria-controls={`${tabsId}-panel`} tabIndex={entry.id === tab ? 0 : -1}
        onClick={() => select(entry.id)} onKeyDown={event => tabKeys(event, entry.id)}>{entry.label}</button>)}
    </div>
    <div ref={panel} className={styles.page} role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${tab}`} data-shop-tab={tab}>{page}</div>
    {trying && <FittingRoom key={trying.n} owner={owner} target={trying.target} open={tryOpen} focusFallbackId={shopHeading} onClose={() => setTryOpen(false)} />}
    <details className={styles.about}><summary>{TEXT.aboutPaying}</summary><p>{TEXT.aboutPayingText}</p></details>
  </section>;
}

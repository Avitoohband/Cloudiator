'use client';

// The Inventory and shops menu: the bag (search, sort and the chips over an icon grid, the chosen piece's card, what is worn now) and the
// Shops (`ShopPanel`), the Forge and the Supporter shop, which always ends the strip. The strip names each section; a merchant's stall and
// "Open Buy back" open the Shops. The grids show one page of whole rows (`useGridPage`).
import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type RefObject } from 'react';
import type { DrinkStaminaValue, EquipmentSlot, ForgeValue, GameCommand, SalvageValue } from '@contracts/commands';
import type { BuyBackEntry, ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { catalogItem } from '@domain/catalog';
import { npcSaleValue, type Merchant } from '@domain/inventory';
import { healthPotionBelowOf, isPotion } from '@domain/potions';
import { forgedDamage, salvageYield, upgradeRefund, upgradeSuffix } from '@domain/forge';
import { RULES_V1 } from '@domain/rules-v1';
import type { Rules } from '@domain/types';
import type { GameGateway } from '../../lib/api/gateway';
import type { DisplayClock } from '../../game/display-clock';
import { useClockMode } from '../../lib/clock-setting';
import { playSound, preloadSound } from '../audio/sound';
import type { EffectId } from '../audio/sound-manifest';
import { tradeSound, wearSound } from '../audio/wear-sound';
import { slotTimeText } from '../schedule/slot-time';
import { useMinuteNow } from '../schedule/use-minute-now';
import { ShopPanel } from '../shops/ShopPanel';
import { afterSaleLine, buyBackSales, plainSaleLine } from '../shops/buy-back';
import { useOutcomeFocus } from '../shell/focus-lost';
import { useSectionChange } from '../shell/section-change';
import { Pager } from '../paging/Pager';
import { PanelFooter } from '../paging/PanelFooter';
import { SectionPager, SectionStrip, type Section } from '../paging/SectionPager';
import { SupporterShop, type CrossoverShop } from '../supporter/SupporterShop';
import { supporterSections } from '../supporter/supporter-text';
import type { PayPalReturn } from '../supporter/useCheckout';
import type { ShopTab } from '../supporter/shop-tabs';
import type { SeasonShop } from '../season-pass/SeasonPassShop';
import { pageOfIndex } from '../paging/paging';
import { usePagedList } from '../paging/usePagedList';
import { scroller } from '../paging/scroller';
import { menuZoom } from '../shell/menu-zoom';
import { gridColumns, rowFill, useGridPage } from './grid-page';
import { useCloseOnTurn, usePhoneCard } from './phone-card';
import { ItemIcon, ItemStats } from './ItemPresentation';
import { itemDetail, itemName } from './item-presentation';
import presentation from './ItemPresentation.module.css';
import { ItemSearch, MatchCount, NoMatch } from './ItemSearch';
import { inventoryLooks, LookCard, LookTile, ShopLooksTile } from './InventoryLooks';
import { lookCatalog } from '../character/look-catalog';
import { saveLooks } from '../character/looks';
import { useNewLooks } from '../character/new-looks';
import { looksRefusal, useWearLook } from '../character/useWearLook';
import type { SeasonPass } from '@/lib/api/season-pass';
import { groupStacks, isStackable, joinsStack, stackSaleItems, type StackTile } from './stacks';
import { INVENTORY_SORTS, queryItems, rarityRank, type Queryable, type SortDirection, type SortKey } from './item-query';
import {
  PICKED_SALVAGE_NOTE, pickedConfirmButton, pickedCount, pickedHeading, pickedNames, pickedProgress, pickedSaleLine, pickedSalvageButton, pickedSalvageDone,
  pickedSellButton, pickedSoldPart, pickedStale, pickedWhy, refusalText, saleRunRefusal, saleRunUnknown, type PickAction,
} from './refusal-text';
import { canPick, pickTotals, pickedPieces, pickedRun } from './multi-select';
import { focusLost } from '../shell/focus-lost';
import { drankText, drinkRefusal, inFightText, SET_ASIDE_TEXT } from './potion-text';
import { healthPotionsSetAside, removableUnits } from './set-aside';
import { StaminaPotionControl } from './StaminaPotionControl';
import { reservationWords } from './reservation-text';
import { ForgePanel } from '../forge/ForgePanel';
import {
  forgeDone, forgeRefusal, salvageBody, salvageButton, salvageDone, salvagedPart, salvageHeading, salvageProgress, salvageRunRefusal, salvageRunUnknown,
  salvageSeveralBody, salvageSeveralDone, salvageTileButton,
} from '../forge/forge-text';
import { AtlasIcon } from '../shops/ShopArt';
import {
  GEAR_SLOTS, SLOT_LABELS, blockedText, cancelGearCommand, changedSlots, isWearable, keepsOtherChanges, nextEquipment, pendingNote,
  undoCommand, wearBadge, wearBadgeText, wearCommand, wearState, wornNow, type GearCommand,
} from './gear';
import styles from './InventoryPanel.module.css';

type InventoryCommand = Extract<GameCommand, { kind: 'buy-shop' | 'sell-item' | 'discard-item' | 'buy-back' | 'drink-stamina-potion' | 'salvage-item' | 'forge-upgrade' }>;
type Intent = Omit<Extract<InventoryCommand, { kind: 'buy-shop' }>, 'operationId'> | Omit<Extract<InventoryCommand, { kind: 'sell-item' | 'discard-item' }>, 'operationId'>
  | Omit<Extract<InventoryCommand, { kind: 'buy-back' | 'drink-stamina-potion' | 'salvage-item' | 'forge-upgrade' }>, 'operationId'>;
/** 2.0.3 (idea 189): Cosmetics shows the owned looks, never items; looks never show under All (Avi: "Only under Cosmetics"). */
const filters = ['All', 'Weapons', 'Armor', 'Materials', 'Potions', 'Cosmetics'] as const;
type Filter = typeof filters[number];
const itemBinding = (item: ItemInstance) => item.binding === 'bound' ? 'Account-bound' : 'Tradable';
/** Salvage and potion stacks carry a quantity on one bag row. */
const isMaterial = (item: ItemInstance) => item.catalogId === CATALOG_V1.salvage.id || isPotion(item.catalogId) || item.quantity > 1;
/** What `send` tells a caller that waits for it: whether the server took the command (and what it answered), or why not; null when it was not sent. */
type Sent = { ok: true; value: unknown } | { ok: false; code: string } | null;
/**
 * A run of several pieces in progress (`runPieces`): of one tile, a sale (`sellTile`) or, since 2026-12-07, a salvage (`salvageTile`); or
 * (2.0.4 part 3 Task 11) of the pieces picked in Select mode (`runPicks`), whose `key` is `PICKED_RUN`.
 */
type Run = { kind: PickAction; key: string; name: string; done: number; total: number };
/** The run key of Select mode's picks: never a tile's key (an item id). */
const PICKED_RUN = ' picked';
/** Select mode's confirmation: the action and the pieces it was opened for; `stale` once they changed before the confirm. */
type PickConfirm = { kind: PickAction; ids: string[]; stale: boolean };
const NO_PICKS: ReadonlySet<string> = new Set();
const itemLabel = (item: ItemInstance) => `${itemName(item)}, level ${item.tier} ${item.rarity}`;
const isReserved = (owner: OwnerState, item: ItemInstance) => item.reservation !== null || Object.values(owner.currentBuild.equipment).includes(item.id) || !!owner.pendingBuild?.reservedItemIds.includes(item.id);

/** What search and sort read from a piece in the bag: its name, level, stats and what an NPC pays for it. */
function itemView(item: ItemInstance, rules: Rules): Queryable {
  return { name: itemName(item), level: item.tier, rarity: rarityRank(item.rarity), damage: forgedDamage(item, rules), armor: item.stats.armor, weight: item.stats.weight, sell: npcSaleValue(item, CATALOG_V1, rules) };
}

function matchesFilter(item: ItemInstance, filter: Filter) {
  const slot = catalogItem(item.catalogVersion, item.catalogId)?.slot;
  return filter === 'All' || (filter === 'Weapons' && slot === 'weapon')
    || (filter === 'Armor' && slot !== undefined && slot !== 'weapon') || (filter === 'Materials' && item.catalogId === 'salvage') || (filter === 'Potions' && isPotion(item.catalogId));
}

/** 2.0: the approved strip (Inventory, Shops, Forge), with the payments plan's Supporter shop always last. */
export const INVENTORY_SECTIONS: readonly Section[] = supporterSections([{ id: 'inventory', name: 'Inventory' }, { id: 'shops', name: 'Shops' }, { id: 'forge', name: 'Forge' }]);
const SHOPS = 1, FORGE = 2, SUPPORTER = 3;
/** An outcome line held in its place while the next command is on its way (Task 33 fix round 1): nothing moves until the new line comes. */
type HeldOutcome = { place: string; message: string; error: string; retry: boolean; sold: boolean };

export function InventoryPanel({ owner, gateway, refresh, clock, preview = false, initialMerchant, merchantRequest = 0, rules = RULES_V1, openBattlePlan,
  initialSection, sectionRequest = 0, onSectionRequestHandled, paymentReturn, onReturnHandled, openLooks = () => {}, seasonShop, crossovers, supporterTab = 'featured', refreshLooks, seasonPass = null }: {
  owner: OwnerState; gateway: GameGateway; refresh(): Promise<void>; clock: DisplayClock; preview?: boolean;
  /** The active rules (Patch 1.6): what an NPC merchant pays for salvage (10 gold a unit under v1, 4 under v2); gear values stay. */
  rules?: Rules;
  /** Opens the shops at this merchant's tab (a click on the merchant in the camp). */
  initialMerchant?: Merchant;
  /** Counts merchant clicks: each one opens the shops at `initialMerchant` again, even the same merchant's. */
  merchantRequest?: number;
  openBattlePlan?(): void;
  initialSection?: 'inventory' | 'shops' | 'forge' | 'supporter'; sectionRequest?: number;
  onSectionRequestHandled?(request: number): void;
  paymentReturn?: PayPalReturn | null; openLooks?(): void;
  /** Reads the owner again after a Wear or Take off in Cosmetics (the shell's look refresh; the owner refresh without it). */
  refreshLooks?(): Promise<void>;
  /** The Winter pass, for the name a pass reward's card gives its source ("Winter pass · day 7"). */
  seasonPass?: SeasonPass | null;
  seasonShop?: SeasonShop;
  crossovers?: CrossoverShop;
  onReturnHandled?(orderId: string): void;
  /** Patch 2.0.2: the Supporter shop's page a request for the Supporter section opens (Featured unless a shortcut names another). */
  supporterTab?: ShopTab;
}) {
  const sections = INVENTORY_SECTIONS;
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [error, setError] = useState('');
  /** Patch 1.9: the last outcome was a gear sale, so it offers "Open Buy back"; and how many times that was pressed (the Shops open on Buy back). */
  const [sold, setSold] = useState(false), [buyBackRequest, setBuyBackRequest] = useState(0);
  const [confirmation, setConfirmation] = useState<{ itemId: string; quantity: number } | 'stale' | null>(null);
  /** One piece (the card's Salvage), or `count` pieces of a stack's tile (the Salvage in its Sell or salvage box, Avi 2026-12-07). */
  const [salvageConfirmation, setSalvageConfirmation] = useState<{ itemId: string } | { tileKey: string; count: number } | 'stale' | null>(null);
  /** How many units of a material, or pieces of a stack, by tile: a stack's one quantity serves its Sell and its Salvage (2026-12-07). */
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<Filter>('All');
  const [query, setQuery] = useState(''), [sort, setSort] = useState<SortKey>('newest'), [direction, setDirection] = useState<SortDirection>('desc');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [retry, setRetry] = useState(false);
  /** A sale or a salvage of several pieces in progress: one `sell-item` or `salvage-item` per piece, in a row (`runPieces`). */
  const [run, setRun] = useState<Run | null>(null);
  const [held, setHeld] = useState<HeldOutcome | null>(null);
  /** Where the outcome shows now (`place` below), for the held line. */
  const shownPlace = useRef('trade');
  const sellLock = useRef(false), ownerNow = useRef(owner);
  ownerNow.current = owner;
  /**
   * Where the outcome shows: in the card of the piece a swap was sent from, under the gear row for "Cancel changes", after the
   * items for a trade. The player is looking at the control they used, so a refusal is read where it happened.
   */
  const [where, setWhere] = useState<string>('trade');
  const attempt = useRef<InventoryCommand | GearCommand | null>(null), sending = useRef(false), mounted = useRef(false);
  /** What the command in `attempt` says when it succeeds: kept with it, so a retry says the same. */
  const success = useRef('');
  const itemAttempt = useRef<{ item: ItemInstance; rules: Rules } | null>(null);
  /** The sound the command in `attempt` makes once the server accepts it (2.0.6 Task 18): kept with it, so a Retry makes the same one. */
  const attemptCue = useRef<EffectId | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const salvageDialog = useRef<HTMLDialogElement>(null), staleSalvageNotice = useRef<HTMLParagraphElement>(null);
  const staleDiscardNotice = useRef<HTMLParagraphElement>(null);
  const panelId = useId(), gearHeading = `${panelId}-gear`, previewNote = `${panelId}-preview`;
  const detailsId = `${panelId}-details`;
  // 2.0.4 part 3 Task 11 (Avi, 19 Dec: "add multi select in items for salvage or sell"): Select mode, the tiles picked in it (a tile's key; a
  // stack's tile stands for all its free pieces, `pickedPieces`), and its one confirmation. Select (beside Sort) is the stable control the
  // focus falls back to when a tile, the bar or Done leaves (`data-focus-fallback`, the shell's focus rescue).
  const [selecting, setSelecting] = useState(false), [picked, setPicked] = useState<ReadonlySet<string>>(NO_PICKS);
  const [pickConfirm, setPickConfirm] = useState<PickConfirm | null>(null);
  const pickDialog = useRef<HTMLDialogElement>(null), stalePickNotice = useRef<HTMLParagraphElement>(null);
  /** A picked run sent by keyboard, settled: its outcome takes the focus if the bar left with it (see the layout effect below). */
  const pickFocus = useRef(false);
  /** A picked run is on its way (fix round 1, review I1): leaving the section keeps Select mode for it (the section-change effect). */
  const pickRunning = useRef(false);
  /** Select mode's bar, whose height the menu's body keeps clear when it scrolls a focused control into view (fix round 1). */
  const pickBarRef = useRef<HTMLDivElement>(null);
  const selectId = `${panelId}-select`;
  // Identical pieces share a tile (`groupStacks`); search, the filters and every sort read a tile by its first piece, and "Newest" is the bag's order.
  const tiles = groupStacks(owner.inventory, item => isStackable(owner, item));
  const visibleTiles = queryItems(tiles.filter(tile => matchesFilter(tile.items[0], filter)), tile => itemView(tile.items[0], rules), query, sort, direction);
  const visibleCount = visibleTiles.reduce((total, tile) => total + tile.items.length, 0);
  // A search with no match under a chip that hides matches All would show says so ("No match for “sword” in Armor").
  const hiddenBy = !visibleTiles.length && query.trim() && filter !== 'All' && queryItems(tiles, tile => itemView(tile.items[0], rules), query, sort).length ? filter : undefined;
  const selected = visibleTiles.find(tile => tile.items.some(item => item.id === selectedId)) ?? visibleTiles[0];
  // Remember the displayed fallback so a refresh cannot replace a still-visible selection. With nothing shown (a search or a chip
  // with no match) the choice is kept, so clearing the search brings it back, as the Shops do (Task 21).
  if (selected && selectedId !== selected.key) setSelectedId(selected.key);
  // Patch 1.9 Task 33: the menu's sections (Inventory, Shops); a merchant's click opens on Shops, and so does "Open Buy back".
  const [section, setSection] = useState(initialSection ? Math.max(0, sections.findIndex(section => section.id === initialSection)) : initialMerchant ? SHOPS : 0);
  // Patch 2.0.2: the Supporter shop's page. Each request counts (`n`, the shop's key), so a shortcut opens its page even when the shop shows.
  const [shopRequest, setShopRequest] = useState<{ tab: ShopTab; n: number }>({ tab: initialSection === 'supporter' ? supporterTab : 'featured', n: 0 });
  const sectionAsked = useRef(sectionRequest);
  if (sectionAsked.current !== sectionRequest) {
    sectionAsked.current = sectionRequest;
    if (initialSection) setSection(Math.max(0, sections.findIndex(entry => entry.id === initialSection)));
    if (initialSection === 'supporter') setShopRequest(request => ({ tab: supporterTab, n: request.n + 1 }));
  }
  // Once the shop shows on the asked page, the next visit to the section opens on Featured, as the shop always does.
  useEffect(() => {
    if (section === SUPPORTER && shopRequest.tab !== 'featured') setShopRequest(request => ({ ...request, tab: 'featured' }));
  }, [section, shopRequest.tab]);
  useLayoutEffect(() => { if (initialSection) onSectionRequestHandled?.(sectionRequest); }, [initialSection, sectionRequest, onSectionRequestHandled]);
  const shownMerchant = useRef(merchantRequest);
  if (shownMerchant.current !== merchantRequest) { shownMerchant.current = merchantRequest; if (initialMerchant && section !== SHOPS) setSection(SHOPS); }
  const sectionsRef = useRef<HTMLDivElement>(null);
  useSectionChange(section, sectionsRef, merchantRequest);
  // The grid shows one page of whole rows (`useGridPage`). The tiles page, and only the
  // last page is padded with free slots to whole rows, so no page holds free slots only (the "N / 60 slots" line says the bag). Search, sort
  // and the chips go back to page 1; the chosen piece stays chosen across pages, and when a change keeps it on another page, that page shows
  // (as the chosen piece was brought into view in the grid before the pages, never moving the focus).
  const { size: gridPage, gridRef, readSize, canReflow } = useGridPage();
  const paged = usePagedList(visibleTiles, { size: gridPage, resetKey: `${filter}|${query}|${sort}|${direction}`,
    reflow: canReflow ? { key: tile => tile.key, selected: selected?.key, readSize } : undefined });
  // The free slots that finish the page's last row: no more than the bag's free slots in All, as before the pages.
  const fill = rowFill(paged.rows.length, gridColumns(gridPage));
  const freeCells = filter === 'All' && !query.trim() ? Math.min(fill, Math.max(0, owner.inventoryCapacity - visibleCount)) : fill;
  // 2.0.3 (idea 189): the Cosmetics chip shows the owned banners, pets and skins as tiles (`InventoryLooks`), with no pager: a handful of
  // looks scroll in the grid's box. Wear and Take off send the same `set-looks` save as My gladiator › Cosmetics.
  const looksOn = filter === 'Cosmetics';
  const ownedLooks = lookCatalog(owner, null).filter(look => look.owned);
  // Cosmetics on screen: the Inventory section with the chip chosen (the chip stays chosen in the shops).
  const news = useNewLooks(owner.gladiatorId, ownedLooks.map(look => look.key), looksOn && section === 0);
  const looks = looksOn ? inventoryLooks(owner, news.fresh, query, seasonPass ?? null) : [];
  const [lookKey, setLookKey] = useState<string | null>(null), [actedOn, setActedOn] = useState<string | null>(null);
  // The chosen look is no longer owned (refunded): the card says so instead of turning into another look under the player's focus.
  const lookGone = looksOn && lookKey !== null && !ownedLooks.some(look => look.key === lookKey);
  const chosenLook = lookGone ? undefined : looks.find(look => look.key === lookKey) ?? looks[0];
  const goneRef = useRef<HTMLParagraphElement>(null);
  // The pressed button went with the card: the menu (or the page) caught the focus, so it moves to the message.
  useEffect(() => {
    const active = document.activeElement;
    if (lookGone && (!active || active === document.body || active.matches('[data-menu-surface]'))) goneRef.current?.focus();
  }, [lookGone]);
  const wear = useWearLook({ owner, preview, send: command => saveLooks(command, next => gateway.command(next), refreshLooks ?? refresh) });
  /** A tile to choose: a piece under an item chip, a look under Cosmetics. */
  const choosable = looksOn ? looks.length > 0 : visibleTiles.length > 0;
  // Fix round 1 (review Important 1): on a phone the chosen item's card opens over the grid (`usePhoneCard`).
  const phoneCard = usePhoneCard(choosable);
  const covered = phoneCard.open;
  // Another section hides the card's (it opens again from a tile). A page the grid turns under it closes it too, and the new page's first
  // tile takes the focus (`useCloseOnTurn`).
  useEffect(() => { if (section !== 0) phoneCard.close(false); }, [section, phoneCard.close]);
  useCloseOnTurn(phoneCard, paged.page, paged.listRef as RefObject<HTMLElement | null>);
  // On a phone a closed card is not shown, so an outcome that belongs in it (a sale's, a piece's) shows at the section's end instead, never
  // left in the hidden card when the player closes it while the command is on its way (Codex review Minor 4).
  const inCard = !(phoneCard.phone && choosable) || phoneCard.open;
  const latest = useRef(selected?.key), visibleTilesRef = useRef(visibleTiles), gridPageRef = useRef(gridPage);
  latest.current = selected?.key; visibleTilesRef.current = visibleTiles; gridPageRef.current = gridPage;
  const changedView = useRef(false);
  useEffect(() => {
    if (!changedView.current) { changedView.current = true; return; }
    const at = visibleTilesRef.current.findIndex(tile => tile.key === latest.current);
    if (at >= 0 && pageOfIndex(at, gridPageRef.current) > 1) paged.goToIndex(at);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, query, sort, direction]);
  const discardRequest = confirmation === 'stale' ? null : confirmation;
  const confirmingItem = discardRequest && owner.inventory.find(item => item.id === discardRequest.itemId);
  const canConfirmDiscard = !!(discardRequest && confirmingItem && !isReserved(owner, confirmingItem) && discardRequest.quantity <= removableUnits(owner, confirmingItem));
  if (discardRequest && !canConfirmDiscard) setConfirmation('stale');
  const salvageRequest = salvageConfirmation === 'stale' ? null : salvageConfirmation;
  // A stack's request names its tile and how many: the pieces are that tile's as it is now, taken from its end as a sale takes them.
  const salvageTileNow = salvageRequest && 'tileKey' in salvageRequest ? tiles.find(tile => tile.key === salvageRequest.tileKey) : undefined;
  const salvageCount = salvageRequest && 'tileKey' in salvageRequest ? salvageRequest.count : 1;
  const salvagePieces = !salvageRequest ? [] : 'tileKey' in salvageRequest ? (salvageTileNow ? stackSaleItems(salvageTileNow, salvageRequest.count) : [])
    : owner.inventory.filter(item => item.id === salvageRequest.itemId);
  const salvagingItem = salvagePieces[0];
  const yieldAmount = salvagingItem ? salvageYield(salvagingItem) : null;
  const canConfirmSalvage = !!(salvagingItem && yieldAmount !== null && salvagePieces.length === salvageCount && salvagePieces.every(piece => !isReserved(owner, piece)));
  if (salvageRequest && !canConfirmSalvage) setSalvageConfirmation('stale');
  // Select mode: the pieces the picks stand for now and what they come to. The confirmation is for the pieces it was opened with: once
  // one of them is worn, listed or gone (or another joins a picked stack), it turns stale, as the other confirmations do.
  const pieces = selecting ? pickedPieces(owner, picked) : [];
  const totals = pickTotals(pieces, rules);
  const supports = (kind: PickAction) => totals.count > 0 && (kind === 'sell' ? totals.sellable : totals.salvageable) === totals.count;
  const confirmingPicks = pickConfirm && !pickConfirm.stale ? pickConfirm : null;
  const picksChanged = !!confirmingPicks && (confirmingPicks.ids.length !== pieces.length || confirmingPicks.ids.some((id, at) => id !== pieces[at].id));
  if (confirmingPicks && picksChanged) setPickConfirm({ ...confirmingPicks, stale: true });
  const canConfirmPicks = !!confirmingPicks && !picksChanged && supports(confirmingPicks.kind);
  /** The shared clock's time to the minute: the queued gear's effective time is shown against it, as the build panel does (Task 23.10). */
  const nowMs = useMinuteNow(clock);
  const clockMode = useClockMode();
  // A trade sent by keyboard gives the focus to its outcome when its control leaves (the sold or discarded item); a pointer
  // trade moves nothing (Task 23.5, `useOutcomeFocus`).
  const { outcome, begin, end, target } = useOutcomeFocus(busy || run !== null);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  // 2.0.6 Task 18: the sounds the card's buttons can make are loaded when the card shows, so the first press of a visit is heard: Sell,
  // Salvage, Discard and (for gear) the piece's own Wear.
  const shownPiece = selected?.items[0];
  useEffect(() => {
    if (!shownPiece) return;
    for (const cue of ['sell', 'salvage', 'discard'] as const) preloadSound(cue);
    if (isWearable(shownPiece)) preloadSound(wearSound(shownPiece));
  }, [shownPiece]);
  // Taking gear off (Undo, and Cancel changes in Wearing now, which needs no card) is loaded with the panel, as My gladiator's Worn equipment does.
  useEffect(() => { preloadSound('take-off'); }, []);
  useEffect(() => { if (selecting) { preloadSound('sell'); preloadSound('salvage'); } }, [selecting]);
  useLayoutEffect(() => {
    if (confirmation === 'stale') {
      // Close and focus in the same commit. The native dialog may have lost its opener on refresh.
      dialog.current?.close();
      staleDiscardNotice.current?.focus();
    } else if (confirmation && !dialog.current?.open) {
      dialog.current?.showModal();
    }
  }, [confirmation]);
  useLayoutEffect(() => {
    if (salvageConfirmation === 'stale') { salvageDialog.current?.close(); staleSalvageNotice.current?.focus(); }
    else if (salvageConfirmation && !salvageDialog.current?.open) salvageDialog.current?.showModal();
  }, [salvageConfirmation]);
  useLayoutEffect(() => {
    if (pickConfirm?.stale) { pickDialog.current?.close(); stalePickNotice.current?.focus(); }
    else if (pickConfirm && !pickDialog.current?.open) pickDialog.current?.showModal();
  }, [pickConfirm]);
  // A picked run sent by keyboard has settled and the bar left with the focused button (the run sold or salvaged everything): its outcome
  // takes the focus now, before the shell's focus rescue would give it to Select. A run that stopped keeps its bar and leaves the focus
  // to `useOutcomeFocus`, as a stack's run does.
  useLayoutEffect(() => {
    if (!pickFocus.current || run !== null) return;
    pickFocus.current = false;
    if (focusLost()) outcome.current?.focus();
  });
  // Leaving the Inventory section (or its items, for Cosmetics) ends Select mode and clears the picks; closing the menu unmounts the panel.
  // Fix round 1 (review I1), ruling: not during a picked run. Leaving then keeps Select mode, its picks and the bar, and the run goes on;
  // back in Inventory the player finds its outcome there, and a run that stopped still has the pieces it did not reach picked. Leaving
  // once the run has settled ends Select mode as before.
  useEffect(() => {
    if ((section === 0 && !looksOn) || pickRunning.current) return;
    setSelecting(false); setPicked(current => (current.size ? NO_PICKS : current)); setPickConfirm(null);
  }, [section, looksOn]);
  // Fix round 1 (review Minor 4): while the bar shows, the menu's body keeps its height clear at the bottom when it scrolls a focused
  // control into view (`scroll-padding-bottom`), so a tile reached by Tab never lies under the sticky bar.
  const barShown = selecting && (totals.count > 0 || run?.key === PICKED_RUN);
  useLayoutEffect(() => {
    const bar = pickBarRef.current, body = bar && scroller(bar);
    if (!barShown || !bar || !body) return;
    const before = body.style.scrollPaddingBottom;
    const fit = () => { body.style.scrollPaddingBottom = `${Math.ceil(bar.getBoundingClientRect().height / menuZoom(bar)) + 8}px`; };
    fit();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(fit) : null;
    observer?.observe(bar);
    return () => { observer?.disconnect(); body.style.scrollPaddingBottom = before; };
  }, [barShown]);
  /** `done` is what a gear change says once it is queued or canceled, and `place` where its outcome shows; the trades and the retry say their own. */
  async function send(intent: Intent | InventoryCommand | GearCommand, done?: string, place?: string, quiet = false, cue?: EffectId): Promise<Sent> {
    if (sending.current || (sellLock.current && !quiet)) return null;
    if (preview) { if (place) setWhere(place); setError(''); setRetry(false); setSold(false); setMessage('Actions are unavailable in this preview.'); return null; }
    if (confirmation === 'stale') setConfirmation(null);
    const comparable = (value: InventoryCommand | GearCommand | Intent) => { const { operationId: _id, ...rest } = value as InventoryCommand; return JSON.stringify(rest); };
    const again = attempt.current !== null && comparable(attempt.current) === comparable(intent);
    const command = again && attempt.current ? attempt.current : { ...intent, operationId: crypto.randomUUID() } as InventoryCommand | GearCommand;
    if (done !== undefined) success.current = done; else if (!again) success.current = '';
    // The sound follows the button's word: a trade's by its command, a gear change's passed in; a Retry keeps the first press's. Never for Buy back.
    const sound = cue ?? tradeSound(command.kind) ?? (again ? attemptCue.current : null);
    attemptCue.current = sound;
    if (!again && (command.kind === 'salvage-item' || command.kind === 'forge-upgrade')) {
      const item = owner.inventory.find(item => item.id === command.itemId);
      itemAttempt.current = item ? { item: structuredClone(item), rules } : null;
    }
    const gear = command.kind === 'queue-build' || command.kind === 'cancel-build';
    if (!quiet) begin();
    // Fix round 1 (review Important 4): the last outcome keeps its room, unseen, until the new one comes, so nothing moves while this is on its way.
    if (!quiet && (message || error || retry)) setHeld({ place: shownPlace.current, message, error, retry, sold });
    attempt.current = command; sending.current = true; setBusy(true); if (!quiet) { setError(''); setMessage(''); setRetry(false); setSold(false); }
    if (place) setWhere(place); else if (!gear) setWhere('trade');
    try {
      const result = await gateway.command(command);
      // Heard once, the moment the server accepts it. A run's pieces are quiet: `runPieces` sounds its first accepted piece.
      if (result.ok && sound && !quiet) playSound(sound);
      if (!mounted.current) return null;
      if (result.ok) {
        await refresh();
        if (mounted.current) {
          attempt.current = null;
          // A gear sale (it has its line: salvage says "Sale confirmed.") offers "Open Buy back", also after a Retry.
          if (!quiet && command.kind === 'sell-item' && success.current) setSold(true);
          let itemMessage = '';
          const basis = itemAttempt.current;
          if (basis && command.kind === 'salvage-item') {
            const value = result.value as SalvageValue;
            itemMessage = salvageDone(itemName(basis.item), value.salvage, value.salvageOwned);
          } else if (basis && command.kind === 'forge-upgrade') {
            const value = result.value as ForgeValue;
            itemMessage = forgeDone(catalogItem(basis.item.catalogVersion, basis.item.catalogId)?.name ?? basis.item.catalogId,
              value.upgrade, forgedDamage(basis.item, basis.rules), forgedDamage({ ...basis.item, upgrade: value.upgrade }, basis.rules), value.salvageLeft);
          }
          if (!quiet) setMessage(itemMessage || (command.kind === 'drink-stamina-potion' ? (() => { const value = result.value as DrinkStaminaValue; return drankText(value.staminaAfter - value.staminaBefore, value.staminaAfter, owner.stamina.maximum); })()
            : success.current || (command.kind === 'buy-shop' ? 'Purchase confirmed.' : command.kind === 'sell-item' ? 'Sale confirmed.'
            : command.kind === 'buy-back' ? 'Bought back.' : 'Item discarded. No gold or renown awarded.')));
        }
        return { ok: true, value: result.value };
      } else {
        const transient = ['processing', 'unavailable', 'rate-limited'].includes(result.code);
        if (!quiet) setRetry(transient);
        const refused = command.kind === 'drink-stamina-potion' ? drinkRefusal(result.code) ?? '' : command.kind === 'forge-upgrade' ? forgeRefusal(result.code) ?? '' : refusalText(gear, result.code, command.kind);
        if (!quiet) setError(refused);
        // A gear change the server finds `invalid` no longer fits the build or the bag (`gearRefusal`): reload them.
        const reload = ['conflict', 'not-found', 'inventory-full', 'sold', 'expired'].includes(result.code) || result.code === 'invalid' || (command.kind === 'forge-upgrade' && result.code === 'insufficient-funds') || (command.kind === 'drink-stamina-potion' && result.code === 'daily-limit') || (quiet && result.code === 'unavailable');
        if (!transient && (quiet || !reload)) attempt.current = null;
        if (reload) {
          try { await refresh(); } catch (failure) {
            // A sale in a run is reported by the run (`sellTile`), which reads the bag again and calls the result unknown, as before.
            if (quiet) throw failure;
            // Task 21 (the HANDOFF's pre-existing Retry issue): the refusal stands, but the bag it refers to could not be read again.
            // The command is kept, so Retry resends this very operation (the server answers it again) and reads the bag again; once
            // that read works the refusal stays, with nothing more to retry. Before, the command was dropped here and the "could not
            // be confirmed" Retry that followed sent nothing.
            if (mounted.current) { setError(`${refused} Your latest items could not be loaded. Retry sends it again and reloads your items.`.trim()); setRetry(true); }
            return { ok: false, code: result.code };
          }
        }
        if (!transient) attempt.current = null;
        return { ok: false, code: result.code };
      }
    } catch {
      if (mounted.current && !quiet) { setError('This request could not be confirmed. Retry the same request.'); setRetry(true); }
      // A sale in a run whose answer was lost may or may not have happened: read the bag again before the run reports.
      if (quiet) try { await refresh(); } catch { /* the report says the result is unknown */ }
      return { ok: false, code: 'unavailable' };
    } finally { sending.current = false; if (!quiet) end(); if (mounted.current) { setBusy(false); if (!quiet) setHeld(null); } }
  }
  // The gear view: what is worn now, what the queued build changes, and the commands that queue, undo and cancel a swap.
  const worn = wornNow(owner), next = nextEquipment(owner), changed = changedSlots(owner);
  const pieceOf = (id: string | null) => owner.inventory.find(item => item.id === id);
  /** The queued build's effective time ('' when it cannot be shown: the words then say "the next slot"). */
  const effective = owner.pendingBuild ? slotTimeText(owner.pendingBuild.effectiveSlotIndex * RULES_V1.clock.slotMs, nowMs, clockMode) : '';
  const wearItem = (item: ItemInstance, left = 0) => {
    const command = wearCommand(owner, item.id), state = wearState(owner, item);
    void send(command, command.kind === 'cancel-build' ? 'Back to your current gear. No gear change is queued.'
      : state === 'leaving' ? `${itemName(item)} stays worn.` : `${itemName(item)} will be worn from the next slot.${left > 0 ? ` ${left} left in the stack.` : ''}`, item.id, false, wearSound(item));
  };
  const undoItem = (item: ItemInstance, slot: EquipmentSlot) => {
    const back = pieceOf(worn[slot]);
    // A piece that goes back to a stack says so (the approved wording); a single piece says what stays worn.
    void send(undoCommand(owner, slot), joinsStack(owner, item) ? `Swap undone. ${itemName(item)} is back in the stack.`
      : `Swap undone. ${back ? `${itemName(back)} stays worn` : `${SLOT_LABELS[slot]} stays empty`}.`, item.id, false, 'take-off');
  };
  const cancelGear = () => void send(cancelGearCommand(owner), keepsOtherChanges(owner) ? 'Gear changes canceled. Your other queued build changes are kept.' : 'Gear changes canceled.', 'gear', false, 'take-off');
  // Command buttons stay focusable while sending (aria-disabled, guarded against activation): a keyboard player keeps the
  // place in the list, and the button that becomes "Undo" or "Wear" is the one they pressed. Cancel changes leaves with its
  // section and gives the focus to the outcome (`useOutcomeFocus`), as do the trades.
  const locked = busy || run !== null;
  const busyProps = locked ? { 'aria-disabled': true as const } : {};
  /** For a press the server's answer sounds (wear, take off, sell, salvage, discard): no menu sound on top, and refused while locked. */
  const ownSound = locked ? busyProps : { 'data-sound': 'none' };
  /** Keep a gear outcome reachable if the item is no longer shown in the detail card. */
  const place = where === 'trade' || where === 'sale' || where === 'buyback' || where === 'forge' || where === 'picked' || selected?.items.some(item => item.id === where) ? where : 'gear';
  shownPlace.current = place;
  /** "Open Buy back" after a sale: the Shops section opens on Buy back, with the focus on its chip. */
  const openBuyBack = () => { setSection(SHOPS); setBuyBackRequest(n => n + 1); };
  /** Final fix wave: an owner read without the Buy back list (an older server) offers no buy back, so a sale offers no "Open Buy back". */
  const offersBuyBack = buyBackSales(owner) !== undefined;
  const outcomes = <>
    {message && (sold && offersBuyBack ? <div className={styles.soldNote}>
      <p ref={outcome} role="status" tabIndex={-1} {...target}>{message}</p>
      <button type="button" className={styles.linkButton} onClick={openBuyBack}>Open Buy back</button>
    </div> : <p ref={outcome} role="status" tabIndex={-1} {...target}>{message}</p>)}
    {error && <p ref={outcome} role="alert" tabIndex={-1} {...target}>{error}</p>}
    {retry && <button disabled={busy} data-sound={attemptCue.current ? 'none' : undefined} onClick={() => { if (attempt.current) void send(attempt.current, undefined, where); }}>Retry request</button>}
  </>;
  /**
   * The held outcome at `at`: the same lines, unseen and out of reach, keeping their room until the new outcome comes. Each copy has its
   * line's own box: `data-role` takes the style a line's role gives it (the Buy back's boxed lines, fix round 2, re-review I4).
   */
  const heldAt = (at: string) => held && held.place === at && <div className={styles.held} aria-hidden="true" inert>
    {held.message && (held.sold && offersBuyBack ? <div className={styles.soldNote}><p data-role="status">{held.message}</p><button type="button" className={styles.linkButton}>Open Buy back</button></div>
      : <p data-role="status">{held.message}</p>)}
    {held.error && <p data-role="alert">{held.error}</p>}
    {held.retry && <button type="button">Retry request</button>}
  </div>;
  /**
   * Buy back (patch 1.9): one `buy-back` for the chosen sale, through `send` (its operation id, busy state, refresh and Retry); its outcome
   * shows above the sale's card ("Bought back. Sword is in your bag again."). The preview takes no command and says so there.
   */
  const buyBack = (entry: BuyBackEntry) => {
    if (sending.current || sellLock.current) return;
    const name = itemName(entry.item);
    if (preview) { setWhere('buyback'); setError(''); setRetry(false); setSold(false); setMessage('Actions are unavailable in this preview.'); return; }
    void send({ kind: 'buy-back', saleId: entry.saleId }, `Bought back. ${name} is in your bag again.`, 'buyback');
  };
  /** Waits for the bag the panel shows to catch up with the sale just settled, so the next piece is checked against it. */
  async function bagUpdated(before: OwnerState) {
    for (let waited = 0; ownerNow.current === before && waited < 50; waited++) await new Promise(resolve => setTimeout(resolve, 10));
  }
  /**
   * A run of several pieces of a tile (`sellTile`, `salvageTile`): `command` for each piece of `list`, one after the other, each through `send`
   * (its own operation id, busy state and refresh). It stops at the first refusal; a piece that is worn, listed, reserved or queued by then
   * is never sent. Says what the server answered for each piece done and why the run stopped; null once the panel has gone.
   */
  async function runPieces(list: ItemInstance[], command: (piece: ItemInstance) => Intent, place = 'sale') {
    const values: unknown[] = [];
    let refused = '', unknown = false;
    for (const piece of list) {
      const current = ownerNow.current.inventory.find(other => other.id === piece.id);
      if (!current || !isStackable(ownerNow.current, current)) { refused = 'conflict'; break; }
      const before = ownerNow.current;
      const intent = command(piece);
      const result = await send(intent, undefined, place, true);
      if (!mounted.current) return null;
      if (!result || !result.ok) { refused = result ? result.code : 'unavailable'; unknown = !result || result.code === 'unavailable'; break; }
      // One press, one sound: at the run's first accepted piece.
      if (values.length === 0) { const sound = tradeSound(intent.kind); if (sound) playSound(sound); }
      values.push(result.value);
      const done = values.length;
      setRun(progress => progress && { ...progress, done });
      if (done < list.length) { await bagUpdated(before); if (!mounted.current) return null; }
    }
    return { done: values.length, values, refused, unknown };
  }
  /**
   * Sells `quantity` pieces of a tile: one `sell-item` per piece, in a row (`runPieces`). It reports what was sold, or what was sold before
   * the run stopped. One piece is the plain sale, with the plain retry.
   */
  async function sellTile(tile: StackTile, quantity: number) {
    const item = tile.items[0], name = itemName(item), value = npcSaleValue(item, CATALOG_V1, rules) ?? 0, list = stackSaleItems(tile, quantity);
    if (list.length === 0 || sending.current || sellLock.current) return;
    if (preview) { setMessage('Actions are unavailable in this preview.'); return; }
    const reset = () => setQuantities(values => { const { [tile.key]: _gone, ...rest } = values; return rest; });
    // Patch 1.9: the line says where to buy it back (it replaces "Sold Sword for 39 gold."), with "Open Buy back"; a server without Buy back
    // keeps the old line (final fix wave).
    const saleLine = (gold: number, count: number) => (buyBackSales(ownerNow.current) !== undefined ? afterSaleLine(gold, count, name) : plainSaleLine(gold, count, name));
    if (list.length === 1) {
      const result = await send({ kind: 'sell-item', itemId: list[0].id, quantity: 1 }, saleLine(value, 1), 'sale');
      if (result?.ok && mounted.current) reset();
      return;
    }
    sellLock.current = true; begin();
    setRun({ kind: 'sell', key: tile.key, name, done: 0, total: list.length }); setMessage(''); setError(''); setRetry(false); setSold(false); setWhere('sale');
    try {
      const ran = await runPieces(list, piece => ({ kind: 'sell-item', itemId: piece.id, quantity: 1 }));
      if (!ran) return;
      const { done, refused, unknown } = ran;
      const gold = done * value;
      const soldPart = done ? `Sold ${done} of ${list.length} ${name} for ${gold} gold. ` : '';
      if (unknown) setError(saleRunUnknown(soldPart, done + 1));
      else if (refused) setError(saleRunRefusal(soldPart, done + 1, refused));
      else { setMessage(saleLine(gold, list.length)); setSold(true); }
      reset();
    } finally { sellLock.current = false; end(); if (mounted.current) setRun(null); }
  }
  /**
   * Salvage several (Avi, 2026-12-07: "like selling"): salvages `quantity` pieces of a stack once the player has confirmed it, one
   * `salvage-item` per piece in a row (`runPieces`), as `sellTile` sells; the outcome adds up the salvage the server gave. One piece is the
   * plain salvage, with the plain retry.
   */
  async function salvageTile(tile: StackTile, quantity: number) {
    const name = itemName(tile.items[0]), list = stackSaleItems(tile, quantity);
    if (list.length === 0 || sending.current || sellLock.current) return;
    const reset = () => setQuantities(values => { const { [tile.key]: _gone, ...rest } = values; return rest; });
    if (list.length === 1) {
      const result = await send({ kind: 'salvage-item', itemId: list[0].id }, undefined, 'sale');
      if (result?.ok && mounted.current) reset();
      return;
    }
    sellLock.current = true; begin();
    setRun({ kind: 'salvage', key: tile.key, name, done: 0, total: list.length }); setMessage(''); setError(''); setRetry(false); setSold(false); setWhere('sale');
    try {
      const ran = await runPieces(list, piece => ({ kind: 'salvage-item', itemId: piece.id }));
      if (!ran) return;
      const values = ran.values as SalvageValue[], gained = values.reduce((total, value) => total + value.salvage, 0);
      const part = salvagedPart(ran.done, list.length, name, gained);
      if (ran.unknown) setError(salvageRunUnknown(part, ran.done + 1));
      else if (ran.refused) setError(salvageRunRefusal(part, ran.done + 1, ran.refused));
      else setMessage(salvageSeveralDone(name, list.length, gained, values[values.length - 1].salvageOwned));
      reset();
    } finally { sellLock.current = false; end(); if (mounted.current) setRun(null); }
  }
  /** Ends Select mode: the picks and their confirmation go (Done, Escape, a finished run, leaving the section). */
  const endSelect = () => { setSelecting(false); setPicked(NO_PICKS); setPickConfirm(null); };
  /** A tile pressed in Select mode: picked or no longer picked. A piece that cannot be picked, or a run on its way, changes nothing. */
  const togglePick = (tile: StackTile) => {
    if (locked || !canPick(owner, tile.items[0]).ok) return;
    setPicked(current => { const next = new Set(current); if (next.has(tile.key)) next.delete(tile.key); else next.add(tile.key); return next; });
  };
  /** The bar's Sell or Salvage: its one confirmation for the pieces picked now (the preview says it takes no action instead). */
  const askPicks = (kind: PickAction) => {
    if (locked || !supports(kind)) return;
    if (preview) { setWhere('picked'); setError(''); setRetry(false); setSold(false); setMessage('Actions are unavailable in this preview.'); return; }
    setPickConfirm({ kind, ids: pieces.map(piece => piece.id), stale: false });
  };
  /**
   * Sells or salvages the picked pieces once confirmed: one `sell-item` (one piece) or `salvage-item` per piece, in a row (`runPieces`), as a
   * stack's run does, its progress in the bar. A run that sold or salvaged them all ends Select mode; one that stopped says why and keeps the
   * pieces still picked, so the player reviews them.
   */
  async function runPicks(kind: PickAction, list: ItemInstance[]) {
    if (list.length === 0 || sending.current || sellLock.current) return;
    // Called once the confirmation has closed, so the focus is back on the bar's button (as `begin` reads it): sent by keyboard or not.
    pickFocus.current = false;
    const keyboard = !!document.activeElement?.matches(':focus-visible');
    sellLock.current = true; pickRunning.current = true; begin();
    setRun({ kind, key: PICKED_RUN, name: 'items', done: 0, total: list.length }); setMessage(''); setError(''); setRetry(false); setSold(false); setWhere('picked');
    let finished = false;
    try {
      const ran = await runPieces(list, piece => (kind === 'sell' ? { kind: 'sell-item', itemId: piece.id, quantity: 1 } : { kind: 'salvage-item', itemId: piece.id }), 'picked');
      if (!ran) return;
      const { done, refused, unknown } = ran;
      if (kind === 'sell') {
        const gold = list.slice(0, done).reduce((total, piece) => total + (npcSaleValue(piece, CATALOG_V1, rules) ?? 0), 0);
        const soldPart = pickedSoldPart(done, list.length, gold);
        if (unknown) setError(saleRunUnknown(soldPart, done + 1));
        else if (refused) setError(saleRunRefusal(soldPart, done + 1, refused));
        else { setMessage(pickedSaleLine(gold, list.length, buyBackSales(ownerNow.current) !== undefined)); setSold(true); finished = true; }
      } else {
        const values = ran.values as SalvageValue[], gained = values.reduce((total, value) => total + value.salvage, 0);
        const part = salvagedPart(done, list.length, 'items', gained);
        if (unknown) setError(salvageRunUnknown(part, done + 1));
        else if (refused) setError(salvageRunRefusal(part, done + 1, refused));
        else { setMessage(pickedSalvageDone(list.length, gained, values[values.length - 1].salvageOwned)); finished = true; }
      }
    } finally {
      sellLock.current = false; pickRunning.current = false; end();
      if (mounted.current) { if (finished) { endSelect(); pickFocus.current = keyboard; } setRun(null); }
    }
  }
  /**
   * Select mode's bar: how many pieces are picked, Sell (gold, the primary), Salvage and Clear. A button whose action not every picked piece
   * takes is off, with one line why; while the run goes on, its progress. The buttons give the focus to Select when the bar leaves.
   */
  function pickBar() {
    const picking = run?.key === PICKED_RUN ? run : null;
    const why = (kind: PickAction) => { const left = totals.count - (kind === 'sell' ? totals.sellable : totals.salvageable); return left > 0 ? pickedWhy(kind, left) : ''; };
    const sellWhy = why('sell'), salvageWhy = why('salvage'), sellWhyId = `${panelId}-pick-sell-why`, salvageWhyId = `${panelId}-pick-salvage-why`;
    const button = (kind: PickAction, label: string, className: string, reason: string, reasonId: string) =>
      <button type="button" className={className} data-focus-fallback={selectId} disabled={!picking && !supports(kind)} {...busyProps}
        aria-describedby={reason ? reasonId : undefined} onClick={() => askPicks(kind)}>{label}</button>;
    return <div ref={pickBarRef} className={styles.pickBar} role="group" aria-label="Picked items">
      <p className={styles.pickCount} role="status">{pickedCount(picking ? picking.total : totals.count)}</p>
      {button('sell', pickedSellButton(totals.gold), 'primary-button', sellWhy, sellWhyId)}
      {button('salvage', pickedSalvageButton(totals.salvage), 'outline-button', salvageWhy, salvageWhyId)}
      <button type="button" className="outline-button" data-focus-fallback={selectId} {...busyProps} onClick={() => { if (!locked) { setPicked(NO_PICKS); setPickConfirm(null); } }}>Clear</button>
      {sellWhy && <p id={sellWhyId} className={styles.pickWhy}>{sellWhy}</p>}
      {salvageWhy && <p id={salvageWhyId} className={styles.pickWhy}>{salvageWhy}</p>}
      {picking && <div className={styles.progress} role="status">
        <span>{pickedProgress(picking.kind, picking.done, picking.total)}</span>
        <div className={styles.track} role="progressbar" aria-label={picking.kind === 'sell' ? 'Sales completed' : 'Pieces salvaged'} aria-valuemin={0} aria-valuemax={picking.total} aria-valuenow={picking.done}>
          <i style={{ width: `${Math.round(100 * picking.done / picking.total)}%` }} /></div>
      </div>}
    </div>;
  }
  /** The card of a tile: its first piece's details, "N owned", and Wear, Discard and Sell acting on pieces of exactly this tile. */
  function itemCard(tile: StackTile) {
    const item = tile.items[0], count = tile.items.length, material = isMaterial(item), owned = material ? item.quantity : count;
    /** Discard takes the last piece, so the first (which names the tile and its card) stays chosen. */
    const discardable = tile.items[count - 1];
    const reserved = isReserved(owner, discardable);
    const loose = isStackable(owner, item);
    const quantity = material ? (item.quantity > 1 || isPotion(item.catalogId) ? quantities[item.id] ?? 1 : 1) : count > 1 && loose ? quantities[tile.key] ?? 1 : 1;
    // Task 9b: of a health potion, only the units beyond those set aside for a fight may be sold or discarded.
    const removable = material ? removableUnits(owner, item) : count;
    const valid = Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= removable;
    const setAside = item.catalogId === 'health-potion' && healthPotionsSetAside(owner) > 0, setAsideId = `${panelId}-${item.id}-set-aside`;
    /** Nothing of this free stack may go: Sell and Discard are off, the set-aside line saying why. */
    const heldForFight = setAside && !reserved && removable === 0;
    const value = npcSaleValue(item, CATALOG_V1, rules);
    const state = isWearable(item) ? wearState(owner, item) : null, badge = wearBadge(owner, item);
    const blocked = state ? blockedText(state, item) : null, blockedId = `${panelId}-${item.id}-blocked`, listingId = `${blockedId}-listing`;
    const wearName = itemLabel(item), slot = catalogItem(item.catalogVersion, item.catalogId)?.slot;
    const salvage = salvageYield(discardable);
    // Why Sell, Salvage and Discard are off. A listed piece's availability line already says "Listed for sale" (review fix: no second copy
    // of it), so those buttons are described by that line. 2.0.4 part 3 Task 11 (the approved menus mockup): a worn or queued piece says
    // "Change gear first to sell, discard or salvage it." under the buttons it explains.
    const listedPiece = discardable.reservation?.kind === 'listing';
    const heldReason = reserved && !listedPiece ? 'Change gear first to sell, discard or salvage it.' : null;
    const heldId = `${panelId}-${item.id}-held`;
    const removalDescribedBy = !reserved ? undefined : listedPiece ? (state === 'listed' ? blockedId : listingId) : heldId;
    const running = run?.key === tile.key ? run : null, here = running?.kind === 'sell' ? running : null, salvaging = running?.kind === 'salvage' ? running : null;
    /** While a run is going the stack shrinks under the quantity asked for: the run, not the stack, decides then. */
    const askable = valid || running !== null;
    const sellable = !material && loose && value !== null;
    // A held piece's one line is `heldReason`, under the buttons it explains; the Sell box says nothing more then.
    const sellNote = material ? '' : item.reservation?.kind === 'listing' ? 'Listed for sale' : heldReason ? ''
      : badge === 'wearing' || badge === 'off-at' ? 'Worn: change it first to sell it' : !loose ? reservationWords(item.reservation?.kind ?? 'pending-build')
        : value === null ? 'Account-bound: cannot sell to NPCs' : !askable ? `Enter a quantity from 1 to ${count}` : '';
    /** "Listed for sale" is already said by the availability line (and heard there once): the Sell box repeats it for the eye only. */
    const listedNote = !material && item.reservation?.kind === 'listing';
    // A quantity the stack no longer holds (it shrank under a run) names no count on either button.
    const sellLabel = here ? `Selling ${itemName(item)}…` : sellable && valid ? `Sell ${quantity > 1 ? `${quantity} × ` : ''}${itemName(item)} · ${(value ?? 0) * quantity} gold` : `Sell ${itemName(item)}`;
    // Salvage several (Avi, 2026-12-07: "like selling", then "the quantity should be both for the sell and salvage"): a stack's box sells or
    // salvages, with one quantity, "of N" and Max for both. Its pieces are never reserved (only free pieces stack), so Salvage needs no reason
    // for being off; Sell keeps its own (an account-bound stack).
    const salvageStack = count > 1 && salvage !== null;
    const salvageLabel = salvaging ? `Salvaging ${itemName(item)}…` : valid ? salvageTileButton(itemName(item), quantity, salvage ?? 0) : `Salvage ${itemName(item)}`;
    const boxNote = material ? (value === null ? 'Cannot sell to NPCs' : '') : salvageStack && !askable ? `Enter a quantity from 1 to ${count}` : sellNote;
    // 2.0.6 Task 17 (Avi, 22 Dec: the buttons "closer to the item", all at one position, "he sees everything together"): the card's order is
    // the head, the main button, "How many" for a stack or a material, one row of Sell, Salvage and Discard, their reasons and notes, the
    // numbers in two columns, and the rest. The visible words are short; each button keeps its full accessible name.
    const quantityMax = material ? Math.max(1, removable) : count;
    const showQuantity = material ? item.quantity > 1 || isPotion(item.catalogId) : count > 1 && (sellable || salvageStack);
    const setQuantity = (amount: number) => setQuantities(values => ({ ...values, [material ? item.id : tile.key]: amount }));
    const stepQuantity = (by: number) => { if (!locked) setQuantity(Math.min(quantityMax, Math.max(1, (Number.isFinite(quantity) && quantity > 0 ? quantity : 1) + by))); };
    const quantityName = material ? `Quantity for ${itemName(item)}` : `Quantity of ${itemName(item)} to ${!salvageStack ? 'sell' : sellable ? 'sell or salvage' : 'salvage'}`;
    const many = quantity > 1 && valid ? ` ${quantity}` : '';
    const sellDisabled = material ? reserved || value === null || !valid : !here && (!sellable || !valid);
    const sellGold = value !== null && valid && (material || sellable) ? `${value * quantity} gold` : '';
    const salvageEach = salvage ?? 0;
    const startSalvage = () => {
      if (sending.current || sellLock.current) return;
      if (preview) { if (salvageStack) setMessage('Actions are unavailable in this preview.'); else { setWhere('trade'); setMessage('Actions are unavailable in this preview.'); } }
      else if (salvageStack) { if (stackSaleItems(tile, quantity).length) setSalvageConfirmation({ tileKey: tile.key, count: quantity }); }
      else setSalvageConfirmation({ itemId: discardable.id });
    };
    return <article key={item.id} className={`${styles.card} ${styles.itemCard}`} data-testid={`item-${item.id}`} data-rarity={item.rarity}>
      <div className={styles.cardHead}>
        <ItemIcon catalogId={item.catalogId} size={48} />
        <div><h3>{itemName(item)}</h3><p className={presentation.rarity} data-rarity={item.rarity}>{isPotion(item.catalogId) ? 'Potion' : itemDetail(item)} · {itemBinding(item)}</p></div>
        {badge && <span className="gear-badge" data-badge={badge}>{wearBadgeText(badge, effective)}</span>}
      </div>
      {/* The card's one main action, in gold: Wear (Undo, Wearing), Drink for a stamina potion, Open the Forge for salvage. */}
      {state && <div className={`item-actions ${styles.actions}`}>
        {state === 'queued' && slot ? <button type="button" className="primary-button" disabled={preview} {...ownSound} aria-label={`Undo wearing ${wearName}`} aria-describedby={preview ? previewNote : undefined} onClick={() => undoItem(item, slot)}>Undo</button>
          : state === 'wearing' ? <button type="button" className="primary-button" disabled aria-label={`Wearing ${wearName}`}>Wearing</button>
            : <button type="button" className="primary-button" disabled={preview || blocked !== null} {...ownSound} aria-label={`Wear ${wearName}${count > 1 ? ` (one of ${count})` : ''}`}
              aria-describedby={[blocked ? blockedId : '', preview ? previewNote : ''].filter(Boolean).join(' ') || undefined} onClick={() => wearItem(item, count - 1)}>Wear</button>}
      </div>}
      {item.catalogId === 'stamina-potion' && <StaminaPotionControl owner={owner} nowMs={nowMs} clock={clockMode} busy={locked} drink={() => void send({ kind: 'drink-stamina-potion' }, undefined, item.id)} />}
      {item.catalogId === 'salvage' && <div className={`item-actions ${styles.actions}`}>
        <button type="button" className="primary-button" onClick={() => setSection(FORGE)}>Open the Forge ›</button></div>}
      {showQuantity && <div className={styles.qtyRow}>
        <span className={styles.how}>How many</span>
        <button type="button" className={styles.step} aria-label={`One fewer ${itemName(item)}`} disabled={heldForFight} aria-disabled={locked || quantity <= 1 || undefined} data-sound={locked || quantity <= 1 ? undefined : 'step-down'} onClick={() => stepQuantity(-1)}>−</button>
        <input type="number" min="1" max={quantityMax} step="1" value={quantity || ''} readOnly={locked} disabled={heldForFight || undefined} aria-label={quantityName}
          aria-describedby={setAside ? setAsideId : undefined} onChange={event => setQuantity(Number(event.target.value))} />
        <button type="button" className={styles.step} aria-label={`One more ${itemName(item)}`} disabled={heldForFight} aria-disabled={locked || quantity >= quantityMax || undefined} data-sound={locked || quantity >= quantityMax ? undefined : 'step-up'} onClick={() => stepQuantity(1)}>+</button>
        <span className={styles.of}>of {quantityMax}</span>
        <button type="button" className={styles.max} disabled={heldForFight} {...busyProps} onClick={() => { if (!locked) setQuantity(quantityMax); }}>Max</button>
      </div>}
      {/* Sell sells at once (Buy back returns it); Salvage and Discard ask first. A button the item never has is left out. */}
      <div className={styles.sellRow}>
        <button type="button" className={`${styles.rowButton} ${styles.rowSell}`} disabled={sellDisabled} {...ownSound} aria-label={material ? 'Sell' : sellLabel}
          aria-describedby={material ? (heldForFight ? setAsideId : undefined) : listedNote ? (state === 'listed' ? blockedId : listingId) : heldReason ? heldId : undefined}
          onClick={() => { if (material) void send({ kind: 'sell-item', itemId: item.id, quantity }); else void sellTile(tile, quantity); }}>
          <span>{here ? 'Selling…' : `Sell${many}`}</span>{sellGold && <small>{sellGold}</small>}</button>
        {salvage !== null && <button type="button" className={styles.rowButton} disabled={salvageStack ? !salvaging && !valid : reserved} {...busyProps}
          aria-label={salvageStack ? salvageLabel : salvageButton(salvage)} aria-describedby={salvageStack ? undefined : removalDescribedBy} onClick={startSalvage}>
          <span>{salvaging ? 'Salvaging…' : `Salvage${many}`}</span><small>+{salvageEach * (salvageStack && valid ? quantity : 1)} salvage</small></button>}
        <button type="button" className={`${styles.rowButton} ${styles.rowDiscard}`} disabled={reserved || (material && !valid)} {...busyProps} aria-label="Discard"
          aria-describedby={removalDescribedBy ?? (heldForFight ? setAsideId : undefined)} onClick={() => {
            if (sending.current || sellLock.current) return;
            if (preview) setMessage('Actions are unavailable in this preview.');
            else setConfirmation({ itemId: discardable.id, quantity: material ? quantity : 1 });
          }}><span>Discard</span><small>{!material && count > 1 ? 'one' : 'no gold'}</small></button>
      </div>
      {blocked && state !== 'listed' && <p id={blockedId} className="gear-note">{blocked}</p>}
      {heldReason && <p id={heldId} className="gear-note">{heldReason}</p>}
      {setAside && <p id={setAsideId} className="gear-note">{SET_ASIDE_TEXT}</p>}
      <p className={styles.sellNote} aria-live={listedNote ? undefined : 'polite'} aria-hidden={listedNote ? true : undefined}>{boxNote}</p>
      {/* A run's progress and the outcomes sit right under the buttons they belong to. */}
      {here && <div className={styles.progress} role="status">
        <span>Selling {here.name}: {here.done} of {here.total} sold</span>
        <div className={styles.track} role="progressbar" aria-label="Sales completed" aria-valuemin={0} aria-valuemax={here.total} aria-valuenow={here.done}><i style={{ width: `${Math.round(100 * here.done / here.total)}%` }} /></div>
      </div>}
      {salvaging && <div className={styles.progress} role="status">
        <span>{salvageProgress(salvaging.name, salvaging.done, salvaging.total)}</span>
        <div className={styles.track} role="progressbar" aria-label="Pieces salvaged" aria-valuemin={0} aria-valuemax={salvaging.total} aria-valuenow={salvaging.done}><i style={{ width: `${Math.round(100 * salvaging.done / salvaging.total)}%` }} /></div>
      </div>}
      {inCard && place !== 'sale' && tile.items.some(piece => piece.id === place) && outcomes}
      {inCard && held && held.place !== 'sale' && tile.items.some(piece => piece.id === held.place) && heldAt(held.place)}
      <div className={styles.cardStats}><ItemStats item={item} rules={rules} part="numbers" /></div>
      <p>{owned} owned · {item.reservation?.kind === 'listing' ? <span id={state === 'listed' ? blockedId : listingId}>Listed for sale</span>
        : reserved ? reservationWords(item.reservation?.kind ?? 'pending-build') : 'Available'}</p>
      <ItemStats item={item} rules={rules} part="extras" />
      {item.catalogId === 'health-potion' && <div className={styles.sellBox}><h4>In a fight</h4><p>{inFightText(healthPotionBelowOf(owner.currentBuild))}</p>
        <button type="button" className={styles.linkButton} onClick={openBattlePlan}>Change it in the battle plan ›</button>
        <p className={styles.hint}>Set in My gladiator › Plan a build, next to your stance.</p></div>}
    </article>;
  }
  // The strip sits outside the panel's own box, so the panel's large button style (`.inventory-panel button`) leaves its tabs alone.
  return <><SectionStrip sections={sections} index={section} onGo={setSection} />
  <div className={`inventory-panel ${styles.panel}`}>
    <div ref={sectionsRef} className={styles.sections}>
    {/* Escape leaves Select mode (and only it, the menu stays): not from a field, which has an Escape of its own (a typed search clears).
        While a command or a picked run is on its way it is held, as Done is (fix round 1, review I1): consumed, and nothing changes. */}
    <div className={styles.section} data-section="inventory" hidden={section !== 0} onKeyDown={event => {
      if (!selecting || event.key !== 'Escape' || event.defaultPrevented) return;
      if (event.target instanceof Element && event.target.closest('dialog, input, textarea, select')) return;
      event.preventDefault(); event.stopPropagation();
      if (!locked) endSelect();
    }}>
    {/* The strip names the section; the heading stays for the outline and screen readers. */}
    <div className="section-title"><h2 className={styles.visuallyHidden}>Inventory</h2><span>{owner.inventory.length} / {owner.inventoryCapacity} slots</span>
      <button type="button" className={`outline-button ${styles.bagLink}`} onClick={() => { setShopRequest(request => ({ tab: 'bag-slots', n: request.n + 1 })); setSection(SUPPORTER); }}>More bag slots ›</button></div>
    {/* On a phone the chosen tile's card lies over the grid once a tile is chosen; with no tile to choose, the card's line shows below. */}
    <div ref={phoneCard.hostRef} className={styles.columns} data-card={phoneCard.phone && choosable ? (phoneCard.open ? 'open' : 'closed') : undefined}>
      <div>
        <ItemSearch query={query} setQuery={setQuery} sorts={INVENTORY_SORTS} sort={sort} setSort={setSort} direction={direction} setDirection={setDirection} label="Search your items" sortLabel="Sort your items">
          {/* Select mode is for the items, not the looks; a phone's open card closes for it (the tiles pick, they open no card). */}
          {!looksOn && <button type="button" id={selectId} className={`outline-button ${styles.selectToggle}`} aria-pressed={selecting} {...busyProps} onClick={() => {
            if (locked) return;
            if (selecting) endSelect(); else { phoneCard.close(false); setSelecting(true); }
          }}>Select</button>}
        </ItemSearch>
        <div className={styles.filters} role="group" aria-label="Inventory filters">
          {filters.map(option => <button key={option} type="button" aria-pressed={option === filter} onClick={() => setFilter(option)}>{option}
            {option === 'Cosmetics' && !looksOn && news.fresh.size > 0 && <span className={styles.lookDot} aria-label="new" />}</button>)}
        </div>
        {selecting && <div className={styles.selectRow}>
          <p>Pick the items to sell or salvage.</p>
          <button type="button" className="outline-button" data-focus-fallback={selectId} {...busyProps} onClick={() => { if (!locked) endSelect(); }}>Done</button>
        </div>}
        <div inert={covered}>
        <div ref={phoneCard.anchorRef} className={`${styles.gridScroll} ${styles.paged}`}>
          {looksOn ? (looks.length === 0 && query.trim() ? <NoMatch query={query} clear={() => setQuery('')} filter="Cosmetics" />
            : <div className={styles.grid} role="group" aria-label="Your looks" data-arrow-keys="" data-testid="looks-grid">
              {looks.map(look => <LookTile key={look.key} look={look} owner={owner} fresh={news.fresh.has(look.key)} chosen={look.key === chosenLook?.key}
                controls={detailsId} onChoose={tile => { setLookKey(look.key); phoneCard.show(tile); }} />)}
              <ShopLooksTile onOpen={() => { setShopRequest(request => ({ tab: 'featured', n: request.n + 1 })); setSection(SUPPORTER); }} />
            </div>)
          : visibleTiles.length === 0 && query.trim() ? <NoMatch query={query} clear={() => setQuery('')} filter={hiddenBy} />
            /* The page's container (`listRef`): a turn gives the focus to its first tile. `data-arrow-keys` (review Minor 7): the grid has no arrow
               keys of its own (it never had), and ← → on a tile must not move the section from under the player either, as in the shop grid. */
            : <div ref={paged.listRef as RefObject<HTMLDivElement | null>} data-page-list=""><div ref={gridRef} className={`${styles.grid} ${styles.paged}`} data-testid="inventory-grid" role="group" aria-label="Your items" data-arrow-keys="">
            {paged.rows.map(tile => {
              const item = tile.items[0], count = isMaterial(item) ? item.quantity : tile.items.length;
              const badge = wearBadge(owner, item), listed = item.reservation?.kind === 'listing';
              const status = badge ? wearBadgeText(badge, effective) : listed ? 'Listed for sale' : '';
              const word = badge ? (badge === 'wears-from' ? 'Next' : 'Worn') : listed ? 'Listed' : '';
              // Select mode (Task 11): the tile is a checkbox; a piece that cannot be picked says why (its title and description).
              const pick = selecting ? canPick(owner, item) : null, whyId = `${panelId}-why-${tile.key}`;
              const checked = !!pick?.ok && picked.has(tile.key);
              const pickedHere = checked ? pieces.filter(piece => tile.items.some(other => other.id === piece.id)).length : 0;
              // A stack's tile says how many pieces it picks (fix round 1, review Minor 8): its "N picked" tag is drawn only.
              const stackOf = pick?.ok && tile.items.length > 1 ? tile.items.filter(piece => canPick(owner, piece).ok).length : 0;
              const modeProps = pick ? { role: 'checkbox', 'aria-checked': checked, 'aria-label': `Select ${itemLabel(item)}${stackOf > 1 ? `, ${stackOf} pieces` : ''}`, 'data-focus-fallback': selectId,
                ...(pick.ok ? { 'aria-description': `Weight ${item.stats.weight}` } : { 'aria-disabled': true as const, title: pick.reason, 'aria-describedby': whyId }),
                onClick: () => togglePick(tile) }
                : { 'aria-label': [itemLabel(item), itemBinding(item), count > 1 && `${count} owned`, status].filter(Boolean).join(', '),
                  'aria-description': `Weight ${item.stats.weight}`, 'aria-controls': detailsId, 'aria-pressed': tile.key === selected?.key,
                  onClick: (event: MouseEvent<HTMLButtonElement>) => { setSelectedId(tile.key); phoneCard.show(event.currentTarget); } };
              return <button key={tile.key} type="button" className={styles.tile} data-testid={`tile-${tile.key}`} data-rarity={item.rarity} data-stack={tile.items.length > 1 ? tile.items.length : undefined}
                data-page-row="" tabIndex={0} {...modeProps}>
                {/* Only a tile that can be picked has a tick box (fix round 1): top-right, where Worn, Next and Listed go, none of which can. */}
                {pick?.ok && <span className={styles.tick} aria-hidden="true">{checked ? '✓' : ''}</span>}
                {pick && !pick.ok && <span id={whyId} hidden>{pick.reason}</span>}
                <ItemIcon catalogId={item.catalogId} />
                {/* As drawn: a potion tile has its count, no level tag (the shop's potion cells have none either). */}
                {!isPotion(item.catalogId) && <span className={styles.level} aria-hidden="true">L{item.tier}</span>}
                {word && <span className={styles.mark} data-mark={word.toLowerCase()} aria-hidden="true">{word}</span>}
                {upgradeSuffix(item) && <span className={styles.upgrade} aria-hidden="true">{upgradeSuffix(item).trim()}</span>}
                {badge && <span className={styles.visuallyHidden} data-gear-badge={badge}>{status}</span>}
                {pickedHere > 0 && tile.items.length > 1 ? <span className={`${styles.count} ${styles.pickedCount}`} aria-hidden="true">{pickedHere} picked</span>
                  : count > 1 && <span className={styles.count} aria-hidden="true">×{count}</span>}
              </button>;
            })}
            {Array.from({ length: freeCells }, (_, index) => <span key={`free-${index}`} className={styles.emptyCell} aria-hidden="true" />)}
          </div></div>}
        </div>
        {looksOn ? <MatchCount count={looks.length} query={query} noun="look" filter="Cosmetics"
          idle={`${ownedLooks.length} look${ownedLooks.length === 1 ? '' : 's'} · looks use no bag slot`} />
        : <MatchCount count={visibleCount} query={query} filter={hiddenBy} idle={visibleTiles.length > 0 ? `${visibleTiles.length} tile${visibleTiles.length === 1 ? '' : 's'} · ${visibleCount} item${visibleCount === 1 ? '' : 's'} · each item still uses a slot` : ''} />}
        {/* Select mode's lines: its stale confirmation and the outcome of its run, under the grid it acted on. */}
        {pickConfirm?.stale && <p ref={stalePickNotice} role="alert" tabIndex={-1}>{pickedStale(pickConfirm.kind)}</p>}
        {place === 'picked' && outcomes}
        {heldAt('picked')}
        </div>
      </div>
      <section ref={phoneCard.sheetRef} id={detailsId} aria-label="Item details" className={styles.details}
        onKeyDown={phoneCard.onKeyDown}>
        {phoneCard.phone && choosable && <button type="button" className={styles.closeCard} data-sound="close" aria-label={looksOn ? 'Close look card' : 'Close item card'} onClick={() => phoneCard.close()}>×</button>}
        {confirmation === 'stale' && <p ref={staleDiscardNotice} role="alert" tabIndex={-1}>Your inventory changed. Review the updated inventory before discarding.</p>}
        {salvageConfirmation === 'stale' && <p ref={staleSalvageNotice} role="alert" tabIndex={-1}>Your inventory changed. Review the updated inventory before salvaging.</p>}
        {/* A discard's or a material sale's line shows in the card while it lies over the grid (a phone), else at the section's end. */}
        {place === 'trade' && phoneCard.open && outcomes}
        {held?.place === 'trade' && phoneCard.open && heldAt('trade')}
        {place === 'sale' && inCard && outcomes}
        {inCard && heldAt('sale')}
        {looksOn ? (chosenLook ? <LookCard look={chosenLook} owner={owner} pass={seasonPass} busy={wear.busy} openLooks={openLooks}
          notice={actedOn === chosenLook.key ? wear.notice : ''} error={actedOn === chosenLook.key ? wear.error : ''}
          onWear={() => { if (wear.busy) return; setActedOn(chosenLook.key); void wear.wear(chosenLook); }}
          onTakeOff={() => { if (wear.busy) return; setActedOn(chosenLook.key); void wear.takeOff(chosenLook); }} />
          : lookGone ? <p ref={goneRef} className={styles.lookError} role="alert" tabIndex={-1}>{looksRefusal('not-found')}</p>
          : <p className="muted">{query.trim() ? 'Nothing to show. Clear the search to see every look.' : 'No banners, pets or skins yet. Find them in the Supporter shop and the Season pass. Titles are worn with the Title button in My gladiator.'}</p>)
        : selected ? itemCard(selected) : <p className="muted">{query.trim() ? 'Nothing to show. Clear the search to see every item.' : owner.inventory.length ? `No ${filter.toLowerCase()} in your inventory.` : 'Your inventory is empty.'}</p>}
      </section>
    </div>
    <div inert={covered}>
    <p>Available gold: {owner.wallets.money - owner.reservedFees.money}</p><p>Available renown: {owner.wallets.renown - owner.reservedFees.renown}</p>
    <p className="muted">Equipped and reserved items count toward capacity. Discarding gives no currency and never lowers historical gear strength.</p>
    <section className="gear-now" aria-labelledby={gearHeading}>
      <h3 id={gearHeading}>Wearing now</h3>
      <ul className="gear-slots" role="list">{GEAR_SLOTS.map(slot => {
        const now = pieceOf(worn[slot]), then = pieceOf(next[slot]);
        return <li key={slot} className="gear-slot" data-filled={worn[slot] ? '' : undefined} data-changing={worn[slot] !== next[slot] ? '' : undefined}>
          <span className="gear-slot-label">{SLOT_LABELS[slot]}</span>
          <span className="gear-slot-piece">{now ? itemName(now) : 'Empty'}</span>
          {now && <span className="gear-slot-detail">{itemDetail(now)}</span>}
          {worn[slot] !== next[slot] && <span className="gear-slot-next">Next: {then ? `${itemName(then)}, ${itemDetail(then).toLowerCase()}` : 'Empty'}</span>}
        </li>;
      })}</ul>
      {preview && <p id={previewNote} className="muted">Gear changes are unavailable in this preview.</p>}
      {changed.length > 0 && <div className="gear-pending">
        <p>{pendingNote(effective)}{keepsOtherChanges(owner) && ' Cancel changes puts the gear back; your other queued build changes stay.'}</p>
        <button type="button" disabled={preview} {...ownSound} aria-describedby={preview ? previewNote : undefined} onClick={cancelGear}>Cancel changes</button>
      </div>}
      {place === 'gear' && outcomes}
      {heldAt('gear')}
    </section>
    {place === 'trade' && section !== SHOPS && !phoneCard.open && outcomes}
    {section !== SHOPS && !phoneCard.open && heldAt('trade')}
    {/* A sale's or a piece's line while a phone's card is closed (see `inCard`). */}
    {/* The Forge says its own outcome in its section (review fix: on a phone it also showed here). */}
    {!inCard && section !== SHOPS && place !== 'trade' && place !== 'gear' && place !== 'buyback' && place !== 'forge' && place !== 'picked' && outcomes}
    {!inCard && section !== SHOPS && held && held.place !== 'trade' && held.place !== 'gear' && held.place !== 'buyback' && held.place !== 'forge' && held.place !== 'picked' && heldAt(held.place)}
    </div>
    {/* Select mode's bar (Task 11), fixed to the bottom of the section in view while anything is picked or a picked run goes on. */}
    {barShown && pickBar()}
    {section === 0 && !looksOn && !(visibleTiles.length === 0 && query.trim()) && <PanelFooter><Pager list={paged} /></PanelFooter>}
    </div>
    <div className={styles.section} data-section="shops" hidden={section !== SHOPS}>
    {/* A trade's outcome shows where the player is: a purchase's above the shops, as before the sections. */}
    {place === 'trade' && section === SHOPS && outcomes}
    {section === SHOPS && heldAt('trade')}
    <ShopPanel key={merchantRequest} initialMerchant={initialMerchant} owner={owner} busy={busy || run !== null} preview={preview} buy={(catalogId, quantity) => void send({ kind: 'buy-shop', catalogId, catalogVersion: CATALOG_V1.version, quantity })}
      clock={clock} rules={rules} buyBack={buyBack} buyBackOutcome={place === 'buyback' ? <>{outcomes}{heldAt('buyback')}</> : heldAt('buyback') || null} buyBackRequest={buyBackRequest} active={section === SHOPS} />
    </div>
    <div className={styles.section} data-section="forge" hidden={section !== FORGE}>
      <ForgePanel owner={owner} rules={rules} busy={locked} preview={preview} outcome={place === 'forge' ? <>{outcomes}{heldAt('forge')}</> : heldAt('forge') || null}
        upgrade={itemId => void send({ kind: 'forge-upgrade', itemId }, undefined, 'forge')} goToInventory={() => setSection(0)} active={section === FORGE} />
    </div>
    <div className={styles.section} data-section="supporter" hidden={section !== SUPPORTER}>
      {section === SUPPORTER && <SupporterShop key={`${owner.gladiatorId}:${shopRequest.n}`} owner={owner} gateway={gateway} refresh={refresh} preview={preview} openLooks={openLooks} reference={paymentReturn} onReturnHandled={onReturnHandled} season={seasonShop} crossovers={crossovers}
        clock={clock} initialTab={shopRequest.tab} />}
      {section === SUPPORTER && <PanelFooter><SectionPager sections={sections} index={section} onGo={setSection} /></PanelFooter>}
    </div>
    </div>
    <dialog ref={dialog} aria-labelledby="discard-heading" onCancel={() => setConfirmation(null)} onClose={() => {
      if (!dialog.current?.open) setConfirmation(current => current === 'stale' ? current : null);
    }}>
      <h2 id="discard-heading">Confirm discard</h2><p>Discard {discardRequest?.quantity} × {confirmingItem ? itemName(confirmingItem) : ''}? This gives no gold or renown.</p>
      <button autoFocus onClick={() => { dialog.current?.close(); setConfirmation(null); }} data-sound="cancel">Keep item</button>
      <button {...ownSound} disabled={!canConfirmDiscard} onClick={() => {
        if (sending.current || !discardRequest || !canConfirmDiscard) return;
        dialog.current?.close();
        setConfirmation(null);
        void send({ kind: 'discard-item', itemId: discardRequest.itemId, quantity: discardRequest.quantity });
      }}>Confirm discard</button>
    </dialog>
    <dialog ref={salvageDialog} aria-labelledby={`${panelId}-salvage-heading`} onCancel={() => setSalvageConfirmation(null)} onClose={() => {
      if (!salvageDialog.current?.open) setSalvageConfirmation(current => current === 'stale' ? current : null);
    }}>
      <h2 id={`${panelId}-salvage-heading`}>{salvageHeading(salvagingItem ? itemName(salvagingItem) : '', salvageCount)}</h2>
      <p>{salvagingItem && yieldAmount !== null ? (salvageCount > 1 ? salvageSeveralBody(salvageCount, yieldAmount, salvagingItem.tier, upgradeRefund(salvagingItem))
        : salvageBody(itemName(salvagingItem), yieldAmount, salvagingItem.tier, upgradeRefund(salvagingItem))) : ''}</p>
      <button type="button" autoFocus onClick={() => { salvageDialog.current?.close(); setSalvageConfirmation(null); }} data-sound="cancel">{salvageCount > 1 ? 'Keep items' : 'Keep item'}</button>
      <button type="button" className={styles.drinkButton} {...ownSound} disabled={!canConfirmSalvage} onClick={() => {
        if (sending.current || !salvageRequest || !canConfirmSalvage) return;
        salvageDialog.current?.close(); setSalvageConfirmation(null);
        // A stack's box salvages its pieces as it sells them, its outcome above the card; a single piece's Salvage, one piece.
        if ('tileKey' in salvageRequest) { if (salvageTileNow) void salvageTile(salvageTileNow, salvageRequest.count); }
        else void send({ kind: 'salvage-item', itemId: salvageRequest.itemId }, undefined, 'trade');
      }}>{salvageButton((yieldAmount ?? 0) * salvageCount)} <AtlasIcon frame="salvage" size={18} /></button>
    </dialog>
    {/* Select mode's one confirmation (Task 11): what the picked pieces come to, their names, and for salvage that it cannot be undone.
        Escape and Keep items close it, the focus back on the bar's button; a change to the pieces turns it stale (`picksChanged`). */}
    <dialog ref={pickDialog} aria-labelledby={`${panelId}-pick-heading`} onCancel={() => setPickConfirm(null)} onClose={() => {
      if (!pickDialog.current?.open) setPickConfirm(current => (current?.stale ? current : null));
    }}>
      {confirmingPicks && <>
        <h2 id={`${panelId}-pick-heading`}>{pickedHeading(confirmingPicks.kind, totals.count, confirmingPicks.kind === 'sell' ? totals.gold : totals.salvage)}</h2>
        <ul className={styles.pickNames}>{pickedNames(pieces).map(line => <li key={line}>{line}</li>)}</ul>
        {confirmingPicks.kind === 'salvage' && <p>{PICKED_SALVAGE_NOTE}</p>}
        <button type="button" autoFocus onClick={() => { pickDialog.current?.close(); setPickConfirm(null); }} data-sound="cancel">Keep items</button>
        <button type="button" className={confirmingPicks.kind === 'sell' ? 'primary-button' : styles.drinkButton} {...ownSound} disabled={!canConfirmPicks} onClick={() => {
          if (sending.current || sellLock.current || !canConfirmPicks) return;
          // The pieces confirmed, in the order a run sends them (each stack from its end, `pickedRun`).
          const kind = confirmingPicks.kind, list = pickedRun(owner, picked);
          pickDialog.current?.close(); setPickConfirm(null);
          void runPicks(kind, list);
        }}>{pickedConfirmButton(confirmingPicks.kind, totals.count)}</button>
      </>}
    </dialog>
  </div></>;
}

import type { SupabaseClient } from '@supabase/supabase-js';
import type { FriendCommand, FriendCommandValue, FriendsRead, FriendsReadResult } from '../contracts/friends.ts';
import type { DungeonPartiesReadRequest, DungeonPartiesReadResult, DungeonPartyCommand, DungeonPartyCommandValue } from '../contracts/parties.ts';
import type { HomeCommand, HomeCommandValue, HomeRead, HomeReadResult } from '../contracts/homes.ts';
import type { HardModeReadResult } from '../contracts/hard-mode.ts';
import type { PveRolesState, PveRolesReadResult, SavePveRoleCommand } from '../contracts/roles.ts';
import type { RaidOwnerRead, RaidReadResult, RaidRunRead, RaidsCommand } from '../contracts/raids.ts';
import type { RotationCommand, RotationMutationValue, ScheduleRotationsReadResult } from '../contracts/rotations.ts';
import type { FriendSparWorkerDatabase } from './friend-spars.ts';
import type { BuyBagSlotsCommand, BuyDyeCommand, BuyDyeValue, UseDyeCommand, UseDyeValue, RedeemCouponCommand, SetLooksCommand, DrinkStaminaCommand, DrinkStaminaValue, SalvageItemCommand, SalvageValue, ForgeUpgradeCommand, ForgeValue } from '../contracts/commands.ts';
import type { FindFoxCommand, FindFoxValue, ReportPetCommand, ReportPetValue, SetPetCommand, SetPetValue } from '../contracts/commands.ts';
import type { SeasonPassCommand, SeasonPassValue } from '../contracts/commands.ts';
import type { GameCommand, CommandResult, ChangeAppearanceValue, ClaimDailyRewardCommand, ClaimWelcomeGiftCommand, ClaimGiftCommand, DailyRewardValue, WelcomeGiftValue, GiftValue, DayScheduleValue, DeepCommand, FreeChangeResult, WearTitleValue, ReadMessageResult, SeeNotificationsResult, SendFeedbackValue, BuyBackValue, EscalateFeedbackValue, SeeInvitationsResult } from '../contracts/commands.ts';
import type { DeepBookingReceipt, DeepReadResult, ItemInstance, OwnerState, PendingBuildView } from '../contracts/reads.ts';
import type { SupporterShopReadResult } from '../contracts/payments.ts';
import type { Actor } from './auth.ts';
import { WorkerFailure } from './failure.ts';
import { CATALOG_V1 } from '../domain/catalog-v1.ts';
import { RULES_V1 } from '../domain/rules-v1.ts';
import { retainedRules } from '../domain/rules.ts';
import { buildChangeFee, lockedChange, validateBuild, validateCreationAllocation } from '../domain/build.ts';
import { deriveStats } from '../domain/stats.ts';
import { applyXp, historicalGearScore, npcSaleValue, planInventoryGrant, shopOffer } from '../domain/inventory.ts';
import type { ExpeditionRewards } from '../domain/expedition.ts';
import type { InventoryGrantPlan, ShopOffer } from '../domain/inventory.ts';
import type { TournamentGraph } from '../domain/tournament.ts';
import type { CoordinatorReport, JobKind, JobLease, Rules } from '../domain/types.ts';

type Creation = Extract<GameCommand, { kind: 'create-character' }>;
export type PlanningCommand = Extract<GameCommand, { kind: 'queue-build' | 'cancel-build' | 'edit-schedule' | 'edit-day-schedule' }>;
export type BuildDraft = PendingBuildView;
export type ScheduleEditValue = { version: number; receivedAtMs: number; effectiveSlotIndex: number; effectiveAtMs: number };
export type PlanningValue = BuildDraft | ScheduleEditValue | DayScheduleValue | { buildVersion: number };
/** Each planning kind's RPC; every one is `private.planning_command` under that kind (SQL checks the kind matches). */
const PLANNING_RPC: Record<PlanningCommand['kind'], string> = {
  'queue-build': 'queue_build', 'cancel-build': 'cancel_build', 'edit-schedule': 'edit_schedule', 'edit-day-schedule': 'edit_day_schedule' };
/** Canonical validation result with the exact server-read baseline SQL must lock and compare. */
export function prepareBuild(command: Extract<PlanningCommand, { kind: 'queue-build' }>, state: OwnerState) {
  const rules = state.rulesVersion === 'v4' ? retainedRules('v4') : RULES_V1;
  const validation = validateBuild(command, state.inventory, state.progression.earnedAttributePoints, state.progression.level, rules);
  if (!validation.ok) return null;
  // 2.0 balance (plan decision D7): the free reset needs one to use, available or pending (a revision of the queued reset build).
  // SQL checks the grant and the active version again.
  const freeReset = command.freeReset === true;
  if (freeReset && state.attributeReset !== 'available' && state.attributeReset !== 'pending') return null;
  // A class change or a lower attribute than the CURRENT build is refused (SQL answers `invalid` for no preparation); with the free
  // reset only a class change is.
  const current = { ...state.currentBuild, allocation: state.currentBuild.allocations };
  if (lockedChange(current, command, freeReset) !== null) return null;
  // Fix round 1: a reset build takes at least one point back from the CURRENT build; else it would spend the reset for nothing (SQL too).
  if (freeReset && !(Object.keys(current.allocation) as (keyof typeof current.allocation)[])
    .some(key => command.allocation[key] < current.allocation[key])) return null;
  return { baseline: { currentBuild: state.currentBuild, pendingBuild: state.pendingBuild, buildVersion: state.buildVersion,
    earnedPoints: state.progression.earnedAttributePoints, level: state.progression.level,
    inventory: [...state.inventory].sort((a, b) => a.id.localeCompare(b.id)) },
    // The free reset is free (lower points would be the old respec fee).
    fee: freeReset ? 0 : buildChangeFee(current, command),
    staminaMaximum: deriveStats(validation.snapshot, rules).maxStamina,
    snapshot: validation.snapshot };
}
export type InventoryCommand = Extract<GameCommand, { kind: 'buy-shop' | 'sell-item' | 'discard-item' }>;
export type ShopPurchaseValue = { itemIds: string[]; catalogId: string; catalogVersion: string; quantity: number;
  currency: ShopOffer['currency']; moneyDebit: number; renownDebit: number; bound: boolean; peakStrength: number };
export type CosmeticPurchaseValue = { cosmeticId: 'banner'; catalogVersion: 'v1'; moneyDebit: 0; renownDebit: number; bound: true };
export type ItemSaleValue = { itemId: string; quantity: number; remainingQuantity: number; moneyCredit: number };
export type ItemDiscardValue = { itemId: string; quantity: number; remainingQuantity: number };
export type InventoryValue = ShopPurchaseValue | CosmeticPurchaseValue | ItemSaleValue | ItemDiscardValue;
/**
 * The locked identity a prepared grant was computed from: each owned item ID with its quantity, plus historical strength.
 * Stats and origin are immutable in SQL. Reservation changes are checked separately for each changed salvage stack.
 */
export type InventoryBaseline = { items: Record<string, number>; peakStrength: number };
/** Backend-only grant envelope applied by `private.apply_inventory_plan`; Task 9 settlement builds the same shape. */
export type PreparedGrant = { baseline: InventoryBaseline; plan: InventoryGrantPlan; peakStrength: number };
export function inventoryBaseline(state: OwnerState): InventoryBaseline {
  return { items: Object.fromEntries(state.inventory.map(item => [item.id, item.quantity])), peakStrength: state.progression.peakStrength };
}
/**
 * Canonical grant: capacity/stacking/overflow plan plus the acquisition's new historical strength. The owner read supplies
 * the current bag capacity. The rules version of what is granted supplies an overflowing salvage unit's value.
 */
export function prepareGrant(state: OwnerState, grants: Parameters<typeof planInventoryGrant>[1], rules: Rules): PreparedGrant {
  const plan = planInventoryGrant(state.inventory, grants, CATALOG_V1, rules, state.inventoryCapacity);
  return { baseline: inventoryBaseline(state), plan, peakStrength: historicalGearScore([...state.inventory, ...plan.retained], state.progression.peakStrength) };
}
/** Exact versioned merchant offer and its grant; null for anything the NPC shops do not sell. SQL decides level, funds and capacity under lock. */
export function prepareShopPurchase(command: Extract<InventoryCommand, { kind: 'buy-shop' }>, state: OwnerState) {
  if (command.catalogId === CATALOG_V1.cosmetics.banner.id && command.catalogVersion === CATALOG_V1.version) {
    return { cosmetic: true, offer: { catalogId: command.catalogId, catalogVersion: CATALOG_V1.version,
      currency: 'renown', unitPrice: CATALOG_V1.cosmetics.banner.renownPrice, requiredLevel: 1 } };
  }
  const offer = shopOffer(command.catalogId, CATALOG_V1);
  if (!offer || command.catalogVersion !== offer.catalogVersion) return null;
  // A purchase uses the owner's capacity and refuses shop and renown units that do not fit, so buying stays on RULES_V1.
  return { offer, ...prepareGrant(state, [{ catalogId: offer.catalogId, catalogVersion: offer.catalogVersion, quantity: command.quantity,
    origin: offer.currency === 'renown' ? 'renown' : 'shop' }], RULES_V1) };
}
/** NPC unit value for the server-read item; null when it is absent or unsellable (bound or renown origin). */
export function prepareItemSale(command: Extract<InventoryCommand, { kind: 'sell-item' }>, state: OwnerState, rules: Rules = RULES_V1) {
  const item = state.inventory.find(candidate => candidate.id === command.itemId);
  if (!item) return null;
  const unitValue = npcSaleValue(item, CATALOG_V1, rules);
  if (unitValue === null) return null;
  const sale = { catalogId: item.catalogId, catalogVersion: item.catalogVersion, unitValue };
  return item.catalogId === CATALOG_V1.salvage.id ? { ...sale, rulesVersion: rules.version } : sale;
}
export type MarketCommand = Extract<GameCommand, { kind: 'create-listing' | 'cancel-listing' | 'buy-listing' }>;
/** `create-listing`: the new listing and when it expires (seven days of database time after it is listed). */
export type ListingCreateValue = { listingId: string; expiresAtMs: number };
/** `cancel-listing`: the closed listing and the item returned to its seller. */
export type ListingCancelValue = { listingId: string; itemId: string };
/** `buy-listing`: the bought listing, its item, the price the buyer paid and the fee kept from the seller's credit. */
export type ListingPurchaseValue = { listingId: string; itemId: string; price: number; fee: number };
export type MarketValue = ListingCreateValue | ListingCancelValue | ListingPurchaseValue;
/** The buyer's historical strength before and after acquiring the listed item. SQL compares the baseline under its locks. */
export type ListingPurchasePreparation = { baselinePeakStrength: number; nextPeakStrength: number };
/**
 * Task 18 Decision 8: the buyer's new historical strength over its server-read inventory plus the listed item, read from the
 * public offer (its catalog fields and stats are copied from the item when it is listed and never change). A listed item is
 * never renown gear (SQL refuses to list one), so it scores without the Arena modifier. Without an open offer (sold,
 * cancelled, expired or unknown) nothing is acquired: the baseline stands, and SQL answers `sold`, `expired` or `not-found`
 * from the listing itself.
 */
export function prepareListingPurchase(state: OwnerState, listed: Pick<ItemInstance, 'catalogId' | 'catalogVersion' | 'stats'> | null): ListingPurchasePreparation {
  const baseline = state.progression.peakStrength;
  if (!listed) return { baselinePeakStrength: baseline, nextPeakStrength: baseline };
  const item = { catalogId: listed.catalogId, catalogVersion: listed.catalogVersion, stats: listed.stats, origin: 'shop' as const };
  return { baselinePeakStrength: baseline, nextPeakStrength: historicalGearScore([...state.inventory, item], baseline) };
}
/**
 * PostgreSQL aborted the transaction as a deadlock victim (40P01) or a serialization failure (40001). It rolled back whole: no
 * receipt was written and no money or item moved, so the same operation can simply be sent again. A purchase takes both
 * account locks in `boundary_start`'s order, but a boundary does not always take its locks in global order (Task 18.1
 * review), so a residual deadlock is answered as a retryable `processing`.
 */
const RETRYABLE_ABORTS: readonly string[] = ['40P01', '40001'];
/**
 * 2.0 (SQL34 A1, M40): the SQLSTATE of the daily action cap. The receipt trigger (private.cap_receipted_commands) raises it when a
 * player command's receipt would be the account's 1,001st of the game day: the whole command rolled back, so nothing was written and
 * the same operation may be sent again on the next game day. Every receipted call answers it as `action-limit` (409) before its other
 * error handling; a receipt-less call (the rate charge, the read marks, the inventory read) never meets it.
 */
export const ACTION_CAP_SQLSTATE = 'CLCAP';
const ACTION_LIMIT = { ok: false, code: 'action-limit' } as const;
const capped = (error: { code?: string }) => error.code === ACTION_CAP_SQLSTATE;
export type OptInCommand = Extract<GameCommand, { kind: 'set-tournament-opt-in' }>;
export type AutoStaminaCommand = Extract<GameCommand, { kind: 'set-auto-stamina-potions' }>;
export type AppearanceCommand = Extract<GameCommand, { kind: 'change-appearance' }>;
export type WearTitleCommand = Extract<GameCommand, { kind: 'wear-title' }>;
export type ReadMessageCommand = Extract<GameCommand, { kind: 'read-message' }>;
export type SeeNotificationsCommand = Extract<GameCommand, { kind: 'see-notifications' }>;
export type SendFeedbackCommand = Extract<GameCommand, { kind: 'send-feedback' }>;
export type SeeInvitationsCommand = Extract<GameCommand, { kind: 'see-invitations' }>;
export type EscalateFeedbackCommand = Extract<GameCommand, { kind: 'escalate-feedback' }>;
export type BuyBackCommand = Extract<GameCommand, { kind: 'buy-back' }>;
/** Patch 1.9: the item a buy back returns and the buyer's historical strength before and after it (checked by SQL under its locks). */
export type BuyBackPreparation = { itemId: string; baselinePeakStrength: number; nextPeakStrength: number };
/**
 * Patch 1.9: the sale's item from the owner read's buy-back list, scored like any acquisition (as a listing purchase is). Null when
 * the list does not hold the sale (another gladiator's, expired or unknown) or the read has no list: SQL then answers from the sale
 * itself (a still valid sale is `conflict`, a stale read). Malformed stored stats throw; the caller sends no preparation.
 */
export function prepareBuyBack(command: BuyBackCommand, state: OwnerState): BuyBackPreparation | null {
  const sale = Array.isArray(state.buyBack) ? state.buyBack.find(entry => entry.saleId === command.saleId) : undefined;
  if (!sale) return null;
  const baseline = state.progression.peakStrength;
  return { itemId: sale.item.id, baselinePeakStrength: baseline, nextPeakStrength: historicalGearScore([...state.inventory, sale.item], baseline) };
}
/** The saved automatic-entry setting and the database time it was received (Task 19). */
export type OptInValue = { enabled: boolean; receivedAtMs: number };
export type CreationValue = { gladiatorId: string };
/** Server-computed catalog rolls and derived values; never accepted by the HTTP parser. */
export function prepareCreation(command: Creation) {
  if (!validateCreationAllocation(command.allocation)) throw new Error('invalid');
  const items: ItemInstance[] = ['sword:1:common', 'light-armor:1:common'].map((id, index) => {
    const entry = CATALOG_V1.items[id];
    return { id: `starter-${index}`, ownerId: 'new-gladiator', catalogId: id, catalogVersion: CATALOG_V1.version,
      tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats), quantity: 1, origin: 'starter', binding: entry.binding, reservation: null };
  });
  const build = validateBuild({ classId: command.classId, stance: 'balanced', allocation: command.allocation,
    equipment: { weapon: items[0].id, body: items[1].id, offHand: null, head: null, feet: null } }, items, RULES_V1.attributes.creationPoints, 1);
  if (!build.ok) throw new Error('invalid');
  // PostgreSQL UUID parameters normalize casing; receipts must use that same identity representation.
  return { command: { ...command, operationId: command.operationId.toLowerCase() },
    starterItems: items.map(({ catalogId, catalogVersion, tier, rarity, stats, binding }) => ({ catalogId, catalogVersion, tier, rarity, stats, binding })),
    staminaMaximum: deriveStats(build.snapshot, RULES_V1).maxStamina, peakStrength: historicalGearScore(items, 0) };
}
export function createDatabase(client: SupabaseClient) {
  return {
    async hardModeRead(actor: Actor): Promise<HardModeReadResult> {
      const { data, error } = await client.rpc('hard_mode_read', { actor_id: actor.userId });
      if (error || data === null) throw new Error('hard-mode-read-unavailable');
      return data as HardModeReadResult;
    },
    async scheduleRotationsRead(actor: Actor): Promise<ScheduleRotationsReadResult> {
      const { data, error } = await client.rpc('schedule_rotations_read', { actor_id: actor.userId });
      if (error || data === null) throw new Error('schedule-rotations-read-unavailable');
      return data as ScheduleRotationsReadResult;
    },
    async rotationCommand(actor: Actor, original: RotationCommand): Promise<FreeChangeResult<RotationMutationValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('rotation_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code) || error.code === '55P03') return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('rotation-command-unavailable');
      }
      if (data === null) throw new Error('rotation-command-unavailable');
      return data as FreeChangeResult<RotationMutationValue>;
    },
    async pveRolesRead(actor: Actor): Promise<PveRolesReadResult> {
      const { data, error } = await client.rpc('pve_roles_read', { actor_id: actor.userId });
      if (error || data === null) throw new Error('pve-roles-read-unavailable');
      return data as PveRolesReadResult;
    },
    async savePveRole(actor: Actor, original: SavePveRoleCommand): Promise<FreeChangeResult<PveRolesState>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      if ('equipment' in command) {
        const { weapon, offHand, head, body, feet } = command.equipment;
        command.equipment = { weapon: weapon?.toLowerCase() ?? null, offHand: offHand?.toLowerCase() ?? null,
          head: head?.toLowerCase() ?? null, body: body?.toLowerCase() ?? null, feet: feet?.toLowerCase() ?? null };
      }
      const { data, error } = await client.rpc('pve_roles_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code) || error.code === '55P03') return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('pve-role-command-unavailable');
      }
      if (data === null) throw new Error('pve-role-command-unavailable');
      return data as FreeChangeResult<PveRolesState>;
    },
    async deepRead(actor: Actor): Promise<DeepReadResult> {
      const { data, error } = await client.rpc('deep_read', { actor_id: actor.userId });
      if (error) throw new Error('deep-read-unavailable');
      return data as DeepReadResult;
    },
    async raidsRead(actor: Actor): Promise<RaidReadResult<RaidOwnerRead>> {
      const { data, error } = await client.rpc('raids_read', { actor_id: actor.userId });
      if (error || data === null) throw new Error('raids-read-unavailable');
      return data as RaidReadResult<RaidOwnerRead>;
    },
    async raidRunRead(actor: Actor, activityId: string): Promise<RaidReadResult<RaidRunRead>> {
      const { data, error } = await client.rpc('raid_run_read', { actor_id: actor.userId, activity_id: activityId });
      if (error || data === null) throw new Error('raid-run-unavailable');
      return data as RaidReadResult<RaidRunRead>;
    },
    async raidsCommand(actor: Actor, original: RaidsCommand): Promise<CommandResult<unknown>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('raids_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code) || error.code === '55P03') return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('raids-command-unavailable');
      }
      if (data === null) throw new Error('raids-command-unavailable');
      return data as CommandResult<unknown>;
    },
    async deepCommand(actor: Actor, original: DeepCommand): Promise<CommandResult<DeepBookingReceipt>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('deep_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('deep-command-unavailable');
      }
      return data as CommandResult<DeepBookingReceipt>;
    },
    async homeCommand(actor: Actor, original: HomeCommand): Promise<FreeChangeResult<HomeCommandValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      if ('targetGladiatorId' in command) command.targetGladiatorId = command.targetGladiatorId.toLowerCase();
      if ('inviteId' in command) command.inviteId = command.inviteId.toLowerCase();
      const { data, error } = await client.rpc('homes_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code) || error.code === '55P03') return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('home-command-unavailable');
      }
      return data as FreeChangeResult<HomeCommandValue>;
    },
    async homeRead(actor: Actor, request: HomeRead): Promise<HomeReadResult> {
      const { data, error } = await client.rpc('homes_read', { actor_id: actor.userId, pane: request.pane,
        cursor: request.pane === 'notifications' ? request.cursor ?? null : null,
        target_id: request.pane === 'visit' ? request.targetId.toLowerCase() : null });
      if (error) throw new Error('home-read-unavailable');
      return data as HomeReadResult;
    },
    /**
     * Version 2 is the 2.0.3 shop; version 3 adds the weapon skins, dyes and packs (SQL70); version 4 adds the cats, the owl and the coats
     * (SQL74 B), which versions 2 and 3 hide.
     */
    async supporterShopRead(actor: Actor, version: 2 | 3 | 4 = 2): Promise<SupporterShopReadResult> {
      const rpc = version === 4 ? 'supporter_shop_v4' : version === 3 ? 'supporter_shop_v3' : 'supporter_shop_v2';
      const { data, error } = await client.rpc(rpc, { actor_id: actor.userId });
      if (error?.code === 'PGRST202') return { ok: false, code: 'not-found' };
      if (error || data === null) throw Error('supporter-shop-unavailable');
      return { ok: true, value: data };
    },
    async friendsCommand(actor: Actor, original: FriendCommand): Promise<CommandResult<FriendCommandValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      if ('targetGladiatorId' in command) command.targetGladiatorId = command.targetGladiatorId.toLowerCase();
      if ('requestId' in command) command.requestId = command.requestId.toLowerCase();
      if ('sparId' in command) command.sparId = command.sparId.toLowerCase();
      const { data, error } = await client.rpc('friends_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('friends-command-unavailable');
      }
      return data as CommandResult<FriendCommandValue>;
    },
    async friendsRead(actor: Actor, request: FriendsRead): Promise<FriendsReadResult> {
      const { data, error } = request.kind === 'read-spar-replay'
        ? await client.rpc('friend_spar_replay', { actor_id: actor.userId, spar_id: request.sparId })
        : await client.rpc('friends_read', { actor_id: actor.userId, pane: request.pane,
          cursor: request.cursor ?? null, target_id: request.targetId ?? null });
      if (error) throw new Error('friends-read-unavailable');
      return data as FriendsReadResult;
    },
    async dungeonPartyCommand(actor: Actor, original: DungeonPartyCommand): Promise<CommandResult<DungeonPartyCommandValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      if ('targetGladiatorId' in command) command.targetGladiatorId = command.targetGladiatorId.toLowerCase();
      if ('partyId' in command) command.partyId = command.partyId.toLowerCase();
      if ('inviteId' in command) command.inviteId = command.inviteId.toLowerCase();
      const { data, error } = await client.rpc('dungeon_party_command', { actor_id: actor.userId, operation_id: command.operationId, input: command });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('dungeon-party-command-unavailable');
      }
      return data as CommandResult<DungeonPartyCommandValue>;
    },
    async dungeonPartiesRead(actor: Actor, request: DungeonPartiesReadRequest): Promise<DungeonPartiesReadResult> {
      const { data, error } = await client.rpc('dungeon_parties_read', {
        actor_id: actor.userId, target_id: request.targetId?.toLowerCase() ?? null,
      });
      if (error) throw new Error('dungeon-parties-read-unavailable');
      return data as DungeonPartiesReadResult;
    },
    /** Null admits, -1 refuses system identities, and a positive result is the retry delay in milliseconds. */
    async consumeRateLimit(actor: Actor, isCreation: boolean): Promise<number | null> {
      const { data, error } = await client.rpc('consume_command_rate', { actor_id: actor.userId, is_creation: isCreation });
      if (error) throw new Error('rate-limit-unavailable');
      return data as number | null;
    },
    async consumeReadRate(actor: Actor): Promise<number | null> {
      const { data, error } = await client.rpc('consume_read_rate', { actor_id: actor.userId });
      if (error) throw new Error('read-rate-limit-unavailable');
      return data as number | null;
    },
    async createGladiator(actor: Actor, command: Creation, sourceCode?: string): Promise<CommandResult<CreationValue>> {
      const input = prepareCreation(command);
      const { data, error } = await client.rpc('create_gladiator', { actor_id: actor.userId, operation_id: command.operationId,
        input: sourceCode === undefined ? input : { ...input, sourceCode } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('creation-unavailable');
      }
      return data as CommandResult<CreationValue>;
    },
    async plan(actor: Actor, original: PlanningCommand): Promise<CommandResult<PlanningValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      let prepared = null;
      if (command.kind === 'queue-build') {
        const { data, error } = await client.from('owner_state').select('state').eq('owner_id', actor.userId).maybeSingle();
        if (error) throw new Error('build-unavailable');
        if (data) prepared = prepareBuild(command, data.state as OwnerState);
      }
      // Even invalid/stale preparation reaches SQL: a committed operation must replay first.
      const { data, error } = await client.rpc(PLANNING_RPC[command.kind], { actor_id: actor.userId, operation_id: command.operationId, input: { command, prepared } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('planning-unavailable');
      }
      return data as CommandResult<PlanningValue>;
    },
    async inventory(actor: Actor, original: InventoryCommand): Promise<CommandResult<InventoryValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(), ...('itemId' in original ? { itemId: original.itemId.toLowerCase() } : {}) } as InventoryCommand;
      let prepared = null;
      if (command.kind !== 'discard-item') {
        const ownerRead = client.from('owner_state').select('state').eq('owner_id', actor.userId).maybeSingle();
        const [owner, revision] = command.kind === 'sell-item'
          ? await Promise.all([ownerRead, client.from('world_revision').select('rules_version').single()])
          : [await ownerRead, null] as const;
        if (owner.error || revision?.error) throw new Error('inventory-unavailable');
        // Unknown rules and malformed stored items leave no preparation. SQL still replays a committed receipt first.
        try {
          if (owner.data) {
            const state = owner.data.state as OwnerState;
            prepared = command.kind === 'buy-shop' ? prepareShopPurchase(command, state)
              : prepareItemSale(command, state, retainedRules(revision?.data?.rules_version));
          }
        } catch { prepared = null; }
      }
      const rpc = command.kind === 'buy-shop' ? 'buy_shop' : command.kind === 'sell-item' ? 'sell_item' : 'discard_item';
      const { data, error } = await client.rpc(rpc, { actor_id: actor.userId, operation_id: command.operationId, input: { command, prepared } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('inventory-unavailable');
      }
      return data as CommandResult<InventoryValue>;
    },
    /**
     * Task 18: create, cancel and buy a fixed-price listing. Ids are canonical lowercase, as SQL compares them. A purchase is
     * prepared from the buyer's owner state and the public offer; even a missing or stale preparation reaches SQL, which
     * replays a committed receipt first. A deadlock or serialization abort is a retryable `processing`.
     */
    async market(actor: Actor, original: MarketCommand): Promise<CommandResult<MarketValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(),
        ...('itemId' in original ? { itemId: original.itemId.toLowerCase() } : { listingId: original.listingId.toLowerCase() }) } as MarketCommand;
      let prepared: ListingPurchasePreparation | null = null;
      if (command.kind === 'buy-listing') {
        // The owner aggregate holds the entire bag in one row. The offer row carries the listed item's catalog fields and stats.
        const [owner, offer] = await Promise.all([client.from('owner_state').select('state').eq('owner_id', actor.userId).maybeSingle(),
          client.from('market_offers').select('item').eq('id', command.listingId).maybeSingle()]);
        if (owner.error || offer.error) throw new Error('market-unavailable');
        // Malformed stored items cannot be scored; SQL still replays a committed receipt first.
        try { if (owner.data) prepared = prepareListingPurchase(owner.data.state as OwnerState, offer.data ? offer.data.item as ItemInstance : null); }
        catch { prepared = null; }
      }
      const rpc = command.kind === 'create-listing' ? 'create_listing' : command.kind === 'cancel-listing' ? 'cancel_listing' : 'buy_listing';
      const { data, error } = await client.rpc(rpc, { actor_id: actor.userId, operation_id: command.operationId, input: { command, prepared } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('market-unavailable');
      }
      return data as CommandResult<MarketValue>;
    },
    /**
     * Task 19: the automatic tournament entry flag. SQL replays receipts first and answers `processing` while the world is behind.
     * S-01 (2.0): the flag it already has answers `{ ok: true, value }` with no receipt; a change over the day's 200 free changes
     * (shared with the look and the worn title) is `daily-limit`.
     */
    async setTournamentOptIn(actor: Actor, original: OptInCommand): Promise<FreeChangeResult<OptInValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('set_tournament_opt_in', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('opt-in-unavailable');
      }
      return data as FreeChangeResult<OptInValue>;
    },
    /**
     * 2.0.3 Potions place: the automatic stamina potion switch, set exactly as the tournament opt-in is (SQL68
     * `set_auto_stamina_potions`): receipt replay, `processing` while the world is behind, the same value with no receipt, and a
     * change spends the shared free-change budget (`daily-limit` over it).
     */
    async setAutoStaminaPotions(actor: Actor, original: AutoStaminaCommand): Promise<FreeChangeResult<OptInValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('set_auto_stamina_potions', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('auto-stamina-unavailable');
      }
      return data as FreeChangeResult<OptInValue>;
    },
    /**
     * Change look: the caller's own gladiator takes the look (free). SQL replays a committed receipt first, refuses an invalid look
     * and answers `not-found` for an account without a gladiator; it is not tied to the world clock, so it never answers
     * `processing`. S-01 (2.0): the look it already has answers `{ ok: true, value }` with no receipt; a change over the day's 200
     * free changes (shared with the worn title and the opt-in) is `daily-limit`.
     */
    async changeAppearance(actor: Actor, original: AppearanceCommand): Promise<FreeChangeResult<ChangeAppearanceValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('change_appearance', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('appearance-unavailable');
      }
      return data as FreeChangeResult<ChangeAppearanceValue>;
    },
    /**
     * Wear title: the caller's own gladiator wears one of its earned titles, or none. SQL replays a committed receipt first, refuses an
     * unheld or malformed title as `invalid` and answers `not-found` for an account without a gladiator; it is not tied to the world
     * clock, so it never answers `processing`. S-01 (2.0): the title it already wears (none included) answers `{ ok: true, value }`
     * with no receipt; a change over the day's 200 free changes (shared with the look and the opt-in) is `daily-limit`.
     */
    async wearTitle(actor: Actor, original: WearTitleCommand): Promise<FreeChangeResult<WearTitleValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('wear_title', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('title-unavailable');
      }
      return data as FreeChangeResult<WearTitleValue>;
    },
    /**
     * Messages: marks a visible message read for the caller's own account (the verified actor; the command names no other). It is
     * an idempotent upsert with no receipt, so there is no operation to replay and none is sent: a repeat is a no-op, a hidden or
     * missing message is `not-found`.
     */
    async readMessage(actor: Actor, command: ReadMessageCommand): Promise<ReadMessageResult> {
      const { data, error } = await client.rpc('read_message', { actor_id: actor.userId, message_id: command.messageId });
      if (error) throw new Error('message-unavailable');
      return data as ReadMessageResult;
    },
    /**
     * Notifications: moves the caller's own account's "seen up to" mark on to a time (the verified actor; the command names no other).
     * The mark never moves back and a future time is cut to the database's now; the answer is the mark as it stands. Like a read mark
     * it writes no receipt, so there is no operation to replay and none is sent.
     */
    async seeNotifications(actor: Actor, command: SeeNotificationsCommand): Promise<SeeNotificationsResult> {
      const { data, error } = await client.rpc('see_notifications', { actor_id: actor.userId, up_to_ms: command.upToMs });
      if (error) throw new Error('notifications-unavailable');
      return data as SeeNotificationsResult;
    },
    /**
     * 2.0.9 (SQL76): moves the caller's own account's invitations mark on to a time, by see_notifications' rules (never back, a
     * future time cut to the database's now), with no receipt.
     */
    async seeInvitations(actor: Actor, command: SeeInvitationsCommand): Promise<SeeInvitationsResult> {
      const { data, error } = await client.rpc('see_invitations', { actor_id: actor.userId, up_to_ms: command.upToMs });
      if (error) throw new Error('invitations-unavailable');
      return data as SeeInvitationsResult;
    },
    /**
     * Patch 1.9: feedback from the caller's own account (the verified actor; the command names no other). SQL replays a committed
     * receipt first, checks the shape and text again and answers `daily-limit` after 5 in a game day (no receipt for a refusal).
     */
    async sendFeedback(actor: Actor, original: SendFeedbackCommand): Promise<CommandResult<SendFeedbackValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('send_feedback', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('feedback-unavailable');
      }
      return data as CommandResult<SendFeedbackValue>;
    },
    /**
     * 2.0.9 (SQL76): a follow-up on one of the caller's own answered reports. SQL replays a committed receipt first, checks the shape
     * and text again and answers `conflict` before the team's answer or after three; it never uses the 5 a game day.
     */
    async escalateFeedback(actor: Actor, original: EscalateFeedbackCommand): Promise<CommandResult<EscalateFeedbackValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('escalate_feedback', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        throw new Error('feedback-unavailable');
      }
      return data as CommandResult<EscalateFeedbackValue>;
    },
    /**
     * Patch 1.9: buy back one of the caller's own gladiator's gear sales. The owner read supplies the item and the historical
     * strength it would give (prepareBuyBack); even a missing preparation reaches SQL, which replays a committed receipt first. A
     * deadlock or serialization abort rolled back whole and is a retryable `processing`.
     */
    async buyBack(actor: Actor, original: BuyBackCommand): Promise<CommandResult<BuyBackValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const owner = await client.from('owner_state').select('state').eq('owner_id', actor.userId).maybeSingle();
      if (owner.error) throw new Error('buy-back-unavailable');
      let prepared: BuyBackPreparation | null = null;
      try { if (owner.data) prepared = prepareBuyBack(command, owner.data.state as OwnerState); } catch { prepared = null; }
      const { data, error } = await client.rpc('buy_back', { actor_id: actor.userId, operation_id: command.operationId, input: { command, prepared } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('buy-back-unavailable');
      }
      return data as CommandResult<BuyBackValue>;
    },
    /** The server decides the UTC day, streak and payout under the account lock. */
    async claimDailyReward(actor: Actor, original: ClaimDailyRewardCommand): Promise<CommandResult<DailyRewardValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('claim_daily_reward', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('daily-reward-unavailable');
      }
      return data as CommandResult<DailyRewardValue>;
    },
    /** Patch 2.0.3 (SQL64): the server decides eligibility, the bag and the gift under the account lock. */
    async claimWelcomeGift(actor: Actor, original: ClaimWelcomeGiftCommand): Promise<CommandResult<WelcomeGiftValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('claim_welcome_gift', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('welcome-gift-unavailable');
      }
      return data as CommandResult<WelcomeGiftValue>;
    },
    /** Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the server decides the window, eligibility, the bag and the gift under the account lock. */
    async claimGift(actor: Actor, original: ClaimGiftCommand): Promise<CommandResult<GiftValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('claim_gift', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('gift-unavailable');
      }
      return data as CommandResult<GiftValue>;
    },
    async seasonPassCommand(actor: Actor, original: SeasonPassCommand): Promise<CommandResult<SeasonPassValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(),
        seasonId: original.seasonId.toLowerCase(), gladiatorId: original.gladiatorId.toLowerCase() };
      const { data, error } = await client.rpc('season_pass_command', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('season-pass-unavailable');
      }
      return data as CommandResult<SeasonPassValue>;
    },
    async drinkStaminaPotion(actor: Actor, original: DrinkStaminaCommand): Promise<CommandResult<DrinkStaminaValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('drink_stamina_potion', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('potion-unavailable');
      }
      return data as CommandResult<DrinkStaminaValue>;
    },
    async salvageItem(actor: Actor, original: SalvageItemCommand): Promise<CommandResult<SalvageValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(), itemId: original.itemId.toLowerCase() };
      const { data, error } = await client.rpc('salvage_item', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('salvage-unavailable');
      }
      return data as CommandResult<SalvageValue>;
    },
    async forgeUpgrade(actor: Actor, original: ForgeUpgradeCommand): Promise<CommandResult<ForgeValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(), itemId: original.itemId.toLowerCase() };
      const { data, error } = await client.rpc('forge_upgrade', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw new Error('forge-unavailable');
      }
      return data as CommandResult<ForgeValue>;
    },
    async buyBagSlots(actor: Actor, original: BuyBagSlotsCommand): Promise<CommandResult<{ bagSlotsBought: number; capacity: number }>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('buy_bag_slots', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('bag-slots-unavailable');
      }
      return data as CommandResult<{ bagSlotsBought: number; capacity: number }>;
    },
    async buyDye(actor: Actor, original: BuyDyeCommand): Promise<CommandResult<BuyDyeValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('buy_dye', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('dye-unavailable');
      }
      return data as CommandResult<BuyDyeValue>;
    },
    async useDye(actor: Actor, original: UseDyeCommand): Promise<CommandResult<UseDyeValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('use_dye', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('dye-unavailable');
      }
      return data as CommandResult<UseDyeValue>;
    },
    async redeemCoupon(actor: Actor, original: RedeemCouponCommand): Promise<CommandResult<unknown>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('redeem_coupon', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('coupon-unavailable');
      }
      return data as CommandResult<unknown>;
    },
    async setLooks(actor: Actor, original: SetLooksCommand): Promise<FreeChangeResult<Pick<SetLooksCommand, 'banner' | 'pet' | 'skin' | 'weaponSkin' | 'armorDye' | 'weaponDye' | 'showWeapon' | 'showShield'>>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('set_looks', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('looks-unavailable');
      }
      return data as FreeChangeResult<Pick<SetLooksCommand, 'banner' | 'pet' | 'skin' | 'weaponSkin' | 'armorDye' | 'weaponDye' | 'showWeapon' | 'showShield'>>;
    },
    /**
     * 2.0.7 (SQL74 A): the words and the coat of one of the caller's own pets and the gladiator's choice to leave its pet in camp, a free
     * change as set-looks: the same words, coat and choice answer `{ ok: true, value }` with no receipt. The words go as parsed (trimmed).
     */
    async setPet(actor: Actor, original: SetPetCommand): Promise<FreeChangeResult<SetPetValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('set_pet', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('pet-unavailable');
      }
      return data as FreeChangeResult<SetPetValue>;
    },
    /** 2.0.7 (SQL74 C): another player's pet words as they are now; the gladiator id in canonical lowercase, as SQL compares receipts. */
    async reportPet(actor: Actor, original: ReportPetCommand): Promise<CommandResult<ReportPetValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase(), gladiatorId: original.gladiatorId.toLowerCase() };
      const { data, error } = await client.rpc('report_pet', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('pet-report-unavailable');
      }
      return data as CommandResult<ReportPetValue>;
    },
    /** 2.0.7 (SQL74 C): the fox's prize; the server decides the UTC day and the prize under the account's locks. */
    async findFox(actor: Actor, original: FindFoxCommand): Promise<CommandResult<FindFoxValue>> {
      const command = { ...original, operationId: original.operationId.toLowerCase() };
      const { data, error } = await client.rpc('find_fox', { actor_id: actor.userId, operation_id: command.operationId, input: { command } });
      if (error) {
        if (capped(error)) return ACTION_LIMIT;
        if (RETRYABLE_ABORTS.includes(error.code)) return { ok: false, code: 'processing', retryAfterMs: 1000 };
        throw Error('fox-unavailable');
      }
      return data as CommandResult<FindFoxValue>;
    },
    /** Future build commands must use this actor-scoped inventory, never a player-supplied owned list. */
    async loadOwnedInventory(actor: Actor): Promise<ItemInstance[]> {
      // The owner aggregate contains the entire bag in one row. The Data API caps a base-table read at 50 rows.
      const { data, error } = await client.from('owner_state').select('state').eq('owner_id', actor.userId).maybeSingle();
      if (error) throw new Error('inventory-unavailable');
      return (data?.state.inventory ?? []) as ItemInstance[];
    },
  };
}
export type CommandDatabase = ReturnType<typeof createDatabase>;

/** Fenced job RPC results. `replayed` marks an idempotent retry of an already-committed outcome. `operator`: settlement
 * found an inconsistency (an Arena side's frozen rating differs from its live row) and retained the job for operator action. */
export type JobOutcome = { ok: true; replayed?: boolean; newGrants?: number; receiptId?: string; [key: string]: unknown }
  | { ok: false; code: 'conflict' | 'invalid' | 'not-found' | 'processing' | 'stale-preparation' | 'operator' };
export type RenewOutcome = { ok: true; expiresAtMs: number } | { ok: false; code: 'conflict' | 'not-found' };
/**
 * `public.tournament_bout_input` (Task 19): under the bout job's current lease (locked first, then checked against
 * database time sampled after the lock) the stored tournament graph, every stored bout result and the frozen entrant
 * names; never a seed. Otherwise the fence's refusal.
 */
export type TournamentBoutRead = { ok: true; graph: TournamentGraph; names: Readonly<Record<string, string>> }
  | { ok: false; code: 'invalid' | 'not-found' | 'conflict' | 'processing' };
/** Service-role RPC port used only by the private game-worker; every call is fenced by its lease token in SQL. */
export type WorkerDatabase = {
  coordinate(): Promise<CoordinatorReport>;
  claim(workerId: string, kind: JobKind, limit: number): Promise<JobLease[]>;
  renew(jobId: string, token: string): Promise<RenewOutcome>;
  complete(jobId: string, token: string, result: unknown): Promise<JobOutcome>;
  settle(activityId: string, token: string): Promise<JobOutcome>;
  fail(jobId: string, token: string, code: string): Promise<JobOutcome>;
  tournamentBoutInput(jobId: string, token: string): Promise<TournamentBoutRead>;
};
/** The fenced reads an executor may make for its own claimed job (a tournament bout reads its parents' stored winners). */
export type ExecutorIo = { database: Pick<WorkerDatabase, 'tournamentBoutInput'> };
/** Versioned executors keyed by the job's persisted rules version. Settlement is SQL-side and never an executor. */
export type JobExecutor = (job: JobLease, io?: ExecutorIo) => unknown | Promise<unknown>;
export type ExecutorRegistry = Readonly<Record<string, Partial<Record<Exclude<JobKind, 'settlement'>, JobExecutor>>>>;
/** `sleep` waits between coordination retries (default: a real timer) and `random` draws their jitter in [0, 1) (default: Math.random); tests inject both. */
export type WorkerDependencies = { database: WorkerDatabase; workerId: string; executors?: ExecutorRegistry; now?: () => number; cpuNow?: () => number;
  sleep?: (ms: number) => Promise<void>; random?: () => number };
export function createWorkerDatabase(client: SupabaseClient): WorkerDatabase & FriendSparWorkerDatabase {
  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(name, args);
    // Never forward driver/provider messages: they can carry connection details.
    if (error) throw new Error('worker-database-unavailable');
    return data as T;
  }
  return {
    claimFriendSpars: limit => rpc('claim_friend_spars', { batch_limit: limit }),
    completeFriendSpar: (sparId, token, log) => rpc('complete_friend_spar', { spar_id: sparId, lease_token: token, result: log }),
    coordinate: () => rpc('coordinate_work', {}),
    claim: (workerId, kind, limit) => rpc('claim_jobs', { worker_id: workerId, kind, batch_limit: limit }),
    renew: (jobId, token) => rpc('renew_job', { job_id: jobId, lease_token: token }),
    complete: (jobId, token, result) => rpc('complete_job', { job_id: jobId, lease_token: token, result }),
    settle: async (activityId, token) => {
      // Shopping may change capacity/reservations after planning. Re-read current state while preserving the
      // immutable reward proposal, then let SQL compare it under the settlement's existing account locks.
      for (let attempt = 0; attempt < 3; attempt++) {
        const input = await rpc<{ state: OwnerState; rewards: ExpeditionRewards; rulesVersion: string; jobId: string } | null>(
          'expedition_settlement_input', { activity_id: activityId, lease_token: token });
        if (!input) return rpc('settle_activity', { activity_id: activityId, lease_token: token });
        // The trip is settled under its plan's own version (patch 1.6): a v1 trip's overflowing salvage converts at 10 even
        // after the switch, a v2 trip's at 4. An unknown version is refused before anything is renewed or settled, and the
        // worker records it as `unsupported-rules` (a deploy is needed, not a retry).
        let rules: Rules;
        try { rules = retainedRules(input.rulesVersion); } catch { throw new WorkerFailure('unsupported-rules'); }
        const baseline = { level: input.state.progression.level, xp: input.state.progression.xp };
        const prepared = { rewards: input.rewards, grant: prepareGrant(input.state, input.rewards.loot, rules), progressionBaseline: baseline,
          progression: applyXp(baseline.level, baseline.xp, input.rewards.xp, rules) };
        const renewed = await rpc<RenewOutcome>('renew_job', { job_id: input.jobId, lease_token: token });
        if (!renewed.ok) return renewed;
        const result = await rpc<JobOutcome>('settle_expedition', { activity_id: activityId, lease_token: token, prepared });
        if (result.ok || result.code !== 'stale-preparation') return result;
      }
      return { ok: false, code: 'stale-preparation' };
    },
    fail: (jobId, token, code) => rpc('fail_job', { job_id: jobId, lease_token: token, failure_code: code }),
    tournamentBoutInput: (jobId, token) => rpc('tournament_bout_input', { job_id: jobId, lease_token: token }),
  };
}

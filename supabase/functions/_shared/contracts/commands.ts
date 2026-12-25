import type { Appearance } from '../domain/appearance.ts';
import type { FeedbackCategory, FeedbackDetails } from './reads.ts';
import type { HealthPotionBelow } from '../domain/potions.ts';
import type { TargetPriority } from '../domain/strategy.ts';
import type { SkinId } from '../domain/skins.ts';
import type { WeaponSkinId } from '../domain/weapon-skins.ts';
import type { DyeId } from '../domain/dyes.ts';
import { PET_IDS, type PetId } from '../domain/pets.ts';
import type { FriendCommand } from './friends.ts';
import type { DungeonPartyCommand } from './parties.ts';
import type { HomeCommand } from './homes.ts';
import type { SavePveRoleCommand } from './roles.ts';
import type { RaidsCommand } from './raids.ts';
import type { RotationCommand } from './rotations.ts';

/** The Winter pass's seven milestone ids in milestone order (patch 2.0.2, SQL58: Winter Supporter and the Frostbell Legionary). */
export const SEASON_REWARDS = ['oak-banner', 'pine-banner', 'winter-supporter', 'ember-banner', 'skin:frostbell-legionary', 'ember-hound',
  'christmas-deer'] as const;
export type SeasonRewardSku = typeof SEASON_REWARDS[number];
export const BANNER_LOOKS = ['none', 'arena', 'supporter', 'oak-banner', 'pine-banner', 'ember-banner'] as const;
export const PET_LOOKS = ['none', ...PET_IDS] as const;

/** Wire values are plain JSON. Boundary validators enforce safe integer ranges and UUIDs. */
export type GladiatorId = string;
export type ActivityId = string;
export type OperationId = string;
export type Phase = 'morning' | 'afternoon' | 'evening';
export type ClassId = 'berserker' | 'guardian' | 'duelist';
export type Stance = 'offensive' | 'balanced' | 'defensive';
export type LeagueId = 'bronze' | 'silver' | 'gold' | 'platinum' | 'diamond' | 'champion';
export type Attributes = { strength: number; agility: number; vitality: number; endurance: number; precision: number };
export type DungeonId = 'wolf-den' | 'raider-stronghold' | 'troll-hall';
export type NewDungeonId = 'siltgate-cistern' | 'ashvault-foundry' | 'skychain-bastion';
export type DungeonSiteId = DungeonId | NewDungeonId;
export type HardDifficulty = 'hard';
export type DungeonMode = 'standard' | 'challenge';
export type LegacyExpeditionId = 'woodland' | 'outpost' | 'mountain';
export type NewExpeditionId = 'slatewater-ford' | 'cinderstep-pass' | 'stormglass-ridge' | 'sunbreak-summit';
export type ExpeditionId = LegacyExpeditionId | NewExpeditionId;
export type DeepDepth = 15 | 20 | 25 | 30;
export type DeepCommand = { operationId: OperationId; slotIndex: number; expectedVersion?: number }
  & ({ kind: 'plan-deep'; depth: DeepDepth; difficulty?: HardDifficulty } | { kind: 'cancel-deep' });
export type ActivityChoice = { kind: 'training' | 'rest' | 'arena' }
  | { kind: 'expedition'; expeditionId: ExpeditionId }
  | { kind: 'dungeon'; dungeonId: DungeonSiteId; dungeonMode?: DungeonMode; difficulty?: HardDifficulty }
  | { kind: 'deep'; depth: DeepDepth; difficulty?: HardDifficulty };
export type Schedule = Record<Phase, ActivityChoice>;
export type EquipmentSlot = 'weapon' | 'offHand' | 'head' | 'body' | 'feet';
export type Equipment = Record<EquipmentSlot, string | null>;
/**
 * `daily-limit` (HTTP 409; nothing is written, so the same operation may be sent again on the next game day, which allows again):
 * the account has sent its 5 feedback of the current game day (send-feedback, patch 1.9), or has made its 200 free changes of the
 * current game day (wear-title, change-appearance, set-tournament-opt-in and set-looks share them; S-01, 2.0), or has already claimed its
 * daily reward in the current UTC day (claim-daily-reward, 2.0). `expired` also answers a buy-back of a sale that can no longer
 * be bought back. `level-required` (HTTP 409; S-04, 2.0; no receipt, so the same operation buys once the gladiator reaches
 * level 3): a buy-listing whose buyer's gladiator is below level 3. `action-limit` (HTTP 409; 2.0, SQL34 A1): the account has
 * written its 1,000 receipts of player commands in the current game day (every command that writes a receipt counts, a receipted
 * refusal too; a replay, presence, a read mark and a free change that changes nothing do not). Nothing is written, so the same
 * operation may be sent again on the next game day. Any receipted command may answer it; the free changes keep their own 200 a game
 * day (`daily-limit`).
 *
 * 2.0.7 (SQL74, M64), each HTTP 409 with nothing written: `not-owned` (set-pet: the pet or the coat is not the account's), `pet-needed`
 * (a coat whose pet the account does not own: a checkout or a code for it; the coat is not sold), `own-pet` (report-pet: the reporter's
 * own pet), `nothing-to-report` (report-pet: the pet has no words, or an editor kept these words), `already-reported` (report-pet: the
 * reporter's report of that pet is still open) and `already-found` (find-fox: the gladiator found the fox in this UTC day). set-pet is a
 * free change (`daily-limit` over the day's 200); report-pet allows 5 reports a game day (`daily-limit`).
 */
export type ApiErrorCode = 'unauthenticated' | 'invalid' | 'conflict' | 'processing' | 'insufficient-funds' | 'inventory-full' | 'sold' | 'expired' | 'not-found' | 'rate-limited' | 'unavailable' | 'daily-limit'
  | 'level-required' | 'action-limit' | 'owned' | 'redeemed' | 'paused' | 'coupon-wrong-code-limit'
  | 'player-unavailable' | 'friends-full' | 'requests-full' | 'replay-expired'
  | 'already-in-party' | 'afternoon-started' | 'tournament-conflict' | 'raid-cleared' | 'raid-attempts-used'
  | 'trophy-unavailable' | 'invite-limit' | 'invite-pair-limit' | 'invite-open-limit' | 'disabled'
  | 'not-owned' | 'pet-needed' | 'own-pet' | 'nothing-to-report' | 'already-reported' | 'already-found';
export type CommandResult<T> = { ok: true; receiptId: string; value: T } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
/**
 * The answer to a free change (wear-title, change-appearance, set-tournament-opt-in, set-looks; S-01, 2.0): a command result, or, when the
 * gladiator already has what was asked, `{ ok: true, value }` with no receipt id: nothing was written (no receipt, not counted in the
 * day's 200) and the value is today's. A retry of such an operation is decided again (it holds no receipt).
 */
export type FreeChangeResult<T> = CommandResult<T> | { ok: true; value: T };

type Operation = { operationId: OperationId };
/**
 * Task 23.8: the owner's activity signal, with no payload. Its operation id is checked like every command's but never stored:
 * it writes no operation receipt. The Edge function charges the command rate limit, which records the owner's signal (every
 * command records it, at most once an hour per owner), and answers `PresenceResult`. A character rests at home after
 * `RULES_V1.idle.afterMs` without a signal (OwnerState.restingUntilSlot); the signed-in game sends this once after sign-in or
 * page load, then at most every 6 hours while the page is open.
 */
export type PresenceCommand = Operation & { kind: 'presence' };
/** The answer to a `PresenceCommand`: no receipt and no value. */
export type PresenceResult = { ok: true } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
/**
 * The answer to an `edit-day-schedule` command: the one new schedule version, the server time the save was received, and for
 * each part the slot its new choice takes effect in (`null` = that part's choice is unchanged and nothing was written).
 */
export type DayScheduleValue = { version: number; receivedAtMs: number; parts: Record<Phase, { effectiveSlotIndex: number; effectiveAtMs: number } | null> };
/** The answer to a `change-appearance` command: the look the gladiator now has and the server time the change was received. */
export type ChangeAppearanceValue = { appearance: Appearance; receivedAtMs: number };
/** The answer to a `wear-title` command: the title the gladiator now wears (`null` = none) and the server time the change was received. */
export type WearTitleValue = { titleId: string | null; receivedAtMs: number };
/** The message a `read-message` command marked read. */
export type ReadMessageValue = { messageId: number };
/**
 * The answer to a `read-message` command: the message now marked read for the caller's account, with no receipt (a read mark
 * writes none, like `presence`: receipts are permanent, and one per opened message would pile up), or a refusal (`not-found` for
 * a hidden or missing message).
 */
export type ReadMessageResult = { ok: true; value: ReadMessageValue } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
/** Where a `see-notifications` command left the account's "seen up to" mark (it never moves back, and a future time is cut to now). */
export type SeeNotificationsValue = { seenMs: number };
/**
 * The answer to a `see-notifications` command: the mark as it now stands, with no receipt (like a read mark: receipts are permanent,
 * and one per opening would pile up), or a refusal.
 */
export type SeeNotificationsResult = { ok: true; value: SeeNotificationsValue } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
/**
 * The answer to a `send-feedback` command (patch 1.9): the new feedback's id and how many more the account may send in the current
 * game day (5 a game day). Refusals: `invalid`, `daily-limit` (409; no receipt is written, so the same operation may be sent again
 * on the next game day), `conflict` (another body under a used operation id).
 */
export type SendFeedbackValue = { feedbackId: number; leftToday: number };
/**
 * The answer to an `escalate-feedback` command (2.0.9, SQL76): the report written back on, the follow-up's number (1 to 3) and how
 * many more the report may have. Refusals: `invalid`, `not-found` (another account's report or none), `conflict` (a report the team
 * has not answered, or one with its three follow-ups; another body under a used operation id). It never uses the 5 a game day.
 */
export type EscalateFeedbackValue = { feedbackId: number; followUp: 1 | 2 | 3; left: number };
/** Where a `see-invitations` command left the account's invitations mark (it never moves back, and a future time is cut to now). */
export type SeeInvitationsValue = { seenMs: number };
/** The answer to a `see-invitations` command (2.0.9, SQL76): the mark as it now stands, with no receipt (as `see-notifications`). */
export type SeeInvitationsResult = { ok: true; value: SeeInvitationsValue } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
/**
 * The answer to a `buy-back` command (patch 1.9): the item instance that is back in the bag (the same id, level, rarity and stats it
 * was sold with) and the gold taken, exactly what the sale paid. Refusals: `expired` (an earlier game day, outside the last 10
 * sales of the day, or already bought back), `insufficient-funds`, `inventory-full`, `not-found` (not one of the caller's own
 * gladiator's sales), `processing` (retry), `conflict` (a stale preparation: read the owner state again and send a new operation).
 * An earlier game day's sale answers `not-found` once a later game day's gear sale has removed it (each gear sale removes the
 * gladiator's sales of earlier game days).
 */
export type BuyBackValue = { itemId: string; moneyDebit: number };
/**
 * The wallet gains gold + salvageSoldFor + potionsSoldFor; salvage, staminaPotions and healthPotions count the units placed in the
 * bag (2.0.2, M50: Day 7's supply chest; the potion keys are absent on receipts from before M50, and read as 0).
 */
export type DailyRewardValue = { day: number; gold: number; renown: number; salvage: number; salvageSoldFor: number; nextDayAtMs: number;
  staminaPotions?: number; healthPotions?: number; potionsSoldFor?: number };
/** Patch 2.0.3 (SQL64, M56): the welcome gift's units and gold, always 3, 3 and 100. */
export type WelcomeGiftValue = { healthPotions: number; staminaPotions: number; gold: number };
/** Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): what a claimed gift added; `staminaRefilled` is true when the gift refilled stamina. */
export type GiftValue = { giftId: string; gold: number; healthPotions: number; staminaPotions: number; staminaRefilled: boolean };
/** 2.0.7: the pet as saved: trimmed words, the coat (null = its own colors) and the gladiator's choice to leave it in camp. */
export type SetPetValue = { pet: PetId; name: string | null; lines: string[]; coat: string | null; stays: boolean };
export type ReportPetValue = { reported: true };
/** 2.0.7: the day's prize; `gold` was added for a gold prize, `soldFor` for a potion that did not fit the bag. */
export type FindFoxValue = { prize: 'gold' | 'stamina-potion' | 'health-potion'; gold: number; soldFor: number };
/** 2.0.4: `unused` is the stock of that color after the command. */
export type BuyDyeValue = { color: DyeId; unused: number };
export type UseDyeValue = { color: DyeId; endsAtMs: number; unused: number };
export type SeasonPassValue = { seasonId: string; milestoneId?: SeasonRewardSku };
export type DrinkStaminaValue = { staminaBefore: number; staminaAfter: number; drunkToday: number; nextGameDayAtMs: number };
export type SalvageValue = { itemId: string; salvage: number; salvageOwned: number };
export type ForgeValue = { itemId: string; upgrade: number; salvageSpent: number; salvageLeft: number };
/** Actor identity is supplied by a verified session, never by any command field. */
export type GameCommand = FriendCommand | DungeonPartyCommand | DeepCommand | HomeCommand | SavePveRoleCommand
  | RotationCommand | RaidsCommand | (Operation & (
  // `appearance` is the look chosen at creation (supabase/functions/_shared/domain/appearance.ts). Absent (an older open tab): the
  // gladiator is stored with no appearance, the legacy look.
  | { kind: 'create-character'; name: string; classId: ClassId; allocation: Attributes; appearance?: Appearance }
  | { kind: 'edit-schedule'; expectedVersion: number; phase: Phase; choice: ActivityChoice }
  | { kind: 'edit-day-schedule'; expectedVersion: number; day: Schedule }
  // 2.0 balance: `freeReset` uses the gladiator's one free attribute reset (points may go down, the class stays); spent when the build takes effect.
  | { kind: 'queue-build'; expectedVersion: number; classId: ClassId; stance: Stance; allocation: Attributes; equipment: Equipment; healthPotionBelow?: HealthPotionBelow; targetPriority?: TargetPriority; freeReset?: true }
  | { kind: 'cancel-build'; expectedVersion: number }
  | { kind: 'buy-shop'; catalogId: string; catalogVersion: string; quantity: number }
  | { kind: 'sell-item'; itemId: string; quantity: number }
  | { kind: 'discard-item'; itemId: string; quantity: number }
  | { kind: 'create-listing'; itemId: string; price: number }
  | { kind: 'cancel-listing'; listingId: string }
  | { kind: 'buy-listing'; listingId: string }
  | { kind: 'set-tournament-opt-in'; enabled: boolean }
  // 2.0.3 Potions place: drink a stamina potion by itself before an activity that would rest for stamina (as the opt-in, a free change).
  | { kind: 'set-auto-stamina-potions'; enabled: boolean }
  // Change look: free and unlimited for now. The look replaces the caller's own gladiator's (the command names no gladiator).
  | { kind: 'change-appearance'; appearance: Appearance }
  // Wear an earned title, or none (`titleId: null`), on the caller's own gladiator (the command names no gladiator).
  | { kind: 'wear-title'; titleId: string | null }
  // Mark a message read for the caller's own account (the command names no account); no receipt, a repeat is a no-op.
  | { kind: 'read-message'; messageId: number }
  // Mark the account's own settled results seen up to a time (`upToMs`, server time in ms); no receipt, it never moves the mark back.
  | { kind: 'see-notifications'; upToMs: number }
  // 2.0.9 (SQL76): the invitations mark, moved as the notifications mark is (no receipt).
  | { kind: 'see-invitations'; upToMs: number }
  | { kind: 'presence' }
  // Patch 1.9: feedback from any signed-in account (the account and its gladiator are the verified session's): the category, the
  // text (10 to 1,000 characters once trimmed; stored trimmed, shown as plain text) and the game details or null.
  | { kind: 'send-feedback'; category: FeedbackCategory; text: string; details: FeedbackDetails | null }
  // 2.0.9 (SQL76): a follow-up on one of the caller's own answered reports, the text under send-feedback's rule.
  | { kind: 'escalate-feedback'; feedbackId: number; text: string }
  // Patch 1.9: buy back one of the caller's own gladiator's gear sales (an `OwnerState.buyBack` entry's `saleId`).
  | { kind: 'buy-back'; saleId: number }
  // No other field: the server decides the day and the reward.
  | { kind: 'claim-daily-reward' }
  // Patch 2.0.3 (SQL64, M56): the welcome gift; no other field (the server decides eligibility and the gift).
  | { kind: 'claim-welcome-gift' }
  // Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): one gift card by its id (a-z, 0-9 and dashes, 3 to 48); the server decides eligibility and the contents.
  | { kind: 'claim-gift'; giftId: string }
  | { kind: 'claim-season-day'; gladiatorId: GladiatorId; seasonId: string }
  | { kind: 'claim-season-reward'; gladiatorId: GladiatorId; seasonId: string; milestoneId: SeasonRewardSku }
  | { kind: 'drink-stamina-potion' }
  | { kind: 'salvage-item'; itemId: string }
  | { kind: 'forge-upgrade'; itemId: string }
  | { kind: 'buy-bag-slots' }
  | { kind: 'redeem-coupon'; code: string }
  | { kind: 'set-looks'; banner?: typeof BANNER_LOOKS[number]; pet?: typeof PET_LOOKS[number]; skin?: SkinId | null;
    // 2.0.4: a weapon skin, an armor and a weapon dye (null = none), and whether a costume shows the weapon and the shield.
    weaponSkin?: WeaponSkinId | null; armorDye?: DyeId | null; weaponDye?: DyeId | null; showWeapon?: boolean; showShield?: boolean }
  // 2.0.4: buy-dye and use-dye name one dye color; the server decides price, stock and the 30-day run.
  | { kind: 'buy-dye'; color: DyeId }
  | { kind: 'use-dye'; color: DyeId }
  // 2.0.7: the words and coat of one of the caller's own pets, and the gladiator's one along/stays choice; renaming is free.
  | { kind: 'set-pet'; pet: PetId; name: string | null; lines: string[]; coat: string | null; stays: boolean }
  // 2.0.7: report another player's pet words as they are now.
  | { kind: 'report-pet'; gladiatorId: GladiatorId; pet: PetId }
  // 2.0.7: no other field; the server decides the day and the prize.
  | { kind: 'find-fox' }
));
export type ClaimDailyRewardCommand = Extract<GameCommand, { kind: 'claim-daily-reward' }>;
export type ClaimWelcomeGiftCommand = Extract<GameCommand, { kind: 'claim-welcome-gift' }>;
export type ClaimGiftCommand = Extract<GameCommand, { kind: 'claim-gift' }>;
export type SeasonPassCommand = Extract<GameCommand, { kind: 'claim-season-day' | 'claim-season-reward' }>;
export type DrinkStaminaCommand = Extract<GameCommand, { kind: 'drink-stamina-potion' }>;
export type SalvageItemCommand = Extract<GameCommand, { kind: 'salvage-item' }>;
export type ForgeUpgradeCommand = Extract<GameCommand, { kind: 'forge-upgrade' }>;
export type BuyBagSlotsCommand = Extract<GameCommand, { kind: 'buy-bag-slots' }>;
export type RedeemCouponCommand = Extract<GameCommand, { kind: 'redeem-coupon' }>;
export type BuyDyeCommand = Extract<GameCommand, { kind: 'buy-dye' }>;
export type UseDyeCommand = Extract<GameCommand, { kind: 'use-dye' }>;
/** 2.0.7: a free change, as set-looks (`FreeChangeResult<SetPetValue>`): unchanged words, coat and choice answer with no receipt. */
export type SetPetCommand = Extract<GameCommand, { kind: 'set-pet' }>;
export type ReportPetCommand = Extract<GameCommand, { kind: 'report-pet' }>;
export type FindFoxCommand = Extract<GameCommand, { kind: 'find-fox' }>;
export type SetLooksCommand = Extract<GameCommand, { kind: 'set-looks' }>;

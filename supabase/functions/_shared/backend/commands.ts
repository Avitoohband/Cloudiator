import type { GameCommand, Attributes, Phase } from '../contracts/commands.ts';
import { BANNER_LOOKS, PET_LOOKS, SEASON_REWARDS } from '../contracts/commands.ts';
import type { Actor } from './auth.ts';
import type { AppearanceCommand, AutoStaminaCommand, BuyBackCommand, CommandDatabase, InventoryCommand, MarketCommand, OptInCommand, PlanningCommand, ReadMessageCommand, SeeNotificationsCommand, SendFeedbackCommand, WearTitleCommand } from './database.ts';
import { CATALOG_V1 } from '../domain/catalog-v1.ts';
import { CATALOG_V2, DEEP_DEPTHS, isNewDungeonId } from '../domain/catalog-v2.ts';
import { RULES_V1 } from '../domain/rules-v1.ts';
import { RULES_V4 } from '../domain/rules-v4.ts';
import { validAppearance } from '../domain/appearance.ts';
import { isSkinId } from '../domain/skins.ts';
import { isWeaponSkinId } from '../domain/weapon-skins.ts';
import { DYE_IDS, isDyeId } from '../domain/dyes.ts';
import { isPetId, PET_COATS, PET_LINES_MAX, petLineOf, petNameOf } from '../domain/pets.ts';
import { titleById } from '../domain/titles.ts';
import { HEALTH_POTION_SHARES, POTION_BUY_LIMIT, isPotion } from '../domain/potions.ts';
import { validateCreationAllocation } from '../domain/build.ts';
import { isTargetPriority } from '../domain/strategy.ts';
import { choiceAllowedInPhase, scheduledChoiceShape } from '../domain/schedule-choice.ts';
import { ROTATION_INTENTS, rotationDaysShape, rotationMorning, rotationPhase, rotationSlotIndex, scheduleDayShape } from '../contracts/rotations.ts';
import { isFeedbackCategory, validFeedbackDetails, validFeedbackText } from '../domain/feedback.ts';
import { validSignupSourceCode } from '../domain/signup-source.ts';
import { jsonResponse, preflightResponse, readCommandBody, statusFor } from './http.ts';
import { FRIENDS_PANES, isFriendCommandKind, type FriendsRead } from '../contracts/friends.ts';
import { isDungeonPartyCommandKind, type DungeonPartiesReadRequest } from '../contracts/parties.ts';
import { isHomeCommandKind, type HomeCommand, type HomeRead } from '../contracts/homes.ts';
import { isHomeTrophyId } from '../domain/homes.ts';
import { PVE_ABILITIES, type PveRoleId } from '../domain/pve-profile.ts';
import { RAID_QUEST_ID } from '../contracts/raids.ts';

const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: unknown, keys: string[]): v is Record<string, unknown> => record(v) && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const oneOf = (v: unknown, values: readonly string[]) => typeof v === 'string' && values.includes(v);
const afternoonIndex = (v: unknown) => typeof v === 'number' && integer(v, 0, Math.floor(Number.MAX_SAFE_INTEGER / RULES_V1.clock.slotMs) - 1)
  && RULES_V1.clock.phases[v % RULES_V1.clock.phases.length] === 'afternoon';
const hardShape = (value: Record<string, unknown>) => !Object.hasOwn(value, 'difficulty') || value.difficulty === 'hard';
const dungeonShape = (id: unknown, mode: unknown) => typeof id === 'string' && Object.hasOwn(CATALOG_V2.dungeons, id)
  && (mode === undefined || mode === 'standard' || mode === 'challenge' && isNewDungeonId(id));
const attributeKeys = ['strength', 'agility', 'vitality', 'endurance', 'precision'];
const allocation = (v: unknown) => exact(v, attributeKeys) && Object.values(v).every(n => integer(n, 0, RULES_V1.attributes.maximumPoints))
  && Object.values(v).reduce<number>((sum, n) => sum + (n as number), 0) <= RULES_V1.attributes.maximumPoints;

/** Parse exact wire shapes. Later command implementations consume these same canonical discriminants. */
export function parseCommand(value: unknown): GameCommand | null {
  if (!record(value) || !uuid(value.operationId)) return null;
  const shape = (...keys: string[]) => exact(value, ['kind', 'operationId', ...keys]);
  let valid = false;
  switch (value.kind) {
    // `appearance` is optional (an older open tab omits it); when present it must be exactly a valid look.
    case 'create-character':
      valid = (shape('name', 'classId', 'allocation') || (shape('name', 'classId', 'allocation', 'appearance') && validAppearance(value.appearance)))
        && typeof value.name === 'string' && value.name === value.name.trim()
        && /^[A-Za-z0-9 _-]{3,20}$/.test(value.name)
        && oneOf(value.classId, Object.keys(RULES_V1.classes)) && validateCreationAllocation(value.allocation as Attributes); break;
    // Parse v2 phase syntax. SQL checks whether this choice is enabled for the current rules and owner.
    case 'edit-schedule': {
      const choice = value.choice;
      valid = shape('expectedVersion', 'phase', 'choice') && integer(value.expectedVersion, 1) && oneOf(value.phase, RULES_V1.clock.phases)
        && scheduledChoiceShape(choice) && choiceAllowedInPhase(value.phase as Phase, choice, RULES_V4); break;
    }
    // The whole day in one save: exactly the three parts, each a valid choice its part allows.
    case 'edit-day-schedule': valid = shape('expectedVersion', 'day') && integer(value.expectedVersion, 1) && scheduleDayShape(value.day); break;
    case 'save-rotation': valid = shape('expectedVersion', 'effectiveSlot', 'days') && integer(value.expectedVersion)
      && rotationMorning(value.effectiveSlot) && rotationDaysShape(value.days); break;
    case 'set-rotation-enabled': valid = shape('expectedVersion', 'effectiveSlot', 'intent') && integer(value.expectedVersion)
      && rotationMorning(value.effectiveSlot) && oneOf(value.intent, ROTATION_INTENTS); break;
    case 'set-day-override': valid = shape('expectedVersion', 'slotIndex', 'choice') && integer(value.expectedVersion)
      && rotationSlotIndex(value.slotIndex) && (value.choice === null || scheduledChoiceShape(value.choice)
        && choiceAllowedInPhase(rotationPhase(value.slotIndex), value.choice, RULES_V4)); break;
    // Optional build choices have closed wire shapes and can be omitted by older tabs.
    case 'queue-build': {
      const optional = ['healthPotionBelow', 'targetPriority', 'freeReset'].filter(key => Object.hasOwn(value, key));
      valid = shape('expectedVersion', 'classId', 'stance', 'allocation', 'equipment', ...optional)
        && (!optional.includes('healthPotionBelow') || HEALTH_POTION_SHARES.some(share => share === value.healthPotionBelow))
        && (!optional.includes('targetPriority') || isTargetPriority(value.targetPriority))
        && (!optional.includes('freeReset') || value.freeReset === true) && integer(value.expectedVersion, 1)
        && oneOf(value.classId, Object.keys(RULES_V1.classes)) && oneOf(value.stance, Object.keys(RULES_V1.stances)) && allocation(value.allocation)
        && exact(value.equipment, ['weapon', 'offHand', 'head', 'body', 'feet']) && Object.values(value.equipment).every(id => id === null || uuid(id)); break;
    }
    case 'cancel-build': valid = shape('expectedVersion') && integer(value.expectedVersion, 1); break;
    case 'save-pve-role': {
      if (!integer(value.expectedRevision)) break;
      if (value.roleId === null) { valid = shape('expectedRevision', 'roleId'); break; }
      if (typeof value.roleId !== 'string' || !Object.hasOwn(PVE_ABILITIES, value.roleId)
        || !oneOf(value.abilityId, PVE_ABILITIES[value.roleId as PveRoleId])) break;
      const keys = ['expectedRevision', 'roleId', 'abilityId', 'gearMode'];
      if (value.gearMode === 'worn') valid = shape(...keys);
      if (value.gearMode === 'custom') valid = shape(...keys, 'stance', 'equipment')
        && oneOf(value.stance, Object.keys(RULES_V1.stances))
        && exact(value.equipment, ['weapon', 'offHand', 'head', 'body', 'feet'])
        && Object.values(value.equipment).every(id => id === null || uuid(id));
      break;
    }
    case 'buy-shop': valid = shape('catalogId', 'catalogVersion', 'quantity') && typeof value.catalogId === 'string'
      && (Object.hasOwn(CATALOG_V1.items, value.catalogId) || Object.hasOwn(CATALOG_V1.cosmetics, value.catalogId) || isPotion(value.catalogId))
      && value.catalogVersion === CATALOG_V1.version && integer(value.quantity, 1, isPotion(value.catalogId) ? POTION_BUY_LIMIT : 999); break;
    case 'sell-item': case 'discard-item': valid = shape('itemId', 'quantity') && uuid(value.itemId) && integer(value.quantity, 1, 999); break;
    // Whole prices from 2 (launch feedback: the lowest price, so a seller always receives something after the fee) to 1,000,000,000
    // (Task 18 Decision 2); SQL enforces the same range.
    case 'create-listing': valid = shape('itemId', 'price') && uuid(value.itemId) && integer(value.price, RULES_V1.marketplace.minimumPrice, RULES_V1.marketplace.maximumPrice); break;
    case 'cancel-listing': case 'buy-listing': valid = shape('listingId') && uuid(value.listingId); break;
    case 'set-tournament-opt-in': case 'set-auto-stamina-potions': valid = shape('enabled') && typeof value.enabled === 'boolean'; break;
    // The look is exactly a valid one (as at creation); no gladiator is named, so only the caller's own can change.
    case 'change-appearance': valid = shape('appearance') && validAppearance(value.appearance); break;
    // A title id of the catalog, or null for none, and nothing else; no gladiator is named, so only the caller's own can change.
    // Whether the gladiator holds that title is SQL's check.
    case 'wear-title': valid = shape('titleId') && (value.titleId === null || titleById(value.titleId) !== null); break;
    // A message id and nothing else: the account is the verified session's, so a read mark is always the caller's own.
    case 'read-message': valid = shape('messageId') && integer(value.messageId, 1); break;
    // A time (server milliseconds, from 0) and nothing else; the account is the verified session's, so a mark is always the caller's own.
    case 'see-notifications': valid = shape('upToMs') && integer(value.upToMs, 0); break;
    // 2.0.9: the invitations mark, by the same rule.
    case 'see-invitations': valid = shape('upToMs') && integer(value.upToMs, 0); break;
    // Task 23.8: the owner's activity signal; no payload.
    case 'presence': valid = shape(); break;
    // Patch 1.9: feedback names no account or gladiator (the verified session's); the text, the category and the game details (or
    // null) are checked here as SQL checks them again: 10 to 1,000 characters once trimmed, exactly the five details.
    case 'send-feedback': valid = shape('category', 'text', 'details') && isFeedbackCategory(value.category) && validFeedbackText(value.text)
      && (value.details === null || validFeedbackDetails(value.details)); break;
    // 2.0.9: a follow-up names one report by its id (SQL checks it is the caller's own and answered) and its text, by the rule above.
    case 'escalate-feedback': valid = shape('feedbackId', 'text') && integer(value.feedbackId, 1) && validFeedbackText(value.text); break;
    // Patch 1.9: one of the caller's own sales by its id; SQL decides whether it is still there to buy back.
    case 'buy-back': valid = shape('saleId') && integer(value.saleId, 1); break;
    case 'claim-daily-reward': valid = shape(); break;
    // Patch 2.0.3: the welcome gift, no payload; SQL64 decides eligibility.
    case 'claim-welcome-gift': valid = shape(); break;
    // Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): a gift id by the id rule; SQL72 decides whether it is open and the player eligible.
    case 'claim-gift': valid = shape('giftId') && typeof value.giftId === 'string' && /^[a-z0-9-]{3,48}$/.test(value.giftId); break;
    case 'claim-season-day': valid = shape('gladiatorId', 'seasonId') && uuid(value.gladiatorId) && uuid(value.seasonId); break;
    case 'claim-season-reward': valid = shape('gladiatorId', 'seasonId', 'milestoneId')
      && uuid(value.gladiatorId) && uuid(value.seasonId) && oneOf(value.milestoneId, SEASON_REWARDS); break;
    case 'drink-stamina-potion': valid = shape(); break;
    case 'salvage-item': case 'forge-upgrade': valid = shape('itemId') && uuid(value.itemId); break;
    case 'buy-bag-slots': valid = shape(); break;
    case 'redeem-coupon': valid = shape('code') && typeof value.code === 'string' && /^[A-Za-z0-9 -]{4,40}$/.test(value.code); break;
    // 2.0.3 sent banner, pet and skin; 2.0.4 adds the weapon skin, one dye for each of armor and weapon (null clears) and the two eyes.
    case 'set-looks': {
      const slots = ['banner', 'pet', 'skin', 'weaponSkin', 'armorDye', 'weaponDye', 'showWeapon', 'showShield'].filter(slot => Object.hasOwn(value, slot));
      valid = slots.length > 0 && shape(...slots)
        && (!Object.hasOwn(value, 'banner') || oneOf(value.banner, BANNER_LOOKS))
        && (!Object.hasOwn(value, 'pet') || oneOf(value.pet, PET_LOOKS))
        && (!Object.hasOwn(value, 'skin') || value.skin === null || isSkinId(value.skin))
        && (!Object.hasOwn(value, 'weaponSkin') || value.weaponSkin === null || isWeaponSkinId(value.weaponSkin))
        && (!Object.hasOwn(value, 'armorDye') || value.armorDye === null || isDyeId(value.armorDye))
        && (!Object.hasOwn(value, 'weaponDye') || value.weaponDye === null || isDyeId(value.weaponDye))
        && (!Object.hasOwn(value, 'showWeapon') || typeof value.showWeapon === 'boolean')
        && (!Object.hasOwn(value, 'showShield') || typeof value.showShield === 'boolean');
      break;
    }
    // 2.0.4: one dye color; the server decides the price, the stock and the 30-day run.
    case 'buy-dye': case 'use-dye': valid = shape('color') && oneOf(value.color, DYE_IDS); break;
    // 2.0.7 (SQL74 A): one of the six pets, its name (null for none) and at most three lines, each sent already trimmed and within the
    // rule (petNameOf, petLineOf: an untrimmed word is invalid, never trimmed here), one of that pet's own coats or null, and the
    // gladiator's choice to leave its pet in camp. Whether the account owns the pet and the coat is SQL's check (`not-owned`).
    case 'set-pet': {
      const pet = value.pet, lines = value.lines;
      valid = shape('pet', 'name', 'lines', 'coat', 'stays') && isPetId(pet)
        && (value.name === null || typeof value.name === 'string' && petNameOf(value.name) === value.name)
        && Array.isArray(lines) && lines.length <= PET_LINES_MAX && lines.every(line => typeof line === 'string' && petLineOf(line) === line)
        && (value.coat === null || typeof value.coat === 'string' && Object.hasOwn(PET_COATS[pet], value.coat))
        && typeof value.stays === 'boolean'; break;
    }
    // 2.0.7 (SQL74 C): another player's pet by its gladiator and pet id; SQL reads the words as they are now.
    case 'report-pet': valid = shape('gladiatorId', 'pet') && uuid(value.gladiatorId) && isPetId(value.pet); break;
    // 2.0.7 (SQL74 C): no other field; the server decides the UTC day and the prize.
    case 'find-fox': valid = shape(); break;
    case 'send-friend-request': case 'remove-friend': case 'block-player': case 'unblock-player': case 'send-spar-invite':
      valid = shape('targetGladiatorId') && uuid(value.targetGladiatorId); break;
    case 'respond-to-friend-request':
      valid = shape('requestId', 'decision') && uuid(value.requestId) && oneOf(value.decision, ['accept', 'decline']); break;
    case 'cancel-friend-request': valid = shape('requestId') && uuid(value.requestId); break;
    case 'respond-to-spar-invite':
      valid = shape('sparId', 'decision') && uuid(value.sparId) && oneOf(value.decision, ['accept', 'decline']); break;
    case 'cancel-spar-invite': valid = shape('sparId') && uuid(value.sparId); break;
    case 'build-home': case 'upgrade-home':
      valid = shape('expectedTier', 'quoteRevision') && integer(value.quoteRevision, 1) &&
        (value.kind === 'build-home' ? value.expectedTier === 0 : integer(value.expectedTier, 1, 2)); break;
    case 'edit-home-trophy':
      valid = integer(value.expectedRevision) && integer(value.spot, 1, 6) && (value.action === 'put-away'
        ? shape('expectedRevision', 'action', 'spot')
        : shape('expectedRevision', 'action', 'spot', 'trophyId') && oneOf(value.action, ['place', 'move', 'swap']) && isHomeTrophyId(value.trophyId)); break;
    case 'set-home-invitations': valid = shape('enabled') && typeof value.enabled === 'boolean'; break;
    case 'send-home-invite': valid = shape('targetGladiatorId') && uuid(value.targetGladiatorId); break;
    case 'decline-home-invite': case 'revoke-home-invite': valid = shape('inviteId') && uuid(value.inviteId); break;
    case 'create-dungeon-party': {
      const fields = ['dungeonId', 'slotIndex', 'targetGladiatorId'];
      if (Object.hasOwn(value, 'dungeonMode')) fields.push('dungeonMode');
      const hasDifficulty = Object.hasOwn(value, 'difficulty');
      if (hasDifficulty) fields.push('difficulty');
      const destination = value.dungeonId === 'ironwake-redoubt' ? !hasDifficulty && value.dungeonMode === undefined
        : value.dungeonId === 'cinder-aerie' ? !hasDifficulty && (value.dungeonMode === undefined || oneOf(value.dungeonMode, ['standard', 'challenge']))
          : hardShape(value) && dungeonShape(value.dungeonId, value.dungeonMode);
      valid = shape(...fields) && uuid(value.targetGladiatorId) && destination
        && afternoonIndex(value.slotIndex); break;
    }
    case 'plan-solo-raid': valid = shape('slotIndex') && afternoonIndex(value.slotIndex); break;
    case 'cancel-raid': valid = shape('slotIndex', 'expectedVersion') && afternoonIndex(value.slotIndex) && integer(value.expectedVersion, 1); break;
    case 'accept-quest': case 'finish-quest': valid = shape('questId') && value.questId === RAID_QUEST_ID; break;
    case 'plan-deep': case 'cancel-deep': {
      const fields = value.kind === 'plan-deep' ? ['slotIndex', 'depth'] : ['slotIndex'];
      if (Object.hasOwn(value, 'expectedVersion')) fields.push('expectedVersion');
      if (value.kind === 'plan-deep' && Object.hasOwn(value, 'difficulty')) fields.push('difficulty');
      valid = shape(...fields) && hardShape(value) && afternoonIndex(value.slotIndex)
        && (value.expectedVersion === undefined || integer(value.expectedVersion, 1))
        && (value.kind === 'cancel-deep' || typeof value.depth === 'number' && Object.hasOwn(DEEP_DEPTHS, value.depth)); break;
    }
    case 'invite-to-dungeon-party':
      valid = shape('partyId', 'expectedVersion', 'targetGladiatorId') && uuid(value.partyId)
        && integer(value.expectedVersion, 1) && uuid(value.targetGladiatorId); break;
    case 'answer-dungeon-party-invite':
      valid = shape('inviteId', 'expectedVersion', 'decision') && uuid(value.inviteId)
        && integer(value.expectedVersion, 1) && oneOf(value.decision, ['accept', 'decline']); break;
    case 'cancel-dungeon-party-invite':
      valid = shape('partyId', 'inviteId', 'expectedVersion') && uuid(value.partyId) && uuid(value.inviteId)
        && integer(value.expectedVersion, 1); break;
    case 'leave-dungeon-party': case 'cancel-dungeon-party':
      valid = shape('partyId', 'expectedVersion') && uuid(value.partyId) && integer(value.expectedVersion, 1); break;
  }
  return valid ? value as GameCommand : null;
}

function parseFriendsRead(value: unknown): FriendsRead | null {
  if (!record(value)) return null;
  if (value.kind === 'read-spar-replay') {
    return exact(value, ['kind', 'sparId']) && uuid(value.sparId) ? value as FriendsRead : null;
  }
  if (value.kind !== 'read-friends') return null;
  if (value.pane === 'profile') {
    return exact(value, ['kind', 'pane', 'targetId']) && uuid(value.targetId) ? value as FriendsRead : null;
  }
  if (!oneOf(value.pane, FRIENDS_PANES)) return null;
  const shape = (...keys: string[]): boolean => exact(value, ['kind', 'pane', ...keys]);
  const cursor = typeof value.cursor === 'string' && value.cursor.match(/^([0-9]{1,16}):(.+)$/);
  const valid = shape() || (shape('cursor') && cursor && integer(Number(cursor[1])) && uuid(cursor[2]))
    || (shape('targetId') && uuid(value.targetId));
  return valid ? value as FriendsRead : null;
}

function parseDungeonPartiesRead(value: unknown): DungeonPartiesReadRequest | null {
  if (!record(value) || value.kind !== 'read-dungeon-parties') return null;
  const targetId = value.targetId;
  return exact(value, ['kind']) || (uuid(targetId) && exact(value, ['kind', 'targetId']))
    ? value as DungeonPartiesReadRequest : null;
}

function parseHomeRead(value: unknown): HomeRead | null {
  if (!record(value) || value.kind !== 'read-homes') return null;
  if (value.pane === 'visit') return exact(value, ['kind', 'pane', 'targetId']) && uuid(value.targetId) ? value as HomeRead : null;
  if (value.pane === 'owner') return exact(value, ['kind', 'pane']) ? value as HomeRead : null;
  if (value.pane !== 'notifications') return null;
  if (!Object.hasOwn(value, 'cursor')) return exact(value, ['kind', 'pane']) ? value as HomeRead : null;
  return exact(value, ['kind', 'pane', 'cursor']) && typeof value.cursor === 'string'
    && value.cursor.length <= 128 && value.cursor.length > 0 ? value as HomeRead : null;
}

/**
 * Every kind `handleCommand` serves. A record of every `GameCommand` kind, so a new kind does not compile until it is listed here, and
 * so joins RECEIPTED_KINDS below unless it writes no receipt.
 */
const SERVED: Readonly<Record<GameCommand['kind'], true>> = {
  'create-character': true, 'edit-schedule': true, 'edit-day-schedule': true, 'queue-build': true, 'cancel-build': true, 'buy-shop': true,
  'sell-item': true, 'discard-item': true, 'create-listing': true, 'cancel-listing': true, 'buy-listing': true, 'set-tournament-opt-in': true, 'set-auto-stamina-potions': true,
  'change-appearance': true, 'wear-title': true, 'read-message': true, 'see-notifications': true, 'presence': true, 'send-feedback': true,
  'see-invitations': true, 'escalate-feedback': true,
  'buy-back': true, 'claim-daily-reward': true, 'claim-welcome-gift': true, 'claim-gift': true, 'drink-stamina-potion': true, 'salvage-item': true, 'forge-upgrade': true,
  'claim-season-day': true, 'claim-season-reward': true,
  'buy-bag-slots': true, 'redeem-coupon': true, 'set-looks': true,
  'buy-dye': true, 'use-dye': true,
  'set-pet': true, 'report-pet': true, 'find-fox': true,
  'send-friend-request': true, 'respond-to-friend-request': true, 'cancel-friend-request': true, 'remove-friend': true,
  'block-player': true, 'unblock-player': true, 'send-spar-invite': true, 'respond-to-spar-invite': true, 'cancel-spar-invite': true,
  'create-dungeon-party': true, 'invite-to-dungeon-party': true, 'answer-dungeon-party-invite': true,
  'cancel-dungeon-party-invite': true, 'leave-dungeon-party': true, 'cancel-dungeon-party': true,
  'plan-deep': true, 'cancel-deep': true,
  'build-home': true, 'upgrade-home': true, 'edit-home-trophy': true, 'set-home-invitations': true,
  'send-home-invite': true, 'decline-home-invite': true, 'revoke-home-invite': true,
  'save-pve-role': true, 'save-rotation': true, 'set-rotation-enabled': true, 'set-day-override': true,
  'plan-solo-raid': true, 'cancel-raid': true, 'accept-quest': true, 'finish-quest': true,
};
export const COMMAND_KINDS: readonly GameCommand['kind'][] = Object.keys(SERVED) as GameCommand['kind'][];
/**
 * The daily action cap (2.0, SQL34 A1): the kinds whose command writes a receipt, every served kind but presence and the three read
 * marks (2.0.9: the invitations mark). The receipt trigger charges exactly these (`private.receipted_command_kinds()`, which tests/db/action-cap.test.ts keeps
 * equal to this list), at most 1,000 an account and game day; over it the command answers `action-limit`.
 */
export const RECEIPTED_KINDS: readonly GameCommand['kind'][] = COMMAND_KINDS.filter(kind => !['presence', 'read-message', 'see-notifications', 'see-invitations'].includes(kind));
const INVENTORY_KINDS: readonly string[] = ['buy-shop', 'sell-item', 'discard-item'];
const MARKET_KINDS: readonly string[] = ['create-listing', 'cancel-listing', 'buy-listing'];
export type CommandDependencies = {
  verifyActor(request: Request): Promise<Actor>;
  database: Pick<CommandDatabase, 'consumeRateLimit' | 'createGladiator' | 'plan' | 'inventory' | 'market' | 'setTournamentOptIn' | 'changeAppearance' | 'wearTitle'
    | 'readMessage' | 'seeNotifications' | 'sendFeedback' | 'buyBack' | 'claimDailyReward' | 'claimWelcomeGift' | 'claimGift' | 'seasonPassCommand' | 'drinkStaminaPotion' | 'salvageItem'
    | 'forgeUpgrade' | 'buyBagSlots' | 'redeemCoupon' | 'setLooks' | 'supporterShopRead' | 'friendsCommand' | 'friendsRead' | 'dungeonPartyCommand' | 'dungeonPartiesRead'>
    & Partial<Pick<CommandDatabase, 'deepRead' | 'deepCommand' | 'homeRead' | 'homeCommand' | 'savePveRole' | 'pveRolesRead' | 'hardModeRead' | 'consumeReadRate'
      | 'rotationCommand' | 'scheduleRotationsRead' | 'raidsRead' | 'raidRunRead' | 'raidsCommand' | 'setAutoStaminaPotions' | 'buyDye' | 'useDye'
      | 'setPet' | 'reportPet' | 'findFox' | 'escalateFeedback' | 'seeInvitations'>>;
  allowedOrigins: readonly string[];
};
export async function handleCommand(request: Request, deps: CommandDependencies): Promise<Response> {
  const origin = request.headers.get('Origin');
  if (origin && !deps.allowedOrigins.includes(origin)) return jsonResponse({ ok: false, code: 'invalid' }, 403, null);
  if (request.method === 'OPTIONS') return preflightResponse(origin);
  if (request.method !== 'POST') return jsonResponse({ ok: false, code: 'invalid' }, 405, origin);
  let actor: Actor;
  try { actor = await deps.verifyActor(request); } catch { return jsonResponse({ ok: false, code: 'unauthenticated' }, 401, origin); }
  // All authenticated attempts count, including malformed bodies. Creation's separate budget is charged after parsing its kind.
  try {
    let body: unknown;
    let invalidStatus: number | null = null;
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') invalidStatus = 415;
    else {
      try { body = await readCommandBody(request); }
      catch (error) { invalidStatus = error instanceof RangeError ? 413 : 400; }
    }
    if (exact(body, ['kind']) && (body.kind === 'read-hard-mode' || body.kind === 'read-pve-roles')) {
      const read = body.kind === 'read-hard-mode' ? deps.database.hardModeRead : deps.database.pveRolesRead;
      if (!read || !deps.database.consumeReadRate) return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
      const retry = await deps.database.consumeReadRate(actor);
      if (retry === -1) return jsonResponse({ ok: false, code: 'unauthenticated' }, 401, origin);
      if (retry !== null) return jsonResponse({ ok: false, code: 'rate-limited', retryAfterMs: retry }, 429, origin);
      const result = await read(actor);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (exact(body, ['kind']) && body.kind === 'read-rotations') {
      // SQL48 charges the shared attempt window without refreshing presence.
      const result = await deps.database.scheduleRotationsRead?.(actor);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    const homeRead = parseHomeRead(body);
    if (homeRead && deps.database.homeRead) {
      // SQL44 shares the attempt budget without marking the visitor active or changing their game state.
      const result = await deps.database.homeRead(actor, homeRead);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    const retry = await deps.database.consumeRateLimit(actor, false);
    if (retry === -1) return jsonResponse({ ok: false, code: 'unauthenticated' }, 401, origin);
    if (retry !== null) return jsonResponse({ ok: false, code: 'rate-limited', retryAfterMs: retry }, 429, origin);
    if (invalidStatus !== null) return jsonResponse({ ok: false, code: 'invalid' }, invalidStatus, origin);
    if (homeRead) return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    let sourceCode: string | undefined;
    if (record(body) && body.kind === 'create-character') {
      const retryCreation = await deps.database.consumeRateLimit(actor, true);
      if (retryCreation === -1) return jsonResponse({ ok: false, code: 'unauthenticated' }, 401, origin);
      if (retryCreation !== null) return jsonResponse({ ok: false, code: 'rate-limited', retryAfterMs: retryCreation }, 429, origin);
      // The referral is optional metadata, outside the command whose shape and receipt are checked exactly.
      const { sourceCode: candidate, ...command } = body;
      if (validSignupSourceCode(candidate)) sourceCode = candidate;
      body = command;
    }
    const friendsRead = parseFriendsRead(body);
    if (friendsRead) {
      const result = await deps.database.friendsRead(actor, friendsRead);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    const dungeonPartiesRead = parseDungeonPartiesRead(body);
    if (dungeonPartiesRead) {
      const result = await deps.database.dungeonPartiesRead(actor, dungeonPartiesRead);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (exact(body, ['kind']) && body.kind === 'read-deep') {
      const result = await deps.database.deepRead?.(actor);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    if ((exact(body, ['kind']) && body.kind === 'read-raids')
      || (exact(body, ['kind', 'activityId']) && body.kind === 'read-raid-run' && uuid(body.activityId))) {
      const result = body.kind === 'read-raids' ? await deps.database.raidsRead?.(actor)
        : await deps.database.raidRunRead?.(actor, (body.activityId as string).toLowerCase());
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    // The bare read is the 2.0.3 shop (v2); the 2.0.4 client sends exactly `version: 3` for the shop with weapon skins and dyes, and the
    // 2.0.7 client `version: 4` for the shop with the cats, the owl and the coats (v2 and v3 hide them, so an older client keeps working).
    if ((exact(body, ['kind']) || exact(body, ['kind', 'version']) && (body.version === 3 || body.version === 4))
      && body.kind === 'read-supporter-shop') {
      const result = await deps.database.supporterShopRead(actor, body.version === 4 ? 4 : body.version === 3 ? 3 : 2);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    const command = parseCommand(body);
    if (!command) return jsonResponse({ ok: false, code: 'invalid' }, 400, origin);
    if (!COMMAND_KINDS.includes(command.kind)) return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    // Task 23.8: the rate check above recorded the owner's activity signal (consume_command_rate). Presence writes nothing
    // else: no operation receipt, which would be permanent.
    if (command.kind === 'presence') return jsonResponse({ ok: true }, 200, origin);
    if (isFriendCommandKind(command.kind)) {
      const result = await deps.database.friendsCommand(actor, command as Extract<GameCommand, { kind: typeof command.kind }>);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (isDungeonPartyCommandKind(command.kind)) {
      const result = await deps.database.dungeonPartyCommand(actor, command as Extract<GameCommand, { kind: typeof command.kind }>);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (command.kind === 'plan-deep' || command.kind === 'cancel-deep') {
      const result = await deps.database.deepCommand?.(actor, command);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    if (command.kind === 'plan-solo-raid' || command.kind === 'cancel-raid' || command.kind === 'accept-quest' || command.kind === 'finish-quest') {
      const result = await deps.database.raidsCommand?.(actor, command);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    if (isHomeCommandKind(command.kind)) {
      if (!deps.database.homeCommand) return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
      const result = await deps.database.homeCommand(actor, command as HomeCommand);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (command.kind === 'save-pve-role') {
      if (!deps.database.savePveRole) return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
      const result = await deps.database.savePveRole(actor, command);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    if (command.kind === 'set-auto-stamina-potions') {
      const result = await deps.database.setAutoStaminaPotions?.(actor, command as AutoStaminaCommand);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    if (command.kind === 'save-rotation' || command.kind === 'set-rotation-enabled' || command.kind === 'set-day-override') {
      const result = await deps.database.rotationCommand?.(actor, command);
      return result ? jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin)
        : jsonResponse({ ok: false, code: 'unavailable' }, 503, origin);
    }
    if (command.kind === 'claim-season-day' || command.kind === 'claim-season-reward') {
      const result = await deps.database.seasonPassCommand(actor, command);
      return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
    }
    const result = command.kind === 'create-character' ? await deps.database.createGladiator(actor, command, sourceCode)
      : command.kind === 'set-tournament-opt-in' ? await deps.database.setTournamentOptIn(actor, command as OptInCommand)
        : command.kind === 'change-appearance' ? await deps.database.changeAppearance(actor, command as AppearanceCommand)
          : command.kind === 'wear-title' ? await deps.database.wearTitle(actor, command as WearTitleCommand)
          // A read mark and a notifications mark write no receipt (like presence), so their answers carry none.
          : command.kind === 'read-message' ? await deps.database.readMessage(actor, command as ReadMessageCommand)
            : command.kind === 'see-notifications' ? await deps.database.seeNotifications(actor, command as SeeNotificationsCommand)
            : command.kind === 'send-feedback' ? await deps.database.sendFeedback(actor, command as SendFeedbackCommand)
            // 2.0.9 (SQL76): a follow-up on an answered report; the invitations mark (no receipt, like the notifications mark).
            : command.kind === 'escalate-feedback' ? await (deps.database.escalateFeedback?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            : command.kind === 'see-invitations' ? await (deps.database.seeInvitations?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            : command.kind === 'buy-back' ? await deps.database.buyBack(actor, command as BuyBackCommand)
            : command.kind === 'claim-daily-reward' ? await deps.database.claimDailyReward(actor, command)
            : command.kind === 'claim-welcome-gift' ? await deps.database.claimWelcomeGift(actor, command)
            : command.kind === 'claim-gift' ? await deps.database.claimGift(actor, command)
            : command.kind === 'drink-stamina-potion' ? await deps.database.drinkStaminaPotion(actor, command)
            : command.kind === 'salvage-item' ? await deps.database.salvageItem(actor, command)
            : command.kind === 'forge-upgrade' ? await deps.database.forgeUpgrade(actor, command)
            : command.kind === 'buy-bag-slots' ? await deps.database.buyBagSlots(actor, command)
            : command.kind === 'redeem-coupon' ? await deps.database.redeemCoupon(actor, command)
            : command.kind === 'set-looks' ? await deps.database.setLooks(actor, command)
            : command.kind === 'buy-dye' ? await (deps.database.buyDye?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            : command.kind === 'use-dye' ? await (deps.database.useDye?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            // 2.0.7 (SQL74): the pet's words, a report and the fox.
            : command.kind === 'set-pet' ? await (deps.database.setPet?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            : command.kind === 'report-pet' ? await (deps.database.reportPet?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
            : command.kind === 'find-fox' ? await (deps.database.findFox?.(actor, command) ?? { ok: false as const, code: 'unavailable' as const })
              : INVENTORY_KINDS.includes(command.kind) ? await deps.database.inventory(actor, command as InventoryCommand)
                : MARKET_KINDS.includes(command.kind) ? await deps.database.market(actor, command as MarketCommand)
                  : await deps.database.plan(actor, command as PlanningCommand);
    return jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
  } catch { return jsonResponse({ ok: false, code: 'unavailable' }, 503, origin); }
}

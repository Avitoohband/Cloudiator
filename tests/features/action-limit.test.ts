import { expect, it } from 'vitest';
import { ACTION_LIMIT_TEXT, keepsAttempt } from '../../src/lib/api/command-attempt';
import { buildRefusal } from '../../src/features/build/build-refusal';
import { creationRefusal } from '../../src/features/character/creation-refusal';
import { lookRefusal } from '../../src/features/character/look-change';
import { claimRefusalText } from '../../src/features/daily-reward/daily-reward-text';
import { gearRefusal } from '../../src/features/inventory/gear';
import { buyBackRefusal, refusalText, saleRunRefusal } from '../../src/features/inventory/refusal-text';
import { marketErrorText } from '../../src/features/market/market-text';
import { feedbackRefusal } from '../../src/features/messages/feedback';
import { scheduleRefusal } from '../../src/features/schedule/schedule-text';
import { wearRefusal } from '../../src/features/titles/title-wear';
import { optInRefusal } from '../../src/features/tournaments/tournament-text';
import { drinkRefusal } from '../../src/features/inventory/potion-text';
import { forgeRefusal } from '../../src/features/forge/forge-text';

// The daily action cap (2.0, SQL34 A1; Avi, 2026-11-17): over the account's 1,000 receipted commands of the game day every receipted
// command answers `action-limit`, and every panel that sends one says exactly "Too many actions today. Try again tomorrow." Nothing
// was written, so the next try is a new operation (the answer decided).
it('says "Too many actions today. Try again tomorrow." for action-limit in every command panel (action cap)', () => {
  expect(ACTION_LIMIT_TEXT).toBe('Too many actions today. Try again tomorrow.');
  const panels: Record<string, string | null> = {
    'create-character': creationRefusal('action-limit'),
    'edit-day-schedule': scheduleRefusal('action-limit'),
    'queue-build (Build panel)': buildRefusal('action-limit'),
    'queue-build (gear)': gearRefusal('action-limit'),
    'buy-shop': refusalText(false, 'action-limit', 'buy-shop'),
    'sell-item': refusalText(false, 'action-limit', 'sell-item'),
    'discard-item': refusalText(false, 'action-limit', 'discard-item'),
    'queue-build (Inventory gear)': refusalText(true, 'action-limit', 'queue-build'),
    'buy-back': refusalText(false, 'action-limit', 'buy-back'),
    'buy-back (its own words)': buyBackRefusal('action-limit'),
    'create-listing': marketErrorText('action-limit', 'create-listing'),
    'cancel-listing': marketErrorText('action-limit', 'cancel-listing'),
    'buy-listing': marketErrorText('action-limit', 'buy-listing'),
    'set-tournament-opt-in': optInRefusal('action-limit', false),
    'change-appearance': lookRefusal('action-limit', false),
    'wear-title': wearRefusal('action-limit', false),
    'send-feedback': feedbackRefusal('action-limit'),
    'claim-daily-reward': claimRefusalText('action-limit'),
    'drink-stamina-potion': drinkRefusal('action-limit'),
    'salvage-item': refusalText(false, 'action-limit', 'salvage-item'),
    'forge-upgrade': forgeRefusal('action-limit'),
  };
  for (const [panel, text] of Object.entries(panels)) expect(text, panel).toBe(ACTION_LIMIT_TEXT);
  // A sale of several pieces says what was sold, then the sentence.
  expect(saleRunRefusal('', 1, 'action-limit')).toBe(`Nothing was sold. ${ACTION_LIMIT_TEXT}`);
  expect(saleRunRefusal('Sold 2 of 5 Sword for 78 gold. ', 3, 'action-limit')).toBe(`Sold 2 of 5 Sword for 78 gold. ${ACTION_LIMIT_TEXT}`);
  expect(keepsAttempt('action-limit')).toBe(false);
});

it('keeps every other refusal in its panel\'s own words (action cap)', () => {
  // The free changes keep their own 200-a-day limit and words; feedback its own failure line; the sale run its clause.
  expect(lookRefusal('daily-limit', false)).toBe('Too many changes today. Try again tomorrow.');
  expect(wearRefusal('daily-limit', false)).toBe('Too many changes today. Try again tomorrow.');
  expect(optInRefusal('daily-limit', false)).toBe('Too many changes today. Try again tomorrow.');
  expect(lookRefusal('unavailable', true)).toBe('Look changes are unavailable in this preview. Your look is unchanged.');
  expect(wearRefusal('invalid', false)).toBe('That title could not be worn. Try again.');
  expect(optInRefusal('unavailable', true)).toBe('Registration changes are unavailable in this preview. Your setting is unchanged.');
  expect(optInRefusal('processing', false)).toBe('The world is processing the latest results. Your setting is unchanged; retry shortly.');
  expect(feedbackRefusal('unavailable')).toBe('Could not send. Your text is still here. Try again.');
  expect(scheduleRefusal('conflict')).toBe('Your schedule changed. The latest plan has been loaded; review and save again.');
  expect(scheduleRefusal('invalid')).toBe('Schedule change rejected: invalid.');
  expect(creationRefusal('rate-limited', 12_500)).toBe('Too many attempts. Wait 13 seconds before retrying.');
  expect(creationRefusal('unavailable')).toBe('Creation could not be confirmed. Retry with this draft to safely check the same request.');
  expect(saleRunRefusal('', 1, 'sold')).toBe('Nothing was sold. Sale 1 was refused: it was sold on the Marketplace. Review the updated items and sell the rest again.');
  expect(refusalText(false, 'inventory-full', 'buy-shop')).toBe('Your inventory is full. Clear enough slots and try again.');
  expect(refusalText(false, 'inventory-full', 'buy-back')).toBe('Your bag is full. Free a slot and try again.');
  expect(claimRefusalText('daily-limit')).toBeNull();
});

import { describe, expect, it } from 'vitest';
import type { ActivityChoice } from '@contracts/commands';
import type { DeepRead } from '@contracts/reads';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import { xpView } from '../../src/features/character/xp-progress';
import { cardRules } from '../../src/features/character/profile-card';
import { matchesSoloTrip } from '../../src/features/character/trip-text';
import { groupStacks } from '../../src/features/inventory/stacks';
import { boundOverflowLines } from '../../src/features/messages/notifications';
import { roleGear } from '../../src/features/roles/role-draft';
import { choiceKey, choiceOf, lockedChoices, choicesFor } from '../../src/features/schedule/schedule-text';
import { applyDeepBookingReceipt, deepAttemptStillUsed } from '../../src/features/schedule/deep-schedule-state';
import { sceneOf, sceneForResult } from '../../src/features/shell/scene-url';
import { ownRewardsOf } from '../../src/lib/api/reads';
import { itemFixture, ownerFixture } from '../fixtures/domain';
import { EXPEDITION_FIXTURE_TIMELINES } from '../fixtures/expeditions';

const activityId = '49540a3d-7f32-49a1-aa10-1200d1ed4901';
const clockMs = Date.UTC(2026, 10, 26, 12);

describe('PvE 30 client contracts', () => {
  it('does not expose new routes under retained rules, and offers one at its exact level under the new policy', () => {
    const route = (choices: ActivityChoice[]) => choices.map(choiceKey);
    expect(route(choicesFor('afternoon', 30, RULES_V3))).not.toContain('expedition:slatewater-ford');
    expect(route(lockedChoices('afternoon', 14, RULES_V4))).toContain('expedition:slatewater-ford');
    expect(route(choicesFor('afternoon', 15, RULES_V4))).toContain('expedition:slatewater-ford');
    expect(route(choicesFor('evening', 30, RULES_V4))).not.toContain('dungeon:siltgate-cistern');
  });

  it('treats changing the same dungeon from Standard to Challenge as a schedule change', () => {
    const choice = { kind: 'dungeon', dungeonId: 'siltgate-cistern' } as ActivityChoice;
    const challenge = { ...choice, dungeonMode: 'challenge' } as ActivityChoice;
    expect(choiceKey(challenge)).not.toBe(choiceKey(choice));
    expect(choiceOf(choiceKey(challenge), RULES_V4)).toEqual(challenge);
    expect(choiceOf(choiceKey(challenge), RULES_V3)).toBeUndefined();
  });

  it('keeps differently rolled drop-only items in separate tiles', () => {
    const first = { ...itemFixture(CATALOG_V2.items['siltgate-blade:17:uncommon']), catalogVersion: 'v2' };
    const second = { ...first, id: activityId, stats: { ...first.stats, damage: first.stats.damage + 1 } };
    expect(groupStacks([first, second], () => true).map(tile => tile.key)).toEqual([first.id, second.id]);
  });

  it('offers owned catalog v2 gear in role presets at the required level', () => {
    const bow = { ...itemFixture(CATALOG_V2.items['reedstring-bow:15:common']), catalogVersion: 'v2' };
    const owner = { ...ownerFixture, inventory: [bow], progression: { ...ownerFixture.progression, level: 15 } };
    expect(roleGear(owner, 'weapon')).toEqual([bow]);
    expect(roleGear(owner, 'offHand')).toEqual([]);
    expect(roleGear({ ...owner, progression: { ...owner.progression, level: 14 } }, 'weapon')).toEqual([]);
  });

  it('reads a four-win Deep role award while retaining the expedition bound', () => {
    const roleXp = { roleId: 'ranger', amount: 4, level: 2, leveledUp: true };
    const rewards = { money: 0, renown: 0, items: [] };
    expect(ownRewardsOf({ resolvedKind: 'deep', roleXp, rewards })?.roleXp).toEqual(roleXp);
    expect(ownRewardsOf({ resolvedKind: 'expedition', roleXp, rewards })?.roleXp).toBeUndefined();
  });

  it('names the converted bound item and quantity of salvage in owner results', () => {
    expect(boundOverflowLines([{ catalogId: 'siltgate-blade:17:uncommon', catalogVersion: 'v2', salvage: 2 }]))
      .toEqual(['Bag full. Siltgate Blade became 2 Salvage.']);
  });

  it('opens a settled Deep run from Results and rejects a malformed Deep link', () => {
    const play = { kind: 'deep', activityId, play: 'trip' };
    expect(sceneOf(new URLSearchParams({ view: 'deep', activity: activityId, play: 'trip' }))).toEqual(play);
    expect(sceneForResult(activityId, 'deep' as Parameters<typeof sceneForResult>[1])).toEqual(play);
    expect(sceneOf(new URLSearchParams({ view: 'deep', activity: 'invalid' }))).toEqual({ kind: 'deep', activityId: null });
  });

  it('rejects a known mismatch between a solo trip’s route and revealed type', () => {
    const expedition = EXPEDITION_FIXTURE_TIMELINES.woodland;
    expect(matchesSoloTrip(true, expedition, null)).toBe(false);
    expect(matchesSoloTrip(false, expedition, null)).toBe(true);
    expect(matchesSoloTrip(true, null, 'deep:20')).toBe(true);
    expect(matchesSoloTrip(false, null, 'deep:20')).toBe(false);
    const ended = { ...expedition, summary: { ...expedition.summary!, resolvedKind: 'deep' as const } };
    expect(matchesSoloTrip(true, ended, 'expedition:woodland')).toBe(true);
    expect(matchesSoloTrip(false, ended, null)).toBe(false);
    const departed = { ...expedition, summary: undefined, completion: undefined, stages: [{ ...expedition.stages[0], label: 'The Deep' }] };
    expect(matchesSoloTrip(true, departed, null)).toBe(true);
  });

  it('only overlays an immutable Deep receipt on a compatible same-slot read', () => {
    const slotIndex = 4;
    const open: DeepRead = { slotIndex, weekStartMs: 0, attemptUsed: false, booking: null };
    const planned = { slotIndex, version: 1, depth: 15, status: 'planned' } as const;
    const current = { ...open, booking: planned };
    expect(applyDeepBookingReceipt(open, planned)).toEqual(current);
    const newer = { ...open, booking: { ...planned, depth: 20 as const, version: 2 } };
    expect(applyDeepBookingReceipt(newer, planned)).toBe(newer);
    const started = { ...current, attemptUsed: true, booking: { ...planned, status: 'started' as const } };
    const cancelled = { ...planned, version: 2, status: 'cancelled' } as const;
    expect(applyDeepBookingReceipt(started, cancelled)).toBe(started);
    const tomorrow = { ...open, slotIndex: slotIndex + 3 };
    expect(applyDeepBookingReceipt(tomorrow, planned)).toBe(tomorrow);
    expect(applyDeepBookingReceipt(current, cancelled)).toEqual(open);
  });

  it('reports the next Deep attempt only until the UTC Monday after departure', () => {
    const monday = Date.UTC(2026, 10, 30);
    expect(deepAttemptStillUsed(monday - 1000, monday - 1)).toBe(true);
    expect(deepAttemptStillUsed(monday - 1000, monday)).toBe(false);
    expect(deepAttemptStillUsed(null, monday)).toBe(false);
  });

  it('fills the level 30 experience bar and suppresses the next-expedition hint under the new policy', () => {
    const owner = { ...ownerFixture, progression: { ...ownerFixture.progression, level: 30, xp: 0 } };
    expect(xpView(owner, RULES_V4, clockMs)).toMatchObject({ max: true, levelText: 'Level 30', valueText: 'Max level', fill: 1, ghost: 0, hint: null });
    expect(xpView(owner, RULES_V3, clockMs).max).toBe(false);
  });

  it('uses active Arena normalization and the forge table on profile cards', () => {
    expect(cardRules(RULES_V4)).toBe(RULES_V4);
  });
});

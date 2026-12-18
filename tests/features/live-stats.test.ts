import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V4 } from '@domain/rules-v4';
import { deriveStats, preserveStamina } from '@domain/stats';
import type { BuildInput } from '@domain/types';
import { cardRules, cardSnapshot, cardStats, ownBuild } from '../../src/features/character/profile-card';
import { draftBuild, liveStatRows, pairText, type LiveStatKey } from '../../src/features/build/live-stats';
import { itemFixture, ownerFixture } from '../fixtures/domain';

const base = (owner = ownerFixture): BuildInput => ({ classId: owner.currentBuild.classId, stance: owner.currentBuild.stance,
  allocation: { ...owner.currentBuild.allocations }, equipment: { ...owner.currentBuild.equipment } });
const plus = (key: keyof BuildInput['allocation'], n: number): BuildInput => {
  const b = base();
  return { ...b, allocation: { ...b.allocation, [key]: b.allocation[key] + n } };
};
const V4_KEYS: LiveStatKey[] = ['health', 'arenaHealth', 'damage', 'arenaDamage', 'speed', 'arenaSpeed', 'armor', 'arenaArmor', 'aim',
  'critical', 'criticalDamage', 'maxStamina', 'staminaAfter', 'load', 'efficiency'];
const rowOf = (rows: ReturnType<typeof liveStatRows>, key: LiveStatKey) => rows!.find(row => row.key === key)!;

describe('live stats rows', () => {
  it('pair_text_adds_places_until_a_change_shows', () => {
    expect(pairText(1.4499, 1.4501, 2)).toEqual(['1.4499', '1.4501']);
    expect(pairText(1.23, 1.24, 2)).toEqual(['1.23', '1.24']);
    expect(pairText(2, 2, 2)).toEqual(['2', '2']);
    expect(pairText(1.000001, 1.000002, 2)).toEqual(['1', '1']);
  });

  it('rows_follow_the_mockup_order_under_v4', () => {
    const rows = liveStatRows(ownerFixture, base(), RULES_V4)!;
    expect(rows.map(row => row.key)).toEqual(V4_KEYS);
    for (const row of rows) { expect(row.change).toBe('same'); expect(row.arrow).toBeNull(); }
  });

  it('older_rules_drop_the_arena_rows_and_critical_damage', () => {
    const rows = liveStatRows(ownerFixture, base(), RULES_V2)!;
    expect(rows.map(row => row.key)).toEqual(['health', 'damage', 'speed', 'armor', 'critical', 'maxStamina', 'staminaAfter', 'load', 'efficiency']);
  });

  it('more_agility_is_a_faster_attack_shown_down_and_better', () => {
    const row = rowOf(liveStatRows(ownerFixture, plus('agility', 5), RULES_V4), 'speed');
    expect(row.change).toBe('better');
    expect(row.arrow).toBe('down');
    expect(parseFloat(row.after)).toBeLessThan(parseFloat(row.before));
  });

  it('more_vitality_raises_health_up_and_better', () => {
    const row = rowOf(liveStatRows(ownerFixture, plus('vitality', 2), RULES_V4), 'health');
    expect(row).toMatchObject({ change: 'better', arrow: 'up' });
    expect(Number(row.after)).toBeGreaterThan(Number(row.before));
  });

  it('before_is_the_active_build_even_with_a_pending_build', () => {
    const build = { ...ownerFixture.currentBuild, allocations: { ...ownerFixture.currentBuild.allocations, strength: 5 } };
    const pendingBuild = { build, effectiveSlotIndex: 1, reservedMoney: 0, reservedItemIds: [], operationId: 'op' };
    const owner = { ...ownerFixture, pendingBuild };
    for (const row of liveStatRows(owner, base(owner), RULES_V4)!) expect(row.change).toBe('same');
  });

  it('a_heavier_body_shrinks_the_room_left_and_load_is_worse', () => {
    const armor = itemFixture(CATALOG_V1.items['heavy-armor:10:common']);
    const owner = { ...ownerFixture, inventory: [armor] };
    const draft = { ...base(owner), equipment: { ...base(owner).equipment, body: armor.id } };
    const row = rowOf(liveStatRows(owner, draft, RULES_V4), 'load');
    expect(row.change).toBe('worse');
  });

  it('stamina_after_keeps_current_stamina_under_the_new_maximum', () => {
    const draft = plus('endurance', 3);
    const rules = cardRules(RULES_V4);
    const max = deriveStats(cardSnapshot(draft.classId, draftBuild(ownerFixture, draft), rules), rules).maxStamina;
    expect(rowOf(liveStatRows(ownerFixture, draft, RULES_V4), 'staminaAfter').after).toBe(String(preserveStamina(ownerFixture.stamina.current, max)));
  });

  it('numbers_match_the_card', () => {
    const rows = liveStatRows(ownerFixture, base(), RULES_V4);
    const card = cardStats(ownerFixture.currentBuild.classId, ownBuild(ownerFixture), RULES_V4)!;
    expect(rowOf(rows, 'health').before).toBe(String(card.health));
    expect(rowOf(rows, 'aim').before).toBe(card.aim === null ? 'None' : `+${card.aim * 100}%`);
  });
});

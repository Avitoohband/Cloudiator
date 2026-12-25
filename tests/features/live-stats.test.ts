import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V4 } from '@domain/rules-v4';
import { deriveStats, preserveStamina } from '@domain/stats';
import type { BuildInput } from '@domain/types';
import { cardRules, cardSnapshot, cardStats, ownBuild } from '../../src/features/character/profile-card';
import { draftBuild, liveStatRows, pairText, planAttributeTips, type LiveStatKey } from '../../src/features/build/live-stats';
import { itemFixture, ownerFixture } from '../fixtures/domain';
import { CATALOG_V2 } from '@domain/catalog-v2';
import type { OwnerState } from '@contracts/reads';
import { tipFigure } from '../../src/features/character/stat-tip';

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

/** The approved mockup's gladiator: level 18 Berserker, Offensive, Sword +2 (rare), Round shield, Iron helmet, Heavy armor (uncommon), Light boots. */
const WORN = { weapon: 'sword:10:rare', offHand: 'round-shield:10:common', head: 'iron-helmet:10:common', body: 'heavy-armor:10:uncommon', feet: 'light-boots:10:common' } as const;
const mockupOwner = (): OwnerState => {
  const owner = structuredClone(ownerFixture) as OwnerState;
  owner.inventory = Object.entries(WORN).map(([slot, id]) => ({ ...itemFixture(CATALOG_V2.items[id]), id: `own-${slot}`,
    catalogVersion: id in CATALOG_V1.items ? 'v1' : 'v2', ...(slot === 'weapon' ? { upgrade: 2 } : {}) }));
  owner.currentBuild = { ...owner.currentBuild, classId: 'berserker', stance: 'offensive', allocations: { strength: 28, agility: 12, vitality: 20, endurance: 10, precision: 8 },
    equipment: Object.fromEntries(Object.keys(WORN).map(slot => [slot, `own-${slot}`])) as BuildInput['equipment'] };
  return owner;
};

describe('the planner’s help', () => {
  it('the After tip is the draft’s breakdown', () => {
    const owner = mockupOwner();
    const draft = base(owner);
    draft.allocation = { ...draft.allocation, strength: 29 };
    const rows = liveStatRows(owner, draft, RULES_V4)!;
    const damage = rowOf(rows, 'damage');
    expect(damage.tip!.total).toBe(46);
    expect(damage.tip!.exact).toBeCloseTo(46.34, 2);
    expect(tipFigure(damage.tip!).split(' · ')[0]).toBe(damage.after);
    expect(rowOf(rows, 'arenaDamage').tip!.key).toBe('damage');
    expect(Object.fromEntries(rows.map(row => [row.key, row.tip?.key]))).toEqual({ health: 'health', arenaHealth: 'health', damage: 'damage',
      arenaDamage: 'damage', speed: 'interval', arenaSpeed: 'interval', armor: 'armor', arenaArmor: 'armor', aim: 'aim', critical: 'critical',
      criticalDamage: 'criticalDamage', maxStamina: 'stamina', staminaAfter: 'stamina', load: 'load', efficiency: 'load' });
  });

  it('every After figure is in its tip as written', () => {
    const owner = mockupOwner();
    for (const key of ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const) {
      const draft = base(owner);
      draft.allocation = { ...draft.allocation, [key]: draft.allocation[key] + 1 };
      for (const row of liveStatRows(owner, draft, RULES_V4)!) {
        const words = JSON.stringify([tipFigure(row.tip!), row.tip!.groups]);
        const figures = row.key === 'arenaArmor' ? row.after.split(' · ') : row.key === 'aim' ? [row.after.replace(' to hit', '')] : [row.after];
        for (const figure of figures) expect(words, `+1 ${key}: ${row.key} ${row.after}`).toContain(figure.replace(/ s$/, ''));
      }
    }
  });

  it('the Stamina after tip says the figure beside it', () => {
    const owner = mockupOwner();
    owner.stamina = { ...owner.stamina, current: 37 };
    const row = rowOf(liveStatRows(owner, base(owner), RULES_V4), 'staminaAfter');
    expect(row.after).toBe('37');
    expect(row.tip!.groups.at(-1)!.rows).toEqual([{ label: 'Stamina after: what you have now, up to the maximum', value: '37' }]);
  });

  it('seconds round as the card does at 1005 ms', () => {
    const owner = structuredClone(ownerFixture) as OwnerState;
    const sword = itemFixture(CATALOG_V1.items['sword:1:common']);
    owner.currentBuild = { ...owner.currentBuild, allocations: { ...owner.currentBuild.allocations, agility: 0 },
      equipment: { weapon: sword.id, offHand: null, head: null, body: null, feet: null } };
    /** The weapon interval whose swing, after this build's Agility, is exactly 1005 ms. */
    const at = (intervalMs: number) => { owner.inventory = [{ ...sword, stats: { ...sword.stats, intervalMs } }]; return cardStats(owner.currentBuild.classId, ownBuild(owner), RULES_V4)!; };
    let intervalMs = 1005;
    while (at(intervalMs).intervalMs < 1005) intervalMs++;
    const card = at(intervalMs);
    const row = rowOf(liveStatRows(owner, base(owner), RULES_V4), 'speed');
    expect(card.intervalMs).toBe(1005);
    expect(row.after).toBe('1.01 s');
    expect(tipFigure(row.tip!).split(' · ')[0]).toBe(`every ${row.after}`);
  });

  it('a change the card’s rounding hides is written as the tip writes it', () => {
    const owner = mockupOwner();
    const draft = base(owner);
    draft.allocation = { ...draft.allocation, precision: draft.allocation.precision + 1 };
    const row = rowOf(liveStatRows(owner, draft, RULES_V4), 'critical');
    expect([row.before, row.after]).toEqual(['4% (3.95%)', '4% (4.1%)']);
    expect(row.tip!.groups[0].total!.value).toBe(row.after);
  });

  it('a build the Arena refuses has no Arena rows', () => {
    const owner = mockupOwner();
    // A v1 id published as v2: the Arena projection refuses the build, the trip does not.
    owner.inventory = owner.inventory.map(item => item.id === 'own-body' ? { ...item, catalogVersion: 'v2' } : item);
    expect(cardStats('berserker', ownBuild(owner), RULES_V4)!.arenaShown).toBe(false);
    expect(liveStatRows(owner, base(owner), RULES_V4)!.map(row => row.key))
      .toEqual(['health', 'damage', 'speed', 'armor', 'critical', 'criticalDamage', 'maxStamina', 'staminaAfter', 'load', 'efficiency']);
  });

  it('One more point reads the draft', () => {
    const owner = mockupOwner();
    const draft = base(owner);
    draft.allocation = { ...draft.allocation, strength: 29 };
    const strength = planAttributeTips(owner, draft, RULES_V4)!.strength;
    expect(strength.groups.map(group => group.title)).toEqual(['How it adds up', 'What it changes now', 'One more point']);
    expect(strength.groups[0].rows).toContainEqual({ label: 'Your points', value: '+29' });
    expect(strength.groups.at(-1)!.rows[0]).toEqual({ label: 'Damage', value: '46.34 → 46.98' });
  });
});

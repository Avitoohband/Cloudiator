// 2.0.9 part 1 Task 6: the stat breakdown (spec "Full help on attributes and stats"; the approved mockup's stat tooltips and its
// stats-numbers.mjs). Every number comes from the game's own functions, so a tooltip's total is the number the card shows beside it.
import { describe, expect, it } from 'vitest';
import type { Attributes, ClassId, EquipmentSlot, Stance } from '@contracts/commands';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { arenaTier10Item } from '@domain/arena-weapons';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { hitProbability, makeFighter } from '@domain/combat';
import { RULES_V2 } from '@domain/rules-v2';
import { RULES_V3 } from '@domain/rules-v3';
import { RULES_V4 } from '@domain/rules-v4';
import { deriveStats } from '@domain/stats';
import type { BuildInput, Rules } from '@domain/types';
import type { PublicBuild, PublicGear } from '../../src/lib/api/reads';
import { cardRules, cardSnapshot, cardStats, statRows } from '../../src/features/character/profile-card';
import { liveStatRows, pairText } from '../../src/features/build/live-stats';
import { itemTips, onePointMore, statTips, type StatTip, type TipGroup, type TipKey } from '../../src/features/character/stat-breakdown';
import { itemStatLines, arenaWeaponLines } from '../../src/features/inventory/item-presentation';
import { itemFixture, ownerFixture } from '../fixtures/domain';

const versionOf = (id: string) => (Object.hasOwn(CATALOG_V1.items, id) ? 'v1' : 'v2');
const gear = (id: string, upgrade?: number): PublicGear => {
  const entry = CATALOG_V2.items[id];
  return { catalogId: id, catalogVersion: versionOf(id), tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats) as PublicGear['stats'],
    ...(upgrade ? { upgrade } : {}) };
};
const NONE: Record<EquipmentSlot, PublicGear | null> = { weapon: null, offHand: null, head: null, body: null, feet: null };

/** The mockup's gladiator (stats-numbers.mjs): level 18 Berserker, Offensive, Sword +2 (rare), Round shield, Iron helmet, Heavy armor (uncommon), Light boots, all level 10. */
const MOCKUP: PublicBuild = { stance: 'offensive', allocations: { strength: 28, agility: 12, vitality: 20, endurance: 10, precision: 8 },
  equipment: { weapon: gear('sword:10:rare', 2), offHand: gear('round-shield:10:common'), head: gear('iron-helmet:10:common'),
    body: gear('heavy-armor:10:uncommon'), feet: gear('light-boots:10:common') } };
const mockupTips = (own = true) => statTips({ classId: 'berserker', build: MOCKUP, rules: RULES_V4, own }).tips;
const group = (tip: StatTip, title: TipGroup['title']) => tip.groups.find(g => g.title === title);

/** "How it adds up" (and the Arena group): plain numbers and "+" add, "−" takes off, "×" and "÷" scale, "At most" / "At least" clamp. */
function evaluate(g: TipGroup): number {
  let total = 0;
  for (const { label, value } of g.rows) {
    const n = Number(value.match(/\d+(?:\.\d+)?/)?.[0] ?? NaN);
    if (/^At most/.test(label)) total = Math.min(total, n);
    else if (/^At least|^Never faster/.test(label)) total = Math.max(total, n);
    else if (value.startsWith('× ')) total *= n;
    else if (value.startsWith('÷ ')) total /= n;
    else if (value.startsWith('−')) total -= n;
    else total += n;
  }
  return total;
}
/** The exact figure a total row says: the bracket of its first part when there is one ("46 (45.71)"), else its first number. */
function said(g: TipGroup): number {
  const head = g.total!.value.split(' · ')[0];
  return Number((head.match(/\((\d+(?:\.\d+)?)/)?.[1]) ?? head.match(/\d+(?:\.\d+)?/)?.[0] ?? NaN);
}
const SUMMED: TipKey[] = ['strength', 'agility', 'vitality', 'endurance', 'precision', 'health', 'damage', 'interval', 'armor', 'aim', 'critical',
  'criticalDamage', 'stamina', 'load'];
function expectRowsMakeTheTotal(tips: Record<TipKey, StatTip>, where: string) {
  for (const key of SUMMED) {
    for (const g of (tips[key]?.groups ?? []).filter(g => g.title !== 'What it changes now')) {
      if (g.total?.value === 'None') continue;
      const target = said(g);
      expect(Math.abs(evaluate(g) - target), `${where} ${key} ${g.title}: ${JSON.stringify(g)}`).toBeLessThanOrEqual(0.011 + 0.006 * Math.abs(target));
    }
  }
}

describe('the stat breakdown', () => {
  it('the mockup gladiator adds up', () => {
    const tips = mockupTips();
    const howOf = (key: TipKey) => group(tips[key], 'How it adds up')!;
    const arenaOf = (key: TipKey) => group(tips[key], 'Arena and tournaments')!;
    // Health 300, Arena 306.
    expect([tips.health.total, tips.health.arenaTotal]).toEqual([300, 306]);
    expect(howOf('health').rows).toEqual([{ label: 'Base', value: '50' }, { label: 'Vitality 25 × 10', value: '+250' }]);
    expect(howOf('health').total).toEqual({ label: 'Total', value: '300' });
    expect(arenaOf('health').total).toEqual({ label: 'Total', value: '306 (306.25)' });
    // Damage 46 (45.71), Arena 47 (47.21); the multipliers in the order the game applies them (load efficiency, then the stance).
    expect(tips.damage.total).toBe(46);
    expect(tips.damage.exact).toBeCloseTo(45.71, 2);
    expect(tips.damage.arenaTotal).toBe(47);
    expect(howOf('damage').rows).toEqual([{ label: 'Sword (rare)', value: '15.6' }, { label: 'Forge upgrades +2', value: '+6' },
      { label: 'Strength 36.3 × 0.5', value: '+18.15' }, { label: 'Load 24 of 40, not overloaded', value: '× 1' },
      { label: 'Offensive stance', value: '× 1.15' }]);
    expect(howOf('damage').total).toEqual({ label: 'Total', value: '46 (45.71)' });
    expect(arenaOf('damage').rows.slice(0, 3)).toEqual([{ label: 'Sword at Arena strength (rare)', value: '16.9' },
      { label: 'Forge upgrades +2', value: '+6' }, { label: 'Strength 36.3 × 0.5 × 1 s swing', value: '+18.15' }]);
    expect(arenaOf('damage').total).toEqual({ label: 'Total', value: '47 (47.21)' });
    // Every 0.855 s: the card's 0.86 with the game's 855 ms in brackets.
    expect(tips.interval.total).toBe(855);
    expect(howOf('interval').total).toEqual({ label: 'Total', value: 'every 0.86 s (0.855 s)' });
    expect(group(tips.interval, 'Arena and tournaments')).toBeUndefined();
    // No bracket where the game's milliseconds read as the card's hundredths.
    const even = statTips({ classId: 'berserker', build: { ...MOCKUP, allocations: { ...MOCKUP.allocations, agility: 20 } }, rules: RULES_V4, own: false }).tips;
    expect(group(even.interval, 'How it adds up')!.total).toEqual({ label: 'Total', value: 'every 0.8 s' });
    // Armor 27.8, blocks 56%; Arena 18.8, 38%.
    expect(tips.armor.total).toBe(27.8);
    expect(howOf('armor').rows.map(row => row.value)).toEqual(['6', '6', '13.8', '2']);
    expect(howOf('armor').total).toEqual({ label: 'Total', value: '27.8 · blocks 56% (55.6%)' });
    expect(tips.armor.arenaTotal).toBe(18.77);
    expect(arenaOf('armor').rows).toEqual([{ label: 'Your armor', value: '27.8' }, { label: 'Sword guard', value: '+9.75' },
      { label: 'In the Arena armor counts', value: '× 0.5' }]);
    expect(arenaOf('armor').total).toEqual({ label: 'Total', value: '18.8 (18.77) · blocks 38% (37.54%)' });
    // Aim 76.5% before the target; Critical 4% (3.95%); Critical damage +63%.
    expect(tips.aim.total).toBeCloseTo(0.765, 10);
    expect(howOf('aim').total).toEqual({ label: 'Total', value: '76.5% before the target' });
    expect(tips.critical.total).toBeCloseTo(0.0395, 10);
    expect(howOf('critical').total).toEqual({ label: 'Total', value: '4% (3.95%)' });
    expect(howOf('criticalDamage').total).toEqual({ label: 'Total', value: '+63%' });
    // Max stamina 120; Load 24 / 40.
    expect(tips.stamina.total).toBe(120);
    expect(howOf('stamina').total).toEqual({ label: 'Total', value: '120' });
    expect(tips.load.total).toBe(24);
    expect(howOf('load').total).toEqual({ label: 'Total', value: '24 / 40' });
    // An attribute: base, points, the class ×, total; what it changes now.
    expect(tips.strength.heading).toBe('Strength');
    expect(tips.strength.line).toBe('Hits harder: every point adds damage.');
    expect(howOf('strength').rows).toEqual([{ label: 'Base', value: '5' }, { label: 'Your points', value: '+28' }, { label: 'Berserker class', value: '× 1.1' }]);
    expect(howOf('strength').total).toEqual({ label: 'Effective value (class × 1.1)', value: '36.3' });
    expect(group(tips.strength, 'What it changes now')!.rows).toEqual([{ label: 'Damage: +0.5 each', value: '+18.15' },
      { label: 'Arena damage: +0.5 each per second of swing', value: '+18.15' }]);
    expect(group(tips.agility, 'What it changes now')!.rows).toEqual([{ label: 'Attack speed: 1% faster each', value: '17% faster' },
      { label: 'Enemies’ aim at you: −0.3% each', value: '−5.1%' }]);
    // The lines are the mockup's words.
    expect(Object.fromEntries(SUMMED.map(key => [key, tips[key].line]))).toEqual({
      strength: 'Hits harder: every point adds damage.', agility: 'Attacks faster, and enemies hit you less often.', vitality: 'More health.',
      endurance: 'More stamina, and you can carry more gear.', precision: 'Hits more often and lands more critical hits.',
      health: 'How much damage you can take before you fall.', damage: 'A normal hit, before the target’s armor.', interval: 'How often you swing.',
      armor: 'Blocks part of every hit: 2% for each point, at most 70%.', aim: 'Your chance to hit. It depends on the target, so the stat shows —.',
      critical: 'The share of hits that land as critical hits.', criticalDamage: 'How much harder a critical hit lands.',
      stamina: 'Activities cost stamina; it comes back with rest.', load: 'The weight of what you wear. Over the limit you hit softer and slower.',
    });
    // The card beside it says the same numbers.
    const stats = cardStats('berserker', MOCKUP, RULES_V4)!;
    expect(statRows(stats)).toEqual([['Health', '300', 'Arena 306'], ['Damage', '46', 'Arena 47'], ['Attack speed', 'every 0.86 s'],
      ['Armor', '27.8 · blocks 56%', 'Arena 18.8 · blocks 38%'], ['Aim', '—'], ['Critical', '4% of hits'], ['Critical damage', '+63%']]);
  });

  it('one more point', () => {
    const more = onePointMore({ classId: 'berserker', build: MOCKUP, rules: RULES_V4 });
    expect(more.strength).toEqual([{ label: 'Damage', value: '45.71 → 46.34' }, { label: 'Arena damage', value: '47.21 → 47.84' }]);
    expect(more.agility).toEqual([{ label: 'Attack speed', value: 'every 0.855 s → 0.847 s' }]);
    expect(more.vitality).toEqual([{ label: 'Health', value: '300 → 310' }, { label: 'Arena health', value: '306 → 311' }]);
    expect(more.endurance).toEqual([{ label: 'Max stamina', value: '120 → 122' }, { label: 'Load limit', value: '40 → 42' }]);
    expect(more.precision).toEqual([{ label: 'Aim', value: '76.5% → 77%' }, { label: 'Critical', value: '3.95% → 4.1%' },
      { label: 'Critical damage', value: '+63% → +64%' }]);
  });

  it('the parts make the total', () => {
    const classes: ClassId[] = ['berserker', 'guardian', 'duelist'];
    const stances: Stance[] = ['offensive', 'balanced', 'defensive'];
    const points: Attributes[] = [{ strength: 28, agility: 12, vitality: 20, endurance: 10, precision: 8 },
      { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }, { strength: 60, agility: 15, vitality: 40, endurance: 0, precision: 35 },
      { strength: 3, agility: 7, vitality: 11, endurance: 2, precision: 5 }, { strength: 10, agility: 50, vitality: 25, endurance: 30, precision: 60 }];
    const items = Object.values(CATALOG_V2.items);
    const weapons = items.filter(item => item.slot === 'weapon').map(item => item.id);
    const armour = items.filter(item => item.slot !== 'weapon').map(item => item.id);
    const pieceOf = (slot: EquipmentSlot, i: number) => { const ids = armour.filter(id => CATALOG_V2.items[id].slot === slot); return ids[(i * 7) % ids.length]; };
    let checked = 0;
    for (const rules of [RULES_V4, RULES_V3, RULES_V2] as Rules[]) {
      [...weapons, ...armour].forEach((id, i) => {
        const classId = classes[i % 3], stance = stances[Math.floor(i / 3) % 3];
        const entry = CATALOG_V2.items[id];
        const weaponId = entry.slot === 'weapon' ? id : weapons[(i * 5) % weapons.length];
        const twoHanded = CATALOG_V2.items[weaponId].hands === 2;
        const ids: Record<EquipmentSlot, string | null> = { weapon: weaponId, offHand: twoHanded ? null : pieceOf('offHand', i), head: pieceOf('head', i),
          body: pieceOf('body', i), feet: pieceOf('feet', i) };
        if (entry.slot !== 'weapon') ids[entry.slot] = id;
        if (twoHanded) ids.offHand = null;
        const allocations = points[i % points.length];
        const build: PublicBuild = { stance, allocations, equipment: Object.fromEntries(Object.entries(ids).map(([slot, gid]) =>
          [slot, gid && gear(gid, slot === 'weapon' ? i % 4 : undefined)])) as PublicBuild['equipment'] };
        const where = `${rules.version} ${classId} ${stance} ${id}`;
        const stats = cardStats(classId, build, rules)!;
        const { tips, arena } = statTips({ classId, build, rules, own: true });
        expect(arena, where).toBe(stats.arenaShown);
        expect([tips.health.total, tips.health.arenaTotal], where).toEqual([stats.health, stats.arenaHealth]);
        expect([tips.damage.total, tips.damage.arenaTotal], where).toEqual([stats.hit, stats.arenaHit]);
        expect([tips.interval.total, tips.interval.arenaTotal], where).toEqual([stats.intervalMs, stats.arenaIntervalMs]);
        expect([tips.armor.total, tips.armor.arenaTotal], where).toEqual([stats.armor, stats.arenaArmor]);
        expect([tips.critical.total, tips.criticalDamage.total, tips.load.total], where).toEqual([stats.critical, stats.criticalDamage, stats.load]);
        const card = cardRules(rules), snapshot = cardSnapshot(classId, build, card);
        const derived = deriveStats(snapshot, card), arenaFighter = makeFighter(snapshot, 'arena', card);
        expect(tips.stamina.total, where).toBe(derived.maxStamina);
        expect(tips.aim.total, where).toBe(hitProbability(derived.attributes.precision, 0, card));
        expect(tips.aim.arenaTotal, where).toBe(hitProbability(arenaFighter.attributes.precision + (arenaFighter.arenaHitBonus ?? 0) / card.combat.hitPrecision, 0, card));
        for (const key of ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const) {
          expect([tips[key].total, tips[key].arenaTotal], `${where} ${key}`).toEqual([derived.attributes[key], arenaFighter.attributes[key]]);
        }
        // The heading figures: a rounded total says the card's own text first.
        const [health, damage, speed, armor] = statRows(stats);
        expect(group(tips.health, 'How it adds up')!.total!.value.startsWith(health[1]), where).toBe(true);
        expect(group(tips.damage, 'How it adds up')!.total!.value.startsWith(damage[1]), where).toBe(true);
        expect(group(tips.interval, 'How it adds up')!.total!.value.startsWith(speed[1]), where).toBe(true);
        expect(group(tips.armor, 'How it adds up')!.total!.value.replace(/ \([\d.%]+\)/g, ''), where).toBe(armor[1]);
        // An Arena group shows exactly where the card shows an Arena line.
        for (const [index, key] of [[0, 'health'], [1, 'damage'], [2, 'interval'], [3, 'armor']] as const) {
          expect(Boolean(group(tips[key], 'Arena and tournaments')), `${where} ${key}`).toBe(statRows(stats)[index].length === 3);
        }
        expectRowsMakeTheTotal(tips, where);
        // The planner's After column for the same build says the same totals.
        const owner = structuredClone(ownerFixture) as OwnerState;
        owner.inventory = Object.entries(ids).filter(([, gid]) => gid).map(([slot, gid]) => ({ ...itemFixture(CATALOG_V2.items[gid!]), id: `own-${slot}`,
          catalogVersion: versionOf(gid!), ...(slot === 'weapon' && i % 4 ? { upgrade: i % 4 } : {}) }));
        const equipment = Object.fromEntries(Object.entries(ids).map(([slot, gid]) => [slot, gid ? `own-${slot}` : null])) as BuildInput['equipment'];
        owner.currentBuild = { ...owner.currentBuild, classId, stance, allocations: { ...allocations }, equipment };
        const rows = liveStatRows(owner, { classId, stance, allocation: { ...allocations }, equipment }, rules)!;
        const after = (key: string) => rows.find(row => row.key === key)?.after;
        expect(Number(after('health')), where).toBe(tips.health.total);
        expect(Number(after('damage')), where).toBe(tips.damage.total);
        // The same build before and after: the planner's own `pairText` of each tip total.
        const same = (value: number, places: number) => pairText(value, value, places)[1];
        expect(after('speed'), where).toBe(`${same(tips.interval.total / 1000, 2)} s`);
        expect(after('armor'), where).toBe(tips.armor.total === 0 ? 'None' : same(tips.armor.total, 2));
        expect(after('critical'), where).toBe(`${same(tips.critical.total * 100, 1)}%`);
        expect(Number(after('maxStamina')), where).toBe(tips.stamina.total);
        expect(after('load'), where).toBe(group(tips.load, 'How it adds up')!.total!.value);
        if (card.version !== 'v1') {
          expect(Number(after('arenaHealth')), where).toBe(tips.health.arenaTotal);
          expect(Number(after('arenaDamage')), where).toBe(tips.damage.arenaTotal);
          expect(after('arenaSpeed'), where).toBe(`${same(tips.interval.arenaTotal! / 1000, 2)} s`);
          expect(parseFloat(after('arenaArmor')!), where).toBe(Math.round(tips.armor.arenaTotal! * 100) / 100);
          expect(after('criticalDamage'), where).toBe(`+${same((tips.criticalDamage.total - 1) * 100, 1)}%`);
        }
        checked++;
      });
    }
    expect(checked).toBe(3 * Object.keys(CATALOG_V2.items).length);
  });

  it('an overloaded gladiator shows the efficiency factor and still adds up', () => {
    const heavy: PublicBuild = { stance: 'offensive', allocations: { strength: 20, agility: 10, vitality: 10, endurance: 0, precision: 5 },
      equipment: { weapon: gear('axe:10:common'), offHand: gear('round-shield:10:common'), head: gear('iron-helmet:10:common'),
        body: gear('heavy-armor:10:common'), feet: gear('heavy-boots:10:common') } };
    for (const classId of ['berserker', 'guardian', 'duelist'] as ClassId[]) {
      for (const stance of ['offensive', 'balanced', 'defensive'] as Stance[]) {
        const build = { ...heavy, stance };
        const stats = cardStats(classId, build, RULES_V4)!;
        expect(stats.efficiency).toBeLessThan(1);
        const { tips } = statTips({ classId, build, rules: RULES_V4, own: false });
        const efficiency = String(Math.round(stats.efficiency * 1000) / 1000);
        for (const title of ['How it adds up', 'Arena and tournaments'] as const) {
          const damage = group(tips.damage, title)!.rows;
          const stanceAt = damage.findIndex(row => row.label.endsWith(' stance'));
          const loadAt = damage.findIndex(row => row.label.startsWith('Load '));
          expect(stanceAt, `${classId} ${stance} ${title}`).toBeGreaterThanOrEqual(0);
          // The game multiplies the load efficiency before the stance (makeFighter, then cardStats' hit).
          expect(loadAt, `${classId} ${stance} ${title}`).toBe(stanceAt - 1);
          expect(damage[loadAt].label).toMatch(/overloaded$/);
          expect(damage[loadAt].label).not.toMatch(/not overloaded/);
        }
        expect(group(tips.damage, 'How it adds up')!.rows.find(row => row.label.startsWith('Load '))!.value).toBe(`× ${efficiency}`);
        const interval = group(tips.interval, 'How it adds up')!.rows;
        const agilityAt = interval.findIndex(row => row.label.startsWith('Agility'));
        expect(interval[agilityAt + 1]).toEqual({ label: `Load 29 of ${stats.capacity}: slower`, value: `÷ ${efficiency}` });
        expect([tips.damage.total, tips.damage.arenaTotal, tips.interval.total, tips.interval.arenaTotal])
          .toEqual([stats.hit, stats.arenaHit, stats.intervalMs, stats.arenaIntervalMs]);
        expect(group(tips.load, 'What it changes now')!.rows.at(-1)!.value).toBe(`${Math.round(stats.efficiency * 100)}%`);
        expectRowsMakeTheTotal(tips, `${classId} ${stance}`);
      }
    }
  });

  it('notes show only when true', () => {
    const tips = mockupTips();
    expect(tips.strength.notes).toEqual(['No gear or title gives Strength today.']);
    expect(tips.precision.notes).toEqual(['No gear or title gives Precision today.']);
    expect(tips.damage.notes).toContain('Titles and potions don’t change Damage.');
    expect(tips.health.notes).toEqual(['A health potion heals 40% (120, Arena 122) when you drop below your potion setting.']);
    // A visitor's card: no potion note.
    expect(mockupTips(false).health.notes).toEqual([]);
    // A gear bonus to Precision: a row for it, and no Precision note.
    const helmet = { ...gear('iron-helmet:10:common') };
    helmet.stats = { ...helmet.stats, attributes: { ...helmet.stats.attributes, precision: 2 } };
    const withBonus: PublicBuild = { ...MOCKUP, equipment: { ...MOCKUP.equipment, head: helmet } };
    const bonus = statTips({ classId: 'berserker', build: withBonus, rules: RULES_V4, own: true }).tips;
    expect(bonus.precision.notes).toEqual([]);
    expect(group(bonus.precision, 'How it adds up')!.rows).toEqual([{ label: 'Base', value: '5' }, { label: 'Your points', value: '+8' },
      { label: 'Iron helmet', value: '+2' }]);
    expect(bonus.precision.total).toBe(15);
    expect(bonus.strength.notes).toEqual(['No gear or title gives Strength today.']);
    // Titles give no stats: a worn title changes nothing.
    expect(statTips({ classId: 'berserker', build: MOCKUP, rules: RULES_V4, own: true, titles: ['founder', 'lion'] }).tips).toEqual(tips);
    // Before 2.0 there is no health potion in a fight.
    expect(statTips({ classId: 'berserker', build: MOCKUP, rules: RULES_V2, own: true }).tips.health.notes).toEqual([]);
  });

  it('the words come from the rules', () => {
    expect(mockupTips().armor.line).toBe('Blocks part of every hit: 2% for each point, at most 70%.');
    const changed = { ...RULES_V4, combat: { ...RULES_V4.combat, armorReductionPerPoint: 0.03, maximumArmorReduction: 0.6, strengthDamage: 0.6 } } as Rules;
    const tips = statTips({ classId: 'berserker', build: MOCKUP, rules: changed, own: false }).tips;
    expect(tips.armor.line).toBe('Blocks part of every hit: 3% for each point, at most 60%.');
    expect(group(tips.armor, 'How it adds up')!.total!.value).toBe('27.8 · blocks 60%');
    expect(group(tips.strength, 'What it changes now')!.rows[0]).toEqual({ label: 'Damage: +0.6 each', value: '+21.78' });
    expect(group(tips.damage, 'How it adds up')!.rows[2]).toEqual({ label: 'Strength 36.3 × 0.6', value: '+21.78' });
  });

  it('every v2 catalog item projects in the Arena', () => {
    const throwing: string[] = [];
    for (const entry of Object.values(CATALOG_V2.items)) {
      const item: ItemInstance = { ...itemFixture(entry), catalogVersion: versionOf(entry.id) };
      try { arenaTier10Item(item); } catch { throwing.push(entry.id); }
      // The whole Arena fighter too: the piece worn alone in its slot.
      const build: PublicBuild = { stance: 'balanced', allocations: { strength: 1, agility: 1, vitality: 1, endurance: 1, precision: 1 },
        equipment: { ...NONE, [entry.slot]: gear(entry.id) } };
      if (!cardStats('guardian', build, RULES_V4)!.arenaShown && !throwing.includes(entry.id)) throwing.push(entry.id);
    }
    expect(throwing).toEqual([]);
  });

  it('a failing Arena part hides only the Arena group', () => {
    // A level 10 Heavy armor published as a v2 piece has no v2 catalog row: the Arena projection refuses it, the trip does not.
    const broken: PublicBuild = { ...MOCKUP, equipment: { ...MOCKUP.equipment, body: { ...gear('heavy-armor:10:uncommon'), catalogVersion: 'v2' } } };
    expect(() => makeFighter(cardSnapshot('berserker', broken, RULES_V4), 'arena', RULES_V4)).toThrow('Unsupported Arena equipment');
    const stats = cardStats('berserker', broken, RULES_V4);
    expect(stats).not.toBeNull();
    expect(stats!.arenaShown).toBe(false);
    expect(statRows(stats!)).toEqual([['Health', '300'], ['Damage', '46'], ['Attack speed', 'every 0.86 s'], ['Armor', '27.8 · blocks 56%'],
      ['Aim', '—'], ['Critical', '4% of hits'], ['Critical damage', '+63%']]);
    const { tips, arena } = statTips({ classId: 'berserker', build: broken, rules: RULES_V4, own: true });
    expect(arena).toBe(false);
    for (const tip of Object.values(tips)) {
      expect(tip.groups.map(g => g.title), tip.key).not.toContain('Arena and tournaments');
      expect(tip.arenaTotal, tip.key).toBeNull();
    }
    expect(tips.damage.total).toBe(46);
    expect(tips.health.notes).toEqual(['A health potion heals 40% (120) when you drop below your potion setting.']);
    expect(onePointMore({ classId: 'berserker', build: broken, rules: RULES_V4 }).vitality).toEqual([{ label: 'Health', value: '300 → 310' }]);
    expect(cardStats('berserker', MOCKUP, RULES_V4)!.arenaShown).toBe(true);
  });

  it('two same-name items with different stats get their own tips', () => {
    const plain: ItemInstance = { ...itemFixture(CATALOG_V1.items['sword:10:common']), id: 'sword-a' };
    const forged: ItemInstance = { ...itemFixture(CATALOG_V1.items['sword:10:rare']), id: 'sword-b', upgrade: 2 };
    const [a, b] = [itemTips(plain, RULES_V4), itemTips(forged, RULES_V4)];
    expect([a.Damage!.total, b.Damage!.total]).toEqual([12, 21.6]);
    expect(group(a.Damage!, 'How it adds up')!.rows).toEqual([{ label: 'Sword, level 10 (common)', value: '12' }]);
    expect(group(b.Damage!, 'How it adds up')!.rows).toEqual([{ label: 'Sword, level 10 (common)', value: '12' }, { label: 'Rare', value: '× 1.3' },
      { label: 'Forge upgrades +2', value: '+6' }]);
    expect([a.Damage!.arenaTotal, b.Damage!.arenaTotal]).toEqual([13, 22.9]);
    expect(group(b.Damage!, 'Arena and tournaments')!.total).toEqual({ label: 'Total', value: '22.9' });
    expect(a.Damage).not.toEqual(b.Damage);
    // Each total is the item card's own line.
    for (const item of [plain, forged]) {
      const tips = itemTips(item, RULES_V4);
      const lines = Object.fromEntries(itemStatLines(item, RULES_V4)), arena = Object.fromEntries(arenaWeaponLines(item, RULES_V4)!);
      for (const label of ['Damage', 'Attack interval', 'Armor', 'Weight'] as const) {
        if (lines[label]) expect(group(tips[label]!, 'How it adds up')!.total!.value, label).toBe(lines[label]);
      }
      expect(group(tips.Damage!, 'Arena and tournaments')!.total!.value).toBe(arena.Damage);
      expect(group(tips.Guard!, 'How it adds up')!.total!.value).toBe(arena.Guard);
      expect(group(tips.Aim!, 'How it adds up')!.total!.value).toBe(arena.Aim);
      expectRowsMakeTheTotal({ damage: tips.Damage!, armor: tips.Guard! } as Record<TipKey, StatTip>, item.id);
    }
    expect(Object.keys(itemTips(plain, RULES_V4)).sort()).toEqual(['Aim', 'Attack interval', 'Damage', 'Guard', 'Weight']);
    // An armor piece: its rarity and, in the Arena, its level 10 counterpart counted half.
    const coat: ItemInstance = { ...itemFixture(CATALOG_V2.items['ford-coat:15:rare']), catalogVersion: 'v2' };
    const armor = itemTips(coat, RULES_V4).Armor!;
    expect(armor.total).toBe(CATALOG_V2.items['ford-coat:15:rare'].stats.armor);
    expect(group(armor, 'How it adds up')!.rows).toEqual([{ label: 'Ford Coat, level 15 (common)', value: '8' }, { label: 'Rare', value: '× 1.3' }]);
    expect(armor.arenaTotal).toBe(Math.round(CATALOG_V1.items['light-armor:10:rare'].stats.armor * RULES_V4.arenaArmorFactor * 100) / 100);
    // An attribute bonus name opens that attribute's tip.
    const ringed: ItemInstance = { ...plain, stats: { ...plain.stats, attributes: { ...plain.stats.attributes, strength: 2 } } };
    expect(itemTips(ringed, RULES_V4).Strength).toMatchObject({ key: 'strength', heading: 'Strength', line: 'Hits harder: every point adds damage.', total: 2 });
    expect(itemTips({ catalogId: 'health-potion', stats: plain.stats }, RULES_V4)).toEqual({});
  });
});

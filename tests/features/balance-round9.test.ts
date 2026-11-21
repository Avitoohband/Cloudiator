import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, type ArmorKit } from '../../scripts/balance/proposal.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';
import { ARMOR_DUNGEONS, armorBoss, measureArmorDungeonScenario } from '../../scripts/balance/round-seven-dungeons.ts';
import { medianHumanKit, humanEntryArmor, measureRound9Scenario, chooseRound9Variant, closestRound9ForDungeon,
  type Round9Trial } from '../../scripts/balance/round-nine-dungeons.ts';

const scenarios = dungeonScenarios(), dungeon = CATALOG_V1.dungeons['wolf-den'];
const summary = { recipe: { kit: 'medium' as const, stance: 'offensive' as const, damageFactor: 1.12, healthFactor: .99 },
  soloMedian: .1, pairMedian: .16, fullMedian: .25, requiredMedian: .25, worstReplacement: -.02, replacementComparisons: 486, bossTimeouts: 0 };
const trial = (variant: Round9Trial['variant'], id: Round9Trial['dungeon'] = 'wolf-den'): Round9Trial =>
  ({ variant, dungeon: id, summary, shapePass: true, lengthPass: true, unchangedFullCells: 108 });

describe('round9 armor mechanisms', () => {
  it('maps the human median weight to a shop kit, rounding half ranks upward', () => {
    expect(medianHumanKit(['light'])).toBe('light');
    expect(medianHumanKit(['heavy'])).toBe('heavy');
    expect(medianHumanKit(['light', 'heavy'])).toBe('medium');
    expect(medianHumanKit(['light', 'medium'])).toBe('medium');
    expect(medianHumanKit(['medium', 'heavy'])).toBe('heavy');
    expect(medianHumanKit(['heavy', 'light', 'medium'])).toBe('medium');
    expect(() => medianHumanKit([])).toThrow(RangeError);
    expect(() => medianHumanKit(['unknown'] as unknown as ArmorKit[])).toThrow(RangeError);
  });

  it('excludes helper armor and caps each human armor value at35 for M2', () => {
    const party = [{ role: 'gladiator', snapshot: { armor: 7 } }, { role: 'hireling', snapshot: { armor: 100 } }, { role: 'bot', snapshot: { armor: 100 } }] as const;
    expect(humanEntryArmor(party)).toBe(7);
    expect(humanEntryArmor([{ role: 'gladiator', snapshot: { armor: 100 } }, { role: 'gladiator', snapshot: { armor: 7 } }, party[1]])).toBe(21);
    expect(() => humanEntryArmor([party[1], party[1], party[1]])).toThrow(RangeError);
    expect(() => humanEntryArmor([{ role: 'gladiator', snapshot: { armor: NaN } }, party[1], party[1]])).toThrow(RangeError);
  });

  it('gives helpers each solo human kit and the medium kit in a light/heavy pair for M1', () => {
    for (const kit of ['light', 'medium', 'heavy'] as const) {
      const s = scenarios.find(row => row.classes.length === 1 && row.kit === kit)!;
      const row = measureRound9Scenario(dungeon, s, 'M1', 2);
      expect(row.helperKit).toBe(kit);
      expect(row.party.map(unit => unit.snapshot.armor)).toEqual([row.party[0].snapshot.armor, row.party[0].snapshot.armor, row.party[0].snapshot.armor]);
    }
    const mixed = scenarios.find(row => row.classes.length === 2 && row.kit === 'mixed')!;
    const row = measureRound9Scenario(dungeon, mixed, 'M1', 2);
    expect(row.helperKit).toBe('medium');
    expect(row.party[2].snapshot.armor).toBe(9);
    expect(row.averageBossArmor).toBe(10);
  });

  it('freezes the M2 boss from humans alone even when the helper kit changes', () => {
    const scenario = scenarios.find(row => row.classes.length === 1 && row.kit === 'heavy')!;
    const light = measureRound9Scenario(dungeon, scenario, 'M2', 2, { ...summary.recipe, kit: 'light' });
    const heavy = measureRound9Scenario(dungeon, scenario, 'M2', 2, { ...summary.recipe, kit: 'heavy' });
    expect(light.party[1].snapshot.armor).not.toBe(heavy.party[1].snapshot.armor);
    expect(light.averageBossArmor).toBe(14);
    expect(light.boss).toEqual(heavy.boss);
    expect(light.boss).toEqual(armorBoss(dungeon, 14, ARMOR_DUNGEONS['wolf-den']));
    expect(light.boss).toEqual({ maxHp: 1400, damage: 16 });
  });

  it('applies both mechanisms together and leaves every full-party fight unchanged', () => {
    const solo = scenarios[0];
    const m1 = measureRound9Scenario(dungeon, solo, 'M1', 2), both = measureRound9Scenario(dungeon, solo, 'M1+M2', 2);
    expect(both.helperKit).toBe(solo.armor[0]);
    expect(both.outcomes).toBe(m1.outcomes);
    for (const d of Object.values(CATALOG_V1.dungeons)) for (const s of scenarios.filter(row => row.classes.length === 3)) {
      const old = measureArmorDungeonScenario(d, PROPOSED, s, 2);
      for (const variant of ['M1', 'M2', 'M1+M2'] as const) {
        const row = measureRound9Scenario(d, s, variant, 2);
        expect(row.outcomes).toBe(old.outcomes);
        expect(row.freshOutcomes).toBe(old.freshOutcomes);
        expect(row.party).toEqual(old.party);
        expect(row.boss).toEqual(old.boss);
      }
    }
  }, 15_000); // This bounded matrix takes >5s under the full suite's CPU contention.

  it('picks the simplest globally passing variant and refuses incomplete or failed tables', () => {
    const all = Object.values(CATALOG_V1.dungeons).flatMap(d => [trial('M1', d.id), trial('M2', d.id), trial('M1+M2', d.id)]);
    expect(chooseRound9Variant(all)).toBe('M2');
    expect(chooseRound9Variant(all.filter(row => row.variant !== 'M2'))).toBe('M1');
    expect(chooseRound9Variant(all.map(row => ({ ...row, summary: { ...row.summary, worstReplacement: -.031 } })))).toBeNull();
    expect(chooseRound9Variant([trial('M1'), trial('M1'), trial('M1')])).toBeNull();
    expect(chooseRound9Variant(all.map(row => ({ ...row, shapePass: false })))).toBeNull();
    expect(chooseRound9Variant(all.map(row => ({ ...row, lengthPass: false })))).toBeNull();
    expect(chooseRound9Variant([])).toBeNull();
  });

  it('ranks a closest failure by maximum then summed misses while retaining hard constraints', () => {
    const m1 = { ...trial('M1'), summary: { ...summary, soloMedian: .15 } };
    const m2 = { ...trial('M2'), summary: { ...summary, worstReplacement: -.07 } };
    expect(closestRound9ForDungeon([m2, m1])).toBe(m1);
    expect(closestRound9ForDungeon([{ ...trial('M2'), shapePass: false }, m2])).toBe(m2);
    expect(closestRound9ForDungeon([trial('M1'), trial('M2')])?.variant).toBe('M2');
    expect(closestRound9ForDungeon([])).toBeNull();
  });

  it('retains every variant and blocks reward adoption when no global variant passes', () => {
    const report = JSON.parse(readFileSync('docs/balance/2026-11-17-round-8.json', 'utf8'));
    const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
    const round9 = report.round9;
    expect(round9).toBeDefined();
    expect(round9.baseCommit).toBe('f44edb4584b94595a64aa6f83e6c680a34e2503e');
    expect(round9.variants).toHaveLength(3);
    const trials: Round9Trial[] = round9.variants.flatMap((variant: { results: Round9Trial[] }) => variant.results);
    expect(round9.selectedVariant).toBe(chooseRound9Variant(trials));
    for (const variant of round9.variants) {
      expect(variant.results).toHaveLength(3);
      expect(variant.results.reduce((n: number, row: Round9Trial) => n + row.summary.replacementComparisons, 0)).toBe(1458);
      for (const result of variant.results) {
        expect(result.cells).toHaveLength(243);
        expect(result.cells.every((row: { fights: number }) => row.fights === 2000)).toBe(true);
        expect(result.unchangedFullCells).toBe(108);
        expect(result.shapePass).toBe(true);
        expect(result.lengthPass).toBe(true);
      }
    }
    expect(round9.selectedVariant).toBeNull();
    expect(round9.rewards.status).toBe('blocked');
    expect(round9.rewards.recommended).toBeNull();
    expect(round9.rewards.expectedPay).toBeNull();
    expect(proposal.round9.selectedVariant).toBeNull();
    for (const closest of round9.closest) expect(closest.variant).toBe(closestRound9ForDungeon(trials.filter(row => row.dungeon === closest.dungeon))?.variant);
  });
});

import { describe, expect, it } from 'vitest';
import { parseCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { roundedDamage } from '../../supabase/functions/_shared/domain/combat.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { groupDungeon } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { bossGearRarity, HARD_RARITY_LIFT } from '../../supabase/functions/_shared/domain/hard-mode.ts';
import { simulatePveExpeditionFight } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { BattleInput, FighterSnapshot } from '../../supabase/functions/_shared/domain/types.ts';
import { makeCases } from '../../scripts/balance/class-coverage.ts';
import { preparedCells } from '../../scripts/balance/hard-mode.ts';

const operationId = '11111111-1111-4111-8111-111111111111';
const fixtures = makeCases();

describe('Hard mode', () => {
  it('allows Hard on dated Deep and dungeon entry commands only', () => {
    const deep = { kind: 'plan-deep', operationId, slotIndex: 1, depth: 15, difficulty: 'hard' };
    const party = { kind: 'create-dungeon-party', operationId, slotIndex: 1, dungeonId: 'wolf-den',
      targetGladiatorId: operationId, difficulty: 'hard' };
    const schedule = { kind: 'edit-schedule', operationId, expectedVersion: 1, phase: 'afternoon',
      choice: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', difficulty: 'hard' } };
    expect(parseCommand(deep)).toEqual(deep);
    expect(parseCommand(party)).toEqual(party);
    expect(parseCommand(schedule)).toEqual(schedule);
    expect(parseCommand({ ...deep, difficulty: 'normal' })).toBeNull();
    expect(parseCommand({ kind: 'cancel-deep', operationId, slotIndex: 1, difficulty: 'hard' })).toBeNull();
    expect(parseCommand({ ...party, dungeonId: 'wolf-den', dungeonMode: 'challenge' })).toBeNull();
  });

  it('keeps the dungeon difficulty in run identities and assignments', () => {
    const kit = fixtures.find(cell => cell.kind === 'deep' && cell.level === 30)!;
    if (kit.kind !== 'deep') throw new Error('Missing Deep kit');
    const input = { kind: 'dungeon-grouping', dungeonId: 'siltgate-cistern', slotIndex: 1, rulesVersion: 'v4',
      entrants: [{ gladiatorId: 'fighter', activityId: 'activity', name: 'Fighter', level: 30, build: kit.input.build }] } as const;
    const normal = groupDungeon(input, 'hard-group-test', RULES_V4);
    const hard = groupDungeon({ ...input, difficulty: 'hard' }, 'hard-group-test', RULES_V4);
    const fallback = groupDungeon({ ...input, difficulty: 'hard', dungeonMode: 'challenge' }, 'hard-group-test', RULES_V4);
    expect(normal.runs[0]).toMatchObject({ runId: 'dungeon:1:siltgate-cistern:1' });
    expect(normal.runs[0]).not.toHaveProperty('difficulty');
    expect(hard.runs[0]).toMatchObject({ runId: 'dungeon:1:siltgate-cistern:hard:1', difficulty: 'hard' });
    expect(fallback.runs[0]).toMatchObject({ difficulty: 'hard', dungeonMode: 'standard', challengeFallback: true });
  });

  it('preserves earlier Deep fights and taxes the last fight on Hard', () => {
    const kit = fixtures.find(cell => cell.kind === 'deep' && cell.level === 15 && cell.cohort === 'mixed')!;
    if (kit.kind !== 'deep') throw new Error('Missing Deep kit');
    const normal = planExpedition(kit.input, 'hard-deep-test', RULES_V4);
    const hardInput = { ...kit.input, choice: { kind: 'deep', depth: 15, difficulty: 'hard' } } as const;
    const pressure = { health: 1.10, interval: 1 };
    const hard = planExpedition(hardInput, 'hard-deep-test', RULES_V4, pressure);
    expect(hard).toEqual(planExpedition(hardInput, 'hard-deep-test', RULES_V4, pressure));
    expect(hard).toMatchObject({ difficulty: 'hard' });
    expect(normal).not.toHaveProperty('difficulty');
    expect(hard.encounters.slice(0, -1)).toEqual(normal.encounters.slice(0, -1));
    expect(hard.encounters.at(-1)!.battleLog.participants[1].maxHealth)
      .toBeGreaterThan(normal.encounters.at(-1)!.battleLog.participants[1].maxHealth);
  });

  it('raises Hard Deep boss damage and action rate at elapsed fight-time steps', () => {
    const snapshot: FighterSnapshot = {
      rulesVersion: 'v4', classId: null, stance: 'balanced',
      attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
      maxHealth: 10_000, armor: 0, weaponDamage: 100, baseDamage: 100, attackIntervalMs: 1000,
      efficiency: 1, equipmentSilhouettes: [], arenaHitBonus: 0,
    };
    const fight: BattleInput = { battleId: 'rage-clock', rulesVersion: 'v4', rules: RULES_V4, fighters: [
      { id: 'guard', gladiatorId: 'guard', name: 'Guard', snapshot: { ...snapshot, attackIntervalMs: 121_000 } },
      { id: 'boss', gladiatorId: null, name: 'Boss', snapshot },
    ] };
    const rage = { afterMs: 2000, everyMs: 500, damageStep: .5, intervalStep: 2, maxSteps: 2 };
    const hard = { deepBoostEvery: 3, rage };
    const baseline = simulatePveExpeditionFight(fight, 'rage-clock', {}, undefined, 'deep-final');
    const escalated = simulatePveExpeditionFight(fight, 'rage-clock', {}, undefined, 'deep-final', hard);
    expect(escalated.events.filter(event => event.elapsedMs < 2000)).toEqual(baseline.events.filter(event => event.elapsedMs < 2000));
    const attacks = escalated.events.flatMap(event => event.kind === 'attack' ? [event] : []);
    expect(attacks.slice(0, 7).map(event => event.elapsedMs)).toEqual([1000, 2000, 2333, 2666, 2916, 3166, 3416]);
    const hits = attacks.filter(event => event.hit);
    expect(hits.some(hit => hit.elapsedMs >= 2000 && hit.elapsedMs < 2500)).toBe(true);
    expect(hits.some(hit => hit.elapsedMs >= 2500)).toBe(true);
    for (const hit of hits) {
      const factor = hit.elapsedMs < 2000 ? 1 : hit.elapsedMs < 2500 ? 1.5 : 2;
      expect(hit.damage).toBe(roundedDamage(snapshot, snapshot, RULES_V4, hit.critical, factor));
    }
  });

  it('limits rage to the Hard Deep final boss and caps each hit at 30% Health', () => {
    const kit = fixtures.find(cell => cell.kind === 'deep' && cell.level === 15 && cell.cohort === 'mixed')!;
    if (kit.kind !== 'deep') throw new Error('Missing Deep kit');
    const seed = 'hard-deep-test';
    const pressure = { health: 1.10, interval: 1 };
    const escalated = { ...pressure, rage: { afterMs: 3000, everyMs: 2000, damageStep: 20, intervalStep: .5, maxSteps: 2 } };
    const input = { ...kit.input, choice: { kind: 'deep', depth: 15, difficulty: 'hard' } } as const;
    const plainHard = planExpedition(input, seed, RULES_V4, pressure);
    const ragingHard = planExpedition(input, seed, RULES_V4, escalated);
    expect(ragingHard).toEqual(planExpedition(input, seed, RULES_V4, escalated));
    expect(planExpedition(kit.input, seed, RULES_V4, escalated)).toEqual(planExpedition(kit.input, seed, RULES_V4));
    expect(ragingHard.encounters.slice(0, 3)).toEqual(plainHard.encounters.slice(0, 3));
    const finale = ragingHard.encounters[3].battleLog;
    const plainFinale = plainHard.encounters[3].battleLog;
    expect(finale.events.filter(event => event.elapsedMs < 3000)).toEqual(plainFinale.events.filter(event => event.elapsedMs < 3000));
    expect(finale.events).not.toEqual(plainFinale.events);
    const [player, boss] = finale.participants;
    const bossHits = finale.events.flatMap(event => event.kind === 'attack' && event.attackerId === boss.id ? [event.damage] : []);
    expect(Math.max(...bossHits)).toBe(Math.floor(player.maxHealth * .30));
  });

  it('changes only the final dungeon fight and freezes at most one alternate boss drop', () => {
    // Use the registered trio so the installed pressure can exercise both combat and boss loot.
    const cell = preparedCells(true).find(row => row.id === 'prepared-siltgate-cistern-standard-3')!;
    if (cell.kind !== 'dungeon') throw new Error('Missing dungeon kit');
    let upgrades = 0;
    for (let index = 0; index < 32; index++) {
      const seed = `hard-loot:${index}`;
      const normal = planDungeonRun(cell.input, seed, RULES_V4);
      const hard = planDungeonRun({ ...cell.input, difficulty: 'hard' }, seed, RULES_V4);
      expect(hard.difficulty).toBe('hard');
      expect(hard.fights.slice(0, 3)).toEqual(normal.fights.slice(0, 3));
      for (const outcome of hard.outcomes) {
        if (!outcome.success) {
          expect(outcome).not.toHaveProperty('hardLoot');
          continue;
        }
        const loot = outcome.rewards.loot;
        expect(outcome.hardLoot).toHaveLength(loot.length);
        if (outcome.hardLoot?.[1]?.catalogId !== loot[1]?.catalogId) {
          expect(loot[1].catalogId).toMatch(/:common$/);
          expect(outcome.hardLoot?.[1]).toEqual({ ...loot[1], catalogId: loot[1].catalogId.replace(/:common$/, ':rare') });
          upgrades++;
        }
        expect(outcome.hardLoot?.[0]).toEqual(loot[0]);
        expect(outcome.hardLoot?.slice(2)).toEqual(loot.slice(2));
      }
    }
    expect(upgrades).toBeGreaterThan(0);
  });

  it('moves only Common draws to Rare and keeps the Uncommon share', () => {
    const rarity = { common: .4, uncommon: .45, rare: .15 };
    const counts = { common: 0, uncommon: 0, rare: 0 };
    for (let i = 0; i < 100; i++) counts[bossGearRarity((i + .5) / 100, rarity, HARD_RARITY_LIFT)]++;
    expect(counts).toEqual({ common: 30, uncommon: 45, rare: 25 });
  });
});

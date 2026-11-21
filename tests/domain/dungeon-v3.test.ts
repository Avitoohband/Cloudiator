import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import { makeFighter, roundedDamage } from '@domain/combat.ts';
import { armorBoss, entryArmor, helperAllocations, hiredFighter, hiredRolesFor, monsterFighter,
  planDungeonRun, dungeonRoomLoot, type DungeonRunInput, type DungeonSeat } from '@domain/dungeon.ts';
import { dungeonReward } from '@domain/economy.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { seededRandom } from '@domain/random.ts';
import type { BuildSnapshot, ClassId, Dungeon, HiredRole, Stance } from '@domain/types.ts';
import { dungeonHelper, PROPOSED, simulationBuild, simulationFighter, type ArmorKit } from '../../scripts/balance/proposal.ts';

const scripted = vi.hoisted(() => ({ rooms: false, casualty: false }));
vi.mock('@domain/party-combat.ts', async importOriginal => {
  const actual = await importOriginal<typeof import('@domain/party-combat.ts')>();
  return { ...actual, simulateSkirmish: (...args: Parameters<typeof actual.simulateSkirmish>) => {
    const log = actual.simulateSkirmish(...args);
    if (!scripted.rooms || args[0].units.some(u => u.role === 'major')) return log;
    const first = args[0].battleId.endsWith(':1');
    return { ...log, winnerSide: 0 as const, finalHp: args[0].units.map(u => u.side === 1
      || first && scripted.casualty && u.role === 'hireling' ? 0 : u.snapshot.maxHealth) };
  } };
});
afterEach(() => { scripted.rooms = false; scripted.casualty = false; });

const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
const golden = JSON.parse(readFileSync('tests/fixtures/dungeon-v2-golden.json', 'utf8'));
const classes: ClassId[] = ['berserker', 'guardian', 'duelist'];
function humanBuild(dungeon: Dungeon, classId: ClassId, armor: ArmorKit = 'light', stance: Stance = 'balanced'): BuildSnapshot {
  return { ...simulationBuild(dungeon.requiredLevel, 'sword', false, classId, undefined, 'common', armor),
    stance, rulesVersion: 'v3' };
}
function inputFor(dungeon: Dungeon, builds: readonly BuildSnapshot[]): DungeonRunInput {
  const seats: DungeonSeat[] = builds.map((build, seat) => ({ seat: seat as 0 | 1 | 2, kind: 'human',
    gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: build.classId, level: dungeon.requiredLevel, build }));
  for (const role of hiredRolesFor(builds.map(b => b.stance))) seats.push({ seat: seats.length as 1 | 2, kind: 'hireling', role });
  return { kind: 'dungeon', dungeonId: dungeon.id, runId: `dungeon:300:${dungeon.id}:1`, rulesVersion: 'v3',
    slotIndex: 300, startsAtMs: 300 * RULES_V3.clock.slotMs, seats };
}

describe('v3 dungeons', () => {
  it('splits the entry-level helper points in attribute order', () => {
    expect(helperAllocations(3)).toEqual({ strength: 5, agility: 5, vitality: 4, endurance: 4, precision: 4 });
    expect(Object.values(helperAllocations(7)).reduce((a, b) => a + b)).toBe(38);
    expect(Object.values(helperAllocations(12)).reduce((a, b) => a + b)).toBe(58);
    for (const level of [0, -1, 1.5, NaN]) expect(() => helperAllocations(level)).toThrow(RangeError);
  });

  it('interpolates the boss from entry armor only, with capped seats and the catalog health floor', () => {
    const wolf = CATALOG_V1.dungeons['wolf-den'];
    for (const [armor, maxHp] of [[10, 1295], [7, 1190], [5, 1110], [14, 1400], [20, 1560]]) {
      expect(armorBoss(wolf, armor, RULES_V3)).toEqual({ maxHp, damage: 16 });
    }
    expect(armorBoss(CATALOG_V1.dungeons['troll-hall'], 56 / 3, RULES_V3).maxHp).toBe(2350);
    expect(entryArmor([50, 10, 15], RULES_V3)).toBe(20);
    expect(entryArmor([50], RULES_V3)).toBe(35); // M2 uses the human seats only
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      expect(armorBoss(dungeon, 0, RULES_V3).maxHp).toBeGreaterThanOrEqual(Math.ceil(dungeon.major.maxHp / 5) * 5);
      expect(armorBoss(dungeon, 100, RULES_V3)).toEqual(armorBoss(dungeon, 35, RULES_V3));
    }
    for (const armors of [[], [-1], [NaN], [Infinity], [1, 2, 3, 4]]) expect(() => entryArmor(armors, RULES_V3)).toThrow(RangeError);
  });

  it('gives identical armor identical bosses across classes, stances and levels', () => {
    const dungeon = CATALOG_V1.dungeons['raider-stronghold'];
    const a = inputFor(dungeon, [humanBuild(dungeon, 'berserker', 'medium', 'offensive')]);
    const b = inputFor(dungeon, [humanBuild(dungeon, 'guardian', 'medium', 'defensive')]);
    const elevated = { ...b, seats: b.seats.map(s => s.kind === 'human' ? { ...s, level: 12 } : s) };
    const boss = (input: DungeonRunInput) => planDungeonRun(input, 'armor-only', RULES_V3).boss;
    expect(boss(a)).toBeDefined();
    expect(boss(a)).toEqual(boss(b));
    expect(boss(a)).toEqual(boss(elevated));
  });

  it('builds helpers and bot seats from the final recipe, including human-median armor', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const role of ['guard', 'striker', 'skirmisher'] as HiredRole[]) {
      for (const armor of ['light', 'medium', 'heavy'] as ArmorKit[]) {
        const humans = [humanBuild(dungeon, 'duelist', armor)];
        const recipe = RULES_V3.dungeon.helpers[dungeon.id];
        const kit = recipe.kit === 'human-median' ? armor : 'medium';
        const template = dungeon.hired[role];
        const raw = simulationFighter(dungeon.requiredLevel, PROPOSED, { context: 'expedition', weapon: 'sword',
          classId: template.classId, stance: recipe.stance === 'role' ? template.stance : 'offensive', armor: kit });
        const expected = dungeonHelper(dungeonHelper(raw, .9), recipe.damageFactor, recipe.healthFactor);
        expect(hiredFighter(dungeon, role, RULES_V3, humans)).toEqual({ ...expected, rulesVersion: 'v3', arenaHitBonus: 0 });
      }
    }
    const wolf = CATALOG_V1.dungeons['wolf-den'];
    const b = [humanBuild(wolf, 'duelist', 'light'), humanBuild(wolf, 'guardian', 'heavy')];
    expect(hiredFighter(wolf, 'guard', RULES_V3, b).armor).toBe(9); // even median rounds upward to medium
    const run = inputFor(wolf, [humanBuild(wolf, 'duelist', 'heavy')]);
    const withBot: DungeonRunInput = { ...run, seats: run.seats.map(s => s.seat === 1 && s.kind === 'hireling'
      ? { ...s, kind: 'bot', gladiatorId: 'bot-1', activityId: 'bot-activity', name: 'Bot', level: 3 } : s) };
    const plan = planDungeonRun(withBot, 'helpers', RULES_V3);
    const bot = plan.fights[0].log.participants.find(p => p.role === 'bot')!;
    expect(bot.armor).toBe(hiredFighter(wolf, 'guard', RULES_V3, [run.seats[0].kind === 'human' ? run.seats[0].build : b[0]]).armor);
  });

  it('freezes the boss before room one, counts bot/helper armor for M1 and humans only for M2', () => {
    scripted.rooms = true;
    scripted.casualty = true;
    for (const id of ['wolf-den', 'troll-hall'] as const) {
      const dungeon = CATALOG_V1.dungeons[id];
      const run = inputFor(dungeon, [humanBuild(dungeon, 'duelist')]);
      const withBot: DungeonRunInput = { ...run, seats: run.seats.map(s => s.seat === 1 && s.kind === 'hireling'
        ? { ...s, kind: 'bot', gladiatorId: 'bot-1', activityId: 'bot-activity', name: 'Bot', level: dungeon.requiredLevel } : s) };
      const plan = planDungeonRun(withBot, 'frozen', RULES_V3);
      const initial = plan.fights[0].log.participants.filter(p => p.side === 0);
      expect(plan.boss!.entryArmor).toEqual(initial.map(p => p.armor));
      const counted = id === 'troll-hall' ? [initial[0].armor] : initial.map(p => p.armor);
      expect(plan.boss!.averageArmor).toBe(entryArmor(counted, RULES_V3));
      expect(plan.fights[1].log.participants.some(p => p.role === 'hireling')).toBe(false);
      const major = plan.fights[3].log.participants.find(p => p.role === 'major')!;
      expect(major.maxHealth).toBe(plan.boss!.maxHp);
      expect(major.attackIntervalMs).toBe(1300);
    }
  });

  it('keeps every boss hit at or under 30% of entry health, even pre-armor criticals', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const classId of classes) {
      for (const stance of ['balanced', 'offensive', 'defensive'] as Stance[]) {
        const human = makeFighter(humanBuild(dungeon, classId, 'light', stance), 'expedition', RULES_V3);
        const boss = monsterFighter({ ...dungeon.major, ...armorBoss(dungeon, 14, RULES_V3) }, RULES_V3);
        expect(roundedDamage(boss, { ...human, armor: 0 }, RULES_V3, true), `${dungeon.id}/${classId}/${stance}`)
          .toBeLessThanOrEqual(.3 * human.maxHealth);
      }
    }
  });

  it('pays the final boss amounts and room gear uses the chest pool without salvage', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const reward = dungeonReward(RULES_V3, dungeon.id), final = proposal.round11.copyNumbers;
      expect(reward.major).toEqual(final.bossRewards[dungeon.id].major);
      expect(reward.chest.salvageQuantity).toBe(final.bossRewards[dungeon.id].chest.salvageQuantity);
      expect(reward.chest.gearChance).toBe(1);
      const chance = final.roomGearChance[dungeon.id];
      const draws = [chance - .00001, 0, 0];
      const loot = dungeonRoomLoot(reward, CATALOG_V1, () => draws.shift()!, false);
      expect(loot).toHaveLength(1);
      const item = CATALOG_V1.items[loot[0].catalogId];
      expect(item.tier).toBe(reward.chest.gearTier);
      expect(item.renownPrice).toBeNull();
      expect(dungeonRoomLoot(reward, CATALOG_V1, () => chance, false)).toEqual([]);
      expect(dungeonRoomLoot(reward, CATALOG_V1, () => 0, true)).toEqual([]);
      const run = inputFor(dungeon, classes.map(c => humanBuild(dungeon, c)));
      for (let n = 0; n < 20; n++) {
        const seed = `pay-${n}`, plan = planDungeonRun(run, seed, RULES_V3);
        for (const outcome of plan.outcomes) {
          expect(outcome.rewards.xp).toBe(outcome.won.reduce((sum, i) => sum + (i === 4 ? reward.major.xp : reward.room.xp), 0));
          expect(outcome.rewards.money).toBe(outcome.won.reduce((sum, i) => sum + (i === 4 ? reward.major.money : reward.room.money), 0));
          const rooms = outcome.won.filter(i => i < 4).flatMap(i => dungeonRoomLoot(reward, CATALOG_V1,
            seededRandom(`${seed}:loot:${outcome.gladiatorId}:room:${i}`), false));
          expect(outcome.rewards.loot.filter(l => l.catalogId !== 'salvage')).toHaveLength(rooms.length + Number(outcome.success));
        }
      }
    }
  });

  it('plans every retained v2 run byte-for-byte', () => {
    for (const fixture of golden) expect(JSON.stringify(planDungeonRun(fixture.input, fixture.seed, RULES_V2)))
      .toBe(JSON.stringify(fixture.plan));
  });

  it('reproduces the final full-party and solo runs, first 100 outcomes per dungeon', () => {
    for (const result of proposal.round10.results) for (const humans of [1, 3]) {
      const row = result.proposed.find((r: { classes: ClassId[]; kit: string; stances: Stance[] }) =>
        r.classes.length === humans && r.kit === 'light' && r.stances.every(s => s === 'balanced'));
      const dungeon = CATALOG_V1.dungeons[result.dungeon as Dungeon['id']];
      const run = inputFor(dungeon, row.classes.map((c: ClassId) => humanBuild(dungeon, c)));
      let outcomes = '';
      for (let n = 0; n < 100; n++) {
        const plan = planDungeonRun(run, row.firstSeed.replace(/0$/, String(n)), RULES_V3);
        const first = plan.fights[0].log.participants.filter(p => p.side === 0);
        expect(first.map(p => p.armor)).toEqual(row.entryArmorValues);
        expect(plan.boss!.maxHp).toBe(row.boss.maxHp);
        outcomes += plan.fights.some(f => f.ordinal === 4 && f.won) ? '1' : '0';
      }
      expect(outcomes, `${dungeon.id}/${humans}`).toBe(row.outcomes.slice(0, 100));
    }
  });
});

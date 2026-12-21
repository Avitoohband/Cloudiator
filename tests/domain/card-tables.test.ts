import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { RaidContent, RaidMode } from '@contracts/raids';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { planDungeonRun, type DungeonRunInput } from '@domain/dungeon';
import { planExpedition } from '@domain/expedition';
import { planRaidSegment, type RaidSegmentPlan } from '@domain/raids';
import { RULES_V4 } from '@domain/rules-v4';
import { cardByKey, cardRewards } from '@/features/schedule/cards/activity-cards';
import { LEGACY_TRIP_FOES, RAID_CHESTS, RAID_FOES } from '@/features/schedule/cards/card-tables';
import { upperDungeons } from '../../scripts/balance/roles-merge-cases.ts';
import { partyInput, withFrozenLevels } from '../fixtures/dungeon-builds.ts';
import { firstRaidSegment, RAID_START_SLOT } from '../fixtures/raid-inputs.ts';
import { strongTripSnapshot } from '../fixtures/trip-snapshot.ts';

// 2.0.4 part 3 (spec Decision 9): the few card values the shared domain keeps private are copied into the client
// (src/features/schedule/cards/card-tables.ts). These pins run the domain planners and fail if a copy drifts. The game's data
// wins: when a name or an order differs, the table is corrected, not the test.
const SEEDS = Array.from({ length: 200 }, (_, n) => `card-${n}`);
const distinct = (names: readonly string[]) => [...new Set(names)];

describe('the legacy trips', () => {
  it.each(['woodland', 'outpost', 'mountain'] as const)('legacy_trip_foes_match_plan_expedition: %s', id => {
    const plan = planExpedition(strongTripSnapshot(id, RULES_V4), 'card-trip', RULES_V4);
    expect(plan.encounters).toHaveLength(3);
    const keys = plan.encounters.map((encounter, i) => {
      const match = /^creature:([a-z-]+):(\d)$/.exec(encounter.battleLog.participants[1].id);
      expect(match?.[2], `${id} encounter ${i + 1}`).toBe(String(i + 1));
      return match![1];
    });
    expect(keys).toEqual(LEGACY_TRIP_FOES[id].map(foe => foe.key));
    // Each name is the game's name for that creature (the dungeon monsters of the same creature).
    const monsters = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [...dungeon.rooms.flat(), dungeon.major]);
    for (const foe of LEGACY_TRIP_FOES[id]) expect(monsters.some(m => m.creature === foe.key && m.name === foe.name), foe.name).toBe(true);
    // The planner runs three fights from one identical enemy template (no scaled last fight, no boss pay): the card shows no Boss.
    expect(LEGACY_TRIP_FOES[id].map(foe => foe.boss)).toEqual([false, false, false]);
  });
});

/** The first seed whose run clears the raid (both segments for Ironwake): every stage fought, and a winner's outcome. */
function raidClear(content: RaidContent, mode: RaidMode): { stages: RaidSegmentPlan['stages'][number][]; winner: NonNullable<RaidSegmentPlan['outcomes']>[number] } {
  for (const seed of SEEDS) {
    const input = firstRaidSegment(content, mode, seed);
    const afternoon = planRaidSegment(input, seed, RULES_V4);
    const plans = [afternoon];
    if (content === 'ironwake-redoubt' && !afternoon.carry.defeated) {
      plans.push(planRaidSegment({ ...input, segment: 2, slotIndex: RAID_START_SLOT + 1, carry: afternoon.carry }, seed, RULES_V4));
    }
    const winner = plans.at(-1)!.outcomes?.find(outcome => outcome.result === 'victory');
    if (winner) return { stages: plans.flatMap(plan => plan.stages), winner };
  }
  throw new Error(`No ${content} ${mode} clear in ${SEEDS.length} seeds`);
}
const foeNames = (stages: RaidSegmentPlan['stages'][number][]) =>
  distinct(stages.flatMap(stage => stage.log.participants.filter(unit => unit.side === 1).map(unit => unit.name)));
const bossName = (stages: RaidSegmentPlan['stages'][number][]) =>
  stages.flatMap(stage => stage.log.participants.filter(unit => unit.role === 'major').map(unit => unit.name))[0];

describe('the raids', () => {
  it('raid_foes_and_chests_match_plan_raid_segment', () => {
    const solo = raidClear('ironwake-redoubt', 'solo');
    const ironwake = RAID_FOES['ironwake-redoubt'];
    expect(foeNames(solo.stages)).toEqual(ironwake.solo.map(foe => foe.name));
    expect(ironwake.solo.at(-1)).toMatchObject({ name: bossName(solo.stages), boss: true });
    expect(ironwake.solo.slice(0, -1).every(foe => !foe.boss)).toBe(true);

    const party = raidClear('ironwake-redoubt', 'party');
    const soloNames = new Set(ironwake.solo.map(foe => foe.name));
    expect(foeNames(party.stages).filter(name => !soloNames.has(name))).toEqual(ironwake.partyOnly.map(foe => foe.name));
    expect(ironwake.partyOnly.every(foe => !foe.boss)).toBe(true);

    const aerie = raidClear('cinder-aerie', 'standard');
    expect(foeNames(aerie.stages)).toEqual(RAID_FOES['cinder-aerie'].solo.map(foe => foe.name));
    expect(RAID_FOES['cinder-aerie'].solo.at(-1)).toMatchObject({ name: bossName(aerie.stages), boss: true });

    for (const [content, { winner }] of [['ironwake-redoubt', solo], ['ironwake-redoubt', party], ['cinder-aerie', aerie]] as const) {
      const salvage = winner.rewards.loot.find(item => item.catalogId === CATALOG_V1.salvage.id)?.quantity;
      expect({ xp: winner.rewards.xp, money: winner.rewards.money, salvage }, `${content} chest`)
        .toEqual({ xp: RAID_CHESTS[content].xp, money: RAID_CHESTS[content].money, salvage: RAID_CHESTS[content].salvage });
    }

    // The keys are the game's raid foe ids: the raid art's portraits carry the same names.
    const art: Record<string, { name: string }> = JSON.parse(readFileSync('public/assets/manifest.json', 'utf8')).raidArt.foes;
    for (const foe of [...ironwake.solo, ...ironwake.partyOnly, ...RAID_FOES['cinder-aerie'].solo]) expect(art[foe.key]?.name, foe.key).toBe(foe.name);
  });
});

describe('the dungeons over level', () => {
  const NORMAL = { hard: false, challenge: false, depth: 15 } as const;
  const asV4 = (input: DungeonRunInput): DungeonRunInput => ({ ...input, rulesVersion: RULES_V4.version,
    seats: input.seats.map(seat => seat.kind === 'human' ? { ...seat, build: { ...seat.build, rulesVersion: RULES_V4.version } } : seat) });
  // Wolf Den: the dungeon test's representative trio (level 7 builds), prepared under v4. Siltgate (a v4 site the v2 builder
  // cannot seat): the upper-dungeon reference trio of scripts/balance/roles-merge-cases.ts.
  const wolfTrio = asV4(partyInput('wolf-den', [{ classId: 'berserker', level: 7 }, { classId: 'guardian', level: 7 },
    { classId: 'duelist', level: 7 }], 'dungeon:1:wolf-den:1'));
  const siltgateTrio = upperDungeons().find(cell => cell.label === 'siltgate-cistern-standard-3-none')!.legacy as DungeonRunInput;

  it.each([['wolf-den', wolfTrio], ['siltgate-cistern', siltgateTrio]] as const)('dungeon_over_level_matches_plan_dungeon_run: %s', (id, trio) => {
    const max = CATALOG_V2.dungeons[id].fullRewardsMaxLevel!;
    for (const level of [max, max + 1]) {
      const input = withFrozenLevels(trio, [level, level, level]);
      let owner: ReturnType<typeof planDungeonRun>['outcomes'][number] | undefined;
      for (const seed of SEEDS) {
        owner = planDungeonRun(input, seed, RULES_V4).outcomes[0];
        if (owner.success) break;
      }
      if (!owner?.success) owner = undefined;
      expect(owner, `${id} full clear at level ${level}`).toBeDefined();
      expect(owner!.overLevel).toBe(level > max);
      const card = cardRewards(cardByKey(RULES_V4, id), { mode: NORMAL, level, earnedAttributePoints: 0, restMaximum: null }, RULES_V4);
      expect({ xp: owner!.rewards.xp, gold: owner!.rewards.money }, `${id} at level ${level}`).toEqual({ xp: card.xp, gold: card.gold });
    }
  });
});

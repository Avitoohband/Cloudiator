import { describe, expect, it } from 'vitest';
import { leagueFor } from '../../supabase/functions/_shared/domain/arena.ts';
import { validateBuild } from '../../supabase/functions/_shared/domain/build.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { CATALOG_V2 } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { makeFighter } from '../../supabase/functions/_shared/domain/combat.ts';
import { groupDungeon } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { dungeonReward, expeditionReward, trainingCap, trainingPoints } from '../../supabase/functions/_shared/domain/economy.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { historicalGearScore, applyXp, planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { gearElementProfile, hasPveBow } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { retainedRules } from '../../supabase/functions/_shared/domain/rules.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import { parseCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { simulateFriendSpar } from '../../supabase/functions/_shared/backend/friend-spars.ts';
import type { ActivitySnapshot, BuildInput, BuildSnapshot, ItemInstance, JobLease } from '../../supabase/functions/_shared/domain/types.ts';

const empty = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
const siltBlade = { id: 'siltgate-blade', catalogId: 'siltgate-blade:17:common', catalogVersion: 'v2', tier: 17, rarity: 'common',
  ownerId: 'owner', origin: 'expedition', quantity: 1, binding: 'bound', reservation: null,
  stats: { damage: 18, intervalMs: 1000, armor: 0, weight: 4, attributes: empty } } as const satisfies ItemInstance;
const gear = { weapon: null, offHand: null, head: null, body: null, feet: null } as const;

describe('the retained PvE 30 policy', () => {
  it('activates only on the v4 rule version', () => {
    expect(() => retainedRules('v4')).not.toThrow();
    expect(applyXp(30, 0, 30, retainedRules('v3'))).toEqual({ level: 30, xp: 30 });
  });

  it('settles multi-level XP and clears the visible meter only at 30 under v4', () => {
    const rules = retainedRules('v4');
    expect(applyXp(29, 0, 2899, rules)).toEqual({ level: 29, xp: 2899 });
    expect(applyXp(29, 0, 2900, rules)).toEqual({ level: 30, xp: 0 });
    expect(applyXp(29, 0, 2901, rules)).toEqual({ level: 30, xp: 0 });
    expect(applyXp(28, 0, 5810, rules)).toEqual({ level: 30, xp: 0 });
    expect(applyXp(30, 123, 100, rules)).toEqual({ level: 30, xp: 0 });
  });

  it('grants up to 140 points through Training at level 30', () => {
    const rules = retainedRules('v4');
    expect(trainingCap(rules, 29)).toBe(126);
    expect(trainingPoints(rules, 29, 126)).toBe(0);
    expect(trainingCap(rules, 30)).toBe(140);
    expect(trainingPoints(rules, 30, 139)).toBe(1);
    expect(trainingPoints(rules, 30, 140)).toBe(0);
  });

  it('admits the legal Champion points and gear index at 108', () => {
    const rules = retainedRules('v4');
    expect(leagueFor(30, 140, 199.99, rules)).toBe('diamond');
    expect(leagueFor(30, 140, 200, rules)).toBe('champion');
    expect(leagueFor(30, 140, 207.29, retainedRules('v3'))).toBe('diamond');
  });
});

describe('versioned PvE gear and rewards', () => {
  it('keeps unspent points banked and checks cap and catalog identity at equip', () => {
    const input: BuildInput = { classId: 'guardian', stance: 'defensive', allocation: { ...empty, strength: 126 },
      equipment: { ...gear, weapon: siltBlade.id } };
    expect(validateBuild(input, [siltBlade], 140, 30, retainedRules('v4'))).toMatchObject({ ok: true, unspentPoints: 14 });
    expect(validateBuild(input, [siltBlade], 141, 30, retainedRules('v4'))).toMatchObject({ ok: false });
    expect(validateBuild(input, [siltBlade], 140, 16, retainedRules('v4'))).toEqual({ ok: false, reason: 'level' });
    expect(validateBuild(input, [siltBlade], 140, 30, retainedRules('v3'))).toMatchObject({ ok: false });
  });

  it('scores immutable drop stats and uses tier-10 weapon stats for Arena', () => {
    const rules = retainedRules('v4');
    const build: BuildSnapshot = { rulesVersion: 'v4', classId: 'guardian', stance: 'balanced', allocations: empty,
      equipment: { ...gear, weapon: { ...siltBlade, upgrade: 1 } } };
    expect(makeFighter(build, 'expedition', rules).weaponDamage).toBe(21);
    expect(makeFighter(build, 'arena', rules).weaponDamage).toBe(16);
    expect(historicalGearScore([siltBlade], 0)).toBe(72);
  });

  it('gives ordinary catalog v2 gear its family’s PvE properties', () => {
    const entry = CATALOG_V2.items['reedstring-bow:15:common'];
    const bow = { ...siltBlade, catalogId: entry.id, tier: entry.tier, stats: entry.stats };
    expect(hasPveBow({ ...adventurer, equipment: { ...gear, weapon: bow } })).toBe(true);
    expect(gearElementProfile(entry.id, bow.origin, 'v2')).toEqual({ attack: { element: 'ember', basisPoints: 2500 } });
    expect(gearElementProfile('sluiceplate:17:common', 'expedition', 'v2')).toEqual({ resistances: { frost: 1500 } });
    expect(gearElementProfile('bow:30:common', 'expedition', 'v2')).toBeUndefined();
    expect(gearElementProfile('bow:10:renown', 'renown', 'v1')).toBeUndefined();
  });

  it('does not lose Vitality or Precision at the 131-point Arena transition', () => {
    const rules = retainedRules('v4');
    const build: BuildSnapshot = { rulesVersion: 'v4', classId: 'guardian', stance: 'defensive',
      allocations: { strength: 26, agility: 26, vitality: 26, endurance: 26, precision: 26 }, equipment: gear };
    const next = { ...build, allocations: { ...build.allocations, strength: 27 } };
    expect(makeFighter(next, 'arena', rules)).toEqual(makeFighter(build, 'arena', rules));
    expect(makeFighter(next, 'expedition', rules).attributes.strength).toBe(32);
  });

  it('uses the approved new expedition chances and room/boss XP', () => {
    const rules = retainedRules('v4');
    expect(expeditionReward(rules, 'slatewater-ford')).toMatchObject({ xp: 300, gearChance: .40 });
    expect(expeditionReward(rules, 'cinderstep-pass')).toMatchObject({ xp: 500, gearChance: .39 });
    expect(dungeonReward(rules, 'skychain-bastion', 'challenge')).toMatchObject({ room: { xp: 315 }, major: { xp: 387 } });
    expect(() => expeditionReward(retainedRules('v3'), 'slatewater-ford')).toThrow(RangeError);
  });

  it('converts a full-bag v2 gear drop into units of the retained Salvage stack', () => {
    const salvage: ItemInstance = { ...siltBlade, id: 'salvage', catalogId: 'salvage', catalogVersion: 'v1', tier: 1,
      origin: 'expedition', stats: CATALOG_V1.salvage.stats, binding: 'tradable', quantity: 10 };
    const grant = { catalogId: siltBlade.catalogId, catalogVersion: 'v2', quantity: 1, origin: 'expedition' } as const;
    const plan = planInventoryGrant([salvage], [grant], CATALOG_V1, retainedRules('v4'), 1);
    expect(plan.stacked).toEqual([{ itemId: 'salvage', quantity: 3 }]);
    expect(plan.overflowMoney).toBe(0);
    expect(plan.boundOverflow).toEqual([{ catalogId: 'siltgate-blade:17:common', catalogVersion: 'v2', salvage: 3 }]);
  });
});

const adventurer: BuildSnapshot = { rulesVersion: 'v4', classId: 'guardian', stance: 'defensive',
  allocations: { strength: 45, agility: 35, vitality: 40, endurance: 10, precision: 10 },
  equipment: { ...gear, weapon: { ...siltBlade, upgrade: 3 } } };
const solo: ActivitySnapshot = { activityId: 'run', gladiatorId: 'player', slotIndex: 1, cutoffMs: 4_800_000,
  rulesVersion: 'v4', choice: { kind: 'deep', depth: 15 }, scheduleVersion: 1, build: adventurer,
  derived: {} as ActivitySnapshot['derived'], costs: { arena: 25, expedition: 30, tournament: 25, rest: 0, training: 20, dungeon: 40, deep: 45 },
  trainingPoints: 0, trainingAllowed: true,
  starting: { stamina: { current: 100, maximum: 100 }, level: 30, xp: 0, earnedPoints: 140, unspentPoints: 0,
    league: 'champion', rating: 1000, peakStrength: 200, tournamentOptIn: false } };

describe('PvE jobs freeze content and variants', () => {
  it('lets a v4 friend spar freeze a projected drop-only loadout', () => {
    const side = (gladiatorId: string) => ({ gladiatorId, name: 'Guardian', appearance: null, level: 30, earnedPoints: 140,
      build: { classId: 'guardian', stance: 'defensive', allocations: adventurer.allocations,
        equipment: { ...gear, weapon: siltBlade.id } }, items: [siltBlade] });
    const log = simulateFriendSpar({ id: 'ffeeddcc-bbaa-4123-8aa9-001122334455', rulesVersion: 'v4', seed: '0123456789abcdef',
      sides: [side('0feeddcc-bbaa-4123-8aa9-001122334455'), side('1feeddcc-bbaa-4123-8aa9-001122334455')] });
    expect(log.rulesVersion).toBe('v4');
    expect(log.participants[0].weaponDamage).toBe(13);
    expect(log.participants[0].equipmentSilhouettes).toEqual(['siltgate-blade:17:common']);
  });

  it('replays four Deep fights at the sixteen-minute cadence and pays each won stage once', () => {
    const rules = retainedRules('v4');
    const plan = planExpedition(solo, 'deep-proof', rules);
    expect(plan.expeditionId).toBe('deep-15');
    expect(plan.catalogVersion).toBe('v2');
    expect(plan.encounters.map(fight => fight.revealOffsetMs)).toEqual([960_000, 1_920_000, 2_880_000, 3_840_000]);
    expect(plan.rewards).toMatchObject({ xp: 625, money: 34 });
    expect(plan.rewards.loot).toContainEqual({ catalogVersion: 'v1', catalogId: 'salvage', quantity: 6, origin: 'expedition' });
    expect(planExpedition(solo, 'deep-proof', rules)).toEqual(plan);
    expect(() => planExpedition({ ...solo, starting: { ...solo.starting, level: 14 } }, 'deep-proof', rules)).toThrow(RangeError);
  });

  it('selects the calibrated Deep encounters only for a frozen PvE profile', () => {
    const rules = retainedRules('v4');
    const seed = 'deep-proof';
    const original = planExpedition(solo, seed, rules);
    const neutral = planExpedition({ ...solo, pve: { version: 'pve-v1', role: null } }, seed, rules);
    expect(neutral.rewards).toEqual(original.rewards);
    expect(neutral.encounters.map(fight => fight.revealOffsetMs)).toEqual(original.encounters.map(fight => fight.revealOffsetMs));
    const enemyStats = (plan: typeof original) => plan.encounters.map(({ battleLog }) => {
      const { maxHealth, armor } = battleLog.participants[1];
      return { maxHealth, armor };
    });
    expect(enemyStats(original)).toEqual([{ maxHealth: 215, armor: 3 }, { maxHealth: 293, armor: 5 },
      { maxHealth: 254, armor: 3 }, { maxHealth: 390, armor: 5 }]);
    expect(enemyStats(neutral)).toEqual([{ maxHealth: 227, armor: 0.3 }, { maxHealth: 309, armor: 3.5 },
      { maxHealth: 264, armor: 2.1 }, { maxHealth: 411, armor: 3.5 }]);
    expect(original.encounters.every(({ battleLog }) => battleLog.pveVersion === undefined)).toBe(true);
    expect(neutral.encounters.every(({ battleLog }) => battleLog.pveVersion === 'pve-v1')).toBe(true);

    const pve = { version: 'pve-v1', role: { id: 'buffer', level: 3, ability: 'ward' } } as const;
    const withRole = planExpedition({ ...solo, pve }, seed, rules);
    expect(enemyStats(withRole)).toEqual(enemyStats(neutral));
    expect(withRole.encounters[0].battleLog.participants[0].pveRole).toEqual(pve.role);
    expect(withRole.encounters[0].battleLog.events).toContainEqual(expect.objectContaining({ kind: 'ability', ability: 'ward' }));
    const final = withRole.encounters[3].battleLog;
    expect(final.events.every(event => event.kind !== 'attack' || event.attackerId === solo.gladiatorId
      || event.damage <= Math.floor(final.participants[0].maxHealth * .30))).toBe(true);
  });

  it('runs a new expedition through the registered v4 worker and keeps legacy work under its own version', async () => {
    const entry = CATALOG_V2.items['reedstring-bow:15:common'];
    const bow = { ...siltBlade, catalogId: entry.id, tier: entry.tier, stats: entry.stats };
    const pve = { version: 'pve-v1', role: { id: 'ranger', level: 1, ability: 'longshot' },
      build: { ...adventurer, equipment: { ...gear, weapon: bow } } } as const;
    const snapshot = { ...solo, choice: { kind: 'expedition', expeditionId: 'slatewater-ford' }, pve } as const;
    const job: JobLease = { id: 'job', token: 'fence', expiresAtMs: 100_000, kind: 'simulation', activityId: 'run',
      gladiatorId: 'player', slotIndex: 1, rulesVersion: 'v4', snapshot, seed: 'ford-proof', attempt: 1 };
    expect(await DEFAULT_EXECUTORS.v4?.simulation?.(job)).toMatchObject({ expeditionId: 'slatewater-ford', catalogVersion: 'v2',
      encounters: expect.arrayContaining([expect.objectContaining({ battleLog: expect.objectContaining({
        pveVersion: 'pve-v1', events: expect.arrayContaining([expect.objectContaining({ kind: 'ability', ability: 'longshot' })]),
      }) })]),
    });
    expect(() => planExpedition({ ...snapshot, rulesVersion: 'v3', build: { ...adventurer, rulesVersion: 'v3' } }, 'ford-proof', retainedRules('v3'))).toThrow(RangeError);
  });

  it('splits four challenge entrants into two consenting duos and rejects a solo challenge run', () => {
    const rules = retainedRules('v4');
    const entrants = ['a', 'b', 'c', 'd'].map(id => ({ gladiatorId: id, activityId: `activity-${id}`, name: id, level: 30, build: adventurer }));
    const grouping = { kind: 'dungeon-grouping', slotIndex: 1, dungeonId: 'siltgate-cistern',
      dungeonMode: 'challenge', rulesVersion: 'v4', entrants } as const;
    const result = groupDungeon(grouping, 'group-proof', rules);
    expect(result.runs.map(run => run.seats.filter(seat => seat.kind === 'human').length)).toEqual([2, 2]);
    expect(result.runs[0]).toMatchObject({ runId: 'dungeon:1:siltgate-cistern:challenge:1', dungeonMode: 'challenge' });
    const single = groupDungeon({ ...grouping, entrants: entrants.slice(0, 1) }, 'group-proof', rules);
    expect(single.runs[0]).toMatchObject({ dungeonMode: 'standard' });
    const run = { ...result.runs[0], kind: 'dungeon', slotIndex: 1, dungeonId: 'siltgate-cistern', startsAtMs: 4_800_000,
      rulesVersion: 'v4' } as const;
    expect(planDungeonRun(run, 'fight-proof', rules)).toMatchObject({ dungeonMode: 'challenge', catalogVersion: 'v2' });
    expect(() => planDungeonRun({ ...run, seats: single.runs[0].seats }, 'fight-proof', rules)).toThrow(RangeError);
  });

  it('carries a Battle Plan through v4 Challenge grouping without changing default fight or reward bytes', () => {
    const rules = retainedRules('v4');
    const entrants = ['a', 'b'].map(id => ({ gladiatorId: id, activityId: `activity-${id}`, name: id, level: 30, build: adventurer }));
    const grouping = { kind: 'dungeon-grouping', slotIndex: 1, dungeonId: 'siltgate-cistern',
      dungeonMode: 'challenge', rulesVersion: 'v4', entrants } as const;
    const grouped = groupDungeon(grouping, 'group-proof', rules).runs[0];
    const input = { ...grouped, kind: 'dungeon', slotIndex: 1, dungeonId: 'siltgate-cistern', startsAtMs: 4_800_000,
      rulesVersion: 'v4' } as const;
    const choose = (targetPriority: 'lowest-health' | 'hardest-hitter') => groupDungeon({
      ...grouping, dungeonTargetingVersion: 1, entrants: entrants.map(entry => ({ ...entry, targetPriority })),
    }, 'group-proof', rules).runs[0];

    expect(JSON.stringify(planDungeonRun({ ...input, ...choose('lowest-health') }, 'fight-proof', rules)))
      .toBe(JSON.stringify(planDungeonRun(input, 'fight-proof', rules)));
    const threat = choose('hardest-hitter');
    expect(threat).toMatchObject({ runId: grouped.runId, dungeonMode: 'challenge', dungeonTargetingVersion: 1 });
    const result = planDungeonRun({ ...input, ...threat }, 'fight-proof', rules);
    const attacks = result.fights.flatMap(fight => fight.log.events.filter(event => event.kind === 'attack'));
    expect(attacks.some(event => event.targetReason === 'hardest-hitter')).toBe(true);
    expect(result.catalogVersion).toBe('v2');

    const pve = { version: 'pve-v1', role: { id: 'buffer', level: 1, ability: 'rally' } } as const;
    const withRoles = planDungeonRun({ ...input, ...threat, pveVersion: 'pve-v1',
      seats: threat.seats.map(seat => seat.kind === 'human' ? { ...seat, pve } : seat) }, 'fight-proof', rules);
    expect(result.boss).toMatchObject({ maxHp: 2091 });
    expect(withRoles).toMatchObject({ dungeonMode: 'challenge', catalogVersion: 'v2',
      boss: { ...result.boss, maxHp: 2504 } });
    expect(result.fights[0].log.participants.filter(unit => unit.side === 1).map(unit => [unit.maxHealth, unit.armor]))
      .toEqual([[205, 4], [205, 4], [205, 4]]);
    expect(withRoles.fights[0].log.participants.filter(unit => unit.side === 1).map(unit => [unit.maxHealth, unit.armor]))
      .toEqual([[221, 0.4], [221, 0.4], [221, 0.4]]);
    expect(withRoles.fights[0].log.events).toContainEqual(expect.objectContaining({ kind: 'ability', ability: 'rally' }));
    expect(withRoles.fights.flatMap(fight => fight.log.events))
      .toContainEqual(expect.objectContaining({ kind: 'attack', targetReason: 'hardest-hitter' }));
  });
});

describe('PvE command syntax', () => {
  const operationId = 'ffeeddcc-bbaa-4123-8aa9-001122334455';

  it('accepts only one of the four Deep depths in a dated afternoon', () => {
    const plan = { kind: 'plan-deep', operationId, depth: 20, slotIndex: 4 };
    expect(parseCommand(plan)).toEqual(plan);
    expect(parseCommand({ ...plan, slotIndex: 5 })).toBeNull();
    expect(parseCommand({ ...plan, depth: 19 })).toBeNull();
    expect(parseCommand({ ...plan, weekStartMs: 0 })).toBeNull();
  });

  it('allows the new repeatable sites and keeps The Deep out of a repeating schedule', () => {
    const command = { kind: 'edit-schedule', operationId, expectedVersion: 1, phase: 'afternoon',
      choice: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge' } };
    expect(parseCommand(command)).toEqual(command);
    expect(parseCommand({ ...command, phase: 'morning' })).toBeNull();
    expect(parseCommand({ ...command, choice: { ...command.choice, dungeonId: 'troll-hall' } })).toBeNull();
    expect(parseCommand({ ...command, choice: { kind: 'deep', depth: 20 } })).toBeNull();
  });
});

describe('v2 gear stats round like the database', () => {
  // Hotfix 2026-12-04: 8.5 × 1.15 is 9.775. SQL's numeric round(…, 2) gives 9.78; float Math.round gave 9.77, so the database
  // rejected the first Deep trip that dropped this shield, and the world's boundary waited behind it.
  const hundredths = (value: number) => BigInt(Math.round(value * 100));
  const exactScaled = (amount: number, factor: number) => Number((hundredths(amount) * hundredths(factor) + 50n) / 100n) / 100;

  it('rounds the half-way Deep armor rolls up', () => {
    expect(CATALOG_V2.items['stormglass-shield:25:uncommon'].stats.armor).toBe(9.78);
    expect(CATALOG_V2.items['windbreak-coat:25:uncommon'].stats.armor).toBe(14.38);
  });

  it('scales every PvE drop from its common roll with exact decimal rounding', () => {
    const wrong: string[] = [];
    for (const item of Object.values(CATALOG_V2.items)) {
      if (item.binding !== 'bound' || item.rarity === 'common') continue;
      const common = CATALOG_V2.items[`${item.templateId}:${item.tier}:common`];
      const factor = item.rarity === 'uncommon' ? 1.15 : 1.3;
      for (const stat of ['damage', 'armor'] as const) {
        const expected = exactScaled(common.stats[stat], factor);
        if (item.stats[stat] !== expected) wrong.push(`${item.id} ${stat} ${item.stats[stat]} ≠ ${expected}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});

describe('every armor line rises with its level (2.0.4)', () => {
  // Avi, 16 Dec 2026: "make sure level 30 is better. check for all items". The audit found level 17 Sluiceplate and Mooring Boots
  // equal to the level 10 Heavy armor (12) and Heavy boots (4). He chose 12.5 and 4.25 Common for the next update, owned pieces too.
  type Item = (typeof CATALOG_V2.items)[string] & { arenaTemplate?: string };
  const kind = (item: Item) => item.arenaTemplate ?? item.templateId;

  it('gives each Common armor piece more armor than the piece of its kind one level below', () => {
    const lines = new Map<string, Item[]>();
    for (const item of Object.values(CATALOG_V2.items) as Item[]) {
      // The level 1-10 shop pieces come twice, bought with money (:common) or Renown (:renown), with the same stats.
      if (item.slot === 'weapon' || !item.id.endsWith(':common')) continue;
      lines.set(kind(item), [...(lines.get(kind(item)) ?? []), item]);
    }
    const flat: string[] = [];
    for (const [name, items] of lines) {
      const sorted = items.sort((a, b) => a.tier - b.tier);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].stats.armor <= sorted[i - 1].stats.armor) {
          flat.push(`${name}: ${sorted[i].id} ${sorted[i].stats.armor} ≤ ${sorted[i - 1].id} ${sorted[i - 1].stats.armor}`);
        }
      }
    }
    expect([...lines.keys()].sort()).toEqual(['heavy-armor', 'heavy-boots', 'iron-helmet', 'leather-hood', 'light-armor', 'light-boots', 'round-shield']);
    expect(flat).toEqual([]);
  });

  it('gives Sluiceplate 12.5 and Mooring Boots 4.25 armor, Uncommon and Rare scaled like the database', () => {
    const armor = (template: string) => ['common', 'uncommon', 'rare'].map(rarity => CATALOG_V2.items[`${template}:17:${rarity}`].stats.armor);
    expect(armor('sluiceplate')).toEqual([12.5, 14.38, 16.25]);
    expect(armor('mooring-boots')).toEqual([4.25, 4.89, 5.53]);
  });
});

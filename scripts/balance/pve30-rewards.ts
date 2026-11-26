// Independent readback of registered combat outcomes with exact reward probabilities.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { helperAllocations } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { Attributes, BuildSnapshot, EquipmentSlot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { buildAt } from './verify-v3.ts';

const folder = '.superpowers/pve30/economy-round4';
const evidence = '.superpowers/pve30';
const hash = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
const artifacts = { control: `${folder}/troll-control`, upper: `${evidence}/upper-round4/holdout`,
  siltgate: `${evidence}/regression-round4/siltgate`, expedition: `${evidence}/regression-round4/expeditions`,
  deep: `${evidence}/deep-round4/holdout` };
const input = (name: keyof typeof artifacts) => {
  const prefix = artifacts[name], manifest = `${prefix}.setup.json`;
  const data = json(`${prefix}.json`);
  assert.deepEqual(data.setup, json(manifest), name);
  if (name === 'siltgate') {
    const registrationPath = `${evidence}/regression-round4/registration`;
    assert.equal(hash(`${registrationPath}.json`), readFileSync(`${registrationPath}.sha256`, 'utf8').trim());
    const { siltgateRanges, sha256 } = json(`${registrationPath}.json`);
    const registered = siltgateRanges.find((row: { name: string }) => row.name === 'siltgate');
    assert.equal(registered.first, data.setup.firstSeed);
    assert.equal(registered.last, data.setup.lastSeed);
    assert.equal(registered.count, data.setup.samples);
    assert.equal(data.setup.hash['scripts/balance/pve30-dungeons.ts'], sha256['scripts/balance/pve30-dungeons.ts']);
  } else {
    assert.equal(hash(manifest), readFileSync(`${prefix}.setup.sha256`, 'utf8').trim(), name);
  }
  return data;
};
const upper = input('upper'), control = input('control'), gates = input('expedition'), deep = input('deep'), siltgate = input('siltgate');
assert.equal(control.parity, 32);
const rules = RULES_V3;
const sale = rules.inventory.salvageSellValue;
assert.equal(sale, 4);
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
const within = (x: number, min: number, max: number) => x >= min && x <= max;
const cases = { 'ashvault-foundry': [22, 120, 1450, 6, 110, 20], 'skychain-bastion': [27, 150, 1800, 7, 115, 22] } as const;
const upgradeCandidate = { roomXp: 315, bossXp: 310, challengeBossXp: Math.floor(310 * 1.25) };
const rarity = { expedition: [.7, .25, .05], standard: [.4, .45, .15], challenge: [.3, .5, .2], deep: [.3, .5, .2] };

function partyRewards(profiles: [number, number, number, number][], roomXp: number, bossXp: number, roomGold: number, bossGold: number,
  chestSalvage: number, mode: 'standard' | 'challenge', cost: number, samples: number) {
  const challenge = mode === 'challenge';
  const rooms = mean(profiles.map(row => row.slice(0, 3).reduce((sum, x) => sum + x, 0))) / samples;
  const boss = mean(profiles.map(row => row[3])) / samples;
  const xp = rooms * roomXp + boss * (challenge ? Math.floor(bossXp * 1.25) : bossXp);
  const gold = rooms * roomGold + boss * bossGold;
  const salvage = boss * (chestSalvage + (challenge ? 3 : 0));
  const gear = rooms * .06 + boss * (challenge ? 1 : .65);
  const salvageIfFull = gear * rarity[mode].reduce((sum, chance, r) => sum + (3 + r) * chance, 0);
  return { rooms, boss, xp, gold, salvage, gear, goldAndSalvage: gold + salvage * sale,
    goldAndSalvageFullBag: gold + (salvage + salvageIfFull) * sale, xpPerStamina: xp / cost, goldPerStamina: gold / cost,
    salvagePerStamina: salvage / cost, gearPerStamina: gear / cost };
}

const xpRows = upper.results.filter((row: any) => row.cell.variant === 'mixed').map((row: any) => {
  const { dungeon, humans, mode, potionCount: potions } = row.cell as { dungeon: keyof typeof cases; humans: number; mode: 'standard' | 'challenge'; potionCount: number };
  const [site, roomXp, bossXp, roomGold, bossGold, chestSalvage] = cases[dungeon];
  const troll = control.results.find((r: any) => r.cell.site === site && r.cell.humans === humans && r.cell.potions === potions);
  assert(troll && troll.timeouts === 0 && troll.raw.length === control.setup.samples && row.rawHumanRewardMasks.length === upper.setup.samples);
  const humanWins = Array.from({ length: humans }, (_, seat) => [0, 1, 2, 3].map(stage =>
    row.rawHumanRewardMasks.reduce((n: number, run: number[]) => n + Number(((run[stage] ?? 0) & 1 << seat) !== 0), 0))) as [number, number, number, number][];
  assert.deepEqual(humanWins, row.humanRoundWins);
  const trollXp = mean(troll.raw.flat().map((value: { xp: number }) => value.xp));
  assert.equal(trollXp, troll.payout.xp);
  const cost = mean(troll.cost);
  const payout = partyRewards(humanWins, roomXp, bossXp, roomGold, bossGold, chestSalvage, mode, cost, upper.setup.samples);
  const delta = (value: number) => value / trollXp - 1;
  const hypotheticalXp = site === 27 ? partyRewards(humanWins, upgradeCandidate.roomXp, upgradeCandidate.bossXp, roomGold, bossGold, chestSalvage,
    mode, cost, upper.setup.samples).xp : null;
  return { dungeon, site, humans, mode, potions, cost, humanWins, cleared: row.clearRate, timeouts: row.timeouts, payout,
    troll: { ...troll.payout, goldAndSalvage: troll.payout.gold + troll.payout.salvage * sale, xpPerStamina: trollXp / cost },
    relativeXp: delta(payout.xp), hypotheticalXp, hypotheticalRelativeXp: hypotheticalXp === null ? null : delta(hypotheticalXp) };
});
const partyBest = ([2, 3] as const).flatMap(humans => ([0, 1] as const).map(potions => {
  const matching = xpRows.filter((row: any) => row.site === 27 && row.humans === humans && row.potions === potions);
  assert.equal(matching.length, 2);
  return { humans, potions, actual: matching.toSorted((a: any, b: any) => b.payout.xp - a.payout.xp)[0],
    rewardOnly: matching.toSorted((a: any, b: any) => b.hypotheticalXp - a.hypotheticalXp)[0] };
}));

const gear = { ...upper.setup.gear, 15: siltgate.setup.equipment[15], 17: siltgate.setup.equipment[17],
  30: { weapons: [[30, 1000, 4], [29, 1100, 3]], armor: [[9, 5], [8, 4], [14, 11], [5, 4]] } };
const tiers = [10, 15, 17, 20, 22, 25, 27, 30];
const names = ['weapon1', 'weapon2', 'offHand', 'head', 'body', 'feet'] as const;
const empty: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
const rarities = ['common', 'uncommon', 'rare'] as const;
type Template = typeof names[number];
function drop(tier: number, index: number, rarityIndex: number): ItemInstance {
  const rarity = rarities[rarityIndex];
  const { weapons, armor } = gear[tier];
  const weapon = index < 2;
  const [damage, intervalMs, weight] = weapon ? weapons[index] : [0, 0, armor[index - 2][1]];
  const multiple = Math.round(rules.rarities[rarity].stats * 100);
  const id = `${names[index]}:${tier}:${rarity}`;
  return { id, ownerId: 'balance-fixture', catalogId: id, catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'], rarity,
    stats: { damage: Math.round(damage * multiple) / 100, intervalMs, weight, armor: weapon ? 0 : Math.round(armor[index - 2][0] * multiple) / 100,
      attributes: empty }, origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}
function priorBuild(level: number, prior: number, hands: 1 | 2): BuildSnapshot {
  if (prior === 10) return buildAt(level, hands === 1 ? 'guardian' : 'duelist', hands === 1 ? 'sword' : 'bow', hands === 1 ? 'heavy' : 'light');
  return { rulesVersion: 'v3', classId: hands === 1 ? 'guardian' : 'duelist', stance: hands === 1 ? 'defensive' : 'balanced', allocations: helperAllocations(level),
    equipment: { weapon: drop(prior, hands - 1, 0), offHand: hands === 1 ? drop(prior, 2, 0) : null, head: drop(prior, 3, 0), body: drop(prior, 4, 0), feet: drop(prior, 5, 0) } };
}
function compatible(template: Template, hands: 1 | 2) {
  return template === 'weapon1' ? hands === 1 : template === 'weapon2' ? hands === 2 : template !== 'offHand' || hands === 1;
}
function useful(tier: number, build: BuildSnapshot, i: number, r: number, cost: number) {
  const slot: EquipmentSlot = i < 2 ? 'weapon' : names[i] as EquipmentSlot;
  const before = deriveStats(build, rules);
  const after = deriveStats({ ...build, equipment: { ...build.equipment, [slot]: drop(tier, i, r) } }, rules);
  if (activityCost(cost, after.overload) > activityCost(cost, before.overload)) return false;
  if (i < 2) {
    const dps = (stats: typeof before) => (stats.weaponDamage + stats.attributes.strength * rules.combat.strengthDamage) / stats.weaponIntervalMs;
    return dps(after) > dps(before);
  }
  const mitigation = (armor: number) => Math.min(rules.combat.maximumArmorReduction, armor * rules.combat.armorReductionPerPoint);
  return mitigation(after.armor) > mitigation(before.armor);
}
type LootSource = { tier: number; channel: keyof typeof rarity; rate: number; win: number; cost: number; earlyRooms: number };
const sources = tiers.slice(1).flatMap<LootSource>(tier => {
  const expedition = gates.result.find((row: any) => row.route.level === tier);
  if (expedition) {
    const entry = expedition.runs.find((row: any) => row.priorRepresentative && row.recipe.classId === 'guardian');
    const delving = deep.results.find((row: any) => row.depth === tier && row.mixedCase.uncommonSlots.length === 0);
    const rates = { 15: .8, 20: .85, 25: .9, 30: 1 } as Record<number, number>;
    return [
      { tier, channel: 'expedition' as const, rate: expedition.route.chance, win: entry.winRate, cost: 30, earlyRooms: 0 },
      { tier, channel: 'deep' as const, rate: rates[tier], win: delving.clearRate, cost: 45, earlyRooms: 0 },
    ];
  }
  const party = tier === 17 ? null : upper.results.find((r: any) => !r.cell.variant && !r.cell.potionCount && r.cell.tier === tier - 2
    && r.cell.mode === 'standard' && r.cell.humans === 3);
  const challenge = tier === 17 ? null : upper.results.find((r: any) => !r.cell.variant && !r.cell.potionCount && r.cell.tier === tier - 2
    && r.cell.mode === 'challenge' && r.cell.humans === 3);
  const silt = (mode: string) => siltgate.results.find((r: any) => r.cell.candidate === 'candidate' && r.cell.tier === 15
    && r.cell.mode === mode && r.cell.humans === 3 && !r.cell.mixedArmor && !r.cell.potions && !r.cell.rotation).clearRate;
  return [
    { tier, channel: 'standard' as const, rate: .65, win: party?.clearRate ?? silt('standard'), cost: 40, earlyRooms: 3 },
    { tier, channel: 'challenge' as const, rate: 1, win: challenge?.clearRate ?? silt('challenge'), cost: 40, earlyRooms: 3 },
  ];
});
const quantile = (hit: number, q: number) => hit === 0 ? null : hit >= 1 ? 1 : Math.ceil(Math.log1p(-q) / Math.log1p(-hit));
const distribution = (hit: number) => ({ chance: hit, p50: quantile(hit, .5), p90: quantile(hit, .9) });
const acquisition = sources.flatMap(source => ([1, 2] as const).map(hands => {
  const priorTier = tiers[tiers.indexOf(source.tier) - 1];
  const build = priorBuild(source.tier, priorTier, hands);
  const weights = rarity[source.channel];
  const upgradeWeight = names.reduce((sum, name, i) => compatible(name, hands) ? sum + weights.reduce((n, p, r) =>
    n + Number(useful(source.tier, build, i, r, source.cost)) * p / names.length, 0) : sum, 0);
  const usefulProbability = (chance: number) => chance * upgradeWeight;
  const rareProbability = (chance: number) => chance * weights[2];
  const desiredProbability = (chance: number) => chance / names.length;
  const metrics = (f: (chance: number) => number) => {
    const roomMiss = (1 - f(.06)) ** source.earlyRooms, bossHit = f(source.rate);
    return { fullClear: distribution(1 - roomMiss * (1 - bossHit)), attempt: distribution(1 - roomMiss * (1 - source.win * bossHit)) };
  };
  return { tier: source.tier, channel: source.channel, hands, priorTier, upgradeWeight, clearRate: source.win,
    firstUseful: metrics(usefulProbability), firstRare: metrics(rareProbability), firstDesiredBody: metrics(desiredProbability) };
}));

const report = { sources: Object.fromEntries(Object.values(artifacts).flatMap(prefix => [`${prefix}.json`, `${prefix}.setup.json`].map(path => [path, hash(path)]))),
  xp: { target: [.10, .25], pass: partyBest.every(row => within(row.actual.relativeXp, .10, .25)),
    controls: { runs: control.results.length * control.setup.samples, parity: control.parity, timeouts: control.results.reduce((n: number, row: any) => n + row.timeouts, 0) },
    partyBest, rows: xpRows, rewardOnly: { ...upgradeCandidate, projectedPass: partyBest.every(row => within(row.rewardOnly.hypotheticalRelativeXp, .10, .25)),
      scope: 'Reprice frozen win masks. A fresh holdout would verify a later approved reward change.' } },
  acquisition: { target: [2, 6], rows: acquisition,
    criterion: 'A same-hands weapon strictly raises pre-armor DPS, or a compatible armor piece strictly raises mitigation below the v3 clamp, without raising entry stamina. Compare one piece at a time to Common prior tier. Test 1h Guardian and 2h Duelist.' ,
    model: 'Exact independent loot-roll distributions. Dungeon full clear includes 3 room chances and boss chance. Attempt distribution assumes room completion; late members are evaluated separately in the raw eligible-seat reward audit. Deep combat rate is the matching Common control, used here as a pace reference. Overflow quantity uses 3/4/5 piece yields and unchanged saleable Salvage value.' },
};
writeFileSync(`${folder}/rewards-summary.json`, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify({ xpPass: report.xp.pass, formula: report.xp.rewardOnly, rows: partyBest.map(row => ({ humans: row.humans, potions: row.potions,
  current: row.actual.relativeXp, projected: row.rewardOnly.hypotheticalRelativeXp })), acquisition: acquisition.map(row => [row.tier, row.channel, row.hands, row.firstUseful.fullClear.p50]) }, null, 2));

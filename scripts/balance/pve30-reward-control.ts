// Compare retained Troll Hall with the exact frozen human kits in new PvE trials.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { hiredRolesFor, helperAllocations, planDungeonRun, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { Attributes, BuildSnapshot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { buildAt } from './verify-v3.ts';

type Kit = { weapons: [number, number, number][]; armor: [number, number][] };
type Site = 17 | 22 | 27;
const [directory, upperSetupPath, namespace, firstArg, countArg, siltgateSetupPath] = process.argv.slice(2);
const first = Number(firstArg), samples = Number(countArg);
assert(directory && upperSetupPath && /^pve30-reward-control-20261126-r[45]-[a-z0-9-]+$/.test(namespace));
const screen = namespace === 'pve30-reward-control-20261126-r5-screen';
if (namespace.startsWith('pve30-reward-control-20261126-r5-')) assert(siltgateSetupPath);
assert(Number.isSafeInteger(first) && first >= 0 && Number.isSafeInteger(samples) && samples > 0);
assert(relative(process.cwd(), resolve(directory)).replaceAll('\\', '/').startsWith('.superpowers/pve30/'));
const upper = JSON.parse(readFileSync(upperSetupPath, 'utf8')) as { gear: Record<number, Kit> };
const siltgate = siltgateSetupPath ? JSON.parse(readFileSync(siltgateSetupPath, 'utf8')) as { equipment: Record<number, Kit> } : null;
const rules = RULES_V3;
assert.equal(CATALOG_V1.dungeons['troll-hall'].fullRewardsMaxLevel, null);
assert.equal(3 * rules.dungeon.rewardsById['troll-hall'].room.xp + rules.dungeon.rewardsById['troll-hall'].major.xp, 1070);
const profiles = [
  { classId: 'guardian', stance: 'defensive', hands: 1 },
  { classId: 'berserker', stance: 'offensive', hands: 1 },
  { classId: 'duelist', stance: 'balanced', hands: 2 },
] as const;
const empty: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
function piece(slot: string, tier: number, damage: number, intervalMs: number, weight: number, armor: number, rarity: ItemInstance['rarity']): ItemInstance {
  const id = `${slot}-${rarity}-${tier}`;
  return { id, ownerId: 'balance-fixture', catalogId: id, catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'],
    rarity, stats: { damage, intervalMs, weight, armor, attributes: empty }, origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}
function mixed(site: 22 | 27, seat: 0 | 1 | 2) {
  const profile = profiles[seat];
  const prior = site === 22 ? 20 : 25;
  const tier = seat === 1 ? site : prior;
  const level = site + seat * (site === 22 ? 2 : 1);
  const { weapons, armor } = upper.gear[tier];
  const rarity = seat === 0 ? 'uncommon' : 'common';
  const arm = (slot: string, index: number) => piece(slot, tier, 0, 0, armor[index][1], Math.round(armor[index][0] * (seat === 0 ? 1.15 : 1) * 100) / 100, rarity);
  const [damage, interval, weight] = weapons[profile.hands - 1];
  const adjustedDamage = seat === 0 ? Math.round(damage * 115) / 100 : seat === 2 ? damage + (prior === 20 ? 4 : 5) : damage;
  const equipment = { weapon: piece('weapon', tier, adjustedDamage, interval, weight, 0, rarity), offHand: profile.hands === 2 ? null : arm('offHand', 0),
    head: arm('head', 1), body: arm('body', 2), feet: arm('feet', 3) };
  const build: BuildSnapshot = { rulesVersion: rules.version, classId: profile.classId, stance: profile.stance, allocations: helperAllocations(level), equipment };
  return { level, build };
}

function matchingSiltgate(seat: 0 | 1 | 2) {
  assert(siltgate);
  const level = 17;
  const profile = profiles[seat];
  const { weapons, armor } = siltgate.equipment[level];
  const arm = (slot: string, index: number) => piece(slot, level, 0, 0, armor[index][1], armor[index][0], 'common');
  const [damage, interval, weight] = weapons[profile.hands - 1];
  const equipment = { weapon: piece('weapon', level, damage, interval, weight, 0, 'common'),
    offHand: profile.hands === 2 ? null : arm('offHand', 0), head: arm('head', 1), body: arm('body', 2), feet: arm('feet', 3) };
  const build: BuildSnapshot = { rulesVersion: rules.version, classId: profile.classId, stance: profile.stance,
    allocations: helperAllocations(level), equipment };
  return { level, build };
}

const originalPath = 'supabase/functions/_shared/domain/dungeon.ts';
const original = readFileSync(originalPath, 'utf8');
const validatorCall = 'snapshot: frozenDungeonHumanFighter(seat.build, seat.level, retained)';
assert.equal(original.split(validatorCall).length, 2);
const adapter = original.replace(/from '([.][^']+)'/g, (_, path: string) => `from '${pathToFileURL(resolve(dirname(originalPath), path)).href}'`)
  .replace(validatorCall, 'snapshot: makeFighter(seat.build, \'expedition\', retained)');
mkdirSync(directory, { recursive: true });
const adapterPath = `${directory}/troll-control.engine.ts`;
writeFileSync(adapterPath, adapter, { flag: 'wx' });
const sampler = 'scripts/balance/pve30-reward-control.ts';
const domain = 'supabase/functions/_shared/domain';
const dependencies = [sampler, adapterPath, upperSetupPath, 'scripts/balance/verify-v3.ts', 'docs/superpowers/specs/2026-11-26-pve30-design.md',
  ...(siltgateSetupPath ? [siltgateSetupPath, 'scripts/balance/pve30-dungeons.ts'] : []),
  ...readdirSync(domain).filter(name => name.endsWith('.ts')).sort().map(name => `${domain}/${name}`)];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sites: Site[] = screen ? [17] : siltgate ? [17, 22, 27] : [22, 27];
const partySizes = siltgate ? [2, 3] : [1, 2, 3];
const cells = sites.flatMap(site => partySizes.flatMap(humans => [0, 1].map(potions => ({ site, humans, potions }))));
const seedAt = (site: number, seed: number) => `${namespace}:troll-hall:${site}:${seed}`;
const setup = { registeredAt: new Date().toISOString(), first, samples, cells, namespace,
  seedRanges: { control: sites.map(site => [seedAt(site, first), seedAt(site, first + samples - 1)]), parity: [`${namespace}:parity:0`, `${namespace}:parity:31`] },
  method: 'Native v3 Troll Hall planner including helper roles, entry-armor boss sizing, per-human rewards and equipment rolls. For projected gear only, bypass the v1 catalog validator and feed the identical frozen PvE build as in the upper candidate. Legacy valid inputs execute in both planners and must have full deep equality.',
  quantities: 'Per attempt/per eligible human. Draws include failed rooms and members downed before the boss. The control keeps full rewards above level 12.',
  sources: Object.fromEntries(dependencies.map(path => [path, hash(path)])) };
const manifestPath = `${directory}/troll-control.setup.json`;
writeFileSync(manifestPath, `${JSON.stringify(setup, null, 2)}\n`, { flag: 'wx' });
writeFileSync(`${directory}/troll-control.setup.sha256`, `${hash(manifestPath)}\n`, { flag: 'wx' });
writeFileSync(`${directory}/troll-control.runner.ts.txt`, readFileSync(sampler), { flag: 'wx' });

const loaded = await import(pathToFileURL(resolve(adapterPath)).href) as { planDungeonRun: typeof planDungeonRun };
const controlPlan = loaded.planDungeonRun;
function makeInput(site: Site, humans: number, potions: number, legacy = false) {
  const humanSeats = ([0, 1, 2] as const).slice(0, humans).map(seat => {
    const { level, build } = legacy ? { level: site, build: { ...buildAt(site, profiles[seat].classId,
      seat === 2 ? 'bow' : 'sword', seat === 0 ? 'heavy' : 'light'), stance: profiles[seat].stance } }
      : site === 17 ? matchingSiltgate(seat) : mixed(site, seat);
    return { seat, kind: 'human' as const, gladiatorId: `seat:${seat}`, activityId: `activity:${seat}`, name: profiles[seat].classId,
      level, build, ...(potions ? { healthPotion: { count: potions, belowPercent: 40 as const } } : {}) };
  });
  const hired = hiredRolesFor(humanSeats.map(seat => seat.build.stance)).map((role, n) =>
    ({ kind: 'hireling' as const, role, seat: (humans + n) as 1 | 2 }));
  const seats: DungeonSeat[] = [...humanSeats, ...hired];
  return { kind: 'dungeon' as const, dungeonId: 'troll-hall' as const, runId: 'reward-control', rulesVersion: rules.version, startsAtMs: 0, slotIndex: 0, seats };
}
for (let index = 0; index < 32; index++) {
  const inputs = makeInput(27, 1 + index % 3, index % 2, true);
  const seed = `${namespace}:parity:${index}`;
  assert.deepEqual(controlPlan(inputs, seed, rules), planDungeonRun(inputs, seed, rules));
}
const results = cells.map(cell => {
  const input = makeInput(cell.site, cell.humans, cell.potions);
  const cost = input.seats.flatMap(seat => seat.kind === 'human' ? [activityCost(40, deriveStats(seat.build, rules).overload)] : []);
  const raw = [];
  let timeouts = 0;
  for (let index = first; index < first + samples; index++) {
    const plan = controlPlan(input, seedAt(cell.site, index), rules);
    timeouts += plan.fights.reduce((n, fight) => n + Number(fight.log.durationMs === rules.combat.maximumDurationMs), 0);
    raw.push(plan.outcomes.map(outcome => ({ xp: outcome.rewards.xp, money: outcome.rewards.money,
      salvage: outcome.rewards.loot.filter(item => item.catalogId === 'salvage').reduce((n, item) => n + item.quantity, 0),
      gear: outcome.rewards.loot.filter(item => item.catalogId !== 'salvage').length, boss: outcome.success,
      potionSpent: plan.fights.reduce((n, fight) => n + fight.log.events.filter(event => event.kind === 'potion' && event.drinkerId === outcome.gladiatorId).length, 0) })));
  }
  const members = raw.flat();
  const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const payout = { xp: average(members.map(row => row.xp)), gold: average(members.map(row => row.money)), salvage: average(members.map(row => row.salvage)),
    gear: average(members.map(row => row.gear)), boss: average(members.map(row => Number(row.boss))), potionSpent: average(members.map(row => row.potionSpent)) };
  console.log(JSON.stringify({ cell, cost, payout, timeouts }));
  return { cell, cost, payout, timeouts, raw };
});
for (const path of dependencies) assert.equal(hash(path), setup.sources[path], `Source changed: ${path}`);
writeFileSync(`${directory}/troll-control.json`, `${JSON.stringify({ setup, parity: 32, results })}\n`, { flag: 'wx' });

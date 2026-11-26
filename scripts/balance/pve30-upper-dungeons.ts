// Balance evidence only. Preserve the retained party loop and inject the approved new boss moves.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decimal, fractionValue, makeFighter, multiply } from '../../supabase/functions/_shared/domain/combat.ts';
import { entryArmor, helperAllocations, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { simulateSkirmish, type SkirmishInput, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { participantPotion, type HealthPotionBelow } from '../../supabase/functions/_shared/domain/potions.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { Attributes, BuildSnapshot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { wilson } from './sims.ts';

const rules = RULES_V3;
const cases = {
  'ashvault-foundry': { level: 22, prior: 20, runnerHp: 260, runnerDamage: 27, runnerMs: 1100, runnerArmor: 6,
    majorHp: [2600, 3050, 3725], majorDamage: 42, majorMs: 1275, majorArmor: 11, roomXp: 120, bossXp: 1450 },
  'skychain-bastion': { level: 27, prior: 25, runnerHp: 330, runnerDamage: 33, runnerMs: 1075, runnerArmor: 8,
    majorHp: [3200, 3725, 4515], majorDamage: 49, majorMs: 1250, majorArmor: 13, roomXp: 150, bossXp: 1800 },
} as const;
type DungeonId = keyof typeof cases;
type Tier = 20 | 22 | 25 | 27;
type Kit = { weapons: readonly (readonly [number, number, number])[]; armor: readonly (readonly [number, number])[] };
type Override = { oneHandIntervalMs: number; twoHandDamage: number; headArmor: number; bodyArmor: number; feetArmor: number };
type Mode = 'standard' | 'challenge';
type Pressure = { bossDamage?: number; bossHpFactor?: number; recovery?: number; hireFactor?: number };
type Tuning = { id: string; dungeon: DungeonId; mode: Mode; humans?: 1 | 2 | 3; pressure: Pressure };
type Cell = { dungeon: DungeonId; humans: 1 | 2 | 3; mode: Mode; tier: Tier; potionCount: number; candidate?: string;
  variant?: 'weak' | 'mixed' | 'bots' | 'max-armor'; potionBelow?: HealthPotionBelow };
const initialGear: Record<Tier, Kit> = {
  20: { weapons: [[24, 1400, 6], [20, 1100, 3]], armor: [[7.5, 5], [5, 1], [9, 5], [3.5, 2]] },
  22: { weapons: [[23, 1000, 4], [27, 1200, 6]], armor: [[8, 5], [7, 4], [13, 11], [4.5, 4]] },
  25: { weapons: [[29, 1400, 6], [24, 1100, 3]], armor: [[8.5, 5], [5.5, 1], [10, 5], [4, 2]] },
  27: { weapons: [[27, 1000, 4], [31, 1200, 6]], armor: [[9, 5], [7.5, 4], [14, 11], [5, 4]] },
};
const profiles = [
  { classId: 'guardian', stance: 'defensive', hands: 1 },
  { classId: 'berserker', stance: 'offensive', hands: 1 },
  { classId: 'duelist', stance: 'balanced', hands: 2 },
] as const;
const empty: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
const nativePath = 'supabase/functions/_shared/domain/party-combat.ts';
const [argument, seedArgument = '92000', countArgument = '2000', gearPath, mode = 'first', tuningPath] = process.argv.slice(2);
const start = Number(seedArgument), samples = Number(countArgument);
if (!argument || !gearPath || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(samples) || samples < 1
  || !['first', 'sensitivity', 'retune'].includes(mode) || mode === 'retune' && !tuningPath) {
  throw new RangeError('Usage: node pve30-upper-dungeons.ts <evidence prefix> <first seed> <samples> <expedition setup> [first|sensitivity|retune] [tuning JSON]');
}
const output = resolve(argument);
assert(relative(process.cwd(), output).replaceAll('\\', '/').startsWith('.superpowers/pve30/'));
const gearSource = JSON.parse(readFileSync(gearPath, 'utf8')) as { gearTuning: Record<20 | 25, Override> };
function retunedKit(tier: 20 | 25): Kit {
  const row = initialGear[tier], override = gearSource.gearTuning[tier];
  assert(override && Object.values(override).every(value => Number.isFinite(value) && value > 0));
  const [oneHanded, twoHanded] = row.weapons;
  const [shield, head, body, boots] = row.armor;
  return { weapons: [[oneHanded[0], override.oneHandIntervalMs, oneHanded[2]], [override.twoHandDamage, twoHanded[1], twoHanded[2]]],
    armor: [shield, [override.headArmor, head[1]], [override.bodyArmor, body[1]], [override.feetArmor, boots[1]]] };
}
const gear = { ...initialGear, 20: retunedKit(20), 25: retunedKit(25) };
const tuning = tuningPath ? JSON.parse(readFileSync(tuningPath, 'utf8')) as { candidates: Tuning[]; cells?: Cell[]; protocol: unknown } : undefined;
assert(!tuning || tuning.candidates.length > 0);
const pressureFor = (cell: Cell) => tuning?.candidates.find(row => row.id === cell.candidate && row.dungeon === cell.dungeon
  && row.mode === cell.mode && (row.humans === undefined || row.humans === cell.humans))?.pressure ?? {};

function item(slot: string, tier: Tier, damage: number, intervalMs: number, weight: number, armor: number,
  rarity: ItemInstance['rarity'] = 'common'): ItemInstance {
  const id = `${slot}-${rarity}-${tier}`;
  return { id, ownerId: 'balance-fixture', catalogId: id, catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'],
    rarity, stats: { damage, intervalMs, weight, armor, attributes: empty },
    origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}

function party(cell: Cell): SkirmishUnit[] {
  const { level, prior } = cases[cell.dungeon];
  return profiles.map((profile, seat) => {
    const human = seat < cell.humans;
    const bot = !human && cell.variant === 'bots';
    const mixed = human && cell.variant === 'mixed';
    const maxArmor = human && cell.variant === 'max-armor';
    const weak = human && cell.variant === 'weak';
    const tier = human ? mixed && seat === 1 ? level : cell.tier : prior;
    const entrantLevel = mixed ? level + seat * (level === 27 ? 1 : 2) : level;
    const { weapons, armor } = gear[tier];
    const armRarity = maxArmor ? 'rare' : mixed && seat === 0 ? 'uncommon' : 'common';
    const armFactor = armRarity === 'rare' ? 1.3 : armRarity === 'uncommon' ? 1.15 : 1;
    const arm = (slot: string, index: number) => item(slot, tier, 0, 0, armor[index][1], Math.round(armor[index][0] * armFactor * 100) / 100, armRarity);
    const [damage, interval, weight] = weapons[profile.hands - 1];
    const upgradedDamage = mixed && seat === 0 ? Math.round(damage * 115) / 100 : mixed && seat === 2 ? damage + (prior === 20 ? 4 : 5) : damage;
    const equipment = { weapon: item('weapon', tier, upgradedDamage, interval, weight, 0, mixed && seat === 0 ? 'uncommon' : 'common'),
      offHand: profile.hands === 2 ? null : arm('offHand', 0), head: weak ? null : arm('head', 1), body: arm('body', 2),
      feet: weak ? null : arm('feet', 3) } satisfies BuildSnapshot['equipment'];
    const allocations = helperAllocations(entrantLevel);
    if (weak) for (const attribute of Object.keys(allocations) as (keyof Attributes)[]) allocations[attribute] -= 2;
    const stats = makeFighter({ rulesVersion: rules.version, ...profile, allocations, equipment }, 'expedition', rules);
    const factor = decimal(pressureFor(cell).hireFactor ?? rules.dungeon.hiredMultiplier);
    const hp = multiply(decimal(stats.maxHealth), factor);
    const snapshot = human ? stats : { ...stats, maxHealth: Math.max(1, Number(hp.numerator / hp.denominator)),
      baseDamage: fractionValue(multiply(decimal(stats.baseDamage), factor)) };
    const id = `seat:${seat}`;
    return { id, gladiatorId: human || bot ? id : null, name: profile.classId, side: 0,
      role: human ? 'gladiator' : bot ? 'bot' : 'hireling', seat, snapshot };
  });
}

function bossHp(armor: number, knots: readonly [number, number, number]): number {
  const clamped = Math.max(10, Math.min(35, armor));
  return clamped <= 20 ? knots[0] + (clamped - 10) * (knots[1] - knots[0]) / 10
    : knots[1] + (clamped - 20) * (knots[2] - knots[1]) / 15;
}

function encounters(cell: Cell, allies: readonly SkirmishUnit[]) {
  const site = cases[cell.dungeon];
  const pressure = pressureFor(cell);
  const meanArmor = entryArmor(allies.filter(unit => unit.role === 'gladiator').map(unit => unit.snapshot.armor), rules);
  const majorHp = Math.round(bossHp(meanArmor, site.majorHp) * (pressure.bossHpFactor ?? (cell.mode === 'challenge' ? 1.15 : 1)));
  const runner = { name: 'Runner', maxHp: site.runnerHp, damage: site.runnerDamage, intervalMs: site.runnerMs, armor: site.runnerArmor };
  const guard = { name: 'Guard', maxHp: Math.round(runner.maxHp * 1.25), damage: Math.round(runner.damage * 1.1),
    intervalMs: runner.intervalMs + 150, armor: runner.armor + 2 };
  const caster = { name: 'Caster', maxHp: Math.round(runner.maxHp * .8), damage: Math.round(runner.damage * 1.15),
    intervalMs: runner.intervalMs - 50, armor: runner.armor - 2 };
  const boss = { name: 'Major', maxHp: majorHp, damage: pressure.bossDamage ?? site.majorDamage, intervalMs: site.majorMs, armor: site.majorArmor };
  const rooms = [[runner, runner, runner], [runner, runner, guard], [guard, caster, caster], [boss]].map((units, round) =>
    units.map((monster, index) => ({ id: `enemy:${round}:${index}`, gladiatorId: null, side: 1 as const,
      role: round === 3 ? 'major' as const : 'monster' as const, seat: null, name: monster.name,
      snapshot: monsterFighter({ ...monster, creature: 'dire-wolf', attributes: helperAllocations(site.level), stance: 'balanced' }, rules) })));
  return { rooms, meanArmor, majorHp };
}

function replaceOnce(source: string, pattern: string, value: string): string {
  assert.equal(source.split(pattern).length, 2, `Unexpected native source around ${pattern}`);
  return source.replace(pattern, value);
}

const native = readFileSync(nativePath, 'utf8');
const nativeBase = resolve(dirname(nativePath));
let adapter = native.replace(/from '([.][^']+)'/g, (_, path: string) => `from '${pathToFileURL(resolve(nativeBase, path)).href}'`);
adapter = replaceOnce(adapter, 'simulateSkirmish(input: SkirmishInput, seed: Seed): PartyBattleLog',
  "simulateSkirmish(input: SkirmishInput, seed: Seed, policy?: 'ashvault-foundry' | 'skychain-bastion'): PartyBattleLog");
adapter = replaceOnce(adapter, 'const turns = units.map(() => 0);', 'const turns = units.map(() => 0);\n  const sinceHalf = units.map(() => 0);');
adapter = replaceOnce(adapter, "const sweep = unit.role === 'major' && ++turns[index] % sweepEvery === 0;", `const major = unit.role === 'major';
        if (major) turns[index]++;
        const afterHalf = major && groupHp[index] * 2 <= attacker.maxHealth;
        if (afterHalf) sinceHalf[index]++;
        const sweep = major && (policy === 'ashvault-foundry' ? afterHalf && sinceHalf[index] % 3 === 0
          : turns[index] % sweepEvery === 0);
        const weakTarget = major && policy === 'skychain-bastion' && turns[index] > sweepEvery && turns[index] % sweepEvery === 1;`);
adapter = replaceOnce(adapter, 'if (sweep) targets = enemies;', `if (sweep) targets = enemies;
        else if (weakTarget) targets = [enemies.reduce((weakest, rival) => {
          const rivalShare = groupHp[rival] * units[weakest].snapshot.maxHealth;
          const weakShare = groupHp[weakest] * units[rival].snapshot.maxHealth;
          return rivalShare < weakShare || rivalShare === weakShare && units[rival].seat! < units[weakest].seat! ? rival : weakest;
        })];`);
adapter = replaceOnce(adapter, 'const damage = hit ? roundedDamage(attacker, defender, rules, critical, sweep ? sweepFactor : 1) : 0;',
  `const cap = major && policy ? Math.floor(defender.maxHealth * .3) : Infinity;
          const damage = hit ? Math.min(cap, roundedDamage(attacker, defender, rules, critical, sweep ? sweepFactor : 1)) : 0;`);
mkdirSync(dirname(output), { recursive: true });
const adapterPath = `${output}.engine.ts`;
writeFileSync(adapterPath, adapter, { flag: 'wx' });

const cells: Cell[] = tuning?.cells ?? (tuning ? tuning.candidates.flatMap(candidate => {
  const { dungeon, mode } = candidate;
  return ([1, 2, 3] as const).filter(humans => (mode === 'standard' || humans > 1) && (!candidate.humans || humans === candidate.humans))
    .map(humans => ({ dungeon, humans, mode, tier: cases[dungeon].prior, potionCount: 0, candidate: candidate.id }));
}) : (Object.keys(cases) as DungeonId[]).flatMap(dungeon => {
  const site = cases[dungeon], requested: Cell[] = [];
  for (const tier of mode === 'first' ? [site.prior] : [site.prior, site.level]) {
    for (const potionCount of mode === 'first' ? [0] : [0, 1, 2, 3]) {
      for (const humans of [1, 2, 3] as const) {
        requested.push({ dungeon, humans, mode: 'standard', tier, potionCount });
        if (humans > 1) requested.push({ dungeon, humans, mode: 'challenge', tier, potionCount });
      }
    }
  }
  return requested;
}));
assert(!tuning || cells.every(cell => tuning.candidates.filter(row => row.id === cell.candidate && row.dungeon === cell.dungeon
  && row.mode === cell.mode && (!row.humans || row.humans === cell.humans)).length === 1), 'Each cell must match one registered candidate');
const seedAt = (dungeon: DungeonId, index: number) => `pve30-upper-dungeons-20261126:${dungeon}:${index}`;
const sourcePaths = [adapterPath, gearPath, 'scripts/balance/pve30-upper-dungeons.ts', 'scripts/balance/sims.ts',
  ...(tuningPath ? [tuningPath, '.superpowers/pve30/siltgate-round2/holdout-input.json'] : []),
  'docs/superpowers/specs/2026-11-26-pve30-design.md',
  ...['catalog-v1', 'combat', 'combat-math', 'dungeon', 'party-combat', 'potions', 'random', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats']
    .map(name => `supabase/functions/_shared/domain/${name}.ts`)];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const setup = { registeredAt: new Date().toISOString(), samples, seedStart: start, mode, cells, cases, gear, profiles, ...(tuning ? { tuning } : {}),
  sources: Object.fromEntries(sourcePaths.map(path => [path, hash(path)])),
  seedRanges: (Object.keys(cases) as DungeonId[]).map(dungeon => ({ dungeon, first: seedAt(dungeon, start),
    last: seedAt(dungeon, start + samples - 1), rounds: [1, 4] })),
  bossInterpretation: 'Use pre-group HP for the phase and weakest-standing share. At or below half, count each Bellows Heart attack and sweep on each third. Chain Marshal follows each fourth-action sweep with a lowest-HP-share hit, ties by frozen seat order. Boss hits capped at floor(30% of target max HP).',
  kitInterpretation: 'Common previous expedition-tier for both entrant and role-matched hire. Sensitivity also includes matching tier and potion levels 0–3. Even level-appropriate allocated stats, profiles/roles as in the Siltgate balance harness. Hire health/damage uses the registered factor or the retained 0.90 default.',
  exclusions: 'This runner samples combat and room eligibility. Actual settlement and stage reveal integration have separate implementation-level coverage.',
};
const setupJson = JSON.stringify(setup, null, 2) + '\n';
writeFileSync(`${output}.setup.json`, setupJson, { flag: 'wx' });
writeFileSync(`${output}.setup.sha256`, `${hash(`${output}.setup.json`)}\n`, { flag: 'wx' });
writeFileSync(`${output}.runner.ts.txt`, readFileSync('scripts/balance/pve30-upper-dungeons.ts'), { flag: 'wx' });
const { simulateSkirmish: bossFight } = await import(pathToFileURL(adapterPath).href) as {
  simulateSkirmish: (input: SkirmishInput, seed: string, policy?: DungeonId) => ReturnType<typeof simulateSkirmish>;
};
assert.equal(rules.dungeon.sweepEvery, 4);
assert.equal(rules.dungeon.sweepFactor, .6);

const results = cells.map(cell => {
  const allies = party(cell), encounter = encounters(cell, allies);
  const counts = [0, 0, 0, 0], bossTimes: number[] = [];
  const humanRoundWins = Array.from({ length: cell.humans }, () => [0, 0, 0, 0]);
  const raw: number[][] = [];
  const rawHumanRewardMasks: number[][] = [];
  const pressure = pressureFor(cell);
  const recovery = pressure.recovery ?? (cell.mode === 'standard' ? .2 : .1);
  let timeouts = 0, maxBossHit = 0, parityChecks = 0;
  for (let i = 0; i < samples; i++) {
    let standing = allies;
    const available = allies.map(unit => unit.role === 'gladiator' ? cell.potionCount : 0);
    const trip: number[] = [];
    const rewardMasks: number[] = [];
    for (const [round, opponents] of encounter.rooms.entries()) {
      const units = standing.map(unit => {
        const left = available[unit.seat!];
        const belowPercent = cell.potionBelow ?? 40;
        const potion = left && belowPercent ? participantPotion(unit.snapshot, { count: cell.potionCount, belowPercent }, left, rules) : undefined;
        return potion ? { ...unit, potion } : unit;
      });
      const input: SkirmishInput = { battleId: `${cell.dungeon}:${round + 1}`, rulesVersion: rules.version, rules, units: [...units, ...opponents] };
      const seed = `${seedAt(cell.dungeon, start + i)}:fight:${round + 1}`;
      const log = round === 3 ? bossFight(input, seed, cell.dungeon) : simulateSkirmish(input, seed);
      if (i < 8) {
        assert.deepEqual(bossFight(input, seed), round === 3 ? simulateSkirmish(input, seed) : log);
        parityChecks++;
      }
      timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
      for (const event of log.events) {
        if (event.kind === 'potion') {
          const seat = units.find(unit => unit.id === event.drinkerId)?.seat;
          assert(typeof seat === 'number' && available[seat] > 0);
          available[seat]--;
        } else if (event.kind === 'attack' && round === 3 && event.attackerId === opponents[0].id) {
          const defender = units.find(unit => unit.id === event.defenderId);
          assert(defender);
          maxBossHit = Math.max(maxBossHit, event.damage / defender.snapshot.maxHealth);
        }
      }
      trip.push((log.winnerSide === 0 ? 1 : -1) * log.durationMs);
      const rewardMask = log.winnerSide === 0
        ? units.reduce((mask, unit) => unit.role === 'gladiator' ? mask | 1 << unit.seat! : mask, 0) : 0;
      rewardMasks.push(rewardMask);
      if (log.winnerSide !== 0) break;
      counts[round]++;
      for (const unit of units) if (unit.role === 'gladiator') humanRoundWins[unit.seat!][round]++;
      if (round === 3) bossTimes.push(log.durationMs / 1000);
      standing = standing.flatMap((unit, index) => {
        const hp = log.finalHp[index], maxHp = unit.snapshot.maxHealth;
        return hp === 0 ? [] : [{ ...unit, startingHealth: Math.min(maxHp, hp + Math.floor(recovery * maxHp)) }];
      });
      if (standing.length === 0) break;
    }
    raw.push(trip);
    rawHumanRewardMasks.push(rewardMasks);
  }
  bossTimes.sort((left, right) => left - right);
  const middle = Math.floor(bossTimes.length / 2), wins = counts[3];
  const result = { cell, pressure, meanArmor: encounter.meanArmor, bossHp: encounter.majorHp, roundWins: counts,
    clearRate: wins / samples, interval95: wilson(wins, samples), timeouts, maxBossHit, parityChecks,
    bossMedianSeconds: wins ? (bossTimes[middle] + bossTimes[Math.ceil(wins / 2) - 1]) / 2 : null, humanRoundWins };
  console.log(JSON.stringify(result));
  return { ...result, raw, rawHumanRewardMasks };
});
const replacement = results.flatMap(left => {
  const right = results.find(row => row.cell.dungeon === left.cell.dungeon && row.cell.mode === left.cell.mode
    && row.cell.humans === left.cell.humans + 1 && row.cell.tier === left.cell.tier && row.cell.potionCount === left.cell.potionCount
    && row.cell.candidate === left.cell.candidate && row.cell.variant === left.cell.variant && row.cell.potionBelow === left.cell.potionBelow);
  if (!right) return [];
  const gain = left.raw.filter((trip, i) => !(trip[3] > 0) && right.raw[i][3] > 0).length;
  const loss = left.raw.filter((trip, i) => trip[3] > 0 && !(right.raw[i][3] > 0)).length;
  const shift = (gain - loss) / samples;
  const error = samples > 1 ? 1.96 * Math.sqrt(((gain + loss) / samples - shift ** 2) / (samples - 1)) : 1;
  return [{ from: left.cell, to: right.cell, gain, loss, shift, interval95: [shift - error, shift + error] }];
});
for (const path of sourcePaths) assert.equal(hash(path), setup.sources[path], `Registered source changed: ${path}`);
writeFileSync(`${output}.json`, `${JSON.stringify({ setup, results, replacement })}\n`, { flag: 'wx' });

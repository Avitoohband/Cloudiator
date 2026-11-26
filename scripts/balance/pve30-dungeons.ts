// Offline balance only. The retained v3 engine already implements Siltgate's sweep.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { makeFighter, roundedDamage } from '../../supabase/functions/_shared/domain/combat.ts';
import { entryArmor, helperAllocations, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { simulateSkirmish, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { Attributes, BuildSnapshot, ClassId, FighterSnapshot, ItemInstance, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { wilson } from './sims.ts';

const rules = RULES_V3;
const level = 17;
const spec = 'docs/superpowers/specs/2026-11-26-pve30-design.md';
const profiles = [
  { classId: 'guardian', stance: 'defensive', hands: 1 },
  { classId: 'berserker', stance: 'offensive', hands: 1 },
  { classId: 'duelist', stance: 'balanced', hands: 2 },
] as const satisfies readonly { classId: ClassId; stance: Stance; hands: 1 | 2 }[];
const equipment = {
  15: { weapons: [[20, 1400, 6], [15, 1100, 3]], armor: [[6.5, 5], [4, 1], [8, 5], [3, 2]] },
  17: { weapons: [[18, 1000, 4], [21, 1200, 6]], armor: [[7, 5], [6.5, 4], [12, 11], [4, 4]] },
} as const;
type Tier = keyof typeof equipment;
type Profile = typeof profiles[number];
type Recipe = Readonly<{ tier: Tier; humans: number; potions: number; mode: 'standard' | 'challenge'; rotation: number;
  mixedArmor?: true; candidate?: string }>;
type Tuning = Readonly<{ id: string; soloHire?: number; duoHire?: number; challengeDuoHire?: number;
  challengeHp?: number; challengeRecovery?: number; challengeDamage?: number }>;
const cells: Recipe[] = [];
for (const rotation of [0, 1, 2]) {
  for (const tier of [15, 17] as const) for (const humans of [1, 2, 3]) {
    cells.push({ tier, humans, potions: 0, mode: 'standard', rotation });
    if (humans >= 2) cells.push({ tier, humans, potions: 0, mode: 'challenge', rotation });
  }
}
for (const tier of [15, 17] as const) for (const humans of [2, 3]) {
  cells.push({ tier, humans, potions: 2, mode: 'standard', rotation: 0 });
  cells.push({ tier, humans, potions: 2, mode: 'challenge', rotation: 0 });
}

const emptyAttributes: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
function item(tier: 10 | Tier, slot: string, damage: number, intervalMs: number, weight: number, armor: number): ItemInstance {
  const id = `${slot}-common-${tier}`;
  return { id, ownerId: 'balance-fixture', catalogId: id, catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'],
    rarity: 'common', stats: { damage, armor, weight, intervalMs, attributes: emptyAttributes },
    origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}

type EquipmentTable = Record<Tier, { weapons: readonly [readonly [number, number, number], readonly [number, number, number]];
  armor: readonly (readonly [number, number])[] }>;
function legacyArmor(id: 'iron-helmet' | 'heavy-armor' | 'heavy-boots'): ItemInstance {
  const catalogue = CATALOG_V1.items[`${id}:10:common`];
  return item(10, id, 0, 0, catalogue.stats.weight, catalogue.stats.armor);
}

function fighter(profile: Profile, gearTier: Tier, kit: EquipmentTable, mixedArmor: boolean): FighterSnapshot {
  const { weapons, armor } = kit[gearTier];
  const arm = (slot: string, index: number) => item(gearTier, slot, 0, 0, armor[index][1], armor[index][0]);
  const worn = { weapon: item(gearTier, 'weapon', ...weapons[profile.hands - 1], 0),
    offHand: profile.hands === 2 ? null : arm('offHand', 0), head: arm('head', 1),
    body: arm('body', 2), feet: arm('feet', 3) } satisfies BuildSnapshot['equipment'];
  if (mixedArmor && profile.classId !== 'duelist') {
    worn.body = legacyArmor('heavy-armor');
    if (profile.classId === 'guardian') {
      worn.head = legacyArmor('iron-helmet');
      worn.feet = legacyArmor('heavy-boots');
    }
  }
  return makeFighter({ rulesVersion: rules.version, classId: profile.classId, stance: profile.stance,
    allocations: helperAllocations(level), equipment: worn }, 'expedition', rules);
}

function startingParty({ humans, tier, rotation, mixedArmor, mode }: Recipe, kit: EquipmentTable, tuning?: Tuning): SkirmishUnit[] {
  const standardFactor = (humans === 1 ? tuning?.soloHire : tuning?.duoHire) ?? rules.dungeon.hiredMultiplier;
  const helperFactor = mode === 'challenge' ? tuning?.challengeDuoHire ?? standardFactor : standardFactor;
  return profiles.map((_, seat) => {
    const profile = profiles[(seat + rotation) % profiles.length];
    const human = seat < humans;
    const id = `seat:${seat}`;
    const stats = fighter(profile, human ? tier : 15, kit, human && mixedArmor === true);
    const snapshot = human ? stats : { ...stats, maxHealth: Math.floor(stats.maxHealth * helperFactor),
      baseDamage: stats.baseDamage * helperFactor };
    return { id, gladiatorId: human ? id : null, name: profile.classId, side: 0, role: human ? 'gladiator' : 'hireling', seat, snapshot };
  });
}

const runner = { name: 'Silt Runner', maxHp: 205, damage: 21, intervalMs: 1150, armor: 4 };
const guard = { name: 'Gate Guard', maxHp: Math.round(runner.maxHp * 1.25), damage: Math.round(runner.damage * 1.1),
  intervalMs: runner.intervalMs + 150, armor: runner.armor + 2 };
const caster = { name: 'Watercaller', maxHp: Math.round(runner.maxHp * .8), damage: Math.round(runner.damage * 1.15),
  intervalMs: runner.intervalMs - 50, armor: runner.armor - 2 };
const knots = [[10, 2050], [20, 2450], [35, 3050]] as const;
function boss(averageArmor: number, challenge: boolean, tuning?: Tuning) {
  const armor = Math.max(knots[0][0], Math.min(knots[2][0], averageArmor));
  const upper = armor <= knots[1][0] ? 1 : 2;
  const [x0, y0] = knots[upper - 1], [x1, y1] = knots[upper];
  const nativeHp = y0 + (armor - x0) * (y1 - y0) / (x1 - x0);
  return { name: 'The Sluicekeeper', maxHp: Math.round(nativeHp * (challenge ? tuning?.challengeHp ?? 1.15 : 1)),
    damage: challenge ? tuning?.challengeDamage ?? 35 : 35, intervalMs: 1300, armor: 9 };
}

function stages(major: ReturnType<typeof boss>): SkirmishUnit[][] {
  return [[runner, runner, runner], [runner, runner, guard], [guard, caster, caster], [major]].map((lineup, stage) =>
    lineup.map((monster, i) => ({ id: `enemy:${stage}:${i}`, gladiatorId: null, side: 1,
      role: stage === 3 ? 'major' : 'monster', seat: null, name: monster.name,
      snapshot: monsterFighter({ ...monster, creature: 'dire-wolf', attributes: helperAllocations(level), stance: 'balanced' }, rules) })));
}

const [arg, startArg = '41000', countArg = '2000', mode = 'initial', inputPath] = process.argv.slice(2);
const seedStart = Number(startArg), samples = Number(countArg);
if (!arg || !Number.isSafeInteger(seedStart) || seedStart < 0 || !Number.isSafeInteger(samples) || samples < 1
  || !['initial', 'first', 'prior', 'sensitivity', 'retune'].includes(mode)) {
  throw new RangeError('Usage: node pve30-dungeons.ts <evidence path> <seed start> <samples> [initial|first|prior|sensitivity|retune] [gear or retune JSON]');
}
const output = resolve(arg);
const retuneInput = mode === 'retune' && inputPath
  ? JSON.parse(readFileSync(inputPath, 'utf8')) as { candidates: Tuning[]; cells: Recipe[]; protocol?: unknown }
  : undefined;
if (mode === 'retune') assert(retuneInput?.candidates.length && retuneInput.cells.length && seedStart >= 70_000);
const kitPath = mode === 'retune' ? undefined : inputPath;
const kit: EquipmentTable = kitPath ? { ...equipment, 15: JSON.parse(readFileSync(kitPath, 'utf8')) } : equipment;
const sensitivityCells: Recipe[] = [];
for (const mixedArmor of [false, true]) for (const potions of [0, 1, 2, 3]) for (const humans of [1, 2, 3]) {
  const entry = { tier: 15, humans, potions, rotation: 0, ...(mixedArmor ? { mixedArmor: true as const } : {}) } as const;
  sensitivityCells.push({ ...entry, mode: 'standard' });
  if (humans >= 2) sensitivityCells.push({ ...entry, mode: 'challenge' });
}
const selected = retuneInput ? retuneInput.cells : mode === 'sensitivity' ? sensitivityCells
  : cells.filter(cell => mode === 'initial' || cell.rotation === 0 && cell.tier === (mode === 'first' ? 17 : 15));
const seedAt = (n: number) => `pve30-dungeons:2026-11-26:siltgate-cistern:${n}`;
const source = ['scripts/balance/pve30-dungeons.ts', 'scripts/balance/sims.ts', spec, ...(inputPath ? [inputPath] : []),
  ...['catalog-v1', 'combat', 'combat-math', 'party-combat', 'dungeon', 'random', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats', 'potions']
    .map(name => `supabase/functions/_shared/domain/${name}.ts`)];
const setup = { purpose: retuneInput ? 'Siltgate preregistered calibration' : 'Siltgate first slice', node: process.version, seedStart, samples,
  firstSeed: seedAt(seedStart), lastSeed: seedAt(seedStart + samples - 1),
  engine: 'Native v3. Assert the 30% final hit clamp is inactive for every defender before drawing.',
  hires: retuneInput ? 'Balanced level-17 allocation, Common tier 15, matching role and seat. Registered factors apply to max Health and base damage.'
    : 'Balanced level-17 allocation, Common tier 15, existing 0.90 health/damage; matching role and matching seat. No dungeon-specific hire modifiers are specified for Siltgate.',
  allocations: 'Balanced across all five stats, including creation points. Resume with current retune stats if tier 15 changes.',
  mixedArmor: 'Human Guardian retains tier-10 Common heavy head/body/feet; human Berserker retains tier-10 Common heavy body; human Duelist wears full tier-15 light. All use tier-15 weapon/shield. Hires remain on Common tier 15.',
  mode, cells: selected, ...(retuneInput ? { candidates: retuneInput.candidates, protocol: retuneInput.protocol } : {}), equipment: kit, profiles, runner, guard, caster, knots,
  hash: Object.fromEntries(source.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])) };
mkdirSync(dirname(output), { recursive: true });
writeFileSync(`${output}.setup.json`, `${JSON.stringify(setup, null, 2)}\n`, { flag: 'wx' });
if (retuneInput) writeFileSync(`${output}.runner.ts.txt`, readFileSync(source[0]), { flag: 'wx' });

assert.equal(rules.dungeon.sweepEvery, 4);
assert.equal(rules.dungeon.sweepFactor, .6);
const results = selected.map(cell => {
  const tuning = retuneInput?.candidates.find(candidate => candidate.id === cell.candidate);
  if (retuneInput) assert(tuning, `Missing candidate ${cell.candidate}`);
  const initialParty = startingParty(cell, kit, tuning);
  const meanArmor = entryArmor(initialParty.slice(0, cell.humans).map(unit => unit.snapshot.armor), rules);
  const major = boss(meanArmor, cell.mode === 'challenge', tuning);
  const opponents = stages(major);
  const majorSnapshot = opponents[3][0].snapshot;
  for (const { snapshot } of initialParty) {
    assert(roundedDamage(majorSnapshot, snapshot, rules, true) <= Math.floor(snapshot.maxHealth * .3), 'This slice requires a native-equivalent clamp');
  }
  const recovery = cell.mode === 'challenge' ? tuning?.challengeRecovery ?? .1 : .2;
  let timeouts = 0;
  const widths = [0, 0, 0, 0];
  const winBossSeconds: number[] = [];
  const rewardedWins = Array.from({ length: cell.humans }, () => [0, 0, 0, 0]);
  let maxBossHit = 0;
  const raw: number[][] = [];
  for (let n = 0; n < samples; n++) {
    const potions = initialParty.map(unit => unit.role === 'gladiator' ? cell.potions : 0);
    let party = initialParty;
    const row: number[] = [];
    for (let round = 0; round < opponents.length; round++) {
      const members = party.map(unit => {
        const left = potions[unit.seat!];
        const potion = left ? participantPotion(unit.snapshot, { count: cell.potions, belowPercent: 40 }, left, rules) : undefined;
        return potion ? { ...unit, potion } : unit;
      });
      const log = simulateSkirmish({ battleId: `siltgate:${round + 1}`, rulesVersion: rules.version, rules,
        units: [...members, ...opponents[round]] }, `${seedAt(seedStart + n)}:fight:${round + 1}`);
      timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
      for (const event of log.events) {
        if (event.kind === 'potion') {
          const seat = members.find(member => member.id === event.drinkerId)?.seat;
          assert(typeof seat === 'number' && potions[seat] > 0);
          potions[seat]--;
        } else if (event.kind === 'attack' && round === 3 && event.attackerId === opponents[3][0].id) {
          const target = members.find(member => member.id === event.defenderId);
          assert(target);
          maxBossHit = Math.max(maxBossHit, event.damage / target.snapshot.maxHealth);
        }
      }
      row.push((log.winnerSide === 0 ? 1 : -1) * log.durationMs);
      if (log.winnerSide === 1) break;
      widths[round]++;
      for (const member of members) {
        if (member.role === 'gladiator' && member.seat !== null) rewardedWins[member.seat][round]++;
      }
      if (round === 3) winBossSeconds.push(log.durationMs / 1000);
      party = party.flatMap((unit, index) => {
        const hp = log.finalHp[index];
        const maxHp = unit.snapshot.maxHealth;
        return hp === 0 ? [] : [{ ...unit, startingHealth: Math.min(maxHp, hp + Math.floor(recovery * maxHp)) }];
      });
      if (party.length === 0) break;
    }
    raw.push(row);
  }
  winBossSeconds.sort((x, y) => x - y);
  const middle = Math.floor(winBossSeconds.length / 2);
  const median = middle < 1 ? (winBossSeconds[0] ?? null) : (winBossSeconds[middle] + winBossSeconds[Math.ceil(winBossSeconds.length / 2) - 1]) / 2;
  const summary = { cell, meanArmor, bossHp: major.maxHp, winsByRoom: widths, clearRate: widths[3] / samples,
    interval: wilson(widths[3], samples), timeouts, bossMedianSeconds: median, maxBossHit, rewardedWins };
  console.log(JSON.stringify(summary));
  return { ...summary, raw };
});
const replacement = results.flatMap(before => {
  const after = results.find(candidate => candidate.cell.mode === before.cell.mode && candidate.cell.tier === before.cell.tier
    && candidate.cell.humans === before.cell.humans + 1 && candidate.cell.potions === before.cell.potions
    && candidate.cell.rotation === before.cell.rotation && candidate.cell.mixedArmor === before.cell.mixedArmor
    && candidate.cell.candidate === before.cell.candidate);
  if (!after) return [];
  let gain = 0, loss = 0;
  for (const [index, trip] of before.raw.entries()) {
    const hadWin = trip[3] > 0;
    const hasWin = after.raw[index][3] > 0;
    gain += Number(!hadWin && hasWin);
    loss += Number(hadWin && !hasWin);
  }
  const difference = (gain - loss) / samples;
  const error = samples > 1 ? 1.96 * Math.sqrt(((gain + loss) / samples - difference ** 2) / (samples - 1)) : 1;
  return [{ before: before.cell, after: after.cell, gain, loss, difference, interval: [difference - error, difference + error] }];
});
if (retuneInput) {
  const control = results.find(({ cell }) => cell.candidate === 'control' && cell.mode === 'standard' && cell.humans === 3
    && cell.tier === 15 && !cell.mixedArmor && cell.rotation === 0 && cell.potions === 0);
  for (const { cell, raw } of results) {
    if (control && cell.mode === 'standard' && cell.humans === 3 && cell.tier === 15
      && !cell.mixedArmor && cell.rotation === 0 && cell.potions === 0) {
      assert.deepEqual(raw, control.raw, `Trio Standard changed in ${cell.candidate}`);
    }
  }
  for (const path of source) {
    assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), setup.hash[path], `Changed registered source ${path}`);
  }
}
writeFileSync(`${output}.json`, `${JSON.stringify({ setup, results, replacement })}\n`, { flag: 'wx' });

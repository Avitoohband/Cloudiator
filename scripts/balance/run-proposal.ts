// Offline only. Usage: node scripts/balance/run-proposal.ts
// Every combat matchup has 2,000 fights. Both output files are deterministic for the saved source and Node version.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RANDOM_VERSION } from '../../supabase/functions/_shared/domain/random.ts';
import { precisionPoints, wilson, type Matchup } from './sims.ts';
import { BOSS_OVERRIDES, CRITICAL, DEMOTION, EVENING, LEAGUE_THRESHOLDS, PARTY_CLASSES, PROPOSED, TODAY,
  demotionSimulation, eveningArithmetic, eveningSimulation, leagueProfiles, measureDuel, measureDungeon,
  precisionSweep, simulationFighter, weaponMatchup, type Candidate, type Measurement, type Weapon } from './proposal.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FIGHTS = 2000;
const output = join(root, 'docs', 'balance', '2026-11-16-2.0-proposal');
const hash = (file: string) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
const sourcePaths = [
  'docs/ROADMAP.md', 'docs/balance/2026-11-12-1.9-sims.md', 'docs/balance/2026-11-12-1.9-sims.json',
  'scripts/balance/sims.ts', 'scripts/balance/run-sims.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/proposal.ts', 'scripts/balance/run-proposal.ts', 'tests/features/balance-sims.test.ts',
  'tests/features/balance-proposal.test.ts', 'package.json', 'package-lock.json', 'vitest.config.ts', 'tsconfig.json',
  ...['domain', 'contracts'].flatMap(directory => readdirSync(join(root, 'supabase', 'functions', '_shared', directory))
    .filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/${directory}/${file}`)),
].sort();
// Save these in memory before the first sample, then verify them again before writing results.
const sourceHashes = Object.fromEntries(sourcePaths.map(file => [file, hash(file)]));
const gitArgs = ['-c', `safe.directory=${root.replaceAll('\\', '/')}`];
const baseCommit = execFileSync('git', [...gitArgs, 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const branch = execFileSync('git', [...gitArgs, 'branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim();
if (branch !== 'codex/2.0-balance') throw new Error('Run this proposal in codex/2.0-balance');

console.log('Reproducing the 1.9 baseline');
const baseline = JSON.parse(readFileSync(join(root, 'docs/balance/2026-11-12-1.9-sims.json'), 'utf8')) as {
  scenarios: { scenario: string; matchups: Matchup[] }[];
};
const baselineReplay: Measurement[] = [];
for (const scenario of baseline.scenarios) for (const row of scenario.matchups) {
  let subject, opponent;
  if (scenario.scenario === 'critical') {
    const precision = Number(row.id.split('-')[1]);
    subject = simulationFighter(10, TODAY, { allocations: precisionPoints(50, precision) });
    opponent = simulationFighter(10, TODAY);
  } else if (scenario.scenario === 'two-handed') {
    const [weapon, , other] = row.id.split('-');
    subject = simulationFighter(row.level, TODAY, { weapon: weapon as Weapon });
    opponent = simulationFighter(row.level, TODAY, { weapon: other as Weapon });
  } else {
    // The same-tier Arena rows verify all three catalog tiers. The retained report holds the other four rows.
    if (row.context !== 'arena' || row.id.startsWith('renown5')) continue;
    subject = simulationFighter(row.level, TODAY, { renown: true });
    opponent = simulationFighter(row.level, TODAY);
  }
  const replay = measureDuel(row.id, row.level, TODAY, subject, opponent, FIGHTS, scenario.scenario);
  if (replay.wins !== row.wins || replay.meanDurationMs !== row.meanDurationMs || replay.hitRate !== row.meanHit
    || replay.criticalRate !== row.criticalRate || replay.criticalDamageShare !== row.criticalDamageShare) {
    throw new Error(`1.9 baseline differs for ${row.id}`);
  }
  baselineReplay.push(replay);
}

console.log('Running Precision, weapon and renown matchups');
const precision = precisionSweep(FIGHTS);
const twoHanded = [1, 5, 10].flatMap(level => (['spear', 'bow'] as const).flatMap(weapon =>
  [TODAY, CRITICAL, PROPOSED].map(candidate => ({ ...weaponMatchup(level, weapon, candidate, FIGHTS, false, 'confirm-weapons'), weapon }))));
const renown = [1, 5, 10].flatMap(level => (['sword', 'axe', 'spear', 'bow'] as const).flatMap(weapon =>
  [TODAY, PROPOSED].map(candidate => ({ ...weaponMatchup(level, weapon, candidate, FIGHTS, true, 'confirm-renown'), weapon }))));

console.log('Running full dungeons, fresh bosses and party sensitivities');
const dungeons = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [
  measureDungeon(dungeon, TODAY, undefined, FIGHTS, 'confirm-dungeons'),
  measureDungeon(dungeon, CRITICAL, undefined, FIGHTS, 'confirm-dungeons'),
  measureDungeon(dungeon, PROPOSED, BOSS_OVERRIDES[dungeon.id], FIGHTS, 'confirm-dungeons'),
]);
const dungeonSensitivity = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [
  ...PARTY_CLASSES.map(classId => ({ label: `Three ${classId}s`,
    ...measureDungeon(dungeon, PROPOSED, BOSS_OVERRIDES[dungeon.id], FIGHTS, 'sensitivity-dungeons', [classId, classId, classId]) })),
  ...(['spear', 'bow'] as const).map(weapon => ({ label: `Mixed classes, ${weapon}s`,
    ...measureDungeon(dungeon, PROPOSED, BOSS_OVERRIDES[dungeon.id], FIGHTS, 'sensitivity-dungeons', PARTY_CLASSES, weapon) })),
]);

console.log('Retaining nearby calibration candidates with separate seeds');
const weaponCalibration = [1, 5, 10].flatMap(level => (['spear', 'bow'] as const).flatMap(weapon =>
  [-10, 0, 10].map(delta => {
    const tier = level as 1 | 5 | 10;
    const interval = PROPOSED.twoHandedInterval[weapon][tier] + delta;
    const candidate: Candidate = { ...PROPOSED, id: `interval-${interval}`,
      twoHandedInterval: { ...PROPOSED.twoHandedInterval, [weapon]: { ...PROPOSED.twoHandedInterval[weapon], [tier]: interval } } };
    return { weapon, interval, ...weaponMatchup(level, weapon, candidate, FIGHTS, false, 'tune-two-handed') };
  })));
const renownCalibration = [0.01, PROPOSED.renownHitBonus, 0.02].flatMap(bonus => [1, 5, 10].flatMap(level =>
  (['sword', 'axe', 'spear', 'bow'] as const).map(weapon => ({ bonus, weapon,
    ...weaponMatchup(level, weapon, { ...PROPOSED, id: `accuracy-${bonus}`, renownHitBonus: bonus }, FIGHTS, true, 'tune-renown') }))));
const bossCalibration = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [-50, 0, 50].flatMap(healthDelta =>
  [-2, 0, 2].map(damageDelta => {
    const boss = BOSS_OVERRIDES[dungeon.id];
    return measureDungeon(dungeon, PROPOSED, { maxHp: boss.maxHp + healthDelta, damage: boss.damage + damageDelta }, FIGHTS, 'tune-dungeons');
  })));

console.log('Running three-bout evenings and synthetic demotion seasons');
const evenings = [1, 5, 10].map(level => eveningSimulation(level, FIGHTS));
const demotion = [30, 60, 90].map(bouts => demotionSimulation(bouts, FIGHTS, bouts));
const profiles = leagueProfiles();
const arithmetic = eveningArithmetic();

const pct = (value: number, digits = 1) => `${(100 * value).toFixed(digits)}%`;
const rate = (row: { winRate: number; low95: number; high95: number }) => `${pct(row.winRate)} (${pct(row.low95)}–${pct(row.high95)})`;
const interval = (value: number, bounds: readonly number[]) => `${pct(value)} (${pct(bounds[0])}–${pct(bounds[1])})`;
const table = (headers: string[], rows: (string | number)[][]) => [
  `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.join(' | ')} |`),
].join('\n');
const proposedTwoHanded = twoHanded.filter(row => row.candidate === 'proposed');
const proposedRenown = renown.filter(row => row.candidate === 'proposed');
const proposedDungeons = dungeons.filter(row => row.candidate === 'proposed');
const targetChecks = [
  ...proposedTwoHanded.map(row => ({ id: row.id, rate: row.winRate, target: [0.55, 0.6] })),
  ...proposedRenown.map(row => ({ id: row.id, rate: row.winRate, target: [0.52, 0.56] })),
  ...proposedDungeons.map(row => ({ id: row.id, rate: row.winRate, target: [0.2, 0.3] })),
].map(row => ({ ...row, inside: row.rate >= row.target[0] && row.rate <= row.target[1] }));

const duelRows = [...baselineReplay, ...precision, ...twoHanded, ...renown, ...weaponCalibration, ...renownCalibration,
  ...evenings.flatMap(evening => [evening.today, ...evening.bouts])];
const dungeonRows = [...dungeons, ...dungeonSensitivity, ...bossCalibration];
for (const row of duelRows) {
  const wins = [...row.outcomes].filter(outcome => outcome === '1').length;
  const [low, high] = wilson(wins, FIGHTS);
  if (row.fights !== FIGHTS || row.outcomes.length !== FIGHTS || row.subjectFirst !== FIGHTS / 2
    || row.wins !== wins || row.winRate !== wins / FIGHTS || row.low95 !== low || row.high95 !== high
    || row.meanDurationMs !== row.totalDurationMs / FIGHTS || row.hitRate !== row.attackTotals.hits / row.attackTotals.attacks) {
    throw new Error(`Inconsistent raw duel row ${row.id}`);
  }
}
for (const row of dungeonRows) {
  const wins = [...row.outcomes].filter(outcome => outcome === '1').length;
  const freshWins = [...row.freshOutcomes].filter(outcome => outcome === '1').length;
  const [low, high] = wilson(wins, FIGHTS), [freshLow, freshHigh] = wilson(freshWins, FIGHTS);
  if (row.fights !== FIGHTS || row.outcomes.length !== FIGHTS || row.freshOutcomes.length !== FIGHTS
    || row.wins !== wins || row.freshBossWins !== freshWins || row.winRate !== wins / FIGHTS
    || row.low95 !== low || row.high95 !== high || row.freshLow95 !== freshLow || row.freshHigh95 !== freshHigh
    || row.stageFights[3] !== row.bossReached) throw new Error(`Inconsistent raw dungeon row ${row.id}`);
}
if (targetChecks.some(row => !row.inside)) throw new Error('A recommended matchup misses its point-estimate target');

function precisionTable(mode: 'fixed-budget' | 'extra-precision' | 'chance-only') {
  return table(['Level', mode === 'fixed-budget' ? 'Allocated Precision' : 'Extra Precision', 'Today wins / 2,000 (95%)',
    'Proposed wins / 2,000 (95%)', 'Critical chance today → proposed', 'Critical multiplier today → proposed'],
  precision.filter(row => row.mode === mode && row.candidate === 'today').map(old => {
    const proposed = precision.find(row => row.mode === mode && row.candidate === 'critical' && row.id === old.id)!;
    return [old.level, mode === 'fixed-budget' ? old.allocationPrecision : old.extra, rate(old), rate(proposed),
      `${pct(old.criticalChance, 2)} → ${pct(proposed.criticalChance, 2)}`, `1.50× → ${proposed.criticalMultiplier.toFixed(2)}×`];
  }));
}

const weaponParameters = proposedTwoHanded.map(row => {
  const tier = row.level as 1 | 5 | 10, weapon = row.weapon;
  const item = CATALOG_V1.items[`${weapon}:${tier}:common`];
  return [row.level, weapon, `${item.stats.damage} → ${Number((item.stats.damage * PROPOSED.twoHandedDamage[weapon][tier]).toFixed(4))}`,
    `${item.stats.intervalMs} → ${PROPOSED.twoHandedInterval[weapon][tier]}`];
});
const twoHandedEvidence = proposedTwoHanded.map(row => [row.level, row.weapon,
  rate(twoHanded.find(old => old.id === row.id && old.candidate === 'today')!),
  rate(twoHanded.find(old => old.id === row.id && old.candidate === 'critical')!), rate(row)]);
const renownEvidence = proposedRenown.map(row => [row.level, row.weapon,
  rate(renown.find(old => old.id === row.id && old.candidate === 'today')!), rate(row)]);
const dungeonEvidence = proposedDungeons.map(row => {
  const today = dungeons.find(old => old.id === row.id && old.candidate === 'today')!;
  const critical = dungeons.find(old => old.id === row.id && old.candidate === 'critical')!;
  return [CATALOG_V1.dungeons[row.id as keyof typeof BOSS_OVERRIDES].name, row.level,
    `${today.boss.maxHp} / ${today.boss.damage} → ${row.boss.maxHp} / ${row.boss.damage}`, rate(today), rate(critical), rate(row),
    interval(row.freshBossRate, [row.freshLow95, row.freshHigh95])];
});
const costs = [1, 5, 10].map(level => {
  const tier = level as 1 | 5 | 10;
  const gold = CATALOG_V1.items[`sword:${tier}:common`].moneyPrice!;
  const renownPrice = CATALOG_V1.items[`sword:${tier}:renown`].renownPrice!;
  const eveningRenown = 3 * (5 * 0.5 + 1 * 0.5);
  return [level, gold, renownPrice, (renownPrice / eveningRenown).toFixed(1)];
});

const md = `# Patch 2.0 balance proposal

Proposed on 2026-11-16. All numbers below come from offline simulations and local rule reads. Candidate overrides are in \`scripts/balance/proposal.ts\`.

## Method

- Run \`node scripts/balance/run-proposal.ts\` from this worktree. Use the installed Node ${process.versions.node}. Run the unit checks with \`npx --no-install vitest run tests/features/balance-proposal.test.ts tests/features/balance-sims.test.ts\`.
- Every duel matchup has 2,000 fights. Every dungeon row has 2,000 full runs and 2,000 additional fresh boss fights. Every evening row has 2,000 evenings, with 2,000 fights against each of three distinct opponent identities. Demotion rows use 2,000 synthetic seasons.
- The random generator is the game's FNV-1a / Mulberry32. Seeds follow the 1.9 form \`sim-<scenario>-<matchup>-<n>\`. Each duel lists the subject first in 1,000 fights and second in 1,000. Before and after rows share seeds. Party battles keep the engine's party-first scheduling and fixed seat order.
- Tables show the named subject's win rate and Wilson 95% interval. Each interval uses 2,000 independent seeds. Demotion intervals track one named player over independent seasons. The JSON retains per-fight win strings, totals, seed ranges, candidate objects and input hashes captured before sampling.
- Fighters have base 5 in each attribute. Earned points are at the v2 Training cap, \`10 + 4 × level\`. Balanced divides them evenly, giving leftovers to Strength, Agility, Vitality, Endurance, then Precision. Common shop gear uses the highest tier the level allows, 1, 5 or 10. The reference kit is Sword, Round shield, Leather hood, Light armor and Light boots. Two-handed kits occupy the weapon slot and use the three light clothing pieces.
- Duel fighters are classless, in Balanced stance, matching the 1.9 method. Dungeons use three humans, one Berserker, one Guardian and one Duelist, all with Balanced points, Balanced stance and the reference kit. They enter at full health. Room damage carries forward, fallen members leave, and survivors recover 20% of maximum health after each room, rounded down.
- Rules v2 supplies today's combat. Sim-only rules copies carry the candidate coefficients. Their internal version tag stays v2 so existing snapshot and party APIs can be reused. The Precision multiplier and renown accuracy bonus need per-attacker handling, so the fast adapters precompute damage through the game's exact rounding function. Unit tests compare scheduling, RNG order, winners, health, duration, attack totals, sweeps and full dungeon recovery with the retained engines.
- Replaying the original seeds reproduces all six 1.9 Precision rows, all twelve two-handed rows and the three same-tier Arena renown Sword rows exactly, including wins, hit rate, critical rate, critical damage share and mean duration. The original Precision 0 and Precision 10 results are 72.4% and 49.3%.
- Calibration uses separate \`tune-*\` seed names. Nearby candidates are retained in the JSON. The final tables use \`confirm-*\` seed names for weapons and dungeons. Parameters were refined iteratively after reviewing both kinds of run. Wilson intervals measure sampling noise for each selected matchup. Model selection adds uncertainty beyond those intervals.

## 1. Critical hits

Use \`chance = clamp(0.02 + 0.0015 × effective Precision, 0.02, 0.20)\`. Use \`critical damage = min(2.00, 1.50 + 0.01 × effective Precision)\`. Apply that multiplier to the full pre-armor attack, then perform the engine's one final half-up damage rounding.

### Today

The chance is \`clamp(0.05 + 0.003 × Precision, 0.05, 0.40)\`. Critical damage is 1.50×. Balanced fighters at levels 1, 5 and 10 have effective Precision 7, 11 and 15. Their critical chances move from 7.10%, 8.30% and 9.50% to 3.05%, 3.65% and 4.25%. Their proposed critical multipliers are 1.57×, 1.61× and 1.65×. The damage cap is reached at effective Precision 50.

### Evidence

The fixed-budget sweep moves points out of the other four attributes. The allocated Precision column excludes the base 5. Each row fights the same-level Balanced reference build.

${precisionTable('fixed-budget')}

The extra-Precision sweep starts from the equal Balanced build and adds Precision. Strength, Agility, Vitality, Endurance, gear and stance stay fixed. These diagnostic builds exceed the Training cap. Extra Precision affects hit chance as well as critical chance and the proposed damage multiplier.

${precisionTable('extra-precision')}

The chance-only control changes the Precision input to the critical-chance formula alone. Accuracy, attributes, critical damage, health and attack timing use the equal Balanced build. Its extra Precision column is a virtual input to that one formula.

${precisionTable('chance-only')}

### Risks

Precision concentration still gives up health, damage and attack speed. Its fixed-budget win rate measures that trade. The chance-only table measures the marginal critical-chance effect. The full extra-Precision table measures the combined accuracy and critical effects. The proposal lowers frequent critical spikes while giving Precision a damage lever. A separate build-allocation goal would need its own target. The same formula applies to monster Precision, which is included in the dungeon runs below.

## 2. Two-handed weapons

Give Spears +25% weapon damage at all three tiers. Give Bows +30%, +30% and +45% weapon damage at tiers 1, 5 and 10. Use the base intervals in the next table. Apply each bonus to the weapon component before adding Strength damage. Then derive the fighter's interval with the existing Agility and efficiency formula.

### Today

Spears deal 7 / 10.5 / 14 weapon damage with a 1,200 ms base interval. Bows deal 6 / 9 / 12 with a 1,100 ms interval. A Sword uses 6 / 9 / 12 at 1,000 ms and can carry the Round shield's 3 / 4.5 / 6 armor.

### Proposal parameters

${table(['Level / tier', 'Weapon', 'Weapon damage today → proposed', 'Base interval ms today → proposed'], weaponParameters)}

### Evidence

The subject fights Sword and Round shield at the same level, points and clothing. The middle column applies only the new critical formulas. The final column applies the complete candidate. The target is 55–60% for each two-handed weapon.

${table(['Level', 'Weapon', 'Today (95%)', 'Critical change only (95%)', 'Proposed (95%)'], twoHandedEvidence)}

### Risks

Whole-number damage and attack scheduling create steps in win rate. Small interval changes can move a hit across an opponent's finishing attack. Class bonuses, armor sets and stances need their own coverage before rules v3 ships. The JSON includes intervals 10 ms either side of each recommendation. These bonuses also apply in PvE, where shield loss and enemy targeting change their value.

## 3. Renown weapons

Use the gold weapon's damage and interval for the same weapon and tier. Give a renown weapon +1.50 percentage points of Arena hit chance, added before the existing 10–95% hit clamp. This replaces the current 1.10× Arena weapon multiplier. Precision and critical damage use the fighter's normal effective attribute values.

### Today

The same-tier common and renown weapons have identical catalog rolls. Renown weapons get 1.10× on the weapon component in the Arena. A Sword costs 40 / 120 / 240 gold or 50 / 100 / 150 renown at tiers 1 / 5 / 10. All four weapon templates use those prices. The renown item is bound.

### Evidence

Each renown weapon fights its gold counterpart with equal points, common clothing and common shield where legal. Both sides use the proposed two-handed stats in the proposed rows. The target is 52–56%.

${table(['Level', 'Weapon', 'Today (95%)', 'Proposed (95%)'], renownEvidence)}

At a 50% human win rate, the proposed evening pays 9 expected renown. The prices equal the following number of evenings of mean income. This assumes all three opponents are humans.

${table(['Tier', 'Gold price', 'Renown price', 'Evenings of mean income'], costs)}

### Risks

This is a modest same-weapon combat premium. Purchase value also depends on how players value binding and each currency. High-Precision builds can reach the hit cap and receive a smaller accuracy benefit. Renown armor has a separate Arena armor modifier and needs its own full-set review. The JSON includes +1.00, +1.50 and +2.00 percentage-point candidates.

## 4. Dungeon bosses

Use Wolf Den 935 health and 20 damage, Raider Stronghold 1,240 health and 28 damage, and Troll Hall 1,785 health and 32 damage. Use the existing rooms, monster intervals, armor, attributes, sweep timing and recovery. The 20–30% target here is measured from entry through three rooms and the boss.

### Today

Boss health / damage is 754 / 16, 880 / 20 and 1,230 / 19. All three attack every 1,300 ms. The boss sweeps every fourth turn at 60% damage. The matched parties have 22, 38 and 58 allocated points per member and tier 1, 5 and 10 common shop gear.

### Evidence

The fresh-boss column starts a new, full-health party of three directly at the boss. Its win rate shows the effect of arriving without room damage. The main proposed column carries room health and recovery through the whole run.

${table(['Dungeon', 'Level', 'Health / damage today → proposed', 'Today full run (95%)', 'Critical change only (95%)', 'Proposed full run (95%)', 'Proposed fresh boss (95%)'], dungeonEvidence)}

${table(['Dungeon', 'Rooms 1 / 2 / 3 cleared from 2,000 starts', 'Reached boss with three', 'Mean total health at boss', 'Mean boss fight', 'Boss timeouts'], proposedDungeons.map(row => [
  row.id, row.roomWins.join(' / '), row.reachedWithThree, row.meanBossStartingHealth.toFixed(1), `${(row.meanBossDurationMs / 1000).toFixed(1)} s`, row.bossTimeouts]))}

Party sensitivity uses the same candidate and level. Every row has 2,000 full runs.

${table(['Dungeon', 'Party', 'Full-run win rate (95%)'], dungeonSensitivity.map(row => [row.id, row.label, rate(row)]))}

### Risks

The reference is one of each class with Balanced points, Balanced stance and light Sword-and-shield gear. A fresh party's boss-only win rate is higher. Weapon and class choices move the full-run rate as the sensitivity table shows. The target describes this reference party. Potions, future level-12 drops, roles and forge upgrades would change it. The JSON retains a 3×3 local grid with health ±50 and damage ±2 for each boss.

## 5. Arena evenings

Use three bouts. Pay 0 gold per bout. Pay 5 renown for a human win and 1 for a human loss. Pay 1 renown for a bot win and 0 for a bot loss. Pay an expected 1.5 renown for an NPC win and 0 for a loss. Use rating K = 12, expectation scale 400 and minimum rating 0. Equal-rated human bouts move ±6 rating.

### Today

Regular Arena pays 0 gold and 0 XP. Human bouts pay 10 renown for a win and 2 for a loss. NPC bouts pay 3 or 0. Bot bouts pay one fifth of human renown, rounded down, giving 2 or 0. Human rating uses K = 24, scale 400 and a zero floor, so equal ratings move ±12. NPC and bot bouts move 0 rating. These values come from \`rules-v1.ts\`, inherited by v2, and \`arenaOutcomes\` in \`arena.ts\`.

### Evidence and arithmetic

For human win probability p, one bout today pays \`10p + 2(1 − p) = 2 + 8p\`. Three proposed bouts pay \`3 × [5p + 1(1 − p)] = 3 + 12p = 1.5 × (2 + 8p)\`. More generally, add half of each bout's old reward over the three actual opponent types and results. Matching opponent mixes gives 1.5× the old expected evening payout. Gold arithmetic is \`3 × 0 = 0\`.

${table(['Opponent', 'Today win / loss renown', 'Proposed per-bout win / loss', 'Three wins / three losses', 'Rating today → proposed per equal human bout'], [
  ['Human', '10 / 2', '5 / 1', '15 / 3', '±12 → ±6'],
  ['Bot', '2 / 0', '1 / 0', '3 / 0', '0 → 0'],
  ['NPC', '3 / 0', '1.5 expected / 0', '4.5 expected / 0', '0 → 0'],
])}

${table(['Wins / losses in three human bouts', 'Proposed renown', 'One old bout at the same win share', 'Multiplier'], arithmetic.humanEvenings.map(row => [
  `${row.wins} / ${row.losses}`, row.renown, row.expectedOneBoutToday.toFixed(2), '1.50×']))}

Renown credits are integers. For each NPC win, credit 1 or 2 with equal probability using a separate frozen reward seed. This gives exactly 1.5 in expectation and preserves repeatable settlement. Three NPC wins therefore pay 3–6 renown with mean 4.5. The simulation helper uses \`<bout seed>:renown-rounding\`.

The evening simulation starts the entrant at rating 1,000 against three distinct equal-build opponents, each rated 1,000. Each bout starts at full health. The entrant's rating updates after each human bout.

${table(['Level', 'Opponent 1 win rate (95%)', 'Opponent 2 (95%)', 'Opponent 3 (95%)', 'Mean renown today → evening', 'Mean absolute final rating move today → evening'], evenings.map(row => [
  row.level, ...row.bouts.map(rate), `${row.meanTodayRenown.toFixed(2)} → ${row.meanEveningRenown.toFixed(2)}`,
  `${row.meanTodayAbsoluteRating.toFixed(2)} → ${row.meanEveningAbsoluteRating.toFixed(2)}`]))}

### Risks

The 1.5× reward comparison assumes the same distribution of opponent types and win chances. Three wins can move equal-opponent rating by +18 in an evening. The smaller per-bout K allows several results to average together. Integer rounding affects individual NPC rewards. Settlement needs a frozen, independently seeded reward decision per bout. This harness models distinct equal-strength opponents, while live variety-first pairing and its 2× strength bound need separate matchmaking tests.

## 6. Arena leagues

Use Bronze below 13, Silver 13–20, Gold 21–25, Platinum 26–31, Diamond 32–38, and Champion 39+. At season end, demote at most the bottom 10% of eligible peers by human win rate, one league. Require 60 human regular-Arena bouts in the current league and season, and at least 10 eligible peers. Protect the season of promotion and the next full season. Keep Bronze as the floor.

### Today

The placement index is \`2 × level + floor(earned points / 5) + floor(historical gear score / 10)\`. Silver starts at 25, Gold at 60 and Champion at 120. Historical gear score is the highest legal owned loadout, using \`4 × weapon damage × 1000 / weapon interval + 2 × total armor\`. Renown gear uses the historical scorer's 1.10× factor. Earned points and historical gear retain their previous highs.

The combat strength estimate used to order opponents is health times expected outgoing damage per second against the reference target. Its units differ from the league placement index. Both values are recorded below. The proposed thresholds apply to the placement index.

### Evidence

Balanced reference gear reaches index 7–42 over levels 1–12. Its renown Sword reaches 8–43. The strongest legal loadout obtainable from all gold shop items reaches 9–45. These ranges support rescaling the existing Silver, Gold and Champion thresholds alongside adding Platinum and Diamond.

${table(['Level', 'Points', 'Shop tier', 'Gold kit index', 'Renown weapon index', 'Full renown kit index', 'Best gold inventory index', 'Proposed league for gold / renown weapon'], profiles.map(row => [
  row.level, row.points, row.tier, row.common, row.renown, row.fullRenown, row.bestShop, `${row.commonLeague} / ${row.renownLeague}`]))}

${table(['Level', 'Today gold matchmaking strength', 'Proposed gold strength', 'Proposed renown weapon strength'], profiles.map(row => [
  row.level, row.todayMatchStrength.toFixed(2), row.proposedMatchStrength.toFixed(2), row.proposedRenownMatchStrength.toFixed(2)]))}

The reference bands are Bronze levels 1–2, Silver 3–4, Gold 5–6, Platinum 7–8, Diamond 9–10 and Champion 11–12. Stronger historical gear can advance placement earlier. Keep the historical scoring inputs for existing items and previous peaks when implementing the new thresholds. The proposed weapon bonuses are applied at combat derivation time in this model.

### Demotion numbers and evidence

Use \`floor(eligible count × 0.10)\` as a maximum demotion count. Eligible means at least 60 human bouts in this league this season, after promotion protection. Rank exact win-rate fractions. If a tie crosses the cutoff, all players in that tied group stay. Players strictly below the tied group can still demote. With fewer than 10 eligible players, the league has no demotions that season. NPC, bot and tournament bouts contribute zero to this count.

Persist the results-based league. After a demotion, require a full subsequent season with at least 60 human bouts, at least 50% wins and the next league's strength threshold before re-promotion. Promotion can occur at that season close. This prevents the monotonic strength check from immediately restoring the previous league at the next boundary. A promotion then grants its usual protected season window.

The synthetic model uses 10 struggling players with 30% underlying win probability and 90 peers with 50%, plus one protected newcomer. Each receives the listed number of independent human results against outside opponents. Each row tests that number as its candidate minimum. Intervals track a named struggling player and a named peer over 2,000 seasons.

${table(['Candidate minimum bouts', 'Evenings at three bouts', 'Struggling player demoted (95%)', '50% peer demoted (95%)', 'Mean demotions / 100 eligible', 'Protected newcomer demotions'], demotion.map(row => [
  row.minimumBouts, row.minimumBouts / 3, interval(row.weakRate, row.weak95), interval(row.peerRate, row.peer95), row.meanDemoted.toFixed(2), row.protectedDemoted]))}

Use 60 bouts as the middle participation threshold. It improves separation over 30 bouts and requires 20 evenings within a season that contains 168 evening slots. A protected promotion in season N is first eligible for demotion at the close of N+2. The current five-bout minimum for season prizes is a separate rule.

### Risks

These bands describe capped Training builds. Banked points, older above-cap characters, historical heavy gear and future drop tiers shift placement. The demotion population is synthetic. It omits the live opponent mix, inactivity and deliberate loss patterns. A 50% player can still fall in the bottom group through sampling noise. The smaller per-bout rating K and the win-rate demotion rule serve different purposes. The rules v3 implementation needs persistent league state and promotion history, the widened result-details league CHECK, and complete per-league prize tables.

## Reproduction and checks

The raw JSON contains ${baselineReplay.length} exact baseline replays, ${precision.length} Precision rows, ${twoHanded.length} weapon rows, ${renown.length} renown rows, ${dungeons.length} main dungeon rows, ${dungeonSensitivity.length} party sensitivity rows and the calibration grids. The target check uses the final point estimates. ${targetChecks.filter(row => row.inside).length} of ${targetChecks.length} recommended matchup estimates fall inside their requested bands.

The before-sampling source hashes are checked again before either output file is written. Raw outcomes are checked against win counts, Wilson intervals, side counts and aggregate durations. The runner reproduces both artifacts from the saved candidate objects. The report is a proposal for the team's rules v3 work.
`;

for (const [file, before] of Object.entries(sourceHashes)) if (hash(file) !== before) throw new Error(`Input changed during sampling ${file}`);
const results = {
  title: 'Patch 2.0 offline balance proposal', date: '2026-11-16', fightsPerMatchup: FIGHTS,
  provenance: { branch, baseCommit, node: process.versions.node, randomVersion: RANDOM_VERSION, sourceHashes,
    command: 'node scripts/balance/run-proposal.ts',
    testCommand: 'npx --no-install vitest run tests/features/balance-proposal.test.ts tests/features/balance-sims.test.ts' },
  method: { duelOrder: 'subject first on even n, second on odd n', seedPattern: 'sim-<scenario>-<matchup>-<n>',
    interval: 'Wilson 95%, z=1.959964', points: '10 + 4 * level', referenceKit: 'Sword, Round shield, Leather hood, Light armor, Light boots',
    dungeonParty: PARTY_CLASSES, dungeonHealth: 'full at entry, live carry and 20% floor(maxHealth) recovery, fallen members removed',
    bossTarget: '20-30% full-run wins from dungeon entry', scenarioCounts: { duel: FIGHTS, fullDungeonRuns: FIGHTS, freshBosses: FIGHTS,
      evenings: FIGHTS, fightsPerEveningOpponent: FIGHTS, syntheticDemotionSeasons: FIGHTS } },
  candidates: { today: TODAY, critical: CRITICAL, proposed: PROPOSED, bosses: BOSS_OVERRIDES, evening: EVENING,
    leagues: LEAGUE_THRESHOLDS, demotion: DEMOTION },
  numericalChecks: { passed: true, duelRows: duelRows.length, dungeonRows: dungeonRows.length,
    allRecommendedPointEstimatesInsideTarget: targetChecks.every(row => row.inside) },
  targetChecks, baselineReplay, precision, twoHanded, renown, dungeons, dungeonSensitivity,
  calibration: { weapons: weaponCalibration, renown: renownCalibration, bosses: bossCalibration },
  evenings, eveningArithmetic: arithmetic, leagueProfiles: profiles, demotion,
};
writeFileSync(`${output}.json`, `${JSON.stringify(results, null, 2)}\n`);
writeFileSync(`${output}.md`, md);
console.log(JSON.stringify({ wrote: [`${output}.md`, `${output}.json`], targetChecks }, null, 2));

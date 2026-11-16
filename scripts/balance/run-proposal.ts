// Offline only. Usage: node scripts/balance/run-proposal.ts [--out <dir>]
// Every combat matchup has 2,000 fights. Both output files are deterministic for the saved source and Node version.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { RANDOM_VERSION } from '../../supabase/functions/_shared/domain/random.ts';
import { BOT_CATALOG } from '../../supabase/functions/_shared/domain/bots.ts';
import { precisionPoints, wilson, type Matchup } from './sims.ts';
import { BOSS_OVERRIDES, CRITICAL, DEMOTION, EVENING, PARTY_CLASSES, PROPOSED, TODAY,
  demotionSimulation, eveningArithmetic, eveningSimulation, leagueProfiles, measureDuel, measureDungeon,
  precisionSweep, simulationFighter, weaponMatchup, type Measurement, type Weapon } from './proposal.ts';
import { classMatrix, expeditionChange, inspectLeagueSql, leaguePopulation, LEAGUE_OPTIONS, LEAGUE_PRIZES,
  matrixSummary, maximumLeagueScores, measureExpedition, optionLeague, parseProposalOptions, weaponSweep } from './round-two.ts';
import { BOSS_STRENGTH_SCALING, LIVE_WEAPONS, partyProgression, rarityMatchup, scaledDungeonParty, weaponIdentity } from './round-three.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const options = parseProposalOptions(process.argv.slice(2), root);
if (options.help) {
  console.log('node scripts/balance/run-proposal.ts [--out <dir>]\nRelative output paths resolve from the worktree. Default output is docs/balance.');
  process.exit(0);
}
const FIGHTS = 2000;
const output = join(options.outputDirectory, '2026-11-16-2.0-proposal');
const hash = (file: string) => createHash('sha256').update(readFileSync(join(root, file))).digest('hex');
const sqlPaths = readdirSync(join(root, 'supabase/sql')).filter(file => file.endsWith('.sql')).map(file => `supabase/sql/${file}`);
const appPaths = ['src/features/character/profile-card.ts', 'src/features/character/stat-numbers.ts', 'src/features/practice/practice.ts',
  'src/features/arena/StandingsPanel.tsx', 'src/features/seasons/season-text.ts', 'src/features/shell/scene-url.ts',
  'src/features/tournaments/tournament-text.ts', 'src/features/tournaments/TournamentPanel.tsx', 'src/lib/tournament-id.ts',
  'src/lib/api/reads.ts', 'src/lib/api/fixture-gateway.ts', 'docs/game-info/wiki.draft.json'];
const verificationPaths = ['.superpowers/balance-round2-npm-test.log', '.superpowers/balance-round2-npm-test-configured.log',
  '.superpowers/balance-round2-npm-test-final.log', '.superpowers/balance-round2-us-locale.mjs',
  '.superpowers/balance-round3-focused.log', '.superpowers/balance-round3-npm-test.log'].filter(file => existsSync(join(root, file)));
const reviewFiles = ['.superpowers/balance-review-1.md', '.superpowers/balance-review-2.md'].filter(file => existsSync(join(root, file)));
const sourcePaths = [
  'docs/ROADMAP.md', 'docs/balance/2026-11-12-1.9-sims.md', 'docs/balance/2026-11-12-1.9-sims.json',
  'scripts/balance/sims.ts', 'scripts/balance/run-sims.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/proposal.ts', 'scripts/balance/round-two.ts', 'scripts/balance/round-three.ts', 'scripts/balance/run-proposal.ts', 'tests/features/balance-sims.test.ts',
  'tests/features/balance-proposal.test.ts', 'package.json', 'package-lock.json', 'vitest.config.ts', 'tsconfig.json', ...sqlPaths, ...appPaths, ...verificationPaths,
  'tests/fixtures/bots.ts', 'tests/db/bots.test.ts', ...reviewFiles,
  ...['domain', 'contracts'].flatMap(directory => readdirSync(join(root, 'supabase', 'functions', '_shared', directory))
    .filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/${directory}/${file}`)),
].sort();
// Save these in memory before the first sample, then verify them again before writing results.
const sourceHashes = Object.fromEntries(sourcePaths.map(file => [file, hash(file)]));
const gitArgs = ['-c', `safe.directory=${root.replaceAll('\\', '/')}`];
const baseCommit = execFileSync('git', [...gitArgs, 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const branch = execFileSync('git', [...gitArgs, 'branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim();
const reviewFile = '.superpowers/balance-review-2.md';
const reviewHash = existsSync(join(root, reviewFile)) ? hash(reviewFile) : null;
const sqlWork = inspectLeagueSql(Object.fromEntries(sqlPaths.map(file => [file, readFileSync(join(root, file), 'utf8')])));
if (sqlWork.constraints.length !== 9) throw new Error('Refresh the SQL league inventory before writing the report');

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

const precision = precisionSweep(FIGHTS);
console.log('Running live-class weapon matrices, Axe matchups and renown');
const levels = [1, 5, 10] as const, stances = ['balanced', 'offensive'] as const;
const twoHanded = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].flatMap(candidate =>
  (['spear', 'bow'] as const).flatMap(weapon => classMatrix(level, weapon, 'sword', candidate, FIGHTS, stance)))));
const axe = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].flatMap(candidate =>
  (['spear', 'bow'] as const).flatMap(weapon => classMatrix(level, 'axe', weapon, candidate, FIGHTS, stance, 'r2-axe')))));
const weaponSummaries = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].map(candidate => ({ candidate: candidate.id,
  ...matrixSummary(twoHanded.filter(row => row.level === level && row.stance === stance && row.candidate === candidate.id)) }))));
const perWeaponSummaries = levels.flatMap(level => stances.flatMap(stance => (['spear', 'bow'] as const).map(weapon =>
  matrixSummary(twoHanded.filter(row => row.level === level && row.stance === stance && row.weapon === weapon && row.candidate === 'proposed')))));
const axeSword = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].flatMap(candidate =>
  classMatrix(level, 'axe', 'sword', candidate, FIGHTS, stance, 'r3-axe-sword'))));
const oneHandedSummaries = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].map(candidate => ({ candidate: candidate.id,
  ...matrixSummary(axeSword.filter(row => row.level === level && row.stance === stance && row.candidate === candidate.id)) }))));
const identities = weaponIdentity(PROPOSED);
if (identities.some(row => row.duplicates.length)) throw new Error('Arena weapon profiles merged');
const rarity = levels.flatMap(level => LIVE_WEAPONS.flatMap(weapon =>
  ([['uncommon', 'common'], ['rare', 'uncommon'], ['rare', 'common']] as const).map(([subjectRarity, opponentRarity]) =>
    rarityMatchup(level, weapon, subjectRarity, opponentRarity, PROPOSED))));
if (rarity.some(row => row.subject.weaponDamage <= row.opponent.weaponDamage || row.subject.armor < row.opponent.armor
  || row.subject.attackIntervalMs !== row.opponent.attackIntervalMs)) throw new Error('Rarity stat order failed');
const renown = levels.flatMap(level => (['sword', 'axe', 'spear', 'bow'] as const).flatMap(weapon => [TODAY, PROPOSED].map(candidate =>
  ({ ...weaponMatchup(level, weapon, candidate, FIGHTS, true, 'confirm-renown'), weapon }))));
const renownCalibration = levels.flatMap(level => LIVE_WEAPONS.flatMap(weapon => [0.015, 0.0175, 0.02].map(hitBonus => ({
  ...weaponMatchup(level, weapon, { ...PROPOSED, renownHitBonus: hitBonus }, FIGHTS, true, 'confirm-renown'), weapon, hitBonus }))));

console.log('Running three-human, hired-helper, bot and one-level-higher dungeon parties');
const humanPairs = [[PARTY_CLASSES[0], PARTY_CLASSES[1]], [PARTY_CLASSES[0], PARTY_CLASSES[2]], [PARTY_CLASSES[1], PARTY_CLASSES[2]]];
const dungeons = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [TODAY, PROPOSED].map(candidate =>
  ({ classes: PARTY_CLASSES, scaling: candidate === TODAY ? null : scaledDungeonParty(dungeon, candidate),
    ...measureDungeon(dungeon, candidate, candidate === TODAY ? undefined : scaledDungeonParty(dungeon, candidate).boss, FIGHTS, 'r2-dungeon-h3') })));
const hired = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [TODAY, PROPOSED].flatMap(candidate => [1, 2].flatMap(humans =>
  (humans === 1 ? PARTY_CLASSES.map(classId => [classId]) : humanPairs).map(classes => ({ classes,
    scaling: candidate === TODAY ? null : scaledDungeonParty(dungeon, candidate, classes),
    ...measureDungeon(dungeon, candidate, candidate === TODAY ? undefined : scaledDungeonParty(dungeon, candidate, classes).boss, FIGHTS,
      `r2-dungeon-h${humans}-${classes.join('-')}`, classes, 'sword', { humans }) })))));
const fixedBossHired = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => PARTY_CLASSES.map(classId => ({ classes: [classId],
  ...measureDungeon(dungeon, PROPOSED, BOSS_OVERRIDES[dungeon.id], FIGHTS, `r2-dungeon-h1-${classId}`, [classId], 'sword', { humans: 1 }) })));
const bots = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [1, 2].flatMap(humans =>
  (humans === 1 ? PARTY_CLASSES.map(classId => [classId]) : humanPairs).map(classes => ({ classes,
    ...measureDungeon(dungeon, PROPOSED, scaledDungeonParty(dungeon, PROPOSED, classes, dungeon.requiredLevel, 'bot').boss, FIGHTS, `r2-dungeon-h${humans}-${classes.join('-')}`,
      classes, 'sword', { humans, filler: 'bot' }) }))));
for (const row of bots) {
  const matching = hired.find(other => other.id === row.id && other.humans === row.humans && other.classes.join() === row.classes.join() && other.candidate === 'proposed')!;
  if (row.outcomes !== matching.outcomes || row.freshOutcomes !== matching.freshOutcomes) throw new Error('Bot and hired templates differ');
}
const oneLevelHigher = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [TODAY, PROPOSED].map(candidate =>
  measureDungeon(dungeon, candidate, candidate === TODAY ? undefined : scaledDungeonParty(dungeon, candidate, PARTY_CLASSES, dungeon.requiredLevel + 1).boss, FIGHTS, 'r2-dungeon-plus1',
    PARTY_CLASSES, 'sword', { level: dungeon.requiredLevel + 1 })));
const entryParties = [...dungeons, ...hired].filter(row => row.candidate === 'proposed');
const progression = partyProgression(entryParties);
for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
  const solo = hired.filter(row => row.id === dungeon.id && row.candidate === 'proposed' && row.humans === 1);
  const pairs = hired.filter(row => row.id === dungeon.id && row.candidate === 'proposed' && row.humans === 2);
  const full = dungeons.find(row => row.id === dungeon.id && row.candidate === 'proposed')!;
  if (Math.min(...pairs.map(row => row.winRate)) < Math.max(...solo.map(row => row.winRate))
    || Math.max(...pairs.map(row => row.winRate)) > full.winRate) throw new Error(`Party composition ordering failed at ${dungeon.id}`);
}
console.log('Checking all expeditions, live classes and classless comparison rows');
const expeditions = Object.keys(CATALOG_V1.expeditions).flatMap(id => (['sword', 'axe', 'spear', 'bow'] as const).flatMap(weapon =>
  [...PARTY_CLASSES, undefined].map(classId => expeditionChange(
    measureExpedition(id as keyof typeof CATALOG_V1.expeditions, weapon, TODAY, classId),
    measureExpedition(id as keyof typeof CATALOG_V1.expeditions, weapon, PROPOSED, classId)))));

console.log('Retaining whole-damage, 25 ms calibration grids and boss sensitivity');
const weaponCalibration = levels.flatMap(level => LIVE_WEAPONS.flatMap(weapon => {
  const stats = PROPOSED.arenaWeapons[weapon]![level];
  return weaponSweep(level, weapon, PROPOSED, [stats.damage - 1, stats.damage, stats.damage + 1],
    [stats.intervalMs - 25, stats.intervalMs, stats.intervalMs + 25], weapon === 'axe' ? ['sword', 'spear', 'bow'] : weapon === 'sword' ? ['axe'] : ['sword']);
}));
const bossCalibration = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [1, 2, 3].flatMap(humans => [-50, 0, 50].flatMap(healthDelta => [-2, 0, 2].map(damageDelta => {
  const classes = humans === 1 ? ['guardian'] as const : PARTY_CLASSES.slice(0, humans);
  const base = scaledDungeonParty(dungeon, PROPOSED, classes).boss;
  return measureDungeon(dungeon, PROPOSED, { maxHp: base.maxHp + healthDelta, damage: base.damage + damageDelta }, FIGHTS,
    `r2-tune-boss-h${humans}`, classes, 'sword', { humans });
}))));
const evenings = levels.map(level => eveningSimulation(level, FIGHTS));
const arithmetic = eveningArithmetic(), demotion = [30, 60, 90].map(bouts => demotionSimulation(bouts, FIGHTS, bouts));
const profiles = leagueProfiles(), population = leaguePopulation(), smallPopulations = [1, 5].map(perLevel => leaguePopulation(perLevel));
const maximumScores = maximumLeagueScores();
const botLeagueChanges = Object.values(BOT_CATALOG).map(bot => ({ name: bot.name, key: bot.key, index: bot.leagueIndex, today: bot.league,
  A: optionLeague(bot.leagueIndex, LEAGUE_OPTIONS.A), B: optionLeague(bot.leagueIndex, LEAGUE_OPTIONS.B) }));

const target = (id: string, estimate: number, low95: number, high95: number, band: [number, number], category: string) => ({
  id, category, estimate, low95, high95, band, inside: estimate >= band[0] && estimate <= band[1],
  intervalCrossesEdge: low95 < band[0] || high95 > band[1],
});
const targetChecks = [
  ...weaponSummaries.filter(row => row.candidate === 'proposed').map(row => target(`median-L${row.level}-${row.stance}`,
    row.median, row.medianLow95, row.medianHigh95, [0.55, 0.60], 'two-handed median')),
  ...twoHanded.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.45, 0.68], 'two-handed pair')),
  ...axe.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.40, 0.60], 'Axe pair')),
  ...axeSword.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.45, 0.55], 'Axe vs Sword pair')),
  ...perWeaponSummaries.filter(row => row.weapon === 'bow' && row.stance === 'balanced').map(row =>
    target(`bow-median-L${row.level}`, row.median, row.medianLow95, row.medianHigh95, [0.52, 0.62], 'Bow Balanced median')),
  ...renown.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.52, 0.56], 'renown')),
  ...dungeons.filter(row => row.candidate === 'proposed').map(row => target(`${row.id}-h3`, row.winRate, row.low95, row.high95, [0.20, 0.30], 'three-human boss')),
  ...hired.filter(row => row.candidate === 'proposed' && row.humans === 1).map(row => target(`${row.id}-h1-${row.classes.join('-')}`,
    row.winRate, row.low95, row.high95, [0.10, 0.20], 'one-human boss')),
  ...progression.map(row => target(`${row.dungeon}-${row.from.join('+')}-to-${row.to.join('+')}`,
    row.delta, row.low95, row.high95, [0, 1], 'human-party progression')),
  ...expeditions.map(row => target(`${row.id}-${row.weapon}-${row.classId ?? 'neutral'}`, row.delta, row.low95, row.high95, [-0.10, 0.10], 'expedition change')),
];
if (targetChecks.some(check => !check.inside)) throw new Error(`Recommended point estimates outside target ${JSON.stringify(targetChecks.filter(check => !check.inside))}`);
const intervalCrossings = targetChecks.filter(check => check.intervalCrossesEdge);
const duelRows = [...baselineReplay, ...precision, ...twoHanded, ...axe, ...axeSword, ...rarity, ...renown, ...renownCalibration, ...evenings.flatMap(row => [row.today, ...row.bouts])];
const dungeonRows = [...dungeons, ...hired, ...fixedBossHired, ...bots, ...oneLevelHigher, ...bossCalibration];
for (const row of duelRows) {
  const wins = [...row.outcomes].filter(value => value === '1').length;
  const [low, high] = wilson(wins, FIGHTS);
  if (row.fights !== FIGHTS || row.outcomes.length !== FIGHTS || row.wins !== wins || row.subjectFirst !== FIGHTS / 2
    || row.low95 !== low || row.high95 !== high || row.meanDurationMs !== row.totalDurationMs / FIGHTS) throw new Error(`Bad duel totals ${row.id}`);
}
for (const row of dungeonRows) {
  const wins = [...row.outcomes].filter(value => value === '1').length, freshWins = [...row.freshOutcomes].filter(value => value === '1').length;
  const [low, high] = wilson(wins, FIGHTS);
  if (row.fights !== FIGHTS || row.outcomes.length !== FIGHTS || row.wins !== wins || row.freshBossWins !== freshWins
    || row.low95 !== low || row.high95 !== high || row.stageFights[3] !== row.bossReached) throw new Error(`Bad dungeon totals ${row.id}`);
}

const pct = (value: number, digits = 1) => `${(Math.round(value * 100 * 10 ** digits + 1e-9) / 10 ** digits).toFixed(digits)}%`;
const rate = (row: { winRate: number; low95: number; high95: number }) => `${pct(row.winRate)} (${pct(row.low95)}–${pct(row.high95)})`;
const table = (headers: string[], rows: (string | number)[][]) => [`| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n');
const pairTables = (rows: typeof twoHanded, stance: string) => table(['Level', 'Weapon matchup', 'Attacker class', 'Vs Berserker', 'Vs Guardian', 'Vs Duelist'],
  rows.filter(row => row.candidate === 'proposed' && row.stance === stance && row.opponentClass === 'berserker').map(first => [
    first.level, first.weapon === 'axe' ? `axe + shield vs ${first.opponentWeapon}${first.opponentWeapon === 'sword' ? ' + shield' : ''}` : `${first.weapon} vs ${first.opponentWeapon} + shield`, first.subjectClass,
    ...PARTY_CLASSES.map(classId => rate(rows.find(row => row.candidate === 'proposed' && row.level === first.level && row.stance === first.stance
      && row.weapon === first.weapon && row.opponentWeapon === first.opponentWeapon && row.subjectClass === first.subjectClass && row.opponentClass === classId)!)),
  ]));
const precisionTable = (mode: 'fixed-budget' | 'extra-precision' | 'chance-only') => table(['Level', mode === 'fixed-budget' ? 'Allocated Precision' : 'Extra Precision',
  'Today (95%)', 'Proposed (95%)', 'Critical chance today → proposed', 'Proposed critical multiplier'], precision.filter(row => row.mode === mode && row.candidate === 'today').map(old => {
    const proposed = precision.find(row => row.id === old.id && row.candidate === 'critical')!;
    return [old.level, mode === 'fixed-budget' ? old.allocationPrecision : old.extra, rate(old), rate(proposed), `${pct(old.criticalChance, 2)} → ${pct(proposed.criticalChance, 2)}`, `${proposed.criticalMultiplier.toFixed(2)}×`];
  }));
const parameterRows = levels.flatMap(level => LIVE_WEAPONS.map(weapon => {
  const stats = PROPOSED.arenaWeapons[weapon]![level];
  return [level, weapon, stats.damage, stats.intervalMs, stats.armor ?? 0];
}));
const crossingCategories = [...new Set(targetChecks.map(row => row.category))];
const crossingTable = table(['Recommendation', 'Intervals crossing an edge / tested', 'Point estimates inside / tested'], crossingCategories.map(category => {
  const rows = targetChecks.filter(row => row.category === category);
  return [category, `${rows.filter(row => row.intervalCrossesEdge).length} / ${rows.length}`, `${rows.filter(row => row.inside).length} / ${rows.length}`];
}));
const selectedHired = hired.filter(row => row.candidate === 'proposed');
const bossRows = dungeons.filter(row => row.candidate === 'proposed');
const migrationRows = population.options.map(option => [option.option, Object.values(option.thresholds).slice(1).join(' / '), `${option.changed} / ${population.players}`,
  Object.values(option.counts).join(' / '), option.seasonGold, option.tournamentGold, option.seasonGold + 8 * option.tournamentGold]);
const crossingPairs = [...twoHanded, ...axe, ...axeSword].filter(row => row.candidate === 'proposed' && intervalCrossings.some(check => check.id === row.id));

const md = `# Patch 2.0 balance proposal

## Changes since round 1

- Round 3 starts from round-2 commit b3f2483. Boss health now uses combined entry-party matchmaking strength, including helpers, plus a stance correction. Every tested addition of a human raises the point estimate. Three humans win 24.9–26.1%, two humans win 17.0–24.2%, and one human wins 13.6–16.6%.
- All four Arena weapon bases are retuned together. Sword uses medium swings and a shield. Axe lands larger, slower blows with a shield. Bow is the lightest and fastest two-hander. Spear swings a little more slowly than Bow. Their combat snapshots are distinct at every tested tier, class, stance and rarity. All Sword/Axe class pairs meet 45–55%; two-handed groups retain their 55–60% median and 45–68% pair limits.
- Bow alone meets its 52–62% Balanced median band at levels 1, 5 and 10. Both stances and every live class pair remain in the tables. Base damage is whole and base intervals use 25 ms steps.
- Catalog rarity multiplies each Arena base by 1 / 1.15 / 1.30. Instance damage and interval rolls are preserved relative to their own catalog row. Renown armor items keep ×1.10; the built-in two-handed armor bonus stays flat for common and renown weapons. Forge upgrades and tier-12 drops are explicit open work items.
- Weapon retuning forces one small renown adjustment: +1.75 hit-chance points replaces +1.50, while weapon damage stays ×1.00. The old accuracy value gives 51.8% for the new level-1 Sword, below its 52% target. Critical-hit formulas retain round 1's recommendation and its Precision Risks note.
- Weapon overrides apply in Arena combat, including tournaments. All expedition clear-rate changes are measured, including the global critical-hit change.
- Evening constants are separate. Tournament fight renown, rating and existing placement prizes use today's values. Platinum and Diamond inherit today's Gold placement tables.
- League options A and B, prizes and demotion numbers retain round 2's recommendation. The SQL list fixes the duplicate trigger match, locates guard_arena_rating at 07-arena.sql:104, and adds option B's bot catalog at 25-bot-label.sql:2, its oracle and existing bot rows.

## Confidence summary

The selected point estimates meet the requested bands. Several 95% intervals cross a band edge. The table identifies those recommendations, including the 55–60% combined medians, individual Sword/Axe pairs, renown, party progression and expedition changes. Boss targets and Bow's own median have their own rows. A positive measured party progression does not prove the true probabilities are ordered: some conservative difference intervals include zero. Exact cases and intervals are in the JSON's intervalCrossings.

${crossingTable}

Individual weapon pairs whose intervals cross their band are named below. The table above also flags renown controls whose intervals cross 52–56%.

${table(['Level', 'Stance', 'Weapon matchup', 'Attacker class', 'Opponent class', 'Win rate (95%)'], crossingPairs.map(row => [
  row.level, row.stance, `${row.weapon} vs ${row.opponentWeapon}`, row.subjectClass, row.opponentClass, rate(row)]))}

Party differences whose conservative 95% interval includes zero follow. All measured differences are positive. Rarity raises the specified damage and armor, but the rare-versus-uncommon level-1 Spear control is 49.7% (47.5–51.9%); that sample cannot resolve its small advantage at an extra-hit breakpoint.

${table(['Party progression', 'Increase in percentage points', 'Conservative 95% difference interval'], intervalCrossings.filter(row => row.category === 'human-party progression').map(row => [
  row.id, (100 * row.estimate).toFixed(2), `${(100 * row.low95).toFixed(2)} to ${(100 * row.high95).toFixed(2)}`]))}

The expedition-difference intervals crossing ±10 percentage points are the following.

${table(['Case', 'Difference in percentage points', 'Conservative 95% difference interval'], intervalCrossings.filter(row => row.category === 'expedition change').map(row => [
  row.id, (100 * row.estimate).toFixed(2), `${(100 * row.low95).toFixed(2)} to ${(100 * row.high95).toFixed(2)}`]))}

## Method

Run \`node scripts/balance/run-proposal.ts\`. Add \`--out <dir>\` to reproduce elsewhere. Relative paths resolve from the worktree. The default is \`docs/balance\`. \`--help\` prints the command. The runner records the actual branch and commit and the round-2 base b3f2483, then writes its two report files.

Every matchup uses 2,000 seeded fights. Dungeon rows use 2,000 full runs plus 2,000 fresh boss fights. Expeditions use 2,000 complete three-encounter attempts, with carried health and 20% floored recovery. Evenings use 2,000 evenings and 2,000 fights per distinct opponent. Demotion uses 2,000 synthetic seasons. Calibration also uses 2,000 fights per class pair.

The random generator is the game's FNV-1a / Mulberry32. Seeds have the 1.9 form \`sim-<scenario>-<matchup>-<n>\`. Duels alternate the listed side, 1,000 in each order. Dungeons keep party-first ordering. Expeditions keep the planner's human-first order. Before and after rows share seeds. Source and inspection-reader hashes are captured before sampling and checked before writing.

Individual win rates have Wilson 95% intervals. A weapon group has 18 equally weighted pairs per level and stance, using Spear and Bow with all nine class pairs. Its conservative median envelope uses component Wilson intervals with z=3. Bonferroni over 18 pairs gives nominal coverage above 95%. Per-weapon medians use the same conservative method over nine pairs. Expedition and party-progression differences use component Wilson intervals with z=2.25. Ordinary matchup intervals use z=1.959964. Iterative model selection adds uncertainty beyond these intervals.

Points are the v2 Training cap, \`10 + 4 × level\`. Balanced splits them evenly, with leftovers to Strength, Agility, Vitality, Endurance, then Precision. The reference kit is common Sword, Round shield, Leather hood, Light armor and Light boots. Two-handed builds use the weapon and three light clothing pieces. Gear tier is the highest allowed, 1, 5 or 10. Classes use the live Berserker, Guardian and Duelist bonuses. Both fighters use the row's stance. Precision and same-weapon renown controls retain the classless 1.9 method.

Dungeon humans use Balanced points and stance. Three humans means one of each class. One-human rows test every class. Two-human rows test every distinct class pair. Helpers use hiredFighter and hiredRolesFor, including their role stance and 0.9 health and damage factor. Bots use the same templates. Fallen members leave and survivors recover 20% of maximum health after rooms. Party strength, stances and the boss snapshot freeze at entry. Full-run wins measure entry through the boss. Fresh-boss results remain in JSON.

Adapters reuse exact damage rounding and RNG. Unit tests compare winners, health, attacks, sweeps and the normal expedition and dungeon planners. All 21 original 1.9 control rows replay exactly, including Precision 0 at 72.4% and Precision 10 at 49.3%. Rules copies stay in sim code, with an internal v2 tag for existing snapshot APIs.

## 1. Critical hits

Use \`chance = clamp(0.02 + 0.0015 × effective Precision, 0.02, 0.20)\` and \`critical damage = min(2.00, 1.50 + 0.01 × effective Precision)\`. Apply the multiplier before final damage rounding. These retain the Round 1 recommendation.

### Today

Chance is \`clamp(0.05 + 0.003 × Precision, 0.05, 0.40)\`, with 1.50× damage. Balanced effective Precision at levels 1 / 5 / 10 is 7 / 11 / 15. Chance falls from 7.10 / 8.30 / 9.50% to 3.05 / 3.65 / 4.25%. Critical damage becomes 1.57 / 1.61 / 1.65×. Its cap starts at effective Precision 50. At Precision 15 the expected critical bonus per landed hit falls from 4.75% to 2.7625%.

### Evidence

The fixed-budget sweep reallocates points from four attributes into Precision. Allocated Precision excludes base 5. Each row fights the equal-level Balanced reference.

${precisionTable('fixed-budget')}

The extra-Precision sweep adds Precision on top of the equal Balanced build. Other attributes, gear and stance stay fixed. These diagnostic builds exceed the Training cap. Accuracy and critical formulas both respond.

${precisionTable('extra-precision')}

The chance-only control changes the Precision input to critical chance. Accuracy, health, timing and critical damage use the equal Balanced build.

${precisionTable('chance-only')}

### Risks

Precision concentration still gives up health, damage and attack speed. Its fixed-budget win rate measures that trade. The chance-only table measures the marginal critical-chance effect. The full extra-Precision table measures the combined accuracy and critical effects. Concentrated Precision builds remain weak in the fixed-budget sweep. The same formula applies to monsters, which is included in PvE results.

## 2. Two-handed weapons and Axe

Use the Arena base stats below. Retune Sword and Axe together to keep all their class pairs within 45–55% in both stances. Bow is the fastest, lightest two-hander. Spear trades a small amount of speed for its heavier kit. Sword adds a shield and swings at medium speed. Axe hits 26–29% harder than Sword and swings more slowly. Each two-hander supplies armor equal to a same-tier common Round shield.

${table(['Tier', 'Weapon', 'Arena weapon damage', 'Base interval ms', 'Weapon Arena armor bonus'], parameterRows)}

### Today

Spear is 7 / 10.5 / 14 damage at 1,200 ms. Bow is 6 / 9 / 12 at 1,100 ms. Axe is 8 / 12 / 16 at 1,400 ms. Sword is 6 / 9 / 12 at 1,000 ms. Round shield armor is 3 / 4.5 / 6. Proposed base damage is whole and base intervals are multiples of 25 ms. The engine then derives actual intervals from Agility and efficiency.

### Evidence

The target covers all 18 two-handed class pairs at each level and stance. The median target is 55–60%, with every pair inside 45–68%. Bow's own Balanced median must also stay in 52–62%.

${table(['Level', 'Stance', 'Today median', 'Proposed median', 'Conservative 95% median envelope', 'Proposed pair range'], weaponSummaries.filter(row => row.candidate === 'proposed').map(row => [
  row.level, row.stance, pct(weaponSummaries.find(old => old.candidate === 'today' && old.level === row.level && old.stance === row.stance)!.median),
  pct(row.median), `${pct(row.medianLow95)}–${pct(row.medianHigh95)}`, `${pct(row.minimum)}–${pct(row.maximum)}`]))}

${table(['Level', 'Stance', 'Spear median (conservative 95%)', 'Bow median (conservative 95%)'], levels.flatMap(level => stances.map(stance => [
  level, stance, ...(['spear', 'bow'] as const).map(weapon => { const row = perWeaponSummaries.find(item => item.level === level && item.stance === stance && item.weapon === weapon)!;
    return `${pct(row.median)} (${pct(row.medianLow95)}–${pct(row.medianHigh95)})`; }) ])))}

Sword and shield against Axe and shield. The rates below name Axe as the attacker. All nine class pairs, in both stances, meet 45–55%.

${table(['Level', 'Stance', 'Today Axe median', 'Proposed Axe median', 'Proposed pair range'], oneHandedSummaries.filter(row => row.candidate === 'proposed').map(row => [
  row.level, row.stance, pct(oneHandedSummaries.find(old => old.level === row.level && old.stance === row.stance && old.candidate === 'today')!.median),
  pct(row.median), `${pct(row.minimum)}–${pct(row.maximum)}`]))}

${pairTables(axeSword, 'balanced')}

${pairTables(axeSword, 'offensive')}

Balanced stance. Each cell gives the win rate and Wilson 95% interval.

${pairTables(twoHanded, 'balanced')}

Offensive stance on both sides.

${pairTables(twoHanded, 'offensive')}

Axe and shield against two-handed weapons, targeting 40–60% for each pair.

${pairTables(axe, 'balanced')}

Offensive Axe and two-handed matchups.

${pairTables(axe, 'offensive')}

### Risks

Whole damage and health create abrupt extra-hit breakpoints. The Arena armor bonus is a new weapon property to implement and display in v3. Some pair intervals cross an allowed edge while their estimates stay inside. These results use light clothing, capped Balanced points and the two listed stances. Other armor and allocations can move them. JSON retains neighboring whole-damage and ±25 ms calibration grids for all four weapons. The overrides reach tournaments, bots and NPC fallbacks. Their rewards stay unchanged. The identity check compares actual combat stats, excluding names and silhouettes, across 72 tier/class/stance/rarity groups; all four setups differ in every group.

### Expedition protection

Use these overrides in Arena combat, including tournaments. PvE uses current catalog weapon stats. The global critical-hit change still affects PvE, so every expedition is checked. The target is a clear-rate difference within ±10 percentage points for each weapon and class at the expedition's unlock level.

${table(['Expedition / level', 'Weapon', 'Class', 'Today clear rate (95%)', 'Proposed (95%)', 'Change in percentage points'], expeditions.filter(row => row.classId !== null).map(row => [
  `${row.id} / ${row.level}`, row.weapon, row.classId!, rate(row.today), rate(row.proposed), (100 * row.delta).toFixed(2)]))}

Classless comparison rows, including Mountain Pass, remain in JSON. All three expeditions and four weapons are covered, using complete three-encounter clears and actual health recovery. Reward amounts and drop chances use v2 values.

## 3. Renown weapons

Use the gold weapon's Arena damage and interval with +1.75 percentage points of hit chance before the 10–95% clamp. Precision and critical damage use ordinary effective attributes. The new weapon profiles force this small accuracy retune; ×1.00 weapon damage and prices retain the earlier recommendation.

### Today

Renown weapons have common catalog stats and a 1.10× Arena weapon multiplier. Prices are 50 / 100 / 150 renown, against 40 / 120 / 240 gold. Renown items are bound. The candidate uses 1.00× weapon damage and the accuracy bonus. Keeping round 2's +1.50 points with the new level-1 bases gives Sword 51.8% and Spear 51.9%. Both miss the 52% lower target. The JSON retains +1.50 / +1.75 / +2.00 point controls on the final weapon bases.

### Evidence

Same-tier, same-weapon classless controls retain the 1.9 method. Both sides use the revised Arena weapon table and common shield and clothing where legal.

${table(['Level', 'Weapon', 'Today (95%)', 'Proposed (95%)'], renown.filter(row => row.candidate === 'proposed').map(row => [row.level, row.weapon,
  rate(renown.find(old => old.id === row.id && old.candidate === 'today')!), rate(row)]))}

### Rarity and instance stats in the Arena

Use \`Arena damage = round2(common Arena base × rarity multiplier × instance damage / its catalog-row damage)\`. Multipliers are common 1.00, uncommon 1.15 and rare 1.30. An unmodified catalog item has instance/catalog ratio 1. This keeps every common base whole and retains two decimal places for rarity and instance rolls.

Use \`Arena base interval = 25 × round(common Arena interval × instance interval / its catalog-row interval / 25)\`. Catalog rarities have the same interval, so rarity keeps the weapon's timing identity. The engine then applies Agility and efficiency. The two-handed armor bonus is \`round2(common bonus × rarity multiplier)\`. Sword and Axe retain their actual shield's armor. Tests preserve non-catalog instance damage and interval ratios. Forge upgrade costs, limits and stacking are still open v3 work, as are tier-12 drops.

Renown weapons have common rarity. Their built-in two-handed armor bonus equals the common bonus, with no extra ×1.10 on that bonus. Actual equipped renown armor items, including shields, keep today's ×1.10 Arena armor modifier. This deliberately retains round 2's armor behavior.

The table uses Duelist, Balanced stance and common clothing and shield where legal. Each win-rate control has 2,000 fights. Damage lists common / uncommon / rare; higher rarity has strictly higher weapon damage, equal speed and equal or higher armor. Direct uncommon-versus-common and rare-versus-uncommon rows test each step. Rare-versus-common controls also remain in JSON.

${table(['Level', 'Weapon', 'Arena damage C / U / R', 'Uncommon vs common (95%)', 'Rare vs uncommon (95%)'], levels.flatMap(level => LIVE_WEAPONS.map(weapon => {
  const u = rarity.find(row => row.level === level && row.weapon === weapon && row.subjectRarity === 'uncommon')!;
  const r = rarity.find(row => row.level === level && row.weapon === weapon && row.subjectRarity === 'rare' && row.opponentRarity === 'uncommon')!;
  return [level, weapon, [u.opponent.weaponDamage, u.subject.weaponDamage, r.subject.weaponDamage].join(' / '), rate(u), rate(r)];
})))}

### Risks

Some renown intervals cross the 52–56% band. High-Precision builds can reach the hit cap and receive a smaller benefit. Binding and currency preferences also affect value. Armor rarity and damage rounding create plateaus: the level-1 rare Spear versus uncommon has a 49.7% estimate with an interval containing 50%. That row does not establish a win advantage, while its raw damage and armor remain higher. The small renown accuracy adjustment is required by the new common weapon bases.

## 4. Dungeon bosses

Scale boss health from the complete entry party, including helpers and bots. Use \`S = sum(matchmaking strength of each fighter)\` and \`F = 1 + a × D − b × O\`. D and O count Defensive and Offensive stances in that party. Use \`HP = max(5, 5 × round(base HP × S / reference S × F / 5))\`. Boss damage stays fixed per dungeon. Freeze S, stances and the rounded boss snapshot at entry.

${table(['Dungeon', 'Base HP', 'Damage', 'Reference S', 'Defensive coefficient a', 'Offensive coefficient b'], Object.keys(BOSS_OVERRIDES).map(id => {
  const dungeonId = id as keyof typeof BOSS_OVERRIDES;
  const scale = BOSS_STRENGTH_SCALING[dungeonId];
  return [id, BOSS_OVERRIDES[dungeonId].maxHp, BOSS_OVERRIDES[dungeonId].damage, scale.referenceStrength, scale.defensive, scale.offensive];
}))}

Matchmaking strength is maximum health × expected outgoing damage per second against reference Agility 5, rounded to two decimals per fighter. Expected damage includes hit chance, critical chance, Precision critical damage, stance, efficiency and attack interval. Sum those three scores. Its omission of armor and party target weights needs the formation correction F: a Defensive Guard attracts more attacks, while the Offensive Striker remains exposed. The correction uses fighter stances, independent of their human, helper or bot label. The reference S is the entry-level three-human Balanced party, for which F=1.

### Today

Boss health / damage is 754 / 16, 880 / 20 and 1,230 / 19. Each attacks every 1,300 ms. Every fourth turn sweeps at 60% damage. Use existing rooms, boss armor, attributes, intervals, sweep settings and recovery. Matched humans have 22 / 38 / 58 points at entry levels 3 / 7 / 12, using tier 1 / 5 / 10 common shop gear.

### Evidence at the entry level

All three compositions meet their targets. Every two-human rate is at least the highest solo rate and below the three-human rate in its dungeon. All 27 nested class-set comparisons improve when another human replaces a helper. The two-human results also meet the allowed three-human-plus-five-point ceiling.

${table(['Dungeon / entry level', 'Humans and classes', 'Combined S', 'Rounded HP / damage', 'Today full run (95%)', 'Proposed full run (95%)'],
  Object.values(CATALOG_V1.dungeons).flatMap(dungeon => entryParties.filter(row => row.id === dungeon.id).sort((a, b) => a.humans - b.humans).map(row => {
    const today = [...dungeons, ...hired].find(old => old.id === row.id && old.humans === row.humans && old.classes.join() === row.classes.join() && old.candidate === 'today')!;
    return [`${row.id} / ${row.level}`, `${row.humans}: ${row.classes.join(' / ')}`, row.scaling!.combinedStrength.toFixed(2), `${row.boss.maxHp} / ${row.boss.damage}`, rate(today), rate(row)];
  })))}

One human receives Guard and Striker helpers. Two humans receive a Guard. Three humans use Berserker, Guardian and Duelist. Rounded health can be higher for two humans than three because the Guard's defensive formation is stronger than a third Balanced human for these boss fights. The resulting win chance increases with each human, across the tested class combinations.

${table(['Dungeon', 'One human range', 'Two human range', 'Three humans (95%)'], bossRows.map(row => {
  const group = (humans: number) => selectedHired.filter(item => item.id === row.id && item.humans === humans).map(item => item.winRate);
  return [row.id, `${pct(Math.min(...group(1)))}–${pct(Math.max(...group(1)))}`, `${pct(Math.min(...group(2)))}–${pct(Math.max(...group(2)))}`, rate(row)];
}))}

Bot-filled versions of all 18 one- and two-human proposed parties produce identical full-run and fresh-boss outcome strings to their hired counterparts. Both use the catalog's hired builds and 0.9 factor.

### One level higher

These three-human rates are information. Entry-level targets apply at the dungeon's entry level.

${table(['Dungeon', 'Party level', 'Today (95%)', 'Proposed (95%)'], oneLevelHigher.filter(row => row.candidate === 'proposed').map(row => [
  row.id, row.level, rate(oneLevelHigher.find(old => old.id === row.id && old.candidate === 'today')!), rate(row)]))}

### Risks

Health and damage breakpoints make difficulty change quickly with level and composition. JSON includes health ±50 and damage ±2 sensitivity grids for all three compositions. Targets refer to full-run wins after room damage and recovery. Fresh-boss results and fixed-three-human-boss controls remain in JSON. Freeze the entire entry scaling result for all stages and retries, including after a death. Roles, potions, forge upgrades and tier-12 drops will shift these rates. The ordering evidence covers the stated Balanced human builds and live filler templates; other builds and formations need additional validation. Some party-progression difference intervals include zero, as listed in the confidence summary.

## 5. Arena evenings and tournaments

Retain three evening bouts, 0 gold, human renown 5 / 1, bot 1 / 0, and NPC expected 1.5 / 0. Use evening K=12, with ±6 for equal-rated humans. NPC wins credit 1 or 2 with equal probability from a separate frozen reward seed. NPC and bot rating change is zero.

### Today and separate rule names

Today's \`rules.arena.humanWinRenown\` and \`humanLossRenown\` are 10 / 2. \`rules.rating.k\` is 24, with scale 400, floor 0 and initial rating 1,000. Tournament fight renown reads those Arena fields in \`tournamentOutcomes\` at tournament.ts:525–533. \`applyTournamentRatings\` uses \`applyRatingDelta\` at tournament.ts:448. Existing placements come from \`rules.tournament.placementsByLeague\` through \`tournamentPlacements\`.

For v3, add \`rules.arenaEvening\` with the proposed renown and \`ratingK=12\`. Route regular \`arenaOutcomes\` through these evening fields. Keep \`rules.arena.humanWinRenown=10\`, \`rules.arena.humanLossRenown=2\` and \`rules.rating.k=24\` for tournaments. The simulation holds \`EVENING\` separately and retains tournament fields at 10 / 2 and 24. Existing tournament placement gold and renown retain v2 values. New league labels inherit today's Gold placement table below.

### Evidence and arithmetic

At human win chance p, today pays \`2 + 8p\` renown per evening. Three proposed bouts pay \`3 × (1 + 4p) = 1.5 × (2 + 8p)\`. Three wins pay 15 against today's 10. Three losses pay 3 against today's 2. Bot wins give \`3 × 1 = 1.5 × 2\`. NPC wins give \`3 × 1.5 = 1.5 × 3\` in expectation. Gold is \`3 × 0 = 0\`.

${table(['Opponent', 'Today win / loss renown', 'Evening per bout', 'Rating at equal human ratings'], [
  ['Human', '10 / 2', '5 / 1', 'Evening ±6, tournament ±12'], ['Bot', '2 / 0', '1 / 0', '0'], ['NPC', '3 / 0', '1.5 expected / 0', '0']])}

${table(['Level', 'Bout 1 win rate (95%)', 'Bout 2 (95%)', 'Bout 3 (95%)', 'Mean renown today → evening', 'Mean absolute final rating move'], evenings.map(row => [
  row.level, ...row.bouts.map(rate), `${row.meanTodayRenown.toFixed(2)} → ${row.meanEveningRenown.toFixed(2)}`,
  `${row.meanTodayAbsoluteRating.toFixed(2)} → ${row.meanEveningAbsoluteRating.toFixed(2)}`]))}

### Risks

The 1.5× comparison assumes the same win chance and opponent mix. Three equal-opponent wins can give +18 rating in one evening. Tournament Elo retains its existing K. The five-human-bout season prize minimum is reachable in two evenings. Standings still rank by rating. The 60-human-bout demotion minimum is separate.

## 6. Arena league options

Recommend option B at a season boundary. Option A preserves today's Silver / Gold / Champion thresholds. Both add Platinum and Diamond and use the same demotion protection and prize mapping.

### Today and maximum score

The index is \`2 × level + floor(earned points / 5) + floor(historical gear / 10)\`. Historical score uses the best legal owned loadout. Today's maximum catalog history is 135.2 from tier-10 rare gear, against 104 for gold-shop gear and 114.4 for renown gear. Within levels 1–12, a Training-capped character reaches at most 48 with rare gear, 45 with common shop gear, or 46 with renown gear. The reference Balanced kit spans 7–42.

Literal current caps are level 1,000,000,000 and earned points 1,000,000,000, in rules-v1.ts:10 and supabase/sql/01-identity.sql:14–16. Their formal maximum index is 2,200,000,013 with current catalog gear. A level-20 Training-capped character has 90 points and reaches index 71. The roadmap's level-20 and 100-point cap is future work. These source limits and the requested levels 1–12 describe different populations.

### Options and population effects

Assume 120 players with one gladiator each, ten at every level 1–12, capped Balanced points and current and historical gear exactly the common reference kit. Every player qualifies for season prizes and enters each tournament. All active leagues have at least four entrants. This is a synthetic population for the gold projection.

Threshold order is Silver / Gold / Platinum / Diamond / Champion. Population order is Bronze / Silver / Gold / Platinum / Diamond / Champion. Current populations are 60 Bronze and 60 Silver. Current gold is 1,000 per season and 220 per tournament.

${table(['Option', 'Thresholds', 'Players changing league', 'Population after switch', 'Season gold', 'Gold per tournament', 'Season + eight tournaments'], migrationRows)}

Option A adds Platinum at 80 and Diamond at 100. Its 1–12 population has zero league changes and occupies Bronze and Silver. Option B uses 13 / 21 / 26 / 32 / 39, giving reference bands 1–2 / 3–4 / 5–6 / 7–8 / 9–10 / 11–12. Under this population, 100 of 120 players move up. Season gold rises by 3,400 and tournament placement gold by 748 per event. A 28-day season with eight tournaments rises from 2,760 to 12,144 gold, an increase of 9,384.

Earliest levels reaching each threshold with capped Training and the best available current rare gear follow. These are progression calculations under current source limits.

${table(['Option', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Champion'], Object.entries(maximumScores.firstReachable).map(([option, values]) => [
  option, ...['silver', 'gold', 'platinum', 'diamond', 'champion'].map(league => (values as Record<string, number>)[league])]))}

${table(['Level', 'Reference gold index', 'Renown Sword index', 'Best gold inventory index', 'Option A', 'Option B'], profiles.map(row => [
  row.level, row.common, row.renown, row.bestShop,
  population.options[0].transitions.find(item => item.level === row.level)!.proposed,
  population.options[1].transitions.find(item => item.level === row.level)!.proposed]))}

### Complete prize mapping

Existing league rows retain today's gold and renown. Platinum and Diamond inherit Gold. Season renown is 100 / 60 / 40 at places 1 / 2 / 3. Titles and badges follow today's Gold table. Tournament placement renown is 50 / 30 / 15 / 5 for winner / runner-up / semifinal / other. Tournament fight renown remains 10 / 2 and K remains 24.

${table(['League', 'Season gold 1 / 2 / 3', 'Tournament gold winner / runner-up / semifinal / other'], Object.entries(LEAGUE_PRIZES).map(([league, prize]) => [
  league, prize.season.map(item => item.money).join(' / '), [prize.tournament.winner.money, prize.tournament.runnerUp.money, prize.tournament.semifinal.money, prize.tournament.other.money].join(' / ')]))}

Gold totals include each league's top three season awards and tournament winner, runner-up and two semifinalists. A 28-day season contains eight Wednesday / Saturday tournament events. Fight renown pays zero gold.

### Demotion

Demote at most the bottom 10% by exact human win-rate fractions, one league per season. Require 60 human regular-Arena bouts in that league and season. Require 20 active human league members with at least one human bout, and 10 eligible peers after promotion protection. With either minimum unmet, everyone stays. Protect the promotion season and next full season. Bronze is the floor. A tie crossing the quota stays, while strictly lower rates can demote.

Persist the results-based league. Re-promotion after demotion requires a full subsequent season with 60 human bouts, at least 50% wins and the next threshold. Activate league changes at a season boundary and retain the closing season's frozen payouts. Migration promotions receive promotion protection. Option B promotes 100 people in the assumed cohort, giving them that protection.

${table(['Candidate minimum bouts', 'Evenings', '30% player demoted (95%)', '50% peer demoted (95%)', 'Mean demotions / 100 eligible', 'Protected newcomer demotions'], demotion.map(row => [
  row.minimumBouts, row.minimumBouts / 3, `${pct(row.weakRate)} (${pct(row.weak95[0])}–${pct(row.weak95[1])})`,
  `${pct(row.peerRate)} (${pct(row.peer95[0])}–${pct(row.peer95[1])})`, row.meanDemoted.toFixed(2), row.protectedDemoted]))}

The demotion model has ten 30%-win players, ninety 50%-win peers and a protected newcomer receiving independent results against outside opponents over 2,000 seasons. Sixty bouts is the recommended middle threshold. At twelve humans, one per reference level, option B has two per league. At sixty humans, five per level, it has ten per league. Both fall below the 20-member demotion minimum. These are assumptions. Production populations and bout counts were outside this offline task.

### Database work items for either option

All nine CHECK constraints must accept six league names in a new migration.

${table(['Object', 'Source file and line'], sqlWork.constraints.map(item => [item.object, `\`${item.file}:${item.line}\``]))}

The trigger at 07-arena.sql:112 calls private.guard_league at :98, which raises on every league decrease. Replace it with an authorized season-close demotion guard. private.guard_arena_rating starts at :104 and is restated at 13-seasons.sql:143. Both reject every rating-row league change, so the transition needs a fenced path while closed-season rows remain frozen. Add persisted promotion and demotion seasons, close idempotency and eligible-population counts. Update the following sources, including later restatements. These are source locations for future changes; committed migrations remain immutable.

${table(['Option', 'Object', 'Source file and line', 'Work'], sqlWork.workItems.map(item => [item.option ?? 'Both', item.object, `\`${item.file}:${item.line}\``, item.work]))}

Option B must update private.bot_catalog at supabase/sql/25-bot-label.sql:2, whose earlier definition is 24-dungeons.sql:14. Keep each leagueIndex and league label consistent. Update the independent BOT_KITS / BOT_CATALOG_ORACLE at tests/fixtures/bots.ts:1 and :16, pinned by tests/db/bots.test.ts:76–77. Backfill existing public.gladiators.league rows joined through private.bots. Updating the catalog alone leaves those rows unchanged: private.create_bot at supabase/sql/24-dungeons.sql:2477 returns early for existing bots, and only new inserts at :2512 read kit.league. Under the current stored scoring inputs, the required labels follow.

${table(['Bot', 'Current index', 'Today', 'Option A', 'Option B'], botLeagueChanges.map(row => [row.name, row.index, row.today, row.A, row.B]))}

### Supporting formulas, contracts and texts for v3

- Update combat.ts criticalProbability and roundedDamage for Precision damage, and makeFighter / stats.ts for context-specific weapon stats, armor and renown accuracy. Party and tournament combat must derive the same retained-version values.
- Implement and freeze combined-party boss strength and the stance correction at entry, including hired and bot snapshots. Validate grouping transitions, retries, deaths and actual helper roles with the same formula.
- Open: define forge upgrade limits, costs and stacking with Arena bases, rarity, instance rolls and renown accuracy. Test upgraded copies of the same catalog item. Existing damage and interval roll ratios are specified here; future forge semantics are not finalized.
- Open: define the tier-12 drop catalog, its Arena bases and armor, unlocks, rarity and upgrade rules. Re-run weapon, renown, expedition and party targets for those drops before v3 includes them.
- Update estimateArenaStrength at supabase/functions/_shared/domain/arena.ts:118–131 for per-attacker critical damage and renown hit chance. Matchmaking must use combat's expected damage.
- Version historicalGearScore at supabase/functions/_shared/domain/inventory.ts:143–166 for Arena damage, intervals, armor and the renown accuracy effect. Preserve stored high-water marks. The option population model uses current stored scoring inputs and the common reference Sword kit.
- Extend LEAGUES and NPC_NAMES at arena.ts:29 and :156, LeagueId at contracts/commands.ts:11, economy.ts checkLeague at :25 and its prize tables, and bots.ts league derivation at :35–40. Add retained v3 registry and activity snapshot support.
- Update My gladiator's src/features/character/profile-card.ts:55, :88 and :120, and stat-numbers.ts:24–35. Display effective Precision damage and Arena weapon and accuracy values. Update src/features/practice/practice.ts:28, :125 and :181 to use the active combat version.
- Update docs/game-info/wiki.draft.json:34 and :41 for critical chance, Precision damage, renown and weapon contexts. Update evening and league help for bouts, separate ratings and rewards, protection and prizes.
- Extend client allowlists at src/features/arena/StandingsPanel.tsx:51, src/features/seasons/season-text.ts:27, src/features/shell/scene-url.ts:45, src/features/tournaments/tournament-text.ts:68 and TournamentPanel.tsx:515. Extend src/lib/api/reads.ts:126 and fixture-gateway.ts:257, and tournament-id.ts:7–9. Add Platinum and Diamond League Stands colors, badges and titles.

### Risks

Six leagues split a small population. Human variety, prize eligibility and tournament brackets depend on participation. Option B increases gold substantially under the assumed cohort. Older above-cap points, rare gear and historical peaks change placement. Updating historical scoring can shift new cohorts further. Demotion simulations omit live matchmaking and deliberate losses. A 50%-win peer still has a small chance of demotion through sampling noise.

## Reproduction and checks

All final point targets pass. JSON retains outcome strings, seeds, Wilson intervals, snapshots, matrices, expedition changes, filler comparisons, calibration, SQL inspection and source hashes. Unit tests exercise new helpers and normal PvE planners. Run \`npx --no-install vitest run tests/features/balance-proposal.test.ts\` and \`npm test\` for the requested verification. The report remains a proposal for v3 implementation.

Round 2 verification passed 34 focused tests. The first full \`npm test\` passed 3,159 tests and failed four unchanged checks. Two expected US month/day order, one expected a 12-hour device default, and one hit Git's checkout-ownership check. The host's default date locale was en-IL. Complete reruns passed all 3,163 tests with a process-only US-default DateTimeFormat preload and a process-only Git safe.directory entry for this checkout. Explicit locale arguments still pass through, and the time zone stayed Asia/Jerusalem. Default-host and configured-run logs and the preload source are retained under \`.superpowers/balance-round2-*\`, with hashes in the JSON. Test commands are independent verification steps.

Round 3 passed all 41 focused tests and all 3,170 tests in 191 files in the full \`npm test\`. The full run used the same documented process-only locale preload and exact-checkout Git trust. No OS settings changed. \`node node_modules/typescript/bin/tsc --noEmit --incremental false\` also passed. Round-3 logs are retained under \`.superpowers/balance-round3-*\`. The report and JSON reproduce byte for byte through \`--out\` with the same saved inputs.
`;

for (const [file, before] of Object.entries(sourceHashes)) if (hash(file) !== before) throw new Error(`Input changed during sampling ${file}`);
const results = { title: 'Patch 2.0 offline balance proposal', date: '2026-11-16', round: 3, fightsPerMatchup: FIGHTS,
  provenance: { branch, baseCommit, roundTwoBaseCommit: 'b3f2483', node: process.versions.node, randomVersion: RANDOM_VERSION, sourceHashes, reviewFile, reviewHash,
    reviewHashes: Object.fromEntries(reviewFiles.map(file => [file, hash(file)])),
    command: 'node scripts/balance/run-proposal.ts [--out <dir>]', tests: ['npx --no-install vitest run tests/features/balance-proposal.test.ts', 'npm test'] },
  method: { duelOrder: 'subject first on even n, second on odd n', expeditionOrder: 'human first, as in planExpedition',
    seedPattern: 'sim-<scenario>-<matchup>-<n>', interval: 'Wilson 95%, z=1.959964', medianEnvelope: 'Bonferroni component Wilson z=3, up to 18 pairs',
    expeditionDifference: 'Bonferroni component Wilson z=2.25', partyProgressionDifference: 'Bonferroni component Wilson z=2.25', points: '10 + 4 * level',
    weaponTargetPopulation: '18 equally weighted live class/weapon pairs per level and stance',
    dungeonHealth: 'full entry, 20% floored recovery, survivors carry health; complete strength and stance snapshot frozen at entry',
    rarity: 'Catalog multipliers 1 / 1.15 / 1.30 on Arena base; preserve instance/catalog damage and interval ratios',
    renownArmor: 'Actual renown armor items x1.10 in Arena; built-in two-handed bonus flat for common/renown' },
  candidates: { today: TODAY, critical: CRITICAL, proposed: PROPOSED, bosses: { base: BOSS_OVERRIDES, scaling: BOSS_STRENGTH_SCALING,
    formula: 'max(5, 5*round(baseHP * sum(entry fighter matchmaking strengths) / referenceS * (1+a*DefensiveCount-b*OffensiveCount) / 5)); includes helpers/bots; damage fixed' },
    evening: EVENING, tournament: { arena: RULES_V2.arena, rating: RULES_V2.rating, placements: RULES_V2.tournament.placementsByLeague },
    leagues: LEAGUE_OPTIONS, prizes: LEAGUE_PRIZES, demotion: DEMOTION },
  numericalChecks: { passed: true, allPointTargetsInside: targetChecks.every(row => row.inside), duelRows: duelRows.length,
    dungeonRows: dungeonRows.length, sqlLeagueChecks: sqlWork.constraints.length, botHiredIdentical: true,
    weaponIdentityGroups: identities.length, duplicateWeaponProfiles: 0, rarityStatOrder: true,
    humanPartyComparisons: progression.length, humanPartyNondecreasing: progression.every(row => row.nondecreasing) },
  verification: { recordedIn: 'Round 3 session', focusedPassed: 41, focusedFiles: 1,
    configuredFull: { passed: 3170, failed: 0, files: 191, defaultDateLocale: 'en-US via preload', timeZone: 'Asia/Jerusalem', gitTrust: 'process-only exact checkout' },
    typeScript: { command: 'node node_modules/typescript/bin/tsc --noEmit --incremental false', passed: true },
    priorRound2: { focusedPassed: 34,
      defaultHostFull: { passed: 3159, failed: 4, defaultDateLocale: 'en-IL', causes: ['three US date/clock assumptions', 'Git checkout ownership'] },
      configuredFull: { passed: 3163, failed: 0 } },
    evidenceHashes: Object.fromEntries(verificationPaths.map(file => [file, hash(file)])) },
  targetChecks, intervalCrossings, baselineReplay, precision, twoHanded, weaponSummaries, perWeaponSummaries, axe, axeSword, oneHandedSummaries, identities, rarity, renown,
  dungeons, hired, fixedBossHired, bots, progression, oneLevelHigher, expeditions, calibration: { weapons: weaponCalibration, bosses: bossCalibration, renown: renownCalibration },
  evenings, eveningArithmetic: arithmetic, demotion, leagueProfiles: profiles, maximumScores, population, smallPopulations, sqlWork, botLeagueChanges,
};
mkdirSync(options.outputDirectory, { recursive: true });
writeFileSync(`${output}.json`, `${JSON.stringify(results, null, 2)}\n`);
writeFileSync(`${output}.md`, md);
console.log(JSON.stringify({ wrote: [`${output}.md`, `${output}.json`], targets: targetChecks.length, intervalCrossings: intervalCrossings.length,
  numericalChecks: results.numericalChecks }, null, 2));

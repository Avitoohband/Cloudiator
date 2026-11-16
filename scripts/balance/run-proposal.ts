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
import { BOT_CATALOG, botBuild, type BotKey } from '../../supabase/functions/_shared/domain/bots.ts';
import { validateBuild } from '../../supabase/functions/_shared/domain/build.ts';
import { makeFighter } from '../../supabase/functions/_shared/domain/combat.ts';
import { hiredFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { precisionPoints, wilson, type Matchup } from './sims.ts';
import { CRITICAL, DEMOTION, EVENING, PARTY_CLASSES, PROPOSED, TODAY,
  demotionSimulation, dungeonParty, eveningArithmetic, eveningSimulation, leagueProfiles, measureDuel, measureDungeon,
  precisionSweep, simulationFighter, simulationStrength, weaponMatchup, type Measurement, type Weapon } from './proposal.ts';
import { classMatrix, expeditionChange, inspectLeagueSql, leaguePopulation, LEAGUE_OPTIONS, LEAGUE_PRIZES,
  matrixSummary, maximumLeagueScores, measureExpedition, optionLeague, parseProposalOptions, weaponSweep } from './round-two.ts';
import { LIVE_WEAPONS, rarityMatchup, weaponIdentity } from './round-three.ts';
import { comparableProgressions, dungeonScenarios } from './round-four-dungeons.ts';
import { SUSTAINED_DUNGEONS as FIXED_DUNGEONS, fixedBoss, measureSustainedDungeonScenario as measureFixedDungeonScenario,
  bossHitShape, summarizeBossLength } from './round-six-dungeons.ts';
import { minimumSwingRetention } from './round-five-metrics.ts';
import { attributeSweep } from './round-four-attributes.ts';
import { medianEnvelope, swingComparison } from './round-four-metrics.ts';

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
  '.superpowers/balance-round3-focused.log', '.superpowers/balance-round3-npm-test.log',
  '.superpowers/balance-round4-focused.log', '.superpowers/balance-round4-npm-test.log',
  '.superpowers/balance-round4-helpers.log', '.superpowers/balance-round4-tsc.log', '.superpowers/balance-round4-review.md',
  '.superpowers/balance-round4-verification.json',
  '.superpowers/balance-round5-focused.log', '.superpowers/balance-round5-npm-test.log',
  '.superpowers/balance-round5-helpers.log', '.superpowers/balance-round5-tsc.log',
  '.superpowers/balance-round5-verification.json',
  '.superpowers/balance-round6-focused.log', '.superpowers/balance-round6-npm-test.log',
  '.superpowers/balance-round6-helpers.log', '.superpowers/balance-round6-tsc.log',
  '.superpowers/balance-round6-verification.json'].filter(file => existsSync(join(root, file)));
const verificationFile = '.superpowers/balance-round6-verification.json';
const roundSixVerification = existsSync(join(root, verificationFile)) ? JSON.parse(readFileSync(join(root, verificationFile), 'utf8')) : null;
const reviewFiles = ['.superpowers/balance-review-1.md', '.superpowers/balance-review-2.md', '.superpowers/balance-review-3.md'].filter(file => existsSync(join(root, file)));
const roundSixCalibrationFiles = ['.superpowers/balance-round6-confirm-closest-2000.json',
  '.superpowers/balance-round6-confirm-refined-2000.json', '.superpowers/balance-round6-confirm-finaltune-2000.json',
  '.superpowers/balance-round6-confirm-midpoint-2000.json']
  .filter(file => existsSync(join(root, file)));
const sourcePaths = [
  'docs/ROADMAP.md', 'docs/balance/2026-11-12-1.9-sims.md', 'docs/balance/2026-11-12-1.9-sims.json',
  'scripts/balance/sims.ts', 'scripts/balance/run-sims.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/proposal.ts', 'scripts/balance/round-two.ts', 'scripts/balance/round-three.ts', 'scripts/balance/run-proposal.ts', 'tests/features/balance-sims.test.ts',
  'scripts/balance/round-four-attributes.ts', 'scripts/balance/round-four-dungeons.ts', 'scripts/balance/round-four-metrics.ts', 'scripts/balance/round-four-weapons.ts',
  'scripts/balance/round-four-duel-expectation.ts', 'tests/features/balance-duel-expectation.test.ts',
  'scripts/balance/round4-tune-bosses.ts', 'scripts/balance/round4-tune-weapons.ts',
  'tests/features/balance-round4-attributes.test.ts', 'tests/features/balance-round4-dungeons.test.ts',
  'tests/features/balance-round4-metrics.test.ts', 'tests/features/balance-round4-weapons.test.ts',
  'scripts/balance/round-five-dungeons.ts', 'scripts/balance/round-five-metrics.ts', 'scripts/balance/round-five-weapons.ts',
  'scripts/balance/round5-tune-dungeons.ts', 'scripts/balance/round5-tune-weapons.ts',
  'tests/features/balance-round5-dungeons.test.ts', 'tests/features/balance-round5-metrics.test.ts',
  'scripts/balance/round-six-dungeons.ts', 'scripts/balance/round6-tune-dungeons.ts', 'tests/features/balance-round6-dungeons.test.ts',
  'tests/features/balance-proposal.test.ts', 'package.json', 'package-lock.json', 'vitest.config.ts', 'tsconfig.json', ...sqlPaths, ...appPaths, ...verificationPaths,
  'tests/fixtures/bots.ts', 'tests/db/bots.test.ts', ...reviewFiles, ...roundSixCalibrationFiles,
  ...['domain', 'contracts'].flatMap(directory => readdirSync(join(root, 'supabase', 'functions', '_shared', directory))
    .filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/${directory}/${file}`)),
].sort();
// Save these in memory before the first sample, then verify them again before writing results.
const sourceHashes = Object.fromEntries(sourcePaths.map(file => [file, hash(file)]));
const gitArgs = ['-c', `safe.directory=${root.replaceAll('\\', '/')}`];
const baseCommit = execFileSync('git', [...gitArgs, 'rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const branch = execFileSync('git', [...gitArgs, 'branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim();
const reviewFile = '.superpowers/balance-review-3.md';
const reviewHash = existsSync(join(root, reviewFile)) ? hash(reviewFile) : null;
const roundSixCalibration = roundSixCalibrationFiles.map(file => {
  const data = JSON.parse(readFileSync(join(root, file), 'utf8'));
  return { file, sha256: hash(file), mode: data.mode, fights: data.fights, sourceHashesAtSampling: data.sourceHashes,
    results: data.results.map((row: { dungeon: string; recipe: unknown; solo: number; worst: number; failed: number;
      full: unknown; compositionLengths: unknown; transitions: { delta: number }[] }) => ({
      dungeon: row.dungeon, recipe: row.recipe, solo: row.solo, worst: row.worst, failed: row.failed, full: row.full,
      compositionLengths: row.compositionLengths, worstExamples: [...row.transitions].sort((a, b) => a.delta - b.delta).slice(0, 3),
    })) };
});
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
const weaponPairs = [['spear', 'sword'], ['bow', 'sword'], ['axe', 'spear'], ['axe', 'bow'], ['axe', 'sword'], ['spear', 'bow'],
  ...LIVE_WEAPONS.map(weapon => [weapon, weapon] as const)] as const;
// One seed family for the complete before/after matrix, including mirrors and Spear/Bow.
const arenaMatrix = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].flatMap(candidate =>
  weaponPairs.flatMap(([weapon, opponent]) => classMatrix(level, weapon, opponent, candidate, FIGHTS, stance)))));
const twoHanded = arenaMatrix.filter(row => row.opponentWeapon === 'sword' && (row.weapon === 'spear' || row.weapon === 'bow'));
const axe = arenaMatrix.filter(row => row.weapon === 'axe' && (row.opponentWeapon === 'spear' || row.opponentWeapon === 'bow'));
const weaponSummaries = levels.flatMap(level => stances.flatMap(stance => [TODAY, PROPOSED].map(candidate => ({ candidate: candidate.id,
  ...matrixSummary(twoHanded.filter(row => row.level === level && row.stance === stance && row.candidate === candidate.id)) }))));
const perWeaponSummaries = levels.flatMap(level => stances.flatMap(stance => (['spear', 'bow'] as const).map(weapon =>
  matrixSummary(twoHanded.filter(row => row.level === level && row.stance === stance && row.weapon === weapon && row.candidate === 'proposed')))));
const axeSword = arenaMatrix.filter(row => row.weapon === 'axe' && row.opponentWeapon === 'sword');
const spearBow = arenaMatrix.filter(row => row.weapon === 'spear' && row.opponentWeapon === 'bow');
const spearBowSummaries = levels.flatMap(level => stances.map(stance => matrixSummary(spearBow.filter(row =>
  row.candidate === 'proposed' && row.level === level && row.stance === stance))));
const swingRows = arenaMatrix.filter(row => row.candidate === 'proposed').flatMap(row => {
  const before = arenaMatrix.find(old => old.id === row.id && old.candidate === 'today')!;
  return swingComparison(before, row).map(result => ({ ...result, id: `${row.id}-side${result.side}`, matchup: row.id,
    level: row.level, stance: row.stance, weapon: row.weapon, opponentWeapon: row.opponentWeapon,
    subjectClass: row.subjectClass, opponentClass: row.opponentClass }));
});
const minimumSwing = minimumSwingRetention(arenaMatrix.filter(row => row.candidate === 'proposed').map(proposed => ({
  today: arenaMatrix.find(row => row.id === proposed.id && row.candidate === 'today')!, proposed,
})));
if (!minimumSwing.pointAtLeast78 || !minimumSwing.confidenceAtLeast75) throw new Error(`Insufficient pacing margin ${JSON.stringify(minimumSwing)}`);
const attributes = attributeSweep(PROPOSED, FIGHTS);
const strengthFailures = attributes.filter(row => row.attribute === 'strength' && row.delta < -0.15);
const freeReset = { requiredByStrengthTarget: strengthFailures.length > 0,
  recommendedForOwner: strengthFailures.length > 0 || (PROPOSED.arenaResources?.healthPerVitality ?? 10) < 10,
  reason: strengthFailures.length ? 'Some fixed-budget Strength builds lose over 15 percentage points; give every existing gladiator one free attribute reset at release.'
    : (PROPOSED.arenaResources?.healthPerVitality ?? 10) < 10
      ? 'Strength meets the requested loss limit, but the new Arena health formula changes the value of Vitality. Recommend one free, optional attribute reset for every existing gladiator at release; the owner must approve it.'
      : 'All sampled fixed-budget Strength builds retain the allowed win-rate band; the Strength ruling does not require a free reset.' };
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
const renownClasses = levels.flatMap(level => LIVE_WEAPONS.flatMap(weapon => PARTY_CLASSES.map(classId => ({
  ...measureDuel(`renown-${weapon}-${classId}-L${level}`, level, PROPOSED,
    simulationFighter(level, PROPOSED, { weapon, classId, renown: true }),
    simulationFighter(level, PROPOSED, { weapon, classId }), FIGHTS, 'confirm-renown-class'), weapon, classId,
}))));
const renownCalibration = levels.flatMap(level => LIVE_WEAPONS.flatMap(weapon => [0.01, 0.0125, 0.015, 0.0175].map(hitBonus => ({
  ...weaponMatchup(level, weapon, { ...PROPOSED, renownHitBonus: hitBonus }, FIGHTS, true, 'confirm-renown'), weapon, hitBonus }))));

console.log('Running three-human, hired-helper, bot and one-level-higher dungeon parties');
const humanPairs = [[PARTY_CLASSES[0], PARTY_CLASSES[1]], [PARTY_CLASSES[0], PARTY_CLASSES[2]], [PARTY_CLASSES[1], PARTY_CLASSES[2]]];
const bossMatrix = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => dungeonScenarios().flatMap(scenario => [TODAY, PROPOSED].map(candidate => ({
  scenarioId: `${dungeon.id}-${scenario.classes.join('+')}-${scenario.stances.join('+')}-${scenario.armor.join('+')}`,
  ...measureFixedDungeonScenario(dungeon, candidate, scenario, FIGHTS, candidate === TODAY ? 'current' : 'tuned'),
}))));
const balancedLight = bossMatrix.filter(row => row.kit === 'light' && row.stances.every(stance => stance === 'balanced'));
const dungeons = balancedLight.filter(row => row.humans === 3);
const hired = balancedLight.filter(row => row.humans < 3);
const fixedBossHired = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => PARTY_CLASSES.map(classId => ({ classes: [classId],
  ...measureDungeon(dungeon, PROPOSED, fixedBoss(dungeon), FIGHTS, `r4-${classId}-balanced-light`, [classId], 'sword', { humans: 1 }),
  helperBuild: 'stock', helperMultiplier: 1 })));
const bots = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [1, 2].flatMap(humans =>
  (humans === 1 ? PARTY_CLASSES.map(classId => [classId]) : humanPairs).map(classes => ({ classes,
    ...measureDungeon(dungeon, PROPOSED, fixedBoss(dungeon), FIGHTS,
      `r4-${classes.join('-')}-${classes.map(() => 'balanced').join('-')}-light`,
      classes, 'sword', { humans, filler: 'bot', helperMultiplier: FIXED_DUNGEONS[dungeon.id].helperMultiplier,
        helperHealthMultiplier: FIXED_DUNGEONS[dungeon.id].helperHealthMultiplier, helperBuild: FIXED_DUNGEONS[dungeon.id].helperBuild,
        helperArmor: FIXED_DUNGEONS[dungeon.id].helperArmor, helperStance: FIXED_DUNGEONS[dungeon.id].helperStance }) }))));
for (const row of bots) {
  const matching = hired.find(other => other.id === row.id && other.humans === row.humans && other.classes.join() === row.classes.join() && other.candidate === 'proposed')!;
  if (row.outcomes !== matching.outcomes || row.freshOutcomes !== matching.freshOutcomes) throw new Error('Bot and hired templates differ');
}
const helperProfiles = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => {
  const recipe = FIXED_DUNGEONS[dungeon.id];
  const parties = (['balanced', 'offensive'] as const).flatMap(stance => dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword',
    { stances: [stance], helperBuild: recipe.helperBuild, helperMultiplier: recipe.helperMultiplier, helperHealthMultiplier: recipe.helperHealthMultiplier,
      helperArmor: recipe.helperArmor, helperStance: recipe.helperStance }));
  return (['guard', 'striker', 'skirmisher'] as const).map(role => {
    const stock = hiredFighter(dungeon, role, RULES_V2), proposed = parties.find(unit => unit.name === role)!.snapshot;
    return { dungeon: dungeon.id, role, stock, proposed, healthRatio: proposed.maxHealth / stock.maxHealth,
      damageRatio: proposed.baseDamage / stock.baseDamage,
      strengthRatio: simulationStrength(proposed, PROPOSED) / simulationStrength(stock, PROPOSED) };
  });
});
const botHelperIsolation = (Object.keys(BOT_CATALOG) as BotKey[]).map(key => {
  const bot = BOT_CATALOG[key], kit = botBuild(key);
  const build = validateBuild(kit.draft, kit.inventory, bot.earnedPoints, bot.level, RULES_V2);
  if (!build.ok) throw new Error(`Invalid unchanged bot catalog ${key}`);
  const before = makeFighter(build.snapshot, 'arena', RULES_V2);
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword',
    { helperBuild: FIXED_DUNGEONS[dungeon.id].helperBuild, helperMultiplier: FIXED_DUNGEONS[dungeon.id].helperMultiplier,
      helperHealthMultiplier: FIXED_DUNGEONS[dungeon.id].helperHealthMultiplier, helperArmor: FIXED_DUNGEONS[dungeon.id].helperArmor,
      helperStance: FIXED_DUNGEONS[dungeon.id].helperStance });
  const after = makeFighter(build.snapshot, 'arena', RULES_V2);
  const unchanged = JSON.stringify(before) === JSON.stringify(after);
  if (!unchanged) throw new Error(`Dungeon helper setting changed Arena bot ${key}`);
  return { key, name: bot.name, level: bot.level, before, after, unchanged };
});
const oneLevelHigher = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [TODAY, PROPOSED].map(candidate =>
  measureDungeon(dungeon, candidate, candidate === TODAY ? undefined : fixedBoss(dungeon), FIGHTS, 'r2-dungeon-plus1',
    PARTY_CLASSES, 'sword', { level: dungeon.requiredLevel + 1 })));
const bossSummaries = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [TODAY, PROPOSED].map(candidate => {
  const rows = bossMatrix.filter(row => row.id === dungeon.id && row.candidate === candidate.id);
  const uniform = rows.filter(row => row.kit !== 'mixed');
  const coreFull = uniform.filter(row => row.humans === 3 && (new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive'));
  return { dungeon: dungeon.id, candidate: candidate.id, coreFull: medianEnvelope(coreFull),
    byHumans: [1, 2, 3].map(humans => ({ humans, ...medianEnvelope(uniform.filter(row => row.humans === humans)) })),
    allFull: medianEnvelope(rows.filter(row => row.humans === 3)) };
}));
const progression = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => comparableProgressions(bossMatrix.filter(row =>
  row.id === dungeon.id && row.candidate === 'proposed')).map(({ before, after }) => {
  const oldBounds = wilson(before.wins, FIGHTS, 2.25), newBounds = wilson(after.wins, FIGHTS, 2.25);
  return { id: `${before.scenarioId}-to-${after.scenarioId}`, dungeon: dungeon.id,
    beforeScenario: before.scenarioId, afterScenario: after.scenarioId, from: before.classes, to: after.classes,
    beforeStances: before.stances, afterStances: after.stances, beforeArmor: before.armor, afterArmor: after.armor,
    before: before.winRate, after: after.winRate, delta: after.winRate - before.winRate,
    low95: newBounds[0] - oldBounds[1], high95: newBounds[1] - oldBounds[0],
    withinTolerance: after.winRate - before.winRate >= -0.03 - 1e-12 };
}));
const bossFightShapes = Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const before = bossMatrix.filter(row => row.id === dungeon.id && row.candidate === 'today' && row.humans === 3);
  const after = bossMatrix.filter(row => row.id === dungeon.id && row.candidate === 'proposed' && row.humans === 3);
  const cellLengths = after.map(row => {
    const old = before.find(item => item.scenarioId === row.scenarioId)!;
    return { id: row.scenarioId, todayDurationMs: old.meanBossDurationMs, proposedDurationMs: row.meanBossDurationMs,
      todayBossTurns: old.meanBossTurns, proposedBossTurns: row.meanBossTurns,
      todayAttackAttempts: old.meanCombinedAttackAttempts, proposedAttackAttempts: row.meanCombinedAttackAttempts,
      timePass: row.meanBossDurationMs >= old.meanBossDurationMs, turnsPass: row.meanBossTurns >= old.meanBossTurns };
  });
  const byHumans = [1, 2, 3].map(humans => ({ humans,
    today: summarizeBossLength(bossMatrix.filter(row => row.id === dungeon.id && row.candidate === 'today' && row.humans === humans && row.kit !== 'mixed')),
    proposed: summarizeBossLength(bossMatrix.filter(row => row.id === dungeon.id && row.candidate === 'proposed' && row.humans === humans && row.kit !== 'mixed')),
  }));
  const today = summarizeBossLength(before.filter(row => row.kit !== 'mixed')), proposed = summarizeBossLength(after.filter(row => row.kit !== 'mixed'));
  const hit = bossHitShape(dungeon, fixedBoss(dungeon), PROPOSED), todayHit = bossHitShape(dungeon, dungeon.major, TODAY);
  return { dungeon: dungeon.id, boss: fixedBoss(dungeon), todayBoss: { maxHp: dungeon.major.maxHp, damage: dungeon.major.damage }, hit, todayHit,
    today, proposed, byHumans, cellLengths,
    noShorterCells: cellLengths.every(row => row.timePass && row.turnsPass),
    noShorterCompositions: byHumans.every(row => row.proposed.meanDurationMs >= row.today.meanDurationMs && row.proposed.meanBossTurns >= row.today.meanBossTurns),
    timeouts: after.reduce((sum, row) => sum + row.bossTimeouts, 0), fightsReached: after.reduce((sum, row) => sum + row.bossReached, 0) };
});
if (bossFightShapes.some(row => !row.hit.noOneShotPass || !row.hit.healthFloorPass || !row.hit.intervalPass || !row.noShorterCells || !row.noShorterCompositions)) {
  throw new Error(`Hard boss fight shape failed ${JSON.stringify(bossFightShapes.map(({ cellLengths, hit, ...row }) => ({ ...row, hit, failedCells: cellLengths.filter(cell => !cell.timePass || !cell.turnsPass) })))}`);
}
if (progression.some(row => !row.withinTolerance)) throw new Error('Human replacement exceeds the non-relaxable three-point limit');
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
  const base = fixedBoss(dungeon), recipe = FIXED_DUNGEONS[dungeon.id];
  const boss = { maxHp: base.maxHp + healthDelta, damage: base.damage + damageDelta };
  return { analyticShape: bossHitShape(dungeon, boss), ...measureDungeon(dungeon, PROPOSED, boss, FIGHTS,
    `r2-tune-boss-h${humans}`, classes, 'sword', { humans, helperBuild: recipe.helperBuild, helperMultiplier: recipe.helperMultiplier,
      helperHealthMultiplier: recipe.helperHealthMultiplier, helperArmor: recipe.helperArmor, helperStance: recipe.helperStance }) };
}))));
const helperCalibration = Object.values(CATALOG_V1.dungeons).flatMap(dungeon => [1, 2].flatMap(humans => [-.05, 0, .05].map(delta => {
  const recipe = FIXED_DUNGEONS[dungeon.id], classes = humans === 1 ? ['guardian'] as const : PARTY_CLASSES.slice(0, humans);
  return { multiplier: Number((recipe.helperMultiplier + delta).toFixed(2)), ...measureDungeon(dungeon, PROPOSED, fixedBoss(dungeon), FIGHTS,
    `r2-tune-boss-h${humans}`, classes, 'sword', { humans, helperBuild: recipe.helperBuild,
      helperMultiplier: Number((recipe.helperMultiplier + delta).toFixed(2)), helperHealthMultiplier: recipe.helperHealthMultiplier,
      helperArmor: recipe.helperArmor, helperStance: recipe.helperStance }) };
})));
const evenings = levels.map(level => eveningSimulation(level, FIGHTS));
const arithmetic = eveningArithmetic(), demotion = [30, 60, 90].map(bouts => demotionSimulation(bouts, FIGHTS, bouts));
const profiles = leagueProfiles(), population = leaguePopulation(), smallPopulations = [1, 5].map(perLevel => leaguePopulation(perLevel));
const maximumScores = maximumLeagueScores();
const botLeagueChanges = Object.values(BOT_CATALOG).map(bot => ({ name: bot.name, key: bot.key, index: bot.leagueIndex, today: bot.league,
  A: optionLeague(bot.leagueIndex, LEAGUE_OPTIONS.A), B: optionLeague(bot.leagueIndex, LEAGUE_OPTIONS.B) }));

const target = (id: string, estimate: number, low95: number, high95: number, band: [number, number], category: string) => ({
  id, category, estimate, low95, high95, band, inside: estimate >= band[0] && estimate <= band[1],
  intervalCrossesEdge: (low95 < band[0] && high95 >= band[0]) || (low95 <= band[1] && high95 > band[1]),
  intervalOutsideBand: low95 < band[0] || high95 > band[1],
});
const targetChecks = [
  ...weaponSummaries.filter(row => row.candidate === 'proposed').map(row => target(`median-L${row.level}-${row.stance}`,
    row.median, row.medianLow95, row.medianHigh95, [0.55, 0.60], 'two-handed median')),
  ...twoHanded.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.45, 0.68], 'two-handed pair')),
  ...axe.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.40, 0.60], 'Axe pair')),
  ...axeSword.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.45, 0.55], 'Axe vs Sword pair')),
  ...perWeaponSummaries.filter(row => row.weapon === 'bow' && row.stance === 'balanced').map(row =>
    target(`bow-median-L${row.level}`, row.median, row.medianLow95, row.medianHigh95, [0.52, 0.62], 'Bow Balanced median')),
  ...spearBowSummaries.map(row => target(`spear-bow-median-L${row.level}-${row.stance}`,
    row.median, row.medianLow95, row.medianHigh95, [0.45, 0.55], 'Spear vs Bow median')),
  ...spearBow.filter(row => row.candidate === 'proposed').map(row =>
    target(row.id, row.winRate, row.low95, row.high95, [0.45, 0.55], 'Spear vs Bow pair')),
  ...swingRows.map(row => target(row.id, row.ratio, row.low95, row.high95, [0.75, Number.MAX_VALUE], 'attack retention')),
  target('minimum-attack-retention', minimumSwing.estimate, minimumSwing.low95, minimumSwing.high95, [.75, Number.MAX_VALUE], 'attack minimum simultaneous'),
  ...attributes.filter(row => row.attribute === 'strength').map(row => target(row.id,
    row.delta, row.low95, row.high95, [-0.15, 1], 'Strength-heavy change')),
  ...renown.filter(row => row.candidate === 'proposed').map(row => target(row.id, row.winRate, row.low95, row.high95, [0.52, 0.56], 'renown')),
  ...renownClasses.map(row => target(row.id, row.winRate, row.low95, row.high95, [.50, .56], 'renown live-class')),
  ...bossSummaries.filter(row => row.candidate === 'proposed').flatMap(row => [
    target(`${row.dungeon}-core-h3-median`, row.coreFull.median, row.coreFull.low95, row.coreFull.high95, [0.20, 0.30], 'boss required three-human median'),
    ...row.byHumans.filter(group => group.humans !== 2).map(group => target(`${row.dungeon}-h${group.humans}-median`,
      group.median, group.low95, group.high95, group.humans === 1 ? [0.10, 0.20] : [0.20, 0.30],
      group.humans === 1 ? 'boss one-human median' : 'boss expanded three-human median')),
  ]),
  ...bossMatrix.filter(row => row.candidate === 'proposed' && row.humans === 3).map(row => target(row.scenarioId,
    row.winRate, row.low95, row.high95, [0.05, 0.60], 'boss three-human cell')),
  ...progression.map(row => target(row.id, row.delta, row.low95, row.high95, [-0.03, 1], 'boss adding-human change')),
  ...expeditions.map(row => target(`${row.id}-${row.weapon}-${row.classId ?? 'neutral'}`, row.delta, row.low95, row.high95, [-0.10, 0.10], 'expedition change')),
];
const pointFailures = targetChecks.filter(check => !check.inside);
const relaxedSoloChecks = bossSummaries.filter(row => row.candidate === 'proposed').map(row => {
  const solo = row.byHumans.find(group => group.humans === 1)!;
  return target(`${row.dungeon}-h1-relaxed-median`, solo.median, solo.low95, solo.high95, [.05, .20], 'boss relaxed one-human median');
});
const confidenceChecks = [...targetChecks, ...relaxedSoloChecks];
// Only these two bands may relax, in the owner's stated order. Preserve original failed points visibly.
const authorizedRelaxations = pointFailures.filter(check => check.category === 'boss one-human median' && check.estimate >= .05 && check.estimate <= .20
  || check.category === 'boss three-human cell');
// A closest tested setting may still miss the relaxed solo band. Record FAIL; never widen it below 5%.
const unresolvedSoftFailures = pointFailures.filter(check => check.category === 'boss one-human median' && !authorizedRelaxations.includes(check));
const blockingFailures = pointFailures.filter(check => !authorizedRelaxations.includes(check) && !unresolvedSoftFailures.includes(check));
if (blockingFailures.length) throw new Error(`A non-relaxable target failed ${JSON.stringify(blockingFailures)}`);
const intervalCrossings = confidenceChecks.filter(check => check.intervalCrossesEdge);
const duelRows = [...baselineReplay, ...precision, ...arenaMatrix, ...attributes.flatMap(row => [row.today, row.proposed]),
  ...rarity, ...renown, ...renownClasses, ...renownCalibration, ...evenings.flatMap(row => [row.today, ...row.bouts])];
const dungeonRows = [...bossMatrix, ...fixedBossHired, ...bots, ...oneLevelHigher, ...bossCalibration, ...helperCalibration];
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
    first.level, `${first.weapon}${first.weapon === 'axe' || first.weapon === 'sword' ? ' + shield' : ''} vs ${first.opponentWeapon}${first.opponentWeapon === 'axe' || first.opponentWeapon === 'sword' ? ' + shield' : ''}`, first.subjectClass,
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
  return [level, weapon, stats.damage, PROPOSED.arenaStrengthDamage?.[weapon] ?? RULES_V2.combat.strengthDamage,
    stats.intervalMs, stats.armor ?? 0, pct(stats.hitBonus ?? 0, 2), simulationFighter(level, PROPOSED, { weapon }).armor];
}));
const crossingCategories = [...new Set(confidenceChecks.map(row => row.category))];
const crossingTable = table(['Recommendation', 'Intervals crossing an edge / tested', 'Point estimates inside / tested', 'Failed points'], crossingCategories.map(category => {
  const rows = confidenceChecks.filter(row => row.category === category);
  return [category, `${rows.filter(row => row.intervalCrossesEdge).length} / ${rows.length}`, `${rows.filter(row => row.inside).length} / ${rows.length}`, rows.filter(row => !row.inside).length];
}));
const migrationRows = population.options.map(option => [option.option, Object.values(option.thresholds).slice(1).join(' / '), `${option.changed} / ${population.players}`,
  Object.values(option.counts).join(' / '), option.seasonGold, option.tournamentGold, option.seasonGold + 8 * option.tournamentGold]);
const crossingPairs = [...twoHanded, ...axe, ...axeSword, ...spearBow].filter(row => row.candidate === 'proposed' && intervalCrossings.some(check => check.id === row.id));
const bossProgressionStats = Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const rows = progression.filter(row => row.dungeon === dungeon.id);
  const uniform = rows.filter(row => new Set(row.beforeArmor).size === 1 && new Set(row.afterArmor).size === 1);
  const worst = [...rows].sort((a, b) => a.delta - b.delta || a.id.localeCompare(b.id))[0];
  return { dungeon: dungeon.id, failed: rows.filter(row => !row.withinTolerance).length, comparisons: rows.length,
    uniformFailed: uniform.filter(row => !row.withinTolerance).length, uniformComparisons: uniform.length, worst };
});
const bossAcceptance = bossSummaries.filter(row => row.candidate === 'proposed').map(row => {
  const full = row.byHumans.find(group => group.humans === 3)!, solo = row.byHumans.find(group => group.humans === 1)!;
  const changes = bossProgressionStats.find(group => group.dungeon === row.dungeon)!;
  return { dungeon: row.dungeon, fullMedian: full.median, soloMedian: solo.median, worstReplacement: changes.worst.delta,
    fullMedianPass: full.median >= .2 && full.median <= .3 && row.coreFull.median >= .2 && row.coreFull.median <= .3,
    soloMedianPass: solo.median >= .1 && solo.median <= .2, soloRelaxedPass: solo.median >= .05 && solo.median <= .2, replacementPass: changes.failed === 0,
    soloOriginalShortfallPoints: Math.max(0, .10 - solo.median) * 100,
    soloRelaxationPoints: Math.min(.05, Math.max(0, .10 - solo.median)) * 100,
    soloRemainingMissPoints: Math.max(0, .05 - solo.median, solo.median - .20) * 100,
    cellMinimum: row.allFull.minimum, cellMaximum: row.allFull.maximum,
    cellLimitsPass: row.allFull.minimum >= .05 && row.allFull.maximum <= .60,
    cellLowerMissPoints: Math.max(0, .05 - row.allFull.minimum) * 100,
    cellUpperMissPoints: Math.max(0, row.allFull.maximum - .60) * 100 };
});
const mirrorPacing = levels.flatMap(level => LIVE_WEAPONS.map(weapon => {
  const changes = swingRows.filter(row => row.level === level && row.weapon === weapon && row.opponentWeapon === weapon);
  return { level, weapon, today: changes.reduce((sum, row) => sum + row.todayMean, 0) / changes.length,
    proposed: changes.reduce((sum, row) => sum + row.proposedMean, 0) / changes.length,
    minimumRetention: Math.min(...changes.map(row => row.ratio)), failed: changes.filter(row => !row.inside).length };
}));
const strengthByLevel = levels.map(level => {
  const rows = attributes.filter(row => row.level === level && row.attribute === 'strength');
  const worst = [...rows].sort((a, b) => a.delta - b.delta || a.id.localeCompare(b.id))[0];
  return { level, cases: rows.length, failed: rows.filter(row => row.delta < -0.15).length, worst };
});
const bossFailureCount = pointFailures.filter(row => row.category.startsWith('boss ')).length;
const swingMinimum = Math.min(...swingRows.map(row => row.ratio));

const md = `# Patch 2.0 balance proposal

## Changes in round 6

- Base: round-5 record aafadee584a37d8e7d3ca51ccb378e5216d4ee0d. Replace the rejected low-health, one-hit bosses with sustained fights. Boss health is at least today's; every boss retains its 1,300 ms interval. Even the strongest critical hit before armor, across live classes and incoming stances, is at most 30% of an entry human's full health.
- The fixed boss never reads party inputs. Dungeon helpers have separate health and damage factors. All 243 builds per dungeon and every helper-to-human replacement are rechecked. Original target misses remain visible; section 4 applies only the permitted solo-band and per-cell relaxations, in that order. ${unresolvedSoftFailures.length ? `The relaxed 5–20% solo band still FAILS in ${unresolvedSoftFailures.length} dungeon(s); exact shortfalls are shown below. This is a closest tested setting, not a fully passing boss package.` : 'All remaining bands pass after those explicit relaxations.'}
- Fight length is measured in seconds, scheduled boss actions and attack attempts by both sides. Every three-human build and each pooled human-count group must last at least as long as today in seconds and boss actions. Rooms, sweep timing and recovery stay unchanged.
- Arena weapons, health, rarity, Strength coefficients and renown stay exactly at round 5. All retained matchup, rarity, attribute and expedition checks are rerun.
- Minimum swing retention is ${pct(minimumSwing.estimate, 2)}. Its simultaneous nominal 95% CLT envelope is ${pct(minimumSwing.low95, 2)}–${pct(minimumSwing.high95, 2)}, adjusted for selecting the minimum across all 1,080 fighter sides. Both the roughly 78% point target and the 75% lower-bound target pass.
- Renown remains ×1.00 weapon damage and +${(100 * PROPOSED.renownHitBonus).toFixed(2)} hit-chance points. All twelve neutral controls meet 52–56%. ${renownClasses.filter(row => row.winRate < .52).length} of 36 live-class controls fall below 52%; every live-class row is at least ${pct(Math.min(...renownClasses.map(row => row.winRate)), 2)}, above the accepted 50% floor. These lower rows are acceptable under the round-5 ruling.
- Critical hits, Arena health, renown armor ×1.10, expedition protection, separate evening rewards, tournament rewards/rating and both league options retain round-4 recommendations. Forge and tier-12 drops remain open work. Arena health stays floor(123 + 3.25 × effective Vitality); the optional free attribute-reset recommendation remains flagged for the owner.

## Confidence summary

Several 95% intervals cross a target edge. The table names each recommendation and separates failed point estimates from interval crossings. An interval wholly below a band is a clear failure, rather than a crossing. Boss progression uses a lower limit of −3 percentage points. Both the original solo band and the relaxed 5–20% band appear below. JSON retains original targets in targetChecks, the relaxed solo band in relaxedSoloChecks, every crossing in intervalCrossings and original misses in pointFailures.

${crossingTable}

Individual weapon pairs whose intervals cross their band are named below. The table above also flags renown controls whose intervals cross 52–56%.

${table(['Level', 'Stance', 'Weapon matchup', 'Attacker class', 'Opponent class', 'Win rate (95%)'], crossingPairs.map(row => [
  row.level, row.stance, `${row.weapon} vs ${row.opponentWeapon}`, row.subjectClass, row.opponentClass, rate(row)]))}

The first twelve boss-progression intervals crossing the allowed −3-point edge follow. Section 4 also shows the worst actual failures. All crossing IDs are in JSON. Rarity raises the specified damage and armor; rarity controls with an interval containing 50% do not establish a win advantage.

${table(['Party progression', 'Change in percentage points', 'Conservative 95% difference interval'], intervalCrossings.filter(row => row.category === 'boss adding-human change').slice(0, 12).map(row => [
  row.id, (100 * row.estimate).toFixed(2), `${(100 * row.low95).toFixed(2)} to ${(100 * row.high95).toFixed(2)}`]))}

${rarity.some(row => row.low95 <= 0.5 && row.high95 >= 0.5)
  ? table(['Rarity control with unresolved win advantage', 'Win rate (95%)'], rarity.filter(row => row.low95 <= 0.5 && row.high95 >= 0.5).map(row => [row.id, rate(row)]))
  : 'Every rarity control has a Wilson 95% lower bound above 50%.'}

The expedition-difference intervals crossing ±10 percentage points are the following.

${table(['Case', 'Difference in percentage points', 'Conservative 95% difference interval'], intervalCrossings.filter(row => row.category === 'expedition change').map(row => [
  row.id, (100 * row.estimate).toFixed(2), `${(100 * row.low95).toFixed(2)} to ${(100 * row.high95).toFixed(2)}`]))}

## Method

Run \`node scripts/balance/run-proposal.ts\`. Add \`--out <dir>\` to reproduce elsewhere. Relative paths resolve from the worktree. The default is \`docs/balance\`. \`--help\` prints the command. The runner records the actual branch and commit, round-2 base b3f2483, round-3 base ad26b2f, round-4 base 3d61293 and round-5 record aafadee584a37d8e7d3ca51ccb378e5216d4ee0d. Tests validate the recorded commit's shape, so a later commit can reproduce the report without an obsolete HEAD assertion.

Every matchup uses 2,000 seeded fights. Dungeon rows use 2,000 full runs plus 2,000 fresh boss fights. Expeditions use 2,000 complete three-encounter attempts, with carried health and 20% floored recovery. Evenings use 2,000 evenings and 2,000 fights per distinct opponent. Demotion uses 2,000 synthetic seasons. Calibration also uses 2,000 fights per class pair.

The random generator is the game's FNV-1a / Mulberry32. Seeds have the 1.9 form \`sim-<scenario>-<matchup>-<n>\`. Duels alternate the listed side, 1,000 in each order. Dungeons keep party-first ordering. Expeditions keep the planner's human-first order. Before and after rows share seeds. Source and inspection-reader hashes are captured before sampling and checked before writing.

Individual win rates have Wilson 95% intervals, z=1.959964. The weapon median envelope uses component Wilson z=3 with Bonferroni over at most 18 pairs. Boss median envelopes use z=4 with Bonferroni over at most 729 cells. Expedition, attribute and party-progression differences use component Wilson z=2.25. Attack counts are not Bernoulli trials: individual retention uses mean-count CLT component intervals with z=2.25. The selected minimum uses z=4.25 for up to 2,160 component means, then takes the minima of lower and upper ratio bounds. Bonferroni gives a nominal simultaneous 95% envelope under the CLT approximation. Iterative model selection adds uncertainty beyond these intervals.

Points are the v2 Training cap, \`10 + 4 × level\`. Balanced splits them evenly, with leftovers to Strength, Agility, Vitality, Endurance, then Precision. The reference kit is common Sword, Round shield, Leather hood, Light armor and Light boots. Two-handed builds use the weapon and three light clothing pieces. Gear tier is the highest allowed, 1, 5 or 10. Classes use the live Berserker, Guardian and Duelist bonuses. Both fighters use the row's stance. Precision and same-weapon renown controls retain the classless 1.9 method.

Dungeon humans use Balanced points. Three humans means one of each class; solo tests each class and pairs test every distinct class pair. Every human stance assignment is tested, including a Defensive human joining Offensive teammates. Uniform light, medium and heavy kits give 27 solo, 81 pair and 81 full-party cells per dungeon. Another 54 cells use mixed armor. Light is Leather hood / Light armor / Light boots; medium is Iron helmet / Light armor / Light boots; heavy is Iron helmet / Heavy armor / Heavy boots. The catalog has no Medium armor item, so the medium kit is a legal hybrid. A Sword and Round shield complete each human kit. Mixed pairs use light / heavy; mixed triples use light / medium / heavy in class order.

The required three-human summary also shows the twelve cells from all-Balanced, all-Offensive, all-Defensive and Balanced/Offensive/Defensive parties across three uniform kits. The expanded summary uses all 27 stance assignments across those kits. All three-human cells, including mixed armor, receive the 5–60% check. Today uses actual hiredFighter and hiredRolesFor. The proposal keeps role selection and applies the separately specified dungeon-only helper recipe. Fallen members leave and survivors recover 20% maximum health after rooms. Boss stats are fixed for the dungeon, including after deaths or level/gear changes. Full-run wins measure entry through the boss; fresh-boss controls remain in JSON.

Boss duration includes wins, losses and capped fights among runs that reach the boss. Length summaries pool total duration and actions over reached fights, rather than averaging cell means. One exchange means one scheduled boss action, a strike or sweep; attack attempts also count each party attack and each sweep target, including misses. JSON retains totals and the number reaching each boss. The no-one-shot guarantee starts at full health; carried room injuries can leave a fighter below that reference. It includes criticals and Offensive incoming damage, which is stricter than a normal-hit check against Balanced stance alone.

Adapters reuse exact damage rounding and RNG. Unit tests compare winners, health, attacks, sweeps and the normal expedition and dungeon planners. All 21 original 1.9 control rows replay exactly, including Precision 0 at 72.4% and Precision 10 at 49.3%. Rules copies stay in sim code, with an internal v2 tag for existing snapshot APIs.

## 1. Critical hits

Use \`chance = clamp(0.02 + 0.0015 × effective Precision, 0.02, 0.20)\` and \`critical damage = min(2.00, 1.50 + 0.01 × effective Precision)\`. Apply the multiplier before final damage rounding. These retain the Round 1 recommendation.

### Today

Chance is \`clamp(0.05 + 0.003 × Precision, 0.05, 0.40)\`, with 1.50× damage. Balanced effective Precision at levels 1 / 5 / 10 is 7 / 11 / 15. Chance falls from 7.10 / 8.30 / 9.50% to 3.05 / 3.65 / 4.25%. Critical damage becomes 1.57 / 1.61 / 1.65×. Its cap starts at effective Precision 50. At Precision 15 the expected critical bonus per landed hit falls from 4.75% to 2.7625%.

### Evidence

This section isolates the critical formulas using the critical-only candidate. It keeps today's health, weapons and renown modifier. Section 2 measures the full combined Arena proposal. The fixed-budget sweep reallocates points from four attributes into Precision. Allocated Precision excludes base 5. Each row fights the equal-level Balanced reference.

${precisionTable('fixed-budget')}

The extra-Precision sweep adds Precision on top of the equal Balanced build. Other attributes, gear and stance stay fixed. These diagnostic builds exceed the Training cap. Accuracy and critical formulas both respond.

${precisionTable('extra-precision')}

The chance-only control changes the Precision input to critical chance. Accuracy, health, timing and critical damage use the equal Balanced build.

${precisionTable('chance-only')}

### Risks

Precision concentration still gives up health, damage and attack speed. Its fixed-budget win rate measures that trade. The chance-only table measures the marginal critical-chance effect. The full extra-Precision table measures the combined accuracy and critical effects. Concentrated Precision builds remain weak in the fixed-budget sweep. The same formula applies to monsters, which is included in PvE results.

## 2. Two-handed weapons and Axe

Use the Arena stats below. Sword keeps quicker swings and a shield. Axe trades speed for larger hits. Spear hits harder and more slowly than the lighter Bow. Bow attacks faster; armor and accuracy tradeoffs vary by tier as shown. Armor bonuses are explicit weapon traits, including on one-handers. A Sword or Axe still carries its legal shield. Every common base damage is whole and every base interval uses 25 ms steps.

${table(['Tier', 'Weapon', 'Weapon damage', 'Strength damage coefficient', 'Base interval ms', 'Weapon armor bonus', 'Common hit bonus', 'Total light-kit armor'], parameterRows)}

Arena maximum health is \`floor(${PROPOSED.arenaResources?.healthBase ?? RULES_V2.resources.healthBase} + ${PROPOSED.arenaResources?.healthPerVitality ?? RULES_V2.resources.healthPerVitality} × effective Vitality)\`. This is a new Arena-only number set needed by the selected busy-fight profiles. Expedition and dungeon health stay \`floor(50 + 10 × Vitality)\`. The table's Strength coefficient applies only to that weapon in the Arena. The attribute sweep below measures the resulting tradeoffs.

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

### Spear against Bow

Every Spear/Bow class pair and the nine-pair median are checked against 45–55% at each level and stance. The matched-class rows are summarized first, followed by all cross-class cells. Spear and Bow also retain their separate 45–68% pair limits against Sword and their Axe matchup checks.

${table(['Level', 'Stance', 'Nine-pair median (conservative 95%)', 'Matched-class range', 'Full cross-class range'], spearBowSummaries.map(row => {
  const matched = spearBow.filter(item => item.candidate === 'proposed' && item.level === row.level && item.stance === row.stance && item.subjectClass === item.opponentClass);
  return [row.level, row.stance, `${pct(row.median)} (${pct(row.medianLow95)}–${pct(row.medianHigh95)})`,
    `${pct(Math.min(...matched.map(item => item.winRate)))}–${pct(Math.max(...matched.map(item => item.winRate)))}`, `${pct(row.minimum)}–${pct(row.maximum)}`];
}))}

${pairTables(spearBow, 'balanced')}

${pairTables(spearBow, 'offensive')}

### Swing count and feel

Require the selected minimum's 95% lower bound to stay at or above 75%, with a point estimate around 78% or higher. The test covers all four weapon mirrors and every pair used above, across all live classes, levels 1/5/10 and both stances. There are ${swingRows.length} separate side checks. The minimum is ${pct(swingMinimum, 2)}; its simultaneous nominal 95% envelope is ${pct(minimumSwing.low95, 2)}–${pct(minimumSwing.high95, 2)}. Both targets pass. Both fighters' totals and count squares are saved; duration alone is not used as a substitute for attacks. The envelope adjusts for selecting a minimum rather than reporting only the selected row's ordinary interval.

The mirror table averages both fighters over classes and both stances, and shows the lowest individual retention. All cross-weapon retention rows remain in JSON.

${table(['Level', 'Weapon mirror', 'Mean swings today', 'Mean proposed', 'Minimum individual retention', 'Failed side checks'], mirrorPacing.map(row => [
  row.level, row.weapon, row.today.toFixed(2), row.proposed.toFixed(2), pct(row.minimumRetention, 2), row.failed]))}

${table(['Level', 'Mean Arena fight seconds today', 'Mean proposed seconds', 'Proposed timeouts / fights'], levels.map(level => {
  const before = arenaMatrix.filter(row => row.candidate === 'today' && row.level === level), after = arenaMatrix.filter(row => row.candidate === 'proposed' && row.level === level);
  return [level, (before.reduce((sum, row) => sum + row.meanDurationMs, 0) / before.length / 1000).toFixed(2),
    (after.reduce((sum, row) => sum + row.meanDurationMs, 0) / after.length / 1000).toFixed(2), `${after.reduce((sum, row) => sum + row.timeouts, 0)} / ${after.length * FIGHTS}`];
}))}

These fights keep the busy attack rhythm that round 3 lost. Larger guard bonuses absorb part of each hit. The tables show the duration and swing effects directly; the 120-second combat cap stays unchanged.

### Strength and other attribute builds

Preserve the v2 Training budget. Put 40% or 60% into Strength, Agility or Vitality, then split the rest evenly across the other four attributes. Both fighters have the same weapon, class, stance and gear; the opponent uses Balanced points. All four weapons and all three live classes are tested at each level. Before and after share seeds. The Strength loss limit is 15 percentage points.

${table(['Level', 'Strength cases', 'Cases losing over 15 points', 'Largest measured loss case', 'Today (95%)', 'Proposed (95%)', 'Change'], strengthByLevel.map(row => [
  row.level, row.cases, row.failed, row.worst.id, rate(row.worst.today), rate(row.worst.proposed), `${(100 * row.worst.delta).toFixed(2)} pp`]))}

The following Duelist/Sword controls show the Strength, Agility and Vitality tradeoffs. The other class and weapon rows remain in JSON.

${table(['Level', 'Focused attribute', 'Share / points', 'Today (95%)', 'Proposed (95%)', 'Change'], attributes.filter(row => row.weapon === 'sword' && row.classId === 'duelist').map(row => [
  row.level, row.attribute, `${100 * row.share}% / ${row.allocations[row.attribute]}`, rate(row.today), rate(row.proposed), `${(100 * row.delta).toFixed(2)} pp`]))}

Owner action: ${freeReset.reason}

### Risks

Whole damage and health create extra-hit breakpoints. New Arena health and weapon guard bonuses require implementation and display work. Some matchup intervals cross their target edge, while the minimum swing envelope clears 75%. These weapon bands use common light clothing and capped Balanced points; the attribute sweep is a separate check. Heavier Arena armor can reach the 70% mitigation cap sooner with built-in guard bonuses and needs further matchup validation. JSON retains neighboring whole-damage and ±25 ms calibration grids. Deterministic kill-distribution screening helps select candidates; tails below 1e-14 are truncated there, and all final evidence uses 2,000 seeded fights. The overrides reach tournaments, bots and NPC fallbacks, with their existing rewards. All four combat profiles differ in every one of the 72 tested tier/class/stance/rarity groups.

### Expedition protection

Use these overrides in Arena combat, including tournaments. PvE uses current catalog weapon stats. The global critical-hit change still affects PvE, so every expedition is checked. The target is a clear-rate difference within ±10 percentage points for each weapon and class at the expedition's unlock level.

${table(['Expedition / level', 'Weapon', 'Class', 'Today clear rate (95%)', 'Proposed (95%)', 'Change in percentage points'], expeditions.filter(row => row.classId !== null).map(row => [
  `${row.id} / ${row.level}`, row.weapon, row.classId!, rate(row.today), rate(row.proposed), (100 * row.delta).toFixed(2)]))}

Classless comparison rows, including Mountain Pass, remain in JSON. All three expeditions and four weapons are covered, using complete three-encounter clears and actual health recovery. Reward amounts and drop chances use v2 values.

## 3. Renown weapons

Retain the gold weapon's Arena damage and interval with +${(100 * PROPOSED.renownHitBonus).toFixed(2)} percentage points of hit chance before the 10–95% clamp. Add this to any common weapon accuracy trait. Precision and critical damage use ordinary effective attributes. Weapon damage stays ×1.00 and prices retain the earlier recommendation.

### Today

Renown weapons have common catalog stats and a 1.10× Arena weapon multiplier. Prices are 50 / 100 / 150 renown, against 40 / 120 / 240 gold. Renown items are bound. Round 3 recommended ×1.00 damage and +1.75-point accuracy. The new busy-fight profiles force accuracy down to +${(100 * PROPOSED.renownHitBonus).toFixed(2)} points: +1.75 produced same-weapon results above 56%. JSON retains +1.00 / +1.25 / +1.50 / +1.75 point controls on the final bases.

### Evidence

Same-tier, same-weapon classless controls retain the 1.9 method. Both sides use the revised Arena weapon table and common shield and clothing where legal.

${table(['Level', 'Weapon', 'Today (95%)', 'Proposed (95%)'], renown.filter(row => row.candidate === 'proposed').map(row => [row.level, row.weapon,
  rate(renown.find(old => old.id === row.id && old.candidate === 'today')!), rate(row)]))}

Those twelve rows retain the classless 1.9 control and its 52–56% target. The following rows use all three live classes, with the same class on both sides. Round 5 accepts live-class values below 52% if they are at least 50%; the retained upper guard is 56%. ${renownClasses.filter(row => row.winRate >= .50 && row.winRate <= .56).length} of 36 pass that band. ${renownClasses.filter(row => row.winRate < .52).length} fall below 52%, with a minimum of ${pct(Math.min(...renownClasses.map(row => row.winRate)), 2)}. These rows are accepted, rather than left as unresolved target failures.

${table(['Level', 'Weapon', 'Berserker (95%)', 'Guardian (95%)', 'Duelist (95%)'], levels.flatMap(level => LIVE_WEAPONS.map(weapon => [
  level, weapon, ...PARTY_CLASSES.map(classId => rate(renownClasses.find(row => row.level === level && row.weapon === weapon && row.classId === classId)!)),
])))}

### Rarity and instance stats in the Arena

Use \`Arena damage = round2(common Arena base × rarity multiplier × instance damage / its catalog-row damage)\`. Multipliers are common 1.00, uncommon 1.15 and rare 1.30. An unmodified catalog item has instance/catalog ratio 1. This keeps every common base whole and retains two decimal places for rarity and instance rolls.

Use \`Arena base interval = 25 × round(common Arena interval × instance interval / its catalog-row interval / 25)\`. Catalog rarities have the same interval, so rarity keeps the weapon's timing identity. The engine then applies Agility and efficiency. Every built-in weapon armor bonus is \`round2(common bonus × rarity multiplier)\`; Sword and Axe also retain their actual shield's armor. A common weapon accuracy trait is flat across rarities. Tests preserve non-catalog instance damage and interval ratios. Forge upgrade costs, limits and stacking are still open v3 work, as are tier-12 drops.

Renown weapons have common rarity. Their built-in weapon armor bonus equals the common bonus, with no extra ×1.10 on that bonus. Actual equipped renown armor items, including shields, keep today's ×1.10 Arena armor modifier. This retains the earlier choice and applies it to the new one-handed guard traits too.

The table uses Duelist, Balanced stance and common clothing and shield where legal. Each win-rate control has 2,000 fights. Damage lists common / uncommon / rare; higher rarity has strictly higher weapon damage, equal speed and equal or higher armor. Direct uncommon-versus-common and rare-versus-uncommon rows test each step. Rare-versus-common controls also remain in JSON.

${table(['Level', 'Weapon', 'Arena damage C / U / R', 'Uncommon vs common (95%)', 'Rare vs uncommon (95%)'], levels.flatMap(level => LIVE_WEAPONS.map(weapon => {
  const u = rarity.find(row => row.level === level && row.weapon === weapon && row.subjectRarity === 'uncommon')!;
  const r = rarity.find(row => row.level === level && row.weapon === weapon && row.subjectRarity === 'rare' && row.opponentRarity === 'uncommon')!;
  return [level, weapon, [u.opponent.weaponDamage, u.subject.weaponDamage, r.subject.weaponDamage].join(' / '), rate(u), rate(r)];
})))}

### Risks

Some renown intervals cross the 52–56% band. High-Precision builds can reach the hit cap and receive a smaller benefit. Binding and currency preferences also affect value. Armor rarity and damage rounding create plateaus; the confidence summary names any rarity controls whose intervals contain 50%. Higher raw stats can have a small win advantage at a hit-count plateau. The accuracy increment remains separate from Precision and from common weapon accuracy.

## 4. Dungeon bosses

Use the sustained fixed bosses and dungeon-only helpers below. Fight shape and the replacement rule pass. ${bossFailureCount === 0 ? 'All original point targets also pass.' : 'The original win-rate targets do not all pass. The exact misses and permitted relaxations are shown below.'} Boss selection accepts only the dungeon ID. Human count, stance, level, gear and party strength never change its health or damage.

${table(['Dungeon / entry level', 'Fixed boss HP', 'Base damage', 'Dungeon helper kit / stance', 'Extra helper HP factor', 'Extra helper damage factor'], Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const recipe = FIXED_DUNGEONS[dungeon.id];
  return [`${dungeon.id} / ${dungeon.requiredLevel}`, recipe.maxHp, recipe.damage, `${recipe.helperArmor ?? 'light'} / ${recipe.helperStance ?? 'role default'}`, `${(recipe.helperHealthMultiplier ?? recipe.helperMultiplier).toFixed(2)}×`, `${recipe.helperMultiplier.toFixed(2)}×`];
}))}

### Boss fight shape

The cap includes the worst critical hit before armor across all three live classes and incoming stances. Hits to kill start from full health and assume that strongest hit lands every time. Light armor raises that count. Boss health and damage are fixed; armor, attributes, sweeps and the interval retain today's values. The following length comparison pools the 81 uniform-kit, three-human cells; all 108 three-human cells also pass separately in seconds and boss actions.

${bossFightShapes.map(row => `#### ${row.dungeon}\n\n` + table(['Measure', 'Today', 'Proposed'], [
  ['Boss health', row.todayBoss.maxHp, row.boss.maxHp],
  ['Base damage per hit', row.todayBoss.damage, row.boss.damage],
  ['Normal / critical damage before armor, Balanced stance', `${row.todayHit.normalBalancedUnarmored} / ${row.todayHit.criticalBalancedUnarmored}`, `${row.hit.normalBalancedUnarmored} / ${row.hit.criticalBalancedUnarmored}`],
  ['Worst critical before armor / entry full HP', `${row.todayHit.maximumUnarmoredHit} / ${row.todayHit.minimumEntryHealth}`, `${row.hit.maximumUnarmoredHit} / ${row.hit.minimumEntryHealth} (${pct(row.hit.maximumFraction, 2)})`],
  ['Fewest hits to kill, before armor / light armor', `${row.todayHit.minimumHitsToKillUnarmored} / ${row.todayHit.minimumHitsToKillLight}`, `${row.hit.minimumHitsToKillUnarmored} / ${row.hit.minimumHitsToKillLight}`],
  ['Attack interval, ms', row.todayHit.intervalMs, row.hit.intervalMs],
  ['Mean boss fight, seconds', (row.today.meanDurationMs / 1000).toFixed(2), (row.proposed.meanDurationMs / 1000).toFixed(2)],
  ['Mean exchanges (scheduled boss actions)', row.today.meanBossTurns.toFixed(2), row.proposed.meanBossTurns.toFixed(2)],
  ['Mean attack attempts, both sides', row.today.meanAttackAttempts.toFixed(2), row.proposed.meanAttackAttempts.toFixed(2)],
  ['Proposed boss timeouts / fights reaching boss (all 108 builds)', '—', `${row.timeouts} / ${row.fightsReached}`],
  ['Hard shape constraints', 'reference', 'PASS'],
])).join('\n\n')}

Helper compositions also have longer pooled means in seconds and boss actions. These summaries include losses and use the same uniform-kit population before and after; changing survival through rooms changes which runs reach the boss, so JSON also retains all counts and per-cell lengths.

${table(['Dungeon', 'Humans', 'Seconds today → proposed', 'Boss actions today → proposed', 'Attack attempts today → proposed'], bossFightShapes.flatMap(row => row.byHumans.map(group => [
  row.dungeon, group.humans, `${(group.today.meanDurationMs / 1000).toFixed(2)} → ${(group.proposed.meanDurationMs / 1000).toFixed(2)}`,
  `${group.today.meanBossTurns.toFixed(2)} → ${group.proposed.meanBossTurns.toFixed(2)}`, `${group.today.meanAttackAttempts.toFixed(2)} → ${group.proposed.meanAttackAttempts.toFixed(2)}`])))}

### Dungeon-only helper setting and isolation

The entry-balanced helper recipe uses the dungeon entry level's Training budget (22 / 38 / 58 points), split by the same Balanced allocation rule as humans. Each role keeps its live class: Guard=Guardian, Striker=Berserker and Skirmisher=Duelist. Wolf and Raider helpers all use Offensive stance and the medium kit; Troll helpers use the light kit and their role's default stance (Defensive / Offensive / Balanced). These helper stances are fixed in their entry snapshots. Human stances remain free choices; the boss never reads them. Every helper gets a legal common Sword, Round shield and the table's clothing at tier 1 / 5 / 10. Apply the current hired factor 0.9, then the separate extra factors. Health is \`max(1, floor(floor(raw HP × 0.9) × extra HP factor))\`; base damage is \`raw base damage × 0.9 × extra damage factor\`. Armor, attributes and interval come from the new legal build, without multiplying them again. These values apply to rooms as well as the fixed boss. The numeric recipe is fixed by dungeon and helper role; the live role selector still responds to human stances.

Today's helpers use specialist point budgets 14 / 25 / 38 and the fixed kits in catalog-v1.ts:62–96. hiredFighter at dungeon.ts:48–58 applies the 0.9 health/damage factor. Dungeon grouping uses hiredRolesFor at dungeon-grouping.ts:85; actual bot fillers retain their own catalog role at :88–89. Both dungeon bot and hired seats call hiredFighter at dungeon.ts:165 and :168. The candidate changes only their dungeon snapshot builder. The role-matched bot controls below do not assume every available bot has the missing hired role.

Arena bots take their original kits through bots.ts:26–35 and botBuild at :56–59. The catalog remains unchanged. Arena bots receive the same Arena weapon proposal as players, including the changed level-5 Axe, but receive no dungeon-helper multiplier or replacement helper build. Tests and the following five-bot check rebuild the unchanged live Arena source snapshots before and after exercising every dungeon helper setting.

${table(['Arena bot', 'Level', 'Source HP', 'Source base damage', 'Source armor', 'Unchanged by helper setting'], botHelperIsolation.map(row => [
  row.name, row.level, row.before.maxHealth, row.before.baseDamage, row.before.armor, row.unchanged ? 'yes' : 'NO']))}

The next table quantifies the helper change from today's actual hired snapshot. The strength ratio is the retained matchmaking HP × expected-DPS estimate under the same proposed critical formula on both sides. It is descriptive; the fixed boss never reads it. The stock-helper counterfactual with the same fixed boss is also retained in JSON.

${table(['Dungeon', 'Role', 'HP today → proposed', 'Base damage today → proposed', 'Armor today → proposed', 'HP change', 'Damage change', 'Strength change'], helperProfiles.map(row => [
  row.dungeon, row.role, `${row.stock.maxHealth} → ${row.proposed.maxHealth}`, `${row.stock.baseDamage.toFixed(3)} → ${row.proposed.baseDamage.toFixed(3)}`,
  `${row.stock.armor} → ${row.proposed.armor}`, `${(100 * (row.healthRatio - 1)).toFixed(1)}%`, `${(100 * (row.damageRatio - 1)).toFixed(1)}%`, `${(100 * (row.strengthRatio - 1)).toFixed(1)}%`]))}

Some helpers get stronger than today's specialist kit. The largest increase in the same-policy strength estimate is ${(100 * (Math.max(...helperProfiles.map(row => row.strengthRatio)) - 1)).toFixed(1)}%; the largest health increase is ${(100 * (Math.max(...helperProfiles.map(row => row.healthRatio)) - 1)).toFixed(1)}%. The table gives every role's gain or loss. Those gains stay confined to dungeon fillers.

### Today

Boss health / damage is 754 / 16, 880 / 20 and 1,230 / 19. Each attacks every 1,300 ms. Every fourth turn sweeps at 60% damage. Use existing rooms, boss armor, attributes, intervals, sweep settings and recovery. Matched humans have 22 / 38 / 58 points at entry levels 3 / 7 / 12, using tier 1 / 5 / 10 common shop gear.

### Median and cell evidence

The twelve-cell required summary weights the three all-same stances and one Balanced/Offensive/Defensive party across three uniform armor kits. The expanded three-human median covers all 81 stance/armor cells. All 108 three-human cells, including mixed armor, receive the 5–60% limit.

${table(['Dungeon', '3-human median / 20–30%', 'Solo + 2 helpers median / 10–20%', 'Worst replacement / at least −3 points', 'Every 3-human cell / 5–60%'], bossAcceptance.map(row => [
  row.dungeon, `${pct(row.fullMedian)} ${row.fullMedianPass ? 'PASS' : 'FAIL'}`, `${pct(row.soloMedian)} ${row.soloMedianPass ? 'PASS' : 'FAIL'}`,
  `${(100 * row.worstReplacement).toFixed(2)} pp ${row.replacementPass ? 'PASS' : 'FAIL'}`, `${pct(row.cellMinimum)}–${pct(row.cellMaximum)} ${row.cellLimitsPass ? 'PASS' : 'FAIL'}`]))}

Preserve fight shape and replacement first. The first permitted relaxation lowers the solo floor from 10% to 5%; the ceiling stays 20%. Only after that step may the three-human cell limits widen. The following table states each original miss, without relabeling it as a pass. The full-party median band stays 20–30%. These are the closest tested settings, not a proof that every possible helper build has been exhausted.

${table(['Dungeon', 'Solo shortfall below original 10% floor', 'Solo under relaxed 5–20%', 'Remaining miss after solo relaxation', '3-human minimum shortfall below 5%', '3-human maximum excess above 60%'], bossAcceptance.map(row => [
  row.dungeon, `${row.soloOriginalShortfallPoints.toFixed(2)} pp`, row.soloRelaxedPass ? 'PASS' : 'FAIL', `${row.soloRemainingMissPoints.toFixed(2)} pp`, `${row.cellLowerMissPoints.toFixed(2)} pp`, `${row.cellUpperMissPoints.toFixed(2)} pp`]))}

${unresolvedSoftFailures.length ? 'The 5% solo floor is not lowered further. Those remaining solo failures need an owner decision or another helper design before this boss package can satisfy every target. Stronger screened helpers raised solo wins but violated the never-relaxed replacement rule. The recommendation preserves the hard constraints and states that miss plainly.' : 'No solo target remains outside the permitted 5–20% band.'}

${table(['Dungeon', 'Required 12-cell median (conservative 95%)', 'Expanded 81-cell median (conservative 95%)', 'All 3-human cell range'], bossSummaries.filter(row => row.candidate === 'proposed').map(row => {
  const expanded = row.byHumans.find(group => group.humans === 3)!;
  return [row.dungeon, `${pct(row.coreFull.median)} (${pct(row.coreFull.low95)}–${pct(row.coreFull.high95)})`,
    `${pct(expanded.median)} (${pct(expanded.low95)}–${pct(expanded.high95)})`, `${pct(row.allFull.minimum)}–${pct(row.allFull.maximum)}`];
}))}

${table(['Dungeon', 'Humans', 'Today median', 'Proposed median (conservative 95%)', 'Proposed cell range'], bossSummaries.filter(row => row.candidate === 'proposed').flatMap(row =>
  row.byHumans.map(group => { const old = bossSummaries.find(item => item.dungeon === row.dungeon && item.candidate === 'today')!.byHumans.find(item => item.humans === group.humans)!;
    return [row.dungeon, group.humans, pct(old.median), `${pct(group.median)} (${pct(group.low95)}–${pct(group.high95)})`, `${pct(group.minimum)}–${pct(group.maximum)}`]; })))}

### Adding-human target: ${progression.every(row => row.withinTolerance) ? 'passed' : 'failed'}

Every comparison preserves the existing humans' class, stance and armor and replaces a helper with another human. The limit is a drop of at most three points. The uniform-kit comparisons implement the required matrix; the larger count includes mixed-kit diagnostics. Boss stats remain identical on both sides of every comparison. A point-estimate pass is not a guarantee of a true-rate bound; the intervals show the sampling uncertainty.

${table(['Dungeon', 'Uniform failures / comparisons', 'All failures / comparisons', 'Worst change', 'Excess beyond the allowed 3-point drop'], bossProgressionStats.map(row => [
  row.dungeon, `${row.uniformFailed} / ${row.uniformComparisons}`, `${row.failed} / ${row.comparisons}`,
  `${(100 * row.worst.delta).toFixed(2)} pp`, `${(100 * Math.max(0, -0.03 - row.worst.delta)).toFixed(2)} pp`]))}

The worst measured example from each dungeon follows. Every rate has 2,000 full runs and a Wilson 95% interval.

${table(['Dungeon', 'Before human class / stance / armor', 'After human class / stance / armor', 'Before (95%)', 'After (95%)', 'Change (conservative 95%)'], bossProgressionStats.map(({ dungeon, worst }) => {
  const before = bossMatrix.find(row => row.candidate === 'proposed' && row.scenarioId === worst.beforeScenario)!;
  const after = bossMatrix.find(row => row.candidate === 'proposed' && row.scenarioId === worst.afterScenario)!;
  const label = (row: typeof before) => row.classes.map((classId, i) => `${classId} / ${row.stances[i]} / ${row.armor[i]}`).join('; ');
  return [dungeon, label(before), label(after), rate(before), rate(after),
    `${(100 * worst.delta).toFixed(2)} pp (${(100 * worst.low95).toFixed(2)} to ${(100 * worst.high95).toFixed(2)})`];
}))}

Round-6 calibration searches whole damage and health in five-point steps, starting at today's boss health and enforcing the critical-hit cap. Small 100/200/500-fight screens are labeled as calibration only. It varies helper health, damage, legal clothing and fixed helper stance, then confirms the chosen settings at 2,000 fights per cell. Helper-only refinement may reuse an exact, hashed full-human row and TODAY baseline with the same boss, seeds and count; the final report reruns the entire matrix. JSON's calibration.roundSix retains file hashes and selected/rejected 2,000-run summaries. For example, Raider helper HP factor 0.94 raises solo wins to 4.90% but causes a 5.35-point replacement drop; 0.95 reaches 5.25% but causes a 6.00-point drop. Both are rejected. The final set never reuses human-count or physical-score scaling. Sustained fights expose a large armor advantage that round 5 hid by killing fighters in one hit; the permitted cell relaxation makes that tradeoff explicit.

### Complete entry-level matrix

Each cell below shows the exact rounded boss health/damage, today's full-run win rate and the proposed rate. Class abbreviations are Be=Berserker, Gu=Guardian and Du=Duelist. Stances are Bal/Off/Def. Armor L/M/H means light/medium/heavy; letters follow human class order. Hired roles are chosen by the live helper planner for each human stance mix.

${Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const classes = { berserker: 'Be', guardian: 'Gu', duelist: 'Du' }, shortStance = { balanced: 'Bal', offensive: 'Off', defensive: 'Def' }, kit = { light: 'L', medium: 'M', heavy: 'H' };
  return `<details>\n<summary>${dungeon.name} — level ${dungeon.requiredLevel}: all 243 builds</summary>\n\n` + table(['Humans', 'Classes', 'Stances', 'Armor', 'Boss HP / damage', 'Today (95%)', 'Proposed (95%)'],
    bossMatrix.filter(row => row.id === dungeon.id && row.candidate === 'proposed').map(row => {
      const before = bossMatrix.find(old => old.candidate === 'today' && old.scenarioId === row.scenarioId)!;
      return [row.humans, row.classes.map(value => classes[value]).join('/'), row.stances.map(value => shortStance[value]).join('/'),
        row.armor.map(value => kit[value]).join('/'), `${row.boss.maxHp} / ${row.boss.damage}`, rate(before), rate(row)];
    })) + '\n\n</details>';
}).join('\n\n')}

Role-matched bot-filled versions of all 18 one- and two-human proposed controls produce identical full-run and fresh-boss outcomes to their hired counterparts. Both receive the same dungeon-only recipe. Actual grouping takes each available bot's own role, so these controls test snapshot parity rather than the full live bot-availability distribution.

### One level higher

These three-human rates are information. Entry-level targets apply at the dungeon's entry level.

${table(['Dungeon', 'Party level', 'Today (95%)', 'Proposed (95%)'], oneLevelHigher.filter(row => row.candidate === 'proposed').map(row => [
  row.id, row.level, rate(oneLevelHigher.find(old => old.id === row.id && old.candidate === 'today')!), rate(row)]))}

### Risks

The per-cell relaxation leaves some armor/stance choices much easier than others. It is a stated miss against the original band. Full health survives the hit cap, but a fighter wounded in rooms can still die to one boss hit. Long fights also expose the 120-second cap; timeout counts are shown above and count as losses. Entry snapshots and outcomes are retained for review. Nothing here establishes the quality of player strategy through an automated build matrix alone.

The median and replacement estimates still have sampling uncertainty. JSON retains health ±50, damage ±2 and helper-factor ±0.05 sensitivity controls, fresh-boss controls, all entry snapshots and every replacement. Rooms' monster stats, recovery and targeting stay unchanged; the new helper build changes room performance naturally. The matrix keeps Balanced human point allocations and Sword/shield shop gear; potions, other allocations, weapons, forge upgrades and tier-12 drops need further validation. The live bot pool can supply roles different from the role-matched parity controls.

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
- Carry the renown +${(100 * PROPOSED.renownHitBonus).toFixed(2)}-point hit bonus, plus any weapon accuracy trait, as its own arenaHitBonus field on FighterSnapshot at supabase/functions/_shared/domain/types.ts:101. This completes the review's +1.75-point implementation work list even though the retuned number is lower. Keep Precision unchanged so neither critical chance nor critical damage receives the accuracy bonus. V3 snapshots must carry a finite, nonnegative rule-bounded number; retained v1/v2 snapshots keep their historical shape and use zero.
- Apply that field in the engine's duel hit roll at supabase/functions/_shared/domain/combat.ts:111 and party hit roll at party-combat.ts:92: add it before the 10–95% clamp. Update validFighter at combat.ts:68 and the explicit public snapshot whitelists at combat.ts:87 and party-combat.ts:28, with matching revealed-combatant types. Preserve the number through frozen Arena, tournament, bot and NPC snapshots; PvE builders set zero.
- Extend database participant/frozen-snapshot comparisons in supabase/sql/08-arena-bouts.sql:199 and 10-tournament-results.sql:457, plus the latest Arena simulation validator restatement at 24-dungeons.sql:1459. Validate the v3 numeric bonus in private.valid_preparation at 07-arena.sql:149, 21-economy.sql:246 and 24-dungeons.sql:430. Extend the fractional numeric validation and public replay projection at 05-expeditions.sql:159–160 and :166 to retain the v3 field. Do not add it to the positive-integer whitelist at :156: the field permits zero and a fractional bonus. Also version private.safe_party_log's numeric validation and projection at 24-dungeons.sql:1111–1112, :1171–1173 and :1184, including zero-bonus PvE snapshots. Keep older rules' validation and replay bytes unchanged. Add malformed, missing, out-of-range, altered and valid-bonus fixtures when implementing v3.
- Version any Arena-only health resources and per-weapon Strength coefficients in makeFighter and its expected-strength calculation. Show Arena health and each weapon's Strength contribution in character/practice/help text. Apply the same formula in tournaments; keep dungeon and expedition resources and damage coefficients at v2 values.
- Give each dungeon one fixed v3 boss health/damage pair with today's 1,300 ms interval. Remove all human-count and party-strength scaling. Validate the <=30% pre-armor critical-hit cap, health floor and fight-length constraints in implementation. Version separate dungeon-helper health and damage factors in hiredFighter and its dungeon callers, without changing BOT_CATALOG, botBuild or Arena bot builds. Freeze generated helpers at entry; apply the same rounded values in rooms, bosses, retries and replay validation. Keep grouping's available-bot role selection and hiredRolesFor unchanged. Update helper previews/help and test both bot and hired seats, deaths, recovery and transitions. Review the explicitly relaxed stance/armor cell bands before implementation.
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

All required non-boss combat checks pass in the final writer; any Strength loss above its band triggers the free-reset proposal. Hard boss shape and replacement checks pass. Original soft-band failures remain explicitly recorded alongside the authorized relaxation. JSON retains outcome strings, seeds, Wilson intervals, snapshots, matrices, duration/action totals, both-side attack totals, attribute changes, calibration, SQL inspection and source hashes. Unit tests exercise new helpers and compare counters with the normal PvE planner. Run \`npx --no-install vitest run tests/features/balance-proposal.test.ts\` and \`npm test\`. This remains a proposal for v3 implementation.

Round 2 verification passed 34 focused tests. The first full \`npm test\` passed 3,159 tests and failed four unchanged checks. Two expected US month/day order, one expected a 12-hour device default, and one hit Git's checkout-ownership check. The host's default date locale was en-IL. Complete reruns passed all 3,163 tests with a process-only US-default DateTimeFormat preload and a process-only Git safe.directory entry for this checkout. Explicit locale arguments still pass through, and the time zone stayed Asia/Jerusalem. Default-host and configured-run logs and the preload source are retained under \`.superpowers/balance-round2-*\`, with hashes in the JSON. Test commands are independent verification steps.

Round 3 passed all 41 focused tests and all 3,170 tests in 191 files in the full \`npm test\`. The full run used the same documented process-only locale preload and exact-checkout Git trust. No OS settings changed. \`node node_modules/typescript/bin/tsc --noEmit --incremental false\` also passed. Round-3 logs are retained under \`.superpowers/balance-round3-*\`. The report and JSON reproduce byte for byte through \`--out\` with the same saved inputs.

Round 4 passed 48 focused tests and all 3,199 tests in 196 files, plus TypeScript and byte-for-byte output reproduction. Its retained logs establish that earlier round only.

Round 5 passed 48 focused tests and all 3,209 tests in 198 files, plus TypeScript and byte-for-byte output reproduction. Its record is the base for this round.

Round 6 verification: ${roundSixVerification ? `${roundSixVerification.focusedPassed} focused tests and ${roundSixVerification.fullPassed} tests in ${roundSixVerification.fullFiles} files passed. TypeScript passed. The full suite used the same process-only locale and exact-checkout Git settings. Saved verification and log hashes are in JSON.` : 'pending; the previous rounds\' test counts do not establish this round\'s verification.'}
`;

for (const [file, before] of Object.entries(sourceHashes)) if (hash(file) !== before) throw new Error(`Input changed during sampling ${file}`);
const results = { title: 'Patch 2.0 offline balance proposal', date: '2026-11-16', round: 6, fightsPerMatchup: FIGHTS,
  provenance: { branch, baseCommit, roundTwoBaseCommit: 'b3f2483', roundThreeBaseCommit: 'ad26b2f', roundFourBaseCommit: '3d61293', roundFiveBaseCommit: 'aafadee584a37d8e7d3ca51ccb378e5216d4ee0d', node: process.versions.node, randomVersion: RANDOM_VERSION, sourceHashes, reviewFile, reviewHash,
    reviewHashes: Object.fromEntries(reviewFiles.map(file => [file, hash(file)])),
    command: 'node scripts/balance/run-proposal.ts [--out <dir>]', tests: ['npx --no-install vitest run tests/features/balance-proposal.test.ts', 'npm test'] },
  method: { duelOrder: 'subject first on even n, second on odd n', expeditionOrder: 'human first, as in planExpedition',
    seedPattern: 'sim-<scenario>-<matchup>-<n>', interval: 'Wilson 95%, z=1.959964', medianEnvelope: 'Bonferroni component Wilson z=3, up to 18 pairs',
    bossMedianEnvelope: 'Bonferroni component Wilson z=4, up to729 cells',
    expeditionDifference: 'Bonferroni component Wilson z=2.25', partyProgressionDifference: 'Bonferroni component Wilson z=2.25',
    attackRatioInterval: 'CLT mean-count component intervals z=2.25, conservative ratio envelope; not Wilson counts', points: '10 + 4 * level',
    minimumAttackInterval: 'Simultaneous CLT component intervals z=4.25 over <=2160 means; minima of ratio bounds for <=1080 sides',
    weaponTargetPopulation: '18 equally weighted live class/weapon pairs per level and stance',
    dungeonHealth: 'full entry,20% floored recovery,survivors carry health; one fixed HP/damage pair per dungeon, no party inputs',
    dungeonMatrix: 'Per dungeon189 uniform cells (27 solo,81 pairs,81 triples) plus54 mixed-kit diagnostics; all stance assignments',
    bossShape: 'Worst pre-armor critical over all live classes/incoming stances <=30% full entry HP; HP>=today; interval1300ms',
    bossLength: 'All reached boss fights incl losses/timeouts; pooled totals/reached; every3-human cell and pooled1/2/3-human uniform groups nondecreasing seconds and boss turns',
    bossExchanges: 'Scheduled boss actions (strike or sweep); also report both-side attack attempts incl misses/sweep targets',
    spearBowTarget: 'All nine class pairs and their medians45–55% at each level and stance',
    rarity: 'Catalog multipliers 1 / 1.15 / 1.30 on Arena base; preserve instance/catalog damage and interval ratios',
    renownArmor: 'Actual renown armor items x1.10 in Arena; built-in weapon bonus flat for common/renown',
    calibration: 'Deterministic kill-CDF screening truncates probability tails below1e-14; every final matchup still uses2000 seeded fights' },
  candidates: { today: TODAY, critical: CRITICAL, proposed: PROPOSED, bosses: { fixed: FIXED_DUNGEONS, scaling: 'none',
    helperFormula: 'entry-balanced points,live role class,common Sword/shield;Wolf/Raider medium+Offensive,Troll light+role stance;floor(floor(rawHP*.9)*extraHP);damage raw*.9*extraDamage;dungeon-only',
    relaxationOrder: ['solo floor10% to5% (ceiling20%)', 'three-human per-cell5-60% limits'],
    status: bossFailureCount ? 'hard shape and replacement pass; original soft-band misses explicitly retained' : 'all point targets pass' },
    evening: EVENING, tournament: { arena: RULES_V2.arena, rating: RULES_V2.rating, placements: RULES_V2.tournament.placementsByLeague },
    leagues: LEAGUE_OPTIONS, prizes: LEAGUE_PRIZES, demotion: DEMOTION },
  numericalChecks: { passed: blockingFailures.length === 0 && unresolvedSoftFailures.length === 0, hardChecksPassed: blockingFailures.length === 0,
    allPointTargetsInside: targetChecks.every(row => row.inside), duelRows: duelRows.length,
    nonBossCombatTargetsInside: blockingFailures.length === 0, failedPointChecks: pointFailures.length, closestBossCandidate: bossFailureCount > 0,
    authorizedRelaxedPointChecks: authorizedRelaxations.length, unresolvedSoftChecks: unresolvedSoftFailures.length,
    allEffectiveTargetsInside: blockingFailures.length === 0 && unresolvedSoftFailures.length === 0,
    hardBossShapePass: bossFightShapes.every(row => row.hit.noOneShotPass && row.hit.healthFloorPass && row.hit.intervalPass && row.noShorterCells && row.noShorterCompositions),
    dungeonRows: dungeonRows.length, sqlLeagueChecks: sqlWork.constraints.length, botHiredIdentical: true,
    weaponIdentityGroups: identities.length, duplicateWeaponProfiles: 0, rarityStatOrder: true,
    humanPartyComparisons: progression.length, humanPartyWithinThreePoints: progression.every(row => row.withinTolerance),
    attackSideChecks: swingRows.length, minimumAttackRetention: swingMinimum, minimumAttackLow95: minimumSwing.low95,
    minimumAttackConfidencePass: minimumSwing.confidenceAtLeast75, arenaBotsUnchangedByHelper: botHelperIsolation.every(row => row.unchanged), strengthFailures: strengthFailures.length },
  verification: { recordedIn: 'Round 6 session', current: roundSixVerification,
    testEnvironment: { defaultDateLocale: 'en-US via process preload', timeZone: 'Asia/Jerusalem', gitTrust: 'process-only exact checkout' },
    priorRound3: { focusedPassed: 41, fullPassed: 3170, fullFiles: 191 },
    priorRound4: { focusedPassed: 48, fullPassed: 3199, fullFiles: 196 },
    priorRound5: { focusedPassed: 48, fullPassed: 3209, fullFiles: 198 },
    priorRound2: { focusedPassed: 34,
      defaultHostFull: { passed: 3159, failed: 4, defaultDateLocale: 'en-IL', causes: ['three US date/clock assumptions', 'Git checkout ownership'] },
      configuredFull: { passed: 3163, failed: 0 } },
    evidenceHashes: Object.fromEntries(verificationPaths.map(file => [file, hash(file)])) },
  targetChecks, relaxedSoloChecks, intervalCrossings, pointFailures, authorizedRelaxations, unresolvedSoftFailures, baselineReplay, precision, arenaMatrix, twoHanded, weaponSummaries, perWeaponSummaries,
  axe, axeSword, oneHandedSummaries, spearBow, spearBowSummaries, swingRows, minimumSwing, mirrorPacing, attributes, strengthByLevel, freeReset, identities, rarity, renown, renownClasses,
  bossMatrix, bossSummaries, bossProgressionStats, bossAcceptance, bossFightShapes, helperProfiles, botHelperIsolation, dungeons, hired, fixedBossHired, bots, progression, oneLevelHigher, expeditions,
  calibration: { weapons: weaponCalibration, bosses: bossCalibration, helpers: helperCalibration, renown: renownCalibration, roundSix: roundSixCalibration },
  evenings, eveningArithmetic: arithmetic, demotion, leagueProfiles: profiles, maximumScores, population, smallPopulations, sqlWork, botLeagueChanges,
};
mkdirSync(options.outputDirectory, { recursive: true });
writeFileSync(`${output}.json`, `${JSON.stringify(results, null, 2)}\n`);
writeFileSync(`${output}.md`, md);
console.log(JSON.stringify({ wrote: [`${output}.md`, `${output}.json`], targets: targetChecks.length, intervalCrossings: intervalCrossings.length,
  numericalChecks: results.numericalChecks }, null, 2));

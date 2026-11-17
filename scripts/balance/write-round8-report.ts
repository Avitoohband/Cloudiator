// Build both round8 artifacts and the original proposal addendum from retained, hashed evidence.
// Run after round8-tune-helpers.ts screen/confirm for all three dungeons.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { ROUND8_HELPERS, selectHelperSetting, summarizeHelperCells } from './round-eight-dungeons.ts';
import { ARMOR_DUNGEONS } from './round-seven-dungeons.ts';
import { bossHitShape, summarizeBossLength } from './round-six-dungeons.ts';
import { wilson } from './sims.ts';
import { PROPOSED } from './proposal.ts';

const root = '.superpowers/balance-round8/t01', originalPath = 'docs/balance/2026-11-16-2.0-proposal.json';
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const old = read(originalPath);
const sources = ['scripts/balance/write-round8-report.ts', originalPath,
  '.superpowers/balance-round8/verification-results.json',
  ...Object.keys(read(`${root}/final/wolf-den-confirm-manifest.json`).sourceHashes)];
// This reader is hashed BEFORE its first read of the sampled outcomes.
writeFileSync('.superpowers/balance-round8/report-reader-manifest.json', JSON.stringify(Object.fromEntries(sources.map(path => [path, hash(path)])), null, 2));
if (JSON.stringify(old.candidates.proposed) !== JSON.stringify(PROPOSED)) throw new Error('Non-dungeon candidate changed');
const key = (cell: { classes: string[]; stances: string[]; kit: string }) => `${cell.classes.join()}/${cell.stances.join()}/${cell.kit}`;
const rawPaths: string[] = [];
const results = Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const path = `${root}/final/${dungeon.id}-confirm.json`, initial = read(`${root}/${dungeon.id}-confirm.json`), input = read(path);
  rawPaths.push(path);
  for (const [file, before] of Object.entries(input.sourceHashes)) if (hash(file) !== before) throw new Error(`Changed sampled source: ${file}`);
  const summary = summarizeHelperCells(input.cells, input.recipe);
  if (JSON.stringify(summary) !== JSON.stringify(input.summary)) throw new Error('Summary does not match sampled cells');
  if (JSON.stringify(input.cells) !== JSON.stringify(initial.cells)) throw new Error('Default safety change altered a fight');
  const accepted = selectHelperSetting([summary]) !== null;
  if (JSON.stringify(ROUND8_HELPERS[dungeon.id]) !== JSON.stringify(accepted ? input.recipe : null)) throw new Error('Default must be a passing recipe or null');
  const previous = old.bossMatrix.filter((cell: { id: string; candidate: string }) => cell.id === dungeon.id && cell.candidate === 'proposed');
  const full = input.cells.filter((cell: { humans: number }) => cell.humans === 3);
  for (const cell of full) {
    const prior = previous.find((row: Parameters<typeof key>[0]) => key(row) === key(cell));
    if (!prior || cell.outcomes !== prior.outcomes || cell.freshOutcomes !== prior.freshOutcomes
      || JSON.stringify(cell.boss) !== JSON.stringify(prior.boss) || cell.totalBossDurationMs !== prior.totalBossDurationMs
      || cell.totalBossAttacks !== prior.totalBossAttacks || cell.totalPartyAttacks !== prior.totalPartyAttacks) throw new Error('Three-human cell changed');
  }
  const today = old.bossMatrix.filter((cell: { id: string; candidate: string }) => cell.id === dungeon.id && cell.candidate === 'today');
  const length = [1, 2, 3].map(humans => ({ humans,
    today: summarizeBossLength(today.filter((cell: { humans: number; kit: string }) => cell.humans === humans && cell.kit !== 'mixed')),
    proposed: summarizeBossLength(input.cells.filter((cell: { humans: number; kit: string }) => cell.humans === humans && cell.kit !== 'mixed')) }));
  const allFullLengthsPass = full.every((cell: { meanBossDurationMs: number; meanBossTurns: number } & Parameters<typeof key>[0]) => {
    const before = today.find((row: Parameters<typeof key>[0]) => key(row) === key(cell));
    return cell.meanBossDurationMs >= before.meanBossDurationMs && cell.meanBossTurns >= before.meanBossTurns;
  });
  const shape = bossHitShape(dungeon, full[0].boss);
  const worstIntervals = summary.worstExamples.map(row => {
    const before = input.cells.find((cell: Parameters<typeof key>[0] & { armor: string[] }) => cell.classes.join() === row.before.classes.join()
      && cell.stances.join() === row.before.stances.join() && cell.armor.join() === row.before.armor.join());
    const after = input.cells.find((cell: Parameters<typeof key>[0] & { armor: string[] }) => cell.classes.join() === row.after.classes.join()
      && cell.stances.join() === row.after.stances.join() && cell.armor.join() === row.after.armor.join());
    const [bl, bh] = wilson(before.wins, before.fights, 2.25), [al, ah] = wilson(after.wins, after.fights, 2.25);
    return { ...row, low95: al - bh, high95: ah - bl };
  });
  return { dungeon: dungeon.id, recipe: input.recipe, accepted, summary, fullCellsUnchanged: full.length,
    fullMinimum: Math.min(...full.map((cell: { winRate: number }) => cell.winRate)), fullMaximum: Math.max(...full.map((cell: { winRate: number }) => cell.winRate)),
    acceptedTrollCellExceptions: full.filter((cell: { winRate: number }) => cell.winRate < .1 || cell.winRate > .6).length,
    shape, length, allFullLengthsPass, allLengthsPass: length.every(row => row.proposed.meanDurationMs >= row.today.meanDurationMs && row.proposed.meanBossTurns >= row.today.meanBossTurns),
    worstIntervals, sourceHashes: input.sourceHashes, cells: input.cells };
});
const helperAcceptancePass = results.every(row => row.accepted);
// A new accepted search must be priced, not accidentally documented as this stopped search.
if (helperAcceptancePass) throw new Error('All helpers now pass; Task2 must be run before writing a new recommendation');
const trialStats = (trial: { cells?: unknown; [key: string]: unknown }) => { const { cells: _cells, ...summary } = trial; return summary; };
const search = Object.values(CATALOG_V1.dungeons).map(dungeon => {
  const paths = ['kits', 'grid', 'screen'].map(phase => `${root}/${dungeon.id}-${phase}.json`);
  rawPaths.push(...paths);
  const [kits, grid, screen] = paths.map(read);
  return { dungeon: dungeon.id, kitFights: 200, kitTrials: kits.trials.map(trialStats), bestPairs: grid.pairs,
    gridFights: 200, gridTrials: grid.trials.map(trialStats), finalistFights: 400, finalists: screen.finalists.map(trialStats),
    selected400: screen.selected, closest400: screen.closest, sourceHashes: screen.sourceHashes };
});
const rewards = { status: 'blocked', reason: 'Task1 replacement target fails in Raider and Troll. Stop rule: no Task2 tuning or release reward numbers.',
  recommended: null, expectedPay: null,
  today: Object.fromEntries(Object.values(CATALOG_V1.dungeons).map(dungeon => [dungeon.id, RULES_V2.dungeon.rewardsById[dungeon.id]])),
  methodWhenUnblocked: 'Per-human-seat average over243 builds and2000 runs: each seat receives rewards for rooms/boss entered and won, including death in a won fight. Do not count later fights for an earlier casualty. Target90-110% of today for each XP/gold/salvage/gear; smallest integer rewards and cents gearChance<=1.' };
const report = { title: 'Patch2.0 round8: helper search stopped at failed replacement gate', round: 8, date: '2026-11-17',
  baseCommit: '9973b5c3d748205f78216f31fe9ac3d05835fce7', baseReportHash: old.round8?.baseReportHash ?? hash(originalPath),
  helperAcceptancePass, helpers: ROUND8_HELPERS, rewards,
  method: { fights: 2000, cellsPerDungeon: 243, soloCells: 27, pairUniformCells: 81, fullUniformCells: 81, fullRequiredCells: 12,
    replacementComparisons: 1458, humanSeatsPerDungeon: 567, seed: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>',
    rateInterval: 'Wilson95%,z=1.959964', medianEnvelope: 'Median of component Wilson z=4 bounds; Bonferroni covers up to729 cells at greater than95%.',
    replacementInterval: 'Difference of component Wilson z=2.25 bounds; conservative nominal95% per comparison, not a simultaneous family bound.',
    helperRecipe: 'Entry level, Balanced points, common Sword+Roundshield, live hired-role class; HP=floor(floor(rawHP*0.9)*healthFactor),damage=rawDamage*0.9*damageFactor. Recipe armor enters the frozen boss input.',
    grid: '9 kit/stance pairs at Round6 factors; best2 closest to10% solo, ties lower damage then health;260 factor settings at200; five closest to10% on243 cells at400. Three-human controls shared once per dungeon.',
    closestFallback: 'No400 finalist passed. Confirm one closest per dungeon at2000: lowest timeout count, smallest replacement-band violation, smallest solo-band violation, nearest10%, weakest damage then health.',
    scopeLimit: 'Replacement was checked on five finalists per dungeon, not every grid row. This search is not a proof that no other helper recipe could work.',
    safetyReplay: 'After confirmation, rejected defaults were replaced with null. Repeated all243x2000 cells per dungeon with explicit recipes; outcomes and all totals byte-match the first confirmation.',
    retention: 'Original round7 JSON fields and non-dungeon recommendations are historical unchanged evidence. This round8 field/addendum supersedes only helper/reward status.' },
  bossArmorRecipes: ARMOR_DUNGEONS, search, results,
  totalReplacementComparisons: results.reduce((n, row) => n + row.summary.replacementComparisons, 0),
  failedReplacementComparisons: results.reduce((n, row) => n + row.summary.failedReplacements, 0),
  totalBossTimeouts: results.reduce((n, row) => n + row.summary.bossTimeouts, 0),
  rawEvidenceHashes: Object.fromEntries(rawPaths.map(path => [path, hash(path)])),
  retained: 'No critical/weapon/rarity/renown/expedition/evening/tournament/league or live rule changes. Three-human boss cells exactly match round7, including full outcomes and length totals.',
  verification: { baseline: '48/48 prior focused tests; see t01/baseline.log',
    results: read('.superpowers/balance-round8/verification-results.json'),
    tests: 'tests/features/balance-round8.test.ts and tests/features/balance-proposal.test.ts; full npm test; see .superpowers/balance-round8/',
    testsAreSeparateFromNumericGate: 'Unit tests can pass while the simulation acceptance gate fails. Task1 remains failed; Task2 remains blocked.' } };
const pct = (value: number) => `${(100 * value).toFixed(2)}%`, pp = (value: number) => `${(100 * value).toFixed(2)}pp`;
const table = (head: string[], rows: (string | number)[][]) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const rate = (group: typeof results[number]['summary']['groups'][number]) => `${pct(group.median)} (${pct(group.low95)}-${pct(group.high95)})`;
const note = `## Round 8: helpers and boss rewards

**Stop at the failed helper gate.** Wolf Den passes. Raider Stronghold and Troll Hall fail the replacement rule. No complete helper setting or boss reward increase is recommended. Targets were not relaxed. Task 2 is blocked by Task 1.

Base: round 7 commit \`9973b5c3d748205f78216f31fe9ac3d05835fce7\`. This round adds the prescribed helper search, per-player reward counters and planner-parity tests. Boss damage, armor-only health curve, interval and every three-human cell stay unchanged. This addendum supersedes round 7's informational-only solo status. The earlier proposal body remains historical evidence. Troll's low light/mixed cells remain the owner's accepted exception.

### Helpers

Only Wolf's recipe is accepted locally. The other two rows are the closest confirmed finalists, **rejected**, for the owner to inspect. \`ROUND8_HELPERS\` stores null for them and refuses simulation defaults, so later v3 work cannot adopt failed numbers silently.

${table(['Dungeon', 'Kit / stance', 'Damage / health factors after stock 0.9', 'Solo median (conservative 95%)', 'Pair median (95%)', 'Full expanded / required medians', 'Gate'], results.map(row => [row.dungeon,
  `${row.recipe.kit} / ${row.recipe.stance}`, `${row.recipe.damageFactor.toFixed(2)} / ${row.recipe.healthFactor.toFixed(2)}`, rate(row.summary.groups[0]), rate(row.summary.groups[1]),
  `${pct(row.summary.fullMedian)} / ${pct(row.summary.requiredMedian)}`, row.accepted ? 'PASS' : 'FAIL: replacement']))}

Helpers use the dungeon entry level, Balanced points, common Sword and Roundshield and their live hired-role class. Role stance keeps the catalog guard/striker/scout stance. HP is floor(floor(rawHP x0.9) x healthFactor); damage is rawDamage x0.9 x damageFactor. The recipe applies only in this dungeon harness. Arena bots and the bot catalog do not change. Raider's closest recipe has lighter armor; it is not a simple universal strength multiplier over today's stock helper.

${table(['Dungeon', 'Replacement checks', 'Failures below -3.00 pp', 'Worst delta (conservative nominal 95%)', 'Miss beyond allowed drop'], results.map(row => [row.dungeon,
  row.summary.replacementComparisons, row.summary.failedReplacements, `${pp(row.summary.worstReplacement)} (${pp(row.worstIntervals[0].low95)} to ${pp(row.worstIntervals[0].high95)})`,
  pp(Math.max(0, -.03 - row.summary.worstReplacement))]))}

All 1,458 comparisons are retained; ${report.failedReplacementComparisons} fail. All solo medians pass 8-12%; all expanded 81-cell and required 12-cell three-human medians pass 20-30%. Wolf's worst point passes, but its interval crosses the -3 pp edge. All three solo envelopes cross 8% or 12%; Wolf and Troll full-party envelopes also cross a median band edge. These are point-estimate acceptance decisions, not a claim that the full intervals fit each band.

${table(['Dungeon', 'Worst before: classes / stances / armor / rate', 'After replacing helper / rate'], results.map(row => { const worst = row.summary.worstExamples[0]; return [row.dungeon,
  `${worst.before.classes.join(',')} / ${worst.before.stances.join(',')} / ${worst.before.armor.join(',')} / ${pct(worst.before.rate)}`,
  `${worst.after.classes.join(',')} / ${worst.after.stances.join(',')} / ${worst.after.armor.join(',')} / ${pct(worst.after.rate)}`]; }))}

### Fight shape stays unchanged

${table(['Dungeon', 'Armor -> HP knots', 'Damage / interval', 'Worst pre-armor hit / minimum entry HP', 'Minimum hits to kill', '3-human mean seconds today -> proposed', 'Boss actions today -> proposed'], results.map(row => {
  const recipe = ARMOR_DUNGEONS[row.dungeon as DungeonId], length = row.length[2]; return [row.dungeon, recipe.armorHealth.map(([a,h]) => `${Number(a.toFixed(4))}:${h}`).join(', '),
    `${recipe.damage} / 1,300 ms`, `${row.shape.maximumUnarmoredHit}/${row.shape.minimumEntryHealth} (${pct(row.shape.maximumFraction)})`, row.shape.minimumHitsToKillUnarmored,
    `${(length.today.meanDurationMs/1000).toFixed(2)} -> ${(length.proposed.meanDurationMs/1000).toFixed(2)}`, `${length.today.meanBossTurns.toFixed(2)} -> ${length.proposed.meanBossTurns.toFixed(2)}`]; }))}

Armor input A=sum(min(35,equipped armor))/3 includes both helpers. Interpolate/extrapolate the round 7 knots linearly, cap A at 35, then HP=max(5xceil(todayHP/5),5xround(interpolatedHP/5)); freeze before room 1. No human count or stance is read. All 324 three-human cells have identical run/fresh-boss outcomes and length totals to round 7. Full-cell win ranges: ${results.map(row => `${row.dungeon} ${pct(row.fullMinimum)}-${pct(row.fullMaximum)}`).join('; ')}. Troll's ${results[2].acceptedTrollCellExceptions} prior low-cell exceptions persist. No one-shot, health-floor or interval rule changes; all reached-group length and every three-human per-cell length checks pass. Zero run or fresh-boss timeouts.

### Boss rewards: blocked

Do not raise pay from a rejected helper recipe. Task 2's expected-pay measurement and reward solver were not run, as required by the stop rule. There is no proposed expected pay per run and no \`ROUND8_REWARDS\` constant. Today's values below are read from \`RULES_V2.dungeon.rewardsById\`, not estimated expected pay.

${table(['Dungeon', 'Room XP / gold (unchanged)', 'Today boss XP / gold', 'Today salvage / gear chance', 'Proposed boss reward / expected run pay'], Object.entries(rewards.today).map(([id, reward]) => [id,
  `${reward.room.xp} / ${reward.room.money}`, `${reward.major.xp} / ${reward.major.money}`, `${reward.chest.salvageQuantity} / ${pct(reward.chest.gearChance)}`, 'Not selected / not measured: helper gate failed']))}

When unblocked, average each human seat equally across 243 builds x 2,000 runs (567 human seats per dungeon). Count rewards only for fights that human entered and the party won. Death during that winning fight still earns its reward; an earlier casualty earns nothing for a later fight. The new counters match real \`planDungeonRun(..., RULES_V2)\` outcomes in 60 seeded runs, including both death cases. Solve for the smallest integer XP/gold/salvage and a two-decimal gear chance <=1 that keeps each expected run pay within 90-110% of today. A gear chance cap miss must be reported explicitly.

### Method and risks

Per dungeon: 9 kit/stance screens at 200 runs; best 2 pairs on 13 damage factors 1.12-1.60 x 10 health factors 0.93-1.20, each on 27 solo cells at 200 runs; five closest-to-10% finalists on 135 helper-containing cells at 400 runs plus 108 shared three-human controls. None passed 400. Confirmed the least replacement violation among those five at 2,000 on all 243 cells. This conservative fallback produced a passing Wolf recipe but still fails Raider/Troll. It does not prove every grid recipe, or any recipe outside this search, is impossible. No extra search or weaker target was substituted.

Seed labels remain \`sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>\`. Each cell retains its 2,000 run outcomes, fresh-boss outcomes, counts, Wilson 95% interval and per-seat entered/won counters. Median envelopes use component Wilson z=4 bounds as in round 7, covering 729 cells conservatively. Difference envelopes use z=2.25 component bounds; they are not a simultaneous family interval over 1,458 checks. Screening is labeled 200/400 and is not final evidence. Source/input hashes were saved before each phase and checked before writing. Sampled source copies and raw grids are retained in \`.superpowers/balance-round8/t01/\`. All final cells were replayed after adding the rejected-default guard and match exactly. The standalone JSON embeds all confirmation cells and search summaries; it hashes raw grids and records phase source hashes.

Risks: simulated build weights are uniform, not a forecast of the live population. Helpers can be stronger in one matchup and weaker in another. More helper power still worsens some replacement outcomes because the boss reads helper armor too. The failed replacement gate is material; owner input is needed before further helper search or reward adoption. Every non-dungeon recommendation and its prior evidence remains unchanged. Focused/full test logs are separate from numeric acceptance; green tests do not turn a failed simulation target into a pass.

Verification: focused tests 56/56; full \`npm test\` 3,226/3,226 across 201 files; TypeScript \`--noEmit --incremental false\` passed. Full-suite execution uses the existing process-only US-date preload and exact-checkout Git safe-directory setting from prior rounds, plus npm offline mode. Logs and red/green records are in \`.superpowers/balance-round8/\`. No network, installs, Docker/database, live rules or other worktree writes; changes remain uncommitted.
`;
type DungeonId = keyof typeof CATALOG_V1.dungeons;
writeFileSync('docs/balance/2026-11-17-round-8.json', JSON.stringify(report, null, 2) + '\n');
writeFileSync('docs/balance/2026-11-17-round-8.md', '# Patch 2.0 balance: round 8\n\n' + note);
const { results: _rawResults, search: _rawSearch, ...summaryReport } = report;
old.round8 = { ...summaryReport, resultSummaries: results.map(({ cells: _cells, ...row }) => row),
  rawResults: { path: 'docs/balance/2026-11-17-round-8.json', sha256: hash('docs/balance/2026-11-17-round-8.json') } };
writeFileSync(originalPath, JSON.stringify(old, null, 2) + '\n');
const mdPath = 'docs/balance/2026-11-16-2.0-proposal.md';
const md = readFileSync(mdPath, 'utf8'), firstOldSection = md.indexOf('## Changes in round 7');
if (firstOldSection < 0) throw new Error('Missing round7 historical report boundary');
writeFileSync(mdPath, md.slice(0, md.indexOf('\n')) + '\n\n' + note + '\n' + md.slice(firstOldSection));
console.log(JSON.stringify({ helperAcceptancePass, replacements: report.totalReplacementComparisons, failed: report.failedReplacementComparisons, rewards: rewards.status }));

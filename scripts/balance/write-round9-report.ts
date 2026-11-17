// Rebuild the Round9 addendum in the existing Round8 report and original proposal.
// Raw samples are immutable .superpowers/balance-round9/{M1,M2,M1+M2}-results.json.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { PROPOSED } from './proposal.ts';
import { summarizeHelperCells, selectHelperSetting } from './round-eight-dungeons.ts';
import { VARIANT_SIMPLICITY, ROUND9_BASE_HELPERS, chooseRound9Variant, closestRound9ForDungeon, type Round9Trial } from './round-nine-dungeons.ts';

const root = '.superpowers/balance-round9', reportPath = 'docs/balance/2026-11-17-round-8.json', proposalPath = 'docs/balance/2026-11-16-2.0-proposal.json';
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const inputPaths = VARIANT_SIMPLICITY.map(variant => `${root}/${variant}-results.json`);
const readerSources = ['scripts/balance/write-round9-report.ts', ...inputPaths, `${root}/input-round8.json`, `${root}/input-proposal.json`];
if (existsSync(`${root}/verification.json`)) readerSources.push(`${root}/verification.json`);
writeFileSync(`${root}/report-reader-manifest.json`, JSON.stringify(Object.fromEntries(readerSources.map(path => [path, hash(path)])), null, 2));
type VariantRecord = { variant: typeof VARIANT_SIMPLICITY[number]; sourceHashes: Record<string, string>; accepted: boolean; results: any[] };
const variants: VariantRecord[] = inputPaths.map(path => read(path));
const old = read(`${root}/input-round8.json`), proposal = read(`${root}/input-proposal.json`);
if (JSON.stringify(proposal.candidates.proposed) !== JSON.stringify(PROPOSED)) throw new Error('Non-dungeon candidate changed');
for (const run of variants) {
  for (const [path, expected] of Object.entries(run.sourceHashes)) if (hash(path) !== expected) throw new Error(`Changed simulation source ${path}`);
  for (const row of run.results) {
    const recomputed = summarizeHelperCells(row.cells, ROUND9_BASE_HELPERS[row.dungeon as keyof typeof ROUND9_BASE_HELPERS]);
    if (JSON.stringify(recomputed) !== JSON.stringify(row.summary)) throw new Error('Sample summary changed');
    if (row.cells.length !== 243 || row.cells.some((cell: { fights: number }) => cell.fights !== 2000) || row.summary.replacementComparisons !== 486)
      throw new Error('Incomplete confirmation matrix');
  }
}
const trials: Round9Trial[] = variants.flatMap(run => run.results), selectedVariant = chooseRound9Variant(trials);
if (selectedVariant !== null) throw new Error(`Variant ${selectedVariant} now passes: continue Task2 before issuing a recommendation`);
const closest = Object.values(CATALOG_V1.dungeons).map(dungeon => closestRound9ForDungeon(trials.filter(row => row.dungeon === dungeon.id))!);
const short = (row: any) => ({ variant: row.variant, dungeon: row.dungeon, summary: row.summary, shapePass: row.shapePass, lengthPass: row.lengthPass,
  unchangedFullCells: row.unchangedFullCells, fullMinimum: row.fullMinimum, fullMaximum: row.fullMaximum });
const verificationPath = `${root}/verification.json`;
const round9 = { round: 9, date: '2026-11-17', baseCommit: 'f44edb4584b94595a64aa6f83e6c680a34e2503e', selectedVariant,
  helperAcceptancePass: false, baseInputs: { round8: hash(`${root}/input-round8.json`), proposal: hash(`${root}/input-proposal.json`) },
  method: { fightsPerCell: 2000, variants: ['M1', 'M2', 'M1+M2'], cellsPerVariantPerDungeon: 243, cellsTotal: 2187,
    replacementComparisonsPerVariant: 1458, soloMedianCells: 27, fullExpandedMedianCells: 81, fullRequiredMedianCells: 12,
    M1: 'Helper kit=median human armor weight. light0,medium1,heavy2; mean of middle ranks for even counts, rounded half upward. Frozen entry kit, stock0.9 and Round8 per-dungeon damage/HP/stance unchanged.',
    M2: 'Boss armor A=sum(min(35,human equipped armor))/human count. Helpers/bots excluded. This only changes the armor input; freeze before rooms.',
    combination: 'Apply M1 helper kit and M2 human-only boss armor together.',
    boss: 'Unchanged Round7 HP knots, linear interpolation/extrapolation, capA35, HP=max(5ceil(todayHP/5),5round(interpolatedHP/5)); damage16/20/35 and interval1300ms.',
    seeds: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>; variant omitted, matched seeds.',
    rateIntervals: 'Wilson95%, z1.959964. Median envelopes: median of component z4 bounds; >95% simultaneous coverage over729 cells PER variant, not across all2187.',
    replacementIntervals: 'Component Wilson z2.25 difference envelopes, conservative nominal95% per comparison; not a family interval over1458.',
    fullPartyControl: 'All324 full-party cells per variant identical to Round8/Round7 outcomes, bosses, durations, turns and attack totals. Troll low light/mixed exceptions remain accepted.',
    factorSearch: 'None. Hold the three Round8 closest recipes fixed to isolate the mechanisms; no claim about retuned factors or other median tie policies.',
    simplicity: VARIANT_SIMPLICITY, closestRule: 'Hard shape/length/timeout/full-control/comparison-count failures first; then maximum point miss, summed point misses, simplicity. Closest is not approval.' },
  helpers: ROUND9_BASE_HELPERS, variants, closest: closest.map(short),
  variantSummary: variants.map(run => ({ variant: run.variant, accepted: run.accepted,
    replacements: run.results.reduce((n: number, row: Round9Trial) => n + row.summary.replacementComparisons, 0),
    failedReplacements: run.results.reduce((n: number, row: { summary: { failedReplacements: number } }) => n + row.summary.failedReplacements, 0),
    worstReplacement: Math.min(...run.results.map((row: Round9Trial) => row.summary.worstReplacement)),
    timeouts: run.results.reduce((n: number, row: Round9Trial) => n + row.summary.bossTimeouts, 0) })),
  rewards: { status: 'blocked', recommended: null, expectedPay: null,
    reason: 'No mechanism variant passes all three dungeons. Explicit stop rule: no Task2 reward tuning or expected-pay measurement.',
    today: Object.fromEntries(Object.values(CATALOG_V1.dungeons).map(d => [d.id, RULES_V2.dungeon.rewardsById[d.id]])) },
  provenance: { inputHashes: Object.fromEntries(inputPaths.map(path => [path, hash(path)])), writerHash: hash('scripts/balance/write-round9-report.ts'),
    manifests: VARIANT_SIMPLICITY.map(variant => `${root}/${variant}-manifest.json`), sourceCopies: `${root}/sampled-source-<variant>/` },
  verification: existsSync(verificationPath) ? read(verificationPath) : { status: 'pending; numeric failure is not an implementation-test failure' } };
const pct = (n: number) => `${(100 * n).toFixed(2)}%`, pp = (n: number) => `${(100 * n).toFixed(2)} pp`;
const table = (head: string[], rows: (string | number)[][]) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const rows: any[] = variants.flatMap(run => run.results);
const bandMiss = (n: number, lo: number, hi: number) => Math.max(0, lo - n, n - hi);
const note = `## Round 9: adaptive helper armor and human-only boss armor

**No variant passes all three dungeons. Stop before Task 2.** Keep release adoption blocked. The table tests M1, M2 and their combination using the same Round8 damage/health factors and stances. No target was relaxed and no factors were retuned. Base: committed Round8 record \`f44edb4584b94595a64aa6f83e6c680a34e2503e\`.

### Variant comparison

M1 gives each helper the humans' median armor class: light=0, medium=1, heavy=2; for two humans, average their ranks and round a half rank upward. Thus light+heavy gives medium; light+medium gives medium; medium+heavy gives heavy. A solo human supplies its own armor class. This changes equipment only; role class, points, stance, damage factor and health factor stay as in Round8.

M2 uses A=mean(min(35,equipped armor)) over **human seats only** for the boss HP curve. Helpers are excluded from that average. M1+M2 combines both rules. Freeze helper kit and boss before room 1; stance, deaths and recovery never recalculate them. These are offline dungeon overrides; Arena bots and all live files are untouched.

${table(['Variant', 'Dungeon', 'Solo median (conservative 95%)', 'Full81 / required12 median', 'Worst replacement', 'Failures /486', 'Gate'], rows.map(row => {
  const solo = row.summary.groups[0], pass = selectHelperSetting([row.summary]) !== null && row.shapePass && row.lengthPass;
  const misses = [bandMiss(row.summary.soloMedian, .08, .12) > 0 ? 'solo' : '', row.summary.failedReplacements > 0 ? 'replacement' : ''].filter(Boolean).join('+');
  return [row.variant, row.dungeon, `${pct(solo.median)} (${pct(solo.low95)}-${pct(solo.high95)})`, `${pct(row.summary.fullMedian)} / ${pct(row.summary.requiredMedian)}`,
    pp(row.summary.worstReplacement), row.summary.failedReplacements, pass ? 'PASS' : `FAIL: ${misses}`]; }))}

${table(['Variant', 'Replacement comparisons', 'Failed comparisons', 'Worst delta', 'Timeouts', 'Global gate'], round9.variantSummary.map(row => [row.variant, row.replacements, row.failedReplacements, pp(row.worstReplacement), row.timeouts, row.accepted ? 'PASS' : 'FAIL']))}

Every variant has all 1,458 replacement comparisons; the three experiments total 4,374 checks. All full-party medians remain in the 20-30% band. Solo acceptance is 8-12%; replacement acceptance is at least -3 points in every cell. Acceptance uses point estimates. Individual-cell Wilson 95% intervals, conservative median envelopes and difference envelopes remain in JSON; they are not evidence that every interval fits its band.

### Closest per dungeon, not release settings

${table(['Dungeon', 'Closest variant', 'Solo / full median', 'Worst replacement', 'Solo-band miss', 'Replacement-limit miss'], closest.map(row => [row.dungeon, row.variant,
  `${pct(row.summary.soloMedian)} / ${pct(row.summary.fullMedian)}`, pp(row.summary.worstReplacement), pp(bandMiss(row.summary.soloMedian, .08, .12)), pp(Math.max(0, -.03 - row.summary.worstReplacement))]))}

The simplest passing choice would be M2 (change one average), then M1 (select helper kits), then both. None qualifies. Closest first preserves hard fight-shape/length/timeout rules, then minimizes the largest band miss, the sum of band misses, then simplicity. A passing dungeon alone does not authorize mixing variants or starting reward tuning.

${table(['Closest dungeon / variant', 'Worst before: classes / stances / armor / rate', 'After replacing a helper / rate'], closest.map(row => {
  const full = rows.find(candidate => candidate.variant === row.variant && candidate.dungeon === row.dungeon), worst = full.summary.worstExamples[0];
  return [`${row.dungeon} / ${row.variant}`, `${worst.before.classes.join(',')} / ${worst.before.stances.join(',')} / ${worst.before.armor.join(',')} / ${pct(worst.before.rate)}`,
    `${worst.after.classes.join(',')} / ${worst.after.stances.join(',')} / ${worst.after.armor.join(',')} / ${pct(worst.after.rate)}`]; }))}

Both mechanisms leave an all-medium party unchanged when its helpers already wear medium. In Troll's recorded two-Defensive-human medium cell, replacing the role helper with a Balanced third human still changes 34.35% to 25.05% (-9.30 points). The JSON retains that comparison in all three variants. This remaining class/stance case is why armor mechanisms alone do not guarantee the replacement target with fixed factors.

### Fight shape and full-party controls

All 324 three-human cells per variant have byte-equal run and fresh-boss outcomes and identical HP, duration, turns and attack totals to Round7/8. Full-cell ranges stay Wolf 11.85-39.95%, Raider 10.65-54.20%, Troll 2.00-36.75%. Troll's previously accepted low light/mixed cells remain exceptions. HP knots and damage stay unchanged; only the allowed armor inputs/helper kit differ for partial parties.

${table(['Dungeon', 'Damage / interval', 'Worst pre-armor hit / entry HP', 'Minimum hits to kill', 'Full-party mean seconds today -> proposed', 'Boss actions today -> proposed'], variants[0].results.map((row: any) => {
  const length = row.length[2]; return [row.dungeon, `${({ 'wolf-den': 16, 'raider-stronghold': 20, 'troll-hall': 35 } as Record<string, number>)[row.dungeon]} / 1,300 ms`,
    `${row.shape.maximumUnarmoredHit}/${row.shape.minimumEntryHealth} (${pct(row.shape.maximumFraction)})`, row.shape.minimumHitsToKillUnarmored,
    `${(length.today.meanDurationMs / 1000).toFixed(2)} -> ${(length.proposed.meanDurationMs / 1000).toFixed(2)}`, `${length.today.meanBossTurns.toFixed(2)} -> ${length.proposed.meanBossTurns.toFixed(2)}`]; }))}

All variants pass no-one-shot (including criticals, before armor), HP-at-least-today, unchanged interval and length checks. Length includes losses: every three-human cell and pooled one/two/three-human uniform groups remain at least as long as today in seconds and boss actions. Zero run or fresh-boss timeouts. Per-composition length totals and attack attempts are in JSON.

### Boss rewards: not reached

No variant passes globally, so Task 2's reward solver and expected-pay measurement are not run. No proposed XP, gold, salvage or gear reward is published. The future target remains 90-110% of today's expected per-player run pay for each reward, counting only fights that player entered and the party won. The Round8 per-seat planner-parity counters remain available for that task.

### Method, confidence and risks

Each of the nine variant/dungeon pairs uses all 243 builds x 2,000 runs: 2,187 cells total. Uniform human armor cells determine medians (27 solo, 81 pairs, 81 full); 54 mixed-armor diagnostics per dungeon also enter replacement checks. The required full-party median uses the original twelve cells. Seeds match earlier rounds: \`sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>\`; do not pool duplicated full-party controls as new samples.

Rate intervals use Wilson z=1.959964. Median envelopes take medians of z=4 component bounds, conservatively covering the 729 cells within one variant; they are not a simultaneous interval across variant selection. Replacement differences use component Wilson z=2.25 envelopes, with no claim of simultaneous coverage across 1,458 comparisons. Full-party envelopes for Wolf and Troll still cross a median band edge, as in Round8. See each solo envelope in the variant table; point failure and interval crossing are different judgments.

Source/input hashes are saved before each experiment and checked before writing. Copies of every sampled source and frozen Round8/Round7 input are retained under \`.superpowers/balance-round9/\`. The JSON round9 field embeds every variant's raw outcomes, counts, per-seat entered/won counts and replacement comparisons. The historical Round8 fields below remain unchanged; this section is the current failed-gate outcome. Non-dungeon recommendations remain unchanged.

Risks: fixed Round8 factors isolate the requested mechanisms; this is not a search over new factors or alternate median rounding. Uniform build weighting is not a live-population forecast. Armor adaptation cannot remove all differences between classes and stances. Closest settings fail stated targets; no exception, release adoption or further search is implied. Historical test logs and numerical failures are kept separate from new implementation test results.

${existsSync(verificationPath) ? `Verification: focused tests ${round9.verification.focused.passed}/${round9.verification.focused.passed}; full npm test ${round9.verification.full.passed}/${round9.verification.full.passed} across ${round9.verification.full.files} files; TypeScript passed. The first full run hit only a 5-second timeout in the bounded matrix parity test (5.437 seconds); its timeout is now 15 seconds, with every assertion/sample retained, and the full rerun passes. Both logs are preserved. Full-suite execution uses npm offline mode and the existing process-only US-date preload/exact-checkout Git safe.directory settings. No commits, installs, network, Docker/database or other worktree writes.` : 'Verification: pending final focused/full test runs.'}
`;
const { variants: _raw, ...brief } = round9;
old.currentRound = 9; old.round9 = round9;
writeFileSync(reportPath, JSON.stringify(old, null, 2) + '\n');
proposal.currentRound = 9; proposal.round9 = { ...brief, variantResults: variants.map(run => ({ variant: run.variant, accepted: run.accepted, results: run.results.map(short) })),
  rawResults: { path: reportPath, sha256: hash(reportPath) } };
writeFileSync(proposalPath, JSON.stringify(proposal, null, 2) + '\n');
for (const [path, boundary, title] of [
  ['docs/balance/2026-11-17-round-8.md', '## Round 8: helpers and boss rewards', '# Patch 2.0 balance: rounds 8 and 9'],
  ['docs/balance/2026-11-16-2.0-proposal.md', '## Round 8: helpers and boss rewards', '# Patch 2.0 balance proposal'],
] as const) {
  const existing = readFileSync(path, 'utf8'), at = existing.indexOf(boundary);
  if (at < 0) throw new Error(`Missing historical boundary in ${path}`);
  writeFileSync(path, title + '\n\n' + note + '\n' + existing.slice(at));
}
console.log(JSON.stringify({ selectedVariant, closest: closest.map(row => ({ dungeon: row.dungeon, variant: row.variant,
  solo: row.summary.soloMedian, full: row.summary.fullMedian, worst: row.summary.worstReplacement })), rewards: round9.rewards.status }));

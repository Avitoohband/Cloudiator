// Level-30 adapter around the archived level-20 season sampler. All game decisions run on retained v3 APIs.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [outputDirectory, freshSeedPrefix] = process.argv.slice(2);
const evidence = resolve(root, outputDirectory ?? '.superpowers/pve30/leagues');
const within = relative(root, evidence).replaceAll('\\', '/');
if (!within.startsWith('.superpowers/pve30/')) throw new Error('Use a new PvE30 evidence directory');
if (freshSeedPrefix && (!/^pve30-retune-[a-z0-9-]+$/.test(freshSeedPrefix))) throw new Error('Use a distinct retune seed prefix');
const git = (...args) => execFileSync('git', ['-c', `safe.directory=${resolve(root).replaceAll('\\', '/')}`, ...args], {
  cwd: root, encoding: 'utf8', windowsHide: true,
});
const referenceCommit = git('rev-parse', 'b77cf78').trim();
const archived = name => git('show', `${referenceCommit}:scripts/balance/${name}`);
const imports = relative(evidence, resolve(root, 'supabase')).replaceAll('\\', '/');
function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) throw new Error(`Unexpected cap sampler source around ${before}`);
  return source.replace(before, () => after);
}
const originalSeason = archived('caps-league.ts');
const originalProgression = archived('caps-progression.ts');
let season = originalSeason.replaceAll("'../../supabase/", `'${imports}/`);
season = replaceOnce(season, 'const LEVEL_CAP = 20;', 'const LEVEL_CAP = 30;');
season = replaceOnce(season, 'const POINT_CAP = 100;', 'const POINT_CAP = 140;');
season = replaceOnce(season, 'platinum: 65, diamond: 69, champion: 73', 'platinum: 80, diamond: 100, champion: 108');
const rosterSeeds = freshSeedPrefix ? [0, 1].map(index => `${freshSeedPrefix}:roster-${index}`) : ['caps-league-roster-0', 'caps-league-roster-1'];
if (freshSeedPrefix) season = replaceOnce(season, "['caps-league-roster-0', 'caps-league-roster-1']", JSON.stringify(rosterSeeds));
let progression = originalProgression.replaceAll("'../../supabase/", `'${imports}/`);
progression = replaceOnce(progression, 'const maximumLevel = 20;', 'const maximumLevel = 30;');
progression = replaceOnce(progression, 'const maximumPoints = 100;', 'const maximumPoints = 140;');
progression = replaceOnce(progression, 'const levels = [1, 3, 7, 12, 15, 19, 20];', 'const levels = [14, 15, 16, 17, 19, 20, 21, 22, 24, 25, 26, 27, 29, 30];');
progression = replaceOnce(progression, '  let earned = 99;', '  let earned = 139;');
progression = replaceOnce(progression, 'cappedTrainingAllowance(20));', 'cappedTrainingAllowance(30));');
progression = progression.replaceAll('xpToLevel20', 'xpToLevel30').replaceAll('successesFor19000Xp', 'successesFor43500Xp')
  .replaceAll('cappedXp(20, 0,', 'cappedXp(30, 0,');
const projectionPath = 'scripts/balance/pve30-arena-projection.ts';
const projectionImport = relative(evidence, resolve(root, projectionPath)).replaceAll('\\', '/');
const arena = freshSeedPrefix ? `import { prorateArenaAllocation } from ${JSON.stringify(projectionImport)};
import type { Attributes } from '${imports}/functions/_shared/domain/types.ts';
export type ArenaClippedAttribute = 'strength' | 'precision' | 'vitality';
export function clipArenaAllocations<T extends { allocations: Attributes }>(build: T, clipped: readonly ArenaClippedAttribute[]): T {
  return clipped.length ? { ...build, allocations: prorateArenaAllocation(build.allocations) } : build;
}
` : `export type ArenaClippedAttribute = 'strength' | 'precision' | 'vitality';
export function clipArenaAllocations<T extends { allocations: Record<string, number> }>(build: T, clipped: readonly ArenaClippedAttribute[]): T {
  const spent = Object.values(build.allocations).reduce((sum, value) => sum + value, 0);
  if (spent <= 130 || !clipped.length) return build;
  const allocations = { ...build.allocations };
  for (const key of clipped) allocations[key] = Math.floor(allocations[key] * 130 / spent);
  return { ...build, allocations };
}
`;

// The published histogram is an aggregate. Find admissible integer pairs without resolving any player identity.
const histogramPath = resolve(root, '../logs/p20-caps-prod-impact-20261126/histogram.json');
const histogramSource = readFileSync(histogramPath, 'utf8');
const histogram = JSON.parse(histogramSource.replace(/^\uFEFF/, ''));
const baseThresholds = [0, 25, 60, 80, 100, 120];
const capThresholds = [0, 25, 60, 80, 100, 108];
const orderedLeagues = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion'];
const production = histogram.map(row => {
  const old = Number(row.capped_index), baseline = Number(row.v3_index), gear = row.gear_part;
  const projected = new Set();
  for (let level = baseline === old ? 1 : 21; level <= baseline / 2; level++) {
    const earnedBucket = baseline - 2 * level - gear;
    if (earnedBucket >= 2 && 2 * Math.min(level, 20) + Math.min(earnedBucket, 20) + gear === old) {
      projected.add(2 * Math.min(level, 30) + Math.min(earnedBucket, 28) + gear);
    }
  }
  if (!projected.size) throw new Error('Histogram row does not fit the archived indices');
  const stored = orderedLeagues.indexOf(row.stored_league);
  const placement = (index, thresholds) => Math.max(stored, thresholds.findLastIndex(value => value <= index));
  return { players: row.players, stored: row.stored_league, baselineIndex: baseline, candidateIndex: [Math.min(...projected), Math.max(...projected)],
    baselineLeague: orderedLeagues[placement(baseline, baseThresholds)],
    candidateLeagues: [...new Set([...projected].sort((a, b) => a - b).map(index => orderedLeagues[placement(index, capThresholds)]))] };
});
const totals = Object.fromEntries(orderedLeagues.map(league => [league, {
  baseline: production.reduce((sum, row) => sum + row.players * Number(row.baselineLeague === league), 0),
  candidateMinimum: production.reduce((sum, row) => sum + row.players * Number(row.candidateLeagues.length === 1 && row.candidateLeagues[0] === league), 0),
  candidateMaximum: production.reduce((sum, row) => sum + row.players * Number(row.candidateLeagues.includes(league)), 0),
}]));
const witnesses = [
  { name: 'rare tier-30 Sunbreak Blade and Summit Shield with Helm, Plate and Boots', score: 4 * 39 + 2 * (11.7 + 10.4 + 18.2 + 6.5) },
  { name: 'rare tier-30 Horizon Bow with Helm, Plate and Boots', score: 4 * 37.7 / 1.1 + 2 * (10.4 + 18.2 + 6.5) },
].map(({ name, score }) => ({ name, gearScore: Math.floor(score * 100) / 100, index: 88 + Math.floor(score / 10) }));

const sha256 = content => createHash('sha256').update(content).digest('hex');
const sources = { 'caps-league.ts': season, 'caps-progression.ts': progression, 'caps-arena.ts': arena };
mkdirSync(evidence, { recursive: true });
for (const [name, source] of Object.entries(sources)) writeFileSync(resolve(evidence, name), source, { flag: 'wx' });
const inputs = {
  referenceCommit, sourceCommit: git('rev-parse', 'HEAD').trim(), node: process.version,
  launcher: sha256(readFileSync(fileURLToPath(import.meta.url))), histogram: sha256(histogramSource),
  approvedSpec: sha256(readFileSync(resolve(root, 'docs/superpowers/specs/2026-11-26-pve30-design.md'))),
  candidateArenaProjection: freshSeedPrefix ? { path: projectionPath, sha256: sha256(readFileSync(resolve(root, projectionPath))) } : null,
  seedRanges: rosterSeeds.map(base => ({ base, rosterPlayers: [`${base}:player:0`, `${base}:player:191`],
    attendance: [`${base}:attendance:5:0:p0`, `${base}:attendance:6:27:p191`], evenings: [`${base}:evening:5:0`, `${base}:evening:6:27`],
    ranges: { player: [0, 191], season: [5, 6], evening: [0, 27], boutRound: [1, 3] } })),
  original: { season: sha256(originalSeason), progression: sha256(originalProgression) },
  adapters: Object.fromEntries(Object.entries(sources).map(([name, source]) => [name, sha256(source)])),
  domainSources: Object.fromEntries(readdirSync(resolve(root, 'supabase/functions/_shared/domain')).filter(name => name.endsWith('.ts'))
    .sort().map(name => [name, sha256(readFileSync(resolve(root, 'supabase/functions/_shared/domain', name)))])),
};
writeFileSync(resolve(evidence, 'inputs.json'), JSON.stringify(inputs, null, 2) + '\n', { flag: 'wx' });
const { runCapsLeague } = await import(pathToFileURL(resolve(evidence, 'caps-league.ts')).href);
const { runCapsProgression } = await import(pathToFileURL(resolve(evidence, 'caps-progression.ts')).href);
const league = runCapsLeague(['strength', 'precision', 'vitality']);
const progress = runCapsProgression();
const summary = Object.fromEntries(['uncapped', 'capped'].map(policy => {
  const seasons = league.cohorts.flatMap(cohort => cohort[policy].seasons);
  const byLeague = seasons.flatMap(season => season.activityByLeague);
  const sum = (rows, key) => rows.reduce((total, row) => total + row[key], 0);
  return [policy, { maxRatio: Math.max(...seasons.map(season => season.highestPairedStrengthRatio)),
    timeouts: sum(seasons, 'timeouts'), eligibleEveningSeats: sum(byLeague, 'eligibleEveningSeats'),
    enteredEveningSeats: sum(byLeague, 'enteredEveningSeats'), humanBoutSeats: sum(byLeague, 'humanBoutSeats'),
    fillInSeats: sum(byLeague, 'fillInSeats'), promotions: seasons.reduce((total, season) => total + season.promotions.length, 0),
    demotions: seasons.reduce((total, season) => total + season.demotions.length, 0),
    holdsLifted: seasons.reduce((total, season) => total + season.lifts.length, 0) }];
}));
const projection = { people: production.reduce((sum, row) => sum + row.players, 0), totals, rows: production, witnesses };
writeFileSync(resolve(evidence, 'raw.json'), JSON.stringify({ inputs, projection, league, progress }, null, 2) + '\n', { flag: 'wx' });
writeFileSync(resolve(evidence, 'summary.json'), JSON.stringify({ inputs, projection, summary, progress }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ totals, witnesses, summary }, null, 2));
if (summary.capped.maxRatio > 2 || summary.capped.timeouts || witnesses.some(witness => witness.index < 108)) process.exitCode = 1;

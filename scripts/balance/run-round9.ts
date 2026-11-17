// Offline paired-seed experiment. Usage: node scripts/balance/run-round9.ts M1|M2|M1+M2 [--out dir]
// Evidence inputs are frozen copies of the committed round8 records, prepared before any samples.
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { dungeonScenarios, comparableProgressions } from './round-four-dungeons.ts';
import { summarizeHelperCells, type HelperRecipe } from './round-eight-dungeons.ts';
import { ARMOR_DUNGEONS } from './round-seven-dungeons.ts';
import { bossHitShape, summarizeBossLength } from './round-six-dungeons.ts';
import { ROUND9_BASE_HELPERS, VARIANT_SIMPLICITY, chooseRound9Variant, measureRound9Scenario, type ArmorVariant } from './round-nine-dungeons.ts';
import { wilson } from './sims.ts';

const variant = process.argv[2] as ArmorVariant;
if (!VARIANT_SIMPLICITY.includes(variant)) throw new Error('Use M1, M2 or M1+M2');
const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error('Missing --out directory');
const out = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : '.superpowers/balance-round9');
mkdirSync(out, { recursive: true });
const paths = ['.superpowers/balance-round9/plan.md', '.superpowers/balance-round9/input-round8.json', '.superpowers/balance-round9/input-proposal.json',
  ...readdirSync('scripts/balance').filter(path => /\.(ts|mjs)$/.test(path)).map(path => `scripts/balance/${path}`),
  ...readdirSync('supabase/functions/_shared/domain').filter(path => path.endsWith('.ts')).map(path => `supabase/functions/_shared/domain/${path}`)];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const manifest = { round: 9, variant, baseCommit: 'f44edb4584b94595a64aa6f83e6c680a34e2503e', fights: 2000,
  node: process.version, startedAt: new Date().toISOString(), sourceHashes,
  seed: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>', helpers: ROUND9_BASE_HELPERS };
writeFileSync(join(out, `${variant}-manifest.json`), JSON.stringify(manifest, null, 2));
for (const [path, expected] of Object.entries(sourceHashes)) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error(`Changed input ${path}`);
  const copy = join(out, `sampled-source-${variant}`, path);
  mkdirSync(dirname(copy), { recursive: true }); writeFileSync(copy, bytes);
}
const prior = JSON.parse(readFileSync('.superpowers/balance-round9/input-round8.json', 'utf8'));
const proposal = JSON.parse(readFileSync('.superpowers/balance-round9/input-proposal.json', 'utf8'));
const compact = (row: ReturnType<typeof measureRound9Scenario>) => {
  const { party, ...cell } = row;
  return { ...cell, entryFighters: party.map(unit => ({ role: unit.role, seat: unit.seat, classId: unit.snapshot.classId,
    stance: unit.snapshot.stance ?? 'balanced', health: unit.snapshot.maxHealth, damage: unit.snapshot.baseDamage, armor: unit.snapshot.armor,
    intervalMs: unit.snapshot.attackIntervalMs })) };
};
const key = (cell: { classes: readonly string[]; stances: readonly string[]; kit: string }) => `${cell.classes.join()}/${cell.stances.join()}/${cell.kit}`;
const results = [];
for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
  const baseRecipe: HelperRecipe = prior.results.find((row: { dungeon: string }) => row.dungeon === dungeon.id).recipe;
  if (JSON.stringify(baseRecipe) !== JSON.stringify(ROUND9_BASE_HELPERS[dungeon.id])) throw new Error('Round8 recipe was retuned');
  const cells: ReturnType<typeof compact>[] = [];
  for (const scenario of dungeonScenarios()) {
    cells.push(compact(measureRound9Scenario(dungeon, scenario, variant, 2000)));
    if (cells.length % 27 === 0) console.log(JSON.stringify({ variant, dungeon: dungeon.id, cells: cells.length }));
  }
  const summary = summarizeHelperCells(cells, baseRecipe);
  const full = cells.filter(row => row.humans === 3), previous = prior.results.find((row: { dungeon: string }) => row.dungeon === dungeon.id).cells;
  const unchangedFullCells = full.filter(cell => {
    const old = previous.find((row: Parameters<typeof key>[0]) => key(row) === key(cell));
    return old && (['outcomes', 'freshOutcomes', 'wins', 'totalBossDurationMs', 'totalBossTurns', 'totalBossAttacks', 'totalPartyAttacks'] as const).every(field => cell[field] === old[field])
      && JSON.stringify(cell.boss) === JSON.stringify(old.boss);
  }).length;
  const today = proposal.bossMatrix.filter((row: { id: string; candidate: string }) => row.id === dungeon.id && row.candidate === 'today');
  const length = [1, 2, 3].map(humans => ({ humans,
    today: summarizeBossLength(today.filter((row: { humans: number; kit: string }) => row.humans === humans && row.kit !== 'mixed')),
    proposed: summarizeBossLength(cells.filter(row => row.humans === humans && row.kit !== 'mixed')) }));
  const fullCellLengthPass = full.every(cell => {
    const before = today.find((row: Parameters<typeof key>[0]) => key(row) === key(cell));
    return cell.meanBossDurationMs >= before.meanBossDurationMs && cell.meanBossTurns >= before.meanBossTurns;
  });
  const shape = bossHitShape(dungeon, full[0].boss);
  const shapePass = shape.noOneShotPass && shape.intervalPass && cells.every(cell => cell.boss.maxHp >= dungeon.major.maxHp && cell.boss.damage === ARMOR_DUNGEONS[dungeon.id].damage);
  const lengthPass = fullCellLengthPass && length.every(row => row.proposed.meanDurationMs >= row.today.meanDurationMs && row.proposed.meanBossTurns >= row.today.meanBossTurns);
  const replacements = comparableProgressions(cells).map(({ before, after }) => {
    const [bl, bh] = wilson(before.wins, before.fights, 2.25), [al, ah] = wilson(after.wins, after.fights, 2.25);
    const delta = after.winRate - before.winRate;
    return { before: key(before), after: key(after), delta, low95: al - bh, high95: ah - bl, pass: delta >= -.03 - 1e-12 };
  });
  const result = { variant, dungeon: dungeon.id, summary, shapePass, lengthPass, unchangedFullCells, shape, length, fullCellLengthPass,
    fullMinimum: Math.min(...full.map(row => row.winRate)), fullMaximum: Math.max(...full.map(row => row.winRate)), replacements, cells };
  results.push(result);
  console.log(JSON.stringify({ variant, dungeon: dungeon.id, solo: summary.soloMedian, full: summary.fullMedian, required: summary.requiredMedian,
    worst: summary.worstReplacement, failed: summary.failedReplacements, shapePass, lengthPass, unchangedFullCells }));
}
for (const [path, expected] of Object.entries(sourceHashes)) if (hash(path) !== expected) throw new Error(`Changed sampled input ${path}`);
writeFileSync(join(out, `${variant}-results.json`), JSON.stringify({ ...manifest, accepted: chooseRound9Variant(results) === variant, results }, null, 2) + '\n');
console.log(JSON.stringify({ variant, accepted: chooseRound9Variant(results) === variant }));

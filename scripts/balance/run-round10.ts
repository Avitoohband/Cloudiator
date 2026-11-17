// Task2 fight measurements only; rewards do not affect combat. Node22, offline, no live writes.
// Usage: node scripts/balance/run-round10.ts <dungeon> [--out directory]
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { TODAY } from './proposal.ts';
import { dungeonScenarios, comparableProgressions } from './round-four-dungeons.ts';
import { summarizeHelperCells } from './round-eight-dungeons.ts';
import { measureArmorDungeonScenario } from './round-seven-dungeons.ts';
import { bossHitShape, summarizeBossLength } from './round-six-dungeons.ts';
import { ROUND9_BASE_HELPERS } from './round-nine-dungeons.ts';
import { ROUND10_DUNGEONS, measureFinalDungeonScenario } from './round-ten-dungeons.ts';
import { wilson } from './sims.ts';

const id = process.argv[2] as Dungeon['id'], dungeon = CATALOG_V1.dungeons[id];
if (!Object.hasOwn(CATALOG_V1.dungeons, id)) throw new Error('Use wolf-den, raider-stronghold or troll-hall');
const outIndex = process.argv.indexOf('--out');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error('Missing --out directory');
const out = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : '.superpowers/balance-round10');
mkdirSync(out, { recursive: true });
// Exact transitive combat inputs. Reward solver/report writers are not combat dependencies.
const sources = ['.superpowers/balance-round10/plan.md', '.superpowers/balance-round10/input-round9.json',
  ...['round-ten-dungeons', 'round-nine-dungeons', 'round-eight-dungeons', 'round-seven-dungeons', 'round-six-dungeons', 'round-four-dungeons',
    'proposal', 'proposal-combat', 'sims', 'round-four-weapons', 'round-five-weapons', 'run-round10'].map(name => `scripts/balance/${name}.ts`),
  ...readdirSync('supabase/functions/_shared/domain').filter(path => path.endsWith('.ts')).map(path => `supabase/functions/_shared/domain/${path}`)];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(sources.map(path => [path, hash(path)]));
const manifest = { baseCommit: '163eedd2434abd9e30e72fae023e8595edae780c', round: 10, dungeon: id, fights: 2000, node: process.version,
  startedAt: new Date().toISOString(), sourceHashes, seed: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>', setting: ROUND10_DUNGEONS[id] };
writeFileSync(join(out, `${id}-manifest.json`), JSON.stringify(manifest, null, 2));
for (const [path, expected] of Object.entries(sourceHashes)) {
  const bytes = readFileSync(path);
  if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error(`Changed input ${path}`);
  const copy = join(out, `sampled-source-${id}`, path); mkdirSync(dirname(copy), { recursive: true }); writeFileSync(copy, bytes);
}
const prior = JSON.parse(readFileSync('.superpowers/balance-round10/input-round9.json', 'utf8')).round9.variants
  .find((run: { variant: string }) => run.variant === ROUND10_DUNGEONS[id].variant).results.find((row: { dungeon: string }) => row.dungeon === id);
const compact = (row: ReturnType<typeof measureFinalDungeonScenario> | ReturnType<typeof measureArmorDungeonScenario>) => {
  const { party, ...cell } = row;
  return { ...cell, entryFighters: party.map(unit => ({ role: unit.role, seat: unit.seat, classId: unit.snapshot.classId, stance: unit.snapshot.stance,
    health: unit.snapshot.maxHealth, damage: unit.snapshot.baseDamage, armor: unit.snapshot.armor, intervalMs: unit.snapshot.attackIntervalMs })) };
};
const key = (cell: { classes: readonly string[]; stances: readonly string[]; kit: string }) => `${cell.classes.join()}/${cell.stances.join()}/${cell.kit}`;
const baseline: ReturnType<typeof compact>[] = [], proposed: ReturnType<typeof compact>[] = [];
for (const scenario of dungeonScenarios()) {
  baseline.push(compact(measureArmorDungeonScenario(dungeon, TODAY, scenario, 2000, 'current')));
  proposed.push(compact(measureFinalDungeonScenario(dungeon, scenario, 2000)));
  if (proposed.length % 27 === 0) console.log(JSON.stringify({ dungeon: id, cellsPerPhase: proposed.length }));
}
for (const row of proposed) {
  const old = prior.cells.find((cell: Parameters<typeof key>[0]) => key(cell) === key(row));
  if (!old || !(['outcomes', 'freshOutcomes', 'wins', 'totalBossDurationMs', 'totalBossTurns', 'totalBossAttacks', 'totalPartyAttacks'] as const).every(field => old[field] === row[field])
    || JSON.stringify(old.boss) !== JSON.stringify(row.boss) || JSON.stringify(old.memberWins) !== JSON.stringify(row.memberWins)) throw new Error('Approved setting changed a Round9 fight or payout count');
}
const { failedReplacements: _historicalGate, ...summary } = summarizeHelperCells(proposed, ROUND9_BASE_HELPERS[id]);
const replacements = comparableProgressions(proposed).map(({ before, after }) => {
  const [bl, bh] = wilson(before.wins, before.fights, 2.25), [al, ah] = wilson(after.wins, after.fights, 2.25);
  return { before: key(before), after: key(after), delta: after.winRate - before.winRate, low95: al - bh, high95: ah - bl };
});
const shape = bossHitShape(dungeon, proposed[0].boss);
const length = [1, 2, 3].map(humans => ({ humans,
  today: summarizeBossLength(baseline.filter(row => row.humans === humans && row.kit !== 'mixed')),
  proposed: summarizeBossLength(proposed.filter(row => row.humans === humans && row.kit !== 'mixed')) }));
const full = proposed.filter(row => row.humans === 3);
const lengthsPass = length.every(row => row.proposed.meanDurationMs >= row.today.meanDurationMs && row.proposed.meanBossTurns >= row.today.meanBossTurns)
  && full.every(row => { const before = baseline.find(cell => key(cell) === key(row))!; return row.meanBossDurationMs >= before.meanBossDurationMs && row.meanBossTurns >= before.meanBossTurns; });
const shapePass = shape.noOneShotPass && shape.intervalPass && proposed.every(row => row.boss.maxHp >= dungeon.major.maxHp);
const finalHelperPass = lengthsPass && shapePass && summary.bossTimeouts === 0 && summary.fullMedian >= .2 && summary.fullMedian <= .3
  && summary.requiredMedian >= .2 && summary.requiredMedian <= .3;
for (const [path, expected] of Object.entries(sourceHashes)) if (hash(path) !== expected) throw new Error(`Changed simulation input ${path}`);
writeFileSync(join(out, `${id}-results.json`), JSON.stringify({ ...manifest, summary, replacements, replacementStatus: 'informational; no pass/fail',
  shape, lengthsPass, shapePass, finalHelperPass, length, baseline, proposed }, null, 2) + '\n');
console.log(JSON.stringify({ dungeon: id, finalHelperPass, solo: summary.soloMedian, full: summary.fullMedian, worst: summary.worstReplacement }));

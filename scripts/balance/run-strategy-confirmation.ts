// Offline follow-up for the original Hardest hitter selector.
// Run: node scripts/balance/run-strategy-confirmation.ts [fresh-evidence-directory]
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { hiredRolesFor, type DungeonRunInput, type DungeonRunPlan, type DungeonSeat, type planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { buildAt, loadTargets, sourceHashes } from './verify-v3.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseCommit = '4f49d5b39248ed1e9c504854f46f7a065650edb0';
const shared = 'supabase/functions/_shared';
const sourceReport = '.superpowers/strategy-sim-evidence/source-manifest.json';
const proposal = 'docs/balance/2026-11-16-2.0-proposal.json';
const report = 'docs/balance/2026-11-26-strategy-confirmation';
const samplesPerPanel = 10_000;
const cap = 0.05;
const panels = ['primary', 'holdout'] as const;
type Panel = typeof panels[number];
type Shard = { panel: Panel; seedPrefix: string; first: number; limit: number; out: string; input: DungeonRunInput };
type Sample = { seed: string; baselinePlanSha256: string; parity: boolean; baseline: Outcome; hardest: Outcome };
type Outcome = { salvagePerHuman: number; bossCleared: boolean; roomClears: number; remainingHpAfterRoomTwo: number; firstRoomTwoTarget: string | null };

const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const json = (file: string, data: unknown) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const docPath = (file: string) => relative(root, file).replaceAll('\\', '/');
const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\', '/').replace(/\/$/, '')}`, ...args], { cwd: root, windowsHide: true });

function saveSnapshot(file: string, bytes: Buffer, out: string) {
  const to = resolve(out, file);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes, { flag: 'wx' });
  return sha(bytes);
}

function pinSources(out: string) {
  if (git('rev-parse', 'HEAD').toString().trim() !== baseCommit) throw new Error('Run on the registered v3 baseline');
  const candidate = sourceHashes();
  const original = JSON.parse(readFileSync(resolve(root, sourceReport), 'utf8')) as { candidateHashes: Record<string, string> };
  const sharedCandidates = Object.keys(candidate).filter(file => file.startsWith(`${shared}/`));
  for (const file of sharedCandidates) {
    if (candidate[file] !== original.candidateHashes[file]) throw new Error(`Original candidate changed: ${file}`);
    if (saveSnapshot(file, readFileSync(resolve(root, file)), resolve(out, 'candidate')) !== candidate[file]) {
      throw new Error(`Candidate changed while registering sources: ${file}`);
    }
  }
  const files = git('ls-tree', '-r', '--name-only', baseCommit, `${shared}/domain`, `${shared}/contracts`)
    .toString().trim().split(/\r?\n/).filter(file => file.endsWith('.ts'));
  const baseline = Object.fromEntries(files.map(file => [file, saveSnapshot(file, git('show', `${baseCommit}:${file}`), resolve(out, 'baseline'))]));
  const manifest = { baseCommit, node: process.version, baseline, candidate, originalManifestSha256: sha(readFileSync(resolve(root, sourceReport))) };
  json(resolve(out, 'source-manifest.json'), manifest);
  return manifest;
}

function loadCohort(): DungeonRunInput {
  const row = loadTargets(JSON.parse(readFileSync(resolve(root, proposal), 'utf8'))).dungeons.find(row => row.id === 'troll-hall'
    && row.classes.join() === 'berserker,guardian,duelist' && row.armor.join() === 'light,light,light'
    && row.stances.join() === 'offensive,offensive,offensive');
  if (!row || hiredRolesFor(row.stances).length) throw new Error('Registered full-party Troll Hall cohort is missing');
  const seats: DungeonSeat[] = row.classes.map((classId, seat) => ({
    seat: seat as 0 | 1 | 2, kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
    level: row.level, build: { ...buildAt(row.level, classId, 'sword', row.armor[seat]), stance: row.stances[seat] },
  }));
  return { kind: 'dungeon', runId: 'verify-dungeon', slotIndex: 1, startsAtMs: RULES_V3.clock.slotMs,
    rulesVersion: 'v3', dungeonId: 'troll-hall', seats };
}

function outcome(plan: DungeonRunPlan): Outcome {
  const roomTwo = plan.fights.find(fight => fight.ordinal === 2)?.log;
  const firstStrike = roomTwo?.events.find(event => event.kind === 'attack' && event.attackerId.startsWith('party-'));
  return {
    salvagePerHuman: plan.outcomes.flatMap(seat => seat.rewards.loot).reduce((sum, item) =>
      sum + (item.catalogId === CATALOG_V1.salvage.id ? item.quantity : 0), 0) / plan.outcomes.length,
    bossCleared: plan.fights.some(fight => fight.ordinal === 4 && fight.won),
    roomClears: plan.fights.filter(fight => fight.ordinal < 4 && fight.won).length,
    remainingHpAfterRoomTwo: roomTwo?.participants.reduce((sum, unit, index) => sum + (unit.side === 0 ? roomTwo.finalHp[index] : 0), 0) ?? 0,
    firstRoomTwoTarget: firstStrike?.kind === 'attack' ? firstStrike.defenderId : null,
  };
}

function targeting(input: DungeonRunInput, targetPriority: 'lowest-health' | 'hardest-hitter'): DungeonRunInput {
  return { ...input, dungeonTargetingVersion: 1, seats: input.seats.map(seat => seat.kind === 'human' ? { ...seat, targetPriority } : seat) };
}

async function runShard(shard: Shard) {
  async function loadPlan(snapshot: string) {
    const base = resolve(shard.out, snapshot, shared, 'domain');
    const { planDungeonRun: plan } = await import(pathToFileURL(resolve(base, 'dungeon.ts')).href) as { planDungeonRun: typeof planDungeonRun };
    const { RULES_V3: rules } = await import(pathToFileURL(resolve(base, 'rules-v3.ts')).href) as { RULES_V3: typeof RULES_V3 };
    return { plan, rules };
  }
  const legacy = await loadPlan('baseline');
  const current = await loadPlan('candidate');
  const raw = resolve(shard.out, 'raw', `${shard.panel}-${shard.first}-${shard.limit - 1}.jsonl`);
  const defaultInput = targeting(shard.input, 'lowest-health');
  const hardestInput = targeting(shard.input, 'hardest-hitter');
  const lines: string[] = [];
  for (let n = shard.first; n < shard.limit; n++) {
    const seed = `${shard.seedPrefix}${n}`;
    const baseline = legacy.plan(shard.input, seed, legacy.rules);
    const baselineJson = JSON.stringify(baseline);
    const absent = current.plan(shard.input, seed, current.rules);
    const explicit = current.plan(defaultInput, seed, current.rules);
    const hardest = current.plan(hardestInput, seed, current.rules);
    const row: Sample = {
      seed, baselinePlanSha256: sha(baselineJson), parity: JSON.stringify(absent) === baselineJson && JSON.stringify(explicit) === baselineJson,
      baseline: outcome(baseline), hardest: outcome(hardest),
    };
    lines.push(JSON.stringify(row));
  }
  const body = lines.join('\n') + '\n';
  writeFileSync(raw, body, { flag: 'wx' });
  return { panel: shard.panel, first: shard.first, limit: shard.limit, raw: docPath(raw), sha256: sha(body) };
}

function spawn(shard: Shard) {
  return new Promise<Awaited<ReturnType<typeof runShard>>>((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: shard });
    worker.once('message', done);
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(new Error(`${shard.panel} shard exited ${code}`)); });
  });
}

function summarize(panel: Panel, shards: Awaited<ReturnType<typeof runShard>>[], prefix: string) {
  const raw = shards.filter(shard => shard.panel === panel).sort((a, b) => a.first - b.first);
  const rows = raw.flatMap(shard => {
    const bytes = readFileSync(resolve(root, shard.raw));
    if (sha(bytes) !== shard.sha256) throw new Error(`Sample hash mismatch ${shard.raw}`);
    return bytes.toString().trim().split('\n').map(line => JSON.parse(line) as Sample);
  });
  if (rows.length !== samplesPerPanel || rows.some((row, i) => row.seed !== `${prefix}${i}`)) throw new Error(`Unexpected sample range for ${panel}`);
  const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / rows.length;
  const before = mean(rows.map(row => row.baseline.salvagePerHuman));
  const after = mean(rows.map(row => row.hardest.salvagePerHuman));
  if (before <= 0) throw new Error(`Undefined relative drift for ${panel}`);
  const relative = after / before - 1;
  // Paired delta-method interval for the ratio of means. Both estimator terms share the same seed.
  const influence = rows.map(row => (row.hardest.salvagePerHuman - (1 + relative) * row.baseline.salvagePerHuman) / before);
  const standardError = Math.sqrt(influence.reduce((sum, value) => sum + value ** 2, 0) / (rows.length * (rows.length - 1)));
  const paired95 = [relative - 1.959964 * standardError, relative + 1.959964 * standardError];
  const parityFailures = rows.filter(row => !row.parity).length;
  return { panel, seeds: rows.length, before, after, relative, paired95, parityFailures,
    bossClear: [mean(rows.map(row => Number(row.baseline.bossCleared))), mean(rows.map(row => Number(row.hardest.bossCleared)))],
    roomTwo: { firstTargetChanged: rows.filter(row => row.baseline.firstRoomTwoTarget !== row.hardest.firstRoomTwoTarget).length,
      remainingHp: [mean(rows.map(row => row.baseline.remainingHpAfterRoomTwo)), mean(rows.map(row => row.hardest.remainingHpAfterRoomTwo))] },
    withinCap: Math.abs(relative) <= cap, raw };
}

async function main() {
  const out = resolve(root, process.argv[2] ?? '.superpowers/strategy-confirmation-evidence');
  const evidence = docPath(out);
  if (!evidence || evidence.startsWith('..') || existsSync(out)) throw new Error('Use a fresh evidence directory inside the worktree');
  mkdirSync(resolve(out, 'raw'), { recursive: true });
  const sources = pinSources(out);
  const input = loadCohort();
  const ranges = panels.map(panel => ({ panel, prefix: `cloudiator-strategy-2026-11-26-confirmation-v1-${panel}-`, first: 0, last: samplesPerPanel - 1 }));
  const registration = { registeredAt: new Date().toISOString(), cohort: input, ranges, samplesPerPanel, cap,
    comparison: 'Hardest hitter against independently loaded pre-strategy v3, with unstamped and explicit default byte parity checked for every seed',
    interval: 'Two-sided 95% paired delta-method interval for the ratio of salvage means minus one',
    sourceManifestSha256: sha(readFileSync(resolve(out, 'source-manifest.json'))) };
  json(resolve(out, 'seed-manifest.json'), registration);
  console.log(`Registered ${samplesPerPanel} fresh seeds per panel and both source snapshots in ${evidence}`);
  const workersPerPanel = Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2)));
  const step = Math.ceil(samplesPerPanel / workersPerPanel);
  const results = await Promise.all(ranges.map(async range => {
    const shards = await Promise.all(Array.from({ length: workersPerPanel }, (_, worker) => spawn({
      panel: range.panel, seedPrefix: range.prefix, first: worker * step, limit: Math.min((worker + 1) * step, samplesPerPanel), out, input,
    })));
    const panel = summarize(range.panel, shards, range.prefix);
    console.log(JSON.stringify({ ...panel, raw: undefined }));
    return panel;
  }));
  for (const [snapshot, hashes] of Object.entries({ baseline: sources.baseline, candidate: sources.candidate })) {
    for (const [file, digest] of Object.entries(hashes)) {
      const bytes = readFileSync(resolve(file.startsWith(`${shared}/`) ? resolve(out, snapshot) : root, file));
      if (sha(bytes) !== digest) throw new Error(`Pinned ${snapshot} source changed: ${file}`);
    }
  }
  const status = results.every(panel => panel.withinCap && panel.parityFailures === 0) ? 'PASS' : 'REVISE HARDEST HITTER';
  const payload = { status, baseCommit, evidence, registration, results };
  json(resolve(root, `${report}.json`), payload);
  const pct = (value: number) => `${(100 * value).toFixed(2)}%`;
  writeFileSync(resolve(root, `${report}.md`), [
    '# Troll Hall strategy confirmation', '', `**${status}**`, '',
    'The light-armored Offensive Berserker, Guardian and Duelist enter at the required level with standard gear and no potions or forge upgrades. Each panel compares 10,000 fresh seeds against the pre-strategy v3 planner.', '',
    '| Panel | Seeds | v3 salvage per human | Hardest hitter salvage per human | Observed drift | Paired 95% CI | Default parity mismatches |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...results.map(row => `| ${row.panel} | ${row.seeds.toLocaleString('en-US')} | ${row.before.toFixed(4)} | ${row.after.toFixed(4)} | ${pct(row.relative)} | ${row.paired95.map(pct).join(' to ')} | ${row.parityFailures} |`), '',
    'The 5% cap applies to the absolute observed drift in each panel. The paired interval estimates uncertainty in the ratio of means and preserves the seed pairing.', '',
    `Seed ranges and source hashes were registered before either panel ran. Both manifests, independently loaded source snapshots and the hashed raw samples are in \`${evidence}\`.`, '',
  ].join('\n'), { flag: 'wx' });
  console.log(status);
  process.exitCode = status === 'PASS' ? 0 : 1;
}

if (isMainThread) await main();
else parentPort!.postMessage(await runShard(workerData as Shard));

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { DungeonRunInput, DungeonRunPlan, DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { hiredRolesFor } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { buildAt } from './verify-v3.ts';
import { wilson } from './sims.ts';
import { rolesReferenceGates } from './roles-reference-gates.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baselineCommit = 'fc8976d97ae0b7870e2a4d8d3f5ceb97dc5e5e55';
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const contracts = `${shared}/contracts`;
const evidencePrefix = '.superpowers/roles-replacement-evidence';
const reportPath = 'docs/balance/2026-11-26-roles-sim';
const minimumReplacementDelta = -0.03;
const firstSampleCount = 2_000;
const maximumSampleCount = 10_000;
const seedPrefix = 'cloudiator-roles-2026-11-26-replacement-troll-hall-v1-';
const gitRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const local = (file: string) => relative(root, file).replaceAll('\\', '/');
const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, ...args], { cwd: root, windowsHide: true });

type Engine = Readonly<{
  plan: (input: DungeonRunInput, seed: string, rules: typeof RULES_V3) => DungeonRunPlan;
  rules: typeof RULES_V3;
}>;

function snapshot(file: string, bytes: Buffer, out: string) {
  const destination = resolve(out, file);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes, { flag: 'wx' });
  return hash(bytes);
}

function sourceManifest(out: string) {
  const head = git('rev-parse', 'HEAD').toString().trim();
  if (head !== baselineCommit) throw new Error(`Expected roles baseline ${baselineCommit}; got ${head}`);
  const legacy = git('ls-tree', '-r', '--name-only', head, domain, contracts).toString().trim().split(/\r?\n/)
    .filter(file => file.endsWith('.ts'));
  const baseline = Object.fromEntries(legacy.map(file => [file, snapshot(file, git('show', `${head}:${file}`), resolve(out, 'baseline'))]));
  const candidateFiles = [domain, contracts].flatMap(directory => readdirSync(resolve(root, directory)).filter(file => file.endsWith('.ts'))
    .map(file => `${directory}/${file}`)).sort();
  const candidate = Object.fromEntries(candidateFiles.map(file => [file, snapshot(file, readFileSync(resolve(root, file)), resolve(out, 'candidate'))]));
  const setupFiles = [
    'AGENTS.md', 'package.json', 'package-lock.json', 'tsconfig.json',
    'docs/balance/2026-11-16-2.0-proposal.json',
    'docs/superpowers/plans/2026-11-26-roles.md',
    'docs/superpowers/specs/2026-11-26-pve-roles-design.md',
    ...readdirSync(resolve(root, 'scripts/balance')).filter(file => file.endsWith('.ts')).sort().map(file => `scripts/balance/${file}`),
  ];
  const setup = Object.fromEntries(setupFiles.map(file => [file, snapshot(`${file}.source`, readFileSync(resolve(root, file)), resolve(out, 'setup'))]));
  return { registeredAt: new Date().toISOString(), baseCommit: head, node: process.version, baseline, candidate, setup };
}

async function loadEngine(out: string, variant: 'baseline' | 'candidate'): Promise<Engine> {
  const base = resolve(out, variant, domain);
  const { planDungeonRun: plan } = await import(pathToFileURL(resolve(base, 'dungeon.ts')).href);
  const { RULES_V3: rules } = await import(pathToFileURL(resolve(base, 'rules-v3.ts')).href);
  return { plan, rules };
}

function input(humansInParty: 2 | 3, rules: typeof RULES_V3): DungeonRunInput {
  const classes = ['berserker', 'guardian', 'duelist'] as const;
  const stances = ['defensive', 'defensive', 'balanced'] as const;
  const level = CATALOG_V1.dungeons['troll-hall'].requiredLevel;
  const humans: DungeonSeat[] = classes.slice(0, humansInParty).map((classId, seat) => ({
    kind: 'human', seat: seat as 0 | 1 | 2, gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
    level, build: { ...buildAt(level, classId, 'sword', 'medium'), stance: stances[seat] },
  }));
  const helpers: DungeonSeat[] = hiredRolesFor(stances.slice(0, humansInParty)).map((role, index) => ({
    seat: (humansInParty + index) as 0 | 1 | 2, kind: 'hireling', role,
  }));
  if (humans.length + helpers.length !== 3) throw new Error('Invalid registered replacement fixture');
  // Identical ids and clock in the two cohorts. Defenders share the same frozen builds, slot and initial seats.
  return { kind: 'dungeon', runId: 'roles-troll-hall-medium', slotIndex: 1, startsAtMs: rules.clock.slotMs,
    dungeonId: 'troll-hall', rulesVersion: rules.version, seats: [...humans, ...helpers] };
}

function explicitDefault(frozen: DungeonRunInput): DungeonRunInput {
  return { ...frozen, dungeonTargetingVersion: 1, seats: frozen.seats.map(seat => seat.kind === 'human'
    ? { ...seat, targetPriority: 'lowest-health' } : seat) };
}

function enabled(frozen: DungeonRunInput): DungeonRunInput {
  return { ...frozen, pveVersion: 'pve-v1', seats: frozen.seats.map(seat => seat.kind === 'human'
    ? { ...seat, pve: { version: 'pve-v1' as const, role: null } } : seat) } as DungeonRunInput;
}

function measure(plan: DungeonRunPlan, maximumDurationMs: number) {
  const texts = plan.fights.map(fight => JSON.stringify(fight.log));
  const boss = plan.fights.find(fight => fight.ordinal === 4);
  const maxBossHit = boss?.log.events.reduce((largest, event) => {
    if (event.kind !== 'attack') return largest;
    const source = boss.log.participants.find(unit => unit.id === event.attackerId);
    const target = boss.log.participants.find(unit => unit.id === event.defenderId);
    return source?.role === 'major' && target ? Math.max(largest, event.damage / target.maxHealth) : largest;
  }, 0) ?? 0;
  return {
    bossReached: Boolean(boss), bossCleared: boss?.won ?? false, bossDurationMs: boss?.log.durationMs ?? null, maxBossHit,
    roomsWon: plan.fights.filter(fight => fight.ordinal < 4 && fight.won).length,
    timeouts: plan.fights.filter(fight => fight.log.durationMs === maximumDurationMs).length,
    events: plan.fights.reduce((total, fight) => total + fight.log.events.length, 0),
    logBytes: texts.reduce((total, log) => total + Buffer.byteLength(log), 0),
    memberOutcomes: plan.outcomes.map(member => ({ entered: member.entered, won: member.won, xp: member.rewards.xp,
      gold: member.rewards.money, salvage: member.rewards.loot.filter(item => item.catalogId === CATALOG_V1.salvage.id)
        .reduce((total, item) => total + item.quantity, 0),
      gear: member.rewards.loot.filter(item => item.catalogId !== CATALOG_V1.salvage.id).length })),
  };
}

type Measurement = ReturnType<typeof measure>;
type Sample = Readonly<{
  seed: string;
  v3: [Measurement, Measurement];
  pve: [Measurement, Measurement];
  parity: [boolean, boolean];
  baselineHashes: [string, string];
  pveHashes: [string, string];
}>;

function sample(seed: string, v3: Engine, current: Engine, inputs: [DungeonRunInput, DungeonRunInput],
  defaults: [DungeonRunInput, DungeonRunInput], pveInputs: [DungeonRunInput, DungeonRunInput]): Sample {
  const v3Plans: [DungeonRunPlan, DungeonRunPlan] = [v3.plan(inputs[0], seed, v3.rules), v3.plan(inputs[1], seed, v3.rules)];
  const pvePlans: [DungeonRunPlan, DungeonRunPlan] = [current.plan(pveInputs[0], seed, current.rules), current.plan(pveInputs[1], seed, current.rules)];
  const v3Text = v3Plans.map(plan => JSON.stringify(plan));
  const pveText = pvePlans.map(plan => JSON.stringify(plan));
  if (pveText.some(text => !text.includes('"pve-v1"'))) throw new Error(`Enabled PvE path was not recorded for ${seed}`);
  const parity = (i: 0 | 1) => v3Text[i] === JSON.stringify(current.plan(inputs[i], seed, current.rules))
    && v3Text[i] === JSON.stringify(current.plan(defaults[i], seed, current.rules));
  return { seed,
    v3: [measure(v3Plans[0], v3.rules.combat.maximumDurationMs), measure(v3Plans[1], v3.rules.combat.maximumDurationMs)],
    pve: [measure(pvePlans[0], current.rules.combat.maximumDurationMs), measure(pvePlans[1], current.rules.combat.maximumDurationMs)],
    parity: [parity(0), parity(1)], baselineHashes: [hash(v3Text[0]), hash(v3Text[1])], pveHashes: [hash(pveText[0]), hash(pveText[1])],
  };
}

type Cohorts = {
  inputPair: [DungeonRunInput, DungeonRunInput];
  defaults: [DungeonRunInput, DungeonRunInput];
  pveInputs: [DungeonRunInput, DungeonRunInput];
};
type Shard = Cohorts & { out: string; first: number; limit: number };

async function runShard(shard: Shard) {
  const baseline = await loadEngine(shard.out, 'baseline'), current = await loadEngine(shard.out, 'candidate');
  const rows = Array.from({ length: shard.limit - shard.first }, (_, offset) =>
    sample(`${seedPrefix}${shard.first + offset}`, baseline, current, shard.inputPair, shard.defaults, shard.pveInputs));
  const bytes = rows.map(row => JSON.stringify(row)).join('\n') + '\n';
  const path = resolve(shard.out, `samples-${shard.first}-${shard.limit - 1}.jsonl`);
  writeFileSync(path, bytes, { flag: 'wx' });
  return { first: shard.first, limit: shard.limit, path: local(path), sha256: hash(bytes) };
}

function spawnShard(shard: Shard) {
  return new Promise<Awaited<ReturnType<typeof runShard>>>((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: shard });
    worker.once('message', done);
    worker.once('error', reject);
    worker.once('exit', code => { if (code) reject(new Error(`Balance shard ${shard.first} exited ${code}`)); });
  });
}

function quantile(values: number[], probability: number) {
  return values.sort((a, b) => a - b)[Math.ceil(values.length * probability) - 1] ?? null;
}

function summarize(rows: readonly Sample[], key: 'v3' | 'pve') {
  const side = (index: 0 | 1) => {
    const runs = rows.map(row => row[key][index]);
    const wins = runs.filter(run => run.bossCleared).length;
    const maxBossHit = Math.max(...runs.map(run => run.maxBossHit));
    const durations = runs.flatMap(run => run.bossDurationMs === null ? [] : [run.bossDurationMs]);
    const earned = runs.flatMap(run => run.memberOutcomes);
    return { wins, rate: wins / rows.length, wilson95: wilson(wins, rows.length), bossReached: durations.length, maxBossHit,
      bossMedianMs: quantile(durations, .5), bossP95Ms: quantile(durations, .95), runLogP95Bytes: quantile(runs.map(run => run.logBytes), .95),
      timeouts: runs.reduce((total, run) => total + run.timeouts, 0),
      meanRewardPerHuman: Object.fromEntries((['xp', 'gold', 'salvage', 'gear'] as const).map(reward =>
        [reward, earned.reduce((total, member) => total + member[reward], 0) / earned.length])) };
  };
  const duo = side(0), trio = side(1);
  const paired = rows.map(row => Number(row[key][1].bossCleared) - Number(row[key][0].bossCleared));
  const delta = paired.reduce((total, value) => total + value, 0) / rows.length;
  const se = Math.sqrt(paired.reduce((total, value) => total + (value - delta) ** 2, 0) / (rows.length * (rows.length - 1)));
  return { duo, trio, delta, paired95: [delta - 1.959964 * se, delta + 1.959964 * se] };
}

const percent = (value: number) => `${(100 * value).toFixed(2)}%`;
const points = (value: number) => `${(100 * value).toFixed(2)} pp`;

function markdown(report: {
  status: string; sampleCount: number; evidence: string; parityFailures: number; deterministic: boolean;
  baseline: ReturnType<typeof summarize>; candidate: ReturnType<typeof summarize>; failures: readonly string[]; unexecuted: readonly string[];
}) {
  const row = (label: string, result: ReturnType<typeof summarize>) => `| ${label} | ${result.duo.wins}/${report.sampleCount} (${percent(result.duo.rate)}) | ${result.trio.wins}/${report.sampleCount} (${percent(result.trio.rate)}) | ${points(result.delta)} | ${result.paired95.map(points).join(' to ')} |`;
  return ['# PvE roles balance gate', '', `**${report.status}**`, '',
    'The first gate replaces the Troll Hall hireling with a real adventurer at level 12. Both parties use medium armor, ordinary swords, the same scheduled slot and Lowest health. The Berserker and Guardian retain their defensive stance and gear in both parties. The incoming Duelist uses Balanced stance. This is the largest archived Round 10 decline in a matched medium-armor cohort, selected before sampling. The accepted light and mixed armor exceptions do not apply.', '',
    'The enabled recipe uses the approved No role option, with the PvE element profile active. Every seed is shared by both party sizes and both rules paths.', '',
    '| Variant | Two humans and a hireling | Three humans | Replacement delta | Paired 95% interval |',
    '| --- | ---: | ---: | ---: | ---: |', row('Retained v3', report.baseline), row('PvE profile', report.candidate), '',
    `The replacement floor is −3 percentage points. The highest enabled boss hit was ${percent(Math.max(report.candidate.duo.maxBossHit, report.candidate.trio.maxBossHit))} of its target’s maximum HP. Default-plan comparisons against the independently loaded v3 source found ${report.parityFailures} byte mismatches. Repeating the registered first seed ${report.deterministic ? 'reproduced the same enabled logs' : 'changed at least one enabled log'}.`, '',
    `Source and input registration and the per-seed samples are in \`${report.evidence}\`. The JSON report includes Wilson intervals, hit and timing summaries, the source hashes and raw sample hashes.`, '',
    '## Gate findings', '', ...report.failures.map(failure => `- ${failure}`), '',
    '## Measures still pending', '', ...report.unexecuted.map(item => `- ${item}`), '',
    ...(report.status === 'BALANCE GATE BLOCKED' ? ['## Options', '',
      '- Retune Troll Hall helper and boss scaling for matched entrants in the PvE profile. Keep legacy v3 recipes for existing jobs and rerun the full balance matrix before integrating.',
      '- Revisit the approved replacement floor for inherited v3 situations. If adopted, set an explicit baseline-relative limit for eligible cases and test that limit for No role and each common role mix.', ''] : []),
  ].join('\n');
}

async function main() {
  const out = resolve(root, process.argv[2] ?? evidencePrefix);
  const evidence = local(out);
  if (!evidence.startsWith(`${evidencePrefix}`) || !/^\.superpowers\/roles-replacement-evidence(?:-[a-z0-9-]+)?$/i.test(evidence) || existsSync(out)) {
    throw new Error(`Use a fresh ${evidencePrefix}[-suffix] directory`);
  }
  mkdirSync(out, { recursive: true });
  const sources = sourceManifest(out);
  const sourcePath = resolve(out, 'source-manifest.json');
  writeFileSync(sourcePath, `${JSON.stringify(sources, null, 2)}\n`, { flag: 'wx' });
  const baseline = await loadEngine(out, 'baseline'), current = await loadEngine(out, 'candidate');
  const inputPair: [DungeonRunInput, DungeonRunInput] = [input(2, baseline.rules), input(3, baseline.rules)];
  const defaults: [DungeonRunInput, DungeonRunInput] = [explicitDefault(inputPair[0]), explicitDefault(inputPair[1])];
  const pveInputs: [DungeonRunInput, DungeonRunInput] = [enabled(defaults[0]), enabled(defaults[1])];
  const registration = { sourceManifestSha256: hash(readFileSync(sourcePath)), seedPrefix, firstIndex: 0, firstSampleCount, maximumSampleCount,
    minimumReplacementDelta, interval: 'Two-sided 95% paired normal interval on the mean same-seed difference in boss success indicators',
    fixture: 'Archived Round 10 maximum medium-kit replacement loss, selected before sampling', inputs: inputPair, defaults, pveInputs };
  writeFileSync(resolve(out, 'seed-manifest.json'), `${JSON.stringify(registration, null, 2)}\n`, { flag: 'wx' });
  console.log(`Registered ${firstSampleCount} paired seeds for the first roles gate in ${evidence}`);

  const run = (seed: string) => sample(seed, baseline, current, inputPair, defaults, pveInputs);
  const rows: Sample[] = [];
  const raw: Awaited<ReturnType<typeof runShard>>[] = [];
  const workers = Math.max(1, Math.min(4, availableParallelism()));
  let confirm = false;
  do {
    const from = rows.length, to = confirm ? maximumSampleCount : firstSampleCount;
    const step = Math.ceil((to - from) / workers);
    const shards: Shard[] = [];
    for (let first = from; first < to; first += step) {
      shards.push({ out, first, limit: Math.min(first + step, to), inputPair, defaults, pveInputs });
    }
    for (const shard of await Promise.all(shards.map(spawnShard))) {
      const bytes = readFileSync(resolve(root, shard.path));
      if (shard.first !== rows.length || hash(bytes) !== shard.sha256) throw new Error(`Unexpected samples in ${shard.path}`);
      const batch = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line) as Sample);
      if (batch.length !== shard.limit - shard.first || batch.some((row, i) => row.seed !== `${seedPrefix}${shard.first + i}`)) {
        throw new Error(`Wrong seed registration in ${shard.path}`);
      }
      raw.push(shard);
      rows.push(...batch);
    }
    console.log(`Measured ${rows.length} paired dungeon seeds`);
    const interval = summarize(rows, 'pve').paired95;
    confirm = rows.length < maximumSampleCount && interval[0] <= minimumReplacementDelta && interval[1] >= minimumReplacementDelta;
  } while (confirm);

  for (const variant of ['baseline', 'candidate', 'setup'] as const) {
    for (const [file, digest] of Object.entries(sources[variant])) {
      const saved = resolve(out, variant, variant === 'setup' ? `${file}.source` : file);
      if (hash(readFileSync(saved)) !== digest) throw new Error(`Captured source changed while measuring ${file}`);
      if (variant === 'candidate' && hash(readFileSync(resolve(root, file))) !== digest) throw new Error(`Candidate changed while measuring ${file}`);
    }
  }
  const deterministic = JSON.stringify(run(rows[0].seed)) === JSON.stringify(rows[0]);
  const parityFailures = rows.reduce((total, row) => total + row.parity.filter(value => !value).length, 0);
  const old = summarize(rows, 'v3'), candidate = summarize(rows, 'pve');
  const referenceGates = rolesReferenceGates(rows);
  const failures = [
    ...(candidate.delta < minimumReplacementDelta ? [`The enabled Troll Hall cohort lost ${points(-candidate.delta)} when the third human replaced a hireling. The limit is 3 percentage points.`] : []),
    ...(Math.max(candidate.duo.maxBossHit, candidate.trio.maxBossHit) > .3 ? ['An enabled boss hit exceeded 30% of maximum health.'] : []),
    ...(parityFailures ? ['The default Battle plan changed byte-level v3 outcomes.'] : []),
    ...(!deterministic ? ['Repeating the registered seed changed a retained plan.'] : []),
    ...referenceGates.failures,
  ];
  const status = failures.length ? 'BALANCE GATE BLOCKED' : 'FIRST REPLACEMENT CHECK PASSED';
  const unexecuted = [
    'The remaining dungeon cells, common and repeated role mixes, bot populations and progression bands.',
    'The expedition and element matchup matrix, Arena and tournament parity, practice, sparring, and the held schedule economy and cadence runs.',
    'The complete CPU and log-size grid, SQL46, database and browser integration.',
  ];
  const report = { status, evidence, sampleCount: rows.length, parityFailures, deterministic, baseline: old, candidate, referenceGates, failures, unexecuted,
    registration, sources, raw };
  const reportFiles = [`${reportPath}.json`, `${reportPath}.md`];
  if (reportFiles.some(file => existsSync(resolve(root, file)))) throw new Error('Preserve the existing balance reports before running again');
  writeFileSync(resolve(root, reportFiles[0]), `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  writeFileSync(resolve(root, reportFiles[1]), markdown(report), { flag: 'wx' });
  console.log(JSON.stringify({ status, evidence, samples: rows.length, legacyDelta: old.delta, candidateDelta: candidate.delta,
    candidatePaired95: candidate.paired95, parityFailures, failures }));
  process.exitCode = failures.length ? 1 : 0;
}

if (!isMainThread) parentPort!.postMessage(await runShard(workerData as Shard));
else if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

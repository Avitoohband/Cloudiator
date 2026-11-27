import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { DungeonMode, NewDungeonId } from '../../supabase/functions/_shared/contracts/commands.ts';
import { coverageBuild } from './class-coverage-builds.ts';
import { upperDungeonCases, upperDungeonReferences, type CoveragePartyCase } from './class-coverage-party.ts';
import { upperDungeons } from './roles-merge-cases.ts';
import { wilson } from './sims.ts';

type Pressure = [additionalDamage: number, intervalBasisPoints: number, recoveryBasisPoints: number];
type PressureTables = Record<NewDungeonId, Record<DungeonMode, Pressure>>;
const candidates = {
  retained: {
    'siltgate-cistern': { standard: [0, 10_000, 2_000], challenge: [0, 10_000, 1_750] },
    'ashvault-foundry': { standard: [0, 10_000, 2_000], challenge: [0, 10_000, 1_750] },
    'skychain-bastion': { standard: [0, 10_000, 2_000], challenge: [0, 10_000, 1_750] },
  },
  light: {
    'siltgate-cistern': { standard: [1, 10_000, 2_400], challenge: [3, 10_000, 2_250] },
    'ashvault-foundry': { standard: [1, 10_000, 2_400], challenge: [4, 10_000, 2_250] },
    'skychain-bastion': { standard: [1, 10_000, 2_400], challenge: [4, 10_000, 2_250] },
  },
  heavy: {
    'siltgate-cistern': { standard: [3, 9_800, 2_800], challenge: [8, 9_700, 2_800] },
    'ashvault-foundry': { standard: [3, 9_800, 2_800], challenge: [8, 9_700, 2_800] },
    'skychain-bastion': { standard: [3, 9_800, 2_800], challenge: [8, 9_700, 2_800] },
  },
  cadence: {
    'siltgate-cistern': { standard: [1, 9_500, 2_500], challenge: [4, 8_900, 2_800] },
    'ashvault-foundry': { standard: [1, 9_500, 2_500], challenge: [4, 8_900, 2_800] },
    'skychain-bastion': { standard: [1, 9_500, 2_500], challenge: [4, 8_900, 2_800] },
  },
} satisfies Record<string, PressureTables>;
type Candidate = keyof typeof candidates;
type Case = Omit<CoveragePartyCase, 'band'> & { band: readonly [number, number] | null; cohort: 'prepared' | 'reference' | 'roles' };
const count = 96;
const outputDirectory = resolve('.superpowers/class-coverage-retune/dungeon-held');
const shared = 'supabase/functions/_shared';
const files = ['domain', 'contracts'].flatMap(sub =>
  readdirSync(`${shared}/${sub}`).filter(file => file.endsWith('.ts')).sort().map(file => `${shared}/${sub}/${file}`));
const evidence = ['retune-dungeon-held.ts', 'class-coverage-party.ts', 'class-coverage-builds.ts', 'roles-merge-cases.ts', 'sims.ts', 'verify-v3.ts']
  .map(file => `scripts/balance/${file}`);
const hash = (blob: string | Buffer) => createHash('sha256').update(blob).digest('hex');
const generated = (name: Candidate, file: string) => resolve(outputDirectory, name, file);
const seedAt = (cell: Case, i: number) => `class-coverage:2026-11-27:${cell.dungeonId}:${cell.mode}:${i}`;

function makeCases(): Case[] {
  const tier = { 17: 15, 22: 20, 27: 25 } as const;
  return [
    ...upperDungeonCases((classId, roleId, level, ownerId) => {
      const kit = coverageBuild(level, classId, roleId ?? 'none', { maxTier: tier[level as keyof typeof tier] }, ownerId);
      return { worn: kit.worn, effective: kit.build, role: kit.role };
    }).map((cell): Case => ({ ...cell, cohort: 'prepared', band: cell.mode === 'standard'
      ? [[.20, .85], [.45, .95], [.55, .97]][cell.humans - 1] as [number, number]
      : cell.humans === 2 ? [.25, .75] : [.35, .85] })),
    ...upperDungeonReferences().map((cell): Case => ({ ...cell, cohort: 'reference' })),
    ...upperDungeons().filter(cell => !cell.reference).map((row): Case => {
      const input = row.enabled, humans = input.seats.filter(seat => seat.kind === 'human');
      return { kind: 'dungeon', id: row.label, dungeonId: input.dungeonId as NewDungeonId, humans: humans.length as 1 | 2 | 3,
        mode: input.dungeonMode!, level: humans[0].level, classId: null, roleId: null, input, reference: false, cohort: 'roles', band: null };
    }),
  ];
}

function protocol(cases: Case[], variants: Record<string, Record<string, string>>) {
  return {
    count, candidates, seedFirst: 0, seedLast: count - 1, purpose: 'Held offsets only. Select one fixed profile per site and mode.',
    selection: 'Among non-retained candidates, minimize reference point-gap sum, followed by all prepared point-gap sum and timeout count per site/mode; candidate order breaks ties.',
    sources: Object.fromEntries(evidence.map(file => [file, hash(readFileSync(file))])),
    variants,
    cases: cases.map(({ input, ...row }) => ({ ...row, seedFirst: seedAt(row as Case, 0), seedLast: seedAt(row as Case, count - 1),
      inputSha256: hash(JSON.stringify(input)) })),
  };
}

type Job = { name: Candidate; cells: Case[] };
type Rows = Awaited<ReturnType<typeof sample>>;
async function sample({ name, cells }: Job) {
  const modulePath = (file: string) => pathToFileURL(generated(name, `${shared}/domain/${file}.ts`)).href;
  const { planDungeonRun } = await import(modulePath('dungeon')) as typeof import('../../supabase/functions/_shared/domain/dungeon.ts');
  const { RULES_V4 } = await import(modulePath('rules-v4')) as typeof import('../../supabase/functions/_shared/domain/rules-v4.ts');
  return cells.map(cell => {
    let wins = 0, timeouts = 0, maxBossHit = 0, reached = 0;
    const outcomes = Buffer.alloc(Math.ceil(count / 8)), winningDuration: number[] = [];
    for (let i = 0; i < count; i++) {
      const plan = planDungeonRun(cell.input, seedAt(cell, i), RULES_V4);
      timeouts += plan.fights.filter(fight => fight.log.durationMs === RULES_V4.combat.maximumDurationMs).length;
      const boss = plan.fights.find(fight => fight.kind === 'major');
      if (!boss) continue;
      const major = boss.log.participants.find(member => member.role === 'major');
      const health = new Map(boss.log.participants.map(member => [member.id, member.maxHealth]));
      for (const event of boss.log.events) {
        if (event.kind === 'attack' && event.attackerId === major?.id) {
          maxBossHit = Math.max(maxBossHit, event.damage / health.get(event.defenderId)!);
        }
      }
      reached++;
      if (!boss.won) continue;
      wins++;
      winningDuration.push(boss.log.durationMs);
      outcomes[i >>> 3] |= 1 << (i % 8);
    }
    const rate = wins / count;
    const gap = !cell.band ? 0 : Math.max(0, cell.band[0] - rate, rate - cell.band[1]);
    const { input: _input, ...row } = cell;
    winningDuration.sort((a, b) => a - b);
    return { ...row, wins, reached, rate, ci: wilson(wins, count), gap, timeouts, maxBossHit, outcomes: outcomes.toString('base64'),
      medianWinningDurationMs: winningDuration[Math.floor(winningDuration.length / 2)] ?? null };
  });
}

function registerVariants() {
  const base = Object.fromEntries(files.map(file => [file, readFileSync(file, 'utf8')]));
  const variants: Record<string, Record<string, string>> = {};
  for (const name of Object.keys(candidates) as Candidate[]) {
    variants[name] = {};
    for (const file of files) {
      const destination = generated(name, file);
      mkdirSync(dirname(destination), { recursive: true });
      const source = base[file];
      const marker = /const bossPressure = freezeDomain\(\{[\s\S]*?\} as const satisfies Record<NewDungeonId, Record<DungeonMode, BossPressure>>\);/;
      if (file.endsWith('/upper-dungeon-tuning.ts')) assert(marker.test(source), 'Missing sealed pressure table');
      const variant = file.endsWith('/upper-dungeon-tuning.ts')
        ? source.replace(marker, `const bossPressure = freezeDomain(${JSON.stringify(candidates[name])} as const satisfies Record<NewDungeonId, Record<DungeonMode, BossPressure>>);`)
        : source;
      writeFileSync(destination, variant, { flag: 'wx' });
      variants[name][file] = hash(variant);
    }
  }
  return variants;
}

function checkVariants(variants: Record<string, Record<string, string>>) {
  for (const name of Object.keys(candidates) as Candidate[]) {
    for (const [file, digest] of Object.entries(variants[name])) {
      assert.equal(hash(readFileSync(generated(name, file))), digest, `Held source changed: ${name}/${file}`);
    }
  }
}

async function main() {
  const [action, workerArgument = '4'] = process.argv.slice(2);
  assert(action === '--register' || action === '--run', 'Use --register or --run [workers per candidate]');
  const location = resolve(outputDirectory, 'registration.json');
  const inputs = resolve(outputDirectory, 'inputs.json');
  if (action === '--register') {
    const cases = makeCases();
    assert.equal(cases.length, 255);
    const record = protocol(cases, registerVariants());
    writeFileSync(location, `${JSON.stringify(record, null, 2)}\n`, { flag: 'wx' });
    writeFileSync(inputs, `${JSON.stringify(cases, null, 2)}\n`, { flag: 'wx' });
    console.log(`Registered ${cases.length} held rows and ${count} old seeds per row and candidate.`);
    return;
  }
  const workers = Number(workerArgument);
  assert(Number.isInteger(workers) && workers >= 1 && workers <= 8);
  const sealed = JSON.parse(readFileSync(location, 'utf8')) as ReturnType<typeof protocol>;
  const cases = JSON.parse(readFileSync(inputs, 'utf8')) as Case[];
  assert.deepEqual(protocol(cases, sealed.variants), sealed, 'Held inputs or harness changed after registration');
  checkVariants(sealed.variants);
  const results: { name: Candidate; rows: Rows }[] = [];
  for (const name of Object.keys(candidates) as Candidate[]) {
    const rows = (await Promise.all(Array.from({ length: workers }, (_, i) => new Promise<Rows>((ok, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { name, cells: cases.filter((_, index) => index % workers === i) } });
      worker.once('message', ok);
      worker.once('error', fail);
      worker.once('exit', code => { if (code !== 0) fail(new Error(`Held worker exited ${code}`)); });
    })))).flat();
    console.log(`${name} finished with ${rows.length} cells.`);
    results.push({ name, rows });
  }
  const selected = Object.fromEntries(Object.keys(candidates.light).map(site => [site,
    Object.fromEntries((['standard', 'challenge'] as const).map(mode => {
      const options = results.filter(result => result.name !== 'retained').map(result => {
        const rows = result.rows.filter(row => row.dungeonId === site && row.mode === mode);
        const gap = (cohort: Case['cohort']) => rows.filter(row => row.cohort === cohort).reduce((sum, row) => sum + row.gap, 0);
        return { name: result.name, referenceGap: gap('reference'), preparedGap: gap('prepared'), timeouts: rows.reduce((sum, row) => sum + row.timeouts, 0) };
      });
      options.sort((a, b) => a.referenceGap - b.referenceGap || a.preparedGap - b.preparedGap || a.timeouts - b.timeouts);
      return [mode, options];
    })),
  ]));
  checkVariants(sealed.variants);
  writeFileSync(resolve(outputDirectory, 'readback.json'), `${JSON.stringify({ selected, results }, null, 2)}\n`);
  console.log(JSON.stringify(selected, null, 2));
}

if (isMainThread) await main();
else parentPort!.postMessage(await sample(workerData as Job));

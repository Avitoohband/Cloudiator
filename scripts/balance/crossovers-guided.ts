// Fresh guided-route cohort. Preserve the original crossover report and run Sunbreak as report-only.
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ActivitySnapshot, BuildSnapshot, ItemInstance, PreparationInput } from '../../supabase/functions/_shared/domain/types.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = '271661b69057c433fac0ebccdefe11bacbda3dff';
const original = '.superpowers/crossovers-balance-holdout-3';
const originalRegistrationSha256 = '884ba44703896b2cd809505047ff1032da2c20e5b0fccc31f18f7242332f7eec';
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const dayMs = 86_400_000;
const strategies = ['light', 'regular', 'intensive'] as const;
const seeds = { first: 56_000_000, trips: 2_000, calendars: 4_000, sunbreak: 4_000 };
const sunbreakBand = [.65, .85] as const;
const gitRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
const git = (...args: string[]) => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, ...args], { cwd: root, windowsHide: true });
const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const bytes = (file: string) => readFileSync(resolve(root, file));
const seed = (lane: string, index: number) => `cloudiator-crossovers-guided-2026-11-27:${lane}:${seeds.first + index}`;

type Profile = { id: string; level: number; build: BuildSnapshot; pve?: ActivitySnapshot['pve'] };
type Original = { constraints: { start: number; end: number; slotMs: number; gameDayMs: number; profiles: Profile[];
  gates: { regularStarterLower95: number; lightStarterLower95: number; lightEstablishedLower95: number } } };

function json(path: string, value: unknown) {
  const data = `${JSON.stringify(value, null, 2)}\n`;
  writeFileSync(path, data, { flag: 'wx' });
  return hash(data);
}

function snapshot(out: string) {
  const source = [domain, `${shared}/contracts`, `${shared}/backend/jobs.ts`, `${shared}/backend/failure.ts`,
    'scripts/balance/roles-merge-cases.ts', 'scripts/balance/pve30-runs.ts', 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts',
    'supabase/sql/42-pve30.sql', 'supabase/sql/43-strategy.sql', 'supabase/sql/46-roles.sql',
    'docs/balance/2026-11-26-pve30-sim.md', 'docs/balance/2026-11-26-roles-sim.md'];
  assert.equal(git('rev-parse', 'HEAD').toString().trim(), baseline, 'Confirm the intended balance baseline');
  const engineDir = resolve(out, 'engine');
  mkdirSync(engineDir);
  const archive = resolve(out, 'engine.tar');
  git('archive', '--format=tar', `--output=${archive}`, baseline, '--', ...source);
  execFileSync('tar.exe', ['-xf', 'engine.tar', '-C', 'engine'], { cwd: out, windowsHide: true });
  const files = git('ls-tree', '-r', '--name-only', baseline, '--', ...source).toString().trim().split(/\r?\n/);
  const sources = Object.fromEntries(files.map(file => [file, hash(readFileSync(resolve(engineDir, file)))]));
  return { engineDir, sources, archiveSha256: hash(readFileSync(archive)) };
}

function prepare(id: string, level: number, build: BuildSnapshot, slotIndex: number): PreparationInput {
  return { gladiatorId: id, slotIndex, rulesVersion: 'v4', level, trainingActivitiesEarlierInDay: 0,
    earnedPoints: Object.values(build.allocations).reduce((total, value) => total + value, 0),
    build: { version: 1, classId: build.classId, stance: build.stance, allocations: build.allocations,
      equipment: { weapon: build.equipment.weapon?.id ?? null, offHand: build.equipment.offHand?.id ?? null,
        head: build.equipment.head?.id ?? null, body: build.equipment.body?.id ?? null, feet: build.equipment.feet?.id ?? null } },
    items: Object.values(build.equipment).filter((item): item is ItemInstance => item !== null) };
}

async function run() {
  const [label, ...extra] = process.argv.slice(2);
  assert(label && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label) && !extra.length, 'Usage: node scripts/balance/crossovers-guided.ts <fresh-label>');
  const originalBytes = bytes(`${original}/registration.json`);
  assert.equal(hash(originalBytes), originalRegistrationSha256, 'Original fixture registration changed');
  const { profiles, gates, start, end, slotMs, gameDayMs } = (JSON.parse(originalBytes.toString()) as Original).constraints;
  const out = resolve(root, '.superpowers', `crossovers-guided-${label}`);
  mkdirSync(out);
  const sealed = snapshot(out);
  const from = (file: string) => pathToFileURL(resolve(sealed.engineDir, file)).href;
  const { RULES_V4: rules } = await import(from(`${domain}/rules-v4.ts`)) as typeof import('../../supabase/functions/_shared/domain/rules-v4.ts');
  const { slotAt } = await import(from(`${domain}/clock.ts`)) as typeof import('../../supabase/functions/_shared/domain/clock.ts');
  const { planExpedition } = await import(from(`${domain}/expedition.ts`)) as typeof import('../../supabase/functions/_shared/domain/expedition.ts');
  const { seededRandom } = await import(from(`${domain}/random.ts`)) as typeof import('../../supabase/functions/_shared/domain/random.ts');
  const { prepareActivity } = await import(from(`${shared}/backend/jobs.ts`)) as typeof import('../../supabase/functions/_shared/backend/jobs.ts');
  const { upperExpeditions } = await import(from('scripts/balance/roles-merge-cases.ts')) as typeof import('./roles-merge-cases.ts');
  const { expeditionRoutes, expeditionRecipes, sampleExpedition } = await import(from('scripts/balance/pve30-runs.ts')) as typeof import('./pve30-runs.ts');
  const { wilson } = await import(from('scripts/balance/sims.ts')) as typeof import('./sims.ts');

  const slot = slotAt(start).index;
  assert.equal(rules.clock.slotMs, slotMs);
  assert.equal(rules.clock.phases.length * slotMs, gameDayMs);
  assert.deepEqual([gates.lightStarterLower95, gates.lightEstablishedLower95, gates.regularStarterLower95], [.60, .60, .85]);
  const ranger = profiles.find(profile => profile.id === 'cap-sunbreak-duelist')!;
  const reference = upperExpeditions().filter(row => row.band && row.label.startsWith('sunbreak-summit'));
  assert.equal(reference.length, 2);
  const originalExperiment = { route: { ...expeditionRoutes.find(route => route.id === 'sunbreak-summit')!, damage: 59, chance: .45 },
    recipes: expeditionRecipes.slice(0, 2), tier: 27, rarity: 'common' as const, potions: 0, pointCap: false,
    publishedRates: [75.95, 74.40] };
  const diagnosticProfiles = [{ id: 'capped-duelist-ranger', level: 30, build: ranger.build, pve: ranger.pve },
    ...reference.flatMap(row => [{ id: `${row.label}-unprofiled`, level: 30, build: row.legacy.build, pve: undefined },
      { id: `${row.label}-pve-v1`, level: 30, build: row.enabled.build, pve: row.enabled.pve }])];
  const registration = { baseline, node: process.version, archivedSources: sealed.sources, archiveSha256: sealed.archiveSha256,
    scriptSha256: hash(readFileSync(fileURLToPath(import.meta.url))), originalRegistrationSha256, seeds, start, end, slotMs, gameDayMs,
    rules: rules.version, gates, profiles, diagnosticProfiles, originalExperiment, sunbreak: { classification: 'report-only', band: sunbreakBand },
    eventRule: 'Three distinct game days including one completed full win in each, scheduled finish in [start,end), any expedition qualifies.',
    guidedPolicy: 'Choose Woodland Path until qualified. Match the original six-trip, daily and two-per-game-day cadences with unchanged stamina and planned slots.' };
  const registrationSha256 = json(resolve(out, 'registration.json'), registration);

  function fightInput(profile: Profile, expeditionId: 'woodland' | 'sunbreak-summit') {
    const input = prepare(profile.id, profile.level, profile.build, slot);
    const setup = prepareActivity(input, rules);
    const snapshot: ActivitySnapshot = { activityId: `guided-${profile.id}`, gladiatorId: profile.id, slotIndex: slot,
      cutoffMs: start, rulesVersion: 'v4', choice: { kind: 'expedition', expeditionId }, scheduleVersion: 1,
      build: setup.snapshot, derived: setup.derived, costs: setup.costs, trainingPoints: setup.trainingPoints,
      trainingAllowed: setup.trainingAllowed, starting: { level: profile.level, xp: 0, earnedPoints: input.earnedPoints,
        unspentPoints: 0, league: setup.league, rating: 1000, peakStrength: 0, tournamentOptIn: false,
        stamina: { current: setup.staminaMaximum, maximum: setup.staminaMaximum } }, ...(profile.pve ? { pve: profile.pve } : {}) };
    return { input, setup, snapshot };
  }

  function simulate(input: ReturnType<typeof fightInput>, lane: string, count: number) {
    return Array.from({ length: count }, (_, i) => {
      const plan = planExpedition(input.snapshot, seed(lane, i), rules);
      return { success: plan.success, stagesWon: plan.encounters.filter(row => row.success).length,
        timeouts: plan.encounters.filter(row => row.battleLog.durationMs >= rules.combat.maximumDurationMs).length,
        xp: plan.rewards.xp, gold: plan.rewards.money, loot: plan.rewards.loot };
    });
  }

  function outcome<T extends { success: boolean; timeouts: number }>(rows: readonly T[]) {
    const wins = rows.filter(row => row.success).length;
    return { wins, attempts: rows.length, rate: wins / rows.length, interval95: wilson(wins, rows.length),
      timeouts: rows.reduce((total, row) => total + row.timeouts, 0) };
  }

  function gameDay(frozenStart: number, frozenEnd: number) {
    return frozenEnd >= start && frozenEnd < end ? Math.floor(frozenStart / gameDayMs) : null;
  }

  function slotsFor(strategy: typeof strategies[number]) {
    const result = [];
    for (let s = 0; s < (end - start) / slotMs; s++) {
      const day = Math.floor(s * slotMs / dayMs);
      if (strategy === 'intensive' ? s % 3 !== 2 : s % (dayMs / slotMs) === 0 &&
        (strategy === 'regular' || [0, 2, 4].includes(day % 7))) result.push(s);
    }
    return result;
  }

  assert.equal(gameDay(start - slotMs, start), start / gameDayMs - 1);
  assert.equal(gameDay(end - slotMs, end), null);
  assert.equal(gameDay(start + 2 * slotMs, start + 3 * slotMs), start / gameDayMs);
  const routeSamples: Record<string, ReturnType<typeof simulate>> = {};
  const calendarEvidence: Record<string, { hours: number | null; attempts: number }[]> = {};
  const guided = profiles.map(profile => {
    const prepared = fightInput(profile, 'woodland');
    const trips = simulate(prepared, `woodland:${profile.id}`, seeds.trips);
    routeSamples[profile.id] = trips;
    const calendar = strategies.map(strategy => {
      const cadenceSlots = slotsFor(strategy);
      const rows = Array.from({ length: seeds.calendars }, (_, index) => {
        const days = new Set<number>();
        let stamina = prepared.setup.staminaMaximum, previous = -2, attempts = 0;
        for (const indexInWindow of cadenceSlots) {
          if (indexInWindow > previous + 1) stamina = prepared.setup.staminaMaximum;
          previous = indexInWindow;
          if (stamina < prepared.setup.costs.expedition) { stamina = prepared.setup.staminaMaximum; continue; }
          stamina -= prepared.setup.costs.expedition;
          attempts++;
          const random = seededRandom(seed(`calendar:${profile.id}:${strategy}:${indexInWindow}`, index));
          const result = trips[Math.floor(random() * trips.length)];
          const frozenStart = start + indexInWindow * slotMs;
          const finish = frozenStart + slotMs;
          const day = gameDay(frozenStart, finish);
          if (result.success && day !== null) days.add(day);
          if (days.size === 3) return { hours: (finish - start) / 3_600_000, attempts };
        }
        return { hours: null, attempts };
      });
      calendarEvidence[`${profile.id}:${strategy}`] = rows;
      const earnedHours = rows.flatMap(row => row.hours === null ? [] : [row.hours]).sort((a, b) => a - b);
      return { strategy, scheduledTrips: cadenceSlots.length, titleAwards: earnedHours.length, attempts: rows.length,
        interval95: wilson(earnedHours.length, rows.length), medianHours: earnedHours[Math.floor(earnedHours.length / 2)] ?? null,
        meanTripsUntilEarned: rows.reduce((all, row) => all + row.attempts, 0) / rows.length };
    });
    return { id: profile.id, level: profile.level, trips: outcome(trips), calendar };
  });
  const failures = guided.flatMap(row => row.calendar.filter(run => (run.strategy === 'light' &&
    run.interval95[0] < (row.level === 1 ? gates.lightStarterLower95 : gates.lightEstablishedLower95)) ||
    (run.strategy === 'regular' && row.level === 1 && run.interval95[0] < gates.regularStarterLower95))
    .map(run => `${row.id}:${run.strategy}`)).concat(guided.filter(row => row.trips.timeouts).map(row => `${row.id}:timeout`));
  const guidedResult = { ok: failures.length === 0, failures, rows: guided, registrationSha256,
    routeSamplesSha256: json(resolve(out, 'woodland-samples.json'), routeSamples),
    calendarSha256: json(resolve(out, 'calendars.json'), calendarEvidence) };
  const guidedSha256 = json(resolve(out, 'guided.json'), guidedResult);
  console.log(JSON.stringify({ guided: guidedResult.ok, failures, registered: registrationSha256, guidedSha256,
    cohortCount: guided.length, calendarCount: guided.length * strategies.length * seeds.calendars }));

  const bandStatus = (interval95: readonly number[]): string => interval95[1] < sunbreakBand[0] ? 'below'
    : interval95[0] > sunbreakBand[1] ? 'above' : interval95[0] >= sunbreakBand[0] && interval95[1] <= sunbreakBand[1] ? 'inside' : 'crosses';
  const sunbreakRaw: Record<string, unknown> = {};
  const production = diagnosticProfiles.map(profile => {
    const prepared = fightInput(profile, 'sunbreak-summit');
    const rows = simulate(prepared, 'sunbreak-production-paired', seeds.sunbreak);
    sunbreakRaw[profile.id] = rows;
    const result = outcome(rows);
    return { id: profile.id, classId: profile.build.classId, stance: profile.build.stance, earnedPoints: prepared.input.earnedPoints,
      equipment: prepared.input.items.map(item => item.catalogId), role: profile.pve?.role ?? null, profileVersion: profile.pve?.version ?? null,
      potions: 0, ...result, band: bandStatus(result.interval95) };
  });
  const legacyReference = originalExperiment.recipes.map((recipe, i) => {
    const result = sampleExpedition(originalExperiment.route, recipe, originalExperiment.tier, originalExperiment.rarity,
      originalExperiment.potions, originalExperiment.pointCap, seeds.sunbreak, seeds.first);
    sunbreakRaw[`pve30-reference-sampler-${recipe.classId}`] = result.raw;
    return { classId: recipe.classId, publishedRate: originalExperiment.publishedRates[i] / 100, wins: result.wins,
      attempts: seeds.sunbreak, rate: result.winRate, interval95: result.wilson95, timeouts: result.timeouts,
      band: bandStatus(result.wilson95), firstSeed: result.firstSeed, lastSeed: result.lastSeed };
  });
  const diagnostic = { classification: 'report-only', band: sunbreakBand, production, legacyReference,
    rawSha256: json(resolve(out, 'sunbreak-samples.json'), sunbreakRaw) };
  for (const [file, digest] of Object.entries(sealed.sources)) assert.equal(hash(readFileSync(resolve(sealed.engineDir, file))), digest, file);
  assert.equal(hash(readFileSync(fileURLToPath(import.meta.url))), registration.scriptSha256);
  const report = { ok: guidedResult.ok, baseline, evidence: relative(root, out).replaceAll('\\', '/'), registrationSha256,
    guidedSha256, seedPrefix: 'cloudiator-crossovers-guided-2026-11-27', seeds, gates, guided: guidedResult, sunbreak: diagnostic };
  json(resolve(out, 'summary.json'), report);
  console.log(JSON.stringify({ ok: report.ok, evidence: report.evidence,
    sunbreak: [...production, ...legacyReference].map(result => [result.wins, result.attempts, result.band]) }));
  if (!report.ok) process.exitCode = 1;
}

await run();

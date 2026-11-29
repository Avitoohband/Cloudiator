import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_V2 } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { compareNetGold, dosePrice, GAME_DAYS_PER_WEEK, runCalendar, valueOfSalvage,
  type Activity, type CalendarSample, type GameDay } from './raids-calendar.ts';
import { arrangement, cells, type Arrangement, type Human, type Trial } from './raids-sim.ts';

type Row = { seed: string; candidate: Trial; baseline: Trial };
type Proof = { cell: string; phase?: 'entry' | 'holdout'; raw: { file: string; sha256: string } };
type CombatReport = { status: string; setupSha256?: string; registration?: { sha256: string }; rows?: Proof[]; results?: Proof[] };
type Pool = Record<'candidate' | 'baseline', readonly Row[]>;
const evidence = '.superpowers/raids-balance';
const seedCount = 2_000;
const startsAtMs = Date.UTC(2026, 10, 23);
const seedScope = 'raids-calendar-v4:2026-11-26:';
const sourcePlan = [
  ['solo', 'ironwake-solo-entry', 'ironwake-solo'], ['party', 'ironwake-party-entry', 'ironwake-party'],
  ['aerie', 'aerie-standard-entry', 'aerie-standard'], ['aerie', 'aerie-challenge-entry', 'aerie-challenge'],
  ['party', 'ironwake-party-progressed', 'ironwake-party'], ['aerie', 'aerie-challenge-progressed', 'aerie-challenge'],
] as const;
const setupFile = fileURLToPath(import.meta.url);
const subjectFile = 'scripts/balance/raids-calendar.ts';
const modules = 'supabase/functions/_shared';
const digest = (body: string | Buffer) => createHash('sha256').update(body).digest('hex');
const fileDigest = (file: string) => digest(readFileSync(file));
const save = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const saveRows = (path: string, data: unknown[]) => {
  const bytes = data.map(row => JSON.stringify(row)).join('\n') + '\n';
  writeFileSync(path, bytes, { flag: 'wx' });
  return digest(bytes);
};

function freezePool(input: string, cell: string, isSolo: boolean) {
  const folder = join(evidence, input);
  const reportFile = join(folder, 'report.json');
  const setup = join(folder, 'setup.json');
  const report: CombatReport = JSON.parse(readFileSync(reportFile, 'utf8'));
  assert.equal(fileDigest(setup), report.setupSha256 ?? report.registration?.sha256);
  const proof = (report.results ?? report.rows)?.find(row => row.cell === cell && (isSolo || row.phase === 'holdout'));
  assert(proof && basename(proof.raw.file) === proof.raw.file, `No retained confirmation data for ${input}/${cell}`);
  const rawFile = join(folder, proof.raw.file);
  assert.equal(fileDigest(rawFile), proof.raw.sha256);
  return { cell, sourceStatus: report.status, rawFile, reportFile, setup };
}

function nativeSolo(member: Human, deep: Arrangement['deep'], choice: 'deep' | 'ordinary', index: number): CalendarSample {
  const depth = member.level >= 30 ? 30 : 25;
  const snapshot = { ...deep, choice: (choice === 'deep' ? { kind: 'deep', depth } : {
    kind: 'expedition', expeditionId: depth === 30 ? 'sunbreak-summit' : 'stormglass-ridge',
  }) as typeof deep.choice };
  const seed = `${seedScope}native:${choice}:${member.gladiatorId}:${index}`;
  const plan = planExpedition(snapshot, seed, RULES_V4);
  const { rewards } = plan;
  let salvage = 0, gear = 0, useful = 0, tier30 = 0, roleXp = 0, potions = 0;
  for (const grant of rewards.loot) {
    if (grant.catalogId === 'salvage') { salvage += grant.quantity; continue; }
    const drop = CATALOG_V2.items[grant.catalogId];
    assert(drop && drop.binding === 'bound', 'Calendar samples use bound late PvE gear');
    tier30 += drop.tier === 30 ? grant.quantity : 0;
    gear += grant.quantity;
    const equipped = member.build.equipment[drop.slot];
    const wielded = member.build.equipment.weapon;
    const twoHanded = wielded ? CATALOG_V2.items[wielded.catalogId].hands === 2 : false;
    if (drop.hands === 2 && !twoHanded || drop.hands === 1 && twoHanded || drop.slot === 'offHand' && twoHanded) continue;
    if (!equipped || drop.stats.damage > equipped.stats.damage || drop.stats.armor > equipped.stats.armor) useful += grant.quantity;
  }
  for (const encounter of plan.encounters) {
    if (member.pve?.role && encounter.success) roleXp++;
    potions += encounter.battleLog.events.filter(event => event.kind === 'potion' && event.drinkerId === member.gladiatorId).length;
  }
  return { clear: plan.success, xp: rewards.xp, gold: rewards.money, salvage, gear, useful, tier30, roleXp, potions };
}

function projected(row: Trial, seat: number, gearTier: 27 | 30): CalendarSample {
  const award = row.awards[seat];
  assert(award && Number.isSafeInteger(row.potions[seat]));
  return { ...award, clear: row.clear, potions: row.potions[seat], tier30: gearTier === 30 ? award.gear : 0 };
}

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length;
const totals = ['ironwakeChests', 'aerieChests', 'aerieHelpStarts', 'deepStarts', 'afternoonRested', 'eveningRested',
  'arenaEvenings', 'displacedArena', 'displacedRest', 'totalGold', 'salvage', 'xp', 'potions', 'gear', 'usefulGear',
  'tier30', 'roleXpPotential', 'roleXp', 'staminaSpent', 'afternoonStamina', 'endStamina', 'netGold', 'arenaBoutSlots'] as const;
type Measure = ReturnType<typeof runCalendar>;
function averages(rows: Measure[]) {
  return { ...Object.fromEntries(totals.map(key => [key, mean(rows.map(row => row[key]))])),
    starts: Object.fromEntries([...new Set(rows.flatMap(row => Object.keys(row.starts)))].map(key => [key,
      mean(rows.map(row => row.starts[key as Activity] ?? 0))])),
  } as Record<typeof totals[number], number> & { starts: Partial<Record<Activity, number>> };
}

/** One fixed policy switches routes only in the afternoon and uses no Tournament, stamina potions or Arena health potions. */
function schedule(weeks: number, pace: 'daily' | 'all', evening: GameDay['evening'], raid?: Activity, aerie?: Activity,
  treatment = false) {
  const aerieDays = raid ? [1, 6, 12, 19, 24, 30, 37] : [0, 6, 12, 18, 24, 30, 37];
  return Array.from({ length: weeks * GAME_DAYS_PER_WEEK }, (_, day): GameDay => {
    const offset = day % GAME_DAYS_PER_WEEK;
    if (raid && (offset === 0 || offset === 18)) return { afternoon: treatment ? raid : 'ordinary', evening };
    if (offset === 36) return { afternoon: 'deep', evening };
    if (aerie && aerieDays.includes(offset)) return { afternoon: treatment ? aerie : 'ordinary', evening };
    return { afternoon: offset % 6 === 0 || pace === 'all' ? 'ordinary' : 'rest', evening };
  });
}

function standalone(rows: readonly Row[], seats: readonly Human[], activity: (typeof sourcePlan)[number][2]) {
  const baseCost = activity === 'ironwake-solo' ? 45 : 40;
  const candidateCost = activity.startsWith('ironwake-') ? 60 : 40;
  return seats.map((member, seat) => {
    const cost = (base: number) => activityCost(base, deriveStats(member.build, RULES_V4).overload);
    const measure = (track: keyof Pool, stamina: number) => {
      const values = rows.map(row => projected(row[track], seat, 27));
      const rate = (value: number) => value / stamina;
      return { cost: stamina, gold: rate(mean(values.map(row => row.gold))), salvage: rate(mean(values.map(row => row.salvage))),
        usefulGear: rate(mean(values.map(row => row.useful))),
        gross: rate(mean(values.map(row => row.gold + row.salvage * valueOfSalvage))),
        net: rate(mean(values.map(row => row.gold + row.salvage * valueOfSalvage - row.potions * dosePrice))) };
    };
    const baseline = measure('baseline', cost(baseCost)), candidate = measure('candidate', cost(candidateCost));
    return { seat, baseline, candidate, over10Percent: ['gold', 'salvage', 'usefulGear', 'gross'].filter(key => {
      const metric = key as 'gold' | 'salvage' | 'usefulGear' | 'gross';
      return candidate[metric] > 1.10 * baseline[metric];
    }) };
  });
}

function main() {
  const args = process.argv.slice(2);
  assert(args.length === 4 && args.every(name => /^[a-z0-9-]+$/.test(name)), 'Expected output, solo, party and Aerie evidence IDs');
  const [out, solo, party, aerie] = args;
  const inputs = { solo, party, aerie };
  const frozen = sourcePlan.map(([input, cell]) => freezePool(inputs[input], cell, input === 'solo'));
  const sourceFiles = [setupFile, subjectFile, 'scripts/balance/raids-sim.ts', 'scripts/balance/roles-merge-cases.ts',
    ...['domain', 'contracts'].flatMap(folder => readdirSync(`${modules}/${folder}`).filter(name => name.endsWith('.ts')).map(name => `${modules}/${folder}/${name}`))];
  const hashes = Object.fromEntries([...new Set([...sourceFiles, ...frozen.flatMap(row => [row.rawFile, row.reportFile, row.setup])])]
    .map(file => [file, fileDigest(file)]));
  const output = resolve(evidence, out);
  mkdirSync(output);
  const registration = join(output, 'setup.json');
  save(registration, { hashes, seedScope, seedCount, startsAtMs, horizons: [7, 28], inputs: frozen,
    schedule: 'Morning Rest, one paid afternoon per UTC day plus matched extra quest or raid opportunities, or every game day. Ordinary evenings use Rest or regular Arena. Both select one Deep at offset 36. Ironwake is planned on offsets 0 and 18 and locks on clear. Aerie retains seven weekly starts after a chest, moving where Ironwake or Deep take its first afternoon. Baseline fills those same slots with its ordinary activity.',
    economics: { salvageSaleGold: valueOfSalvage, healthDosePrice: dosePrice, arenaGold: RULES_V4.arenaEvening.money,
      stock: 'Replenish consumed health potions at their catalog purchase price. Hold ability, wear, role level, points, stock and party constant. Calendar includes usable empty bag space. Tier 30 drops are a gear acquisition proxy. No opponent population inference.' } });
  const setupSha256 = fileDigest(registration);
  console.log('Calendar registered before sampling: ' + setupSha256);
  for (const file of [setupFile, subjectFile]) writeFileSync(join(output, basename(file) + '.txt'), readFileSync(file), { flag: 'wx' });
  const measured = frozen.map((entry, index) => {
    const rows: Row[] = readFileSync(entry.rawFile, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
    assert.equal(rows.length, seedCount, entry.cell);
    assert.equal(new Set(rows.map(row => row.seed)).size, rows.length, entry.cell);
    const cell = cells.find(cell => cell.code === entry.cell)!;
    return { cell, rows, ownActivity: sourcePlan[index][2], standalone: standalone(rows, cell.seats, sourcePlan[index][2]) };
  });
  const cohorts = [...measured.slice(0, 4).map(row => ({ key: row.cell.code, ordinary: row, add: [row] })),
    { key: 'combined-level-30', ordinary: measured[5], add: [measured[4], measured[5]] }];
  const calendar = [];
  for (const cohort of cohorts) for (const [seat, member] of cohort.ordinary.cell.seats.entries()) {
    const soloOrdinary = cohort.ordinary.cell.lane === 'solo';
    const snapshot = arrangement({ code: 'calendar-native-solo', lane: 'solo', seats: [member] }).deep;
    const deep = Array.from({ length: seedCount }, (_, index) => nativeSolo(member, snapshot, 'deep', index));
    const ordinary = soloOrdinary ? Array.from({ length: seedCount }, (_, index) => nativeSolo(member, snapshot, 'ordinary', index))
      : cohort.ordinary.rows.map(row => projected(row.baseline, seat, 27));
    const reference = `${cohort.key}-${seat}-native.jsonl`;
    const nativeSha256 = saveRows(join(output, reference), deep.map((row, index) => ({ index, deep: row, ordinary: ordinary[index] })));
    const observed = Object.fromEntries(cohort.add.map(source => [source.ownActivity,
      source.rows.map(row => projected(row.candidate, seat, source.ownActivity.startsWith('aerie-') ? 30 : 27))]));
    const windows: Partial<Record<Activity, CalendarSample[]>> = { deep, ordinary, ...observed };
    const stats = deriveStats(member.build, RULES_V4);
    const cost = (base: number) => activityCost(base, stats.overload);
    const costs = { ordinary: cost(soloOrdinary ? 30 : 40), deep: cost(45), 'ironwake-solo': cost(60), 'ironwake-party': cost(60),
      'aerie-standard': cost(40), 'aerie-challenge': cost(40) };
    const raid = cohort.add.find(row => row.ownActivity.startsWith('ironwake-'))?.ownActivity;
    const dragon = cohort.add.find(row => row.ownActivity.startsWith('aerie-'))?.ownActivity;
    const roleXpRoom = !member.pve?.role ? 0 : member.pve.role.level === 3 ? 70 : 100;
    for (const weeks of [1, 4]) for (const pace of ['daily', 'all'] as const) for (const evening of ['arena', 'rest'] as const) {
      const control = schedule(weeks, pace, evening, raid, dragon);
      const treatment = schedule(weeks, pace, evening, raid, dragon, true);
      const raw = Array.from({ length: seedCount }, (_, sample) => {
        const seed = `${seedScope}calendar:${sample}`;
        const random = seededRandom(seed), chosen = control.map(() => Math.floor(random() * seedCount));
        const run = (days: GameDay[]) => runCalendar({ startsAtMs, maxStamina: stats.maxStamina, costs, days, arenaStamina: cost(RULES_V4.activityStamina.arena), roleXpRoom,
          outcome: (kind, day) => windows[kind]![chosen[day]] });
        return { seed, baseline: run(control), candidate: run(treatment) };
      });
      const baseline = averages(raw.map(row => row.baseline)), candidate = averages(raw.map(row => row.candidate));
      const comparison = compareNetGold(baseline.netGold, candidate.netGold);
      const rawFile = `${cohort.key}-${seat}-${weeks * 7}d-${pace}-${evening}.jsonl`;
      const sha256 = saveRows(join(output, rawFile), raw);
      calendar.push({ cohort: cohort.key, seat, realDays: 7 * weeks, pace, evening, baseline, candidate, comparison,
        raw: { file: rawFile, sha256 }, native: { file: reference, sha256: nativeSha256 } });
    }
  }
  const standaloneResults = measured.map(row => ({ cohort: row.cell.code, seats: row.standalone }));
  const blocked = calendar.filter(row => row.comparison.aboveLimit);
  const inputBlocked = frozen.some(entry => entry.sourceStatus === 'BALANCE GATE BLOCKED');
  const status = blocked.length || inputBlocked ? 'BALANCE GATE BLOCKED' : 'calendar-passed';
  for (const [file, expected] of Object.entries(hashes)) assert.equal(fileDigest(file), expected, file);
  save(join(output, 'report.json'), { status, inputBlocked, setupSha256, samples: seedCount, standalone: standaloneResults, calendar });
  console.log(JSON.stringify({ status, inputBlocked, cells: calendar.length, blocked: blocked.map(row => ({ cohort: row.cohort, seat: row.seat,
    realDays: row.realDays, pace: row.pace, evening: row.evening, growth: row.comparison.growth, baselineNet: row.baseline.netGold,
    candidateNet: row.candidate.netGold })), standalone: standaloneResults.map(row => ({ cohort: row.cohort, compared: row.seats.map(seat => seat.over10Percent) })) }));
}

main();

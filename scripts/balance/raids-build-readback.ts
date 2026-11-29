import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { CATALOG_V2 } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { planRaidSegment, type RaidSegmentInput } from '../../supabase/functions/_shared/domain/raids.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { cells, type Cell, type Trial } from './raids-sim.ts';

const accepted = [
  { id: 'solo-confirm-1', cell: 'ironwake-solo-entry', phase: 'confirmation-1', content: 'ironwake-redoubt' },
  { id: 'party-confirm-1', cell: 'ironwake-party-entry', phase: 'holdout', content: 'ironwake-redoubt' },
  { id: 'aerie-confirm-2', cell: 'aerie-standard-entry', phase: 'holdout', content: 'cinder-aerie' },
  { id: 'aerie-confirm-2', cell: 'aerie-challenge-entry', phase: 'holdout', content: 'cinder-aerie' },
] as const;
const sha = (body: Buffer) => createHash('sha256').update(body).digest('hex');
const read = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const save = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
type Row = { cell: string; phase?: string; raw: { file: string; sha256: string }; candidate: { count: number; wins: number } };
const unknownMessage = (error: unknown) => error instanceof Error ? error.message : String(error);

function freezeEvidence(data: (typeof accepted)[number]) {
  const home = resolve('.superpowers/raids-balance', data.id);
  const report = read<{ status: string; rows?: Row[]; results?: Row[]; registration?: { sha256: string }; setupSha256?: string }>(resolve(home, 'report.json'));
  const setupFile = resolve(home, 'setup.json');
  const setupSha256 = sha(readFileSync(setupFile));
  assert.equal(setupSha256, report.registration?.sha256 ?? report.setupSha256);
  assert.equal(report.status, data.id === 'solo-confirm-1' ? 'solo-confirmed' : 'party-combat-passed');
  const setup = read<{ group?: Cell[] | string; cohorts?: { cell: Cell }[]; range?: [string, string];
    phases?: { name: string; firstSeed: string; lastSeed: string }[] }>(setupFile);
  const registered = Array.isArray(setup.group) ? setup.group : setup.cohorts?.map(row => row.cell);
  const frozen = registered?.find(cell => cell.code === data.cell);
  assert(frozen, 'Missing registered entrant snapshot for ' + data.cell);
  assert.deepEqual(frozen.seats, cells.find(cell => cell.code === data.cell)?.seats, 'Registered entry inputs changed');
  const row = (report.rows ?? report.results)?.find(row => row.cell === data.cell && (row.phase === undefined || row.phase === data.phase));
  assert(row);
  const rawPath = resolve(home, row.raw.file);
  const raw = readFileSync(rawPath);
  assert.equal(sha(raw), row.raw.sha256);
  const trials = raw.toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line) as { seed: string; candidate: Trial });
  const phase = setup.phases?.find(phase => phase.name === data.phase);
  assert.equal(trials[0].seed, setup.range?.[0] ?? phase?.firstSeed);
  assert.equal(trials.at(-1)?.seed, setup.range?.[1] ?? phase?.lastSeed);
  assert.equal(trials.length, 2_000);
  assert.equal(new Set(trials.map(trial => trial.seed)).size, trials.length);
  assert.equal(trials.filter(trial => trial.candidate.clear).length, row.candidate.wins);
  return { frozen, trials, registration: { data, setupSha256, raw: { file: rawPath, sha256: row.raw.sha256 }, trials: trials.length } };
}

function productionTrial(content: RaidSegmentInput['content'], cell: Cell, seed: string): Trial {
  const slot = 301;
  const input: RaidSegmentInput = { kind: 'raid-segment', recipeVersion: 1, rulesVersion: 'v4', runId: cell.code + '-readback',
    startSlotIndex: slot, slotIndex: slot, segment: 1, content, mode: cell.lane, seed, seats: cell.seats };
  const first = planRaidSegment(input, seed, RULES_V4);
  const raid = content === 'ironwake-redoubt';
  const last = raid ? planRaidSegment({ ...input, slotIndex: slot + 1, segment: 2, carry: first.carry }, seed, RULES_V4) : first;
  if (raid) assert.equal(first.outcomes, undefined, 'Premature afternoon settlement');
  const fights = raid ? [...first.stages, ...last.stages] : last.stages;
  const outcomes = last.outcomes;
  assert(outcomes);
  assert.equal(outcomes.length, cell.seats.length);
  const boss = fights.find(stage => stage.ordinal === (raid ? 5 : 4));
  const incoming = boss?.log.events.flatMap(event => {
    if (event.kind !== 'attack') return [];
    const defender = boss.log.participants.find(unit => unit.side === 0 && unit.id === event.defenderId);
    return defender ? [event.damage / defender.maxHealth] : [];
  }) ?? [];
  return {
    clear: boss?.won ?? false,
    timeouts: fights.filter(stage => stage.log.durationMs === RULES_V4.combat.maximumDurationMs).length,
    maxBossHit: Math.max(0, ...incoming),
    potions: outcomes.map(outcome => outcome.potionsUsed),
    stages: fights.map(({ won, offsetMs, log }) => {
      const enteredHp = log.participants.filter(unit => unit.side === 0).map(unit => unit.initialHealth);
      return { minute: offsetMs / 60_000, enteredHp, standing: log.finalHp.slice(0, enteredHp.length).filter(hp => hp > 0).length,
        won, elapsedMs: log.durationMs };
    }),
    awards: outcomes.map((outcome, index) => {
      const member = cell.seats[index];
      assert.equal(outcome.gladiatorId, member.gladiatorId);
      const { xp, money: gold, loot } = outcome.rewards;
      const salvage = loot.filter(drop => drop.catalogId === 'salvage').reduce((count, drop) => count + drop.quantity, 0);
      const equipment = loot.filter(drop => drop.catalogId !== 'salvage');
      const gear = equipment.reduce((count, drop) => count + drop.quantity, 0);
      const twoHanded = member.build.equipment.weapon && CATALOG_V2.items[member.build.equipment.weapon.catalogId].hands === 2;
      const useful = equipment.reduce((count, item) => {
        const drop = CATALOG_V2.items[item.catalogId];
        const worn = member.build.equipment[drop.slot];
        if ((drop.hands === 2 && !twoHanded) || (drop.hands === 1 && twoHanded) || (drop.slot === 'offHand' && twoHanded)) return count;
        return count + (!worn || drop.stats.damage > worn.stats.damage || drop.stats.armor > worn.stats.armor ? item.quantity : 0);
      }, 0);
      const roleXp = !member.pve?.role ? 0 : raid ? outcome.won.length : gold ? (outcome.won.length - 1) * 2 + 4 : 0;
      return { gold, xp, salvage, gear, useful, roleXp };
    }),
  };
}

const id = process.argv[2];
assert.match(id ?? '', /^[a-z0-9][a-z0-9-]*$/, 'Specify a new readback ID');
const output = resolve('.superpowers/raids-evidence', id);
mkdirSync(output);
const script = fileURLToPath(import.meta.url);
const files = [script, 'scripts/balance/raids-sim.ts', ...['raids', 'party-combat', 'combat', 'dungeon', 'catalog-v2',
  'pve-abilities', 'pve-damage', 'pve-loot', 'pve-profile', 'pve-solo-tuning', 'potions', 'random', 'rules-v4', 'stats']
  .map(module => 'supabase/functions/_shared/domain/' + module + '.ts')];
const sources = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
writeFileSync(resolve(output, basename(script) + '.txt'), readFileSync(script), { flag: 'wx' });
const fixtures = accepted.map(freezeEvidence);
const setup = resolve(output, 'setup.json');
save(setup, { sources, conditions: 'Exact stage minute/entry health/standing count/duration/success and final potions/rewards/timeout/max incoming boss hit. Role XP is derived from outcome for comparison; SQL is outside this run.',
  inputs: fixtures.map(fixture => fixture.registration) });
const results = fixtures.map(({ frozen, trials, registration }) => {
  const differences: Record<string, number> = {}, examples: unknown[] = [];
  let wins = 0, stages = 0;
  for (const { seed, candidate } of trials) {
    try {
      const actual = productionTrial(registration.data.content, frozen, seed);
      wins += Number(actual.clear);
      stages += actual.stages.length;
      for (const key of Object.keys(candidate) as (keyof Trial)[]) if (!isDeepStrictEqual(actual[key], candidate[key])) {
        differences[key] = (differences[key] ?? 0) + 1;
        if (examples.length < 12) examples.push({ seed, key, actual: actual[key], expected: candidate[key] });
      }
    } catch (error) {
      differences.exception = (differences.exception ?? 0) + 1;
      if (examples.length < 12) examples.push({ seed, error: unknownMessage(error) });
    }
  }
  const row = { ...registration, wins, stages, differences, examples };
  console.log(JSON.stringify({ cell: frozen.code, trials: trials.length, wins, stages, differences, examples: examples.slice(0, 1) }));
  return row;
});
for (const [file, recorded] of Object.entries(sources)) assert.equal(sha(readFileSync(file)), recorded, 'Changed during readback: ' + file);
const ok = results.every(result => Object.keys(result.differences).length === 0);
save(resolve(output, 'report.json'), { ok, setupSha256: sha(readFileSync(setup)), results });
if (!ok) process.exitCode = 1;

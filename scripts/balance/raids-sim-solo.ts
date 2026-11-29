import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { simulateSkirmish, type SkirmishInput } from '../../supabase/functions/_shared/domain/party-combat.ts';
import type { PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { adaptCombat, arrangement, cells, retainedRaidCombatSource, summarize, trialBaseline, trialCandidate, type CandidateEngine, type Cell } from './raids-sim.ts';
import { gateFailures, type SoloKeeperTuning } from './raids-sim-recipe.ts';

const evidenceRoot = '.superpowers/raids-balance';
const domain = 'supabase/functions/_shared/domain';
const contracts = 'supabase/functions/_shared/contracts';
const combat = domain + '/party-combat.ts';
const scripts = ['scripts/balance/raids-sim.ts', 'scripts/balance/raids-sim-recipe.ts', 'scripts/balance/raids-sim-solo.ts'];
const original = cells.find(cell => cell.code === 'ironwake-solo-entry')!;
const anchor = original.seats[0];
const band = original.referenceBand!;
const rank1 = anchor.pve!.role;
const rank3 = { id: 'summoner', level: 3, ability: 'call-frost-spirit' } as const;
const seedScope = 'raids-v4-keeper-calibration:';
const screen = { name: 'screen', first: 20_000, samples: 1_000 } as const;
const confirmations = [
  { name: 'confirmation-1', first: 30_000, samples: 2_000 },
  { name: 'confirmation-2', first: 40_000, samples: 2_000 },
] as const;
const grids = [
  { name: 'grid-1', window: screen, health: [695, 755, 815, 875, 935], strikes: [44, 50, 56, 62] },
  { name: 'grid-2', window: { name: 'screen-2', first: 50_000, samples: 1_000 }, health: [725, 785, 845, 905, 965], strikes: [47, 53, 59, 65] },
] as const;
type Window = Readonly<{ name: string; first: number; samples: number }>;
type Row = ReturnType<typeof measure>;

function reference(role: PveRole | null, potions: number, label: string): Cell {
  return { code: label + '-' + potions + 'p', lane: 'solo', seats: [{
    ...anchor, pve: { ...anchor.pve!, role }, healthPotion: potions ? { belowPercent: 40, count: potions } : undefined,
  }] };
}

const noRole = (potions: number) => reference(null, potions, 'no-role');
const funded = noRole(2);
const coverage = [
  original, noRole(0), noRole(1), funded, reference(rank1, 0, 'ranger-1'), reference(rank1, 1, 'ranger-1'),
  reference(rank3, 2, 'summoner-3'),
  cells.find(cell => cell.code === 'ironwake-solo-undergear')!,
  { code: 'tier30-ranger-1-5p', lane: 'solo', seats: [{ ...cells.find(cell => cell.code === 'ironwake-party-progressed')!.seats[2], seat: 0 }] },
] satisfies Cell[];

const sha = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
const save = (file: string, json: unknown) => writeFileSync(file, JSON.stringify(json, null, 2) + '\n', { flag: 'wx' });
const seeds = (window: Window) => Array.from({ length: window.samples }, (_, index) => seedScope + (window.first + index));
const code = (tuning: SoloKeeperTuning) => tuning.maxHp + 'hp-' + tuning.normalStrike + 'strike';
const staticSources = [combat, 'docs/superpowers/specs/2026-11-26-raids-design.md', ...scripts,
  'scripts/balance/roles-merge-cases.ts', 'scripts/balance/sims.ts',
  ...[domain, contracts].flatMap(dir => readdirSync(dir).filter(file => file.endsWith('.ts')).map(file => dir + '/' + file))];

function prepareRows(window: Window, cell: Cell) {
  const fixture = arrangement(cell);
  return seeds(window).map(seed => ({ seed, baseline: trialBaseline(cell, fixture, seed) }));
}

function measure(home: string, cell: Cell, tuning: SoloKeeperTuning, fight: CandidateEngine,
  rows: ReturnType<typeof prepareRows>) {
  const fixture = arrangement(cell, tuning);
  const base = arrangement(cell);
  assert.deepEqual(fixture.enemies.slice(0, 4), base.enemies.slice(0, 4));
  const keeper = fixture.enemies[4][0].snapshot;
  const baseKeeper = base.enemies[4][0].snapshot;
  assert.deepEqual(keeper, { ...baseKeeper, maxHealth: tuning.maxHp });
  assert.equal(fixture.normalStrike, tuning.normalStrike);
  const unstamped: SkirmishInput = { battleId: 'solo-calibration-parity', rulesVersion: RULES_V4.version, rules: RULES_V4,
    dungeonTargetingVersion: 1, pveVersion: 'pve-v1', units: [...fixture.party, ...fixture.enemies[0]] };
  const parity = 16;
  for (const row of rows.slice(0, parity)) assert.deepEqual(fight(unstamped, row.seed), simulateSkirmish(unstamped, row.seed));
  const paired = rows.map(row => ({ ...row, candidate: trialCandidate(cell, fixture, row.seed, fight) }));
  assert.deepEqual(trialCandidate(cell, fixture, paired[0].seed, fight), paired[0].candidate);
  const file = resolve(home, cell.code + '-' + code(tuning) + '.jsonl');
  writeFileSync(file, paired.map(row => JSON.stringify(row)).join('\n') + '\n', { flag: 'wx' });
  const { overload } = deriveStats(cell.seats[0].build, RULES_V4);
  const candidate = summarize(paired.map(row => row.candidate), [activityCost(60, overload)], 160);
  const baseline = summarize(paired.map(row => row.baseline), [activityCost(45, overload)], 80);
  const pairedGain = paired.filter(row => row.candidate.clear && !row.baseline.clear).length;
  const pairedLoss = paired.filter(row => row.baseline.clear && !row.candidate.clear).length;
  return { cell: cell.code, candidate, baseline, tuning, raw: { file: basename(file), sha256: sha(file) }, parity,
    failures: gateFailures(candidate, cell.referenceBand), pairedGain, pairedLoss };
}

function choose(pairs: { primary: Row; witness: Row }[], previous?: SoloKeeperTuning) {
  const distance = (entry: (typeof pairs)[number]) => Math.abs(entry.primary.candidate.clearRate - ((band[0] + band[1]) / 2));
  return pairs
    .filter(({ primary, witness }) => primary.failures.length === 0 && witness.failures.length === 0 && witness.candidate.wins > 0
      && primary.candidate.interval95[0] >= band[0] && primary.candidate.interval95[1] <= band[1]
      && (!previous || code(primary.tuning) !== code(previous)))
    .sort((left, right) => distance(left) - distance(right)
      || right.witness.candidate.clearRate - left.witness.candidate.clearRate
      || left.primary.tuning.maxHp - right.primary.tuning.maxHp || left.primary.tuning.normalStrike - right.primary.tuning.normalStrike)[0]?.primary.tuning ?? null;
}

async function main() {
  const [mode, id, input, previous] = process.argv.slice(2);
  assert(mode === 'screen' || mode === 'confirm', 'Mode must be screen or confirm');
  assert.match(id ?? '', /^[a-z0-9][a-z0-9-]*$/, 'Specify a new evidence ID');
  const grid = mode === 'screen' ? grids.find(row => row.name === input) : undefined;
  const confirmation = mode === 'confirm' ? confirmations.find(row => row.name === previous) : undefined;
  assert(grid || confirmation, 'Specify grid-1/grid-2 for screen, or a screening ID and confirmation-1/confirmation-2 for confirm');
  const window = grid?.window ?? confirmation!;
  const group = grid ? [original, funded] : coverage;
  const selectionSource = grid ? null : (() => {
    assert.match(input ?? '', /^[a-z0-9][a-z0-9-]*$/, 'Specify a screening evidence ID');
    const file = resolve(evidenceRoot, input, 'report.json');
    const report = JSON.parse(readFileSync(file, 'utf8'));
    assert(report.selection?.maxHp && report.selection?.normalStrike && report.status === 'candidate-selected');
    return { file, sha256: sha(file), candidate: report.selection as SoloKeeperTuning };
  })();
  const candidates = selectionSource ? [selectionSource.candidate] : grid!.health.flatMap(maxHp => grid!.strikes.map(normalStrike => ({ maxHp, normalStrike })));
  const home = resolve(evidenceRoot, id);
  mkdirSync(home);
  const adapter = resolve(home, 'combat-adapter.mts');
  writeFileSync(adapter, adaptCombat(retainedRaidCombatSource()), { flag: 'wx' });
  for (const script of scripts) writeFileSync(resolve(home, basename(script) + '.txt'), readFileSync(script), { flag: 'wx' });
  const sourcePaths = [...new Set([...staticSources, adapter])];
  const sources = Object.fromEntries(sourcePaths.map(file => [file, sha(file)]));
  const setup = resolve(home, 'setup.json');
  const range = seeds(window);
  save(setup, { baseline: 'live v4 PvE profile, frozen from 885f1db8', window, seedScope, range: [range[0], range.at(-1)],
    group, candidates, selectionSource, sources, tuningScope: 'Keeper HP and normal-strike damage only. Sweep stays at .6 × 44.',
    selection: 'Require 25–40% with Wilson95 wholly inside band in screen, zero timeouts, 30% hit cap and at least one matched no-role clear. Nearest 32.5% first, then best no-role clears, lower HP, lower strike.' });
  const setupSha256 = sha(setup);
  console.log('Solo Keeper registered before sampling: ' + setupSha256);
  const { simulateSkirmish: fight } = await import(pathToFileURL(adapter).href) as { simulateSkirmish: CandidateEngine };
  const pairedControls = group.map(cell => prepareRows(window, cell));
  const measured = candidates.map(tuning => group.map((cell, index) => {
    const row = measure(home, cell, tuning, fight, pairedControls[index]);
    console.log(JSON.stringify({ ...tuning, cell: cell.code, rate: row.candidate.clearRate, failures: row.failures }));
    return row;
  }));
  const rows = measured.flat();
  const selection = grid ? choose(measured.map(([primary, witness]) => ({ primary, witness }))) : selectionSource!.candidate;
  const failures = grid
    ? (selection ? [] : ['no screened tuning passed selection requirements'])
    : rows.flatMap(row => row.failures.map(reason => row.cell + ': ' + reason));
  if (!grid && !rows.some(row => row.cell.startsWith('no-role-') && row.candidate.wins > 0)) failures.push('no entry No role clears');
  const status = failures.length ? 'BALANCE GATE BLOCKED' : grid ? 'candidate-selected' : 'solo-confirmed';
  for (const [file, expected] of Object.entries(sources)) assert.equal(sha(file), expected, file);
  save(resolve(home, 'report.json'), { status, selection, registration: { file: 'setup.json', sha256: setupSha256 },
    rows, failures, window, parity: rows.reduce((sum, row) => sum + row.parity, 0) });
  console.log(JSON.stringify({ status, selection, failures }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();

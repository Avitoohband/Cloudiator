import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { adaptCombat, arrangement, cells, retainedRaidCombatSource, summarize, trialBaseline, trialCandidate, type CandidateEngine, type Cell } from './raids-sim.ts';
import { calibratePartyBoss, rankedPartyFits, type PartyBossTuning } from './raids-party-tuning.ts';
import { gateFailures } from './raids-sim-recipe.ts';

type Group = 'ironwake' | 'aerie';
type Study = 'screen' | 'confirm';
const root = 'supabase/functions/_shared';
const base = { hpBasisPoints: 10_000, damageBasisPoints: 10_000 };
const adjustment = [7_000, 8_500, 10_000, 11_500, 13_000, 14_500, 16_000];
const panel = [
  { name: 'entry', index: 30_000, count: 2_000 },
  { name: 'holdout', index: 50_000, count: 2_000 },
] as const;
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
const hash = (body: string | Buffer) => createHash('sha256').update(body).digest('hex');
const fileHash = (file: string) => hash(readFileSync(file));

const withStock = (cell: Cell, code: string, count: number, firstRole?: 'shield-line'): Cell => ({
  ...cell, code, referenceBand: undefined,
  seats: cell.seats.map((seat, index) => ({ ...seat,
    ...(count > 0 ? { healthPotion: { belowPercent: 40, count } } : {}),
    ...(index === 0 && firstRole && seat.pve ? { pve: { ...seat.pve, role: { id: 'tank', level: 3, ability: firstRole } } } : {}),
  })),
});

async function study(group: Group, mode: Study, id: string, selected?: PartyBossTuning, refine?: PartyBossTuning) {
  assert.match(id, /^[a-z0-9][a-z0-9-]*$/);
  const output = resolve('.superpowers/raids-balance', id);
  mkdirSync(dirname(output), { recursive: true });
  mkdirSync(output);
  const adapter = resolve(output, 'combat-adapter.mts');
  const active = cells.filter(cell => cell.lane !== 'solo' && cell.code.startsWith(group));
  const anchors = active.filter(cell => cell.referenceBand);
  const noRoles = active.filter(cell => cell.code.endsWith('-no-role'));
  assert.equal(anchors.length, group === 'ironwake' ? 1 : 2);
  const cohorts = [...active,
    withStock(anchors[0], `${group}-entry-one-potion-shield-line`, 1, 'shield-line'),
    ...(group === 'aerie' ? [withStock(anchors[1], `${group}-challenge-one-potion-shield-line`, 1, 'shield-line')] : []),
  ];
  const shieldLine = group === 'aerie' ? cohorts.filter(cell => cell.code.endsWith('-one-potion-shield-line')) : [];
  const grid = refine ? [-750, -500, -250, 0, 250, 500, 750].flatMap(hp => [-750, -500, -250, 0, 250, 500, 750]
    .map(damage => ({ hpBasisPoints: refine.hpBasisPoints + hp, damageBasisPoints: refine.damageBasisPoints + damage })))
    : adjustment.flatMap(hpBasisPoints => adjustment.map(damageBasisPoints => ({ hpBasisPoints, damageBasisPoints })));
  const candidates = mode === 'confirm' ? [selected!] : grid;
  const phases = mode === 'screen' ? [{ name: 'screen', index: 0, count: 256 }] : panel;
  writeFileSync(adapter, adaptCombat(retainedRaidCombatSource()), { flag: 'wx' });
  const sourcePaths = [fileURLToPath(import.meta.url), 'scripts/balance/raids-sim.ts', 'scripts/balance/raids-sim-recipe.ts',
    'scripts/balance/raids-party-tuning.ts', 'scripts/balance/roles-merge-cases.ts', adapter,
    'docs/superpowers/specs/2026-11-26-raids-design.md',
    ...['domain', 'contracts'].flatMap(folder => readdirSync(`${root}/${folder}`).filter(name => name.endsWith('.ts')).map(name => `${root}/${folder}/${name}`)),
  ];
  const sourceHashes = Object.fromEntries(sourcePaths.map(file => [file, fileHash(file)]));
  const seed = (index: number) => `raids-party-v4:${id}:${index}`;
  const setup = { group, mode, id, sourceHashes, candidates, phases: phases.map(phase => ({ ...phase, firstSeed: seed(phase.index),
    lastSeed: seed(phase.index + phase.count - 1) })), cohorts: (mode === 'screen' ? [...anchors, ...noRoles, ...shieldLine] : cohorts).map(cell => ({ cell, fixture: arrangement(cell) })),
    comparison: 'Native v4 Skychain at identical frozen members, health potion supply and mode. Raid stand-in uses identical pve-v1 mechanics; only new bosses get their policies.' };
  const registration = resolve(output, 'setup.json');
  writeFileSync(registration, json(setup), { flag: 'wx' });
  writeFileSync(resolve(output, 'runner.ts.txt'), readFileSync(fileURLToPath(import.meta.url)), { flag: 'wx' });
  console.log(`Registered before sampling: ${fileHash(registration)}`);
  const { simulateSkirmish: fight } = await import(pathToFileURL(adapter).href) as { simulateSkirmish: CandidateEngine };
  if (mode === 'screen') {
    const phase = phases[0];
    const trialSeeds = Array.from({ length: phase.count }, (_, index) => seed(phase.index + index));
    const rows = candidates.map(tuning => ({ tuning, cohorts: anchors.map(cell => {
      const fixture = calibratePartyBoss(arrangement(cell), tuning);
      const sample = trialSeeds.map(seed => trialCandidate(cell, fixture, seed, fight));
      return { cell: cell.code, band: cell.referenceBand!, wins: sample.filter(row => row.clear).length,
        clearRate: sample.filter(row => row.clear).length / sample.length, timeouts: sample.reduce((sum, row) => sum + row.timeouts, 0),
        maxBossHit: Math.max(...sample.map(row => row.maxBossHit)), raw: sample.map(row => [Number(row.clear), row.timeouts, row.maxBossHit]) };
    }) }));
    const ranked = rankedPartyFits(rows);
    const witnesses = [...noRoles, ...shieldLine];
    const checked = ranked.slice(0, 16).map(row => ({ tuning: row.tuning, witnesses: witnesses.map(cell => {
      const fixture = calibratePartyBoss(arrangement(cell), row.tuning);
      const raw = trialSeeds.map(seed => {
        const measured = trialCandidate(cell, fixture, seed, fight);
        return [Number(measured.clear), measured.timeouts, measured.maxBossHit, Math.max(...measured.stages.map(stage => stage.elapsedMs))];
      });
      return { cell: cell.code, wins: raw.filter(row => row[0]).length, timeouts: raw.reduce((sum, row) => sum + row[1], 0),
        maxBossHit: Math.max(...raw.map(row => row[2])), maxFightMs: Math.max(...raw.map(row => row[3])), raw };
    }) }));
    const eligible = checked.filter(row => row.witnesses.every(measure => measure.wins > 0 && measure.timeouts === 0 && measure.maxBossHit <= .30
      && (!measure.cell.endsWith('shield-line') || measure.maxFightMs <= .90 * RULES_V4.combat.maximumDurationMs)));
    writeFileSync(resolve(output, 'report.json'), json({ setupSha256: fileHash(registration), rows, ranked: ranked.map(row => row.tuning), checked, eligible }), { flag: 'wx' });
    const present = (row: typeof rows[number]) => ({ ...row, cohorts: row.cohorts.map(({ raw: _raw, ...cohort }) => cohort) });
    const starting = rows.find(row => row.tuning.hpBasisPoints === base.hpBasisPoints && row.tuning.damageBasisPoints === base.damageBasisPoints);
    console.log(JSON.stringify({ group, starting: starting ? present(starting) : null,
      preferred: ranked.slice(0, 6).map(row => present(row as typeof rows[number])), eligible: eligible.slice(0, 3).map(row => ({ ...row,
        witnesses: row.witnesses.map(({ raw: _raw, ...witness }) => witness) })) }));
  } else {
    const candidate = candidates[0];
    const results = [];
    for (const phase of phases) for (const cell of cohorts) {
      const fixture = calibratePartyBoss(arrangement(cell), candidate);
      const trials = Array.from({ length: phase.count }, (_, index) => {
        const pairSeed = seed(phase.index + index);
        return { seed: pairSeed, candidate: trialCandidate(cell, fixture, pairSeed, fight), baseline: trialBaseline(cell, fixture, pairSeed) };
      });
      const costs = cell.seats.map(seat => deriveStats(seat.build, RULES_V4).overload);
      const candidateCost = costs.map(overload => activityCost(group === 'ironwake' ? 60 : 40, overload));
      const baselineCost = costs.map(overload => activityCost(40, overload));
      const perMember = (layer: 'candidate' | 'baseline') => trials.map(row => row[layer]);
      const measured = summarize(perMember('candidate'), candidateCost, group === 'ironwake' ? 160 : 80);
      const baseline = summarize(perMember('baseline'), baselineCost, 80);
      const failures = gateFailures(measured, cell.referenceBand);
      if (cell.code.endsWith('-no-role') && measured.wins === 0) failures.push('no-role-unreachable');
      const raw = `${cell.code}-${phase.name}.jsonl`;
      const data = trials.map(row => JSON.stringify(row)).join('\n') + '\n';
      writeFileSync(resolve(output, raw), data, { flag: 'wx' });
      const result = { cell: cell.code, phase: phase.name, band: cell.referenceBand, candidateCost, baselineCost,
        candidate: measured, baseline, failures, raw: { file: raw, sha256: hash(data) } };
      results.push(result);
      console.log(JSON.stringify({ cell: cell.code, phase: phase.name, clearRate: measured.clearRate, baseline: baseline.clearRate, failures }));
    }
    const status = results.some(row => row.failures.length) ? 'BALANCE GATE BLOCKED' : 'party-combat-passed';
    writeFileSync(resolve(output, 'report.json'), json({ group, status, candidate, setupSha256: fileHash(registration), results }), { flag: 'wx' });
    console.log(status);
  }
  for (const [file, digest] of Object.entries(sourceHashes)) assert.equal(fileHash(file), digest, file);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [group, mode, id, hp, damage] = process.argv.slice(2);
  assert(group === 'ironwake' || group === 'aerie', 'Expected ironwake or aerie');
  assert(mode === 'screen' || mode === 'confirm', 'Expected screen or confirm');
  const tuning = hp && damage ? { hpBasisPoints: Number(hp), damageBasisPoints: Number(damage) } : undefined;
  assert(mode !== 'confirm' || tuning, 'Confirm an explicitly selected tuning');
  await study(group, mode, id, mode === 'confirm' ? tuning : undefined, mode === 'screen' ? tuning : undefined);
}

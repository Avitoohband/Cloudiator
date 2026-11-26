// Offline worn-build admission model. The SQL integration suite still owns the real slot transaction.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkSources, registerSources, snapshot } from './roles-matrix.ts';
import { buildAt } from './verify-v3.ts';

const output = resolve('.superpowers/roles-matrix-mountain-retune-cadence-v1');
const base = 'fc8976d97ae0b7870e2a4d8d3f5ceb97dc5e5e55';
const shared = 'supabase/functions/_shared';
const evidence = '.superpowers/roles-matrix-mountain-retune-confirm-v1';
const script = 'scripts/balance/roles-cadence.mjs';
const read = file => readFileSync(file);
const jsonBytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const gitRoot = process.cwd().replaceAll('\\', '/');
const archived = file => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, 'show', `${base}:${file}`], { windowsHide: true });
mkdirSync(output);
const sources = registerSources(output);
const previous = JSON.parse(read(`${evidence}/source-manifest.json`));
assert.deepEqual(sources.baseline, previous.baseline);
assert.deepEqual(sources.candidate, previous.candidate);
const backend = ['baseline', 'candidate'].map(lane => Object.fromEntries(['jobs.ts', 'failure.ts'].map(name => {
  const source = `${shared}/backend/${name}`;
  return [source, snapshot(output, `${lane}/${source}`, lane === 'baseline' ? archived(source) : read(source))];
})));
const definitions = ['34-items.sql', '35-balance.sql', '43-strategy.sql'].map(name => `supabase/sql/${name}`);
const setup = Object.fromEntries([script, ...definitions].map(file => [file, snapshot(output, `cadence-setup/${file}.source`, read(file))]));
const sourceManifestSha256 = snapshot(output, 'source-manifest.json', jsonBytes(sources));

const levels = [[3, 'woodland', 'wolf-den'], [7, 'outpost', 'raider-stronghold'], [12, 'mountain', 'troll-hall']];
const classes = ['berserker', 'guardian', 'duelist'];
const activities = ['expedition', 'dungeon', 'arena'];
const rest = { kind: 'rest' };
const cases = levels.flatMap(([level, expeditionId, dungeonId]) => classes.map(classId => {
  const chosen = buildAt(level, classId, 'bow', 'light');
  const allocations = { ...chosen.allocations, strength: chosen.allocations.strength + chosen.allocations.endurance, endurance: 0 };
  const worn = { ...chosen, allocations };
  const alternate = { ...buildAt(level, classId, 'axe', 'heavy'), allocations, stance: 'offensive' };
  const expedition = { kind: 'expedition', expeditionId };
  const dungeon = { kind: 'dungeon', dungeonId };
  const arena = { kind: 'arena' };
  return { fixture: `${level}-${classId}`, level, worn, alternate,
    schedules: [[expedition, dungeon, arena], [rest, dungeon, arena], [expedition, rest, arena], [expedition, dungeon, rest]],
    selection: { id: 'tank', level: 3, ability: 'shield-line' } };
}));
const registration = { sourceManifestSha256, backend, setup, cases, indices: 'every integer from 0 through worn maximum stamina, inclusive',
  policy: 'Hold ordinary progression fixed for exact Arena isolation. Compare an identical worn build and plan to the PvE preset case across morning through evening. Future SQL tests must exercise actual admission and debit.' };
const registrationSha256 = snapshot(output, 'registration.json', jsonBytes(registration));
console.log(JSON.stringify({ registrationSha256, fixtures: cases.length }));

async function engine(lane) {
  const from = file => import(pathToFileURL(resolve(output, lane, `${shared}/${file}`)).href);
  const { RULES_V3: rules } = await from('domain/rules-v3.ts');
  const { prepareActivity } = await from('backend/jobs.ts');
  const { slotAt } = await from('domain/clock.ts');
  const { choiceAllowedInPhase } = await from('domain/schedule-choice.ts');
  return { rules, prepareActivity, slotAt, choiceAllowedInPhase,
    ...(lane === 'candidate' ? await from('domain/pve-profile.ts') : {}) };
}
const [v3, pve] = await Promise.all(['baseline', 'candidate'].map(engine));

function prepare(engine, snapshot, level, index) {
  const { classId, stance, allocations, equipment } = snapshot;
  const items = Object.values(equipment).filter(Boolean);
  return engine.prepareActivity({ gladiatorId: 'cadence-reference-owner', slotIndex: index, trainingActivitiesEarlierInDay: 0,
    rulesVersion: 'v3', level, earnedPoints: 10 + 4 * level, items,
    build: { classId, stance, allocations, equipment: Object.fromEntries(Object.entries(equipment).map(([slot, value]) => [slot, value?.id ?? null])) } }, engine.rules);
}

function day(engine, preparations, alternate, schedule, starting, leak) {
  let stamina = starting;
  return schedule.map((choice, index) => {
    const prepared = preparations[index];
    const { phase } = engine.slotAt(index * engine.rules.clock.slotMs);
    assert.ok(engine.choiceAllowedInPhase(phase, choice, engine.rules));
    const isPve = choice.kind === 'expedition' || choice.kind === 'dungeon';
    const debit = (leak && isPve ? alternate[index] : prepared).costs[choice.kind];
    const fallback = stamina < debit;
    const after = choice.kind === 'rest' || fallback ? prepared.staminaMaximum : stamina - debit;
    const event = { phase, choice: choice.kind, before: stamina, debit: fallback ? 0 : debit, after, fallback };
    stamina = after;
    return event;
  });
}

const fixtures = cases.map(entry => {
  const old = activities.map((_, index) => prepare(v3, entry.worn, entry.level, index));
  const current = activities.map((_, index) => prepare(pve, entry.worn, entry.level, index));
  const profile = { version: 'pve-v1', role: entry.selection, build: entry.alternate };
  const effective = pve.effectivePveBuild(profile, current[0].snapshot, entry.level);
  const alternate = activities.map((_, index) => prepare(pve, effective, entry.level, index));
  assert.equal(JSON.stringify(old), JSON.stringify(current));
  assert.notEqual(alternate[0].arenaFighter.baseDamage, current[0].arenaFighter.baseDamage);
  assert.ok(alternate[0].costs.expedition > current[0].costs.expedition);
  let trials = 0, changedArenaIfAlternateDebit = 0, eligible = 0;
  const rows = [];
  for (const [plan, schedule] of entry.schedules.entries()) {
    for (let stamina = 0; stamina <= old[0].staminaMaximum; stamina++) {
      const oldDay = day(v3, old, alternate, schedule, stamina, false);
      const currentDay = day(pve, current, alternate, schedule, stamina, false);
      const leak = day(pve, current, alternate, schedule, stamina, true);
      assert.deepEqual(currentDay, oldDay);
      const arena = schedule[2].kind === 'arena';
      trials++;
      eligible += Number(arena && !oldDay[2].fallback);
      changedArenaIfAlternateDebit += Number(arena && oldDay[2].fallback !== leak[2].fallback);
      rows.push({ plan, stamina, v3: oldDay, candidate: currentDay, ifAlternateDebit: leak });
    }
  }
  assert.ok(changedArenaIfAlternateDebit > 0);
  const raw = `${entry.fixture}.jsonl`;
  const sha256 = snapshot(output, raw, Buffer.from(`${rows.map(row => JSON.stringify(row)).join('\n')}\n`));
  return { fixture: entry.fixture, wornCosts: current[0].costs, alternateCosts: alternate[0].costs, trials, eligible, changedArenaIfAlternateDebit, raw, sha256 };
});

checkSources(output, sources);
for (const [index, lane] of ['baseline', 'candidate'].entries()) {
  for (const [file, digest] of Object.entries(backend[index])) {
    assert.equal(sha(read(resolve(output, lane, file))), digest);
    if (lane === 'candidate') assert.equal(sha(read(file)), digest);
  }
}
for (const [file, digest] of Object.entries(setup)) {
  assert.equal(sha(read(file)), digest);
  assert.equal(sha(read(resolve(output, `cadence-setup/${file}.source`))), digest);
}
const result = { status: 'CADENCE MODEL PASSED', registrationSha256,
  trials: fixtures.reduce((sum, row) => sum + row.trials, 0),
  unchangedArenaAdmissions: fixtures.reduce((sum, row) => sum + row.eligible, 0),
  alteredIfPresetChangedDebits: fixtures.reduce((sum, row) => sum + row.changedArenaIfAlternateDebit, 0), fixtures };
snapshot(output, 'report.json', jsonBytes(result));
console.log(JSON.stringify(result));

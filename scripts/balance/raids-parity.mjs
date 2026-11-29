// Compare retained Arena and Battle plan lanes from independently registered source copies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindSnapshots, directFiles, load, prepare, registeredInputs, run } from './roles-arena-parity.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseCommit = '885f1db8';
const versions = ['v1', 'v2', 'v3', 'v4'];
const sourceRoots = ['supabase/functions/_shared/domain', 'supabase/functions/_shared/contracts', 'supabase/functions/_shared/backend'];
const runnerFiles = ['scripts/balance/raids-parity.mjs', 'scripts/balance/roles-arena-parity.mjs'];
const directions = ['forward', 'reverse'];
const hash = data => createHash('sha256').update(data).digest('hex');
const local = file => relative(root, file).replaceAll('\\', '/');
const safeDirectory = root.replaceAll('\\', '/').replace(/\/$/, '');
const git = (...args) => execFileSync('git', ['-c', `safe.directory=${safeDirectory}`, ...args], { cwd: root, windowsHide: true });

function save(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { flag: 'wx' });
  return hash(data);
}

const saveJson = (file, value) => save(file, `${JSON.stringify(value, null, 2)}\n`);

function sourceFiles(directory) {
  return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap(entry => {
    const file = `${directory}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(file);
    return entry.isFile() && file.endsWith('.ts') ? [file] : [];
  });
}

function registerSources(out) {
  const retainedCommit = git('rev-parse', baseCommit).toString().trim();
  const candidateCommit = git('rev-parse', 'HEAD').toString().trim();
  assert.equal(git('merge-base', retainedCommit, candidateCommit).toString().trim(), retainedCommit, 'Worktree is outside the approved raid lineage');
  const tracked = git('ls-tree', '-r', '--name-only', retainedCommit, ...sourceRoots, ...directFiles)
    .toString().trim().split(/\r?\n/).filter(file => file.endsWith('.ts') || directFiles.includes(file));
  const working = [...new Set([...sourceRoots.flatMap(sourceFiles), ...directFiles])];
  const variants = {};
  for (const [variant, files] of [['retained', tracked], ['candidate', working]]) {
    variants[variant] = Object.fromEntries(files.sort().map(file => {
      const bytes = variant === 'retained' ? git('show', `${retainedCommit}:${file}`) : readFileSync(resolve(root, file));
      return [file, save(resolve(out, variant, file), bytes)];
    }));
  }
  const runners = Object.fromEntries(runnerFiles.map(file => [file, save(resolve(out, 'setup', file), readFileSync(resolve(root, file)))]));
  const sourceManifestSha256 = saveJson(resolve(out, 'source-manifest.json'), {
    registeredAt: new Date().toISOString(), node: process.version, retainedCommit, candidateCommit, variants, runners,
  });
  return { retainedCommit, candidateCommit, variants, runners, sourceManifestSha256 };
}

function verifySources(out, { variants, runners }) {
  for (const [variant, files] of Object.entries(variants)) {
    for (const [file, digest] of Object.entries(files)) {
      assert.equal(hash(readFileSync(resolve(out, variant, file))), digest, `${variant} snapshot changed for ${file}`);
      if (variant === 'candidate') assert.equal(hash(readFileSync(resolve(root, file))), digest, `Worktree changed for ${file}`);
    }
  }
  for (const [file, digest] of Object.entries(runners)) {
    assert.equal(hash(readFileSync(resolve(root, file))), digest, `Runner changed for ${file}`);
    assert.equal(hash(readFileSync(resolve(out, 'setup', file))), digest, `Registered runner copy changed for ${file}`);
  }
}

const roleProfiles = [
  { id: 'tank', level: 1, ability: 'stand-firm' },
  { id: 'buffer', level: 3, ability: 'ward' },
  { id: 'summoner', level: 3, ability: 'call-frost-spirit' },
];
const currentV4Routes = {
  dungeons: ['siltgate-cistern', 'ashvault-foundry', 'skychain-bastion'],
  dungeonModes: ['standard', 'challenge'],
  expeditions: ['slatewater-ford', 'cinderstep-pass', 'stormglass-ridge', 'sunbreak-summit'],
  depths: [15, 20, 25, 30],
  roles: roleProfiles,
};

function orderFixture(fixture, direction) {
  if (direction === 'forward') return fixture;
  const [left, right, ...rest] = fixture.arena;
  return { ...fixture, arena: [right, left, ...rest],
    dungeons: fixture.dungeons.map(dungeon => ({ ...dungeon, members: [...dungeon.members].reverse() })) };
}

function upperDungeon(engine, fixture, index, seed, routes) {
  const { rules, dungeon } = engine;
  const dungeonId = routes.dungeons[index % routes.dungeons.length];
  const dungeonMode = routes.dungeonModes[index % routes.dungeonModes.length];
  const noRole = Math.floor(index / (routes.dungeons.length * routes.dungeonModes.length)) % 2 === 0;
  const slotIndex = 1;
  const members = fixture.arena.slice(0, dungeonMode === 'challenge' ? 2 : 3);
  const humans = members.map((member, seat) => ({
    kind: 'human', seat, gladiatorId: member.gladiatorId, activityId: `v4-dungeon-${seat}`,
    name: `Fighter ${seat + 1}`, level: member.level, build: prepare(engine, member, slotIndex).snapshot,
    ...(member.healthPotion ? { healthPotion: member.healthPotion } : {}),
  }));
  const hires = dungeon.hiredRolesFor(humans.map(human => human.build.stance))
    .map((role, seat) => ({ kind: 'hireling', seat: humans.length + seat, role }));
  const base = { kind: 'dungeon', runId: `raid-parity:${dungeonId}`, slotIndex, startsAtMs: slotIndex * rules.clock.slotMs,
    dungeonId, dungeonMode, rulesVersion: rules.version };
  const plan = (members, roleVersion) => {
    const seats = [...members, ...hires];
    const input = { ...base, seats, ...roleVersion };
    const normal = dungeon.planDungeonRun(input, seed, rules);
    const explicit = dungeon.planDungeonRun({ ...input, dungeonTargetingVersion: 1,
      seats: [...members.map(seat => ({ ...seat, targetPriority: 'lowest-health' })), ...hires] }, seed, rules);
    assert.equal(JSON.stringify(normal), JSON.stringify(explicit),
      `Default Battle plan changed bytes for ${dungeonId} ${dungeonMode} ${input.pveVersion ?? 'unstamped'}`);
    return normal;
  };
  return { upperDungeon: plan(humans, {}), profiledUpperDungeon: plan(humans.map((human, seat) => ({
    ...human, pve: { version: 'pve-v1', role: noRole ? null : routes.roles[seat] },
  })), { pveVersion: 'pve-v1' }) };
}

function upperSolo(engine, fixture, index, seed, routes) {
  const { rules, jobs } = engine;
  const member = fixture.arena[index % fixture.arena.length];
  const slotIndex = 1;
  const skill = prepare(engine, member, slotIndex);
  const runWith = jobs.executorsFor(rules).simulation;
  const base = { gladiatorId: member.gladiatorId, slotIndex, cutoffMs: slotIndex * rules.clock.slotMs, rulesVersion: rules.version,
    scheduleVersion: 1, derived: skill.derived, costs: skill.costs, trainingPoints: skill.trainingPoints, trainingAllowed: skill.trainingAllowed,
    starting: { stamina: { current: skill.staminaMaximum, maximum: skill.staminaMaximum }, level: member.level, xp: 0,
      earnedPoints: member.earnedPoints, unspentPoints: 0, league: skill.league, rating: member.rating, peakStrength: 0, tournamentOptIn: false },
    ...(member.healthPotion ? { healthPotion: member.healthPotion } : {}),
  };
  const noRole = Math.floor(index / Math.max(routes.expeditions.length, routes.depths.length)) % 2 === 0;
  const profile = { pve: { version: 'pve-v1', role: noRole ? null : routes.roles[index % routes.roles.length] } };
  const plan = (activityId, choice, roleVersion) => {
    const input = { ...base, activityId, choice, ...roleVersion };
    const runBuild = build => runWith({ seed: `${seed}:${activityId}`, snapshot: { ...input, build } });
    const normal = runBuild(skill.snapshot);
    const explicit = runBuild(prepare(engine, member, slotIndex, 'lowest-health').snapshot);
    assert.equal(JSON.stringify(normal), JSON.stringify(explicit), `Default Battle plan changed bytes for ${activityId}`);
    return normal;
  };
  const expeditionId = routes.expeditions[index % routes.expeditions.length];
  const depth = routes.depths[index % routes.depths.length];
  return {
    upperExpedition: plan(`raid-parity:${expeditionId}`, { kind: 'expedition', expeditionId }, {}),
    profiledUpperExpedition: plan(`raid-parity:${expeditionId}`, { kind: 'expedition', expeditionId }, profile),
    deep: plan(`raid-parity:deep-${depth}`, { kind: 'deep', depth }, {}),
    profiledDeep: plan(`raid-parity:deep-${depth}`, { kind: 'deep', depth }, profile),
  };
}

function runLanes(engine, fixture, index, seed, routes) {
  const legacy = run(engine, fixture, index, seed);
  return routes ? { ...legacy, ...upperDungeon(engine, fixture, index, `${seed}:upper-dungeon`, routes),
    ...upperSolo(engine, fixture, index, `${seed}:upper-solo`, routes) } : legacy;
}

function compareLanes(left, right) {
  const names = new Set([...Object.keys(left), ...Object.keys(right)]);
  const result = {};
  for (const name of names) {
    const baseline = JSON.stringify(left[name]);
    const candidate = JSON.stringify(right[name]);
    if (baseline === undefined && candidate === undefined) continue;
    result[name] = { retained: baseline === undefined ? null : hash(baseline), candidate: candidate === undefined ? null : hash(candidate),
      retainedBytes: baseline === undefined ? 0 : Buffer.byteLength(baseline),
      candidateBytes: candidate === undefined ? 0 : Buffer.byteLength(candidate), equal: baseline === candidate };
  }
  return result;
}

async function main() {
  const [label, firstText = '0', countText = '256', ...extra] = process.argv.slice(2);
  assert.ok(label && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label) && /^\d+$/.test(firstText) && /^\d+$/.test(countText) && !extra.length,
    'Usage: node --experimental-transform-types scripts/balance/raids-parity.mjs <new-label> [first-seed-index] [count ≥ 256]');
  const first = Number(firstText), count = Number(countText);
  assert.ok(Number.isSafeInteger(first + count) && count >= 256 && count <= 4096, 'Seed interval out of range');
  const out = resolve(root, '.superpowers', 'raids-evidence', `parity-${label}`);
  assert.ok(!existsSync(out), 'Evidence and seed label already exist');
  const sources = registerSources(out);
  const loader = bindSnapshots(out, sources.variants);
  const seedPrefix = `cloudiator-raids-2026-11-26-parity-${label}`;
  try {
    const retained = Object.fromEntries(await Promise.all(versions.map(async version => [version, await load(out, 'retained', version)])));
    const fixtures = Object.fromEntries(versions.map(version => [version,
      registeredInputs(retained[version].catalog, retained[version].rules, first, count)]));
    const registrationSha256 = saveJson(resolve(out, 'registration.json'), {
      sourceManifestSha256: sources.sourceManifestSha256, seedPrefix, first, endExclusive: first + count, versions, directions,
      reverseOrder: 'Swap the same two Arena duel/practice/spar fighters and reverse the legacy dungeon member list.',
      fixtureByVersion: fixtures, currentV4Routes, comparison: 'Exact complete JSON bytes, retained executed first in each pair',
    });
    const comparisons = [], failures = [], counts = {};
    for (const version of versions) {
      const candidate = await load(out, 'candidate', version);
      const routes = version === 'v4' ? currentV4Routes : undefined;
      for (const direction of directions) {
        const fixture = orderFixture(fixtures[version], direction);
        const totals = {};
        counts[`${version}:${direction}`] = totals;
        for (let index = first; index < first + count; index++) {
          const seed = `${seedPrefix}:${version}:${index}`;
          let left, right, variant = 'retained';
          try {
            left = runLanes(retained[version], fixture, index, seed, routes);
            variant = 'candidate';
            right = runLanes(candidate, fixture, index, seed, routes);
          } catch (error) {
            const issue = { version, direction, seed, variant, error: String(error) };
            failures.push(issue);
            comparisons.push(issue);
            break;
          }
          const lanes = compareLanes(left, right);
          for (const [name, lane] of Object.entries(lanes)) {
            totals[name] = (totals[name] ?? 0) + Number(lane.equal);
            if (lane.equal) continue;
            if (!failures.some(issue => issue.version === version && issue.direction === direction && issue.name === name)) {
              saveJson(resolve(out, `mismatch-${version}-${direction}-${name}.json`),
                { seed, retained: left[name], candidate: right[name] });
            }
            failures.push({ version, direction, seed, name });
          }
          comparisons.push({ version, direction, seed, lanes });
        }
      }
      console.log(JSON.stringify({ version, directionPairs: directions.length * count,
        failures: failures.filter(row => row.version === version).length }));
    }
    verifySources(out, sources);
    const comparisonsSha256 = save(resolve(out, 'comparisons.jsonl'), `${comparisons.map(row => JSON.stringify(row)).join('\n')}\n`);
    const result = { ok: failures.length === 0, retainedCommit: sources.retainedCommit, candidateCommit: sources.candidateCommit,
      evidence: local(out), seedPrefix, first, endExclusive: first + count, seedsPerVersion: count, versions, directions,
      pairCount: comparisons.filter(row => row.lanes).length, counts, failures, registrationSha256, comparisonsSha256 };
    saveJson(resolve(out, 'result.json'), result);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } finally { loader.deregister(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();

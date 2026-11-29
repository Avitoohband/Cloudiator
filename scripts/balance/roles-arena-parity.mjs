// Executes both the retained and candidate implementations from exact, registered source copies.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const retained = { v3: 'fc8976d97ae0b7870e2a4d8d3f5ceb97dc5e5e55', v4: 'bdf5ca0' };
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const contracts = `${shared}/contracts`;
const browser = 'src/features/practice/practice.ts';
export const directFiles = [
  `${shared}/backend/jobs.ts`, `${shared}/backend/failure.ts`, `${shared}/backend/friend-spars.ts`,
  browser, 'src/features/character/profile-card.ts', 'src/features/inventory/gear.ts',
  'src/features/build/fixed-build.ts', 'src/features/build/target-priority.ts', 'src/lib/api/command-attempt.ts',
  'src/lib/time-format.ts', 'src/features/inventory/item-presentation.ts', 'src/features/character/class-bonus.ts',
  'src/features/character/creation-points.ts', 'src/lib/rules-version.ts', 'public/assets/ui/icons.json',
];
const hash = data => createHash('sha256').update(data).digest('hex');
const local = file => relative(root, file).replaceAll('\\', '/');
const gitRoot = root.replaceAll('\\', '/').replace(/\/$/, '');
const git = (...args) => execFileSync('git', ['-c', `safe.directory=${gitRoot}`, ...args], { cwd: root, windowsHide: true });

function save(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { flag: 'wx' });
  return hash(data);
}

const saveJson = (file, data) => save(file, `${JSON.stringify(data, null, 2)}\n`);

function snapshot(out, version) {
  const commits = { retained: retained[version], candidate: 'worktree' };
  const candidateCommit = git('rev-parse', 'HEAD').toString().trim();
  const controlCommit = git('rev-parse', commits.retained).toString().trim();
  const mergeHead = git('rev-parse', '--git-path', 'MERGE_HEAD').toString().trim();
  const candidateParent = version === 'v4' && existsSync(resolve(root, mergeHead)) ? 'MERGE_HEAD' : candidateCommit;
  assert.equal(git('merge-base', controlCommit, candidateParent).toString().trim(), controlCommit,
    'Candidate commit does not descend from the retained baseline');
  const tracked = git('ls-tree', '-r', '--name-only', commits.retained, domain, contracts, ...directFiles).toString().trim().split(/\r?\n/);
  const candidate = [domain, contracts].flatMap(directory => readdirSync(resolve(root, directory)).map(file => `${directory}/${file}`));
  const variants = {};
  for (const [variant, source] of [['retained', tracked], ['candidate', [...candidate.filter(file => file.endsWith('.ts')), ...directFiles]]]) {
    source.sort();
    variants[variant] = Object.fromEntries(source.map(file => {
      const bytes = variant === 'retained' ? git('show', `${commits.retained}:${file}`) : readFileSync(resolve(root, file));
      return [file, save(resolve(out, variant, file), bytes)];
    }));
  }
  const script = fileURLToPath(import.meta.url);
  const scriptSha256 = save(resolve(out, 'runner.mjs'), readFileSync(script));
  const sourceManifestSha256 = saveJson(resolve(out, 'source-manifest.json'), {
    registeredAt: new Date().toISOString(), commits, candidateCommit, controlCommit, version, node: process.version,
    script: local(script), scriptSha256, variants,
  });
  return { scriptSha256, sourceManifestSha256, variants };
}

/** Match the browser bundle's aliases while loading the exact registered originals in Node. */
export function bindSnapshots(out, variants) {
  const directories = Object.entries(variants).map(([variant, sources]) => [resolve(out, variant), sources]);
  return registerHooks({ resolve(specifier, context, nextResolve) {
    if (!context.parentURL?.startsWith('file:')) return nextResolve(specifier, context);
    const parent = fileURLToPath(context.parentURL);
    const found = directories.find(([directory]) => parent.startsWith(directory + sep));
    if (!found) return nextResolve(specifier, context);
    const [directory, sources] = found;
    const aliases = [['@domain/', domain], ['@contracts/', contracts], ['@/', 'src']];
    const alias = aliases.find(([prefix]) => specifier.startsWith(prefix));
    const target = alias ? resolve(directory, alias[1], specifier.slice(alias[0].length)) : resolve(dirname(parent), specifier);
    const file = extname(target) ? target : `${target}.ts`;
    assert.ok(Object.hasOwn(sources, relative(directory, file).replaceAll('\\', '/')), `Import is outside registered source: ${specifier}`);
    return nextResolve(pathToFileURL(file).href, context);
  } });
}

export async function load(out, variant, version) {
  const from = file => import(pathToFileURL(resolve(out, variant, file)).href);
  const [rules, catalog, combat, arena, dungeon, tournament, jobs, spar, practice, legacy] = await Promise.all([
    from(`${domain}/rules-${version}.ts`), from(`${domain}/catalog-${version === 'v4' ? 'v2' : 'v1'}.ts`), from(`${domain}/combat.ts`),
    from(`${domain}/arena.ts`), from(`${domain}/dungeon.ts`), from(`${domain}/tournament.ts`),
    from(`${shared}/backend/jobs.ts`), from(`${shared}/backend/friend-spars.ts`), from(browser), from(`${domain}/rules-v1.ts`),
  ]);
  return { rules: rules[`RULES_${version.toUpperCase()}`], legacyRules: legacy.RULES_V1,
    catalog: version === 'v4' ? catalog.CATALOG_V2 : catalog.CATALOG_V1, combat, arena, dungeon, tournament, jobs, spar, practice };
}

export function registeredInputs(catalog, rules, first, count) {
  const weapons = ['sword', 'axe', 'spear', 'bow', 'sword'];
  const classes = ['berserker', 'guardian', 'duelist'];
  const stances = ['defensive', 'balanced', 'offensive'];
  const makeBuild = (i, level, tier) => {
    const upper = tier >= 15;
    const templates = upper ? Object.values(catalog.items).filter(item => item.tier === tier && item.rarity === 'common') : [];
    const weapon = upper ? templates.find(item => item.slot === 'weapon' && item.hands === (i % 2 ? 2 : 1)).id
      : `${weapons[i]}:${tier}:${i % 2 === 0 ? 'common' : 'renown'}`;
    const kit = (slot, legacy) => upper ? templates.find(item => item.slot === slot).id : `${legacy}:${tier}:common`;
    const ids = { weapon, offHand: catalog.items[weapon].hands === 2 ? null : kit('offHand', 'round-shield'),
      head: kit('head', 'iron-helmet'), body: kit('body', `${i % 3 === 0 ? 'heavy' : 'light'}-armor`), feet: kit('feet', 'light-boots') };
    const items = Object.entries(ids).flatMap(([slot, catalogId]) => {
      if (!catalogId) return [];
      const { stats, tier, rarity, binding, renownPrice } = catalog.items[catalogId];
      return [{ id: `${i}-${slot}`, ownerId: `fixture-owner-${i}`, catalogId, catalogVersion: upper ? 'v2' : 'v1', tier, rarity, stats,
        quantity: 1, origin: upper ? 'expedition' : renownPrice === null ? 'shop' : 'renown', binding, reservation: null }];
    });
    const points = level === 30 ? 26 + i % 3 : 2 + Math.floor(level * .6);
    const vitality = points + Number(points < 28);
    return { gladiatorId: `fa110000-90ac-4000-a000-${String(i + 1).padStart(12, '0')}`, level,
      earnedPoints: level === 30 ? Math.min(140, points * 5 + Number(i % 2 === 1) + 1) : points * 5 + 3, items,
      build: { classId: classes[i % classes.length], stance: stances[i % stances.length],
        allocations: { strength: points + i % 2, agility: points, vitality, endurance: points, precision: points },
        equipment: Object.fromEntries(Object.entries(ids).map(([slot, id]) => [slot, id ? `${i}-${slot}` : null])) },
      healthPotion: [undefined, { belowPercent: 25, count: 1 }, { belowPercent: 40, count: 2 }, { belowPercent: 60, count: 3 }][i % 4],
      rating: i === 0 ? 3 : 1000 + i * 7 };
  };
  const arenaSlot = Date.parse('2026-11-19T18:40:00Z') / rules.clock.slotMs;
  const tournamentSlot = Date.parse('2026-11-18T18:40:00Z') / rules.clock.slotMs;
  return { first, count, rulesVersion: rules.version, arenaSlot, tournamentSlot,
    arena: weapons.map((_, i) => rules.version === 'v4' ? makeBuild(i, 30, [27, 30, 25, 22, 20][i]) : makeBuild(i, 12, 10)),
    dungeons: [['wolf-den', 3, 1], ['raider-stronghold', 8, 5], ['troll-hall', 12, 10]].map(([id, level, tier]) => ({
      id, members: [0, 1, 2].map(i => makeBuild(i, level, tier)),
    })),
    expeditions: [['woodland', 3, 1], ['outpost', 8, 5], ['mountain', 12, 10]].map(([id, level, tier], i) => ({
      id, member: makeBuild(i + 1, level, tier),
    })) };
}

export function prepare(engine, member, slotIndex, targetPriority) {
  const build = targetPriority === undefined ? member.build : { ...member.build, targetPriority };
  return engine.jobs.prepareActivity({ gladiatorId: member.gladiatorId, slotIndex, rulesVersion: engine.rules.version,
    build, items: member.items, level: member.level, earnedPoints: member.earnedPoints, trainingActivitiesEarlierInDay: 0 }, engine.rules);
}

function entrant(member, prepared, slotIndex) {
  return { gladiatorId: member.gladiatorId, activityId: `activity-${member.gladiatorId}`, seasonId: 'parity-season',
    slotIndex, league: 'bronze', rating: member.rating, fighter: prepared.arenaFighter,
    ...(member.healthPotion ? { healthPotion: member.healthPotion } : {}) };
}

export function run(engine, fixture, index, seed) {
  const { rules, jobs, arena, combat, dungeon, tournament, spar, practice } = engine;
  const { arenaSlot, tournamentSlot } = fixture;
  const prepared = fixture.arena.map(member => prepare(engine, member, arenaSlot));
  const preparedDefault = fixture.arena.map(member => prepare(engine, member, arenaSlot, 'lowest-health'));
  for (const [i, explicit] of preparedDefault.entries()) {
    const { targetPriority, ...snapshot } = explicit.snapshot;
    assert.equal(targetPriority, 'lowest-health');
    assert.equal(JSON.stringify({ ...explicit, snapshot }), JSON.stringify(prepared[i]), 'Battle plan changed frozen Arena preparation');
  }
  const participants = [0, 1].map(i => ({ id: fixture.arena[i].gladiatorId, gladiatorId: fixture.arena[i].gladiatorId,
    name: `Fighter ${i + 1}`, snapshot: prepared[i].arenaFighter }));
  const duel = combat.simulateBattle({ battleId: 'direct-arena', rulesVersion: rules.version, rules, fighters: participants }, `${seed}:duel`);
  const pairing = (slotIndex, entrants) => ({ slotIndex, league: 'bronze', seasonId: 'parity-season', rulesVersion: rules.version,
    historyFromSlot: slotIndex - rules.matchmaking.recentPairingSlots, entrants, recent: [{ slotIndex: slotIndex - 2,
      gladiatorIds: [entrants[0].gladiatorId, entrants[1].gladiatorId] }] });
  const entrants = fixture.arena.map((member, i) => entrant(member, prepared[i], arenaSlot));
  const assignments = jobs.pairArena(pairing(arenaSlot, entrants), `${seed}:arena-pair`, rules).assignments;
  assert.ok(assignments.some(assignment => assignment.kind === 'human') && assignments.some(assignment => assignment.kind === 'npc'),
    'Arena fixtures must produce human and sentinel bouts');
  const simulate = assignment => jobs.simulateArena({ kind: 'arena', battleId: assignment.battleId, slotIndex: arenaSlot,
    rulesVersion: rules.version, startsAtMs: arenaSlot * rules.clock.slotMs,
    revealAtMs: arenaSlot * rules.clock.slotMs + rules.arena.revealAfterMs, assignment,
    names: assignment.sides.map(side => side.gladiatorId), round: assignment.round }, `${seed}:${assignment.battleId}`, rules);
  const arenaResults = assignments.map(simulate);
  const npc = assignments.find(assignment => assignment.kind === 'npc');
  // SQL's bot selection is outside this offline check. Exercise the sent-to-worker simulation branch using the frozen NPC stats.
  const bot = rules.version === 'v1' ? undefined : simulate({ ...npc, kind: 'bot', battleId: `${npc.battleId}:bot`,
    opponent: { id: 'fixture-bot', name: 'Fixture bot', snapshot: npc.opponent.snapshot } });
  const eveningRatings = entrants.map(e => {
    const outcomes = arenaResults.flatMap(fight => fight.outcomes).filter(outcome => outcome.gladiatorId === e.gladiatorId);
    assert.equal(outcomes.length, rules.arenaEvening?.bouts ?? 1, 'Every Arena entrant needs their frozen bout count');
    const rating = rules.arenaEvening ? arena.eveningRating(e.rating, outcomes.map(outcome => outcome.ratingDelta), rules)
      : e.rating + outcomes[0].ratingDelta;
    return { gladiatorId: e.gladiatorId, rating,
      renown: outcomes.reduce((total, outcome) => total + outcome.rewards.renown, 0) };
  });
  const tournamentEntrants = entrants.map(e => ({ ...e, slotIndex: tournamentSlot }));
  const tournamentPair = jobs.pairArena({ ...pairing(tournamentSlot, tournamentEntrants), tournament: { bracketSeed: `${seed}:bracket`, rested: [],
    candidates: tournamentEntrants.map((e, i) => ({ gladiatorId: e.gladiatorId, choice: { kind: 'arena' }, stamina: 100,
      costs: { arena: prepared[i].costs.arena, tournament: prepared[i].costs.tournament },
      optIn: [{ enabled: i !== 4, receivedAtMs: tournamentSlot * rules.clock.slotMs - 1 }] })) } }, `${seed}:tournament-pair`, rules);
  let graph = tournamentPair.tournament?.bracket;
  assert.ok(graph && tournamentPair.assignments.length, 'The tournament fixture must also route an opted-out entrant into Arena');
  const tournamentResults = [];
  const names = Object.fromEntries(tournamentEntrants.map((e, i) => [e.gladiatorId, `Fighter ${i + 1}`]));
  for (let job; (job = tournament.readyBouts(graph)[0]);) {
    const bout = jobs.simulateTournamentBout({ kind: 'tournament-bout', tournamentId: graph.id, boutId: job.boutId },
      { ok: true, graph, names }, `${seed}:tournament-bout:${job.boutId}`, rules);
    tournamentResults.push(bout);
    graph = tournament.recordBout(graph, job.boutId, bout.log);
  }
  assert.ok(tournamentResults.at(-1)?.outcomes, 'Terminal tournament settlement was not exercised');

  const practiceSide = (side, i) => ({ ...side, look: null,
    snapshot: rules.version === 'v2' ? combat.makeFighter({ ...prepared[i].snapshot, rulesVersion: 'v1' }, 'arena', engine.legacyRules) : side.snapshot });
  const practiceMark = practiceSide(participants[0], 0);
  const practiceDummy = practice.dummySide(practice.presetSetup(['balanced', 'tank', 'glass-cannon'][index % 3], 12), rules);
  const practiceLog = practice.runPractice(practiceMark, practiceDummy, `${seed}:practice`);
  const practiceCopyLog = practice.runPractice(practiceMark, practiceSide(participants[1], 1), `${seed}:practice-copy`);
  const sparLog = spar.simulateFriendSpar({ id: 'fa120000-90ac-4000-a000-000000000100', rulesVersion: practiceMark.snapshot.rulesVersion,
    seed: hash(`${seed}:spar`), sides: fixture.arena.slice(0, 2).map((member, i) => ({ ...member, name: `Fighter ${i + 1}`, appearance: null })) });

  const dungeonInput = fixture.dungeons[index % fixture.dungeons.length];
  const slotIndex = 1;
  const seats = dungeonInput.members.map((member, seat) => ({ kind: 'human', seat, gladiatorId: member.gladiatorId,
    activityId: `dungeon-${seat}`, name: `Fighter ${seat + 1}`, level: member.level,
    build: prepare(engine, member, slotIndex).snapshot, ...(member.healthPotion ? { healthPotion: member.healthPotion } : {}) }));
  const input = { kind: 'dungeon', runId: `parity:${dungeonInput.id}`, slotIndex, startsAtMs: slotIndex * rules.clock.slotMs,
    dungeonId: dungeonInput.id, seats, rulesVersion: rules.version };
  const unstamped = rules.dungeon ? dungeon.planDungeonRun(input, `${seed}:dungeon`, rules) : undefined;
  if (rules.arenaEvening) {
    const explicit = dungeon.planDungeonRun({ ...input, dungeonTargetingVersion: 1,
      seats: seats.map(seat => ({ ...seat, targetPriority: 'lowest-health' })) }, `${seed}:dungeon`, rules);
    assert.equal(JSON.stringify(unstamped), JSON.stringify(explicit), 'Default dungeon Battle plan changed unprofiled bytes');
  }

  const { id: expeditionId, member } = fixture.expeditions[index % fixture.expeditions.length];
  const trip = prepare(engine, member, slotIndex);
  const simulateTrip = build => jobs.executorsFor(rules).simulation({ seed: `${seed}:expedition`, snapshot: {
    activityId: `parity:${expeditionId}`, gladiatorId: member.gladiatorId, slotIndex, rulesVersion: rules.version,
    cutoffMs: slotIndex * rules.clock.slotMs, choice: { kind: 'expedition', expeditionId }, scheduleVersion: 1,
    build, derived: trip.derived, costs: trip.costs, trainingPoints: trip.trainingPoints, trainingAllowed: trip.trainingAllowed,
    starting: { stamina: { current: trip.staminaMaximum, maximum: trip.staminaMaximum }, level: member.level, xp: 0,
      earnedPoints: member.earnedPoints, unspentPoints: 0, league: trip.league, rating: member.rating,
      peakStrength: 0, tournamentOptIn: false },
    ...(member.healthPotion ? { healthPotion: member.healthPotion } : {}),
  } });
  const expedition = simulateTrip(trip.snapshot);
  assert.equal(JSON.stringify(expedition), JSON.stringify(simulateTrip(prepare(engine, member, slotIndex, 'lowest-health').snapshot)),
    'Default expedition Battle plan changed unprofiled bytes');
  return { preparation: { prepared, preparedDefault }, duel, assignments, arenaResults, bot, eveningRatings,
    tournament: { tournamentPair, tournamentResults }, practice: [practiceLog, practiceCopyLog], spar: sparLog, dungeon: unstamped, expedition };
}

async function main() {
  const [label, firstText, countText, version = 'v3', ...extra] = process.argv.slice(2);
  assert.ok(label && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label) && /^\d+$/.test(firstText) && /^\d+$/.test(countText)
    && Object.hasOwn(retained, version) && !extra.length,
  'Usage: node --experimental-transform-types scripts/balance/roles-arena-parity.mjs <new-label> <first-seed-index> <count> [v3|v4]');
  const first = Number(firstText), count = Number(countText);
  assert.ok(Number.isSafeInteger(first + count) && count >= 1 && count <= 4096, 'Seed interval out of range');
  const out = resolve(root, `.superpowers/roles-arena-parity-${label}`);
  assert.ok(!existsSync(out), 'Evidence and seed label already exist');
  const { scriptSha256, sourceManifestSha256, variants } = snapshot(out, version);
  const loader = bindSnapshots(out, variants);
  try {
    const [baseline, candidate] = await Promise.all([load(out, 'retained', version), load(out, 'candidate', version)]);
    const seedPrefix = `cloudiator-roles-2026-11-26-arena-parity-${label}-`;
    const fixture = registeredInputs(baseline.catalog, baseline.rules, first, count);
    const registrationSha256 = saveJson(resolve(out, 'seed-manifest.json'), { scriptSha256, sourceManifestSha256,
      seedPrefix, first, endExclusive: first + count, fixture, comparison: 'Strict JSON bytes in each lane' });
    const rows = [], counts = {}, mismatches = [];
    for (let index = first; index < first + count; index++) {
      const seed = `${seedPrefix}${index}`;
      const old = run(baseline, fixture, index, seed), next = run(candidate, fixture, index, seed);
      const lanes = {};
      for (const name of Object.keys(old)) {
        const control = JSON.stringify(old[name]), got = JSON.stringify(next[name]);
        const equal = control === got;
        counts[name] = (counts[name] ?? 0) + Number(equal);
        lanes[name] = { retained: hash(control), current: hash(got), bytes: Buffer.byteLength(got), equal };
        if (!equal) {
          if (!mismatches.some(row => row.name === name)) saveJson(resolve(out, `mismatch-${name}.json`), { seed, retained: old[name], current: next[name] });
          mismatches.push({ seed, name });
        }
      }
      rows.push({ seed, lanes });
    }
    const comparisonsSha256 = save(resolve(out, 'comparisons.jsonl'), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
    const result = { ok: mismatches.length === 0, version, samples: count, seedPrefix, seedFirst: first, seedEndExclusive: first + count,
      counts, mismatches, evidence: local(out), scriptSha256, sourceManifestSha256, registrationSha256, comparisonsSha256 };
    saveJson(resolve(out, 'result.json'), result);
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } finally { loader.deregister(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) await main();

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { simulateArena } from '../../supabase/functions/_shared/backend/jobs.ts';
import { eveningRating, leagueFor, matchArenaEvening } from '../../supabase/functions/_shared/domain/arena.ts';
import { CATALOG_V2, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { slotAt } from '../../supabase/functions/_shared/domain/clock.ts';
import { makeFighter } from '../../supabase/functions/_shared/domain/combat.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { groupDungeon } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { trainingCap, trainingDailyLimit, trainingPoints } from '../../supabase/functions/_shared/domain/economy.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V4 as RULES } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { choiceAllowedInPhase } from '../../supabase/functions/_shared/domain/schedule-choice.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { buildBracket, partitionTournament, readyBouts, recordBout, runBout, tournamentOutcomes } from '../../supabase/functions/_shared/domain/tournament.ts';
import { buildAt } from './verify-v3.ts';

const SLOT = RULES.clock.slotMs;
const FIRST = Date.parse('2026-11-23T00:00:00Z') / SLOT; // Monday, game morning and rotation Day 1.
const SLOTS_PER_DATE = 18;
const SLOTS_PER_WEEK = SLOTS_PER_DATE * 7;
const REST = { kind: 'rest' }, TRAINING = { kind: 'training' }, ARENA = { kind: 'arena' };
const expedition = expeditionId => ({ kind: 'expedition', expeditionId });
const dungeon = (dungeonId, dungeonMode = 'standard') => ({ kind: 'dungeon', dungeonId, dungeonMode });
const e = ['outpost', 'slatewater-ford', 'slatewater-ford', 'cinderstep-pass', 'sunbreak-summit'];
const d = ['wolf-den', 'troll-hall', 'siltgate-cistern', 'ashvault-foundry', 'skychain-bastion'];
const levels = [5, 15, 17, 22, 30];
const tiers = [5, 15, 17, 22, 30];
const roles = [null, { id: 'tank', level: 1, ability: 'stand-firm' }, { id: 'buffer', level: 1, ability: 'rally' },
  { id: 'summoner', level: 1, ability: 'call-ember-spirit' }, { id: 'ranger', level: 1, ability: 'longshot' }];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function buildFor(level, tier, index, heavy) {
  const id = `owner-${index}`;
  const classes = ['guardian', 'berserker', 'duelist'];
  const lower = buildAt(level, classes[index % classes.length], index % 3 === 2 ? 'bow' : 'sword', heavy ? 'heavy' : 'light');
  const build = { ...lower, rulesVersion: 'v4', stance: ['defensive', 'offensive', 'balanced'][index % 3] };
  if (tier < 15) return build;
  const templates = PVE_TEMPLATES[tier];
  const twoHanded = index % 3 === 2;
  const picks = { weapon: twoHanded ? 1 : 0, offHand: twoHanded ? null : 2, head: 3, body: 4, feet: 5 };
  build.equipment = Object.fromEntries(Object.entries(picks).map(([slot, pick]) => {
    if (pick === null || (!heavy && (slot === 'head' || slot === 'feet'))) return [slot, null];
    const item = CATALOG_V2.items[`${templates[pick]}:${tier}:common`];
    return [slot, { id: `${id}-${slot}`, ownerId: id, catalogId: item.id, catalogVersion: 'v2', tier, rarity: item.rarity,
      stats: item.stats, binding: item.binding, origin: 'expedition', quantity: 1, reservation: null }];
  }));
  // High load with little allocated Endurance is legal and exercises overload at the existing worn-build price.
  if (heavy) build.allocations = { ...build.allocations, strength: build.allocations.strength + build.allocations.endurance, endurance: 0 };
  return build;
}

function cohort(seed, count, policy) {
  const draw = seededRandom(`rotations:v1:registrations:${seed}`);
  return Array.from({ length: count }, (_, index) => {
    const band = index % levels.length, level = levels[band];
    const heavy = index % 4 === 0;
    const build = buildFor(level, tiers[band], index, heavy);
    const derived = deriveStats(build, RULES);
    const arena = makeFighter(build, 'arena', RULES);
    const costs = Object.fromEntries(Object.entries(RULES.activityStamina).map(([kind, price]) => [kind, activityCost(price, derived.overload)]));
    const site = dungeon(d[band]), trip = expedition(e[band]);
    const challenge = band >= 2 ? dungeon(d[band], 'challenge') : site;
    const daily = index % 3 === 0 ? [TRAINING, site, REST] : index % 3 === 1 ? [trip, REST, ARENA] : [REST, site, ARENA];
    const matrix = policy === 'legacy' ? [daily, daily, daily]
      : policy === 'typical' ? [daily, [TRAINING, site, ARENA], [trip, REST, ARENA]]
        : [[REST, challenge, ARENA], [TRAINING, challenge, ARENA], [trip, REST, ARENA]];
    const shift = policy === 'typical' ? Math.floor(draw() * 3) : 0;
    const rotation = [...matrix.slice(shift), ...matrix.slice(0, shift)];
    const earnedPoints = Object.values(build.allocations).reduce((sum, value) => sum + value, 0);
    return { index, id: `owner-${index}`, level, build, derived, arena, costs, daily, rotation,
      role: roles[index % roles.length], optedIn: index % 4 !== 1, deepDepth: [0, 15, 15, 20, 30][band],
      preferred: band >= 2 ? challenge : site, earnedPoints, rating: 950 + index * 5,
      league: leagueFor(level, earnedPoints, index % 2 === 0 ? 80 : 45, RULES), stamina: derived.maxStamina,
      trainings: 0, weekAttempt: -1, settledSlot: FIRST - 1, roleXp: 0, potions: 20,
      idle: policy !== 'coordinated' && index % 5 === 4 };
  });
}

function personalChoice(owner, offset) {
  if (offset % SLOTS_PER_WEEK === 104 && owner.index % 6 === 0) return REST; // Saturday's tournament, skip once.
  if (offset % SLOTS_PER_WEEK === 32 && owner.index % 6 === 1) return ARENA; // Tuesday evening, enter once.
  if (offset % SLOTS_PER_WEEK < 3 && owner.index === 2) return TRAINING; // An attempted third Training must Rest.
  return undefined;
}

/** Expand each game day as a manual edit, folding in one-offs and leaving the next day's revision independent. */
function manualDays(owner, gameDays) {
  const queue = owner.rotation.slice();
  return Array.from({ length: gameDays }, (_, day) => {
    const edit = queue.shift();
    queue.push(edit);
    return edit.map((choice, phase) => personalChoice(owner, day * 3 + phase) ?? choice);
  });
}

function rawPlan(owner, offset, method) {
  const day = Math.floor(offset / 3), phase = offset % 3;
  if (method === 'fixed') return personalChoice(owner, offset) ?? owner.daily[phase];
  if (method === 'manual') return owner.manual[day][phase];
  return personalChoice(owner, offset) ?? owner.rotation[day % 3][phase];
}

const metrics = () => ({ slots: 0, idle: 0, stamina: 0, rest: 0, fallback: 0, staminaFallback: 0, trainingFallback: 0,
  levelFallback: 0, challengeFallback: 0, skippedPreferred: 0, training: 0, points: 0,
  expedition: 0, dungeon: 0, deep: 0, dungeonRuns: 0, challengeHumans: 0, hirelings: 0, pinnedHumans: 0,
  arena: 0, arenaHumanBouts: 0, arenaNpcBouts: 0, tournamentEntrants: 0, brackets: 0, tournamentSlots: 0,
  lowStaminaTournament: 0, xp: 0, xpCreditable: 0, gold: 0, renown: 0, salvage: 0, gear: 0, roleXp: 0, potions: 0,
  dupeRetryBounces: 0 });
const zeroChecks = () => ({ mismatchedSlots: 0, trainingOverLimit: 0, weeklyAttemptsOverLimit: 0, duplicateSettlements: 0,
  occupiedTwice: 0, blockedSlotExecuted: 0, missingEvidence: 0 });

function run(seed, days, count, policy, method) {
  const owners = cohort(seed, count, policy);
  if (method === 'manual') for (const owner of owners) owner.manual = manualDays(owner, days * 6);
  const totals = metrics(), checks = zeroChecks(), slots = [], history = [], arenaByLeagueHour = {}, sitePools = {};
  let peakArena = 0, peakDungeon = 0;
  for (let offset = 0; offset < days * SLOTS_PER_DATE; offset++) {
    const slot = slotAt((FIRST + offset) * SLOT), phase = offset % 3, week = Math.floor(offset / SLOTS_PER_WEEK);
    const seedFor = id => `rotations:v1:${seed}:${slot.index}:${id}`;
    const entries = [], trace = [], logHash = createHash('sha256');
    // Weekly Deep is booked for a canonical Monday afternoon. Try the next afternoon when a start failed.
    // One dated duo takes the next afternoon in each real day. These bookings are separate from all three schedulers.
    const bookingDue = phase === 1 && offset % SLOTS_PER_DATE === 1;
    for (const owner of owners) {
      if (phase === 0) owner.trainings = 0;
      if (owner.idle && offset >= RULES.idle.afterMs / SLOT) { totals.idle++; continue; }
      const raw = rawPlan(owner, offset, method);
      let choice = raw, pin = false;
      if (bookingDue && owner.index < 2) { choice = dungeon('wolf-den'); pin = true; }
      if (phase === 1 && offset % SLOTS_PER_WEEK < 9 && owner.index >= 2 && owner.index % 3 === 1
        && owner.deepDepth && owner.weekAttempt !== week) choice = { kind: 'deep', depth: owner.deepDepth };
      // A known stale/disabled catalog choice on one afternoon exercises level fallback after save.
      if (offset === 4 && owner.index === 0) choice = dungeon('skychain-bastion');
      const cost = owner.costs[choice.kind];
      const level = choice.kind === 'expedition' ? CATALOG_V2.expeditions[choice.expeditionId].requiredLevel
        : choice.kind === 'dungeon' ? CATALOG_V2.dungeons[choice.dungeonId].requiredLevel : choice.depth ?? 1;
      let reason = null;
      if (owner.level < level || (choice.kind !== 'deep' && !choiceAllowedInPhase(RULES.clock.phases[phase], choice, RULES))) reason = 'level';
      else if (choice.kind === 'training' && owner.trainings >= trainingDailyLimit(RULES)) reason = 'training';
      else if (choice.kind !== 'arena' && owner.stamina < cost) reason = 'stamina';
      if (phase === 1 && !equal(choice, owner.preferred)) totals.skippedPreferred++;
      entries.push({ owner, id: `${owner.id}:${slot.index}`, choice, raw, pin, cost, reason, kind: reason ? 'rest' : choice.kind,
        healthPotion: owner.potions ? { belowPercent: 40, count: Math.min(owner.potions, choice.kind === 'arena' ? 8 : 4) } : undefined,
        result: null, roleCredit: 0, used: 0, ratingAfter: owner.rating });
    }

    const lookup = new Map(entries.map(entry => [entry.owner.id, entry]));
    checks.occupiedTwice += entries.length - lookup.size;
    const pvp = entries.filter(entry => entry.kind === 'arena');
    const partition = partitionTournament(slot, pvp.map(({ owner, id, choice, healthPotion }) => ({
      entrant: { gladiatorId: owner.id, activityId: id, seasonId: 'rotation-simulation', slotIndex: slot.index,
        league: owner.league, fighter: owner.arena, rating: owner.rating, ...(healthPotion ? { healthPotion } : {}) },
      choice, stamina: owner.stamina, costs: { arena: owner.costs.arena, tournament: owner.costs.tournament },
      optIn: [{ enabled: owner.optedIn, receivedAtMs: FIRST * SLOT - 1 }],
    })));
    peakArena = Math.max(peakArena, pvp.length);
    totals.brackets += partition.brackets.length;
    totals.tournamentSlots += Number(partition.brackets.length > 0);
    for (const route of partition.routes) {
      const entry = lookup.get(route.gladiatorId);
      if (route.route === 'tournament' && entry.owner.stamina < entry.cost) totals.lowStaminaTournament++;
      entry.kind = route.route; entry.cost = route.staminaDebit;
      if (route.route === 'rest') entry.reason = 'stamina';
    }
    function countPotions(log) {
      for (const event of log.events) if (event.kind === 'potion' && lookup.has(event.drinkerId)) lookup.get(event.drinkerId).used++;
    }
    function once(entry, result) {
      if (entry.result !== null) checks.occupiedTwice++;
      entry.result = result;
    }
    for (const bracket of partition.brackets) {
      let graph = buildBracket(bracket.entrants, seedFor(`${bracket.league}:bracket`));
      for (let jobs = readyBouts(graph); jobs.length; jobs = readyBouts(graph)) {
        for (const job of jobs) {
          const log = runBout(job, seedFor(job.boutId));
          countPotions(log);
          logHash.update(JSON.stringify({ job, log }));
          graph = recordBout(graph, job.boutId, log);
        }
      }
      for (const outcome of tournamentOutcomes(graph)) {
        const entry = lookup.get(outcome.gladiatorId);
        once(entry, outcome.rewards);
        entry.ratingAfter = outcome.ratingAfter;
      }
    }
    const cutoff = slot.index - RULES.matchmaking.recentPairingSlots;
    while (history.length && history[0].slotIndex < cutoff) history.shift();
    const leagueGroups = new Map();
    for (const entrant of partition.arena) {
      if (!leagueGroups.has(entrant.league)) leagueGroups.set(entrant.league, []);
      leagueGroups.get(entrant.league).push(entrant);
    }
    const eveningHistory = [];
    for (const [league, entrants] of leagueGroups) {
      const ratingDeltas = new Map();
      for (const assignment of matchArenaEvening(entrants, history, seedFor(`${league}:evening`))) {
        const result = simulateArena({ kind: 'arena', battleId: assignment.battleId, slotIndex: slot.index, rulesVersion: 'v4',
          startsAtMs: slot.startMs, revealAtMs: slot.startMs + RULES.arena.revealAfterMs, assignment,
          names: assignment.sides.map(side => side.gladiatorId), round: assignment.round }, seedFor(assignment.battleId), RULES);
        logHash.update(JSON.stringify({ assignment, result }));
        countPotions(result.log);
        if (assignment.kind === 'human') {
          totals.arenaHumanBouts++;
          eveningHistory.push({ slotIndex: slot.index, gladiatorIds: assignment.sides.map(side => side.gladiatorId) });
        } else totals.arenaNpcBouts++;
        const bucket = `${league}/${new Date(slot.startMs).toISOString().slice(11, 16)}Z`;
        arenaByLeagueHour[bucket] = (arenaByLeagueHour[bucket] ?? 0) + Number(assignment.kind === 'human');
        for (const outcome of result.outcomes) {
          const entry = lookup.get(outcome.gladiatorId);
          entry.result ??= { renown: 0 };
          entry.result.renown += outcome.rewards.renown;
          if (!ratingDeltas.has(entry)) ratingDeltas.set(entry, []);
          ratingDeltas.get(entry).push(outcome.ratingDelta);
        }
      }
      for (const [entry, deltas] of ratingDeltas) {
        if (deltas.length !== RULES.arenaEvening.bouts) checks.occupiedTwice++;
        entry.ratingAfter = eveningRating(entry.owner.rating, deltas, RULES);
      }
    }
    history.push(...eveningHistory);

    const dungeonPools = new Map();
    for (const entry of entries.filter(item => item.kind === 'dungeon')) {
      const key = `${entry.choice.dungeonId}/${entry.choice.dungeonMode}`;
      if (!dungeonPools.has(key)) dungeonPools.set(key, []);
      dungeonPools.get(key).push(entry);
    }
    // The coordinator routes a lone eligible challenge entrant to the same site's Standard pool before grouping.
    for (const [key, pool] of dungeonPools) {
      if (!key.endsWith('/challenge') || pool.length !== 1) continue;
      const standard = key.replace('/challenge', '/standard');
      dungeonPools.set(standard, [...(dungeonPools.get(standard) ?? []), ...pool]);
      dungeonPools.delete(key);
      totals.challengeFallback++;
    }
    for (const [key, pool] of dungeonPools) {
      const [dungeonId, dungeonMode] = key.split('/');
      const pinned = pool.filter(entry => entry.pin).map(entry => entry.id);
      peakDungeon = Math.max(peakDungeon, pool.length);
      sitePools[key] = (sitePools[key] ?? 0) + pool.length;
      const grouping = { kind: 'dungeon-grouping', slotIndex: slot.index, rulesVersion: 'v4', dungeonId, dungeonMode,
        dungeonTargetingVersion: 1, entrants: pool.map(({ owner, id }) => ({ gladiatorId: owner.id, activityId: id,
          name: owner.id, level: owner.level, build: owner.build, targetPriority: 'lowest-health' })),
        pinnedParties: { version: 1, groups: pinned.length >= 2 ? [{ activityIds: pinned, leaderActivityId: pinned[0] }] : [] } };
      const assignments = groupDungeon(grouping, seedFor(key), RULES);
      logHash.update(JSON.stringify({ grouping, assignments }));
      for (const assignment of assignments.runs) {
        totals.dungeonRuns++;
        const seats = assignment.seats.map(seat => {
          if (seat.kind !== 'human') { totals.hirelings++; return seat; }
          const entry = lookup.get(seat.gladiatorId);
          if (entry.pin && pinned.length >= 2) totals.pinnedHumans++;
          if (assignment.dungeonMode === 'challenge') totals.challengeHumans++;
          if (assignment.challengeFallback) totals.challengeFallback++;
          return { ...seat, healthPotion: entry.healthPotion, pve: { version: 'pve-v1', role: entry.owner.role } };
        });
        const input = { ...assignment, kind: 'dungeon', slotIndex: slot.index, startsAtMs: slot.startMs,
          rulesVersion: 'v4', dungeonId, seats, pveVersion: 'pve-v1' };
        const result = planDungeonRun(input, seedFor(assignment.runId), RULES);
        logHash.update(JSON.stringify({ input, result }));
        for (const fight of result.fights) countPotions(fight.log);
        for (const outcome of result.outcomes) {
          const entry = lookup.get(outcome.gladiatorId);
          once(entry, outcome.rewards);
          const cap = CATALOG_V2.dungeons[dungeonId].fullRewardsMaxLevel;
          if (entry.owner.role && (cap === null || entry.owner.level <= cap)) entry.roleCredit = outcome.won.reduce((sum, n) => sum + (n === 4 ? 4 : 2), 0);
        }
      }
    }

    for (const entry of entries) {
      const { owner, choice, kind, reason } = entry;
      if (kind === 'expedition' || kind === 'deep') {
        if (kind === 'deep') {
          if (owner.weekAttempt === week) checks.weeklyAttemptsOverLimit++;
          owner.weekAttempt = week;
        }
        const input = { activityId: entry.id, gladiatorId: owner.id, slotIndex: slot.index, cutoffMs: slot.startMs,
          rulesVersion: 'v4', choice, scheduleVersion: 1, build: owner.build, derived: owner.derived, costs: owner.costs,
          trainingAllowed: owner.trainings < trainingDailyLimit(RULES), trainingPoints: trainingPoints(RULES, owner.level, owner.earnedPoints),
          starting: { stamina: { current: owner.stamina, maximum: owner.derived.maxStamina }, level: owner.level,
            xp: 0, earnedPoints: owner.earnedPoints, unspentPoints: 0, league: owner.league, rating: owner.rating,
            peakStrength: 0, tournamentOptIn: owner.optedIn }, healthPotion: entry.healthPotion, pve: { version: 'pve-v1', role: owner.role } };
        const result = planExpedition(input, seedFor(entry.id), RULES);
        logHash.update(JSON.stringify({ input, result }));
        once(entry, result.rewards);
        for (const fight of result.encounters) countPotions(fight.battleLog);
        const roleBand = choice.expeditionId === 'woodland' ? 8 : choice.expeditionId === 'outpost' ? 12 : 30;
        if (owner.role && owner.level <= roleBand) entry.roleCredit = result.encounters.filter(fight => fight.success).length;
      }
      if (reason && kind !== 'rest') checks.blockedSlotExecuted++;
      const settle = () => {
        if (owner.settledSlot >= slot.index) return false;
        owner.settledSlot = slot.index;
        if (kind === 'training') {
          if (++owner.trainings > trainingDailyLimit(RULES)) checks.trainingOverLimit++;
          const points = trainingPoints(RULES, owner.level, owner.earnedPoints);
          owner.earnedPoints += points;
          if (owner.earnedPoints > trainingCap(RULES, owner.level)) checks.trainingOverLimit++;
          totals.points += points;
        }
        totals.slots++;
        if (kind === 'tournament') totals.tournamentEntrants++;
        else totals[kind]++;
        if (reason) { totals.fallback++; totals[`${reason}Fallback`]++; }
        const debit = kind === 'rest' ? 0 : entry.cost;
        totals.stamina += debit;
        owner.stamina = kind === 'rest' ? owner.derived.maxStamina : owner.stamina - debit;
        if (owner.stamina < 0) checks.blockedSlotExecuted++;
        const result = entry.result ?? {};
        totals.xp += result.xp ?? 0;
        if (owner.level < 30) totals.xpCreditable += result.xp ?? 0;
        totals.gold += result.money ?? 0;
        totals.renown += result.renown ?? 0;
        for (const grant of result.loot ?? []) {
          if (grant.catalogId === CATALOG_V2.salvage.id) totals.salvage += grant.quantity;
          else totals.gear += grant.quantity;
        }
        const credited = Math.min(entry.roleCredit, 100 - owner.roleXp);
        owner.roleXp += credited;
        owner.rating = entry.ratingAfter;
        totals.roleXp += credited;
        owner.potions -= entry.used;
        totals.potions += entry.used;
        trace.push([entry.id, entry.raw, choice, kind, reason, debit, owner.stamina, owner.trainings, owner.earnedPoints,
          owner.weekAttempt, result, credited, owner.rating, entry.used]);
        return true;
      };
      if (!settle() || settle()) checks.duplicateSettlements++;
      else totals.dupeRetryBounces++;
    }
    slots.push(sha(JSON.stringify([trace, logHash.digest('hex')])));
  }
  return { digest: sha(JSON.stringify(slots)), slots, totals, checks, peakArena, peakDungeon, arenaByLeagueHour, sitePools };
}

export function runBalance({ seeds, days, owners }) {
  const pairs = [], comparisons = [], checks = zeroChecks();
  for (const seed of seeds) {
    const fixed = run(seed, days, owners, 'typical', 'fixed');
    const legacy = run(seed, days, owners, 'legacy', 'manual');
    checks.mismatchedSlots += legacy.slots.filter((slot, index) => slot !== fixed.slots[index]).length;
    for (const policy of ['typical', 'coordinated']) {
      const manual = run(seed, days, owners, policy, 'manual');
      const rotation = run(seed, days, owners, policy, 'rotation');
      checks.mismatchedSlots += manual.slots.filter((slot, index) => slot !== rotation.slots[index]).length;
      for (const key of Object.keys(checks)) checks[key] += manual.checks[key] + rotation.checks[key];
      pairs.push({ seed, policy, manual, rotation });
    }
    for (const key of Object.keys(checks)) checks[key] += fixed.checks[key] + legacy.checks[key];
    comparisons.push({ seed, fixed, legacy });
  }
  const exercised = ['trainingFallback', 'staminaFallback', 'levelFallback', 'pinnedHumans', 'challengeHumans',
    'deep', 'tournamentEntrants', 'arenaHumanBouts', 'arenaNpcBouts', 'roleXp', 'potions', 'dupeRetryBounces'];
  checks.missingEvidence = exercised.filter(metric => !pairs.some(({ rotation }) => rotation.totals[metric] > 0)).length;
  return { pairs, comparisons, checks };
}

const sourceFiles = () => [
  'scripts/balance/rotations.mjs', 'scripts/balance/rotations.test.mjs', 'scripts/balance/verify-v3.ts',
  'scripts/balance/sims.ts', 'supabase/functions/_shared/backend/jobs.ts', 'supabase/functions/_shared/backend/failure.ts',
  'supabase/sql/42-pve30.sql', 'supabase/sql/43-strategy.sql', 'supabase/sql/46-roles.sql',
    'docs/superpowers/specs/2026-11-26-rotations-design.md',
  ...['domain', 'contracts'].flatMap(name => {
    const directory = `supabase/functions/_shared/${name}`;
    return readdirSync(directory).filter(file => file.endsWith('.ts')).map(file => `${directory}/${file}`);
  }),
].sort();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = 'docs/balance/2026-11-26-rotations-sim.json';
  const registration = {
    baseline: '44ab6ffa', node: process.version, days: 21, owners: 20, seeds: [41001, 41002, 41991], holdout: [41991],
    policies: ['one fixed day', 'staggered three-day rotation', 'synchronized reward-seeking rotation'],
    startUtc: new Date(FIRST * SLOT).toISOString(), levels, tiers,
    assumptions: ['Fixed entry levels, initial leagues and build allocations', 'Default Battle plan targeting and one fixed rank-1 PvE role per owner',
      '20 initial health potions, no refills or stamina-potion purchases', 'Existing NPC and hireling fillers, no bots',
      'Deep and dated party booking availability modeled from the canonical cutoffs and rules'],
    sourceHashes: Object.fromEntries(sourceFiles().map(file => [file, sha(readFileSync(file))])),
  };
  const json = data => `${JSON.stringify(data, null, 2)}\n`;
  const setupSha256 = sha(json(registration));
  writeFileSync(output, json({ registration, setupSha256, status: 'registered before sampling' }), { flag: 'wx' });
  const outcomes = runBalance(registration);
  const passed = Object.values(outcomes.checks).every(value => value === 0);
  for (const [file, digest] of Object.entries(registration.sourceHashes)) {
    if (sha(readFileSync(file)) !== digest) throw new Error(`Registered input changed during simulation: ${file}`);
  }
  writeFileSync(output, json({ registration, setupSha256, passed, ...outcomes }));
  console.log(JSON.stringify({ passed, checks: outcomes.checks, pairs: outcomes.pairs.map(({ seed, policy, rotation }) => ({ seed, policy,
    slots: rotation.totals.slots, brackets: rotation.totals.brackets, depthStarts: rotation.totals.deep,
    challenge: rotation.totals.challengeHumans, peakArena: rotation.peakArena, peakDungeon: rotation.peakDungeon })) }, null, 2));
  if (!passed) process.exitCode = 1;
}

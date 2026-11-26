import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';

const [output, expeditionEvidence, firstArg = '300000', namespace = 'pve30-solo-calendar-r4-v1'] = process.argv.slice(2);
assert(output && expeditionEvidence, 'Expected output prefix and audited expedition results.');
const seedStart = Number(firstArg);
assert(Number.isSafeInteger(seedStart) && seedStart > 0 && /^[a-z0-9-]+$/.test(namespace), 'Expected a valid calendar seed range.');
const expedition = JSON.parse(readFileSync(expeditionEvidence, 'utf8'));
const routes = ['cinderstep-pass', 'stormglass-ridge'];
const builds = ['guardian', 'berserker'].map(classId => ({
  classId, trips: routes.map(id => {
    const route = expedition.routes.find(row => row.route.id === id);
    assert(route?.gate.passed);
    const row = route.runs.find(row => row.priorRepresentative && row.recipe.classId === classId);
    assert(row?.potionCount === 0);
    return { id, xp: route.route.xp, cost: row.cost, staminaMaximum: row.staminaMaximum,
      wins: row.wins, trials: row.count, clearRate: row.winRate };
  }),
}));
const replicas = 8000;
const slotMinutes = 80, slotsPerGameDay = 3, slotsPerDay = 24 * 60 / slotMinutes;
const plans = [
  { expeditions: [1, 10], arena: [], id: 'twice-daily' },
  { expeditions: [1], arena: [], id: 'once-daily' },
  { expeditions: [1, 10], arena: [5, 14], id: 'twice-daily-with-arena' },
];
const trainingCost = RULES_V3.activityStamina.training;
const arenaCost = RULES_V3.activityStamina.arena;
const dayLimit = RULES_V3.progression.maxTrainingActivitiesPerGameDay;
const xpPerLevel = RULES_V3.progression.xpPerCurrentLevel;
const allowance = level => level === 30 ? 140 : 10 + 4 * level;
const seedAt = n => namespace + ':' + n;
const files = [process.argv[1], expeditionEvidence, 'docs/superpowers/specs/2026-11-26-pve30-design.md',
  'supabase/functions/_shared/domain/random.ts',
  ...['rules-v1', 'rules-v2', 'rules-v3', 'types'].map(name => 'supabase/functions/_shared/domain/' + name + '.ts')];
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hashes = () => Object.fromEntries(files.map(file => [file, sha256(readFileSync(file))]));
const setup = {
  kind: 'Solo calendar cohort from level 20 and zero XP progress into level, starting at the level-20 Training allowance.',
  firstSeed: seedAt(seedStart), lastSeed: seedAt(seedStart + replicas - 1), replicas,
  slotMinutes, slotsPerGameDay, slotsPerDay, plans, builds,
  targets: { 'twice-daily': [24, 33], 'once-daily': [48, 66] },
  assumptions: [
    'Use the measured entrance-level trip probability, cost and stamina maximum through each five-level band.',
    'Afternoon expedition bookings take priority, and Arena is optional in fixed evening slots. V3 evening Arena awards no XP.',
    'Train an available early slot up to the earned-point allowance and two Trainings each game day; Rest otherwise.',
    'Assume the registered Common prior-tier kit is available at each route transition. Gear acquisition, party and weekly Deep schedules are separate.',
    'Expedition success and XP settle at the end of the 80-minute slot. Real days use a fixed 24-hour clock from the first day boundary.',
  ],
  hashes: hashes(),
};
const registration = JSON.stringify(setup, null, 2) + '\n';
writeFileSync(output + '.setup.json', registration, { flag: 'wx' });
writeFileSync(output + '.setup.sha256', sha256(registration) + '\n', { flag: 'wx' });
writeFileSync(output + '.runner.mjs.txt', readFileSync(process.argv[1]), { flag: 'wx' });

function run(build, plan, draws) {
  let level = 20, experience = 0, points = allowance(level), trainingThisDay = 0, levelSlot = null;
  let stamina = build.trips[0].staminaMaximum, staminaSpent = 0, forcedRest = 0;
  const attempts = [0, 0], wins = [0, 0];
  let planned = 0, rest = 0, arena = 0, trainings = 0;
  for (let slot = 0; slot < 180 * slotsPerDay; slot++) {
    if (slot % slotsPerGameDay === 0) trainingThisDay = 0;
    const band = level < 25 ? 0 : 1;
    const route = build.trips[band];
    const daily = slot % slotsPerDay;
    const book = level < 30 && plan.expeditions.includes(daily);
    if (book) {
      planned++;
      if (stamina >= route.cost) {
        stamina -= route.cost;
        staminaSpent += route.cost;
        attempts[band]++;
        if (draws[band]() < route.clearRate) {
          wins[band]++;
          experience += route.xp;
          while (level < 30 && experience >= xpPerLevel * level) experience -= xpPerLevel * level++;
          if (level === 30) {
            levelSlot = slot + 1;
            experience = 0;
          }
        }
      } else {
        forcedRest++;
        rest++;
        stamina = route.staminaMaximum;
      }
    } else if (plan.arena.includes(daily)) {
      if (stamina >= arenaCost) {
        stamina -= arenaCost;
        staminaSpent += arenaCost;
        arena++;
      } else {
        forcedRest++;
        rest++;
        stamina = route.staminaMaximum;
      }
    } else if (points < allowance(level) && trainingThisDay < dayLimit && stamina >= trainingCost) {
      stamina -= trainingCost;
      staminaSpent += trainingCost;
      trainings++;
      points++;
      trainingThisDay++;
    } else {
      stamina = route.staminaMaximum;
      rest++;
    }
    if (levelSlot !== null && points === 140) {
      return { levelSlot, fullTrainingSlot: slot + 1, attempts, wins, planned, arena, rest, trainings, forcedRest, staminaSpent };
    }
  }
  throw new Error('Pacing cohort failed to reach the cap within its registered 180-day limit.');
}

const quantile = (values, probability) => values.sort((a, b) => a - b)[Math.ceil(values.length * probability) - 1];
const counts = values => ({ p50: quantile([...values], .5), p90: quantile([...values], .9) });
const days = values => counts(values.map(slot => slot / slotsPerDay));
const rows = builds.flatMap(build => plans.map(plan => {
  const raw = Array.from({ length: replicas }, (_, index) => {
    const seed = seedAt(seedStart + index);
    return run(build, plan, routes.map(route => seededRandom(seed + ':' + route)));
  });
  assert(raw.every(row => row.wins[0] === 22 && row.wins[1] === 18 && row.trainings === 50));
  const level30Days = days(raw.map(row => row.levelSlot));
  const band = setup.targets[plan.id];
  return { classId: build.classId, plan: plan.id, level30Days,
    fullTrainingDays: days(raw.map(row => row.fullTrainingSlot)),
    restSlots: counts(raw.map(row => row.rest)), arenaSlots: counts(raw.map(row => row.arena)),
    plannedPveSlots: counts(raw.map(row => row.planned)), forcedRest: raw.reduce((total, row) => total + row.forcedRest, 0),
    pass: band ? level30Days.p50 >= band[0] && level30Days.p50 <= band[1] : null, raw };
}));
assert.deepEqual(hashes(), setup.hashes);
writeFileSync(output + '.json', JSON.stringify({ setup, rows }) + '\n', { flag: 'wx' });
console.log(JSON.stringify(rows.map(({ raw, ...row }) => row), null, 2));
if (rows.some(row => row.pass === false)) process.exitCode = 1;

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expeditionRecipes, expeditionRoutes, sampleExpedition, type ExpeditionGearTuning } from './pve30-runs.ts';

const samples = 2_000;
const extendedSamples = 8_000;
const [outputArg, fordHpArg, fordDamageArg, seedStartArg] = process.argv.slice(2);
const newRound = fordHpArg !== undefined || fordDamageArg !== undefined || seedStartArg !== undefined;
const fordHp = Number(fordHpArg ?? 185);
const fordDamage = Number(fordDamageArg ?? 38);
const seedStart = Number(seedStartArg ?? 31_624_000);
if ((newRound && (!outputArg || !fordHpArg || !fordDamageArg || !seedStartArg))
  || [fordHp, fordDamage, seedStart].some(value => !Number.isSafeInteger(value) || value <= 0)) {
  throw new RangeError('Usage: pve30-expedition-retune.ts [output-prefix] [ford-hp ford-damage seed-start]');
}
const approvedBand = [0.65, 0.85] as const;
const routeOverrides = {
  'slatewater-ford': { hp: fordHp, damage: fordDamage },
  'cinderstep-pass': { hp: 325, damage: 38 },
  'stormglass-ridge': { hp: 415, damage: 48 },
  'sunbreak-summit': { hp: 500, damage: 59 },
} as const;
const gearTuning: Record<number, ExpeditionGearTuning> = {
  20: { oneHandIntervalMs: 1175, twoHandDamage: 28, headArmor: 6, bodyArmor: 12, feetArmor: 4 },
  25: { oneHandIntervalMs: 1125, twoHandDamage: 33, headArmor: 7, bodyArmor: 12.5, feetArmor: 4.5 },
};

type EntryCase = {
  caseId: string;
  recipe: typeof expeditionRecipes[number];
  tier: number;
  potions: number;
  maximumTraining: boolean;
  profile: 'prior' | 'matching' | 'solo-carry' | 'mixed' | 'legacy-carry';
  priorRepresentative: boolean;
  tuning: ExpeditionGearTuning;
};

function predeclareCases(index: number): EntryCase[] {
  const route = expeditionRoutes[index];
  const priorRecipes = index === 0 ? [0, 4] : [0, 1];
  const cases: EntryCase[] = [];
  function append(profile: EntryCase['profile'], tier: number, ration: number[], maxTraining: boolean, tuning = gearTuning[tier] ?? {}) {
    for (const [recipeIndex, recipe] of expeditionRecipes.entries()) {
      for (const potions of ration) {
        const priorRepresentative = profile === 'prior' && potions === 0 && !maxTraining && priorRecipes.includes(recipeIndex);
        cases.push({ caseId: `${profile}:${tier}:${recipe.classId}:${recipe.stance}:${recipe.profile}:${potions}:${maxTraining ? '140' : 'entry'}`,
          recipe, tier, potions, maximumTraining: maxTraining, profile, priorRepresentative, tuning });
      }
    }
  }
  // Entry is 130 trained points at level 30. Include the original 140-point matrix as a distinct control.
  const potions = index === 1 ? [0, 1, 2, 3] : [0, 3];
  append('prior', route.priorTier, potions, false);
  append('matching', route.level, potions, false);
  if (index === 3) {
    append('prior', route.priorTier, potions, true);
    append('matching', route.level, potions, true);
  }
  if (index > 0) append('solo-carry', expeditionRoutes[index - 1].level, [0, 3], false);
  if (index === 1) append('legacy-carry', 10, [0, 3], false);
  if (index === 0) append('mixed', 15, [0, 3], false, { carryLegacyArmor: true });
  return cases;
}

const routeOrder = newRound ? [0, 1, 2, 3] : [1, 0, 2, 3];
const registeredRoutes = routeOrder.map(index => {
  const original = expeditionRoutes[index];
  const route = { ...original, ...routeOverrides[original.id] };
  const seed = (i: number) => `pve30-expedition:${route.id}:${i}`;
  return { route, cases: predeclareCases(index), firstSeed: seed(seedStart), lastSeed: seed(seedStart + samples - 1),
    extensionFirstSeed: seed(seedStart + samples), extensionLastSeed: seed(seedStart + extendedSamples - 1) };
});

const sourcePaths = ['scripts/balance/pve30-expedition-retune.ts', 'scripts/balance/pve30-runs.ts', 'scripts/balance/sims.ts',
  'scripts/balance/verify-v3.ts',
  ...['catalog-v1', 'combat', 'combat-math', 'dungeon', 'forge', 'potions', 'random', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats']
    .map(file => `supabase/functions/_shared/domain/${file}.ts`)];
function sourceHashes() {
  return Object.fromEntries(sourcePaths.map(path => [path, createHash('sha256').update(readFileSync(path)).digest('hex')]));
}

const output = resolve(outputArg ?? '.superpowers/pve30/expedition-retune-holdout');
const setup = {
  sampler: 'pve30-expedition-retune/2', node: process.version, seedStart, samples, extendedSamples,
  previousRanges: ['0–1999 original validation', '90000–90159 initial Cinderstep search', '91000–91399 Cinderstep armor search',
    '92000–92319 other route search', '94000–94479 shortlist', '96000–96799 final search', '98000–98199 retained tier-15 Slatewater search',
    ...(newRound ? ['31624000–31631999 previous holdout and reserved extensions', '31649000–31649999 Slatewater HP/damage screen',
      '31650000–31650999 Slatewater finalist confirmation'] : [])],
  gate: { approvedBand, minimumDistinctBuildFamilies: 2,
    criterion: 'Use original-family entry rows (prior and matching Common tiers, all registered potions). In-band Wilson uncertainty extends the case.',
    practicalCheck: 'Report the preregistered prior-tier no-potion pair in each route and retain solo carryover and mixed gear as diagnostics.' },
  sourceHashes: sourceHashes(), gearTuning, registeredRoutes,
  designHash: createHash('sha256').update(readFileSync('docs/superpowers/specs/2026-11-26-pve30-design.md')).digest('hex'),
};
// Save the entire candidate and each seed range before any holdout sample is taken.
const registration = `${JSON.stringify(setup, null, 2)}\n`;
writeFileSync(`${output}.runner.ts.txt`, readFileSync(sourcePaths[0]), { flag: 'wx' });
writeFileSync(`${output}.setup.json`, registration, { flag: 'wx' });
writeFileSync(`${output}.setup.sha256`, `${createHash('sha256').update(registration).digest('hex')}\n`, { flag: 'wx' });

const inBand = (value: number) => value >= approvedBand[0] && value <= approvedBand[1];
const coversBandEdge = ([low, high]: readonly [number, number]) => approvedBand.some(edge => low <= edge && edge <= high);
const result = registeredRoutes.map(({ route, cases }) => {
  const runs = cases.map(entry => {
    const run = (count: number) => sampleExpedition(route, entry.recipe, entry.tier, 'common', entry.potions,
      entry.maximumTraining, count, seedStart, entry.tuning);
    const initial = run(samples);
    const core = !entry.maximumTraining && ['prior', 'matching'].includes(entry.profile);
    const count = core && coversBandEdge(initial.wilson95) ? extendedSamples : samples;
    const final = count === samples ? initial : run(count);
    return { ...final, caseId: entry.caseId, profile: entry.profile, priorRepresentative: entry.priorRepresentative, core, count,
      initial: { wins: initial.wins, wilson95: initial.wilson95 } };
  });
  const qualifying = runs.filter(row => row.core && inBand(row.winRate));
  const families = [...new Set(qualifying.map(row => row.recipe.classId))];
  const noPotionFamilies = [...new Set(qualifying.filter(row => row.potionCount === 0).map(row => row.recipe.classId))];
  const representative = runs.filter(row => row.priorRepresentative).map(row => ({ caseId: row.caseId,
    wins: row.wins, count: row.count, clearRate: row.winRate, wilson95: row.wilson95, armor: row.player.armor }));
  const gate = { passed: families.length >= 2 && runs.every(row => row.timeouts === 0), families, noPotionFamilies,
    qualifying: qualifying.map(row => row.caseId), representative, timeouts: runs.reduce((sum, run) => sum + run.timeouts, 0) };
  console.log(JSON.stringify({ route: route.id, cells: runs.length, gate }));
  return { route, runs, endgameControls: [], gate };
});

if (JSON.stringify(sourceHashes()) !== JSON.stringify(setup.sourceHashes)) throw new Error('Registered expedition inputs changed while sampling');
writeFileSync(`${output}.json`, `${JSON.stringify({ setup, result })}\n`, { flag: 'wx' });
if (result.some(row => !row.gate.passed)) process.exitCode = 1;

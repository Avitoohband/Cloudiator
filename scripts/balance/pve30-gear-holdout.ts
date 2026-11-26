import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { wilson } from './sims.ts';
import { baselineKit, expeditionRoutes, expeditionSetup, evidenceRoot, gearItem, rarities, rarityShares,
  siltSetup, templates, upperSetup, usefulGear, type Hands, type Rarity, type Template } from './pve30-gear-model.ts';

type Rates = { dropChance: number; templateWeights: Record<Template, number> };
type Sample = { firstUseful1h: number; firstUseful2h: number; firstRare: number; firstBody: number; firstDrop: number;
  lootInFirst32: number; repeatsInFirst32: number; salvageInFirst32: number; };
const out = `${evidenceRoot}/gear-round5`;
const script = 'scripts/balance/pve30-gear-holdout.ts';
const configPath = `${out}/candidate.json`;
const priorAudit = `${evidenceRoot}/economy-round4/rewards-summary.json`;
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const write = (path: string, data: unknown) => writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
const candidate = JSON.parse(readFileSync(configPath, 'utf8')) as { rarityShares: Record<Rarity, number>; routes: Record<string, Rates> };
const prior = JSON.parse(readFileSync(priorAudit, 'utf8')) as { acquisition: { rows: Array<{
  tier: number; channel: string; hands: Hands; upgradeWeight: number;
}> } };
const oldRates = (chance: number): Rates => ({ dropChance: chance,
  templateWeights: { weapon1: 1, weapon2: 1, offHand: 1, head: 1, body: 1, feet: 1 } });
assert.deepEqual(rarities.map(rarity => candidate.rarityShares[rarity]), rarityShares);
assert.deepEqual(Object.keys(candidate.routes).sort(), expeditionRoutes.map(route => route.id).sort());
for (const { dropChance, templateWeights } of Object.values(candidate.routes)) {
  assert(dropChance > 0 && dropChance < 1);
  assert.deepEqual(Object.keys(templateWeights).sort(), [...templates].sort());
  assert(Object.values(templateWeights).every(weight => Number.isInteger(weight) && weight > 0));
  assert.equal(Object.values(templateWeights).reduce((sum, weight) => sum + weight), 100);
}

const samples = 16_000, firstSeed = 350_000;
const target = { min: 2, max: 6 } as const;
const routeSeed = (index: number, routeId: string) => `pve30-gear-r5:${routeId}:${index}`;
const domain = 'supabase/functions/_shared/domain';
const dependencies = [script, 'scripts/balance/pve30-gear-model.ts', 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts',
  configPath, priorAudit, upperSetup, siltSetup, expeditionSetup, 'docs/superpowers/specs/2026-11-26-pve30-design.md',
  ...['dungeon', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats', 'combat', 'combat-math', 'random', 'catalog-v1', 'forge']
    .map(name => `${domain}/${name}.ts`)];
const registration = {
  registeredAt: new Date().toISOString(), protocol: 'One independent trajectory per seed per expedition. The same samples feed the two hand styles and original table comparison.',
  conditioning: 'One loot draw per eligible successful full clear. Hold the round 4 prior-tier unupgraded Common kit fixed until the first useful drop.',
  utility: 'A compatible, same-hands weapon increases v3 nominal DPS, or an armor piece increases capped armor mitigation, without increasing expedition stamina cost.',
  gearConditions: 'Six retained drop templates and 70/25/5 conditional rarity. Each draw can award one account-bound item or its same-rarity salvage when the bag is full. No loot draw on a combat loss.',
  gate: 'Both 1h Guardian and 2h Duelist must have median 2–6 successful clears to first useful item in each route. To pass, the Wilson 95% upper interval on cumulative chance at one clear must be below 50%, and the lower interval on cumulative chance at six clears above 50%.',
  overflow: 'First 32 successful clears record hypothetical full-bag salvage, duplicate template+rarity drops, and all drops. Existing sale conversion uses four gold per Salvage.',
  samples, target, candidate,
  combatContext: Object.fromEntries(expeditionRoutes.map(route => [route.id, { level: route.level, priorTier: route.priorTier, oldChance: route.chance }])),
  seedRanges: Object.fromEntries(expeditionRoutes.map(route => [route.id, [routeSeed(firstSeed, route.id), routeSeed(firstSeed + samples - 1, route.id)]])),
  dependencies: Object.fromEntries(dependencies.map(path => [path, hash(path)])),
};
write(`${out}/holdout.setup.json`, registration);
writeFileSync(`${out}/holdout.setup.sha256`, `${hash(`${out}/holdout.setup.json`)}\n`, { flag: 'wx' });
writeFileSync(`${out}/candidate.sha256`, `${hash(configPath)}\n`, { flag: 'wx' });
writeFileSync(`${out}/holdout.runner.ts.txt`, readFileSync(script), { flag: 'wx' });

function chooseTemplate(u: number, weights: Rates['templateWeights']): number {
  let ticket = u * templates.reduce((sum, template) => sum + weights[template], 0);
  for (const [index, template] of templates.entries()) {
    ticket -= weights[template];
    if (ticket < 0) return index;
  }
  throw new Error('Invalid weight roll');
}

const kitFamilies = [1, 2] as const;
const clearanceCost = 30;
const deriveUtility = (route: typeof expeditionRoutes[number]) => kitFamilies.map(hands => {
  const build = baselineKit(route.level, route.priorTier, hands);
  return templates.map(template => rarities.map(rarity => usefulGear(build, hands, template, gearItem(route.level, template, rarity), clearanceCost)));
});

function sample(seed: string, rates: Rates, useful: boolean[][][]): Sample {
  const next = seededRandom(seed);
  const result: Sample = { firstUseful1h: 0, firstUseful2h: 0, firstRare: 0, firstBody: 0, firstDrop: 0,
    lootInFirst32: 0, repeatsInFirst32: 0, salvageInFirst32: 0 };
  const seen = new Set<number>();
  for (let clears = 1; clears <= 16_384; clears++) {
    const dropRoll = next(), rarityRoll = next(), templateRoll = next();
    if (dropRoll < rates.dropChance) {
      const rarityIndex = rarityRoll < rarityShares[0] ? 0 : rarityRoll < rarityShares[0] + rarityShares[1] ? 1 : 2;
      const templateIndex = chooseTemplate(templateRoll, rates.templateWeights);
      const lootId = templateIndex * rarities.length + rarityIndex;
      if (result.firstDrop === 0) result.firstDrop = clears;
      if (result.firstUseful1h === 0 && useful[0][templateIndex][rarityIndex]) result.firstUseful1h = clears;
      if (result.firstUseful2h === 0 && useful[1][templateIndex][rarityIndex]) result.firstUseful2h = clears;
      if (result.firstRare === 0 && rarityIndex === 2) result.firstRare = clears;
      if (result.firstBody === 0 && templates[templateIndex] === 'body') result.firstBody = clears;
      if (clears <= 32) {
        result.lootInFirst32++;
        if (seen.has(lootId)) result.repeatsInFirst32++;
        seen.add(lootId);
        result.salvageInFirst32 += 3 + rarityIndex;
      }
    }
    if (clears >= 32 && result.firstUseful1h && result.firstUseful2h && result.firstRare && result.firstBody) return result;
  }
  throw new Error(`Right-censored trajectory ${seed}`);
}

const empirical = (rows: Sample[], key: keyof Sample, p: number) =>
  rows.map(row => row[key]).sort((left, right) => left - right)[Math.ceil(rows.length * p) - 1];
function empiricalUseful(rows: Sample[], key: 'firstUseful1h' | 'firstUseful2h') {
  const firstClear = rows.filter(row => row[key] === 1).length;
  const withinSix = rows.filter(row => row[key] <= target.max).length;
  const p50 = empirical(rows, key, .5);
  const firstClear95 = wilson(firstClear, rows.length);
  const withinSix95 = wilson(withinSix, rows.length);
  return { p50, p90: empirical(rows, key, .90), firstClear, withinSix, firstClear95, withinSix95,
    passed: p50 >= target.min && p50 <= target.max && firstClear95[1] < .5 && withinSix95[0] > .5 };
}

function exactUseful(rates: Rates, useful: boolean[][][]) {
  const totalWeight = templates.reduce((sum, template) => sum + rates.templateWeights[template], 0);
  return useful.map(hands => rates.dropChance * hands.reduce((sum, template, index) =>
    sum + rates.templateWeights[templates[index]] / totalWeight *
    template.reduce((withinTemplate, match, rarity) => withinTemplate + Number(match) * rarityShares[rarity], 0), 0));
}

const raw: Record<string, { original: Sample[]; candidate: Sample[] }> = {};
const routes = expeditionRoutes.map(route => {
  const base = oldRates(route.chance), retuned = candidate.routes[route.id];
  const utility = deriveUtility(route);
  const oldAcceptance = exactUseful(base, utility);
  for (const [index, hands] of kitFamilies.entries()) {
    const control = prior.acquisition.rows.find(row => row.channel === 'expedition' && row.tier === route.level && row.hands === hands);
    assert(control && Math.abs(control.upgradeWeight - oldAcceptance[index] / route.chance) < 1e-12);
  }
  const trial = Array.from({ length: samples }, (_, i) => routeSeed(firstSeed + i, route.id));
  const original = trial.map(seed => sample(seed, base, utility)), samplesRetuned = trial.map(seed => sample(seed, retuned, utility));
  raw[route.id] = { original, candidate: samplesRetuned };
  const summarize = (data: Sample[], rates: Rates) => ({
    dropChance: rates.dropChance, useful: { guardian: empiricalUseful(data, 'firstUseful1h'), duelist: empiricalUseful(data, 'firstUseful2h') },
    exactUsefulPerClear: exactUseful(rates, utility), firstRare: [empirical(data, 'firstRare', .50), empirical(data, 'firstRare', .90)],
    firstBody: [empirical(data, 'firstBody', .50), empirical(data, 'firstBody', .90)],
    firstAny: [empirical(data, 'firstDrop', .50), empirical(data, 'firstDrop', .90)],
    averageRepeatedDropsOver32: data.reduce((sum, row) => sum + row.repeatsInFirst32, 0) / data.length,
    averageGearOver32: data.reduce((sum, row) => sum + row.lootInFirst32, 0) / data.length,
    averageOverflowSalvagePerClear: data.reduce((sum, row) => sum + row.salvageInFirst32, 0) / (data.length * 32),
    goldIfAllOverflowPerClear: (route.money + RULES_V3.inventory.salvageSellValue *
      (route.salvage + rates.dropChance * rarityShares.reduce((sum, share, index) => sum + share * (3 + index), 0))),
  });
  return { id: route.id, level: route.level, utility, original: summarize(original, base), candidate: summarize(samplesRetuned, retuned) };
});
for (const [file, expected] of Object.entries(registration.dependencies)) assert.equal(hash(file), expected, file);
const passed = routes.every(route => route.candidate.useful.guardian.passed && route.candidate.useful.duelist.passed);
writeFileSync(`${out}/holdout.raw.json`, `${JSON.stringify(raw)}\n`, { flag: 'wx' });
write(`${out}/holdout.summary.json`, { passed, samplesPerRoute: samples, totalPairedTrials: samples * routes.length, routes,
  setupSha256: hash(`${out}/holdout.setup.json`), rawSha256: hash(`${out}/holdout.raw.json`) });
console.log(JSON.stringify({ passed, routes: routes.map(route => [route.id, route.candidate.useful, route.candidate.firstRare, route.candidate.firstBody]) }));
if (!passed) process.exitCode = 1;

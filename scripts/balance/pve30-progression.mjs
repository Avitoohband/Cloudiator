import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attackHitProbability, criticalProbability, makeFighter, roundedDamage, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { helperAllocations, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { FORGE, SALVAGE_YIELD } from '../../supabase/functions/_shared/domain/forge.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 as rules } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { buildAt } from './verify-v3.ts';

const [out, lootPath, rewardPath, firstArg, countArg] = process.argv.slice(2);
const first = Number(firstArg), count = Number(countArg);
assert(out && lootPath && rewardPath && Number.isSafeInteger(first) && first >= 370000 && Number.isSafeInteger(count) && count > 0);
const base = '.superpowers/pve30/';
assert(out.startsWith(base + 'progression-round5/'));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const inputs = {
  expedition: base + 'regression-round4/expeditions-summary.json',
  deep: base + 'deep-round4/holdout.setup.json',
  deepEngine: base + 'deep-round4/holdout.engine.ts',
  siltgate: base + 'regression-round4/siltgate.json',
  upper: base + 'upper-round4/holdout.json',
  loot: lootPath, rewards: rewardPath,
};
const loot = read(lootPath), { prices } = read(rewardPath);
const payouts = Object.fromEntries(Object.entries(prices).map(([id, row]) => [id, {
  room: row.roomXp, standard: row.standardBossXp, challenge: row.challengeBossXp,
}]));
const exp = read(inputs.expedition).routes.map(({ route }) => route);
const deep = read(inputs.deep);
const siltgate = read(inputs.siltgate);
const upper = read(inputs.upper);
const gear = { ...deep.equipment, ...siltgate.setup.equipment, ...upper.setup.gear };
const domain = 'supabase/functions/_shared/domain/';
const dep = ['catalog-v1', 'combat', 'combat-math', 'dungeon', 'economy', 'expedition', 'forge', 'inventory', 'potions', 'random', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats', 'types'];
const runner = 'scripts/balance/pve30-progression.mjs';
const protocol = base + 'progression-round5/protocol.md';
const paths = [runner, protocol, 'scripts/balance/verify-v3.ts', ...dep.map(name => `${domain}${name}.ts`), ...Object.values(inputs)];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashes = () => Object.fromEntries(paths.map(path => [path, hash(readFileSync(path))]));
const rarities = ['common', 'uncommon', 'rare'];
const templates = ['weapon1', 'weapon2', 'offHand', 'head', 'body', 'feet'];
const schools = {
  guardian: { classId: 'guardian', stance: 'defensive', hands: 1, legacyWeapon: 'sword', legacyArmor: 'heavy' },
  duelist: { classId: 'duelist', stance: 'balanced', hands: 2, legacyWeapon: 'bow', legacyArmor: 'light' },
};
const scenarios = [1, 2].flatMap(daily => [
  { id: `solo-guard-modest-${daily}`, classId: 'guardian', daily, party: 0, forge: 1 },
  { id: `solo-guard-${daily}`, classId: 'guardian', daily, party: 0, forge: 3 },
  { id: `solo-duelist-${daily}`, classId: 'duelist', daily, party: 0, forge: 3 },
  { id: `mixed-duo-${daily}`, classId: 'guardian', daily, party: 2, forge: 3 },
  { id: `mixed-trio-${daily}`, classId: 'duelist', daily, party: 3, forge: 3 },
  { id: `solo-guard-unforged-${daily}`, classId: 'guardian', daily, party: 0, forge: 0 },
  { id: `solo-duelist-unforged-${daily}`, classId: 'duelist', daily, party: 0, forge: 0 },
]);
const empty = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
const costs = { expedition: rules.activityStamina.expedition, dungeon: rules.activityStamina.dungeon, deep: 45,
  arena: rules.activityStamina.arena, training: rules.activityStamina.training };
const forgeDamage = { 10: 3, 15: 3, 17: 3, 20: 4, 22: 4, 25: 5, 27: 5, 30: 6 };
const deepDrops = { 15: [.8, 6, 3], 20: [.85, 8, 1], 25: [.90, 10, 1], 30: [1, 12, 2] };
const sites = [
  { id: 'siltgate-cistern', level: 17, max: 21, roomGold: 5, bossGold: 105, salvage: 18 },
  { id: 'ashvault-foundry', level: 22, max: 26, roomGold: 6, bossGold: 110, salvage: 20 },
  { id: 'skychain-bastion', level: 27, max: 30, roomGold: 7, bossGold: 115, salvage: 22 },
];
assert.deepEqual([payouts['skychain-bastion'].room, payouts['skychain-bastion'].standard, payouts['skychain-bastion'].challenge], [315, 310, 387]);
for (const { id } of sites) assert(payouts[id]?.room > 0 && payouts[id].challenge === Math.floor(payouts[id].standard * 1.25));
assert.deepEqual(rarities.map(rarity => loot.rarityShares[rarity]), [.70, .25, .05]);
for (const route of exp) {
  const table = loot.routes[route.id];
  assert(table.dropChance > 0 && table.dropChance < 1);
  assert.deepEqual(Object.keys(table.templateWeights).sort(), templates.toSorted());
  assert.equal(Object.values(table.templateWeights).reduce((a, b) => a + b, 0), 100);
}

const setup = {
  runner, protocol, node: process.version, first, count, scenarios, inputs, sourceHashes: hashes(),
  seedRange: ['pve30-progression-r5:' + first, 'pve30-progression-r5:' + (first + count - 1)],
  guard: { slotsPerRealDay: 18, slotsPerGameDay: 3, cap: 30, allowanceAtCap: 140, holdoutTargets: { 1: [48, 66], 2: [24, 33] } },
  candidate: { loot, payouts },
  scope: 'Dynamic solo native-v3 fight outcomes; party supply from frozen accepted room/seat samples and conservative no-potion entry profiles. At least one practical solo policy needs medians inside both slots-per-day pace bands. Report all alternate and mixed profiles as diagnostics.',
};
mkdirSync(dirname(out), { recursive: true });
const manifest = JSON.stringify(setup, null, 2) + '\n';
writeFileSync(out + '.setup.json', manifest, { flag: 'wx' });
writeFileSync(out + '.setup.sha256', hash(manifest) + '\n', { flag: 'wx' });
writeFileSync(out + '.runner.mjs.txt', readFileSync(runner), { flag: 'wx' });

const deepAdapter = await import(pathToFileURL(resolve(inputs.deepEngine)).href);
function monster(level, hp, damage, intervalMs, armor) {
  return monsterFighter({ creature: 'dire-wolf', name: 'Ward', maxHp: hp, damage, intervalMs, armor, stance: 'balanced',
    attributes: helperAllocations(level) }, rules);
}
const expeditionFoes = Object.fromEntries(exp.map(route => [route.level, [.9, 1, 1.1].map(factor =>
  monster(route.level, Math.round(route.hp * factor), Math.round(route.damage * factor), route.intervalMs, route.armor))]));
const deepFoes = Object.fromEntries(deep.depths.map(route => [route.level, [[.55, .8, -2], [.75, .95, 0], [.65, .9, -2], [1, 1, 0]]
  .map(([hp, damage, armor]) => monster(route.level, Math.round(route.hp * hp), Math.round(route.damage * damage), route.intervalMs, route.armor + armor))]));

function makePiece(tier, template, rarity, id, source) {
  const pool = gear[tier];
  const i = templates.indexOf(template);
  const [damage, intervalMs, weight] = i < 2 ? pool.weapons[i] : [0, 0, pool.armor[i - 2][1]];
  const armor = i < 2 ? 0 : pool.armor[i - 2][0];
  const scale = Math.round(rules.rarities[rarity].stats * 100);
  return { id, tier, catalogId: `${template}:${tier}:${rarity}`, rarity, origin: source, binding: 'bound',
    slot: i < 2 ? 'weapon' : template, hands: i < 2 ? i + 1 : null,
    stats: { damage: Math.round(damage * scale) / 100, armor: Math.round(armor * scale) / 100, intervalMs, weight, attributes: empty }, forge: 0 };
}

const pool = new Map();
for (const tier of Object.keys(gear).map(Number)) {
  for (const template of templates) for (const rarity of rarities) {
    pool.set(`${tier}/${template}/${rarity}`, makePiece(tier, template, rarity, 'preview', 'expedition'));
  }
}

function allocations(points) {
  const keys = ['strength', 'agility', 'vitality', 'endurance', 'precision'];
  return Object.fromEntries(keys.map((key, i) => [key, Math.floor(points / 5) + Number(i < points % 5)]));
}
function baseBuild(state, equipment = state.equipment) {
  // The frozen simulation item already contains rolled weapon damage. Apply the accepted v4 increment once, before v3 derives it.
  const weapon = equipment.weapon;
  const worn = { ...equipment, weapon: { ...weapon, stats: { ...weapon.stats,
    damage: (Math.round(weapon.stats.damage * 100) + 100 * weapon.forge * forgeDamage[weapon.tier]) / 100 } } };
  return { rulesVersion: rules.version, classId: state.profile.classId, stance: state.profile.stance, allocations: allocations(state.points), equipment: worn };
}
function current(state) {
  if (state.cache) return state.cache;
  const build = baseBuild(state);
  const derived = deriveStats(build, rules);
  state.cache = { build, derived, player: null };
  return state.cache;
}
const cost = (activity, stats) => activityCost(costs[activity], stats.overload);
const metric = stats => (stats.weaponDamage + rules.combat.strengthDamage * stats.attributes.strength) * stats.efficiency / stats.weaponIntervalMs;
const armorValue = stats => Math.min(rules.combat.maximumArmorReduction, stats.armor * rules.combat.armorReductionPerPoint);
function useful(state, piece, activity, current) {
  if (piece.hands !== null && piece.hands !== state.profile.hands || piece.slot === 'offHand' && state.profile.hands === 2) return false;
  const next = deriveStats(baseBuild(state, { ...state.equipment, [piece.slot]: piece }), rules);
  if (cost(activity, next) > cost(activity, current)) return false;
  if (piece.slot === 'weapon') return metric(next) > metric(current);
  return armorValue(next) > armorValue(current) || armorValue(next) === armorValue(current) && next.load < current.load;
}

function prepare(fighters) {
  return fighters.map((attacker, i) => {
    const defender = fighters[1 - i];
    return { hit: attackHitProbability(attacker, defender, rules), crit: criticalProbability(attacker.attributes.precision, rules),
      damage: roundedDamage(attacker, defender, rules, false), criticalDamage: roundedDamage(attacker, defender, rules, true) };
  });
}
function fastBattle(fighters, initialHp, potion, seed, traits) {
  const random = seededRandom(seed);
  const hp = [initialHp, fighters[1].maxHealth], next = fighters.map(fighter => fighter.attackIntervalMs);
  const end = rules.combat.maximumDurationMs;
  let duration = end, drank = false;
  while (Math.min(next[0], next[1]) <= end) {
    const now = Math.min(next[0], next[1]);
    for (let i = 0; i < 2; i++) {
      if (next[i] !== now) continue;
      const trait = traits[i], landed = random() < trait.hit, critical = random() < trait.crit;
      const target = 1 - i;
      hp[target] = Math.max(0, hp[target] - (landed ? critical ? trait.criticalDamage : trait.damage : 0));
      if (target === 0 && potion && !drank && hp[0] > 0 && hp[0] * 100 < potion.belowPercent * fighters[0].maxHealth) {
        hp[0] = Math.min(fighters[0].maxHealth, hp[0] + potion.heal);
        drank = true;
      }
      next[i] = now + fighters[i].attackIntervalMs;
    }
    if (hp[0] === 0 || hp[1] === 0) { duration = now; break; }
  }
  const diff = hp[0] * fighters[1].maxHealth - hp[1] * fighters[0].maxHealth;
  const won = diff === 0 ? random() < .5 : diff > 0;
  return { won, hp, drank, duration };
}
function battleInput(player, enemy, hp, potion) {
  return { battleId: 'progression', rulesVersion: rules.version, rules, fighters: [
    { id: 'player', gladiatorId: 'player', name: 'Player', snapshot: player, startingHealth: hp, ...(potion ? { potion } : {}) },
    { id: 'foe', gladiatorId: null, name: 'Foe', snapshot: enemy },
  ] };
}
let parity = 0;
function nativeRow(log) {
  return { won: log.winnerId === 'player', hp: log.finalHp,
    drank: log.events.some(e => e.kind === 'potion' && e.drinkerId === 'player'), duration: log.durationMs };
}
const prepared = new WeakMap();
function fightTrip(kind, level, player, funds, seed, proof) {
  const foes = (kind === 'deep' ? deepFoes : expeditionFoes)[level];
  if (!prepared.has(player)) prepared.set(player, new Map());
  const map = prepared.get(player);
  const id = `${kind}:${level}`;
  if (!map.has(id)) map.set(id, foes.map(enemy => prepare([player, enemy])));
  const traits = map.get(id);
  let hp = player.maxHealth, left = funds, wins = 0, timeouts = 0;
  for (const [stage, enemy] of foes.entries()) {
    const fighters = [player, enemy];
    const potion = participantPotion(player, funds ? { count: funds, belowPercent: 40 } : undefined, left, rules);
    const key = seed + ':stage:' + stage;
    const finalBoss = kind === 'deep' && stage === 3;
    const evidence = finalBoss ? nativeRow(deepAdapter.simulateBattle(battleInput(player, enemy, hp, potion), key, true))
      : fastBattle(fighters, hp, potion, key, traits[stage]);
    if (proof && !finalBoss) {
      assert.deepEqual(evidence, nativeRow(simulateBattle(battleInput(player, enemy, hp, potion), key)), key);
      parity++;
    }
    timeouts += Number(evidence.duration === rules.combat.maximumDurationMs);
    left -= Number(evidence.drank);
    if (!evidence.won) break;
    wins++;
    if (kind === 'deep' && evidence.hp[0] === 0) break;
    hp = Math.min(player.maxHealth, evidence.hp[0] + Math.floor(player.maxHealth * (kind === 'deep' ? .15 : .20)));
  }
  return { wins, spent: funds - left, timeouts };
}

function dungeonEntry(site, humans, mode, random) {
  // Keep the accepted at-level no-potion representative as a conservative, auditable fixed party throughput input.
  const seat = humans === 2 ? 0 : 2;
  if (site.level === 17) {
    const row = siltgate.results.find(({ cell }) => cell.candidate === 'candidate' && !cell.mixedArmor && !cell.rotation
      && cell.tier === 15 && cell.humans === humans && cell.mode === mode && cell.potions === 0);
    assert(row && row.rewardedWins[seat].every((value, i) => value <= row.winsByRoom[i]));
    return row.raw[Math.floor(random() * row.raw.length)]
      .map((stage, i) => stage > 0 && random() < row.rewardedWins[seat][i] / row.winsByRoom[i]);
  }
  const row = upper.results.find(({ cell }) => cell.dungeon === site.id && !cell.variant && cell.humans === humans
    && cell.mode === mode && cell.potionCount === 0);
  assert(row);
  const masks = row.rawHumanRewardMasks[Math.floor(random() * row.rawHumanRewardMasks.length)];
  return masks.map(eligible => Boolean(eligible & (1 << seat)));
}

const salvageYield = piece => SALVAGE_YIELD.byTier[10] + SALVAGE_YIELD.byRarity[piece.rarity] + FORGE.salvageCosts.slice(0, piece.forge).reduce((a, b) => a + b, 0);
const goldPerSalvage = rules.inventory.salvageSellValue;
const potionPrice = CATALOG_V1.potions['health-potion'].moneyPrice;
const activityNames = ['expedition', 'dungeon', 'deep', 'arena', 'training', 'rest'];
const expeditionTiers = exp.map(route => route.level);
const allowance = level => level === 30 ? 140 : 10 + 4 * level;
const blank = keys => Object.fromEntries(keys.map(key => [key, 0]));
function counters() {
  return { counts: blank(activityNames), stamina: blank(activityNames), xp: blank(activityNames), grossGold: blank(activityNames),
    baseSalvage: blank(activityNames), generatedDrops: blank(activityNames), acceptedDrops: blank(activityNames), equippedDrops: blank(activityNames),
    clears: blank(activityNames), failures: blank(activityNames), combinedUseful: blank(expeditionTiers),
    firstExpeditionUpgrade: Object.fromEntries(expeditionTiers.map(tier => [tier, null])), expeditionClearByTier: blank(expeditionTiers),
    rare: 0, duplicates: 0, overflow: 0, convertedSalvage: 0, salvagedSalvage: 0, soldOverflow: 0, potions: 0, forge: 0,
    saturatedArmourEntries: 0, engineTimeouts: 0, planned: 0, forcedRest: 0, legacyAttempts: 0, legacyClears: 0 };
}
function addSalvage(state, total, stats) {
  const accepted = Math.min(total, rules.inventory.salvageStack - state.salvage);
  state.salvage += accepted;
  state.gold += (total - accepted) * goldPerSalvage;
  stats.soldOverflow += total - accepted;
}
function forge(state, stats, limit) {
  const weapon = state.equipment.weapon;
  while (weapon.forge < limit && state.salvage >= FORGE.salvageCosts[weapon.forge]) {
    const charge = FORGE.salvageCosts[weapon.forge++];
    state.salvage -= charge;
    stats.forge += charge;
    state.cache = null;
  }
}
function cleanup(state, stats) {
  const worn = new Set(Object.values(state.equipment).filter(Boolean).map(piece => piece.id));
  state.bag = state.bag.filter(piece => {
    if (worn.has(piece.id)) return true;
    const recovered = salvageYield(piece);
    addSalvage(state, recovered, stats);
    stats.salvagedSalvage += recovered;
    return false;
  });
}
function gearScore(bag) {
  const best = Object.fromEntries(['weapon1', 'weapon2', 'offHand', 'head', 'body', 'feet'].map(key => [key, 0]));
  for (const piece of bag) {
    const key = piece.slot === 'weapon' ? 'weapon' + piece.hands : piece.slot;
    const score = piece.slot === 'weapon' ? 4 * piece.stats.damage * 1000 / piece.stats.intervalMs : 2 * piece.stats.armor;
    best[key] = Math.max(best[key], score);
  }
  return Math.floor(100 * (Math.max(best.weapon1 + best.offHand, best.weapon2) + best.head + best.body + best.feet) + 1e-8) / 100;
}
function weighted(entries, random) {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let value = random() * total;
  for (const [item, weight] of entries) {
    value -= weight;
    if (value < 0) return item;
  }
  throw new Error('Invalid loot weights');
}
const older = (objects, level) => objects.findLast(object => object.level <= level);
function drop(state, stats, activity, tier, chance, rarity, weights, random) {
  if (random() >= chance) return;
  const r = weighted(rarities.map((value, i) => [value, rarity[i]]), random);
  const template = weighted(templates.map(template => [template, weights?.[template] ?? 1]), random);
  const piece = { ...pool.get(`${tier}/${template}/${r}`), id: `earned:${++state.serial}`, origin: activity };
  acceptDrop(state, stats, activity, piece);
}
function acceptDrop(state, stats, activity, piece) {
  stats.generatedDrops[activity]++;
  if (piece.rarity === 'rare') stats.rare++;
  if (state.bag.some(item => item.catalogId === piece.catalogId)) stats.duplicates++;
  if (state.bag.length + state.reserved + Number(state.salvage > 0) >= rules.inventory.capacity) {
    stats.overflow++;
    const recovered = salvageYield(piece);
    stats.convertedSalvage += recovered;
    addSalvage(state, recovered, stats);
    return;
  }
  state.bag.push(piece);
  state.peak = Math.max(state.peak, gearScore(state.bag));
  stats.acceptedDrops[activity]++;
  const { derived } = current(state);
  if (!useful(state, piece, activity, derived)) return;
  state.equipment[piece.slot] = piece;
  state.cache = null;
  stats.equippedDrops[activity]++;
  if (Object.hasOwn(stats.combinedUseful, piece.tier)) stats.combinedUseful[piece.tier]++;
  if (activity === 'expedition' && stats.firstExpeditionUpgrade[piece.tier] === null) {
    stats.firstExpeditionUpgrade[piece.tier] = stats.expeditionClearByTier[piece.tier];
  }
}
function reward(state, stats, activity, xp, gold, salvage) {
  stats.xp[activity] += xp;
  stats.grossGold[activity] += gold;
  stats.baseSalvage[activity] += salvage;
  state.gold += gold;
  addSalvage(state, salvage, stats);
  if (state.level === 30) return;
  state.xp += xp;
  while (state.level < 30 && state.xp >= rules.progression.xpPerCurrentLevel * state.level) {
    state.xp -= rules.progression.xpPerCurrentLevel * state.level;
    state.level++;
  }
  if (state.level === 30) state.xp = 0;
}

function itinerary(scenario, slot, state) {
  const daySlot = slot % 18;
  const day = Math.floor(slot / 18);
  if (daySlot === 1 || (scenario.daily === 2 && daySlot === 10)) {
    if (!scenario.party) return 'expedition';
    if (day % 7 === 0 && daySlot === 1) return 'deep';
    if (state.level >= 17 && [3, 5].includes(day % 7) && daySlot === 1) return 'dungeon';
    return 'expedition';
  }
  if (scenario.party && day % 2 === 0 && daySlot === 8) return 'arena';
  if (state.points < allowance(state.level) && state.training < rules.progression.maxTrainingActivitiesPerGameDay) return 'training';
  return 'rest';
}

function legacyExpedition(state, stats, build, seed) {
  const plan = planExpedition({ activityId: 'legacy-mountain', gladiatorId: 'player', cutoffMs: 0,
    rulesVersion: rules.version, choice: { kind: 'expedition', expeditionId: 'mountain' },
    starting: { level: state.level }, build }, seed, rules);
  stats.legacyAttempts++;
  stats.legacyClears += Number(plan.success);
  stats.clears.expedition += Number(plan.success);
  stats.failures.expedition += Number(!plan.success);
  stats.engineTimeouts += plan.encounters.filter(stage => stage.battleLog.durationMs === rules.combat.maximumDurationMs).length;
  const salvage = plan.rewards.loot.find(grant => grant.catalogId === CATALOG_V1.salvage.id)?.quantity ?? 0;
  reward(state, stats, 'expedition', plan.rewards.xp, plan.rewards.money, salvage);
  for (const grant of plan.rewards.loot) {
    if (grant.catalogId === CATALOG_V1.salvage.id) continue;
    const row = CATALOG_V1.items[grant.catalogId];
    acceptDrop(state, stats, 'expedition', { id: `earned:${++state.serial}`, catalogId: row.id, tier: row.tier, rarity: row.rarity,
      origin: 'expedition', binding: row.binding, slot: row.slot, hands: row.slot === 'weapon' ? row.hands : null, stats: row.stats, forge: 0 });
  }
}

function runSlot(scenario, state, stats, slot, seed, proof) {
  if (slot % 3 === 0) state.training = 0;
  if (slot % 18 === 0 && Math.floor(slot / 18) % 7 === 0) cleanup(state, stats);
  const activity = itinerary(scenario, slot, state);
  const buildState = current(state);
  const { build, derived } = buildState;
  const costNow = activity === 'rest' ? 0 : cost(activity, derived);
  const pve = activity === 'expedition' || activity === 'deep' || activity === 'dungeon';
  if (pve) stats.planned++;
  if (activity === 'rest' || costNow > state.stamina) {
    if (activity !== 'rest') stats.forcedRest++;
    stats.counts.rest++;
    state.stamina = derived.maxStamina;
    return;
  }
  stats.counts[activity]++;
  stats.stamina[activity] += costNow;
  state.stamina -= costNow;
  if (activity === 'arena') return; // Evening v3 Arena awards no leveling XP or money.
  if (activity === 'training') {
    state.points++;
    state.training++;
    state.cache = null;
    return;
  }
  if (armorValue(derived) === rules.combat.maximumArmorReduction) stats.saturatedArmourEntries++;
  const fightSeed = `${seed}:${activity}:${slot}`;
  const lootRandom = seededRandom(fightSeed + ':loot');
  if (activity === 'expedition') {
    if (state.expeditionLosses === 3) {
      legacyExpedition(state, stats, build, fightSeed);
      state.expeditionLosses = 0;
      if (scenario.forge) forge(state, stats, scenario.forge);
      return;
    }
    const route = older(exp, state.level), table = loot.routes[route.id];
    const player = buildState.player ??= makeFighter(build, 'expedition', rules);
    const funded = scenario.classId === 'duelist' ? Math.min(3, Math.floor(state.gold / potionPrice)) : 0;
    const fight = fightTrip(activity, route.level, player, funded, fightSeed, proof);
    state.gold -= potionPrice * fight.spent;
    stats.potions += fight.spent;
    stats.engineTimeouts += fight.timeouts;
    if (fight.wins === 3) {
      state.expeditionLosses = 0;
      stats.clears.expedition++;
      stats.expeditionClearByTier[route.level]++;
      reward(state, stats, activity, route.xp, route.money, route.salvage);
      drop(state, stats, activity, route.level, table.dropChance, rarities.map(rarity => loot.rarityShares[rarity]), table.templateWeights, lootRandom);
    } else {
      state.expeditionLosses++;
      stats.failures.expedition++;
    }
  } else if (activity === 'deep') {
    const route = older(deep.depths, state.level), [chance, salvage, funds] = deepDrops[route.level];
    const player = buildState.player ??= makeFighter(build, 'expedition', rules);
    const fight = fightTrip(activity, route.level, player, Math.min(funds, Math.floor(state.gold / potionPrice)), fightSeed, proof);
    assert(state.lastDeepWeek !== Math.floor(slot / (18 * 7)));
    state.lastDeepWeek = Math.floor(slot / (18 * 7));
    stats.engineTimeouts += fight.timeouts;
    state.gold -= potionPrice * fight.spent;
    stats.potions += fight.spent;
    const rooms = Math.min(fight.wins, 3);
    const boss = fight.wins === 4;
    stats.clears.deep += Number(boss);
    stats.failures.deep += Number(!boss);
    reward(state, stats, activity, rooms * route.roomXp + Number(boss) * route.bossXp,
      rooms * route.roomGold + Number(boss) * route.bossGold, boss ? salvage : 0);
    if (boss) drop(state, stats, activity, route.level, chance, [.30, .50, .20], null, lootRandom);
  } else {
    assert.equal(activity, 'dungeon');
    const site = older(sites, state.level);
    const mode = Math.floor(slot / 18) % 7 === 5 ? 'challenge' : 'standard';
    const rewarded = dungeonEntry(site, scenario.party, mode, seededRandom(fightSeed + ':accepted-row'));
    const rooms = rewarded.slice(0, 3).filter(Boolean).length, boss = Boolean(rewarded[3]);
    const factor = state.level <= site.max ? 1 : .5;
    const pay = payouts[site.id];
    const challenge = mode === 'challenge';
    stats.clears.dungeon += Number(boss);
    stats.failures.dungeon += Number(!boss);
    reward(state, stats, activity, Math.floor((rooms * pay.room + Number(boss) * pay[mode]) * factor),
      Math.floor((rooms * site.roomGold + Number(boss) * site.bossGold) * factor), boss ? site.salvage + Number(challenge) * 3 : 0);
    const rarity = challenge ? [.30, .50, .20] : [.40, .45, .15];
    for (let i = 0; i < rooms; i++) drop(state, stats, activity, site.level, .06 * factor, [.40, .45, .15], null, lootRandom);
    if (boss) drop(state, stats, activity, site.level, (challenge ? 1 : .65) * factor, rarity, null, lootRandom);
  }
  if (scenario.forge) forge(state, stats, scenario.forge);
}

function snapshot(state, stats) {
  const { derived } = current(state);
  return { level: state.level, points: state.points, xpIntoLevel: state.xp, gold: state.gold, salvage: state.salvage, bag: state.bag.length,
    peak: state.peak, leagueIndex: 2 * state.level + Math.floor(state.points / 5) + Math.floor(state.peak / 10), armor: derived.armor,
    overload: derived.overload, usefulEquipped: Object.values(state.equipment).filter(piece => piece?.tier > 10).length,
    equipped: Object.values(state.equipment).filter(Boolean).map(piece => [piece.catalogId, piece.tier, piece.rarity, piece.origin, piece.forge]),
    ...structuredClone(stats) };
}
function trajectory(scenario, index) {
  const profile = schools[scenario.classId];
  const legacy = buildAt(15, profile.classId, profile.legacyWeapon, profile.legacyArmor).equipment;
  const equipment = Object.fromEntries(Object.entries(legacy).map(([slot, item]) => [slot, item && { ...item,
    id: `legacy:${slot}`, slot, forge: 0, origin: 'legacy', hands: slot === 'weapon' ? profile.hands : null }]));
  const state = { profile, equipment, bag: Object.values(equipment).filter(Boolean), serial: 0, lastDeepWeek: -1, expeditionLosses: 0,
    level: 15, xp: 0, points: allowance(15), training: 0, stamina: 0, gold: 0, salvage: 0, reserved: index % 10 === 0 ? 54 : 12 };
  state.peak = gearScore(state.bag);
  state.stamina = deriveStats(baseBuild(state), rules).maxStamina;
  const seed = `pve30-progression-r5:${first + index}:${scenario.classId}`;
  let start = null, level30 = null, full = null, seven = null, twentyEight = null, carried = null;
  let startGold = 0, startSalvage = 0;
  let stats = counters();
  const limit = 240 * 18;
  for (let slot = 0; slot < limit; slot++) {
    runSlot(scenario, state, stats, slot, seed, index % 64 === 0);
    if (state.level >= 20 && start === null) {
      start = slot + 1;
      state.xp = 0;
      carried = snapshot(state, stats);
      stats = counters();
      startGold = state.gold;
      startSalvage = state.salvage;
    }
    if (start === null) continue;
    if (state.level === 30 && level30 === null) level30 = slot + 1 - start;
    if (state.points === 140 && full === null) full = slot + 1 - start;
    if (slot + 1 === start + 7 * 18) seven = snapshot(state, stats);
    if (slot + 1 === start + 28 * 18) twentyEight = snapshot(state, stats);
    if (full !== null && twentyEight !== null && slot + 1 >= start + level30 + 14 * 18) break;
  }
  const final = snapshot(state, stats);
  assert.equal(final.salvage, startSalvage + Object.values(final.baseSalvage).reduce((a, b) => a + b, 0)
    + final.convertedSalvage + final.salvagedSalvage - final.soldOverflow - final.forge);
  assert.equal(final.gold, startGold + Object.values(final.grossGold).reduce((a, b) => a + b, 0)
    + final.soldOverflow * goldPerSalvage - final.potions * potionPrice);
  if (start === null) assert.equal(level30, null);
  return { seed, reserved: state.reserved, level30, full, carried, seven, twentyEight, final };
}

const rows = [];
for (const scenario of scenarios) {
  const raw = Array.from({ length: count }, (_, index) => trajectory(scenario, index));
  const median = values => values.toSorted((a, b) => (a ?? Infinity) - (b ?? Infinity))[Math.ceil(count / 2) - 1];
  console.log(JSON.stringify({ scenario: scenario.id, parity, medianDays: (median(raw.map(item => item.level30)) ?? Infinity) / 18 }));
  rows.push({ scenario, raw });
}
assert.deepEqual(hashes(), setup.sourceHashes);
writeFileSync(out + '.json', JSON.stringify({ setup, rows, parity }) + '\n', { flag: 'wx' });

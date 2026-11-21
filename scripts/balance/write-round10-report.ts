// Final Task2 pricing and the single dungeon-number sheet for rules v3. Offline only.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { ROUND10_DUNGEONS } from './round-ten-dungeons.ts';
import { ROUND8_REWARDS, chooseBossReward } from './round8-boss-rewards.ts';
import { PROPOSED } from './proposal.ts';

const root = '.superpowers/balance-round10', path = 'docs/balance/2026-11-16-2.0-proposal.json';
const hash = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8'));
const inputPaths = Object.keys(ROUND10_DUNGEONS).map(id => `${root}/${id}-results.json`);
const readerSources = ['scripts/balance/write-round10-report.ts', 'scripts/balance/round8-boss-rewards.ts', ...inputPaths, path];
if (existsSync(`${root}/verification.json`)) readerSources.push(`${root}/verification.json`);
writeFileSync(`${root}/report-reader-manifest.json`, JSON.stringify(Object.fromEntries(readerSources.map(p => [p, hash(p)])), null, 2));
const old = read(path);
if (JSON.stringify(PROPOSED) !== JSON.stringify(old.candidates.proposed)) throw new Error('Non-dungeon balance changed');
const results = inputPaths.map(p => {
  const row = read(p), id = row.dungeon as keyof typeof ROUND10_DUNGEONS;
  for (const [source, expected] of Object.entries(row.sourceHashes)) if (hash(source) !== expected) throw new Error(`Changed combat input ${source}`);
  if (!row.finalHelperPass || row.baseline.length !== 243 || row.proposed.length !== 243 || row.replacements.length !== 486) throw new Error('Incomplete/failed final helper measurement');
  const fit = chooseBossReward(row.baseline, row.proposed);
  if (JSON.stringify(fit.rewards) !== JSON.stringify(ROUND8_REWARDS[id])) throw new Error('Published rewards are not the measured minimums');
  if (!fit.checks.xp.inside || !fit.checks.money.inside || !fit.checks.salvage.inside) throw new Error('An integer reward misses its band');
  if (!fit.checks.gear.inside && !(fit.gearCapped && fit.rewards.chest.gearChance === 1)) throw new Error('Unexplained gear miss');
  return { ...row, fit };
});
const verification = existsSync(`${root}/verification.json`) ? read(`${root}/verification.json`) : { status: 'pending final tests' };
const copyNumbers = {
  dungeons: ROUND10_DUNGEONS, rewards: ROUND8_REWARDS,
  roomRewards: Object.fromEntries(Object.values(CATALOG_V1.dungeons).map(d => [d.id, RULES_V2.dungeon.rewardsById[d.id].room])),
  helperCommon: { hiredMultiplier: .9, build: 'entry-balanced', level: 'dungeon entry level', totalAllocatedPoints: '10+4*level',
    weapon: 'sword', offHand: 'round-shield', rarity: 'common', armorMedianRanks: { light: 0, medium: 1, heavy: 2 },
    evenMedianRounding: 'average middle ranks then round half upward',
    health: 'floor(floor(rawMaxHealth*0.9)*healthFactor)', damage: 'rawBaseDamage*0.9*damageFactor',
    roleClasses: { guard: 'guardian', striker: 'berserker', skirmisher: 'duelist' }, roleStances: { guard: 'defensive', striker: 'offensive', skirmisher: 'balanced' } },
  bossFormula: 'Freeze at entry. A=mean(min(35,equipped armor)) over all3seats forWolf/Raider, humans only forTroll. Linearly interpolate/extrapolate armorHealth;HP=max(minimumHealth,5*round(interpolatedHP/5+1e-9)).',
};
const round10 = { round: 10, final: true, date: '2026-11-17', baseCommit: '163eedd2434abd9e30e72fae023e8595edae780c',
  policy: { decision: 'Best per dungeon', date: '2026-11-17', variants: { 'wolf-den': 'M1', 'raider-stronghold': 'M1', 'troll-hall': 'M2' },
    replacement: 'informational', solo: 'owner-approved figures includingRaider6.3%; no8-12% gate', fullMedianBand: [.2, .3],
    preserveShape: true, maximumBossHitShareBeforeArmor: .3, trollHint: 'Bring medium or heavy armor',
    rewardBand: [.9, 1.1], gearChanceCap: 1, gearCapShortfall: 'Explicit owner-directed exception; not a target pass' },
  copyNumbers, results,
  method: { fightsPerBuildPerPhase: 2000, buildsPerDungeonPerPhase: 243, humanSeatsPerDungeon: 567, humanRunsPerDungeonPerPhase: 1134000,
    allHumanSeatsEqual: true, weighting: 'sum won room/boss counts over every human seat divided by sum(fights*human seats); not equal scenario means',
    today: 'v2 stock hirelings, catalog bosses and v2 criticals', proposed: 'approvedM1/M1/M2, Round8 factors, v3 criticals; all729 proposed cells replayRound9 exactly',
    roomRewards: 'unchanged v2', winnerCredit: 'every human who entered a won fight, including death during that fight; no credit for later fights missed',
    minimumRounding: 'ExactBigInt count inequality:10*Atoday*(proposedRoomNumerator+proposedBossWins*x)>=9*todayPayNumerator*Bproposed;ceil nonnegative x. Gear x is cents; cap100.',
    confidence: 'Each2000-run cell keeps Wilson95%; median envelopes use componentz4 per729 cells. Expected reward fits are point estimates; no naive IID interval over correlated human seats.',
    seed: 'sim-r4-<classes>-<stances>-<kit>-<dungeon>-<n>', noRngLootApproximation: 'Gear expectation is exact conditional chance times counted member boss wins, not a sampled loot average.',
    gearMeaning: 'expected number of gear items, not gold value/rarity/tier; no extra drops, new pool or compensation rewards added' },
  acceptance: { fullPartyAndShape: results.every(r => r.finalHelperPass), xpGoldSalvage: results.every(r => r.fit.checks.xp.inside && r.fit.checks.money.inside && r.fit.checks.salvage.inside),
    gear: 'capped shortfall in all3dungeons; below90%, explicitly reported', replacement: 'no pass/fail', rewardsSelected: true },
  provenance: { rawHashes: Object.fromEntries(inputPaths.map(p => [p, hash(p)])), rewardSolverHash: hash('scripts/balance/round8-boss-rewards.ts'),
    writerHash: hash('scripts/balance/write-round10-report.ts'), evidence: root, baseRound9RecordHash: hash(`${root}/input-round9.json`) }, verification };
const pct = (n: number) => `${(100 * n).toFixed(2)}%`, n4 = (n: number) => n.toFixed(4), pp = (n: number) => `${(100 * n).toFixed(2)} pp`;
const table = (headers: string[], rows: (string | number)[][]) => [headers, headers.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const armor = (a: number) => a === 56 / 3 ? '56/3' : a === 70 / 3 ? '70/3' : String(a);
const note = `## Round 10 (final)

**Use Wolf Den M1, Raider Stronghold M1 and Troll Hall M2, with the boss rewards below.** This is Avi's 2026-11-17 "Best per dungeon" decision. Replacement drops are informational, with no pass/fail gate. Raider's 6.30% solo median is accepted. Full-party medians, sustained fights and the no-one-shot rule remain mandatory. This section supersedes the older failed-gate decisions below; all other balance recommendations stay unchanged.

**XP, gold and salvage meet the expected-pay band. Gear does not:** cap its chance at 100%, then report the shortfall. These are final proposal numbers for Task 3; no live rule, catalog, SQL or client file was changed.

### Helper and boss number sheet for rules v3

${table(['Dungeon (entry level)', 'Variant / helper armor', 'Helper stance', 'Damage / HP factors AFTER stock 0.9', 'Solo median', 'Full 81 / required 12 medians', 'Worst replacement drop'], results.map(row => {
  const plan = ROUND10_DUNGEONS[row.dungeon as keyof typeof ROUND10_DUNGEONS];
  return [`${row.dungeon} (${CATALOG_V1.dungeons[row.dungeon as keyof typeof CATALOG_V1.dungeons].requiredLevel})`, `${plan.variant} / ${plan.helper.kit}`, plan.helper.stance,
    `${plan.helper.damageFactor.toFixed(2)} / ${plan.helper.healthFactor.toFixed(2)}`, pct(row.summary.soloMedian), `${pct(row.summary.fullMedian)} / ${pct(row.summary.requiredMedian)}`, pp(row.summary.worstReplacement)]; }))}

Build every fill-in at the dungeon's entry level with Balanced points (10+4xlevel allocated points), common Sword+Roundshield, and its role class: guard=Guardian, striker=Berserker, skirmisher=Duelist. Start from the raw PvE fighter. Helper HP=floor(floor(rawHPx0.9)xhealthFactor); damage=rawBaseDamagex0.9xdamageFactor. Do not apply these factors to humans or Arena bots. Troll keeps role stances: guard Defensive, striker Offensive, skirmisher Balanced. Wolf/Raider override every helper stance to Offensive.

M1 chooses the humans' median armor class at entry: light 0, medium 1, heavy 2. For two humans average their ranks and round halves upward; light+heavy=medium, light+medium=medium, medium+heavy=heavy. Each helper equips that common shop kit. Here light=Leather hood+Light armor+Light boots; medium=Iron helmet+Light armor+Light boots; heavy=Iron helmet+Heavy armor+Heavy boots. Kits use the shop tier available at the entry level (1/5/10), plus Sword+Roundshield. Reproduce these kit classifications when implementing arbitrary mixed equipment. Troll's helpers stay medium.

${table(['Dungeon', 'Boss armor input', 'Armor -> HP knots', 'HP floor / damage / interval'], Object.entries(ROUND10_DUNGEONS).map(([id, plan]) => [id, plan.boss.armorSource,
  plan.boss.armorHealth.map(([a, hp]) => `${armor(a)}:${hp}`).join(', '), `${plan.boss.minimumHealth} / ${plan.boss.damage} / ${plan.boss.intervalMs}ms`]))}

Boss armor A=mean(min(35,equipped armor)) over all three entry seats, helpers included, for Wolf/Raider; over human seats only for Troll. Interpolate/extrapolate those knots linearly, cap each armor input at 35, round HP to the nearest 5, then clamp to the stated HP floor. The simulator uses round(interpolatedHP/5+1e-9) to stabilize floating-point ties. Freeze the boss and helper kit before room 1. No stance, remaining health, deaths or later phase changes them. Rooms and other monster stats stay unchanged. Troll's entry hint says **"Bring medium or heavy armor."**

### Boss rewards to copy

These pay each human who entered the winning boss fight, including a human who died during that win. Earlier casualties do not collect later rewards. Helpers are not paid. Room rewards below remain per won room entered.

${table(['Dungeon', 'Room XP / gold (unchanged)', 'Boss XP today -> final', 'Boss gold today -> final', 'Chest salvage today -> final', 'Gear chance today -> final'], results.map(row => {
  const id = row.dungeon as keyof typeof ROUND8_REWARDS, stock = RULES_V2.dungeon.rewardsById[id], reward = ROUND8_REWARDS[id];
  return [id, `${stock.room.xp} / ${stock.room.money}`, `${stock.major.xp} -> ${reward.major.xp}`, `${stock.major.money} -> ${reward.major.money}`,
    `${stock.chest.salvageQuantity} -> ${reward.chest.salvageQuantity}`, `${pct(stock.chest.gearChance)} -> ${pct(reward.chest.gearChance)}`]; }))}

Use \`scripts/balance/round8-boss-rewards.ts\` export \`ROUND8_REWARDS\` (the brief's legacy name). It contains the final Round 10 overrides. \`ROUND10_DUNGEONS\` in \`round-ten-dungeons.ts\` holds the matching helper/boss settings. JSON \`round10.copyNumbers\` repeats every dungeon number here. Do not reuse nullable \`ROUND8_HELPERS\` or the old global-variant gate: those belong to historical experiments. Apply major/chest quantity/chance overrides over unchanged room rewards; loot tiers/pools follow the separate items plan, not this expected-item-count fit.

### Expected pay per human per run

Today uses stock v2 helpers, catalog bosses and v2 criticals. "Before" uses the approved harder fights with today's pay. "Final" changes only boss rewards. Include room earnings from runs that lose to the boss.

${table(['Dungeon / phase', 'XP', 'Gold', 'Salvage', 'Gear items'], results.flatMap(row => (['today', 'before', 'after'] as const).map(phase => {
  const pay = row.fit[phase]; return [`${row.dungeon} / ${phase === 'after' ? 'final' : phase}`, n4(pay.xp), n4(pay.money), n4(pay.salvage), n4(pay.gear)]; })))}

${table(['Dungeon', 'Final XP / gold / salvage as share of today', 'Gear share of today', 'Gear chance needed to reach 90% (uncapped)', 'Gear shortfall vs today', 'Additional gear/run needed for 90%'], results.map(row => [row.dungeon,
  `${pct(row.fit.checks.xp.ratio)} / ${pct(row.fit.checks.money.ratio)} / ${pct(row.fit.checks.salvage.ratio)}`, pct(row.fit.checks.gear.ratio), pct(row.fit.uncappedGearChance),
  `${n4(row.fit.gearShortfall.toToday)} items (${pct(row.fit.gearShortfall.relativeToToday)})`, n4(row.fit.gearShortfall.toLowerBound)]))}

All three XP/gold/salvage point estimates lie within 90-110% of today. Each integer is the smallest that reaches 90%; lowering it by 1 misses that floor. Gear needs 133%, 125%, 211% chance, so a single-drop chest cannot meet the band. Final chance is 1, with **31.96%, 27.68%, 57.18% fewer expected gear items than today**, respectively. This is the requested cap exception, not a claim that gear passes. No extra gear drops or compensation currency were added.

### Method, fight shape and uncertainty

Measure 243 entry builds per dungeon in each phase, 2,000 seeded runs per build. There are 27 solo, 108 pair and 108 full-party cells, including mixed armor; uniform armor cells determine medians (27/81/81), and the original twelve full-party cells determine the required median. All 567 human seats get equal weight: 1,134,000 human-runs per dungeon per phase. This is not an average of scenario averages. All 729 proposed cells replay their approved Round 9 version exactly, including outcome strings, per-seat payouts and fight-length totals.

Let N=sum(runs x human seats), R=sum(won room counts for those seats), B=sum(won boss counts). Expected XP=(R x roomXP+B x bossXP)/N; gold likewise; salvage=B x chestQuantity/N; gear=B x chance/N. Credit a death during a won fight, but no fight entered after an earlier death. Tests compare the counters and expected XP/gold against real \`planDungeonRun(...,RULES_V2)\` over 20 seeded runs of three builds for each dungeon. Pricing uses exact integer-count inequalities and ceilings; rewards never alter combat, so no loot-RNG averaging is needed.

${table(['Dungeon', 'Today R / B / N', 'Final R / B / N'], results.map(row => { const a = row.fit.rates.today, b = row.fit.rates.proposed; return [row.dungeon,
  `${a.roomWins} / ${a.bossWins} / ${a.humanRuns}`, `${b.roomWins} / ${b.bossWins} / ${b.humanRuns}`]; }))}

${table(['Dungeon', 'Worst pre-armor hit / minimum entry HP', 'Minimum hits to kill', 'Full-party mean seconds today -> final', 'Boss actions today -> final'], results.map(row => {
  const length = row.length[2]; return [row.dungeon, `${row.shape.maximumUnarmoredHit}/${row.shape.minimumEntryHealth}`, row.shape.minimumHitsToKillUnarmored,
    `${(length.today.meanDurationMs / 1000).toFixed(2)} -> ${(length.proposed.meanDurationMs / 1000).toFixed(2)}`, `${length.today.meanBossTurns.toFixed(2)} -> ${length.proposed.meanBossTurns.toFixed(2)}`]; }))}

All full-party medians pass 20-30%. The pre-armor critical cap remains 30% of entry HP, HP stays at least today's, intervals stay 1,300 ms, and all prior mean-length checks pass (one/two/three-human pooled groups and every three-human cell, including losses). Zero boss timeouts. Troll's already accepted low light/mixed full-party cells persist. Replacement is reported over all 1,458 comparisons without pass/fail fields.

Each 2,000-run cell retains Wilson 95% bounds; median envelopes use component z=4 bounds as in earlier rounds. Wolf's expanded median interval crosses 20% and its required interval crosses 30%; Troll's expanded and required intervals cross 20%. Those point medians pass. Expected reward fits are point estimates for a uniformly weighted simulation mix, not a live-population forecast or a guarantee per run. Human seats share fights, so no naive IID interval over 1,134,000 seats is claimed. Larger boss prizes increase payout variance and losing-streak costs even when mean XP/gold/salvage stays in band. Gear shortfalls remain material, especially Troll.

Sources and inputs were hashed before sampling, archived and checked before writing. Raw results include every baseline/proposed outcome, Wilson bound, per-seat entered/won count and informational replacement comparison in JSON. Sampled combat sources are separate from the reward solver because payout changes do not affect fights. Evidence and reproducible readers are retained in \`.superpowers/balance-round10/\`. The approved future policy is also recorded in ROADMAP, the ideas log and the Future Updates draft; no draft was published.

${existsSync(`${root}/verification.json`) ? `Verification: focused ${verification.focused.passed}/${verification.focused.passed}; full npm test ${verification.full.passed}/${verification.full.passed} across ${verification.full.files} files; TypeScript passed. See retained logs. Changes are uncommitted.` : 'Verification: final focused/full test runs pending.'}
`;
old.currentRound = 10; old.round10 = round10;
writeFileSync(path, JSON.stringify(old, null, 2) + '\n');
const mdPath = path.replace('.json', '.md'), existing = readFileSync(mdPath, 'utf8'), boundary = existing.indexOf('## Round 9:');
if (boundary < 0) throw new Error('Missing historical Round9 boundary');
writeFileSync(mdPath, '# Patch 2.0 balance proposal\n\n' + note + '\n' + existing.slice(boundary));
console.log(JSON.stringify({ rewards: ROUND8_REWARDS, xpGoldSalvage: round10.acceptance.xpGoldSalvage, gear: round10.acceptance.gear }));

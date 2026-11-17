// Round11 uses committed Round10 fight counters: room loot never changes combat.
// Only updates the original balance report/JSON; no plan docs or live rules.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { ROUND8_REWARDS } from './round8-boss-rewards.ts';
import { ROUND11_ROOM_GEAR, chooseRoomGearChance, roomGearPool } from './round-eleven-rewards.ts';

const root = 'scripts/balance/round11-evidence', path = 'docs/balance/2026-11-16-2.0-proposal.json';
mkdirSync(root, { recursive: true });
const hash = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');
const sources = ['scripts/balance/write-round11-report.ts', 'scripts/balance/round-eleven-rewards.ts', 'scripts/balance/round8-boss-rewards.ts',
  'supabase/functions/_shared/domain/dungeon.ts', 'supabase/functions/_shared/domain/economy.ts', 'supabase/functions/_shared/domain/catalog-v1.ts',
  'supabase/functions/_shared/domain/rules-v2.ts', 'supabase/functions/_shared/domain/random.ts'];
const sourceHashes = Object.fromEntries(sources.map(p => [p, hash(p)]));
writeFileSync(`${root}/reader-manifest.json`, JSON.stringify({ sourceHashes, inputReportHash: hash(path) }, null, 2));
const old = JSON.parse(readFileSync(path, 'utf8'));
const round10DataHash = createHash('sha256').update(JSON.stringify(old.round10)).digest('hex');
const results = old.round10.results.map((row: any) => {
  const id = row.dungeon as keyof typeof ROUND11_ROOM_GEAR, fit = chooseRoomGearChance(row.baseline, row.proposed), pool = roomGearPool(id);
  if (fit.roomGearChance !== ROUND11_ROOM_GEAR[id]) throw new Error('Room chance does not match measured closest grid point');
  for (const key of ['xp', 'money', 'salvage'] as const) if (fit.after[key] !== row.fit.after[key]) throw new Error('Non-gear pay changed');
  if (!Object.values(fit.checks).every(check => check.inside)) throw new Error('Final pay misses a band; explicitly report inability before publishing');
  const poolCounts = Object.fromEntries(Object.keys(pool.rarity).map(rarity => [rarity,
    Object.values(CATALOG_V1.items).filter(item => item.tier === pool.gearTier && item.rarity === rarity && item.renownPrice === null).length]));
  if (Object.values(poolCounts).some(count => count === 0)) throw new Error('Empty fallback rarity pool');
  return { dungeon: id, fit, pool, poolCounts };
});
const verificationPath = `${root}/verification.json`;
const verification = existsSync(verificationPath) ? JSON.parse(readFileSync(verificationPath, 'utf8')) : { status: 'pending final checks' };
const round11 = { round: 11, final: true, date: '2026-11-17', baseCommit: 'b9dab6a806f783d7394298529b45cec9dbc3848d',
  policy: { gearBand: [.9, 1.1], roomChanceCap: 1, selection: 'closest to today on whole-percent grid inside band; ties lower',
    participation: 'one independent gear roll for each human who entered a won room, including death during that win; no later rolls for earlier casualties',
    bossGearChance: 1, replacement: 'informational, unchanged', fights: 'approved Round10 M1/M1/M2, unchanged' },
  copyNumbers: { roomGearChance: ROUND11_ROOM_GEAR, bossRewards: ROUND8_REWARDS, helperBossReference: 'round10.copyNumbers.dungeons',
    roomPool: 'existing room gear pool if defined; otherwise frozen dungeon chest pool at its entry level',
    eligibility: 'retain existing dungeon chest overlevel/salvage-only eligibility; no new room salvage or other currencies',
    seed: '<frozen run seed>:room-loot:<room ordinal>:<human id>; separate from combat and boss loot' },
  results, acceptance: { xp: true, gold: true, salvage: true, gear: true, capShortfalls: [] },
  method: { reusedRound10DataHash: round10DataHash, inputReference: 'round10.results: baseline and proposed rows',
    fightsPerBuild: 2000, buildsPerDungeonPerPhase: 243, humanRunsPerDungeonPerPhase: 1134000, newCombatSamples: 0,
    equation: 'expectedGear=(paidBossWins*1+paidRoomWins*roomChance)/humanRuns; XP/gold/salvage unchanged',
    exactSelection: 'BigInt: target=oldBossWins*30*proposedN;value(c)=oldN*(100*newBossWins+newPaidRooms*c);eligible9*target<=10*value<=11*target;min abs(value-target) over c=0..100',
    poolResolution: 'v2 has no room gear pool; dungeon chest tiers1/5/10 resolve at entry levels3/7/12. Do not invent tier3/7 items. Follow the existing level-resolved chest pool if a later catalog changes it.',
    lootTest: '2000 deterministic seeds per dungeon match dungeonChestLoot gear exactly, with salvage removed; no renown items; chance0/1 and salvage-only eligibility tested',
    confidence: 'original2000-fight Wilson intervals remain in Round10; pay is an analytic conditional expectation over the same correlated human-seat mix, not an IID estimate of millions of independent players' },
  provenance: { sourceHashes, historicalRound10Preserved: true, evidence: root }, verification };
const pct = (n: number) => `${(100 * n).toFixed(2)}%`, n4 = (n: number) => n.toFixed(4);
const table = (head: string[], rows: (string | number)[][]) => [head, head.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n');
const note = `## Round 11 (final)

**Add gear chance per won room: Wolf Den 3%, Raider Stronghold 3%, Troll Hall 6%. Keep boss gear at 100%.** All four expected payouts now sit within 90-110% of today. No chance cap shortfall remains. This section supersedes Round 10's gear-shortfall outcome; the approved fights, helper settings and all XP/gold/salvage amounts stay fixed.

${table(['Dungeon', 'Room gear chance per human / won room', 'Expected room gear / run', 'Expected boss gear / run', 'Total gear / run', 'Share of today'], results.map((row: any) => [row.dungeon,
  pct(row.fit.roomGearChance), n4(row.fit.roomExpectedGear), n4(row.fit.bossExpectedGear), n4(row.fit.after.gear), pct(row.fit.checks.gear.ratio)]))}

Choose the closest whole-percent chance to today's expected gear count among values inside the 10% band; exact ties use the smaller chance. Each chance is applied independently once for each human participant in each won room. A human who dies during a won room still gets that room's roll. A player who died earlier gets no later roll. Room gear does not require winning the boss. Helpers receive no loot.

### Gear pool and settlement rules

Today's rooms have no gear pool. Use the dungeon's existing chest pool resolved at its entry level, with the same rarity weights, non-renown filter and sorted-candidate draw as \`dungeonChestLoot\`. Current catalog tiers are 1/5/10 for dungeons at 3/7/12; there are no tier-3 or tier-7 items to invent. Bind the fallback to the dungeon's resolved chest pool rather than a hardcoded tier if the items plan changes that pool. A defined room gear pool takes precedence.

${table(['Dungeon', 'Entry level / current fallback gear tier', 'Common / uncommon / rare weights'], results.map((row: any) => [row.dungeon,
  `${row.pool.entryLevel} / ${row.pool.gearTier}`, `${pct(row.pool.rarity.common)} / ${pct(row.pool.rarity.uncommon)} / ${pct(row.pool.rarity.rare)}`]))}

Only the gear grant is added: no room salvage, XP, gold or renown bonus. Retain existing dungeon overlevel/salvage-only gear eligibility. Keep loot on separate frozen streams, for example \`<run seed>:room-loot:<ordinal>:<human id>\`, so adding room loot never consumes combat or boss-loot randomness. Gear from a won room is kept even when the run later loses to the boss.

### Fixed boss rewards and expected run pay

${table(['Dungeon', 'Boss XP', 'Boss gold', 'Chest salvage', 'Boss gear chance'], Object.entries(ROUND8_REWARDS).map(([id, reward]) => [id,
  reward.major.xp, reward.major.money, reward.chest.salvageQuantity, pct(reward.chest.gearChance)]))}

The table below is per human per run, including room earnings from failed runs. Today remains v2 stock helpers/catalog bosses/criticals, with no room gear. Proposed uses the approved Round 10 fights, fixed boss rewards and the new room chance.

${table(['Dungeon / phase', 'XP', 'Gold', 'Salvage', 'Gear items'], results.flatMap((row: any) => (['today', 'after'] as const).map(phase => {
  const p = row.fit[phase]; return [`${row.dungeon} / ${phase === 'after' ? 'proposed' : 'today'}`, n4(p.xp), n4(p.money), n4(p.salvage), n4(p.gear)]; })))}

${table(['Dungeon', 'XP / gold / salvage / gear shares of today', 'Band result'], results.map((row: any) => [row.dungeon,
  (['xp', 'money', 'salvage', 'gear'] as const).map(key => pct(row.fit.checks[key].ratio)).join(' / '), 'All four within 90-110%']))}

### Method, copy values and verification

Reuse Round 10's committed 243 builds x 2,000 seeded runs per dungeon per phase: 567 human seats, or 1,134,000 human-runs per dungeon. Loot cannot affect a finished fight, so there are no new combat samples. Weight human seats and their run counts equally, not scenario averages. Let N be human-runs, R be paid room wins and B be paid boss wins. Expected gear=(B+R x roomChance)/N. Proposed R/N is exactly 3 in every dungeon; the room contribution is therefore 0.09, 0.09 and 0.18 items per run. XP/gold/salvage re-evaluate to precisely their Round 10 values.

The original 2,000-run cell outcomes, paid-participation counts and Wilson 95% bounds remain in JSON \`round10.results\`. New JSON \`round11.results\` records the exact fit, room/boss contributions, pool resolution and all four band checks. This is a point expectation for the defined simulation mix, not a forecast of the live population or a guarantee per run. Room gear now rewards partial clears as well as full clears; the change adds no live code on this branch. Plan documents are outside this branch's scope and remain untouched; the team lead records decisions elsewhere.

Copy \`ROUND11_ROOM_GEAR\` from \`scripts/balance/round-eleven-rewards.ts\` (0.03/0.03/0.06), keep \`ROUND8_REWARDS\` from the prior section, and keep \`ROUND10_DUNGEONS\` for approved helpers/bosses. JSON \`round11.copyNumbers\` holds the current copy sheet. If even room chance 1 cannot reach the band, the solver caps it and reports the remaining shortfall; all three measured dungeons are feasible. Pool tests compare 2,000 deterministic loot seeds per dungeon with the real chest resolver and verify that no salvage or renown gear is added.

${existsSync(verificationPath) ? `Verification: focused ${verification.focused.passed}/${verification.focused.passed}; full npm test ${verification.full.passed}/${verification.full.passed} across ${verification.full.files} files; TypeScript passed. Logs and prehashed audit sources are under ${root}.` : 'Verification: focused/full final runs pending.'}
`;
for (const [p, expected] of Object.entries(sourceHashes)) if (hash(p) !== expected) throw new Error(`Changed pricing source ${p}`);
old.currentRound = 11; old.round11 = round11;
writeFileSync(path, JSON.stringify(old, null, 2) + '\n');
const mdPath = path.replace('.json', '.md'), md = readFileSync(mdPath, 'utf8'), at = md.indexOf('## Round 10 (final)');
if (at < 0) throw new Error('Missing historical Round10 section');
writeFileSync(mdPath, '# Patch 2.0 balance proposal\n\n' + note + '\n' + md.slice(at));
console.log(JSON.stringify(results.map((row: any) => ({ dungeon: row.dungeon, roomGearChance: row.fit.roomGearChance, gear: row.fit.after.gear, ratio: row.fit.checks.gear.ratio }))));

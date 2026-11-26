import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const directory = '.superpowers/pve30/xp-round5';
const upperDirectory = '.superpowers/pve30/upper-round4';
const siltgateDirectory = '.superpowers/pve30/regression-round4';
const upper = `${upperDirectory}/holdout-input.json`;
const sensitivity = `${upperDirectory}/sensitivity-input.json`;
const siltgate = `${siltgateDirectory}/siltgate-input.json`;
const expedition = `${siltgateDirectory}/expeditions.setup.json`;
const spec = 'docs/superpowers/specs/2026-11-26-pve30-design.md';
const screen = `${directory}/siltgate-screen/troll-control`;
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
assert.equal(hash(`${screen}.setup.json`), readFileSync(`${screen}.setup.sha256`, 'utf8').trim());
const screened = read(`${screen}.json`);
assert(screened.results.length === 4 && screened.results.every(row => row.payout.xp >= 1069 && row.payout.xp <= 1070));

const windows = {
  upper: { first: 144000, count: 8000 },
  sensitivity: { first: 152000, count: 2000 },
  siltgate: { first: 136000, count: 8000 },
  control: { first: 332000, count: 8000 },
};
const prices = {
  'siltgate-cistern': { roomXp: 255, standardBossXp: 430, challengeBossXp: 537 },
  'ashvault-foundry': { roomXp: 280, standardBossXp: 380, challengeBossXp: 475 },
  'skychain-bastion': { roomXp: 315, standardBossXp: 310, challengeBossXp: 387 },
};
const holdoutInput = read(upper);
const sensitivityInput = read(sensitivity);
const siltgateInput = read(siltgate);
assert.equal(holdoutInput.cells.length, 30);
assert.equal(sensitivityInput.cells.length, 104);
siltgateInput.cells = [2, 3].flatMap(humans => [0, 1].flatMap(potions =>
  ['standard', 'challenge'].map(mode => ({ tier: 17, humans, potions, mode, rotation: 0, candidate: 'candidate' }))));

const input = (name, value, roster) => {
  const path = `${directory}/${name}-input.json`;
  const window = windows[name];
  value.protocol = {
    purpose: roster,
    inheritedProtocol: value.protocol,
    round5: { first: window.first, last: window.first + window.count - 1, samples: window.count },
    payoutPrices: prices,
  };
  save(path, value);
  return path;
};

const localInputs = [
  input('upper', holdoutInput, 'Frozen round-4 mixed and representative upper dungeon holdout cells.'),
  input('sensitivity', sensitivityInput, 'Frozen round-4 weak, mixed, bot, armor and potion matrix.'),
  input('siltgate', siltgateInput, 'All Common tier 17 at level 17. Same profiles, allocation, candidates and fights as round 4.'),
];
for (const price of Object.values(prices)) assert.equal(price.challengeBossXp, Math.floor(price.standardBossXp * 1.25));
const files = [
  'scripts/balance/register-pve30-xp-round5.mjs', 'scripts/balance/pve30-dungeons.ts', 'scripts/balance/pve30-upper-dungeons.ts',
  'scripts/balance/pve30-reward-control.ts', spec, upper, sensitivity, siltgate, expedition, ...localInputs,
  `${upperDirectory}/holdout.setup.json`, `${siltgateDirectory}/siltgate.setup.json`, `${screen}.json`, `${screen}.setup.json`,
  '.superpowers/pve30/economy-round4/rewards-summary.json',
];
const protocol = {
  registeredAt: new Date().toISOString(),
  windows,
  seedNamespaces: {
    upper: 'pve30-upper-dungeons-20261126:<dungeon>:<index>:fight:<stage>',
    sensitivity: 'pve30-upper-dungeons-20261126:<dungeon>:<index>:fight:<stage>',
    siltgate: 'pve30-dungeons:2026-11-26:siltgate-cistern:<index>:fight:<stage>',
    control: 'pve30-reward-control-20261126-r5-holdout:troll-hall:<site>:<index>',
  },
  samplesRegistered: Object.fromEntries(Object.entries(windows).map(([name, { first, count }]) => [name, [first, first + count - 1]])),
  prices,
  comparator: 'Retained Troll Hall is the spec-named comparator. Its full reward band and strong 1070 XP per slot make it the relevant legacy alternative at all three level bands. Match human builds, levels, party size and funded potions, leaving the legacy site’s own combat and fills intact.',
  roster: 'At 17, capable duo and trio use full Common tier 17 at the level-17 training allowance. Match Ashvault and Skychain round-4 mixed rosters. Compare zero or one potion per human at the retained trigger in both modes.',
  gate: {
    uplift: [.10, .25],
    unit: 'Best repeatable Standard or Challenge XP per human per booked slot in each of the four capable cohorts per dungeon. Report all mode rows alongside the maximum, counting every attempted slot and only rooms the human entered and the party won.',
    confidence: 'Within-cohort standard errors from per-attempt human mean XP, using independent control/window samples. Delta interval for each mode with 97.5% per-mode coverage and envelope of both lower and both upper bounds for the maximum, nominal 95% within each matched cohort. If Siltgate eligibility is lower than group counts, conservatively bound its variance by the mean and maximum.',
    combatControl: 'Retain all existing upper combat bands in the representative cells, 65-second ceiling, no timeouts, 30% boss hit ceiling and at most 3 pp paired human replacement loss. Siltgate’s independent representative regression is run by the main task separately.',
  },
  selection: 'Skychain is the mandated reprice. Siltgate prices use the historical winning masks and the separate 4,800-trip matched control screen. Ashvault prices use the sealed round-4 winning masks. Preserve ascending Standard and Challenge full XP payouts across sites.',
  sourceHashes: Object.fromEntries(files.map(path => [path, hash(path)])),
};
save(`${directory}/protocol.json`, protocol);
writeFileSync(`${directory}/protocol.sha256`, hash(`${directory}/protocol.json`) + '\n', { flag: 'wx' });

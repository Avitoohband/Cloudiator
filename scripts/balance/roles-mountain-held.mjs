import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { acceptRaw, assess, queueShard, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (directory, path) => readFileSync(resolve(directory, path));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const expedition = 'supabase/functions/_shared/domain/expedition.ts';
const matrix = 'scripts/balance/roles-matrix.ts';
const source = resolve(root, '.superpowers/roles-matrix-troll-approved-expedition-v1');
const reportHash = '6521e78fd5913f7bf84a7b2b91de7cb43920721dcc1005500bc77cf2c12b080e';
const factors = [
  { name: 'control', attack: 2500, gear: true },
  { name: 'no-frost-attack', attack: 0, gear: true },
  { name: 'no-gear-elements', attack: 2500, gear: false },
  { name: 'neither', attack: 0, gear: false },
];
const attackGrid = [2250, 2000, 1750, 1500, 1250, 1000, 750, 500, 250, 100, 1];
const jointAttacks = [1750, 1650, 1600, 1500, 1250, 1000, 750, 500];
const jointResistances = [2250, 2000, 1750, 1500, 1250, 1000, 750, 500, 250, 100, 1];
const zeroResistanceAttacks = [2500, 2250, 2000, 1750, 1700, 1650, 1600, 1575, 1550, 1500, 1450, 1400, 1250, 1000, 750, 500, 250, 100, 1];
const [label, mode, ...extra] = process.argv.slice(2);
assert.match(label ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
assert.ok(mode === undefined || mode === 'joint' || mode === 'zero-resistance');
assert.equal(extra.length, 0);
const joint = mode !== undefined;
const zeroResistance = mode === 'zero-resistance';

function seal(directory, path, expected) {
  const bytes = read(directory, path);
  assert.equal(hash(bytes), expected, path);
  return bytes;
}

function replaceOnce(bytes, old, next) {
  const source = bytes.toString();
  assert.equal(source.split(old).length, 2, `Unexpected source: ${old}`);
  return Buffer.from(source.replace(old, next));
}

function tune(bytes, file, variant) {
  if (file === profile && variant.resistance !== undefined) {
    const mapping = "const expeditionElements: Readonly<Record<string, ElementProfile>> = freezeDomain({ 'outpost:2': archer, 'mountain:2': frostTroll });";
    const local = `const mountainPassFrostTroll = { attack: attack('frost', ${variant.attack}), resistances: { frost: ${variant.resistance}, ember: WEAKNESS } };`;
    return replaceOnce(bytes, mapping, `${local}\n${mapping.replace("'mountain:2': frostTroll", "'mountain:2': mountainPassFrostTroll")}`);
  }
  if (file === profile && variant.attack !== 2500) {
    const attack = variant.attack > 0
      ? `{ ...frostTroll, attack: attack('frost', ${variant.attack}) }`
      : '{ resistances: frostTroll.resistances }';
    return replaceOnce(bytes, "'mountain:2': frostTroll", `'mountain:2': ${attack}`);
  }
  if (file === expedition && !variant.gear) {
    return replaceOnce(bytes, 'elements: buildElementProfile(build)', 'elements: undefined');
  }
  return bytes;
}

const report = JSON.parse(seal(source, 'report.json', reportHash));
const previousRegistration = JSON.parse(seal(source, 'registration.json', report.registrationSha256));
const sourceManifest = JSON.parse(seal(source, 'source-manifest.json', previousRegistration.sourceManifestSha256));
const { seedPrefix, firstRange, thresholds } = previousRegistration;
assert.deepEqual(firstRange, [0, 1999]);
assert.equal(thresholds.expeditionDrift, .05);
assert.equal(thresholds.payoutDrift, .10);
const cases = previousRegistration.cells.filter(cell => cell.kind === 'expedition' && cell.label.startsWith('mountain-') && cell.enabled.pve?.role === null);
assert.deepEqual(cases.map(cell => cell.label), ['mountain-10-berserker-sword-none', 'mountain-10-guardian-axe-none',
  'mountain-10-duelist-spear-none', 'mountain-10-berserker-bow-none']);
const selectedLabels = new Set(cases.map(cell => cell.label));
const alreadyMeasured = report.raw.filter(shard => selectedLabels.has(shard.label));
const archivedRows = new Map();
acceptRaw(source, seedPrefix, alreadyMeasured, archivedRows);
for (const rows of archivedRows.values()) {
  assert.equal(rows.length, 2000);
  assert.ok(rows.every(row => row.parity));
}

const variants = joint
  ? (zeroResistance ? zeroResistanceAttacks : jointAttacks).flatMap(attack => (zeroResistance ? [0] : jointResistances)
    .map(resistance => ({ name: `frost-${attack}-resistance-${resistance}`, attack, resistance, gear: true })))
    .sort((a, b) => b.attack + b.resistance - a.attack - a.resistance || b.attack - a.attack)
  : [...factors, ...attackGrid.map(attack => ({ name: `frost-${attack}`, attack, gear: true }))];
const out = resolve(root, `.superpowers/roles-mountain-held-${label}`);
mkdirSync(out);
const sources = Object.fromEntries(variants.map(variant => [variant.name,
  Object.fromEntries(['baseline', 'candidate'].map(part => [part, Object.fromEntries(
    Object.entries(sourceManifest[part]).map(([file, digest]) => {
      const bytes = seal(source, `${part}/${file}`, digest);
      return [file, snapshot(out, `${variant.name}/${part}/${file}`, part === 'baseline' ? bytes : tune(bytes, file, variant))];
    }),
  )])),
]));
const scripts = [relative(root, fileURLToPath(import.meta.url)).replaceAll('\\', '/'), matrix,
  'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts'];
const scriptHashes = Object.fromEntries(scripts.map(file => [file, snapshot(out, `setup/${file}.source`, read(root, file))]));
const previousMatrix = seal(source, `setup/${matrix}.source`, sourceManifest.setup[matrix]).toString();
const currentMatrix = read(root, matrix).toString();
const measurement = worker => worker.slice(worker.indexOf('type Reward = '), worker.indexOf('async function main()'));
assert.equal(measurement(currentMatrix), measurement(previousMatrix), 'Frozen measurements or gates changed');
const registration = {
  registeredAt: new Date().toISOString(), scripts: scriptHashes, sources, cases, variants, thresholds,
  held: { reportHash, registrationHash: report.registrationSha256, sourceManifestHash: previousRegistration.sourceManifestSha256,
    seedPrefix, firstRange, raw: alreadyMeasured },
  rolloutScope: joint
    ? `Change only the incoming Frost share and Frost resistance in encounter 2 of Mountain Pass. ${zeroResistance
      ? 'Use the allowed zero Frost resistance boundary and keep the incoming share positive.'
      : 'Both remain positive.'} Keep Ember weakness and all gear tags.`
    : 'Change only the incoming Frost share for encounter 2 of Mountain Pass, preserving the positive elemental split, Frost resistance, Ember weakness and all gear tags. The gear-off and zero-share variants are diagnostic controls.',
  selection: joint
    ? 'The one-coefficient phase found no passing point. Require approved point gates and all paired intervals inside all gates for the four held No-role Mountain Pass cells. Try pairs in decreasing total retained attack and resistance basis points, breaking ties by higher attack share. Stop at the first eligible pair in that order, allowing the paired batch already started to finish.'
    : 'Require all four held No-role Mountain Pass cells to meet approved point gates. Prefer variants whose paired intervals do not cross a gate. Within that set, select the largest tested positive Frost attack share, the smallest registered change from 25%. If the set is empty, report point alternatives for further held investigation.',
  interaction: 'The paired change in the Frost on/off effect when gear elements are on versus off, calculated on exactly the same seeds.',
};
const registrationSha256 = snapshot(out, 'registration.json', encode(registration));
console.log(JSON.stringify({ registrationSha256, pairsPerCell: 2000, variants: variants.map(variant => variant.name) }));

const results = new Map();
const assessments = {};
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
function paired(values) {
  const average = mean(values);
  const se = Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length * (values.length - 1)));
  return { mean: average, interval95: [average - 1.959964 * se, average + 1.959964 * se] };
}

async function sample(variant) {
  const directory = resolve(out, variant.name);
  const jobs = Array.from({ length: 4 }, (_, index) => ({ out: directory, prefix: seedPrefix, cells: cases,
    first: index * 500, end: (index + 1) * 500 }));
  const raw = (await Promise.all(jobs.map(queueShard))).flat();
  const fresh = new Map();
  acceptRaw(directory, seedPrefix, raw, fresh);
  for (const cell of cases) {
    const rows = fresh.get(cell.label), archived = archivedRows.get(cell.label);
    assert.equal(rows.length, archived.length);
    for (const [index, row] of rows.entries()) {
      const old = archived[index];
      assert.equal(row.seed, old.seed);
      assert.equal(row.parity, true);
      assert.deepEqual(row.baseline, old.baseline);
      if (variant.name === 'control') {
        assert.equal(row.digest, old.digest);
        assert.deepEqual(row.candidate, old.candidate);
      }
    }
  }
  results.set(variant.name, fresh);
  const cells = cases.map(cell => assess(cell, fresh));
  assessments[variant.name] = { ...variant, cells, raw };
  snapshot(out, `${variant.name}/summary.json`, encode(assessments[variant.name]));
  console.log(JSON.stringify({ name: variant.name, assessments: cells.map(cell => ({ label: cell.label, clear: cell.current.clear,
    paired: cell.clearPaired, payouts: cell.payoutDrift, failures: cell.failures, crossings: cell.crossings })) }));
}

let factorial;
if (!joint) {
  await sample(factors[0]);
  await Promise.all([sample(factors[1]), sample(factors[2])]);
  await sample(factors[3]);
  factorial = Object.fromEntries(cases.map(cell => {
    const [both, gearOnly, frostOnly, neither] = factors.map(variant => results.get(variant.name).get(cell.label));
    const indicator = sample => Number(sample.candidate.clear);
    return [cell.label, {
      frostEffectGearOn: paired(both.map((row, index) => indicator(row) - indicator(gearOnly[index]))),
      frostEffectGearOff: paired(frostOnly.map((row, index) => indicator(row) - indicator(neither[index]))),
      gearEffectFrostOn: paired(both.map((row, index) => indicator(row) - indicator(frostOnly[index]))),
      gearEffectFrostOff: paired(gearOnly.map((row, index) => indicator(row) - indicator(neither[index]))),
      interaction: paired(both.map((row, index) => indicator(row) - indicator(gearOnly[index]) - indicator(frostOnly[index]) + indicator(neither[index]))),
    }];
  }));
  snapshot(out, 'factorial.json', encode({ registrationSha256, factorial }));
  console.log(JSON.stringify({ factorial }));
}

const successes = [];
for (let index = joint ? 0 : factors.length; index < variants.length; index += 2) {
  const batch = variants.slice(index, index + 2);
  await Promise.all(batch.map(sample));
  for (const variant of batch) {
    const cells = assessments[variant.name].cells;
    if (cells.every(cell => !cell.failures.length)) successes.push({ variant, insidePairedIntervals: cells.every(cell => !cell.crossings.length) });
  }
  if (successes.some(entry => entry.insidePairedIntervals)) break;
}
for (const [file, digest] of Object.entries(scriptHashes)) {
  seal(root, file, digest);
  seal(out, `setup/${file}.source`, digest);
}
for (const [name, parts] of Object.entries(sources)) for (const [part, files] of Object.entries(parts)) {
  for (const [file, digest] of Object.entries(files)) seal(out, `${name}/${part}/${file}`, digest);
}
seal(out, 'registration.json', registrationSha256);
const selected = successes.find(entry => entry.insidePairedIntervals)?.variant ?? null;
snapshot(out, 'report.json', encode({ registrationSha256, factorial, variants: assessments, successes, selected,
  unsampledOffers: variants.filter(variant => !assessments[variant.name]).map(variant => variant.name) }));
console.log(JSON.stringify({ selected, successes, registrationSha256 }));

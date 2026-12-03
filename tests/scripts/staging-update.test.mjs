import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkFunctions, checkHistory, checkPublication, checkPushSummary, formatSecretReport, passWindow, secretNames,
  secretReport } from '../../scripts/staging/update-checks.mjs';

const five = ['20261125191248_friends_parties.sql', '20261129105119_content_2_0.sql', '20261129131256_security_2.sql',
  '20261202135417_quality_title.sql', '20261202165635_pve30_in_flight.sql'];
const dry = { upToDate: false, dryRun: true, migrations: five, seeds: [], roles: [], message: 'Finished supabase db push.' };
const functions = ['game-command', 'game-worker', 'game-info', 'season-pass', 'crossovers', 'payment-checkout',
  'payment-webhook', 'payment-reconcile'];
const versions = [...Array.from({ length: 42 }, (_, index) => String(20261012050952 + index)), '20261125191248',
  '20261129105119', '20261129131256', '20261202135417', '20261202165635'];
const required = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'GAME_ALLOWED_ORIGINS', 'PAYPAL_ENV',
  'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'PAYPAL_MERCHANT_ID', 'PAYPAL_WEBHOOK_ID', 'PAYMENT_RETURN_ORIGIN',
  'PAYMENT_RECONCILE_SECRET', 'PAYMENT_WEBHOOK_SECRET'];

test('accepts a push summary with exactly M43-M47 in order and no seeds or roles', () => {
  assert.equal(checkPushSummary(dry, { dryRun: true }).ok, true);
  assert.equal(checkPushSummary({ ...dry, dryRun: false }, { dryRun: false }).ok, true);
  for (const summary of [{ ...dry, migrations: five.slice(1) }, { ...dry, migrations: [...five, '20261203000000_next.sql'] },
    { ...dry, migrations: [...five].reverse() }, { ...dry, seeds: ['seed.sql'] }, { ...dry, roles: ['roles.sql'] },
    { ...dry, upToDate: true }, { ...dry, dryRun: false }, { ...dry, _tag: 'Error' }, { ...dry, seeds: undefined },
    { ...dry, message: 'Remote database is up to date.' }, null, [], 'Finished supabase db push.']) {
    assert.equal(checkPushSummary(summary, { dryRun: true }).ok, false);
  }
  assert.match(checkPushSummary({ ...dry, migrations: [five[0]] }, { dryRun: true }).message, /20261125191248_friends_parties\.sql/);
});

test('accepts linked history only when all 47 versions are applied locally and remotely', () => {
  const rows = versions.map(version => ({ local: version, remote: version, time: '' }));
  assert.equal(checkHistory({ migrations: rows, message: 'Migrations listed' }, versions).ok, true);
  for (const list of [{ migrations: rows.slice(0, 46) }, { migrations: [...rows, { local: '20261203000000', remote: '' }] },
    { migrations: rows.map((row, index) => index === 46 ? { ...row, remote: '' } : row) },
    { migrations: rows.map((row, index) => index === 3 ? { ...row, local: '20261012050999' } : row) }, {}, null]) {
    assert.equal(checkHistory(list, versions).ok, false);
  }
  // The expected list itself must be the 47-file 2.0.1 set.
  assert.equal(checkHistory({ migrations: rows.slice(0, 42) }, versions.slice(0, 42)).ok, false);
});

test('reads secret names only, from either list shape, and never their digests', () => {
  assert.deepEqual(secretNames([{ name: 'PAYPAL_ENV', value: 'a'.repeat(64) }]), ['PAYPAL_ENV']);
  assert.deepEqual(secretNames({ secrets: [{ name: 'PAYPAL_ENV', value: 'digest' }] }), ['PAYPAL_ENV']);
  for (const value of ['PAYPAL_ENV', [{ value: 'digest' }], [{ name: 'paypal env' }], { names: ['PAYPAL_ENV'] }, null]) {
    assert.throws(() => secretNames(value));
  }
});

test('names each missing secret with the functions that need it', () => {
  const complete = secretReport([...required, 'GAME_WORKER_SECRET']);
  assert.deepEqual(complete.missing, []);
  assert.deepEqual(complete.warnings, []);
  const report = secretReport(required.filter(name => name !== 'PAYMENT_WEBHOOK_SECRET'));
  assert.deepEqual(report.missing, [{ name: 'PAYMENT_WEBHOOK_SECRET', functions: ['payment-webhook'] }]);
  assert.deepEqual(report.notForRun, [{ name: 'GAME_WORKER_SECRET', functions: ['game-worker'] }]);
  assert.match(secretReport([...required, 'PAYPAL_API_BASE']).warnings.join('\n'), /PAYPAL_API_BASE/);
  const text = formatSecretReport(report);
  assert.match(text, /MISSING PAYMENT_WEBHOOK_SECRET \(payment-webhook\)/);
  assert.match(text, /not needed for the Sandbox run: GAME_WORKER_SECRET \(game-worker\)/);
  assert.doesNotMatch(text, /digest|[a-f0-9]{32}/);
});

test('accepts a deployment only when all eight functions are active and updated in this run', () => {
  const list = functions.map(slug => ({ slug, version: 4, status: 'ACTIVE', updated_at: 2_000 }));
  assert.equal(checkFunctions(list, 2_000).ok, true);
  for (const changed of [list.slice(1), list.map((row, index) => index === 2 ? { ...row, status: 'THROTTLED' } : row),
    list.map((row, index) => index === 7 ? { ...row, updated_at: 1_999 } : row), null, {}]) {
    assert.equal(checkFunctions(changed, 2_000).ok, false);
  }
});

test('computes the staging Winter pass boundaries and refuses a date whose sale is not open now', () => {
  assert.deepEqual(passWindow('2026-12-03', Date.UTC(2026, 11, 3, 9)), { ok: true, startsAt: Date.UTC(2026, 11, 3) / 1000,
    salesEndAt: Date.UTC(2026, 11, 29) / 1000, endsAt: Date.UTC(2026, 11, 31) / 1000, claimsEndAt: Date.UTC(2027, 0, 7) / 1000 });
  assert.equal(passWindow('2026-12-04', Date.UTC(2026, 11, 3, 23)).ok, false);
  assert.equal(passWindow('2026-11-07', Date.UTC(2026, 11, 3, 9)).ok, false);
  for (const text of ['2026-12-3', '2026-02-30', "2026-12-03'; drop table x; --", '', undefined]) {
    assert.throws(() => passWindow(text, Date.UTC(2026, 11, 3)));
  }
});

test('accepts the publication only as one published Winter pass row with the expected boundaries', () => {
  const window = passWindow('2026-12-03', Date.UTC(2026, 11, 3, 9));
  const row = { id: 'd98151c6-c345-4efc-a174-995475d233ad', access_sku: 'season-pass-winter', status: 'published',
    starts_at_s: window.startsAt, sales_end_at_s: window.salesEndAt, ends_at_s: window.endsAt, claims_end_at_s: window.claimsEndAt };
  assert.equal(checkPublication([row], window).ok, true);
  assert.equal(checkPublication([{ ...row, starts_at_s: String(window.startsAt) }], window).ok, true);
  for (const rows of [[], [row, row], [{ ...row, status: 'draft' }], [{ ...row, ends_at_s: window.endsAt + 1 }],
    [{ ...row, access_sku: 'season-pass-spring' }], null]) {
    assert.equal(checkPublication(rows, window).ok, false);
  }
});

test('the command line reads the CLI JSON on stdin and exits 1 on a mismatch', () => {
  const script = fileURLToPath(new URL('../../scripts/staging/update-checks.mjs', import.meta.url));
  const pass = spawnSync(process.execPath, [script, 'push-summary', 'dry-run'], { input: JSON.stringify(dry), encoding: 'utf8' });
  assert.equal(pass.status, 0);
  assert.match(pass.stdout, /^OK /);
  const fail = spawnSync(process.execPath, [script, 'push-summary', 'push'], { input: JSON.stringify(dry), encoding: 'utf8' });
  assert.equal(fail.status, 1);
  assert.match(fail.stdout, /^STOP /);
  const unknown = spawnSync(process.execPath, [script, 'anything'], { input: '{}', encoding: 'utf8' });
  assert.equal(unknown.status, 2);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOutput, parseArgs, rejectedBareWebhook } from '../../scripts/sandbox-purchase.mjs';

const orderId = 'd98151c6-c345-4efc-a174-995475d233ad';
const providerOrderId = 'SANDBOXORDER123';
const approvalUrl = `https://www.sandbox.paypal.com/checkoutnow?token=${providerOrderId}`;

test('parses the three purchase cases, cancel, abandon and a local order UUID for refund', () => {
  for (const sku of ['supporter-banner', 'camp-dog', 'bag-slots']) {
    assert.deepEqual(parseArgs(['buy', sku]), { case: 'buy', sku });
  }
  assert.deepEqual(parseArgs(['cancel']), { case: 'cancel', sku: 'supporter-banner' });
  assert.deepEqual(parseArgs(['abandon']), { case: 'abandon', sku: 'supporter-banner' });
  assert.deepEqual(parseArgs(['refund-check', orderId.toUpperCase()]), { case: 'refund-check', orderId });
});

test('rejects invalid input without repeating it', () => {
  for (const args of [[], ['buy'], ['buy', 'fake-secret-input'], ['cancel', 'extra'], ['abandon', 'extra'],
    ['refund-check'], ['refund-check', 'SANDBOXORDER123'], ['refund-check', orderId, 'extra'], ['live']]) {
    assert.throws(() => parseArgs(args), /^Error: Usage: node scripts\/sandbox-purchase\.mjs /);
  }
});

test('targets only the fixed staging backend and requires staging for the forged webhook case', () => {
  assert.deepEqual(parseArgs(['--target', 'staging', 'buy', 'camp-dog']),
    { target: 'staging', case: 'buy', sku: 'camp-dog' });
  assert.deepEqual(parseArgs(['--target', 'staging', 'refund-check', orderId]),
    { target: 'staging', case: 'refund-check', orderId });
  assert.deepEqual(parseArgs(['--target', 'staging', 'forged-webhook']), { target: 'staging', case: 'forged-webhook' });
  for (const args of [['--target', 'production', 'buy', 'camp-dog'], ['forged-webhook'],
    ['--target', 'staging', 'forged-webhook', 'extra'], ['--target', 'staging', 'cancel', '--target', 'staging']]) {
    assert.throws(() => parseArgs(args), /^Error: Usage: node scripts\/sandbox-purchase\.mjs /);
  }
});

test('requires the handler callback refusal on a bare staging webhook request', () => {
  assert.equal(rejectedBareWebhook({ status: 401, body: { ok: false, code: 'unauthenticated' } }), true);
  assert.equal(rejectedBareWebhook({ status: 400, body: { ok: false, code: 'invalid' } }), false);
  assert.equal(rejectedBareWebhook({ status: 401, body: { error: 'gateway refusal' } }), false);
});

test('outputs only allowlisted checkout and ledger data, even with fake credentials in input', () => {
  const fakeEnv = {
    ANON_KEY: 'fake-anon-example', PAYMENT_RECONCILE_SECRET: 'fake-reconcile-example',
    PAYPAL_CLIENT_SECRET: 'fake-paypal+example', USER_JWT: 'fake.header.signature',
  };
  const lines = [];
  const output = createOutput(line => lines.push(line), Object.values(fakeEnv));
  output.approval('buy', { orderId, approvalUrl, providerOrderId, ...fakeEnv });
  output.result({ status: 'paid', activeEntitlements: 1, revokedEntitlements: 0, ...fakeEnv });
  const expected = lines.join('\n');
  assert.match(expected, /sandbox\.paypal\.com\/checkoutnow\?token=SANDBOXORDER123/);
  assert.match(expected, new RegExp(orderId));
  assert.match(expected, /paid.*1 active/);
  assert.doesNotMatch(expected, /fake-/);

  for (const url of [
    `https://www.paypal.com/checkoutnow?token=${fakeEnv.ANON_KEY}`,
    `${approvalUrl}&extra=${encodeURIComponent(fakeEnv.PAYPAL_CLIENT_SECRET)}`,
    `${approvalUrl}&extra=${fakeEnv.USER_JWT}`,
    `${approvalUrl}&access_token=opaque-access-token`,
    `${approvalUrl}#fragment`,
    `${approvalUrl}%0aextra`,
  ]) {
    assert.throws(() => output.approval('buy', { orderId, approvalUrl: url, providerOrderId }));
  }
  assert.throws(() => output.approval('buy', { orderId, approvalUrl, providerOrderId: 'DIFFERENTORDER' }));
  assert.throws(() => output.approval('buy', { orderId, approvalUrl: approvalUrl.replace(providerOrderId, fakeEnv.ANON_KEY),
    providerOrderId: fakeEnv.ANON_KEY }));
  assert.throws(() => output.approval('buy', { orderId: fakeEnv.USER_JWT, approvalUrl, providerOrderId }));
  assert.throws(() => output.result({ status: fakeEnv.PAYMENT_RECONCILE_SECRET, activeEntitlements: 0, revokedEntitlements: 0 }));
  assert.throws(() => output.result({ status: 'paid', activeEntitlements: fakeEnv.ANON_KEY, revokedEntitlements: 0 }));
  assert.equal(lines.join('\n'), expected);
});

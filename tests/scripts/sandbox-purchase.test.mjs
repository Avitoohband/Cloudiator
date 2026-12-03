import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessReadback, createOutput, eventsQuery, fakeCheckoutUrl, parseArgs, readbackQuery, rejectedBareWebhook, saleOpen,
  winterPassWindow } from '../../scripts/sandbox-purchase.mjs';

const orderId = 'd98151c6-c345-4efc-a174-995475d233ad';
const providerOrderId = 'SANDBOXORDER123';
const approvalUrl = `https://www.sandbox.paypal.com/checkoutnow?token=${providerOrderId}`;
const usageError = /^Error: Usage: node scripts\/sandbox-purchase\.mjs /;

const paidPass = { status: 'paid', sku: 'season-pass-winter', paid_orders: 1, order_grants: 1, active_grants: 1,
  refunded_grants: 0, owner_active: 1, pass_access: 'active', owns_skin: null };
const paidSkin = { status: 'paid', sku: 'skin:ashroad-ronin', paid_orders: 1, order_grants: 1, active_grants: 1,
  refunded_grants: 0, owner_active: 1, pass_access: null, owns_skin: true };
const refundedPass = { ...paidPass, status: 'refunded', paid_orders: 0, active_grants: 0, refunded_grants: 1, owner_active: 0,
  pass_access: 'revoked' };
const refundedSkin = { ...paidSkin, status: 'refunded', paid_orders: 0, active_grants: 0, refunded_grants: 1, owner_active: 0,
  owns_skin: false };
const paidDog = { status: 'paid', sku: 'camp-dog', paid_orders: 1, order_grants: 1, active_grants: 1, refunded_grants: 0,
  owner_active: 1, pass_access: null, owns_skin: null };
const cancelledBanner = { status: 'cancelled', sku: 'supporter-banner', paid_orders: 0, order_grants: 0, active_grants: 0,
  refunded_grants: 0, owner_active: 0, pass_access: null, owns_skin: null };

test('parses the three purchase cases, cancel, abandon and a local order UUID for refund', () => {
  for (const sku of ['supporter-banner', 'camp-dog', 'bag-slots']) {
    assert.deepEqual(parseArgs(['buy', sku]), { case: 'buy', sku });
  }
  assert.deepEqual(parseArgs(['cancel']), { case: 'cancel', sku: 'supporter-banner' });
  assert.deepEqual(parseArgs(['abandon']), { case: 'abandon', sku: 'supporter-banner' });
  assert.deepEqual(parseArgs(['refund-check', orderId.toUpperCase()]), { case: 'refund-check', orderId });
});

test('parses the Winter pass and one standalone $2.99 skin on every target', () => {
  assert.deepEqual(parseArgs(['buy', 'season-pass']), { case: 'buy', sku: 'season-pass-winter' });
  for (const skin of ['ashroad-ronin', 'threadstep-ninja', 'bellgrove-guardian']) {
    assert.deepEqual(parseArgs(['buy', 'skin', skin]), { case: 'buy', sku: `skin:${skin}` });
  }
  assert.deepEqual(parseArgs(['--target', 'staging', 'buy', 'season-pass']),
    { target: 'staging', case: 'buy', sku: 'season-pass-winter' });
  assert.deepEqual(parseArgs(['--target', 'staging', 'buy', 'skin', 'ashroad-ronin']),
    { target: 'staging', case: 'buy', sku: 'skin:ashroad-ronin' });
  assert.deepEqual(parseArgs(['buy', 'skin', 'ashroad-ronin', '--target', 'fake']),
    { target: 'fake', case: 'buy', sku: 'skin:ashroad-ronin' });
  assert.deepEqual(parseArgs(['--target', 'fake', 'refund-check', orderId]), { target: 'fake', case: 'refund-check', orderId });
  assert.deepEqual(parseArgs(['--target', 'fake', 'cancel']), { target: 'fake', case: 'cancel', sku: 'supporter-banner' });
});

test('rejects invalid input without repeating it', () => {
  for (const args of [[], ['buy'], ['buy', 'fake-secret-input'], ['cancel', 'extra'], ['abandon', 'extra'],
    ['refund-check'], ['refund-check', 'SANDBOXORDER123'], ['refund-check', orderId, 'extra'], ['live']]) {
    assert.throws(() => parseArgs(args), usageError);
  }
});

test('accepts the pass and skins only in their documented shapes', () => {
  // Raw season and skin SKUs, the timed event skin and unknown names stay out of the harness.
  for (const args of [['buy', 'season-pass-winter'], ['buy', 'skin:ashroad-ronin'], ['buy', 'skin'],
    ['buy', 'skin', 'copper-lantern'], ['buy', 'skin', 'unknown'], ['buy', 'skin', 'skin:ashroad-ronin'],
    ['buy', 'skin', 'ashroad-ronin', 'extra'], ['buy', 'season-pass', 'extra'], ['buy', 'season-pass-summer'],
    ['cancel', 'season-pass'], ['--target', 'fake'], ['--target', 'fake', 'forged-webhook'], ['--target', 'live', 'buy', 'season-pass']]) {
    assert.throws(() => parseArgs(args), usageError);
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
    assert.throws(() => parseArgs(args), usageError);
  }
});

test('reads back a staging order only, without other arguments', () => {
  assert.deepEqual(parseArgs(['--target', 'staging', 'readback', orderId.toUpperCase()]), { target: 'staging', case: 'readback', orderId });
  for (const args of [['readback', orderId], ['--target', 'fake', 'readback', orderId], ['--target', 'staging', 'readback'],
    ['--target', 'staging', 'readback', 'SANDBOXORDER123'], ['--target', 'staging', 'readback', orderId, 'extra']]) {
    assert.throws(() => parseArgs(args), usageError);
  }
});

test('counts only the order’s own verified capture-completed and full-refund webhook events', () => {
  const query = eventsQuery(orderId.toUpperCase());
  assert.match(query, new RegExp(`e\\.order_id='${orderId}'::uuid`));
  assert.match(query, /e\.environment='sandbox'/);
  assert.match(query, /event_type='PAYMENT\.CAPTURE\.COMPLETED' and e\.outcome_kind='completed'/);
  assert.match(query, /event_type='PAYMENT\.CAPTURE\.REFUNDED' and e\.outcome_kind='full-refund'/);
  assert.throws(() => eventsQuery("x' or true --"));
  const lines = [];
  const output = createOutput(line => lines.push(line), []);
  output.events({ completed: 1, refunded: 0, extra: 'fake-anon-example' });
  assert.deepEqual(lines, ['Webhook events: 1 capture-completed, 0 full-refund.']);
  assert.throws(() => output.events({ completed: '1', refunded: 0 }));
});

test('requires the handler callback refusal on a bare staging webhook request', () => {
  assert.equal(rejectedBareWebhook({ status: 401, body: { ok: false, code: 'unauthenticated' } }), true);
  assert.equal(rejectedBareWebhook({ status: 400, body: { ok: false, code: 'invalid' } }), false);
  assert.equal(rejectedBareWebhook({ status: 401, body: { error: 'gateway refusal' } }), false);
});

test('builds the order readback only for a validated order UUID and test environment', () => {
  const query = readbackQuery(orderId.toUpperCase(), 'sandbox');
  assert.match(query, new RegExp(`o\\.id='${orderId}'::uuid`));
  assert.match(query, /o\.environment='sandbox'/);
  assert.match(query, /public\.season_pass_state\(o\.owner_id\)/);
  assert.match(query, /private\.owns_payment_look\(o\.owner_id,o\.sku\)/);
  assert.match(readbackQuery(orderId, 'fake'), /o\.environment='fake'/);
  for (const [id, environment] of [["x' or true --", 'sandbox'], [orderId, 'live'], [orderId, "sandbox' or '1'='1"], [undefined, 'fake']]) {
    assert.throws(() => readbackQuery(id, environment));
  }
});

test('passes a paid order only with exactly one paid order, one grant and the right access', () => {
  for (const row of [paidPass, paidSkin, paidDog]) assert.equal(assessReadback(row, 'paid').ok, true);
  for (const row of [{ ...paidPass, paid_orders: 2 }, { ...paidPass, order_grants: 2, owner_active: 2 },
    { ...paidPass, owner_active: 2 }, { ...paidPass, pass_access: 'none' }, { ...paidPass, pass_access: 'revoked' },
    { ...paidSkin, owns_skin: false }, { ...paidSkin, owns_skin: null }, { ...paidDog, active_grants: 0 }, refundedPass]) {
    assert.equal(assessReadback(row, 'paid').ok, false);
  }
  assert.deepEqual(assessReadback(paidPass, 'paid').state, { status: 'paid', sku: 'season-pass-winter', paidOrders: 1,
    activeEntitlements: 1, revokedEntitlements: 0, ownerActive: 1, passAccess: 'active', skinOwned: null });
});

test('passes a refund only when the grant was revoked for refund and access is gone', () => {
  for (const row of [refundedPass, refundedSkin]) assert.equal(assessReadback(row, 'refunded').ok, true);
  for (const row of [{ ...refundedPass, pass_access: 'active' }, { ...refundedSkin, owns_skin: true },
    { ...refundedPass, refunded_grants: 0 }, { ...refundedSkin, owner_active: 1 }, paidSkin]) {
    assert.equal(assessReadback(row, 'refunded').ok, false);
  }
  assert.equal(assessReadback(cancelledBanner, 'cancelled').ok, true);
  assert.equal(assessReadback({ ...paidPass, status: 'open', paid_orders: 0, order_grants: 0, active_grants: 0,
    owner_active: 0, pass_access: 'none' }, 'open').ok, true);
});

test('rejects readback rows that are not plain ledger values', () => {
  for (const row of [undefined, { ...paidPass, status: 'hacked' }, { ...paidPass, sku: 'fake-secret-input' },
    { ...paidPass, paid_orders: '1' }, { ...paidPass, active_grants: -1 }, { ...paidPass, pass_access: 'fake-anon-example' },
    { ...paidSkin, owns_skin: 'yes' }]) {
    assert.throws(() => assessReadback(row, 'paid'));
  }
});

test('opens a pass case only while the published Winter pass is on sale with checkout open', () => {
  const state = { phase: 'sale', checkoutOpen: true, season: { sku: 'season-pass-winter' } };
  assert.equal(saleOpen(state, 'season-pass-winter'), true);
  for (const value of [{ ...state, phase: 'active' }, { ...state, checkoutOpen: false }, { ...state, season: null },
    { ...state, season: { sku: 'season-pass-spring' } }, { phase: 'empty', checkoutOpen: false, season: null }, null]) {
    assert.equal(saleOpen(value, 'season-pass-winter'), false);
  }
});

test('places the local Winter pass sale window around the current UTC day', () => {
  assert.deepEqual(winterPassWindow(Date.UTC(2026, 11, 3, 15, 30)), {
    startsAt: '2026-12-03T00:00:00.000Z', salesEndAt: '2026-12-29T00:00:00.000Z',
    endsAt: '2026-12-31T00:00:00.000Z', claimsEndAt: '2027-01-07T00:00:00.000Z',
  });
});

test('drives only the loopback fake checkout page for a recorded order reference', () => {
  assert.equal(fakeCheckoutUrl('http://127.0.0.1:54399', 'ORDERabc123-1', 'approve'),
    'http://127.0.0.1:54399/checkoutnow?token=ORDERabc123-1&action=approve');
  assert.equal(fakeCheckoutUrl('http://127.0.0.1:54399', 'ORDERabc123-1', 'cancel'),
    'http://127.0.0.1:54399/checkoutnow?token=ORDERabc123-1&action=cancel');
  for (const [origin, token, action] of [['https://www.sandbox.paypal.com', 'ORDER1', 'approve'],
    ['http://example.com:54399', 'ORDER1', 'approve'], ['http://127.0.0.1:54399/x', 'ORDER1', 'approve'],
    ['http://127.0.0.1:54399', 'ORDER1&action=cancel', 'approve'], ['http://127.0.0.1:54399', 'ORDER1', 'capture']]) {
    assert.throws(() => fakeCheckoutUrl(origin, token, action));
  }
});

test('outputs only allowlisted checkout and ledger data, even with fake credentials in input', () => {
  const fakeEnv = {
    ANON_KEY: 'fake-anon-example', PAYMENT_RECONCILE_SECRET: 'fake-reconcile-example',
    PAYPAL_CLIENT_SECRET: 'fake-paypal+example', USER_JWT: 'fake.header.signature',
  };
  const lines = [];
  const output = createOutput(line => lines.push(line), Object.values(fakeEnv));
  output.approval('buy', { orderId, approvalUrl, providerOrderId, ...fakeEnv });
  output.result({ ...assessReadback(paidPass, 'paid').state, ...fakeEnv });
  output.result(assessReadback(paidSkin, 'paid').state);
  output.result(assessReadback(paidDog, 'paid').state);
  const expected = lines.join('\n');
  assert.match(expected, /sandbox\.paypal\.com\/checkoutnow\?token=SANDBOXORDER123/);
  assert.match(expected, new RegExp(orderId));
  assert.match(expected, /Order paid \(season-pass-winter\)\. Entitlements: 1 active, 0 revoked\. Paid orders for this SKU: 1\. Winter pass access: active\./);
  assert.match(expected, /Order paid \(skin:ashroad-ronin\)\. .*Skin owned: yes\./);
  assert.match(expected, /Order paid \(camp-dog\)\. Entitlements: 1 active, 0 revoked\. Paid orders for this SKU: 1\.$/m);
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
  const state = assessReadback(paidPass, 'paid').state;
  assert.throws(() => output.result({ ...state, status: fakeEnv.PAYMENT_RECONCILE_SECRET }));
  assert.throws(() => output.result({ ...state, activeEntitlements: fakeEnv.ANON_KEY }));
  assert.throws(() => output.result({ ...state, sku: fakeEnv.ANON_KEY }));
  assert.throws(() => output.result({ ...state, passAccess: fakeEnv.ANON_KEY }));
  assert.equal(lines.join('\n'), expected);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { selectStagingSecrets } from '../../scripts/staging/make-staging-secrets.mjs';

const source = '\uFEFFexport PAYPAL_ENV = sandbox\r\n'
  + 'PAYPAL_CLIENT_ID="sandbox-client"\r\n'
  + 'PAYPAL_CLIENT_SECRET=sandbox-secret_+/=\r\n'
  + 'PAYPAL_MERCHANT_ID=TESTMERCHANT123\r\n'
  + 'PAYPAL_WEBHOOK_ID=old-webhook\r\n'
  + 'PAYMENT_RETURN_ORIGIN=https://old.example\r\n'
  + 'GAME_ALLOWED_ORIGINS=https://old.example,http://127.0.0.1:3000\r\n'
  + 'PAYMENT_RECONCILE_SECRET=old-reconcile\r\n'
  + 'PAYMENT_RECONCILE_SECRET_NEXT=old-next\r\n'
  + 'PAYPAL_API_BASE=https://old.example\r\n'
  + 'PAYPAL_CHECKOUT_ORIGIN=https://old.example\r\n'
  + 'SUPABASE_URL=http://127.0.0.1:54321\r\n'
  + 'SUPABASE_SERVICE_ROLE_KEY=local-key\r\n'
  + 'GAME_WORKER_SECRET=worker-key\r\n'
  + 'GAME_INFO_MCP_SECRET=mcp-key\r\n';

test('selects exactly the eight staging names from fake dotenv input and generates a fresh reconcile secret', () => {
  const first = parseEnv(selectStagingSecrets(source, 'NEW-WEBHOOK123'));
  const second = parseEnv(selectStagingSecrets(source, 'NEW-WEBHOOK123'));
  assert.deepEqual({ ...first, PAYMENT_RECONCILE_SECRET: '<generated>' }, {
    PAYPAL_ENV: 'sandbox',
    PAYPAL_CLIENT_ID: 'sandbox-client',
    PAYPAL_CLIENT_SECRET: 'sandbox-secret_+/=',
    PAYPAL_MERCHANT_ID: 'TESTMERCHANT123',
    PAYPAL_WEBHOOK_ID: 'NEW-WEBHOOK123',
    PAYMENT_RETURN_ORIGIN: 'https://example.com',
    PAYMENT_RECONCILE_SECRET: '<generated>',
    GAME_ALLOWED_ORIGINS: 'https://example.com',
  });
  assert.match(first.PAYMENT_RECONCILE_SECRET, /^[0-9a-f]{64}$/);
  assert.notEqual(first.PAYMENT_RECONCILE_SECRET, second.PAYMENT_RECONCILE_SECRET);
});

test('refuses missing, live and malformed source settings with names-only diagnostics', () => {
  for (const [fixture, name] of [
    [source.replace('sandbox\r\n', 'live\r\n'), 'PAYPAL_ENV'],
    [source.replace('PAYPAL_MERCHANT_ID=TESTMERCHANT123', ''), 'PAYPAL_MERCHANT_ID'],
    [source.replace('sandbox-secret_+/=', '"opaque-value\nGAME_WORKER_SECRET=injected-value"'), 'PAYPAL_CLIENT_SECRET'],
    [source.replace('sandbox-secret_+/=', '"opaque-value\n"'), 'PAYPAL_CLIENT_SECRET'],
  ]) {
    assert.throws(() => selectStagingSecrets(fixture, 'NEW-WEBHOOK123'), { message: name });
  }
});

test('refuses a missing, placeholder or multiline webhook ID without reporting its value', () => {
  for (const webhookId of [undefined, '', 'pending-part-b', 'WEBHOOK\n', 'WEBHOOK\nGAME_WORKER_SECRET=opaque-value']) {
    assert.throws(() => selectStagingSecrets(source, webhookId), { message: 'PAYPAL_WEBHOOK_ID' });
  }
});

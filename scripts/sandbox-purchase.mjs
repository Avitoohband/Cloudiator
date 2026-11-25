import { appendFileSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { stdin, stdout } from 'node:process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { paypalConfig } from '../supabase/functions/_shared/backend/paypal.ts';
import { isPaymentUuid, isSku, ORDER_STATUSES } from '../supabase/functions/_shared/contracts/payments.ts';
import { localFixtureEnv, localTestStatus, readLocalEdgeEnv } from './local-test-backend.mjs';
import { operatorTarget } from './operator-db.mjs';

const usage = 'Usage: node scripts/sandbox-purchase.mjs buy <supporter-banner|camp-dog|bag-slots> | cancel | abandon | refund-check <orderId>';
const root = fileURLToPath(new URL('../', import.meta.url));
const checkoutOrigin = 'https://www.sandbox.paypal.com';
const instructions = {
  buy: 'Open the URL in one tab. Sign in as the sandbox buyer and approve, or try “Pay with Debit or Credit Card” if offered. Press Enter here after PayPal redirects.',
  cancel: 'Open the URL and choose PayPal’s cancel or return option before approving. Press Enter here after PayPal redirects.',
  abandon: 'Open the URL, sign in as the sandbox buyer and approve. Close that tab after approval, then press Enter here to run reconciliation.',
};

export function parseArgs([mode, value, ...extra]) {
  if (!extra.length && mode === 'buy' && isSku(value)) return { case: mode, sku: value };
  if (!extra.length && mode === 'refund-check' && isPaymentUuid(value)) return { case: mode, orderId: value.toLowerCase() };
  if (value === undefined && !extra.length && (mode === 'cancel' || mode === 'abandon')) return { case: mode, sku: 'supporter-banner' };
  throw new Error(usage);
}

export function createOutput(write, credentials) {
  return {
    approval(mode, { orderId, approvalUrl, providerOrderId }) {
      if (!Object.hasOwn(instructions, mode) || !isPaymentUuid(orderId)) throw new Error('Invalid sandbox approval.');
      // The only dynamic value allowed in the printed link is PayPal's recorded order reference.
      if (typeof providerOrderId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(providerOrderId)
        || approvalUrl !== `${checkoutOrigin}/checkoutnow?token=${providerOrderId}`
        || credentials.some(value => value && (approvalUrl.includes(value) || orderId.includes(value)))) {
        throw new Error('Unsafe sandbox approval.');
      }
      write(approvalUrl);
      write(`Order ${orderId}`);
      write(instructions[mode]);
    },
    result({ status, activeEntitlements, revokedEntitlements }) {
      if (!ORDER_STATUSES.includes(status) || ![0, 1].includes(activeEntitlements) || ![0, 1].includes(revokedEntitlements)) {
        throw new Error('Invalid sandbox result.');
      }
      write(`Order ${status}. Entitlements: ${activeEntitlements} active, ${revokedEntitlements} revoked.`);
    },
  };
}

async function loadFixture(status) {
  const env = localFixtureEnv(status);
  if (Object.values(env).some(value => typeof value !== 'string' || !value)) throw new Error('Incomplete local backend status.');
  const previous = Object.keys(env).map(name => [name, process.env[name]]);
  Object.assign(process.env, env);
  try {
    return await import('../tests/fixtures/db.ts');
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

async function createBuyer({ account, admin, creation, sql }) {
  const { createDatabase } = await import('../supabase/functions/_shared/backend/database.ts');
  const now = Date.now();
  for (let offset = 0; offset < 60; offset++) {
    const [day, time] = new Date(now + offset * 60_000).toISOString().slice(0, 16).split('T');
    const date = day.replaceAll('-', ''), minute = time.replace(':', '');
    const name = `sandbox-${date}${minute}`; // Gladiator names are unique and limited to 20 characters.
    const [taken] = await sql`select 1 from public.gladiators where normalized_name=${name}`;
    if (taken) continue;
    const buyer = await account('google', `sandbox-${date}-${minute}`);
    const created = await createDatabase(admin).createGladiator({ userId: buyer.id }, creation(name));
    if (!created.ok) throw new Error('Gladiator creation failed.');
    return buyer;
  }
  throw new Error('No sandbox gladiator name was available.');
}

function waitForEnter(stop) {
  stop.signal.throwIfAborted();
  const prompt = createInterface({ input: stdin, output: stdout });
  return new Promise((accept, reject) => {
    const close = () => prompt.close();
    prompt.on('SIGINT', () => stop.abort());
    prompt.once('close', () => {
      stop.signal.removeEventListener('abort', close);
      reject(new Error('Sandbox prompt closed.'));
    });
    stop.signal.addEventListener('abort', close, { once: true });
    prompt.question('', () => {
      accept();
      close();
    });
  });
}

async function snapshot(sql, orderId) {
  const [row] = await sql`select o.status, e.status as entitlement_status, e.revoke_reason = 'refund' as refunded
    from public.payment_orders o left join public.entitlements e on e.order_id = o.id
    where o.id=${orderId} and o.environment='sandbox'`;
  if (!row || !ORDER_STATUSES.includes(row.status)) throw new Error('Sandbox order unavailable.');
  return { status: row.status, activeEntitlements: Number(row.entitlement_status === 'active'),
    revokedEntitlements: Number(row.entitlement_status === 'revoked'), refunded: row.refunded === true };
}

function checkoutReply({ status, body }, orderId) {
  if (status !== 200 || body?.ok !== true || !isPaymentUuid(body.orderId) || !ORDER_STATUSES.includes(body.status)
    || (orderId && body.orderId !== orderId)) throw new Error('Checkout request failed.');
  return body;
}

function reconcileReply({ status, body }) {
  if (status !== 200 || body?.checked !== 1 || body.failed !== 0 || body.cleanupOk !== true) {
    throw new Error('Targeted reconciliation failed.');
  }
}

function matches(state, status) {
  return state.status === status && state.activeEntitlements === Number(status === 'paid')
    && state.revokedEntitlements === Number(status === 'refunded') && (status !== 'refunded' || state.refunded);
}

function appendEvidence(record) {
  const line = JSON.stringify(record) + '\n';
  for (const path of [resolve(root, '../logs/p20-payments-sandbox-20261125/results.jsonl'),
    resolve(root, 'codex-evidence/payments-sandbox/results.jsonl')]) {
    try {
      mkdirSync(dirname(path), { recursive: true });
      appendFileSync(path, line, 'utf8');
      return;
    } catch {
      // Try the worktree evidence path if the parent logs directory is unavailable.
    }
  }
  throw new Error('Both evidence paths were unavailable.');
}

async function main(args) {
  let selection;
  try { selection = parseArgs(args); } catch {
    console.error(usage);
    return 2;
  }
  process.chdir(root);
  const now = () => new Date().toISOString();
  const mode = selection.case;
  const record = { case: mode, sku: selection.sku ?? null, orderId: null, startedAt: now(),
    returnedAt: null, before: null, after: null, settingsRestored: null, failures: [] };
  const stop = new AbortController();
  const interrupt = () => stop.abort();
  process.on('SIGINT', interrupt);
  process.on('SIGTERM', interrupt);
  let sql, lock, settings, lockAcquired;
  let stage = 'Reading the local sandbox Edge configuration';
  try {
    const env = readLocalEdgeEnv('.env.edge.sandbox.local');
    if (env.PAYPAL_ENV !== 'sandbox') throw new Error('Sandbox mode required.');
    const origins = (env.GAME_ALLOWED_ORIGINS ?? '').split(',').map(origin => origin.trim());
    stage = 'Validating the sandbox return origin. Use an exact HTTPS origin in GAME_ALLOWED_ORIGINS';
    const returnOrigin = URL.parse(env.PAYMENT_RETURN_ORIGIN);
    if (returnOrigin?.protocol !== 'https:' || returnOrigin.origin !== env.PAYMENT_RETURN_ORIGIN
      || !origins.includes(returnOrigin.origin) || origins.some(origin => URL.parse(origin)?.origin !== origin)) {
      throw new Error('Invalid sandbox return origin.');
    }
    stage = 'Validating sandbox PayPal configuration';
    const config = paypalConfig(name => env[name], origins);
    stage = 'Checking the sandbox reconcile bearer';
    if ((env.PAYMENT_RECONCILE_SECRET ?? '').length < 32) throw new Error('Missing reconcile bearer.');
    stage = 'Discovering the local Supabase stack';
    const status = localTestStatus();
    const dbTarget = operatorTarget(status.DB_URL, { remote: false });
    const fixture = await loadFixture(status);
    sql = fixture.sql;
    stage = 'Acquiring the sandbox case lock';
    lock = await sql.reserve();
    const [{ acquired }] = await lock`select pg_try_advisory_lock(20261125, 15) as acquired`;
    if (!acquired) throw new Error('Another sandbox case is running.');
    lockAcquired = true;
    stop.signal.throwIfAborted();

    stage = 'Saving and opening local sandbox checkout';
    const [previousSettings] = await sql`select checkout_enabled, environment from public.payment_settings where singleton`;
    if (!previousSettings) throw new Error('Missing payment settings.');
    stop.signal.throwIfAborted();
    settings = previousSettings;
    await sql`update public.payment_settings set checkout_enabled=true, environment='sandbox' where singleton`;

    const credentials = [status.ANON_KEY, status.SERVICE_ROLE_KEY, status.JWT_SECRET, status.DB_URL, dbTarget.password,
      config.clientId, config.clientSecret, config.webhookId, config.merchantId, env.PAYMENT_RECONCILE_SECRET];
    const output = createOutput(line => console.log(line), credentials);
    const edge = (token, body, fn) => fixture.directEdge(token, body, config.returnOrigin, fn,
      fn === 'payment-checkout' ? status.ANON_KEY : undefined);

    if (mode === 'refund-check') {
      stage = 'Finding the paid sandbox order and its entitlement';
      record.before = await snapshot(sql, selection.orderId);
      record.orderId = selection.orderId;
      if (!matches(record.before, 'paid') && !matches(record.before, 'refunded')) throw new Error('Order cannot be checked for refund.');
      stop.signal.throwIfAborted();
      stage = 'Reconciling the sandbox refund';
      reconcileReply(edge(env.PAYMENT_RECONCILE_SECRET, { orderId: record.orderId }, 'payment-reconcile'));
    } else {
      stage = 'Creating the local sandbox account and gladiator';
      const buyer = await createBuyer(fixture);
      credentials.push(buyer.token);
      stop.signal.throwIfAborted();
      stage = 'Opening checkout through payment-checkout';
      const checkout = body => edge(buyer.token, body, 'payment-checkout');
      const order = checkoutReply(checkout({ action: 'create', sku: selection.sku }));
      record.before = await snapshot(sql, order.orderId);
      record.orderId = order.orderId;
      if (!matches(record.before, 'open') || order.status !== 'open') throw new Error('Order did not open.');
      const [provider] = await sql`select provider_order_id from private.payment_provider_orders
        where order_id=${record.orderId} and environment='sandbox'`;
      output.approval(mode, { ...order, providerOrderId: provider?.provider_order_id });
      stage = 'Waiting for Avi to finish on PayPal';
      await waitForEnter(stop);
      stop.signal.throwIfAborted();
      record.returnedAt = now();
      if (mode === 'abandon') {
        stage = 'Reconciling the approved order without a checkout return';
        reconcileReply(edge(env.PAYMENT_RECONCILE_SECRET, { orderId: record.orderId }, 'payment-reconcile'));
      } else {
        stage = 'Sending the checkout return';
        checkoutReply(checkout({ action: mode === 'cancel' ? 'cancel' : 'capture', orderId: record.orderId }), record.orderId);
      }
    }

    stage = 'Checking the final sandbox order and entitlement';
    record.after = await snapshot(sql, record.orderId);
    output.result(record.after);
    const expected = mode === 'cancel' ? 'cancelled' : mode === 'refund-check' ? 'refunded' : 'paid';
    if (!matches(record.after, expected)) throw new Error('Sandbox result differed from expected.');
  } catch {
    record.failures.push(stop.signal.aborted ? 'Sandbox case interrupted' : stage);
    if (sql && record.orderId && record.before && !record.after) {
      try { record.after = await snapshot(sql, record.orderId); } catch { /* Preserve the original failure. */ }
    }
  } finally {
    if (settings) {
      record.settingsRestored = false;
      try {
        const [{ checkout_enabled, environment }] = await sql`update public.payment_settings
          set checkout_enabled=${settings.checkout_enabled}, environment=${settings.environment} where singleton
          returning checkout_enabled, environment`;
        record.settingsRestored = checkout_enabled === settings.checkout_enabled && environment === settings.environment;
      } catch { /* Report only the failed cleanup stage. */ }
      if (!record.settingsRestored) record.failures.push('Restoring local payment_settings failed. Check the singleton before another case');
    }
    if (sql) {
      if (lock) {
        try {
          if (lockAcquired) await lock`select pg_advisory_unlock(20261125, 15)`;
          lock.release();
        } catch { record.failures.push('Releasing the sandbox case lock failed'); }
      }
      try { await sql.end({ timeout: 5 }); } catch { record.failures.push('Closing local SQL failed'); }
    }
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
  }
  record.finishedAt = now();
  record.ok = record.failures.length === 0;
  try { appendEvidence(record); } catch { record.failures.push('Writing sandbox evidence failed at both paths'); }
  for (const failure of record.failures) console.error(`${failure}.`);
  return record.failures.length === 0 ? 0 : 1;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try { process.exitCode = await main(process.argv.slice(2)); } catch {
    console.error('Sandbox harness failed.');
    process.exitCode = 1;
  }
}
